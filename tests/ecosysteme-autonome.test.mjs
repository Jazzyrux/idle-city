import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { startEdictCycleLoop } from '../scripts/cycle-loop.mjs'
import { autonomieViewHtml } from '../src/autonomie.js'
import worker from '../dist/server/index.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-ecosysteme-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: async input => {
    const id = input.personnage?.id
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel, mesures et sources vérifiables.' }), model: 'mock-eco' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Mesurer la zone', consigne: 'Lire les sources réelles de la zone.' }] }), model: 'mock-eco' }
    if (id === 'shangshu') return { text: 'Rapport du cycle compilé à partir des livraisons réelles.', model: 'mock-eco' }
    return { text: 'Décision réelle de l’agent à partir des besoins mesurés.', model: 'mock-eco' }
  } }
  const getJson = async path => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path), env)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const postJson = async (path, body = {}) => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), env)
    return { status: r.status, json: await r.json() }
  }
  const cycle = async () => {
    const { status, json } = await postJson('/edict/cycle')
    assert.equal(status, 200, 'cycle HTTP 200')
    assert.equal(json.ok, true, 'cycle ok : ' + JSON.stringify(json).slice(0, 300))
    return json
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, getJson, postJson, cycle, cleanup }
}

function insertBlockedEdictTask(f, { titre, plan, resultats, now = Date.now() }) {
  const ins = f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(titre, 'Ordre réel de test', 'bloquee', JSON.stringify(plan), JSON.stringify(resultats), resultats.map(r => r.texte).join(' ; '), 'test', now - 60000, now - 50000).run()
  const id = Number(ins.meta?.last_row_id ?? 0) || f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
  for (const action of ['relancer', 'redistribuer']) {
    f.DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind(null, now - 2000, 'taizi', 'Taizi', 'delegation', action, id, 'Tentative précédente réelle pour la tâche n°' + id + '.', 'appliquee').run()
  }
  return id
}

test('Écosystème autonome · un cycle écrit le besoin mesuré, l’effet de chaque décision et la boucle réelle', async () => {
  const f = fixture()
  try {
    await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    assert.equal(vue.ok, true)
    assert.ok(vue.boucle && Array.isArray(vue.boucle.etapes))
    assert.deepEqual(vue.boucle.etapes.map(e => e.id), ['mesure', 'besoin', 'decision', 'recrutement', 'execution', 'livraison', 'notation', 'progression'])
    for (const e of vue.boucle.etapes) {
      assert.ok(e.label && typeof e.label === 'string', 'étape libellée : ' + e.id)
      assert.ok(e.total === null || Number.isFinite(e.total), 'total réel ou absent : ' + e.id)
      assert.ok(e.dernier === null || typeof e.dernier === 'object', 'dernière trace réelle ou absente : ' + e.id)
    }
    const besoin = vue.decisions.find(d => d.action === 'constater_besoin')
    assert.ok(besoin, 'besoin mesuré écrit par Zhongshu')
    assert.equal(besoin.acteur, 'zhongshu')
    assert.ok(besoin.effet && besoin.effet.zoneChoisie, 'effet du besoin mesuré présent')
    const zone = vue.decisions.find(d => d.action === 'choisir_zone')
    assert.ok(zone)
    assert.equal(besoin.effet.zoneChoisie, zone.cible, 'le besoin mesuré correspond à la zone réellement choisie')
    assert.ok(Number.isFinite(besoin.declencheur.zonesEnAttente) && Number.isFinite(besoin.declencheur.mesuresEnAttente))
    assert.ok(besoin.declencheur.zonesEnAttente > 0 || besoin.declencheur.sourcesNonIntegrees > 0, 'déclencheur réel non vide')
    for (const d of vue.decisions) {
      assert.ok(d.effet && typeof d.effet === 'object' && Object.keys(d.effet).length, 'effet non nul pour ' + d.action + ' #' + d.id)
      assert.match(d.at_iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'horodatage ISO serveur : ' + d.action)
      assert.ok(d.cible != null && String(d.cible).length > 0, 'cible réelle : ' + d.action)
      assert.ok(d.motif && d.motif.length > 20, 'motif réel : ' + d.action)
    }
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE effet IS NULL OR effet=''").first().n, 0, 'effet écrit en base pour chaque décision')
    const prom = vue.decisions.find(d => d.action === 'promouvoir')
    assert.ok(prom, 'progression réelle par promotion')
    assert.equal(prom.effet.grade, prom.effet.gradeAvant + 1)
    const agent = vue.hr.find(x => x.id === prom.cible)
    assert.ok(agent && agent.grade === prom.effet.grade, 'grade persisté après promotion')
    const etapes = Object.fromEntries(vue.boucle.etapes.map(e => [e.id, e]))
    assert.ok(etapes.notation.total >= 1 && etapes.notation.dernier, 'étape notation alimentée par les décisions réelles')
    assert.ok(etapes.progression.total >= 1 && etapes.progression.dernier, 'étape progression alimentée par les décisions réelles')
    assert.equal(etapes.livraison.total, f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons').first().n, 'total livraisons = base réelle')
    assert.equal(etapes.execution.total, f.DB.prepare('SELECT COUNT(*) n FROM ville_taches_agents').first().n, 'total exécution = tâches agents réelles')
  } finally { f.cleanup() }
})

test('Écosystème autonome · un blocage persistant est clos sans attente humaine et le sous-agent créé par Libu HR a un effet réel', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const taskId = insertBlockedEdictTask(f, {
      titre: 'Tâche bloquée persistante', now,
      plan: [{ role: 'hubu', titre: 'Lire la source', consigne: 'Lire la source réelle' }],
      resultats: [{ role: 'hubu', ok: false, texte: 'Source locale illisible : fichier absent' }],
    })
    const res = await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const task = f.DB.prepare('SELECT etat,rapport FROM ville_edict_taches WHERE id=?').bind(taskId).first()
    assert.equal(task.etat, 'rejetee', 'blocage clos sans attente humaine')
    const cloture = vue.decisions.find(d => d.action === 'clore_bloquee' && d.ref_tache === taskId)
    assert.ok(cloture, 'décision clore_bloquee datée')
    assert.equal(cloture.acteur, 'taizi')
    assert.match(cloture.motif, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/, 'motif daté')
    assert.match(cloture.motif, /Source locale illisible/)
    assert.equal(cloture.effet.etat, 'rejetee')
    assert.match(cloture.effet.clos_le, /^\d{4}-\d{2}-\d{2}T/)
    assert.ok(cloture.declencheur.tentatives >= 2 && cloture.declencheur.maxTentatives === 2)
    assert.ok(vue.counts.clotures >= 1)
    const edict = await f.getJson('/edict/taches')
    const t = edict.taches.find(x => x.id === taskId)
    assert.ok(t.trace.some(x => x.role === 'taizi' && x.action === 'cloture'), 'trace de clôture réelle')
    const renfort = vue.decisions.find(d => d.ref_tache === taskId && d.action === 'creer_sous_agent' && d.statut === 'appliquee')
    assert.ok(renfort, 'sous-agent réellement créé par Libu HR')
    assert.equal(renfort.effet.cree, true)
    assert.equal(renfort.effet.type, 'sous-agent')
    assert.equal(renfort.effet.tache, taskId)
    assert.ok(renfort.effet.cible)
    assert.ok(res.creations.length >= 1)
  } finally { f.cleanup() }
})

test('Écosystème autonome · Libu HR crée un agent autonome sans rôle identifiable et une tâche agent bloquée est annulée avec motif daté', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const taskId = insertBlockedEdictTask(f, {
      titre: 'Blocage sans rôle', now,
      plan: [{ titre: 'Traiter le bureau', bureau: 'analyses', consigne: 'Traiter les mesures du bureau.' }],
      resultats: [{ ok: false, texte: 'Traitement impossible sans rôle identifié' }],
    })
    const insAgent = f.DB.prepare("INSERT INTO ville_taches_agents(ordre,titre,objectif,bureau,agent,zone,source,mesures,livrable,etat,motif,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(null, 'Tâche agent bloquée', 'Objectif réel', 'analyses', 'xingbu', JSON.stringify({ key: 'IT:region:01', label: 'Région 01' }), null, JSON.stringify([{ unite: 'test' }]), 'rapport', 'bloquee', 'Source réelle devenue indisponible', now - 5000, now - 1000).run()
    const agentTaskId = Number(insAgent.meta?.last_row_id ?? 0) || f.DB.prepare('SELECT id FROM ville_taches_agents ORDER BY id DESC LIMIT 1').first().id
    await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const recrue = vue.decisions.find(d => d.ref_tache === taskId && d.action === 'recruter' && d.statut === 'appliquee')
    assert.ok(recrue, 'agent autonome créé par Libu HR')
    assert.equal(recrue.effet.cree, true)
    assert.equal(recrue.effet.type, 'agent')
    assert.ok(recrue.effet.cible)
    assert.ok(recrue.effet.cout > 0)
    const pers = await f.getJson('/personnages?id=' + recrue.cible)
    assert.ok(pers.personnage && pers.personnage.actif, 'agent recruté actif en base')
    const task = f.DB.prepare('SELECT etat FROM ville_taches_agents WHERE id=?').bind(agentTaskId).first()
    assert.equal(task.etat, 'annulee', 'tâche agent bloquée clôturée sans attente')
    const cloture = vue.decisions.find(d => d.action === 'clore_bloquee' && d.cible === 'tache_agent:' + agentTaskId)
    assert.ok(cloture, 'décision datée de clôture de la tâche agent')
    assert.equal(cloture.acteur, 'taizi')
    assert.equal(cloture.effet.etat, 'annulee')
    assert.match(cloture.motif, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/)
    assert.match(cloture.motif, /Source réelle devenue indisponible/)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_taches_agents WHERE etat='bloquee'").first().n, 0)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_edict_taches WHERE id=? AND etat='bloquee'").bind(taskId).first().n, 0)
  } finally { f.cleanup() }
})

test('Écosystème autonome · l’audit réel compte les attentes humaines et le cycle les résout sans humain', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const insTask = f.DB.prepare("INSERT INTO ville_taches(personnage,title,every_minutes,status,due,created) VALUES(?,?,?,?,?,?)")
      .bind('jarvis', 'Tâche planifiée réelle', 60, 'pending', now + 60000, now).run()
    const taskId = Number(insTask.meta?.last_row_id ?? 0) || f.DB.prepare('SELECT id FROM ville_taches ORDER BY id DESC LIMIT 1').first().id
    f.DB.prepare('INSERT INTO ville_approbations(personnage,action,payload,status,at) VALUES(?,?,?,?,?)')
      .bind('jarvis', 'planifier', JSON.stringify({ taskId, title: 'Tâche planifiée réelle' }), 'pending', now).run()
    f.DB.prepare('INSERT INTO ville_approbations(personnage,action,payload,status,at) VALUES(?,?,?,?,?)')
      .bind('jarvis', 'action_orpheline', JSON.stringify({ taskId: 999999, title: 'Approbation sans tâche' }), 'pending', now).run()
    f.DB.prepare('INSERT INTO ville_approbations_sensibles(at,agent,bureau,action,cible,motif,danger,montant,statut,maj) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(now, 'jarvis', 'mairie', 'depense', 'budget:mairie', 'Achat réel à valider', 'moyen', 120, 'en_attente', now).run()
    const avant = await f.getJson('/edict/autonomie')
    assert.equal(avant.attentes.total, 4, 'audit réel : 4 attentes comptées')
    assert.equal(avant.attentes.humaine, 4, 'toutes déclarent l’humain comme dépendance')
    assert.ok(avant.attentes.categories.approbations_taches_en_attente.n === 2)
    assert.equal(avant.attentes.categories.approbations_sensibles_en_attente.n, 1)
    assert.equal(avant.attentes.categories.taches_planifiees_en_attente.n, 1)
    for (const it of avant.attentes.items) assert.ok(it.raison && it.raison.length > 10, 'chaque attente dit pourquoi : ' + it.categorie)
    await f.cycle()
    const apres = await f.getJson('/edict/autonomie')
    assert.equal(apres.attentes.humaine, 0, 'aucune attente humaine après le cycle')
    assert.equal(apres.attentes.total, 0)
    assert.equal(f.DB.prepare('SELECT status FROM ville_taches WHERE id=?').bind(taskId).first().status, 'active', 'tâche pending activée')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_approbations WHERE status='pending'").first().n, 0, 'aucune approbation pendante')
    const sens = f.DB.prepare('SELECT statut,decide_par,resultat FROM ville_approbations_sensibles ORDER BY id DESC LIMIT 1').first()
    assert.equal(sens.statut, 'refusee', 'action sensible refusée sans humain')
    assert.equal(sens.decide_par, 'taizi')
    assert.match(sens.resultat, /Refusée sans attente humaine/)
    const actions = apres.decisions.map(d => d.action)
    assert.ok(actions.includes('approuver_tache'), 'décision approuver_tache journalisée')
    assert.ok(apres.decisions.filter(d => d.action === 'refuser_approbation').length >= 2, 'refus journalisés avec leur cause')
    const ap = apres.decisions.find(d => d.action === 'approuver_tache')
    assert.equal(ap.declencheur.tache, taskId)
    assert.equal(ap.effet.statutTache, 'active')
  } finally { f.cleanup() }
})

test('Écosystème autonome · l’écran montre l’effet et les 8 étapes sans chiffre inventé, et la boucle reste pilotée par EDICT_CYCLE_ON', async () => {
  const at = Date.UTC(2026, 11, 28, 10, 30, 0)
  const data = {
    counts: { decisions: 2, cycles: 1, clotures: 1 },
    decisions: [
      { id: 2, at, at_iso: new Date(at).toISOString(), acteur: 'libu_hr', acteur_nom: 'Libu HR', categorie: 'rh', categorie_label: 'RH', action: 'promouvoir', action_label: 'Promotion', cible: 'hubu', cible_label: 'Hubu', motif: 'Promu après notation réelle.', declencheur: { xp: 6 }, effet: { agent: 'hubu', grade: 2, gradeAvant: 1, xp: 6 }, statut: 'appliquee' },
      { id: 1, at, at_iso: new Date(at).toISOString(), acteur: 'zhongshu', acteur_nom: 'Zhongshu', categorie: 'evolution', action: 'constater_besoin', cible: 'IT:01', cible_label: 'Zone réelle', motif: 'Besoin mesuré.', declencheur: null, effet: null, statut: 'appliquee' },
    ],
    besoins: { mesuresEnAttente: 1, zonesEnAttente: 2, missionsSansAgent: 0, tachesBloquees: 0, fileEnAttente: 0, profilsInutilises: 0, agents: 10, plafondAgents: 12, robots: 0, plafondRobots: 2, approbationsEnAttente: 0, bureaux: [] },
    boucle: { etapes: [
      { id: 'mesure', label: 'Mesure', total: 1, dernier: { at, at_iso: new Date(at).toISOString(), acteur: 'hubu', acteur_nom: 'Hubu', cible_label: 'Zone réelle', motif: 'Mesure livrée.' } },
      { id: 'besoin', label: 'Besoin', total: null, dernier: null },
    ] },
    affectations: [], hr: [], cycles: [], escalades: [], etat: {},
  }
  const html = autonomieViewHtml(data, { filtre: 'toutes' })
  assert.match(html, /Ce que ça a changé/)
  for (const label of ['Agent', 'Mesure déclencheuse', 'Décision', 'Effet', 'Horodatage']) assert.match(html, new RegExp(label), 'champ lisible du journal : ' + label)
  assert.match(html, /Boucle d’évolution réelle/)
  assert.match(html, /Mesure → besoin → décision → recrutement ou commande → exécution → livraison → notation → progression/)
  assert.match(html, /Grade : 2/, 'effet lisible sans JSON brut')
  assert.match(html, /Ce que ça a changé<\/b> —/, 'effet absent affiché en tiret cadratin')
  assert.match(html, /Dernière trace : —/, 'trace absente affichée en tiret cadratin')
  assert.match(html, /datetime="2026-12-28T10:30:00.000Z"/)
  assert.equal((html.match(/<li class="autoStep"/g) || []).length, 8, '8 étapes de boucle toujours présentes')
  assert.ok(!/undefined|NaN|\[object Object\]/.test(html), 'aucune valeur technique brute à l’écran')

  const serve = readFileSync('scripts/serve.mjs', 'utf8')
  assert.match(serve, /EDICT_CYCLE_ON==='1'[\s\S]*startEdictCycleLoop/)
  const loop = readFileSync('scripts/cycle-loop.mjs', 'utf8')
  assert.match(loop, /EDICT_CYCLE_ON === '1'/)
  const previous = process.env.EDICT_CYCLE_ON
  try {
    delete process.env.EDICT_CYCLE_ON
    let calls = 0
    const logs = []
    const stop = startEdictCycleLoop({
      request: async () => { calls++; return { ok: true, json: async () => ({ ok: true, nothing: true }) } },
      log: m => logs.push(String(m)), logError: m => logs.push(String(m)), initialDelayMs: 1,
    })
    await new Promise(r => setTimeout(r, 30))
    assert.equal(calls, 0, 'aucune passe sans EDICT_CYCLE_ON=1')
    assert.ok(logs.some(l => /EDICT_CYCLE_ON=1/.test(l)), 'désactivation journalisée')
    stop()
    process.env.EDICT_CYCLE_ON = '1'
    let callsOn = 0
    const stopOn = startEdictCycleLoop({
      request: async () => { callsOn++; return { ok: true, json: async () => ({ ok: true, nothing: true, tache: null, livraisons: [], travaux: [], autonome: {} }) } },
      log: () => {}, logError: () => {}, initialDelayMs: 1,
    })
    await new Promise(r => setTimeout(r, 40))
    assert.ok(callsOn >= 1, 'une passe quand EDICT_CYCLE_ON=1')
    stopOn()
  } finally {
    if (previous == null) delete process.env.EDICT_CYCLE_ON
    else process.env.EDICT_CYCLE_ON = previous
  }
})
