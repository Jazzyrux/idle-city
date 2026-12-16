/**
 * Tests du jeu Idle City : déterminisme par graine, horloge et nuit ×3,
 * mission « Reprendre le flambeau » sur le relevé réel, décrets, coup de main,
 * rapport d'absence, conscience relative, planning, zéro hardcode.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BLOCKS, CONTRACT_HOPITAL, DECREES, MS_PER_GAME_HOUR } from '../src/game/constants.js';
import { SAVE_VERSION, SAVE_VERSION as WORLD_SAVE_VERSION, createWorld } from '../src/game/world.js';
import {
  advance, applyConflict, assignMission, computeServices, coupDeMain, missionCards, retireMission, tick, useDecree,
} from '../src/game/sim.js';
import { deriveConsciousness } from '../src/game/mind.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const releve = JSON.parse(readFileSync(join(root, 'public/data/releve.json'), 'utf8'));
const connecteurs = JSON.parse(readFileSync(join(root, 'public/data/connecteurs.json'), 'utf8'));
const SEED = 'test-seed-idle';
const fresh = (seed = SEED) => {
  const s = createWorld(releve, seed);
  computeServices(s, s.time);
  return s;
};

test('relevé réel daté : source, commit, preuves et connecteurs copiés', () => {
  assert.match(releve.source.repo, /Jazzyrux\/sextant/);
  assert.match(releve.source.commit, /^[0-9a-f]{40}$/);
  assert.ok(releve.generatedAt && !Number.isNaN(Date.parse(releve.generatedAt)));
  assert.ok(releve.chantiers.length >= 12);
  const tasks = releve.chantiers.reduce((n, c) => n + c.tasks.length, 0);
  assert.equal(tasks, 40);
  for (const c of releve.chantiers) {
    assert.ok(c.measured.length > 0, `mesures absentes pour ${c.id}`);
    assert.ok(c.proofs.length > 0, `preuves absentes pour ${c.id}`);
    for (const p of c.proofs) assert.ok(p.source && p.label, `preuve incomplète pour ${c.id}`);
  }
  assert.equal(connecteurs.inventory.counts.total, 72);
  assert.equal(connecteurs.inventory.entries.length, 72);
  assert.equal(connecteurs.inventory.operationalProbes, 55);
  assert.equal(connecteurs.summary.keyless, 31);
  assert.equal(connecteurs.summary.registers, 85);
});

test('zéro hardcode : noms, chiffres et titres réels absents du code du jeu', () => {
  const files = [];
  for (const f of ['main.js', 'ui.js', 'render.js', 'styles.css']) files.push(join(root, 'src', f));
  for (const f of readdirSync(join(root, 'src', 'game'))) if (f.endsWith('.js')) files.push(join(root, 'src', 'game', f));
  const source = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  const code = files.filter((f) => !f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.doesNotMatch(source, /\bNOVA\b/);
  for (const office of releve.roster.offices) {
    if (office.patron) assert.ok(!source.includes(office.patron.name), `patron hardcodé : ${office.patron.name}`);
    if (office.label && office.label.length > 6) assert.ok(!source.includes(office.label), `bureau hardcodé : ${office.label}`);
  }
  for (const c of releve.chantiers) assert.ok(!source.includes(c.title), `chantier hardcodé : ${c.title}`);
  // Chiffres mesurés du relevé : on interdit leur écriture littérale dans le code.
  for (const c of releve.chantiers) {
    for (const m of c.measured) {
      if (typeof m.value !== 'number' || m.value < 3000) continue;
      if (m.value === 20000) continue; // valeur ronde générique (plafond de lecture)
      const plain = String(m.value);
      const spaced = m.value.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
      assert.ok(!new RegExp(`(?<![0-9])${plain}(?![0-9])`).test(code), `chiffre hardcodé ${plain} (${m.label})`);
      assert.ok(!code.includes(spaced), `chiffre hardcodé ${spaced} (${m.label})`);
    }
  }
  // Le nom du maire est bien lu dans le relevé.
  assert.ok(source.includes('state.mayor') || source.includes('releve.roster'));
  assert.equal(state0().mayor.name, releve.roster.hero.name);
});
function state0() { return fresh(); }

test('ville de départ : 10 bâtiments de la spec, agents des bureaux, habitants PNJ', () => {
  const s = fresh();
  assert.equal(s.buildings.length, 10);
  const byType = {};
  for (const b of s.buildings) byType[b.type] = (byType[b.type] || 0) + 1;
  assert.equal(byType.logement, 3);
  assert.equal(byType.commerce, 3);
  assert.equal(byType.bureau, 1);
  assert.equal(byType.usine, 1);
  assert.equal(byType.bar, 1);
  assert.equal(byType.hopital, 1);
  assert.equal(s.pnj.length, 20);
  // 26 agents de bureau + maire
  assert.equal(s.agents.length, 27);
  assert.equal(s.agents.filter((a) => a.kind === 'maire').length, 1);
  assert.equal(s.agents.filter((a) => a.kind === 'patron').length, 3);
  assert.equal(s.agents.filter((a) => a.kind === 'agent').length, 23);
  // Les PNJ ne sont pas des agents de bureau
  for (const p of s.pnj) {
    assert.ok(!s.agents.some((a) => a.id === p.id));
    assert.ok(p.jobLabel && p.income > 0 && p.homeId);
  }
  // Les agents viennent du relevé (source STARNET réelle)
  for (const a of s.agents) {
    assert.ok(a.name && a.role && a.portrait.startsWith('data:image/svg+xml'));
    if (a.kind !== 'agent' || a.officeId === 'acquisition' || a.officeId === 'source' || a.officeId === 'nuit') {
      if (a.kind !== 'agent') assert.ok(a.source, `source absente pour ${a.name}`);
    }
  }
  assert.equal(WORLD_SAVE_VERSION, SAVE_VERSION);
  assert.equal(s.version, SAVE_VERSION);
});

test('déterminisme : même graine => même ville, même planning, même journée simulée', () => {
  const a = fresh();
  const b = fresh();
  assert.deepEqual(a.buildings.map((x) => `${x.name}:${x.x}:${x.y}`), b.buildings.map((x) => `${x.name}:${x.x}:${x.y}`));
  assert.deepEqual(a.agents.map((x) => x.name), b.agents.map((x) => x.name));
  assert.deepEqual(a.pnj.map((x) => `${x.name}:${x.job}:${x.homeId}`), b.pnj.map((x) => `${x.name}:${x.job}:${x.homeId}`));
  assert.deepEqual(JSON.stringify(a.plan), JSON.stringify(b.plan));
  for (const s of [a, b]) { assignMission(s, releve, 'flambeau'); tick(s, releve, 60_000 * 10, { offline: false }); }
  assert.equal(a.time, b.time);
  assert.equal(a.stats.tasksDone, b.stats.tasksDone);
  assert.equal(a.treasury, b.treasury);
  // Graine différente => ville différente
  const c = fresh('autre-graine');
  assert.notDeepEqual(a.buildings.map((x) => x.name), c.buildings.map((x) => x.name));
});

test('horloge : 1 min réelle = 1 h de jeu, 24 h = 1 jour, blocs Nuit/Aube/Jour/Soir', () => {
  const s = fresh();
  assert.equal(s.time, 8);
  tick(s, releve, 60_000, { offline: false }); // 60 s réelles = 1 h de jeu
  assert.equal(s.time, 9);
  tick(s, releve, 16 * MS_PER_GAME_HOUR, { offline: false }); // 16 h de jeu
  assert.equal(s.time, 1);
  assert.equal(s.day, 2);
  assert.deepEqual(BLOCKS.map((b) => b.id), ['nuit', 'aube', 'jour', 'soir']);
});

test('nuit ×3 : accélère uniquement le bloc Nuit', () => {
  const s = fresh();
  s.time = 1; // Nuit
  s.nightBoost = true;
  tick(s, releve, 60_000, { offline: false });
  assert.equal(s.time, 4, '60 s réelles = 3 h de jeu la nuit');
  s.time = 8; // Aube
  tick(s, releve, 60_000, { offline: false });
  assert.equal(s.time, 9, 'pas d’accélération hors nuit');
});

test('mission « Reprendre le flambeau » : tâches relues avec preuve réelle, chiffres intacts', () => {
  const s = fresh();
  const before = missionCards(s, releve);
  assert.equal(before.flambeau.tasksTotal, 40);
  assert.equal(before.flambeau.progress, 0);
  assert.equal(assignMission(s, releve, 'flambeau').ok, true);
  assert.equal(assignMission(s, releve, 'flambeau').ok, false);
  tick(s, releve, 60_000 * 14, { offline: false }); // 8 h -> 22 h : Aube, Jour, Soir
  assert.ok(s.stats.tasksDone > 0, 'des tâches doivent être relues après une journée de bureaux');
  const card = missionCards(s, releve);
  assert.equal(card.flambeau.tasksDone, s.stats.tasksDone);
  const relu = card.flambeau.tasks.filter((t) => t.relu);
  assert.ok(relu.length > 0);
  for (const t of relu) {
    assert.ok(t.by, 'un auteur doit être nommé');
    assert.ok(t.proof && t.proof.source, 'une preuve réelle doit être citée');
  }
  // Les chiffres réels affichés sont ceux du relevé, sans altération.
  for (const bureau of card.flambeau.bureaux) {
    for (const ch of bureau.chantiersList) {
      const ref = releve.chantiers.find((c) => c.id === ch.id);
      assert.deepEqual(ch.measured, ref.measured);
      assert.equal(ch.progress, ref.progress);
    }
  }
  const withProof = s.journal.filter((j) => j.actorId !== 'maire' && j.source && s.missions.flambeau.taskBy);
  assert.ok(withProof.some((j) => j.source.includes('/') || j.source.startsWith('http')));
  // Aucune tâche cochée sans passage dans le journal.
  const taskJournals = s.journal.filter((j) => /Preuve :/.test(j.text));
  assert.ok(taskJournals.length >= s.stats.tasksDone);
  // Retirer la mission arrête la relève.
  const done = s.stats.tasksDone;
  retireMission(s, releve, 'flambeau');
  tick(s, releve, 60_000 * 3, { offline: false });
  assert.equal(s.stats.tasksDone, done);
});

test('contrat « Hôpital de nuit » : constantes de la spec et bilan de nuit', () => {
  const s = fresh();
  const before = missionCards(s, releve).hopital;
  assert.equal(before.budget, CONTRACT_HOPITAL.budget);
  assert.equal(before.budget, 12_000);
  assert.equal(before.caregiversNeed, CONTRACT_HOPITAL.caregivers);
  assert.equal(before.caregiversNeed, 8);
  assert.equal(before.nightsTotal, 14);
  assert.equal(assignMission(s, releve, 'hopital').ok, true);
  const m = s.missions.hopital;
  assert.equal(m.deadlineDay, s.day + 14);
  assert.equal(m.reliabilityStart, s.reliability);
  // Une nuit complète : le bilan tombe à 6 h et le budget est consommé.
  s.time = 0;
  const beforeSpent = m.spent;
  tick(s, releve, 6 * MS_PER_GAME_HOUR, { offline: false });
  assert.ok(m.spent > beforeSpent, 'le budget du contrat se consomme');
  assert.ok(m.nightsCovered <= 1);
  assert.ok(s.journal.some((j) => /nuit (couverte|rouge)/i.test(j.text)), 'le bilan de nuit doit être journalisé à 6 h');
  const card = missionCards(s, releve).hopital;
  assert.equal(card.assigned, true);
  assert.ok(card.spent > 0 && card.spent <= card.budget + 5);
});

test('décrets : 2 charges chacun, effets réels, recharge horaire', () => {
  const s = fresh();
  const home = s.buildings.find((b) => b.type === 'logement');
  const bedsStart = s.buildings.filter((b) => b.type === 'logement').reduce((n, b) => n + b.beds, 0);
  assert.equal(useDecree(s, releve, 'logement').ok, true);
  assert.equal(s.buildings.filter((b) => b.type === 'logement').reduce((n, b) => n + b.beds, 0), bedsStart + 6);
  assert.equal(useDecree(s, releve, 'logement').ok, true);
  assert.equal(useDecree(s, releve, 'logement').ok, false);
  assert.equal(s.decrees.logement.charges, 0);
  assert.equal(useDecree(s, releve, 'primeNuit').ok, true);
  assert.equal(s.nightBonusNights, 2);
  assert.equal(useDecree(s, releve, 'primeNuit').ok, true);
  assert.equal(useDecree(s, releve, 'primeNuit').ok, false);
  // Recharge après rechargeHours heures de jeu.
  s.time = 10;
  tick(s, releve, DECREES.logement.rechargeHours * MS_PER_GAME_HOUR * 3, { offline: false });
  assert.ok(s.decrees.logement.charges >= 1);
  assert.ok(home);
});

test('coup de main : uniquement sur un bâtiment qui déborde, combo enchaîné', () => {
  const s = fresh();
  const b = s.buildings.find((x) => x.type !== 'logement' && x.type !== 'bureau');
  assert.equal(coupDeMain(s, releve, b.id).ok, false, 'pas de coup de main sans débordement');
  b.overflow = 2;
  const r1 = coupDeMain(s, releve, b.id);
  assert.equal(r1.ok, true);
  assert.equal(r1.combo, 1);
  const r2 = coupDeMain(s, releve, b.id);
  assert.equal(r2.ok, true);
  assert.equal(r2.combo, 2);
  assert.ok(r2.gain >= r1.gain);
  assert.equal(s.stats.coupsDeMain, 2);
  assert.equal(s.stats.bestCombo, 2);
  assert.ok(s.treasury > 24_000);
});

test('planning des patrons : couverture verte/rouge par bloc', () => {
  const s = fresh();
  assignMission(s, releve, 'hopital');
  computeServices(s, 2); // nuit
  for (const officeId of ['acquisition', 'source', 'nuit']) {
    const cov = s.plan.offices[officeId].coverage;
    for (const b of BLOCKS) {
      assert.ok(cov[b.id], `couverture manquante ${officeId}/${b.id}`);
      assert.equal(typeof cov[b.id].present, 'number');
      assert.equal(cov[b.id].ok, cov[b.id].present >= cov[b.id].need);
      if (cov[b.id].need > 0) assert.ok(cov[b.id].present >= 1, `${officeId} doit être couvert sur ${b.id}`);
    }
  }
  assert.equal(s.plan.pnj.coverage.nuit.need, 8);
  assert.equal(typeof s.plan.pnj.coverage.nuit.ok, 'boolean');
});

test('arbitrage d’un conflit remonté par le maire', () => {
  const s = fresh();
  assignMission(s, releve, 'flambeau');
  tick(s, releve, 6 * MS_PER_GAME_HOUR, { offline: false }); // 8 h -> 14 h
  assert.equal(s.conflicts.length, 1);
  const c = s.conflicts[0];
  assert.ok(c.title && c.options.length === 2);
  const beforeTreasury = s.treasury;
  const res = applyConflict(s, releve, c.id, c.options[0].id);
  assert.equal(res.ok, true);
  assert.equal(s.conflicts.length, 0);
  assert.equal(s.stats.conflictsResolved, 1);
  if (c.options[0].cost) assert.equal(s.treasury, beforeTreasury - c.options[0].cost);
  assert.ok(s.journal.some((j) => j.actorId === 'maire'));
});

test('absence hors ligne : rapport d’une page, gains plafonnés à 10 h', () => {
  const s = fresh();
  assignMission(s, releve, 'flambeau');
  assignMission(s, releve, 'hopital');
  s.lastTick = Date.now() - 2 * 3600 * 1000;
  const res = advance(s, releve, Date.now());
  assert.equal(res.offline, true);
  const r = res.report;
  assert.equal(r.absenceLabel, '2 h 00 min');
  assert.equal(r.slowed, false);
  assert.ok(r.mission.flambeau.gained > 0);
  assert.ok(r.mission.hopital.nightsCovered >= 1);
  assert.ok(r.vignettes.best.text && r.vignettes.worst.text && r.vignettes.life.text);
  assert.equal(typeof r.deltas.treasury, 'number');
  assert.equal(r.evidence.source, releve.source.repo);
  assert.ok(r.realAdvance.length > 0);
  assert.equal(s.lastReport.id, r.id);
  // Le temps hors ligne est consommé : un second appel immédiat ne crée pas de rapport.
  const again = advance(s, releve, Date.now());
  assert.equal(again.offline, false);
  // Au-delà de 10 h : plafond explicite.
  const s2 = fresh('cap');
  s2.lastTick = Date.now() - 15 * 3600 * 1000;
  const res2 = advance(s2, releve, Date.now());
  assert.equal(res2.report.slowed, true);
  assert.ok(res2.report.note.includes('10 h'));
  assert.ok(res2.report.simHours <= 600);
});

test('conscience relative : émerge des souvenirs vécus et change avec eux', () => {
  const s = fresh();
  const agent = s.agents.find((a) => a.kind === 'agent');
  const before = deriveConsciousness(agent);
  assert.equal(before.simulated, true);
  assert.ok(Array.isArray(before.traits) && before.traits.length > 0);
  assert.equal(typeof before.mayor, 'number');
  // La simulation ajoute des souvenirs datés.
  assignMission(s, releve, 'flambeau');
  tick(s, releve, 60_000 * 12, { offline: false });
  assert.ok(agent.memories.length > 0, 'un agent doit avoir des souvenirs datés');
  for (const m of agent.memories) {
    assert.equal(typeof m.day, 'number');
    assert.ok(m.text && m.text.length > 5);
    assert.ok(['work', 'patron', 'mayor', 'city', 'fatigue', 'life', 'relation'].includes(m.kind));
  }
  const afterWork = deriveConsciousness(agent);
  assert.ok(afterWork.narrative.length > 0);
  assert.ok(afterWork.narrative[0].when.startsWith('J'));
  // Un vécu négatif avec le maire fait baisser l'opinion ; un positif la fait monter.
  const sPos = fresh('mind');
  const sNeg = fresh('mind');
  const aPos = sPos.agents.find((a) => a.kind === 'patron');
  const aNeg = sNeg.agents.find((a) => a.kind === 'patron');
  const base = deriveConsciousness(aPos).mayor;
  aPos.memories.push({ day: 2, hour: 9, kind: 'mayor', text: 'Le maire a tenu sa promesse.', valence: 0.9, with: [] });
  aPos.memories.push({ day: 2, hour: 10, kind: 'mayor', text: 'Le maire a tenu sa promesse encore.', valence: 0.9, with: [] });
  aNeg.memories.push({ day: 2, hour: 9, kind: 'mayor', text: 'Le maire a refusé sans écouter.', valence: -0.9, with: [] });
  aNeg.memories.push({ day: 2, hour: 10, kind: 'mayor', text: 'Le maire a refusé encore.', valence: -0.9, with: [] });
  assert.ok(deriveConsciousness(aPos).mayor > base);
  assert.ok(deriveConsciousness(aNeg).mayor < base);
  const neg = deriveConsciousness(aNeg);
  assert.ok(neg.label.includes('Critique') || neg.label.includes('maire') || neg.mayor < base);
  // Relation : un souvenir partagé modifie les relations mutuelles.
  const team = sPos.agents.filter((a) => a.kind === 'agent');
  const [x, y] = team;
  x.memories.push({ day: 2, hour: 11, kind: 'relation', text: `Bonne journée avec ${y.name}.`, valence: 0.7, with: [y.id] });
  // remember() est la seule voie qui met à jour les relations ; on vérifie via un tick réel.
  const sRel = fresh('rel');
  assignMission(sRel, releve, 'flambeau');
  tick(sRel, releve, 60_000 * 6, { offline: false });
  assert.ok(sRel.agents.some((a) => Object.values(a.relations).some((v) => v > 0)));
});

test('sauvegarde JSON : aller-retour sans perte et reprise de la simulation', () => {
  const s = fresh();
  assignMission(s, releve, 'flambeau');
  tick(s, releve, 60_000 * 5, { offline: false });
  s.lastTick = Date.now() - 20_000;
  const raw = JSON.stringify(s);
  const copy = JSON.parse(raw);
  assert.equal(copy.version, SAVE_VERSION);
  assert.equal(copy.stats.tasksDone, s.stats.tasksDone);
  assert.equal(copy.agents.length, s.agents.length);
  const res = advance(copy, releve, Date.now());
  assert.equal(res.offline, false, 'moins de 45 s : pas de rapport d’absence');
  assert.ok(copy.time >= s.time);
  assert.ok(copy.agents.every((a) => Array.isArray(a.memories) && a.portrait.startsWith('data:image/svg+xml')));
});

test('prolifération : la ville grandit ou se vide selon les règles, jamais scriptée', () => {
  const s = fresh('growth');
  assignMission(s, releve, 'flambeau');
  const popBefore = s.agents.length + s.pnj.filter((p) => !p.left).length;
  const buildingsBefore = s.buildings.length;
  // 5 jours de jeu (5 × 24 h de jeu)
  for (let d = 0; d < 5; d += 1) tick(s, releve, 24 * MS_PER_GAME_HOUR, { offline: false });
  const popAfter = s.agents.length + s.pnj.filter((p) => !p.left).length;
  assert.ok(s.stats.opened + s.stats.arrivals + s.stats.births + s.stats.left > 0, 'la ville doit évoluer en 5 jours');
  assert.ok(s.buildings.length >= buildingsBefore);
  assert.ok(s.buildings.length <= 22, 'la grille borne la prolifération');
  assert.ok(popAfter >= 1 && popAfter <= 80);
  assert.ok(s.feed.some((f) => ['open', 'life', 'leave', 'close', 'task', 'mission'].includes(f.kind)));
  assert.ok(s.journal.length > 3);
  // Les bâtiments ouverts le sont sur des emplacements libres réels de la grille 12×12.
  for (const b of s.buildings) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 12.01 && b.y + b.h <= 12.01, `${b.name} hors grille`);
  }
  assert.ok(popBefore >= 20);
});
