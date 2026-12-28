import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn, spawnSync, execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {openDB} from '../scripts/db.mjs'
import {chatService} from '../scripts/desk.mjs'
import {openClaw} from '../scripts/gateway.mjs'
import worker from '../dist/server/index.js'

const url = process.env.ATLAS_INFERENCE_URL
const model = process.env.ATLAS_MODEL
const key = process.env.ATLAS_INFERENCE_KEY
const configured = Boolean(url && model && key && key !== 'local')
function findOpenClaw() {
  const candidates = [process.env.OPENCLAW_BIN, '/app/node_modules/.bin/openclaw', 'openclaw'].filter(Boolean)
  for (const bin of candidates) {
    const r = spawnSync(bin, ['--version'], {encoding: 'utf8', timeout: 20000, env: {PATH: process.env.PATH, HOME: process.env.HOME || tmpdir()}})
    if (!r.error && r.status === 0) return bin
  }
  return ''
}
const bin = configured ? findOpenClaw() : ''
const skip = !configured
  ? 'test réel sauté : ATLAS_INFERENCE_URL, ATLAS_MODEL et ATLAS_INFERENCE_KEY (clé réelle) absents'
  : (!bin ? 'test réel sauté : OpenClaw introuvable (OPENCLAW_BIN / /app/node_modules/.bin/openclaw)' : false)

test('OpenClaw réel · le gateway configuré répond à une question posée à un agent', {skip, timeout: 180000}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'idle-openclaw-real-'))
  const port = 18979 + Math.floor(Math.random() * 100)
  const env = {
    PATH: process.env.PATH, HOME: root, OPENCLAW_STATE_DIR: root,
    OPENCLAW_NO_AUTO_UPDATE: '1', DO_NOT_TRACK: '1',
    ATLAS_INFERENCE_URL: url, ATLAS_MODEL: model, ATLAS_INFERENCE_KEY: key,
    OPENCLAW_GATEWAY_TOKEN: crypto.randomUUID(),
    IDLE_OPENCLAW_URL: 'http://127.0.0.1:' + port,
  }
  let child
  try {
    execFileSync(process.execPath, ['scripts/openclaw-profile.mjs', root], {env, stdio: 'inherit'})
    execFileSync(bin, ['config', 'validate'], {env, stdio: 'inherit'})
    child = spawn(bin, ['gateway', 'run', '--port', String(port)], {env, stdio: 'ignore'})
    let ready = false
    for (let i = 0; i < 140; i++) {
      if (child.exitCode !== null) throw Error('Gateway arrêté avant /readyz')
      if (await fetch(env.IDLE_OPENCLAW_URL + '/readyz', {signal: AbortSignal.timeout(3000)}).then(r => r.ok).catch(() => false)) { ready = true; break }
      await delay(500)
    }
    assert.ok(ready, 'Gateway prêt sur /readyz')
    const DB = openDB()
    const GATEWAY = openClaw(env)
    const services = {DB, GATEWAY, DESK_CHAT: chatService(env, GATEWAY)}
    const ask = async text => {
      const r = await worker.fetch(new Request('https://local/api/ville/chat', {
        method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'},
        body: JSON.stringify({channel: 'person:jarvis', text}),
      }), services)
      return {status: r.status, body: await r.json()}
    }
    const {status, body} = await ask('Bonjour. En une phrase simple et en français, quelle est ta mission ?')
    assert.equal(status, 200, JSON.stringify(body).slice(0, 500))
    assert.equal(body.ok, true)
    const reply = body.messages.at(-1)
    assert.equal(reply.role, 'assistant')
    assert.ok(String(reply.body || '').trim().length > 12, 'réponse réelle non vide')
    assert.match(String(reply.model || ''), /openclaw\/idle-/)
    assert.ok(DB.prepare('SELECT COUNT(*) n FROM ville_messages WHERE channel=?').bind('person:jarvis').first().n >= 2)
    console.log('OpenClaw réel · ' + model + ' · réponse : ' + String(reply.body).replace(/\s+/g, ' ').slice(0, 220))
  } finally {
    child?.kill()
    if (child && child.exitCode === null) await Promise.race([new Promise(r => child.once('exit', r)), delay(5000)])
    rmSync(root, {recursive: true, force: true})
  }
})
