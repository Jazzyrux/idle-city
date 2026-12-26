import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function fixture(extra = {}) {
  const DB = openDB()
  const calls = []
  const env = {
    DB,
    VILLE_MODEL: async input => { calls.push(input); return { text: `${input.personnage.name} répond : ${input.context ? 'faits réels lus' : 'sans fait'}`, model: 'mock-ville' } },
    ...extra,
  }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  return { DB, env, calls, request, getJson }
}

test('Ville · organisation déduite des systèmes réels et personnages persistants', async () => {
  const { DB, getJson } = fixture()
  const org = await getJson('/organisation')
  assert.ok(org.bureaux.length >= 5)
  assert.ok(org.personnages.length >= 20)
  assert.ok(org.systemes.some(s => s.id === 'starnet-connecteurs'))
  assert.ok(org.systemes.some(s => s.id === 'openclaw'))
  const list = await getJson('/personnages')
  assert.equal(list.personnages.length, org.personnages.length)
  for (const p of list.personnages) {
    assert.ok(p.name && p.role && p.temperament && p.speech && p.instruction, p.id)
    assert.ok(p.building && p.room && p.office, p.id)
    assert.ok(Array.isArray(p.tools) && Array.isArray(p.connectors) && Array.isArray(p.permissions))
    assert.ok(p.model, p.id)
  }
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_personnages').first().n, org.personnages.length)
  const detail = await getJson('/personnages?id=jarvis')
  assert.equal(detail.personnage.name, 'JARVIS')
  assert.ok(detail.bureau.label.includes('sources'))
  assert.ok(Array.isArray(detail.memoire) && Array.isArray(detail.messages))
  assert.ok(detail.connecteurs.includes('ckan'))
})

test('Ville · conversation réelle multi-tours, mémoire enrichie, refus honnête sans modèle', async () => {
  const { env, calls, getJson, request } = fixture()
  const first = await (await request('/chat', { channel: 'person:jarvis', text: 'Bonjour, où en est le registre ?' })).json()
  assert.equal(first.ok, true)
  assert.equal(first.messages.length, 2)
  assert.equal(first.messages[0].role, 'user')
  assert.equal(first.messages[1].sender, 'jarvis')
  assert.match(first.messages[1].body, /JARVIS répond/)
  assert.equal(calls.at(-1).personnage.id, 'jarvis')
  assert.ok(calls.at(-1).system.includes('JARVIS'))
  assert.ok(calls.at(-1).context.includes('Registre des notices'))
  const second = await (await request('/chat', { channel: 'person:jarvis', text: 'Et les sources sans clé ?' })).json()
  assert.equal(second.messages.length, 4)
  assert.ok(calls.at(-1).history.length >= 2, 'l’historique est transmis au modèle')
  const detail = await getJson('/personnages?id=jarvis')
  assert.ok(detail.memoire.length >= 2, 'la mémoire s’enrichit après chaque échange')
  assert.ok(detail.executions.length >= 2)
  // Sans modèle configuré : pas de réponse factice.
  const bare = fixture({ VILLE_MODEL: undefined, GATEWAY: undefined, DESK_CHAT: undefined })
  const refused = await bare.request('/chat', { channel: 'person:jarvis', text: 'Tu es là ?' })
  assert.equal(refused.status, 503)
  const msgs = (await bare.getJson('/personnages?id=jarvis')).messages
  assert.equal(msgs.at(-1).sender, 'systeme')
  assert.match(msgs.at(-1).body, /Aucun modèle configuré/)
})

test('Ville · passerelle OpenClaw utilisée comme modèle réel du personnage', async () => {
  const DB = openDB()
  const seen = []
  const env = {
    DB,
    GATEWAY: async (profile, messages) => {
      seen.push([profile, messages])
      return Response.json({ model: 'openclaw/idle-2', choices: [{ message: { content: JSON.stringify({ text: 'Réponse réelle via la passerelle.' }) } }] })
    },
  }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const r = await (await request('/chat', { channel: 'person:jarvis', text: 'Résume la source.' })).json()
  assert.equal(r.ok, true)
  assert.equal(r.messages.at(-1).body, 'Réponse réelle via la passerelle.')
  assert.equal(r.messages.at(-1).model, 'openclaw/idle-2')
  assert.equal(seen[0][0], 2, 'le profil de la passerelle est celui du personnage')
  assert.match(seen[0][1][0].content, /Registre des notices|Sources sans clé/)
})

test('Ville · canal de groupe avec mention et chef par défaut', async () => {
  const { request, getJson } = fixture()
  const mentioned = await (await request('/chat', { channel: 'bureau:source', text: '@Collecte peux-tu résumer ?' })).json()
  assert.equal(mentioned.ok, true)
  assert.equal(mentioned.replies.length, 1)
  assert.equal(mentioned.replies[0].sender, 'collecte')
  const normal = await (await request('/chat', { channel: 'bureau:source', text: 'Point du matin' })).json()
  assert.equal(normal.replies[0].sender, 'jarvis', 'sans mention, le chef du bureau répond')
  const canaux = await getJson('/canaux')
  assert.ok(canaux.canaux.some(c => c.id === 'bureau:source' && c.members.includes('collecte')))
  assert.ok(canaux.canaux.some(c => c.id === 'place:conseil'))
  const thread = await getJson('/messages?channel=bureau:source')
  assert.ok(thread.messages.some(m => m.kind === 'groupe'))
})

test('Ville · mission réelle sur données ISTAT, livrable écrit, registre et journal mis à jour', async () => {
  const { DB, request, getJson } = fixture()
  const r = await request('/mission', { personnage: 'macro', connector: 'istat', query: '18' })
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.equal(body.ok, true)
  assert.equal(body.output.connector, 'istat')
  assert.ok(body.output.rows > 0)
  assert.match(body.output.summary, /ISTAT 18/)
  assert.match(body.output.summary, /pharmacies/)
  assert.match(body.output.summary, /recalcul indépendant identique/)
  assert.ok(body.messages.some(m => m.kind === 'mission'))
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_outputs').first().n, 1)
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_memoire WHERE kind=\'longue\'').first().n, 1)
  assert.ok(existsSync('.gev/starnet/city-runs/index.json'))
  assert.ok(existsSync(body.output.file), 'le livrable existe dans le volume')
  // Le connecteur non attribué est refusé.
  const refused = await request('/mission', { personnage: 'veille', connector: 'istat', query: '18' })
  assert.equal(refused.status, 403)
  // StarNet lit maintenant l'état réel projeté depuis les personnages.
  const { DB: db2, env: env2 } = fixture()
  await worker.fetch(new Request('https://local/api/ville/mission', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify({ personnage: 'macro', connector: 'istat', query: '18' }) }), env2)
  const factions = await (await worker.fetch(new Request('https://local/api/starnet/factions'), env2)).json()
  assert.equal(factions.available, true)
  assert.ok(factions.items.some(f => f.name.includes('analyses')))
  assert.ok(db2.prepare('SELECT COUNT(*) n FROM ville_outputs').first().n >= 1)
  const crew = await (await worker.fetch(new Request('https://local/api/starnet/crew'), env2)).json()
  assert.equal(crew.available, true)
  assert.ok(crew.total >= 20)
})

test('Ville · mission CKAN réelle avec source mockée, registre des notices mis à jour', async () => {
  const { DB, request } = fixture()
  const original = globalThis.fetch
  globalThis.fetch = async url => {
    assert.ok(String(url).startsWith('https://www.dati.gov.it/opendata/api/3/action/package_search?'))
    return Response.json({ success: true, result: { count: 12, results: [{ id: 'ds-1', name: 'jeu-1', title: 'Jeu public test', organization: { name: 'editeur' }, license_id: 'cc-by-4.0', resources: [] }] } })
  }
  try {
    const r = await request('/mission', { personnage: 'collecte', connector: 'ckan', query: 'santé' })
    assert.equal(r.status, 200)
    const body = await r.json()
    assert.match(body.output.summary, /CKAN dati\.gov\.it/)
    assert.match(body.output.summary, /Jeu public test/)
    assert.equal(DB.prepare('SELECT COUNT(*) n FROM staff_documents').first().n, 1)
  } finally { globalThis.fetch = original }
})

test('Ville · tâches planifiées : approbation requise, réveil réel, droits vérifiés', async () => {
  const { request, getJson } = fixture()
  const denied = await request('/taches', { action: 'create', personnage: 'veille', title: 'Test', everyMinutes: 10 })
  assert.equal(denied.status, 403)
  const created = await (await request('/taches', { action: 'create', personnage: 'sentinelle', title: 'Relire les notices', everyMinutes: 30 })).json()
  assert.equal(created.ok, true)
  assert.equal(created.tache.status, 'pending')
  const state = await getJson('/taches')
  assert.equal(state.approbations.length, 1)
  // Une tâche non approuvée ne s'exécute pas.
  const wake0 = await (await request('/wake', {})).json()
  assert.equal(wake0.executed.length, 0)
  const approved = await (await request('/taches', { action: 'approve', id: created.tache.id })).json()
  assert.equal(approved.status, 'active')
  const wake = await (await request('/wake', {})).json()
  assert.equal(wake.executed.length, 1)
  assert.equal(wake.executed[0].ok, true)
  assert.match(wake.executed[0].summary, /ISTAT/)
  const after = await getJson('/taches')
  assert.equal(after.taches[0].status, 'active')
  assert.ok(after.taches[0].last_run)
  const detail = await getJson('/personnages?id=sentinelle')
  assert.ok(detail.messages.some(m => m.kind === 'tache'))
})

test('Ville · sous-agents, permissions, mémoire longue et modèles', async () => {
  const { request, getJson } = fixture()
  const denied = await request('/deleguer', { from: 'veille', to: 'macro', mission: 'Test', query: '' })
  assert.equal(denied.status, 403)
  const ok = await request('/deleguer', { from: 'nova', to: 'cartographe', connector: 'istat', mission: 'Mesurer la Calabre', query: '18' })
  assert.equal(ok.status, 200)
  const body = await ok.json()
  assert.match(body.output.summary, /ISTAT 18/)
  assert.equal(body.output.personnage, 'cartographe')
  const nova = await getJson('/personnages?id=nova')
  assert.ok(nova.messages.some(m => m.kind === 'delegation'))
  assert.ok(nova.executions.some(e => e.kind === 'delegation' && e.tool === 'cartographe'))
  const remember = await (await request('/memoire', { action: 'remember', personnage: 'nova', text: 'Le propriétaire préfère les réponses courtes.' })).json()
  assert.ok(remember.memoire.some(m => m.body.includes('réponses courtes')))
  const id = remember.memoire.find(m => m.body.includes('réponses courtes')).id
  const forget = await (await request('/memoire', { action: 'forget', personnage: 'nova', id })).json()
  assert.ok(!forget.memoire.some(m => m.body.includes('réponses courtes')))
  const models = await getJson('/modeles')
  assert.ok(models.disponibles.includes('auto'))
  assert.equal(models.personnages.length, (await getJson('/personnages')).personnages.length)
  const updated = await (await request('/modeles', { personnage: 'nova', model: 'auto' })).json()
  assert.equal(updated.personnage.model, 'auto')
})

test('Ville · les pages séparées /starnet et /openclaw disparaissent, tout vit dans la ville', async () => {
  const DB = openDB()
  const env = { DB }
  const get = path => worker.fetch(new Request('https://local' + path), env)
  assert.equal((await get('/starnet')).status, 404)
  assert.equal((await get('/openclaw')).status, 404)
  assert.equal((await get('/src/openclaw.js')).status, 404)
  const home = await (await get('/')).text()
  assert.doesNotMatch(home, /href="\/starnet"/)
  assert.doesNotMatch(home, /href="\/openclaw"/)
  assert.match(home, /src\/ville\.js/)
  const ville = await (await get('/src/ville.js')).text()
  assert.match(ville, /mountStarNet/)
  const starnet = await (await get('/src/starnet.js')).text()
  assert.match(starnet, /export function mountStarNet/)
})
