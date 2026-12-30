import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createOpenClawSupervisor } from '../scripts/openclaw-supervisor.mjs'
import { createOpenClawProbe } from '../scripts/openclaw-probe.mjs'
import { startEdictCycleLoop } from '../scripts/cycle-loop.mjs'
import { piecesOverviewHtml } from '../src/pieces.js'

// Fausse gateway OpenClaw : sert /readyz, /v1/models et le CLI channels status --json.
// Elle écrit son PID dans un fichier pour que le test puisse la tuer comme un OOM/SIGTERM.
const FAKE_GATEWAY = `#!/usr/bin/env node
const http = require('node:http')
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('OpenClaw 2026.12.30'); process.exit(0) }
if (args[0] === 'channels' && args[1] === 'status') {
  console.log(JSON.stringify({
    gatewayReachable: true,
    configuredChannels: ['telegram'],
    config: { path: process.env.OPENCLAW_CONFIG_PATH || null },
    channels: { telegram: { enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'polling', bot: { username: 'fake_bot' } } },
    channelAccounts: { telegram: [{ accountId: 'default', enabled: true, configured: true, running: true, connected: true, lifecycle: 'ready', mode: 'polling', bot: { username: 'fake_bot' } }] },
  }))
  process.exit(0)
}
if (args[0] === 'gateway' && args[1] === 'run') {
  const port = Number(args[args.indexOf('--port') + 1])
  fs.writeFileSync(process.env.FAKE_PID_FILE, String(process.pid))
  const server = http.createServer((req, res) => {
    if (req.url === '/readyz') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ready: true, version: '2026.12.30' })); return }
    if (req.url === '/healthz' || req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true })); return }
    if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: 'openclaw/taizi' }] })); return }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}')
  })
  server.listen(port, '127.0.0.1')
  const stop = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 200).unref() }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  return
}
console.error('commande factice inconnue : ' + args.join(' '))
process.exit(2)
`

function findPort() {
  return 20000 + Math.floor(Math.random() * 20000)
}

test('Superviseur · gateway tuée (SIGKILL) relancée seule, prête et Telegram reconnecté', { timeout: 30000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-openclaw-supervision-'))
  const bin = join(dir, 'openclaw')
  const pidFile = join(dir, 'gateway.pid')
  const configPath = join(dir, 'openclaw.json')
  writeFileSync(bin, FAKE_GATEWAY, { mode: 0o755 })
  chmodSync(bin, 0o755)
  writeFileSync(configPath, '{}')
  const port = findPort()
  const url = 'http://127.0.0.1:' + port
  const env = {
    PATH: process.env.PATH, HOME: dir, OPENCLAW_CONFIG_PATH: configPath,
    OPENCLAW_STATE_DIR: dir, OPENCLAW_GATEWAY_TOKEN: 'test-token-1234567890',
    FAKE_PID_FILE: pidFile,
  }
  const logs = [], errors = []
  const readyImpl = async () => {
    try {
      const r = await fetch(url + '/readyz', { signal: AbortSignal.timeout(300) })
      return r.ok && (await r.json()).ready === true
    } catch { return false }
  }
  const superviseur = createOpenClawSupervisor({
    bin, env, port, readyImpl, probeDelayMs: 30, minDelayMs: 80, maxDelayMs: 400, startupTimeoutMs: 5000,
    log: (...a) => logs.push(a.join(' ')), logError: (...a) => errors.push(a.join(' ')),
  })
  let probe = null
  try {
    superviseur.start()
    assert.equal(await superviseur.waitReady(6000), true, 'gateway initiale prête')
    probe = createOpenClawProbe({ env, bin, url, token: env.OPENCLAW_GATEWAY_TOKEN, configPath, httpTimeoutMs: 1000, cliTimeoutMs: 2000, versionTimeoutMs: 2000, cacheMs: 0 })
    const avant = await probe({ force: true })
    assert.equal(avant.ok, true)
    assert.equal(avant.telegram?.connected, true)
    assert.equal(avant.telegram?.running, true)
    const pid1 = Number(readFileSync(pidFile, 'utf8'))
    assert.equal(superviseur.pid(), pid1)

    process.kill(pid1, 'SIGKILL')

    let pid2 = null
    for (let i = 0; i < 100; i++) {
      await delay(50)
      try {
        const pid = Number(readFileSync(pidFile, 'utf8'))
        if (pid !== pid1 && superviseur.isReady() && superviseur.pid() === pid) { pid2 = pid; break }
      } catch {}
    }
    assert.ok(pid2, 'la gateway est relancée seule après le kill')
    assert.notEqual(pid2, pid1)
    const etat = superviseur.etat()
    assert.equal(etat.pret, true)
    assert.equal(etat.statut, 'pret')
    assert.ok(etat.redemarrages >= 1, 'redémarrage automatique compté')
    assert.match(etat.dernier_arret?.motif || '', /SIGKILL|signal/, 'arrêt forcé daté')
    assert.ok(Number.isFinite(etat.dernier_arret?.at) && etat.dernier_arret.at > 0)

    const apres = await probe({ force: true })
    assert.equal(apres.ok, true, 'gateway prête après relance')
    assert.equal(apres.telegram?.connected, true, 'canal Telegram reconnecté après relance')
    assert.equal(apres.telegram?.running, true)
    assert.ok(logs.some(l => l.includes('relance automatique')), 'relance automatique journalisée')
    assert.ok(errors.some(l => l.includes('SIGKILL') || l.includes('signal')), 'arrêt forcé journalisé une seule fois par cycle de relance')
  } finally {
    await superviseur.stop()
    await delay(100)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Boucle Édict · gateway tombée : aucun cycle en échec ni rafale datée, état daté puis reprise automatique', { timeout: 15000 }, async () => {
  let gatewayReady = false
  let calls = 0
  const logs = [], errors = [], states = []
  const stop = startEdictCycleLoop({
    enabled: true,
    initialDelayMs: 10,
    gatewayRetryMs: 15,
    cycleMs: 15000,
    gatewayReady: async () => gatewayReady,
    onGatewayState: s => states.push(s),
    log: (...a) => logs.push(a.join(' ')),
    logError: (...a) => errors.push(a.join(' ')),
    request: async () => {
      calls += 1
      return Response.json({ ok: true, nothing: true, sansEffet: false, compteurs: { passesUtiles: 1, passesSansEffet: 0 }, livraisons: [], travaux: [], travail: { agents: 0 } })
    },
  })
  try {
    await delay(120)
    assert.equal(calls, 0, 'aucun cycle lancé tant que la gateway est indisponible')
    assert.equal(errors.length, 0, 'aucun échec daté en boucle')
    const pauses = logs.filter(l => l.includes('cycle en pause'))
    assert.equal(pauses.length, 1, 'un seul état daté de pause')
    assert.match(pauses[0], /\[cycle \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\]/)
    assert.equal(states.length, 1)
    assert.equal(states[0].enPause, true)
    assert.ok(states[0].depuis > 0)

    gatewayReady = true
    for (let i = 0; i < 80 && calls === 0; i++) await delay(20)
    assert.ok(calls >= 1, 'le cycle reprend seul dès que la gateway revient')
    assert.equal(errors.length, 0, 'toujours aucun échec daté')
    assert.ok(logs.some(l => l.includes('de nouveau prête') && l.includes('reprise automatique')))
    assert.equal(states.at(-1).enPause, false)
    assert.ok(states.at(-1).repriseAt > 0)
    assert.equal(logs.filter(l => l.includes('cycle en pause')).length, 1, 'pas de nouvelle rafale de pauses')
  } finally {
    stop()
    await delay(30)
  }
})

test('Écran OpenClaw · affiche l’état daté de la supervision et la pause des cycles', () => {
  const arrete = new Date('2026-12-30T14:16:19.000Z').getTime()
  const prochaine = arrete + 1000
  const html = piecesOverviewHtml({
    openclaw: {
      counts: {}, canaux: [],
      reel: { disponible: true, ok: false, at: arrete, errors: ['gateway injoignable'], gateway_url: 'http://127.0.0.1:18789', sonde: { type: 'aucune', endpoint: null } },
      supervision: {
        supervise: true, statut: 'relance_attente', actif: false, pret: false, redemarrages: 1, demarrages: 2,
        arret_depuis: arrete, dernier_arret: { at: arrete, at_iso: '2026-12-30T14:16:19.000Z', motif: 'code 0' },
        prochaine_relance_at: prochaine, prochaine_relance_iso: new Date(prochaine).toISOString(),
        cycle: { en_pause: true, depuis: arrete, motif: 'Passerelle OpenClaw indisponible' },
      },
    },
    agents: [],
  }, { items: [] })
  assert.match(html, /data-openclaw-supervision="relance_attente"/)
  assert.match(html, /data-openclaw-cycle-pause/)
  assert.match(html, /Cycles en pause depuis/)
  assert.match(html, /Passerelle OpenClaw indisponible/)
  assert.match(html, /1 redémarrage\(s\) automatique\(s\)/)
  assert.match(html, /prochaine relance/)
})
