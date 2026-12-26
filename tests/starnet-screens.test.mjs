import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'

const DB = openDB()
const request = (path, init) => worker.fetch(new Request('https://local' + path, init), {DB})
const getJson = async path => {
  const r = await request(path)
  assert.equal(r.status, 200, path + ' doit répondre 200')
  return r.json()
}

const SCREENS = ['/', '/status', '/world', '/goal', '/offices', '/armies', '/factions', '/crew', '/map', '/systems', '/chantier', '/production', '/roadmap', '/city', '/city/ask', '/atlas/cockpit', '/runtime', '/ask', '/intel', '/platform', '/agents']

test('StarNet · chaque écran de lecture existe et répond avec les vraies données du dépôt', async () => {
  for (const route of SCREENS) {
    const body = await getJson('/api/starnet' + route)
    assert.equal(typeof body, 'object', route)
    assert.ok(body !== null, route)
  }
  const status = await getJson('/api/starnet/status')
  assert.equal(status.service, 'starnet')
  assert.ok(Array.isArray(status.offices.items) && status.offices.items.length === 6)
  assert.equal(typeof status.goal.targetUsd, 'number')
  assert.equal(status.goal.observedUsd, null)
  assert.equal(status.revenue.available, false)

  const roadmap = await getJson('/api/starnet/roadmap')
  assert.equal(roadmap.id, 'atlas-starnet')
  assert.ok(Array.isArray(roadmap.phases) && roadmap.phases.length > 0)

  const systems = await getJson('/api/starnet/systems')
  assert.ok(systems.modules > 0)
  assert.ok(systems.areas.some(a => a.area === 'core'))

  const map = await getJson('/api/starnet/map')
  assert.ok(map.totals.points > 0)
  assert.ok(map.totals.located > 0)
  assert.ok(map.points.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.positionBasis))

  const armies = await getJson('/api/starnet/armies')
  assert.equal(armies.directory.available, true)
  assert.ok(armies.directory.total > 0)

  const cockpit = await getJson('/api/starnet/atlas/cockpit')
  assert.equal(cockpit.schema, 'atlas-cockpit/1')
  assert.ok(cockpit.summary.sources > 0)

  const ask = await getJson('/api/starnet/ask?q=' + encodeURIComponent('Où en est l’objectif ?'))
  assert.equal(ask.question, 'Où en est l’objectif ?')
  assert.equal(typeof ask.answer, 'string')
  assert.ok(ask.answer.length > 0)

  const cityAsk = await getJson('/api/starnet/city/ask?q=ville')
  assert.equal(cityAsk.question, 'ville')
  assert.equal(typeof cityAsk.answer, 'string')

  const intel = await getJson('/api/starnet/intel')
  assert.equal(intel.available, true)
  assert.ok(intel.cities > 0)

  const runtime = await getJson('/api/starnet/runtime')
  assert.equal(runtime.ok, true)
  assert.equal(runtime.initialized, false)
})

test('StarNet · routes absentes, méthodes et commandes honnêtes', async () => {
  const missing = await request('/api/starnet/inconnu')
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), {error: 'Unknown StarNet route'})

  for (const path of ['/api/starnet/produce', '/api/starnet/city/rate', '/api/starnet/mandate']) {
    const get = await request(path)
    assert.equal(get.status, 405)
    const post = await request(path, {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'})
    assert.ok([400, 403, 503].includes(post.status), path + ' POST')
  }
  const bad = await request('/api/starnet/produce', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{'})
  assert.equal(bad.status, 400)
})

test('StarNet · les écrans /starnet et /openclaw servent leurs assets et couvrent chaque route', async () => {
  const html = await request('/starnet')
  assert.equal(html.status, 200)
  assert.match(await html.text(), /\/src\/starnet\.js/)

  const js = await (await request('/src/starnet.js')).text()
  for (const route of ['/', '/world', '/goal', '/offices', '/armies', '/factions', '/crew', '/map', '/systems', '/chantier', '/production', '/roadmap', '/city', '/city/ask', '/atlas/cockpit', '/runtime', '/intel', '/platform', '/ask']) {
    assert.ok(js.includes("'" + route + "'"), 'onglet ' + route)
  }
  assert.equal((await request('/src/starnet.css')).status, 200)

  const openclaw = await request('/openclaw')
  assert.equal(openclaw.status, 200)
  assert.match(await openclaw.text(), /\/src\/openclaw\.js/)
  const ojs = await (await request('/src/openclaw.js')).text()
  assert.match(ojs, /\/api\/staff\/runtime/)
  assert.match(ojs, /\/api\/staff\/desk/)
  assert.ok(ojs.includes('Mémoire'))
  assert.ok(ojs.includes('Outils'))
  assert.ok(ojs.includes('Supervision'))
  assert.equal((await request('/src/openclaw.css')).status, 200)

  const home = await (await request('/')).text()
  assert.match(home, /href="\/starnet"/)
  assert.match(home, /href="\/openclaw"/)
})

test('OpenClaw · supervision et poste lisent les routes réelles', async () => {
  const runtime = await getJson('/api/staff/runtime')
  assert.ok(['free', 'sleep', 'active'].includes(runtime.lock))
  assert.ok(Array.isArray(runtime.people) && runtime.people.length > 0)
  assert.equal(typeof runtime.slots, 'number')

  const desk = await getJson('/api/staff/desk?agent=1')
  assert.ok(Array.isArray(desk.memory))
  assert.ok(Array.isArray(desk.tools))
  assert.ok(Array.isArray(desk.messages))
  assert.ok(Array.isArray(desk.available))
  assert.ok(desk.current && typeof desk.current.name === 'string')
})
