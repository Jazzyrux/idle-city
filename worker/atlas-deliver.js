// Idle City · livraisons ATLAS — un seul format, dans data/atlas/idle-it (volume : /data/atlas/idle-it).
// Seuls des chiffres réellement mesurés par les bureaux partent ; aucun repli inventé.
const ATLAS_DELIVERY_SCHEMA = 'atlas-delivery/1'
const ATLAS_DELIVERY_ROLES = ['hubu', 'bingbu', 'libu_hr', 'gongbu']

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

function villeAtlasDeliveryId(office, unit, zone, measuredAt) {
  const date = villeAtlasDay(measuredAt)
  return `idle-${office}-${villeAtlasSlug(unit)}-${villeAtlasSlug(zone?.country || 'zz')}${zone?.region ? '-' + villeAtlasSlug(zone.region) : ''}-${date}`
}

async function villeAtlasWriteDelivery(db, { theme, zone, value, unit, measuredAt, source, bureau, agentId, tache = null, tacheTitre = '', extra = {} }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('valeur non numérique : aucune livraison inventée')
  if (!theme || !unit || !measuredAt || !source?.name || !agentId) throw Error('livraison incomplète')
  if (!zone || (!zone.country && !zone.lat && !zone.lon && !zone.geometry)) throw Error('zone absente')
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
  await villeWriteJson(file, record)
  await sql(db, `INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET theme=excluded.theme,zone=excluded.zone,
    valeur=excluded.valeur,unite=excluded.unite,mesure_le=excluded.mesure_le,source=excluded.source,
    bureau=excluded.bureau,agent=excluded.agent,tache=excluded.tache,fichier=excluded.fichier,at=excluded.at`,
    id, theme, JSON.stringify(zone), value, unit, measuredAt, JSON.stringify(record.source),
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

// Région suivante non encore livrée pour le thème santé. La Calabre d'abord pour
// les ordres ATLAS historiques, puis les autres régions réelles du relevé ISTAT.
async function villeAtlasNextRegion(db, { preferCalabria = false } = {}) {
  const release = JSON.parse(files['/data/it-release.json'])
  const at = new Date(release.report.at).toISOString()
  const ids = new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  const codes = release.rows.map(r => r.it_regione)
  const done = code => ['pharmacies', 'parapharmacies', 'communes'].every(unit => ids.has(villeAtlasDeliveryId('analyses', unit, { country: 'IT', region: code }, at)))
  if (preferCalabria && codes.includes('18') && !done('18')) return '18'
  return codes.find(code => !done(code)) || (preferCalabria && codes.includes('18') ? '18' : codes[0] || '18')
}

async function villeAtlasRoleDeliveries(db, env, { tacheId, tacheTitre = '', role, texte = '', region = null, onlyMissing = false }) {
  const out = []
  const release = () => JSON.parse(files['/data/it-release.json'])
  const releaseAt = () => {
    const at = release()?.report?.at
    if (!at || !Number.isFinite(Date.parse(at))) throw Error('date de relevé ISTAT absente')
    return new Date(at).toISOString()
  }
  const delivered = new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  const write = async opts => {
    const zone = opts.zone || {}
    const office = opts.bureau === 'analyses' ? 'analyses' : opts.bureau === 'mairie' ? 'mairie' : opts.bureau === 'source' ? 'source' : (await getPersonnage(db, role))?.office || 'bases'
    const id = villeAtlasDeliveryId(office, opts.unit, zone, opts.measuredAt)
    if (onlyMissing && delivered.has(id)) return null
    const r = await villeAtlasWriteDelivery(db, { ...opts, agentId: role, tache: tacheId, tacheTitre })
    delivered.add(r.id)
    out.push(r)
    return r
  }
  const code = region || await villeAtlasNextRegion(db)
  const row = release().rows.find(r => r.it_regione === code)
  if (!row) throw Error('Région ISTAT inconnue : ' + code)
  if (role === 'hubu') {
    const istat = await villeIstat(code)
    const zone = { country: 'IT', region: code, label: istat.proof.name }
    const source = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: '2026-12-16' }
    const measuredAt = releaseAt()
    for (const [unit, value] of [['pharmacies', istat.proof.pharmacies], ['parapharmacies', istat.proof.parapharmacies], ['communes', istat.proof.communes]]) {
      await write({ theme: 'sante', zone, value, unit, measuredAt, source, bureau: 'analyses' })
    }
  }
  if (role === 'bingbu') {
    const raw = JSON.parse(files['/data/it-health.json'])
    const coverage = pharmacyCoverage(raw).regions[code]
    if (!coverage || !Number.isFinite(coverage.value)) throw Error('recalcul indépendant indisponible pour la région ' + code)
    const rows = raw.filter(([k, r, c]) => r === code && (k === 0 || k === 1) && /^\d{6}$/.test(c))
    const withPharmacy = new Set(rows.filter(x => x[0] === 0).map(x => x[2])).size
    if (withPharmacy + coverage.value !== coverage.groups) throw Error('recalcul indépendant incohérent')
    const measuredAt = releaseAt()
    const zone = { country: 'IT', region: code, label: row.name || code }
    const source = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT (recalcul indépendant)', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: '2026-12-16' }
    await write({ theme: 'sante', zone, value: coverage.value, unit: 'communes sans pharmacie', measuredAt, source, bureau: 'bases' })
  }
  if (role === 'libu') {
    const measuredAt = releaseAt()
    const zone = { country: 'IT', region: code, label: row.name || code }
    const source = { name: 'Idle City', dataset: 'Relevé ATLAS · it-release.json', file: 'public/data/it-release.json', releve: '2026-12-16' }
    for (const { key, unit, theme } of ATLAS_TERRITOIRE_UNITS) {
      const value = Number(row.observed_layers?.[key])
      if (!Number.isFinite(value) || value <= 0) continue
      await write({ theme, zone, value, unit, measuredAt, source, bureau: 'source' })
    }
  }
  if (role === 'libu_hr') {
    const n = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
    await write({
      theme: 'ville', zone: { country: 'IT', scope: 'ville', label: 'Idle City' }, value: n, unit: 'agents',
      measuredAt: new Date().toISOString(), bureau: 'mairie',
      source: { name: 'Idle City', dataset: 'ville_personnages (city.sqlite)', licence: 'interne' },
    })
  }
  if (role === 'gongbu') {
    const n = Number((await sql(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'").first())?.n || 0)
    await write({
      theme: 'ville', zone: { country: 'IT', scope: 'ville', label: 'Idle City' }, value: n, unit: 'robots',
      measuredAt: new Date().toISOString(), bureau: 'bases',
      source: { name: 'Idle City', dataset: 'ville_edict_robots (city.sqlite)', licence: 'interne' },
    })
  }
  if (!out.length && !ATLAS_DELIVERY_ROLES.includes(role)) return out
  return out
}

// Un ordre « produire les données de la ville pour ATLAS » couvre toujours les quatre bureaux qui mesurent.
function villeEdictDeliveryItems(texte) {
  const t = String(texte || '')
  if (!/\batlas\b/i.test(t) || !/\b(produi\w*|donn[ée]es?|livr\w*|aliment\w*|ville)\b/i.test(t)) return []
  const items = [
    { role: 'hubu', action: 'lecture', titre: 'Mesures de la ville pour ATLAS', consigne: 'Lire les données réelles ISTAT et écrire les livraisons ATLAS (pharmacies, parapharmacies, communes) dans data/atlas/idle-it.', nom: '', directive: '', bureau: 'analyses', parent: '', fonction: '' },
    { role: 'bingbu', action: 'lecture', titre: 'Contrôle indépendant pour ATLAS', consigne: 'Recalculer indépendamment les données ISTAT et livrer le contrôle à ATLAS dans data/atlas/idle-it.', nom: '', directive: '', bureau: 'bases', parent: '', fonction: '' },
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
