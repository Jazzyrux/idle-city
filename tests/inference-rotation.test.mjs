import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { parseProviders, createProviderGateway, createGatewayRuntime, inferenceGatewayFromEnv } from '../scripts/inference.mjs'
import { cycleNextDelayMs, INFERENCE_EXHAUSTED_RETRY_MS } from '../scripts/cycle-loop.mjs'
import worker from '../dist/server/index.js'

const PROVIDERS = [
  { name: 'tokenharbor', baseUrl: 'https://tokenharbor.ai/v1', model: 'deepseek-v4.1-flash:free', apiKey: 'cle-tokenharbor', cooldownSeconds: 60 },
  { name: 'orcarouter', baseUrl: 'https://orcarouter.example/v1', model: 'deepseek/deepseek-v4.1-flash-1214-free', apiKey: 'cle-orcarouter', cooldownSeconds: 60 },
]

const MODEL_SECOND = 'orcarouter/deepseek/deepseek-v4.1-flash-1214-free'

function chat(db, env, channel, text) {
  return worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ channel, text }),
  }), { DB: db, ...env })
}

test('Inférence · 429 sur le premier fournisseur, le deuxième répond 200 avec son modèle tracé', async () => {
  const DB = openDB()
  const calls = []
  const gateway = createProviderGateway({
    providers: PROVIDERS, db: DB,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push({ url, body, auth: init.headers.authorization })
      if (url === 'https://tokenharbor.ai/v1/chat/completions') {
        return new Response(JSON.stringify({ error: { message: 'limite gratuite épuisée' } }), {
          status: 429, headers: { 'content-type': 'application/json', 'retry-after': '30' },
        })
      }
      assert.equal(url, 'https://orcarouter.example/v1/chat/completions')
      return Response.json({ model: 'modele-brut-amont', choices: [{ message: { role: 'assistant', content: 'Réponse réelle du deuxième fournisseur.' } }], usage: { total_tokens: 14 } })
    },
  })
  const response = await chat(DB, { GATEWAY: gateway }, 'person:jarvis', 'Bonjour, tu es là ?')
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.ok, true)
  assert.equal(data.messages.at(-1).body, 'Réponse réelle du deuxième fournisseur.')
  assert.equal(data.messages.at(-1).model, MODEL_SECOND, 'le modèle visible est nom/modele du deuxième fournisseur')
  assert.equal(calls.length, 2, 'la même requête essaie le premier puis le deuxième fournisseur')
  assert.equal(calls[0].body.model, 'deepseek-v4.1-flash:free')
  assert.equal(calls[0].auth, 'Bearer cle-tokenharbor')
  assert.equal(calls[1].body.model, 'deepseek/deepseek-v4.1-flash-1214-free')
  assert.equal(calls[1].auth, 'Bearer cle-orcarouter')
  assert.equal(calls[0].body.messages[0].content, calls[1].body.messages[0].content, 'même requête rejouée à l’identique')

  // Même trace qu’aujourd’hui : exécution modèle réussie avec le modèle réel en tool et dans l’entrée.
  const execution = DB.prepare("SELECT tool,input,output,ok FROM ville_executions WHERE personnage='jarvis' AND kind='modele' ORDER BY id DESC LIMIT 1").first()
  assert.ok(execution)
  assert.equal(execution.ok, 1)
  assert.equal(execution.tool, MODEL_SECOND)
  assert.equal(JSON.parse(execution.input).modele, MODEL_SECOND)
  assert.equal(execution.output, 'Réponse réelle du deuxième fournisseur.')

  // Le journal existant des décisions autonomes porte la bascule datée avec l’ancien et le nouveau nom.
  const decision = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='bascule_fournisseur' ORDER BY id DESC LIMIT 1").first()
  assert.ok(decision)
  assert.equal(decision.categorie, 'evolution')
  assert.match(decision.motif, /tokenharbor → orcarouter/)
  assert.match(decision.motif, /HTTP 429 \(quota épuisé\)/)
  assert.match(decision.motif, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/)
  const vue = await (await worker.fetch(new Request('https://local/api/ville/edict/autonomie'), { DB, GATEWAY: gateway })).json()
  assert.equal(vue.actions.bascule_fournisseur, 'Bascule de fournisseur')
  assert.ok(vue.decisions.some(d => d.action === 'bascule_fournisseur' && /tokenharbor → orcarouter/.test(d.motif)), 'ligne visible dans l’écran existant des décisions')
})

test('Inférence · un fournisseur en repos après 429 n’est pas réessayé avant la fin du délai, puis revient', async () => {
  const DB = openDB()
  let now = Date.parse('2026-12-28T10:00:00.000Z')
  const calls = []
  let firstCalls = 0
  const gateway = createProviderGateway({
    providers: PROVIDERS, db: DB, now: () => now,
    fetchImpl: async url => {
      calls.push(url)
      if (url.startsWith('https://tokenharbor.ai')) {
        firstCalls++
        if (firstCalls === 1) return new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429, headers: { 'retry-after': '20' } })
        return Response.json({ model: 'brut-a', choices: [{ message: { content: 'tokenharbor est revenu.' } }] })
      }
      return Response.json({ model: 'brut-b', choices: [{ message: { content: 'orcarouter répond.' } }] })
    },
  })
  const ask = async () => (await gateway(1, [{ role: 'user', content: 'ping' }], { session: 'test' })).json()

  const r1 = await ask()
  assert.equal(r1.model, MODEL_SECOND)
  assert.equal(firstCalls, 1)
  assert.equal(calls.length, 2)

  // Le Retry-After (20 s) prime sur cooldownSeconds (60 s) : A reste en repos 20 s.
  now = Date.parse('2026-12-28T10:00:10.000Z')
  const r2 = await ask()
  assert.equal(r2.model, MODEL_SECOND)
  assert.equal(firstCalls, 1, 'le fournisseur en repos n’est pas réessayé pendant le délai')
  assert.equal(calls.at(-1), 'https://orcarouter.example/v1/chat/completions')

  now = Date.parse('2026-12-28T10:00:19.999Z')
  const r3 = await ask()
  assert.equal(r3.model, MODEL_SECOND)
  assert.equal(firstCalls, 1, 'toujours pas d’essai juste avant la fin du délai')

  now = Date.parse('2026-12-28T10:00:20.001Z')
  const r4 = await ask()
  assert.equal(r4.model, 'tokenharbor/deepseek-v4.1-flash:free')
  assert.equal(firstCalls, 2, 'le fournisseur redevient éligible après le délai')
  assert.equal(gateway.status().active, 'tokenharbor')

  const retour = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='retour_fournisseur' ORDER BY id DESC LIMIT 1").first()
  assert.ok(retour, 'le retour du fournisseur est journalisé')
  assert.match(retour.motif, /orcarouter → tokenharbor/)
  assert.match(retour.motif, /2026-12-28T10:00:20\.001Z/)
  assert.match(retour.motif, /de nouveau disponible/)

  // Sans en-tête Retry-After, le repos suit cooldownSeconds du fournisseur.
  const DB2 = openDB()
  let now2 = Date.parse('2026-12-28T11:00:00.000Z')
  let aCalls = 0
  const gateway2 = createProviderGateway({
    providers: [
      { name: 'a', baseUrl: 'https://a.example/v1', model: 'ma', apiKey: 'ka', cooldownSeconds: 5 },
      { name: 'b', baseUrl: 'https://b.example/v1', model: 'mb', apiKey: 'kb' },
    ],
    db: DB2, now: () => now2,
    fetchImpl: async url => {
      if (url.startsWith('https://a.example')) {
        aCalls++
        if (aCalls === 1) return new Response('quota', { status: 429 })
        return Response.json({ choices: [{ message: { content: 'a revient' } }] })
      }
      return Response.json({ choices: [{ message: { content: 'b répond' } }] })
    },
  })
  assert.equal((await gateway2(1, [{ role: 'user', content: 'x' }])).status, 200)
  now2 += 4999
  await gateway2(1, [{ role: 'user', content: 'x' }])
  assert.equal(aCalls, 1, 'le fournisseur reste en repos jusqu’à cooldownSeconds')
  now2 += 2
  await gateway2(1, [{ role: 'user', content: 'x' }])
  assert.equal(aCalls, 2, 'le fournisseur redevient éligible après cooldownSeconds par défaut')
})

test('Inférence · tous les fournisseurs en échec : échec daté, aucune réponse inventée, aucune rafale', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-inference-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  let providerCalls = 0
  const gateway = createProviderGateway({
    providers: PROVIDERS, db: DB,
    fetchImpl: async () => {
      providerCalls++
      return new Response(JSON.stringify({ error: { message: 'quota épuisé' } }), { status: 429, headers: { 'retry-after': '30' } })
    },
  })
  const post = (path, body = {}) => worker.fetch(new Request('https://local/api/ville' + path, {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { DB, GATEWAY: gateway })
  try {
    const first = await post('/edict/cycle')
    assert.equal(first.status, 200)
    const cycle = await first.json()
    assert.equal(cycle.ok, false)
    assert.match(cycle.error, /Échec daté \d{4}-\d{2}-\d{2}T/)
    assert.match(cycle.error, /tous les fournisseurs sont épuisés/)
    assert.equal(providerCalls, 2, 'un seul essai par fournisseur pour ce cycle')

    const echec = DB.prepare("SELECT acteur,motif,statut FROM ville_autonomie_decisions WHERE action='echec_modele' ORDER BY id DESC LIMIT 1").first()
    assert.ok(echec, 'échec daté journalisé comme aujourd’hui')
    assert.equal(echec.acteur, 'taizi')
    assert.equal(echec.statut, 'refusee')
    assert.match(echec.motif, /Échec daté \d{4}-\d{2}-\d{2}T/)
    assert.match(echec.motif, /tous les fournisseurs sont épuisés/)
    assert.equal(DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='decider'").first().n, 0, 'aucune décision inventée')
    assert.equal(DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='sanctionner'").first().n, 0, 'aucune sanction en boucle')
    const exec = DB.prepare("SELECT output,ok FROM ville_executions WHERE personnage='taizi' AND kind='autonome' ORDER BY id DESC LIMIT 1").first()
    assert.ok(exec)
    assert.equal(exec.ok, 0)
    assert.match(exec.output, /Échec daté \d{4}-\d{2}-\d{2}T/)
    assert.match(exec.output, /tous les fournisseurs sont épuisés/)

    // Tant que tous les fournisseurs sont en repos, le cycle et le chat échouent sans nouvel appel réseau.
    const second = await (await post('/edict/cycle')).json()
    assert.equal(second.ok, false)
    assert.match(second.error, /tous les fournisseurs sont épuisés/)
    assert.equal(providerCalls, 2, 'pas de rafale : aucun nouvel appel pendant le repos')

    const reply = await chat(DB, { GATEWAY: gateway }, 'person:jarvis', 'Tu es là ?')
    assert.equal(reply.status, 503)
    const data = await reply.json()
    assert.equal(data.ok, false)
    assert.match(data.error, /tous les fournisseurs sont épuisés/)
    assert.equal(providerCalls, 2, 'le chat non plus ne relance pas les fournisseurs pendant le repos')
    const msgs = (await (await worker.fetch(new Request('https://local/api/ville/personnages?id=jarvis'), { DB, GATEWAY: gateway })).json()).messages
    const last = msgs.at(-1)
    assert.equal(last.sender, 'systeme')
    assert.match(last.body, /Réponse impossible/)
    assert.match(last.body, /tous les fournisseurs sont épuisés/)
    assert.equal(DB.prepare("SELECT COUNT(*) n FROM ville_messages WHERE sender='jarvis' AND role='assistant'").first().n, 0, 'aucune réponse inventée')
    const chatExec = DB.prepare("SELECT output,ok FROM ville_executions WHERE personnage='jarvis' AND kind='modele' ORDER BY id DESC LIMIT 1").first()
    assert.ok(chatExec)
    assert.equal(chatExec.ok, 0)
    assert.match(chatExec.output, /tous les fournisseurs sont épuisés/)

    // Le cycle espace ses tentatives d'au moins 30 s tant que tout est à sec.
    const delayError = cycleNextDelayMs(second, new Error(second.error), 15000)
    assert.equal(delayError.exhausted, true)
    assert.equal(delayError.nextMs, INFERENCE_EXHAUSTED_RETRY_MS)
    assert.ok(delayError.nextMs >= 30000)
    const delayMessage = cycleNextDelayMs({ ok: true, nothing: true, message: 'Échec daté 2026-12-28T10:00:00.000Z : zhongshu — tous les fournisseurs sont épuisés.' }, null, 15000)
    assert.equal(delayMessage.nextMs, 30000, 'un cycle qui masque l’échec dans son message attend aussi 30 s')
    const delayNormal = cycleNextDelayMs({ ok: true, nothing: false, livraisons: [{ id: 'x' }] }, null, 15000)
    assert.equal(delayNormal.nextMs, 15000, 'un cycle normal garde son rythme')
    assert.equal(delayNormal.exhausted, false)
  } finally {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Inférence · 402, 401, 5xx, timeout et réponse illisible passent au fournisseur suivant', async () => {
  const DB = openDB()
  const providers = [
    { name: 'p402', baseUrl: 'https://p402.example/v1', model: 'm402', apiKey: 'k' },
    { name: 'p401', baseUrl: 'https://p401.example/v1', model: 'm401', apiKey: 'k' },
    { name: 'p500', baseUrl: 'https://p500.example/v1', model: 'm500', apiKey: 'k' },
    { name: 'p403', baseUrl: 'https://p403.example/v1', model: 'm403', apiKey: 'k' },
    { name: 'ptimeout', baseUrl: 'https://pdead.example/v1', model: 'mdead', apiKey: 'k' },
    { name: 'punreadable', baseUrl: 'https://pbad.example/v1', model: 'mbad', apiKey: 'k' },
    { name: 'ok', baseUrl: 'https://ok.example/v1', model: 'modele-ok', apiKey: 'k' },
  ]
  const seen = []
  const gateway = createProviderGateway({
    providers, db: DB,
    fetchImpl: async url => {
      seen.push(new URL(url).hostname)
      if (url.includes('p402.example')) return new Response(JSON.stringify({ error: { message: 'crédit épuisé' } }), { status: 402, headers: { 'retry-after': '120' } })
      if (url.includes('p401.example')) return new Response('clé refusée', { status: 401 })
      if (url.includes('p500.example')) return new Response('panne', { status: 503 })
      if (url.includes('p403.example')) return new Response('interdit', { status: 403 })
      if (url.includes('pdead.example')) throw Object.assign(new Error('lent'), { name: 'TimeoutError' })
      if (url.includes('pbad.example')) return new Response('<html>pas du json</html>', { status: 200 })
      return Response.json({ choices: [{ message: { content: 'ok' } }] })
    },
  })
  const r = await gateway(1, [{ role: 'user', content: 'test' }])
  assert.equal(r.status, 200)
  assert.equal((await r.json()).model, 'ok/modele-ok')
  assert.deepEqual(seen, ['p402.example', 'p401.example', 'p500.example', 'p403.example', 'pdead.example', 'pbad.example', 'ok.example'])
  const status = gateway.status()
  assert.equal(status.providers.find(p => p.name === 'p402').cooling, true, '402 met le fournisseur en repos')
  assert.equal(status.providers.find(p => p.name === 'p401').cooling, true, '401 met aussi le compte en repos daté, il passe au suivant sans être cogné à chaque cycle')
})

test('Inférence · liste absente : ancien comportement inchangé (GATEWAY et variables historiques)', async () => {
  assert.deepEqual(parseProviders(undefined), [])
  assert.deepEqual(parseProviders(''), [])
  assert.deepEqual(parseProviders('{json invalide'), [])
  assert.deepEqual(parseProviders([]), [])
  assert.equal(createProviderGateway({ providers: [] }), null)
  const legacyEnv = { ATLAS_INFERENCE_URL: 'https://tokenharbor.ai/v1', ATLAS_MODEL: 'deepseek-v4.1-flash:free', ATLAS_INFERENCE_KEY: 'k', IDLE_DESK_CHAT_URL: 'https://direct.invalid/v1/chat/completions', IDLE_DESK_MODEL: 'm', IDLE_DESK_KEY: 'k2' }
  assert.equal(inferenceGatewayFromEnv(legacyEnv), null, 'sans IDLE_INFERENCE_PROVIDERS, aucune rotation ne remplace l’ancien chemin')

  // L'ancien GATEWAY reçoit toujours l'appel et son modèle reste tracé tel quel.
  const DB = openDB()
  const calls = []
  const env = { DB, GATEWAY: async (profile, messages) => {
    calls.push(messages)
    return Response.json({ model: 'atlas/deepseek-v4.1-flash:free', choices: [{ message: { content: 'Réponse par l’ancien chemin.' } }] })
  } }
  const response = await chat(DB, env, 'person:jarvis', 'Bonjour')
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.messages.at(-1).body, 'Réponse par l’ancien chemin.')
  assert.equal(data.messages.at(-1).model, 'atlas/deepseek-v4.1-flash:free')
  assert.equal(calls.length, 1)
})

test('Inférence · direction : un raisonnement tronqué produit un nouveau tir avec un max_tokens plus grand', async () => {
  const DB = openDB(':memory:')
  const calls = []
  const rt = createGatewayRuntime({
    db: DB,
    env: { DEEPSEEK_API_KEY: 'sk-test-raisonnement' },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      calls.push({ url, body })
      if (calls.length === 1) {
        return Response.json({ model: body.model, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: 'Raisonnement long avant le JSON du plan.' } }] })
      }
      return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"taches":[]}' } }] })
    },
  })
  await rt.refresh('test', 'test')
  const r = await rt.gateway(0, [{ role: 'user', content: 'Planifie la ville.' }], { agent: 'zhongshu', maxTokens: 1600 })
  assert.equal(r.status, 200)
  const data = await r.json()
  assert.equal(calls.length, 2, 'un seul nouveau tir')
  assert.equal(calls[0].body.max_tokens, 1600)
  assert.ok(calls[1].body.max_tokens >= 8000, 'budget de relance : ' + calls[1].body.max_tokens)
  assert.ok(calls[1].body.max_tokens > calls[0].body.max_tokens)
  assert.equal(data.choices[0].message.content, '{"taches":[]}')
  assert.equal(data.model, 'deepseek/deepseek-flash')
  assert.equal(rt.gateway.status().bassins.direction.appels, 1, 'un appel logique réussi')
})

test('Inférence · direction : reasoning_content présent avec finish_reason stop déclenche aussi la relance', async () => {
  const DB = openDB(':memory:')
  const calls = []
  const rt = createGatewayRuntime({
    db: DB,
    env: { DEEPSEEK_API_KEY: 'sk-test-raisonnement' },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      calls.push(body)
      if (calls.length === 1) {
        return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '', reasoning_content: 'Le raisonnement a occupé la sortie.' } }] })
      }
      return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"taches":[]}' } }] })
    },
  })
  await rt.refresh('test', 'test')
  const r = await rt.gateway(0, [{ role: 'user', content: 'Planifie la ville.' }], { agent: 'zhongshu', maxTokens: 1600 })
  assert.equal(r.status, 200)
  assert.equal(calls.length, 2)
  assert.ok(calls[1].max_tokens >= 8000 && calls[1].max_tokens > calls[0].max_tokens)
  assert.equal((await r.json()).choices[0].message.content, '{"taches":[]}')
})

test('Inférence · direction : un raisonnement sans contenu final après relance échoue clairement, sans réponse vide', async () => {
  const DB = openDB(':memory:')
  const calls = []
  const rt = createGatewayRuntime({
    db: DB,
    env: { DEEPSEEK_API_KEY: 'sk-test-raisonnement' },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      calls.push(body)
      return Response.json({ model: body.model, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: 'Encore trop long.' } }] })
    },
  })
  await rt.refresh('test', 'test')
  const r = await rt.gateway(0, [{ role: 'user', content: 'Planifie la ville.' }], { agent: 'zhongshu', maxTokens: 1600 })
  assert.equal(r.status, 502)
  const data = await r.json()
  assert.equal(calls.length, 2, 'une seule relance, pas de boucle')
  assert.match(data.error.message, /raisonnement sans contenu final après relance \(max_tokens 8000\)/)
  assert.doesNotMatch(data.error.message, /réponse vide/)
})

test('Inférence · direction : une réponse HTTP illisible est relancée avec un budget plus grand', async () => {
  const DB = openDB(':memory:')
  const calls = []
  const rt = createGatewayRuntime({
    db: DB,
    env: { DEEPSEEK_API_KEY: 'sk-test-illisible' },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      calls.push(body)
      if (calls.length === 1) return new Response('<html>réponse non JSON du fournisseur</html>', { status: 200, headers: { 'content-type': 'text/html' } })
      return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"taches":[]}' } }] })
    },
  })
  await rt.refresh('test', 'test')
  const r = await rt.gateway(0, [{ role: 'user', content: 'Planifie la ville.' }], { agent: 'zhongshu', maxTokens: 1600 })
  assert.equal(r.status, 200, 'la relance illisible réussit')
  const data = await r.json()
  assert.equal(calls.length, 2, 'un seul nouveau tir')
  assert.equal(calls[0].max_tokens, 1600)
  assert.ok(calls[1].max_tokens >= 8000, 'budget de relance : ' + calls[1].max_tokens)
  assert.ok(calls[1].max_tokens > calls[0].max_tokens)
  assert.equal(data.choices[0].message.content, '{"taches":[]}')
})

test('Inférence · direction : une réponse illisible après relance échoue avec une erreur datée explicite', async () => {
  const DB = openDB(':memory:')
  const calls = []
  const rt = createGatewayRuntime({
    db: DB,
    env: { DEEPSEEK_API_KEY: 'sk-test-illisible' },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      calls.push(body)
      return new Response('{"choices":[', { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  await rt.refresh('test', 'test')
  const r = await rt.gateway(0, [{ role: 'user', content: 'Planifie la ville.' }], { agent: 'zhongshu', maxTokens: 1600 })
  assert.equal(r.status, 502)
  const data = await r.json()
  assert.equal(calls.length, 2, 'une seule relance, pas de boucle')
  assert.match(data.error.message, /réponse illisible après relance \(max_tokens 8000\)/)
})
