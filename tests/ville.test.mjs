import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function fixture(extra = {}) {
  const DB = openDB()
  const calls = []
  const env = {
    DB,
    VILLE_MODEL: async input => { calls.push(input); return { text: `${input.personnage.name} répond : ${input.context ? 'faits réels lus' : 'sans fait'}`, model: 'mock-ville' } },
    ...extra,
  }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  return { DB, env, calls, request, getJson }
}

test('Ville · organisation déduite des systèmes réels et personnages persistants', async () => {
  const { DB, getJson } = fixture()
  const org = await getJson('/organisation')
  assert.ok(org.bureaux.length >= 5)
  assert.ok(org.personnages.length >= 20)
  assert.ok(org.systemes.some(s => s.id === 'starnet-connecteurs'))
  assert.ok(org.systemes.some(s => s.id === 'openclaw'))
  const list = await getJson('/personnages')
  assert.equal(list.personnages.length, org.personnages.length)
  for (const p of list.personnages) {
    assert.ok(p.name && p.role && p.temperament && p.speech && p.instruction, p.id)
    assert.ok(p.building && p.room && p.office, p.id)
    assert.ok(Array.isArray(p.tools) && Array.isArray(p.connectors) && Array.isArray(p.permissions))
    assert.ok(p.model, p.id)
  }
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_personnages').first().n, org.personnages.length)
  const detail = await getJson('/personnages?id=jarvis')
  assert.equal(detail.personnage.name, 'JARVIS')
  assert.ok(detail.bureau.label.includes('sources'))
  assert.ok(Array.isArray(detail.memoire) && Array.isArray(detail.messages))
  assert.ok(detail.connecteurs.includes('ckan'))
})

test('Ville · conversation réelle multi-tours, mémoire enrichie, refus honnête sans modèle', async () => {
  const { env, calls, getJson, request } = fixture()
  const first = await (await request('/chat', { channel: 'person:jarvis', text: 'Bonjour, où en est le registre ?' })).json()
  assert.equal(first.ok, true)
  assert.equal(first.messages.length, 2)
  assert.equal(first.messages[0].role, 'user')
  assert.equal(first.messages[1].sender, 'jarvis')
  assert.match(first.messages[1].body, /JARVIS répond/)
  assert.equal(calls.at(-1).personnage.id, 'jarvis')
  assert.ok(calls.at(-1).system.includes('JARVIS'))
  assert.ok(calls.at(-1).context.includes('Registre des notices'))
  const second = await (await request('/chat', { channel: 'person:jarvis', text: 'Et les sources sans clé ?' })).json()
  assert.equal(second.messages.length, 4)
  assert.ok(calls.at(-1).history.length >= 2, 'l’historique est transmis au modèle')
  const detail = await getJson('/personnages?id=jarvis')
  assert.ok(detail.memoire.length >= 2, 'la mémoire s’enrichit après chaque échange')
  assert.ok(detail.executions.length >= 2)
  // Sans modèle configuré : pas de réponse factice.
  const bare = fixture({ VILLE_MODEL: undefined, GATEWAY: undefined, DESK_CHAT: undefined })
  const refused = await bare.request('/chat', { channel: 'person:jarvis', text: 'Tu es là ?' })
  assert.equal(refused.status, 503)
  const msgs = (await bare.getJson('/personnages?id=jarvis')).messages
  assert.equal(msgs.at(-1).sender, 'systeme')
  assert.match(msgs.at(-1).body, /Aucun modèle configuré/)
})

test('Ville · passerelle OpenClaw utilisée comme modèle réel du personnage', async () => {
  const DB = openDB()
  const seen = []
  const env = {
    DB,
    GATEWAY: async (profile, messages) => {
      seen.push([profile, messages])
      return Response.json({ model: 'openclaw/idle-2', choices: [{ message: { content: JSON.stringify({ text: 'Réponse réelle via la passerelle.' }) } }] })
    },
  }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const r = await (await request('/chat', { channel: 'person:jarvis', text: 'Résume la source.' })).json()
  assert.equal(r.ok, true)
  assert.equal(r.messages.at(-1).body, 'Réponse réelle via la passerelle.')
  assert.equal(r.messages.at(-1).model, 'openclaw/idle-2')
  assert.equal(seen[0][0], 2, 'le profil de la passerelle est celui du personnage')
  assert.match(seen[0][1][0].content, /Registre des notices|Sources sans clé/)
})

test('Ville · raisonnement du modèle conservé dans le fil et renvoyé pour le bloc repliable', async () => {
  const DB = openDB()
  const env = {
    DB,
    GATEWAY: async () => Response.json({model: 'openclaw/idle-2', choices: [{message: {
      role: 'assistant', content: '<think>Je vérifie les faits réels.</think>Réponse claire à la question.',
      reasoning_content: 'Détail du raisonnement fourni par le modèle.',
    }}]}),
  }
  const post = async text => (await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'}, body: JSON.stringify({channel: 'person:jarvis', text}),
  }), env)).json()
  const r = await post('Tu peux me répondre ?')
  assert.equal(r.ok, true)
  const reply = r.messages.at(-1)
  assert.equal(reply.body, 'Réponse claire à la question.')
  assert.doesNotMatch(reply.body, /<think>/)
  assert.match(reply.meta.reasoning, /Je vérifie les faits réels/)
  assert.match(reply.meta.reasoning, /Détail du raisonnement fourni par le modèle/)
  const detail = await (await worker.fetch(new Request('https://local/api/ville/personnages?id=jarvis'), env)).json()
  assert.match(detail.messages.at(-1).meta.reasoning, /Je vérifie les faits réels/)
})

test('Ville · erreur du modèle distant lisible et aucune réponse factice', async () => {
  const DB = openDB()
  const env = {DB, GATEWAY: async () => Response.json({error: {message: 'quota du fournisseur atteint'}}, {status: 502})}
  const response = await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: {'x-city': '1', 'content-type': 'application/json'}, body: JSON.stringify({channel: 'person:jarvis', text: 'Tu es là ?'}),
  }), env)
  assert.equal(response.status, 503)
  const data = await response.json()
  assert.equal(data.ok, false)
  assert.match(data.error, /quota du fournisseur atteint/)
  assert.match(data.error, /Passerelle OpenClaw/)
  const msgs = (await (await worker.fetch(new Request('https://local/api/ville/personnages?id=jarvis'), env)).json()).messages
  assert.equal(msgs.at(-1).sender, 'systeme')
  assert.match(msgs.at(-1).body, /Réponse impossible/)
  assert.match(msgs.at(-1).body, /quota du fournisseur atteint/)
})

test('Ville · canal de groupe avec mention et chef par défaut', async () => {
  const { request, getJson } = fixture()
  const mentioned = await (await request('/chat', { channel: 'bureau:source', text: '@Collecte peux-tu résumer ?' })).json()
  assert.equal(mentioned.ok, true)
  assert.equal(mentioned.replies.length, 1)
  assert.equal(mentioned.replies[0].sender, 'collecte')
  const normal = await (await request('/chat', { channel: 'bureau:source', text: 'Point du matin' })).json()
  assert.equal(normal.replies[0].sender, 'jarvis', 'sans mention, le chef du bureau répond')
  const canaux = await getJson('/canaux')
  assert.ok(canaux.canaux.some(c => c.id === 'bureau:source' && c.members.includes('collecte')))
  assert.ok(canaux.canaux.some(c => c.id === 'place:conseil'))
  const thread = await getJson('/messages?channel=bureau:source')
  assert.ok(thread.messages.some(m => m.kind === 'groupe'))
})

test('Ville · mission réelle sur données ISTAT, livrable écrit, registre et journal mis à jour', async () => {
  const { DB, request, getJson } = fixture()
  const r = await request('/mission', { personnage: 'macro', connector: 'istat', query: '18' })
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.equal(body.ok, true)
  assert.equal(body.output.connector, 'istat')
  assert.ok(body.output.rows > 0)
  assert.match(body.output.summary, /ISTAT 18/)
  assert.match(body.output.summary, /pharmacies/)
  assert.match(body.output.summary, /recalcul indépendant identique/)
  assert.ok(body.messages.some(m => m.kind === 'mission'))
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_outputs').first().n, 1)
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_memoire WHERE kind=\'longue\'').first().n, 1)
  assert.ok(existsSync('.gev/starnet/city-runs/index.json'))
  assert.ok(existsSync(body.output.file), 'le livrable existe dans le volume')
  // Le connecteur non attribué est refusé.
  const refused = await request('/mission', { personnage: 'veille', connector: 'istat', query: '18' })
  assert.equal(refused.status, 403)
  // StarNet lit maintenant l'état réel projeté depuis les personnages.
  const { DB: db2, env: env2 } = fixture()
  await worker.fetch(new Request('https://local/api/ville/mission', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify({ personnage: 'macro', connector: 'istat', query: '18' }) }), env2)
  const factions = await (await worker.fetch(new Request('https://local/api/starnet/factions'), env2)).json()
  assert.equal(factions.available, true)
  assert.ok(factions.items.some(f => f.name.includes('analyses')))
  assert.ok(db2.prepare('SELECT COUNT(*) n FROM ville_outputs').first().n >= 1)
  const crew = await (await worker.fetch(new Request('https://local/api/starnet/crew'), env2)).json()
  assert.equal(crew.available, true)
  assert.ok(crew.total >= 20)
})

test('Ville · mission CKAN réelle avec source mockée, registre des notices mis à jour', async () => {
  const { DB, request } = fixture()
  const original = globalThis.fetch
  globalThis.fetch = async url => {
    assert.ok(String(url).startsWith('https://www.dati.gov.it/opendata/api/3/action/package_search?'))
    return Response.json({ success: true, result: { count: 12, results: [{ id: 'ds-1', name: 'jeu-1', title: 'Jeu public test', organization: { name: 'editeur' }, license_id: 'cc-by-4.0', resources: [] }] } })
  }
  try {
    const r = await request('/mission', { personnage: 'collecte', connector: 'ckan', query: 'santé' })
    assert.equal(r.status, 200)
    const body = await r.json()
    assert.match(body.output.summary, /CKAN dati\.gov\.it/)
    assert.match(body.output.summary, /Jeu public test/)
    assert.equal(DB.prepare('SELECT COUNT(*) n FROM staff_documents').first().n, 1)
  } finally { globalThis.fetch = original }
})

test('Ville · tâches planifiées : approbation requise, réveil réel, droits vérifiés', async () => {
  const { request, getJson } = fixture()
  const denied = await request('/taches', { action: 'create', personnage: 'veille', title: 'Test', everyMinutes: 10 })
  assert.equal(denied.status, 403)
  const created = await (await request('/taches', { action: 'create', personnage: 'sentinelle', title: 'Relire les notices', everyMinutes: 30 })).json()
  assert.equal(created.ok, true)
  assert.equal(created.tache.status, 'pending')
  const state = await getJson('/taches')
  assert.equal(state.approbations.length, 1)
  // Une tâche non approuvée ne s'exécute pas.
  const wake0 = await (await request('/wake', {})).json()
  assert.equal(wake0.executed.length, 0)
  const approved = await (await request('/taches', { action: 'approve', id: created.tache.id })).json()
  assert.equal(approved.status, 'active')
  const wake = await (await request('/wake', {})).json()
  assert.equal(wake.executed.length, 1)
  assert.equal(wake.executed[0].ok, true)
  assert.match(wake.executed[0].summary, /ISTAT/)
  const after = await getJson('/taches')
  assert.equal(after.taches[0].status, 'active')
  assert.ok(after.taches[0].last_run)
  const detail = await getJson('/personnages?id=sentinelle')
  assert.ok(detail.messages.some(m => m.kind === 'tache'))
})

test('Ville · sous-agents, permissions, mémoire longue et modèles', async () => {
  const { request, getJson } = fixture()
  const denied = await request('/deleguer', { from: 'veille', to: 'macro', mission: 'Test', query: '' })
  assert.equal(denied.status, 403)
  const ok = await request('/deleguer', { from: 'nova', to: 'cartographe', connector: 'istat', mission: 'Mesurer la Calabre', query: '18' })
  assert.equal(ok.status, 200)
  const body = await ok.json()
  assert.match(body.output.summary, /ISTAT 18/)
  assert.equal(body.output.personnage, 'cartographe')
  const nova = await getJson('/personnages?id=nova')
  assert.ok(nova.messages.some(m => m.kind === 'delegation'))
  assert.ok(nova.executions.some(e => e.kind === 'delegation' && e.tool === 'cartographe'))
  const remember = await (await request('/memoire', { action: 'remember', personnage: 'nova', text: 'Le propriétaire préfère les réponses courtes.' })).json()
  assert.ok(remember.memoire.some(m => m.body.includes('réponses courtes')))
  const id = remember.memoire.find(m => m.body.includes('réponses courtes')).id
  const forget = await (await request('/memoire', { action: 'forget', personnage: 'nova', id })).json()
  assert.ok(!forget.memoire.some(m => m.body.includes('réponses courtes')))
  const models = await getJson('/modeles')
  assert.ok(models.disponibles.includes('auto'))
  assert.equal(models.personnages.length, (await getJson('/personnages')).personnages.length)
  const updated = await (await request('/modeles', { personnage: 'nova', model: 'auto' })).json()
  assert.equal(updated.personnage.model, 'auto')
})

test('Ville · les pages séparées /starnet et /openclaw disparaissent, tout vit dans la ville', async () => {
  const DB = openDB()
  const env = { DB }
  const get = path => worker.fetch(new Request('https://local' + path), env)
  assert.equal((await get('/starnet')).status, 404)
  assert.equal((await get('/openclaw')).status, 404)
  assert.equal((await get('/src/openclaw.js')).status, 404)
  const home = await (await get('/')).text()
  assert.doesNotMatch(home, /href="\/starnet"/)
  assert.doesNotMatch(home, /href="\/openclaw"/)
  assert.match(home, /src\/ville\.js/)
  const ville = await (await get('/src/ville.js')).text()
  assert.match(ville, /mountStarNet/)
  const starnet = await (await get('/src/starnet.js')).text()
  assert.match(starnet, /export function mountStarNet/)
})

test('Ville · fil persistant : second message, contexte réel et session passerelle stable', async () => {
  const DB = openDB()
  const seen = []
  const env = {
    DB,
    GATEWAY: async (profile, messages, options) => {
      seen.push({ profile, prompt: messages[0].content, options })
      const n = seen.length
      return Response.json({ model: 'openclaw/idle-4', choices: [{ message: { content: n === 1 ? 'Bonjour, je retiens le mot MERCURE-17.' : 'Vous m’avez parlé de MERCURE-17.' } }] })
    },
  }
  const post = async (path, body) => (await worker.fetch(new Request('https://local/api/ville' + path, { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }), env)).json()
  const a = await post('/chat', { channel: 'person:collecte', text: 'Retiens le mot MERCURE-17.' })
  assert.equal(a.ok, true)
  const b = await post('/chat', { channel: 'person:collecte', text: 'Quel mot je t’ai donné ?' })
  assert.equal(b.ok, true)
  assert.match(b.messages.at(-1).body, /MERCURE-17/)
  // Le fil complet est stocké en base et rechargé.
  const detail = await (await worker.fetch(new Request('https://local/api/ville/personnages?id=collecte'), env)).json()
  assert.equal(detail.messages.length, 4)
  assert.equal(detail.messages[0].body, 'Retiens le mot MERCURE-17.')
  assert.equal(detail.messages[1].body, 'Bonjour, je retiens le mot MERCURE-17.')
  assert.equal(detail.messages[2].body, 'Quel mot je t’ai donné ?')
  // Le second appel porte réellement le tour précédent et la session stable.
  assert.match(seen[1].prompt, /Historique récent/)
  assert.match(seen[1].prompt, /MERCURE-17/)
  assert.equal(seen[0].options.session, 'ville-collecte')
  assert.equal(seen[1].options.session, 'ville-collecte')
  assert.equal(seen[1].profile, 4)
  // La passerelle reçoit la session dans le champ OpenAI `user`.
  const { openClaw } = await import('../scripts/gateway.mjs')
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers }); return Response.json({ choices: [{ message: { content: 'ok' } }] }) }
  try {
    const gateway = openClaw({ IDLE_OPENCLAW_URL: 'http://127.0.0.1:18789', OPENCLAW_GATEWAY_TOKEN: 'jeton-local' })
    await gateway(2, [{ role: 'user', content: 'salut' }], { session: 'ville-jarvis' })
  } finally { globalThis.fetch = original }
  assert.equal(calls[0].url, 'http://127.0.0.1:18789/v1/chat/completions')
  assert.equal(calls[0].body.user, 'ville-jarvis')
  assert.equal(calls[0].body.model, 'openclaw/idle-2')
  assert.equal(calls[0].headers.authorization, 'Bearer jeton-local')
})

test('Ville · appel d’outil réel déclenché par le message, tracé au journal, refus explicite', async () => {
  const { env, calls, request, getJson } = fixture()
  const say = async (personnage, text) => (await request('/chat', { channel: 'person:' + personnage, text })).json()
  // Cartographe a le droit ISTAT : l'outil est appelé pour de vrai (le code région prime sur un autre nombre).
  const r = await say('cartographe', 'Retiens MERCURE-17. Donne-moi les pharmacies ISTAT de la région 18.')
  assert.equal(r.ok, true)
  const msg = r.messages.at(-1)
  assert.equal(msg.meta.tools[0].connector, 'istat')
  assert.equal(msg.meta.tools[0].ok, true)
  assert.match(msg.meta.tools[0].summary, /ISTAT 18/)
  assert.match(calls.at(-1).context, /ISTAT 18/, 'le résultat réel est fourni au modèle pour être cité')
  let journal = await getJson('/executions')
  let exec = journal.executions.find(e => e.kind === 'outil' && e.tool === 'istat' && e.personnage === 'cartographe' && e.ok === 1)
  assert.ok(exec, 'appel tracé dans le journal des exécutions')
  assert.match(exec.output, /ISTAT 18/)
  assert.match(exec.input.query, /18/)
  // Veille n'a pas ISTAT : refus clair dans la réponse et dans le journal.
  const denied = await say('veille', '/outil istat 18')
  assert.equal(denied.ok, true)
  assert.match(denied.messages.at(-1).body, /refusé/)
  assert.equal(denied.messages.at(-1).meta.tools[0].refused, true)
  journal = await getJson('/executions')
  exec = journal.executions.find(e => e.kind === 'outil' && e.tool === 'istat' && e.personnage === 'veille' && e.ok === 0)
  assert.ok(exec, 'refus tracé dans le journal')
  assert.match(exec.output, /refusé/)
  // MCP : Connecteurs a le droit mcp, l'appel réel liste les outils idle-atlas.
  const mcp = await say('connecteurs', 'Appelle MCP pour lister les outils disponibles')
  assert.equal(mcp.ok, true)
  assert.equal(mcp.messages.at(-1).meta.tools[0].connector, 'mcp')
  assert.equal(mcp.messages.at(-1).meta.tools[0].ok, true)
  assert.match(calls.at(-1).context, /MCP idle-atlas/)
  journal = await getJson('/executions')
  assert.ok(journal.executions.some(e => e.kind === 'outil' && e.tool === 'mcp' && e.ok === 1))
  // Annuaire réel avec source mockée pour le bureau des sources.
  const original = globalThis.fetch
  globalThis.fetch = async () => Response.json({ total_results: 1, results: [{ nom_complet: 'BUREAU TEST', siren: '123456789' }] })
  try {
    const ann = await say('jarvis', 'Cherche dans l’annuaire les entreprises BUREAU TEST')
    assert.equal(ann.ok, true)
    assert.equal(ann.messages.at(-1).meta.tools[0].connector, 'annuaire')
    assert.match(ann.messages.at(-1).meta.tools[0].summary, /BUREAU TEST/)
  } finally { globalThis.fetch = original }
})

test('Ville · réponse lissée : Markdown et JSON structuré rendus en prose propre', async () => {
  const DB = openDB()
  let mode = 'md'
  const env = { DB, VILLE_MODEL: async () => ({ text: mode === 'md' ? '**Bureau des Archives**\n- premier point\n- `code`' : JSON.stringify({ type: 'réponse_factuelle', contenu: { registre: { description: 'Le registre est vide.', total: 0 } } }), model: 'mock' }) }
  const say = async text => (await worker.fetch(new Request('https://local/api/ville/chat', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'person:jarvis', text }) }), env)).json()
  const md = await say('Résumé du bureau ?')
  const body = md.messages.at(-1).body
  assert.equal(body, 'Bureau des Archives\n• premier point\n• code')
  assert.doesNotMatch(body, /\*\*|`/)
  mode = 'json'
  const js = await say('Encore un résumé ?')
  const body2 = js.messages.at(-1).body
  assert.doesNotMatch(body2, /[{}"]/)
  assert.match(body2, /Le registre est vide/)
  assert.match(body2, /Total : 0/i)
  // Le client lisse aussi les messages déjà stockés.
  const client = await (await worker.fetch(new Request('https://local/src/ville.js'), env)).text()
  assert.match(client, /export function smoothText/)
  assert.match(client, /esc\(smoothText\(m\.body\)\)/)
})

test('Ville · l’outil chantier lit les projets réels de la hiérarchie sans table city_chantiers', async () => {
  const { DB, calls, request } = fixture()
  const r = await request('/chat', { channel: 'person:gongbu', text: 'Montre-moi les chantiers réels.' })
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.equal(body.ok, true)
  const context = calls.at(-1).context
  assert.match(context, /Chantier : \d+ chantier\(s\) — /, 'chantier lu depuis la hiérarchie réelle')
  assert.doesNotMatch(context, /city_chantiers|no such table|Lecture partielle des outils/i)
  assert.ok(DB.prepare("SELECT COUNT(*) n FROM ville_hierarchie_projets WHERE kind='projet'").first().n > 0, 'table réelle ville_hierarchie_projets alimentée')
})

test('Ville · faits réels pour le jeu : livraisons, thèmes datés, zones lisibles, dernier cycle', async () => {
  const { DB, env } = fixture()
  const zone = code => JSON.stringify({ country: 'IT', type: 'region', code, label: `Région ${code}` })
  const source = JSON.stringify({ key: 'istat-health', name: 'Ministère de la Santé', dataset: 'it-health' })
  const ins = DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  const rows = [['s-1', 'sante', '18', 772, 1000], ['s-2', 'sante', '18', 575, 2000], ['p-1', 'population', '07', 120, 3000]]
  for (const [id, theme, code, val, at] of rows) ins.bind(id, theme, zone(code), val, 'lignes', new Date(at).toISOString(), source, 'analyses', 'cartographe', 7, `data/atlas/idle-it/${theme}.json`, at).run()
  await worker.fetch(new Request('https://local/api/ville/personnages'), env)
  DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,resultats,auteur,cree,maj) VALUES('Cycle','Veille','terminee','[{\"ok\":true},{\"ok\":false}]','autonome',1,3000)").run()
  const r = await worker.fetch(new Request('https://local/api/ville/city'), env)
  assert.equal(r.status, 200)
  const f = await r.json()
  assert.equal(f.deliveries, 3)
  assert.equal(f.lastDeliveredAt, 3000)
  assert.equal(f.counts.zones, 2)
  assert.equal(f.counts.tasks, 1)
  assert.deepEqual(f.themes.map(t => [t.key, t.count, t.firstAt, t.lastAt]), [['sante', 2, 1000, 2000], ['population', 1, 3000, 3000]])
  assert.equal(f.recent[0].zone.title, 'Région 07')
  assert.equal(f.recent[0].zone.country, 'IT')
  assert.equal(f.recent[0].agent.name, 'Cartographe')
  assert.equal(typeof f.recent[0].zone, 'object')
  assert.equal(f.cycle.deliveries, 0)
  assert.equal(f.cycle.incidents, 1)
})
