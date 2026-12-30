import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { createGatewayRuntime } from '../scripts/inference.mjs'

const DS_URL = 'https://api.deepseek.com/chat/completions'
const rows = (db, sql, ...args) => db.prepare(sql).bind(...args).all().results || []
const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first()

function scenario() {
  const calls = []
  const state = { shortStatus: 200, shortReply: 'OK', shortBody: null, chatReply: 'Réponse simulée.', quota: false }
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    calls.push({ url, body, auth: init?.headers?.authorization || null })
    if (state.quota) return Response.json({ error: { message: 'quota épuisé' } }, { status: 429 })
    if (body.max_tokens === 16) {
      if (state.shortBody) return Response.json(state.shortBody, { status: state.shortStatus })
      if (state.shortStatus !== 200) return Response.json({ error: { message: 'clé refusée par le fournisseur' } }, { status: state.shortStatus })
      return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: state.shortReply } }] })
    }
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: state.chatReply } }] })
  }
  return { calls, state, fetchImpl }
}

async function setup() {
  const DB = openDB(':memory:')
  const sc = scenario()
  const rt = createGatewayRuntime({ db: DB, env: {}, fetchImpl: sc.fetchImpl })
  await rt.refresh('demarrage', 'systeme')
  const env = { DB, GATEWAY: rt.gateway, GATEWAY_CONTROL: rt }
  const req = async (path, { method = 'GET', body, headers = {}, raw } = {}) => {
    const h = { ...(method === 'POST' ? { 'x-city': '1' } : {}), ...(body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }
    const r = await worker.fetch(new Request('https://local/api/ville/console' + path, {
      method, headers: h, body: raw !== undefined ? raw : (body !== undefined ? JSON.stringify(body) : undefined),
    }), env)
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: r.status, json, text }
  }
  return { DB, sc, rt, env, req }
}

test('Console · routes protégées, origine vérifiée, méthode contrôlée et dégradation propre sans contrôle', async () => {
  const DB = openDB(':memory:')
  const noCtl = async (path, opts = {}) => {
    const r = await worker.fetch(new Request('https://local/api/ville/console' + path, {
      method: opts.method || 'GET', headers: opts.body ? { 'x-city': '1', 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }), { DB })
    return { status: r.status, json: await r.json() }
  }
  for (const p of ['/fournisseurs', '/modeles', '/gateway']) {
    const r = await noCtl(p)
    assert.equal(r.status, 200, p + ' lecture sans contrôle reste lisible')
    assert.equal(r.json.ok, false)
    assert.match(r.json.error, /Contrôle de la gateway indisponible sur ce serveur\./)
  }
  const agents = await noCtl('/agents')
  assert.equal(agents.status, 200)
  assert.equal(agents.json.ok, true)
  assert.ok(agents.json.agents.length > 0, 'la liste des agents réels reste disponible')
  const postNoCtl = await noCtl('/fournisseurs', { method: 'POST', body: { nom: 'X' } })
  assert.equal(postNoCtl.status, 503)
  assert.match(postNoCtl.json.error, /Contrôle de la gateway indisponible/)

  const { req } = await setup()
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'X' }, headers: { 'x-city': '0' } })).status, 403)
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'X' }, headers: { origin: 'https://ailleurs.example' } })).status, 403)
  assert.equal((await req('/fournisseurs', { method: 'POST', raw: '{' })).status, 400)
  assert.equal((await req('/route-inconnue')).status, 404)
  assert.equal((await req('/fournisseurs', { method: 'DELETE' })).status, 405)
  assert.equal((await req('/gateway/redemarrer', { method: 'POST', body: [] })).status, 400)
})

test('Fournisseurs · ajout réel, coffre chiffré, clé jamais réaffichée, prise en compte à chaud', async () => {
  const { DB, rt, req, sc } = await setup()
  const liste0 = await req('/fournisseurs')
  assert.equal(liste0.status, 200)
  assert.equal(liste0.json.ok, true)
  assert.equal(liste0.json.fournisseurs.length, 0)
  const cat = liste0.json.catalogue
  assert.ok(cat.some(c => c.type === 'payant' && c.slug === 'deepseek'), 'DeepSeek payant proposé par le catalogue serveur')
  for (const nom of ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya']) {
    assert.ok(cat.some(c => c.slug === nom && c.type === 'gratuit'), 'gratuit proposé : ' + nom)
  }

  const g0 = rt.gateway.status().runtime.generation
  const cleDs = 'sk-deepseek-secret-0001'
  const ajout = await req('/fournisseurs', { method: 'POST', body: {
    nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: cleDs,
    prix_entree: 0.15, prix_sortie: 0.60, prix_cache: 0.003,
  } })
  assert.equal(ajout.status, 200, ajout.text.slice(0, 200))
  assert.equal(ajout.json.ok, true)
  assert.ok(!ajout.text.includes(cleDs), 'la réponse ne contient jamais la clé')
  assert.equal(ajout.json.fournisseur.slug, 'deepseek')
  assert.equal(ajout.json.fournisseur.type, 'payant')
  assert.equal(ajout.json.fournisseur.cle_configuree, true)
  assert.equal(ajout.json.fournisseur.etat, 'configure')
  assert.match(ajout.json.fournisseur.cle_empreinte, /^[0-9a-f]{12}…$/)
  assert.equal('cle' in ajout.json.fournisseur, false)
  assert.equal('secret' in ajout.json.fournisseur, false)
  assert.equal(rt.gateway.status().runtime.generation, g0 + 1, 'prise en compte à chaud sans redéploiement')
  assert.equal(rt.gateway.status().bassins.direction.disponible, true)
  assert.equal(rt.gateway.status().bassins.direction.modele, 'deepseek-flash')

  const coffre = rows(DB, 'SELECT * FROM ville_cles_coffre')
  assert.equal(coffre.length, 1)
  assert.equal(coffre[0].portee, 'inference')
  assert.equal(coffre[0].fournisseur, 'deepseek')
  assert.equal(coffre[0].statut, 'configure')
  assert.match(String(coffre[0].secret_chiffre), /^v1\./)
  assert.ok(!String(coffre[0].secret_chiffre).includes(cleDs))
  assert.equal(JSON.stringify(coffre).includes(cleDs), false, 'aucune clé en clair dans le coffre')
  assert.equal(coffre[0].empreinte.length, 64)
  const maitre = one(DB, "SELECT valeur FROM ville_coffre_meta WHERE cle='maitre'")
  assert.match(String(maitre.valeur), /^[0-9a-f]{64}$/)
  assert.equal(JSON.stringify(rows(DB, 'SELECT * FROM ville_inference_fournisseurs')).includes(cleDs), false)
  assert.equal(JSON.stringify(rows(DB, 'SELECT * FROM ville_gateway_journal')).includes(cleDs), false)

  const relu = await req('/fournisseurs')
  assert.ok(!relu.text.includes(cleDs), 'la clé n’est jamais relue en clair')
  assert.equal(relu.json.fournisseurs[0].cle_configuree, true)
  assert.equal(relu.json.fournisseurs[0].cle_empreinte, ajout.json.fournisseur.cle_empreinte)

  // Le gateway utilise la clé du coffre immédiatement, pour la direction (Taizi) comme pour le micro.
  const dir = await rt.gateway(0, [{ role: 'user', content: 'Bonjour' }], { agent: 'taizi' })
  assert.equal(dir.status, 200)
  const dirJson = await dir.json()
  assert.equal(dirJson.model, 'deepseek/deepseek-flash')
  assert.equal(sc.calls.at(-1).url, DS_URL)
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleDs)

  const cleSand = 'cle-sand-secret-0002'
  const ajoutSand = await req('/fournisseurs', { method: 'POST', body: {
    nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: cleSand,
  } })
  assert.equal(ajoutSand.status, 200, ajoutSand.text.slice(0, 200))
  assert.equal(ajoutSand.json.fournisseur.type, 'gratuit')
  assert.deepEqual(ajoutSand.json.fournisseur.prix_usd_par_million_tokens, { entree: 0, sortie: 0, cache_hit: 0 })
  assert.ok(!ajoutSand.text.includes(cleSand))
  assert.equal(rt.gateway.status().bassins.micro.fournisseurs[0], 'sandbase')
  const micro = await rt.gateway(0, [{ role: 'user', content: 'Veille' }], { agent: 'zaochao' })
  assert.equal(micro.status, 200)
  assert.equal((await micro.json()).model, 'sandbase/sandbase-free')
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleSand)

  // Validations réelles des routes.
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { base_url: 'https://x.test', modele: 'm', cle: 'abcd' } })).status, 400)
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'deepseek', base_url: 'https://x.test', modele: 'm', cle: 'abcd' } })).status, 409)
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'Test', base_url: 'ftp://x.test', modele: 'm', cle: 'abcd' } })).status, 400)
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'Test', base_url: 'https://x.test', cle: 'abcd' } })).status, 400)
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'Test', base_url: 'https://x.test', modele: 'm', cle: 'abc' } })).status, 400)
  assert.equal((await req('/fournisseurs', { method: 'POST', body: { nom: 'Test', type: 'autre', base_url: 'https://x.test', modele: 'm', cle: 'abcd' } })).status, 400)
  assert.equal((await req('/fournisseurs/modifier', { method: 'POST', body: { id: 9999, nom: 'X' } })).status, 404)
  assert.equal((await req('/fournisseurs/tester', { method: 'POST', body: { id: 9999 } })).status, 404)
  assert.equal((await req('/fournisseurs/supprimer', { method: 'POST', body: { id: 9999 } })).status, 404)
})

test('Fournisseurs · test en un clic, modification (clé gardée ou remplacée), suppression et effets sur la gateway', async () => {
  const { DB, rt, req, sc } = await setup()
  const cleOld = 'sk-old-key-1111'
  const ajout = await req('/fournisseurs', { method: 'POST', body: {
    nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: cleOld,
    prix_entree: 0.15, prix_sortie: 0.6, prix_cache: 0.003,
  } })
  const idDs = ajout.json.fournisseur.id
  const emp0 = ajout.json.fournisseur.cle_empreinte

  const t1 = await req('/fournisseurs/tester', { method: 'POST', body: { id: idDs } })
  assert.equal(t1.status, 200)
  assert.equal(t1.json.test.ok, true)
  assert.equal(t1.json.test.reponse, 'OK')
  assert.equal(t1.json.test.modele, 'deepseek-flash')
  assert.equal(t1.json.test.fournisseur, 'DeepSeek')
  assert.ok(Number.isFinite(t1.json.test.ms))
  assert.equal(sc.calls.at(-1).url, DS_URL)
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleOld)
  assert.equal(sc.calls.at(-1).body.model, 'deepseek-flash')
  assert.equal(t1.json.fournisseur.dernier_test.ok, true)
  assert.ok(t1.json.fournisseur.dernier_test.at > 0)
  assert.match(t1.json.fournisseur.dernier_test.detail, /OK/)
  assert.ok(!t1.text.includes(cleOld))
  let journal = (await rt.etat()).journal
  assert.equal(journal[0].action, 'test_fournisseur')
  assert.equal(journal[0].ok, true)

  // Échec réel simulé : l'état et le journal le montrent, sans jamais exposer la clé.
  sc.state.shortStatus = 401
  const t2 = await req('/fournisseurs/tester', { method: 'POST', body: { id: idDs } })
  assert.equal(t2.status, 200)
  assert.equal(t2.json.test.ok, false)
  assert.equal(t2.json.test.http, 401)
  assert.match(t2.json.test.erreur, /clé refusée/)
  assert.equal(t2.json.fournisseur.dernier_test.ok, false)
  journal = (await rt.etat()).journal
  assert.equal(journal[0].action, 'test_fournisseur')
  assert.equal(journal[0].ok, false)
  assert.ok(!JSON.stringify(journal).includes(cleOld))
  sc.state.shortStatus = 200

  // Modification sans nouvelle clé : la clé du coffre reste la même, le modèle change à chaud.
  const g1 = rt.gateway.status().runtime.generation
  const mod1 = await req('/fournisseurs/modifier', { method: 'POST', body: {
    id: idDs, nom: 'DeepSeek payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-v2', type: 'payant',
    prix_entree: 0.2, prix_sortie: 0.8, prix_cache: 0.01,
  } })
  assert.equal(mod1.status, 200)
  assert.equal(mod1.json.fournisseur.nom, 'DeepSeek payant')
  assert.equal(mod1.json.fournisseur.modele, 'deepseek-v2')
  assert.deepEqual(mod1.json.fournisseur.prix_usd_par_million_tokens, { entree: 0.2, sortie: 0.8, cache_hit: 0.01 })
  assert.equal(mod1.json.fournisseur.cle_configuree, true)
  assert.equal(mod1.json.fournisseur.cle_empreinte, emp0)
  assert.ok(!mod1.text.includes(cleOld))
  assert.equal(rt.gateway.status().runtime.generation, g1 + 1)
  assert.equal(rt.gateway.status().bassins.direction.modele, 'deepseek-v2')
  await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })
  assert.equal(sc.calls.at(-1).body.model, 'deepseek-v2')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleOld)

  // Modification avec nouvelle clé : l'ancienne est remplacée dans le coffre, sans être réaffichée.
  const cleNew = 'sk-new-key-9999'
  const mod2 = await req('/fournisseurs/modifier', { method: 'POST', body: { id: idDs, cle: cleNew } })
  assert.equal(mod2.status, 200)
  assert.notEqual(mod2.json.fournisseur.cle_empreinte, emp0)
  assert.ok(!mod2.text.includes(cleNew))
  assert.ok(!mod2.text.includes(cleOld))
  const t3 = await req('/fournisseurs/tester', { method: 'POST', body: { id: idDs } })
  assert.equal(t3.json.test.ok, true)
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleNew)
  await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleNew)
  assert.equal(JSON.stringify(rows(DB, 'SELECT * FROM ville_cles_coffre')).includes(cleNew), false)
  assert.equal(JSON.stringify(rows(DB, 'SELECT * FROM ville_cles_coffre')).includes(cleOld), false)

  // On ajoute un gratuit, on le choisit pour le micro, puis on supprime DeepSeek.
  const addS = await req('/fournisseurs', { method: 'POST', body: {
    nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: 'cle-sand-3333',
  } })
  const idS = addS.json.fournisseur.id
  assert.equal((await req('/modeles', { method: 'POST', body: { bassin: 'micro', fournisseur_id: idS, modele: 'sandbase-free' } })).status, 200)
  const del = await req('/fournisseurs/supprimer', { method: 'POST', body: { id: idDs } })
  assert.equal(del.status, 200)
  assert.equal(del.json.supprime, 'deepseek')
  assert.ok(!del.text.includes(cleNew))
  assert.equal((await req('/fournisseurs')).json.fournisseurs.some(f => f.id === idDs), false)
  assert.equal(rows(DB, "SELECT * FROM ville_cles_coffre WHERE fournisseur='deepseek'").length, 0)
  const modeles = await req('/modeles')
  assert.equal(modeles.json.direction.enregistre, false)
  assert.equal(modeles.json.direction.cle_configuree, false)
  assert.equal(modeles.json.micro.enregistre, true, 'le choix micro reste valide')
  assert.equal(modeles.json.micro.id, idS)
  assert.equal(rt.gateway.status().bassins.direction.disponible, false)
  const taizi = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })
  assert.equal(taizi.status, 200, 'sans clé payante, la direction bascule sur le fournisseur gratuit qui répond')
  assert.equal((await taizi.json()).model, 'sandbase/sandbase-free')
  const bascule = rows(DB, "SELECT * FROM ville_autonomie_decisions WHERE action='bascule_fournisseur' ORDER BY id DESC LIMIT 1")[0]
  assert.ok(bascule)
  assert.match(bascule.motif, /deepseek → sandbase/)
  assert.match(bascule.motif, /clé payante absente \(DEEPSEEK_API_KEY\)/)
  assert.equal((await req('/agents')).json.agents.find(a => a.id === 'taizi').modele_effectif, 'sandbase-free', 'l’écran montre le modèle qui a réellement répondu')

  // Suppression du dernier fournisseur : plus aucun actif, gateway honnête.
  const del2 = await req('/fournisseurs/supprimer', { method: 'POST', body: { id: idS } })
  assert.equal(del2.status, 200)
  assert.equal((await req('/fournisseurs')).json.fournisseurs.length, 0)
  assert.equal(rt.gateway.status().runtime.actif, false)
  const vide = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })
  assert.equal(vide.status, 503)
  assert.match((await vide.json()).error.message, /Aucun fournisseur configuré|Bassin direction indisponible/)
  assert.equal(JSON.stringify(rows(DB, 'SELECT * FROM ville_cles_coffre')).includes('cle-sand-3333'), false)
})

test('Modèles · choix enregistré par bassin, prix affiché, test en un clic, lu par la gateway et persistant', async () => {
  const { DB, rt, req, sc } = await setup()
  const avant = await req('/modeles')
  assert.equal(avant.status, 200)
  assert.equal(avant.json.direction.enregistre, false)
  assert.equal(avant.json.direction.nom, 'DeepSeek officiel')
  assert.equal(avant.json.direction.modele_effectif, 'deepseek-flash')
  assert.deepEqual(avant.json.direction.prix_usd_par_million_tokens, { entree: 0.15, sortie: 0.6, cache_hit: 0.003 })
  assert.deepEqual(avant.json.direction.options, [])
  assert.equal(avant.json.micro.nom, null)
  assert.deepEqual(avant.json.micro.options, [])

  const cleDs = 'sk-ds-modeles-111'
  const cleSand = 'cle-sand-modeles-222'
  const cleOrca = 'cle-orca-modeles-333'
  const d = (await req('/fournisseurs', { method: 'POST', body: { nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: cleDs, prix_entree: 0.15, prix_sortie: 0.6, prix_cache: 0.003 } })).json.fournisseur
  const s = (await req('/fournisseurs', { method: 'POST', body: { nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: cleSand } })).json.fournisseur
  const o = (await req('/fournisseurs', { method: 'POST', body: { nom: 'orcarouter', type: 'gratuit', base_url: 'https://orca.example/v1', modele: 'orca-free', cle: cleOrca } })).json.fournisseur

  const vue1 = await req('/modeles')
  assert.equal(vue1.json.direction.cle_configuree, true)
  assert.equal(vue1.json.direction.options.length, 1)
  assert.equal(vue1.json.micro.options.length, 2)
  assert.deepEqual(vue1.json.micro.rotation.map(r => r.id), [s.id, o.id])

  // Validations : mauvais type de fournisseur, bassin inconnu, fournisseur introuvable.
  assert.equal((await req('/modeles', { method: 'POST', body: { bassin: 'direction', fournisseur_id: s.id, modele: 'x' } })).status, 400)
  assert.equal((await req('/modeles', { method: 'POST', body: { bassin: 'micro', fournisseur_id: d.id, modele: 'x' } })).status, 400)
  assert.equal((await req('/modeles', { method: 'POST', body: { bassin: 'autre', fournisseur_id: d.id, modele: 'x' } })).status, 400)
  assert.equal((await req('/modeles', { method: 'POST', body: { direction: { fournisseur_id: 9999, modele: 'x' } } })).status, 400)
  assert.equal((await req('/modeles/tester', { method: 'POST', body: { bassin: 'autre' } })).status, 400)
  assert.equal((await req('/modeles/tester', { method: 'POST', body: { bassin: 'direction', fournisseur_id: s.id } })).status, 400)

  const g0 = rt.gateway.status().runtime.generation
  const save = await req('/modeles', { method: 'POST', body: {
    direction: { fournisseur_id: d.id, modele: 'deepseek-choisi' },
    micro: { fournisseur_id: o.id, modele: 'orca-choisi' },
  } })
  assert.equal(save.status, 200, save.text.slice(0, 200))
  assert.equal(save.json.ok, true)
  assert.match(save.json.message, /enregistré et lu par la gateway/)
  assert.equal(save.json.direction.enregistre, true)
  assert.equal(save.json.direction.modele_effectif, 'deepseek-choisi')
  assert.equal(save.json.micro.enregistre, true)
  assert.equal(save.json.micro.id, o.id)
  assert.equal(save.json.micro.modele_effectif, 'orca-choisi')
  assert.deepEqual(save.json.micro.rotation.map(r => r.id), [o.id, s.id], 'le fournisseur choisi passe en tête de rotation')
  assert.equal(rt.gateway.status().runtime.generation, g0 + 1, 'choix pris en compte à chaud')
  assert.equal(rt.modeleBassin('direction'), 'deepseek-choisi')
  assert.equal(rt.modeleBassin('micro'), 'orca-choisi')

  const dbSel = rows(DB, 'SELECT * FROM ville_inference_modeles ORDER BY bassin')
  assert.equal(dbSel.length, 2)
  assert.equal(dbSel.find(r => r.bassin === 'direction').fournisseur_id, d.id)
  assert.equal(dbSel.find(r => r.bassin === 'direction').modele, 'deepseek-choisi')
  assert.equal(dbSel.find(r => r.bassin === 'micro').fournisseur_id, o.id)
  assert.equal(dbSel.find(r => r.bassin === 'micro').modele, 'orca-choisi')

  // La gateway lit le choix en base : direction payante, micro gratuit choisi.
  const dir = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })
  assert.equal(dir.status, 200)
  assert.equal(sc.calls.at(-1).url, DS_URL)
  assert.equal(sc.calls.at(-1).body.model, 'deepseek-choisi')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleDs)
  const micro = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'zaochao' })
  assert.equal(micro.status, 200)
  assert.equal((await micro.json()).model, 'orcarouter/orca-choisi')
  assert.equal(sc.calls.at(-1).url, 'https://orca.example/v1/chat/completions')
  assert.equal(sc.calls.at(-1).body.model, 'orca-choisi')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleOrca)

  // Un nouveau runtime sur la même base relit le choix sans redéploiement.
  const rt2 = createGatewayRuntime({ db: DB, env: {}, fetchImpl: sc.fetchImpl })
  await rt2.refresh()
  assert.equal(rt2.modeleBassin('direction'), 'deepseek-choisi')
  assert.equal(rt2.modeleBassin('micro'), 'orca-choisi')
  const dir2 = await rt2.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'taizi' })
  assert.equal((await dir2.json()).model, 'deepseek/deepseek-choisi')
  const micro2 = await rt2.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'zaochao' })
  assert.equal((await micro2.json()).model, 'orcarouter/orca-choisi')
  assert.equal(rt2.gateway.status().bassins.direction.disponible, true)

  // Test en un clic : utilise le choix enregistré et la clé du coffre.
  const tDir = await req('/modeles/tester', { method: 'POST', body: { bassin: 'direction' } })
  assert.equal(tDir.status, 200)
  assert.equal(tDir.json.test.ok, true)
  assert.equal(tDir.json.test.reponse, 'OK')
  assert.equal(tDir.json.test.modele, 'deepseek-choisi')
  assert.equal(tDir.json.test.fournisseur, 'DeepSeek')
  assert.equal(tDir.json.test.bassin, 'direction')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleDs)
  assert.equal(sc.calls.at(-1).body.model, 'deepseek-choisi')
  assert.ok(!tDir.text.includes(cleDs))
  const tMicro = await req('/modeles/tester', { method: 'POST', body: { bassin: 'micro', fournisseur_id: s.id, modele: 'override-free' } })
  assert.equal(tMicro.status, 200)
  assert.equal(tMicro.json.test.ok, true)
  assert.equal(tMicro.json.test.modele, 'override-free')
  assert.equal(tMicro.json.test.fournisseur, 'sandbase')
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleSand)
  assert.equal(sc.calls.at(-1).body.model, 'override-free')
  const journal = (await rt.etat()).journal
  const testJournal = journal.find(j => j.action === 'test_modele')
  assert.ok(testJournal && testJournal.ok)
  assert.ok(!JSON.stringify(journal).includes(cleDs))
  assert.ok(!JSON.stringify(journal).includes(cleSand))
})

test('Modèles · sans fournisseur ni clé, le test et l’écran disent honnêtement ce qui manque', async () => {
  const { req, rt } = await setup()
  const tMicro = await req('/modeles/tester', { method: 'POST', body: { bassin: 'micro' } })
  assert.equal(tMicro.status, 200)
  assert.equal(tMicro.json.test.ok, false)
  assert.match(tMicro.json.test.erreur, /Aucun fournisseur gratuit configuré/)
  const tDir = await req('/modeles/tester', { method: 'POST', body: { bassin: 'direction' } })
  assert.equal(tDir.status, 200)
  assert.equal(tDir.json.test.ok, false)
  assert.match(tDir.json.test.erreur, /Clé absente/)
  const journal = (await rt.etat()).journal
  assert.equal(journal[0].action, 'test_modele')
  assert.equal(journal[0].ok, false)
  assert.equal(journal[1].action, 'test_modele')
  assert.equal(journal[1].ok, false)
})

test('Agents · création, configuration, arrêt, relance, promotion et sous-agent par routes réelles', async () => {
  const { DB, rt, req, sc } = await setup()
  const cleDs = 'sk-ds-agents-111'
  const cleSand = 'cle-sand-agents-222'
  await req('/fournisseurs', { method: 'POST', body: { nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: cleDs } })
  await req('/fournisseurs', { method: 'POST', body: { nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: cleSand } })

  const list0 = await req('/agents')
  assert.equal(list0.status, 200)
  assert.equal(list0.json.ok, true)
  assert.ok(list0.json.agents.length > 10)
  assert.equal(list0.json.counts.total, list0.json.agents.length)
  assert.deepEqual(list0.json.bassins, ['direction', 'micro'])
  for (const a of list0.json.agents) {
    for (const k of ['id', 'nom', 'role', 'bassin', 'modele', 'budget', 'actif', 'outils', 'etat']) assert.ok(k in a, 'champ agent ' + k)
  }
  const nomsOutils = list0.json.outils_disponibles.map(o => o.nom)
  for (const nom of ['gateway_etat', 'gateway_redemarrer', 'modele_changer', 'cle_ajouter']) assert.ok(nomsOutils.includes(nom), 'outil Taizi déclaré : ' + nom)
  const taizi = list0.json.agents.find(a => a.id === 'taizi')
  assert.equal(taizi.bassin, 'direction')
  const zaochao = list0.json.agents.find(a => a.id === 'zaochao')
  assert.equal(zaochao.bassin, 'micro')
  assert.equal(zaochao.modele_effectif, 'sandbase-free')

  // Création d'un agent micro avec outils et budget.
  const c1 = await req('/agents/creer', { method: 'POST', body: {
    nom: 'Alice Analyste', role: 'Analyste', bassin: 'micro', modele: 'auto', outils: ['lire_fichier', 'recherche_web'], budget: 12.5,
  } })
  assert.equal(c1.status, 200, c1.text.slice(0, 200))
  assert.equal(c1.json.ok, true)
  const alice = c1.json.agent
  assert.equal(alice.id, 'alice-analyste')
  assert.equal(alice.nom, 'Alice Analyste')
  assert.equal(alice.role, 'Analyste')
  assert.equal(alice.bassin, 'micro')
  assert.equal(alice.bassin_force, true)
  assert.equal(alice.modele, 'auto')
  assert.equal(alice.modele_effectif, 'sandbase-free')
  assert.deepEqual(alice.outils, ['lire_fichier', 'recherche_web'])
  assert.equal(alice.budget, 12.5)
  assert.equal(alice.actif, true)
  assert.equal(alice.etat, 'actif')
  assert.equal(alice.kind, 'agent')
  assert.equal(c1.json.counts.total, list0.json.counts.total + 1)
  assert.match(c1.json.message, /Alice Analyste/)
  const rowA = one(DB, "SELECT * FROM ville_personnages WHERE id='alice-analyste'")
  assert.ok(rowA, 'agent réellement écrit dans ville_personnages')
  const dataA = JSON.parse(rowA.data)
  assert.equal(dataA.bassin, 'micro')
  assert.deepEqual(dataA.outils, ['lire_fichier', 'recherche_web'])
  assert.equal(dataA.budget, 12.5)
  assert.equal(dataA.kind, 'agent')
  assert.equal(dataA.parent, null)
  assert.equal(rowA.model, 'auto')
  const eqA = one(DB, "SELECT * FROM ville_equipe WHERE agent='alice-analyste'")
  assert.ok(eqA && eqA.statut === 'actif')
  assert.equal(eqA.mission, 'console-alice-analyste')

  // Création d'un agent direction avec modèle explicite : routage réel par le bassin stocké et le modèle de l'agent.
  const c2 = await req('/agents/creer', { method: 'POST', body: {
    nom: 'Bob Directeur', role: 'Chef de projet', bassin: 'direction', modele: 'deepseek-custom', budget: 100,
  } })
  assert.equal(c2.status, 200, c2.text.slice(0, 200))
  const bob = c2.json.agent
  assert.equal(bob.id, 'bob-directeur')
  assert.equal(bob.bassin, 'direction')
  assert.equal(bob.modele, 'deepseek-custom')
  assert.equal(bob.modele_effectif, 'deepseek-custom')
  assert.equal(bob.actif, true)
  assert.equal(bob.bassin_force, true)
  const rBob = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'bob-directeur' })
  assert.equal(rBob.status, 200)
  assert.equal(sc.calls.at(-1).url, DS_URL)
  assert.equal(sc.calls.at(-1).body.model, 'deepseek-custom', 'le modèle de l’agent est lu par la gateway')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleDs)
  const rAlice = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'alice-analyste' })
  assert.equal(rAlice.status, 200)
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleSand)

  // Configuration complète puis retour à auto (modèle effacé, bassin selon le rôle, budget sans limite).
  const cfg1 = await req('/agents/configurer', { method: 'POST', body: {
    id: 'alice-analyste', nom: 'Alice Cheffe', role: 'Cheffe des analyses', bassin: 'direction', modele: 'deepseek-alice',
    outils: ['lire_fichier'], budget: 50,
  } })
  assert.equal(cfg1.status, 200)
  assert.equal(cfg1.json.agent.nom, 'Alice Cheffe')
  assert.equal(cfg1.json.agent.role, 'Cheffe des analyses')
  assert.equal(cfg1.json.agent.bassin, 'direction')
  assert.equal(cfg1.json.agent.bassin_force, true)
  assert.equal(cfg1.json.agent.modele, 'deepseek-alice')
  assert.equal(cfg1.json.agent.outils.length, 1)
  assert.equal(cfg1.json.agent.budget, 50)
  assert.match(cfg1.json.message, /Alice Cheffe configuré/)
  const rAliceDir = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'alice-analyste' })
  assert.equal(rAliceDir.status, 200)
  assert.equal(sc.calls.at(-1).url, DS_URL)
  assert.equal(sc.calls.at(-1).body.model, 'deepseek-alice')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + cleDs)

  const cfg2 = await req('/agents/configurer', { method: 'POST', body: {
    id: 'alice-analyste', nom: 'Alice Analyste', role: 'Analyste', bassin: 'auto', modele: 'auto', outils: [], budget: null,
  } })
  assert.equal(cfg2.status, 200)
  assert.equal(cfg2.json.agent.bassin, 'micro')
  assert.equal(cfg2.json.agent.bassin_force, false)
  assert.equal(cfg2.json.agent.modele, 'auto')
  assert.equal(cfg2.json.agent.modele_effectif, 'sandbase-free')
  assert.deepEqual(cfg2.json.agent.outils, [])
  assert.equal(cfg2.json.agent.budget, null)
  const rowA2 = one(DB, "SELECT * FROM ville_personnages WHERE id='alice-analyste'")
  assert.equal(JSON.parse(rowA2.data).bassin, null, 'bassin auto réellement effacé')
  assert.equal(rowA2.model, 'auto')
  const rAliceAuto = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'alice-analyste' })
  assert.equal(rAliceAuto.status, 200)
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions', 'bassin auto suit le rôle (micro)')

  // Arrêt, relance, état visible dans la liste.
  const stop = await req('/agents/arreter', { method: 'POST', body: { id: 'alice-analyste', motif: 'Pause de test' } })
  assert.equal(stop.status, 200)
  assert.equal(stop.json.agent.actif, false)
  assert.equal(stop.json.agent.etat, 'arrete')
  assert.match(stop.json.agent.retire_motif, /Pause de test/)
  assert.match(stop.json.message, /arrêté/)
  assert.equal(one(DB, "SELECT statut FROM ville_equipe WHERE agent='alice-analyste'").statut, 'retire')
  const dataStop = JSON.parse(one(DB, "SELECT data FROM ville_personnages WHERE id='alice-analyste'").data)
  assert.equal(dataStop.actif, false)
  assert.equal(dataStop.retire, true)
  const listStop = await req('/agents')
  assert.equal(listStop.json.agents.find(a => a.id === 'alice-analyste').actif, false)

  const re = await req('/agents/relancer', { method: 'POST', body: { id: 'alice-analyste' } })
  assert.equal(re.status, 200)
  assert.equal(re.json.agent.actif, true)
  assert.equal(re.json.agent.retire_motif, null)
  assert.match(re.json.message, /relancé/)
  assert.equal(one(DB, "SELECT statut FROM ville_equipe WHERE agent='alice-analyste'").statut, 'actif')
  const dataRe = JSON.parse(one(DB, "SELECT data FROM ville_personnages WHERE id='alice-analyste'").data)
  assert.equal(dataRe.actif, true)
  assert.equal(dataRe.retire, false)

  // Promotion : un micro passe en direction (chef + bassin payant), le routage suit.
  const carol = await req('/agents/creer', { method: 'POST', body: { nom: 'Carol Micro', role: 'Assistante', bassin: 'micro' } })
  assert.equal(carol.status, 200)
  const carolId = carol.json.agent.id
  const promo = await req('/agents/promouvoir', { method: 'POST', body: { id: carolId } })
  assert.equal(promo.status, 200)
  assert.equal(promo.json.agent.bassin, 'direction')
  assert.equal(promo.json.agent.chef, true)
  assert.equal(promo.json.agent.bassin_force, true)
  assert.match(promo.json.message, /promu en direction/)
  const dataCarol = JSON.parse(one(DB, 'SELECT data FROM ville_personnages WHERE id=?', carolId).data)
  assert.equal(dataCarol.bassin, 'direction')
  assert.equal(dataCarol.chef, true)
  const rCarol = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: carolId })
  assert.equal(rCarol.status, 200)
  assert.equal(sc.calls.at(-1).url, DS_URL)

  // Sous-agent : parent réel, bassin micro forcé même si direction demandée, outils et budget appliqués.
  const sub = await req('/agents/sous-agent', { method: 'POST', body: {
    parent: 'alice-analyste', nom: 'Aide Alice', role: 'Assistante de recherche', bassin: 'direction', outils: ['lire_fichier'], budget: 2,
  } })
  assert.equal(sub.status, 200, sub.text.slice(0, 200))
  const aide = sub.json.agent
  assert.equal(aide.id, 'aide-alice')
  assert.equal(aide.kind, 'sous-agent')
  assert.equal(aide.parent, 'alice-analyste')
  assert.equal(aide.bassin, 'micro')
  assert.equal(aide.outils[0], 'lire_fichier')
  assert.equal(aide.budget, 2)
  assert.equal(aide.actif, true)
  assert.match(sub.json.message, /Sous-agent/)
  const dataAide = JSON.parse(one(DB, "SELECT data FROM ville_personnages WHERE id='aide-alice'").data)
  assert.equal(dataAide.kind, 'sous-agent')
  assert.equal(dataAide.parent, 'alice-analyste')
  assert.equal(dataAide.bassin, 'micro')
  const subDef = await req('/agents/sous-agent', { method: 'POST', body: { parent: 'alice-analyste', role: 'Assistant' } })
  assert.equal(subDef.status, 200)
  assert.equal(subDef.json.agent.nom, 'Sous-agent de Alice Analyste')
  assert.equal(subDef.json.agent.kind, 'sous-agent')

  // Validations et introuvables.
  assert.equal((await req('/agents/creer', { method: 'POST', body: { role: 'Sans nom' } })).status, 400)
  assert.equal((await req('/agents/creer', { method: 'POST', body: { nom: 'Sans rôle' } })).status, 400)
  assert.equal((await req('/agents/creer', { method: 'POST', body: { nom: 'Mauvais outil', role: 'Test', outils: ['outil_bidon'] } })).status, 400)
  assert.equal((await req('/agents/creer', { method: 'POST', body: { nom: 'Mauvais budget', role: 'Test', budget: -3 } })).status, 400)
  assert.equal((await req('/agents/configurer', { method: 'POST', body: { id: 'inconnu', role: 'X' } })).status, 404)
  assert.equal((await req('/agents/configurer', { method: 'POST', body: { id: 'alice-analyste', bassin: 'autre' } })).status, 400)
  assert.equal((await req('/agents/configurer', { method: 'POST', body: { id: 'alice-analyste', nom: '' } })).status, 400)
  assert.equal((await req('/agents/configurer', { method: 'POST', body: { id: 'alice-analyste', role: '' } })).status, 400)
  assert.equal((await req('/agents/arreter', { method: 'POST', body: { id: 'inconnu' } })).status, 404)
  assert.equal((await req('/agents/relancer', { method: 'POST', body: { id: 'inconnu' } })).status, 404)
  assert.equal((await req('/agents/promouvoir', { method: 'POST', body: { id: 'inconnu' } })).status, 404)
  assert.equal((await req('/agents/sous-agent', { method: 'POST', body: { parent: 'inconnu', nom: 'X', role: 'Y' } })).status, 404)
})

test('Gateway · état, journal réel, redémarrage et remise à zéro des cooldowns', async () => {
  const { DB, rt, req, sc } = await setup()
  const vide = await req('/gateway')
  assert.equal(vide.status, 200)
  assert.equal(vide.json.ok, true)
  assert.equal(vide.json.actif, false)
  assert.equal(vide.json.mode, 'aucun')
  assert.equal(vide.json.generation >= 1, true)
  assert.ok(Array.isArray(vide.json.journal))
  assert.equal(vide.json.journal[0].action, 'demarrage')
  assert.equal(vide.json.resume.direction.disponible, false)
  assert.equal(vide.json.resume.micro.en_attente, true)

  const add = await req('/fournisseurs', { method: 'POST', body: {
    nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: 'cle-sand-gw-444',
  } })
  assert.equal(add.status, 200)
  const idSand = add.json.fournisseur.id
  // Un appel réel réussi est compté dans l'état.
  const okCall = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'zaochao' })
  assert.equal(okCall.status, 200)
  assert.equal((await rt.etat()).resume.micro.appels_gratuits, 1)
  // Un quota épuisé met le fournisseur en repos (429) : plus aucun appel possible tant qu'il n'est pas rechargé.
  sc.state.quota = true
  const epuise = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'zaochao' })
  assert.equal(epuise.status, 503)
  const avecRepos = await rt.etat()
  assert.deepEqual(avecRepos.resume.micro.en_repos, ['sandbase'])
  assert.equal(avecRepos.resume.micro.en_attente, true)
  sc.state.quota = false

  // Redémarrage par la route : nouvelle génération, journal, cooldown remis à zéro et fournisseur de nouveau disponible.
  const avantGen = await rt.etat()
  const restart = await req('/gateway/redemarrer', { method: 'POST', body: {} })
  assert.equal(restart.status, 200)
  assert.equal(restart.json.ok, true)
  assert.equal(restart.json.redemarre, true)
  assert.equal(restart.json.generation, avantGen.generation + 1)
  assert.deepEqual(restart.json.resume.micro.en_repos, [], 'le redémarrage reconstruit la gateway et vide les repos')
  assert.equal(restart.json.resume.micro.en_attente, false)
  const relance = await rt.gateway(0, [{ role: 'user', content: 'x' }], { agent: 'zaochao' })
  assert.equal(relance.status, 200, 'le fournisseur est de nouveau appelable après redémarrage')
  assert.match(restart.json.message, /redémarrée/i)
  assert.equal(restart.json.journal[0].action, 'redemarrage')
  assert.equal(restart.json.journal[0].auteur, 'proprietaire')
  assert.equal(restart.json.journal[0].ok, true)
  assert.ok(restart.json.journal[0].detail.includes('génération'))
  assert.ok(!JSON.stringify(restart.json).includes('cle-sand-gw-444'))
  const apres = await req('/gateway')
  assert.equal(apres.json.generation, restart.json.generation)
  assert.equal(apres.json.journal[0].action, 'redemarrage')
  assert.ok(apres.json.journal.length >= 3)
  for (const j of apres.json.journal) assert.ok('at' in j && 'action' in j && 'detail' in j && 'ok' in j && 'auteur' in j)
  // La gateway de la route est celle du runtime du test : on vérifie qu'un second runtime relit le journal en base.
  const rt3 = createGatewayRuntime({ db: DB, env: {}, fetchImpl: sc.fetchImpl })
  await rt3.refresh()
  const e3 = await rt3.etat()
  assert.ok(e3.journal.some(j => j.action === 'redemarrage'))
  assert.equal(e3.mode, 'bassins')
  assert.equal(e3.resume.micro.fournisseurs[0], 'sandbase')
  assert.equal((await req('/modeles')).json.micro.id, idSand)
})
