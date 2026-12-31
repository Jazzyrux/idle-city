import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { createProviderGateway, createGatewayRuntime, inferenceGatewayFromEnv, loadInferenceConfig, bassinPourAgent, coutDirectionUsd } from '../scripts/inference.mjs'
import { writeOpenClawProfile } from '../scripts/openclaw-profile.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const CONFIG = loadInferenceConfig()
const FREE = [
  { name: 'sandbase', baseUrl: 'https://sandbase.example/v1', model: 'sandbase-free', apiKey: 'cle-sandbase', cooldownSeconds: 60 },
  { name: 'orcarouter', baseUrl: 'https://orcarouter.example/v1', model: 'orcarouter-free', apiKey: 'cle-orcarouter', cooldownSeconds: 60 },
  { name: 'tokenharbor', baseUrl: 'https://tokenharbor.example/v1', model: 'tokenharbor-free', apiKey: 'cle-tokenharbor', cooldownSeconds: 60 },
  { name: 'vaaya', baseUrl: 'https://vaaya.example/v1', model: 'vaaya-free', apiKey: 'cle-vaaya', cooldownSeconds: 60 },
]
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions'
const reponseLibre = texte => Response.json({ model: 'brut', choices: [{ message: { role: 'assistant', content: texte } }] })
const reponseDeepseek = (texte = 'ok direction', usage = { prompt_tokens: 100, completion_tokens: 50 }) => Response.json({
  model: 'deepseek-flash', choices: [{ message: { role: 'assistant', content: texte } }], usage,
})

test('Bassins · configuration unique : rôles de direction modifiables, modèle et prix DeepSeek, rotation gratuite', () => {
  assert.ok(CONFIG?.bassins?.direction && CONFIG?.bassins?.micro, 'deploiement/providers.json décrit les deux bassins')
  const d = CONFIG.bassins.direction
  for (const role of ['maire', 'ministre', 'RH']) assert.ok(d.roles.some(r => r.toLowerCase() === role.toLowerCase()), `rôle de direction configurable : ${role}`)
  assert.ok(Array.isArray(d.agents) && d.agents.includes('taizi') && d.agents.includes('libu_hr'))
  assert.equal(d.fournisseur.baseUrl, 'https://api.deepseek.com')
  assert.equal(d.fournisseur.model, 'deepseek-flash')
  assert.equal(d.fournisseur.modele_servi, 'DeepSeek-V4.1-Flash-1214')
  assert.equal(d.fournisseur.cle_env, 'DEEPSEEK_API_KEY')
  assert.deepEqual(d.fournisseur.prix_usd_par_million_tokens, { entree: 0.15, sortie: 0.60, cache_hit: 0.003 })
  assert.deepEqual(CONFIG.bassins.micro.fournisseurs_gratuits, ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya'])
  assert.equal(CONFIG.bassins.micro.cooldown_seconds, 60)
  assert.deepEqual(CONFIG.bassins.micro.kinds, ['robot', 'sous-agent'])
  // Classement par rôle/agent uniquement.
  assert.equal(bassinPourAgent({ id: 'taizi', role: "Prince héritier · point d'entrée" }, CONFIG), 'direction')
  assert.equal(bassinPourAgent({ id: 'libu_hr', role: 'Ministère du personnel et des agents' }, CONFIG), 'direction')
  assert.equal(bassinPourAgent({ id: 'hubu', role: 'Ministère des données, des budgets et des rapports' }, CONFIG), 'direction')
  assert.equal(bassinPourAgent({ id: 'forge', role: 'Chef du bureau des bases', chef: true }, CONFIG), 'micro', 'un chef opérationnel hors noyau reste micro')
  assert.equal(bassinPourAgent({ id: 'nova', role: 'Coordinatrice de la ville', chef: true }, CONFIG), 'direction')
  assert.equal(bassinPourAgent({ id: 'zaochao', role: 'Veille quotidienne et synthèse' }, CONFIG), 'micro')
  assert.equal(bassinPourAgent({ id: 'ultron', role: 'Contrôleur des preuves' }, CONFIG), 'micro')
  assert.equal(bassinPourAgent({ id: 'sous-1', role: 'Chef de bureau', kind: 'sous-agent', chef: true }, CONFIG), 'micro', 'un sous-agent reste micro-worker')
  assert.equal(bassinPourAgent({ id: 'robot-1', role: 'Chef de service', kind: 'robot' }, CONFIG), 'micro', 'un robot reste micro-worker')
  assert.equal(bassinPourAgent({}, CONFIG), 'micro', 'tâche ponctuelle sans agent : micro')
  // La liste est une donnée modifiable : retirer RH et l'agent explicite envoie libu_hr vers le micro.
  const modifiee = JSON.parse(JSON.stringify(CONFIG))
  modifiee.bassins.direction.roles = modifiee.bassins.direction.roles.filter(r => !/rh|ressources humaines/i.test(r))
  modifiee.bassins.direction.agents = modifiee.bassins.direction.agents.filter(a => a !== 'libu_hr')
  assert.equal(bassinPourAgent({ id: 'libu_hr', role: 'Agent des ressources humaines' }, modifiee), 'micro')
  assert.equal(bassinPourAgent({ id: 'libu_hr', role: 'Agent des ressources humaines' }, CONFIG), 'direction')
})

test('Bassins · routage par rôle/agent : direction → DeepSeek payant, micro → rotation gratuite, jamais par taille de prompt', async () => {
  const DB = openDB(':memory:')
  const appels = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    appels.push({ url, model: body.model, auth: init.headers.authorization, taille: JSON.stringify(body.messages).length })
    if (url === DEEPSEEK_URL) return reponseDeepseek('Direction servie par DeepSeek.')
    return reponseLibre('Micro servi par le gratuit.')
  }
  const gateway = createProviderGateway({ providers: FREE, db: DB, config: CONFIG, env: { DEEPSEEK_API_KEY: 'sk-test-direction' }, fetchImpl })
  for (const agent of ['taizi', 'libu_hr', 'hubu']) {
    const r = await gateway(0, [{ role: 'user', content: 'x' }], { agent })
    assert.equal(r.status, 200)
    assert.equal((await r.json()).model, 'deepseek/deepseek-flash', `${agent} est un rôle de direction`)
  }
  assert.equal(appels.length, 3)
  assert.ok(appels.every(a => a.url === DEEPSEEK_URL && a.model === 'deepseek-flash' && a.auth === 'Bearer sk-test-direction'))
  // Micro-worker avec un prompt très long : reste sur le gratuit, la taille n'est jamais un critère.
  const grandPrompt = 'contexte '.repeat(3000)
  const rm = await gateway(0, [{ role: 'user', content: grandPrompt }], { agent: 'zaochao' })
  assert.equal(rm.status, 200)
  assert.equal((await rm.json()).model, 'sandbase/sandbase-free')
  const dernier = appels.at(-1)
  assert.equal(dernier.url, 'https://sandbase.example/v1/chat/completions')
  assert.equal(dernier.auth, 'Bearer cle-sandbase')
  assert.equal(dernier.model, 'sandbase-free')
  assert.ok(dernier.taille > grandPrompt.length)
  assert.equal(appels.length, 4)
  // Tâche ponctuelle sans agent (DESK/WORK) : micro.
  const sansAgent = await gateway(0, [{ role: 'user', content: 'tâche ponctuelle' }])
  assert.equal((await sansAgent.json()).model, 'sandbase/sandbase-free')
  assert.equal(appels.length, 5)
  // Sous-agent réel en base, même avec un titre d'encadrement : micro-worker.
  DB.prepare('INSERT INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)')
    .bind('sous-test', JSON.stringify({ id: 'sous-test', role: 'Chef de bureau délégué', kind: 'sous-agent', chef: true }), 'ready', 'auto', Date.now(), Date.now()).run()
  const rs = await gateway(0, [{ role: 'user', content: 'x' }], { agent: 'sous-test' })
  assert.equal((await rs.json()).model, 'sandbase/sandbase-free')
  assert.equal(appels.length, 6)
  // Agent inconnu : micro par défaut, aucun plantage.
  const ri = await gateway(0, [{ role: 'user', content: 'x' }], { agent: 'inconnu' })
  assert.equal(ri.status, 200)
  assert.equal((await ri.json()).model, 'sandbase/sandbase-free')
  assert.equal(appels.filter(a => a.url === DEEPSEEK_URL).length, 3, 'seuls les trois rôles de direction ont appelé le payant')
})

test('Bassins · micro : rotation sandbase → orcarouter → tokenharbor → vaaya, attente si aucun gratuit, jamais le payant', async () => {
  let now = Date.parse('2026-12-29T10:00:00.000Z')
  const DB = openDB(':memory:')
  const appels = []
  let essaisGratuits = 0
  const fetchImpl = async url => {
    appels.push(url)
    if (url === DEEPSEEK_URL) return reponseDeepseek('Direction pendant que le micro attend.')
    essaisGratuits++
    if (essaisGratuits <= 4) return new Response(JSON.stringify({ error: { message: 'quota gratuit épuisé' } }), { status: 429, headers: { 'content-type': 'application/json' } })
    return reponseLibre('gratuit revenu')
  }
  const gateway = createProviderGateway({ providers: FREE, db: DB, config: CONFIG, env: { DEEPSEEK_API_KEY: 'sk-test' }, now: () => now, fetchImpl })
  const r1 = await gateway(0, [{ role: 'user', content: 'micro' }], { agent: 'zaochao' })
  assert.equal(r1.status, 503)
  const e1 = await r1.json()
  assert.match(e1.error.message, /tous les fournisseurs sont épuisés/)
  assert.match(e1.error.message, /bassin micro en attente, aucun repli sur le bassin payant/)
  assert.deepEqual(appels, [
    'https://sandbase.example/v1/chat/completions',
    'https://orcarouter.example/v1/chat/completions',
    'https://tokenharbor.example/v1/chat/completions',
    'https://vaaya.example/v1/chat/completions',
  ], 'rotation actuelle dans l’ordre, cooldown 60 s')
  assert.equal(appels.filter(u => u === DEEPSEEK_URL).length, 0, 'aucun appel payant pour un micro-worker')
  // Pendant le repos, la tâche micro attend : aucun nouvel appel, aucun payant.
  now += 30000
  const r2 = await gateway(0, [{ role: 'user', content: 'encore micro' }], { agent: 'zaochao' })
  assert.equal(r2.status, 503)
  assert.match((await r2.json()).error.message, /en repos encore 30 s/)
  assert.equal(appels.length, 4)
  // Après les 60 s de cooldown, le premier gratuit redevient éligible.
  now += 30001
  const r3 = await gateway(0, [{ role: 'user', content: 'micro après repos' }], { agent: 'zaochao' })
  assert.equal(r3.status, 200)
  assert.equal((await r3.json()).model, 'sandbase/sandbase-free')
  assert.equal(appels.at(-1), 'https://sandbase.example/v1/chat/completions')
  // Le bassin direction payant reste séparé et fonctionne pendant que le micro est à sec.
  const r4 = await gateway(0, [{ role: 'user', content: 'direction' }], { agent: 'taizi' })
  assert.equal(r4.status, 200)
  assert.equal((await r4.json()).model, 'deepseek/deepseek-flash')
  assert.equal(appels.at(-1), DEEPSEEK_URL)
  const rows = Object.fromEntries(DB.prepare('SELECT * FROM ville_inference_bassins').all().results.map(r => [r.bassin, r]))
  assert.equal(rows.micro.appels, 5, '4 appels gratuits épuisés + 1 appel gratuit réussi')
  assert.equal(rows.micro.appels_ok, 1)
  assert.equal(rows.micro.echecs, 4)
  assert.equal(rows.micro.attentes, 1, 'une attente comptée pendant le repos')
  assert.equal(rows.direction.appels, 1)
  assert.equal(rows.direction.appels_ok, 1)
  assert.ok(rows.direction.cout_usd > 0, 'le coût réel payant est enregistré')
  assert.equal(rows.direction.echecs, 0)
})

test('Bassins · DEEPSEEK_API_KEY absente : la direction bascule sur le gratuit mesuré qui répond, blocage daté visible, micro intact', async () => {
  const previous = process.env.DEEPSEEK_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  try {
    const DB = openDB(':memory:')
    const appels = []
    const fetchImpl = async (url, init) => {
      appels.push(url)
      if (url === DEEPSEEK_URL) throw Error('appel payant interdit sans clé')
      return reponseLibre('micro ok')
    }
    const gateway = createProviderGateway({ providers: FREE, db: DB, config: CONFIG, env: {}, fetchImpl })
    const rd = await gateway(0, [{ role: 'user', content: 'direction sans clé' }], { agent: 'taizi' })
    assert.equal(rd.status, 200)
    assert.equal((await rd.json()).model, 'sandbase/sandbase-free')
    assert.equal(appels.length, 1)
    assert.match(appels[0], /sandbase\.example/)
    const decision = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='bascule_fournisseur' ORDER BY id DESC LIMIT 1").first()
    assert.ok(decision)
    assert.match(decision.motif, /deepseek → sandbase/)
    assert.match(decision.motif, /clé payante absente \(DEEPSEEK_API_KEY\)/)
    const rm = await gateway(0, [{ role: 'user', content: 'micro' }], { agent: 'zaochao' })
    assert.equal(rm.status, 200)
    assert.equal(appels.length, 2)
    assert.match(appels[1], /sandbase\.example/)
    // Panneau : blocage daté direction + vue des deux bassins.
    const env = { DB, GATEWAY: gateway, DEEPSEEK_API_KEY: '' }
    const b1 = (await (await worker.fetch(new Request('https://local/api/ville/openclaw/blocages'), env)).json()).blocages
    const dir1 = b1.find(b => b.code === 'direction')
    assert.ok(dir1, 'blocage daté direction présent')
    assert.ok(dir1.at > 0)
    assert.match(dir1.date, /^\d{4}-\d{2}-\d{2}T/)
    assert.match(dir1.motif, /Clé payante DeepSeek absente \(DEEPSEEK_API_KEY\)/)
    assert.ok(b1.some(b => b.code === 'telegram'), 'le blocage Telegram existant reste là')
    await new Promise(r => setTimeout(r, 15))
    const b2 = (await (await worker.fetch(new Request('https://local/api/ville/openclaw/blocages'), env)).json()).blocages
    assert.equal(b2.find(b => b.code === 'direction').at, dir1.at, 'la date du blocage direction est conservée')
    const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), env)).json()
    assert.equal(vue.bassins.direction.disponible, false)
    assert.equal(vue.bassins.direction.modele, 'deepseek-flash')
    assert.equal(vue.bassins.direction.cout_usd, 0)
    assert.equal(vue.bassins.micro.appels_gratuits, 2)
    const droits = await (await worker.fetch(new Request('https://local/api/ville/droits'), env)).json()
    const html = piecesOverviewHtml(droits, { items: [], total: 0 })
    assert.match(html, /data-openclaw-bassin="direction"/)
    assert.match(html, /data-openclaw-bassin="micro"/)
    assert.match(html, /Bassin Direction : indisponible — DEEPSEEK_API_KEY absente · deepseek · deepseek-flash \(DeepSeek-V4\.1-Flash-1214\)/)
    assert.match(html, /Bassin Micro-workers : rotation gratuite sandbase → orcarouter → tokenharbor → vaaya · cooldown 60 s · 2 appel\(s\) gratuit\(s\)/)
    assert.match(html, /data-openclaw-blocage="direction"/)
    // Avec la clé payante : direction disponible, blocage direction retiré.
    const envCle = { ...env, DEEPSEEK_API_KEY: 'sk-test' }
    const vue2 = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), envCle)).json()
    assert.equal(vue2.bassins.direction.disponible, true)
    assert.equal(vue2.blocages.some(b => b.code === 'direction'), false)
  } finally {
    if (previous == null) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previous
  }
})

test('Bassins · coût réel par bassin : direction en $ depuis l’usage DeepSeek, micro en nombre d’appels gratuits', async () => {
  const DB = openDB(':memory:')
  const usages = [
    { prompt_tokens: 1000000, completion_tokens: 1000000, prompt_cache_hit_tokens: 500000, prompt_cache_miss_tokens: 500000 },
    { prompt_tokens: 200, completion_tokens: 100 },
  ]
  const appels = []
  const fetchImpl = async url => {
    appels.push(url)
    if (url === DEEPSEEK_URL) return reponseDeepseek('ok', usages.shift())
    if (url.includes('sandbase') && appels.filter(u => u.includes('sandbase')).length === 1) return new Response('quota', { status: 429 })
    return reponseLibre('gratuit')
  }
  const gateway = createProviderGateway({ providers: FREE, db: DB, config: CONFIG, env: { DEEPSEEK_API_KEY: 'sk-prix' }, fetchImpl })
  assert.equal((await gateway(0, [{ role: 'user', content: '1' }], { agent: 'taizi' })).status, 200)
  assert.equal((await gateway(0, [{ role: 'user', content: '2' }], { agent: 'libu_hr' })).status, 200)
  assert.equal((await gateway(0, [{ role: 'user', content: 'micro 1' }], { agent: 'zaochao' })).status, 200)
  assert.equal((await gateway(0, [{ role: 'user', content: 'micro 2' }], { agent: 'zaochao' })).status, 200)
  // micro 1 : sandbase 429 + orcarouter ok = 2 appels gratuits ; micro 2 : sandbase ok = 1 → 3.
  const rowD = DB.prepare("SELECT * FROM ville_inference_bassins WHERE bassin='direction'").first()
  const attendu = 0.6765 + 0.00009
  assert.ok(Math.abs(rowD.cout_usd - attendu) < 1e-9, `coût réel ${rowD.cout_usd} = ${attendu}`)
  assert.equal(rowD.appels, 2)
  assert.equal(rowD.appels_ok, 2)
  assert.equal(rowD.tokens_entree, 1000200)
  assert.equal(rowD.tokens_sortie, 1000100)
  assert.equal(rowD.tokens_cache, 500000)
  const rowM = DB.prepare("SELECT * FROM ville_inference_bassins WHERE bassin='micro'").first()
  assert.equal(rowM.appels, 3)
  assert.equal(rowM.appels_ok, 2)
  assert.equal(rowM.echecs, 1)
  // Panneau et API : $ direction et appels gratuits micro.
  const env = { DB, GATEWAY: gateway, DEEPSEEK_API_KEY: 'sk-prix' }
  const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw/bassins'), env)).json()
  assert.equal(vue.direction.disponible, true)
  assert.equal(vue.direction.appels, 2)
  assert.ok(Math.abs(vue.direction.cout_usd - attendu) < 1e-9)
  assert.equal(vue.micro.appels_gratuits, 3)
  const droits = await (await worker.fetch(new Request('https://local/api/ville/droits'), env)).json()
  const html = piecesOverviewHtml(droits, { items: [], total: 0 })
  assert.match(html, /Bassin Direction : disponible · deepseek · deepseek-flash \(DeepSeek-V4\.1-Flash-1214\) · 2 appel\(s\) · coût payant \$0\.676590/)
  assert.match(html, /3 appel\(s\) gratuit\(s\)/)
  // Coût unitaire : 0,5 M entrée non cache + 0,5 M cache + 1 M sortie.
  const c = coutDirectionUsd({ prompt_tokens: 1000000, completion_tokens: 1000000, prompt_cache_hit_tokens: 500000, prompt_cache_miss_tokens: 500000 }, { entree: 0.15, sortie: 0.60, cache_hit: 0.003 })
  assert.ok(Math.abs(c.cout_usd - 0.6765) < 1e-12)
  assert.equal(coutDirectionUsd(undefined, {}), null)
})

test('Bassins · le chat réel d’un agent de direction consomme DeepSeek payant, un micro-worker reste sur le gratuit', async () => {
  const previous = process.env.DEEPSEEK_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  try {
    const DB = openDB(':memory:')
    const appels = []
    const fetchImpl = async url => {
      appels.push(url)
      if (url === DEEPSEEK_URL) return reponseDeepseek('Réponse direction réelle.', { prompt_tokens: 300, completion_tokens: 80 })
      return reponseLibre('Réponse micro réelle.')
    }
    const env = { DB, DEEPSEEK_API_KEY: 'sk-chat' }
    env.GATEWAY = createProviderGateway({ providers: FREE, db: DB, config: CONFIG, env, fetchImpl })
    const chat = async (agent, text) => {
      const r = await worker.fetch(new Request('https://local/api/ville/chat', {
        method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ channel: 'person:' + agent, text }),
      }), env)
      return { status: r.status, json: await r.json() }
    }
    const dir = await chat('taizi', 'Pilote la ville.')
    assert.equal(dir.status, 200, JSON.stringify(dir.json).slice(0, 300))
    assert.equal(dir.json.message.model, 'deepseek/deepseek-flash')
    assert.equal(dir.json.message.body, 'Réponse direction réelle.')
    assert.equal(appels.at(-1), DEEPSEEK_URL)
    const micro = await chat('zaochao', 'Veille rapide.')
    assert.equal(micro.status, 200, JSON.stringify(micro.json).slice(0, 300))
    assert.equal(micro.json.message.model, 'sandbase/sandbase-free')
    assert.equal(micro.json.message.body, 'Réponse micro réelle.')
    assert.match(appels.at(-1), /sandbase\.example/)
    const rowD = DB.prepare("SELECT * FROM ville_inference_bassins WHERE bassin='direction'").first()
    assert.equal(rowD.appels, 1, 'une seule requête payante pour la réponse direction')
    assert.ok(rowD.cout_usd > 0)
    const rowM = DB.prepare("SELECT * FROM ville_inference_bassins WHERE bassin='micro'").first()
    assert.equal(rowM.appels, 1)
    assert.equal(rowM.appels_ok, 1)
  } finally {
    if (previous == null) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previous
  }
})

test('Bassins · inferenceGatewayFromEnv branche la config deployée et la clé DEEPSEEK_API_KEY', async () => {
  const DB = openDB(':memory:')
  const env = { IDLE_INFERENCE_PROVIDERS: JSON.stringify(FREE), DEEPSEEK_API_KEY: 'sk-env' }
  const appels = []
  const gateway = inferenceGatewayFromEnv(env, { db: DB, fetchImpl: async (url, init) => {
    appels.push({ url, auth: init.headers.authorization })
    if (url === DEEPSEEK_URL) return reponseDeepseek('env direction')
    return reponseLibre('env micro')
  } })
  assert.ok(gateway)
  assert.equal((await (await gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })).json()).model, 'deepseek/deepseek-flash')
  assert.equal((await (await gateway(0, [{ role: 'user', content: 'x' }], { agent: 'zaochao' })).json()).model, 'sandbase/sandbase-free')
  assert.deepEqual(appels.map(a => a.url), [DEEPSEEK_URL, 'https://sandbase.example/v1/chat/completions'])
  assert.deepEqual(appels.map(a => a.auth), ['Bearer sk-env', 'Bearer cle-sandbase'])
  const statut = gateway.status()
  assert.equal(statut.bassins.direction.disponible, true)
  assert.equal(statut.bassins.direction.modele, 'deepseek-flash')
  assert.equal(statut.bassins.micro.appels_gratuits, 1)
  assert.equal(gateway.status().allCooling, false)
  // Sans IDLE_INFERENCE_PROVIDERS : ancien chemin inchangé, aucun gateway.
  assert.equal(inferenceGatewayFromEnv({ DEEPSEEK_API_KEY: 'sk-seule' }), null)
})

test('Bassins · mesuré au démarrage : 402/503 écartés, orcarouter sain en primaire du profil, modele_effectif réel et journal HTTP', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-profil-mesure-'))
  try {
    const DB = openDB(':memory:')
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      if (url === DEEPSEEK_URL) return new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), { status: 402, headers: { 'content-type': 'application/json' } })
      if (url.includes('sandbase')) return new Response(JSON.stringify({ error: { message: 'server overloaded' } }), { status: 503, headers: { 'content-type': 'application/json' } })
      if (url.includes('orcarouter')) return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Réponse réelle orcarouter.' } }] })
      if (url.includes('tokenharbor')) return new Response(JSON.stringify({ error: { message: 'free allowance used' } }), { status: 429, headers: { 'content-type': 'application/json' } })
      if (url.includes('vaaya')) return new Response(JSON.stringify({ error: { message: 'free_daily_limit' } }), { status: 429, headers: { 'content-type': 'application/json' } })
      return new Response('panne', { status: 500 })
    }
    const env = { DEEPSEEK_API_KEY: 'sk-direction-402', IDLE_INFERENCE_PROVIDERS: JSON.stringify(FREE) }
    const rt = createGatewayRuntime({ db: DB, env, fetchImpl })
    await rt.refresh('demarrage', 'test')
    const sonde = await rt.mesurerFournisseurs({ auteur: 'demarrage' })
    assert.equal(sonde.mesures.find(m => m.fournisseur === 'deepseek').http, 402)
    assert.equal(sonde.mesures.find(m => m.fournisseur === 'sandbase').http, 503)
    assert.equal(sonde.mesures.find(m => m.fournisseur === 'orcarouter').http, 200)
    assert.equal(sonde.mesures.find(m => m.fournisseur === 'tokenharbor').http, 429)
    assert.equal(rt.modeleBassin('direction'), 'orcarouter-free', 'le modèle effectif est celui qui a répondu à la mesure')
    assert.equal(rt.modeleBassin('micro'), 'orcarouter-free')

    // Le profil régénéré ne met ni le payant 402 ni les gratuits 503/429 en primaire.
    const oc = rt.openclawConfig()
    assert.equal(oc.direction.mesure.http, 402)
    assert.equal(oc.micro.find(p => p.nom === 'orcarouter').mesure.ok, true)
    const { config } = writeOpenClawProfile(dir, {
      env: {}, providers: oc, agents: [{ id: 'taizi', basin: 'direction' }, { id: 'zaochao', basin: 'micro' }],
      telegram: { token: '123:abc', chatId: '42' }, realEngine: true,
    })
    assert.equal(config.agents.entries.taizi.model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(config.agents.entries.zaochao.model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(JSON.parse(readFileSync(join(dir, 'openclaw.json'), 'utf8')).agents.entries.taizi.model.primary, 'micro_orcarouter/orcarouter-free')
    const journalMesure = DB.prepare("SELECT * FROM ville_gateway_journal WHERE action='mesure_fournisseurs' ORDER BY id DESC LIMIT 1").first()
    assert.ok(journalMesure)
    assert.match(journalMesure.detail, /deepseek : HTTP 402/)
    assert.match(journalMesure.detail, /sandbase : HTTP 503/)
    assert.match(journalMesure.detail, /orcarouter : HTTP 200/)

    // Appel réel de Taizi : la direction bascule avec le code HTTP réel et le modèle effectif suit.
    const r = await rt.gateway(0, [{ role: 'user', content: 'Pilote la ville.' }], { agent: 'taizi' })
    assert.equal(r.status, 200)
    assert.equal((await r.json()).model, 'orcarouter/orcarouter-free')
    const bascule = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='bascule_fournisseur' ORDER BY id DESC LIMIT 1").first()
    assert.ok(bascule)
    assert.match(bascule.motif, /deepseek → orcarouter/)
    assert.match(bascule.motif, /HTTP 402 \(crédit épuisé\)/)
    assert.match(bascule.motif, /sandbase : HTTP 503 \(erreur serveur\)/)
    assert.equal(DB.prepare("SELECT http FROM ville_inference_mesures WHERE fournisseur='deepseek'").first().http, 402)
    const vueAgents = await (await worker.fetch(new Request('https://local/api/ville/console/agents'), { DB, GATEWAY_CONTROL: rt })).json()
    assert.equal(vueAgents.agents.find(a => a.id === 'taizi').modele_effectif, 'orcarouter-free')
    const vueModeles = await (await worker.fetch(new Request('https://local/api/ville/console/modeles'), { DB, GATEWAY_CONTROL: rt })).json()
    assert.equal(vueModeles.direction.modele_effectif, 'orcarouter-free')
    assert.equal(vueModeles.micro.modele_effectif, 'orcarouter-free')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Bassins · un primaire mesuré 401 est écarté du profil ; si aucun fournisseur ne répond, échec honnête sans décision inventée', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-profil-401-'))
  try {
    const providers = {
      direction: { nom: 'payant-x', libelle: 'Payant X', baseUrl: 'https://payant.example/v1', modele: 'modele-x', cle: 'k', mesure: { ok: false, http: 401, at: 1 } },
      micro: [
        { nom: 'gratuit-a', baseUrl: 'https://a.example/v1', modele: 'modele-a', cle: 'ka', mesure: { ok: false, http: 503, at: 1 } },
        { nom: 'gratuit-b', baseUrl: 'https://b.example/v1', modele: 'modele-b', cle: 'kb', mesure: { ok: true, http: 200, at: 2 } },
      ],
    }
    const { config } = writeOpenClawProfile(dir, { env: {}, providers, agents: [{ id: 'taizi', basin: 'direction' }], realEngine: true })
    assert.equal(config.agents.entries.taizi.model.primary, 'micro_gratuit-b/modele-b')
    assert.ok(config.models.providers.direction, 'le fournisseur 401 reste déclaré, jamais choisi en primaire')

    const DB = openDB(':memory:')
    const gateway = createProviderGateway({
      providers: FREE, db: DB, config: CONFIG, env: { DEEPSEEK_API_KEY: 'sk-refuse' },
      fetchImpl: async url => new Response(JSON.stringify({ error: { message: 'panne' } }), { status: url === DEEPSEEK_URL ? 401 : 503, headers: { 'content-type': 'application/json' } }),
    })
    const r = await gateway(0, [{ role: 'user', content: 'Décide.' }], { agent: 'taizi' })
    assert.equal(r.status, 503)
    const data = await r.json()
    assert.equal('choices' in data, false, 'aucune réponse inventée')
    assert.match(data.error.message, /deepseek : HTTP 401 \(clé refusée\)/)
    assert.match(data.error.message, /sandbase : HTTP 503 \(erreur serveur\)/)
    assert.equal(DB.prepare("SELECT COUNT(*) n FROM ville_inference_effectifs WHERE bassin='direction'").first().n, 0)
    assert.equal(DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='bascule_fournisseur'").first().n, 0, 'aucune bascule inventée sans fournisseur qui répond')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
