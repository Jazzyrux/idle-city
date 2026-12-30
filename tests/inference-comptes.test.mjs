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

test('Consommation · multi-comptes micro : le compte suivant du même fournisseur est essayé et devient primaire mesuré', async () => {
  const DB = openDB(':memory:')
  const providers = parseProviders([
    { name: 'multi', baseUrl: 'https://multi.example/v1', model: 'modele-multi', apiKey: 'k-compte-1', cooldownSeconds: 60 },
    { name: 'multi', baseUrl: 'https://multi.example/v1', model: 'modele-multi', apiKey: 'k-compte-2', cooldownSeconds: 60 },
  ])
  assert.equal(providers.length, 2, 'deux comptes du même fournisseur sont conservés')
  assert.deepEqual(providers.map(p => p.accountKey), ['multi::compte-1', 'multi::compte-2'])
  const calls = []
  const gateway = createProviderGateway({
    providers, db: DB,
    fetchImpl: async (url, init) => {
      const auth = init?.headers?.authorization || ''
      calls.push(auth)
      if (auth === 'Bearer k-compte-1') {
        return new Response(JSON.stringify({ error: { message: 'quota du compte épuisé' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '7200' } })
      }
      return Response.json({ model: 'modele-multi', choices: [{ message: { role: 'assistant', content: 'Compte 2 répond.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
    },
  })
  const r1 = await gateway(1, [{ role: 'user', content: 'ping' }])
  assert.equal(r1.status, 200)
  assert.equal((await r1.json()).model, 'multi/modele-multi')
  assert.deepEqual(calls, ['Bearer k-compte-1', 'Bearer k-compte-2'], 'le compte 1 en quota passe au compte 2 du même fournisseur')
  const st = gateway.status()
  const comptes = st.providers.filter(p => p.name === 'multi')
  assert.equal(comptes.length, 2)
  assert.equal(comptes.find(c => c.compte === 'compte-1').cooling, true)
  assert.equal(comptes.find(c => c.compte === 'compte-2').cooling, false)
  assert.equal(st.activeAccount, 'compte-2')
  assert.equal(st.bassins.micro.compte_effectif, 'compte-2')
  assert.equal(DB.prepare("SELECT compte FROM ville_inference_effectifs WHERE bassin='micro'").first().compte, 'compte-2')
  const repos = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='repos_fournisseur' ORDER BY id DESC LIMIT 1").first()
  assert.ok(repos)
  assert.match(repos.motif, /compte-1/)
  assert.match(repos.motif, /Prochain essai le \d{4}-\d{2}-\d{2}T/)
  // Appel suivant : le compte 2, désormais primaire mesuré, est seul appelé.
  const r2 = await gateway(1, [{ role: 'user', content: 'ping 2' }])
  assert.equal(r2.status, 200)
  assert.deepEqual(calls, ['Bearer k-compte-1', 'Bearer k-compte-2', 'Bearer k-compte-2'])
})

test('Consommation · direction multi-clés : mesure unique au démarrage, retry in 7 hours respecté, compte 2 primaire, restart ne relâche pas le long repos', async () => {
  assert.deepEqual(clesEnvMultiples({ DEEPSEEK_API_KEY: 'k1', DEEPSEEK_API_KEY_2: 'k2', DEEPSEEK_API_KEY_COMPTE_3: 'k3' }, 'DEEPSEEK_API_KEY'), ['k1', 'k2', 'k3'])
  const DB = openDB(':memory:')
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    const auth = init?.headers?.authorization || ''
    calls.push({ auth, court: body.messages?.[0]?.content === 'Réponds uniquement : OK' })
    if (body.messages?.[0]?.content === 'Réponds uniquement : OK') {
      if (auth === 'Bearer k1') {
        return Response.json({ error: { message: 'shared model rate limit, retry in 7 hours' } }, { status: 429 })
      }
      return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' } }], usage: { prompt_tokens: 20, completion_tokens: 5 } })
    }
    if (auth === 'Bearer k1') return Response.json({ error: { message: 'ne doit pas être rappelé avant l’échéance' } }, { status: 429 })
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Décision réelle direction.' } }], usage: { prompt_tokens: 100, completion_tokens: 50 } })
  }
  const rt = createGatewayRuntime({ db: DB, env: { DEEPSEEK_API_KEY: 'k1', DEEPSEEK_API_KEY_2: 'k2' }, fetchImpl })
  await rt.refresh('test', 'test')
  const mesure = await rt.mesurerFournisseurs({ auteur: 'demarrage' })
  assert.equal(mesure.mesures.length, 2, 'les deux comptes direction sont mesurés')
  const echec = mesure.mesures.find(m => m.compte === 'compte-1')
  const ok = mesure.mesures.find(m => m.compte === 'compte-2')
  assert.equal(echec.http, 429)
  assert.equal(ok.http, 200)
  const prochain = Date.parse(echec.prochain_essai_iso)
  assert.ok(Math.abs(prochain - (Date.now() + 7 * heures(1))) < 15000, 'le prochain essai est daté à ~7 h')
  assert.equal(rt.gateway.status().bassins.direction.compte_effectif, 'compte-2')
  assert.equal(rt.gateway.status().bassins.direction.modele_effectif, rt.modeleBassin('direction'))
  assert.equal(rt.openclawConfig().direction.cle, 'k2', 'le compte qui répond devient le primaire mesuré du profil')
  const repos = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='repos_fournisseur' ORDER BY id DESC LIMIT 1").first()
  assert.ok(repos)
  assert.match(repos.motif, /Retry-After 25200 s/)
  assert.match(repos.motif, /Prochain essai le \d{4}-\d{2}-\d{2}T/)
  assert.equal(JSON.parse(repos.declencheur).prochain_essai_at, echec.prochain_essai_iso)

  // Un seul compte en repos n'est pas rappelé : le compte 2 répond, même en appel réel.
  const avantAppel = calls.length
  const r = await rt.gateway(0, [{ role: 'user', content: 'Décide.' }], { agent: 'taizi' })
  assert.equal(r.status, 200)
  assert.equal((await r.json()).model, 'deepseek/deepseek-flash')
  const nouveaux = calls.slice(avantAppel)
  assert.equal(nouveaux.length, 1)
  assert.equal(nouveaux[0].auth, 'Bearer k2')
  assert.equal(calls.filter(c => c.auth === 'Bearer k1').length, 1, 'le compte 1 n’a été mesuré qu’une fois, jamais rappelé pendant son long repos')

  // Une deuxième mesure de démarrage ne relance rien (une seule mesure par démarrage).
  const n2 = calls.length
  const encore = await rt.mesurerFournisseurs({ auteur: 'demarrage' })
  assert.equal(encore.deja_mesure, true)
  assert.equal(calls.length, n2, 'aucun nouvel appel de mesure au démarrage suivant')

  // Le redémarrage manuel ne relâche pas un long Retry-After daté.
  await rt.restart('test')
  assert.equal(rt.gateway.status().bassins.direction.comptes.find(c => c.compte === 'compte-1').cooling, true)
  const rApres = await rt.gateway(0, [{ role: 'user', content: 'Après restart.' }], { agent: 'taizi' })
  assert.equal(rApres.status, 200)
  assert.equal(calls.at(-1).auth, 'Bearer k2')
  assert.equal(calls.filter(c => c.auth === 'Bearer k1').length, 1)
})

test('Consommation · Retry-After long « retry in 7 hours » : aucun rappel avant l’échéance, journal daté, écran honnête avec codes réels', async () => {
  const DB = openDB(':memory:')
  const fetchImpl = async () => Response.json({ error: { message: 'shared model rate limit, retry in 7 hours' } }, { status: 429 })
  let calls = 0
  const countingFetch = async (...args) => { calls++; return fetchImpl(...args) }
  const providers = [{ name: 'lent', baseUrl: 'https://lent.example/v1', model: 'modele-lent', apiKey: 'k-lent', cooldownSeconds: 60 }]
  const gateway = createProviderGateway({ providers, db: DB, fetchImpl: countingFetch })
  const r1 = await gateway(1, [{ role: 'user', content: 'ping' }])
  assert.equal(r1.status, 503)
  const e1 = await r1.json()
  assert.match(e1.error.message, /tous les fournisseurs sont épuisés/)
  assert.match(e1.error.message, /prochain essai à \d{2}:\d{2} \(/)
  assert.match(e1.error.message, /codes : lent HTTP 429/)
  assert.match(e1.error.prochain_essai_at, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(calls, 1)
  const st1 = gateway.status()
  const p1 = st1.providers[0]
  assert.equal(p1.cooling, true)
  assert.ok(p1.cooldownUntil >= Date.now() + 6.9 * heures(1), 'le prochain essai est à ~7 h, pas 60 s')
  assert.equal(st1.disponibilite.aucun_disponible, true)
  assert.match(st1.disponibilite.message, /aucun fournisseur disponible — prochain essai à \d{2}:\d{2} \(/)
  // Appel immédiat suivant : zéro appel réseau.
  const r2 = await gateway(1, [{ role: 'user', content: 'encore' }])
  assert.equal(r2.status, 503)
  assert.equal(calls, 1, 'aucun fournisseur cogné pendant son long repos')
  // Un nouveau gateway sur la même base relit le cooldown persisté : toujours zéro appel.
  const gateway2 = createProviderGateway({ providers, db: DB, fetchImpl: countingFetch })
  const r3 = await gateway2(1, [{ role: 'user', content: 'après rechargement' }])
  assert.equal(r3.status, 503)
  assert.equal(calls, 1, 'le cooldown long est persisté en base et respecté après rechargement')
  const prochainIso = gateway2.status().disponibilite.prochain_essai_iso
  assert.ok(prochainIso)
  assert.equal(gateway2.status().disponibilite.prochain_essai_heure, prochainIso.slice(11, 16))
  const repos = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='repos_fournisseur' ORDER BY id DESC LIMIT 1").first()
  assert.ok(repos)
  assert.match(repos.motif, /lent — HTTP 429/)
  assert.match(repos.motif, /Retry-After 25200 s/)
  assert.match(repos.motif, new RegExp(prochainIso.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  // Écran : état global honnête « aucun fournisseur disponible » + prochain essai + code réel par fournisseur.
  const env = { DB, GATEWAY: gateway2, DEEPSEEK_API_KEY: '' }
  const vue = await (await worker.fetch(new Request('https://local/api/ville/openclaw'), env)).json()
  assert.equal(vue.bassins.etat_inference.aucun_disponible, true)
  assert.match(vue.bassins.etat_inference.message, /aucun fournisseur disponible — prochain essai à \d{2}:\d{2}/)
  assert.equal(vue.bassins.etat_inference.prochain_essai_iso, prochainIso)
  const codeLent = vue.bassins.etat_inference.codes.find(g => g.fournisseur === 'lent')
  assert.ok(codeLent)
  assert.equal(codeLent.codes[0].http, 429)
  assert.match(vue.bassins.etat_inference.message, /aucun fournisseur disponible/)
  const droits = await (await worker.fetch(new Request('https://local/api/ville/droits'), env)).json()
  const html = piecesOverviewHtml(droits, { items: [], total: 0 })
  assert.match(html, /Aucun fournisseur disponible/i)
  assert.match(html, /prochain essai/i)
  assert.match(html, /HTTP 429/)
  assert.match(html, /data-inference-code="lent"/)
  assert.match(html, /Jetons mesurés/)
  const delai = cycleNextDelayMs({ ok: false, error: 'tous les fournisseurs sont épuisés', prochain_dans_ms: 7 * heures(1), etat_modele: { aucun_disponible: true } }, null, 15000)
  assert.equal(delai.nextMs, 7 * heures(1), 'la boucle attend le prochain essai daté à 7 h, pas 15 s')
})

