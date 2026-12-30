import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { createGatewayRuntime } from '../scripts/inference.mjs'

const DS_URL = 'https://api.deepseek.com/chat/completions'
const SAND_URL = 'https://sandbase.example/v1/chat/completions'
const rows = (db, sql, ...args) => db.prepare(sql).bind(...args).all().results || []
const PILOTAGE = ['gateway_etat', 'gateway_redemarrer', 'modele_changer', 'cle_ajouter']

async function post(env, path, body, extraHeaders = {}) {
  const r = await worker.fetch(new Request('https://local' + path, {
    method: 'POST',
    headers: { 'x-city': '1', 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body || {}),
  }), env)
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text }
}

async function bootstrap(env, fetchImpl) {
  const DB = env.DB
  const rt = createGatewayRuntime({ db: DB, env: {}, fetchImpl })
  await rt.refresh('demarrage', 'systeme')
  env.GATEWAY = rt.gateway
  env.GATEWAY_CONTROL = rt
  await post(env, '/api/ville/console/fournisseurs', {
    nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: 'sk-bootstrap-key-111',
  })
  return rt
}

test('Taizi · « redémarre ta gateway et remets-toi en route » exécute réellement ses quatre outils', async () => {
  const DB = openDB(':memory:')
  const env = { DB }
  const requests = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    requests.push({ url, auth: init?.headers?.authorization || null, body })
    if (body.max_tokens === 16) return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' } }] })
    const last = body.messages?.at(-1)
    if (last?.role === 'user') {
      return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: null, tool_calls: [
        { id: 'appel-1', type: 'function', function: { name: 'cle_ajouter', arguments: JSON.stringify({
          nom: 'Sandbase', base_url: 'https://sandbase.example/v1', modele: 'sandbase-base', cle: 'cle-sand-mission-777', type: 'gratuit',
        }) } },
        { id: 'appel-2', type: 'function', function: { name: 'modele_changer', arguments: JSON.stringify({
          bassin: 'micro', fournisseur: 'sandbase', modele: 'sandbase-mission',
        }) } },
        { id: 'appel-3', type: 'function', function: { name: 'gateway_etat', arguments: '{}' } },
        { id: 'appel-4', type: 'function', function: { name: 'gateway_redemarrer', arguments: '{}' } },
      ] } }] })
    }
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Gateway redémarrée et remise en route.' } }] })
  }
  const rt = await bootstrap(env, fetchImpl)
  const genAvant = (await rt.etat()).generation
  const rep = await post(env, '/api/ville/chat', { channel: 'person:taizi', text: 'Redémarre ta gateway et remets-toi en route.' })
  assert.equal(rep.status, 200, rep.text.slice(0, 300))
  assert.equal(rep.json.ok, true)
  assert.equal(rep.json.message.body, 'Gateway redémarrée et remise en route.')
  assert.equal(rep.json.message.model, 'deepseek/deepseek-flash')

  const trace = rep.json.message.meta.tools
  assert.deepEqual(trace.map(t => t.outil), ['cle_ajouter', 'modele_changer', 'gateway_etat', 'gateway_redemarrer'])
  for (const t of trace) assert.equal(t.ok, true, t.outil + ' doit réussir : ' + t.resume)
  const traceCle = trace.find(t => t.outil === 'cle_ajouter')
  assert.equal(traceCle.args.cle, '•••', 'la clé est masquée dans la trace')
  assert.equal(traceCle.args.nom, 'Sandbase')
  assert.match(traceCle.resume, /coffre/i)
  const traceModele = trace.find(t => t.outil === 'modele_changer')
  assert.equal(traceModele.args.bassin, 'micro')
  assert.equal(traceModele.args.modele, 'sandbase-mission')
  assert.match(traceModele.resume, /micro.*sandbase.*sandbase-mission/i)
  assert.match(trace.find(t => t.outil === 'gateway_redemarrer').resume, /génération \d+/)

  // Le secret n'apparaît nulle part : réponse, trace, résultats d'outils renvoyés au modèle, journal, coffre en clair.
  // (Le modèle a lui-même fourni la clé dans son appel d'outil : son propre message assistant la contient, c'est normal.)
  const secrets = ['cle-sand-mission-777', 'sk-bootstrap-key-111']
  for (const s of secrets) {
    assert.equal(rep.text.includes(s), false, 'réponse sans clé')
    assert.equal(JSON.stringify(rep.json.message.meta).includes(s), false, 'trace sans clé')
    for (const req of requests) {
      const resultatsOutils = (req.body.messages || []).filter(m => m.role === 'tool')
      assert.equal(JSON.stringify(resultatsOutils).includes(s), false, 'résultat d’outil sans clé')
    }
  }
  const dernierEtat = await rt.etat()
  assert.equal(JSON.stringify(dernierEtat).includes('cle-sand-mission-777'), false, 'état et journal sans clé')
  const coffre = rows(DB, 'SELECT * FROM ville_cles_coffre')
  assert.equal(coffre.length, 2)
  for (const c of coffre) {
    assert.match(String(c.secret_chiffre), /^v1\./)
    assert.ok(!c.secret_chiffre.includes('cle-sand-mission-777'))
    assert.ok(!c.secret_chiffre.includes('sk-bootstrap-key-111'))
  }
  assert.equal(JSON.stringify(rows(DB, 'SELECT * FROM ville_gateway_journal')).includes('cle-sand-mission-777'), false)

  // La mission a réellement changé la gateway : génération, fournisseur, modèle micro, journal, puis appel micro réel.
  assert.equal(dernierEtat.generation, genAvant + 3, 'cle_ajouter + modele_changer + gateway_redemarrer')
  assert.equal(dernierEtat.actif, true)
  assert.deepEqual(dernierEtat.resume.micro.fournisseurs, ['sandbase'])
  assert.deepEqual(dernierEtat.resume.micro.en_repos, [])
  assert.equal(rt.modeleBassin('micro'), 'sandbase-mission')
  const saveMicro = rows(DB, "SELECT * FROM ville_inference_modeles WHERE bassin='micro'")
  assert.equal(saveMicro.length, 1)
  assert.equal(saveMicro[0].modele, 'sandbase-mission')
  assert.equal(rows(DB, "SELECT * FROM ville_inference_fournisseurs WHERE slug='sandbase'").length, 1)
  const journal = dernierEtat.journal
  assert.equal(journal[0].action, 'redemarrage')
  assert.equal(journal[0].auteur, 'taizi')
  assert.equal(journal[0].ok, true)
  assert.ok(journal.some(j => j.action === 'modele_change' && j.auteur === 'taizi' && j.ok))
  assert.ok(journal.some(j => j.action === 'cle_ajoutee' && j.auteur === 'taizi' && j.ok))
  assert.equal(journal.some(j => j.action === 'gateway_etat'), false, 'consulter l’état n’écrit pas au journal')

  const avantAppel = requests.length
  const micro = await rt.gateway(0, [{ role: 'user', content: 'Veille' }], { agent: 'zaochao' })
  assert.equal(micro.status, 200)
  assert.equal((await micro.json()).model, 'sandbase/sandbase-mission')
  assert.equal(requests.length, avantAppel + 1)
  assert.equal(requests.at(-1).url, SAND_URL)
  assert.equal(requests.at(-1).auth, 'Bearer cle-sand-mission-777')
  assert.equal(requests.at(-1).body.model, 'sandbase-mission')

  // Les deux appels modèle de la mission ont bien reçu les outils de pilotage et le modèle direction.
  const appelsMission = requests.filter(r => r.body.max_tokens !== 16).slice(0, 2)
  assert.equal(appelsMission.length, 2)
  for (const appel of appelsMission) {
    assert.equal(appel.url, DS_URL)
    assert.equal(appel.body.model, 'deepseek-flash')
    const noms = (appel.body.tools || []).map(t => t.function?.name)
    for (const outil of PILOTAGE) assert.ok(noms.includes(outil), 'outil Taizi transmis au modèle : ' + outil)
  }
})

test('Outils · un agent micro ne reçoit pas le pilotage, un agent filtré n’a que ses outils, son modèle est transmis', async () => {
  const DB = openDB(':memory:')
  const env = { DB }
  const requests = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    requests.push({ url, auth: init?.headers?.authorization || null, body })
    if (body.max_tokens === 16) return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' } }] })
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Réponse réelle simulée.' } }] })
  }
  const rt = await bootstrap(env, fetchImpl)
  await post(env, '/api/ville/console/fournisseurs', {
    nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: 'cle-sand-agents-222',
  })

  const chat = async id => {
    const rep = await post(env, '/api/ville/chat', { channel: 'person:' + id, text: 'État rapide.' })
    assert.equal(rep.status, 200, rep.text.slice(0, 300))
    return { rep, dernier: requests.at(-1), noms: (requests.at(-1).body.tools || []).map(t => t.function?.name) }
  }

  // Taizi : direction, reçoit les quatre outils de pilotage.
  const t = await chat('taizi')
  assert.equal(t.dernier.url, DS_URL)
  assert.equal(t.dernier.body.model, 'deepseek-flash')
  for (const o of PILOTAGE) assert.ok(t.noms.includes(o))

  // Micro existant : aucun outil de pilotage, modèle du bassin micro, clé du coffre micro.
  const m = await chat('zaochao')
  assert.equal(m.dernier.url, SAND_URL)
  assert.equal(m.dernier.auth, 'Bearer cle-sand-agents-222')
  assert.equal(m.dernier.body.model, 'sandbase-free')
  assert.equal(m.rep.json.message.model, 'sandbase/sandbase-free')
  assert.ok(m.noms.length > 0)
  for (const o of PILOTAGE) assert.equal(m.noms.includes(o), false, 'micro sans outil de pilotage : ' + o)

  // Agent direction créé par l'écran avec une liste d'outils explicite : seuls ces outils sont transmis, avec son modèle.
  const dir = await post(env, '/api/ville/console/agents/creer', {
    nom: 'Directeur Outils', role: 'Chef des opérations', bassin: 'direction', modele: 'deepseek-dir', outils: ['lire_fichier', 'gateway_redemarrer'],
  })
  assert.equal(dir.status, 200)
  const d = await chat(dir.json.agent.id)
  assert.deepEqual(d.noms, ['lire_fichier', 'gateway_redemarrer'])
  assert.equal(d.dernier.url, DS_URL)
  assert.equal(d.dernier.auth, 'Bearer sk-bootstrap-key-111')
  assert.equal(d.dernier.body.model, 'deepseek-dir')
  assert.equal(d.rep.json.message.model, 'deepseek/deepseek-dir')

  // Agent micro créé par l'écran avec modèle explicite et un seul outil : le modèle de l'agent prime sur celui du bassin.
  const micro = await post(env, '/api/ville/console/agents/creer', {
    nom: 'Micro Perso', role: 'Assistante', bassin: 'micro', modele: 'micro-perso', outils: ['lire_fichier'],
  })
  assert.equal(micro.status, 200)
  const p = await chat(micro.json.agent.id)
  assert.deepEqual(p.noms, ['lire_fichier'])
  assert.equal(p.dernier.url, SAND_URL)
  assert.equal(p.dernier.body.model, 'micro-perso')
  assert.equal(p.rep.json.message.model, 'sandbase/micro-perso')

  // Sans GATEWAY_CONTROL, l'outil de pilotage échoue proprement et le dit dans la trace, sans casser la mission.
  const DB2 = openDB(':memory:')
  const env2 = { DB: DB2 }
  let step = 0
  const fetch2 = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    if (body.max_tokens === 16) return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' } }] })
    step++
    if (step === 1) {
      return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: null, tool_calls: [
        { id: 'x1', type: 'function', function: { name: 'gateway_redemarrer', arguments: '{}' } },
      ] } }] })
    }
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Je n’ai pas pu redémarrer la gateway.' } }] })
  }
  const rt2 = createGatewayRuntime({ db: DB2, env: {}, fetchImpl: fetch2 })
  await rt2.refresh('demarrage', 'systeme')
  await rt2.fournisseurAjouter({ nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: 'sk-bootstrap-key-111' }, 'proprietaire')
  env2.GATEWAY = rt2.gateway
  const rep2 = await post(env2, '/api/ville/chat', { channel: 'person:taizi', text: 'Redémarre ta gateway.' })
  assert.equal(rep2.status, 200, rep2.text.slice(0, 300))
  const trace2 = rep2.json.message.meta.tools
  assert.equal(trace2.length, 1)
  assert.equal(trace2[0].outil, 'gateway_redemarrer')
  assert.equal(trace2[0].ok, false)
  assert.match(trace2[0].resume, /Contrôle de la gateway indisponible/)
  assert.equal((await rt2.etat()).journal.some(j => j.action === 'redemarrage'), false)
})
