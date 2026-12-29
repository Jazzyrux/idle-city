import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

async function chat(env, text, personnage = 'taizi') {
  const r = await worker.fetch(new Request('https://local/api/ville/chat', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'person:' + personnage, text }),
  }), env)
  return { status: r.status, json: await r.json() }
}

test('Agent OpenClaw · la demande exécute de vrais outils (fichier, commande), trace visible, même budget à zéro', async () => {
  const DB = openDB(':memory:')
  await worker.fetch(new Request('https://local/api/ville/budget/regles', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ plafondAgent: 0, budgetParBureau: 0 }),
  }), { DB })
  const rel = '.starnet-workspace/agents/taizi/test-openclaw-' + process.pid + '.txt'
  const appels = []
  const GATEWAY = async (profile, messages, options = {}) => {
    appels.push({ profile, messages, options })
    const toolMsgs = messages.filter(m => m.role === 'tool')
    if (toolMsgs.length === 0) return reponse({ content: '', tool_calls: [
      appel('c1', 'ecrire_fichier', { chemin: rel, contenu: 'preuve outil reel' }),
      appel('c2', 'executer_commande', { commande: 'node -e "console.log(6*7)"' }),
    ] })
    if (toolMsgs.length === 2) return reponse({ content: '', tool_calls: [appel('c3', 'lire_fichier', { chemin: rel })] })
    const lu = toolMsgs.find(m => m.name === 'lire_fichier')?.content || ''
    return reponse({ content: 'Fichier écrit, relu (' + lu.trim() + ') et commande exécutée.' })
  }
  try {
    const r = await chat({ DB, GATEWAY }, 'Écris ce fichier puis lance le calcul.')
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 400))
    assert.equal(r.json.ok, true)
    const msg = r.json.message
    assert.equal(msg.role, 'assistant')
    assert.equal(msg.kind, 'chat')
    assert.match(msg.body, /Fichier écrit, relu \(preuve outil reel\)/)
    assert.equal(msg.model, 'deepseek/deepseek-v4.1-flash')
    const tools = msg.meta.tools
    assert.deepEqual(tools.map(t => t.outil), ['ecrire_fichier', 'executer_commande', 'lire_fichier'])
    assert.ok(tools.every(t => t.ok && t.resume && t.ms >= 0 && t.execution_id && t.etape_id), 'chaque outil est tracé avec résultat')
    assert.match(tools[1].resume, /code 0 · 42/)
    assert.ok(existsSync(rel), 'le fichier existe réellement sur le disque')
    assert.equal(readFileSync(rel, 'utf8'), 'preuve outil reel')
    // Le premier appel porte bien les outils, le profil de l'agent et sa session isolée.
    const fiche = await (await worker.fetch(new Request('https://local/api/ville/personnages?id=taizi'), { DB })).json()
    assert.equal(appels[0].profile, fiche.personnage.profile ?? 0)
    assert.equal(appels[0].options.session, 'ville-taizi')
    assert.ok(appels[0].options.tools.some(t => t.function.name === 'executer_commande'))
    assert.match(appels[0].messages[0].content, /Message du propriétaire : Écris ce fichier/)
    // Trace en base : étapes OpenClaw + exécutions, visibles dans le fil rechargé.
    const etapes = DB.prepare("SELECT outil,ok FROM ville_openclaw_etapes WHERE agent='taizi' ORDER BY id").all().results
    assert.deepEqual(etapes.map(e => e.outil), ['ecrire_fichier', 'executer_commande', 'lire_fichier'])
    assert.ok(etapes.every(e => Number(e.ok) === 1))
    const session = DB.prepare("SELECT * FROM ville_openclaw_sessions WHERE id='ville-taizi'").first()
    assert.ok(session && session.statut === 'termine')
    const fil = await worker.fetch(new Request('https://local/api/ville/messages?channel=person:taizi'), { DB })
    const messages = (await fil.json()).messages
    assert.equal(messages.at(-1).meta.tools.length, 3)
    // Budget compteur : aucune exécution bloquée, le chat a bien eu lieu malgré plafond 0.
    const budget = await (await worker.fetch(new Request('https://local/api/ville/budget'), { DB })).json()
    assert.equal(budget.counts.agentsBloques, 0)
  } finally { rmSync(rel, { force: true }) }
})

test('Agent OpenClaw · sans appels natifs, le modèle pilote les outils par JSON (recherche web et page réelles simulées)', async () => {
  const DB = openDB(':memory:')
  const vraiFetch = globalThis.fetch
  let tours = 0
  globalThis.fetch = async (url, init) => {
    const u = String(url)
    if (u.includes('lite.duckduckgo.com')) return new Response(`<a rel="nofollow" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://exemple.test/page')}" class='result-link'>Page test</a><td class='result-snippet'>Extrait réel de test</td>`, { status: 200, headers: { 'content-type': 'text/html' } })
    if (u === 'https://exemple.test/page') return new Response('<html><head><title>Horaires du musée</title></head><body><script>x()</script><p>Ouvert de 9 h à 18 h.</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    return vraiFetch(url, init)
  }
  const GATEWAY = async () => {
    tours++
    if (tours === 1) return reponse({ content: JSON.stringify({ outil: 'recherche_web', arguments: { requete: 'horaires musee test' } }) })
    if (tours === 2) return reponse({ content: JSON.stringify({ outil: 'lire_page', arguments: { url: 'https://exemple.test/page' } }) })
    return reponse({ content: 'La page réelle indique : ouvert de 9 h à 18 h.' })
  }
  try {
    const r = await chat({ DB, GATEWAY }, 'Cherche les horaires sur le web.')
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 400))
    assert.match(r.json.message.body, /ouvert de 9 h à 18 h/)
    const tools = r.json.message.meta.tools
    assert.deepEqual(tools.map(t => t.outil), ['recherche_web', 'lire_page'])
    assert.ok(tools.every(t => t.ok))
    assert.match(tools[0].resume, /1 résultat\(s\) web/)
    assert.match(tools[1].resume, /Horaires du musée/)
    assert.equal(tours, 3)
  } finally { globalThis.fetch = vraiFetch }
})

test('Agent OpenClaw · délégation à un sous-agent réel avec sa propre session et sa trace', async () => {
  const DB = openDB(':memory:')
  const vus = []
  const GATEWAY = async (profile, messages, options = {}) => {
    const prompt = String(messages[0].content)
    vus.push({ profile, session: options.session, prompt })
    if (prompt.startsWith('Tu es Taizi')) {
      const outil = messages.find(m => m.role === 'tool')
      if (!outil) return reponse({ content: '', tool_calls: [appel('d1', 'sous_agent', { mission: 'Vérifie la version du projet.', agent: 'gongbu' })] })
      return reponse({ content: 'Rapport du sous-agent : ' + outil.content.slice(0, 160) })
    }
    if (!messages.some(m => m.role === 'tool') && !/Réponse de/.test(prompt)) return reponse({ content: '', tool_calls: [appel('s1', 'lire_fichier', { chemin: 'package.json' })] })
    const lu = messages.find(m => m.role === 'tool')?.content || ''
    return reponse({ content: 'Version vérifiée : ' + (JSON.parse(lu).version || 'inconnue') })
  }
  const r = await chat({ DB, GATEWAY }, 'Demande à Gongbu de vérifier la version du projet.')
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 400))
  assert.match(r.json.message.body, /Version vérifiée : 0\.1\.0/)
  const tools = r.json.message.meta.tools
  assert.equal(tools[0].outil, 'sous_agent')
  assert.equal(tools[0].ok, true)
  assert.match(tools[0].args.mission, /Vérifie la version/)
  assert.ok(vus.some(v => /^sous-taizi-gongbu-\d+$/.test(v.session) && v.prompt.startsWith('Tu es Gongbu')), 'le sous-agent a sa propre session')
  const etapes = DB.prepare("SELECT agent,outil FROM ville_openclaw_etapes ORDER BY id").all().results
  assert.deepEqual(etapes.map(e => e.agent + ':' + e.outil), ['gongbu:lire_fichier', 'taizi:sous_agent'])
})

test('Agent OpenClaw · mémoire écrite puis relue par l’outil, et compétence chargée depuis le catalogue', async () => {
  const DB = openDB(':memory:')
  let tours = 0
  const GATEWAY = async (profile, messages) => {
    tours++
    if (tours === 1) return reponse({ content: '', tool_calls: [appel('m1', 'memoire_ecrire', { texte: 'Le code projet est IDLE-42.' })] })
    if (tours === 2) return reponse({ content: '', tool_calls: [appel('m2', 'memoire_lire', { requete: 'IDLE-42' })] })
    return reponse({ content: 'Retenu : ' + (messages.at(-1).content || '') })
  }
  const r = await chat({ DB, GATEWAY }, 'Retiens le code projet IDLE-42 dans ta mémoire.')
  assert.equal(r.status, 200)
  assert.match(r.json.message.body, /IDLE-42/)
  assert.deepEqual(r.json.message.meta.tools.map(t => t.outil), ['memoire_ecrire', 'memoire_lire'])
  assert.ok(r.json.message.meta.tools[1].resume.includes('1 souvenir'))
  assert.ok((r.json.message.meta.competences || []).includes('memoire'), 'compétence mémoire chargée')
  const memoire = DB.prepare("SELECT body FROM ville_memoire WHERE personnage='taizi' AND kind='longue' ORDER BY id DESC LIMIT 1").first()
  assert.match(memoire.body, /IDLE-42/)
})
