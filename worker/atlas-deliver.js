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

async function villeAtlasWriteDelivery(db, { theme, zone, value, unit, measuredAt, source, bureau, agentId, tache = null, tacheTitre = '', extra = {} }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('valeur non numérique : aucune livraison inventée')
  if (!theme || !unit || !measuredAt || !source?.name || !agentId) throw Error('livraison incomplète')
  if (!zone || (!zone.country && !zone.lat && !zone.lon && !zone.geometry)) throw Error('zone absente')
  const org = villeOrg()
  const agent = await getPersonnage(db, agentId)
  if (!agent) throw Error('agent inconnu : ' + agentId)
  const b = org.bureaux.find(x => x.id === (bureau || agent.office)) || org.bureaux.find(x => x.id === agent.office)
  const now = new Date().toISOString()
  const date = villeAtlasDay(measuredAt)
  const id = `idle-${agent.office}-${villeAtlasSlug(unit)}-${villeAtlasSlug(zone.country || 'zz')}${zone.region ? '-' + villeAtlasSlug(zone.region) : ''}-${date}`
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

async function villeAtlasRoleDeliveries(db, env, { tacheId, tacheTitre = '', role, texte = '' }) {
  const out = []
  const write = async opts => {
    const r = await villeAtlasWriteDelivery(db, { ...opts, agentId: role, tache: tacheId, tacheTitre })
    out.push(r)
  }
  const release = () => JSON.parse(files['/data/it-release.json'])
  const releaseAt = () => {
    const at = release()?.report?.at
    if (!at || !Number.isFinite(Date.parse(at))) throw Error('date de relevé ISTAT absente')
    return new Date(at).toISOString()
  }
  if (role === 'hubu') {
    const istat = await villeIstat('18')
    const zone = { country: 'IT', region: '18', label: istat.proof.name }
    const source = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: '2026-12-16' }
    const measuredAt = releaseAt()
    for (const [unit, value] of [['pharmacies', istat.proof.pharmacies], ['parapharmacies', istat.proof.parapharmacies], ['communes', istat.proof.communes]]) {
      await write({ theme: 'sante', zone, value, unit, measuredAt, source, bureau: 'analyses' })
    }
  }
  if (role === 'bingbu') {
    const raw = JSON.parse(files['/data/it-health.json'])
    const coverage = pharmacyCoverage(raw).regions['18']
    if (!coverage || !Number.isFinite(coverage.value)) throw Error('recalcul indépendant indisponible pour la région 18')
    const rows = raw.filter(([k, r, c]) => r === '18' && (k === 0 || k === 1) && /^\d{6}$/.test(c))
    const withPharmacy = new Set(rows.filter(x => x[0] === 0).map(x => x[2])).size
    if (withPharmacy + coverage.value !== coverage.groups) throw Error('recalcul indépendant incohérent')
    const measuredAt = releaseAt()
    const zone = { country: 'IT', region: '18', label: release().rows.find(r => r.it_regione === '18')?.name || '18' }
    const source = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT (recalcul indépendant)', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: '2026-12-16' }
    await write({ theme: 'sante', zone, value: coverage.value, unit: 'communes sans pharmacie', measuredAt, source, bureau: 'bases' })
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
