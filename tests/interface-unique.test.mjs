import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { ECRAN_TABS, ECRAN_ROUTES, ecranView } from '../src/ecran.js'

const VIEW_FILES = ['src/archipelago.js', 'src/ecran.js', 'src/ville.js', 'src/outputs.js', 'src/organisation.js', 'src/autonomie.js', 'src/pieces.js']
const read = p => readFileSync(p, 'utf8')

function makeModel() {
  return async input => {
    const id = input.personnage?.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi enregistre la demande et suit son exécution réelle.', model: 'mock-auto' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Relever les mesures réelles', consigne: 'Relève les mesures réelles de la zone demandée.' }] }), model: 'mock-auto' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel, rôle autorisé et consigne concrète.' }), model: 'mock-auto' }
    if (id === 'shangshu') return { text: 'Rapport compilé à partir des résultats réels.', model: 'mock-auto' }
    return { text: `${input.personnage?.name || id || 'Agent'} a exécuté la sous-tâche réelle.`, model: 'mock-auto' }
  }
}

test('Interface unique · un seul point d’entrée vers l’écran, aucun menu concurrent dans le HUD', async () => {
  const arch = read('src/archipelago.js')
  // Un bouton « Écran » unique dans la barre du haut, et un dans l’intérieur d’un bureau (le HUD y est masqué).
  const hud = arch.slice(arch.indexOf('function renderHud'), arch.indexOf('function paintTop'))
  assert.equal((hud.match(/data-act="ecran"/g) || []).length, 1, 'un seul bouton Écran dans la barre du haut')
  assert.match(hud, /aria-label="Ouvrir l’écran de la ville"/)
  const office = arch.slice(arch.indexOf('function officePanelHtml'), arch.indexOf('function panel()'))
  assert.equal((office.match(/data-act="ecran"/g) || []).length, 1, 'un seul bouton Écran dans un bureau')
  assert.match(arch, /querySelectorAll\('\[data-act="ecran"\]'\)\.forEach\(b=>b\.onclick=\(\)=>openEcran\(\)\)/)
  assert.match(arch, /openEcran\(\)/)
  assert.match(arch, /from '\.\/ecran\.js'/)
  // Plus aucun appel d’ouverture de menu concurrent depuis le HUD.
  for (const call of ['openProduction(', 'openOrganisation(', 'openAutonomie(', 'openPieces(', 'openFiche(']) {
    assert.ok(!arch.includes(call), 'appel de menu concurrent interdit depuis le HUD : ' + call)
  }
  assert.doesNotMatch(arch, /data-act="production"/)
  assert.doesNotMatch(arch, /data-open-production/)
  // Les anciens dialogues ne créent plus de <dialog> ni de showModal : seul ecran.js ouvre l’écran.
  for (const file of ['src/outputs.js', 'src/organisation.js', 'src/autonomie.js', 'src/pieces.js']) {
    const js = read(file)
    assert.doesNotMatch(js, /createElement\('dialog'\)/, file + ' ne crée plus de dialogue séparé')
    assert.doesNotMatch(js, /\.showModal\(\)/, file + ' n’ouvre plus de menu séparé')
    assert.match(js, /ecran-open|ecran-fiche/, file + ' redirige vers l’écran unique')
  }
  const ecran = read('src/ecran.js')
  assert.match(ecran, /createElement\('dialog'\)/)
  // Un panneau non modal posé sur la ville : jamais showModal().
  assert.match(ecran, /dlg\.show\(\)/)
  assert.doesNotMatch(ecran, /showModal\(\)/)
  assert.match(ecran, /data-ecran-tab/)
  assert.match(ecran, /data-fiche-back/)
  // Les 7 onglets de l'écran unique restent atteignables, Activité en tête et Paramètres en dernier ; l'ancien HUD (feuille + 5 onglets du bas) n'existe plus.
  assert.deepEqual(ECRAN_TABS.map(([id]) => id), ['activite', 'production', 'globe', 'objectifs', 'bureaux', 'decisions', 'parametres'])
  for (const gone of ['class="sheet"', 'class="sheethead"', 'class="peek"', 'class="tabs"', 'data-act="toggleSheet"', 'data-tab=', 'function cityTab', 'function peopleTab', 'function buildingsTab', 'function dataTab', 'function settingsTab', 'const TABS=']) {
    assert.ok(!arch.includes(gone), 'ancien HUD retiré : ' + gone)
  }
})

test('Interface unique · aucun compteur ni libellé de simulation en dur dans les vues', async () => {
  const removed = ['Bonheur', 'Revenu / jour', 'Organiser la fête', 'Relais des îles', 'Objectif 4 sur 12', '62 bâtiments', 'Centre de données 25', '+180 ₳', 'Budget</small>', 'Jour ${s.day}']
  for (const file of VIEW_FILES) {
    const js = read(file)
    for (const label of removed) {
      assert.ok(!js.includes(label), `${file} ne doit plus afficher « ${label} »`)
    }
  }
  // Les compteurs de l’écran ne sont jamais des nombres écrits en dur : ils passent par countDash/numDash.
  const ecran = read('src/ecran.js')
  assert.match(ecran, /countDash\(/)
  assert.doesNotMatch(ecran, /<b>\d[\d\s.,]*<\/b>/)
  assert.doesNotMatch(ecran, /<small>(Livraisons|Zones|Agents|Bureaux|Décisions|Pièces|Postes)<\/small><b>\d/)
})

test('Interface unique · chaque compteur affiché correspond à une route API réelle', async () => {
  const DB = openDB()
  const now = Date.now()
  const zone = JSON.stringify({ country: 'IT', type: 'region', code: '18', label: 'Calabre', title: 'Région 18 Calabre' })
  const ins = DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  ins.bind('interface-liv-1', 'sante', zone, 772, 'pharmacies', new Date(now).toISOString(), JSON.stringify({ key: 'istat', name: 'ISTAT' }), 'analyses', 'cartographe', 7, 'data/atlas/idle-it/sante.json', now).run()
  ins.bind('interface-liv-2', 'sante', zone, 773, 'pharmacies', new Date(now + 1).toISOString(), JSON.stringify({ key: 'istat', name: 'ISTAT' }), 'analyses', 'cartographe', 7, 'data/atlas/idle-it/sante.json', now + 1).run()
  DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
    .bind(null, now, 'taizi', 'Taizi', 'delegation', 'deleguer', null, 'Décision réelle pour vérifier le compteur lié à sa route.', 'appliquee').run()
  // Chaque route lue par l’écran est une route API réelle et répond 200.
  for (const route of Object.values(ECRAN_ROUTES)) {
    assert.match(route, /^\/api\//)
    const r = await worker.fetch(new Request('https://local' + route), { DB })
    assert.equal(r.status, 200, route)
  }
  const get = async p => (await worker.fetch(new Request('https://local' + p), { DB })).json()
  const data = {
    city: await get(ECRAN_ROUTES.city),
    production: await get(ECRAN_ROUTES.production),
    hierarchie: await get(ECRAN_ROUTES.hierarchie),
    taches: await get(ECRAN_ROUTES.taches),
    autonomie: await get(ECRAN_ROUTES.autonomie),
    organisation: await get(ECRAN_ROUTES.organisation),
    personnages: await get(ECRAN_ROUTES.personnages),
    droits: await get(ECRAN_ROUTES.droits),
    outbox: await get(ECRAN_ROUTES.outbox),
    map: await get(ECRAN_ROUTES.map),
    goal: await get(ECRAN_ROUTES.goal),
    world: await get(ECRAN_ROUTES.world),
    roadmap: await get(ECRAN_ROUTES.roadmap),
  }
  assert.equal(data.city.deliveries, 2)
  const prod = ecranView('production', data)
  assert.match(prod, /<small>Livraisons<\/small><b>2<\/b>/, 'compteur Livraisons = valeur réelle de /api/ville/city')
  assert.match(prod, /<small>Zones livrées<\/small><b>1<\/b>/, 'compteur Zones = valeur réelle de la route')
  assert.ok(prod.includes('data-fiche="delivery:interface-liv-1"'))
  assert.ok(prod.indexOf('Dernières livraisons utiles') < prod.indexOf('ecranCards'), 'les livraisons récentes précèdent les compteurs')
  assert.ok(prod.includes('data-open-pieces="'), 'les pièces réelles de /api/ville/droits sont dans le même écran')
  const dec = ecranView('decisions', data)
  assert.match(dec, /<small>Décisions<\/small><b>1<\/b>/, 'compteur Décisions = /api/ville/edict/autonomie')
  assert.ok(dec.includes('Décision réelle pour vérifier le compteur lié à sa route.'))
  // Un compteur absent de l’API reste « — », jamais un chiffre inventé.
  const empty = ecranView('production', {})
  assert.match(empty, /<small>Livraisons<\/small><b>—<\/b>/)
  assert.doesNotMatch(empty, /undefined|NaN/)
})

test('Interface unique · les unités de bureau viennent des rôles, tâches et mesures réels de la base', async () => {
  const src = read('worker/autonomie.js')
  assert.doesNotMatch(src, /switch\s*\(\s*bureau\.id\s*\)/, 'plus de switch sur bureau.id')
  for (const old of ["'décisions autonomes'", "'zones au catalogue'", "'robots actifs'", "'mesures de la zone'", "'exécutions autonomes'", "'agents du bureau'"]) {
    assert.ok(!src.includes(old), 'unité écrite en dur supprimée : ' + old)
  }
  assert.doesNotMatch(src, /villeAutonomieMesureBureau|villeAutonomieTravailBureaux/, 'générateurs de compteurs supprimés')
  assert.doesNotMatch(src, /ville_executions WHERE tool=\?/, 'aucune livraison fabriquée depuis les exécutions')
  // Une seule version de la garde anti-compteurs et de l’anti-doublon dans l’écriture ATLAS.
  const atlas = read('worker/atlas-deliver.js')
  assert.match(atlas, /ATLAS_COMPTEUR_UNITE_RE/, 'garde anti-compteurs unique')
  assert.match(atlas, /doublon: true/, 'anti-doublon unique zone+source+mesure+jour')
  assert.match(atlas, /neuve: false/, 'livraison existante non réécrite')
  assert.match(atlas, /function villeAtlasDeliveryRoles\(\)/, 'les rôles de livraison sont déduits du catalogue des mesures')
  assert.doesNotMatch(atlas, /ATLAS_DELIVERY_ROLES = \[/, 'aucune liste de rôles de livraison écrite en dur')
  // Preuve serveur : deux cycles réels livrent des faits neufs, jamais de compteurs,
  // chaque livraison est liée à une tâche d’agent terminée et aucune n’est rejouée.
  const dir = mkdtempSync(join(tmpdir(), 'idle-interface-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB(join(dir, 'ville.sqlite'))
    const env = { DB, VILLE_MODEL: makeModel() }
    const post = async path => {
      const r = await worker.fetch(new Request('https://local/api/ville' + path, { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}' }), env)
      assert.equal(r.status, 200, path)
      return r.json()
    }
    const c1 = await post('/edict/cycle')
    assert.equal(c1.ok, true)
    const c2 = await post('/edict/cycle')
    assert.equal(c2.ok, true)
    const ids1 = new Set(c1.livraisons.map(l => l.id))
    assert.ok(c2.livraisons.length >= 5, 'deuxième cycle avec livraisons neuves')
    assert.ok(c2.livraisons.every(l => !ids1.has(l.id)), 'aucune livraison rejouée')
    assert.ok([...new Set(c1.livraisons.map(l => l.zone.key))].length >= 1)
    for (const l of [...c1.livraisons, ...c2.livraisons]) {
      const persRow = DB.prepare('SELECT data FROM ville_personnages WHERE id=?').bind(l.agent.id).first()
      const persData = persRow ? JSON.parse(persRow.data) : null
      assert.ok(['hubu', 'bingbu', 'libu'].includes(l.agent.id) || (persData && persData.roleMesure), 'agent de mesure réel ou recruté avec roleMesure : ' + l.agent.id)
      assert.ok(!/exécutions|agents|robots|tâches|zones au catalogue/i.test(l.unit), 'unité de fait réel : ' + l.unit)
      assert.ok(l.task?.agentTask != null, 'livraison rattachée à une tâche d’agent')
      assert.ok(l.source?.name && (l.source?.file || l.source?.url || l.source?.dataset), 'provenance réelle')
      const row = DB.prepare('SELECT * FROM ville_livraisons WHERE id=?').bind(l.id).first()
      assert.ok(row && row.tache_agent === l.task.agentTask, 'ligne en base liée à la tâche agent')
    }
    const taches = DB.prepare('SELECT * FROM ville_taches_agents').all().results
    assert.ok(taches.length >= 3)
    for (const t of taches.filter(x => x.etat === 'terminee')) {
      const ids = JSON.parse(t.livraison || '[]')
      assert.ok(ids.length >= 1, 'tâche terminée avec livraison neuve : ' + t.id)
      const nb = DB.prepare('SELECT COUNT(*) n FROM ville_livraisons WHERE tache_agent=?').bind(t.id).first().n
      assert.equal(nb, ids.length, 'livraisons rattachées cohérentes pour la tâche ' + t.id)
    }
  } finally {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})
