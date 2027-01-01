import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { createGatewayRuntime } from '../scripts/inference.mjs'
import { writeOpenClawProfile } from '../scripts/openclaw-profile.mjs'

const rows = (db, sql, ...args) => db.prepare(sql).bind(...args).all().results || []
const MCP_TOKEN = 'jeton-mcp-test-controle'

async function mcp(env, method, params = {}, agent = 'taizi') {
  const r = await worker.fetch(new Request('https://local/api/ville/openclaw/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-idle-mcp-token': MCP_TOKEN, 'x-openclaw-agent': agent },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }), env)
  return { status: r.status, json: await r.json() }
}
async function mcpCall(env, name, args = {}, agent = 'taizi') {
  const r = await mcp(env, 'tools/call', { name, arguments: args }, agent)
  const res = r.json?.result
  let data = res?.structuredContent || null
  if (!data) { try { data = JSON.parse(res?.content?.[0]?.text || 'null') } catch {} }
  return { status: r.status, isError: Boolean(res?.isError), data, raw: r.json }
}
async function consoleReq(env, path, body = undefined) {
  const r = await worker.fetch(new Request('https://local/api/ville/console' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'x-city': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env)
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text }
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-profil-'))
  const profilePath = join(dir, 'openclaw.json')
  const profilInitial = {
    gateway: { mode: 'local', bind: 'loopback', port: 18789, auth: { mode: 'token', token: 'secret-gateway-token' }, controlUi: { enabled: true } },
    tools: { profile: 'full', alsoAllow: ['bundle-mcp'], toolSearch: false, elevated: { enabled: true } },
    agents: { ownership: 'explicit', defaults: { model: { primary: 'direction/ds-model' } }, entries: { taizi: { model: { primary: 'direction/ds-model' } }, nadia: { model: { primary: 'micro_sandtest/sand-model' } } } },
    session: { dmScope: 'per-channel-peer', groupScope: 'per-group' },
    channels: { telegram: { enabled: true, dmPolicy: 'allowlist', allowFrom: ['123'] } },
    mcp: { servers: { 'idle-ville': { url: 'http://127.0.0.1:3000/api/ville/openclaw/mcp', headers: { 'x-idle-mcp-token': 'secret-mcp-token' } } } },
  }
  writeFileSync(profilePath, JSON.stringify(profilInitial, null, 2), { mode: 0o600 })
  const DB = openDB(':memory:')
  const state = { sand429: true, outilsVus: [] }
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init?.body || '{}')
    const auth = String(init?.headers?.authorization || init?.headers?.Authorization || '')
    calls.push({ url: String(url), auth, body })
    if (Array.isArray(body.tools)) state.outilsVus.push(body.tools.map(t => t.function?.name))
    if (String(url).includes('sand.example')) {
      if (state.sand429) return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '3600' } })
      return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'sand ok' } }] })
    }
    if (String(url).includes('new.example') && auth.includes('bad-key')) return Response.json({ error: { message: 'invalid api key' } }, { status: 401 })
    if (String(url).includes('deepseek.example') && auth.includes('bad-key')) return Response.json({ error: { message: 'invalid key' } }, { status: 401 })
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'ok' } }] })
  }
  const writes = []
  const rt = createGatewayRuntime({ db: DB, env: {}, fetchImpl, profilePath, onProfileWritten: ({ content }) => { writes.push(content) } })
  await rt.refresh('demarrage', 'test')
  const env = { DB, GATEWAY: rt.gateway, GATEWAY_CONTROL: rt, IDLE_MCP_TOKEN: MCP_TOKEN }
  await worker.fetch(new Request('http://localhost/api/ville/personnages'), env)
  const ds = await rt.fournisseurAjouter({ nom: 'DeepseekTest', type: 'payant', base_url: 'https://deepseek.example', modele: 'ds-model', cle: 'good-deep-key-111' }, 'test')
  const sand = await rt.fournisseurAjouter({ nom: 'SandTest', type: 'gratuit', base_url: 'https://sand.example/v1', modele: 'sand-model', cle: 'good-sand-key-222' }, 'test')
  assert.equal(ds.ok, true)
  assert.equal(sand.ok, true)
  const cree = await consoleReq(env, '/agents/creer', { nom: 'Nadia Contrôle', role: 'Analyste', bassin: 'micro', modele: 'auto', outils: ['lire_fichier'], permissions: ['chat', 'mission'] })
  assert.equal(cree.status, 200, cree.text.slice(0, 300))
  const nadia = cree.json.agent.id
  return { dir, profilePath, DB, rt, env, fetchImpl, state, calls, writes, ds, sand, nadia, profilInitial }
}

test('Outils MCP · liste réelle, état et redémarrage journalisés avec agent, paramètres, résultat et date', async () => {
  const s = await setup()
  try {
    const liste = await mcp(s.env, 'tools/list')
    const noms = liste.json.result.tools.map(t => t.name)
    for (const n of ['ville_ordre_creer', 'ville_etat', 'gateway_etat', 'gateway_redemarrer', 'modele_changer', 'fournisseur_changer', 'fournisseur_essai', 'cle_ajouter', 'cle_remplacer', 'cle_tester', 'profil_openclaw_lire', 'profil_openclaw_ecrire', 'agent_droits', 'ville_tache_supprimer']) {
      assert.ok(noms.includes(n), 'outil listé : ' + n)
    }
    const etat = await mcpCall(s.env, 'gateway_etat', {}, 'taizi')
    assert.equal(etat.isError, false)
    assert.equal(etat.data.ok, true)
    assert.ok(etat.data.resume?.direction || etat.data.fournisseurs, 'état réel complet')
    let journal = rows(s.DB, 'SELECT * FROM ville_gateway_journal ORDER BY id DESC LIMIT 5')
    assert.equal(journal[0].action, 'gateway_etat')
    assert.equal(journal[0].auteur, 'taizi')
    assert.equal(journal[0].ok, 1)
    assert.ok(journal[0].at > 0)
    assert.equal(JSON.parse(journal[0].parametres).agent, undefined)
    assert.equal(JSON.parse(journal[0].resultat).ok, true)

    const genAvant = (await s.rt.etat()).generation
    const red = await mcpCall(s.env, 'gateway_redemarrer', { raison: 'test outil' }, 'taizi')
    assert.equal(red.isError, false)
    assert.equal(red.data.ok, true)
    assert.equal(red.data.generation, genAvant + 1)
    assert.ok(red.data.etat_apres && typeof red.data.etat_apres === 'object')
    journal = rows(s.DB, 'SELECT * FROM ville_gateway_journal ORDER BY id DESC LIMIT 5')
    assert.equal(journal[0].action, 'gateway_redemarrer')
    assert.equal(journal[0].auteur, 'taizi')
    assert.ok(journal[0].at > 0)
    assert.ok(JSON.parse(journal[0].resultat).generation)

    // Sans contrôle de gateway : erreur réelle, pas de faux succès.
    const sans = await mcpCall({ DB: s.DB, IDLE_MCP_TOKEN: MCP_TOKEN }, 'gateway_etat')
    assert.equal(sans.isError, true)
    assert.match(sans.data.error, /indisponible/i)
    const jEchec = rows(s.DB, "SELECT * FROM ville_gateway_journal WHERE action='gateway_etat' ORDER BY id DESC LIMIT 1")[0]
    assert.equal(jEchec.ok, 0)
    assert.ok(jEchec.at > 0)
  } finally { rmSync(s.dir, { recursive: true, force: true }) }
})

test('Fournisseur primaire par agent/ville et remise en essai Retry-After', async () => {
  const s = await setup()
  try {
    // Changement de fournisseur primaire pour un agent : base, table des primaires et routeur réel.
    const ch = await mcpCall(s.env, 'fournisseur_changer', { agent: s.nadia, fournisseur: 'sandtest', modele: 'sand-nadia' }, 'taizi')
    assert.equal(ch.isError, false, JSON.stringify(ch.data))
    assert.equal(ch.data.ok, true)
    assert.equal(ch.data.portee, 'agent')
    const prim = rows(s.DB, 'SELECT * FROM ville_inference_agents_primaires WHERE agent=?', s.nadia)
    assert.equal(prim.length, 1)
    assert.equal(prim[0].fournisseur, 'sandtest')
    assert.equal(prim[0].modele, 'sand-nadia')
    const perso = rows(s.DB, 'SELECT model,data FROM ville_personnages WHERE id=?', s.nadia)[0]
    assert.equal(perso.model, 'sand-nadia')
    const dataPerso = JSON.parse(perso.data)
    assert.equal(dataPerso.bassin, 'micro')
    assert.equal(dataPerso.model, 'sand-nadia')
    s.state.sand429 = false
    s.calls.length = 0
    const rep = await s.rt.gateway(1, [{ role: 'user', content: 'ping' }], { agent: s.nadia })
    assert.equal(rep.status, 200)
    assert.ok(s.calls.some(c => c.url.includes('sand.example') && c.body.model === 'sand-nadia'), 'appel routé vers le fournisseur primaire de l’agent')
    assert.equal(s.calls.some(c => c.url.includes('deepseek.example')), false)

    // Changement pour toute la ville.
    const ville = await mcpCall(s.env, 'fournisseur_changer', { fournisseur: 'fournisseur-inexistant' }, 'taizi')
    assert.equal(ville.data.ok, false, 'nom inconnu → erreur réelle')
    const villeOk = await mcpCall(s.env, 'fournisseur_changer', { fournisseur: 'DeepseekTest', modele: 'ds-ville' }, 'taizi')
    assert.equal(villeOk.isError, false, JSON.stringify(villeOk.data))
    assert.equal(villeOk.data.portee, 'ville')
    const mod = rows(s.DB, "SELECT * FROM ville_inference_modeles WHERE bassin='direction'")[0]
    assert.equal(mod.modele, 'ds-ville')
    assert.match(villeOk.data.resume, /DeepseekTest.*ds-ville/i)

    // Remise en essai après repos Retry-After : repose l'horloge puis remesure réellement (429 ici).
    s.state.sand429 = true
    const loin = Date.now() + 9_000_000
    s.DB.prepare('INSERT INTO ville_inference_comptes(fournisseur,compte,bassin,base_url,modele,http,ok,retry_until,prochain_essai_at,retry_hint,at,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(fournisseur,compte) DO UPDATE SET retry_until=excluded.retry_until, prochain_essai_at=excluded.prochain_essai_at')
      .bind('sandtest', 'principal', 'micro', 'https://sand.example/v1', 'sand-model', 429, 0, loin, loin, 1, Date.now(), Date.now()).run()
    s.DB.prepare('INSERT INTO ville_inference_mesures(fournisseur,bassin,base_url,modele,http,ok,erreur,retry_until,prochain_essai_at,at,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(fournisseur) DO UPDATE SET retry_until=excluded.retry_until, prochain_essai_at=excluded.prochain_essai_at')
      .bind('sandtest', 'micro', 'https://sand.example/v1', 'sand-model', 429, 0, 'rate limited', loin, loin, Date.now(), Date.now()).run()
    const essai = await mcpCall(s.env, 'fournisseur_essai', { fournisseur: 'sandtest' }, 'taizi')
    assert.equal(essai.isError, false, JSON.stringify(essai.data))
    assert.equal(essai.data.ok, true)
    assert.equal(essai.data.http, 429)
    assert.equal(essai.data.essai_ok, false)
    const apres = rows(s.DB, "SELECT * FROM ville_inference_comptes WHERE fournisseur='sandtest' AND compte='principal'")[0]
    assert.ok(apres && Number(apres.retry_until) > 0)
    assert.ok(Number(apres.retry_until) < loin, 'l’ancien repos lointain a été effacé puis remesuré')
    const jEssai = rows(s.DB, "SELECT * FROM ville_gateway_journal WHERE action='fournisseur_essai' ORDER BY id DESC LIMIT 1")[0]
    assert.ok(jEssai && jEssai.auteur === 'taizi' && jEssai.at > 0)
    // L'essai suivant avec un fournisseur qui répond renvoie le code réel 200 et efface le repos.
    s.state.sand429 = false
    const essai2 = await mcpCall(s.env, 'fournisseur_essai', { fournisseur: 'sandtest' }, 'taizi')
    assert.equal(essai2.data.ok, true)
    assert.equal(essai2.data.http, 200)
    assert.equal(essai2.data.essai_ok, true)
    const apres2 = rows(s.DB, "SELECT * FROM ville_inference_comptes WHERE fournisseur='sandtest' AND compte='principal'")[0]
    assert.equal(apres2.retry_until, null)

    const jChange = rows(s.DB, "SELECT * FROM ville_gateway_journal WHERE action='fournisseur_change' ORDER BY id DESC LIMIT 2")
    assert.equal(jChange.length, 2)
    assert.equal(jChange[0].auteur, 'taizi')
    assert.ok(JSON.parse(jChange[0].parametres).fournisseur)
  } finally { rmSync(s.dir, { recursive: true, force: true }) }
})

test('Clés · test HTTP réel, ajout/remplacement refusés sans écriture si clé fausse, coffre chiffré sinon', async () => {
  const s = await setup()
  try {
    const coffreAvant = rows(s.DB, "SELECT secret_chiffre, empreinte FROM ville_cles_coffre WHERE fournisseur='deepseektest' ORDER BY id DESC LIMIT 1")[0]
    const nbFournisseurs = rows(s.DB, 'SELECT COUNT(*) n FROM ville_inference_fournisseurs')[0].n

    const testerBad = await mcpCall(s.env, 'cle_tester', { fournisseur: 'deepseektest', cle: 'bad-key-000' }, 'taizi')
    assert.equal(testerBad.isError, true)
    assert.equal(testerBad.data.http, 401)
    assert.equal(testerBad.data.ok, false)
    assert.ok(s.calls.some(c => c.url.includes('deepseek.example') && c.auth.includes('bad-key-000')), 'vrai appel HTTP effectué')
    assert.equal(rows(s.DB, "SELECT secret_chiffre FROM ville_cles_coffre WHERE fournisseur='deepseektest' ORDER BY id DESC LIMIT 1")[0].secret_chiffre, coffreAvant.secret_chiffre, 'aucune écriture après test de clé')

    const ajoutBad = await mcpCall(s.env, 'cle_ajouter', { nom: 'NouveauFournisseur', base_url: 'https://new.example/v1', modele: 'new-model', cle: 'bad-key-000' }, 'taizi')
    assert.equal(ajoutBad.isError, true)
    assert.equal(ajoutBad.data.http, 401)
    assert.equal(ajoutBad.data.ecriture, false)
    assert.equal(rows(s.DB, 'SELECT COUNT(*) n FROM ville_inference_fournisseurs')[0].n, nbFournisseurs, 'fournisseur non ajouté')
    assert.equal(rows(s.DB, "SELECT COUNT(*) n FROM ville_cles_coffre WHERE fournisseur='nouveaufournisseur'")[0].n, 0)

    const ajoutOk = await mcpCall(s.env, 'cle_ajouter', { nom: 'NouveauFournisseur', base_url: 'https://new.example/v1', modele: 'new-model', cle: 'good-new-key-333', type: 'gratuit' }, 'taizi')
    assert.equal(ajoutOk.isError, false, JSON.stringify(ajoutOk.data))
    assert.equal(ajoutOk.data.ok, true)
    assert.equal(ajoutOk.data.http, 200)
    assert.equal(rows(s.DB, 'SELECT COUNT(*) n FROM ville_inference_fournisseurs')[0].n, nbFournisseurs + 1)
    const coffreNew = rows(s.DB, "SELECT secret_chiffre FROM ville_cles_coffre WHERE fournisseur='nouveaufournisseur' ORDER BY id DESC LIMIT 1")[0]
    assert.match(String(coffreNew.secret_chiffre), /^v1\./)
    assert.equal(String(coffreNew.secret_chiffre).includes('good-new-key-333'), false)

    const remplBad = await mcpCall(s.env, 'cle_remplacer', { fournisseur: 'deepseektest', cle: 'bad-key-111' }, 'taizi')
    assert.equal(remplBad.isError, true)
    assert.equal(remplBad.data.http, 401)
    assert.equal(remplBad.data.ecriture, false)
    assert.equal(rows(s.DB, "SELECT secret_chiffre FROM ville_cles_coffre WHERE fournisseur='deepseektest' ORDER BY id DESC LIMIT 1")[0].secret_chiffre, coffreAvant.secret_chiffre, 'coffre inchangé après clé refusée')

    const remplOk = await mcpCall(s.env, 'cle_remplacer', { fournisseur: 'deepseektest', cle: 'good-replacement-444' }, 'taizi')
    assert.equal(remplOk.isError, false, JSON.stringify(remplOk.data))
    assert.equal(remplOk.data.ok, true)
    assert.equal(remplOk.data.http, 200)
    const coffreApres = rows(s.DB, "SELECT secret_chiffre FROM ville_cles_coffre WHERE fournisseur='deepseektest' ORDER BY id DESC LIMIT 1")[0]
    assert.notEqual(coffreApres.secret_chiffre, coffreAvant.secret_chiffre)

    const toutes = rows(s.DB, "SELECT action, parametres, resultat, detail FROM ville_gateway_journal WHERE action IN ('cle_ajouter','cle_remplacer','cle_tester') ORDER BY id DESC")
    assert.ok(toutes.length >= 5)
    assert.equal(JSON.stringify(toutes).includes('bad-key-000'), false)
    assert.equal(JSON.stringify(toutes).includes('good-new-key-333'), false)
    assert.equal(JSON.stringify(toutes).includes('good-replacement-444'), false)
    assert.ok(toutes.some(j => j.action === 'cle_tester' && JSON.parse(j.resultat).http === 401))
  } finally { rmSync(s.dir, { recursive: true, force: true }) }
})

test('Profil OpenClaw · lecture masquée, JSON validé, sauvegarde horodatée, secrets préservés', async () => {
  const s = await setup()
  try {
    const lire = await mcpCall(s.env, 'profil_openclaw_lire', {}, 'taizi')
    assert.equal(lire.isError, false, JSON.stringify(lire.data))
    assert.equal(lire.data.ok, true)
    assert.equal(lire.data.config.gateway.auth.token, '•••')
    assert.equal(lire.data.config.mcp.servers['idle-ville'].headers['x-idle-mcp-token'], '•••')
    assert.equal(JSON.stringify(lire.data).includes('secret-gateway-token'), false)
    assert.equal(JSON.stringify(lire.data).includes('secret-mcp-token'), false)
    assert.equal(lire.data.resume.modele_par_defaut, 'direction/ds-model')
    assert.ok(lire.data.resume.canaux.includes('telegram'))
    assert.ok(Object.keys(lire.data.resume.modeles_par_agent).includes('nadia'))

    const avant = readFileSync(s.profilePath, 'utf8')
    const invalide = await mcpCall(s.env, 'profil_openclaw_ecrire', { json: '{ "gateway": ' }, 'taizi')
    assert.equal(invalide.isError, true)
    assert.match(invalide.data.error, /JSON invalide/i)
    assert.equal(readFileSync(s.profilePath, 'utf8'), avant, 'fichier inchangé après JSON invalide')
    const structure = await mcpCall(s.env, 'profil_openclaw_ecrire', { json: JSON.stringify({ gateway: 'pas-un-objet' }) }, 'taizi')
    assert.equal(structure.isError, true)
    assert.equal(readFileSync(s.profilePath, 'utf8'), avant)

    const lireConfig = lire.data.config
    lireConfig.agents.entries.nadia.model.primary = 'micro_sandtest/sand-nadia'
    lireConfig.session.dmScope = 'per-sender'
    const ecrit = await mcpCall(s.env, 'profil_openclaw_ecrire', { config: lireConfig }, 'taizi')
    assert.equal(ecrit.isError, false, JSON.stringify(ecrit.data))
    assert.equal(ecrit.data.ok, true)
    assert.ok(ecrit.data.backup && existsSync(ecrit.data.backup), 'sauvegarde horodatée')
    assert.match(ecrit.data.backup, /openclaw\.json\.bak-/)
    assert.equal(statSync(ecrit.data.backup).mode & 0o777, 0o600)
    const ecritJson = JSON.parse(readFileSync(s.profilePath, 'utf8'))
    assert.equal(ecritJson.agents.entries.nadia.model.primary, 'micro_sandtest/sand-nadia')
    assert.equal(ecritJson.session.dmScope, 'per-sender')
    assert.equal(ecritJson.gateway.auth.token, 'secret-gateway-token', 'secret masqué préservé')
    assert.equal(ecritJson.mcp.servers['idle-ville'].headers['x-idle-mcp-token'], 'secret-mcp-token')
    assert.equal(s.writes.length, 1, 'callback de synchronisation appelé')
    assert.equal(JSON.stringify(s.writes[0]).includes('secret-gateway-token'), true, 'le profil complet réel est réécrit')

    const route = await consoleReq(s.env, '/profil')
    assert.equal(route.status, 200)
    assert.equal(route.json.ok, true)
    assert.equal(route.json.config.gateway.auth.token, '•••')
    assert.equal(JSON.stringify(route.json).includes('secret-gateway-token'), false)
    const jProfil = rows(s.DB, "SELECT * FROM ville_gateway_journal WHERE action IN ('profil_lu','profil_ecrit') ORDER BY id DESC")
    assert.ok(jProfil.some(j => j.action === 'profil_lu' && j.ok === 1))
    assert.ok(jProfil.some(j => j.action === 'profil_ecrit' && j.ok === 1 && j.auteur === 'taizi'))
    assert.ok(jProfil.some(j => j.action === 'profil_ecrit' && j.ok === 0), 'échec de validation journalisé')
    assert.equal(JSON.stringify(jProfil).includes('secret-gateway-token'), false)
    assert.equal(JSON.stringify(jProfil).includes('secret-mcp-token'), false)
  } finally { rmSync(s.dir, { recursive: true, force: true }) }
})

test('Droits agent · outils et permissions élargis/restreints avec effet réel, écran outils + journal', async () => {
  const s = await setup()
  try {
    s.state.sand429 = false
    // Effet réel des permissions : sans schedule, planification refusée ; avec schedule, acceptée.
    let tache = await worker.fetch(new Request('https://local/api/ville/taches', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', personnage: s.nadia, title: 'Ronde de contrôle', everyMinutes: 30 }),
    }), s.env)
    assert.equal(tache.status, 403)
    const retirer = await mcpCall(s.env, 'agent_droits', { agent: s.nadia, ajouter_permissions: ['schedule'], ajouter_outils: ['recherche_web'] }, 'taizi')
    assert.equal(retirer.isError, false, JSON.stringify(retirer.data))
    assert.equal(retirer.data.ok, true)
    assert.ok(retirer.data.agent.permissions.includes('schedule'))
    assert.ok(retirer.data.agent.outils.includes('lire_fichier'))
    assert.ok(retirer.data.agent.outils.includes('recherche_web'))
    tache = await worker.fetch(new Request('https://local/api/ville/taches', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', personnage: s.nadia, title: 'Ronde de contrôle', everyMinutes: 30 }),
    }), s.env)
    assert.equal(tache.status, 200)

    // Effet réel des outils : la liste d'outils envoyée au modèle suit exactement ch.outils.
    s.state.outilsVus.length = 0
    const chat1 = await worker.fetch(new Request('https://local/api/ville/chat', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'person:' + s.nadia, text: 'Bonjour Nadia' }),
    }), s.env)
    assert.equal(chat1.status, 200, (await chat1.clone().text()).slice(0, 300))
    assert.ok(s.state.outilsVus.length >= 1)
    assert.deepEqual(s.state.outilsVus[0], ['lire_fichier', 'recherche_web'])

    // Restriction : retrait des outils et de la permission schedule → refus réel à nouveau.
    const restreindre = await mcpCall(s.env, 'agent_droits', { agent: s.nadia, retirer_outils: ['recherche_web'], retirer_permissions: ['schedule'] }, 'taizi')
    assert.equal(restreindre.isError, false, JSON.stringify(restreindre.data))
    assert.deepEqual(restreindre.data.agent.outils, ['lire_fichier'])
    assert.equal(restreindre.data.agent.permissions.includes('schedule'), false)
    s.state.outilsVus.length = 0
    const chat2 = await worker.fetch(new Request('https://local/api/ville/chat', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'person:' + s.nadia, text: 'Encore bonjour' }),
    }), s.env)
    assert.equal(chat2.status, 200)
    assert.deepEqual(s.state.outilsVus[0], ['lire_fichier'])
    tache = await worker.fetch(new Request('https://local/api/ville/taches', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', personnage: s.nadia, title: 'Ronde interdite', everyMinutes: 30 }),
    }), s.env)
    assert.equal(tache.status, 403)

    // Outil invalide / permission invalide : erreur réelle, aucune écriture.
    const badOutil = await mcpCall(s.env, 'agent_droits', { agent: s.nadia, ajouter_outils: ['outil-inexistant'] }, 'taizi')
    assert.equal(badOutil.isError, true)
    assert.match(badOutil.data.error, /Outil inconnu/)
    const badPerm = await mcpCall(s.env, 'agent_droits', { agent: s.nadia, ajouter_permissions: ['pas valide!'] }, 'taizi')
    assert.equal(badPerm.isError, true)

    // Journal : agent, action, paramètres, résultat et date.
    const j = rows(s.DB, "SELECT * FROM ville_gateway_journal WHERE action='agent_droits' ORDER BY id DESC")
    assert.equal(j.length, 4)
    const jOk = j.find(x => x.ok === 1)
    const jKo = j.find(x => x.ok === 0)
    assert.ok(jOk && jKo)
    assert.equal(jOk.auteur, 'taizi')
    assert.ok(jOk.at > 0)
    assert.equal(JSON.parse(jOk.parametres).agent, s.nadia)
    assert.ok(JSON.parse(jOk.resultat).agent)
    assert.ok(jKo.at > 0 && JSON.parse(jKo.resultat).error)

    // Écran OpenClaw : liste réelle des outils + journal structuré exposés par la route.
    const vue = await worker.fetch(new Request('https://local/api/ville/openclaw'), s.env)
    const vj = await vue.json()
    assert.equal(vue.status, 200)
    assert.ok(Array.isArray(vj.outils_controle) && vj.outils_controle.length === 14)
    assert.ok(vj.outils_controle.some(o => o.nom === 'agent_droits'))
    assert.ok(Array.isArray(vj.journal_gateway) && vj.journal_gateway.length >= 4)
    const entree = vj.journal_gateway.find(x => x.action === 'agent_droits')
    assert.ok(entree && entree.agent === 'taizi' && entree.parametres && entree.resultat && entree.at > 0)
  } finally { rmSync(s.dir, { recursive: true, force: true }) }
})

test('Tâches · suppression par préfixe explicite, comptes avant/après et rien d’autre supprimé', async () => {
  const s = await setup()
  try {
    const ajouter = (table, titre) => {
      if (table === 'ville_edict_taches') return s.DB.prepare('INSERT INTO ville_edict_taches(titre,ordre,etat,auteur,cree,maj) VALUES(?,?,?,?,?,?)').bind(titre, titre, 'recue', 'taizi', Date.now(), Date.now()).run()
      return s.DB.prepare("INSERT INTO ville_taches(personnage,title,every_minutes,status,due,created) VALUES(?,?,?,?,?,?)").bind('taizi', titre, 60, 'active', Date.now(), Date.now()).run()
    }
    for (const titre of ['Cycle alpha', 'Cycle alpha bis', 'Autre tâche', 'Préfixe Cycle alpha', 'Cycle alpha 100%']) ajouter('ville_taches', titre)
    const totalAvant = rows(s.DB, 'SELECT COUNT(*) n FROM ville_taches')[0].n
    const r = await mcpCall(s.env, 'ville_tache_supprimer', { titre_prefixe: 'Cycle alpha' }, 'taizi')
    assert.equal(r.isError, false, JSON.stringify(r.raw))
    assert.equal(r.data.ok, true)
    assert.equal(r.data.table, 'ville_taches')
    assert.equal(r.data.avant, totalAvant)
    assert.equal(r.data.apres, totalAvant - 3)
    assert.equal(r.data.supprimees, 3)
    assert.equal(r.data.correspondantes_avant, 3)
    assert.equal(r.data.correspondantes_apres, 0)
    assert.equal(rows(s.DB, "SELECT COUNT(*) n FROM ville_taches WHERE title LIKE 'Cycle alpha%'")[0].n, 0)
    assert.equal(rows(s.DB, "SELECT COUNT(*) n FROM ville_taches WHERE title IN ('Autre tâche','Préfixe Cycle alpha')")[0].n, 2, 'les autres tâches restent')
    const j = rows(s.DB, "SELECT * FROM ville_gateway_journal WHERE action='ville_tache_supprimer' ORDER BY id DESC LIMIT 1")[0]
    assert.ok(j && j.auteur === 'taizi' && j.ok === 1)
    assert.equal(JSON.parse(j.resultat).supprimees, 3)
    // Le filtre est littéral : « % » ne sert pas de joker SQL.
    ajouter('ville_taches', 'Cycle alpha 100%')
    const pct = await mcpCall(s.env, 'ville_tache_supprimer', { titre_prefixe: 'Cycle alpha 100%' }, 'taizi')
    assert.equal(pct.data.supprimees, 1)
    assert.equal(rows(s.DB, "SELECT COUNT(*) n FROM ville_taches WHERE title='Autre tâche'")[0].n, 1)
    // Préfixe vide ou table inconnue : refus explicite, aucune suppression.
    const avantRefus = rows(s.DB, 'SELECT COUNT(*) n FROM ville_taches')[0].n
    const vide = await mcpCall(s.env, 'ville_tache_supprimer', { titre_prefixe: '   ' }, 'taizi')
    assert.equal(vide.raw.error?.code, -32602)
    const badTable = await mcpCall(s.env, 'ville_tache_supprimer', { titre_prefixe: 'Cycle', table: 'unknown' }, 'taizi')
    assert.equal(badTable.raw.error?.code, -32602)
    assert.equal(rows(s.DB, 'SELECT COUNT(*) n FROM ville_taches')[0].n, avantRefus, 'aucune suppression sur refus')
    // Cible explicite ville_edict_taches : seules les lignes du préfixe sont supprimées.
    for (const titre of ['Cycle edict', 'Cycle edict 2', 'Ordre conservé']) ajouter('ville_edict_taches', titre)
    const edAnt = rows(s.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n
    const ed = await mcpCall(s.env, 'ville_tache_supprimer', { titre_prefixe: 'Cycle edict', table: 'ville_edict_taches' }, 'taizi')
    assert.equal(ed.isError, false, JSON.stringify(ed.raw))
    assert.equal(ed.data.supprimees, 2)
    assert.equal(ed.data.avant, edAnt)
    assert.equal(ed.data.apres, edAnt - 2)
    assert.equal(rows(s.DB, "SELECT COUNT(*) n FROM ville_edict_taches WHERE titre='Ordre conservé'")[0].n, 1)
  } finally { rmSync(s.dir, { recursive: true, force: true }) }
})

test('Profil OpenClaw · modèle par agent, fournisseur primaire et droits outils répercutés dans le profil réel', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-profil-droits-'))
  try {
    const providers = {
      direction: { nom: 'DeepSeek Test', baseUrl: 'https://deepseek.example', modele: 'ds-model', cle: 'k1' },
      micro: [{ nom: 'Sand Base', baseUrl: 'https://sand.example/v1', modele: 'sand-model', cle: 'k2' }],
    }
    const res = writeOpenClawProfile(dir, {
      env: {}, providers, realEngine: true, profiles: null,
      agents: [
        { id: 'nadia', basin: 'micro', outils: ['lire_fichier', 'recherche_web', 'gateway_etat'], fournisseur: 'deepseek-test', modele: 'ds-agent' },
        { id: 'libre', basin: 'micro', outils: [], fournisseur: 'sand-base', modele: 'sand-libre' },
        { id: 'sansModele', basin: 'micro', outils: ['gateway_etat'] },
      ],
      mcpTools: worker.openclawMcpTools?.() || [],
    })
    assert.equal(worker.openclawMcpTools().length, 14)
    const e = res.config.agents.entries
    assert.equal(e.nadia.model.primary, 'micro_sand-base/sand-model', 'un agent micro garde le fournisseur gratuit, jamais le payant')
    assert.deepEqual(e.nadia.tools, { allow: ['read', 'web_search', 'idle-ville__gateway_etat'] })
    assert.equal(e.libre.model.primary, 'micro_sand-base/sand-libre')
    assert.equal(e.libre.tools, undefined, 'aucun outil coché = aucun outil restreint (tous par défaut)')
    assert.deepEqual(e.sansModele.tools, { allow: ['idle-ville__gateway_etat'] })
    assert.ok(e.sansModele.model.primary)
    assert.equal(e.taizi, undefined)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
