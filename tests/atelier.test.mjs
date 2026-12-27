import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { dash, numDash, countDash, valueDash, clockDash, whenDash, deliveryView, chainLinks, officeAgentView } from '../src/atelier-model.js'

test('Atelier · champ absent affiché « — », jamais 0 ou NaN', () => {
  for (const v of [undefined, null, NaN, Infinity, -Infinity, '']) assert.equal(dash(v), '—', String(v))
  assert.equal(numDash(undefined), '—')
  assert.equal(numDash(NaN), '—')
  assert.equal(countDash(null), '—')
  assert.equal(valueDash(undefined, 'pharmacies'), '—')
  assert.equal(valueDash(NaN, 'pharmacies'), '—')
  assert.equal(clockDash(null), '—')
  assert.equal(clockDash('pas une date'), '—')
  assert.equal(whenDash(undefined), '—')
  const empty = deliveryView({})
  for (const key of ['zone', 'zoneMeta', 'theme', 'value', 'unit', 'agent', 'bureau', 'task', 'source', 'atText', 'measuredText']) {
    assert.equal(empty[key], '—', 'deliveryView vide · ' + key)
    assert.doesNotMatch(empty[key], /NaN|undefined/)
  }
  assert.equal(empty.value, '—')
  const agent = officeAgentView({}, {}, {}, {})
  for (const key of ['name', 'role', 'bureau', 'building', 'room', 'status', 'action', 'detail', 'task', 'zone', 'atText', 'deliveriesText']) {
    assert.equal(agent[key], '—', 'officeAgentView vide · ' + key)
    assert.doesNotMatch(agent[key], /NaN|undefined/)
  }
})

test('Atelier · chaîne complète source → tâche → agent → bureau → livraison → zone → mesure', () => {
  const d = {
    id: 'del-1', theme: 'sante', value: 1680, unit: 'pharmacies', measuredAt: '2026-12-27T09:00:00.000Z', writtenAt: '2026-12-27T09:01:00.000Z',
    zone: { key: 'IT:region:01', title: 'Piemonte', type: 'region', code: '01', country: 'IT' },
    agent: { id: 'hubu', name: 'Hubu' }, bureau: { id: 'analyses', label: 'Bureau des analyses' },
    task: { id: 7, titre: 'Mesurer Piemonte' }, source: { key: 'istat-health', name: 'Ministère de la Santé', url: '/data/it-health.json' },
  }
  const chain = chainLinks(d)
  assert.deepEqual(chain.map(x => x.kind), ['source', 'task', 'agent', 'bureau', 'delivery', 'zone', 'measure'])
  assert.equal(chain[0].id, 'istat-health')
  assert.equal(chain[1].id, '7')
  assert.equal(chain[2].id, 'hubu')
  assert.equal(chain[3].id, 'analyses')
  assert.equal(chain[4].id, 'del-1')
  assert.equal(chain[5].id, 'IT:region:01')
  assert.equal(chain[6].label, 'Carte ATLAS')
  // Chaîne incomplète : les identifiants absents restent vides et l'affichage met « — ».
  const missing = chainLinks({ id: 'del-2' })
  assert.equal(missing[0].id, '')
  assert.equal(missing[0].label, '—')
  assert.equal(missing[2].id, '')
})

test('Atelier · bureau réel visitable : chaque bureau a un lieu et une fiche liée', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const org = await (await get('/api/ville/organisation')).json()
  assert.ok(org.bureaux.length >= 5)
  for (const b of org.bureaux) {
    assert.ok(b.building && b.room, 'lieu réel du bureau ' + b.id)
    const r = await get('/api/ville/edict/production?kind=bureau&id=' + encodeURIComponent(b.id))
    assert.equal(r.status, 200, 'fiche bureau ' + b.id)
    const d = await r.json()
    assert.equal(d.ok, true)
    assert.equal(d.kind, 'bureau')
    assert.equal(d.bureau.building, b.building)
    assert.equal(d.bureau.room, b.room)
    assert.ok(Array.isArray(d.agents) && Array.isArray(d.deliveries))
  }
})

test('Atelier · la ville contient les vues bureau et production, sans page /productions à côté', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const home = await (await get('/')).text()
  assert.match(home, /archipelago\.js/)
  const redirect = await get('/productions')
  const page = await redirect.text()
  assert.match(page, /\/src\/outputs\.js/)
  assert.match(page, /\/src\/outputs\.css/)
  assert.match(page, /\/#production/, '/productions ouvre le jeu sur la production')
  assert.match(page, /location\.replace/)
  const arch = await (await get('/src/archipelago.js')).text()
  assert.match(arch, /from '\.\/outputs\.js'/)
  assert.match(arch, /Bureau de quartier/)
  assert.match(arch, /OFFICE_BUILDINGS/)
  assert.match(arch, /\/api\/ville\/organisation/)
  assert.match(arch, /\/api\/ville\/personnages/)
  assert.match(arch, /\/api\/ville\/edict\/production\?kind=bureau/)
  assert.match(arch, /data-fiche="agent:/)
  assert.match(arch, /data-fiche="bureau:/)
  assert.match(arch, /data-fiche="task:/)
  assert.match(arch, /data-fiche="zone:/)
  assert.match(arch, /liveDeliveryButton/)
  assert.match(arch, /refreshOffice/)
  assert.match(arch, /handleProduction/)
  assert.match(arch, /flights/)
  assert.doesNotMatch(arch, /href="\/productions"/, 'aucun lien mort vers une page production séparée')
  assert.doesNotMatch(arch, /<a href="\/productions"/)
  const out = await (await get('/src/outputs.js')).text()
  assert.match(out, /export function openFiche/)
  assert.match(out, /export function openProduction/)
  assert.match(out, /export function productionSummaryHtml/)
  for (const kind of ['delivery', 'agent', 'bureau', 'zone', 'task']) {
    assert.match(out, new RegExp('data-fiche="' + kind + ':\\$\\{'), 'lien fiche ' + kind)
  }
  assert.match(out, /linkBtn\('source'/, 'lien fiche source')
  assert.match(out, /chainLinks\(d\)/, 'chaîne complète cliquable')
  assert.match(out, /data-atlas-focus/, 'la mesure ouvre la carte ATLAS')
  assert.match(out, /data-visit-bureau/, 'la fiche bureau visite le lieu en ville')
  assert.match(out, /data-open-ville-agent/, 'la fiche agent ouvre son fil')
  assert.doesNotMatch(out, /document\.getElementById\('app'\)/, 'plus de page production autonome')
  const ville = await (await get('/src/ville.js')).text()
  assert.doesNotMatch(ville, /productionView|prodDetailView|Écran unique de production/)
  assert.doesNotMatch(ville, /data-prod-open/)
  assert.match(ville, /openProduction/)
  const css = await (await get('/src/neighborhood.css')).text()
  assert.match(css, /#rooms \.officeAgent/)
  assert.match(css, /dialog#fiche/)
  assert.match(css, /dialog#production/)
})
