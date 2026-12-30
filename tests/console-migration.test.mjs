import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { createGatewayRuntime, infMigrerCleEnvVault } from '../scripts/inference.mjs'

const DS_KEY = 'sk-deepseek-migration-secret-0001'
const FREE = [
  { name: 'sandbase', baseUrl: 'https://sandbase.example/v1', model: 'sandbase-free', apiKey: 'cle-sand-free-1111' },
  { name: 'orcarouter', baseUrl: 'https://orcarouter.example/v1', model: 'orca-free', apiKey: 'cle-orca-free-2222' },
  { name: 'tokenharbor', baseUrl: 'https://tokenharbor.example/v1', model: 'harbor-free', apiKey: 'cle-harbor-free-3333' },
  { name: 'vaaya', baseUrl: 'https://vaaya.example/v1', model: 'vaaya-free', apiKey: 'cle-vaaya-free-4444' },
]
const FREE_JSON = JSON.stringify(FREE)
const rows = (db, sql, ...args) => db.prepare(sql).bind(...args).all().results || []
const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first()

function scenario() {
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    calls.push({ url, auth: init?.headers?.authorization || null, model: body.model, max_tokens: body.max_tokens })
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' } }] })
  }
  return { calls, fetchImpl }
}

test('Migration · la clé DeepSeek de l’environnement passe au coffre via la route fournisseurs, à chaud, gratuits intacts', async () => {
  const DB = openDB(':memory:')
  const sc = scenario()
  const env = { DEEPSEEK_API_KEY: DS_KEY, IDLE_INFERENCE_PROVIDERS: FREE_JSON }
  const rt = createGatewayRuntime({ db: DB, env, fetchImpl: sc.fetchImpl })
  const res = await infMigrerCleEnvVault(DB, rt, env)
  assert.equal(res.ok, true)
  assert.equal(res.migre, true)
  assert.equal(res.slug, 'deepseek')
  assert.match(res.cle_empreinte, /^[0-9a-f]{12}…$/)
  assert.ok(!JSON.stringify(res).includes(DS_KEY), 'le résultat de migration ne contient jamais la clé')

  const fournisseurs = rows(DB, 'SELECT * FROM ville_inference_fournisseurs')
  assert.equal(fournisseurs.length, 1, 'seul DeepSeek est ajouté en base ; les gratuits restent dans l’environnement')
  assert.equal(fournisseurs[0].slug, 'deepseek')
  assert.equal(fournisseurs[0].type, 'payant')
  assert.equal(fournisseurs[0].base_url, 'https://api.deepseek.com')
  assert.equal(fournisseurs[0].modele, 'deepseek-flash')
  const coffre = rows(DB, 'SELECT * FROM ville_cles_coffre')
  assert.equal(coffre.length, 1)
  assert.equal(coffre[0].fournisseur, 'deepseek')
  assert.equal(coffre[0].portee, 'inference')
  assert.equal(coffre[0].statut, 'configure')
  assert.match(String(coffre[0].secret_chiffre), /^v1\./)
  assert.ok(!String(coffre[0].secret_chiffre).includes(DS_KEY), 'la clé est chiffrée au coffre')
  const journal = rows(DB, 'SELECT * FROM ville_gateway_journal ORDER BY id')
  assert.ok(journal.some(j => j.action === 'cle_ajoutee' && j.auteur === 'migration'), 'migration journalisée')
  assert.ok(!JSON.stringify(journal).includes(DS_KEY), 'aucune clé en clair dans le journal')
  assert.ok(!JSON.stringify(rows(DB, 'SELECT * FROM ville_inference_fournisseurs')).includes(DS_KEY))

  // Prise à chaud : la gateway est déjà active et servie depuis la base sans autre rechargement.
  assert.ok(rt.gateway.status().runtime.generation >= 1)
  const etat = await rt.etat()
  assert.equal(etat.actif, true)
  assert.equal(etat.resume.direction.disponible, true)
  assert.equal(etat.resume.direction.source, 'base')
  assert.equal(etat.resume.direction.modele, 'deepseek-flash')
  assert.deepEqual(rt.gateway.status().bassins.micro.fournisseurs, ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya'], 'rotation gratuite conservée dans l’ordre')

  // La route des fournisseurs relit la migration sans jamais réafficher la clé.
  const vue = await worker.fetch(new Request('https://local/api/ville/console/fournisseurs'), { DB, GATEWAY_CONTROL: rt })
  const vueTexte = await vue.text()
  const vueJson = JSON.parse(vueTexte)
  assert.equal(vueJson.fournisseurs.length, 1)
  assert.equal(vueJson.fournisseurs[0].slug, 'deepseek')
  assert.equal(vueJson.fournisseurs[0].cle_configuree, true)
  assert.ok(!vueTexte.includes(DS_KEY))

  // Appel direction : clé du coffre. Appel micro : premier gratuit de l'environnement, avec sa clé.
  const d = await rt.gateway(0, [{ role: 'user', content: 'Bonjour' }], { agent: 'taizi' })
  assert.equal(d.status, 200)
  assert.equal(sc.calls.at(-1).url, 'https://api.deepseek.com/chat/completions')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + DS_KEY)
  const m = await rt.gateway(0, [{ role: 'user', content: 'Veille' }], { agent: 'robot-test', kind: 'robot' })
  assert.equal(m.status, 200)
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions')
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + FREE[0].apiKey)
})

test('Migration · idempotente, le coffre reste prioritaire après retrait de la variable d’environnement', async () => {
  const DB = openDB(':memory:')
  const sc = scenario()
  const env = { DEEPSEEK_API_KEY: DS_KEY, IDLE_INFERENCE_PROVIDERS: FREE_JSON }
  const rt = createGatewayRuntime({ db: DB, env, fetchImpl: sc.fetchImpl })
  const first = await infMigrerCleEnvVault(DB, rt, env)
  assert.equal(first.migre, true)
  const generation = rt.gateway.status().runtime.generation
  const nbJournal = rows(DB, 'SELECT id FROM ville_gateway_journal').length
  const second = await infMigrerCleEnvVault(DB, rt, env)
  assert.equal(second.ok, true)
  assert.equal(second.migre, false)
  assert.equal(second.raison, 'deja_au_coffre')
  assert.equal(rows(DB, 'SELECT id FROM ville_inference_fournisseurs').length, 1)
  assert.equal(rows(DB, 'SELECT id FROM ville_cles_coffre').length, 1)
  assert.equal(rows(DB, 'SELECT id FROM ville_gateway_journal').length, nbJournal, 'aucun doublon au journal')
  assert.equal(rt.gateway.status().runtime.generation, generation, 'aucun rechargement inutile')

  // Redémarrage simulé sans la variable d'environnement : la clé du coffre prend le relais.
  const envSansCle = { IDLE_INFERENCE_PROVIDERS: FREE_JSON }
  const rt2 = createGatewayRuntime({ db: DB, env: envSansCle, fetchImpl: sc.fetchImpl })
  await rt2.refresh('demarrage', 'test')
  assert.equal(rt2.gateway.status().bassins.direction.disponible, true)
  assert.equal((await rt2.etat()).resume.direction.source, 'base')
  assert.deepEqual(rt2.gateway.status().bassins.micro.fournisseurs, ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya'])
  const d2 = await rt2.gateway(0, [{ role: 'user', content: 'Bonjour' }], { agent: 'taizi' })
  assert.equal(d2.status, 200)
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + DS_KEY, 'la clé du coffre sert même sans variable d’environnement')
  const m2 = await rt2.gateway(0, [{ role: 'user', content: 'Veille' }], { agent: 'robot-test', kind: 'robot' })
  assert.equal(m2.status, 200)
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions')

  // Si une autre valeur d'environnement traîne encore, le coffre gagne.
  const envAutre = { DEEPSEEK_API_KEY: 'sk-ancienne-valeur-9999', IDLE_INFERENCE_PROVIDERS: FREE_JSON }
  const rt3 = createGatewayRuntime({ db: DB, env: envAutre, fetchImpl: sc.fetchImpl })
  await rt3.refresh('demarrage', 'test')
  const d3 = await rt3.gateway(0, [{ role: 'user', content: 'Bonjour' }], { agent: 'taizi' })
  assert.equal(d3.status, 200)
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + DS_KEY)
})

test('Migration · coffre vide : le repli par DEEPSEEK_API_KEY continue de fonctionner sans migration', async () => {
  const DB = openDB(':memory:')
  const sc = scenario()
  const env = { DEEPSEEK_API_KEY: DS_KEY, IDLE_INFERENCE_PROVIDERS: FREE_JSON }
  const rt = createGatewayRuntime({ db: DB, env, fetchImpl: sc.fetchImpl })
  await rt.refresh('demarrage', 'test')
  const etat = await rt.etat()
  assert.equal(etat.actif, true)
  assert.equal(etat.resume.direction.disponible, true)
  assert.equal(etat.resume.direction.source, 'environnement')
  assert.deepEqual(rt.gateway.status().bassins.micro.fournisseurs, ['sandbase', 'orcarouter', 'tokenharbor', 'vaaya'])
  assert.equal(rows(DB, 'SELECT id FROM ville_cles_coffre').length, 0, 'coffre vide avant migration')
  const d = await rt.gateway(0, [{ role: 'user', content: 'Bonjour' }], { agent: 'taizi' })
  assert.equal(d.status, 200)
  assert.equal(sc.calls.at(-1).auth, 'Bearer ' + DS_KEY)
  const m = await rt.gateway(0, [{ role: 'user', content: 'Veille' }], { agent: 'robot-test', kind: 'robot' })
  assert.equal(m.status, 200)
  assert.equal(sc.calls.at(-1).url, 'https://sandbase.example/v1/chat/completions')

  // Sans clé d'environnement et sans coffre : la migration est un no-op propre.
  const DB2 = openDB(':memory:')
  const rtVide = createGatewayRuntime({ db: DB2, env: { IDLE_INFERENCE_PROVIDERS: FREE_JSON }, fetchImpl: sc.fetchImpl })
  const noop = await infMigrerCleEnvVault(DB2, rtVide, { IDLE_INFERENCE_PROVIDERS: FREE_JSON })
  assert.equal(noop.ok, true)
  assert.equal(noop.migre, false)
  assert.equal(noop.raison, 'cle_env_absente')
  await rtVide.refresh(null)
  assert.equal(rows(DB2, 'SELECT id FROM ville_inference_fournisseurs').length, 0)
})

test('Migration · les serveurs VPS et local lancent la migration au démarrage et aucun compose ne contient la clé', () => {
  for (const file of ['scripts/vps.mjs', 'scripts/serve.mjs']) {
    const src = readFileSync(file, 'utf8')
    assert.match(src, /infMigrerCleEnvVault/, file + ' importe et appelle la migration')
    assert.ok(src.indexOf('infMigrerCleEnvVault(') < src.indexOf("refresh('demarrage'"), file + ' migre avant le démarrage de la gateway')
  }
  const vps = readFileSync('scripts/vps.mjs', 'utf8')
  assert.match(vps, /cleEnvPresente=Boolean\(String\(process\.env\.DEEPSEEK_API_KEY\|\|''\)\.trim\(\)\)/, 'le VPS démarre la gateway si seule la clé payante est fournie')
  for (const file of ['compose.yaml', 'product/compose.yaml', 'compose.override.example.yml']) {
    const src = readFileSync(file, 'utf8')
    assert.ok(!src.includes('DEEPSEEK_API_KEY'), file + ' ne contient pas de clé payante en clair')
  }
  const example = readFileSync('compose.override.example.yml', 'utf8')
  assert.match(example, /IDLE_INFERENCE_PROVIDERS/, 'l’exemple garde les fournisseurs gratuits')
})
