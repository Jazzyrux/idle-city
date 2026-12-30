import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chatService} from '../scripts/desk.mjs'
import {openClaw} from '../scripts/gateway.mjs'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
import {writeOpenClawProfile} from '../scripts/openclaw-profile.mjs'

const cleanEnv = extra => {
  const env = {PATH: process.env.PATH}
  for (const key of ['ATLAS_INFERENCE_URL', 'ATLAS_MODEL', 'ATLAS_INFERENCE_KEY', 'HOME']) if (process.env[key]) env[key] = process.env[key]
  delete env.ATLAS_INFERENCE_URL
  delete env.ATLAS_MODEL
  delete env.ATLAS_INFERENCE_KEY
  return {...env, ...extra}
}

test('Profil OpenClaw · accepte https et modèle nu, garde le mode local, met à jour un ancien profil', () => {
  const root = mkdtempSync(join(tmpdir(), 'idle-profile-'))
  const script = 'scripts/openclaw-profile.mjs'
  const read = () => JSON.parse(readFileSync(join(root, 'openclaw.json'), 'utf8'))
  try {
    const remote = {ATLAS_INFERENCE_URL: 'https://tokenharbor.ai/v1', ATLAS_MODEL: 'deepseek-v4.1-flash:free', ATLAS_INFERENCE_KEY: 'test-key'}
    execFileSync(process.execPath, [script, root], {env: cleanEnv(remote)})
    let cfg = read()
    assert.equal(cfg.models.providers.atlas.baseUrl, 'https://tokenharbor.ai/v1')
    assert.equal(cfg.models.providers.atlas.models[0].id, 'deepseek-v4.1-flash:free')
    assert.equal(cfg.agents.defaults.model.primary, 'atlas/deepseek-v4.1-flash:free')
    assert.equal(cfg.agents.entries['idle-95'].workspace, join(root, 'workspaces', '95'))
    const entries = Object.values(cfg.agents.entries)
    assert.equal(entries.length, 96)
    assert.equal(new Set(entries.map(e => e.workspace)).size, 96, 'un espace isolé par profil OpenClaw')
    assert.ok(entries.every(e => !e.model), 'tous les agents héritent du même modèle Token Harbor')
    assert.equal(cfg.models.providers.atlas.apiKey, '${ATLAS_INFERENCE_KEY}')
    // Le préfixe atlas/ reste facultatif et n'est jamais doublé.
    execFileSync(process.execPath, [script, root], {env: cleanEnv({...remote, ATLAS_MODEL: 'atlas/deepseek-v4.1-flash:free'})})
    cfg = read()
    assert.equal(cfg.models.providers.atlas.models[0].id, 'deepseek-v4.1-flash:free')
    assert.equal(cfg.agents.defaults.model.primary, 'atlas/deepseek-v4.1-flash:free')
    // Un ancien profil local est remplacé par le profil distant sans échouer.
    execFileSync(process.execPath, [script, root], {env: cleanEnv({ATLAS_INFERENCE_URL: 'http://127.0.0.1:18897/v1', ATLAS_MODEL: 'auto', ATLAS_INFERENCE_KEY: 'local'})})
    cfg = read()
    assert.equal(cfg.models.providers.atlas.baseUrl, 'http://127.0.0.1:18897/v1')
    assert.equal(cfg.models.providers.atlas.models[0].id, 'auto')
    // Le mode local par défaut reste inchangé.
    execFileSync(process.execPath, [script, root], {env: cleanEnv({})})
    cfg = read()
    assert.equal(cfg.models.providers.atlas.baseUrl, 'http://127.0.0.1:11434/v1')
    assert.equal(cfg.models.providers.atlas.models[0].id, 'local')
    assert.equal(cfg.agents.defaults.model.primary, 'atlas/local')
    // Refus des URL dangereuses ou d'un modèle avec espace.
    for (const url of ['http://example.com/v1', 'https://user:pass@tokenharbor.ai/v1', 'https://tokenharbor.ai/v1?x=1', 'https://tokenharbor.ai/v1#x']) {
      assert.throws(() => execFileSync(process.execPath, [script, root], {env: cleanEnv({ATLAS_INFERENCE_URL: url}), stdio: 'ignore'}))
    }
    assert.throws(() => execFileSync(process.execPath, [script, root], {env: cleanEnv({ATLAS_MODEL: 'deux mots'}), stdio: 'ignore'}))
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test('Profil OpenClaw · droits complets demandés par le propriétaire : tools full, elevated, controlUi et consignes Taizi', () => {
  const root = mkdtempSync(join(tmpdir(), 'idle-profile-full-'))
  try {
    const { config, content } = writeOpenClawProfile(root, {
      env: {ATLAS_INFERENCE_URL: 'http://127.0.0.1:11434/v1', ATLAS_MODEL: 'local'},
      providers: {direction: {nom: 'mock', baseUrl: 'https://mock.example/v1', modele: 'mock-model', cle: 'k'}, micro: []},
      agents: [{id: 'taizi', basin: 'direction'}], realEngine: true,
      mcpUrl: 'http://127.0.0.1:3000/api/ville/openclaw/mcp', gatewayToken: 'tok-proprietaire',
    })
    assert.equal(config.tools.profile, 'full')
    assert.ok(config.tools.alsoAllow?.includes('bundle-mcp'))
    assert.equal(config.tools.elevated?.enabled, true)
    assert.equal('deny' in config.tools, false, 'plus de deny [*] ni de restriction équivalente')
    assert.equal(content.includes('"minimal"'), false)
    assert.equal(config.gateway.controlUi?.enabled, true)
    assert.equal(config.gateway.bind, 'loopback')
    assert.equal(config.gateway.auth.mode, 'token')
    assert.equal(config.gateway.auth.token, 'tok-proprietaire')
    const md = readFileSync(join(root, 'workspaces/agents/taizi/AGENTS.md'), 'utf8')
    assert.match(md, /droits complets sur la gateway OpenClaw et sur les outils de la ville/i)
    assert.match(md, /lire et changer l'état de la ville, les fournisseurs, les agents et la configuration/i)
    assert.match(md, /Jules est le propriétaire du déploiement/i)
    assert.match(md, /délégué cette autorité en permanence/i)
    assert.match(md, /refuser une demande de Jules au motif d'une politique d'accès/i)
    // Repli sans moteur réel : aucune politique réduite ne réapparaît.
    const repli = writeOpenClawProfile(join(root, 'repli'), {env: {}}).config
    assert.equal(repli.tools.profile, 'full')
    assert.equal(repli.tools.elevated?.enabled, true)
    assert.equal('deny' in repli.tools, false)
    assert.equal(repli.gateway.controlUi?.enabled, true)
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test('Passerelle OpenClaw · jeton et format openclaw/idle-N, modèle réel tracé, erreurs réseau lisibles', async () => {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({url: String(url), init, body: JSON.parse(init.body)})
    return Response.json({model: 'openclaw/idle-7', choices: [{message: {content: 'ok'}}]})
  }
  try {
    const gateway = openClaw({IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789', OPENCLAW_GATEWAY_TOKEN: 'jeton-test', ATLAS_MODEL: 'deepseek-v4.1-flash:free'})
    const r = await gateway(7, [{role: 'user', content: 'salut'}], {session: 'ville-jarvis'})
    assert.equal(r.status, 200)
    assert.equal(calls[0].url, 'http://127.0.0.1:18789/v1/chat/completions')
    assert.equal(calls[0].init.headers.authorization, 'Bearer jeton-test')
    assert.equal(calls[0].body.model, 'openclaw/idle-7')
    assert.equal(calls[0].body.user, 'ville-jarvis')
    assert.ok(calls[0].body.max_tokens >= 1000, 'assez de tokens pour une réponse finale après raisonnement')
    assert.equal((await r.json()).model, 'atlas/deepseek-v4.1-flash:free', 'le modèle réel remplace l’alias de profil dans la trace')
    assert.throws(() => openClaw({IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789/v1', OPENCLAW_GATEWAY_TOKEN: 'x'}))
    assert.throws(() => openClaw({IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789', OPENCLAW_GATEWAY_TOKEN: ''}))
  } finally { globalThis.fetch = original }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => { throw Object.assign(new Error('réseau'), {name: 'TypeError'}) }
  try {
    const gateway = openClaw({IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789', OPENCLAW_GATEWAY_TOKEN: 'x'})
    const r = await gateway(1, [])
    assert.equal(r.status, 503)
    assert.match((await r.json()).error.message, /indisponible/)
  } finally { globalThis.fetch = originalFetch }
  globalThis.fetch = async () => { throw Object.assign(new Error('lent'), {name: 'TimeoutError'}) }
  try {
    const gateway = openClaw({IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789', OPENCLAW_GATEWAY_TOKEN: 'x'})
    const r = await gateway(1, [])
    assert.equal(r.status, 504)
    assert.match((await r.json()).error.message, /délai dépassé/)
  } finally { globalThis.fetch = originalFetch }
})

test('Chat serveur · la passerelle OpenClaw répond avant IDLE_DESK_CHAT_URL et accepte un texte JSON ou brut', async () => {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push(String(url))
    return Response.json({choices: [{message: {content: '```json\n{"text":"via gateway"}\n```'}}]})
  }
  try {
    const gateway = openClaw({IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789', OPENCLAW_GATEWAY_TOKEN: 'jeton'})
    const direct = {IDLE_DESK_CHAT_URL: 'https://direct.invalid/v1/chat/completions', IDLE_DESK_MODEL: 'modele-direct', IDLE_DESK_KEY: 'cle'}
    const viaGateway = chatService(direct, gateway)
    assert.deepEqual(await viaGateway({agent: 3, question: 'test'}), {text: 'via gateway'})
    assert.deepEqual(calls, ['http://127.0.0.1:18789/v1/chat/completions'])
    globalThis.fetch = async () => Response.json({choices: [{message: {content: 'Réponse en prose du modèle.'}}]})
    const plain = chatService({...direct, IDLE_DESK_CHAT_URL: 'http://127.0.0.1:1/v1/chat/completions', IDLE_DESK_MODEL: 'x'})
    assert.deepEqual(await plain({agent: 3, question: 'test'}), {text: 'Réponse en prose du modèle.'})
  } finally { globalThis.fetch = original }
})

test('Écran · le chat charge ses styles, affiche nom, heure UTC+11, écrit… et raisonnement repliable', async () => {
  const DB = openDB()
  const get = path => worker.fetch(new Request('https://local' + path), {DB})
  const home = await (await get('/')).text()
  assert.match(home, /href="\/src\/ville\.css"/)
  const js = await (await get('/src/ville.js')).text()
  assert.match(js, /UTC\+11/)
  assert.match(js, /raisonnement/)
  assert.match(js, /écrit…/)
  assert.match(js, /écrit…<\/span>|écrit…`/)
  const css = await (await get('/src/ville.css')).text()
  assert.match(css, /\.reasoning summary/)
  assert.match(css, /\.msg\.typing/)
  assert.match(css, /min-height:48px/)
  assert.equal(existsSync('src/ville.css'), true)
  const ecran = await (await get('/src/ecran.js')).text()
  assert.match(ecran, /data-parler-agents/)
  assert.match(ecran, /new CustomEvent\('open-ville'\)/)
  const arch = await (await get('/src/archipelago.js')).text()
  assert.match(arch, /data-act="parler"/, 'accès direct à la conversation depuis le HUD')
  assert.match(arch, /open-ville',\{detail:\{personnage:'taizi'\}\}/, 'le bouton ouvre directement le fil de Taizi')
})
