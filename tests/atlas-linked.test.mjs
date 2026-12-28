import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function makeModel() {
  return async input => {
    const id = input.personnage.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi crée la tâche réelle.', model: 'mock-linked' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Lire ISTAT', consigne: 'Mesurer les pharmacies de la région 01' }] }), model: 'mock-linked' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel et complet.' }), model: 'mock-linked' }
    if (id === 'shangshu') return { text: 'Rapport final compilé.', model: 'mock-linked' }
    return { text: `${input.personnage.name} a livré sa mesure réelle.`, model: 'mock-linked' }
  }
}

async function waitTask(getJson, id) {
  for (let i = 0; i < 200; i++) {
    const edict = await getJson('/edict')
    const t = edict.taches.find(x => x.id === id)
    if (t && ['terminee', 'rejetee', 'bloquee'].includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 20))
  }
  throw Error('tâche non terminée : ' + id)
}

async function runAtlasOrder() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-linked-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  // Comme en production : le proxy local réécrit Host en boucle locale et annonce
  // l'hôte public dans X-Forwarded-Host ; aucune adresse de pipeline n'est réglée.
  const env = { DB, VILLE_MODEL: makeModel() }
  const fwd = { 'x-forwarded-host': 'bureaux.linked.test', 'x-forwarded-proto': 'https' }
  const request = (path, body) => worker.fetch(new Request('http://127.0.0.1/api/ville' + path, body ? { method: 'POST', headers: { ...fwd, 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers: fwd }), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const r = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS.' })).json()
  assert.ok(r.tache, 'tâche réelle')
  const t = await waitTask(getJson, r.tache)
  assert.equal(t.etat, 'terminee')
  const cleanup = () => {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, request, getJson, tache: r.tache, cleanup }
}

test('Production · une livraison relie agent, bureau, tâche, zone, source et mesure ; chaque fiche liste en retour ses livraisons', async () => {
  const { DB, dir, request, getJson, cleanup } = await runAtlasOrder()
  try {
    const dbRows = DB.prepare('SELECT id,agent,bureau,tache,zone FROM ville_livraisons').all().results
    const files = readdirSync(dir).filter(n => n.endsWith('.json'))
    assert.equal(dbRows.length, files.length, 'base et fichiers alignés')
    const p = await getJson('/edict/production')
    assert.equal(p.ok, true)
    assert.equal(p.total, dbRows.length)
    // Découverte depuis les schémas : des thèmes et zones restent à produire, comptés.
    assert.ok(p.discovery.pendingZones > 0 && p.discovery.pendingMeasures > 0 && p.discovery.pendingThemes > 0)
    assert.ok(p.discovery.catalogThemes.includes('entreprises') && p.discovery.catalogThemes.includes('mobilite'), 'thèmes trouvés dans les sources : ' + p.discovery.catalogThemes.join(','))
    assert.ok(p.discovery.themes.some(t => t.theme === 'entreprises') && p.discovery.themes.some(t => t.theme === 'sante'))
    for (const key of ['agent', 'bureau', 'task', 'zone', 'source', 'sourceUrl', 'measure']) {
      assert.equal(p.linked[key], p.total, 'toutes les livraisons liées : ' + key)
    }
    // Les comptes par agent et par bureau viennent de la base.
    for (const [agent, n] of Object.entries(Object.fromEntries(DB.prepare('SELECT agent,COUNT(*) n FROM ville_livraisons GROUP BY agent').all().results.map(r => [r.agent, r.n])))) {
      const row = p.agents.find(a => a.id === agent)
      assert.ok(row, 'agent présent : ' + agent)
      assert.equal(row.count, n, 'compte réel de ' + agent)
    }
    assert.ok(p.agents.some(a => a.count === 0), 'les agents sans livraison restent à 0, sans invention')
    for (const [bureau, n] of Object.entries(Object.fromEntries(DB.prepare('SELECT bureau,COUNT(*) n FROM ville_livraisons GROUP BY bureau').all().results.map(r => [r.bureau, r.n])))) {
      assert.equal(p.bureaux.find(b => b.id === bureau)?.count, n, 'compte réel du bureau ' + bureau)
    }
    assert.equal(p.recent.length, Math.min(30, p.total))
    assert.ok(p.recent.every(d => d.agent?.id && d.bureau?.id && d.zone?.key && d.source?.url && d.task?.id && typeof d.value === 'number'))
    // Dernier cycle et débit : des champs réels ou null, jamais de valeur inventée.
    assert.ok(p.lastCycle === null || (Number.isInteger(p.lastCycle.id) && Number.isInteger(p.lastCycle.deliveries) && Number.isInteger(p.lastCycle.incidents)))
    assert.ok(p.rate === null || (typeof p.rate.perMinute === 'number' && p.rate.perMinute > 0 && p.rate.deliveries > 0))
    // Chaque agent reçoit sa dernière livraison réelle (zone, thème, mesure, valeur, source).
    const lastHubu = p.agents.find(a => a.id === 'hubu')?.lastDelivery
    assert.ok(lastHubu && lastHubu.id && lastHubu.zone?.key && lastHubu.theme && typeof lastHubu.value === 'number' && lastHubu.unit && lastHubu.source?.name)
    // Une zone du catalogue sans mesure affiche qu'elle n'en a pas encore.
    const emptyZone = p.zones.find(z => z.count === 0)
    assert.ok(emptyZone, 'une zone du catalogue reste sans mesure après un seul ordre')
    assert.equal(emptyZone.hasMeasure, false)
    assert.match(emptyZone.message, /Aucune mesure pour le moment/)
    const emptyDetail = await getJson('/edict/production?kind=zone&id=' + encodeURIComponent(emptyZone.key))
    assert.equal(emptyDetail.count, 0)
    assert.deepEqual(emptyDetail.deliveries, [])
    assert.match(emptyDetail.message, /Aucune mesure pour le moment/)
    // Livraison réelle : chaque lien mène à une fiche qui existe et qui liste la livraison en retour.
    const id = 'idle-analyses-pharmacies-it-01-20261216'
    const del = await getJson('/edict/production?kind=delivery&id=' + encodeURIComponent(id))
    assert.equal(del.ok, true)
    const d = del.delivery
    assert.equal(d.agent.id, 'hubu')
    assert.equal(d.bureau.id, 'analyses')
    assert.ok(d.task.id > 0 && d.task.titre)
    assert.equal(d.zone.key, 'IT:region:01')
    assert.equal(d.zone.type, 'region')
    assert.equal(d.zone.label, 'Piemonte')
    assert.equal(d.source.url, '/data/it-health.json')
    assert.equal(d.value, 1680)
    assert.equal(d.unit, 'pharmacies')
    assert.ok(d.measuredAt)
    const checks = [
      ['agent', d.agent.id],
      ['bureau', d.bureau.id],
      ['zone', d.zone.key],
      ['source', d.source.key],
      ['task', String(d.task.id)],
    ]
    for (const [kind, key] of checks) {
      const back = await getJson('/edict/production?kind=' + kind + '&id=' + encodeURIComponent(key))
      assert.equal(back.ok, true, 'fiche ' + kind)
      assert.ok(back.count >= 1, 'compte ' + kind)
      assert.ok(back.deliveries.some(x => x.id === id), 'retour ' + kind + ' → livraison')
    }
    // Le fil de l'agent liste aussi ses livraisons ATLAS.
    const pers = await getJson('/personnages?id=hubu')
    assert.ok(pers.livraisons.count >= 3)
    assert.ok(pers.livraisons.items.some(x => x.id === id))
    // Compteurs internes interdits : aucune livraison d'agents ou de robots sur une zone.
    assert.equal(DB.prepare("SELECT COUNT(*) n FROM ville_livraisons WHERE unite IN ('agents','robots','exécutions autonomes')").first().n, 0, 'aucun compteur interne livré')
    // Chaque livraison réelle porte sa provenance : source, URL ou fichier, et date de relevé.
    for (const row of (await getJson('/edict/livraisons')).livraisons) {
      assert.ok(row.source?.name && (row.source.url || row.source.file || row.source.dataset) && row.measuredAt, 'provenance réelle : ' + row.id)
    }
    // Fiche inconnue : 404 réel.
    const missing = await request('/edict/production?kind=agent&id=inconnu')
    assert.equal(missing.status, 404)
    // En ce moment : une tâche ouverte et une exécution récente montrent agent, bureau, zone et mesure.
    const now = Date.now()
    const ins = DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,auteur,cree,maj) VALUES(?,?,?,?,?,?,?)")
      .bind('Cycle autonome · Département 11 Aude', 'Cycle autonome · Aude', 'en_cours', JSON.stringify([{ role: 'hubu', titre: 'Mesures Aude' }, { role: 'libu', titre: 'Relevé Aude' }]), 'autonome', now, now).run()
    const tid = ins.meta.last_row_id
    DB.prepare('INSERT INTO ville_edict_trace(tache,role,action,detail,ok,at) VALUES(?,?,?,?,?,?)').bind(tid, 'zhongshu', 'planification', 'Plan Aude', 1, now).run()
    DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)')
      .bind('hubu', 'autonome', 'source', JSON.stringify({ tache: tid, zone: 'FR:departement:11' }), 'mesure Aude', 1, now, 10).run()
    const p2 = await getJson('/edict/production')
    const open = p2.working.openTasks.find(t => t.id === tid)
    assert.ok(open, 'tâche ouverte visible dans le travail en cours')
    assert.equal(open.zone.key, 'FR:departement:11')
    assert.equal(open.zone.title, 'Département 11 Aude')
    assert.ok(open.roles.some(r => r.role === 'hubu' && r.bureau.id === 'analyses' && r.titre === 'Mesures Aude'))
    const active = p2.working.agents.find(a => a.agent.id === 'hubu')
    assert.ok(active, 'agent actif visible')
    assert.equal(active.bureau.id, 'analyses')
    assert.equal(active.zone.key, 'FR:departement:11')
    assert.equal(active.task.id, tid)
    assert.equal(p2.lastCycle?.id, tid)
    assert.equal(p2.lastCycle?.etat, 'en_cours')
    assert.equal(typeof p2.lastCycle?.deliveries, 'number')
    assert.equal(typeof p2.lastCycle?.incidents, 'number')
    assert.ok(active.lastDelivery?.id, 'la dernière livraison de l’agent actif est jointe')
    // Un ordre sur une province livre les mesures découvertes dans le schéma de la table de santé.
    const raw = JSON.parse(readFileSync('public/data/it-health.json', 'utf8'))
    const provRows = raw.filter(r => Array.isArray(r) && [0, 1].includes(r[0]) && r[1] === '01' && typeof r[2] === 'string' && r[2].startsWith('002'))
    assert.ok(provRows.length > 0)
    const expected = {
      'pharmacies': provRows.filter(r => r[0] === 0).length,
      'parapharmacies': provRows.filter(r => r[0] === 1).length,
      'communes avec pharmacie': new Set(provRows.filter(r => r[0] === 0).map(r => r[2])).size,
      'communes avec parapharmacie': new Set(provRows.filter(r => r[0] === 1).map(r => r[2])).size,
      'communes sans pharmacie': new Set(provRows.map(r => r[2])).size - new Set(provRows.filter(r => r[0] === 0).map(r => r[2])).size,
      'communes sans parapharmacie': new Set(provRows.map(r => r[2])).size - new Set(provRows.filter(r => r[0] === 1).map(r => r[2])).size,
    }
    const ro = await (await request('/edict/ordre', { text: 'Produire les données de la ville pour ATLAS pour Vercelli.' })).json()
    assert.ok(ro.tache, 'tâche réelle pour la province')
    const rt = await waitTask(getJson, ro.tache)
    assert.equal(rt.etat, 'terminee')
    const list2 = (await getJson('/edict/livraisons')).livraisons.filter(d => d.zone?.type === 'province' && String(d.zone.code) === '002')
    const health = list2.filter(d => Object.hasOwn(expected, d.unit))
    assert.equal(health.length, 6, 'six mesures de santé découvertes pour la province : ' + list2.map(d => d.unit).join(','))
    assert.equal(list2.length, 14, 'mesures historiques + santé + ratios et recoupements recalculés')
    assert.equal(new Set(list2.map(d => d.id)).size, list2.length, 'aucun doublon de mesure')
    // Ratios recalculés depuis les champs réels de la source et recoupement santé × population.
    const itZones = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
    const provSource = itZones.provinces.find(p => p.code === '002')
    const ratio = Object.fromEntries(list2.filter(d => d.unit.includes('par ')).map(d => [d.unit, d.value]))
    assert.equal(ratio['habitants par km²'], Math.round(provSource.population / provSource.superficie_km2 * 10) / 10)
    assert.equal(ratio['habitants par commune'], Math.round(provSource.population / provSource.communes))
    assert.equal(ratio['km² par commune'], Math.round(provSource.superficie_km2 / provSource.communes * 100) / 100)
    assert.equal(ratio['habitants par pharmacie'], Math.round(provSource.population / expected['pharmacies']))
    assert.equal(ratio['communes par pharmacie'], Math.round(provSource.communes / expected['pharmacies'] * 10) / 10)
    const cross = list2.find(d => d.unit === 'habitants par pharmacie')
    assert.equal(cross.theme, 'sante')
    assert.match(cross.source.dataset, /Recoupement ISTAT · Ministero della Salute/)
    assert.equal(cross.source.url, '/data/it-health.json')
    assert.equal(cross.measuredAt, new Date(itZones.source.fetchedAt).toISOString())
    for (const d of health) {
      assert.equal(d.theme, 'sante')
      assert.equal(d.zone.label, 'Vercelli')
      assert.equal(d.zone.contourSource?.points > 2, true, 'contour complet de la province')
      assert.equal(d.value, expected[d.unit], 'valeur réelle ' + d.unit)
      assert.ok(d.source?.url && d.task?.id, 'liens source et tâche')
    }
    const p3 = await getJson('/edict/production')
    assert.equal(p3.linked.agent, p3.total)
    assert.equal(p3.linked.measure, p3.total)
    assert.ok(p3.discovery.pendingMeasures < p.discovery.pendingMeasures, 'la file de découverte diminue')
  } finally {
    cleanup()
  }
})

test('Écran production en direct · branché sur les données réelles Édict, sans ancien schéma', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const page = await (await get('/productions')).text()
  assert.match(page, /\/src\/outputs\.js/)
  assert.match(page, /\/src\/outputs\.css/)
  assert.match(page, /viewport-fit=cover/)
  const js = await (await get('/src/outputs.js')).text()
  assert.match(js, /\/api\/ville\/edict\/production/)
  assert.match(js, /\/api\/ville\/edict\/atlas/)
  assert.match(js, /geometry=1/)
  assert.match(js, /noContour/)
  assert.doesNotMatch(js, /\/api\/staff\/outputs|Lignes santé|Modules actifs|Cycle 0|notices/)
  assert.match(js, /à l'arrêt depuis/, 'débit nul : durée réelle affichée')
  assert.match(js, /timeZoneName/, 'heure locale avec fuseau du visiteur')
  assert.match(js, /utcClock/, 'UTC rappelé en infobulle ou à côté')
  assert.match(js, /data-id=/, 'lignes de livraison identifiables pour garder le scroll')
  assert.match(js, /layerPending/, 'calque en cours d\'actualisation signalé sans faux écart')
  const city = await (await get('/src/city.js')).text()
  assert.match(city, /\/api\/ville\/edict\/production/)
  assert.match(city, /timeZoneName/, 'bandeau ville en heure locale avec fuseau')
  assert.match(city, /UTC/, 'bandeau ville : UTC rappelé')
  assert.doesNotMatch(city, /\/api\/staff\/outputs/)
})

test('ATLAS · le calque et la géométrie servie à la demande confirment ce que la carte reçoit', async () => {
  const { DB, request, getJson, cleanup } = await runAtlasOrder()
  const realFetch = globalThis.fetch
  try {
    const italy = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
    const region = italy.regions.find(r => r.code === '01')
    const points = g => g.coordinates.reduce((n, poly) => n + poly.reduce((m, ring) => m + ring.length, 0), 0)
    const id = 'idle-analyses-pharmacies-it-01-20261216'
    const feature = {
      id, name: 'Piemonte · sante · 1680 pharmacies', zone: 'Piemonte', zoneLabel: 'Piemonte', zoneType: 'region',
      value: 1680, unit: 'pharmacies', agent: 'Hubu', producer: 'Hubu', theme: 'sante',
      geometryType: 'MultiPolygon', geometryPoints: points(region.geometry), contourSource: region.contourSource,
      geometryUrl: '/api/pipeline/deliveries/geometry?zone=Piemonte',
    }
    const calls = []
    let features = [feature]
    globalThis.fetch = async url => {
      const u = String(url)
      calls.push(u)
      if (u === 'https://pipeline.linked.test/api/pipeline/deliveries/layer') {
        return Response.json({ ok: true, count: features.length, readAt: '2026-12-27T09:00:00.000Z', features })
      }
      if (u === 'https://pipeline.linked.test/api/pipeline/deliveries/geometry?zone=Piemonte') {
        return Response.json({ ok: true, count: 1, requested: { zones: ['Piemonte'] }, items: [{ id, zone: 'Piemonte', ids: [id, 'idle-analyses-communes-it-01-20261216'], geometry: region.geometry }] })
      }
      throw Error('URL inattendue : ' + u)
    }
    // Calque seul : la géométrie n'est pas demandée et le calque ne l'embarque pas.
    const layerView = await getJson('/edict/atlas?id=' + encodeURIComponent(id))
    assert.equal(layerView.ok, true)
    assert.equal(layerView.same, true, 'même livraison dans le calque ATLAS : ' + JSON.stringify(layerView.checks.filter(c => !c.ok)))
    assert.equal(layerView.layer.feature.id, id)
    assert.equal(layerView.layer.embedsGeometry, false)
    assert.equal(layerView.geometryUrl, 'https://pipeline.linked.test/api/pipeline/deliveries/geometry?zone=Piemonte')
    assert.equal(JSON.stringify(layerView.layer).includes('"coordinates"'), false, 'aucune géométrie dans la vue calque')
    assert.deepEqual(calls, ['https://pipeline.linked.test/api/pipeline/deliveries/layer'])
    // Géométrie à la demande : un seul appel au contour, calque servi par le cache.
    const geoView = await getJson('/edict/atlas?id=' + encodeURIComponent(id) + '&geometry=1')
    assert.equal(geoView.geometry.ok, true)
    assert.equal(geoView.geometry.available, true)
    assert.equal(geoView.geometry.same, true, 'contour identique : ' + JSON.stringify(geoView.geometry.checks.filter(c => !c.ok)))
    assert.equal(geoView.geometry.points, points(region.geometry))
    assert.ok(geoView.geometry.ids.includes(id))
    assert.equal(geoView.geometry.geometry.type, 'MultiPolygon')
    assert.match(geoView.geometry.geometryUrl, /\/api\/pipeline\/deliveries\/geometry\?zone=Piemonte$/)
    assert.deepEqual(calls, [
      'https://pipeline.linked.test/api/pipeline/deliveries/layer',
      'https://pipeline.linked.test/api/pipeline/deliveries/geometry?zone=Piemonte',
    ])
    // Livraison absente du calque : écart signalé, pas masqué.
    const other = 'idle-analyses-communes-it-01-20261216'
    const missing = await getJson('/edict/atlas?id=' + encodeURIComponent(other))
    assert.equal(missing.ok, true)
    assert.equal(missing.same, false)
    assert.ok(missing.checks.some(c => c.field === 'feature' && c.ok === false))
    // Zone sans contour livré (position seule) : message honnête, aucune géométrie inventée.
    const nowVille = Date.now()
    const villeId = 'idle-analyses-pharmacies-ville-it-20261227'
    DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(villeId, 'sante', JSON.stringify({ country: 'IT', scope: 'ville', label: 'Idle City' }), 12, 'pharmacies', new Date(nowVille).toISOString(), JSON.stringify({ name: 'Idle City', dataset: 'Relevé ATLAS · it-health.json', file: 'public/data/it-health.json', releve: '2026-12-16' }), 'analyses', 'hubu', null, '', nowVille).run()
    const villeRow = DB.prepare('SELECT id FROM ville_livraisons WHERE id=?').bind(villeId).first()
    assert.ok(villeRow, 'livraison sans contour présente en base')
    const g = await getJson('/edict/atlas?id=' + encodeURIComponent(villeRow.id) + '&geometry=1')
    assert.equal(g.geometry.available, false)
    assert.match(g.geometry.message, /Aucun contour/)
    // Zone sans contour : absente du calque dessiné sans être comptée comme un écart.
    assert.equal(g.inLayer, false)
    assert.equal(g.noContour, true)
    assert.equal(g.same, true, 'zone sans contour : même absence de contour des deux côtés')
  } finally {
    globalThis.fetch = realFetch
    cleanup()
  }
})


test('Découverte · les sources en main offrent plus de 200 nouvelles mesures réelles, sans doublon', async () => {
  const DB = openDB()
  const env = { DB }
  const getJson = async path => (await worker.fetch(new Request('https://local/api/ville' + path), env)).json()
  await getJson('/edict')
  const p = await getJson('/edict/production')
  assert.ok(p.discovery.pendingMeasures >= 200, 'mesures réelles restant à livrer : ' + p.discovery.pendingMeasures)
  assert.ok(p.discovery.pendingZones >= 100, 'zones concernées : ' + p.discovery.pendingZones)
  const themes = new Set(p.discovery.themes.map(t => t.theme))
  assert.ok(themes.has('population') && themes.has('sante') && themes.has('territoire'), 'thèmes réels : ' + [...themes].join(','))
  assert.ok(p.discovery.next.missing.includes('habitants par km²') && p.discovery.next.missing.includes('habitants par pharmacie'))
})
