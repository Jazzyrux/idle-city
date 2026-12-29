import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const questionDe = messages => (/Message du propriétaire : ([\s\S]*)$/.exec(String(messages[0]?.content || '')) || [])[1]?.trim() || ''

function fixture(GATEWAY, envExtra = {}) {
  const DB = openDB(':memory:')
  const env = { DB, GATEWAY, ...envExtra }
  const post = async (path, body) => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), env)
    return { status: r.status, json: await r.json() }
  }
  const get = async path => (await worker.fetch(new Request('https://local/api/ville' + path), env)).json()
  return { DB, env, post, get }
}

test('Moteur OpenClaw · file par agent : deux messages rapprochés passent tous les deux, dans l’ordre, sans perte', async () => {
  const prompts = []
  let actifs = 0, maxSimultane = 0
  const GATEWAY = async (profile, messages) => {
    actifs++
    maxSimultane = Math.max(maxSimultane, actifs)
    const prompt = String(messages[0]?.content || '')
    prompts.push(prompt)
    const question = questionDe(messages)
    await sleep(90)
    actifs--
    return reponse({ content: 'Réponse réelle à ' + question })
  }
  const f = fixture(GATEWAY)
  await f.get('/personnages') // amorce la base mémoire avant les deux requêtes simultanées
  const [a, b] = await Promise.all([
    f.post('/chat', { channel: 'person:taizi', text: 'premier message rapproché' }),
    f.post('/chat', { channel: 'person:taizi', text: 'second message rapproché' }),
  ])
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 300))
  assert.equal(b.status, 200, JSON.stringify(b.json).slice(0, 300))
  assert.equal(a.json.ok, true)
  assert.equal(b.json.ok, true)
  assert.equal(maxSimultane, 1, 'une seule demande à la fois par agent : la file sérialise')
  assert.match(a.json.message.body, /Réponse réelle à premier message rapproché/)
  assert.match(b.json.message.body, /Réponse réelle à second message rapproché/)
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /Historique récent de la conversation/)
  assert.match(prompts[1], /premier message rapproché/)
  const f1 = a.json.message.meta.engine.file, f2 = b.json.message.meta.engine.file
  assert.equal(f1.cle, 'agent:taizi')
  assert.equal(f1.rang, 0)
  assert.equal(f2.rang, 1)
  assert.ok(f2.attente_ms >= 40, 'la seconde demande a réellement attendu la première : ' + f2.attente_ms + ' ms')
  const detail = await f.get('/personnages?id=taizi')
  const assistants = detail.messages.filter(m => m.kind === 'chat' && m.role === 'assistant')
  assert.equal(assistants.length, 2, 'les deux réponses sont enregistrées dans le fil')
  assert.ok(assistants.some(m => /Réponse réelle à premier message rapproché/.test(m.body)))
  assert.ok(assistants.some(m => /Réponse réelle à second message rapproché/.test(m.body)))
  assert.equal(assistants.filter(m => m.meta?.engine?.file?.rang === 1).length, 1)
  assert.equal(f.env.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_etapes').first().n, 0)
})

test('Moteur OpenClaw · compaction automatique de l’historique long : contexte élagué, session compactée, détail conservé', async () => {
  const vus = []
  let appels = 0
  const GATEWAY = async (profile, messages) => {
    vus.push(messages.map(m => ({ role: m.role, content: String(m.content || ''), name: m.name || null })))
    const question = questionDe(messages)
    if (question.startsWith('deuxième')) return reponse({ content: 'Deuxième réponse réelle.' })
    appels++
    if (appels <= 7) return reponse({ content: '', tool_calls: [appel('t' + appels, 'executer_commande', { commande: 'echo etape-' + appels })] })
    return reponse({ content: 'Boucle terminée après sept outils réels.' })
  }
  const f = fixture(GATEWAY, { VILLE_OC_RETRY_MS: 1 })
  const a = await f.post('/chat', { channel: 'person:taizi', text: 'premier: fais sept étapes réelles' })
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 300))
  assert.equal(a.json.ok, true)
  const msg = a.json.message
  assert.equal(msg.meta.tools.length, 7)
  const cp = msg.meta.engine.compaction
  assert.ok(cp && cp.declenchee === true, 'compaction automatique tracée')
  assert.equal(cp.en_vol, true, 'élagage du contexte en cours de boucle')
  assert.equal(cp.avant_vol, 13)
  assert.equal(cp.apres_vol, 8)
  assert.equal(cp.outils_compactes, 3)
  assert.match(cp.resume, /executer_commande: etape-1/)
  assert.ok(vus.some(ms => ms.some(m => m.role === 'user' && m.content.startsWith('Contexte compacté automatiquement (élagage) : '))), 'le modèle reçoit le résumé compacté')
  // Les sept étapes réelles restent tracées en base, rien n’est supprimé.
  assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_openclaw_etapes WHERE session='ville-taizi'").first().n, 7)

  // Requête suivante : l'historique long de la session (7 étapes non compactées) est compacté
  // automatiquement, résumé réinjecté dans le prompt, étapes marquées compactées.
  const b = await f.post('/chat', { channel: 'person:taizi', text: 'deuxième demande de la même session' })
  assert.equal(b.status, 200, JSON.stringify(b.json).slice(0, 300))
  assert.equal(b.json.ok, true)
  const cp2 = b.json.message.meta.engine.compaction
  assert.ok(cp2 && cp2.declenchee === true && cp2.session === true, 'compaction de session automatique')
  assert.equal(cp2.avant, 7)
  assert.equal(cp2.nb_etapes, 5)
  assert.ok(cp2.compaction_id > 0)
  assert.match(cp2.resume, /executer_commande/)
  const promptDeux = vus.at(-1).map(m => m.content).join('\n')
  assert.match(promptDeux, /Résumé compacté de la session/)
  assert.match(promptDeux, /executer_commande/)
  assert.match(b.json.message.body, /Deuxième réponse réelle/)
  const compactions = f.DB.prepare('SELECT * FROM ville_openclaw_compactions').all().results
  assert.equal(compactions.length, 1)
  assert.equal(compactions[0].session, 'ville-taizi')
  assert.equal(compactions[0].nb_etapes, 5)
  assert.match(compactions[0].resume, /executer_commande/)
  const marquees = f.DB.prepare("SELECT COUNT(*) n FROM ville_openclaw_etapes WHERE session='ville-taizi' AND compacte=1").first().n
  assert.equal(marquees, 5)
  const restantes = f.DB.prepare("SELECT COUNT(*) n FROM ville_openclaw_etapes WHERE session='ville-taizi' AND compacte=0").first().n
  assert.equal(restantes, 2)
  // L'écran porte la ligne de trace du moteur (file, compaction, réessai, bascule).
  const src = await (await worker.fetch(new Request('https://local/src/ville.js'), f.env)).text()
  assert.match(src, /class="engineTrace"/)
  assert.match(src, /compaction auto/)
  assert.match(src, /bascule /)
  assert.match(src, /réessai /)
})

test('Moteur OpenClaw · réessai puis bascule de modèle quand un fournisseur tombe, capture visible dans la trace', async () => {
  // a) Échec transitoire 504 puis succès au réessai : deux essais, un réessai tracé.
  const opts1 = []
  const gwRetry = async (profile, messages, options = {}) => {
    opts1.push(options)
    if (opts1.length === 1) return Response.json({ error: { message: 'délai dépassé côté fournisseur' } }, { status: 504 })
    return reponse({ content: 'Réponse après réessai réel.' })
  }
  const f1 = fixture(gwRetry, { VILLE_OC_RETRY_MS: 5 })
  const a = await f1.post('/chat', { channel: 'person:taizi', text: 'Réponds après un échec passager.' })
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 300))
  assert.equal(a.json.ok, true)
  const e1 = a.json.message.meta.engine
  assert.equal(e1.essais, 2)
  assert.equal(e1.retries.length, 1)
  assert.equal(e1.retries[0].status, 504)
  assert.equal(e1.bascule, null)
  assert.match(e1.retries[0].erreur, /délai dépassé/)
  assert.match(a.json.message.body, /Réponse après réessai réel/)
  assert.equal(opts1.length, 2)
  assert.equal(opts1[1].model, undefined)

  // b) Deux 504 : bascule sur le modèle alternatif déclaré, visible dans la trace.
  const fiche = await f1.get('/personnages?id=taizi')
  const configure = fiche.personnage.model || 'auto'
  const opts2 = []
  let n = 0
  const gwBascule = async (profile, messages, options = {}) => {
    opts2.push(options)
    n++
    if (n <= 2) return Response.json({ error: { message: 'HTTP 504 du fournisseur' } }, { status: 504 })
    if (options.model !== 'deepseek-v4.1-flash') return Response.json({ error: { message: 'modèle alternatif non demandé' } }, { status: 500 })
    return reponse({ content: 'Réponse du modèle alternatif.' }, 'deepseek-v4.1-flash')
  }
  const f2 = fixture(gwBascule, { VILLE_OC_RETRY_MS: 5 })
  const b = await f2.post('/chat', { channel: 'person:taizi', text: 'Réponds avec le modèle de secours.' })
  assert.equal(b.status, 200, JSON.stringify(b.json).slice(0, 300))
  assert.equal(b.json.ok, true)
  const e2 = b.json.message.meta.engine
  assert.equal(e2.essais, 3)
  assert.equal(e2.retries.length, 2)
  assert.equal(e2.retries[1].bascule_vers, 'deepseek-v4.1-flash')
  assert.deepEqual(e2.bascule, { de: configure, vers: 'deepseek-v4.1-flash', raison: 'échec fournisseur après réessai' })
  assert.equal(opts2.length, 3)
  assert.equal(opts2[0].model, undefined)
  assert.equal(opts2[2].model, 'deepseek-v4.1-flash')
  assert.match(b.json.message.body, /Réponse du modèle alternatif/)
  assert.equal(b.json.message.model, 'deepseek-v4.1-flash')
  const session = f2.DB.prepare("SELECT contexte FROM ville_openclaw_sessions WHERE id='ville-taizi'").first()
  assert.match(session.contexte, /"bascule":\{"de"/)
  assert.match(session.contexte, /deepseek-v4\.1-flash/)

  // c) Tous les fournisseurs épuisés : pas de réessai inutile, échec honnête.
  let n3 = 0
  const gwEpuise = async () => {
    n3++
    return Response.json({ error: { message: 'tous les fournisseurs sont épuisés — deepseek : HTTP 500, repos 60 s' } }, { status: 503 })
  }
  const f3 = fixture(gwEpuise, { VILLE_OC_RETRY_MS: 5 })
  const c = await f3.post('/chat', { channel: 'person:taizi', text: 'Tu es là ?' })
  assert.equal(c.status, 503)
  assert.equal(c.json.ok, false)
  assert.equal(n3, 1, 'aucun réessai quand la passerelle a déjà épuisé tous les fournisseurs')
  assert.match(c.json.error, /fournisseurs sont épuisés/)
  assert.match(c.json.error, /deepseek : HTTP 500/)
})
