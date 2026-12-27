import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { DASH, chainLinks, hierarchyState, progressPct, budgetDash, remainingCount } from '../src/atelier-model.js'

test('Hiérarchie · chaîne complète objectif → projet → sous-projet → mission → objectif → tâche → sous-tâche → livraison → zone → mesure', () => {
  const d = {
    id: 'del-1', theme: 'sante', value: 1680, unit: 'pharmacies', measuredAt: '2026-12-27T09:00:00.000Z', writtenAt: '2026-12-27T09:01:00.000Z',
    zone: { key: 'IT:region:01', title: 'Piemonte', type: 'region', code: '01', country: 'IT' },
    agent: { id: 'hubu', name: 'Hubu' }, bureau: { id: 'analyses', label: 'Bureau des analyses' },
    task: { id: 7, titre: 'Mesurer Piemonte' }, source: { key: 'istat-health', name: 'Ministère de la Santé', url: '/data/it-health.json' },
    hierarchie: {
      goal: { id: 'atlas-sources', label: 'Intégrer toutes les sources d’ATLAS' },
      project: { id: 'atlas:integration', label: 'Intégration des sources ATLAS' },
      subproject: { id: 'atlas:pays:IT', label: 'Pays · Italia' },
      mission: { id: 'mission:tache:7', label: 'Tâche n°7' },
      objective: { id: 'objectif:mission:tache:7', label: 'Sous-tâches de la mission' },
      task: { id: 'tache:7', tache: 7, label: 'Tâche n°7' },
      subtask: { id: 'sous:7:0', label: 'Lire ISTAT' },
    },
  }
  const chain = chainLinks(d)
  assert.deepEqual(chain.map(x => x.kind), ['goal', 'project', 'subproject', 'mission', 'objective', 'task', 'subtask', 'source', 'agent', 'bureau', 'delivery', 'zone', 'measure'])
  assert.equal(chain[0].id, 'atlas-sources')
  assert.equal(chain[1].id, 'atlas:integration')
  assert.equal(chain[2].id, 'atlas:pays:IT')
  assert.equal(chain[3].id, 'mission:tache:7')
  assert.equal(chain[4].id, 'objectif:mission:tache:7')
  assert.equal(chain[5].id, '7')
  assert.equal(chain[6].id, 'sous:7:0')
  assert.equal(chain[7].id, 'istat-health')
  assert.equal(chain[12].label, 'Carte ATLAS')
  // Chaîne incomplète : les niveaux sans identifiant restent des étapes « — », sans bouton mort.
  const missing = chainLinks({ id: 'del-2', hierarchie: { goal: { id: 'atlas-sources', label: 'Cap' } } })
  assert.equal(missing.length, 13)
  assert.equal(missing[1].id, '')
  assert.equal(missing[1].label, DASH)
  assert.equal(missing[6].id, '')
  // Libellés et calculs partagés : un champ absent s'affiche « — ».
  assert.equal(hierarchyState('bloque'), 'bloqué')
  assert.equal(hierarchyState(undefined), DASH)
  assert.equal(progressPct(0.5), '50 %')
  assert.equal(progressPct(null), DASH)
  assert.equal(budgetDash(300), '300 ₳')
  assert.equal(budgetDash(undefined), DASH)
  assert.equal(remainingCount(10, 4), 6)
  assert.equal(remainingCount(null, 4), null)
})

test('Hiérarchie · objectif d’ensemble, projets, sous-projets, missions et objectifs sont stockés et calculés depuis les données réelles', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const res = await get('/api/ville/edict/hierarchie')
  assert.equal(res.status, 200)
  const h = await res.json()
  assert.equal(h.ok, true)
  assert.equal(h.goal.id, 'atlas-sources')
  assert.match(h.goal.label, /ATLAS/)
  assert.ok(h.goal.cible > 0, 'cible calculée depuis le catalogue ATLAS')
  assert.ok(h.goal.atteint >= 0 && h.goal.atteint <= h.goal.cible)
  assert.equal(h.goal.unite, 'mesures ATLAS')
  assert.ok(h.counts.projets >= 2 && h.counts.sousProjets > 0 && h.counts.missions > 0 && h.counts.objectifs > 0)
  const root = h.projects.find(p => p.id === 'atlas:integration')
  assert.ok(root && root.kind === 'projet' && root.parent == null)
  assert.ok(root.budget > 0, 'budget réel issu de budgetParBureau et des bureaux du catalogue')
  assert.ok(h.projects.some(p => p.id === 'atlas:pays:IT' && p.kind === 'sous-projet' && p.parent === 'atlas:integration'))
  assert.ok(h.projects.some(p => p.id.startsWith('roadmap:P0') && p.kind === 'projet'), 'feuille de route STARNET reprise')
  assert.ok(h.projects.some(p => p.id === 'atlas:mission:mission-pilote-01'), 'mission réelle STARNET reprise')
  const blocked = h.projects.filter(p => p.statut === 'bloque')
  assert.ok(blocked.length > 0, 'un projet réellement bloqué est visible')
  assert.ok(h.projects.some(p => p.statut === 'en_cours'), 'un projet réellement en cours est visible')
  const mission = h.missions.find(m => m.id.startsWith('mission:atlas:'))
  assert.ok(mission && mission.statut)
  assert.ok(h.objectives.some(o => o.mission === mission.id && o.cible > 0 && o.atteint >= 0))
  // Persistance réelle des tables de hiérarchie.
  for (const table of ['ville_hierarchie_objectif', 'ville_hierarchie_projets', 'ville_hierarchie_missions', 'ville_hierarchie_objectifs', 'ville_hierarchie_taches']) {
    assert.ok(DB.prepare(`SELECT COUNT(*) n FROM ${table}`).first().n >= 0, table)
  }
  assert.ok(DB.prepare('SELECT COUNT(*) n FROM ville_hierarchie_projets').first().n > 0)
  assert.ok(DB.prepare('SELECT COUNT(*) n FROM ville_hierarchie_missions').first().n > 0)
  // Chaque niveau a une fiche réelle et des liens vers ses enfants et son parent.
  const goal = await (await get('/api/ville/edict/production?kind=goal&id=' + encodeURIComponent(h.goal.id))).json()
  assert.equal(goal.ok, true)
  assert.ok(goal.projects.some(p => p.id === 'atlas:integration'))
  const proj = await (await get('/api/ville/edict/production?kind=project&id=' + encodeURIComponent('atlas:pays:IT'))).json()
  assert.equal(proj.ok, true)
  assert.equal(proj.project.kind, 'sous-projet')
  assert.deepEqual(proj.breadcrumbs.map(c => c.kind), ['goal', 'project', 'subproject'])
  assert.ok(proj.missions.length > 0)
  const m = proj.missions[0]
  const missionDetail = await (await get('/api/ville/edict/production?kind=mission&id=' + encodeURIComponent(m.id))).json()
  assert.equal(missionDetail.ok, true)
  assert.ok(missionDetail.objectives.length > 0)
  assert.equal(missionDetail.objectives[0].mission, m.id)
  const objDetail = await (await get('/api/ville/edict/production?kind=objective&id=' + encodeURIComponent(missionDetail.objectives[0].id))).json()
  assert.equal(objDetail.ok, true)
  assert.equal(objDetail.objective.mission, m.id)
  assert.ok(objDetail.breadcrumbs.some(c => c.kind === 'goal'))
  const unknown = await get('/api/ville/edict/production?kind=project&id=inconnu')
  assert.equal(unknown.status, 404)
})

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

test('Hiérarchie · le travail réel d’un agent se range sous mission → projet → objectif d’ensemble et se remonte depuis la livraison', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-hierarchie-'))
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
  const cleanup = () => {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  try {
    const before = await getJson('/edict/hierarchie')
    const itBefore = before.projects.find(p => p.id === 'atlas:pays:IT')
    assert.ok(itBefore, 'sous-projet Italie présent')
    assert.equal(itBefore.statut, 'bloque', 'sans livraison récente, le sous-projet reste bloqué')
    assert.ok(itBefore.details.restantes > 0)

    const r = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    assert.ok(r.tache, 'tâche réelle')
    const t = await waitTask(getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    const planLen = t.plan.length

    const h = await getJson('/edict/hierarchie')
    assert.ok(h.goal.atteint > before.goal.atteint, 'la progression de l’objectif d’ensemble augmente avec les livraisons réelles')
    const itAfter = h.projects.find(p => p.id === 'atlas:pays:IT')
    assert.ok(['en_cours', 'termine'].includes(itAfter.statut), 'le sous-projet se débloque en jouant : ' + itAfter.statut)
    assert.ok(h.projects.some(p => p.statut === 'bloque'), 'les autres sous-projets bloqués restent visibles')

    const mission = h.missions.find(m => m.tache === r.tache)
    assert.ok(mission, 'mission créée pour la tâche réelle')
    assert.equal(mission.id, 'mission:tache:' + r.tache)
    assert.equal(mission.statut, 'terminee')
    assert.ok(mission.debut && mission.fin && mission.resultat, 'mission datée avec son résultat')
    assert.equal(mission.projet, 'atlas:pays:IT')
    assert.ok(mission.bureau)

    const objective = h.objectives.find(o => o.mission === mission.id)
    assert.ok(objective, 'objectif mesurable de la mission')
    assert.equal(objective.cible, planLen)
    assert.equal(objective.atteint, t.resultats.filter(x => x.ok).length)
    assert.ok(objective.atteint > 0)
    assert.equal(objective.unite, 'sous-tâches')

    const works = h.tasks.filter(w => w.tache === r.tache)
    const parent = works.find(w => w.kind === 'tache')
    const subs = works.filter(w => w.kind === 'sous-tache')
    assert.ok(parent && parent.etat === 'terminee')
    assert.equal(subs.length, planLen, 'chaque sous-tâche du plan existe en base')
    assert.ok(subs.every(w => w.id.startsWith('sous:' + r.tache + ':') && w.parent === parent.id && w.mission === mission.id))
    assert.ok(subs.some(w => w.agent === 'hubu' && w.bureau === 'analyses' && w.zone && w.source && w.livraison), 'sous-tâche reliée à agent, bureau, zone, source et livraison')
    const sub = subs.find(w => w.agent === 'hubu')
    assert.equal(sub.etat, 'terminee')
    // Tables réellement écrites en base pour cette tâche.
    assert.ok(DB.prepare('SELECT COUNT(*) n FROM ville_hierarchie_taches WHERE tache=?').bind(r.tache).first().n >= planLen)
    assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_hierarchie_missions WHERE tache=?').bind(r.tache).first().n, 1)

    // Détail de la sous-tâche puis de la tâche : liens réels, aucun bouton mort.
    const subDetail = await getJson('/edict/production?kind=subtask&id=' + encodeURIComponent(sub.id))
    assert.equal(subDetail.ok, true)
    assert.equal(subDetail.agent.id, 'hubu')
    assert.equal(subDetail.bureau.id, 'analyses')
    assert.ok(subDetail.mission?.id === mission.id)
    assert.ok(subDetail.objective?.id === objective.id)
    assert.ok(subDetail.breadcrumbs.some(c => c.kind === 'goal'))
    assert.ok(subDetail.deliveries.length > 0, 'livraisons produites par la sous-tâche')
    const taskDetail = await getJson('/edict/production?kind=task&id=' + r.tache)
    assert.equal(taskDetail.ok, true)
    assert.equal(taskDetail.subtasks.length, planLen)
    assert.equal(taskDetail.hierarchie.mission.id, mission.id)
    assert.equal(taskDetail.hierarchie.goal.id, 'atlas-sources')

    // Depuis une livraison réelle : chaîne complète jusqu'à l'objectif d'ensemble.
    const prod = await getJson('/edict/production')
    assert.ok(prod.hierarchie?.goal?.id === 'atlas-sources', 'la production expose la hiérarchie')
    const delivery = prod.recent.find(d => d.task?.id === r.tache)
    assert.ok(delivery, 'livraison de la tâche')
    const delDetail = await getJson('/edict/production?kind=delivery&id=' + encodeURIComponent(delivery.id))
    const dh = delDetail.delivery.hierarchie
    assert.equal(dh.goal.id, 'atlas-sources')
    assert.equal(dh.project.id, 'atlas:integration')
    assert.equal(dh.subproject.id, 'atlas:pays:IT')
    assert.equal(dh.mission.id, mission.id)
    assert.equal(dh.objective.id, objective.id)
    assert.ok(dh.task?.tache === r.tache)
    assert.ok(dh.subtask?.id?.startsWith('sous:' + r.tache + ':'))
    const chain = chainLinks(delDetail.delivery)
    assert.deepEqual(chain.map(x => x.kind), ['goal', 'project', 'subproject', 'mission', 'objective', 'task', 'subtask', 'source', 'agent', 'bureau', 'delivery', 'zone', 'measure'])
    for (const step of chain) {
      if (step.kind === 'measure' || step.kind === 'delivery') continue
      assert.ok(step.id, 'maillon réel non vide : ' + step.kind)
      assert.notEqual(step.label, DASH, 'libellé réel : ' + step.kind)
    }
    // Chaque niveau de la chaîne a sa fiche réelle.
    for (const [kind, id] of [
      ['goal', dh.goal.id], ['project', dh.project.id], ['subproject', dh.subproject.id],
      ['mission', dh.mission.id], ['objective', dh.objective.id], ['task', String(dh.task.tache)], ['subtask', dh.subtask.id],
    ]) {
      const d = await getJson('/edict/production?kind=' + kind + '&id=' + encodeURIComponent(id))
      assert.equal(d.ok, true, 'fiche réelle ' + kind + ':' + id)
    }
  } finally {
    cleanup()
  }
})

test('Hiérarchie · interface unique par niveaux, fiches liées, récompenses et bureaux visitables', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const arch = await (await get('/src/archipelago.js')).text()
  assert.match(arch, /from '\.\/organisation\.js'/)
  assert.match(arch, /hierarchieSummaryHtml/)
  assert.match(arch, /trackHierarchy/)
  assert.match(arch, /MISSION_BOUNTY/)
  assert.match(arch, /PROJECT_BOUNTY/)
  assert.match(arch, /data-open-organisation/)
  assert.match(arch, /officeHierarchyHtml/)
  assert.match(arch, /officeHierarchyHtml\(bureaux\)/)
  assert.match(arch, /Projet bloqué|projet bloqué/)
  assert.match(arch, /hierarchyState/)
  const org = await get('/src/organisation.js')
  assert.equal(org.status, 200)
  const o = await org.text()
  assert.match(o, /export function openOrganisation/)
  assert.match(o, /export function hierarchieSummaryHtml/)
  assert.match(o, /data-org-go/)
  assert.match(o, /data-open-organisation/)
  assert.match(o, /from '\.\/outputs\.js'/)
  assert.match(o, /openFiche/)
  for (const level of ['goal', 'project', 'subproject', 'mission', 'objective', 'task', 'subtask']) {
    assert.match(o, new RegExp(level === 'subproject' ? 'subproject' : "'" + level + "'"), 'niveau ' + level)
  }
  assert.match(o, /data-fiche/)
  const out = await (await get('/src/outputs.js')).text()
  for (const fn of ['ficheGoal', 'ficheProject', 'ficheMission', 'ficheObjective', 'ficheSubtask', 'hierarchyNav']) {
    assert.match(out, new RegExp('function ' + fn), 'fiche ' + fn)
  }
  assert.match(out, /data-fiche="subtask:\$\{esc\(w\.id\)\}"/)
  assert.match(out, /data-fiche="goal:\$\{esc\(h\.id\)\}"/)
  assert.match(out, /data-fiche="mission:\$\{esc\(m\.id\)\}"/)
  assert.match(out, /data-fiche="objective:\$\{esc\(o\.id\)\}"/)
  assert.match(out, /hierarchyNav/)
  const css = await (await get('/src/neighborhood.css')).text()
  assert.match(css, /dialog#organisation/)
  assert.match(css, /#organisationBody \.orgRow/)
  assert.match(css, /@media\(max-width:600px\)[\s\S]*#organisationBody/)
  const api = await (await get('/src/archipelago.js')).text()
  assert.doesNotMatch(api, /href="\/starnet"/)
  assert.doesNotMatch(api, /href="\/productions"/)
})
