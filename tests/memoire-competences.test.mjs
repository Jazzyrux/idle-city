import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })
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

test('Mémoire OpenClaw · seuls les souvenirs durables et pertinents sont rappelés, sans obligation de citation', async () => {
  const prompts = []
  const GATEWAY = async (profile, messages) => {
    const prompt = String(messages[0]?.content || '')
    prompts.push(prompt)
    const m = /\[souvenir (ville-\d+)\] ([^|\n]+)/i.exec(prompt)
    return reponse({ content: m ? `D’après le souvenir ${m[1]} : ${m[2].trim()}` : 'Réponse sans souvenir.' })
  }
  const f = fixture(GATEWAY)
  const s = await f.post('/chat', { channel: 'person:taizi', text: '/souviens Le code projet est IDLE-77.' })
  assert.equal(s.status, 200)
  assert.equal(s.json.ok, true)
  const mem = f.DB.prepare("SELECT id,body,kind FROM ville_memoire WHERE personnage='taizi' ORDER BY id DESC LIMIT 1").first()
  assert.equal(mem.kind, 'longue')
  assert.match(mem.body, /IDLE-77/)

  const a = await f.post('/chat', { channel: 'person:taizi', text: 'Quel est le code projet ?' })
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 300))
  assert.equal(a.json.ok, true)
  const msg = a.json.message
  assert.deepEqual(msg.meta.memoire_lue, ['ville-' + mem.id])
  assert.deepEqual(msg.meta.memoire_citee, ['ville-' + mem.id])
  assert.match(msg.body, new RegExp('souvenir ville-' + mem.id))
  assert.match(msg.body, /IDLE-77/)
  const p1 = prompts.find(p => /Quel est le code projet/.test(p))
  assert.match(p1, /Rappel facultatif/)
  assert.doesNotMatch(p1, /cite explicitement le souvenir pertinent/)
  assert.match(p1, new RegExp('\\[souvenir ville-' + mem.id + '\\] Le code projet est IDLE-77\\.'))

  // Une question sans rapport ne rappelle ni le souvenir durable ni l'échange banal précédent.
  const heure = await f.post('/chat', { channel: 'person:taizi', text: 'Quelle heure est-il ?' })
  assert.equal(heure.status, 200, JSON.stringify(heure.json).slice(0, 300))
  assert.equal(heure.json.ok, true)
  assert.deepEqual(heure.json.message.meta.memoire_lue, [])
  const pH = prompts.find(p => /Quelle heure est-il/.test(p))
  assert.ok(pH)
  assert.doesNotMatch(pH, /\[souvenir /)
  assert.doesNotMatch(pH, /Échange : Quel est le code projet/)

  // Une réponse qui ne cite pas le souvenir pertinent reste « non citée », sans invention.
  const f2 = fixture(async () => reponse({ content: 'Réponse réelle sans citer le souvenir.' }))
  await f2.post('/chat', { channel: 'person:taizi', text: '/souviens Le mot secret est OR-99.' })
  const b = await f2.post('/chat', { channel: 'person:taizi', text: 'Quel est le mot secret ?' })
  assert.equal(b.json.ok, true)
  assert.equal(b.json.message.meta.memoire_lue.length, 1)
  assert.match(b.json.message.meta.memoire_lue[0], /^ville-\d+$/)
  assert.deepEqual(b.json.message.meta.memoire_citee, [])
  const bHeure = await f2.post('/chat', { channel: 'person:taizi', text: 'Quelle heure est-il ?' })
  assert.deepEqual(bHeure.json.message.meta.memoire_lue, [])

  // Un souvenir écrit par l'outil réel memoire_ecrire (table OpenClaw) est relu aussi.
  let n3 = 0
  const f3 = fixture(async (profile, messages) => {
    n3++
    if (n3 === 1) return reponse({ content: '', tool_calls: [appel('m1', 'memoire_ecrire', { texte: 'Le serveur réel est MARS-5.' })] })
    if (n3 === 2) return reponse({ content: 'Souvenir enregistré via l’outil réel.' })
    const ref = (/\[souvenir (oc-\d+)\] [^|\n]*MARS-5/.exec(String(messages[0]?.content || '')) || [])[1]
    return reponse({ content: ref ? `D’après le souvenir ${ref}, le serveur est MARS-5.` : 'Aucun souvenir relu.' })
  })
  const r1 = await f3.post('/chat', { channel: 'person:taizi', text: 'Retiens le serveur réel.' })
  assert.equal(r1.json.ok, true, JSON.stringify(r1.json).slice(0, 300))
  const oc = f3.DB.prepare("SELECT id FROM ville_openclaw_memoire WHERE agent='taizi' AND contenu LIKE '%MARS-5%' ORDER BY id DESC LIMIT 1").first()
  assert.ok(oc && oc.id > 0)
  const r2 = await f3.post('/chat', { channel: 'person:taizi', text: 'Quel serveur ?' })
  assert.equal(r2.json.ok, true, JSON.stringify(r2.json).slice(0, 300))
  assert.ok(r2.json.message.meta.memoire_lue.includes('oc-' + oc.id))
  assert.ok(r2.json.message.meta.memoire_citee.includes('oc-' + oc.id))
  assert.match(r2.json.message.body, new RegExp('souvenir oc-' + oc.id))
  assert.match(r2.json.message.body, /MARS-5/)

  // L'écran porte la trace de la mémoire relue et citée.
  const src = await (await worker.fetch(new Request('https://local/src/ville.js'), f.env)).text()
  assert.match(src, /class="memTrace"/)
  assert.match(src, /mémoire relue : /)
  assert.match(src, /citée : /)
})

test('Compétences et workflows OpenClaw · compétence du catalogue et workflow exécutés comme outils réels, tracés', async () => {
  const vus = []
  const GATEWAY = async (profile, messages) => {
    vus.push(messages.map(m => ({ role: m.role, name: m.name || null, content: String(m.content || '') })))
    const aOutil = messages.some(m => m.role === 'tool')
    const q = questionDe(messages)
    if (q.startsWith('second')) {
      if (!aOutil) return reponse({ content: '', tool_calls: [appel('k3', 'competence', { code: 'web' })] })
      return reponse({ content: 'Compétence web invoquée par appel natif réel.' })
    }
    if (!aOutil) return reponse({ content: '', tool_calls: [appel('k1', 'competence', { code: 'fichiers' }), appel('k2', 'workflow', { code: 'etat_projet' })] })
    return reponse({ content: 'Compétence et workflow réels terminés.' })
  }
  const f = fixture(GATEWAY)
  const a = await f.post('/chat', { channel: 'person:taizi', text: 'premier: invoque la compétence et le workflow.' })
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 400))
  assert.equal(a.json.ok, true)
  const msg = a.json.message
  const tools = msg.meta.tools
  assert.deepEqual(tools.map(t => t.outil), ['competence', 'workflow', 'lire_fichier', 'lister_fichiers'])
  assert.ok(tools.every(t => t.ok && t.execution_id && t.etape_id), 'chaque étape réelle est tracée')
  assert.match(tools[0].resume, /compétence fichiers « Fichiers du projet » invoquée/)
  assert.match(tools[1].resume, /workflow etat_projet · 2\/2 étape\(s\) réelle\(s\)/)
  assert.equal(tools[2].via, 'workflow')
  assert.equal(tools[3].via, 'workflow')
  assert.match(tools[2].resume, /package\.json/)
  assert.match(tools[3].resume, /entrée\(s\)/)
  // Le modèle a reçu le contenu réel du catalogue et les résultats réels du workflow.
  const appelOutil = vus.find(ms => ms.some(m => m.role === 'tool' && m.name === 'competence'))
  assert.ok(appelOutil)
  const msgComp = appelOutil.find(m => m.role === 'tool' && m.name === 'competence')
  assert.match(msgComp.content, /Instruction réelle du catalogue : Utilise lire_fichier, lister_fichiers ou ecrire_fichier/)
  assert.match(msgComp.content, /Outils associés : lire_fichier, lister_fichiers, ecrire_fichier/)
  const msgWf = appelOutil.find(m => m.role === 'tool' && m.name === 'workflow')
  assert.match(msgWf.content, /1\. lire_fichier ok → package\.json/)
  assert.match(msgWf.content, /2\. lister_fichiers ok →/)
  assert.match(msgWf.content, /package\.json/)
  // Base : étapes compétence + workflow + sous-outils, exécutions réelles.
  const etapes = f.DB.prepare("SELECT outil,ok,sortie FROM ville_openclaw_etapes WHERE session='ville-taizi' ORDER BY id").all().results
  assert.deepEqual(etapes.map(e => e.outil).sort(), ['competence', 'lire_fichier', 'lister_fichiers', 'workflow'])
  const parOutil = Object.fromEntries(etapes.map(e => [e.outil, e]))
  assert.match(parOutil.competence.sortie, /Instruction réelle du catalogue/)
  assert.match(parOutil.workflow.sortie, /lire_fichier ok/)
  assert.match(parOutil.lire_fichier.sortie, /"name"/)
  assert.ok(etapes.every(e => e.ok === 1))
  assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE kind='outil' AND tool IN ('competence','workflow','lire_fichier','lister_fichiers')").first().n === 4)
  assert.match(vus[0][0].content, /Compétences du catalogue \(outil competence, code obligatoire\)/)
  assert.match(vus[0][0].content, /Workflows réels \(outil workflow, code obligatoire\)/)

  // Compétence web invoquée par appel natif (plus de directive JSON texte).
  const b = await f.post('/chat', { channel: 'person:taizi', text: 'second: invoque la compétence web.' })
  assert.equal(b.status, 200, JSON.stringify(b.json).slice(0, 400))
  assert.equal(b.json.ok, true)
  assert.equal(b.json.message.meta.tools[0].outil, 'competence')
  assert.match(b.json.message.meta.tools[0].resume, /compétence web « Recherche web et pages » invoquée/)
  const dernier = vus.at(-1).find(m => m.role === 'tool' && m.name === 'competence')
  assert.ok(dernier)
  assert.match(dernier.content, /Outils associés : recherche_web, lire_page/)
  assert.match(b.json.message.body, /Compétence web invoquée par appel natif réel/)
  assert.doesNotMatch(vus[0][0].content, /réponds uniquement par un objet JSON/)

  // Catalogue exposé dans la vue OpenClaw.
  const vue = await f.get('/openclaw')
  assert.ok(vue.workflows.some(w => w.code === 'etat_projet' && w.etapes.length === 2))
  assert.ok(vue.workflows.some(w => w.code === 'note_agent'))
  assert.ok(vue.competences.some(c => c.code === 'fichiers' && c.outils.includes('lire_fichier')))
})

test('Hooks OpenClaw · apres_outil et apres_reponse exécutent journal, mémoire et fichier, visibles et tracés', async () => {
  const marqueur = 'hook-marker-' + process.pid
  const GATEWAY = async (profile, messages) => {
    const aOutil = messages.some(m => m.role === 'tool')
    const q = questionDe(messages)
    if (q.startsWith('outil') && !aOutil) return reponse({ content: '', tool_calls: [appel('h1', 'executer_commande', { commande: 'echo ' + marqueur })] })
    if (aOutil) return reponse({ content: 'Commande réelle exécutée.' })
    return reponse({ content: 'Réponse simple sans outil.' })
  }
  const f = fixture(GATEWAY)
  const v0 = await f.get('/openclaw/hooks')
  assert.equal(v0.ok, true)
  assert.equal(v0.hooks.length, 1)
  assert.equal(v0.hooks[0].evenement, 'apres_outil')
  assert.equal(v0.hooks[0].action, 'journal')
  assert.equal(v0.hooks[0].actif, true)
  assert.deepEqual(v0.evenements, ['apres_outil', 'apres_reponse'])
  assert.deepEqual(v0.actions, ['journal', 'memoire', 'fichier'])

  const c1 = await f.post('/openclaw/hooks', { evenement: 'apres_outil', action: 'fichier' })
  assert.equal(c1.status, 200, JSON.stringify(c1.json).slice(0, 300))
  assert.equal(c1.json.ok, true)
  const c2 = await f.post('/openclaw/hooks', { evenement: 'apres_reponse', action: 'memoire' })
  assert.equal(c2.status, 200, JSON.stringify(c2.json).slice(0, 300))
  assert.equal(c2.json.ok, true)
  const bad1 = await f.post('/openclaw/hooks', { evenement: 'nimporte', action: 'journal' })
  assert.equal(bad1.status, 400)
  assert.equal(bad1.json.ok, false)
  const bad2 = await f.post('/openclaw/hooks', { evenement: 'apres_outil', action: 'inconnue' })
  assert.equal(bad2.status, 400)

  const a = await f.post('/chat', { channel: 'person:taizi', text: 'outil: lance la commande marqueur' })
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 400))
  assert.equal(a.json.ok, true)
  const e = a.json.message.meta.engine
  assert.equal(e.hooks.apres_outil, 2, 'deux hooks apres_outil exécutés : journal et fichier')
  assert.equal(e.hooks.apres_reponse, 1, 'un hook apres_reponse exécuté : memoire')
  assert.equal(e.hooks.runs.length, 3)
  assert.ok(e.hooks.runs.every(r => r.ok))
  const runs = f.DB.prepare('SELECT * FROM ville_openclaw_hooks_runs ORDER BY id').all().results
  assert.equal(runs.length, 3)
  assert.ok(runs.some(r => r.evenement === 'apres_outil' && r.action === 'journal' && r.outil === 'executer_commande' && r.ok === 1 && /hooks-journal\.log/.test(r.detail)))
  assert.ok(runs.some(r => r.evenement === 'apres_outil' && r.action === 'fichier' && r.ok === 1 && /hooks\.log/.test(r.detail)))
  const runMemo = runs.find(r => r.evenement === 'apres_reponse' && r.action === 'memoire')
  assert.ok(runMemo && runMemo.ok === 1 && /souvenir ajouté/.test(runMemo.detail))
  const memo = f.DB.prepare('SELECT * FROM ville_openclaw_memoire WHERE provenance=?').bind('hook:' + c2.json.hook.id).first()
  assert.ok(memo && /Commande réelle exécutée\./.test(memo.contenu))
  // Actions réelles sur disque.
  const journal = readFileSync(join(process.cwd(), '.starnet-workspace', 'openclaw', 'hooks-journal.log'), 'utf8')
  assert.match(journal, new RegExp(`apres_outil · agent taizi · outil executer_commande · commande « echo ${marqueur} »`))
  const journalAgent = readFileSync(join(process.cwd(), '.starnet-workspace', 'agents', 'taizi', 'hooks.log'), 'utf8')
  assert.match(journalAgent, /outil executer_commande/)

  // Mise en pause du hook fichier : il ne s'exécute plus, les autres continuent.
  const st = await f.post('/openclaw/hooks/statut', { id: c1.json.hook.id, actif: false })
  assert.equal(st.json.ok, true)
  assert.equal(st.json.hook.actif, false)
  const inconnu = await f.post('/openclaw/hooks/statut', { id: 9999, actif: false })
  assert.equal(inconnu.status, 404)
  const b = await f.post('/chat', { channel: 'person:taizi', text: 'outil: relance la commande' })
  assert.equal(b.json.ok, true, JSON.stringify(b.json).slice(0, 300))
  const e2 = b.json.message.meta.engine
  assert.equal(e2.hooks.apres_outil, 1)
  assert.equal(e2.hooks.apres_reponse, 1)
  const runs2 = f.DB.prepare('SELECT * FROM ville_openclaw_hooks_runs ORDER BY id').all().results
  assert.equal(runs2.length, 5)
  assert.equal(runs2.filter(r => r.action === 'fichier').length, 1, 'hook en pause : aucun nouveau passage')

  // Vue OpenClaw et écran : hooks, workflows, compétences visibles.
  const vue = await f.get('/openclaw')
  assert.equal(vue.hooks.length, 3)
  assert.equal(vue.hooks.find(h => h.id === c1.json.hook.id).actif, false)
  assert.equal(vue.hooks_runs.length, 5)
  assert.ok(vue.workflows.some(w => w.code === 'etat_projet'))
  assert.ok(vue.competences.some(c => c.code === 'fichiers'))
  const droits = await f.get('/droits')
  const html = piecesOverviewHtml(droits, { items: [], total: 0 })
  assert.match(html, /Compétences, workflows et hooks/)
  assert.match(html, /data-openclaw-hook="1"/)
  assert.match(html, /data-openclaw-hook="2"/)
  assert.match(html, /Hook n°1 · apres_outil → journal · actif/)
  assert.match(html, /Hook n°2 · apres_outil → fichier · en pause/)
  assert.match(html, /data-openclaw-workflow="etat_projet"/)
  assert.match(html, /data-openclaw-competence="fichiers"/)
})
