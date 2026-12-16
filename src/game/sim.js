/**
 * Simulation de la ville : horloge 24 min, blocs, travail des bureaux sur les
 * chantiers réels du relevé, services des habitants, économie, croissance,
 * conflits, décrets, coup de main et simulation hors ligne.
 *
 * Aucun nom d'agent, aucun chiffre de relevé, aucune preuve n'est écrit ici :
 * tout vient de state (construit depuis releve.json) et des constantes de spec.
 */
import {
  BLOCKS,
  BLOCK_BY_ID,
  BUILDING_TYPES,
  CONTRACT_HOPITAL,
  DECREES,
  HOUSING_KINDS,
  MS_PER_GAME_HOUR,
  NEEDS,
  NIGHT_SPEED,
  OFFLINE_CAP_MS,
  OFFLINE_MIN_MS,
  PNJ_JOBS,
  WORK_UNITS_PER_TASK,
  blockOfHour,
} from './constants.js';
import { makeRng } from './rng.js';
import {
  clockLabel,
  deriveConsciousness,
  findAgent,
  logJournal,
  productivityOf,
  pushFeed,
  remember,
  rememberTeam,
} from './mind.js';
import { buildPlan, createPnj, makeBuildingPublic as makeBuildingForSim } from './world.js';

export const FLAMBEAU_TITLE = 'Reprendre le flambeau';
export const HOPITAL_TITLE = CONTRACT_HOPITAL.title;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round2 = (value) => Math.round(value * 100) / 100;

// ────────────────────────────────────────────────────────── planning & services
export function officeAgents(state, officeId, kind = 'agent') {
  return state.agents.filter((a) => a.officeId === officeId && a.kind === kind);
}

export function workingAgents(state, officeId, blockId) {
  return officeAgents(state, officeId).filter((a) => a.shiftBlocks.includes(blockId));
}

export function workingPnj(state, blockId, filter = () => true) {
  return state.pnj.filter((p) => !p.left && p.shiftBlocks.includes(blockId) && filter(p));
}

/** Calcule la couverture des besoins de la ville et la charge de chaque bâtiment. */
export function computeServices(state, hour) {
  const block = blockOfHour(hour);
  const population = state.agents.length + state.pnj.filter((p) => !p.left).length;
  const children = state.pnj.filter((p) => !p.left).reduce((n, p) => n + (p.children || 0), 0);
  const active = (type) => state.buildings.filter((b) => b.type === type && !b.closed);
  const demand = {
    logement: population,
    nourriture: population * 0.34,
    sante: population * (block.id === 'nuit' ? 0.075 : 0.05),
    transport: population * 0.2,
    ecole: block.id === 'aube' || block.id === 'jour' ? children * 0.45 : 0,
    loisirs: population * (block.id === 'soir' || block.id === 'nuit' ? 0.24 : 0.08),
    artisanat: population * 0.035,
  };
  const healthPresent =
    workingPnj(state, block.id, (p) => p.service === 'sante').length + (block.id === 'nuit' && state.nightBonusNights > 0 ? 2 : 0);
  const healthAllPresent = workingPnj(state, block.id, (p) => p.service === 'sante').length;

  const serviceOf = (building) => {
    if (building.type === 'commerce') return building.service || 'nourriture';
    if (building.type === 'usine') return 'artisanat';
    if (building.type === 'bar') return 'loisirs';
    if (building.type === 'hopital') return 'sante';
    if (building.type === 'ecole') return 'ecole';
    return null;
  };

  const capacityByService = {};
  const addCap = (service, amount) => {
    if (!service) return;
    capacityByService[service] = (capacityByService[service] || 0) + amount;
  };

  const buildingInfo = {};
  for (const b of state.buildings) {
    const service = serviceOf(b);
    let cap = 0;
    let staffOk = 1;
    if (b.type === 'hopital') {
      cap = healthPresent * 2;
      staffOk = clamp(healthPresent / 3, 0, 2);
    } else if (b.type === 'usine') {
      const workers = state.pnj.filter((p) => !p.left && p.workId === b.id && p.shiftBlocks.includes(block.id)).length;
      staffOk = b.capacity ? clamp(workers / b.capacity, 0, 1.3) : 0;
      cap = b.capacity * 2.6 * staffOk;
      if (block.id === 'nuit') cap *= 0.25;
    } else if (b.type === 'commerce' || b.type === 'bar' || b.type === 'ecole') {
      const workers = state.pnj.filter((p) => !p.left && p.workId === b.id && p.shiftBlocks.includes(block.id)).length;
      staffOk = clamp(workers / Math.max(1, BUILDING_TYPES[b.type].jobs), 0.35, 1.25);
      cap = b.capacity * staffOk;
      if (b.type === 'bar' && (block.id === 'soir' || block.id === 'nuit')) cap *= 1.25;
      if (b.type === 'bar' && !(block.id === 'soir' || block.id === 'nuit')) cap *= 0.35;
      if (b.type === 'commerce' && block.id === 'nuit') cap *= 0.3;
      if (b.type === 'ecole' && !(block.id === 'aube' || block.id === 'jour')) cap = 0;
    } else if (b.type === 'logement') {
      cap = b.beds;
    } else if (b.type === 'bureau') {
      cap = 0;
    }
    if (b.boostUntil && b.boostUntil > Date.now()) cap *= 1.45;
    buildingInfo[b.id] = { cap, service, staffOk, workers: staffOk, load: 0 };
    addCap(service, cap);
  }
  // Le bureau fait vivre la santé ? non : seul l'hôpital et la pharmacie comptent.
  if (block.id === 'nuit') {
    // Le bar et l'hôpital tournent la nuit ; les autres services sont au ralenti.
  }

  const coverage = {};
  for (const need of Object.keys(NEEDS)) {
    const d = demand[need] || 0;
    if (need === 'transport') {
      coverage[need] = { demand: round2(d), capacity: round2(d * 0.85), ratio: 0.85, ok: true };
      continue;
    }
    if (need === 'logement') {
      const beds = state.buildings.filter((b) => b.type === 'logement' && !b.closed).reduce((n, b) => n + b.beds, 0);
      coverage[need] = { demand: d, capacity: beds, ratio: beds ? clamp(beds / Math.max(1, d), 0, 1.2) : 0, ok: beds >= d };
      continue;
    }
    const cap = capacityByService[need] || 0;
    coverage[need] = {
      demand: round2(d),
      capacity: round2(cap),
      ratio: d > 0 ? clamp(cap / d, 0, 1.2) : 1,
      ok: cap >= d,
    };
  }

  // Charge de chaque bâtiment + débordement + recettes.
  let income = 0;
  let clientsLostHour = 0;
  for (const b of state.buildings) {
    if (b.closed) continue;
    const info = buildingInfo[b.id];
    if (b.type === 'hopital') {
      const d = demand.sante;
      const share = capacityByService.sante > 0 ? info.cap / capacityByService.sante : 0;
      info.load = round2(d * share);
      if (healthAllPresent <= 0) info.load = 0;
      const served = Math.min(info.load, info.cap);
      if (info.load > info.cap + 0.4) {
        b.overflow += 1;
        b.overflowTotal += 1;
        b.clientsLost += info.load - info.cap;
        clientsLostHour += info.load - info.cap;
      } else b.overflow = Math.max(0, b.overflow - 0.6);
      b.clientsServed += served;
      income += served * 1.1;
    } else if (info.service) {
      const d = demand[info.service] || 0;
      const share = capacityByService[info.service] > 0 ? info.cap / capacityByService[info.service] : 0;
      info.load = round2(d * share);
      const served = Math.min(info.load, info.cap);
      if (d > 0 && info.cap > 0 && info.load > info.cap + 0.3) {
        b.overflow = (b.overflow || 0) + 1;
        b.overflowTotal = (b.overflowTotal || 0) + 1;
        b.clientsLost += info.load - info.cap;
        clientsLostHour += info.load - info.cap;
      } else {
        b.overflow = Math.max(0, (b.overflow || 0) - 0.6);
      }
      b.clientsServed += served;
      if (b.type === 'commerce') income += served * 3;
      else if (b.type === 'bar') income += served * (block.id === 'nuit' || block.id === 'soir' ? 4.5 : 3);
      else if (b.type === 'usine') income += served * 2.2;
      else if (b.type === 'ecole') income += served * 0.9;
    } else if (b.type === 'logement') {
      info.load = b.occupants.length;
      b.overflow = 0;
    } else if (b.type === 'bureau') {
      info.load = workingAgents(state, 'acquisition', block.id).length + workingAgents(state, 'source', block.id).length + workingAgents(state, 'nuit', block.id).length;
      b.overflow = 0;
    }
  }
  const openBuildings = state.buildings.filter((b) => !b.closed).length;
  const activeAgents = state.agents.filter((a) => a.kind === 'agent' && a.shiftBlocks.includes(block.id)).length;
  const activePnj = workingPnj(state, block.id).length;
  const costs = round2(activeAgents * 2.2 + activePnj * 1.5 + openBuildings * 0.5);

  state.services = { hour, block: block.id, demand, coverage, healthPresent, healthAllPresent, income: round2(income), costs, clientsLostHour: round2(clientsLostHour) };
  state.housing = {
    beds: state.buildings.filter((b) => b.type === 'logement' && !b.closed).reduce((n, b) => n + b.beds, 0),
    occupied: state.buildings.filter((b) => b.type === 'logement' && !b.closed).reduce((n, b) => n + b.occupants.length, 0),
  };
  state.plan.pnj = state.plan.pnj || { shifts: {}, coverage: {} };
  const hopitalMission = state.missions.hopital.assigned && !state.missions.hopital.completed;
  for (const blockDef of BLOCKS) {
    if (blockDef.id === block.id) {
      state.plan.pnj.coverage[blockDef.id] = {
        present: hopitalMission && blockDef.id === 'nuit' ? healthPresent : workingPnj(state, blockDef.id).length,
        need: blockDef.id === 'nuit' ? (hopitalMission ? CONTRACT_HOPITAL.caregivers : CONTRACT_HOPITAL.baselineCaregivers) : 4,
        ok: blockDef.id === 'nuit' ? healthPresent >= (hopitalMission ? CONTRACT_HOPITAL.caregivers : CONTRACT_HOPITAL.baselineCaregivers) : workingPnj(state, blockDef.id).length >= 4,
        health: blockDef.id === 'nuit',
      };
    }
  }
  return state.services;
}

// ─────────────────────────────────────────────────────────────── missions
export function assignMission(state, releve, id) {
  if (id === 'flambeau') {
    const m = state.missions.flambeau;
    if (m.assigned) return { ok: false, reason: 'déjà donnée' };
    m.assigned = true;
    const tasks = state.stats.tasksTotal;
    logJournal(state, state.mayor, `Mission « ${FLAMBEAU_TITLE} » acceptée : ${releve.chantiers.length} chantiers réels, ${tasks} tâches à relire dans les bureaux.`, { tone: 'good', source: releve.source.repo });
    pushFeed(state, { kind: 'mission', text: `Mission lancée : ${FLAMBEAU_TITLE}`, valence: 0.4 });
    for (const officeId of ['acquisition', 'source', 'nuit']) {
      rememberTeam(state, officeId, { kind: 'work', text: `${state.mayor.name} nous confie la reprise « ${FLAMBEAU_TITLE} » : relire les preuves réelles du dépôt.`, valence: 0.4 });
    }
    return { ok: true };
  }
  if (id === 'hopital') {
    const m = state.missions.hopital;
    if (m.assigned) return { ok: false, reason: 'déjà donnée' };
    m.assigned = true;
    m.completed = false;
    m.startedDay = state.day;
    m.deadlineDay = state.day + CONTRACT_HOPITAL.days;
    m.reliabilityStart = state.reliability;
    m.spent = 0;
    m.nightsCovered = 0;
    m.nightHoursOk = 0;
    m.currentNightOk = 0;
    m.progress = 0;
    const objective = `${CONTRACT_HOPITAL.caregivers} soignants sur le bloc ${BLOCK_BY_ID[CONTRACT_HOPITAL.block].range}, fiabilité du quartier +${CONTRACT_HOPITAL.reliabilityTarget} %, ${CONTRACT_HOPITAL.days} jours, ${CONTRACT_HOPITAL.budget.toLocaleString('fr-FR')} €`;
    logJournal(state, state.mayor, `Mission « ${HOPITAL_TITLE} » signée : ${objective}. Je réquisitionne l’hôpital et je fais venir des soignants.`, { tone: 'good' });
    pushFeed(state, { kind: 'mission', text: `Contrat signé : ${HOPITAL_TITLE}`, valence: 0.4 });
    rememberTeam(state, 'nuit', { kind: 'work', text: `Le contrat « ${HOPITAL_TITLE} » arrive dans nos murs : il faut tenir la nuit.`, valence: 0.25 });
    return { ok: true };
  }
  return { ok: false, reason: 'mission inconnue' };
}

export function retireMission(state, id) {
  const m = state.missions[id];
  if (!m || !m.assigned) return { ok: false };
  m.assigned = false;
  if (id === 'hopital') m.completed = false;
  if (id === 'flambeau') m.completed = m.completed;
  logJournal(state, state.mayor, `Le joueur retire la mission « ${id === 'flambeau' ? FLAMBEAU_TITLE : HOPITAL_TITLE} ». Je réorganise les équipes.`, { tone: 'warn' });
  pushFeed(state, { kind: 'mission', text: `Mission retirée : ${id === 'flambeau' ? FLAMBEAU_TITLE : HOPITAL_TITLE}`, valence: -0.2 });
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────── conflits
const CONFLICT_OPTIONS = {
  'bus-nuit': [
    { id: 'accorder', label: 'Accorder la ligne de bus de nuit (600 €)', cost: 600, tone: 'good' },
    { id: 'refuser', label: 'Maintenir le bus de jour seulement', cost: 0, tone: 'warn' },
  ],
  'hopital-renfort': [
    { id: 'recruter', label: 'Recruter 2 soignants en urgence (1 200 €)', cost: 1200, tone: 'good' },
    { id: 'reduire', label: 'Réduire la cible de la nuit', cost: 0, tone: 'warn' },
  ],
  'permis-dortoir': [
    { id: 'financer', label: 'Débloquer 900 € pour le permis', cost: 900, tone: 'good' },
    { id: 'refuser', label: 'Refuser le permis (budget)', cost: 0, tone: 'warn' },
  ],
  'plainte-quartier': [
    { id: 'renfort', label: 'Financer un renfort (400 €)', cost: 400, tone: 'good' },
    { id: 'laisser', label: 'Laisser le marché réguler', cost: 0, tone: 'warn' },
  ],
};

function raiseConflict(state, releve, conflict, ctx) {
  if (state.conflicts.some((c) => c.id === conflict.id)) return;
  if (!ctx.offline && state.conflicts.length >= 1) return; // le maire remonte un conflit à la fois
  const options = CONFLICT_OPTIONS[conflict.kind] || [];
  const entry = {
    id: conflict.id,
    kind: conflict.kind,
    day: state.day,
    hour: Math.floor(state.time) % 24,
    title: conflict.title,
    text: conflict.text,
    buildingId: conflict.buildingId || null,
    options,
  };
  if (ctx.offline) {
    // Le maire tranche seul en l'absence du joueur, selon sa politique.
    const costly = options.find((o) => o.cost > 0);
    const free = options.find((o) => o.cost === 0);
    const canPay = costly && state.treasury > costly.cost * 2.2 && state.treasury > 2500;
    const chosen = canPay ? costly : free;
    const refusal = !canPay && costly ? { title: conflict.title, reason: conflict.kind === 'permis-dortoir' ? 'budget' : 'prudence budgétaire' } : null;
    applyConflictEffect(state, releve, entry, chosen, ctx, refusal);
    ctx.mayorRefusals = ctx.mayorRefusals || [];
    if (refusal) ctx.mayorRefusals.push(refusal);
    ctx.events.push({ kind: 'mayor', valence: canPay ? 0.3 : -0.2, text: `le maire a tranché seul : ${chosen.label}${refusal ? ' (' + refusal.reason + ')' : ''}` });
    return;
  }
  state.conflicts.push(entry);
  logJournal(state, state.mayor, `Je remonte au joueur : ${conflict.title}. ${conflict.text}`, { tone: 'warn' });
  pushFeed(state, { kind: 'conflict', text: `Conflit remonté : ${conflict.title}`, valence: -0.1 });
}

export function applyConflict(state, releve, conflictId, optionId) {
  const index = state.conflicts.findIndex((c) => c.id === conflictId);
  if (index < 0) return { ok: false, reason: 'conflit inconnu' };
  const conflict = state.conflicts[index];
  const option = conflict.options.find((o) => o.id === optionId);
  if (!option) return { ok: false, reason: 'option inconnue' };
  state.conflicts.splice(index, 1);
  state.stats.conflictsResolved += 1;
  applyConflictEffect(state, releve, conflict, option, { events: [] }, null);
  return { ok: true, conflict, option };
}

function officeLabel(releve, id) {
  return releve.roster.offices.find((o) => o.id === id)?.label || id;
}

function applyConflictEffect(state, releve, conflict, option, ctx, refusal) {
  const mayor = state.mayor;
  const kind = conflict.kind;
  if (option && option.cost) state.treasury -= option.cost;
  const accepted = ['accorder', 'recruter', 'financer', 'renfort'].includes(option?.id);
  if (kind === 'bus-nuit') {
    if (accepted) {
      state.popularity = clamp(state.popularity + 2, 0, 100);
      state.reliability = clamp(state.reliability + 2, 0, 100);
      rememberTeam(state, 'nuit', { kind: 'mayor', text: 'Le maire a accordé la ligne de bus de nuit : on peut rentrer sans s’épuiser.', valence: 0.5 });
      rememberTeam(state, 'source', { kind: 'mayor', text: `Le bus de nuit est accordé au ${officeLabel(releve, 'nuit')} ; le budget est serré mais la ville tient.`, valence: 0.15 });
    } else {
      state.popularity = clamp(state.popularity - 2, 0, 100);
      state.reliability = clamp(state.reliability - 1, 0, 100);
      rememberTeam(state, 'nuit', { kind: 'mayor', text: 'Le maire a refusé le bus de nuit ; rentrer à pied épuise l’équipe.', valence: -0.5 });
      rememberTeam(state, 'source', { kind: 'mayor', text: 'Le maire a dit non au bus de nuit : prudence budgétaire.', valence: 0.05 });
    }
    logJournal(state, mayor, accepted ? `J’accorde la ligne de bus de nuit : le ${officeLabel(releve, 'nuit')} pourra tenir sans s’épuiser.` : 'Je refuse la ligne de bus de nuit : le budget ne le permet pas cette semaine.', { tone: accepted ? 'good' : 'warn' });
  } else if (kind === 'hopital-renfort') {
    if (accepted) {
      for (let i = 0; i < 2; i += 1) {
        const rng = makeRng(state.seed, `renfort-${state.counters.pnj}-${i}`);
        const pnj = createPnj(state, rng, { job: PNJ_JOBS.find((j) => j.id === 'soignant') });
        pnj.workId = state.buildings.find((b) => b.type === 'hopital' && !b.closed)?.id || null;
        if (pnj.workId) state.buildings.find((b) => b.id === pnj.workId).workers.push(pnj.id);
        pnj.shiftBlocks = ['nuit'];
      }
      state.reliability = clamp(state.reliability + 3, 0, 100);
      rememberTeam(state, 'nuit', { kind: 'mayor', text: 'Deux soignants de plus : le maire a entendu la demande de l’hôpital.', valence: 0.5 });
      logJournal(state, mayor, 'J’ouvre un crédit pour recruter deux soignants : la nuit devient tenable.', { tone: 'good' });
      if (ctx.events) ctx.events.push({ kind: 'hospital', valence: 0.5, text: '2 soignants recrutés pour l’hôpital de nuit' });
    } else {
      state.popularity = clamp(state.popularity - 3, 0, 100);
      state.reliability = clamp(state.reliability - 2, 0, 100);
      rememberTeam(state, 'nuit', { kind: 'mayor', text: 'Le maire réduit la cible de la nuit : on doit faire plus avec moins.', valence: -0.5 });
      logJournal(state, mayor, 'Je réduis la cible de soignants cette nuit : pas de crédit supplémentaire.', { tone: 'warn' });
      if (ctx.events) ctx.events.push({ kind: 'hospital', valence: -0.4, text: 'cible de nuit réduite faute de crédit' });
    }
  } else if (kind === 'permis-dortoir') {
    if (accepted) {
      const target = state.buildings.filter((b) => b.type === 'logement' && !b.closed).sort((a, b) => b.occupants.length - a.occupants.length)[0];
      if (target) target.beds += 8;
      logJournal(state, mayor, 'Je signe le permis du dortoir : huit lits de plus pour loger les travailleurs.', { tone: 'good' });
      rememberTeam(state, 'acquisition', { kind: 'mayor', text: 'Le maire a signé le permis du dortoir : les nouveaux auront un lit.', valence: 0.4 });
      if (ctx.events) ctx.events.push({ kind: 'mayor', valence: 0.4, text: 'permis du dortoir signé (+8 lits)' });
    } else {
      state.popularity = clamp(state.popularity - 1, 0, 100);
      logJournal(state, mayor, 'Je refuse le permis du 3e dortoir : le budget ne le permet pas.', { tone: 'warn' });
      if (ctx.events) ctx.events.push({ kind: 'mayor', valence: -0.3, text: 'le maire a refusé le permis du dortoir (budget)' });
    }
  } else if (kind === 'plainte-quartier') {
    const building = state.buildings.find((b) => b.id === conflict.buildingId);
    if (accepted && building) {
      building.overflow = 0;
      building.boostUntil = Date.now() + 2 * MS_PER_GAME_HOUR;
      building.extraCapacity = (building.extraCapacity || 0) + 4;
      state.popularity = clamp(state.popularity + 1.5, 0, 100);
      logJournal(state, mayor, `J’accorde un renfort à ${building.name} : les habitants arrêtent de faire la queue.`, { tone: 'good' });
      if (ctx.events) ctx.events.push({ kind: 'city', valence: 0.35, text: `renfort accordé à ${building.name}` });
    } else if (building) {
      building.clientsLost += 6;
      state.stats.clientsLost += 6;
      state.popularity = clamp(state.popularity - 3, 0, 100);
      logJournal(state, mayor, `Je laisse ${building.name} se réguler seul : la plainte de quartier reste ouverte.`, { tone: 'warn' });
      if (ctx.events) ctx.events.push({ kind: 'city', valence: -0.45, text: `plainte de quartier à ${building.name}` });
      rememberTeam(state, 'source', { kind: 'city', text: `Le quartier se plaint de ${building.name} : le maire n’a rien fait.`, valence: -0.3 });
    }
  }
  if (option) {
    pushFeed(state, { kind: 'decision', text: `Arbitrage : ${conflict.title} → ${option.label}`, valence: accepted ? 0.3 : -0.2 });
  }
}

function checkConflicts(state, releve, hour, ctx) {
  if (state.conflicts.length >= 1 && !ctx.offline) return;
  const mFl = state.missions.flambeau;
  const mHo = state.missions.hopital;
  if (mFl.assigned && !mFl.completed && state.day === 1 && hour === 14) {
    raiseConflict(state, releve, {
      id: 'bus-nuit-1',
      kind: 'bus-nuit',
      title: 'Ligne de bus de nuit',
      text: `Le patron du ${officeLabel(releve, 'nuit')} et celui du ${officeLabel(releve, 'source')} se disputent la ligne de bus de nuit (600 €).`,
    }, ctx);
    return;
  }
  if (mHo.assigned && !mHo.completed && hour === 2 && blockOfHour(2).id === 'nuit') {
    const s = state.services;
    const ok = s && s.healthPresent >= CONTRACT_HOPITAL.caregivers;
    const today = `hopital-renfort-${state.day}`;
    if (!ok && !state.conflicts.some((c) => c.id === today) && !(state.counters['lastHospitalConflict'] === state.day)) {
      state.counters.lastHospitalConflict = state.day;
      raiseConflict(state, releve, {
        id: today,
        kind: 'hopital-renfort',
        title: 'Renfort pour l’hôpital de nuit',
        text: `Seulement ${s ? s.healthPresent : 0} soignants sur ${CONTRACT_HOPITAL.caregivers} cette nuit. Le maire demande s’il faut recruter.`,
      }, ctx);
      return;
    }
  }
  if (state.day >= 2 && state.treasury < 5200 && !state.conflicts.some((c) => c.kind === 'permis-dortoir') && state.counters.lastPermitConflict !== state.day) {
    state.counters.lastPermitConflict = state.day;
    raiseConflict(state, releve, {
      id: `permis-dortoir-${state.day}`,
      kind: 'permis-dortoir',
      title: 'Permis du 3e dortoir',
      text: 'Le maire refuse de signer le permis du 3e dortoir sans votre accord : le budget est tendu.',
    }, ctx);
    return;
  }
  const crowded = state.buildings.find((b) => !b.closed && b.type !== 'logement' && b.type !== 'bureau' && b.overflow >= 3);
  if (crowded && !state.conflicts.some((c) => c.kind === 'plainte-quartier') && crowded.lastComplaint !== state.day) {
    crowded.lastComplaint = state.day;
    raiseConflict(state, releve, {
      id: `plainte-${crowded.id}-${state.day}`,
      kind: 'plainte-quartier',
      buildingId: crowded.id,
      title: `Plainte de quartier : ${crowded.name}`,
      text: `${crowded.name} déborde depuis ${crowded.overflow} h. Les habitants demandent un arbitrage.`,
    }, ctx);
  }
}

// ─────────────────────────────────────────────────── décrets & coup de main
export function useDecree(state, releve, id) {
  const def = DECREES[id];
  const slot = state.decrees[id];
  if (!def || !slot) return { ok: false, reason: 'décret inconnu' };
  if (slot.charges <= 0) return { ok: false, reason: 'aucune charge disponible' };
  if (id === 'logement') {
    const targets = state.buildings.filter((b) => b.type === 'logement' && !b.closed);
    if (!targets.length) return { ok: false, reason: 'aucun logement' };
    const target = targets.sort((a, b) => b.occupants.length / Math.max(1, b.beds) - a.occupants.length / Math.max(1, a.beds))[0];
    target.beds += 6;
    slot.charges -= 1;
    state.popularity = clamp(state.popularity + 1, 0, 100);
    logJournal(state, state.mayor, `Décret logement : ${target.name} ouvre 6 lits d’urgence.`, { tone: 'good' });
    pushFeed(state, { kind: 'decree', text: `Décret logement — +6 lits à ${target.name}`, valence: 0.5, buildingId: target.id });
    rememberTeam(state, 'source', { kind: 'mayor', text: 'Le maire a débloqué 6 lits d’urgence : la ville respire.', valence: 0.35 });
    return { ok: true, target: target.id, text: `+6 lits · ${target.name}` };
  }
  if (id === 'primeNuit') {
    state.nightBonusNights = 2;
    slot.charges -= 1;
    state.popularity = clamp(state.popularity + 0.5, 0, 100);
    logJournal(state, state.mayor, 'Décret prime de nuit : deux soignants de renfort pour les deux prochaines nuits.', { tone: 'good' });
    pushFeed(state, { kind: 'decree', text: 'Décret prime de nuit — +2 soignants cette nuit', valence: 0.5 });
    rememberTeam(state, 'nuit', { kind: 'mayor', text: 'Le maire a signé la prime de nuit : on ne sera pas seuls cette nuit.', valence: 0.45 });
    return { ok: true, text: 'Prime de nuit active 2 nuits' };
  }
  return { ok: false };
}

export function coupDeMain(state, releve, buildingId) {
  const building = state.buildings.find((b) => b.id === buildingId);
  if (!building || building.closed) return { ok: false, reason: 'bâtiment fermé' };
  const now = Date.now();
  if (!state.coup) state.coup = { combo: 0, lastAt: 0, buildingId: null };
  if (building.overflow <= 0 && !(building.boostUntil && building.boostUntil > now)) {
    return { ok: false, reason: 'ce bâtiment ne déborde pas' };
  }
  const chained = state.coup.buildingId === buildingId && now - state.coup.lastAt < 1600;
  state.coup.combo = chained ? state.coup.combo + 1 : 1;
  state.coup.lastAt = now;
  state.coup.buildingId = buildingId;
  const combo = state.coup.combo;
  const taken = Math.min(combo, 10) * 2;
  const gain = Math.max(1, Math.round(combo * 0.8 + taken * 0.2));
  building.boostUntil = now + 6000;
  building.overflow = Math.max(0, building.overflow - 0.8 - combo * 0.2);
  state.treasury += gain;
  state.popularity = clamp(state.popularity + 0.12, 0, 100);
  state.stats.coupsDeMain += 1;
  state.stats.bestCombo = Math.max(state.stats.bestCombo, combo);
  if (combo % 4 === 0) {
    pushFeed(state, { kind: 'coup', text: `Coup de main ×${combo} chez ${building.name}`, valence: 0.25, buildingId });
  }
  return { ok: true, combo, taken, gain, buildingId, text: `+${gain} € · ${taken} clients` };
}

// ─────────────────────────────────────────────────────── croissance & ville
function relookupWorkers(state) {
  // Réattribue les habitants sans travail à un bâtiment ouvert correspondant.
  for (const pnj of state.pnj) {
    if (pnj.left) continue;
    const current = state.buildings.find((b) => b.id === pnj.workId && !b.closed);
    if (current) continue;
    pnj.workId = null;
    const jobDef = PNJ_JOBS.find((j) => j.id === pnj.job);
    if (!jobDef?.building) continue;
    let candidates = state.buildings.filter((b) => b.type === jobDef.building && !b.closed);
    if (jobDef.building === 'commerce') {
      const exact = candidates.find((b) => b.service === pnj.service);
      if (exact) candidates = [exact];
    }
    if (!candidates.length) continue;
    candidates.sort((a, b) => a.workers.length - b.workers.length);
    pnj.workId = candidates[0].id;
    candidates[0].workers.push(pnj.id);
  }
}

function openBuilding(state, releve, type, ctx) {
  if (!state.freeSlots || !state.freeSlots.length) return null;
  const slot = state.freeSlots.shift();
  const rng = makeRng(state.seed, `open-${state.day}-${type}-${state.counters.building}`);
  const spec = { type };
  if (type === 'logement') spec.kind = rng.pick(['chambre', 'appartement', 'dortoir']);
  if (type === 'commerce') spec.kind = rng.pick(['boulangerie', 'superette', 'pharmacie', 'librairie', 'epicerie']);
  const cost = type === 'hopital' ? 1600 : type === 'logement' ? 900 : 700;
  state.treasury -= cost;
  const b = makeBuildingForSim(state, spec, slot, rng);
  state.stats.opened += 1;
  logJournal(state, state.mayor, `Le maire ouvre ${b.name} (${cost.toLocaleString('fr-FR')} €) : la ville grandit et les besoins suivent.`, { tone: 'good' });
  pushFeed(state, { kind: 'open', text: `Ouverture : ${b.name}`, valence: 0.45, buildingId: b.id });
  rememberTeam(state, 'source', { kind: 'city', text: `Nouveau bâtiment dans la ville : ${b.name}.`, valence: 0.3 });
  if (ctx?.events) ctx.events.push({ kind: 'open', valence: 0.5, text: `ouverture de ${b.name}` });
  relookupWorkers(state);
  return b;
}

function onNewDay(state, releve, ctx) {
  const day = state.day;
  // Décrets : rien à réinitialiser ici (recharge horaire).
  // Bilan des bâtiments et fermetures.
  for (const b of state.buildings) {
    if (b.closed) continue;
    const net = (b.clientsServed > 0 ? 1 : 0) - (b.type === 'logement' || b.type === 'bureau' ? 0 : 1);
    b.lossDays = b.type !== 'logement' && b.type !== 'bureau' && b.clientsServed === 0 && day > 2 ? (b.lossDays || 0) + 1 : 0;
    if (b.lossDays >= 3 && state.treasury < 0) {
      b.closed = true;
      state.stats.closed += 1;
      logJournal(state, state.mayor, `Je ferme ${b.name} : plus personne ne peut y travailler, le budget ne suit plus.`, { tone: 'warn' });
      pushFeed(state, { kind: 'close', text: `Fermeture : ${b.name}`, valence: -0.5 });
      if (ctx?.events) ctx.events.push({ kind: 'close', valence: -0.55, text: `fermeture de ${b.name}` });
      relookupWorkers(state);
    }
    b.clientsServed = 0;
  }

  // Soignants de l'hôpital de nuit : le maire recrute tant qu'il en manque.
  const mHo = state.missions.hopital;
  if (mHo.assigned && !mHo.completed) {
    const health = state.pnj.filter((p) => !p.left && p.service === 'sante');
    if (health.length < CONTRACT_HOPITAL.caregivers + 1 && state.treasury > 300) {
      const rng = makeRng(state.seed, `hopital-hire-${day}`);
      const pnj = createPnj(state, rng, { job: PNJ_JOBS.find((j) => j.id === rng.chance(0.5) ? 'soignant' : 'aide-soignant') });
      pnj.workId = state.buildings.find((b) => b.type === 'hopital' && !b.closed)?.id || null;
      if (pnj.workId) state.buildings.find((b) => b.id === pnj.workId).workers.push(pnj.id);
      pnj.shiftBlocks = ['nuit'];
      logJournal(state, state.mayor, `${pnj.name} arrive pour renforcer l’hôpital de nuit (${pnj.jobLabel}).`, { tone: 'good' });
      pushFeed(state, { kind: 'life', text: `${pnj.name}, ${pnj.jobLabel}, arrive en ville`, valence: 0.3 });
      if (ctx?.events) ctx.events.push({ kind: 'life', valence: 0.3, text: `${pnj.name} (${pnj.jobLabel}) est arrivé·e pour l’hôpital de nuit`, pnjId: pnj.id });
    }
  }

  // Croissance : la ville attire et fait naître du monde si les besoins sont couverts.
  const s = state.services && state.services.hour === day ? state.services : computeServices(state, state.time);
  const cov = s.coverage || {};
  const ratios = Object.values(cov).map((c) => c.ratio ?? 0);
  const avgCoverage = ratios.reduce((a, b) => a + b, 0) / Math.max(1, ratios.length);
  const housing = state.housing || { beds: 0, occupied: 0 };
  const spare = housing.beds - housing.occupied;
  const pop = state.agents.length + state.pnj.filter((p) => !p.left).length;
  const attractiveness = clamp(Math.round(avgCoverage * 55 + (state.popularity / 100) * 30 + (state.treasury > 0 ? 15 : -10)), 0, 100);
  state.attractiveness = attractiveness;

  const wantGrowth = avgCoverage >= 0.62 && state.popularity >= 40 && state.treasury > 400 && spare >= 1;
  if (wantGrowth && state.day > 1) {
    const arrivals = Math.min(spare, 1 + (avgCoverage > 0.86 ? 1 : 0) + (state.stats.arrivals + state.stats.births > 0 && day % 3 === 0 ? 1 : 0));
    for (let i = 0; i < arrivals; i += 1) {
      const rng = makeRng(state.seed, `growth-${day}-${i}`);
      const needs = Object.entries(cov).sort((a, b) => a[1].ratio - b[1].ratio);
      const weakest = needs[0]?.[0];
      let job = rng.pick(PNJ_JOBS);
      if (weakest === 'sante') job = PNJ_JOBS.find((j) => j.id === 'soignant');
      else if (weakest === 'nourriture') job = PNJ_JOBS.find((j) => j.id === rng.chance(0.5) ? 'boulanger' : 'vendeur');
      else if (weakest === 'ecole') job = PNJ_JOBS.find((j) => j.id === 'enseignant');
      else if (weakest === 'artisanat') job = PNJ_JOBS.find((j) => j.id === 'ouvrier');
      else if (weakest === 'loisirs') job = PNJ_JOBS.find((j) => j.id === rng.chance(0.5) ? 'serveur' : 'libraire');
      const isBirth = rng.chance(0.35);
      const pnj = createPnj(state, rng, { job, children: isBirth ? 1 : rng.chance(0.4) ? rng.int(1, 2) : 0 });
      pnj.arrivedDay = day;
      state.stats.arrivals += 1;
      if (isBirth) state.stats.births += 1;
      const text = isBirth ? `${pnj.name} naît dans le quartier — ${pnj.jobLabel} plus tard` : `${pnj.name}, ${pnj.jobLabel}, s’installe en ville`;
      logJournal(state, state.mayor, `${text}. ${spare - i - 1} lit(s) libre(s).`, { tone: 'good' });
      pushFeed(state, { kind: 'life', text, valence: 0.55, buildingId: pnj.homeId });
      if (ctx?.events) ctx.events.push({ kind: 'life', valence: 0.6, text: `${text} (logé à ${state.buildings.find((b) => b.id === pnj.homeId)?.name || 'la ville'})`, pnjId: pnj.id });
      state.agents.slice(0, 6).forEach((a) => remember(state, a.id, { kind: 'city', text: `Un nouveau visage dans la ville : ${pnj.name}, ${pnj.jobLabel}.`, valence: 0.35, with: [pnj.id] }));
    }
  } else if ((!wantGrowth && spare < 1) || state.popularity < 24 || state.treasury < -1800) {
    // Ville mal gérée : les habitants s'en vont.
    const leavers = state.pnj.filter((p) => !p.left).sort((a, b) => a.mood - b.mood).slice(0, state.treasury < -1800 ? 2 : 1);
    for (const pnj of leavers) {
      if (pnj.mood > 42 && spare >= 1 && state.popularity >= 24) continue;
      pnj.left = true;
      state.stats.left += 1;
      for (const b of state.buildings) {
        b.occupants = b.occupants.filter((id) => id !== pnj.id);
        b.workers = b.workers.filter((id) => id !== pnj.id);
      }
      const reason = spare < 1 ? 'plus de lit libre' : state.treasury < -1800 ? 'plus de travail' : 'quartier délaissé';
      const text = `${pnj.name} (${pnj.jobLabel}) déménage en ville voisine : ${reason}`;
      logJournal(state, state.mayor, `${text}. Je perds un habitant et un électeur.`, { tone: 'bad' });
      pushFeed(state, { kind: 'leave', text, valence: -0.65 });
      if (ctx?.events) ctx.events.push({ kind: 'leave', valence: -0.7, text, pnjId: pnj.id });
      if (ctx?.lifeChanges) ctx.lifeChanges.push({ pnjId: pnj.id, name: pnj.name, text, delta: -30 });
      rememberTeam(state, 'source', { kind: 'city', text: `Un habitant est parti : ${pnj.name} n’avait plus de quoi rester (${reason}).`, valence: -0.4 }, { withIds: [pnj.id] });
    }
  }

  // Prolifération : ouvrir le service qui manque quand la ville grandit.
  if (state.day > 1 && state.treasury > 1500 && state.freeSlots.length && pop >= 18) {
    const deficit = (need) => (cov[need]?.ratio ?? 1) < 0.75;
    let wanted = null;
    const ecoleOpen = state.buildings.some((b) => b.type === 'ecole' && !b.closed);
    if (deficit('logement') && spare < 2) wanted = 'logement';
    else if (!ecoleOpen && pop >= 22 && (cov.ecole?.demand || 0) > 0) wanted = 'ecole';
    else if (deficit('nourriture')) wanted = 'commerce';
    else if (deficit('sante')) wanted = 'hopital';
    else if (deficit('loisirs')) wanted = 'bar';
    else if (deficit('artisanat')) wanted = 'usine';
    else if (state.day % 4 === 0 && state.treasury > 6000) wanted = 'logement';
    if (wanted) openBuilding(state, releve, wanted, ctx);
  }
  state.attractiveness = attractiveness;
}

// ─────────────────────────────────────────────────────────── boucle horaire
function hourStep(state, releve, hour, ctx) {
  const block = blockOfHour(hour);
  const events = ctx.events;

  // Recharge des décrets.
  for (const id of Object.keys(state.decrees)) {
    const slot = state.decrees[id];
    const def = DECREES[id];
    if (!def || slot.charges >= def.max) {
      if (slot) slot.recharge = 0;
      continue;
    }
    slot.recharge = (slot.recharge || 0) + 1;
    if (slot.recharge >= def.rechargeHours) {
      slot.recharge = 0;
      slot.charges = Math.min(def.max, slot.charges + 1);
      pushFeed(state, { kind: 'decree', text: `Décret « ${def.label} » rechargé`, valence: 0.15 });
    }
  }
  if (hour === 0 && state.nightBonusNights > 0) {
    // La prime couvre la nuit qui commence puis se consomme à l'aube (hour 6).
  }

  // ── Agents : travail, fatigue, humeur, productivité.
  const workingByOffice = {};
  for (const officeId of ['acquisition', 'source', 'nuit']) {
    workingByOffice[officeId] = workingAgents(state, officeId, block.id);
  }
  for (const agent of state.agents) {
    const home = state.buildings.find((b) => b.id === agent.homeId);
    const comfort = home?.comfort ?? 0.6;
    const homeFatigue = home?.fatigueRate ?? 0.05;
    const working = agent.kind === 'agent' && agent.shiftBlocks.includes(block.id);
    const patronWorking = agent.kind === 'patron' && agent.shiftBlocks.includes(block.id);
    const mayorWorking = agent.kind === 'maire' && block.id !== 'nuit'; // le maire dort la nuit
    agent.lastProductivity = productivityOf(agent);
    if (working || patronWorking || mayorWorking) {
      const nightLoad = block.id === 'nuit' ? 1.1 : 0.4;
      agent.fatigue = clamp(agent.fatigue + 1.5 + nightLoad + homeFatigue * 5, 0, 130);
      const drain = agent.fatigue > 75 ? 0.75 : agent.fatigue > 55 ? 0.35 : 0.1;
      agent.mood = clamp(agent.mood - drain + (comfort - 0.5) * 0.3 + (state.popularity - 55) * 0.01, 0, 100);
      if (agent.fatigue > 85 && agent.fatigueWarnedDay !== state.day) {
        agent.fatigueWarnedDay = state.day;
        remember(state, agent.id, { kind: 'fatigue', text: `Journée trop longue : la fatigue monte à ${Math.round(agent.fatigue)} %.`, valence: -0.6 });
        if (agent.kind === 'agent') {
          const patron = state.agents.find((a) => a.kind === 'patron' && a.officeId === agent.officeId);
          if (patron) logJournal(state, patron, `${agent.name} est à ${Math.round(agent.fatigue)} % de fatigue : je lui impose une pause au prochain planning.`, { tone: 'warn' });
        }
        if (ctx.offline && events) events.push({ kind: 'fatigue', valence: -0.35, text: `${agent.name} a atteint ${Math.round(agent.fatigue)} % de fatigue` });
      }
      if (agent.fatigue >= 100) {
        // Erreur puis démission si la fatigue reste au-delà de 100.
        agent.mood = clamp(agent.mood - 6, 0, 100);
        remember(state, agent.id, { kind: 'fatigue', text: 'À bout, j’ai fait des erreurs dans mon travail.', valence: -0.8 });
        if (agent.fatigue >= 108 && agent.kind === 'agent') {
          agent.onStrike = true;
        }
      }
    } else {
      agent.fatigue = clamp(agent.fatigue - 3.2, 0, 130);
      agent.mood = clamp(agent.mood + 0.5 + (comfort - 0.5) * 0.4, 0, 100);
    }
    // Santé et besoins de l'agent (via services de la ville).
    const s = state.services;
    if (s && s.coverage) {
      const care = s.coverage.sante?.ratio ?? 0;
      const food = s.coverage.nourriture?.ratio ?? 0;
      if (care < 0.5 || food < 0.5) agent.mood = clamp(agent.mood - 0.25, 0, 100);
    }
  }

  // ── Liens au travail : la vie de bureau tisse des relations et des souvenirs datés.
  if (hour % 4 === 0 && (block.id === 'aube' || block.id === 'jour' || block.id === 'soir')) {
    for (const officeId of ['acquisition', 'source', 'nuit']) {
      const workers = (workingByOffice[officeId] || []).filter((a) => !a.onStrike);
      if (workers.length < 2) continue;
      for (const agent of workers) {
        const linkRng = makeRng(state.seed, `link-${state.day}-${hour}-${agent.id}`);
        if (!linkRng.chance(0.65)) continue;
        const mate = workers.filter((x) => x.id !== agent.id)[linkRng.int(0, workers.length - 2)];
        const good = linkRng.chance(0.82);
        remember(state, agent.id, {
          kind: 'relation',
          text: good
            ? `Pause partagée avec ${mate.name} : on se serre les coudes au bureau, ça aide à tenir la cadence.`
            : `Désaccord avec ${mate.name} sur l’ordre des tâches ; on a fini par s’entendre.`,
          valence: good ? 0.4 : -0.2,
          with: [mate.id],
        });
      }
    }
  }

  // ── Services, économie.
  const services = computeServices(state, hour);
  state.agents.forEach((agent) => {
    if (agent.kind === 'patron') {
      const team = workingByOffice[agent.officeId] || [];
      if (team.length) {
        for (const member of team) {
          agent.relations[member.id] = (agent.relations[member.id] || 0) + 0.02;
        }
      }
    }
  });

  // Recettes et coûts.
  let income = services.income;
  let costs = services.costs;
  const mHo = state.missions.hopital;
  let missionBurn = 0;
  if (mHo.assigned && !mHo.completed) {
    missionBurn = CONTRACT_HOPITAL.budget / CONTRACT_HOPITAL.days / 24;
    mHo.spent += missionBurn;
    costs += missionBurn;
    if (mHo.spent > CONTRACT_HOPITAL.budget + 1) {
      logJournal(state, state.mayor, 'Le budget de l’hôpital de nuit est dépassé : je demande un arbitrage.', { tone: 'warn' });
    }
  }
  const net = round2(income - costs);
  state.treasury = round2(state.treasury + net);
  state.lastHour = { income: round2(income), costs: round2(costs), net, hour, day: state.day };
  if (state.treasury < 0) {
    state.popularity = clamp(state.popularity - 0.35, 0, 100);
  }
  if (services.clientsLostHour > 0.6) {
    state.stats.clientsLost += Math.round(services.clientsLostHour);
  }

  // ── Mission « Reprendre le flambeau » : les bureaux relisent les preuves réelles.
  const mFl = state.missions.flambeau;
  if (mFl.assigned && !mFl.completed) {
    for (const officeId of ['acquisition', 'source', 'nuit']) {
      if (officeId === 'nuit' && block.id !== 'nuit' && block.id !== 'soir') continue;
      if (officeId !== 'nuit' && block.id === 'nuit') continue;
      const workers = workingByOffice[officeId].filter((a) => !a.onStrike);
      if (!workers.length) continue;
      const capacity = workers.reduce((sum, a) => sum + a.lastProductivity, 0);
      for (const chantier of releve.chantiers) {
        if (chantier.bureau !== officeId) continue;
        for (const task of chantier.tasks) {
          if (mFl.taskBy[task.id]) continue;
          mFl.taskWork[task.id] = (mFl.taskWork[task.id] || 0) + capacity * 0.32;
          if (mFl.taskWork[task.id] >= WORK_UNITS_PER_TASK) {
            const doer = [...workers].sort((a, b) => b.lastProductivity - a.lastProductivity)[0];
            mFl.taskBy[task.id] = doer.id;
            state.stats.tasksDone += 1;
            const source = chantier.proofs[0];
            const proofText = source ? `${source.source}${source.commit ? ' @' + source.commit : ''} (${(source.date || releve.source.date || '').slice(0, 10)})` : releve.source.repo;
            const patron = state.agents.find((a) => a.kind === 'patron' && a.officeId === officeId);
            logJournal(state, doer, `Reprise « ${chantier.title} » : ${task.label}. ${task.detail} Preuve : ${proofText}.`, {
              tone: task.kind === 'blocage' ? 'warn' : 'good',
              proof: task.detail,
              source: source?.source || releve.source.repo,
            });
            if (patron) logJournal(state, patron, `J’ai fait relire « ${task.label} » à ${doer.name} (${officeLabel(releve, officeId)}). Preuve : ${proofText}.`, { tone: 'good', source: source?.source || releve.source.repo });
            rememberTeam(state, officeId, { kind: 'work', text: `Preuve relue : ${task.label}. ${task.detail}`, valence: task.kind === 'blocage' ? 0.1 : 0.45 }, { includePatron: false });
            pushFeed(state, { kind: 'task', text: `✓ ${task.label}`, valence: 0.45 });
            if (events) events.push({ kind: 'task', valence: task.kind === 'blocage' ? 0.1 : 0.55, text: `${doer.name} a relu : ${task.label} (${source?.source || 'relevé'})` });
          }
          break; // un agent travaille sur une tâche à la fois
        }
      }
    }
    if (state.stats.tasksDone >= state.stats.tasksTotal && !mFl.completed) {
      mFl.completed = true;
      mFl.completedDay = state.day;
      state.stats.missionDoneAt = state.day;
      state.popularity = clamp(state.popularity + 8, 0, 100);
      state.treasury += 1500;
      logJournal(state, state.mayor, `Mission « ${FLAMBEAU_TITLE} » terminée : ${state.stats.tasksTotal} tâches relues sur ${releve.chantiers.length} chantiers réels. La preuve de référence reste le relevé du ${(releve.source.date || '').slice(0, 10)}.`, { tone: 'good', source: releve.source.repo });
      pushFeed(state, { kind: 'mission', text: `${FLAMBEAU_TITLE} : mission accomplie`, valence: 1 });
      for (const agent of state.agents) remember(state, agent.id, { kind: 'work', text: `Mission « ${FLAMBEAU_TITLE} » accomplie : nous avons relu toutes les preuves réelles.`, valence: 0.8 });
      if (events) events.push({ kind: 'mission', valence: 1, text: `mission « ${FLAMBEAU_TITLE} » accomplie : ${state.stats.tasksTotal}/${state.stats.tasksTotal} tâches relues` });
    }
  }

  // ── Mission « Hôpital de nuit » : couverture du bloc 0 h – 6 h.
  if (mHo.assigned && !mHo.completed) {
    if (block.id === 'nuit') {
      const sante = state.pnj.filter((p) => !p.left && p.service === 'sante');
      if (sante.length < CONTRACT_HOPITAL.caregivers && mHo.recruitDay !== state.day) {
        mHo.recruitDay = state.day;
        const rng = makeRng(state.seed, `hire-${state.day}-${hour}`);
        const pnj = createPnj(state, rng, { job: PNJ_JOBS.find((j) => j.id === 'soignant') });
        pnj.workId = state.buildings.find((b) => b.type === 'hopital' && !b.closed)?.id || null;
        if (pnj.workId) state.buildings.find((b) => b.id === pnj.workId).workers.push(pnj.id);
        pnj.shiftBlocks = ['nuit'];
        logJournal(state, state.mayor, `Recrutement pour l’hôpital de nuit : ${pnj.name} rejoint l’équipe (${sante.length + 1}/${CONTRACT_HOPITAL.caregivers}).`, { tone: 'info' });
        if (events) events.push({ kind: 'life', valence: 0.2, text: `${pnj.name} recruté·e pour l’hôpital de nuit`, pnjId: pnj.id });
      }
      const present = services.healthPresent;
      if (present >= CONTRACT_HOPITAL.caregivers) {
        mHo.nightHoursOk = (mHo.nightHoursOk || 0) + 1;
        mHo.currentNightOk = (mHo.currentNightOk || 0) + 1;
      } else {
        state.popularity = clamp(state.popularity - 0.4, 0, 100);
        state.stats.clientsLost += 1;
      }
    }
    if (hour === 6) {
      // Fin du bloc de nuit : bilan de la nuit.
      const okHours = mHo.currentNightOk || 0;
      mHo.currentNightOk = 0;
      if (okHours >= 5) {
        mHo.nightsCovered += 1;
        state.reliability = clamp(state.reliability + 0.9, 0, 100);
        logJournal(state, state.mayor, `Nuit couverte à l’hôpital (${okHours}/6 h au vert) : ${mHo.nightsCovered}/${mHo.nightsTotal} nuits.`, { tone: 'good' });
        pushFeed(state, { kind: 'mission', text: `Hôpital de nuit : nuit ${mHo.nightsCovered}/${mHo.nightsTotal} couverte`, valence: 0.5 });
        rememberTeam(state, 'nuit', { kind: 'work', text: `La nuit a tenu : ${CONTRACT_HOPITAL.caregivers} soignants présents, les patients sont pris en charge.`, valence: 0.5 });
        if (events) events.push({ kind: 'hospital', valence: 0.6, text: `nuit ${mHo.nightsCovered}/${mHo.nightsTotal} couverte à l’hôpital de nuit` });
      } else {
        const lost = Math.max(1, CONTRACT_HOPITAL.caregivers - services.healthPresent);
        state.stats.clientsLost += lost;
        state.popularity = clamp(state.popularity - 2, 0, 100);
        logJournal(state, state.mayor, `Nuit rouge à l’hôpital (${okHours}/6 h couvertes) : ${lost} patients partis faute de personnel.`, { tone: 'bad' });
        pushFeed(state, { kind: 'mission', text: `Hôpital de nuit : nuit rouge, ${lost} patients partis`, valence: -0.55 });
        rememberTeam(state, 'nuit', { kind: 'work', text: `Nuit rouge : ${lost} patients partis faute de soignants. On n’a pas pu tout tenir.`, valence: -0.55 });
        if (events) events.push({ kind: 'hospital', valence: -0.65, text: `nuit rouge à l’hôpital : ${lost} patients partis faute de soignants` });
      }
      if (state.nightBonusNights > 0) state.nightBonusNights -= 1;
    }
    const reliabilityGain = state.reliability - (mHo.reliabilityStart ?? state.reliability);
    const objectiveDone = mHo.nightsCovered >= Math.ceil(mHo.nightsTotal * 0.85) && reliabilityGain >= CONTRACT_HOPITAL.reliabilityTarget;
    mHo.progress = clamp(0.5 * (mHo.nightsCovered / mHo.nightsTotal) + 0.5 * (reliabilityGain / CONTRACT_HOPITAL.reliabilityTarget), 0, 1);
    if (objectiveDone) {
      mHo.completed = true;
      mHo.progress = 1;
      state.popularity = clamp(state.popularity + 6, 0, 100);
      logJournal(state, state.mayor, `Contrat « ${HOPITAL_TITLE} » rempli : ${mHo.nightsCovered} nuits couvertes, fiabilité +${Math.round(reliabilityGain)} %, ${Math.round(mHo.spent).toLocaleString('fr-FR')} € dépensés.`, { tone: 'good' });
      pushFeed(state, { kind: 'mission', text: `${HOPITAL_TITLE} : contrat rempli`, valence: 1 });
      for (const agent of state.agents) remember(state, agent.id, { kind: 'work', text: `L’hôpital de nuit tient le contrat : ${mHo.nightsCovered} nuits couvertes.`, valence: 0.75 });
      if (events) events.push({ kind: 'mission', valence: 1, text: `contrat « ${HOPITAL_TITLE} » rempli (${mHo.nightsCovered} nuits, fiabilité +${Math.round(reliabilityGain)} %)` });
    } else if (state.day > (mHo.deadlineDay || 99)) {
      mHo.assigned = false;
      logJournal(state, state.mayor, `Échéance du contrat « ${HOPITAL_TITLE} » atteinte : ${mHo.nightsCovered}/${mHo.nightsTotal} nuits couvertes. Le contrat prend fin.`, { tone: 'warn' });
      pushFeed(state, { kind: 'mission', text: `${HOPITAL_TITLE} : échéance atteinte`, valence: -0.3 });
    }
  }

  // ── Habitants : humeur, fatigue, déménagements.
  for (const pnj of state.pnj) {
    if (pnj.left) continue;
    const home = state.buildings.find((b) => b.id === pnj.homeId);
    const work = state.buildings.find((b) => b.id === pnj.workId);
    const jobDef = PNJ_JOBS.find((j) => j.id === pnj.job);
    const working = pnj.shiftBlocks.includes(block.id) && !(pnj.onStrike);
    const dist = home && work ? Math.abs(home.x - work.x) + Math.abs(home.y - work.y) : 3;
    const comfort = home?.comfort ?? 0.5;
    if (working) {
      pnj.fatigue = clamp(pnj.fatigue + (block.id === 'nuit' ? 2.6 : 1.8) + (home?.fatigueRate || 0.05) * 4 + dist * 0.06, 0, 130);
      pnj.mood = clamp(pnj.mood - (pnj.fatigue > 70 ? 0.6 : 0.15) + (comfort - 0.5) * 0.4, 0, 100);
      if (pnj.fatigue >= 100) {
        pnj.errors = (pnj.errors || 0) + 1;
        pnj.mood = clamp(pnj.mood - 4, 0, 100);
      }
    } else {
      pnj.fatigue = clamp(pnj.fatigue - 2.8, 0, 130);
      const food = services.coverage.nourriture?.ratio ?? 0;
      const care = services.coverage.sante?.ratio ?? 0;
      const fun = services.coverage.loisirs?.ratio ?? 0;
      const school = services.coverage.ecole;
      const schoolHit = pnj.children > 0 && school && school.demand > 0 && school.ratio < 0.5 ? 0.5 : 0;
      const rentPressure = (pnj.income < 1700 ? 0.2 : 0) + (home?.rent || 1) * 0.15;
      const target = clamp(25 + comfort * 22 + food * 18 + care * 14 + fun * 10 - rentPressure * 8 - schoolHit * 10, 0, 100);
      pnj.mood = clamp(pnj.mood + (target - pnj.mood) * 0.12, 0, 100);
    }
    const jobMismatch = !work && jobDef?.building && jobDef.building !== 'ecole';
    if (jobMismatch) pnj.mood = clamp(pnj.mood - 0.2, 0, 100);
    // Départ : fatigue extrême ou mal-être prolongé.
    if (pnj.fatigue >= 110 || pnj.mood < 16) {
      pnj.badHours = (pnj.badHours || 0) + 1;
    } else pnj.badHours = Math.max(0, (pnj.badHours || 0) - 1);
    if (pnj.badHours >= 3) {
      pnj.left = true;
      state.stats.left += 1;
      for (const b of state.buildings) {
        b.occupants = b.occupants.filter((id) => id !== pnj.id);
        b.workers = b.workers.filter((id) => id !== pnj.id);
      }
      const reason = pnj.fatigue >= 100 ? 'épuisé·e par la fatigue' : 'mal logé·e et découragé·e';
      const text = `${pnj.name} (${pnj.jobLabel}) quitte la ville : ${reason}`;
      logJournal(state, state.mayor, `${text}. Je perds un habitant et un service.`, { tone: 'bad' });
      pushFeed(state, { kind: 'leave', text, valence: -0.7 });
      if (events) events.push({ kind: 'leave', valence: -0.75, text });
      if (ctx.lifeChanges) ctx.lifeChanges.push({ pnjId: pnj.id, name: pnj.name, text, delta: -35 });
      rememberTeam(state, 'source', { kind: 'city', text: `${pnj.name} est parti·e : ${reason}. La ville doit mieux s’occuper de ses habitants.`, valence: -0.4 }, { withIds: [pnj.id] });
    }
  }

  // ── Conflits remontés par le maire.
  checkConflicts(state, releve, hour, ctx);

  // ── Naissance d'une conscience : le maire observe la ville.
  if (hour % 6 === 0 && !ctx.offline) {
    const s = state.services;
    if (s && s.coverage) {
      const low = Object.entries(s.coverage).filter(([, c]) => c.demand > 0 && c.ratio < 0.55);
      if (low.length >= 2) remember(state, state.mayor.id, { kind: 'city', text: `Je vois les files d’attente s’allonger (${low.map(([n]) => NEEDS[n]?.label || n).join(', ')}).`, valence: -0.2 });
    }
  }
  if (ctx.offline && hour === 0) {
    // Rien de spécial : la journée se prépare dans onNewDay.
  }
}

export function onDayBoundary(state, releve, ctx) {
  buildPlan(state, makeRng(state.seed, `plan-${state.day}`));
  for (const officeId of ['acquisition', 'source', 'nuit']) {
    const patron = state.agents.find((a) => a.kind === 'patron' && a.officeId === officeId);
    if (!patron) continue;
    const team = officeAgents(state, officeId);
    const rested = team.filter((a) => a.fatigue > 55).length;
    logJournal(state, patron, `Planning du jour J${state.day} : ${team.length} agents répartis sur les blocs, ${rested} pause(s) obligatoire(s) pour fatigue.`, { tone: 'info' });
    for (const agent of team) {
      if (agent.fatigue > 55) remember(state, agent.id, { kind: 'patron', text: `${patron.name} m’a mis une pause au planning : il fait attention à nous.`, valence: 0.35 });
    }
  }
  onNewDay(state, releve, ctx);
}

// ─────────────────────────────────────────────────────────────── tick & offline
export function tick(state, releve, elapsedMs, ctx = { offline: false, autoResolve: false }) {
  if (elapsedMs <= 0) return 0;
  const context = {
    offline: Boolean(ctx.offline),
    autoResolve: Boolean(ctx.autoResolve),
    events: ctx.events || [],
    mayorRefusals: ctx.mayorRefusals || [],
    lifeChanges: ctx.lifeChanges || [],
  };
  if (!state.coup) state.coup = { combo: 0, lastAt: 0, buildingId: null };
  let remaining = elapsedMs;
  let guard = 0;
  while (remaining > 1 && guard < 5000) {
    guard += 1;
    const speed = !context.offline && state.nightBoost && blockOfHour(state.time).id === 'nuit' ? NIGHT_SPEED : 1;
    const realMsPerHour = MS_PER_GAME_HOUR / speed;
    const gameHoursLeftInBlock = Math.ceil(state.time - 1e-9) - state.time + 1e-9;
    const nextBoundary = Math.floor(state.time + 1e-9) + 1;
    const hoursToBoundary = Math.max(1e-6, nextBoundary - state.time);
    const realNeeded = hoursToBoundary * realMsPerHour;
    if (remaining >= realNeeded) {
      state.time = nextBoundary;
      remaining -= realNeeded;
      if (state.time >= 24 - 1e-9) {
        state.time -= 24;
        state.day += 1;
        onDayBoundary(state, releve, context);
        hourStep(state, releve, 0, context);
      } else {
        hourStep(state, releve, nextBoundary % 24, context);
      }
    } else {
      const gainHours = remaining / realMsPerHour;
      state.time += gainHours;
      remaining = 0;
      if (state.time >= 24) {
        state.time -= 24;
        state.day += 1;
        state.time = 0;
        onDayBoundary(state, releve, context);
      }
    }
  }
  state.savedAt = Date.now();
  return context;
}

/**
 * Avance la simulation depuis la dernière sauvegarde.
 * Si l'absence dépasse le seuil, produit un rapport d'absence en une page.
 */
export function advance(state, releve, nowMs = Date.now()) {
  const last = Number(state.lastTick) || nowMs;
  const elapsed = Math.max(0, nowMs - last);
  state.lastTick = nowMs;
  if (elapsed < 1000) return { offline: false };
  if (elapsed >= OFFLINE_MIN_MS) {
    const effective = Math.min(elapsed, OFFLINE_CAP_MS);
    const slowed = elapsed > OFFLINE_CAP_MS;
    const before = snapshot(state, releve);
    const ctx = { offline: true, autoResolve: true, events: [], mayorRefusals: [], lifeChanges: [] };
    tick(state, releve, effective, ctx);
    const after = snapshot(state, releve);
    const report = buildReport(state, releve, { elapsed, effective, slowed, before, after, ctx });
    state.reports.push(report);
    if (state.reports.length > 3) state.reports.shift();
    state.lastReport = report;
    return { offline: true, report };
  }
  tick(state, releve, elapsed, { offline: false, autoResolve: false });
  return { offline: false };
}

function snapshot(state, releve) {
  const mFl = state.missions.flambeau;
  const mHo = state.missions.hopital;
  return {
    day: state.day,
    time: state.time,
    tasksDone: state.stats.tasksDone,
    flambeauAssigned: mFl.assigned,
    flambeauCompleted: mFl.completed,
    hopitalAssigned: mHo.assigned,
    hopitalNights: mHo.nightsCovered,
    hopitalSpent: Math.round(mHo.spent),
    treasury: Math.round(state.treasury),
    popularity: Math.round(state.popularity),
    reliability: Math.round(state.reliability),
    population: state.agents.length + state.pnj.filter((p) => !p.left).length,
    pnj: state.pnj.filter((p) => !p.left).length,
    opened: state.stats.opened,
    closed: state.stats.closed,
    arrivals: state.stats.arrivals,
    births: state.stats.births,
    left: state.stats.left,
    clientsLost: state.stats.clientsLost,
    real: releve.chantiers.map((c) => ({ id: c.id, title: c.title, progress: c.progress })),
  };
}

function buildReport(state, releve, { elapsed, effective, slowed, before, after, ctx }) {
  const events = ctx.events || [];
  const sorted = [...events].sort((a, b) => (b.valence ?? 0) - (a.valence ?? 0));
  const best = sorted[0] || null;
  const worst = sorted[sorted.length - 1] || null;
  const life =
    (ctx.lifeChanges || []).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0] ||
    events.find((e) => e.kind === 'life') ||
    null;
  const taskEvents = events.filter((e) => e.kind === 'task');
  const absMin = Math.round(elapsed / 60000);
  const report = {
    id: `r${state.counters.report + 1}`,
    createdAt: Date.now(),
    absenceMs: elapsed,
    effectiveMs: effective,
    slowed,
    absenceLabel: absMin >= 60 ? `${Math.floor(absMin / 60)} h ${String(absMin % 60).padStart(2, '0')} min` : `${absMin} min`,
    simHours: Math.round(effective / MS_PER_GAME_HOUR),
    day: state.day,
    time: Math.floor(state.time),
    from: { day: before.day, time: Math.floor(before.time) },
    mission: {
      flambeau: {
        assigned: state.missions.flambeau.assigned,
        completed: state.missions.flambeau.completed,
        tasksDone: after.tasksDone,
        tasksTotal: state.stats.tasksTotal,
        gained: after.tasksDone - before.tasksDone,
      },
      hopital: {
        assigned: state.missions.hopital.assigned,
        progress: Math.round((state.missions.hopital.progress || 0) * 100),
        nightsCovered: after.hopitalNights,
        nightsGained: after.hopitalNights - before.hopitalNights,
        spent: after.hopitalSpent,
        spentGained: Math.max(0, after.hopitalSpent - before.hopitalSpent),
      },
    },
    deltas: {
      treasury: after.treasury - before.treasury,
      popularity: after.popularity - before.popularity,
      reliability: after.reliability - before.reliability,
      population: after.population - before.population,
      arrivals: after.arrivals - before.arrivals,
      births: after.births - before.births,
      left: after.left - before.left,
      opened: after.opened - before.opened,
      closed: after.closed - before.closed,
      clientsLost: after.clientsLost - before.clientsLost,
    },
    realAdvance: taskEvents.slice(-8).map((e) => e.text),
    evidence: {
      source: releve.source.repo,
      commit: releve.source.commit,
      date: releve.source.date,
      honesty: releve.honesty,
      chantiers: releve.chantiers.filter((c) => c.bureau).length,
    },
    mayorRefusals: ctx.mayorRefusals || [],
    vignettes: {
      best: best
        ? { title: best.valence >= 0.2 ? 'La plus belle réussite' : 'Ce qui a tenu', text: best.text, valence: best.valence }
        : { title: 'La plus belle réussite', text: 'Aucune tâche de reprise terminée pendant l’absence ; la ville a continué son cycle.', valence: 0 },
      worst: worst
        ? { title: worst.valence <= -0.2 ? 'La plus grosse catastrophe' : 'Sans incident majeur', text: worst.text, valence: worst.valence }
        : { title: 'La plus grosse catastrophe', text: 'Aucun incident majeur enregistré pendant l’absence.', valence: 0 },
      life: life
        ? { title: 'Le PNJ qui a changé de vie', text: life.text, valence: life.valence ?? 0 }
        : { title: 'Le PNJ qui a changé de vie', text: 'La vie des habitants a suivi son cours, sans bascule marquante.', valence: 0 },
    },
    note: slowed
      ? `Absence de ${reportLabel(absMin)} : les gains plafonnent à 10 h, au-delà la ville tourne au ralenti.`
      : null,
  };
  pushFeed(state, { kind: 'report', text: `Rapport d’absence : ${report.absenceLabel}, +${report.mission.flambeau.gained} tâche(s) relue(s)`, valence: 0.2 });
  return report;
}

function reportLabel(min) {
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`;
}

// ─────────────────────────────────────────────────────────────── vues
export function missionCards(state, releve) {
  const mFl = state.missions.flambeau;
  const mHo = state.missions.hopital;
  const offices = releve.roster.offices.filter((o) => !o.future && o.patron);
  const taskRows = [];
  const bureauRows = [];
  for (const office of offices) {
    const chantiers = releve.chantiers.filter((c) => c.bureau === office.id);
    let tasks = 0;
    let done = 0;
    for (const chantier of chantiers) {
      for (const task of chantier.tasks) {
        tasks += 1;
        const relu = Boolean(mFl.taskBy[task.id]);
        if (relu) done += 1;
        taskRows.push({
          id: task.id,
          chantierId: chantier.id,
          chantierTitle: chantier.title,
          officeId: office.id,
          officeLabel: office.label,
          label: task.label,
          detail: task.detail,
          kind: task.kind,
          relu,
          by: mFl.taskBy[task.id] ? findAgent(state, mFl.taskBy[task.id])?.name || '' : '',
          proof: chantier.proofs[0] || null,
          realProgress: chantier.progress,
        });
      }
    }
    bureauRows.push({
      id: office.id,
      label: office.label,
      glyph: office.glyph,
      patron: office.patron,
      team: office.team.length,
      chantiers: chantiers.length,
      tasks,
      done,
      realProgress: chantiers.length ? chantiers.reduce((s, c) => s + c.progress, 0) / chantiers.length : 0,
      chantiersList: chantiers.map((c) => ({ id: c.id, title: c.title, resume: c.resume, progress: c.progress, measured: c.measured, proofs: c.proofs, tasks: c.tasks })),
    });
  }
  const flambeau = {
    id: 'flambeau',
    title: FLAMBEAU_TITLE,
    assigned: mFl.assigned,
    completed: mFl.completed,
    progress: state.stats.tasksTotal ? state.stats.tasksDone / state.stats.tasksTotal : 1,
    tasksDone: state.stats.tasksDone,
    tasksTotal: state.stats.tasksTotal,
    contract: `${releve.chantiers.length} chantiers réels · ${state.stats.tasksTotal} tâches à relire · relevé du ${(releve.source.date || '').slice(0, 10)} (${releve.source.commit.slice(0, 8)})`,
    bureaux: bureauRows,
    tasks: taskRows,
    source: releve.source,
    honesty: releve.honesty,
  };
  const reliabilityGain = mHo.assigned ? state.reliability - (mHo.reliabilityStart ?? state.reliability) : 0;
  const deadlinesLeft = mHo.assigned ? Math.max(0, (mHo.deadlineDay || state.day) - state.day) : CONTRACT_HOPITAL.days;
  const hopital = {
    id: 'hopital',
    title: HOPITAL_TITLE,
    objective: `${CONTRACT_HOPITAL.caregivers} soignants sur le bloc ${BLOCK_BY_ID[CONTRACT_HOPITAL.block].range}, fiabilité du quartier +${CONTRACT_HOPITAL.reliabilityTarget} %, ${CONTRACT_HOPITAL.days} jours, ${CONTRACT_HOPITAL.budget.toLocaleString('fr-FR')} €`,
    assigned: mHo.assigned,
    completed: mHo.completed,
    progress: mHo.completed ? 1 : mHo.progress || 0,
    nightsCovered: mHo.nightsCovered,
    nightsTotal: mHo.nightsTotal,
    budget: CONTRACT_HOPITAL.budget,
    spent: Math.round(mHo.spent),
    daysLeft: deadlinesLeft,
    reliabilityGain: Math.round(reliabilityGain * 10) / 10,
    caregiversNeed: CONTRACT_HOPITAL.caregivers,
    caregiversNow: state.plan?.pnj?.coverage?.nuit?.present ?? 0,
  };
  return { flambeau, hopital };
}

export function serviceSummary(state) {
  return Object.entries(state.services?.coverage || {}).map(([need, info]) => ({
    need,
    label: NEEDS[need]?.label || need,
    glyph: NEEDS[need]?.glyph || '•',
    ratio: Math.round((info.ratio ?? 0) * 100),
    ok: Boolean(info.ok),
  }));
}
