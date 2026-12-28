import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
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
    for (const role of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu', 'libu']) {
      assert.ok(t.trace.some(x => x.role === role), 'trace de ' + role)
    }
    assert.match(t.rapport, /Bilan shangshu : 3\/3 sous-tâche\(s\) réussie\(s\)/)
    assert.ok(!t.trace.some(x => ['libu_hr', 'gongbu'].includes(x.role)), 'aucun compteur interne livré par le personnel ou les outils')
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
    // Mesures historiques + mesures découvertes dans le schéma de la table de santé.
    assert.deepEqual(hubu.map(d => d.unit).sort(), ['communes', 'communes avec parapharmacie', 'communes avec pharmacie', 'parapharmacies', 'pharmacies'])
    assert.ok(hubu.filter(d => /^communes avec /.test(d.unit)).every(d => Number.isInteger(d.value) && d.value > 0 && d.theme === 'sante'))
    for (const d of hubu) {
      assert.equal(d.zone.region, '01')
      assert.equal(d.zone.label, 'Piemonte')
      assert.equal(d.measuredAt, '2026-12-16T15:06:34.863Z')
    }
    assert.equal(deliveries.find(d => d.unit === 'pharmacies').value, 1680)
    assert.equal(deliveries.find(d => d.unit === 'parapharmacies').value, 379)
    assert.ok(deliveries.some(d => d.unit === 'communes sans pharmacie' && d.agent.id === 'bingbu' && d.value > 0))
    assert.ok(!deliveries.some(d => ['agents', 'robots'].includes(d.unit) || ['libu_hr', 'gongbu'].includes(d.agent.id)), 'aucun compteur interne livré sur une zone')
    assert.ok(deliveries.filter(d => d.agent.id === 'libu').length >= 1, 'le bureau des sources livre ses mesures réelles')
    assert.ok(t.trace.some(x => x.action === 'livraison' && x.ok === 1 && x.role === 'hubu'))
    assert.equal(edict.livraisons.length, files.length)
    const read = await (await request('/edict/livraisons')).json()
    assert.equal(read.ok, true)
    assert.equal(read.livraisons.length, files.length)
    assert.ok(read.livraisons.every(d => d.fichier.startsWith('data/atlas/idle-it/')))
    // Un second ordre ATLAS ne rejoue pas la première zone : il mesure la région réelle suivante.
    const r2 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    const t2 = await waitTask(async path => (await request(path)).json(), r2.tache)
    assert.equal(t2.etat, 'terminee')
    const files2 = readdirSync(dir).filter(n => n.endsWith('.json'))
    assert.ok(files2.length > files.length, 'nouvelles livraisons sur une nouvelle zone')
    const deliveries2 = files2.map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    assert.ok(deliveries2.some(d => d.agent.id === 'hubu' && d.zone.region === '02' && /Aosta/.test(d.zone.label) && d.value !== 1680))
    // Les directives Édict des rôles concernés portent le cas d'usage ATLAS.
    for (const id of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu', 'libu', 'libu_hr', 'gongbu']) {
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
    // Premier ordre : Piemonte (1680/379/809). Le rapport du modèle invente des chiffres et est rejeté.
    const r1 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    const t1 = await waitTask(getJson, r1.tache)
    assert.equal(t1.etat, 'terminee')
    assert.ok(!/\b772\b|\b575\b|\b390\b/.test(t1.rapport), 'chiffres inventés écartés : ' + t1.rapport)
    assert.match(t1.rapport, /1680 pharmacies/)
    assert.match(t1.rapport, /379 parapharmacies/)
    assert.match(t1.rapport, /809 communes/)
    assert.match(t1.rapport, /Piemonte/)
    assert.ok(t1.trace.some(x => x.role === 'shangshu' && x.action === 'rapport' && x.ok === 0 && /rejeté/.test(x.detail)), 'le rapport fautif est rejeté et tracé')
    // Second ordre : Valle d'Aosta. Le modèle recopie encore les chiffres de Calabre.
    const r2 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
    const t2 = await waitTask(getJson, r2.tache)
    assert.equal(t2.etat, 'terminee')
    assert.ok(!/\b772\b|\b575\b|\b390\b/.test(t2.rapport), 'aucun chiffre inventé : ' + t2.rapport)
    assert.match(t2.rapport, /Aosta/)
    assert.ok(!/Piemonte/.test(t2.rapport), 'aucun chiffre d’un tour précédent : ' + t2.rapport)
    assert.ok(t2.trace.some(x => x.role === 'shangshu' && x.action === 'rapport' && x.ok === 0 && /rejeté/.test(x.detail)), 'le rapport fautif est rejeté et tracé')
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · un ordre qui nomme une zone déjà livrée le dit et mesure la zone suivante', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-atlas-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const { model } = makeModel()
    const env = { DB, VILLE_MODEL: model }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    const getJson = async path => (await request(path)).json()
    // Ordre nommant une zone réelle encore non livrée : la ville la mesure.
    const r1 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS pour Piemonte.' })).json()
    const t1 = await waitTask(getJson, r1.tache)
    assert.equal(t1.etat, 'terminee')
    assert.ok(t1.trace.some(x => x.action === 'livraison' && /Piemonte/.test(x.detail || '')))
    // Même ordre : la zone est déjà livrée, la ville le dit et mesure la zone suivante (02).
    const r2 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS pour Piemonte.' })).json()
    assert.ok(r2.messages.some(m => /Zone demandée déjà livrée/.test(m.body || '') && /Piemonte/.test(m.body || '')), 'la réponse dit que la zone est déjà livrée')
    const t2 = await waitTask(getJson, r2.tache)
    assert.equal(t2.etat, 'terminee')
    assert.match(t2.rapport, /Zone demandée déjà livrée/)
    assert.match(t2.rapport, /Piemonte/)
    assert.ok(t2.trace.some(x => x.action === 'livraison' && /\(02\)/.test(x.detail || '') || /zone suivante/.test(x.detail || '')))
    const files = readdirSync(dir).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    assert.ok(files.some(d => d.zone.region === '02' && /Aosta/.test(d.zone.label)), 'la zone suivante est réellement mesurée')
    assert.ok(!files.some(d => d.zone.region === '18'), 'aucun repli silencieux sur la Calabre')
    // Un ordre nommant explicitement une autre zone non livrée : la ville la mesure.
    const r3 = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS pour Veneto.' })).json()
    const t3 = await waitTask(getJson, r3.tache)
    assert.equal(t3.etat, 'terminee')
    const files3 = readdirSync(dir).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    assert.ok(files3.some(d => d.zone.region === '05' && d.zone.label === 'Veneto'), 'zone nommée mesurée')
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · une zone française porte son MultiPolygon complet, sa superficie et le blocage daté du champ contour', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-atlas-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const source = JSON.parse(readFileSync('public/data/france-zones.json', 'utf8'))
    const region = source.regions.find(r => r.geometry)
    assert.ok(region, 'la source fournit une région avec contour')
    assert.equal(region.geometry.type, 'MultiPolygon')
    assert.ok(source.blockages.some(b => b.zoneType === 'region' && b.code === region.code && b.at && /contour non rendu/.test(b.raison)), 'blocage daté du champ contour dans le fichier')
    assert.ok(region.contourBlockage?.at && region.contourBlockage.resolution?.points > 2, 'blocage daté dans la zone source')
    const expectedPoints = region.geometry.coordinates.reduce((n, poly) => n + poly.reduce((m, ring) => m + ring.length, 0), 0)
    const DB = openDB()
    const { model } = makeModel()
    const env = { DB, VILLE_MODEL: model }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    const getJson = async path => (await request(path)).json()
    const r = await (await request('/edict/ordre', { text: `Produire les données de la ville pour ATLAS pour ${region.nom}.` })).json()
    const t = await waitTask(getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    const deliveries = readdirSync(dir).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    const zoneDeliveries = deliveries.filter(d => d.zone.country === source.country.code && d.zone.code === region.code)
    assert.ok(zoneDeliveries.length >= 4, 'livraisons de la zone française : ' + zoneDeliveries.length)
    for (const d of zoneDeliveries) {
      assert.equal(d.zone.geometry.type, 'MultiPolygon')
      assert.deepEqual(d.zone.geometry, region.geometry, 'MultiPolygon complet, sans simplification')
      assert.equal(d.zone.geometry.coordinates.reduce((n, poly) => n + poly.reduce((m, ring) => m + ring.length, 0), 0), expectedPoints)
      assert.equal(d.zone.contourBlockage.at, source.source.fetchedAt)
      assert.match(d.zone.contourBlockage.raison, /contour non rendu/)
      assert.equal(d.source.file, 'public/data/france-zones.json')
    }
    const area = zoneDeliveries.find(d => d.theme === 'territoire' && d.unit === 'km²')
    assert.ok(area, 'livraison de la superficie')
    assert.equal(area.value, region.superficie_km2)
    const pop = zoneDeliveries.find(d => d.theme === 'population' && d.unit === 'habitants')
    assert.ok(pop && pop.value === region.population)
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · une zone italienne porte son MultiPolygon complet, sa population, sa superficie et son contour dit en clair', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-atlas-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const source = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
    const points = g => g.coordinates.reduce((n, poly) => n + poly.reduce((m, ring) => m + ring.length, 0), 0)
    assert.equal(source.country.code, 'IT')
    assert.ok(source.regions.length >= 20, 'régions italiennes : ' + source.regions.length)
    assert.equal(source.provinces.length, 110, 'provinces italiennes : ' + source.provinces.length)
    for (const z of [...source.regions, ...source.provinces]) {
      if (z.geometry) {
        assert.equal(z.geometry.type, 'MultiPolygon')
        assert.ok(z.contourSource?.points > 2 && z.contourSource.dataset && z.contourSource.url && z.contourSource.level && z.contourSource.file && z.contourSource.projection, 'contour dit en clair pour ' + z.nom)
        assert.match(z.contourSource.dataset, /non generalizzati/i, 'contour ISTAT non généralisé pour ' + z.nom)
        assert.match(z.contourSource.url, /Limiti\d+\.zip$/, 'archive ISTAT des confini pour ' + z.nom)
        assert.match(z.contourSource.projection, /EPSG:32632.*EPSG:4326/, 'projection UTM32N vers WGS84 pour ' + z.nom)
        assert.equal(z.contourSource.points, points(z.geometry), 'tous les points de la source sont gardés pour ' + z.nom)
        assert.ok(!z.contourBlockage, 'aucun blocage quand le contour existe pour ' + z.nom)
        assert.ok(z.population > 0 && z.superficie_km2 > 0 && z.communes > 0, 'population, superficie et communes pour ' + z.nom)
      } else {
        assert.ok(z.contourBlockage?.at && z.contourBlockage.raison, 'zone sans contour : blocage daté pour ' + z.nom)
      }
    }
    for (const b of source.blockages) assert.ok(b.at && b.code && b.raison, 'blocage daté')
    const region = source.regions.find(r => r.geometry)
    assert.ok(region, 'la source fournit une région italienne avec contour')
    assert.ok(region.nuts2.length >= 1 && region.contourSource.level === 'regionale')
    assert.match(region.contourSource.file, /(^|\/)Reg\d+_WGS84\.shp$/)
    const expectedPoints = points(region.geometry)
    const DB = openDB()
    const { model } = makeModel()
    const env = { DB, VILLE_MODEL: model }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    const getJson = async path => (await request(path)).json()
    const r = await (await request('/edict/ordre', { text: `Produire les données de la ville pour ATLAS pour ${region.nom}.` })).json()
    const t = await waitTask(getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    const deliveries = readdirSync(dir).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    const zoneDeliveries = deliveries.filter(d => d.zone.country === 'IT' && d.zone.type === 'region' && d.zone.code === region.code)
    assert.ok(zoneDeliveries.length >= 4, 'livraisons de la région italienne : ' + zoneDeliveries.length)
    for (const d of zoneDeliveries) {
      assert.equal(d.zone.geometry.type, 'MultiPolygon')
      assert.deepEqual(d.zone.geometry, region.geometry, 'MultiPolygon complet, sans simplification')
      assert.equal(points(d.zone.geometry), expectedPoints)
      assert.equal(d.zone.contourSource.dataset, region.contourSource.dataset)
      assert.equal(d.zone.contourSource.url, region.contourSource.url)
      assert.equal(d.zone.contourSource.file, region.contourSource.file)
      assert.equal(d.zone.contourSource.points, expectedPoints)
      assert.deepEqual(d.zone.nuts2, region.nuts2, 'codes NUTS 2 officiels de la région')
    }
    const area = zoneDeliveries.find(d => d.theme === 'territoire' && d.unit === 'km²')
    assert.ok(area && area.value === region.superficie_km2 && area.source.file === 'public/data/italy-zones.json')
    const pop = zoneDeliveries.find(d => d.theme === 'population' && d.unit === 'habitants')
    assert.ok(pop && pop.value === region.population && pop.source.file === 'public/data/italy-zones.json')
    const communes = zoneDeliveries.find(d => d.theme === 'territoire' && d.unit === 'communes')
    assert.ok(communes && communes.value === region.communes)
    // Une province italienne porte aussi son MultiPolygon ISTAT complet.
    const province = source.provinces.find(p => p.geometry)
    assert.ok(province)
    const r2 = await (await request('/edict/ordre', { text: `Produire les données de la ville pour ATLAS pour province ${province.code} ${province.nom}.` })).json()
    const t2 = await waitTask(getJson, r2.tache)
    assert.equal(t2.etat, 'terminee')
    const deliveries2 = readdirSync(dir).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(dir, n), 'utf8')))
    const provDeliveries = deliveries2.filter(d => d.zone.country === 'IT' && d.zone.type === 'province' && d.zone.code === province.code)
    assert.ok(provDeliveries.length >= 3, 'livraisons de la province italienne : ' + provDeliveries.length)
    for (const d of provDeliveries) {
      assert.equal(d.zone.geometry.type, 'MultiPolygon')
      assert.deepEqual(d.zone.geometry, province.geometry)
      assert.equal(d.zone.contourSource.level, 'provinciale')
      assert.match(d.zone.contourSource.file, /(^|\/)ProvCM\d+_WGS84\.shp$/)
      assert.deepEqual(d.zone.contourSource, province.contourSource, 'contour provincial dit en clair')
      assert.deepEqual(d.zone.nuts2, province.nuts2)
      assert.deepEqual(d.zone.nuts3, province.nuts3)
    }
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · les anciennes livraisons de zones (régions italiennes, départements français) sont régénérées depuis leur relevé, même identifiant, sauvegarde de la base avant', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-regen-'))
  const backupDir = mkdtempSync(join(tmpdir(), 'idle-regen-backup-'))
  const previous = process.env.IDLE_ATLAS_DIR
  const previousBackup = process.env.IDLE_BACKUP_DIR
  process.env.IDLE_ATLAS_DIR = dir
  process.env.IDLE_BACKUP_DIR = backupDir
  try {
    const source = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
    const region = source.regions.find(r => r.code === '02')
    const frSource = JSON.parse(readFileSync('public/data/france-zones.json', 'utf8'))
    const dept = frSource.departements.find(d => d.code === '05')
    assert.ok(dept?.geometry && dept?.contourSource, 'département Hautes-Alpes avec contour Etalab')
    const points = g => g.coordinates.reduce((n, poly) => n + poly.reduce((m, ring) => m + ring.length, 0), 0)
    const DB = openDB()
    const env = { DB, VILLE_MODEL: async () => ({ text: 'ok', model: 'mock' }) }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    assert.equal((await request('/edict')).status, 200, 'schéma de la base prêt')
    // Deux anciennes livraisons réelles de la région 02 : zone sans type ni contour complet
    // (la carte les affichait en contour géocodé simplifié).
    const measuredAt = '2026-12-16T15:06:34.863Z'
    const old = [
      { id: 'idle-analyses-communes-it-02-20261216', theme: 'sante', unit: 'communes', value: 39, agent: { id: 'hubu', name: 'Hubu', role: 'Ministère des données' }, bureau: { id: 'analyses', label: 'Bureau des analyses et des cartes' }, source: { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: '2026-12-16' }, task: { id: 8, titre: 'Cycle autonome · Région 02' } },
      { id: 'idle-source-stations-service-it-02-20261216', theme: 'territoire', unit: 'stations-service', value: 92, agent: { id: 'libu', name: 'Libu', role: 'Ministère des sources' }, bureau: { id: 'source', label: 'Bureau des sources' }, source: { name: 'Idle City', dataset: 'Relevé ATLAS · it-release.json', file: 'public/data/it-release.json', licence: 'non précisée', releve: '2026-12-16' }, task: { id: 9, titre: 'Cycle autonome · Région 02' } },
    ]
    // Deux anciennes livraisons réelles d'un département français (zone type departement, code 05,
    // sans geometryPoints ni contourSource dans la base : contour géocodé simplifié côté carte).
    const frMeasuredAt = '2026-12-27T01:20:00.000Z'
    const frOld = [
      { id: 'idle-analyses-habitants-fr-05-20261227', theme: 'population', unit: 'habitants', value: 143467, agent: { id: 'hubu', name: 'Hubu', role: 'Ministère des données' }, bureau: { id: 'analyses', label: 'Bureau des analyses et des cartes' }, source: { name: 'Idle City', dataset: 'geo.api.gouv.fr · Découpage administratif · régions, départements et communes', url: 'https://geo.api.gouv.fr/regions ; https://geo.api.gouv.fr/departements ; https://geo.api.gouv.fr/communes', file: 'public/data/france-zones.json', licence: 'Licence Ouverte 2.0', releve: '2026-12-27' }, task: { id: 120, titre: 'Cycle autonome · Département 05 Hautes-Alpes' } },
      { id: 'idle-source-km-fr-05-20261227', theme: 'territoire', unit: 'km²', value: 5690.39, agent: { id: 'libu', name: 'Libu', role: 'Ministère des sources' }, bureau: { id: 'source', label: 'Bureau des sources' }, source: { name: 'Idle City', dataset: 'geo.api.gouv.fr · Découpage administratif · régions, départements et communes', url: 'https://geo.api.gouv.fr/regions ; https://geo.api.gouv.fr/departements ; https://geo.api.gouv.fr/communes', file: 'public/data/france-zones.json', licence: 'Licence Ouverte 2.0', releve: '2026-12-27' }, task: { id: 120, titre: 'Cycle autonome · Département 05 Hautes-Alpes' } },
    ]
    const oldRecords = [
      ...old.map(o => ({ ...o, measuredAt, zone: { country: 'IT', region: '02', label: region.nom } })),
      ...frOld.map(o => ({ ...o, measuredAt: frMeasuredAt, zone: { country: 'FR', type: 'departement', region: '05', code: '05', label: dept.nom, regionParent: '93' } })),
    ]
    for (const o of oldRecords) {
      const record = { schema: 'atlas-delivery/1', id: o.id, theme: o.theme, zone: o.zone, value: o.value, unit: o.unit, measuredAt: o.measuredAt, writtenAt: '2026-12-26T23:56:54.571Z', source: o.source, bureau: o.bureau, agent: o.agent, task: o.task }
      writeFileSync(join(dir, o.id + '.json'), JSON.stringify(record))
      DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(o.id, o.theme, JSON.stringify(record.zone), o.value, o.unit, o.measuredAt, JSON.stringify(o.source), o.bureau.id, o.agent.id, o.task.id, join(dir, o.id + '.json'), Date.now()).run()
    }
    // Le cycle autonome commence par la migration des identifiants typés, puis par la reprise :
    // sauvegarde de la base, renommage des fiches typées (département) et réécriture du contour.
    const c = await (await request('/edict/cycle', {})).json()
    assert.equal(c.ok, true)
    const migBackups = readdirSync(backupDir).filter(n => /^city-avant-migration-id-.*\.sqlite$/.test(n))
    assert.equal(migBackups.length, 1, 'une sauvegarde de la base avant la migration des identifiants')
    assert.equal(readFileSync(join(backupDir, migBackups[0])).subarray(0, 15).toString(), 'SQLite format 3', 'sauvegarde SQLite valide')
    const backups = readdirSync(backupDir).filter(n => /^city-avant-reprise-contours-.*\.sqlite$/.test(n))
    assert.equal(backups.length, 1, 'une sauvegarde de la base avant la reprise')
    assert.equal(readFileSync(join(backupDir, backups[0])).subarray(0, 15).toString(), 'SQLite format 3', 'sauvegarde SQLite valide')
    const deptOldId = id => id.replace('-fr-05-', '-fr-departement-05-')
    for (const o of old) {
      const d = JSON.parse(readFileSync(join(dir, o.id + '.json'), 'utf8'))
      assert.equal(d.id, o.id, 'même identifiant')
      assert.equal(d.zone.type, 'region')
      assert.equal(d.zone.code, '02')
      assert.equal(d.zone.label, region.nom)
      assert.equal(d.zone.geometry.type, 'MultiPolygon')
      assert.equal(points(d.zone.geometry), points(region.geometry), 'MultiPolygon ISTAT complet')
      assert.deepEqual(d.zone.geometry, region.geometry, 'géométrie identique à la source')
      assert.deepEqual(d.zone.contourSource, region.contourSource, 'contour ISTAT dit en clair')
      assert.deepEqual(d.zone.nuts2, region.nuts2)
      assert.equal(d.value, o.value)
      assert.equal(d.unit, o.unit)
      assert.equal(d.theme, o.theme)
      assert.equal(d.measuredAt, measuredAt)
      assert.equal(d.source.file, o.source.file)
      assert.equal(d.agent.id, o.agent.id)
      assert.equal(d.task.id, o.task.id)
      const row = DB.prepare('SELECT zone FROM ville_livraisons WHERE id=?').bind(o.id).first()
      const z = JSON.parse(row.zone)
      assert.equal(z.contourSource.dataset, region.contourSource.dataset)
      assert.equal(z.geometryPoints, points(region.geometry))
      assert.equal(z.geometry, undefined, 'base légère sans coordonnées')
    }
    // Les anciennes livraisons du département français reçoivent le MultiPolygon Etalab complet
    // et leur contourSource en clair, sous leur identifiant typé (type de zone), même mesure.
    assert.equal(points(dept.geometry), dept.contourSource.points)
    for (const o of frOld) {
      const id = deptOldId(o.id)
      assert.equal(existsSync(join(dir, o.id + '.json')), false, 'ancien identifiant sans type retiré')
      const d = JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8'))
      assert.equal(d.id, id, 'identifiant typé conservé')
      assert.equal(d.zone.country, 'FR')
      assert.equal(d.zone.type, 'departement')
      assert.equal(d.zone.code, '05')
      assert.equal(d.zone.label, dept.nom)
      assert.equal(d.zone.regionParent, '93')
      assert.equal(d.zone.geometry.type, 'MultiPolygon')
      assert.deepEqual(d.zone.geometry, dept.geometry, 'MultiPolygon Etalab complet, sans simplification')
      assert.equal(points(d.zone.geometry), dept.contourSource.points)
      assert.deepEqual(d.zone.contourSource, dept.contourSource, 'contour Etalab dit en clair')
      assert.equal(d.value, o.value)
      assert.equal(d.unit, o.unit)
      assert.equal(d.theme, o.theme)
      assert.equal(d.measuredAt, frMeasuredAt)
      assert.equal(d.source.file, o.source.file)
      assert.equal(d.agent.id, o.agent.id)
      assert.equal(d.task.id, o.task.id)
      assert.equal(DB.prepare('SELECT id FROM ville_livraisons WHERE id=?').bind(o.id).first(), undefined, 'ancienne ligne retirée')
      const row = DB.prepare('SELECT zone FROM ville_livraisons WHERE id=?').bind(id).first()
      const z = JSON.parse(row.zone)
      assert.equal(z.geometryPoints, dept.contourSource.points)
      assert.equal(z.contourSource.dataset, dept.contourSource.dataset)
      assert.equal(z.geometry, undefined, 'base légère sans coordonnées')
    }
    // Une seconde reprise et une seconde migration ne réécrivent rien et ne refont pas de sauvegarde.
    const again = await worker.atlasRegenZoneContours(DB)
    assert.equal(again.rewritten, 0)
    assert.equal(again.backup, null)
    const againMig = await worker.atlasMigrateTypedIds(DB)
    assert.equal(againMig.renamed, 0)
    assert.equal(againMig.backup, null)
    assert.equal(readdirSync(backupDir).filter(n => /\.sqlite$/.test(n)).length, 2)
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    if (previousBackup === undefined) delete process.env.IDLE_BACKUP_DIR
    else process.env.IDLE_BACKUP_DIR = previousBackup
    rmSync(dir, { recursive: true, force: true })
    rmSync(backupDir, { recursive: true, force: true })
  }
})

test('ATLAS · le type de zone entre dans l identifiant de livraison : un département 11 et une région 11 ont chacun leur fiche, la région reste intacte', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-type-id-'))
  const backupDir = mkdtempSync(join(tmpdir(), 'idle-type-id-backup-'))
  const previous = process.env.IDLE_ATLAS_DIR
  const previousBackup = process.env.IDLE_BACKUP_DIR
  process.env.IDLE_ATLAS_DIR = dir
  process.env.IDLE_BACKUP_DIR = backupDir
  try {
    const fr = JSON.parse(readFileSync('public/data/france-zones.json', 'utf8'))
    const region = fr.regions.find(r => r.code === '11')
    const dept = fr.departements.find(d => d.code === '11')
    assert.ok(region?.geometry && dept?.geometry, 'région 11 et département 11 avec contour')
    const italy = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
    const province = italy.provinces.find(p => p.code === '002')
    const itRegion = italy.regions.find(r => r.code === '02')
    assert.ok(province?.geometry && itRegion?.geometry)
    const source = { name: 'Idle City', dataset: 'test', file: 'public/data/france-zones.json', licence: 'Licence Ouverte 2.0', releve: '2026-12-27' }
    const DB = openDB()
    const env = { DB, VILLE_MODEL: async () => ({ text: 'ok', model: 'mock' }) }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    assert.equal((await request('/edict')).status, 200, 'schéma de la base prêt')
    const zoneRegion = { country: 'FR', type: 'region', region: '11', code: '11', label: region.nom, geometry: region.geometry, contourSource: region.contourSource }
    const zoneDept = { country: 'FR', type: 'departement', region: '11', code: '11', label: dept.nom, regionParent: dept.codeRegion, geometry: dept.geometry, contourSource: dept.contourSource }
    const zoneProvince = { country: 'IT', type: 'province', region: '002', code: '002', label: province.nom, geometry: province.geometry, contourSource: province.contourSource }
    const zoneItRegion = { country: 'IT', type: 'region', region: '02', code: '02', label: itRegion.nom, geometry: itRegion.geometry, contourSource: itRegion.contourSource }
    // Identifiants construits par la règle unique, découverts dans la zone : le type est dans
    // l'identifiant pour tout type autre que le type historique region.
    const at = '2026-12-27T01:15:00.000Z'
    assert.equal(worker.atlasDeliveryId('analyses', 'habitants', zoneRegion, at), 'idle-analyses-habitants-fr-11-20261227')
    assert.equal(worker.atlasDeliveryId('analyses', 'habitants', zoneDept, at), 'idle-analyses-habitants-fr-departement-11-20261227')
    assert.equal(worker.atlasDeliveryId('source', 'communes', zoneProvince, at), 'idle-source-communes-it-province-002-20261227')
    assert.equal(worker.atlasDeliveryId('analyses', 'communes', zoneItRegion, at), 'idle-analyses-communes-it-02-20261227')
    assert.equal(worker.atlasDeliveryId('source', 'registres', { country: 'BG', scope: 'country', code: 'BG', label: 'Bulgaria' }, '2026-11-12T00:00:00.000Z'), 'idle-source-registres-bg-country-20261112')
    // Écriture réelle de la région 11 puis du département 11 : deux fiches distinctes.
    const regionWrite = await worker.atlasWriteDelivery(DB, { theme: 'population', zone: zoneRegion, value: region.population, unit: 'habitants', measuredAt: at, source, bureau: 'analyses', agentId: 'hubu' })
    assert.equal(regionWrite.id, 'idle-analyses-habitants-fr-11-20261227')
    const regionBytes = readFileSync(join(dir, regionWrite.id + '.json'), 'utf8')
    const deptWrite = await worker.atlasWriteDelivery(DB, { theme: 'population', zone: zoneDept, value: dept.population, unit: 'habitants', measuredAt: at, source, bureau: 'analyses', agentId: 'hubu' })
    assert.equal(deptWrite.id, 'idle-analyses-habitants-fr-departement-11-20261227')
    assert.equal(readFileSync(join(dir, regionWrite.id + '.json'), 'utf8'), regionBytes, 'fiche de la région 11 intacte après écriture du département 11')
    const deptRecord = JSON.parse(readFileSync(join(dir, deptWrite.id + '.json'), 'utf8'))
    const regionRecord = JSON.parse(regionBytes)
    assert.equal(regionRecord.zone.type, 'region')
    assert.equal(regionRecord.zone.label, region.nom)
    assert.equal(deptRecord.zone.type, 'departement')
    assert.equal(deptRecord.zone.label, dept.nom)
    assert.deepEqual(deptRecord.zone.geometry, dept.geometry, 'MultiPolygon Etalab complet du département')
    assert.deepEqual(deptRecord.zone.contourSource, dept.contourSource)
    assert.equal(deptRecord.value, dept.population)
    // Migration idempotente des fiches déjà écrites avant le type : une province et une région
    // italiennes sous leur ancien identifiant sans type ; la région n'est pas retouchée.
    const legacyProv = { schema: 'atlas-delivery/1', id: 'idle-source-communes-it-002-20261227', theme: 'territoire', zone: { ...zoneProvince, geometry: undefined }, value: 82, unit: 'communes', measuredAt: at, writtenAt: '2026-12-27T02:37:57.268Z', source, bureau: { id: 'source', label: 'Bureau des sources' }, agent: { id: 'libu', name: 'Libu', role: 'Ministère des sources' }, task: null }
    const legacyReg = { schema: 'atlas-delivery/1', id: 'idle-analyses-communes-it-02-20261227', theme: 'sante', zone: zoneItRegion, value: itRegion.communes, unit: 'communes', measuredAt: at, writtenAt: '2026-12-27T02:00:00.000Z', source, bureau: { id: 'analyses', label: 'Bureau des analyses et des cartes' }, agent: { id: 'hubu', name: 'Hubu', role: 'Ministère des données' }, task: null }
    for (const rec of [legacyProv, legacyReg]) {
      writeFileSync(join(dir, rec.id + '.json'), JSON.stringify(rec))
      DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(rec.id, rec.theme, JSON.stringify(rec.zone), rec.value, rec.unit, rec.measuredAt, JSON.stringify(rec.source), rec.bureau.id, rec.agent.id, null, join(dir, rec.id + '.json'), Date.now()).run()
    }
    const regBytes = readFileSync(join(dir, legacyReg.id + '.json'), 'utf8')
    const mig = await worker.atlasMigrateTypedIds(DB)
    assert.equal(mig.renamed, 1, 'seule la fiche de province est renommée')
    const migBackups = readdirSync(backupDir).filter(n => /^city-avant-migration-id-.*\.sqlite$/.test(n))
    assert.equal(migBackups.length, 1)
    assert.equal(readFileSync(join(backupDir, migBackups[0])).subarray(0, 15).toString(), 'SQLite format 3')
    assert.equal(existsSync(join(dir, 'idle-source-communes-it-002-20261227.json')), false, 'ancien fichier de province retiré')
    const migrated = JSON.parse(readFileSync(join(dir, 'idle-source-communes-it-province-002-20261227.json'), 'utf8'))
    assert.equal(migrated.id, 'idle-source-communes-it-province-002-20261227')
    assert.equal(migrated.value, 82)
    assert.equal(migrated.zone.code, '002')
    assert.equal(migrated.zone.type, 'province')
    assert.equal(DB.prepare('SELECT fichier FROM ville_livraisons WHERE id=?').bind('idle-source-communes-it-province-002-20261227').first().fichier, join(dir, 'idle-source-communes-it-province-002-20261227.json'))
    assert.equal(DB.prepare('SELECT id FROM ville_livraisons WHERE id=?').bind('idle-source-communes-it-002-20261227').first(), undefined)
    assert.equal(readFileSync(join(dir, legacyReg.id + '.json'), 'utf8'), regBytes, 'fiche de la région italienne intacte')
    const migAgain = await worker.atlasMigrateTypedIds(DB)
    assert.equal(migAgain.renamed, 0)
    assert.equal(migAgain.backup, null)
    assert.equal(readdirSync(backupDir).filter(n => /\.sqlite$/.test(n)).length, 1)
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    if (previousBackup === undefined) delete process.env.IDLE_BACKUP_DIR
    else process.env.IDLE_BACKUP_DIR = previousBackup
    rmSync(dir, { recursive: true, force: true })
    rmSync(backupDir, { recursive: true, force: true })
  }
})

test('ATLAS · ordre de priorité découvert depuis les données : contour relevé avec fiche en premier, puis contour relevé seul, puis zones sans contour', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-order-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const env = { DB, VILLE_MODEL: async () => ({ text: 'ok', model: 'mock' }) }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
    assert.equal((await request('/edict')).status, 200, 'schéma de la base prêt')
    const hasContour = z => Boolean(z.zone?.geometry && z.zone?.contourSource)
    // Base vide : une zone à contour relevé (jamais touchée) passe avant les zones sans contour relevé.
    const fresh = await worker.atlasPendingZones(DB)
    assert.ok(fresh.length > 0)
    assert.ok(hasContour(fresh[0]), 'première zone en attente : contour relevé')
    const firstNoContour = fresh.findIndex(z => !hasContour(z))
    assert.ok(firstNoContour > 0 && fresh.slice(firstNoContour).every(z => !hasContour(z)), 'toutes les zones à contour relevé passent avant les zones sans contour')
    // Les provinces italiennes (contour relevé, jamais touchées) passent avant les pays (sans contour), sans liste en dur.
    const firstCountry = fresh.findIndex(z => z.zone?.scope === 'country' && !hasContour(z))
    const provinceIndexes = fresh.map((z, i) => hasContour(z) && z.zone?.type === 'province' ? i : -1).filter(i => i >= 0)
    assert.equal(provinceIndexes.length, 110, '110 provinces italiennes en attente')
    assert.ok(firstCountry > Math.max(...provinceIndexes), 'aucun pays ne passe avant une province italienne')
    // Une zone à contour relevé qui a déjà une fiche passe avant une zone à contour relevé jamais touchée.
    const target = fresh.find(z => hasContour(z) && z.zone?.type === 'region' && z.zone?.country === 'IT')
    const measure = target.measures.find(m => m.office === 'source')
    assert.ok(target && measure, 'région italienne avec une mesure de bureau source')
    await worker.atlasWriteDelivery(DB, { theme: measure.theme, zone: target.zone, value: measure.value, unit: measure.unit, measuredAt: measure.measuredAt || target.measuredAt, source: target.sources?.[measure.sourceKind] || target.source, bureau: 'source', agentId: 'libu' })
    const after = await worker.atlasPendingZones(DB)
    assert.equal(after[0].key, target.key, 'zone à contour relevé avec fiche : première de la file')
    assert.ok(after[0].missing.length < after[0].measures.length, 'il ne manque qu\'une partie des mesures')
    assert.equal(after.filter(z => z.zone?.scope === 'country').length, fresh.filter(z => z.zone?.scope === 'country').length, 'les pays restent en attente')
    assert.ok(after.findIndex(z => z.zone?.scope === 'country') > after.findIndex(z => hasContour(z) && z.zone?.type === 'province' && z.key !== after[0].key), 'les provinces restent avant les pays')
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ATLAS · refuse une livraison de zone sans géométrie ou tronquée quand la source fournit un contour', async () => {
  const source = JSON.parse(readFileSync('public/data/france-zones.json', 'utf8'))
  const region = source.regions.find(r => r.geometry)
  assert.ok(region)
  const italy = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
  const itRegion = italy.regions.find(r => r.geometry)
  assert.ok(itRegion)
  const DB = openDB()
  const measuredAt = '2026-12-27T00:00:00.000Z'
  const base = {
    theme: 'territoire', value: 1, unit: 'test', measuredAt,
    source: { name: 'Idle City', dataset: 'test' }, agentId: 'libu', bureau: 'source',
  }
  const bare = { country: source.country.code, type: 'region', code: region.code, region: region.code, label: region.nom }
  await assert.rejects(() => worker.atlasWriteDelivery(DB, { ...base, zone: bare }), /géométrie absente/)
  const truncated = { ...region.geometry, coordinates: region.geometry.coordinates.map(poly => poly.map(ring => ring.slice(0, 1))) }
  await assert.rejects(() => worker.atlasWriteDelivery(DB, { ...base, zone: { ...bare, geometry: truncated } }), /géométrie incomplète/)
  const single = { type: 'Point', coordinates: [2.35, 48.85] }
  await assert.rejects(() => worker.atlasWriteDelivery(DB, { ...base, zone: { ...bare, geometry: single } }), /géométrie absente/)
  // Même refus pour une région et une province italiennes dont la source fournit le contour complet.
  const itBare = { country: italy.country.code, type: 'region', code: itRegion.code, region: itRegion.code, label: itRegion.nom }
  await assert.rejects(() => worker.atlasWriteDelivery(DB, { ...base, zone: itBare }), /géométrie absente/)
  const itTruncated = { ...itRegion.geometry, coordinates: itRegion.geometry.coordinates.map(poly => poly.map(ring => ring.slice(0, 1))) }
  await assert.rejects(() => worker.atlasWriteDelivery(DB, { ...base, zone: { ...itBare, geometry: itTruncated } }), /géométrie incomplète/)
  const itProvince = italy.provinces.find(p => p.geometry)
  const provBare = { country: italy.country.code, type: 'province', code: itProvince.code, region: itProvince.code, label: itProvince.nom }
  await assert.rejects(() => worker.atlasWriteDelivery(DB, { ...base, zone: provBare }), /géométrie absente/)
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
