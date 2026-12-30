// Idle City · livraisons ATLAS — un seul format, dans data/atlas/idle-it (volume : /data/atlas/idle-it).
// Seuls des chiffres réellement mesurés par les bureaux partent ; aucun repli inventé.
const ATLAS_DELIVERY_SCHEMA = 'atlas-delivery/1'
// Les rôles qui mesurent une source réelle sont déduits du catalogue des mesures :
// aucune liste de rôles n'est écrite en dur. Un agent créé par le RH avec un rôle de
// mesure réel (roleMesure) peut donc livrer comme les agents historiques.
function villeAtlasDeliveryRoles() {
  const roles = []
  try {
    for (const entry of villeAtlasZoneCatalog()) {
      for (const m of entry.measures || []) {
        const role = String(m.role || '').trim()
        if (role && !roles.includes(role)) roles.push(role)
      }
    }
  } catch {}
  return roles
}

// Un compteur interne n'est pas une mesure : exécutions, effectifs, robots, tâches,
// zones au catalogue, décisions autonomes. Aucune livraison de ce type n'est acceptée.
const ATLAS_COMPTEUR_UNITE_RE = /^(?:executions?(?: autonomes?)?|agents?|robots?(?: actifs?)?|taches?|zones au catalogue|mesures de la zone|decisions autonomes|agents? (?:it|du bureau)|robots? (?:it|actifs?)|nombre (?:d.agents|de robots|de taches|de zones))(?:$| [·:-])/
const ATLAS_COMPTEUR_ID_RE = /^idle-[^-]+-(?:executions|agents|robots|taches|mesures-de-la-zone|robots-actifs|zones-au-catalogue|decisions-autonomes|agents-it|robots-it)(?:-|$)/

function villeAtlasTexteNorm(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function villeAtlasEstCompteurInterne({ id = '', unit = '', unite = '' } = {}) {
  const u = villeAtlasTexteNorm(unit || unite)
  if (u && ATLAS_COMPTEUR_UNITE_RE.test(u)) return { compteur: true, raison: 'unité compteur interne : ' + (unit || unite) }
  if (id && ATLAS_COMPTEUR_ID_RE.test(String(id))) return { compteur: true, raison: 'identifiant compteur interne : ' + id }
  return { compteur: false, raison: null }
}

function villeAtlasProvenanceOk(source) {
  if (!source || typeof source !== 'object') return false
  return Boolean(String(source.file || '').trim() || String(source.url || '').trim() || String(source.dataset || '').trim())
}

async function villeAtlasDir() {
  const path = await import('node:path')
  const env = globalThis.process?.env || {}
  if (env.IDLE_ATLAS_DIR) return env.IDLE_ATLAS_DIR
  if (env.ATLAS_DATA_ROOT) return path.join(env.ATLAS_DATA_ROOT, 'atlas', 'idle-it')
  return path.join(await villeRoot(), 'data', 'atlas', 'idle-it')
}

const __villeAtlasSlugCache = new Map()
function villeAtlasSlug(value) {
  const key = String(value || '')
  const memo = __villeAtlasSlugCache.get(key)
  if (memo) return memo
  const slug = key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'mesure'
  if (__villeAtlasSlugCache.size > 4000) __villeAtlasSlugCache.clear()
  __villeAtlasSlugCache.set(key, slug)
  return slug
}

const __villeAtlasDayCache = new Map()
function villeAtlasDay(iso) {
  const key = String(iso ?? '')
  const memo = __villeAtlasDayCache.get(key)
  if (memo) return memo
  const date = new Date(iso)
  const day = (Number.isFinite(date.getTime()) ? date : new Date()).toISOString().slice(0, 10).replaceAll('-', '')
  if (__villeAtlasDayCache.size > 2000) __villeAtlasDayCache.clear()
  __villeAtlasDayCache.set(key, day)
  return day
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

// Compte des points mémorisé par objet géométrie : le catalogue réutilise les mêmes
// contours pour toutes les livraisons d'une zone, sans recopier leurs coordonnées.
const __villeAtlasGeomPoints = new WeakMap()
function villeAtlasGeometryPoints(geometry) {
  if (!geometry || geometry.type !== 'MultiPolygon' || !Array.isArray(geometry.coordinates)) return 0
  const memo = __villeAtlasGeomPoints.get(geometry)
  if (memo !== undefined) return memo
  let n = 0
  for (const polygon of geometry.coordinates) for (const ring of polygon) if (Array.isArray(ring)) n += ring.length
  __villeAtlasGeomPoints.set(geometry, n)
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

// URL réelle d'une source : l'URL déjà portée par la livraison, sinon le fichier de
// source servi par la ville (/data/...), sinon l'API interne qui expose la table citée.
function villeAtlasSourceUrl(source) {
  if (!source) return ''
  if (source.url) return String(source.url)
  const file = String(source.file || '')
  if (file.startsWith('public/data/')) return '/data/' + file.slice('public/data/'.length)
  return ''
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

async function villeAtlasWriteDelivery(db, { theme, zone, value, unit, measuredAt, source, bureau, agentId, tache = null, tacheTitre = '', tacheAgent = null, extra = {}, slim = false, contenu = null, force = false }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('valeur non numérique : aucune livraison inventée')
  if (!theme || !unit || !measuredAt || !source?.name || !agentId) throw Error('livraison incomplète')
  if (!zone || (!zone.country && !zone.lat && !zone.lon && !zone.geometry)) throw Error('zone absente')
  // Garde du lot 1 : une livraison doit porter un fait neuf vérifiable avec sa provenance.
  const compteur = villeAtlasEstCompteurInterne({ unit })
  if (compteur.compteur) throw Error('livraison refusée : compteur interne (' + compteur.raison + ')')
  if (!villeAtlasProvenanceOk(source) || !source.file && !source.url && !source.dataset) throw Error('livraison refusée : provenance absente (source, URL ou fichier)')
  // Une livraison de travail des bureaux porte une zone réelle allégée (sans contour complet) :
  // la mesure de source garde, elle, le contrôle strict de géométrie.
  if (!slim) villeAtlasCheckZoneGeometry(zone)
  const storedZone = villeAtlasSlimZone(zone)
  const recordZone = slim ? storedZone : zone
  const org = villeOrg()
  const agent = await getPersonnage(db, agentId)
  if (!agent) throw Error('agent inconnu : ' + agentId)
  const b = org.bureaux.find(x => x.id === (bureau || agent.office)) || org.bureaux.find(x => x.id === agent.office)
  const now = new Date().toISOString()
  const id = villeAtlasDeliveryId(agent.office, unit, zone, measuredAt)
  const compteurId = villeAtlasEstCompteurInterne({ id, unit })
  if (compteurId.compteur) throw Error('livraison refusée : compteur interne (' + compteurId.raison + ')')
  // Anti-doublon : même zone + même source + même mesure + même jour = pas de nouvelle livraison.
  const day = villeAtlasDay(measuredAt)
  const zoneKey = villeAtlasZoneKey(zone)
  const sourceKey = villeAtlasSourceKey(source)
  const unitNorm = villeAtlasTexteNorm(unit)
  const dayStart = day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8)
  const dayNext = new Date(Date.parse(dayStart + 'T00:00:00.000Z') + 24 * 3600 * 1000).toISOString().slice(0, 10)
  const doublonCols = 'id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at,contenu'
  let doublon = force ? null : (await sql(db, 'SELECT ' + doublonCols + ' FROM ville_livraisons WHERE id=?', id).first()) || null
  if (!doublon && !force) {
    const sameUnit = (await sql(db, 'SELECT ' + doublonCols + ' FROM ville_livraisons WHERE mesure_le>=? AND mesure_le<? AND unite=?', dayStart, dayNext, unit).all()).results
    for (const row of sameUnit) {
      if (villeAtlasDay(row.mesure_le) !== day || villeAtlasTexteNorm(row.unite) !== unitNorm) continue
      let rz = {}, rs = {}
      try { rz = JSON.parse(row.zone || '{}') } catch { continue }
      try { rs = JSON.parse(row.source || '{}') } catch { continue }
      if (villeAtlasZoneKey(rz) === zoneKey && villeAtlasSourceKey(rs) === sourceKey) { doublon = row; break }
    }
  }
  if (doublon) {
    let dz = {}, ds = {}, dContenu = null
    try { dz = JSON.parse(doublon.zone || '{}') } catch {}
    try { ds = JSON.parse(doublon.source || '{}') } catch {}
    try { dContenu = doublon.contenu ? JSON.parse(doublon.contenu) : null } catch {}
    let dAgent = agent
    if (doublon.agent !== agent.id) dAgent = (await getPersonnage(db, doublon.agent).catch(() => null)) || { id: doublon.agent, name: doublon.agent, role: '', office: doublon.bureau }
    const dBureau = org.bureaux.find(x => x.id === doublon.bureau) || null
    let dTask = null
    if (doublon.tache != null || doublon.tache_agent != null) {
      let dTitre = ''
      if (doublon.tache != null) { try { dTitre = (await sql(db, 'SELECT titre FROM ville_edict_taches WHERE id=?', doublon.tache).first())?.titre || '' } catch {} }
      dTask = { ...(doublon.tache != null ? { id: Number(doublon.tache), titre: dTitre } : doublon.tache_agent != null ? { id: Number(doublon.tache_agent) } : {}), ...(doublon.tache_agent != null ? { agentTask: Number(doublon.tache_agent) } : {}) }
    }
    const existingRecord = {
      schema: ATLAS_DELIVERY_SCHEMA, id: doublon.id, theme: doublon.theme, zone: dz, value: doublon.valeur, unit: doublon.unite,
      measuredAt: doublon.mesure_le, writtenAt: new Date(Number(doublon.at)).toISOString(), source: ds,
      bureau: { id: doublon.bureau || dAgent.office, label: dBureau?.label || doublon.bureau || dAgent.office },
      agent: { id: dAgent.id, name: dAgent.name, role: dAgent.role || '' }, task: dTask,
      ...(doublon.tache_agent != null ? { tacheAgent: Number(doublon.tache_agent) } : {}),
      ...(dContenu != null ? { contenu: dContenu } : {}),
    }
    return { id: doublon.id, file: doublon.fichier, record: existingRecord, outbox: null, neuve: false, doublon: true }
  }
  const taskRefId = tache != null ? Number(tache) : (tacheAgent != null ? Number(tacheAgent) : null)
  const record = {
    schema: ATLAS_DELIVERY_SCHEMA, id, theme, zone: recordZone, value, unit, measuredAt, writtenAt: now,
    source: { name: source.name, ...(source.dataset ? { dataset: source.dataset } : {}), ...(villeAtlasSourceUrl(source) ? { url: villeAtlasSourceUrl(source) } : {}), ...(source.file ? { file: source.file } : {}), ...(source.licence ? { licence: source.licence } : {}), ...(source.releve ? { releve: source.releve } : {}), ...(source.cycle ? { cycle: true } : {}) },
    bureau: { id: b?.id || agent.office, label: b?.label || agent.office },
    agent: { id: agent.id, name: agent.name, role: agent.role },
    task: taskRefId != null ? { id: taskRefId, ...(tache != null ? { titre: tacheTitre } : {}), ...(tacheAgent != null ? { agentTask: tacheAgent } : {}) } : null,
    ...(tacheAgent != null ? { tacheAgent } : {}),
    ...(contenu != null ? { contenu } : {}),
    ...extra,
  }
  const path = await import('node:path')
  const file = path.join(await villeAtlasDir(), id + '.json')
  // Un seul export JSON du fichier complet : il sert au fichier de livraison et à l'OUTBOX.
  const contenuFichier = JSON.stringify(record)
  await villeWriteJson(file, contenuFichier)
  const storedContenu = contenu != null ? contenu : { agent: record.agent, bureau: record.bureau.id, bureau_label: record.bureau.label, zone: storedZone, source: record.source, task: record.task, valeur: value, unite: unit }
  await sql(db, `INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at,contenu)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET theme=excluded.theme,zone=excluded.zone,
    valeur=excluded.valeur,unite=excluded.unite,mesure_le=excluded.mesure_le,source=excluded.source,
    bureau=excluded.bureau,agent=excluded.agent,tache=excluded.tache,tache_agent=excluded.tache_agent,fichier=excluded.fichier,at=excluded.at,contenu=excluded.contenu`,
    id, theme, JSON.stringify(storedZone), value, unit, measuredAt, JSON.stringify(record.source),
    record.bureau.id, agent.id, tache, tacheAgent, file, Date.now(), JSON.stringify(storedContenu)).run()
  const outbox = await villeOutboxDeposer(db, {
    bureau: record.bureau.id, nom: id + '.json', contenu: contenuFichier, type: 'application/json', lien: file,
    agent: agent.id, agentNom: agent.name, tache, zone: storedZone,
    mesure: { theme, valeur: value, unite: unit, mesure_le: measuredAt }, source: record.source, livraisonId: id,
  })
  const root = await villeRoot()
  return { id, file: file.startsWith(root) ? file.slice(root.length).replace(/^\/+/, '') : file, record, outbox, neuve: true, doublon: false }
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
// Contrôles déjà conformes par base : les livraisons sont immuables, inutile de
// relire et déplier leur géométrie à chaque cycle (filtre anti-doublon de contrôle).
const __villeAtlasChecked = new WeakMap()
function villeAtlasCheckedSets(db) {
  let set = __villeAtlasChecked.get(db)
  if (!set) { set = { migrate: new Set(), regen: new Set() }; __villeAtlasChecked.set(db, set) }
  return set
}

async function villeAtlasMigrateTypedIds(db) {
  const fs = await villeFs()
  const path = await import('node:path')
  const dir = await villeAtlasDir()
  if (!fs.existsSync(dir)) return { renamed: 0, backup: null, skipped: [] }
  const checked = villeAtlasCheckedSets(db).migrate
  const idRows = (await sql(db, 'SELECT id FROM ville_livraisons').all()).results
  const known = new Set(idRows.map(r => r.id))
  const rows = []
  for (const r of idRows) {
    if (checked.has(r.id)) continue
    const row = await sql(db, 'SELECT id, zone, unite, mesure_le, agent, source FROM ville_livraisons WHERE id=?', r.id).first()
    if (row) rows.push(row)
  }
  const officeById = new Map((await getPersonnages(db).catch(() => [])).map(p => [p.id, p.office]))
  const plan = []
  // Premier filtre sans lire les fichiers : seules les zones dont le type entre dans
  // l'identifiant (tout sauf le type historique region et les zones sans type, déjà conformes)
  // sont examinées ; l'identifiant attendu se calcule depuis la ligne légère de la base.
  // Seules les fiches réellement antérieures à la règle typée sont ouvertes.
  for (const row of rows) {
    if (checked.has(row.id)) continue
    if (villeAtlasEstCompteurInterne({ id: row.id, unite: row.unite }).compteur) { checked.add(row.id); continue }
    let isCycle = false
    try { isCycle = Boolean(JSON.parse(row.source || '{}').cycle) } catch {}
    if (isCycle) { checked.add(row.id); continue }
    let z = null
    try { z = JSON.parse(row.zone || '{}') } catch { continue }
    const kind = villeAtlasZoneKind(z)
    if (!kind || kind === 'region' || !z?.country || !row.unite || !row.mesure_le || !row.agent) { checked.add(row.id); continue }
    const office = officeById.get(row.agent)
    if (!office) continue
    if (villeAtlasDeliveryId(office, row.unite, z, row.mesure_le) === row.id) { checked.add(row.id); continue }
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
  const checked = villeAtlasCheckedSets(db).regen
  const idRows = (await sql(db, 'SELECT id FROM ville_livraisons').all()).results
  const rows = []
  for (const r of idRows) {
    if (checked.has(r.id)) continue
    const row = await sql(db, 'SELECT id, zone, source FROM ville_livraisons WHERE id=?', r.id).first()
    if (row) rows.push(row)
  }
  const legacy = new Map()
  for (const row of rows) {
    // Les livraisons de travail des bureaux portent volontairement une zone allégée :
    // elles ne sont pas des anciennes fiches à régénérer avec leur contour complet.
    let isCycle = false
    try { isCycle = Boolean(JSON.parse(row.source || '{}').cycle) } catch {}
    if (isCycle) { checked.add(row.id); continue }
    let z = {}
    try { z = JSON.parse(row.zone || '{}') } catch {}
    const zone = villeAtlasZoneWithContour(catalog, z)
    if (!zone) { checked.add(row.id); continue }
    const complete = z.type === zone.type && String(z.code) === String(zone.code) &&
      z.contourSource?.dataset === zone.contourSource.dataset && z.contourSource?.points === zone.contourSource.points &&
      Number(z.geometryPoints) >= zone.contourSource.points
    if (complete) { checked.add(row.id); continue }
    legacy.set(row.id, zone)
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
        tache: d.task?.id ?? null, tacheTitre: d.task?.titre || '', force: true,
      })
      checked.add(id)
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
      const fields = admin ? { population: admin.population, superficie_km2: admin.superficie_km2, communes: admin.communes, provinces: admin.provinces } : {}
      out.push({ key: `IT:region:${code}`, countryName: 'Italia', zone, measuredAt: at, source: baseSource, sources: { hubu: hubuSource, bingbu: bingbuSource, ...(italyZonesSource ? { zones: italyZonesSource } : {}) }, measures, _fields: fields, _fieldsAt: italyZonesAt })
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
      if (measures.length) out.push({ key: `${country.code}:region:${code}`, countryName: country.name || country.code, zone, measuredAt: at, source, measures, _fields: { population: r.population, superficie_km2: r.superficie_km2, communes: r.communes, departements: r.departements }, _fieldsAt: at })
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
      if (measures.length) out.push({ key: `${country.code}:departement:${code}`, countryName: country.name || country.code, zone, measuredAt: at, source, measures, _fields: { population: d.population, superficie_km2: d.superficie_km2, communes: d.communes }, _fieldsAt: at })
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
      // Schéma du registre du pays : champs réellement décrits, mode d'accès et clé requise.
      const regs = (cat.registers || []).filter(r => r.country === code)
      const champs = new Set(regs.flatMap(r => Array.isArray(r.fields) ? r.fields : []))
      if (champs.size > 0) measures.push({ role: 'libu', theme: 'entreprises', unit: 'champs de registre', office: 'source', value: champs.size })
      for (const access of [...new Set(regs.map(r => r.access).filter(Boolean))]) {
        const n = regs.filter(r => r.access === access).length
        if (n > 0) measures.push({ role: 'libu', theme: 'entreprises', unit: 'registres ' + access, office: 'source', value: n })
      }
      const withKey = regs.filter(r => r.key).length
      if (withKey > 0) measures.push({ role: 'libu', theme: 'entreprises', unit: 'registres avec clé', office: 'source', value: withKey })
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
      // Code historique de la province (préfixe des codes commune) quand le relevé le donne.
      if (p.codeProvince) zone.codeProvince = String(p.codeProvince)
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
      if (measures.length) out.push({ key: `${country.code}:province:${code}`, countryName: country.name || country.code, zone, measuredAt: italyZonesAt, source: italyZonesSource, measures, _fields: { population: p.population, superficie_km2: p.superficie_km2, communes: p.communes }, _fieldsAt: italyZonesAt })
    }
  }
  // 5. Mesures découvertes dans les schémas des sources déjà branchées.
  try { villeAtlasDiscoverSchemaMeasures(out) } catch {}
  // 6. Ratios recalculés depuis deux champs réels de la même zone.
  try { villeAtlasDiscoverDerivedMeasures(out) } catch {}
  __villeAtlasCatalog = out
  return out
}

// Ajoute une mesure à une entrée du catalogue si son identifiant de livraison n'existe pas déjà.
function villeAtlasAddMeasure(entry, measure) {
  if (!entry || !measure || !measure.unit) return false
  const value = Number(measure.value)
  if (!Number.isFinite(value)) return false
  const m = { ...measure, value }
  if (entry.measures.some(x => villeAtlasMeasureId(entry, x) === villeAtlasMeasureId(entry, m))) return false
  entry.measures.push(m)
  return true
}

// Découverte dynamique de nouveaux champs de travail depuis les schémas des sources :
// - la table de santé (lignes [type, région, commune]) agrégée au niveau administratif plus
//   fin dont le code est le préfixe du code commune (province, etc.) et par type de service ;
// - les compteurs numériques du relevé (report.results) : thème = clé de section du relevé,
//   indicateur = clé du champ, attribués au pays dont les régions portent les noms du relevé.
// Aucune liste de zones, de pays ni de thèmes n'est écrite ici : tout vient des fichiers.
function villeAtlasDiscoverSchemaMeasures(out) {
  let release, raw
  try { release = JSON.parse(files['/data/it-release.json']); raw = JSON.parse(files['/data/it-health.json']) } catch { return }
  const releaseAt = release?.report?.at && Number.isFinite(Date.parse(release.report.at)) ? new Date(release.report.at).toISOString() : null
  if (!releaseAt || !Array.isArray(raw)) return
  const releve = releaseAt.slice(0, 10)
  const rows = raw.filter(r => Array.isArray(r) && r.length >= 3 && Number.isInteger(r[0]) && /^\d{2}$/.test(r[1]) && /^\d{6}$/.test(r[2]))
  const names = new Set((release.rows || []).map(r => villeAtlasNormText(r.name)).filter(Boolean))
  // Pays du relevé : ceux dont les régions du catalogue portent les libellés du relevé.
  const hits = new Map()
  for (const e of out) if (e.zone?.type === 'region' && names.has(villeAtlasNormText(e.zone.label))) hits.set(e.zone.country, (hits.get(e.zone.country) || 0) + 1)
  const countries = new Set([...hits].filter(([, n]) => n >= Math.max(1, names.size / 2)).map(([c]) => c))
  if (!countries.size) return
  // Libellés des valeurs de la colonne `type` de la table de santé (déjà utilisés par la ville).
  const unitByKind = { 0: 'pharmacies', 1: 'parapharmacies' }
  const kinds = [...new Set(rows.map(r => r[0]))].sort((a, b) => a - b)
  const healthSource = role => ({
    name: 'Idle City', dataset: role === 'bingbu' ? 'Ministero della Salute · ISTAT (recalcul indépendant)' : 'Ministero della Salute · ISTAT',
    file: 'public/data/it-health.json', licence: 'IODL 2.0', releve,
  })
  const sante = (role, unit, value) => ({ role, theme: 'sante', unit, office: role === 'bingbu' ? 'bases' : 'analyses', value, measuredAt: releaseAt, sourceKind: role })
  // 5a. Zones du relevé au niveau région : communes servies et non servies, par type.
  const regionRows = new Map()
  for (const r of rows) { if (!regionRows.has(r[1])) regionRows.set(r[1], []); regionRows.get(r[1]).push(r) }
  for (const e of out) {
    if (e.zone?.type !== 'region' || !countries.has(e.zone.country)) continue
    const code = String(e.zone.code ?? e.zone.region ?? '')
    const list = regionRows.get(code) || []
    const towns = new Set(list.map(r => r[2])).size
    if (!towns) continue
    e.sources = { ...(e.sources || {}), health: healthSource('bingbu') }
    for (const k of kinds) {
      const label = unitByKind[k] || `type ${k}`
      const sing = label.replace(/s$/, '')
      const withKind = new Set(list.filter(r => r[0] === k).map(r => r[2])).size
      const mk = role => role === 'bingbu' ? { ...sante(role, `communes sans ${sing}`, towns - withKind), sourceKind: 'health' } : sante(role, `communes avec ${sing}`, withKind)
      villeAtlasAddMeasure(e, mk('hubu'))
      villeAtlasAddMeasure(e, mk('bingbu'))
    }
  }
  // 5b. Zones administratives plus fines : code de la zone = préfixe du code commune.
  for (const e of out) {
    if (!countries.has(e.zone?.country) || e.zone?.type === 'region' || e.zone?.scope === 'country') continue
    const code = String(e.zone.codeProvince || e.zone.code || '')
    if (!code) continue
    const list = rows.filter(r => r[2].startsWith(code) && (!e.zone.regionParent || r[1] === String(e.zone.regionParent)))
    if (!list.length) continue
    const towns = new Set(list.map(r => r[2])).size
    e.sources = { ...(e.sources || {}), hubu: healthSource('hubu'), bingbu: healthSource('bingbu') }
    for (const k of kinds) {
      const label = unitByKind[k] || `type ${k}`
      const sing = label.replace(/s$/, '')
      const count = list.filter(r => r[0] === k).length
      const withKind = new Set(list.filter(r => r[0] === k).map(r => r[2])).size
      villeAtlasAddMeasure(e, sante('hubu', label, count))
      villeAtlasAddMeasure(e, sante('hubu', `communes avec ${sing}`, withKind))
      villeAtlasAddMeasure(e, sante('bingbu', `communes sans ${sing}`, towns - withKind))
    }
  }
  // 5b bis. Recoupement santé × population : habitants et communes par pharmacie, recalculés
  // depuis la population réelle de la zone et les lignes réelles de la table de santé.
  const pharmacyKind = Number(Object.keys(unitByKind).find(k => unitByKind[k] === 'pharmacies'))
  if (Number.isFinite(pharmacyKind)) {
    for (const e of out) {
      if (!countries.has(e.zone?.country)) continue
      const type = e.zone?.type
      let list
      if (type === 'region') list = rows.filter(r => r[1] === String(e.zone.code ?? e.zone.region ?? ''))
      else if (type === 'province') {
        const code = String(e.zone.codeProvince || e.zone.code || '')
        if (!code) continue
        list = rows.filter(r => r[2].startsWith(code) && (!e.zone.regionParent || r[1] === String(e.zone.regionParent)))
      } else continue
      const pharmacies = list.filter(r => r[0] === pharmacyKind).length
      const population = Number(e._fields?.population), communes = Number(e._fields?.communes)
      if (pharmacies <= 0 || !Number.isFinite(population) || population <= 0) continue
      const fieldsAt = e._fieldsAt || releaseAt
      e.sources = {
        ...(e.sources || {}),
        croise: { name: 'Idle City', dataset: 'Recoupement ISTAT · Ministero della Salute (population, superficie et communes × pharmacies)', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: String(fieldsAt).slice(0, 10) },
      }
      villeAtlasAddMeasure(e, { role: 'libu', theme: 'sante', unit: 'habitants par pharmacie', office: 'source', value: Math.round(population / pharmacies), measuredAt: fieldsAt, sourceKind: 'croise' })
      if (Number.isFinite(communes) && communes > 0) villeAtlasAddMeasure(e, { role: 'libu', theme: 'sante', unit: 'communes par pharmacie', office: 'source', value: Math.round(communes / pharmacies * 10) / 10, measuredAt: fieldsAt, sourceKind: 'croise' })
    }
  }
  // 5c. Compteurs numériques du relevé : thème = section, unité = section + champ.
  const countryCode = [...countries][0]
  const countryEntry = out.find(e => e.zone?.country === countryCode && e.zone?.scope === 'country')
  if (!countryEntry) return
  const relSource = { name: 'Idle City', dataset: 'Relevé ATLAS · it-release.json', file: 'public/data/it-release.json', licence: 'non précisée', releve }
  countryEntry.sources = { ...(countryEntry.sources || {}), release: relSource }
  const leaves = (obj, theme, path) => {
    for (const [k, v] of Object.entries(obj || {})) {
      if (typeof v === 'number' && Number.isFinite(v)) villeAtlasAddMeasure(countryEntry, { role: 'libu', theme, unit: `${theme} · ${[...path, k].join(' · ')}`, office: 'source', value: v, measuredAt: releaseAt, sourceKind: 'release' })
      else if (v && typeof v === 'object' && !Array.isArray(v)) leaves(v, theme, [...path, k])
    }
  }
  for (const [theme, section] of Object.entries(release.report?.results || {})) {
    if (typeof section === 'number' && Number.isFinite(section)) villeAtlasAddMeasure(countryEntry, { role: 'libu', theme, unit: theme, office: 'source', value: section, measuredAt: releaseAt, sourceKind: 'release' })
    else if (section && typeof section === 'object' && !Array.isArray(section)) leaves(section, theme, [])
  }
  // 5d. Recoupement des lots du relevé (report.joined) : pour chaque couche mesurée par le
  // relevé, objets rattachés (lus moins hors limites) et objets hors limites ; puis les
  // entrées restées en attente (report.pending). Les couches sont reconnues par les unités
  // déjà déclarées pour les observed_layers, sans liste de zones ni de pays.
  const layerMeta = new Map(ATLAS_TERRITOIRE_UNITS.map(x => [x.key, x]))
  const layerSums = new Map()
  for (const [key, arr] of Object.entries(release.report?.joined || {})) {
    if (!Array.isArray(arr) || arr.length < 2 || !arr.slice(0, 2).every(v => typeof v === 'number' && Number.isFinite(v))) continue
    const layer = String(key).split('-')[0]
    if (!layerMeta.has(layer)) continue
    const cur = layerSums.get(layer) || { read: 0, lost: 0 }
    cur.read += arr[0]; cur.lost += arr[1]
    layerSums.set(layer, cur)
  }
  for (const [layer, sum] of layerSums) {
    const meta = layerMeta.get(layer)
    for (const [unit, value] of [[`rattachés · ${meta.unit}`, sum.read - sum.lost], [`hors limites · ${meta.unit}`, sum.lost]]) {
      if (!Number.isFinite(value)) continue
      villeAtlasAddMeasure(countryEntry, { role: 'libu', theme: meta.theme, unit, office: 'source', value, measuredAt: releaseAt, sourceKind: 'release' })
    }
  }
  const pendingByLayer = new Map()
  for (const item of release.report?.pending || []) {
    const layer = Array.isArray(item) ? String(item[1] || '') : ''
    if (!layerMeta.has(layer)) continue
    pendingByLayer.set(layer, (pendingByLayer.get(layer) || 0) + 1)
  }
  for (const [layer, n] of pendingByLayer) {
    villeAtlasAddMeasure(countryEntry, { role: 'libu', theme: layerMeta.get(layer).theme, unit: `en attente · ${layerMeta.get(layer).unit}`, office: 'source', value: n, measuredAt: releaseAt, sourceKind: 'release' })
  }
}

// Ratios recalculés depuis deux champs numériques réels de la même zone (population,
// superficie, communes…), sans libellé de zone ni de pays écrit ici. La valeur est recalculée
// à chaque lecture ; un nouveau relevé daté produit une nouvelle livraison, pas un doublon.
const ATLAS_DERIVED_RATIOS = [
  { a: 'population', b: 'superficie_km2', theme: 'population', unit: 'habitants par km²', digits: 1 },
  { a: 'population', b: 'communes', theme: 'population', unit: 'habitants par commune', digits: 0 },
  { a: 'superficie_km2', b: 'communes', theme: 'territoire', unit: 'km² par commune', digits: 2 },
]
function villeAtlasDiscoverDerivedMeasures(out) {
  for (const entry of out) {
    const f = entry._fields
    if (!entry.zone || !f) continue
    for (const rule of ATLAS_DERIVED_RATIOS) {
      const a = Number(f[rule.a]), b = Number(f[rule.b])
      if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) continue
      const factor = 10 ** rule.digits
      const value = Math.round(a / b * factor) / factor
      if (!Number.isFinite(value) || value <= 0) continue
      villeAtlasAddMeasure(entry, {
        role: 'libu', theme: rule.theme, unit: rule.unit, office: 'source', value,
        measuredAt: entry._fieldsAt || entry.measuredAt,
        sourceKind: entry.sources?.zones ? 'zones' : undefined,
      })
    }
  }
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

async function villeAtlasRoleDeliveries(db, env, { tacheId, tacheTitre = '', role, agentId = null, texte = '', region = null, zoneKey = null, onlyMissing = false, strictZone = false, units = null, tacheAgent = null }) {
  const out = []
  const delivered = new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  const write = async (opts, office) => {
    const id = villeAtlasDeliveryId(office, opts.unit, opts.zone, opts.measuredAt)
    if (onlyMissing && delivered.has(id)) return null
    const r = await villeAtlasWriteDelivery(db, { ...opts, agentId: agentId || role, tache: tacheId, tacheTitre, tacheAgent })
    delivered.add(r.id)
    out.push(r)
    return r
  }
  if (!villeAtlasDeliveryRoles().includes(role)) return out
  const catalog = villeAtlasZoneCatalog()
  let entry = zoneKey ? catalog.find(z => z.key === zoneKey) : null
  if (!entry && region) entry = catalog.find(z => z.zone.region === region)
  if (!entry && !strictZone) entry = (await villeAtlasPendingZones(db, delivered))[0] || null
  if (!entry) return out
  let measures = entry.measures.filter(m => m.role === role)
  if (Array.isArray(units) && units.length) {
    const wanted = new Set(units.map(villeAtlasTexteNorm))
    measures = measures.filter(m => wanted.has(villeAtlasTexteNorm(m.unit)))
  }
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

// Un ordre « produire les données de la ville pour ATLAS » ne couvre que les ministères
// qui mesurent une source réelle. Pour une zone donnée, seuls les rôles qui y ont des
// mesures sont proposés ; aucun compteur d'agents ou de robots n'est livré.
function villeEdictDeliveryItems(texte, entry = null) {
  const t = String(texte || '')
  if (!/\batlas\b/i.test(t) || !/\b(produi\w*|donn[ée]es?|livr\w*|aliment\w*|ville)\b/i.test(t)) return []
  const preset = {
    hubu: { titre: 'Mesures de la ville pour ATLAS', consigne: 'Lire les données réelles ISTAT et écrire les livraisons ATLAS (pharmacies, parapharmacies, communes) dans data/atlas/idle-it.' },
    bingbu: { titre: 'Contrôle indépendant pour ATLAS', consigne: 'Recalculer indépendamment les données ISTAT et livrer le contrôle à ATLAS dans data/atlas/idle-it.' },
    libu: { titre: 'Relevé des zones et thèmes pour ATLAS', consigne: 'Lire les couches et catalogues réels des zones découvertes dans les sources datées et livrer les mesures à ATLAS dans data/atlas/idle-it.' },
  }
  const allRoles = villeAtlasDeliveryRoles()
  const roles = entry
    ? allRoles.filter(role => entry.measures.some(m => m.role === role))
    : allRoles
  return roles.map(role => ({
    role, action: 'lecture',
    titre: preset[role]?.titre || `Mesure ${role} pour ATLAS`,
    consigne: preset[role]?.consigne || `Lire les mesures ${role} de la zone et livrer le fichier ATLAS daté.`,
    nom: '', directive: '', bureau: '', parent: '', fonction: '',
  }))
}

// ── Liens réels : livraison ↔ agent ↔ bureau ↔ tâche ↔ zone ↔ source ↔ carte ATLAS ──
// Tout est calculé depuis la base (ville_livraisons, ville_edict_taches, ville_personnages)
// et le catalogue des zones ; aucun libellé n'est deviné et aucun chiffre n'est inventé.
const ATLAS_DELIVERY_COLS = 'id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at,contenu'

function villeAtlasZoneKey(zone) {
  const type = String(zone?.type || zone?.scope || 'zone')
  const code = String(zone?.code ?? zone?.region ?? '')
  return `${zone?.country || 'ZZ'}:${type}:${code}`
}

function villeAtlasSourceKey(source) {
  return String(source?.file || source?.dataset || source?.name || source?.url || '')
}

// Adresse du service ATLAS : réglée par ATLAS_PIPELINE_URL, sinon déduite de l'hôte public
// de la ville (bureaux.<hôte> → pipeline.<hôte>). Aucune adresse en dur. Le proxy local
// réécrit Host en boucle locale ; l'hôte public annoncé est alors dans X-Forwarded-Host.
function villeAtlasPipelineBase(env, requestUrl, headers) {
  const conf = env?.ATLAS_PIPELINE_URL || globalThis.process?.env?.ATLAS_PIPELINE_URL
  if (conf) return String(conf).replace(/\/+$/, '')
  const get = name => {
    if (!headers) return ''
    const raw = typeof headers.get === 'function' ? headers.get(name) : (headers[name] ?? headers[name.toLowerCase()])
    return String(raw ?? '').split(',')[0].trim()
  }
  try {
    const u = new URL(requestUrl)
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(u.host)
    const host = local ? get('x-forwarded-host') : u.host
    if (/^bureaux\./.test(host)) {
      const proto = get('x-forwarded-proto') || (local ? 'https' : u.protocol.replace(/:$/, ''))
      return proto + '://pipeline.' + host.replace(/^bureaux\./, '')
    }
  } catch {}
  return ''
}

async function villeAtlasProdContext(db, env, requestUrl, headers) {
  const org = villeOrg()
  const chars = await getPersonnages(db).catch(() => [])
  const agents = new Map(chars.map(c => [c.id, c]))
  const bureaux = new Map(org.bureaux.map(b => [b.id, { id: b.id, label: b.label, mission: b.mission, building: b.building, room: b.room }]))
  const taskRows = (await sql(db, 'SELECT id,titre,etat,auteur,cree,maj FROM ville_edict_taches').all()).results
  const tasks = new Map(taskRows.map(t => [Number(t.id), { id: t.id, titre: t.titre || '', etat: t.etat || '', auteur: t.auteur || '', cree: t.cree, maj: t.maj }]))
  const zones = new Map()
  try {
    for (const e of villeAtlasZoneCatalog()) {
      const k = villeAtlasZoneKey(e.zone)
      if (zones.has(k)) continue
      zones.set(k, {
        key: k, label: e.zone.label || '', title: villeAtlasZoneTitle(e),
        country: e.zone.country || '', type: String(e.zone.type || e.zone.scope || 'zone'),
        code: String(e.zone.code ?? e.zone.region ?? ''),
        hasContour: Boolean(e.zone.geometry && e.zone.contourSource),
        geometryPoints: Number(e.zone.contourSource?.points) || null,
      })
    }
  } catch {}
  const outboxByLivraison = new Map()
  try {
    const rows = (await sql(db, 'SELECT * FROM ville_outbox WHERE livraison_id IS NOT NULL ORDER BY id DESC LIMIT 500').all()).results || []
    for (const r of rows) if (!outboxByLivraison.has(r.livraison_id)) outboxByLivraison.set(r.livraison_id, villeOutboxRowView(r))
  } catch {}
  return { org, agents, bureaux, tasks, zones, pipeline: villeAtlasPipelineBase(env, requestUrl, headers), hier: await villeHierarchyMaps(db), db, outboxByLivraison }
}

function villeAtlasLinkedDelivery(row, ctx) {
  let z = {}
  try { z = JSON.parse(row.zone || '{}') } catch {}
  let rawSource = {}
  try { rawSource = JSON.parse(row.source || '{}') } catch {}
  let contenu = null
  try { contenu = row.contenu ? JSON.parse(row.contenu) : null } catch {}
  const agent = ctx.agents.get(row.agent) || null
  const officeId = row.bureau || agent?.office || ''
  const bureau = ctx.bureaux.get(officeId) || (agent?.office ? ctx.bureaux.get(agent.office) : null)
  const task = row.tache != null ? ctx.tasks.get(Number(row.tache)) || null : null
  const type = String(z.type || z.scope || 'zone')
  const code = String(z.code ?? z.region ?? '')
  const key = villeAtlasZoneKey(z)
  if (!ctx.zones.has(key)) ctx.zones.set(key, {
    key, label: z.label || code || z.country || '', title: villeAtlasZoneTitle({ zone: z }),
    country: z.country || '', type, code,
    hasContour: Boolean(z.contourSource && Number(z.geometryPoints) > 2),
    geometryPoints: Number(z.geometryPoints) || z.contourSource?.points || null,
  })
  const base = ctx.pipeline || ''
  const label = z.label || code || z.country || ''
  const linked = {
    id: row.id, theme: row.theme, value: row.valeur, unit: row.unite,
    measuredAt: row.mesure_le, writtenAt: new Date(Number(row.at)).toISOString(),
    zone: {
      key, country: z.country || '', type, code, label,
      title: villeAtlasZoneTitle({ zone: z }),
      contourSource: z.contourSource || null,
      geometryPoints: Number(z.geometryPoints) || z.contourSource?.points || null,
      hasContour: Boolean(z.contourSource && Number(z.geometryPoints) > 2),
      ...(Number.isFinite(z.lat) ? { lat: z.lat } : {}), ...(Number.isFinite(z.lon) ? { lon: z.lon } : {}),
    },
    source: {
      key: villeAtlasSourceKey(rawSource), name: rawSource.name || '', dataset: rawSource.dataset || '',
      file: rawSource.file || '', url: villeAtlasSourceUrl(rawSource), licence: rawSource.licence || '', releve: rawSource.releve || '',
    },
    agent: agent
      ? { id: agent.id, name: agent.name, role: agent.role || '', bureau: agent.office || officeId, actif: agent.actif !== false && agent.retire !== true, mission: agent.mission || null }
      : { id: row.agent, name: row.agent, role: '', bureau: officeId, actif: false, mission: null },
    bureau: bureau ? { id: bureau.id, label: bureau.label } : { id: officeId, label: officeId },
    task: (row.tache != null || row.tache_agent != null)
      ? { id: Number(row.tache != null ? row.tache : row.tache_agent), ...(row.tache != null ? { titre: task?.titre || '', etat: task?.etat || '', exists: Boolean(task) } : {}), ...(row.tache_agent != null ? { agentTask: Number(row.tache_agent) } : {}) }
      : null,
    tacheAgent: row.tache_agent != null ? Number(row.tache_agent) : null,
    compteurInterne: villeAtlasEstCompteurInterne({ id: row.id, unite: row.unite }).compteur,
    fichier: row.fichier || '', contenu,
    atlas: {
      layerUrl: base + '/api/pipeline/deliveries/layer',
      geometryUrl: base + '/api/pipeline/deliveries/geometry?zone=' + encodeURIComponent(label),
    },
  }
  linked.hierarchie = villeHierarchyForDelivery(linked, ctx)
  linked.outbox = ctx.outboxByLivraison?.get(row.id) || null
  return linked
}

async function villeAtlasProdRows(db) {
  return (await sql(db, 'SELECT ' + ATLAS_DELIVERY_COLS + ' FROM ville_livraisons ORDER BY at DESC, id DESC').all()).results
}

// Qui travaille en ce moment : tâches ouvertes du cycle, rôles engagés, zone en cours, et
// agents dont la dernière exécution est récente (ou dont l'état est « en cours »).
async function villeAtlasWorking(db, ctx) {
  const parse = (v, d) => { try { return v ? JSON.parse(v) : d } catch { return d } }
  const openRows = (await sql(db, "SELECT * FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','en_cours') ORDER BY id DESC LIMIT 10").all()).results
  const traceRows = (await sql(db, 'SELECT tache,role,action,detail,ok,at FROM ville_edict_trace ORDER BY id DESC LIMIT 120').all()).results
  const execs = (await sql(db, 'SELECT personnage,kind,tool,input,output,ok,at,ms FROM ville_executions ORDER BY id DESC LIMIT 100').all()).results
  const now = Date.now()
  const LIVE = 120000
  const zoneOf = key => {
    if (!key || !ctx.zones.has(key)) return null
    const z = ctx.zones.get(key)
    return { key: z.key, label: z.label, title: z.title, country: z.country, type: z.type, code: z.code }
  }
  const bureauOf = role => {
    const ch = ctx.agents.get(role)
    const b = ctx.bureaux.get(ch?.office)
    return b ? { id: b.id, label: b.label } : { id: ch?.office || '', label: ch?.office || '' }
  }
  const openTasks = []
  for (const t of openRows) {
    const plan = parse(t.plan, [])
    const trace = traceRows.filter(x => Number(x.tache) === Number(t.id))
    const withZone = execs.find(e => { const inp = parse(e.input, {}); return Number(inp.tache) === Number(t.id) && inp.zone })
    let zoneKey = withZone ? parse(withZone.input, {}).zone : null
    if (!zoneKey) {
      const zr = await sql(db, 'SELECT zone FROM ville_livraisons WHERE tache=? ORDER BY at DESC LIMIT 1', t.id).first()
      if (zr) { try { zoneKey = villeAtlasZoneKey(JSON.parse(zr.zone || '{}')) } catch {} }
    }
    openTasks.push({
      id: t.id, titre: t.titre || '', etat: t.etat || '', auteur: t.auteur || '', maj: t.maj,
      zone: zoneOf(zoneKey),
      roles: plan.map(p => {
        const latest = trace.find(x => x.role === p.role)
        return { role: p.role, name: ctx.agents.get(p.role)?.name || p.role, titre: p.titre || '', bureau: bureauOf(p.role), latest: latest ? { action: latest.action, detail: latest.detail, ok: latest.ok, at: latest.at } : null }
      }),
      latest: trace[0] ? { role: trace[0].role, name: ctx.agents.get(trace[0].role)?.name || trace[0].role, action: trace[0].action, detail: trace[0].detail, ok: trace[0].ok, at: trace[0].at } : null,
    })
  }
  const lastByChar = new Map()
  for (const e of execs) if (!lastByChar.has(e.personnage)) lastByChar.set(e.personnage, e)
  const active = []
  for (const ch of ctx.agents.values()) {
    const e = lastByChar.get(ch.id)
    const at = Number(ch.lastExecutionAt || ch.lastAt || e?.at || 0) || null
    const isLive = ch.status === 'working' || (at != null && now - at <= LIVE)
    if (!isLive) continue
    const inp = e ? parse(e.input, {}) : {}
    let zoneKey = inp.zone || null
    if (!zoneKey && inp.garde && inp.query && ctx.zones.has('IT:region:' + inp.query)) zoneKey = 'IT:region:' + inp.query
    const taskId = inp.tache != null && Number.isFinite(Number(inp.tache)) ? Number(inp.tache) : null
    active.push({
      agent: { id: ch.id, name: ch.name, role: ch.role || '' }, bureau: bureauOf(ch.id),
      status: ch.status || 'ready', action: ch.lastAction || '', detail: ch.lastResult || '',
      kind: e?.kind || '', tool: e?.tool || '', ok: e ? Boolean(e.ok) : null,
      task: taskId ? { id: taskId, titre: ctx.tasks.get(taskId)?.titre || '', etat: ctx.tasks.get(taskId)?.etat || '' } : null,
      zone: zoneOf(zoneKey), at, live: at != null && now - at <= LIVE,
    })
  }
  active.sort((a, b) => Number(b.live) - Number(a.live) || Number(b.at || 0) - Number(a.at || 0))
  return { openTasks, agents: active, lastCycleAt: execs.find(e => e.kind === 'autonome')?.at || null }
}

async function villeAtlasProductionOverview(db, env, requestUrl, headers) {
  await villeHierarchyEnsure(db).catch(() => {})
  const ctx = await villeAtlasProdContext(db, env, requestUrl, headers)
  const allRows = await villeAtlasProdRows(db)
  // Les compteurs internes restent lisibles à part (historique) mais ne sont ni comptés
  // comme livraisons ni affichés dans les livraisons neuves.
  const rows = allRows.filter(r => !villeAtlasEstCompteurInterne({ id: r.id, unite: r.unite }).compteur)
  const counterRows = allRows.filter(r => villeAtlasEstCompteurInterne({ id: r.id, unite: r.unite }).compteur)
  const deliveries = rows.map(r => villeAtlasLinkedDelivery(r, ctx))
  // Dernière livraison compacte de chaque agent : zone, thème, mesure, valeur, source.
  const compactDelivery = d => ({
    id: d.id, theme: d.theme, value: d.value, unit: d.unit, measuredAt: d.measuredAt, writtenAt: d.writtenAt,
    zone: { key: d.zone.key, label: d.zone.label, title: d.zone.title, type: d.zone.type, code: d.zone.code, country: d.zone.country, hasContour: d.zone.hasContour },
    source: { key: d.source.key, name: d.source.name, dataset: d.source.dataset, url: d.source.url },
    agent: d.agent, bureau: d.bureau, task: d.task,
  })
  const lastDeliveryByAgent = new Map()
  for (const d of deliveries) if (!lastDeliveryByAgent.has(d.agent.id)) lastDeliveryByAgent.set(d.agent.id, compactDelivery(d))
  const themes = {}
  const agentCount = new Map(), bureauCount = new Map(), zoneMap = new Map(), sourceMap = new Map(), taskMap = new Map()
  const linked = { total: deliveries.length, agent: 0, bureau: 0, task: 0, zone: 0, source: 0, sourceUrl: 0, measure: 0 }
  for (const [k, meta] of ctx.zones) zoneMap.set(k, { ...meta, count: 0, lastAt: null })
  for (const d of deliveries) {
    themes[d.theme] = (themes[d.theme] || 0) + 1
    if (ctx.agents.has(d.agent.id) && d.agent.name) linked.agent++
    if (ctx.bureaux.has(d.bureau.id)) linked.bureau++
    if (d.task && d.task.exists && d.task.titre) linked.task++
    if (d.zone.key && d.zone.label) linked.zone++
    if (d.source.key && d.source.name) linked.source++
    if (d.source.url) linked.sourceUrl++
    if (typeof d.value === 'number' && Number.isFinite(d.value) && d.unit && d.measuredAt) linked.measure++
    const a = agentCount.get(d.agent.id) || { ...d.agent, count: 0, lastAt: null }
    a.count++; a.lastAt = a.lastAt || d.writtenAt
    agentCount.set(d.agent.id, a)
    const b = bureauCount.get(d.bureau.id) || { id: d.bureau.id, label: d.bureau.label, count: 0, agents: new Set() }
    b.count++; b.agents.add(d.agent.id)
    bureauCount.set(d.bureau.id, b)
    const z = zoneMap.get(d.zone.key)
    if (z) { z.count++; z.lastAt = z.lastAt || d.writtenAt }
    const s = sourceMap.get(d.source.key) || {
      key: d.source.key, name: d.source.name, dataset: d.source.dataset, file: d.source.file,
      url: d.source.url, licence: d.source.licence, releve: d.source.releve, count: 0, lastAt: null, themes: {}, zones: new Set(),
    }
    s.count++; s.lastAt = s.lastAt || d.writtenAt
    if (!s.url && d.source.url) s.url = d.source.url
    s.themes[d.theme] = (s.themes[d.theme] || 0) + 1
    s.zones.add(d.zone.key)
    sourceMap.set(d.source.key, s)
    if (d.task) {
      const t = taskMap.get(d.task.id) || { ...d.task, auteur: ctx.tasks.get(d.task.id)?.auteur || '', cree: ctx.tasks.get(d.task.id)?.cree || null, maj: ctx.tasks.get(d.task.id)?.maj || null, count: 0, lastAt: null }
      t.count++; t.lastAt = t.lastAt || d.writtenAt
      taskMap.set(d.task.id, t)
    }
  }
  const agentsOut = []
  const seenAgents = new Set()
  for (const c of ctx.agents.values()) {
    const a = agentCount.get(c.id)
    const b = ctx.bureaux.get(c.office)
    const actif = c.actif !== false && c.retire !== true
    agentsOut.push({ id: c.id, name: c.name, role: c.role || '', bureau: b ? { id: b.id, label: b.label } : { id: c.office || '', label: c.office || '' }, count: a?.count || 0, lastAt: a?.lastAt || null, status: c.status || 'ready', lastDelivery: lastDeliveryByAgent.get(c.id) || null, actif, retire: !actif, mission: c.mission || null, missionLabel: c.missionLabel || null, objectifMission: c.objectifMission || null, retireMotif: c.retireMotif || null })
    seenAgents.add(c.id)
  }
  for (const [id, a] of agentCount) if (!seenAgents.has(id)) agentsOut.push({ ...a, status: 'unknown', lastDelivery: lastDeliveryByAgent.get(id) || null })
  agentsOut.sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)))
  const bureauxOut = [...ctx.bureaux.values()].map(b => ({
    id: b.id, label: b.label, mission: b.mission || '', building: b.building || '', room: b.room || '',
    count: bureauCount.get(b.id)?.count || 0,
    agents: [...(bureauCount.get(b.id)?.agents || [])].map(id => ({ id, name: ctx.agents.get(id)?.name || id, count: agentCount.get(id)?.count || 0 })),
  }))
  for (const [id, b] of bureauCount) if (!ctx.bureaux.has(id)) bureauxOut.push({ id, label: b.label, count: b.count, agents: [...b.agents].map(a => ({ id: a, name: ctx.agents.get(a)?.name || a, count: agentCount.get(a)?.count || 0 })) })
  const zonesOut = [...zoneMap.values()]
    .map(z => ({ key: z.key, label: z.label, title: z.title, country: z.country, type: z.type, code: z.code, hasContour: Boolean(z.hasContour), geometryPoints: z.geometryPoints || null, count: z.count, hasMeasure: z.count > 0, message: z.count > 0 ? '' : 'Aucune mesure pour le moment.', lastAt: z.lastAt }))
    .sort((a, b) => b.count - a.count || String(a.title).localeCompare(String(b.title)))
  const sourcesOut = [...sourceMap.values()]
    .map(s => ({ ...s, zones: s.zones.size }))
    .sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)))
  const tasksOut = [...taskMap.values()].sort((a, b) => b.count - a.count || b.id - a.id)
  const working = await villeAtlasWorking(db, ctx)
  for (const a of working.agents) a.lastDelivery = lastDeliveryByAgent.get(a.agent.id) || null
  const orch = await villeOrchestrationVue(db).catch(() => null)
  if (orch) {
    working.taches = orch.tachesAgents.filter(t => t.actif)
    working.quiTravaille = orch.travail?.enCours || []
  }
  // Dernier cycle autonome : tâche réelle, livraisons écrites, incidents enregistrés.
  const lastTask = await sql(db, "SELECT id,titre,etat,cree,maj,resultats FROM ville_edict_taches WHERE auteur='autonome' ORDER BY id DESC LIMIT 1").first()
  let lastCycle = null
  if (lastTask) {
    let resultats = []
    try { resultats = JSON.parse(lastTask.resultats || '[]') } catch {}
    const failed = Array.isArray(resultats) ? resultats.filter(r => r && r.ok === false).length : 0
    lastCycle = {
      id: lastTask.id, titre: lastTask.titre || '', etat: lastTask.etat || '',
      at: lastTask.maj || lastTask.cree || null, cree: lastTask.cree || null,
      deliveries: deliveries.filter(d => d.task && Number(d.task.id) === Number(lastTask.id)).length,
      incidents: Math.max(failed, ['bloquee', 'rejetee'].includes(lastTask.etat) ? 1 : 0),
    }
  }
  // Débit réel : livraisons écrites dans les 5 dernières minutes, rapportées au temps écoulé.
  const now = Date.now()
  const windowMs = 5 * 60 * 1000
  const recentWrites = rows.map(r => Number(r.at)).filter(at => Number.isFinite(at) && now - at <= windowMs)
  let rate = null
  if (recentWrites.length) {
    const elapsedMin = (now - Math.min(...recentWrites)) / 60000
    if (elapsedMin >= 0.5) rate = { perMinute: Math.round(recentWrites.length / elapsedMin * 10) / 10, deliveries: recentWrites.length, minutes: Math.round(elapsedMin * 10) / 10, windowMinutes: 5, measuredAt: now }
  }
  // Découverte : ce que les sources offrent encore et qui n'est pas livré (zones, thèmes, mesures).
  const deliveredIds = new Set(rows.map(r => r.id))
  const pendingList = await villeAtlasPendingZones(db, deliveredIds)
  const catalogAll = villeAtlasZoneCatalog()
  const catalogThemes = [...new Set(catalogAll.flatMap(e => e.measures.map(m => m.theme)).filter(Boolean))].sort()
  const pendingThemeMap = new Map()
  for (const z of pendingList) for (const m of z.missing) {
    const t = pendingThemeMap.get(m.theme) || { theme: m.theme, measures: 0, zones: new Set() }
    t.measures++; t.zones.add(z.key); pendingThemeMap.set(m.theme, t)
  }
  const discovery = {
    pendingZones: pendingList.length,
    pendingMeasures: pendingList.reduce((n, z) => n + z.missing.length, 0),
    pendingThemes: pendingThemeMap.size,
    catalogThemes,
    themes: [...pendingThemeMap.values()].map(t => ({ theme: t.theme, measures: t.measures, zones: t.zones.size })).sort((a, b) => b.measures - a.measures || a.theme.localeCompare(b.theme)),
    next: pendingList[0] ? {
      key: pendingList[0].key, title: villeAtlasZoneTitle(pendingList[0]),
      type: pendingList[0].zone.type || pendingList[0].zone.scope || 'zone', country: pendingList[0].zone.country,
      missing: pendingList[0].missing.map(m => m.unit),
    } : null,
  }
  const outbox = await villeOutboxView(db, { limit: 24 }).catch(() => null)
  const responseAt = Date.now()
  const lastDeliveredAt = deliveries[0]?.writtenAt || null
  const lastDeliveredMs = lastDeliveredAt ? Date.parse(lastDeliveredAt) : NaN
  const compteursInternes = {
    total: counterRows.length,
    recentes24h: counterRows.filter(r => responseAt - Number(r.at) <= 24 * 3600 * 1000).length,
    unites: [...new Set(counterRows.map(r => r.unite || ''))].sort(),
    note: 'Compteurs internes historiques : exclus des livraisons et des livraisons neuves.',
  }
  const livraisonsNeufs24h = orch?.livraisonsNeufs24h || []
  return {
    ok: true, at: responseAt, pipeline: ctx.pipeline || '', discovery, outbox,
    total: deliveries.length,
    lastDeliveredAt,
    // Âge réel recalculé à chaque réponse depuis writtenAt, jamais un texte figé.
    lastDeliveryAgeMs: Number.isFinite(lastDeliveredMs) ? Math.max(0, responseAt - lastDeliveredMs) : null,
    counts: {
      deliveries: deliveries.length,
      agents: agentCount.size,
      agentsActifs: agentsOut.filter(a => a.actif).length,
      bureaux: [...bureauCount.values()].filter(b => b.count > 0).length,
      zones: zonesOut.filter(z => z.count > 0).length,
      sources: sourcesOut.length,
      tasks: tasksOut.length,
      livraisonsNeufs24h: livraisonsNeufs24h.length,
      compteursInternes: counterRows.length,
    },
    linked, themes, working, lastCycle, rate,
    hierarchie: villeHierarchySummary(ctx.hier),
    equipe: orch?.equipe || null,
    tachesAgents: orch?.tachesAgents || [],
    travail: orch?.travail || { enCours: [], parAgent: {} },
    hierarchieTravail: orch?.hierarchieTravail || [],
    livraisonsNeufs24h,
    compteursInternes,
    besoins: orch?.besoins || null,
    recent: deliveries.slice(0, 30),
    agents: agentsOut, bureaux: bureauxOut, zones: zonesOut, sources: sourcesOut, tasks: tasksOut,
  }
}

async function villeAtlasProductionDetail(db, env, requestUrl, kind, id, headers) {
  await villeHierarchyEnsure(db).catch(() => {})
  const ctx = await villeAtlasProdContext(db, env, requestUrl, headers)
  const cleanId = String(id || '')
  if (!cleanId) return { ok: false, status: 400, error: 'identifiant manquant' }
  if (kind === 'delivery') {
    const row = await sql(db, 'SELECT ' + ATLAS_DELIVERY_COLS + ' FROM ville_livraisons WHERE id=?', cleanId).first()
    if (!row) return { ok: false, status: 404, error: 'Livraison inconnue : ' + cleanId }
    return { ok: true, kind, delivery: villeAtlasLinkedDelivery(row, ctx), pipeline: ctx.pipeline || '' }
  }
  const all = await villeAtlasProdRows(db)
  const deliveries = all.map(r => villeAtlasLinkedDelivery(r, ctx))
  if (['goal', 'project', 'subproject', 'mission', 'objective', 'subtask'].includes(kind)) {
    const hierarchy = await villeHierarchyDetail(ctx, kind, cleanId, deliveries)
    if (hierarchy) return hierarchy
  }
  if (kind === 'agent') {
    const ch = ctx.agents.get(cleanId)
    if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + cleanId }
    const list = deliveries.filter(d => d.agent.id === cleanId)
    const hier = ctx.hier
    const hierarchies = []
    const seenMissions = new Set()
    for (const d of list) {
      const h = d.hierarchie
      const mid = h?.mission?.id
      if (!mid || seenMissions.has(mid)) continue
      seenMissions.add(mid)
      hierarchies.push(h)
    }
    let hierarchie = hierarchies[0] || null
    if (!hierarchie && hier) {
      let ordre = null
      try {
        const row = await sql(ctx.db, "SELECT ordre FROM ville_taches_agents WHERE agent=? AND ordre IS NOT NULL AND etat IN ('en_cours','distribuee','planifiee','terminee') ORDER BY CASE etat WHEN 'en_cours' THEN 0 WHEN 'distribuee' THEN 1 WHEN 'planifiee' THEN 2 ELSE 3 END, id DESC LIMIT 1", cleanId).first()
        ordre = row?.ordre ?? null
      } catch {}
      const mission = ordre != null ? hier.missionByTache?.get(Number(ordre)) || null : null
      if (mission) {
        hierarchie = villeHierarchyChainFor(hier, mission, hier.workByTache?.get(Number(ordre)) || null, hier.subtaskByTacheAgent?.get(`${Number(ordre)}|${cleanId}`) || null)
        if (!seenMissions.has(mission.id)) hierarchies.unshift(hierarchie)
      }
    }
    const b = ctx.bureaux.get(ch.office)
    let affectations = []
    try { affectations = (await sql(ctx.db, 'SELECT id,mission,role,bureau,projet,motif,statut,at,fin FROM ville_autonomie_affectations WHERE agent=? ORDER BY id DESC LIMIT 12', cleanId).all()).results } catch {}
    return {
      ok: true, kind, count: list.length, hierarchie, hierarchies,
      agent: {
        id: ch.id, name: ch.name, role: ch.role || '', office: ch.office || '', kind: ch.kind || null, parent: ch.parent || null, createdBy: ch.createdBy || null,
        bureau: b ? { id: b.id, label: b.label } : { id: ch.office || '', label: ch.office || '' },
        status: ch.status || 'ready', lastAction: ch.lastAction || '', lastResult: ch.lastResult || '', lastAt: ch.lastExecutionAt || ch.lastAt || null,
        actif: ch.actif !== false && ch.retire !== true, retire: ch.retire === true,
        mission: ch.mission || null, missionLabel: ch.missionLabel || null, objectifMission: ch.objectifMission || null, retireMotif: ch.retireMotif || null,
        hr: ch.hr || null, affectations,
      },
      droits: await villeDroitsAgentDetail(ctx.db, cleanId).catch(() => null),
      outbox: (await villeOutboxView(ctx.db, { limit: 200 }).catch(() => ({ items: [] }))).items.filter(x => x.agent === cleanId).slice(0, 40),
      deliveries: list,
    }
  }
  if (kind === 'bureau') {
    const b = ctx.bureaux.get(cleanId)
    if (!b) return { ok: false, status: 404, error: 'Bureau inconnu : ' + cleanId }
    const list = deliveries.filter(d => d.bureau.id === cleanId)
    const counts = new Map()
    for (const d of list) {
      const cur = counts.get(d.agent.id) || { id: d.agent.id, name: d.agent.name, role: d.agent.role, count: 0 }
      cur.count++; counts.set(d.agent.id, cur)
    }
    return {
      ok: true, kind, count: list.length, bureau: b, agents: [...counts.values()].sort((x, y) => y.count - x.count), deliveries: list,
      droits: await villeDroitsEspaceBureau(ctx.db, cleanId).catch(() => null),
      outbox: await villeOutboxView(ctx.db, { bureau: cleanId, limit: 60 }).catch(() => null),
    }
  }
  if (kind === 'zone') {
    const list = deliveries.filter(d => d.zone.key === cleanId)
    const meta = ctx.zones.get(cleanId)
    if (!meta && !list.length) return { ok: false, status: 404, error: 'Zone inconnue : ' + cleanId }
    let contourSource = list.find(d => d.zone.contourSource)?.zone.contourSource || null
    if (!contourSource) { try { contourSource = villeAtlasZoneCatalog().find(x => villeAtlasZoneKey(x.zone) === cleanId)?.zone?.contourSource || null } catch {} }
    const zone = { ...meta, contourSource, hasContour: Boolean(contourSource), geometryPoints: list.find(d => d.zone.geometryPoints)?.zone.geometryPoints || meta?.geometryPoints || null }
    // Liens réciproques depuis la zone : agents, bureaux et mesures qui la concernent.
    const agentsMap = new Map(), bureauxMap = new Map()
    for (const d of list) {
      const a = agentsMap.get(d.agent.id) || { id: d.agent.id, name: d.agent.name, role: d.agent.role || '', bureau: d.bureau, count: 0, lastAt: null }
      a.count++; a.lastAt = a.lastAt || d.writtenAt; agentsMap.set(d.agent.id, a)
      const b = bureauxMap.get(d.bureau.id) || { id: d.bureau.id, label: d.bureau.label, count: 0, agents: new Set() }
      b.count++; b.agents.add(d.agent.id); bureauxMap.set(d.bureau.id, b)
    }
    const measures = list.map(d => ({ id: d.id, theme: d.theme, unit: d.unit, value: d.value, measuredAt: d.measuredAt, writtenAt: d.writtenAt, agent: d.agent, bureau: d.bureau, source: d.source }))
    return {
      ok: true, kind, count: list.length, zone, deliveries: list,
      agents: [...agentsMap.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name))),
      bureaux: [...bureauxMap.values()].map(b => ({ id: b.id, label: b.label, count: b.count, agents: [...b.agents] })),
      measures,
      message: list.length ? '' : 'Aucune mesure pour le moment.',
    }
  }
  if (kind === 'source') {
    const list = deliveries.filter(d => d.source.key === cleanId)
    if (!list.length) return { ok: false, status: 404, error: 'Source inconnue : ' + cleanId }
    const themes = {}
    for (const d of list) themes[d.theme] = (themes[d.theme] || 0) + 1
    return { ok: true, kind, count: list.length, source: { ...list[0].source, themes, zones: new Set(list.map(d => d.zone.key)).size }, deliveries: list }
  }
  if (kind === 'task') {
    const t = await sql(db, 'SELECT id,titre,etat,auteur,cree,maj,rapport,revue,plan,resultats FROM ville_edict_taches WHERE id=?', Number(cleanId)).first()
    if (!t) {
      // Tâche du cahier (ville_backlog) sans ligne Édict : fiche réelle construite depuis la base.
      await villeBacklogEnsure(db).catch(() => null)
      const b = await sql(db, "SELECT * FROM ville_backlog WHERE tache=? AND kind='tache' LIMIT 1", Number(cleanId)).first()
      if (!b) return { ok: false, status: 404, error: 'Tâche inconnue : ' + cleanId }
      const hier = ctx.hier
      let pv = null
      try { pv = b.preuve ? JSON.parse(b.preuve) : null } catch {}
      const mission = hier?.missions?.get(b.parent) || null
      const objective = hier?.objectives?.get(b.parent + ':objectif') || null
      const project = mission ? hier?.projects?.get(mission.projet) || null : null
      const rootProject = project?.kind === 'sous-projet' && project.parent ? (hier?.projects?.get(project.parent) || null) : project
      const works = [...(hier?.works?.values() || [])]
      const work = works.find(w => w.id === 'tache:' + Number(cleanId)) || null
      const subtasks = works.filter(w => w.parent === 'tache:' + Number(cleanId) && w.kind === 'sous-tache')
      const hierarchie = {
        goal: hier?.goal ? { id: hier.goal.id, label: hier.goal.label } : null,
        project: rootProject ? { id: rootProject.id, label: rootProject.label } : null,
        subproject: project?.kind === 'sous-projet' ? { id: project.id, label: project.label } : null,
        mission: mission ? { id: mission.id, label: mission.label } : null,
        objective: objective ? { id: objective.id, label: objective.label } : null,
        task: { id: `tache:${Number(cleanId)}`, tache: Number(cleanId), label: b.label },
        subtask: null,
      }
      return {
        ok: true, kind, count: pv?.outbox ? 1 : 0, work, source: 'ville_backlog',
        task: {
          id: Number(cleanId), titre: b.label, etat: b.etat, auteur: b.agent || '', cree: b.created, maj: b.updated,
          revue: '', rapport: work?.resultat || null, plan: [], resultats: [], verif: b.verif || null,
          executable: Number(b.executable) === 1, lot: b.lot, preuve: pv,
        },
        deliveries: [], subtasks, hierarchie,
        breadcrumbs: villeHierarchyCrumbs(hier || { goal: null, projects: new Map(), missions: new Map(), workByTache: new Map() }, mission?.projet, mission?.id, Number(cleanId)),
        message: pv?.outbox ? '' : 'Tâche du cahier ouverte : aucune preuve OUTBOX pour le moment.',
      }
    }
    const list = deliveries.filter(d => d.task && d.task.id === Number(cleanId))
    const hier = ctx.hier
    const tNum = Number(cleanId)
    const mission = hier?.missionByTache?.get(tNum) || null
    const objective = mission ? (hier.objectiveByMission.get(mission.id) || [])[0] || null : null
    const project = mission ? hier.projects.get(mission.projet) || null : null
    const parent = project?.parent ? hier.projects.get(project.parent) : null
    const rootProject = project?.kind === 'sous-projet' && parent ? parent : project
    const work = hier?.workByTache?.get(tNum) || null
    const subtasks = [...(hier?.works?.values() || [])].filter(w => w.parent === `tache:${cleanId}` && w.kind === 'sous-tache')
    const hierarchie = (hier && villeHierarchyChainFor(hier, mission, work)) || {
      goal: hier?.goal ? { id: hier.goal.id, label: hier.goal.label } : null,
      project: rootProject ? { id: rootProject.id, label: rootProject.label } : null,
      subproject: project?.kind === 'sous-projet' ? { id: project.id, label: project.label } : null,
      mission: mission ? { id: mission.id, label: mission.label } : null,
      objective: objective ? { id: objective.id, label: objective.label } : null,
      task: null,
    }
    if (!hierarchie.task) hierarchie.task = { id: `tache:${tNum}`, tache: tNum, label: `Tâche n°${tNum} · ${t.titre || ''}`.trim() }
    return {
      ok: true, kind, count: list.length, work,
      task: { id: t.id, titre: t.titre || '', etat: t.etat || '', auteur: t.auteur || '', cree: t.cree, maj: t.maj, revue: t.revue || '', rapport: t.rapport || '', plan: (() => { try { return JSON.parse(t.plan || '[]') } catch { return [] } })(), resultats: (() => { try { return JSON.parse(t.resultats || '[]') } catch { return [] } })() },
      deliveries: list, subtasks, hierarchie, breadcrumbs: villeHierarchyCrumbs(hier || { goal: null, projects: new Map(), missions: new Map(), workByTache: new Map() }, mission?.projet, mission?.id, tNum),
      message: list.length ? '' : 'Aucune livraison pour cette tâche.',
    }
  }
  return { ok: false, status: 400, error: 'Type de lien inconnu : ' + kind }
}

// Calque ATLAS (sans géométrie, mis en cache 30 s côté ville) et géométrie servie à la
// demande par le pipeline : /api/pipeline/deliveries/geometry?zone=… Jamais 350 Mo au chargement.
let __villeAtlasLayerCache = null
// Le pipeline répond parfois 502/503/504 pendant qu'il reconstruit son calque : on retente
// ces erreurs passagères avant de déclarer l'audit indisponible.
async function villeAtlasPipelineFetch(url, { timeout = 20000, tries = 3 } = {}) {
  let lastError
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(timeout) })
      if (r.ok) return r
      lastError = Error('pipeline ATLAS HTTP ' + r.status)
      if (![502, 503, 504].includes(r.status)) break
    } catch (error) { lastError = error }
    if (i + 1 < tries) await new Promise(resolve => setTimeout(resolve, 700 * (i + 1)))
  }
  throw lastError || Error('pipeline ATLAS injoignable')
}
async function villeAtlasLayer(env, requestUrl, headers, { fresh = false } = {}) {
  const base = villeAtlasPipelineBase(env, requestUrl, headers)
  if (!base) throw Error('adresse du pipeline ATLAS inconnue')
  const layerUrl = base + '/api/pipeline/deliveries/layer'
  const cached = __villeAtlasLayerCache && __villeAtlasLayerCache.base === base && __villeAtlasLayerCache.data ? __villeAtlasLayerCache : null
  if (!fresh && cached && Date.now() - cached.at < 30000) return { ...cached.data, url: layerUrl }
  try {
    // Calque en cache mais expiré : un seul essai, sinon on sert la dernière lecture connue
    // (marquée stale) au lieu d'une fiche ATLAS indisponible pendant une panne du pipeline.
    const r = await villeAtlasPipelineFetch(layerUrl, { timeout: 25000, tries: cached && !fresh ? 1 : 3 })
    const data = await r.json()
    __villeAtlasLayerCache = { base, at: Date.now(), data }
    return { ...data, url: layerUrl }
  } catch (error) {
    if (cached && !fresh) return { ...cached.data, url: layerUrl, stale: true }
    throw error
  }
}

async function villeAtlasAtlasView(db, env, requestUrl, params, headers) {
  const id = String(params.get('id') || '')
  const wantGeometry = params.get('geometry') === '1'
  const base = villeAtlasPipelineBase(env, requestUrl, headers)
  const row = await sql(db, 'SELECT ' + ATLAS_DELIVERY_COLS + ' FROM ville_livraisons WHERE id=?', id).first()
  if (!row) return { ok: false, status: 404, error: 'Livraison inconnue : ' + id }
  const ctx = await villeAtlasProdContext(db, env, requestUrl, headers)
  const delivery = villeAtlasLinkedDelivery(row, ctx)
  let layer
  try { layer = await villeAtlasLayer(env, requestUrl, headers) } catch (error) {
    return { ok: false, status: 502, error: 'Calque ATLAS illisible : ' + String(error?.message || error), layerUrl: (base || '') + '/api/pipeline/deliveries/layer', delivery }
  }
  let features = Array.isArray(layer.features) ? layer.features : []
  let feature = features.find(f => f.id === id) || null
  // Une livraison écrite après la dernière lecture du calque (cache ville de 30 s ou
  // ingestion pipeline en cours) n'est pas un écart : on relit le calque une fois sans cache.
  if (!feature && delivery.zone.hasContour && layer.readAt && delivery.writtenAt && Date.parse(layer.readAt) < Date.parse(delivery.writtenAt)) {
    try {
      const freshLayer = await villeAtlasLayer(env, requestUrl, headers, { fresh: true })
      const freshFeatures = Array.isArray(freshLayer.features) ? freshLayer.features : []
      const freshFeature = freshFeatures.find(f => f.id === id)
      if (freshFeature) { layer = freshLayer; features = freshFeatures; feature = freshFeature }
      else layer = { ...layer, stale: true }
    } catch { layer = { ...layer, stale: true } }
  }
  const checks = []
  const cmp = (field, local, atlas) => checks.push({ field, local: local ?? null, atlas: atlas ?? null, ok: String(local ?? '') === String(atlas ?? '') })
  // Zone sans contour (pays, ville) : position seule, jamais dessinée dans le calque ;
  // ce n'est pas un écart, la ville et la carte n'ont toutes deux aucun contour.
  const noContour = !feature && !delivery.zone.hasContour
  if (noContour) checks.push({ field: 'contour', local: 'aucun (position seule)', atlas: 'aucun (absent du calque dessiné)', ok: true })
  else if (!feature) checks.push({ field: 'feature', local: id, atlas: null, ok: false })
  else {
    cmp('id', id, feature.id)
    cmp('value', delivery.value, feature.value)
    cmp('unit', delivery.unit, feature.unit)
    cmp('zone', delivery.zone.label, feature.zoneLabel ?? feature.zone)
    cmp('zoneType', delivery.zone.type, feature.zoneType)
    cmp('agent', delivery.agent.name, feature.agent ?? feature.producer)
    cmp('geometryPoints', delivery.zone.geometryPoints, feature.geometryPoints)
    cmp('contourPoints', delivery.zone.contourSource?.points, feature.contourSource?.points)
  }
  const geometryUrl = feature?.geometryUrl ? (base + feature.geometryUrl) : ((base || '') + '/api/pipeline/deliveries/geometry?zone=' + encodeURIComponent(delivery.zone.label))
  const out = {
    ok: true, id, delivery, inLayer: Boolean(feature), noContour,
    layer: {
      url: layer.url, readAt: layer.readAt || null, count: Number(layer.count) || features.length,
      feature, embedsGeometry: features.some(f => Boolean(f.geometry)),
    },
    checks, same: checks.length > 0 && checks.every(c => c.ok), geometryUrl,
  }
  if (!wantGeometry) return out
  if (!feature?.geometryUrl && !delivery.zone.hasContour) {
    return { ...out, geometry: { ok: true, available: false, message: 'Aucun contour livré pour cette zone (position seule).', geometryUrl } }
  }
  try {
    const r = await villeAtlasPipelineFetch(geometryUrl, { timeout: 30000, tries: 3 })
    const g = await r.json()
    const items = Array.isArray(g.items) ? g.items : []
    const item = items.find(x => Array.isArray(x.ids) && x.ids.includes(id)) || items[0] || null
    const geometry = item?.geometry || null
    const points = geometry ? villeAtlasGeometryPoints(geometry) : 0
    const gchecks = []
    const gcmp = (field, local, atlas) => gchecks.push({ field, local: local ?? null, atlas: atlas ?? null, ok: String(local ?? '') === String(atlas ?? '') })
    gcmp('geometryPoints', delivery.zone.geometryPoints, points || null)
    gcmp('ids', id, Array.isArray(item?.ids) && item.ids.includes(id) ? id : null)
    gchecks.push({ field: 'geometryUrl', local: delivery.zone.label, atlas: geometryUrl, ok: /[?&]zone=/.test(geometryUrl) })
    return {
      ...out,
      geometry: {
        ok: true, available: Boolean(geometry), geometryUrl, requested: g.requested || null,
        count: g.count ?? items.length, ids: item?.ids || [], zone: item?.zone || delivery.zone.label,
        points, geometryType: geometry?.type || null, geometry, checks: gchecks, same: gchecks.every(c => c.ok),
      },
    }
  } catch (error) {
    return { ...out, geometry: { ok: false, error: 'Géométrie ATLAS illisible : ' + String(error?.message || error), geometryUrl } }
  }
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
      if (item?.schema === ATLAS_DELIVERY_SCHEMA) {
        const url = villeAtlasSourceUrl(item.source)
        out.push({ ...item, ...(item.source && url && !item.source.url ? { source: { ...item.source, url } } : {}), fichier: path.join('data/atlas/idle-it', name) })
      }
    } catch {}
  }
  return out
}
