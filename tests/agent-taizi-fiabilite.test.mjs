import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const reponse = (message, model = 'deepseek/deepseek-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } })
const questionDe = messages => (/Message du propriétaire : ([\s\S]*)$/.exec(String(messages[0]?.content || '')) || [])[1]?.trim() || ''

async function chat(env, text, personnage = 'taizi') {
  const r = await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'person:' + personnage, text }),
  }), env)
  const raw = await r.text()
  let json = null
  try { json = JSON.parse(raw) } catch {}
  return { status: r.status, json, text: raw }
}
const rows = (DB, sql, ...args) => DB.prepare(sql).bind(...args).all().results || []

function modeleEdict({ plan } = {}) {
  return async input => {
    const id = input.personnage.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi enregistre la mission.', model: 'mock-edict' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: plan || [{ role: 'hubu', titre: 'Préparer la fête de quartier', consigne: 'Organiser la fête de quartier demandée par le propriétaire.' }] }), model: 'mock-edict' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan clair et concret.' }), model: 'mock-edict' }
    if (id === 'shangshu') return { text: 'Rapport final compilé : la fête de quartier est prise en charge.', model: 'mock-edict' }
    return { text: `${input.personnage.name} a exécuté le lot réel.`, model: 'mock-edict' }
  }
}

test('Taizi · question simple sans mémoire parasite, deux messages différents ne répètent pas le même texte', async () => {
  const DB = openDB(':memory:')
  DB.prepare("INSERT INTO ville_memoire(personnage,body,kind,at,source) VALUES('taizi',?,?,?,?)")
    .bind('Échange : quelle heure est-il → comme pour le dis bonjour de ce même jour (souvenir : conversation simple)', 'courte', Date.now() - 2000, 'chat:person:taizi').run()
  DB.prepare("INSERT INTO ville_memoire(personnage,body,kind,at,source) VALUES('taizi',?,?,?,?)")
    .bind('Le code projet est IDLE-77.', 'longue', Date.now() - 3000, 'proprietaire').run()
  DB.prepare("INSERT INTO ville_openclaw_memoire(agent,session,execution_id,contenu,provenance,at) VALUES('taizi',?,?,?,?,?)")
    .bind('ville-taizi', null, 'Demande « bonjour » → conversation simple, aucune tâche.', 'session:ville-taizi', Date.now() - 1000).run()

  const prompts = []
  const GATEWAY = async (profile, messages) => {
    const prompt = String(messages[0]?.content || '')
    prompts.push(prompt)
    if (/^Quelle heure est-il/.test(questionDe(messages))) return reponse({ content: 'Il est 14 h 30 UTC.' })
    return reponse({ content: 'Je n’ai pas de météo fiable sans recherche : je peux chercher sur le web si tu veux.' })
  }
  const env = { DB, GATEWAY }
  const a = await chat(env, 'Quelle heure est-il ?')
  assert.equal(a.status, 200, a.text.slice(0, 300))
  assert.equal(a.json.ok, true)
  assert.equal(a.json.message.body, 'Il est 14 h 30 UTC.')
  assert.deepEqual(a.json.message.meta.tools, [])
  assert.deepEqual(a.json.message.meta.memoire_lue, [])
  assert.doesNotMatch(a.json.message.body, /souvenir|conversation simple|dis bonjour/i)

  const b = await chat(env, 'Quel temps fera-t-il demain ?')
  assert.equal(b.status, 200, b.text.slice(0, 300))
  assert.equal(b.json.ok, true)
  assert.notEqual(b.json.message.body, a.json.message.body)
  assert.deepEqual(b.json.message.meta.memoire_lue, [])
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /cite explicitement le souvenir/)
    assert.doesNotMatch(prompt, /\[souvenir /)
    assert.doesNotMatch(prompt, /Échange : quelle heure est-il/)
    assert.doesNotMatch(prompt, /conversation simple, aucune tâche/)
  }
  assert.match(prompts[1], /Historique récent de la conversation/)
  assert.match(prompts[1], /Il est 14 h 30 UTC\./)
})

test('Taizi · une commande vide est refusée avant exécution, nomme le paramètre manquant, puis l’agent corrige et agit réellement', async () => {
  const DB = openDB(':memory:')
  const rel = '.starnet-workspace/agents/taizi/preuve-validation-' + process.pid + '.txt'
  const vus = []
  const GATEWAY = async (profile, messages, options = {}) => {
    vus.push({ messages: JSON.parse(JSON.stringify(messages)), tools: options.tools })
    const outils = messages.filter(m => m.role === 'tool')
    if (outils.length === 0) return reponse({ content: '', tool_calls: [appel('v1', 'executer_commande', {})] })
    if (outils.length === 1) {
      assert.match(outils[0].content, /Erreur de validation \(aucune action exécutée\) : Paramètre manquant : commande pour l’outil executer_commande/)
      assert.match(outils[0].content, /Corrige l’appel avec une valeur non vide/)
      return reponse({ content: '', tool_calls: [appel('v2', 'ecrire_fichier', { chemin: rel, contenu: 'preuve mission corrigée' })] })
    }
    return reponse({ content: 'Le fichier de preuve a été écrit et relu.' })
  }
  try {
    const r = await chat({ DB, GATEWAY }, 'Écris un fichier de preuve.')
    assert.equal(r.status, 200, r.text.slice(0, 400))
    assert.equal(r.json.ok, true)
    assert.equal(r.json.message.body, 'Le fichier de preuve a été écrit et relu.')
    assert.doesNotMatch(r.json.message.body, /Échec : Commande vide|J'ai exécuté|Voici les résultats/)
    const tools = r.json.message.meta.tools
    assert.deepEqual(tools.map(t => t.outil), ['ecrire_fichier'], 'l’appel vide n’est pas compté comme une action')
    assert.equal(tools[0].ok, true)
    const engine = r.json.message.meta.engine
    assert.equal(engine.appels_invalides, 1)
    assert.equal(engine.invalides[0].outil, 'executer_commande')
    assert.match(engine.invalides[0].erreur, /Paramètre manquant : commande/)
    assert.equal(vus[0].tools.some(t => t.function.name === 'executer_commande'), true)
    assert.ok(existsSync(rel))
    assert.equal(readFileSync(rel, 'utf8'), 'preuve mission corrigée')
    const etapes = rows(DB, "SELECT outil,ok FROM ville_openclaw_etapes WHERE agent='taizi' ORDER BY id")
    assert.deepEqual(etapes.map(e => e.outil), ['ecrire_fichier'])
    assert.equal(Number(etapes[0].ok), 1)
    assert.equal(rows(DB, "SELECT COUNT(*) n FROM ville_executions WHERE kind='outil' AND tool='executer_commande'")[0].n, 0)
  } finally { rmSync(rel, { force: true }) }
})

test('Taizi · après épuisement des outils, dernière étape sans outils et réponse courte, jamais le dump d’outils', async () => {
  const DB = openDB(':memory:')
  const appels = []
  const GATEWAY = async (profile, messages, options = {}) => {
    appels.push({ withTools: Array.isArray(options.tools) && options.tools.length > 0, messages: JSON.parse(JSON.stringify(messages)) })
    if (Array.isArray(options.tools) && options.tools.length) return reponse({ content: '', tool_calls: [appel('l' + appels.length, 'lister_fichiers', { dossier: '.' })] })
    const dernier = messages.at(-1)
    assert.match(String(dernier?.content || ''), /Tu as fini\. Réponds maintenant au propriétaire en une ou deux phrases, sans appeler d’outil\./)
    assert.equal(appels.at(-1).withTools, false)
    return reponse({ content: 'La racine du projet a été listée.' })
  }
  const r = await chat({ DB, GATEWAY }, 'Vérifie les fichiers du projet.')
  assert.equal(r.status, 200, r.text.slice(0, 400))
  assert.equal(r.json.ok, true)
  assert.equal(r.json.message.body, 'La racine du projet a été listée.')
  assert.doesNotMatch(r.json.message.body, /J'ai exécuté|outil\(s\) réel|Voici les résultats/)
  assert.equal(appels.at(-1).withTools, false)
  assert.equal(appels.filter(a => a.withTools).length, 8)
  assert.equal(r.json.message.meta.tools.length, 8)
  assert.equal(r.json.message.meta.engine.final_sans_outils.ok, true)
  assert.equal(appels.at(-1).messages.at(-1).role, 'user')
  assert.match(appels.at(-1).messages.at(-1).content, /Tu as fini\./)
})

test('Taizi · étape finale vide ou en échec : phrase d’échec claire à la place du dump', async () => {
  const DB = openDB(':memory:')
  const GATEWAY = async (profile, messages, options = {}) => {
    if (Array.isArray(options.tools) && options.tools.length) return reponse({ content: '', tool_calls: [appel('l' + messages.length, 'lister_fichiers', { dossier: '.' })] })
    return reponse({ content: '' })
  }
  const r = await chat({ DB, GATEWAY }, 'Vérifie les fichiers du projet.')
  assert.equal(r.status, 200, r.text.slice(0, 400))
  assert.equal(r.json.ok, true)
  assert.match(r.json.message.body, /^Je n’ai pas réussi à terminer cette demande : le modèle n’a pas produit de réponse finale après les outils\.$/)
  assert.doesNotMatch(r.json.message.body, /J'ai exécuté|Échec|Voici les résultats|lister_fichiers/)
  assert.equal(r.json.message.meta.engine.final_sans_outils.ok, false)
  assert.equal(r.json.message.meta.tools.length, 8)
})

test('Taizi · un texte JSON n’est plus interprété comme un appel d’outil', async () => {
  const DB = openDB(':memory:')
  const GATEWAY = async () => reponse({ content: '{"outil":"executer_commande","arguments":{"commande":"echo ne-doit-pas-tourner"}}' })
  const r = await chat({ DB, GATEWAY }, 'Bonjour.')
  assert.equal(r.status, 200, r.text.slice(0, 300))
  assert.equal(r.json.ok, true)
  assert.deepEqual(r.json.message.meta.tools, [])
  assert.equal(rows(DB, "SELECT COUNT(*) n FROM ville_openclaw_etapes")[0].n, 0)
  assert.equal(rows(DB, "SELECT COUNT(*) n FROM ville_executions WHERE kind='outil'")[0].n, 0)
})

test('Taizi · « organise une fête de quartier demain » crée une tâche réelle et la route aux ministères', async () => {
  const DB = openDB(':memory:')
  const env = { DB, VILLE_MODEL: modeleEdict() }
  const r = await chat(env, 'organise une fête de quartier demain')
  assert.equal(r.status, 200, r.text.slice(0, 400))
  assert.equal(r.json.ok, true)
  assert.ok(r.json.tache > 0, 'une tâche réelle est créée')
  assert.match(r.json.message.body, new RegExp('Tâche réelle n°' + r.json.tache + ' enregistrée'))
  assert.doesNotMatch(r.json.message.body, /conversation simple|aucune tâche/i)
  const taches = rows(DB, 'SELECT * FROM ville_edict_taches')
  assert.equal(taches.length, 1)
  assert.equal(taches[0].id, r.json.tache)
  assert.match(taches[0].ordre, /organise une fête de quartier demain/i)
  let trace = []
  for (let i = 0; i < 200; i++) {
    trace = rows(DB, 'SELECT role,action,detail,ok FROM ville_edict_trace WHERE tache=? ORDER BY id', r.json.tache)
    const tache = rows(DB, 'SELECT etat FROM ville_edict_taches WHERE id=?', r.json.tache)[0]
    if (tache && ['terminee', 'rejetee', 'bloquee'].includes(tache.etat)) break
    await new Promise(res => setTimeout(res, 20))
  }
  const roles = trace.map(x => x.role)
  assert.ok(roles.includes('taizi'), 'réception tracée')
  assert.ok(roles.includes('zhongshu'), 'planification tracée')
  assert.ok(roles.includes('menxia'), 'contrôle tracé')
  assert.ok(roles.includes('shangshu'), 'distribution aux ministères tracée')
  assert.ok(roles.includes('hubu'), 'ministère réellement saisi')
  const executions = rows(DB, "SELECT * FROM ville_executions WHERE kind='ordre' AND personnage='taizi'")
  assert.equal(executions.length, 1)
  assert.match(executions[0].output, /Tâche réelle n°/)
})

test('Taizi · l’outil mission_router crée une tâche réelle, tracée et routée ; un agent micro ne le reçoit pas', async () => {
  const DB = openDB(':memory:')
  const vus = []
  const GATEWAY = async (profile, messages, options = {}) => {
    vus.push({ prompt: String(messages[0]?.content || ''), outils: (options.tools || []).map(t => t.function.name) })
    const outils = messages.filter(m => m.role === 'tool')
    if (outils.length === 0) return reponse({ content: '', tool_calls: [appel('m1', 'mission_router', { mission: 'Organiser la fête du quartier samedi', titre: 'Fête du quartier' })] })
    return reponse({ content: 'La mission est créée et transmise aux ministères.' })
  }
  const env = { DB, GATEWAY, VILLE_MODEL: modeleEdict() }
  const r = await chat(env, 'Crée une tâche pour la fête du quartier samedi.')
  assert.equal(r.status, 200, r.text.slice(0, 400))
  assert.equal(r.json.ok, true)
  assert.equal(r.json.message.body, 'La mission est créée et transmise aux ministères.')
  const tools = r.json.message.meta.tools
  assert.deepEqual(tools.map(t => t.outil), ['mission_router'])
  assert.equal(tools[0].ok, true)
  assert.match(tools[0].resume, /tâche réelle n°\d+ créée et routée aux ministères/)
  const taches = rows(DB, 'SELECT * FROM ville_edict_taches')
  assert.equal(taches.length, 1)
  assert.match(taches[0].titre, /Fête du quartier/)
  assert.match(taches[0].ordre, /Organiser la fête du quartier samedi/)
  const trace = rows(DB, 'SELECT role,action FROM ville_edict_trace WHERE tache=? ORDER BY id', taches[0].id)
  assert.ok(trace.some(x => x.role === 'taizi' && x.action === 'reception'))
  assert.ok(trace.some(x => x.role === 'taizi' && x.action === 'routage'))
  const micro = await chat(env, 'État rapide.', 'zaochao')
  assert.equal(micro.status, 200, micro.text.slice(0, 300))
  assert.equal(vus.at(-1).outils.includes('mission_router'), false, 'un micro-agent ne reçoit pas mission_router')
  assert.equal(vus.at(-1).outils.includes('gateway_redemarrer'), false)
})
