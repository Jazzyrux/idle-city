import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { bassinPourAgent, createGatewayRuntime, infMigrerCleEnvVault, infSynchroniserFournisseursGratuits, loadInferenceConfig } from '../scripts/inference.mjs'
import { writeOpenClawProfile } from '../scripts/openclaw-profile.mjs'
import { agentsProfil } from '../scripts/vps.mjs'

const DS_KEY = 'sk-deepseek-routage-0001'
const FREE = [
  { name: 'sandbase', baseUrl: 'https://sandbase.example/v1', model: 'sandbase-free', apiKey: 'cle-sand-1111', cooldownSeconds: 60 },
  { name: 'orcarouter', baseUrl: 'https://orcarouter.example/v1', model: 'orcarouter-free', accounts: [
    { apiKey: 'cle-orca-2221', label: 'compte-a' }, { apiKey: 'cle-orca-2222', label: 'compte-b' },
  ], cooldownSeconds: 60 },
  { name: 'tokenharbor', baseUrl: 'https://tokenharbor.example/v1', model: 'tokenharbor-free', apiKey: 'cle-harbor-3333', cooldownSeconds: 60 },
  { name: 'vaaya', baseUrl: 'https://vaaya.example/v1', model: 'vaaya-free', apiKey: 'cle-vaaya-4444', cooldownSeconds: 60 },
  { name: 'atlas', baseUrl: 'https://atlas.example/v1', model: 'atlas-free', apiKey: 'cle-atlas-5555', cooldownSeconds: 60 },
]
const FREE_JSON = JSON.stringify(FREE)
const rows = (db, sql, ...args) => db.prepare(sql).bind(...args).all().results || []
const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first()

function reponseModele(texte, modele = 'modele') {
  return Response.json({ model: modele, choices: [{ message: { role: 'assistant', content: texte } }], usage: { prompt_tokens: 100, completion_tokens: 20 } })
}

function ajouterAgent(DB, id, role, extra = {}) {
  const data = { id, name: id, role, chef: false, model: 'auto', ...extra }
  DB.prepare('INSERT OR REPLACE INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)')
    .bind(id, JSON.stringify(data), 'ready', 'auto', Date.now(), Date.now()).run()
}

test('Routage · les gratuits de l’environnement sont semés en base avec leurs comptes, le micro reste gratuit et les outils les retrouvent', async () => {
  const DB = openDB(':memory:')
  const appels = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    const auth = init?.headers?.authorization || ''
    appels.push({ url: String(url), auth, model: body.model })
    if (String(url).startsWith('https://api.deepseek.com')) return reponseModele('Direction réelle.', 'deepseek-flash')
    if (String(url).includes('sandbase')) return new Response(JSON.stringify({ error: { message: 'server overloaded' } }), { status: 503, headers: { 'content-type': 'application/json' } })
    if (String(url).includes('orcarouter')) return reponseModele('Micro réel orcarouter.', 'orcarouter-free')
    if (String(url).includes('tokenharbor')) return new Response(JSON.stringify({ error: { message: 'free allowance used' } }), { status: 429, headers: { 'content-type': 'application/json' } })
    if (String(url).includes('vaaya')) return new Response(JSON.stringify({ error: { message: 'free_daily_limit' } }), { status: 429, headers: { 'content-type': 'application/json' } })
    if (String(url).includes('atlas')) return reponseModele('Micro réel atlas.', 'atlas-free')
    return new Response('panne', { status: 500 })
  }
  const env = { DEEPSEEK_API_KEY: DS_KEY, IDLE_INFERENCE_PROVIDERS: FREE_JSON }
  const rt = createGatewayRuntime({ db: DB, env, fetchImpl })

  // Situation prod : la migration n'a créé que DeepSeek ; les gratuits ne sont que dans l'environnement.
  const migration = await infMigrerCleEnvVault(DB, rt, env)
  assert.equal(migration.ok, true)
  assert.equal(migration.migre, true)
  assert.equal(rows(DB, 'SELECT id FROM ville_inference_fournisseurs').length, 1)
  assert.equal(one(DB, 'SELECT slug FROM ville_inference_fournisseurs').slug, 'deepseek')

  // Des agents réels, dont des micro-workers et une ancienne ligne primaire payante restée sur un micro.
  const avantAgents = rows(DB, 'SELECT id FROM ville_personnages').length
  ajouterAgent(DB, 'idle-1', 'Analyste')
  ajouterAgent(DB, 'idle-45', 'Veille quotidienne et synthèse')
  ajouterAgent(DB, 'renfort-1', 'Agent de renfort')
  ajouterAgent(DB, 'renfort-2', 'Métier terrain')
  for (const id of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'libu', 'hubu', 'bingbu', 'xingbu', 'gongbu', 'libu_hr']) {
    DB.prepare('INSERT OR REPLACE INTO ville_inference_agents_primaires(agent,fournisseur,modele,maj) VALUES(?,?,?,?)')
      .bind(id, 'deepseek', 'deepseek-flash', Date.now()).run()
  }
  DB.prepare('INSERT OR REPLACE INTO ville_inference_agents_primaires(agent,fournisseur,modele,maj) VALUES(?,?,?,?)')
    .bind('idle-1', 'deepseek', 'deepseek-flash', Date.now()).run()
  const avantPrimaires = rows(DB, 'SELECT agent FROM ville_inference_agents_primaires ORDER BY agent')
    .map(r => r.agent)

  // Synchronisation de démarrage : chaque gratuit devient une ligne réelle + ses comptes au coffre chiffré.
  const sync = await infSynchroniserFournisseursGratuits(DB, rt, env)
  assert.equal(sync.ok, true)
  assert.deepEqual([...sync.crees].sort(), ['atlas', 'orcarouter', 'sandbase', 'tokenharbor', 'vaaya'])
  assert.equal(sync.comptes_ajoutes, 6, 'un compte par clé, dont les deux comptes orcarouter')
  const fournisseurs = rows(DB, 'SELECT slug,type,actif,base_url,modele FROM ville_inference_fournisseurs ORDER BY id')
  assert.equal(fournisseurs.length, 6)
  assert.equal(fournisseurs.find(f => f.slug === 'deepseek').type, 'payant')
  for (const slug of ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya', 'atlas']) {
    const f = fournisseurs.find(x => x.slug === slug)
    assert.ok(f, 'fournisseur gratuit présent en base : ' + slug)
    assert.equal(f.type, 'gratuit')
    assert.equal(f.actif, 1)
    assert.match(f.base_url, /^https:\/\//)
    assert.match(f.modele, /-free$/)
  }
  assert.equal(rows(DB, "SELECT id FROM ville_cles_coffre WHERE fournisseur='orcarouter' AND portee='inference'").length, 2)
  for (const c of rows(DB, "SELECT fournisseur,secret_chiffre FROM ville_cles_coffre WHERE portee='inference'")) {
    assert.match(String(c.secret_chiffre), /^v1\./)
  }
  // Aucune clé en clair dans les tables, le coffre ou le journal.
  const dump = JSON.stringify([
    rows(DB, 'SELECT * FROM ville_inference_fournisseurs'), rows(DB, 'SELECT * FROM ville_cles_coffre'),
    rows(DB, 'SELECT * FROM ville_gateway_journal'),
  ])
  for (const p of FREE.flatMap(x => x.accounts ? x.accounts.map(a => a.apiKey) : [x.apiKey])) {
    assert.equal(dump.includes(p), false, 'clé absente en clair : ' + p)
  }
  assert.equal(dump.includes(DS_KEY), false)

  // Idempotence : un second démarrage n'ajoute ni ligne fournisseur ni compte.
  const sync2 = await infSynchroniserFournisseursGratuits(DB, rt, env)
  assert.deepEqual(sync2.crees, [])
  assert.equal(sync2.comptes_ajoutes, 0)
  assert.equal(rows(DB, 'SELECT id FROM ville_inference_fournisseurs').length, 6)
  assert.equal(rows(DB, "SELECT id FROM ville_cles_coffre WHERE portee='inference'").length, 7)

  // Mesure réelle au démarrage : DeepSeek 200, orcarouter 200, les autres gratuits écartés selon leur code réel.
  await rt.refresh('demarrage', 'test')
  const mesure = await rt.mesurerFournisseurs({ auteur: 'demarrage' })
  const code = nom => mesure.mesures.find(m => m.fournisseur === nom && (!m.compte || m.compte === 'principal' || m.compte === 'compte-1'))
  assert.equal(code('deepseek').http, 200)
  assert.equal(code('sandbase').http, 503)
  assert.equal(code('orcarouter').http, 200)
  assert.equal(code('tokenharbor').http, 429)
  assert.equal(code('vaaya').http, 429)
  assert.equal(code('atlas').http, 200)
  assert.equal(rt.modeleBassin('micro'), 'orcarouter-free', 'le modèle micro effectif est celui du gratuit mesuré qui répond')
  assert.deepEqual(rt.gateway.status().bassins.micro.fournisseurs, ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya', 'atlas'])

  // Tous les agents restent présents ; les primaires en base n'ont pas été supprimés.
  const infCfg = loadInferenceConfig()
  const liste = await agentsProfil(DB, infCfg)
  assert.equal(liste.length, avantAgents + 4, 'aucun agent perdu')
  assert.deepEqual(rows(DB, 'SELECT agent FROM ville_inference_agents_primaires ORDER BY agent').map(r => r.agent), avantPrimaires, 'aucune ligne primaire supprimée')
  assert.equal(liste.find(a => a.id === 'taizi').bassin, 'direction')
  assert.equal(liste.find(a => a.id === 'zhongshu').bassin, 'direction')
  assert.equal(liste.find(a => a.id === 'idle-1').bassin, 'micro')
  assert.equal(liste.find(a => a.id === 'idle-1').fournisseur, null, 'l’ancien primaire payant est ignoré pour un micro')
  for (const id of ['idle-45', 'renfort-1', 'renfort-2']) {
    assert.equal(liste.find(a => a.id === id).bassin, 'micro')
    assert.equal(liste.find(a => a.id === id).fournisseur, null)
  }

  // Profil OpenClaw réel : direction = DeepSeek payant, idle-0..95 / micro-* / métiers = gratuit mesuré.
  const dir = mkdtempSync(join(tmpdir(), 'idle-routage-gratuits-'))
  try {
    const { config } = writeOpenClawProfile(dir, {
      env: {}, providers: rt.openclawConfig(), agents: liste, telegram: { token: '123:abc', chatId: '42' }, realEngine: true,
    })
    const entries = config.agents.entries
    assert.equal(entries.taizi.model.primary, 'direction/deepseek-flash')
    assert.equal(entries.zhongshu.model.primary, 'direction/deepseek-flash')
    assert.equal(entries.hubu.model.primary, 'direction/deepseek-flash')
    assert.equal(entries['idle-0'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(entries['idle-95'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(entries['micro-0'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(entries['idle-1'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(entries['idle-45'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(entries['renfort-1'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(entries['renfort-2'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(JSON.parse(readFileSync(join(dir, 'openclaw.json'), 'utf8')).agents.entries['idle-0'].model.primary, 'micro_orcarouter/orcarouter-free')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  // Appels réels : la direction consomme DeepSeek, un micro avec ancien primaire payant reste sur orcarouter.
  appels.length = 0
  const rDir = await rt.gateway(0, [{ role: 'user', content: 'Pilote la ville.' }], { agent: 'taizi' })
  assert.equal(rDir.status, 200)
  assert.equal((await rDir.json()).model, 'deepseek/deepseek-flash')
  assert.match(appels.at(-1).url, /^https:\/\/api\.deepseek\.com/)
  assert.equal(appels.at(-1).auth, 'Bearer ' + DS_KEY)
  appels.length = 0
  const rMicro = await rt.gateway(0, [{ role: 'user', content: 'Veille.' }], { agent: 'idle-1' })
  assert.equal(rMicro.status, 200)
  assert.equal((await rMicro.json()).model, 'orcarouter/orcarouter-free')
  assert.match(appels.at(-1).url, /orcarouter\.example/)
  assert.equal(appels.some(a => a.url.includes('api.deepseek.com')), false, 'aucun appel payant pour un agent micro')

  // Outils réels : plus de 404 sur orcarouter/atlas, plus de 409 sur modele_changer micro.
  const chgVille = await rt.fournisseurChanger({ agent: 'ville', fournisseur: 'orcarouter', modele: 'orcarouter-free' }, 'taizi')
  assert.equal(chgVille.ok, true, JSON.stringify(chgVille))
  assert.equal(chgVille.status, undefined)
  assert.equal(chgVille.bassin, 'micro')
  const chgAgent = await rt.fournisseurChanger({ agent: 'idle-45', fournisseur: 'atlas' }, 'taizi')
  assert.equal(chgAgent.ok, true, JSON.stringify(chgAgent))
  assert.equal(chgAgent.fournisseur.slug, 'atlas')
  assert.equal(chgAgent.bassin, 'micro')
  const changeModele = await rt.modeleChangerOutil({ bassin: 'micro', fournisseur: 'orcarouter' }, 'taizi')
  assert.equal(changeModele.ok, true, JSON.stringify(changeModele))
  assert.equal(changeModele.bassin, 'micro')
  assert.equal(changeModele.fournisseur, 'orcarouter')
  assert.equal(one(DB, "SELECT modele FROM ville_inference_modeles WHERE bassin='micro'").modele, 'orcarouter-free')

  // Changement ville-wide vers DeepSeek : seul le bassin direction change ; le micro reste gratuit.
  const chgDeepseek = await rt.fournisseurChanger({ agent: 'ville', fournisseur: 'deepseek', modele: 'deepseek-flash' }, 'taizi')
  assert.equal(chgDeepseek.ok, true, JSON.stringify(chgDeepseek))
  assert.equal(chgDeepseek.bassin, 'direction')
  assert.equal(rows(DB, 'SELECT id FROM ville_inference_fournisseurs').length, 6, 'aucun fournisseur supprimé')
  const listeApres = await agentsProfil(DB, infCfg)
  assert.equal(listeApres.find(a => a.id === 'taizi').bassin, 'direction')
  assert.equal(listeApres.find(a => a.id === 'idle-45').bassin, 'micro')
  assert.equal(rows(DB, 'SELECT id FROM ville_personnages').length, avantAgents + 4, 'aucun agent perdu après changement ville-wide')
  const dir2 = mkdtempSync(join(tmpdir(), 'idle-routage-gratuits-2-'))
  try {
    const { config } = writeOpenClawProfile(dir2, {
      env: {}, providers: rt.openclawConfig(), agents: listeApres, telegram: { token: '123:abc', chatId: '42' }, realEngine: true,
    })
    assert.equal(config.agents.entries.taizi.model.primary, 'direction/deepseek-flash')
    assert.equal(config.agents.entries['idle-0'].model.primary, 'micro_orcarouter/orcarouter-free')
    assert.equal(config.agents.entries['idle-45'].model.primary, 'micro_atlas/atlas-free', 'le primaire gratuit choisi pour cet agent reste gratuit')
    assert.ok(Object.entries(config.agents.entries).every(([id, e]) => id === 'taizi' || ["zhongshu", "menxia", "shangshu", "libu", "hubu", "bingbu", "xingbu", "gongbu", "libu_hr", "main"].includes(id) || !String(e.model?.primary || '').startsWith('direction/')), 'seuls les agents de direction utilisent le payant')
  } finally {
    rmSync(dir2, { recursive: true, force: true })
  }
})

test('Routage · 248 agents de la ville : seuls les 12 rôles de tête restent en direction, les renforts et métiers restent micro et ne prennent jamais le payant sans gratuit', async () => {
  const DB = openDB(':memory:')
  const cfg = loadInferenceConfig()
  DB.prepare('DELETE FROM ville_personnages').run()
  const noyau = ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'libu', 'bingbu', 'xingbu', 'gongbu', 'libu_hr', 'main', 'nova']
  const roles = {
    taizi: "Prince héritier · point d'entrée", zhongshu: 'Département de la planification', menxia: 'Département du contrôle qualité',
    shangshu: "Département de l'exécution et de la compilation", hubu: 'Ministère des données, des budgets et des rapports',
    libu: 'Ministère de la documentation et des normes', bingbu: 'Ministère du code, des algorithmes et des vérifications',
    xingbu: "Ministère de la sécurité, de la conformité et de l'audit", gongbu: "Ministère des outils, de l'automatisation et du déploiement",
    libu_hr: 'Ministère du personnel et des agents', main: 'Ancien rôle principal · compatibilité', nova: 'Coordinatrice de la ville',
  }
  for (const id of noyau) ajouterAgent(DB, id, roles[id], { chef: id === 'nova' })
  // 236 agents réellement créés par les cycles : leurs rôles contiennent « département »,
  // « ministère », « chef », « coordination » ou « responsable » sans être la direction.
  for (let i = 0; i < 236; i++) {
    const mot = ['département', 'ministère', 'chef de mission', 'coordination', 'responsable'][i % 5]
    ajouterAgent(DB, `renfort-${i}`, `Renfort ${i} · ${mot} · zone ${i}`, { chef: i % 7 === 0 })
  }
  assert.equal(bassinPourAgent({ id: 'renfort-x', role: 'Renfort x · département · chef', chef: true }, cfg), 'micro')
  const liste = await agentsProfil(DB, cfg)
  assert.equal(liste.length, 248, 'aucun agent perdu')
  assert.deepEqual(liste.filter(a => a.bassin === 'direction').map(a => a.id).sort(), [...noyau].sort(), 'seuls les 12 rôles de tête sont en direction')
  assert.equal(liste.filter(a => a.bassin === 'micro').length, 236, 'les 236 renforts et métiers restent en micro')

  // Même sans aucun fournisseur gratuit chargé, le profil ne donne jamais le payant
  // aux idle-*, aux renforts ni aux métiers : repli local atlas uniquement.
  const dir = mkdtempSync(join(tmpdir(), 'idle-routage-248-'))
  try {
    const providers = { direction: { nom: 'deepseek', baseUrl: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: 'k' }, micro: [] }
    const { config } = writeOpenClawProfile(dir, {
      env: {}, providers, agents: liste, telegram: { token: '123:abc', chatId: '42' }, realEngine: true,
    })
    const entries = config.agents.entries
    for (const id of noyau) assert.equal(entries[id].model.primary, 'direction/deepseek-flash', id + ' reste sur direction')
    for (const id of ['idle-0', 'idle-95', 'renfort-0', 'renfort-123', 'renfort-235']) {
      assert.equal(String(entries[id].model.primary).startsWith('direction/'), false, id + ' ne prend jamais le payant')
      assert.equal(entries[id].model.primary, 'atlas/local')
    }
    assert.equal(String(config.agents.defaults.model.primary).startsWith('direction/'), false, 'le modèle par défaut reste hors payant')
    assert.ok(Object.entries(entries).every(([id, e]) => noyau.includes(id) || !String(e.model?.primary || '').startsWith('direction/')), 'seuls les 12 rôles de tête utilisent DeepSeek payant')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Routage · les serveurs VPS et local synchronisent les fournisseurs gratuits avant la mesure et le profil', () => {
  for (const file of ['scripts/vps.mjs', 'scripts/serve.mjs']) {
    const src = readFileSync(file, 'utf8')
    assert.match(src, /infSynchroniserFournisseursGratuits/, file + ' importe et appelle la synchronisation')
    assert.ok(src.indexOf('infSynchroniserFournisseursGratuits(') < src.indexOf("refresh('demarrage'"), file + ' synchronise avant le démarrage de la gateway')
  }
  const vps = readFileSync('scripts/vps.mjs', 'utf8')
  assert.ok(vps.indexOf('infSynchroniserFournisseursGratuits(') < vps.indexOf('await syncProfile()'), 'le profil est écrit après la synchronisation des gratuits')
})
