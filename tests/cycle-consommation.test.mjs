import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { parseProviders, clesEnvMultiples, createProviderGateway, createGatewayRuntime } from '../scripts/inference.mjs'
import { cycleNextDelayMs } from '../scripts/cycle-loop.mjs'
import { piecesOverviewHtml } from '../src/pieces.js'
import { autonomieViewHtml } from '../src/autonomie.js'
import worker from '../dist/server/index.js'

const jours = (n) => n * 24 * 3600 * 1000
const heures = (n) => n * 3600 * 1000

function modelMock(calls) {
  return async input => {
    const id = input.personnage?.id
    calls.push(id)
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel, mesures et sources vérifiables.' }), model: 'mock-conso' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Relever les mesures réelles', consigne: 'Relève les mesures réelles de la zone.' }] }), model: 'mock-conso' }
    if (id === 'shangshu') return { text: 'Rapport compilé à partir des résultats réels.', model: 'mock-conso' }
    return { text: 'Décision réelle de cycle à partir des besoins mesurés.', model: 'mock-conso' }
  }
}

async function workerCycle(env) {
  const r = await worker.fetch(new Request('https://local/api/ville/edict/cycle', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}',
  }), env)
  return { status: r.status, json: await r.json() }
}

test('Consommation · cycle réel : jetons mesurés affichés et journalisés, décisions mises en cache', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-conso-cycle-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB(':memory:')
    const providerCalls = []
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init?.body || '{}')
      const prompt = String(body.messages?.[0]?.content || '')
      providerCalls.push({ url, auth: init?.headers?.authorization || '', model: body.model })
      let content = 'Décision réelle de cycle à partir des besoins mesurés.'
      if (/approuve/.test(prompt)) content = JSON.stringify({ approuve: true, motif: 'Plan réel, mesures et sources vérifiables.' })
      else if (/Sous-tâches candidates réelles/.test(prompt)) content = JSON.stringify({ taches: [{ role: 'hubu', titre: 'Relever les mesures réelles', consigne: 'Relève les mesures réelles de la zone.' }] })
      else if (/Rédige le rapport final/.test(prompt)) content = 'Rapport compilé à partir des résultats réels.'
      return Response.json({ model: body.model || 'm', choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 } })
    }
    const providers = [{ name: 'gratuit-cycle', baseUrl: 'https://cycle.example/v1', model: 'modele-cycle', apiKey: 'k-cycle', cooldownSeconds: 60 }]
    const rt = createGatewayRuntime({ db: DB, env: { DEEPSEEK_API_KEY: 'sk-cycle', IDLE_INFERENCE_PROVIDERS: JSON.stringify(providers) }, fetchImpl })
    await rt.refresh('test', 'test')
    const env = { DB, GATEWAY: rt.gateway, GATEWAY_CONTROL: rt }
    const { status, json } = await workerCycle(env)
    assert.equal(status, 200)
    assert.equal(json.ok, true, JSON.stringify(json).slice(0, 400))
    assert.ok(json.modeleAppeles >= 2, 'le cycle normal appelle réellement le modèle')
    assert.ok(providerCalls.length >= 2)
    const conso = json.consommation
    assert.ok(conso && conso.jetons_utilises > 0, 'jetons mesurés réels : ' + JSON.stringify(conso))
    assert.equal(conso.budget_jetons, 60000)
    assert.equal(conso.jetons_fenetre, conso.jetons_utilises)
    const somme = DB.prepare('SELECT COALESCE(SUM(tokens_total),0) s FROM ville_inference_consommation').first().s
    assert.equal(conso.jetons_utilises, somme, 'le chiffre affiché est la somme réelle des usages fournisseurs')
    assert.ok(conso.intervalle_ms >= 15000)
    assert.match(json.prochain_essai_at, /^\d{4}-\d{2}-\d{2}T/)
    assert.ok(json.decisions_utiles > 0)
    // Cache persistant : les décisions réelles sont rangées pour ne pas être redemandées.
    const cache = DB.prepare('SELECT COUNT(*) n FROM ville_decision_cache').first().n
    assert.ok(cache > 0)
    // Journal : chiffre réel + prochain essai daté.
    const journal = DB.prepare("SELECT * FROM ville_gateway_journal WHERE action='cycle_budget' ORDER BY id DESC LIMIT 1").first()
    assert.ok(journal)
    assert.match(journal.detail, new RegExp(`jetons ${conso.jetons_utilises}/60000`))
    assert.match(journal.detail, /prochain essai à \d{4}-\d{2}-\d{2}T/)
    // Écran OpenClaw : jetons mesurés réels + aucun état inventé.
    const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), env)).json()
    assert.equal(vue.bassins.consommation.jetons_fenetre, conso.jetons_utilises)
    assert.equal(vue.bassins.consommation.budget_jetons, 60000)
    assert.equal(vue.bassins.etat_inference.aucun_disponible, false)
    const droits = await (await worker.fetch(new Request('https://local/api/ville/droits'), env)).json()
    const html = piecesOverviewHtml(droits, { items: [], total: 0 })
    assert.match(html, /Jetons mesurés/)
    assert.match(html, /data-inference-consommation/)
    // Écran autonomie : consommation mesurée et intervalle affichés.
    const auto = await (await worker.fetch(new Request('https://local/api/ville/edict/autonomie'), env)).json()
    assert.ok(auto.etat?.cycleAdaptatif)
    assert.equal(auto.etat.cycleAdaptatif.jetons_utilises, conso.jetons_utilises)
    assert.equal(auto.etat.cycleAdaptatif.prochain_essai_at, json.prochain_essai_at)
    assert.match(autonomieViewHtml(auto), /Consommation mesurée et fréquence du cycle/)
  } finally {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Consommation · quota serré : un seul appel modèle par cycle, cache réutilisé sans réseau, budget épuisé daté sans appel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-conso-serre-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB(':memory:')
    DB.exec(`CREATE TABLE IF NOT EXISTS ville_inference_consommation (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, bassin TEXT, fournisseur TEXT, compte TEXT,
      modele TEXT, tokens_entree INTEGER, tokens_sortie INTEGER, tokens_total INTEGER, source TEXT, ok INTEGER NOT NULL DEFAULT 1)`)
    const t0 = Date.now()
    DB.prepare('INSERT INTO ville_inference_consommation(at,bassin,fournisseur,modele,tokens_total,source,ok) VALUES(?,?,?,?,?,?,1)')
      .bind(t0, 'micro', 'simule', 'm', 50000, 'fournisseur').run()
    const calls = []
    const env = { DB, VILLE_MODEL: modelMock(calls) }
    // Cycle 1 : ratio 50 000/60 000 = 83 % → quota serré, un seul appel (Taizi).
    const c1 = await workerCycle(env)
    assert.equal(c1.json.ok, true)
    assert.equal(c1.json.quotaSerre, true)
    assert.equal(c1.json.modeleAppeles, 1)
    assert.equal(calls.length, 1)
    assert.equal(calls[0], 'taizi')
    assert.equal(c1.json.consommation.jetons_utilises, 50000)
    assert.equal(c1.json.consommation.budget_jetons, 60000)
    assert.equal(c1.json.consommation.serre, true)
    assert.ok(c1.json.consommation.intervalle_ms >= 60000, 'le cycle s’espace quand le quota est serré : ' + c1.json.consommation.intervalle_ms)
    // Cycle 2 : même ville, la décision Taizi vient du cache (0 réseau pour elle) ;
    // l'unique appel autorisé sert à Zhongshu, Menxia est différé sans décision inventée.
    const c2 = await workerCycle(env)
    assert.equal(c2.json.ok, true)
    assert.ok(c2.json.modeleAppeles <= 1)
    assert.equal(calls.filter(x => x === 'taizi').length, 1, 'la décision Taizi en cache n’est pas redemandée')
    assert.ok(calls.length <= 2, 'au plus un nouvel appel modèle sur le second cycle')
    const cacheTaizi = DB.prepare("SELECT hits FROM ville_decision_cache WHERE role='taizi'").first()
    assert.ok(cacheTaizi && cacheTaizi.hits >= 1, 'le cache a servi la décision déjà prise')
    // Cycle 3 : budget épuisé (60 000/60 000) → aucun appel modèle, échec daté et prochain essai daté.
    const avant3 = calls.length
    DB.prepare('INSERT INTO ville_inference_consommation(at,bassin,fournisseur,modele,tokens_total,source,ok) VALUES(?,?,?,?,?,?,1)')
      .bind(Date.now(), 'micro', 'simule', 'm', 10000, 'fournisseur').run()
    const c3 = await workerCycle(env)
    assert.equal(c3.json.ok, false)
    assert.match(c3.json.error, /quota de jetons atteint \(60000\/60000\)/)
    assert.match(c3.json.error, /Aucun appel modèle, aucune décision inventée/)
    assert.equal(calls.length, avant3, 'aucun appel réseau quand le budget de jetons est épuisé')
    assert.equal(c3.json.consommation.budget_epuise, true)
    assert.equal(c3.json.consommation.ratio, 1)
    assert.ok(c3.json.prochain_dans_ms >= 23 * heures(1), 'prochain essai au prochain créneau de budget, pas dans 15 s : ' + c3.json.prochain_dans_ms)
    assert.match(c3.json.prochain_essai_at, /^\d{4}-\d{2}-\d{2}T/)
    const journal = DB.prepare("SELECT * FROM ville_gateway_journal WHERE action='cycle_echec' ORDER BY id DESC LIMIT 1").first()
    assert.ok(journal)
    assert.match(journal.detail, /jetons 60000\/60000/)
    assert.match(journal.detail, /prochain essai à \d{4}-\d{2}-\d{2}T/)
  } finally {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Consommation · rien n’a changé dans la ville : aucun appel modèle, aucune décision réécrite', async () => {
  const base = mkdtempSync(join(tmpdir(), 'idle-conso-inchange-'))
  const dir1 = join(base, 'atlas-1')
  const dir2 = join(base, 'atlas-2')
  const dbPath = join(base, 'ville.sqlite')
  const snapPath = join(base, 'ville-avant.sqlite')
  const previous = process.env.IDLE_ATLAS_DIR
  try {
    mkdirSync(dir1, { recursive: true })
    mkdirSync(dir2, { recursive: true })
    process.env.IDLE_ATLAS_DIR = dir1
    const DB1 = openDB(dbPath)
    // Initialise les rôles et la ville sans rien livrer, puis fige l'état d'avant cycle.
    await worker.fetch(new Request('https://local/api/ville/personnages'), { DB: DB1 })
    await worker.fetch(new Request('https://local/api/ville/edict/autonomie'), { DB: DB1 })
    copyFileSync(dbPath, snapPath)
    const calls1 = []
    const c1 = await workerCycle({ DB: DB1, VILLE_MODEL: modelMock(calls1) })
    assert.equal(c1.json.ok, true)
    assert.ok(calls1.length > 0)
    const sigRow = DB1.prepare("SELECT valeur FROM ville_autonomie_etat WHERE cle='cycle_signature'").first()
    assert.ok(sigRow, 'un cycle productif mémorise l’empreinte de la ville')
    const sig = JSON.parse(sigRow.valeur)

    // Même état réel de la ville qu'avant le cycle, mais l'empreinte du dernier cycle réussi est connue :
    // le cycle doit sauter sans aucun appel modèle.
    const DB2 = openDB(snapPath)
    DB2.prepare(`INSERT INTO ville_autonomie_etat(cle,valeur,maj) VALUES('cycle_signature',?,?)
      ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj`).bind(JSON.stringify({ ...sig, ok: true }), Date.now()).run()
    const calls2 = []
    const c2 = await workerCycle({ DB: DB2, VILLE_MODEL: modelMock(calls2) })
    assert.equal(c2.json.ok, true)
    assert.equal(c2.json.inchange, true, JSON.stringify(c2.json).slice(0, 400))
    assert.equal(c2.json.modeleAppeles, 0)
    assert.equal(calls2.length, 0, 'aucun appel modèle quand rien n’a changé')
    assert.match(c2.json.message, /Rien n'a changé dans la ville/)
    assert.equal(DB2.prepare('SELECT COUNT(*) n FROM ville_autonomie_cycles').first().n, 0)
    const journal = DB2.prepare("SELECT * FROM ville_gateway_journal WHERE action='cycle_inchange' ORDER BY id DESC LIMIT 1").first()
    assert.ok(journal)
    assert.match(journal.detail, /0 appel\(s\) modèle ce cycle/)
  } finally {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(base, { recursive: true, force: true })
  }
})
