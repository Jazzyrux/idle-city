// Idle City · livraisons ATLAS — un seul format, dans data/atlas/idle-it (volume : /data/atlas/idle-it).
// Seuls des chiffres réellement mesurés par les bureaux partent ; aucun repli inventé.
const ATLAS_DELIVERY_SCHEMA = 'atlas-delivery/1'
const ATLAS_DELIVERY_ROLES = ['hubu', 'bingbu', 'libu', 'libu_hr', 'gongbu']

async function villeAtlasDir() {
  const path = await import('node:path')
  const env = globalThis.process?.env || {}
  if (env.IDLE_ATLAS_DIR) return env.IDLE_ATLAS_DIR
  if (env.ATLAS_DATA_ROOT) return path.join(env.ATLAS_DATA_ROOT, 'atlas', 'idle-it')
  return path.join(await villeRoot(), 'data', 'atlas', 'idle-it')
}

function villeAtlasSlug(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'mesure'
}

function villeAtlasDay(iso) {
  const date = new Date(iso)
  return (Number.isFinite(date.getTime()) ? date : new Date()).toISOString().slice(0, 10).replaceAll('-', '')
}

// Identifiant d'une livraison : bureau, unité, pays, type de zone, code de zone, date.
// Le type est découvert dans la zone elle-même (`type` : region, departement, province… ;
// `scope` : country, ville…), sans liste ni table de correspondance : valable pour tout pays.
// Le type historique `region` garde son identifiant sans type pour laisser intactes les fiches
// de régions existantes ; tout autre type porte son type, donc un département 11 et une
// région 11 (ou deux types de même code dans un pays) ne partagent plus jamais un identifiant.
function villeAtlasZoneKind(zone) {
  return String(zone?.type || zone?.scope || '').trim()
}

function villeAtlasDeliveryId(office, unit, zone, measuredAt) {
  const date = villeAtlasDay(measuredAt)
  const kind = villeAtlasZoneKind(zone)
  const typePart = kind && kind !== 'region' ? '-' + villeAtlasSlug(kind) : ''
  return `idle-${office}-${villeAtlasSlug(unit)}-${villeAtlasSlug(zone?.country || 'zz')}${typePart}${zone?.region ? '-' + villeAtlasSlug(zone.region) : ''}-${date}`
}

function villeAtlasGeometryPoints(geometry) {
  if (!geometry || geometry.type !== 'MultiPolygon' || !Array.isArray(geometry.coordinates)) return 0
  let n = 0
  for (const polygon of geometry.coordinates) for (const ring of polygon) if (Array.isArray(ring)) n += ring.length
  return n
}

// Vue légère d'une zone (sans les coordonnées) pour la base et les API de la ville :
// le contour complet reste dans le fichier de livraison et dans /data/italy-zones.json,
// chargé à la demande.
function villeAtlasSlimZone(zone) {
  if (!zone || !zone.geometry) return zone
  const { geometry, ...rest } = zone
  return { ...rest, geometryPoints: villeAtlasGeometryPoints(geometry) }
}

// Une zone dont la source fournit un contour complet ne peut jamais être livrée en simple point.
function villeAtlasCheckZoneGeometry(zone) {
  let expected = null
  try {
    const entry = villeAtlasZoneCatalog().find(e => e.zone && String(e.zone.country) === String(zone.country) &&
      String(e.zone.code || e.zone.region || '') === String(zone.code || zone.region || '') &&
      (!zone.type || String(e.zone.type || '') === String(zone.type)))
    expected = entry?.zone?.geometry || null
  } catch {}
  if (!expected) return
  const got = zone.geometry
  const label = zone.label || zone.code || zone.region || 'zone'
  if (!got || got.type !== 'MultiPolygon' || !Array.isArray(got.coordinates) || !got.coordinates.length) {
    throw Error(`géométrie absente pour ${label} : la source fournit un contour complet (MultiPolygon), livraison refusée`)
  }
  const expectedPoints = villeAtlasGeometryPoints(expected)
  const gotPoints = villeAtlasGeometryPoints(got)
  if (gotPoints < expectedPoints) {
    throw Error(`géométrie incomplète pour ${label} : ${gotPoints} points au lieu des ${expectedPoints} de la source`)
  }
}

async function villeAtlasWriteDelivery(db, { theme, zone, value, unit, measuredAt, source, bureau, agentId, tache = null, tacheTitre = '', extra = {} }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('valeur non numérique : aucune livraison inventée')
  if (!theme || !unit || !measuredAt || !source?.name || !agentId) throw Error('livraison incomplète')
  if (!zone || (!zone.country && !zone.lat && !zone.lon && !zone.geometry)) throw Error('zone absente')
  villeAtlasCheckZoneGeometry(zone)
  const org = villeOrg()
  const agent = await getPersonnage(db, agentId)
  if (!agent) throw Error('agent inconnu : ' + agentId)
  const b = org.bureaux.find(x => x.id === (bureau || agent.office)) || org.bureaux.find(x => x.id === agent.office)
  const now = new Date().toISOString()
  const id = villeAtlasDeliveryId(agent.office, unit, zone, measuredAt)
  const record = {
    schema: ATLAS_DELIVERY_SCHEMA, id, theme, zone, value, unit, measuredAt, writtenAt: now,
    source: { name: source.name, ...(source.dataset ? { dataset: source.dataset } : {}), ...(source.url ? { url: source.url } : {}), ...(source.file ? { file: source.file } : {}), ...(source.licence ? { licence: source.licence } : {}), ...(source.releve ? { releve: source.releve } : {}) },
    bureau: { id: b?.id || agent.office, label: b?.label || agent.office },
    agent: { id: agent.id, name: agent.name, role: agent.role },
    task: tache ? { id: tache, titre: tacheTitre } : null,
    ...extra,
  }
  const path = await import('node:path')
  const file = path.join(await villeAtlasDir(), id + '.json')
  await villeWriteJson(file, JSON.stringify(record))
  await sql(db, `INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET theme=excluded.theme,zone=excluded.zone,
    valeur=excluded.valeur,unite=excluded.unite,mesure_le=excluded.mesure_le,source=excluded.source,
    bureau=excluded.bureau,agent=excluded.agent,tache=excluded.tache,fichier=excluded.fichier,at=excluded.at`,
    id, theme, JSON.stringify(villeAtlasSlimZone(zone)), value, unit, measuredAt, JSON.stringify(record.source),
    record.bureau.id, agent.id, tache, file, Date.now()).run()
  const root = await villeRoot()
  return { id, file: file.startsWith(root) ? file.slice(root.length).replace(/^\/+/, '') : file, record }
}

// Chaque couche du relevé porte son thème et son unité réels. Le nom de la zone
// vient toujours de la ligne mesurée (zone.label), jamais du nom de la couche.
const ATLAS_TERRITOIRE_UNITS = [
  { key: 'addresses', unit: 'adresses', theme: 'territoire' },
  { key: 'fuel', unit: 'stations-service', theme: 'territoire' },
  { key: 'parcels', unit: 'parcelles', theme: 'territoire' },
  { key: 'stops', unit: 'arrêts', theme: 'territoire' },
  { key: 'lombardia', unit: 'équipements', theme: 'territoire' },
]

// Retire les anciennes livraisons dont l'unité portait un nom de région au lieu
// de suivre la zone réelle. Le cycle suivant les réécrit avec la bonne unité.
async function villeAtlasPruneLegacyUnits(db) {
  const fs = await villeFs()
  const path = await import('node:path')
  const dir = await villeAtlasDir()
  const rows = (await sql(db, "SELECT id,fichier FROM ville_livraisons WHERE unite='équipements-lombardie'").all()).results
  for (const row of rows) {
    await sql(db, 'DELETE FROM ville_livraisons WHERE id=?', row.id).run()
    try { if (row.fichier && fs.existsSync(row.fichier)) fs.unlinkSync(row.fichier) } catch {}
  }
  let files = 0
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (!/^idle-source-equipements-lombardie-.*\.json$/.test(name)) continue
      try { fs.unlinkSync(path.join(dir, name)); files++ } catch {}
    }
  }
  return rows.length + files
}

// Sauvegarde cohérente de la base avant une reprise (VACUUM INTO <volume>/backups).
async function villeAtlasBackupDb(db, label) {
  try {
    const fs = await villeFs()
    const path = await import('node:path')
    const env = globalThis.process?.env || {}
    const dir = env.IDLE_BACKUP_DIR || path.join(env.ATLAS_DATA_ROOT || await villeRoot(), 'backups')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`)
    if (typeof db.exec !== 'function') return null
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`)
    return fs.existsSync(file) ? file : null
  } catch { return null }
}

// Zone du catalogue qui porte un contour relevé (géométrie + contourSource), retrouvée
// depuis une zone de fiche : par son type et son code, ou par son code de région quand le
// type manque (anciennes fiches). Aucun pays ni aucune zone n'est écrit en dur.
function villeAtlasZoneWithContour(catalog, z) {
  if (!z?.country) return null
  const code = String(z.code ?? '')
  const types = z.type ? [z.type] : ['region', 'departement', 'province']
  for (const type of types) {
    const id = String(code || z.region || '')
    if (!id) continue
    const entry = catalog.find(e => e.zone?.country === z.country && e.zone?.type === type &&
      String(e.zone.code || e.zone.region || '') === id && e.zone?.geometry && e.zone?.contourSource)
    if (entry) return entry.zone
  }
  return null
}

// Migrations des identifiants déjà écrits avant l'ajout du type de zone : chaque fiche dont
// l'identifiant ne suit pas encore la règle actuelle (province, département, pays, ville…)
// est renommée vers son identifiant typé, avec le même contenu et la même mesure. Les fiches
// de régions gardent leur identifiant. La base est sauvegardée avant tout renommage ; la
// migration est idempotente (une fiche déjà typée n'est jamais retouchée).
async function villeAtlasMigrateTypedIds(db) {
  const fs = await villeFs()
  const path = await import('node:path')
  const dir = await villeAtlasDir()
  if (!fs.existsSync(dir)) return { renamed: 0, backup: null, skipped: [] }
  const rows = (await sql(db, 'SELECT id, zone, unite, mesure_le, agent FROM ville_livraisons').all()).results
  const known = new Set(rows.map(r => r.id))
  const officeById = new Map((await getPersonnages(db).catch(() => [])).map(p => [p.id, p.office]))
  const plan = []
  // Premier filtre sans lire les fichiers : seules les zones dont le type entre dans
  // l'identifiant (tout sauf le type historique region et les zones sans type, déjà conformes)
  // sont examinées ; l'identifiant attendu se calcule depuis la ligne légère de la base.
  // Seules les fiches réellement antérieures à la règle typée sont ouvertes.
  for (const row of rows) {
    let z = null
    try { z = JSON.parse(row.zone || '{}') } catch { continue }
    const kind = villeAtlasZoneKind(z)
    if (!kind || kind === 'region' || !z?.country || !row.unite || !row.mesure_le || !row.agent) continue
    const office = officeById.get(row.agent)
    if (!office) continue
    if (villeAtlasDeliveryId(office, row.unite, z, row.mesure_le) === row.id) continue
    let d = null
    try { d = JSON.parse(fs.readFileSync(path.join(dir, row.id + '.json'), 'utf8')) } catch { continue }
    if (d?.schema !== ATLAS_DELIVERY_SCHEMA || !d.zone || !d.unit || !d.measuredAt || !d.agent?.id) continue
    const ownerOffice = officeById.get(d.agent.id) || office
    const id = villeAtlasDeliveryId(ownerOffice, d.unit, d.zone, d.measuredAt)
    if (id === row.id) continue
    if (known.has(id) || fs.existsSync(path.join(dir, id + '.json'))) { plan.push({ id: row.id, skipped: 'identifiant cible déjà pris' }); continue }
    plan.push({ id: row.id, newId: id, record: d })
  }
  const todo = plan.filter(p => p.newId)
  if (!todo.length) return { renamed: 0, backup: null, skipped: plan.filter(p => p.skipped).map(p => p.id + ' : ' + p.skipped) }
  const backup = await villeAtlasBackupDb(db, 'city-avant-migration-id')
  if (!backup) return { renamed: 0, backup: null, error: 'sauvegarde de la base impossible : aucun renommage', skipped: todo.map(p => p.id) }
  let renamed = 0
  const skipped = plan.filter(p => p.skipped).map(p => p.id + ' : ' + p.skipped)
  for (const { id: oldId, newId, record } of todo) {
    const from = path.join(dir, oldId + '.json')
    const to = path.join(dir, newId + '.json')
    try {
      await villeWriteJson(to, JSON.stringify({ ...record, id: newId }))
      await sql(db, 'UPDATE ville_livraisons SET id=?, fichier=? WHERE id=?', newId, to, oldId).run()
      known.delete(oldId)
      known.add(newId)
      try { fs.unlinkSync(from) } catch {}
      renamed++
    } catch (error) {
      try { if (fs.existsSync(to)) fs.unlinkSync(to) } catch {}
      skipped.push(oldId + ' : ' + String(error?.message || error).slice(0, 120))
    }
  }
  return { renamed, backup, skipped }
}

// Régénère les anciennes livraisons de zones (régions italiennes, départements français…)
// dont la fiche n'a pas le contour complet du relevé (zone sans géométrie, donc contour
// géocodé simplifié côté carte) : même identifiant, même mesure, même source, même date,
// avec l'écrivain unique, le MultiPolygon complet et le contourSource du relevé en clair.
// La base est sauvegardée avant toute réécriture ; la reprise est idempotente.
// Les fiches déjà renommées par la migration des identifiants typés sont reprises sous leur
// nouvel identifiant, sans changer la mesure.
async function villeAtlasRegenZoneContours(db) {
  const fs = await villeFs()
  const path = await import('node:path')
  const dir = await villeAtlasDir()
  const catalog = villeAtlasZoneCatalog()
  const rows = (await sql(db, 'SELECT id, zone FROM ville_livraisons').all()).results
  const legacy = new Map()
  for (const row of rows) {
    let z = {}
    try { z = JSON.parse(row.zone || '{}') } catch {}
    const zone = villeAtlasZoneWithContour(catalog, z)
    if (!zone) continue
    const complete = z.type === zone.type && String(z.code) === String(zone.code) &&
      z.contourSource?.dataset === zone.contourSource.dataset && z.contourSource?.points === zone.contourSource.points &&
      Number(z.geometryPoints) >= zone.contourSource.points
    if (!complete) legacy.set(row.id, zone)
  }
  if (!legacy.size) return { rewritten: 0, backup: null, skipped: [] }
  const backup = await villeAtlasBackupDb(db, 'city-avant-reprise-contours')
  if (!backup) return { rewritten: 0, backup: null, error: 'sauvegarde de la base impossible : aucune réécriture', skipped: [...legacy.keys()] }
  let rewritten = 0
  const skipped = []
  for (const [id, fallbackZone] of legacy) {
    let d = null
    try { d = JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8')) } catch {}
    const zone = villeAtlasZoneWithContour(catalog, d?.zone || {}) || fallbackZone
    const agent = d?.agent?.id ? await getPersonnage(db, d.agent.id) : null
    if (!d || d.schema !== ATLAS_DELIVERY_SCHEMA || !zone || !agent || villeAtlasDeliveryId(agent.office, d.unit, zone, d.measuredAt) !== id) {
      skipped.push(id)
      continue
    }
    try {
      await villeAtlasWriteDelivery(db, {
        theme: d.theme, zone, value: d.value, unit: d.unit, measuredAt: d.measuredAt,
        source: d.source, bureau: d.bureau?.id, agentId: d.agent.id,
        tache: d.task?.id ?? null, tacheTitre: d.task?.titre || '',
      })
      rewritten++
    } catch (error) {
      skipped.push(id + ' : ' + String(error?.message || error).slice(0, 120))
    }
  }
  return { rewritten, backup, skipped }
}

// Catalogue des zones et thèmes réellement présents dans les sources datées.
// Aucune liste de pays ni de régions n'est écrite ici : tout vient des fichiers et de leurs champs.
// - it-release.json : régions italiennes (it_regione, name, observed_layers, catalogue_entries) ;
// - italy-zones.json : zones italiennes officielles (régions, provinces, géométrie complète, codes) ;
// - france-zones.json : zones administratives françaises officielles (régions, départements, codes) ;
// - starnet-catalog.json : pays des registres et sources sans clé.
function villeAtlasZoneTitle(entry) {
  const z = entry?.zone || {}
  if (z.type === 'region') return `Région ${z.region || z.code} ${z.label}`
  if (z.type === 'departement') return `Département ${z.code} ${z.label}`
  if (z.type === 'province') return `Province ${z.code} ${z.label}`
  return z.label || z.code || z.country || 'Zone'
}

// Le relevé italien non généralisé pèse ~80 Mo : il n'est pas embarqué dans le bundle.
// Il est lu à la demande depuis public/data/italy-zones.json (disque), avec repli sur les fichiers embarqués.
let __villeItalyZones = null
function villeItalyZones() {
  if (__villeItalyZones !== null) return __villeItalyZones
  let raw = null
  try { if (files['/data/italy-zones.json']) raw = files['/data/italy-zones.json'] } catch {}
  if (!raw) {
    try {
      const fs = globalThis.process?.getBuiltinModule?.('node:fs')
      const path = globalThis.process?.getBuiltinModule?.('node:path')
      if (fs && path) {
        const file = path.join(globalThis.process.cwd(), 'public', 'data', 'italy-zones.json')
        if (fs.existsSync(file)) raw = fs.readFileSync(file, 'utf8')
      }
    } catch {}
  }
  __villeItalyZones = raw ? JSON.parse(raw) : null
  return __villeItalyZones
}

let __villeAtlasCatalog = null
function villeAtlasZoneCatalog() {
  if (__villeAtlasCatalog) return __villeAtlasCatalog
  const out = []
  // Relevé italien ISTAT non généralisé : géométries complètes, population, superficie, communes.
  const italyZones = villeItalyZones()
  const italyZonesAt = italyZones?.source?.fetchedAt && Number.isFinite(Date.parse(italyZones.source.fetchedAt)) ? new Date(italyZones.source.fetchedAt).toISOString() : null
  const italyZonesSource = italyZones && italyZonesAt ? {
    name: 'Idle City',
    dataset: `${italyZones.source?.name || 'source'} · ${italyZones.source?.dataset || 'zones administratives italiennes'}${italyZones.source?.contour?.dataset ? ' · ' + italyZones.source.contour.dataset : ''}`,
    url: italyZones.source?.url, licence: italyZones.source?.licence, file: 'public/data/italy-zones.json',
    releve: italyZonesAt.slice(0, 10),
  } : null
  const italyRegionByCode = new Map((italyZones?.regions || []).map(r => [String(r.code || ''), r]))
  // 1. Régions italiennes : santé, territoire et jeux de données du relevé.
  try {
    const release = JSON.parse(files['/data/it-release.json'])
    const at = new Date(release.report.at).toISOString()
    const releve = at.slice(0, 10)
    const baseSource = { name: 'Idle City', dataset: 'Relevé ATLAS · it-release.json', file: 'public/data/it-release.json', licence: 'non précisée', releve }
    const hubuSource = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve }
    const bingbuSource = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT (recalcul indépendant)', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve }
    for (const row of release.rows || []) {
      const code = String(row.it_regione || '')
      const label = row.name || code
      if (!code) continue
      const zone = { country: 'IT', type: 'region', region: code, code, label }
      const admin = italyRegionByCode.get(code)
      if (admin?.geometry) zone.geometry = admin.geometry
      if (admin?.contourSource) zone.contourSource = admin.contourSource
      if (admin?.contourBlockage) zone.contourBlockage = admin.contourBlockage
      if (admin?.nuts2) zone.nuts2 = admin.nuts2
      const measures = [
        { role: 'hubu', theme: 'sante', unit: 'pharmacies', office: 'analyses', measure: 'it-health', field: 'pharmacies', sourceKind: 'hubu' },
        { role: 'hubu', theme: 'sante', unit: 'parapharmacies', office: 'analyses', measure: 'it-health', field: 'parapharmacies', sourceKind: 'hubu' },
        { role: 'hubu', theme: 'sante', unit: 'communes', office: 'analyses', measure: 'it-health', field: 'communes', sourceKind: 'hubu' },
        { role: 'bingbu', theme: 'sante', unit: 'communes sans pharmacie', office: 'bases', measure: 'it-coverage', sourceKind: 'bingbu' },
      ]
      for (const { key, unit, theme } of ATLAS_TERRITOIRE_UNITS) {
        const value = Number(row.observed_layers?.[key])
        if (Number.isFinite(value) && value > 0) measures.push({ role: 'libu', theme, unit, office: 'source', value })
      }
      const datasets = Number(row.catalogue_entries)
      if (Number.isFinite(datasets) && datasets > 0) measures.push({ role: 'libu', theme: 'donnees', unit: 'jeux de données', office: 'source', value: datasets })
      if (admin && italyZonesSource) {
        for (const [theme, unit, value] of [
          ['population', 'habitants', admin.population], ['territoire', 'km²', admin.superficie_km2],
          ['territoire', 'communes', admin.communes], ['territoire', 'provinces', admin.provinces],
        ]) {
          const n = Number(value)
          if (Number.isFinite(n) && n > 0) measures.push({ role: 'libu', theme, unit, office: 'source', value: n, sourceKind: 'zones', measuredAt: italyZonesAt })
        }
      }
      out.push({ key: `IT:region:${code}`, countryName: 'Italia', zone, measuredAt: at, source: baseSource, sources: { hubu: hubuSource, bingbu: bingbuSource, ...(italyZonesSource ? { zones: italyZonesSource } : {}) }, measures })
    }
  } catch {}
  // 2. Zones administratives françaises : lues dans le relevé de la source publique geo.api.gouv.fr.
  const adminCountries = new Set()
  try {
    const fr = JSON.parse(files['/data/france-zones.json'])
    const source = {
      name: 'Idle City',
      dataset: `${fr.source?.name || 'source'} · ${fr.source?.dataset || 'zones administratives'}${fr.source?.contour?.fallback?.dataset ? ' · ' + fr.source.contour.fallback.dataset : ''}`,
      url: fr.source?.url, licence: fr.source?.licence, file: 'public/data/france-zones.json',
      releve: String(fr.source?.fetchedAt || '').slice(0, 10),
    }
    const at = new Date(fr.source?.fetchedAt).toISOString()
    const country = fr.country || { code: 'FR', name: 'France' }
    adminCountries.add(country.code)
    for (const r of fr.regions || []) {
      const code = String(r.code || '')
      if (!code) continue
      const zone = { country: country.code, type: 'region', region: code, code, label: r.nom || code }
      if (r.geometry) zone.geometry = r.geometry
      if (r.contourSource) zone.contourSource = r.contourSource
      if (r.contourBlockage) zone.contourBlockage = r.contourBlockage
      const measures = []
      for (const [theme, unit, value] of [
        ['population', 'habitants', r.population], ['territoire', 'km²', r.superficie_km2],
        ['territoire', 'communes', r.communes], ['territoire', 'départements', r.departements],
      ]) {
        const n = Number(value)
        if (Number.isFinite(n) && n > 0) measures.push({ role: theme === 'population' ? 'hubu' : 'libu', theme, unit, office: theme === 'population' ? 'analyses' : 'source', value: n })
      }
      if (measures.length) out.push({ key: `${country.code}:region:${code}`, countryName: country.name || country.code, zone, measuredAt: at, source, measures })
    }
    for (const d of fr.departements || []) {
      const code = String(d.code || '')
      if (!code) continue
      const zone = { country: country.code, type: 'departement', region: code, code, label: d.nom || code, regionParent: d.codeRegion || null }
      if (d.geometry) zone.geometry = d.geometry
      if (d.contourSource) zone.contourSource = d.contourSource
      if (d.contourBlockage) zone.contourBlockage = d.contourBlockage
      const measures = []
      for (const [theme, unit, value] of [
        ['population', 'habitants', d.population], ['territoire', 'km²', d.superficie_km2], ['territoire', 'communes', d.communes],
      ]) {
        const n = Number(value)
        if (Number.isFinite(n) && n > 0) measures.push({ role: theme === 'population' ? 'hubu' : 'libu', theme, unit, office: theme === 'population' ? 'analyses' : 'source', value: n })
      }
      if (measures.length) out.push({ key: `${country.code}:departement:${code}`, countryName: country.name || country.code, zone, measuredAt: at, source, measures })
    }
  } catch {}
  // 3. Autres pays déjà présents dans les données de la ville (registres et sources sans clé).
  try {
    const cat = JSON.parse(files['/data/starnet-catalog.json'])
    const releve = String(cat.AUDIT_DATE || '').slice(0, 10)
    const at = new Date(releve || Date.now()).toISOString()
    const source = { name: 'Idle City', dataset: 'Catalogue StarNet · registres et sources sans clé', file: 'public/data/starnet-catalog.json', licence: 'interne', releve }
    const byCountry = new Map()
    for (const r of cat.registers || []) {
      if (!r?.country) continue
      if (!byCountry.has(r.country)) byCountry.set(r.country, { name: r.name || r.country, lat: r.lat, lon: r.lon, registers: 0 })
      byCountry.get(r.country).registers++
    }
    for (const [code, info] of byCountry) {
      if (adminCountries.has(code)) continue
      const zone = { country: code, scope: 'country', code, label: info.name, ...(Number.isFinite(info.lat) ? { lat: info.lat } : {}), ...(Number.isFinite(info.lon) ? { lon: info.lon } : {}) }
      const keyless = (cat.keyless || []).filter(k => k.scope === code).length
      const measures = [{ role: 'libu', theme: 'economie', unit: 'registres', office: 'source', value: info.registers }]
      if (keyless > 0) measures.push({ role: 'libu', theme: 'numerique', unit: 'sources sans clé', office: 'source', value: keyless })
      out.push({ key: `${code}:country`, countryName: info.name, zone, measuredAt: at, source, measures })
    }
  } catch {}
  // 4. Provinces italiennes : lues dans le relevé ISTAT non généralisé (contour complet, codes officiels).
  if (italyZones && italyZonesSource) {
    const country = italyZones.country || { code: 'IT', name: 'Italia' }
    for (const p of italyZones.provinces || []) {
      const code = String(p.code || '')
      if (!code) continue
      const zone = { country: country.code, type: 'province', region: code, code, label: p.nom || code, regionParent: p.codeRegion || null }
      if (p.geometry) zone.geometry = p.geometry
      if (p.contourSource) zone.contourSource = p.contourSource
      if (p.contourBlockage) zone.contourBlockage = p.contourBlockage
      if (p.nuts2) zone.nuts2 = p.nuts2
      if (p.nuts3) zone.nuts3 = p.nuts3
      const measures = []
      for (const [theme, unit, value] of [
        ['population', 'habitants', p.population], ['territoire', 'km²', p.superficie_km2], ['territoire', 'communes', p.communes],
      ]) {
        const n = Number(value)
        if (Number.isFinite(n) && n > 0) measures.push({ role: 'libu', theme, unit, office: 'source', value: n, sourceKind: 'zones' })
      }
      if (measures.length) out.push({ key: `${country.code}:province:${code}`, countryName: country.name || country.code, zone, measuredAt: italyZonesAt, source: italyZonesSource, measures })
    }
  }
  __villeAtlasCatalog = out
  return out
}

function villeAtlasMeasureId(entry, measure) {
  return villeAtlasDeliveryId(measure.office, measure.unit, entry.zone, measure.measuredAt || entry.measuredAt)
}

function villeAtlasFiles(entry) {
  const set = new Set()
  if (entry.source?.file) set.add(entry.source.file)
  for (const src of Object.values(entry.sources || {})) if (src?.file) set.add(src.file)
  return [...set]
}

// Zones et thèmes découverts dont au moins une mesure manque encore en base ou sur disque.
// Ordre de priorité découvert depuis les données, sans liste de pays ni de zones en dur :
// 1. zone à contour relevé qui a déjà une fiche (il ne manque qu'un thème ou une mesure) ;
// 2. zone à contour relevé jamais touchée (le contour complet est prêt à être livré) ;
// 3. zone sans contour relevé qui a déjà une fiche ;
// 4. zone sans contour relevé jamais touchée.
// À rang égal, l'ordre du catalogue décide.
async function villeAtlasPendingZones(db, delivered = null) {
  const set = delivered || new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  const catalog = villeAtlasZoneCatalog()
  const pending = []
  catalog.forEach((entry, index) => {
    const missing = entry.measures.filter(m => !set.has(villeAtlasMeasureId(entry, m)))
    if (missing.length) pending.push({ ...entry, missing, _index: index })
  })
  const rank = z => {
    const contour = Boolean(z.zone?.geometry && z.zone?.contourSource)
    const touched = z.missing.length < z.measures.length
    if (contour) return touched ? 0 : 1
    return touched ? 2 : 3
  }
  return pending.sort((a, b) => rank(a) - rank(b) || a._index - b._index).map(({ _index, ...z }) => z)
}

function villeAtlasNormText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

// Retrouve une zone nommée par son libellé, son code officiel (avec le type de zone) ou le pays.
function villeAtlasMatchZone(text, catalog) {
  const norm = villeAtlasNormText(text)
  const padded = ` ${norm} `
  const tokens = norm.split(' ').filter(Boolean)
  const found = []
  const add = (entry, why) => { if (!found.some(x => x.entry.key === entry.key)) found.push({ entry, why }) }
  for (const entry of catalog) {
    const z = entry.zone || {}
    const label = villeAtlasNormText(z.label)
    if (label && label.length >= 3 && padded.includes(` ${label} `)) { add(entry, 'libellé'); continue }
    if (label && !label.includes(' ') && label.length >= 5) {
      const stem = label.slice(0, 5)
      if (tokens.some(tok => tok.length >= 5 && tok.startsWith(stem) && Math.abs(tok.length - label.length) <= 2)) { add(entry, 'libellé'); continue }
    }
    if (z.scope === 'country' && entry.countryName) {
      const country = villeAtlasNormText(entry.countryName)
      if (country && padded.includes(` ${country} `)) { add(entry, 'pays'); continue }
    }
    const code = String(z.code || z.region || '')
    if (code && (z.type === 'region' || z.type === 'departement' || z.type === 'province')) {
      const word = z.type === 'departement' ? '(?:departement|departements|dept|dpt)' : z.type === 'province' ? '(?:province|provincia)' : 'region'
      const clean = code.replace(/[^a-zA-Z0-9]/g, '')
      const re = new RegExp(`\\b${word}\\s*(?:n\\s*°?\\s*|n°\\s*|numero\\s*)?0*${clean}\\b`, 'i')
      if (re.test(norm)) { add(entry, 'code'); continue }
      const labelRe = villeAtlasNormText(z.label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const reName = new RegExp(`\\b0*${clean}\\s+${labelRe}\\b`, 'i')
      if (reName.test(norm)) add(entry, 'code')
    }
  }
  return found
}

// Choisit la zone réelle à mesurer pour un ordre : une zone nommée et encore incomplète est
// mesurée ; une zone déjà livrée est signalée et la ville mesure la suivante, ou demande laquelle.
async function villeAtlasResolveOrderZone(db, text) {
  const catalog = villeAtlasZoneCatalog()
  const delivered = new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  const pending = await villeAtlasPendingZones(db, delivered)
  const matches = villeAtlasMatchZone(text, catalog)
  let matched = null, ambiguous = []
  if (matches.length === 1) matched = matches[0].entry
  else if (matches.length > 1) {
    const pendingMatches = matches.map(x => x.entry).filter(e => pending.some(p => p.key === e.key))
    if (pendingMatches.length === 1) matched = pendingMatches[0]
    else ambiguous = matches.map(x => x.entry)
  }
  if (!matched && !ambiguous.length) {
    const padded = ` ${villeAtlasNormText(text)} `
    const place = catalog.find(e => e.countryName && padded.includes(` ${villeAtlasNormText(e.countryName)} `))
    if (place) {
      const nextInCountry = pending.find(p => p.zone.country === place.zone.country)
      if (nextInCountry) matched = nextInCountry
    }
  }
  if (ambiguous.length) {
    return {
      matched: null, ambiguous: ambiguous.map(e => ({ key: e.key, label: e.zone.label, code: e.zone.code || e.zone.region, country: e.zone.country })),
      target: null, pendingCount: pending.length, zonesCount: catalog.length,
      note: `Plusieurs zones correspondent dans l'ordre : ${ambiguous.map(e => `${e.zone.label} (${e.zone.country})`).join(', ')}. Précisez laquelle.`,
    }
  }
  if (!matched) return { matched: null, ambiguous: [], target: pending[0] || null, pendingCount: pending.length, zonesCount: catalog.length, note: '' }
  const isPending = pending.some(p => p.key === matched.key)
  if (isPending) return { matched: matched.key, ambiguous: [], target: pending.find(p => p.key === matched.key), pendingCount: pending.length, zonesCount: catalog.length, note: '' }
  const next = pending.find(p => p.key !== matched.key) || null
  const code = matched.zone.code || matched.zone.region
  const zoneId = `${matched.zone.label}${code ? ` (${code}, ${matched.zone.country})` : ` (${matched.zone.country})`}`
  const note = next
    ? `Zone demandée déjà livrée : ${zoneId}. La ville mesure la zone suivante non livrée : ${next.zone.label} (${next.zone.country}).`
    : `Zone demandée déjà livrée : ${zoneId}. Toutes les zones et tous les thèmes découverts sont déjà livrés.`
  return { matched: matched.key, ambiguous: [], target: next, pendingCount: pending.length, zonesCount: catalog.length, note }
}

function villeAtlasRoleHasMeasures(zoneKey, role) {
  const entry = villeAtlasZoneCatalog().find(z => z.key === zoneKey)
  return Boolean(entry && entry.measures.some(m => m.role === role))
}

async function villeAtlasRoleDeliveries(db, env, { tacheId, tacheTitre = '', role, texte = '', region = null, zoneKey = null, onlyMissing = false, strictZone = false }) {
  const out = []
  const delivered = new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  const write = async (opts, office) => {
    const id = villeAtlasDeliveryId(office, opts.unit, opts.zone, opts.measuredAt)
    if (onlyMissing && delivered.has(id)) return null
    const r = await villeAtlasWriteDelivery(db, { ...opts, agentId: role, tache: tacheId, tacheTitre })
    delivered.add(r.id)
    out.push(r)
    return r
  }
  if (role === 'libu_hr') {
    const n = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
    await write({
      theme: 'ville', zone: { country: 'IT', scope: 'ville', label: 'Idle City' }, value: n, unit: 'agents',
      measuredAt: new Date().toISOString(), bureau: 'mairie',
      source: { name: 'Idle City', dataset: 'ville_personnages (city.sqlite)', licence: 'interne' },
    }, 'mairie')
    return out
  }
  if (role === 'gongbu') {
    const n = Number((await sql(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'").first())?.n || 0)
    await write({
      theme: 'ville', zone: { country: 'IT', scope: 'ville', label: 'Idle City' }, value: n, unit: 'robots',
      measuredAt: new Date().toISOString(), bureau: 'bases',
      source: { name: 'Idle City', dataset: 'ville_edict_robots (city.sqlite)', licence: 'interne' },
    }, 'bases')
    return out
  }
  const catalog = villeAtlasZoneCatalog()
  let entry = zoneKey ? catalog.find(z => z.key === zoneKey) : null
  if (!entry && region) entry = catalog.find(z => z.zone.region === region)
  if (!entry && !strictZone) entry = (await villeAtlasPendingZones(db, delivered))[0] || null
  if (!entry) return out
  const measures = entry.measures.filter(m => m.role === role)
  const code = entry.zone.region || entry.zone.code || ''
  let istat = null, coverage = null
  if (role === 'hubu' && measures.some(m => m.measure === 'it-health')) istat = await villeIstat(code)
  if (role === 'bingbu' && measures.some(m => m.measure === 'it-coverage')) {
    const raw = JSON.parse(files['/data/it-health.json'])
    coverage = pharmacyCoverage(raw).regions[code]
    if (!coverage || !Number.isFinite(coverage.value)) throw Error('recalcul indépendant indisponible pour la zone ' + code)
    const rows = raw.filter(([k, r, c]) => r === code && (k === 0 || k === 1) && /^\d{6}$/.test(c))
    const withPharmacy = new Set(rows.filter(x => x[0] === 0).map(x => x[2])).size
    if (withPharmacy + coverage.value !== coverage.groups) throw Error('recalcul indépendant incohérent')
  }
  for (const m of measures) {
    let value
    if (m.measure === 'it-health') value = istat?.proof?.[m.field]
    else if (m.measure === 'it-coverage') value = coverage?.value
    else value = Number(m.value)
    if (!Number.isFinite(value)) throw Error(`valeur absente pour ${entry.zone.label} · ${m.unit}`)
    const source = m.sourceKind && entry.sources?.[m.sourceKind] ? entry.sources[m.sourceKind] : entry.source
    const bureau = m.office === 'analyses' ? 'analyses' : m.office === 'bases' ? 'bases' : m.office === 'mairie' ? 'mairie' : 'source'
    await write({ theme: m.theme, zone: entry.zone, value, unit: m.unit, measuredAt: m.measuredAt || entry.measuredAt, source, bureau }, m.office)
  }
  return out
}

// Un ordre « produire les données de la ville pour ATLAS » couvre toujours les quatre bureaux qui mesurent.
function villeEdictDeliveryItems(texte) {
  const t = String(texte || '')
  if (!/\batlas\b/i.test(t) || !/\b(produi\w*|donn[ée]es?|livr\w*|aliment\w*|ville)\b/i.test(t)) return []
  const items = [
    { role: 'hubu', action: 'lecture', titre: 'Mesures de la ville pour ATLAS', consigne: 'Lire les données réelles ISTAT et écrire les livraisons ATLAS (pharmacies, parapharmacies, communes) dans data/atlas/idle-it.', nom: '', directive: '', bureau: 'analyses', parent: '', fonction: '' },
    { role: 'bingbu', action: 'lecture', titre: 'Contrôle indépendant pour ATLAS', consigne: 'Recalculer indépendamment les données ISTAT et livrer le contrôle à ATLAS dans data/atlas/idle-it.', nom: '', directive: '', bureau: 'bases', parent: '', fonction: '' },
    { role: 'libu', action: 'lecture', titre: 'Relevé des zones et thèmes pour ATLAS', consigne: 'Lire les couches et catalogues réels des zones découvertes dans les sources datées et livrer les mesures à ATLAS dans data/atlas/idle-it.', nom: '', directive: '', bureau: 'source', parent: '', fonction: '' },
    { role: 'libu_hr', action: 'lecture', titre: 'Effectifs de la ville pour ATLAS', consigne: 'Mesurer les effectifs réels de la ville et les livrer à ATLAS.', nom: '', directive: '', bureau: 'mairie', parent: '', fonction: '' },
    { role: 'gongbu', action: 'lecture', titre: 'Robots de la ville pour ATLAS', consigne: 'Mesurer les robots réels de la ville et les livrer à ATLAS.', nom: '', directive: '', bureau: 'bases', parent: '', fonction: '' },
  ]
  return items
}

async function villeAtlasReadDeliveries() {
  const fs = await villeFs()
  const path = await import('node:path')
  const dir = await villeAtlasDir()
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    try {
      const item = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      if (item?.schema === ATLAS_DELIVERY_SCHEMA) out.push({ ...item, fichier: path.join('data/atlas/idle-it', name) })
    } catch {}
  }
  return out
}
