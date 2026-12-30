import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import worker from '../dist/server/index.js'
import { openDB } from '../scripts/db.mjs'
import { writeOpenClawProfile, openclawPluginChannelsFromEnv } from '../scripts/openclaw-profile.mjs'
import { createOpenClawProbe } from '../scripts/openclaw-probe.mjs'
import { piecesOverviewHtml } from '../src/pieces.js'

const CODES = ['discord', 'slack', 'signal', 'matrix', 'line', 'acp']

function profil(dir, env = {}) {
  return writeOpenClawProfile(dir, {
    env: { ATLAS_INFERENCE_URL: 'http://127.0.0.1:11434/v1', ATLAS_MODEL: 'auto' },
    providers: { direction: { nom: 'mock', libelle: 'Mock', baseUrl: 'http://127.0.0.1:9/v1', modele: 'm', cle: 'k' }, micro: [] },
    agents: [{ id: 'taizi', basin: 'direction' }], telegram: { token: '123:abc', chatId: '42' },
    realEngine: true, mcpUrl: 'http://127.0.0.1:3000/api/ville/openclaw/mcp', mcpToken: 't', gatewayPort: 18789, gatewayToken: 'tok', env,
  })
}

test('Canaux plugins · chacun déclaré dans le profil, activé par variables d’environnement, secrets hors fichier', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-oc-plugins-'))
  try {
    const vide = profil(dir)
    for (const code of ['discord', 'slack', 'signal', 'matrix', 'line']) {
      assert.equal(vide.config.channels[code]?.enabled, false, `${code} déclaré désactivé sans variables`)
    }
    assert.equal(vide.config.acp?.enabled, true)
    assert.equal(vide.config.acp?.dispatch?.enabled, false)
    assert.deepEqual(vide.config.acp?.allowedAgents, ['taizi'])

    const env = {
      DISCORD_BOT_TOKEN: 'discord-secret-111',
      SLACK_BOT_TOKEN: 'xoxb-secret-222', SLACK_APP_TOKEN: 'xapp-secret-333',
      SIGNAL_ACCOUNT: '+15551234567', SIGNAL_HTTP_URL: 'http://127.0.0.1:8080',
      MATRIX_HOMESERVER: 'https://matrix.example.org', MATRIX_ACCESS_TOKEN: 'syt-secret-444',
      LINE_CHANNEL_ACCESS_TOKEN: 'line-secret-555', LINE_CHANNEL_SECRET: 'line-secret-666',
      OPENCLAW_ACP_BACKEND: 'acpx',
    }
    const actif = profil(dir, env)
    const contenu = readFileSync(actif.file, 'utf8')
    assert.equal(actif.config.channels.discord.enabled, true)
    assert.deepEqual(actif.config.channels.discord.token, { source: 'env', provider: 'default', id: 'DISCORD_BOT_TOKEN' })
    assert.equal(actif.config.channels.slack.enabled, true)
    assert.equal(actif.config.channels.slack.mode, 'socket')
    assert.deepEqual(actif.config.channels.slack.botToken, { source: 'env', provider: 'default', id: 'SLACK_BOT_TOKEN' })
    assert.equal(actif.config.channels.signal.enabled, true)
    assert.equal(actif.config.channels.signal.transport.kind, 'external-native')
    assert.equal(actif.config.channels.matrix.enabled, true)
    assert.equal(actif.config.channels.line.enabled, true)
    assert.equal(actif.config.acp.backend, 'acpx')
    assert.equal(actif.config.acp.dispatch.enabled, true)
    for (const code of ['discord', 'slack', 'signal', 'matrix', 'line']) {
      assert.ok(actif.config.bindings.some(b => b.agentId === 'taizi' && b.match.channel === code), `${code} routé vers Taizi`)
    }
    for (const [nom, secret] of Object.entries(env)) {
      if (/TOKEN|SECRET/.test(nom)) assert.equal(contenu.includes(secret), false, `aucun secret dans le profil (${nom})`)
    }
    // Les définitions exportées couvrent les six canaux déclarés.
    const fromEnv = openclawPluginChannelsFromEnv({})
    for (const code of ['discord', 'slack', 'signal', 'matrix', 'line']) assert.ok(fromEnv.channels[code])
    assert.ok(fromEnv.acp)
    // Chemins réels des plugins installés : seuls les dossiers présents sont déclarés.
    const racine = join(dir, 'plugins')
    for (const nom of ['discord', 'acpx']) {
      mkdirSync(join(racine, nom), { recursive: true })
      writeFileSync(join(racine, nom, 'package.json'), JSON.stringify({ name: '@openclaw/' + nom }))
    }
    const avecChemins = profil(dir, { OPENCLAW_PLUGIN_ROOT: racine })
    assert.deepEqual(avecChemins.config.plugins.load.paths, [join(racine, 'discord'), join(racine, 'acpx')])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Sonde OpenClaw · canaux plugins lus dans channels status, aucun branché sans connecté + prêt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-oc-probe-plugins-'))
  try {
    const bin = join(dir, 'openclaw-fake')
    const sortie = {
      ts: 1,
      channels: {
        telegram: { enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'polling', tokenSource: 'env', allowFrom: ['98765'], lastInboundAt: 1000, lastOutboundAt: 2000 },
        discord: { enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'gateway', tokenSource: 'env', lastInboundAt: 3000, lastOutboundAt: 4000, accountId: 'default' },
        slack: { enabled: true, configured: true, running: true, connected: false, lifecycle: 'error', lastError: 'invalid_auth', tokenSource: 'env' },
        line: { enabled: true, configured: false, running: false, connected: false, lifecycle: 'idle', lastError: 'channelAccessToken manquant' },
      },
      channelAccounts: { telegram: [{ connected: true, lifecycle: 'ready' }], discord: [{ connected: true, lifecycle: 'ready' }] },
    }
    writeFileSync(bin, `#!/usr/bin/env node\nconst a=process.argv.slice(2)\nif(a[0]==='--version'){console.log('OpenClaw 2026.12.24 (fake)');process.exit(0)}\nif(a[0]==='channels'&&a[1]==='status'){console.log(${JSON.stringify(JSON.stringify(sortie))});process.exit(0)}\nprocess.exit(1)\n`, { mode: 0o755 })
    const fetchImpl = async url => {
      const u = new URL(String(url))
      if (u.pathname === '/readyz') return Response.json({ ready: true, uptimeMs: 1234 })
      if (u.pathname === '/v1/models') return Response.json({ object: 'list', data: [{ id: 'openclaw/taizi' }] })
      return new Response('', { status: 404 })
    }
    const env = { PATH: process.env.PATH, HOME: dir, OPENCLAW_STATE_DIR: dir, OPENCLAW_CONFIG_PATH: join(dir, 'openclaw.json'), DISCORD_BOT_TOKEN: 'x', SLACK_BOT_TOKEN: 'y', SLACK_APP_TOKEN: 'z' }
    const probe = createOpenClawProbe({ env, bin, url: 'http://127.0.0.1:18789', token: 'tok', configPath: join(dir, 'openclaw.json'), fetchImpl, cacheMs: 0, cliTimeoutMs: 5000 })
    const r = await probe({ force: true })
    assert.equal(r.ok, true)
    assert.equal(r.telegram.connected, true)
    assert.equal(r.pluginChannels.discord.connected, true)
    assert.equal(r.pluginChannels.discord.lifecycle, 'ready')
    assert.equal(r.pluginChannels.discord.lastOutboundAt, 4000)
    assert.equal(r.pluginChannels.slack.connected, false)
    assert.equal(r.pluginChannels.slack.lastError, 'invalid_auth')
    assert.equal(r.pluginChannels.line.configured, false)
    assert.equal(r.pluginChannels.matrix, undefined)
    assert.equal(r.pluginChannels.acp, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Écran OpenClaw · cartes des six canaux plugins : Discord branché prouvé, les autres non branchés et non vérifiés sans preuve', async () => {
  const DB = openDB()
  const sonde = async () => ({
    ok: true, disponible: true, source: 'openclaw-gateway', at: Date.now(), duree_ms: 30,
    gateway_url: 'http://127.0.0.1:18789', config_path: '/data/profiles/openclaw.json', version: 'OpenClaw 2026.12.24',
    readyz: { ready: true }, models: { ok: true, ids: ['openclaw/taizi'] }, errors: [], sonde: { type: 'readyz', endpoint: '/readyz', http: 200, ok: true },
    channels: { gatewayReachable: true, configured: ['telegram', 'discord', 'slack', 'line'] },
    telegram: { enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'polling', tokenSource: 'env', accountId: 'default', lastInboundAt: Date.now() - 2000, lastOutboundAt: Date.now() - 1000, lastError: null },
    pluginChannels: {
      discord: { enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'gateway', tokenSource: 'env', accountId: 'default', lastInboundAt: 1000, lastOutboundAt: 2000, lastError: null },
      slack: { enabled: true, configured: true, running: true, connected: false, lifecycle: 'error', mode: 'socket', tokenSource: 'env', lastError: 'invalid_auth' },
      line: { enabled: true, configured: false, running: false, connected: false, lifecycle: 'idle', lastError: 'jeton LINE absent' },
    },
  })
  const env = { DB, OPENCLAW_REEL: sonde }
  const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), env)).json()
  for (const code of CODES) {
    const c = vue.canaux.find(x => x.code === code)
    assert.ok(c, `${code} déclaré dans les canaux`)
    assert.equal(c.plugin, true)
    assert.ok(Array.isArray(c.env_requis) && c.env_requis.length > 0, `${code} liste ses variables d’environnement`)
  }
  const parCode = Object.fromEntries(vue.canaux.map(c => [c.code, c]))
  assert.equal(parCode.discord.etat, 'branche')
  assert.equal(parCode.discord.verifie, true)
  assert.equal(parCode.discord.preuve.connected, true)
  assert.equal(parCode.discord.preuve.lifecycle, 'ready')
  assert.equal(parCode.slack.etat, 'erreur')
  assert.equal(parCode.slack.verifie, true)
  assert.equal(parCode.line.etat, 'debranche')
  assert.equal(parCode.line.verifie, true)
  for (const code of ['signal', 'matrix', 'acp']) {
    assert.equal(parCode[code].verifie, false, `${code} absent de la sonde : jamais vérifié en direct`)
    assert.notEqual(parCode[code].etat, 'branche', `${code} jamais branché sans preuve`)
  }
  assert.equal(parCode.acp.verifie, false)
  assert.notEqual(parCode.acp.etat, 'branche')

  const html = piecesOverviewHtml({ openclaw: vue, agents: [] })
  for (const code of CODES) assert.match(html, new RegExp(`data-openclaw-plugin-canal="${code}"`))
  assert.match(html, /data-openclaw-plugin-canal="discord" data-openclaw-plugin-verifie="1" data-openclaw-plugin-etat="branche"/)
  assert.match(html, /data-openclaw-plugin-canal="slack" data-openclaw-plugin-verifie="1" data-openclaw-plugin-etat="erreur"/)
  for (const code of ['signal', 'matrix', 'acp']) assert.match(html, new RegExp(`data-openclaw-plugin-canal="${code}" data-openclaw-plugin-verifie="0"`))
  assert.match(html, /data-openclaw-plugin-preuve="discord"/)
  assert.equal(html.includes('discord-secret'), false)
  // Aucun bouton mort : chaque bouton data-* de l'écran OpenClaw a un gestionnaire câblé dans pieces.js.
  const src = readFileSync(new URL('../src/pieces.js', import.meta.url), 'utf8')
  const boutons = [...html.matchAll(/data-([a-z0-9-]+)(?=[\s>=])/g)].map(m => m[1]).filter(n => /^openclaw-/.test(n))
  for (const nom of new Set(boutons)) {
    if (['openclaw-reel', 'openclaw-reel-sonde', 'openclaw-reel-version', 'openclaw-reel-readyz', 'openclaw-reel-config', 'openclaw-reel-telegram', 'openclaw-session', 'openclaw-step', 'openclaw-canal', 'openclaw-canal-verifie', 'openclaw-telegram-preuve', 'openclaw-blocage', 'openclaw-bassin', 'openclaw-competence', 'openclaw-workflow', 'openclaw-hook', 'openclaw-compactions', 'openclaw-compaction', 'openclaw-routine', 'openclaw-file', 'openclaw-memoire', 'openclaw-presence', 'openclaw-plugin-canal', 'openclaw-plugin-verifie', 'openclaw-plugin-etat', 'openclaw-plugin-preuve'].includes(nom)) continue
    assert.ok(src.includes(`closest('[data-${nom}]')`) || src.includes(`dataset.${nom.replace(/-([a-z])/g, (_, c) => c.toUpperCase())}`), `bouton data-${nom} relié à un gestionnaire`)
  }
})
