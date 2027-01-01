// Idle City · vrai moteur OpenClaw (gateway réel, Telegram réel par le gateway, MCP Idle City)
// et état vérifié en direct dans l'UI. Les tests unitaires tournent toujours ; le test
// d'intégration avec le binaire OpenClaw réel est ignoré honnêtement s'il est absent.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import worker from '../dist/server/index.js'
import { openDB } from '../scripts/db.mjs'
import { writeOpenClawProfile, openclawVilleMcpUrl } from '../scripts/openclaw-profile.mjs'
import { createOpenClawProbe } from '../scripts/openclaw-probe.mjs'
import { consoleViewHtml } from '../src/console.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const MCP_TOKEN = 'mcp-secret-test'
const TG_TOKEN = '123456:TEST-BOT-TOKEN'
const CHAT_ID = '98765'

function trouverBinaireOpenClaw() {
  const candidats = [
    process.env.OPENCLAW_BIN,
    '/app/node_modules/.bin/openclaw',
    '/tmp/oc-runtime/node_modules/.bin/openclaw',
    join(process.cwd(), 'node_modules/.bin/openclaw'),
  ].filter(Boolean)
  return candidats.find(p => existsSync(p)) || null
}

function portLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
  })
}

async function serveurIdle(DB, journal) {
  const server = http.createServer(async (req, res) => {
    let data = ''
    for await (const c of req) data += c
    if (String(req.url).startsWith('/api/ville/openclaw/mcp')) journal.push({ token: req.headers['x-idle-mcp-token'] || null, method: req.method })
    try {
      const r = await worker.fetch(new Request('http://127.0.0.1' + req.url, {
        method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : data,
      }), { DB, IDLE_MCP_TOKEN: MCP_TOKEN })
      res.writeHead(r.status, Object.fromEntries(r.headers))
      res.end(Buffer.from(await r.arrayBuffer()))
    } catch (e) { res.writeHead(500).end(String(e?.message || e)) }
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  return { server, url: 'http://127.0.0.1:' + server.address().port }
}

test('MCP Idle City · jeton obligatoire, outils listés et vrai ordre créé avec numéro', async () => {
  const DB = openDB()
  const env = { DB, IDLE_MCP_TOKEN: MCP_TOKEN }
  const post = (body, token) => worker.fetch(new Request('https://local/api/ville/openclaw/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-idle-mcp-token': token } : {}) }, body: JSON.stringify(body),
  }), env)
  const sans = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  assert.equal(sans.status, 401)
  const mauvais = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, 'mauvais-jeton')
  assert.equal(mauvais.status, 401)
  const discover = await (await post({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }, MCP_TOKEN)).json()
  assert.equal(discover.error.code, -32601, 'découverte récente refusée : le client bascule sur initialize vérifié')
  const init = await (await post({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, MCP_TOKEN)).json()
  assert.equal(init.result.protocolVersion, '2025-11-25')
  assert.equal(init.result.serverInfo.name, 'idle-ville')
  const notif = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, MCP_TOKEN)
  assert.equal(notif.status, 202)
  const list = await (await post({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, MCP_TOKEN)).json()
  const noms = list.result.tools.map(t => t.name)
  assert.deepEqual(noms, ['ville_ordre_creer', 'ville_etat', 'gateway_etat', 'gateway_redemarrer', 'modele_changer', 'fournisseur_changer', 'fournisseur_essai', 'cle_ajouter', 'cle_remplacer', 'cle_tester', 'profil_openclaw_lire', 'profil_openclaw_ecrire', 'agent_droits', 'ville_tache_supprimer'])
  const call = await (await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ville_ordre_creer', arguments: { texte: 'organise une fête de quartier demain' } } }, MCP_TOKEN)).json()
  assert.equal(call.result.isError, false, 'création MCP : ' + JSON.stringify(call.result))
  const out = JSON.parse(call.result.content[0].text)
  assert.equal(out.tache, 1)
  assert.match(out.message, /Tâche réelle n°1 enregistrée/)
  assert.equal(call.result.structuredContent.tache, 1)
  const row = await DB.prepare('SELECT id,titre,ordre,etat FROM ville_edict_taches WHERE id=?').bind(1).first()
  assert.ok(row, 'la tâche ordre existe réellement en base')
  assert.match(row.titre, /fête de quartier/)
  const etat = await (await post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'ville_etat', arguments: {} } }, MCP_TOKEN)).json()
  assert.equal(JSON.parse(etat.result.content[0].text).taches, 1)
  // Le message entrant Telegram et la confirmation de Taizi sont visibles dans le chat Idle City.
  const fil = await worker.fetch(new Request('https://local/api/ville/messages?channel=person:taizi'), env)
  const msgs = (await fil.json()).messages
  const entrant = msgs.find(m => m.role === 'user' && m.sender === 'proprietaire' && /fête de quartier/.test(m.body))
  assert.ok(entrant, 'message entrant visible dans le fil de Taizi')
  assert.equal(entrant.meta?.source, 'openclaw-telegram')
  const confirmation = msgs.find(m => m.role === 'assistant' && /Tâche réelle n°1/.test(m.body))
  assert.ok(confirmation, 'confirmation de Taizi visible dans le fil')
  assert.equal(confirmation.meta?.tache, 1)
  assert.deepEqual(confirmation.meta?.tools, ['idle-ville__ville_ordre_creer'])
  assert.equal(confirmation.meta?.source, 'openclaw-telegram')
  // Le serveur MCP du profil de production pointe sur le serveur HTTP d'Idle City (3000), pas sur le gateway.
  assert.equal(openclawVilleMcpUrl(), 'http://127.0.0.1:3000/api/ville/openclaw/mcp')
})

test('UI · état réel du moteur OpenClaw vérifié en direct, et non vérifié sans sonde', async () => {
  const DB = openDB()
  const sonde = async () => ({
    ok: true, disponible: true, source: 'openclaw-gateway', at: Date.now(), duree_ms: 42,
    gateway_url: 'http://127.0.0.1:18789', config_path: '/data/profiles/openclaw.json', version: 'OpenClaw 2026.12.24',
    readyz: { ready: true, uptimeMs: 12345 }, models: { ok: true, ids: ['openclaw/taizi'] }, errors: [],
    channels: { gatewayReachable: true },
    telegram: { enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'polling', tokenSource: 'env', accountId: 'default', lastInboundAt: Date.now() - 2000, lastOutboundAt: Date.now() - 1000, lastError: null },
  })
  const envReel = { DB, OPENCLAW_REEL: sonde, TELEGRAM_BOT_TOKEN: TG_TOKEN, TELEGRAM_CHAT_ID: CHAT_ID }
  const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), envReel)).json()
  assert.equal(vue.reel.ok, true)
  assert.equal(vue.reel.disponible, true)
  assert.equal(vue.reel.telegram.lifecycle, 'ready')
  const tg = vue.canaux.find(c => c.code === 'telegram')
  assert.equal(tg.etat, 'branche', 'branché seulement parce que le gateway dit connecté et prêt')
  assert.equal(tg.verifie, true)
  assert.equal(tg.preuve.source, 'openclaw-gateway')
  assert.equal(tg.preuve.connected, true)
  assert.match(tg.detail, /gateway OpenClaw/)
  assert.ok(vue.counts.canaux_verifies >= 1)
  // Écran HTML rendu par piecesOverviewHtml : bloc moteur réel vérifié + preuve Telegram.
  const html = piecesOverviewHtml({ openclaw: vue, agents: [] })
  assert.match(html, /data-openclaw-reel="verifie"/)
  assert.match(html, /OpenClaw 2026\.12\.24/)
  assert.match(html, /data-openclaw-telegram-preuve/)
  assert.match(html, /data-openclaw-canal="telegram" data-openclaw-canal-verifie="1"/)
  // Console : carte gateway avec le moteur réel.
  const consoleHtml = consoleViewHtml({ consoleGateway: { ok: true, actif: true, mode: 'openclaw', generation: 2, source: 'base', openclaw_reel: { ...(await sonde()), disponible: true } } }, { section: 'gateway' })
  assert.match(consoleHtml, /data-console-openclaw-reel="verifie"/)
  assert.match(consoleHtml, /Moteur OpenClaw réel : vérifié en direct/)

  // Gateway prête mais Telegram non connecté : jamais « branché ».
  const sondeKo = async () => ({ ...(await sonde()), telegram: { enabled: true, configured: true, running: false, connected: false, lifecycle: 'starting', mode: 'polling', tokenSource: 'env', lastError: 'getUpdates 409' } })
  const vueKo = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), { DB, OPENCLAW_REEL: sondeKo })).json()
  const tgKo = vueKo.canaux.find(c => c.code === 'telegram')
  assert.equal(tgKo.etat, 'erreur')
  assert.match(tgKo.detail, /non connecté/)

  // Sans sonde : rien n'est déclaré vérifié.
  const vueSans = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), { DB })).json()
  assert.equal(vueSans.reel.disponible, false)
  assert.equal(vueSans.reel.raison.length > 0, true)
  const tgSans = vueSans.canaux.find(c => c.code === 'telegram')
  assert.equal(tgSans.verifie, false)
  const htmlSans = piecesOverviewHtml({ openclaw: vueSans, agents: [] })
  assert.match(htmlSans, /data-openclaw-reel="non_verifie"/)
  assert.match(htmlSans, /état non vérifié/)
  assert.match(htmlSans, /data-openclaw-canal="telegram" data-openclaw-canal-verifie="0"/)
})

test('Sonde OpenClaw · /readyz vide signalé, repli réel /healthz + /v1/models, jeton en config, CLI en échec explicite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-oc-probe-'))
  const fake = (name, mode) => {
    const p = join(dir, name)
    writeFileSync(p, `#!/usr/bin/env node\nconst a=process.argv.slice(2)\nif(a[0]==='--version'){console.log('OpenClaw 2026.12.24 (fake)');process.exit(0)}\nif(a[0]==='channels'&&a[1]==='status'){\n  if('${mode}'==='erreur'){console.log(JSON.stringify({gatewayReachable:false,error:'gateway channels.status requires credentials before opening a websocket.',gatewayAuthUnavailable:true,configOnly:true,config:{path:'/home/node/.openclaw/openclaw.json',mode:'local'},configuredChannels:[]}));process.exit(0)}\n  console.log(JSON.stringify({ts:1,channelOrder:['telegram'],channels:{telegram:{enabled:true,configured:true,running:true,connected:true,lifecycle:'ready',mode:'polling',tokenSource:'env',lastInboundAt:1000,lastOutboundAt:2000,allowFrom:['98765']}},channelAccounts:{telegram:[{connected:true,lifecycle:'ready',mode:'polling',tokenSource:'env',lastInboundAt:1000,lastOutboundAt:2000}]}}));process.exit(0)\n}\nif(a[0]==='health'){console.log(JSON.stringify({ok:true,channels:{telegram:{}}}));process.exit(0)}\nprocess.exit(1)\n`, { mode: 0o755 })
    return p
  }
  const binOk = fake('openclaw-ok.mjs', 'ok')
  const binKo = fake('openclaw-ko.mjs', 'erreur')
  const fetchModele = (url, init) => {
    const p = new URL(String(url)).pathname
    if (p === '/readyz') return new Response('', { status: 200 })
    if (p === '/ready') return new Response('', { status: 404 })
    if (p === '/startupz') return new Response('', { status: 404 })
    if (p === '/healthz') return Response.json({ ok: true, status: 'live' })
    if (p === '/health') return Response.json({ ok: true, status: 'live' })
    if (p === '/v1/models') return Response.json({ object: 'list', data: [{ id: 'openclaw/taizi' }] })
    return new Response('', { status: 404 })
  }
  try {
    const env = { PATH: process.env.PATH, HOME: '/data/profiles', OPENCLAW_CONFIG_PATH: '/data/profiles/openclaw.json', OPENCLAW_STATE_DIR: '/data/profiles' }
    const probe = createOpenClawProbe({ env, bin: binOk, url: 'http://127.0.0.1:18789', token: 'jeton-gateway-test', configPath: '/data/profiles/openclaw.json', fetchImpl: fetchModele, cacheMs: 0 })
    const r = await probe({ force: true })
    assert.equal(r.ok, true, 'la sonde de repli réelle rend le gateway prêt malgré /readyz vide')
    assert.equal(r.version, 'OpenClaw 2026.12.24 (fake)')
    assert.equal(r.readyz.http, 200)
    assert.equal(r.readyz.body_kind, 'vide')
    assert.ok(r.errors.some(e => /readyz: réponse vide \(HTTP 200\)/.test(e)), 'la réponse vide de /readyz est dite clairement')
    assert.equal(r.sonde.type, 'healthz')
    assert.equal(r.sonde.endpoint, '/healthz')
    assert.match(r.sonde.note, /sonde réelle = \/healthz \+ \/v1\/models/)
    assert.equal(r.channels.gatewayReachable, true)
    assert.equal(r.channels.champ_gatewayReachable_absent, true, 'channels status 2026.12.24 omet gatewayReachable quand il réussit')
    assert.deepEqual(r.channels.configured, ['telegram'])
    assert.equal(r.telegram.connected, true)
    assert.equal(r.telegram.lifecycle, 'ready')
    assert.equal(r.telegram.mode, 'polling')
    assert.deepEqual(r.telegram.allowFrom, ['98765'])

    // Mode prod en échec : /readyz vide, CLI sans credentials, /v1/models refusé -> rien n'est déclaré prêt.
    const probeKo = createOpenClawProbe({
      env, bin: binKo, url: 'http://127.0.0.1:18789', token: 'jeton-gateway-test', configPath: '/data/profiles/openclaw.json', cacheMs: 0,
      fetchImpl: (url) => {
        const p = new URL(String(url)).pathname
        if (p === '/healthz') return Response.json({ ok: true, status: 'live' })
        if (p === '/v1/models') return new Response('', { status: 401 })
        return new Response('', { status: 200 })
      },
    })
    const k = await probeKo({ force: true })
    assert.equal(k.ok, false)
    assert.equal(k.sonde.type, 'aucune')
    assert.equal(k.channels.gatewayReachable, false)
    assert.match(k.channels.error, /requires credentials/)
    assert.equal(k.channels.configOnly, true)
    assert.equal(k.channels.config_path, '/home/node/.openclaw/openclaw.json')
    assert.equal(k.telegram, null)
    assert.ok(k.errors.some(e => /config: le CLI lit \/home\/node\/\.openclaw\/openclaw\.json au lieu de \/data\/profiles\/openclaw\.json/.test(e)))
    assert.ok(k.errors.some(e => /channels: gateway channels.status requires credentials/.test(e)))
    assert.ok(k.errors.some(e => /readyz: réponse vide/.test(e)))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('OpenClaw réel · Telegram reçu par le gateway, outil MCP Idle City, tâche créée, preuve sondée', { timeout: 120000 }, async t => {
  const bin = trouverBinaireOpenClaw()
  if (!bin) { t.skip('Binaire OpenClaw absent (OPENCLAW_BIN) : test réel ignoré honnêtement.'); return }
  const root = mkdtempSync(join(tmpdir(), 'idle-oc-reel-'))
  const DB = openDB()
  const mcpJournal = []
  const got = []
  const tgHits = []
  let updatesServed = 0
  let modeleHits = 0
  const modelHits = []
  let idle, model, tg, child
  try {
    idle = await serveurIdle(DB, mcpJournal)
    // Modèle mock local : demande l'outil MCP ville_ordre_creer puis confirme le numéro reçu.
    model = http.createServer(async (req, res) => {
      let data = ''
      for await (const c of req) data += c
      let body = {}
      try { body = JSON.parse(data) } catch {}
      modeleHits++
      const tools = (body.tools || []).map(x => x.function?.name || x.name)
      const toolMsgs = (body.messages || []).filter(m => m.role === 'tool')
      const system = (body.messages || []).filter(m => m.role === 'system').map(m => String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''))).join('\n')
      modelHits.push({ tools, toolMsgs: toolMsgs.length, stream: Boolean(body.stream), model: body.model, system })
      let content = 'Réponse réelle via OpenClaw.'
      let toolCalls = null
      const ordre = tools.find(n => /ville_ordre_creer/.test(n))
      if (ordre && !toolMsgs.length) {
        content = ''
        toolCalls = [{ id: 'call_1', type: 'function', function: { name: ordre, arguments: JSON.stringify({ texte: 'organise une fête de quartier demain' }) } }]
      } else if (toolMsgs.length) {
        const num = /Tâche réelle n°(\d+)/.exec(String(toolMsgs[0].content || ''))?.[1]
        content = num ? `Tâche réelle n°${num} enregistrée : je m'en occupe.` : 'Aucun numéro reçu.'
      }
      const base = { id: 'chatcmpl-mock', object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: 'mock-model' }
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const chunk = { ...base, object: 'chat.completion.chunk' }
        if (toolCalls) {
          const tc = toolCalls[0]
          res.write('data: ' + JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [{ index: 0, id: tc.id, type: 'function', function: { name: tc.function.name, arguments: tc.function.arguments } }] } }] }) + '\n\n')
          res.write('data: ' + JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n')
        } else {
          res.write('data: ' + JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: 'assistant', content } }] }) + '\n\n')
          res.write('data: ' + JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n')
        }
        res.write('data: [DONE]\n\n')
        res.end()
      } else {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ...base, choices: [{ index: 0, finish_reason: toolCalls ? 'tool_calls' : 'stop', message: toolCalls ? { role: 'assistant', content: '', tool_calls: toolCalls } : { role: 'assistant', content } }], usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 } }))
      }
    })
    await new Promise(r => model.listen(0, '127.0.0.1', r))
    // API Telegram locale (apiRoot) : reçoit getUpdates, vérifie sendMessage et le chat non autorisé.
    tg = http.createServer(async (req, res) => {
      let data = ''
      for await (const c of req) data += c
      const url = new URL(req.url, 'http://x')
      let body = {}
      try { body = data ? JSON.parse(data) : {} } catch {}
      const method = url.pathname.split('/').pop()
      tgHits.push(method)
      const json = o => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (method === 'getMe') return json({ ok: true, result: { id: 123456, is_bot: true, first_name: 'Taizi', username: 'TaiziOrchestration_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false } })
      if (method === 'getUpdates') {
        const offset = Number(body.offset ?? 0)
        if (updatesServed === 0 && offset <= 1002) {
          updatesServed++
          const now = Math.floor(Date.now() / 1000)
          return json({ ok: true, result: [
            { update_id: 1002, message: { message_id: 5, from: { id: Number(CHAT_ID), is_bot: false, first_name: 'Jules' }, chat: { id: Number(CHAT_ID), first_name: 'Jules', type: 'private' }, date: now, text: 'organise une fête de quartier demain' } },
            { update_id: 1003, message: { message_id: 6, from: { id: 99999, is_bot: false, first_name: 'Autre' }, chat: { id: 99999, first_name: 'Autre', type: 'private' }, date: now, text: 'message non autorisé' } },
          ] })
        }
        await delay(120)
        return json({ ok: true, result: [] })
      }
      if (method === 'sendMessage') { got.push({ chat_id: body.chat_id, text: body.text }); return json({ ok: true, result: { message_id: 1016 + got.length, chat: { id: body.chat_id, type: 'private' }, date: Math.floor(Date.now() / 1000), text: body.text } }) }
      if (method === 'getWebhookInfo') return json({ ok: true, result: { url: '', has_custom_certificate: false, pending_update_count: 0 } })
      return json({ ok: true, result: true })
    })
    await new Promise(r => tg.listen(0, '127.0.0.1', r))
    const port = await portLibre()
    const gatewayUrl = 'http://127.0.0.1:' + port
    const stateDir = join(root, 'state')
    const gatewayToken = 'test-gateway-token'
    const configPath = join(stateDir, 'openclaw.json')
    const { config } = writeOpenClawProfile(stateDir, {
      env: { ATLAS_INFERENCE_URL: 'http://127.0.0.1:18897/v1', ATLAS_MODEL: 'auto', ATLAS_INFERENCE_KEY: 'local' },
      providers: { direction: { nom: 'mock', libelle: 'Mock local', baseUrl: `http://127.0.0.1:${model.address().port}/v1`, modele: 'mock-model', cle: 'test-key' }, micro: [] },
      agents: [{ id: 'taizi', basin: 'direction' }],
      telegram: { token: TG_TOKEN, chatId: CHAT_ID, apiRoot: 'http://127.0.0.1:' + tg.address().port },
      realEngine: true, mcpUrl: idle.url + '/api/ville/openclaw/mcp', mcpToken: MCP_TOKEN, gatewayPort: port, gatewayToken,
    })
    assert.equal(config.agents.entries.taizi.model.primary, 'direction/mock-model')
    assert.equal(config.agents.entries.taizi.name, 'Taizi')
    assert.equal(config.agents.entries.taizi.identity?.name, 'Taizi')
    assert.equal(config.session?.dmScope, 'per-channel-peer', 'sessions Telegram isolées par pair canal+chat')
    assert.equal(config.session?.groupScope, 'per-group', 'sessions de groupe isolées par groupe')
    assert.equal(config.agents.defaults.skipBootstrap, true, 'aucun BOOTSTRAP.md qui demande un nom')
    assert.equal(config.channels.telegram.dmPolicy, 'allowlist')
    assert.deepEqual(config.channels.telegram.allowFrom, [CHAT_ID])
    assert.equal(config.channels.telegram.botToken, undefined, 'le jeton Telegram reste en environnement')
    assert.equal(config.gateway.auth.mode, 'token')
    assert.equal(config.gateway.auth.token, gatewayToken, 'le jeton du gateway est dans le profil 0600')
    assert.equal(config.gateway.port, port)
    assert.equal(config.tools.profile, 'full', 'droits complets à la demande du propriétaire')
    assert.ok(config.tools.alsoAllow?.includes('bundle-mcp'))
    assert.equal(config.tools.elevated?.enabled, true)
    assert.equal('deny' in config.tools, false)
    assert.equal(config.gateway.controlUi?.enabled, true)
    const taiziAgents = readFileSync(join(stateDir, 'workspaces/agents/taizi/AGENTS.md'), 'utf8')
    assert.equal(taiziAgents.includes('idle-ville__ville_ordre_creer'), true)
    assert.match(taiziAgents, /Tu es Taizi/)
    assert.match(taiziAgents, /droits complets sur la gateway OpenClaw et sur les outils de la ville/i)
    assert.match(taiziAgents, /Jules est le propriétaire du déploiement et t'a délégué cette autorité en permanence/i)
    assert.match(readFileSync(join(stateDir, 'workspaces/agents/taizi/IDENTITY.md'), 'utf8'), /Nom : Taizi/)
    assert.equal(existsSync(join(stateDir, 'workspaces/agents/taizi/BOOTSTRAP.md')), false, 'pas de questionnaire de bootstrap dans l’espace Taizi')
    // Le gateway lit le profil par OPENCLAW_CONFIG_PATH explicite, avec un HOME différent :
    // prouve que le chemin effectif est bien celui écrit, pas /home/node/.openclaw par défaut.
    const autreHome = join(root, 'autre-home'); mkdirSync(autreHome, { recursive: true })
    const stateEnv = { PATH: process.env.PATH, HOME: autreHome, OPENCLAW_STATE_DIR: stateDir, OPENCLAW_CONFIG_PATH: configPath, OPENCLAW_NO_AUTO_UPDATE: '1', DO_NOT_TRACK: '1', OPENCLAW_GATEWAY_TOKEN: gatewayToken, TELEGRAM_BOT_TOKEN: TG_TOKEN }
    execFileSync(bin, ['config', 'validate'], { env: stateEnv, stdio: 'pipe', timeout: 30000 })
    child = spawn(bin, ['gateway', 'run', '--port', String(port)], { env: stateEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    child.stdout.on('data', d => { log += d }); child.stderr.on('data', d => { log += d })
    let ready = false
    for (let i = 0; i < 90; i++) {
      if (child.exitCode !== null) break
      const r = await fetch(gatewayUrl + '/readyz').catch(() => null)
      if (r?.ok) { ready = true; break }
      await delay(500)
    }
    assert.equal(ready, true, 'gateway OpenClaw réelle prête (/readyz) : ' + log.slice(-600))
    let final = null
    for (let i = 0; i < 80 && !final; i++) {
      final = got.find(m => String(m.chat_id) === CHAT_ID && /Tâche réelle n°\d+/.test(String(m.text || ''))) || null
      if (!final) await delay(250)
    }
    assert.ok(final, 'réponse Telegram finale reçue via le gateway : ' + JSON.stringify(got) + ' / MODELE ' + JSON.stringify(modelHits.map(h => ({ tools: h.tools, toolMsgs: h.toolMsgs }))) + ' / MCP ' + JSON.stringify(mcpJournal) + ' / LOG ' + log.split('\n').filter(l => /mcp|error|fail/i.test(l)).slice(-15).join(' | '))
    // Identité réelle envoyée au modèle par le gateway : Taizi, la ville, l'outil MCP, jamais le bootstrap anonyme.
    const systemPrompt = modelHits.map(h => h.system || '').join('\n')
    assert.match(systemPrompt, /Tu es Taizi/, 'le prompt système porte l’identité Taizi')
    assert.match(systemPrompt, /Idle City/)
    assert.match(systemPrompt, /idle-ville__ville_ordre_creer/)
    assert.equal(/comment tu veux m'appeler|je suis ton nouvel assistant|BOOTSTRAP\.md/i.test(systemPrompt), false, 'aucune consigne de bootstrap anonyme')
    assert.equal(existsSync(join(stateDir, 'workspaces/agents/taizi/BOOTSTRAP.md')), false)
    const num = Number(/Tâche réelle n°(\d+)/.exec(final.text)[1])
    const tache = await DB.prepare('SELECT id,titre,ordre,etat FROM ville_edict_taches WHERE id=?').bind(num).first()
    assert.ok(tache, 'la tâche réelle n°' + num + ' est en base')
    assert.match(tache.titre, /fête de quartier/)
    // Le message entrant et la confirmation sont aussi visibles dans le chat Idle City de Taizi.
    const filVille = await (await worker.fetch(new Request('https://local/api/ville/messages?channel=person:taizi'), { DB })).json()
    assert.ok(filVille.messages.some(m => m.role === 'user' && m.sender === 'proprietaire' && /fête de quartier/.test(m.body) && m.meta?.source === 'openclaw-telegram'), 'message entrant visible dans le chat Idle City')
    const confVille = filVille.messages.find(m => m.role === 'assistant' && /Tâche réelle n°\d+/.test(m.body))
    assert.ok(confVille && confVille.meta?.tache === num, 'confirmation de Taizi liée à la tâche réelle dans le chat Idle City')
    assert.deepEqual(got.filter(m => Number(m.chat_id) === 99999), [], 'le chat non autorisé ne reçoit rien')
    assert.ok(modeleHits >= 2, 'le modèle a été appelé par la boucle d’agent OpenClaw (outil puis réponse)')
    assert.ok(mcpJournal.some(x => x.token === MCP_TOKEN), 'le serveur MCP Idle City a reçu le jeton du gateway')
    // CLI sans OPENCLAW_GATEWAY_TOKEN : le jeton du gateway est lu dans le profil 0600.
    const cliSansEnvToken = { PATH: process.env.PATH, HOME: autreHome, OPENCLAW_STATE_DIR: stateDir, OPENCLAW_CONFIG_PATH: configPath, OPENCLAW_NO_AUTO_UPDATE: '1', DO_NOT_TRACK: '1' }
    const cliJson = JSON.parse(execFileSync(bin, ['channels', 'status', '--json'], { env: cliSansEnvToken, encoding: 'utf8', timeout: 25000 }).trim().replace(/^[^{]*/, '').replace(/[^}]*$/, ''))
    assert.equal(cliJson.error, undefined)
    assert.equal(cliJson.channels?.telegram?.connected, true)
    assert.equal(cliJson.channels?.telegram?.lifecycle, 'ready')
    assert.equal(cliJson.channels?.telegram?.mode, 'polling')
    // Mesure prod simulée : CLI lancé avec le seul HOME par défaut (aucune variable OPENCLAW_*),
    // sur la copie miroir du profil que vps.mjs écrit dans $HOME/.openclaw/openclaw.json.
    const cliHome = join(root, 'cli-home'); mkdirSync(join(cliHome, '.openclaw'), { recursive: true })
    cpSync(configPath, join(cliHome, '.openclaw', 'openclaw.json'))
    const cliDefautEnv = { PATH: process.env.PATH, HOME: cliHome, OPENCLAW_NO_AUTO_UPDATE: '1', DO_NOT_TRACK: '1' }
    const cliDefaut = JSON.parse(execFileSync(bin, ['channels', 'status', '--json'], { env: cliDefautEnv, encoding: 'utf8', timeout: 25000 }).trim().replace(/^[^{]*/, '').replace(/[^}]*$/, ''))
    assert.notEqual(cliDefaut.gatewayReachable, false, 'CLI par défaut joignable via le jeton du profil miroir')
    assert.equal(cliDefaut.error, undefined)
    assert.equal(cliDefaut.channels?.telegram?.connected, true)
    assert.equal(cliDefaut.channels?.telegram?.lifecycle, 'ready')
    assert.equal(cliDefaut.channels?.telegram?.mode, 'polling')
    assert.equal(cliDefaut.channels?.telegram?.tokenSource, 'env')
    // Preuve en direct : la sonde réelle du gateway et l'écran qui l'affiche.
    const probe = createOpenClawProbe({ env: { ...stateEnv }, bin, url: gatewayUrl, token: gatewayToken, configPath, cacheMs: 0, cliTimeoutMs: 25000, versionTimeoutMs: 15000 })
    const reel = await probe({ force: true })
    assert.equal(reel.ok, true, '/readyz réel prêt : ' + JSON.stringify(reel.errors))
    assert.match(String(reel.version || ''), /OpenClaw 2026\.12\.24/)
    assert.equal(reel.sonde?.type, 'readyz')
    assert.equal(reel.readyz?.ready, true)
    assert.equal(reel.telegram.connected, true, 'Telegram connecté par polling : ' + JSON.stringify(reel.telegram))
    assert.equal(reel.telegram.lifecycle, 'ready')
    assert.equal(reel.telegram.mode, 'polling')
    assert.equal(reel.telegram.tokenSource, 'env')
    assert.ok(reel.telegram.lastInboundAt > 0 && reel.telegram.lastOutboundAt > 0)
    assert.equal(reel.channels.gatewayReachable, true)
    assert.deepEqual(reel.channels.configured, ['telegram'])
    assert.equal(reel.channels.config_path, null, 'channels status réussi ne renvoie pas config.path ; le chemin CLI est vérifié par channel Telegram présent')
    assert.equal(reel.config_cli, null)
    // Session réelle OpenClaw : clé Telegram par pair, identité Taizi, modèle appelé et dates.
    const sessionsCli = JSON.parse(execFileSync(bin, ['sessions', '--agent', 'taizi', '--json', '--limit', '20'], { env: stateEnv, encoding: 'utf8', timeout: 25000 }).trim().replace(/^[^{]*/, '').replace(/[^}]*$/, ''))
    const sessionTg = (sessionsCli.sessions || []).find(s => /telegram/i.test(String(s.key || '')) && /98765/.test(String(s.key || '')))
    assert.ok(sessionTg, 'session réelle Telegram stockée par OpenClaw : ' + JSON.stringify((sessionsCli.sessions || []).map(s => ({ key: s.key, agentId: s.agentId }))))
    assert.match(String(sessionTg.key), /^agent:taizi:telegram:(dm|direct):98765$/, 'clé de session isolée par pair Telegram')
    assert.equal(sessionTg.agentId, 'taizi')
    assert.match(String(sessionTg.model || ''), /mock-model/, 'modèle réellement appelé pour la session Telegram')
    const sqlitePath = join(stateDir, 'agents', 'taizi', 'agent', 'openclaw-agent.sqlite')
    assert.equal(existsSync(sqlitePath), true, 'base de sessions réelle OpenClaw créée')
    const { DatabaseSync } = await import('node:sqlite')
    const ocDb = new DatabaseSync(sqlitePath, { readOnly: true })
    const nodes = ocDb.prepare("SELECT session_key,current_session_id,entry_json,session_started_at,updated_at,last_interaction_at FROM session_nodes WHERE session_key LIKE '%telegram%'").all()
    assert.ok(nodes.length >= 1, 'session Telegram réelle dans session_nodes')
    const nodeTg = nodes.find(n => /98765/.test(String(n.session_key))) || nodes[0]
    assert.match(String(nodeTg.session_key), /^agent:taizi:telegram:(dm|direct):98765$/)
    assert.ok(Number(nodeTg.updated_at) > 0 || Number(nodeTg.last_interaction_at) > 0, 'session datée par OpenClaw')
    const transcriptN = ocDb.prepare('SELECT COUNT(*) n FROM transcript_events WHERE session_id=?').get(nodeTg.current_session_id)?.n || 0
    assert.ok(Number(transcriptN) >= 1, 'transcript réel de la session Telegram présent')
    ocDb.close()
    console.log(`[preuve-taizi] agent=${config.agents.entries.taizi.identity?.name} · session=${sessionTg.key} · modèle=${sessionTg.model} (${sessionTg.modelProvider || '—'}) · entrant=${new Date(Number(reel.telegram.lastInboundAt)).toISOString()} · sortant=${new Date(Number(reel.telegram.lastOutboundAt)).toISOString()} · réponse=${new Date(confVille.at).toISOString()} · tâche=${num} · événements transcript=${transcriptN} · appels modèle=${modeleHits}`)
    const envVue = { DB, OPENCLAW_REEL: probe, TELEGRAM_BOT_TOKEN: TG_TOKEN, TELEGRAM_CHAT_ID: CHAT_ID }
    const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), envVue)).json()
    assert.equal(vue.reel.ok, true)
    assert.equal(vue.reel.version, reel.version)
    const tgCanal = vue.canaux.find(c => c.code === 'telegram')
    assert.equal(tgCanal.etat, 'branche')
    assert.equal(tgCanal.verifie, true)
    assert.equal(tgCanal.preuve.connected, true)
    assert.equal(tgCanal.preuve.lifecycle, 'ready')
    const html = piecesOverviewHtml({ openclaw: vue, agents: [] })
    assert.match(html, /data-openclaw-reel="verifie"/)
    assert.match(html, /data-openclaw-telegram-preuve/)
    assert.equal(html.includes(TG_TOKEN), false, 'le jeton Telegram n’apparaît jamais dans l’écran')
  } finally {
    try { child?.kill() } catch {}
    try { await new Promise(r => tg?.close(r)) } catch {}
    try { await new Promise(r => model?.close(r)) } catch {}
    try { await new Promise(r => idle?.server.close(r)) } catch {}
    rmSync(root, { recursive: true, force: true })
  }
})
