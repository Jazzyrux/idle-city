import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'
import { ecranView } from '../src/ecran.js'

function fixture(envExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idle-openclaw-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, ...envExtra }
  const get = async (path, targetEnv = env) => {
    const r = await worker.fetch(new Request('https://local' + path), targetEnv)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const post = async (path, body = {}, targetEnv = env) => {
    const r = await worker.fetch(new Request('https://local' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), targetEnv)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, get, post, cleanup }
}

test('OpenClaw · canaux cœur réels : WebChat conversation, A2A demande/réponse liée, Telegram état réel et envoi test', async () => {
  const f = fixture()
  const oldToken = process.env.TELEGRAM_BOT_TOKEN
  const oldChat = process.env.TELEGRAM_CHAT_ID
  const oldFetch = globalThis.fetch
  try {
    delete process.env.TELEGRAM_BOT_TOKEN
    delete process.env.TELEGRAM_CHAT_ID
    await f.get('/api/ville/droits')
    const oc = globalThis.__villeOpenClawTestHooks
    assert.ok(oc?.villeOpenClawWebChat && oc?.villeOpenClawA2A && oc?.villeOpenClawTelegramTest)

    // WebChat réel sans modèle : réponse construite depuis les faits réels en base.
    const chat = await f.post('/api/ville/openclaw/webchat', { agent: 'bingbu', text: 'Quel est l’état réel de la ville ?' })
    assert.equal(chat.status, 200, JSON.stringify(chat.json).slice(0, 400))
    assert.equal(chat.json.ok, true)
    assert.ok(chat.json.messages.length >= 2, 'échange WebChat réel avec messages utilisateur et agent')
    const userMsg = chat.json.messages.find(m => m.role === 'user')
    const agentMsg = [...chat.json.messages].reverse().find(m => m.role === 'assistant')
    assert.ok(userMsg?.id && agentMsg?.id, 'messages WebChat identifiés en base')
    assert.match(agentMsg.body, /WebChat/)
    assert.ok(agentMsg.body.length > 60, 'réponse WebChat non vide')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_messages WHERE channel=?').bind('person:bingbu').first().n >= 2, true)
    assert.equal(f.DB.prepare('SELECT sender FROM ville_messages WHERE id=?').bind(agentMsg.id).first().sender, 'bingbu')
    const webRow = f.DB.prepare("SELECT * FROM ville_openclaw_canaux WHERE code='webchat'").first()
    assert.equal(webRow.etat, 'branche')
    assert.equal(webRow.dernier_message, agentMsg.id)
    assert.equal(webRow.dernier_agent, 'bingbu')
    assert.ok(chat.json.avant && chat.json.apres && chat.json.apres.dernier_message === agentMsg.id, 'avant/après du canal WebChat')

    // WebChat avec modèle configuré : passe par le vrai chat existant et trace le modèle.
    const envModele = { DB: f.DB, VILLE_MODEL: async ({ personnage, question }) => ({ text: `${personnage.name} répond avec le modèle réel à : ${question}`, model: 'mock-openclaw' }) }
    const chatModele = await f.post('/api/ville/openclaw/webchat', { agent: 'gongbu', text: 'Question avec modèle configuré' }, envModele)
    assert.equal(chatModele.status, 200, JSON.stringify(chatModele.json).slice(0, 400))
    assert.equal(chatModele.json.ok, true)
    const modeleMsg = [...chatModele.json.messages].reverse().find(m => m.role === 'assistant')
    assert.match(modeleMsg.body, /répond avec le modèle réel/)
    assert.equal(modeleMsg.model, 'mock-openclaw')
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE personnage='gongbu' AND kind='modele' AND tool='mock-openclaw'").first().n >= 1)

    // A2A réel : demande, réponse liée, exécution de l'agent appelé.
    const a2a = await f.post('/api/ville/openclaw/a2a', { de: 'bingbu', vers: 'gongbu', question: 'Transmets ton état réel.' })
    assert.equal(a2a.status, 200, JSON.stringify(a2a.json).slice(0, 400))
    assert.equal(a2a.json.ok, true)
    assert.ok(a2a.json.demande?.id && a2a.json.reponse?.id)
    assert.equal(a2a.json.reponse.reponse, a2a.json.demande.id, 'la réponse A2A est liée à la demande')
    assert.equal(a2a.json.reponse.de, 'gongbu')
    assert.equal(a2a.json.reponse.vers, 'bingbu')
    assert.match(a2a.json.reponse.contenu, /répond à/)
    const demandeDb = f.DB.prepare('SELECT * FROM agent_messages WHERE id=?').bind(a2a.json.demande.id).first()
    const reponseDb = f.DB.prepare('SELECT * FROM agent_messages WHERE id=?').bind(a2a.json.reponse.id).first()
    assert.ok(demandeDb && reponseDb && reponseDb.reponse === demandeDb.id)
    assert.ok(a2a.json.execution?.id, 'exécution réelle de l’agent appelé')
    assert.equal(f.DB.prepare('SELECT id FROM ville_executions WHERE id=?').bind(a2a.json.execution.id).first().id, a2a.json.execution.id)
    const a2aRow = f.DB.prepare("SELECT * FROM ville_openclaw_canaux WHERE code='a2a'").first()
    assert.equal(a2aRow.etat, 'branche')
    assert.equal(a2aRow.dernier_message, a2a.json.reponse.id)

    // Telegram sans jeton : état réel débranché + envoi test « — » (null en base).
    const canaux0 = await f.get('/api/ville/openclaw/canaux')
    assert.equal(canaux0.status, 200)
    const tg0 = canaux0.json.canaux.find(c => c.code === 'telegram')
    assert.equal(tg0.etat, 'debranche')
    assert.equal(tg0.jeton_configure, false)
    assert.equal(tg0.dernier_test, null)
    assert.equal(tg0.test_envoi, null)
    const tgSans = await f.post('/api/ville/openclaw/telegram/test', {})
    assert.equal(tgSans.status, 200)
    assert.equal(tgSans.json.ok, true)
    assert.equal(tgSans.json.non_configure, true)
    assert.equal(tgSans.json.envoi, null)
    assert.equal(tgSans.json.test_envoi, null)
    assert.equal(tgSans.json.etat, 'debranche')
    const tgDb0 = f.DB.prepare("SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
    assert.equal(tgDb0.etat, 'debranche')
    assert.equal(tgDb0.dernier_test, null)
    const droits0 = (await f.get('/api/ville/droits')).json
    const prod0 = piecesOverviewHtml(droits0, { items: [], total: 0 })
    assert.match(prod0, /Envoi test : —/)
    assert.match(prod0, new RegExp('data-webchat-message="' + modeleMsg.id + '"'))
    assert.match(prod0, new RegExp('data-a2a-message="' + a2a.json.reponse.id + '"'))
    assert.match(prod0, /WebChat · conversation réelle/)
    assert.match(prod0, /A2A · agent → agent → réponse/)

    // Telegram avec jeton réel : envoi test HTTP réel (fetch contrôlé), état et message id en base.
    const calls = []
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ ok: true, result: { message_id: 4242 } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const envTg = { ...f.env, TELEGRAM_BOT_TOKEN: '123456:JETON-TEST', TELEGRAM_CHAT_ID: '98765' }
    const tgOui = await f.post('/api/ville/openclaw/telegram/test', {}, envTg)
    assert.equal(tgOui.status, 200, JSON.stringify(tgOui.json))
    assert.equal(tgOui.json.ok, true)
    assert.equal(tgOui.json.non_configure, false)
    assert.equal(tgOui.json.envoi, true)
    assert.equal(tgOui.json.test_envoi.ok, true)
    assert.equal(tgOui.json.message_id, 4242)
    assert.equal(tgOui.json.etat, 'branche')
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /api\.telegram\.org\/bot123456:JETON-TEST\/sendMessage/)
    assert.equal(JSON.parse(calls[0].init.body).chat_id, '98765')
    const tgDb1 = f.DB.prepare("SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
    assert.equal(tgDb1.etat, 'branche')
    const dernierTest = JSON.parse(tgDb1.dernier_test)
    assert.equal(dernierTest.envoye, true)
    assert.equal(dernierTest.message_id, 4242)
    const droitsTg = (await f.get('/api/ville/droits', envTg)).json
    const prodTg = piecesOverviewHtml(droitsTg, { items: [], total: 0 })
    assert.match(prodTg, /Envoi test : réussi · message n°4242/)
    assert.ok(droitsTg.openclaw.canaux.find(c => c.code === 'telegram').test_envoi === true)
  } finally {
    globalThis.fetch = oldFetch
    if (oldToken == null) delete process.env.TELEGRAM_BOT_TOKEN
    else process.env.TELEGRAM_BOT_TOKEN = oldToken
    if (oldChat == null) delete process.env.TELEGRAM_CHAT_ID
    else process.env.TELEGRAM_CHAT_ID = oldChat
    f.cleanup()
  }
})

test('OpenClaw · moteur multi-outils, sessions isolées, file et réessai, mémoire active avec provenance', async () => {
  const f = fixture()
  try {
    await f.get('/api/ville/droits')
    const oc = globalThis.__villeOpenClawTestHooks
    assert.ok(oc?.villeOpenClawMoteur && oc?.villeOpenClawReprendreFile && oc?.villeOpenClawMemoireVue)

    // Moteur : exécution réelle qui enchaîne plusieurs outils, chaque étape avec durée et coût.
    const exec = await f.post('/api/ville/openclaw/executer', { agent: 'bingbu', question: 'Chaîne API réelle', outils: ['observations', 'documents', 'connecteurs'], memoire: false })
    assert.equal(exec.status, 200, JSON.stringify(exec.json).slice(0, 500))
    assert.equal(exec.json.ok, true)
    assert.equal(exec.json.etapes.length, 3)
    assert.deepEqual(exec.json.etapes.map(e => e.outil), ['observations', 'documents', 'connecteurs'])
    const sessionId = exec.json.session
    assert.ok(sessionId)
    for (const step of exec.json.etapes) {
      assert.ok(step.execution_id, 'chaque étape porte une exécution réelle')
      assert.equal(typeof step.ms, 'number')
      assert.equal(typeof step.cout, 'number')
      assert.ok(step.cout >= 0)
      const row = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(step.execution_id).first()
      assert.ok(row && row.kind === 'outil' && row.tool === step.outil && row.ok === 1)
      assert.equal(typeof row.ms, 'number')
      assert.equal(row.cout, step.cout)
      const etape = f.DB.prepare('SELECT * FROM ville_openclaw_etapes WHERE id=?').bind(step.id).first()
      assert.ok(etape && etape.session === sessionId && etape.execution_id === step.execution_id && etape.ms === step.ms && etape.cout === step.cout)
    }
    assert.equal(exec.json.cout, 3, 'coût total mesuré des trois outils')
    assert.ok(exec.json.ms >= 0)
    const sessDb = f.DB.prepare('SELECT * FROM ville_openclaw_sessions WHERE id=?').bind(sessionId).first()
    assert.ok(sessDb && sessDb.statut === 'termine' && sessDb.agent === 'bingbu')
    const contexteDb = JSON.parse(sessDb.contexte)
    assert.equal(contexteDb.session, sessionId)
    assert.equal(contexteDb.etapes.length, 3)
    const presenceDb = f.DB.prepare("SELECT * FROM ville_openclaw_presence WHERE agent='bingbu'").first()
    assert.equal(presenceDb.session, sessionId)
    assert.equal(presenceDb.statut, 'actif')
    assert.ok(presenceDb.at > 0)

    const droits1 = (await f.get('/api/ville/droits')).json
    const prod1 = piecesOverviewHtml(droits1, { items: [], total: 0 })
    assert.match(prod1, new RegExp('data-openclaw-session="' + sessionId + '"'))
    assert.match(prod1, new RegExp('data-openclaw-step="' + exec.json.etapes[0].id + '"'))
    assert.match(prod1, /Moteur d’agent · outils enchaînés/)
    assert.match(prod1, new RegExp(exec.json.etapes[0].ms + ' ms'))
    assert.match(prod1, /exécution n°/)

    // Sessions isolées : deux exécutions simultanées du même agent ne partagent pas leur contexte.
    const outils2 = ['observations', 'documents']
    const marqueA = 'ISO-A-' + Date.now()
    const marqueB = 'ISO-B-' + Date.now()
    const [isoA, isoB] = await Promise.all([
      oc.villeOpenClawMoteur(f.DB, f.env, { agent: 'gongbu', question: 'Question ' + marqueA, outils: outils2, memoire: false, canal: 'isolation' }),
      oc.villeOpenClawMoteur(f.DB, f.env, { agent: 'gongbu', question: 'Question ' + marqueB, outils: outils2, memoire: false, canal: 'isolation' }),
    ])
    assert.equal(isoA.ok, true)
    assert.equal(isoB.ok, true)
    assert.ok(isoA.session && isoB.session && isoA.session !== isoB.session, 'deux sessions distinctes')
    assert.equal(isoA.etapes.length, 2)
    assert.equal(isoB.etapes.length, 2)
    assert.ok(isoA.etapes.every(e => e.session === isoA.session))
    assert.ok(isoB.etapes.every(e => e.session === isoB.session))
    const ctxA = JSON.parse(f.DB.prepare('SELECT contexte FROM ville_openclaw_sessions WHERE id=?').bind(isoA.session).first().contexte)
    const ctxB = JSON.parse(f.DB.prepare('SELECT contexte FROM ville_openclaw_sessions WHERE id=?').bind(isoB.session).first().contexte)
    assert.ok(ctxA.question.includes(marqueA) && !ctxA.question.includes(marqueB))
    assert.ok(ctxB.question.includes(marqueB) && !ctxB.question.includes(marqueA))
    assert.ok(!JSON.stringify(ctxA).includes(marqueB) && !JSON.stringify(ctxB).includes(marqueA), 'aucune fuite de contexte entre sessions')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_etapes WHERE session=?').bind(isoA.session).first().n, 2)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_etapes WHERE session=?').bind(isoB.session).first().n, 2)

    // File d'attente et réessai : l'échec repart proprement, la première tentative reste en base.
    const enq = await oc.villeOpenClawMettreEnFile(f.DB, { agent: 'bingbu', outils: ['outil_inconnu'], question: 'Essai file échoué puis repris' })
    assert.equal(enq.ok, true)
    const fail = await oc.villeOpenClawTraiterFile(f.DB, f.env, enq.file.id)
    assert.equal(fail.ok, false)
    assert.ok(fail.execution_id, 'exécution en échec enregistrée')
    const firstSnap = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(fail.execution_id).first()
    assert.equal(firstSnap.ok, 0)
    const failedFile = f.DB.prepare('SELECT * FROM ville_openclaw_file WHERE id=?').bind(enq.file.id).first()
    assert.equal(failedFile.statut, 'echec')
    assert.equal(failedFile.premiere_execution_id, fail.execution_id)
    assert.ok(failedFile.premiere_erreur)
    const retry = await oc.villeOpenClawReprendreFile(f.DB, f.env, { id: enq.file.id, outils: ['observations', 'documents'] })
    assert.equal(retry.ok, true, JSON.stringify(retry).slice(0, 300))
    const firstAfter = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(fail.execution_id).first()
    assert.deepEqual(firstAfter, firstSnap, 'la trace de la première tentative est strictement conservée')
    const retryRow = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(retry.execution_id).first()
    assert.ok(retryRow && retryRow.ok === 1 && retryRow.tentative === 2 && retryRow.retry_de === fail.execution_id)
    assert.notEqual(retry.execution_id, fail.execution_id)
    const doneFile = f.DB.prepare('SELECT * FROM ville_openclaw_file WHERE id=?').bind(enq.file.id).first()
    assert.equal(doneFile.statut, 'termine')
    assert.equal(doneFile.tentative, 2)
    assert.equal(doneFile.premiere_execution_id, fail.execution_id)
    assert.equal(doneFile.execution_id, retry.execution_id)
    assert.ok(doneFile.premiere_erreur)
    // Même logique par l'API (élément mis en file puis exécuté).
    const fileApi = await f.post('/api/ville/openclaw/file', { agent: 'bingbu', question: 'File API réelle', outils: 'observations,documents' })
    assert.equal(fileApi.status, 200, JSON.stringify(fileApi.json).slice(0, 300))
    assert.equal(fileApi.json.ok, true)
    assert.equal(fileApi.json.file.statut, 'termine')
    assert.equal(fileApi.json.file.tentative, 1)
    const droitsFile = (await f.get('/api/ville/droits')).json
    const prodFile = piecesOverviewHtml(droitsFile, { items: [], total: 0 })
    assert.match(prodFile, /File d’attente et réessai/)
    assert.match(prodFile, new RegExp('data-openclaw-file="' + enq.file.id + '"'))
    assert.match(prodFile, new RegExp('Première trace : exécution n°' + fail.execution_id))
    assert.match(prodFile, /dernière exécution n°\d+/)

    // Mémoire active : dans la même session, le souvenir d'une exécution est relu au tour suivant avec sa provenance.
    const marqueMemo = 'SOUVENIR-OC-' + Date.now()
    const sessionMemo = 'memoire-libu-' + Date.now()
    const tour1 = await oc.villeOpenClawMoteur(f.DB, f.env, { agent: 'libu', question: `Retiens ${marqueMemo} pour le tour suivant.`, outils: ['observations'], memoire: true, canal: 'memoire', session: sessionMemo })
    assert.equal(tour1.ok, true)
    assert.ok(tour1.memoire_ecrite?.id, 'souvenir écrit en base')
    assert.match(tour1.memoire_ecrite.provenance, new RegExp('session:' + tour1.session))
    const tour2 = await oc.villeOpenClawMoteur(f.DB, f.env, { agent: 'libu', question: 'Rappelle le souvenir du tour précédent.', outils: ['documents'], memoire: true, canal: 'memoire', session: sessionMemo })
    assert.equal(tour2.ok, true)
    const relu = tour2.memoire_lue.find(m => m.id === tour1.memoire_ecrite.id)
    assert.ok(relu, 'souvenir relu au tour suivant')
    assert.equal(relu.provenance, tour1.memoire_ecrite.provenance)
    assert.match(relu.provenance, /session:/)
    assert.ok(relu.contenu.includes(marqueMemo))
    const recherche = await oc.villeOpenClawMemoireVue(f.DB, { agent: 'libu', q: marqueMemo })
    assert.ok(recherche.memoire.some(m => m.id === tour1.memoire_ecrite.id && m.provenance === tour1.memoire_ecrite.provenance), 'recherche mémoire avec provenance')
    const droitsMemo = (await f.get('/api/ville/droits')).json
    const prodMemo = piecesOverviewHtml(droitsMemo, { items: [], total: 0 })
    assert.match(prodMemo, /Mémoire active · provenance/)
    assert.match(prodMemo, new RegExp('data-openclaw-memoire="' + tour1.memoire_ecrite.id + '"'))
    assert.match(prodMemo, new RegExp('provenance session:' + tour1.session))
    assert.match(prodMemo, /Présence des agents/)

    // Compaction, élagage, pilotage et bascule de modèle : effets réels en base.
    const sessionC = 'test-compaction-' + Date.now()
    const runC = await oc.villeOpenClawMoteur(f.DB, f.env, { agent: 'bingbu', question: 'Session compaction', outils: ['observations', 'documents', 'connecteurs', 'istat'], memoire: false, session: sessionC })
    assert.equal(runC.ok, true)
    const compact = await oc.villeOpenClawCompacter(f.DB, { session: sessionC, garder: 2 })
    assert.equal(compact.ok, true)
    assert.ok(compact.compaction?.id && compact.compaction.nb_etapes === 2)
    const elague = await oc.villeOpenClawElaguer(f.DB, { session: sessionC, max: 2 })
    assert.equal(elague.ok, true)
    assert.equal(elague.etapes_avant, 4)
    assert.equal(elague.etapes_apres, 2)
    assert.equal(elague.archives.length, 2)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_elagues WHERE session=?').bind(sessionC).first().n, 2)
    const pause = await oc.villeOpenClawPiloter(f.DB, { cle: 'moteur', valeur: 'pause' })
    assert.equal(pause.ok, true)
    assert.equal(pause.apres.valeur, 'pause')
    const actif = await oc.villeOpenClawPiloter(f.DB, { cle: 'moteur', valeur: 'actif' })
    assert.equal(actif.ok, true)
    assert.equal(actif.apres.valeur, 'actif')
    const bascule = await oc.villeOpenClawBasculerModele(f.DB, { agent: 'bingbu', modele: 'modele-bascule-test' })
    assert.equal(bascule.ok, true)
    assert.equal(bascule.modele_avant, 'auto')
    assert.equal(bascule.modele_apres, 'modele-bascule-test')
    assert.equal(f.DB.prepare("SELECT model FROM ville_personnages WHERE id='bingbu'").first().model, 'modele-bascule-test')
    await oc.villeOpenClawBasculerModele(f.DB, { agent: 'bingbu', modele: 'auto' })
  } finally { f.cleanup() }
})

test('Cahier · preuve sans résultat refusée et rouverte, tâche sans effet réel non exécutable, résultat lisible à l’écran', async () => {
  const f = fixture()
  try {
    await f.get('/api/ville/droits')
    const hooks = globalThis.__villeBacklogTestHooks
    const list = await hooks.villeBacklogActionnables(f.DB)
    assert.ok(list.length > 0)
    const task = list[0]
    const r1 = await hooks.villeBacklogExecuterTache(f.DB, f.env, task, { at: Date.now() })
    assert.equal(r1.ok, true, r1.motif)
    const proof1 = JSON.parse(readFileSync(join(f.dir, 'outbox', r1.outbox.fichier), 'utf8'))
    assert.ok(proof1.resultat?.phrase && proof1.ligne_ecran === proof1.resultat.phrase)
    assert.ok(proof1.resultat.lignes.length > 0 && proof1.resultat.chiffres && proof1.resultat.objet?.id != null)
    assert.notDeepEqual(proof1.resultat.avant, proof1.resultat.apres)
    // Ancienne preuve sans résultat : elle est rouverte à la resynchronisation du cahier.
    const vieillePreuve = JSON.stringify({ tache: task.id, verif: task.verif, outbox: { id: r1.outbox.id }, execution: r1.execution.id, checks: { pieces: 20 } })
    f.DB.prepare('UPDATE ville_backlog SET preuve=? WHERE id=?').bind(vieillePreuve, task.id).run()
    f.DB.prepare("DELETE FROM ville_droits_etat WHERE cle='backlog_meta'").run()
    const rows = await hooks.villeBacklogRows(f.DB)
    const reopened = rows.find(r => r.id === task.id)
    assert.equal(reopened.etat, 'ouverte')
    assert.equal(reopened.preuve, null)
    assert.match(reopened.raison, /Preuve sans résultat réel/)
    const again = await hooks.villeBacklogExecuterTache(f.DB, f.env, reopened, { at: Date.now() })
    assert.equal(again.ok, true, again.motif)
    const proof2 = JSON.parse(readFileSync(join(f.dir, 'outbox', again.outbox.fichier), 'utf8'))
    assert.ok(proof2.resultat?.phrase && proof2.ligne_ecran === proof2.resultat.phrase)
    // Une tâche sans effet réel n'est pas exécutable : refus explicite, elle reste ouverte avec sa raison.
    const nowTest = Date.now()
    f.DB.prepare("INSERT INTO ville_backlog(id,parent,kind,rang,lot,label,bureau,agent,tache,etat,executable,verif,created,updated,raison) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind('cahier:test:sans-verif', 'cahier:lot:3', 'tache', 1, 3, 'Tâche de test sans vérificateur réel', 'bases', 'bingbu', null, 'ouverte', 0, null, nowTest, nowTest, 'Aucun vérificateur réel branché pour cette tâche de test : elle reste ouverte et ne se ferme pas.').run()
    const nonExecRow = f.DB.prepare("SELECT * FROM ville_backlog WHERE id='cahier:test:sans-verif'").first()
    assert.ok(nonExecRow && nonExecRow.raison && nonExecRow.raison.length > 10)
    const refus = await hooks.villeBacklogExecuterTache(f.DB, f.env, nonExecRow, { at: Date.now() })
    assert.equal(refus.ok, false)
    assert.match(refus.motif, /non exécutable/i)
    const still = f.DB.prepare('SELECT etat,raison,preuve FROM ville_backlog WHERE id=?').bind(nonExecRow.id).first()
    assert.equal(still.etat, 'ouverte')
    assert.ok(still.raison && still.preuve == null)
    // Écran Objectifs : la ligne lisible du résultat et l’objet produit sont affichés.
    const hier = (await f.get('/api/ville/edict/hierarchie')).json
    const work = hier.tasks.find(t => t.kind === 'tache' && t.etat === 'terminee' && t.mesure?.ligne_ecran)
    assert.ok(work)
    assert.equal(work.mesure.ligne_ecran, work.mesure.resultat.phrase)
    assert.ok(work.mesure.resultat.objet.id != null)
    const html = ecranView('objectifs', { hierarchie: hier, goal: null, taches: { taches: [] }, roadmap: null, production: null })
    assert.match(html, /Résultat mesuré :/)
    assert.match(html, new RegExp('data-resultat-tache="' + work.tache + '"'))
    assert.match(html, /Objet produit :/)
    assert.match(html, /Ouvrir la preuve OUTBOX/)
    assert.doesNotMatch(html, /réalisation manuelle/i)
  } finally { f.cleanup() }
})
