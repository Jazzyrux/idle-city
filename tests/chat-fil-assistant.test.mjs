import test from 'node:test'
import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const REAL_MODEL = 'atlas/deepseek-v4.1-flash:free'

function fixture() {
  const DB = openDB()
  const appels = []
  const GATEWAY = async (profile, messages, options = {}) => {
    const prompt = String(messages?.[0]?.content || '')
    appels.push({profile, options, prompt})
    return Response.json({
      model: REAL_MODEL,
      choices: [{message: {role: 'assistant', content: `Réponse réelle du modèle pour le profil ${profile}.`}}],
    })
  }
  const env = {DB, GATEWAY}
  const call = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body
    ? {method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'}, body: JSON.stringify(body)}
    : {}), env)
  const json = async path => {
    const r = await call(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  return {DB, env, appels, call, json}
}

test('Chat · chaque agent répond par le modèle et sa réponse est une ligne assistant kind=chat avec le modèle réel', async () => {
  const f = fixture()
  const list = await f.json('/personnages')
  const ids = ['taizi', 'gongbu', 'zhongshu', 'libu', 'libu_hr', 'xingbu', 'bingbu', 'hubu', 'nova']
  const profiles = new Set()
  for (const id of ids) {
    const ch = list.personnages.find(p => p.id === id)
    assert.ok(ch, 'agent présent : ' + id)
    const text = `Bonjour ${ch.name}, donne-moi ton état réel.`
    const r = await f.call('/chat', {channel: 'person:' + id, text})
    assert.equal(r.status, 200, id + ' → ' + r.status)
    const body = await r.json()
    assert.equal(body.ok, true)
    const msg = body.message
    assert.equal(msg.role, 'assistant')
    assert.equal(msg.kind, 'chat')
    assert.equal(msg.channel, 'person:' + id)
    assert.equal(msg.personnage, id)
    assert.equal(msg.sender, id)
    assert.equal(msg.model, REAL_MODEL, 'le modèle réel est tracé dans model')
    assert.match(msg.body, new RegExp('Réponse réelle du modèle pour le profil ' + (ch.profile ?? 0)))
    const row = f.DB.prepare("SELECT channel,personnage,sender,role,kind,model,body FROM ville_messages WHERE channel=? AND role='assistant' AND kind='chat' ORDER BY id DESC LIMIT 1").bind('person:' + id).first()
    assert.ok(row, 'ligne assistant kind=chat écrite dans ville_messages')
    assert.equal(row.model, REAL_MODEL)
    assert.equal(row.body, msg.body)
    const appel = f.appels.at(-1)
    assert.equal(appel.profile, ch.profile ?? 0, 'profil OpenClaw propre à l’agent')
    assert.equal(appel.options.session, 'ville-' + id, 'session isolée par agent')
    assert.match(appel.prompt, new RegExp('Message du propriétaire : ' + text.slice(0, 20)))
    profiles.add(appel.profile)
  }
  assert.equal(profiles.size, ids.length, 'un profil distinct par agent')
  const allProfiles = list.personnages.map(p => p.profile ?? 0)
  assert.equal(new Set(allProfiles).size, allProfiles.length, 'aucun profil partagé entre personnages')
  const detail = await f.json('/personnages?id=taizi')
  assert.ok(detail.messages.some(m => m.role === 'assistant' && m.kind === 'chat' && m.model === REAL_MODEL))
})

test('Chat · les anciens cycles sont absents du fil, les vrais échanges restent', async () => {
  const f = fixture()
  const at = Date.now()
  f.DB.prepare('INSERT INTO ville_messages(channel,personnage,sender,role,body,kind,model,at,meta) VALUES(?,?,?,?,?,?,?,?,?)')
    .bind('person:taizi', 'taizi', 'taizi', 'assistant', 'Taizi · cycle autonome (test) : Travail réel repris.', 'cycle', null, at - 1000, null).run()
  await (await f.call('/chat', {channel: 'person:taizi', text: 'Question réelle après un cycle.'})).json()
  const detail = await f.json('/personnages?id=taizi')
  assert.ok(detail.messages.every(m => m.kind !== 'cycle'), 'aucun cycle dans le fil')
  assert.ok(detail.messages.some(m => m.role === 'user' && m.body === 'Question réelle après un cycle.'))
  assert.ok(detail.messages.some(m => m.role === 'assistant' && m.kind === 'chat' && m.model === REAL_MODEL))
  const canal = await f.json('/messages?channel=place:conseil')
  assert.ok(canal.messages.every(m => m.kind !== 'cycle'))
})

test('Chat · un échec du modèle écrit une erreur lisible dans le fil et la renvoie', async () => {
  const DB = openDB()
  const env = {DB, GATEWAY: async () => Response.json({error: {message: 'quota du fournisseur atteint'}}, {status: 502})}
  const r = await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'},
    body: JSON.stringify({channel: 'person:gongbu', text: 'Tu es disponible ?'}),
  }), env)
  assert.equal(r.status, 503)
  const body = await r.json()
  assert.equal(body.ok, false)
  assert.match(body.error, /quota du fournisseur atteint/)
  const last = body.messages.at(-1)
  assert.equal(last.role, 'assistant')
  assert.equal(last.kind, 'erreur')
  assert.match(last.body, /Réponse impossible/)
  assert.match(last.body, /quota du fournisseur atteint/)
  const row = DB.prepare("SELECT role,kind,body FROM ville_messages WHERE channel='person:gongbu' AND role='assistant' ORDER BY id DESC LIMIT 1").first()
  assert.equal(row.kind, 'erreur')
  assert.match(row.body, /Réponse impossible/)
})

test('Edict · les rôles passent par leur profil et leur session OpenClaw, modèle réel tracé', async () => {
  const DB = openDB()
  const appels = []
  const env = {DB, GATEWAY: async (profile, messages, options = {}) => {
    const prompt = String(messages?.[0]?.content || '')
    const role = (/Tu es ([^,]+),/.exec(prompt) || [])[1] || 'inconnu'
    appels.push({role, profile, session: options.session, prompt})
    let content = 'L’agent a exécuté sa tâche réelle.'
    if (role === 'Zhongshu') content = JSON.stringify({taches: [
      {role: 'hubu', titre: 'Lire ISTAT', consigne: 'Pharmacies ISTAT de la région 18'},
      {role: 'bingbu', titre: 'Vérifier', consigne: 'Vérifie les pharmacies ISTAT de la région 18'},
    ]})
    else if (role === 'Menxia') content = JSON.stringify({approuve: true, motif: 'Plan complet et concret.'})
    else if (role === 'Shangshu') content = 'Rapport final compilé à partir des résultats réels.'
    return Response.json({model: REAL_MODEL, choices: [{message: {role: 'assistant', content}}]})
  }}
  const call = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body
    ? {method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'}, body: JSON.stringify(body)}
    : {}), env)
  const r = await (await call('/edict/ordre', {text: 'Fais un rapport sur les pharmacies ISTAT de la région 18.'})).json()
  assert.equal(r.ok, true)
  assert.ok(r.tache)
  let tache = null
  for (let i = 0; i < 250; i++) {
    const edict = await (await call('/edict')).json()
    tache = edict.taches.find(t => t.id === r.tache)
    if (tache && ['terminee', 'rejetee', 'bloquee'].includes(tache.etat)) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.ok(tache && tache.etat === 'terminee', JSON.stringify(tache).slice(0, 500))
  const roles = new Set(appels.map(a => a.role))
  for (const role of ['Zhongshu', 'Menxia', 'Shangshu', 'Hubu', 'Bingbu']) assert.ok(roles.has(role), 'modèle appelé pour ' + role)
  for (const a of appels) assert.match(a.session, /^ville-[a-z_]+$/, 'session isolée pour ' + a.role)
  const uniques = new Set(appels.map(a => a.role + ':' + a.session))
  assert.equal(uniques.size, appels.length, 'une session stable par rôle')
  for (const role of ['zhongshu', 'menxia', 'shangshu']) {
    const ligne = DB.prepare("SELECT input,output FROM ville_executions WHERE personnage=? AND kind IN ('planification','revue','rapport') ORDER BY id DESC LIMIT 1").bind(role).first()
    assert.ok(ligne, 'trace du modèle pour ' + role)
    assert.equal(JSON.parse(ligne.input).modele, REAL_MODEL, 'modèle réel tracé pour ' + role)
  }
})

test('Edict · un échec du modèle donne un échec daté sans plan ni approbation inventés', async () => {
  const DB = openDB()
  const env = {DB, VILLE_MODEL: async input => {
    const id = input.personnage?.id
    if (id === 'zhongshu') throw Error('modèle indisponible')
    if (id === 'menxia') return {text: JSON.stringify({approuve: true, motif: 'Plan valide.'}), model: 'mock'}
    return {text: 'Réponse réelle de l’agent.', model: 'mock'}
  }}
  const call = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body
    ? {method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'}, body: JSON.stringify(body)}
    : {}), env)
  const r = await (await call('/edict/ordre', {text: 'Fais un rapport sur les pharmacies ISTAT de la région 18.'})).json()
  assert.ok(r.tache)
  let tache = null
  for (let i = 0; i < 250; i++) {
    const edict = await (await call('/edict')).json()
    tache = edict.taches.find(t => t.id === r.tache)
    if (tache && ['terminee', 'rejetee', 'bloquee'].includes(tache.etat)) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.ok(tache)
  assert.equal(tache.etat, 'rejetee')
  assert.ok(Array.isArray(tache.plan) && tache.plan.length === 0, 'aucun plan de remplacement inventé')
  const echec = tache.trace.find(x => x.role === 'zhongshu' && x.action === 'echec')
  assert.ok(echec, 'échec daté tracé pour zhongshu')
  assert.match(echec.detail, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/)
  assert.match(echec.detail, /modèle indisponible/)
  assert.ok(!tache.trace.some(x => x.role === 'menxia' && x.action === 'approbation'), 'aucune approbation inventée')
  const exec = DB.prepare("SELECT output,ok FROM ville_executions WHERE personnage='zhongshu' AND kind='planification' ORDER BY id DESC LIMIT 1").first()
  assert.equal(exec.ok, 0)
  assert.match(exec.output, /Échec daté/)
})

test('Chat · un raisonnement sans réponse finale produit une erreur lisible dans le fil', async () => {
  const DB = openDB()
  const env = {DB, GATEWAY: async () => Response.json({
    model: REAL_MODEL,
    choices: [{message: {role: 'assistant', content: '', reasoning_content: 'Je réfléchis encore.'}}],
  })}
  const r = await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'},
    body: JSON.stringify({channel: 'person:libu', text: 'Quel est ton état ?'}),
  }), env)
  assert.equal(r.status, 502)
  const body = await r.json()
  const last = body.messages.at(-1)
  assert.equal(last.role, 'assistant')
  assert.equal(last.kind, 'erreur')
  assert.match(last.body, /raisonnement sans réponse finale/i)
})
