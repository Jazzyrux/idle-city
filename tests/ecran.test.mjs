import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { ECRAN_ATLAS_URL, ECRAN_TABS, ECRAN_ROUTES, ecranView, ecranPanelLines } from '../src/ecran.js'

const ROUTES = Object.values(ECRAN_ROUTES)

async function readRoute(db, path) {
  const r = await worker.fetch(new Request('https://local' + path), { DB: db })
  assert.equal(r.status, 200, path + ' doit répondre 200')
  return r.json()
}

test('Écran flottant · présent dans la scène 3D, positionné dans l’air, cliquable pour ouvrir en grand', async () => {
  const DB = openDB()
  const get = async p => { const r = await worker.fetch(new Request('https://local' + p), { DB }); assert.equal(r.status, 200, p); return r }
  const arch = await (await get('/src/archipelago.js')).text()
  // Le panneau 3D vit dans la scène, au-dessus de la ville, et sa texture est peinte avec les données réelles.
  assert.match(arch, /from '\.\/ecran\.js'/)
  assert.match(arch, /new T\.PlaneGeometry\(/)
  assert.match(arch, /new T\.CanvasTexture\(/)
  assert.match(arch, /airScreen\.position\.set\(13,6\.6,13\)/)
  assert.match(arch, /scene\.add\(airScreen\)/)
  assert.match(arch, /drawEcranPanel\(/)
  assert.match(arch, /airScreen\.lookAt\(cam\.position\)/)
  assert.match(arch, /airScreen\.visible=!building/)
  // Un clic sur l'écran (lancer de rayon) ouvre le plein écran.
  assert.match(arch, /ray\.intersectObject\(airScreen,false\)/)
  assert.match(arch, /openEcran\(\)/)
  assert.match(arch, /refreshEcran\(\)/)
  assert.match(arch, /window\.addEventListener\('ecran-updated',paintAirScreen\)/)
  const js = await (await get('/src/ecran.js')).text()
  assert.match(js, /export function openEcran/)
  // Panneau non modal : show() et jamais showModal(), pas de fond assombri ni de page gelée.
  assert.match(js, /dlg\.show\(\)/)
  assert.doesNotMatch(js, /showModal\(\)/)
  assert.match(js, /data-ecran-close/)
  assert.match(js, /aria-label="Fermer l’écran"/)
  assert.match(js, /data-ecran-toggle-size/)
  assert.match(js, /data-ecran-grip/)
  assert.match(js, /export async function refreshEcran/)
  assert.match(js, /setInterval\(/)
  // Le panneau flottant respecte 44 px et ne dépasse jamais la fenêtre.
  const css = await (await get('/src/neighborhood.css')).text()
  assert.match(css, /dialog#ecranAir\{position:fixed;/)
  assert.match(css, /@media\(max-width:600px\)[\s\S]*dialog#ecranAir\{[^}]*max-height:50dvh/)
  for (const cls of ['ecranAtlas', 'ecranClose', 'ecranIconBtn', 'ecranTabs button', 'ecranChip']) {
    assert.match(css, new RegExp('\\.' + cls + '[^{]*\\{[^}]*min-height:44px|min-height:44px[^}]*\\}[\\s\\S]*\\.' + cls), cls + ' 44 px')
  }
  assert.match(css, /min-height:48px/)
})

test('Écran flottant · panneau au-dessus de la ville : moitié haute au plus sur téléphone, pas de backdrop opaque, page à 390 px', async () => {
  const DB = openDB()
  const css = await (await worker.fetch(new Request('https://local/src/neighborhood.css'), { DB })).text()
  const js = await (await worker.fetch(new Request('https://local/src/ecran.js'), { DB })).text()
  // Règles du panneau mobile : max 50dvh (≤ 60 %), ancré gauche/droite, largeur automatique.
  const mobile = css.slice(css.indexOf('@media(max-width:600px){\n dialog#ecranAir'))
  assert.ok(mobile, 'règle mobile du panneau présente')
  const rule = mobile.slice(mobile.indexOf('dialog#ecranAir{'), mobile.indexOf('}', mobile.indexOf('dialog#ecranAir{')) + 1)
  const maxH = /max-height:(\d+(?:\.\d+)?)dvh/.exec(rule)
  assert.ok(maxH, 'hauteur maximale en dvh sur le panneau mobile')
  assert.ok(Number(maxH[1]) <= 60, 'le panneau ouvert couvre au plus 60 % de la hauteur (mesuré : ' + maxH[1] + ' dvh)')
  assert.match(rule, /left:8px;right:8px/)
  assert.match(rule, /width:auto/)
  assert.doesNotMatch(rule, /width:100vw|100dvh/, 'aucune largeur ni hauteur plein écran sur téléphone')
  // Grand écran : panneau latéral flottant, jamais toute la fenêtre.
  const base = css.slice(css.indexOf('dialog#ecranAir{position:fixed;'), css.indexOf('dialog#ecranAir:not([open])'))
  assert.match(base, /right:16px/)
  assert.match(base, /width:min\(420px,42vw\)/)
  assert.match(base, /max-height:min\(78dvh,760px\)/)
  const expanded = /dialog#ecranAir\.ecranAgrandi\{([^}]*)\}/.exec(css)
  assert.ok(expanded && /max-height:min\(90dvh,900px\)/.test(expanded[1]), 'agrandissement borné sur grand écran')
  // Aucun backdrop opaque : non modal, la ville reste visible et cliquable.
  const backdrop = /dialog#ecranAir::backdrop\{([^}]*)\}/.exec(css)
  assert.ok(backdrop, 'règle backdrop explicite')
  assert.match(backdrop[1], /transparent|none/)
  assert.doesNotMatch(backdrop[1], /#0[0-9a-f]{5}|rgba\(0,\s*0,\s*0,\s*0?\.\d+\)|#04121a/i, 'pas de fond assombri')
  // La page reste à 390 px : aucun élément de l’écran ne force 100vw ou une largeur fixe > 390.
  assert.doesNotMatch(css.slice(css.indexOf('/* ── Panneau flottant'), css.indexOf('/* ── Ordinateur')), /width:100vw|min-width:\s*(?:3[9][1-9]|[4-9]\d\d)px/)
  assert.match(js, /ecranAgrandi/)
  assert.match(js, /pointermove[^\n]*clientY - startY > 56[^\n]*close\(\)/, 'refermeture d’un geste vers le bas')
  assert.doesNotMatch(js, /innerWidth\s*=/, 'aucune largeur d’écran forcée')
})

test('Écran flottant · barre d’onglets vivante : 6 onglets dont Activité en premier, sans chiffre ni libellé de données en dur', async () => {
  const DB = openDB()
  const js = await (await worker.fetch(new Request('https://local/src/ecran.js'), { DB })).text()
  assert.deepEqual(ECRAN_TABS.map(([id]) => id), ['activite', 'production', 'globe', 'objectifs', 'bureaux', 'decisions'])
  for (const [id, label] of ECRAN_TABS) {
    assert.ok(label.length > 0)
    assert.doesNotMatch(label, /\d/, 'libellé d’onglet sans chiffre figé : ' + label)
    assert.ok(js.includes("['" + id + "', '" + label + "']"), 'onglet ' + id)
  }
  // Les routes de l'API sont celles de la ville et de StarNet, lues dans le module.
  for (const route of ROUTES) assert.ok(js.includes("'" + route + "'"), 'route lue ' + route)
  for (const route of ['/api/ville/edict/activite', '/api/ville/edict/production', '/api/ville/edict/hierarchie', '/api/ville/edict/autonomie', '/api/ville/organisation', '/api/ville/personnages', '/api/ville/city', '/api/ville/edict/taches', '/api/starnet/map', '/api/starnet/goal', '/api/starnet/world', '/api/starnet/roadmap']) {
    assert.ok(ROUTES.includes(route), 'route utilisée par l’écran : ' + route)
  }
  assert.match(js, /from '\.\/atelier-model\.js'/)
  assert.match(js, /DASH/)
  assert.match(js, /countDash\(/)
  // Aucune valeur de donnée écrite en dur dans un onglet : pas de tableau de livraisons ou de chiffres factices.
  assert.doesNotMatch(js, /livraisons\s*[:=]\s*\[/)
  assert.doesNotMatch(js, /\[\s*\{\s*id\s*:/)
})

test('Écran flottant · l’onglet Globe réutilise les points réels et le lien ATLAS est le vrai lien vérifié', async () => {
  const DB = openDB()
  assert.equal(ECRAN_ATLAS_URL, 'https://37.27.83.112.sslip.io/#Starnet')
  const js = await (await worker.fetch(new Request('https://local/src/ecran.js'), { DB })).text()
  assert.ok(js.includes("'" + ECRAN_ATLAS_URL + "'"))
  assert.match(js, /data-ecran-atlas/)
  assert.match(js, /target="_blank" rel="noopener noreferrer"/)
  const code = js.replace(/^\s*\/\/.*$/gm, '')
  assert.equal((code.match(/https:\/\/37\.27\.83\.112\.sslip\.io[^'"]*/g) || []).length, 1, 'un seul lien réel vers ATLAS')
  // Les points du globe viennent de /api/starnet/map, la production des zones livrées.
  const map = await readRoute(DB, ECRAN_ROUTES.map)
  const prod = await readRoute(DB, ECRAN_ROUTES.production)
  const goal = await readRoute(DB, ECRAN_ROUTES.goal)
  const world = await readRoute(DB, ECRAN_ROUTES.world)
  const vue = ecranView('globe', { map, production: prod, goal, world })
  assert.match(vue, /ecranGlobeSvg/)
  assert.match(vue, new RegExp('cx="[0-9.]+" cy="[0-9.]+" r="[0-9.]+"'))
  assert.ok((vue.match(/<circle/g) || []).length > 10, 'points réels projetés sur le globe')
  if (!world.globe.available) assert.match(vue, /Monde WDI : —/)
  // Sous-onglets et absent : l'état vide reste honnête.
  const vide = ecranView('globe', {})
  assert.match(vide, /Aucune livraison à poser sur le globe/)
  assert.match(vide, /—/)
  // Avec une production réelle par pays, le point du pays porte la fiche de la zone.
  const seeded = ecranView('globe', {
    map: { points: [{ name: 'Italie', category: 'army', country: 'IT', lat: 42.8, lon: 12.5 }], totals: { located: 1 } },
    production: { zones: [{ key: 'IT:country:IT', title: 'Italie', country: 'IT', type: 'country', code: 'IT', count: 4 }] },
    city: { recent: [] }, goal: {}, world: { globe: { available: false } },
  })
  assert.match(seeded, /data-fiche="zone:IT:country:IT"/)
  assert.match(seeded, /4 mesure\(s\)/)
})

test('Écran flottant · chaque onglet lit les données réelles de l’API et relie chaque ligne à sa fiche', async () => {
  const DB = openDB()
  const data = {}
  for (const [k, route] of Object.entries(ECRAN_ROUTES)) data[k] = await readRoute(DB, route)
  // Production : comptes réels et listes honnêtes quand il n'y a rien.
  const prod = ecranView('production', data)
  assert.match(prod, /Dernières mesures/)
  assert.match(prod, /Aucune livraison récente lue pour le moment\./)
  assert.match(prod, /Aucune zone livrée pour le moment\./)
  assert.match(prod, /Aucun agent en action pour le moment\./)
  // Objectifs : objectif d'ensemble, projets, missions, objectifs, tâches et feuille de route.
  const obj = ecranView('objectifs', data)
  assert.ok(data.hierarchie.goal && obj.includes(data.hierarchie.goal.label.replaceAll("'", '&#39;')) || obj.includes(data.hierarchie.goal.label), 'objectif réel')
  assert.match(obj, /data-fiche="goal:/)
  assert.match(obj, /data-open-organisation="goal:/)
  assert.ok(obj.includes('data-fiche="project:'), 'projets cliquables')
  assert.ok(obj.includes('data-fiche="mission:'), 'missions cliquables')
  assert.ok(obj.includes('data-fiche="objective:'), 'objectifs cliquables')
  assert.match(obj, /Aucune tâche Taizi enregistrée pour le moment\./)
  assert.match(obj, /data-starnet|Feuille de route ATLAS \/ StarNet/)
  // Bureaux et agents : bureaux, agents et qui travaille sur quoi.
  const bur = ecranView('bureaux', data)
  assert.ok(bur.includes('data-fiche="bureau:mairie"'), 'bureau réel')
  assert.ok(bur.includes('data-fiche="agent:jarvis"'), 'agent réel')
  assert.match(bur, /Aucun agent en action pour le moment\./)
  // Décisions autonomes : état vide honnête.
  const dec = ecranView('decisions', data)
  assert.match(dec, /Aucune décision autonome enregistrée pour le moment\./)
  assert.match(dec, /data-open-autonomie="toutes"/)
  // Tout absent : « — », jamais undefined, NaN ou un chiffre inventé.
  for (const [id] of ECRAN_TABS) {
    const vide = ecranView(id, null)
    assert.ok(vide.length > 50, 'onglet ' + id + ' rend un état vide')
    assert.doesNotMatch(vide, /undefined|NaN/)
    assert.match(vide, /—/)
  }
})

test('Écran flottant · reprise après redémarrage : les livraisons et décisions réelles persistent et restent lisibles', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-ecran-'))
  try {
    const file = join(dir, 'ville.sqlite')
    const DB = openDB(file)
    // Données réelles en base : une livraison et une décision autonome.
    const now = Date.now()
    const zone = JSON.stringify({ country: 'IT', type: 'region', code: '18', label: 'Calabre', title: 'Région 18 Calabre' })
    DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind('ecran-liv-1', 'sante', zone, 772, 'pharmacies', new Date(now).toISOString(), JSON.stringify({ key: 'istat', name: 'ISTAT' }), 'analyses', 'cartographe', 7, 'data/atlas/idle-it/sante.json', now).run()
    DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind(null, now, 'taizi', 'Taizi', 'delegation', 'deleguer', null, 'Décision réelle de test pour la reprise de l’écran flottant.', 'appliquee').run()
    const first = {
      city: await readRoute(DB, ECRAN_ROUTES.city),
      production: await readRoute(DB, ECRAN_ROUTES.production),
      hierarchie: await readRoute(DB, ECRAN_ROUTES.hierarchie),
      taches: await readRoute(DB, ECRAN_ROUTES.taches),
      autonomie: await readRoute(DB, ECRAN_ROUTES.autonomie),
      organisation: await readRoute(DB, ECRAN_ROUTES.organisation),
      personnages: await readRoute(DB, ECRAN_ROUTES.personnages),
      map: await readRoute(DB, ECRAN_ROUTES.map),
      goal: await readRoute(DB, ECRAN_ROUTES.goal),
      world: await readRoute(DB, ECRAN_ROUTES.world),
      roadmap: await readRoute(DB, ECRAN_ROUTES.roadmap),
    }
    assert.equal(first.city.deliveries, 1)
    assert.equal(first.autonomie.decisions.length, 1)
    const prod = ecranView('production', first)
    assert.ok(prod.includes('data-fiche="delivery:ecran-liv-1"'), 'livraison réelle cliquable')
    assert.ok(prod.includes('data-fiche="zone:IT:region:18"'), 'zone réelle cliquable')
    assert.match(prod, /Calabre/)
    assert.match(prod, /772/)
    const dec = ecranView('decisions', first)
    assert.ok(dec.includes('Décision réelle de test pour la reprise de l’écran flottant.'))
    assert.ok(dec.includes('data-open-autonomie="delegation"'))
    // Panneau 3D : dernières mesures réelles dessinées sur l'écran de l'air.
    const lines = ecranPanelLines(first).map(l => l.text).join(' | ')
    assert.match(lines, /Livraisons 1 · Zones 1/)
    assert.match(lines, /Région 18 Calabre/)
    assert.match(lines, /Cartographe|cartographe/)
    // Redémarrage : nouvelle connexion au même fichier, aucun état en mémoire, tout vient de la base.
    const DB2 = openDB(file)
    const after = {
      city: await readRoute(DB2, ECRAN_ROUTES.city),
      production: await readRoute(DB2, ECRAN_ROUTES.production),
      hierarchie: await readRoute(DB2, ECRAN_ROUTES.hierarchie),
      taches: await readRoute(DB2, ECRAN_ROUTES.taches),
      autonomie: await readRoute(DB2, ECRAN_ROUTES.autonomie),
      organisation: await readRoute(DB2, ECRAN_ROUTES.organisation),
      personnages: await readRoute(DB2, ECRAN_ROUTES.personnages),
      map: await readRoute(DB2, ECRAN_ROUTES.map),
      goal: await readRoute(DB2, ECRAN_ROUTES.goal),
      world: await readRoute(DB2, ECRAN_ROUTES.world),
      roadmap: await readRoute(DB2, ECRAN_ROUTES.roadmap),
    }
    assert.equal(after.city.deliveries, 1)
    assert.equal(after.autonomie.decisions.length, 1)
    assert.ok(ecranView('production', after).includes('data-fiche="delivery:ecran-liv-1"'))
    assert.ok(ecranView('decisions', after).includes('Décision réelle de test pour la reprise de l’écran flottant.'))
    // Le panneau sans données affiche « — », jamais un chiffre inventé.
    const empty = ecranPanelLines({}).map(l => l.text).join(' | ')
    assert.match(empty, /Livraisons — · Zones — · Agents —/)
    assert.match(empty, /Dernière mesure · —/)
    assert.doesNotMatch(empty, /undefined|NaN|\b0\b/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
