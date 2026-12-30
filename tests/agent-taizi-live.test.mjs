import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { createGatewayRuntime } from '../scripts/inference.mjs'

// Appels réels au fournisseur direction configuré (DeepSeek par défaut) via la passerelle locale.
// Sans clé dans l'environnement, ce test est ignoré : les autres tests couvrent la boucle sans réseau.
const CLE = String(process.env.DEEPSEEK_API_KEY || '').trim()

const rows = (DB, sql, ...args) => DB.prepare(sql).bind(...args).all().results || []
async function chat(env, text) {
  const r = await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'person:taizi', text }),
  }), env)
  const raw = await r.text()
  let json = null
  try { json = JSON.parse(raw) } catch {}
  return { status: r.status, json, text: raw }
}

test('Taizi · vrais appels fournisseur : question simple, mission routée, redémarrage gateway, deux messages différents', { skip: CLE ? false : 'DEEPSEEK_API_KEY absent de l’environnement', timeout: 240000 }, async () => {
  const DB = openDB(':memory:')
  const rt = createGatewayRuntime({ db: DB, env: { DEEPSEEK_API_KEY: CLE } })
  await rt.refresh('demarrage', 'test-live')
  const env = { DB, GATEWAY: rt.gateway, GATEWAY_CONTROL: rt, DEEPSEEK_API_KEY: CLE }
  assert.equal((await rt.etat()).actif, true, 'la gateway direction doit être active avec la clé réelle')

  // 1) Question simple : réponse courte, sans mémoire parasite ni "conversation simple".
  const simple = await chat(env, 'Quelle heure est-il ?')
  assert.equal(simple.status, 200, simple.text.slice(0, 500))
  assert.equal(simple.json.ok, true, simple.text.slice(0, 500))
  const corpsSimple = String(simple.json.message?.body || '')
  assert.ok(corpsSimple.length >= 8 && corpsSimple.length <= 600, 'réponse simple courte : ' + corpsSimple.slice(0, 200))
  assert.doesNotMatch(corpsSimple, /souvenir oc-|souvenir ville-|comme pour le dis bonjour/i)
  assert.deepEqual(simple.json.message.meta?.tools || [], [])

  // 2) Mission concrète : tâche réelle créée, tracée et routée vers les ministères.
  const mission = await chat(env, 'organise une fête de quartier demain')
  assert.equal(mission.status, 200, mission.text.slice(0, 500))
  assert.equal(mission.json.ok, true, mission.text.slice(0, 500))
  assert.ok(mission.json.tache > 0, 'une tâche réelle est créée : ' + mission.text.slice(0, 300))
  assert.match(String(mission.json.message?.body || ''), /Tâche réelle n°\d+/)
  let trace = []
  for (let i = 0; i < 120; i++) {
    trace = rows(DB, 'SELECT role,action FROM ville_edict_trace WHERE tache=? ORDER BY id', mission.json.tache)
    if (trace.some(x => x.role === 'zhongshu') || trace.some(x => x.role === 'menxia')) break
    await new Promise(r => setTimeout(r, 500))
  }
  assert.ok(trace.some(x => x.role === 'taizi'), 'réception tracée par Taizi')
  assert.ok(trace.some(x => x.role === 'zhongshu') || trace.some(x => x.role === 'menxia'), 'mission réellement routée au circuit des ministères : ' + JSON.stringify(trace.slice(0, 6)))

  // 3) Demande de redémarrage de gateway : outil réellement exécuté et génération incrémentée.
  const generationAvant = (await rt.etat()).generation
  const redem = await chat(env, 'Redémarre ta gateway et remets-toi en route.')
  assert.equal(redem.status, 200, redem.text.slice(0, 500))
  assert.equal(redem.json.ok, true, redem.text.slice(0, 500))
  const outilsRedem = redem.json.message.meta?.tools || []
  const redemarrer = outilsRedem.find(t => t.outil === 'gateway_redemarrer')
  assert.ok(redemarrer && redemarrer.ok === true, 'gateway_redemarrer exécuté : ' + JSON.stringify(outilsRedem.map(t => [t.outil, t.ok])))
  assert.ok((await rt.etat()).generation > generationAvant, 'la génération de la gateway augmente')

  // 4) Deux messages d'affilée différents : textes différents, pas de radotage mémoire.
  const premier = await chat(env, 'Explique en une phrase ce que fait la ville d’Idle City.')
  assert.equal(premier.status, 200, premier.text.slice(0, 500))
  assert.equal(premier.json.ok, true, premier.text.slice(0, 500))
  const second = await chat(env, 'Donne deux idées simples pour animer un quartier ce week-end.')
  assert.equal(second.status, 200, second.text.slice(0, 500))
  assert.equal(second.json.ok, true, second.text.slice(0, 500))
  const t1 = String(premier.json.message?.body || '')
  const t2 = String(second.json.message?.body || '')
  assert.ok(t1.length >= 8 && t2.length >= 8)
  assert.notEqual(t1, t2, 'deux questions différentes ne répètent pas le même texte')
  assert.doesNotMatch(t2, /souvenir oc-|souvenir ville-/i)
})
