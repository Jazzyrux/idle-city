import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

function gatewayRoutine(appels) {
  return async (profile, messages, options = {}) => {
    appels.push({ profile, messages, options })
    const outils = messages.filter(m => m.role === 'tool')
    if (!outils.length) return reponse({ content: '', tool_calls: [appel('r1', 'executer_commande', { commande: 'echo reflet-ok' })] })
    const sortie = String(outils.at(-1).content || '')
    return reponse({ content: 'Réveil fait : ' + sortie.split('\n')[0].slice(0, 80) })
  }
}

function fixture(extra = {}) {
  const DB = openDB(':memory:')
  const appels = []
  const env = { DB, GATEWAY: gatewayRoutine(appels), ...extra }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const postJson = async (path, body) => {
    const r = await request(path, body)
    return { status: r.status, json: await r.json() }
  }
  return { DB, env, appels, request, getJson, postJson }
}

test('Routines OpenClaw · une demande tapée dans le chat crée une routine quotidienne, la liste, la met en pause et la supprime', async () => {
  const f = fixture()
  const creation = await f.postJson('/chat', { channel: 'person:taizi', text: 'Tous les matins à 8 h, résume-moi les dernières actus.' })
  assert.equal(creation.status, 200, JSON.stringify(creation.json).slice(0, 300))
  assert.equal(creation.json.ok, true)
  const msg = creation.json.message
  assert.equal(msg.kind, 'routine')
  assert.match(msg.body, /Routine n°\d+ créée pour Taizi/)
  assert.match(msg.body, /tous les jours à 08:00 \(UTC\+11\)/)
  assert.match(msg.body, /résume-moi les dernières actus/)
  const row = f.DB.prepare('SELECT * FROM ville_openclaw_routines').first()
  assert.equal(row.agent, 'taizi')
  assert.equal(row.genre, 'quotidien')
  assert.equal(row.heure, '08:00')
  assert.equal(row.statut, 'active')
  assert.equal(row.tz, 'UTC+11')
  const prochaine = new Date(row.prochain_at + 11 * 3600 * 1000)
  assert.equal(prochaine.getUTCHours(), 8, 'prochain réveil à 8 h UTC+11')
  assert.equal(prochaine.getUTCMinutes(), 0)
  assert.ok(row.prochain_at > Date.now())
  assert.equal(msg.meta.routine.id, row.id)

  const liste = await f.postJson('/chat', { channel: 'person:taizi', text: 'Mes routines' })
  assert.equal(liste.status, 200)
  assert.match(liste.json.message.body, new RegExp('n°' + row.id + ' · active'))
  assert.match(liste.json.message.body, /08:00/)

  // Une demande ordinaire ne déclenche aucune routine.
  const ordinaire = await f.postJson('/chat', { channel: 'person:taizi', text: 'Explique-moi les jours fériés italiens.' })
  assert.equal(ordinaire.status, 200)
  assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_routines').first().n, 1)

  const pause = await f.postJson('/chat', { channel: 'person:taizi', text: `Pause la routine ${row.id}` })
  assert.match(pause.json.message.body, new RegExp('Routine n°' + row.id + ' mise en pause'))
  assert.equal(f.DB.prepare('SELECT statut FROM ville_openclaw_routines WHERE id=?').bind(row.id).first().statut, 'pause')

  const reprise = await f.postJson('/chat', { channel: 'person:taizi', text: `Reprends la routine ${row.id}` })
  assert.match(reprise.json.message.body, /reprise/)
  assert.equal(f.DB.prepare('SELECT statut FROM ville_openclaw_routines WHERE id=?').bind(row.id).first().statut, 'active')

  const suppr = await f.postJson('/chat', { channel: 'person:taizi', text: `Supprime la routine ${row.id}` })
  assert.match(suppr.json.message.body, new RegExp('Routine n°' + row.id + ' supprimée'))
  assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_routines').first().n, 0)

  const absente = await f.postJson('/chat', { channel: 'person:taizi', text: `Pause la routine ${row.id}` })
  assert.match(absente.json.message.body, /introuvable/)
})

test('Routines OpenClaw · une routine due se déclenche seule, exécute la vraie boucle d’outils et laisse sa trace datée en base et dans le fil', async () => {
  const f = fixture()
  const creation = await f.postJson('/chat', { channel: 'person:taizi', text: 'Toutes les 1 minutes, vérifie l’état du dossier.' })
  assert.equal(creation.status, 200)
  const row = f.DB.prepare('SELECT * FROM ville_openclaw_routines').first()
  assert.equal(row.genre, 'intervalle')
  assert.equal(row.every_minutes, 1)
  assert.ok(row.prochain_at > Date.now() + 30000, 'premier réveil après une minute')
  assert.equal(f.appels.length, 0, 'la création n’appelle pas le modèle')

  // Avant l'échéance : rien ne tourne.
  const tropTot = await f.postJson('/openclaw/routines/tick', { at: row.prochain_at - 1000 })
  assert.equal(tropTot.status, 200)
  assert.equal(tropTot.json.dues, 0)

  // À l'échéance : le réveil tourne seul (tick serveur), outils réels exécutés.
  const echeance = row.prochain_at
  const tick = await f.postJson('/openclaw/routines/tick', { at: echeance })
  assert.equal(tick.status, 200, JSON.stringify(tick.json).slice(0, 300))
  assert.equal(tick.json.dues, 1)
  assert.equal(tick.json.executes.length, 1)
  const ex = tick.json.executes[0]
  assert.equal(ex.ok, true, JSON.stringify(ex).slice(0, 300))
  assert.ok(ex.run_id && ex.session && ex.session.startsWith('routine-' + row.id + '-'))
  assert.equal(ex.outils, 1)
  assert.ok(f.appels.length >= 2, 'le modèle a été appelé pour choisir l’outil puis répondre')
  assert.ok(f.appels[0].options.tools.some(t => t.function.name === 'executer_commande'))

  const run = f.DB.prepare('SELECT * FROM ville_openclaw_routines_runs WHERE id=?').bind(ex.run_id).first()
  assert.equal(run.routine_id, row.id)
  assert.equal(run.agent, 'taizi')
  assert.equal(run.declencheur, 'planifie')
  assert.equal(run.ok, 1)
  assert.ok(run.debut >= Date.now() - 10000 && run.fin >= run.debut && run.ms >= 0)
  assert.ok(run.cout > 0, 'coût réel cumulé (outil + modèle)')
  const outils = JSON.parse(run.outils)
  assert.equal(outils[0].outil, 'executer_commande')
  assert.equal(outils[0].ok, true)
  assert.match(outils[0].resume, /code 0 · reflet-ok/)
  assert.match(run.texte, /Réveil fait : reflet-ok/)

  // Étape réelle dans le journal OpenClaw + exécution réelle.
  const etape = f.DB.prepare("SELECT * FROM ville_openclaw_etapes WHERE session=?").bind(ex.session).first()
  assert.ok(etape && etape.outil === 'executer_commande' && etape.ok === 1 && etape.execution_id)
  const execution = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(etape.execution_id).first()
  assert.equal(execution.kind, 'outil')
  assert.equal(execution.ok, 1)

  // Routine mise à jour : prochain réveil une minute plus tard, compteurs réels.
  const apres = f.DB.prepare('SELECT * FROM ville_openclaw_routines WHERE id=?').bind(row.id).first()
  assert.equal(apres.nb_executions, 1)
  assert.equal(apres.dernier_statut, 'ok')
  assert.ok(apres.cout_total > 0)
  assert.equal(apres.prochain_at, Math.max(run.fin, echeance) + 60000)

  // Trace visible dans le fil de l'agent : message daté, badge routine, outils appelés.
  const detail = await f.getJson('/personnages?id=taizi')
  const trace = detail.messages.filter(m => m.kind === 'routine').at(-1)
  assert.ok(trace, 'message de réveil dans le fil')
  assert.match(trace.body, new RegExp('Réveil routine n°' + row.id))
  assert.match(trace.body, /Réveil fait : reflet-ok/)
  assert.equal(trace.meta.routine.declencheur, 'planifie')
  assert.equal(trace.meta.routine.debut, run.debut)
  assert.equal(trace.meta.routine.fin, run.fin)
  assert.equal(trace.meta.routine.cout, run.cout)
  assert.equal(trace.meta.tools[0].outil, 'executer_commande')
  assert.equal(trace.meta.tools[0].ok, true)
  assert.match(trace.meta.tools[0].resume, /reflet-ok/)
  assert.ok(detail.routines.some(r => r.id === row.id && r.nb_executions === 1))

  // L'API et l'écran exposent la routine et sa trace.
  const api = await f.getJson('/openclaw/routines')
  assert.equal(api.total, 1)
  assert.equal(api.runs[0].id, ex.run_id)
  const taches = await f.getJson('/taches')
  assert.equal(taches.routines.length, 1)
  const vue = await f.getJson('/openclaw')
  assert.equal(vue.counts.routines, 1)
  assert.equal(vue.counts.routines_runs, 1)
  const ecran = await (await worker.fetch(new Request('https://local/src/ville.js'), f.env)).text()
  assert.match(ecran, /Routines planifiées/)
  assert.match(ecran, /data-routine-act/)
  assert.match(ecran, /data-routine-id/)
})

test('Routines OpenClaw · heartbeat : premier battement immédiat, puis cadence, pause et reprise par l’API', async () => {
  const f = fixture()
  const creation = await f.postJson('/chat', { channel: 'person:gongbu', text: 'Heartbeat toutes les 5 minutes : regarde s’il y a quelque chose à faire' })
  assert.equal(creation.status, 200)
  const row = f.DB.prepare('SELECT * FROM ville_openclaw_routines').first()
  assert.equal(row.agent, 'gongbu')
  assert.equal(row.genre, 'heartbeat')
  assert.equal(row.every_minutes, 5)
  assert.ok(row.prochain_at <= Date.now() + 50, 'premier battement immédiat')

  const tick1 = await f.postJson('/openclaw/routines/tick', { at: Date.now() })
  assert.equal(tick1.json.dues, 1)
  assert.equal(tick1.json.executes[0].ok, true)
  const apres1 = f.DB.prepare('SELECT * FROM ville_openclaw_routines WHERE id=?').bind(row.id).first()
  const run1 = f.DB.prepare('SELECT * FROM ville_openclaw_routines_runs ORDER BY id DESC LIMIT 1').first()
  assert.equal(apres1.nb_executions, 1)
  assert.equal(apres1.statut, 'active')
  assert.equal(apres1.prochain_at, Math.max(run1.fin, run1.debut) + 300000)
  const promptEnvoye = f.appels[0].messages[0].content
  assert.match(promptEnvoye, /Battement de cœur \(routine n°1/)
  assert.match(promptEnvoye, /ce qu’il y a réellement à faire/)

  const tropTot = await f.postJson('/openclaw/routines/tick', { at: Date.now() + 1000 })
  assert.equal(tropTot.json.dues, 0, 'pas de second battement avant la cadence')

  const pause = await f.postJson('/openclaw/routines', { action: 'pause', id: row.id })
  assert.equal(pause.status, 200)
  assert.equal(pause.json.routine.statut, 'pause')
  const enPause = await f.postJson('/openclaw/routines/tick', { at: apres1.prochain_at + 1000 })
  assert.equal(enPause.json.dues, 0, 'une routine en pause ne se déclenche pas')

  const reprise = await f.postJson('/openclaw/routines', { action: 'reprendre', id: row.id })
  assert.equal(reprise.json.routine.statut, 'active')
  assert.ok(reprise.json.routine.prochain_at <= Date.now() + 50)

  const creationApi = await f.postJson('/openclaw/routines', { action: 'creer', agent: 'taizi', genre: 'intervalle', every_minutes: 15, prompt: 'Relis les notices.' })
  assert.equal(creationApi.status, 200)
  assert.equal(creationApi.json.routine.agent, 'taizi')
  const listeApi = await f.getJson('/openclaw/routines')
  assert.equal(listeApi.total, 2)
  const lancer = await f.postJson('/openclaw/routines', { action: 'lancer', id: creationApi.json.routine.id })
  assert.equal(lancer.status, 200, JSON.stringify(lancer.json).slice(0, 300))
  assert.equal(lancer.json.ok, true)
  assert.equal(lancer.json.declencheur, 'api')
  assert.equal(lancer.json.outils.length, 1)
  const suppr = await f.postJson('/openclaw/routines', { action: 'supprimer', id: creationApi.json.routine.id })
  assert.equal(suppr.status, 200)
  assert.equal((await f.getJson('/openclaw/routines')).total, 1)
})

test('Routines OpenClaw · analyse des demandes et prochaine heure UTC+11', () => {
  const hooks = globalThis.__villeRoutinesTestHooks
  const parse = hooks.villeRoutineDepuisTexte
  assert.deepEqual(parse('Tous les matins à 8 h, résume-moi les dernières actus'), { action: 'creer', genre: 'quotidien', every_minutes: null, heure: '08:00', prompt: 'résume-moi les dernières actus', titre: 'résume-moi les dernières actus' })
  const soir = parse('Chaque soir à 20h30, envoie le bilan')
  assert.equal(soir.genre, 'quotidien')
  assert.equal(soir.heure, '20:30')
  assert.equal(soir.prompt, 'envoie le bilan')
  const intervalle = parse('Toutes les 2 heures, vérifie le registre')
  assert.equal(intervalle.genre, 'intervalle')
  assert.equal(intervalle.every_minutes, 120)
  const hb = parse('Heartbeat : regarde sil y a du travail')
  assert.equal(hb.genre, 'heartbeat')
  assert.equal(hb.every_minutes, 5)
  assert.equal(parse('fais-moi un résumé du dossier'), null)
  assert.equal(parse('Explique-moi les jours fériés'), null)
  assert.deepEqual(parse('/routine liste'), { action: 'liste' })
  assert.deepEqual(parse('pause la routine 12'), { action: 'pause', id: 12 })
  assert.deepEqual(parse('supprime la routine 4'), { action: 'supprimer', id: 4 })
  assert.deepEqual(parse('lance la routine 7'), { action: 'lancer', id: 7 })
  // 8 h UTC+11 = 21 h UTC la veille.
  const now = Date.UTC(2026, 11, 29, 12, 0, 0) // 23 h UTC+11
  const suivante = hooks.villeRoutineHeureSuivante('08:00', now)
  assert.equal(new Date(suivante + 11 * 3600 * 1000).toISOString().slice(0, 16), '2026-12-30T08:00')
})
