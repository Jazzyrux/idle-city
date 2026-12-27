import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

async function waitTask(getJson, id, done = ['terminee', 'rejetee', 'bloquee']) {
  for (let i = 0; i < 200; i++) {
    const edict = await getJson('/edict')
    const t = edict.taches.find(x => x.id === id)
    if (t && done.includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 20))
  }
  throw Error('tâche non terminée : ' + id)
}

function makeModel(plan) {
  const calls = []
  const model = async input => {
    calls.push(input)
    const id = input.personnage.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi crée la tâche réelle.', model: 'mock-edict' }
    if (id === 'zhongshu') {
      const text = plan === undefined
        ? JSON.stringify({ taches: [{ role: 'hubu', titre: 'Lire ISTAT', consigne: 'Mesurer les pharmacies de la région 18' }] })
        : typeof plan === 'function' ? plan(input) : plan
      return { text, model: 'mock-edict' }
    }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel et complet.' }), model: 'mock-edict' }
    if (id === 'shangshu') return { text: 'Rapport final compilé à partir des résultats réels.', model: 'mock-edict' }
    return { text: `${input.personnage.name} a livré sa mesure réelle.`, model: 'mock-edict' }
  }
  return { model, calls }
}

test('ATLAS · un ordre réel à Taizi écrit les livraisons mesurées et laisse une trace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-atlas-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const { model } = makeModel()
    const env = { DB, VILLE_MODEL: model }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    const r = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    assert.equal(r.ok, true)
    assert.ok(r.tache, 'une tâche réelle est créée')
    const t = await waitTask(async path => (await request(path)).json(), r.tache)
    const edict = await (await request('/edict')).json()
    assert.equal(t.etat, 'terminee')
    assert.equal(t.revue, 'approuve')
    for (const role of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu', 'libu_hr', 'gongbu']) {
      assert.ok(t.trace.some(x => x.role === role), 'trace de ' + role)
    }
    assert.match(t.rapport, /Bilan shangshu : 4\/4 sous-tâche\(s\) réussie\(s\)/)
    const files = readdirSync(dir).filter(n => n.endsWith('.json')).sort()
    assert.ok(files.length >= 6, 'livraisons écrites : ' + files.length)
    const deliveries = files.map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    for (const d of deliveries) {
      assert.equal(d.schema, 'atlas-delivery/1')
      assert.ok(d.id && d.theme && d.zone && d.zone.country === 'IT')
      assert.equal(typeof d.value, 'number')
      assert.ok(d.unit && d.measuredAt && d.source?.name === 'Idle City')
      assert.ok(d.bureau?.id && d.agent?.id && d.task?.id === r.tache)
    }
    const hubu = deliveries.filter(d => d.agent.id === 'hubu')
    assert.deepEqual(hubu.map(d => d.unit).sort(), ['communes', 'parapharmacies', 'pharmacies'])
    for (const d of hubu) {
      assert.equal(d.zone.region, '18')
      assert.equal(d.zone.label, 'Calabria')
      assert.equal(d.measuredAt, '2026-12-16T15:06:34.863Z')
    }
    assert.equal(deliveries.find(d => d.unit === 'pharmacies').value, 772)
    assert.equal(deliveries.find(d => d.unit === 'parapharmacies').value, 575)
    assert.ok(deliveries.some(d => d.unit === 'communes sans pharmacie' && d.agent.id === 'bingbu' && d.value > 0))
    assert.ok(deliveries.some(d => d.unit === 'agents' && d.agent.id === 'libu_hr' && d.value > 0))
    assert.ok(deliveries.some(d => d.unit === 'robots' && d.agent.id === 'gongbu' && d.value >= 0))
    assert.ok(t.trace.some(x => x.action === 'livraison' && x.ok === 1 && x.role === 'hubu'))
    assert.equal(edict.livraisons.length, files.length)
    const read = await (await request('/edict/livraisons')).json()
    assert.equal(read.ok, true)
    assert.equal(read.livraisons.length, files.length)
    assert.ok(read.livraisons.every(d => d.fichier.startsWith('data/atlas/idle-it/')))
    // Un second ordre ATLAS ne rejoue pas la Calabre : il mesure la région réelle suivante.
    const r2 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    const t2 = await waitTask(async path => (await request(path)).json(), r2.tache)
    assert.equal(t2.etat, 'terminee')
    const files2 = readdirSync(dir).filter(n => n.endsWith('.json'))
    assert.ok(files2.length > files.length, 'nouvelles livraisons sur une nouvelle zone')
    const deliveries2 = files2.map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    assert.ok(deliveries2.some(d => d.agent.id === 'hubu' && d.zone.region === '01' && d.zone.label === 'Piemonte' && d.value !== 772))
    // Les directives Édict des rôles concernés portent le cas d'usage ATLAS.
    for (const id of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu', 'libu_hr', 'gongbu']) {
      assert.match(edict.roles.find(x => x.id === id).directive, /ATLAS/)
    }
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · un rapport qui cite un chiffre absent de la trace est rejeté et remplacé par les vrais chiffres', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-atlas-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const model = async input => {
      const id = input.personnage.id
      if (id === 'taizi' || id === 'main') return { text: 'Taizi crée la tâche réelle.', model: 'mock-edict' }
      if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Lire ISTAT', consigne: 'Mesurer les pharmacies de la région 18' }] }), model: 'mock-edict' }
      if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel et complet.' }), model: 'mock-edict' }
      if (id === 'shangshu') return { text: 'Rapport final : 772 pharmacies, 575 parapharmacies et 390 communes en Calabre.', model: 'mock-edict' }
      return { text: `${input.personnage.name} a livré sa mesure réelle.`, model: 'mock-edict' }
    }
    const env = { DB, VILLE_MODEL: model }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    const getJson = async path => (await request(path)).json()
    // Premier ordre : Calabre (772/575/390). Le rapport du modèle est alors dans la trace.
    const r1 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    const t1 = await waitTask(getJson, r1.tache)
    assert.equal(t1.etat, 'terminee')
    assert.match(t1.rapport, /772 pharmacies/)
    // Second ordre : Piemonte (1680/379/809). Le modèle recopie encore les chiffres de Calabre.
    const r2 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    const t2 = await waitTask(getJson, r2.tache)
    assert.equal(t2.etat, 'terminee')
    assert.ok(!/\b772\b|\b575\b|\b390\b/.test(t2.rapport), 'aucun chiffre d’un tour précédent : ' + t2.rapport)
    assert.match(t2.rapport, /1680 pharmacies/)
    assert.match(t2.rapport, /379 parapharmacies/)
    assert.match(t2.rapport, /809 communes/)
    assert.match(t2.rapport, /Piemonte/)
    assert.ok(t2.trace.some(x => x.role === 'shangshu' && x.action === 'rapport' && x.ok === 0 && /rejeté/.test(x.detail)), 'le rapport fautif est rejeté et tracé')
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · un plan vide rejeté par menxia n’écrit aucune livraison', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-atlas-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const { model } = makeModel(JSON.stringify({ taches: [] }))
    const env = { DB, VILLE_MODEL: model }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    const r = await (await request('/edict/ordre', { text: 'Prépare un rapport sur les pharmacies de la région 18.' })).json()
    const t = await waitTask(async path => (await request(path)).json(), r.tache)
    const edict = await (await request('/edict')).json()
    assert.equal(t.etat, 'rejetee')
    assert.equal(readdirSync(dir).filter(n => n.endsWith('.json')).length, 0)
    assert.equal(edict.livraisons.length, 0)
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})
