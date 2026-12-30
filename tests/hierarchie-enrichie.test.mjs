import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { ECRAN_TABS, ecranView } from '../src/ecran.js'
import { renderEcranFiche } from '../src/outputs.js'
import { autonomieViewHtml } from '../src/autonomie.js'

function makeModel() {
  return async input => {
    const id = input.personnage.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi crée la tâche réelle.', model: 'mock-hier' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Lire ISTAT', consigne: 'Mesurer les pharmacies de la région 01' }] }), model: 'mock-hier' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel et complet.' }), model: 'mock-hier' }
    if (id === 'shangshu') return { text: 'Rapport final compilé.', model: 'mock-hier' }
    return { text: `${input.personnage.name} a livré sa mesure réelle.`, model: 'mock-hier' }
  }
}

async function waitTask(getJson, id) {
  for (let i = 0; i < 200; i++) {
    const edict = await getJson('/edict')
    const t = edict.taches.find(x => x.id === id)
    if (t && ['terminee', 'rejetee', 'bloquee'].includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 20))
  }
  throw Error('tâche non terminée : ' + id)
}

test('Hiérarchie enrichie · parent, état, agent, zone et mesure réels à chaque niveau, en base, par API et à l’écran', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-hier-enrichie-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: makeModel() }
  const fwd = { 'x-forwarded-host': 'bureaux.hier.test', 'x-forwarded-proto': 'https' }
  const request = (path, body) => worker.fetch(new Request('http://127.0.0.1/api/ville' + path, body
    ? { method: 'POST', headers: { ...fwd, 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { headers: fwd }), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const getSafe = async path => {
    try { const r = await request(path); return r.ok ? r.json() : null } catch { return null }
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  try {
    const ordered = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    assert.ok(ordered.tache)
    const t = await waitTask(getJson, ordered.tache)
    assert.equal(t.etat, 'terminee')
    const planLen = t.plan.length
    const okCount = t.resultats.filter(x => x.ok).length

    const h = await getJson('/edict/hierarchie')
    const goal = h.goal
    assert.equal(goal.parent, null)
    assert.ok(goal.etat, 'objectif d’ensemble : état réel')
    assert.equal(goal.agent, null, 'aucun agent unique inventé pour l’objectif d’ensemble')
    assert.equal(goal.zone, null, 'aucune zone unique inventée pour l’objectif d’ensemble')
    assert.equal(goal.mesure.cible, goal.cible)
    assert.equal(goal.mesure.atteint, goal.atteint)
    assert.equal(goal.mesure.unite, goal.unite)
    assert.equal(goal.mesure.reste, goal.cible - goal.atteint)

    const root = h.projects.find(p => p.id === 'atlas:integration')
    assert.ok(root)
    assert.equal(root.parent, null)
    assert.equal(root.etat, root.statut)
    assert.ok(root.mesure && root.mesure.cible === root.details.mesures && root.mesure.atteint === root.details.livrees && root.mesure.reste === root.details.restantes)
    assert.ok(root.zone && root.zone.key, 'zone réelle du projet racine')
    assert.equal(root.agent, null)

    const it = h.projects.find(p => p.id === 'atlas:pays:IT')
    assert.ok(it)
    assert.equal(it.parent, 'atlas:integration')
    assert.equal(it.etat, it.statut)
    assert.ok(it.zone && it.zone.key, 'zone réelle du sous-projet')
    assert.ok(it.mesure && it.mesure.cible > 0 && it.mesure.cible === it.mesure.atteint + it.mesure.reste)
    assert.equal(it.mesure.unite, 'mesures')
    assert.ok(h.projects.some(p => p.agent), 'les responsables réels existants (feuille de route, missions) sont conservés')
    const roadmapWithAgent = h.projects.find(p => p.agent && p.mesure)
    assert.ok(roadmapWithAgent, 'un projet réel porte son agent et sa mesure')
    assert.equal(roadmapWithAgent.parent != null, roadmapWithAgent.kind === 'sous-projet')

    const mission = h.missions.find(m => m.tache === ordered.tache)
    assert.ok(mission)
    assert.equal(mission.parent, 'atlas:pays:IT')
    assert.equal(mission.projet, 'atlas:pays:IT')
    assert.equal(mission.etat, mission.statut)
    assert.equal(mission.statut, 'terminee')
    assert.equal(mission.agent, t.plan[0].role, 'agent responsable réel de la mission')
    assert.ok(mission.zone && mission.zone.key, 'zone réelle de la mission')
    assert.deepEqual(mission.mesure, { cible: planLen, atteint: okCount, unite: 'sous-tâches', reste: planLen - okCount })

    const objective = h.objectives.find(o => o.mission === mission.id)
    assert.ok(objective)
    assert.equal(objective.parent, mission.id)
    assert.equal(objective.etat, mission.statut)
    assert.equal(objective.agent, mission.agent)
    assert.ok(objective.zone && objective.zone.key, 'zone réelle de l’objectif')
    assert.deepEqual(objective.mesure, mission.mesure)

    const works = h.tasks.filter(w => w.tache === ordered.tache)
    const parent = works.find(w => w.kind === 'tache')
    const subs = works.filter(w => w.kind === 'sous-tache')
    assert.ok(parent && parent.etat === 'terminee' && parent.parent === null)
    assert.equal(parent.agent, mission.agent)
    assert.ok(parent.bureau && parent.zone && parent.zone.key)
    assert.ok(parent.mesure && parent.mesure.id && typeof parent.mesure.valeur === 'number' && parent.mesure.unite && parent.mesure.theme && parent.mesure.mesure_le, 'mesure réelle issue de la livraison de la tâche')
    const sub = subs.find(w => w.agent === 'hubu')
    assert.ok(sub)
    assert.equal(sub.parent, parent.id)
    assert.equal(sub.mission, mission.id)
    assert.equal(sub.agent, 'hubu')
    assert.ok(sub.zone && sub.zone.key && sub.bureau === 'analyses')
    assert.ok(sub.mesure && sub.mesure.id && typeof sub.mesure.valeur === 'number' && sub.mesure.unite, 'mesure réelle de la sous-tâche')
    assert.ok(subs.every(w => w.agent && w.etat), 'chaque sous-tâche a un agent et un état réels')

    // Persistance en base des nouvelles colonnes normalisées.
    const gRow = DB.prepare('SELECT parent,etat,agent,zone,mesure FROM ville_hierarchie_objectif WHERE id=?').bind(goal.id).first()
    assert.equal(gRow.parent, null)
    assert.equal(gRow.etat, goal.etat)
    assert.equal(gRow.agent, null)
    assert.equal(gRow.zone, null)
    assert.deepEqual(JSON.parse(gRow.mesure), goal.mesure)
    const pRow = DB.prepare('SELECT parent,etat,agent,zone,mesure FROM ville_hierarchie_projets WHERE id=?').bind('atlas:pays:IT').first()
    assert.equal(pRow.parent, 'atlas:integration')
    assert.equal(pRow.etat, it.etat)
    assert.equal(pRow.agent, null)
    assert.ok(JSON.parse(pRow.zone).key && JSON.parse(pRow.mesure).cible > 0)
    const mRow = DB.prepare('SELECT projet,etat,agent,mesure,zone FROM ville_hierarchie_missions WHERE id=?').bind(mission.id).first()
    assert.equal(mRow.projet, mission.projet)
    assert.equal(mRow.etat, mission.etat)
    assert.equal(mRow.agent, mission.agent)
    assert.deepEqual(JSON.parse(mRow.mesure), mission.mesure)
    assert.ok(JSON.parse(mRow.zone).key)
    const oRow = DB.prepare('SELECT mission,etat,agent,zone,mesure FROM ville_hierarchie_objectifs WHERE id=?').bind(objective.id).first()
    assert.equal(oRow.mission, mission.id)
    assert.equal(oRow.etat, objective.etat)
    assert.equal(oRow.agent, objective.agent)
    assert.ok(JSON.parse(oRow.zone).key && JSON.parse(oRow.mesure).cible === planLen)
    const wRow = DB.prepare('SELECT mission,parent,etat,agent,zone,mesure FROM ville_hierarchie_taches WHERE id=?').bind(sub.id).first()
    assert.equal(wRow.mission, mission.id)
    assert.equal(wRow.parent, parent.id)
    assert.equal(wRow.etat, sub.etat)
    assert.equal(wRow.agent, 'hubu')
    assert.ok(JSON.parse(wRow.zone).key && JSON.parse(wRow.mesure).id)

    // Remontée depuis l'agent et la tâche par l'API réelle.
    const agentDetail = await getJson('/edict/production?kind=agent&id=hubu')
    assert.equal(agentDetail.ok, true)
    assert.equal(agentDetail.hierarchie.goal.id, 'atlas-sources')
    assert.equal(agentDetail.hierarchie.project.id, 'atlas:integration')
    assert.equal(agentDetail.hierarchie.subproject.id, 'atlas:pays:IT')
    assert.equal(agentDetail.hierarchie.mission.id, mission.id)
    assert.equal(agentDetail.hierarchie.objective.id, objective.id)
    assert.ok(Array.isArray(agentDetail.hierarchies) && agentDetail.hierarchies.length >= 1)
    const taskDetail = await getJson('/edict/production?kind=task&id=' + ordered.tache)
    assert.equal(taskDetail.ok, true)
    assert.equal(taskDetail.work.agent, parent.agent)
    assert.equal(taskDetail.work.etat, 'terminee')
    assert.deepEqual(taskDetail.work.mesure, parent.mesure)
    assert.ok(taskDetail.subtasks.every(w => w.mesure && w.mesure.id), 'sous-tâches de la fiche tâche avec mesure')
    assert.equal(taskDetail.hierarchie.goal.id, 'atlas-sources')
    assert.equal(taskDetail.hierarchie.mission.id, mission.id)
    assert.equal(taskDetail.hierarchie.objective.id, objective.id)
    const goalDetail = await getJson('/edict/production?kind=goal&id=atlas-sources')
    assert.deepEqual(goalDetail.goal.mesure, goal.mesure)
    assert.equal(goalDetail.goal.etat, goal.etat)
    const subDetail = await getJson('/edict/production?kind=subtask&id=' + encodeURIComponent(sub.id))
    assert.deepEqual(subDetail.subtask.mesure, sub.mesure)
    assert.equal(subDetail.agent.id, 'hubu')

    // Une seule vue, 7 onglets (dont Paramètres) ; chaque écran de travail pointe vers la même hiérarchie réelle.
    assert.equal(ECRAN_TABS.length, 7)
    const [taches, prod, activite, autonomie, organisation, personnages, droits, outbox, city, goalSn, roadmap] = await Promise.all([
      getSafe('/edict/taches'), getSafe('/edict/production'), getSafe('/edict/activite'), getSafe('/edict/autonomie'),
      getSafe('/organisation'), getSafe('/personnages'), getSafe('/droits'), getSafe('/outbox'), getSafe('/city'), getSafe('/../starnet/goal'), getSafe('/../starnet/roadmap'),
    ])
    const data = { hierarchie: h, production: prod, activite, autonomie, organisation, personnages, droits, outbox, city, goal: goalSn, roadmap, taches }
    const activiteHtml = ecranView('activite', data, { nature: 'tous' })
    const productionHtml = ecranView('production', data)
    const objectifsHtml = ecranView('objectifs', data)
    const bureauxHtml = ecranView('bureaux', data)
    const decisionsHtml = ecranView('decisions', data)
    for (const [name, html] of [['Activité', activiteHtml], ['Production', productionHtml], ['Bureaux', bureauxHtml], ['Décisions', decisionsHtml], ['Objectifs', objectifsHtml]]) {
      assert.match(html, /data-fiche="goal:atlas-sources"/, name + ' pointe vers l’objectif d’ensemble réel')
    }
    assert.match(activiteHtml, /Hiérarchie réelle du travail/)
    assert.match(activiteHtml, /data-fiche="task:\d+"/, 'Activité relie une tâche à sa hiérarchie')
    assert.match(productionHtml, /Hiérarchie réelle du travail/)
    assert.match(bureauxHtml, /data-fiche="agent:hubu"/, 'Bureaux ouvre la fiche agent qui porte la chaîne')
    assert.match(objectifsHtml, /resp\. hubu/, 'Objectifs montre l’agent responsable réel')
    assert.ok(objectifsHtml.includes(`${planLen}/${planLen} sous-tâches`), 'Objectifs montre la mesure réelle de la mission')
    assert.match(decisionsHtml, /Hiérarchie réelle du travail/)
    assert.doesNotMatch([activiteHtml, productionHtml, objectifsHtml, bureauxHtml, decisionsHtml].join(''), /<a [^>]*href="\/(?:objectifs|hierarchie|production|bureaux|decisions)/, 'aucune nouvelle page empilée')

    // Fiches : la chaîne se descend et remonte, les champs absents restent « — ».
    const agentHtml = renderEcranFiche('agent', agentDetail)
    assert.match(agentHtml, /aria-label="Hiérarchie réelle du travail"/)
    assert.match(agentHtml, new RegExp('data-fiche="mission:' + mission.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'))
    assert.match(agentHtml, /data-fiche="objective:/)
    assert.match(agentHtml, /data-fiche="goal:atlas-sources"/)
    const taskHtml = renderEcranFiche('task', taskDetail)
    assert.match(taskHtml, /Mesure : /)
    assert.match(taskHtml, /data-fiche="agent:hubu"/)
    assert.match(taskHtml, /data-fiche="zone:/)
    const goalHtml = renderEcranFiche('goal', goalDetail)
    assert.match(goalHtml, /Mesure : /)
    assert.match(goalHtml, /Zone : —/)
    assert.match(goalHtml, /Responsable : —/)
    const subHtml = renderEcranFiche('subtask', subDetail)
    assert.match(subHtml, /Mesure : /)
    const missingHtml = renderEcranFiche('project', { ok: true, kind: 'project', project: { id: 'p-vide', label: 'Projet sans champs', kind: 'projet' }, root: { id: 'p-vide', label: 'Projet sans champs' }, goal: null, children: [], missions: [], deliveries: [] })
    assert.match(missingHtml, /Responsable : —/)
    assert.match(missingHtml, /Mesure : —/)
    assert.match(missingHtml, /Zone : —/)
  } finally { cleanup() }
})

test('Hiérarchie enrichie · Décisions autonomes relie chaque décision à sa mission, son projet, sa tâche, sa livraison ou sa zone réels', () => {
  const data = {
    counts: { decisions: 3, cycles: 0, passesUtiles: 1, passesSansEffet: 0, serieSansEffet: 0 },
    etat: { compteursPasses: { passesUtiles: 1, passesSansEffet: 0, serieSansEffet: 0 } },
    besoins: {}, decisions: [
      { id: 1, action: 'planifier', acteur: 'zhongshu', at: '2026-12-28T10:00:00.000Z', cible: 'mission', cible_label: 'Mission réelle', motif: 'Besoin mesuré', categorie: 'evolution', ref_mission: 'mission:tache:7', ref_projet: 'atlas:pays:IT', ref_tache: 7 },
    ], boucle: { etapes: [] },
  }
  const html = autonomieViewHtml(data, { filtre: 'toutes', hierarchie: { goal: { id: 'atlas-sources', label: 'Intégrer toutes les sources d’ATLAS' }, counts: { projets: 1, sousProjets: 1, missions: 1, objectifs: 1, taches: 1, sousTaches: 1 } } })
  assert.match(html, /data-fiche="goal:atlas-sources"/)
  assert.match(html, /data-fiche="mission:mission:tache:7"/)
  assert.match(html, /data-fiche="project:atlas:pays:IT"/)
  assert.match(html, /data-fiche="task:7"/)
  assert.equal(ECRAN_TABS.length, 7)
})
