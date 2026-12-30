// Idle City · Orchestration — la hiérarchie distribue une tâche réelle à la fois.
// Un ordre (Taizi) → un plan (Zhongshu) → une revue (Menxia) → des tâches d'agents
// (Shangshu, une seule active par agent, couple zone/source/mesure unique) → des livraisons
// neuves rattachées à la tâche, à l'agent, au bureau, à la zone, à la source et à la mesure.
// Une tâche ne peut pas être terminée sans livraison neuve vérifiée.

const ORCH_ETATS_ACTIFS = ['planifiee', 'distribuee', 'en_cours']
const ORCH_ETATS_FINIS = ['terminee', 'bloquee', 'annulee']

function villeOrchParse(value, fallback = null) {
  try { return value ? JSON.parse(value) : fallback } catch { return fallback }
}

function villeOrchContexte(db) {
  return (async () => {
    const org = villeOrg()
    const chars = await getPersonnages(db)
    const equipeRows = await villeEquipeRows(db)
    return {
      org,
      chars,
      names: new Map(chars.map(c => [c.id, c.name || c.id])),
      equipe: new Map(equipeRows.map(r => [r.agent, r])),
      bureauLabel: id => org.bureaux.find(b => b.id === id)?.label || id || null,
    }
  })()
}

function villeOrchZoneDeTache(row) {
  const z = villeOrchParse(row.zone, null)
  if (!z || typeof z !== 'object') return { key: null, zone: null }
  if (!z.country && z.key) {
    // Zone de lot du cahier ou de mission : identifiant propre, hors catalogue ATLAS, sans charger le relevé.
    if (['lot', 'mission'].includes(z.type) || ['lot', 'mission'].includes(z.scope)) return { key: String(z.key), zone: z }
    try {
      const entry = villeAtlasZoneCatalog().find(e => e.key === z.key)
      if (entry) return { key: entry.key, zone: entry.zone }
    } catch {}
    return { key: String(z.key), zone: null }
  }
  const direct = villeAtlasZoneKey(z)
  try {
    const catalog = villeAtlasZoneCatalog()
    // Une zone pays porte la clé « code:country » au catalogue (sans le code répété).
    const entry = catalog.find(e => e.key === direct) || catalog.find(e => e.key === z.key) ||
      ((z.scope === 'country' || z.type === 'country') ? catalog.find(e => e.key === `${z.country}:country`) : null)
    if (entry) return { key: entry.key, zone: entry.zone }
  } catch {}
  return { key: direct, zone: z }
}

function villeOrchTacheView(row, ctx) {
  const mesures = villeOrchParse(row.mesures, [])
  const z = villeOrchZoneDeTache(row)
  const zone = z.zone ? {
    key: z.key, label: z.zone.label || '', title: villeAtlasZoneTitle({ zone: z.zone }),
    country: z.zone.country || '', type: String(z.zone.type || z.zone.scope || 'zone'), code: String(z.zone.code ?? z.zone.region ?? ''),
  } : (z.key ? { key: z.key, label: z.key, title: z.key, country: '', type: 'zone', code: '' } : null)
  let livraisons = []
  try { const parsed = JSON.parse(row.livraison || '[]'); livraisons = Array.isArray(parsed) ? parsed : (row.livraison ? [row.livraison] : []) } catch { livraisons = row.livraison ? [row.livraison] : [] }
  const eq = ctx.equipe.get(row.agent) || null
  return {
    id: row.id, ordre: row.ordre ?? null, titre: row.titre || '', objectif: row.objectif || '',
    bureau: row.bureau, bureau_label: ctx.bureauLabel(row.bureau),
    agent: row.agent, agent_nom: ctx.names.get(row.agent) || row.agent, mission: eq?.mission || null, mission_label: eq?.mission_label || null,
    zone, zone_key: z.key || null,
    source: row.source || null, mesure: row.mesure || '', mesures: Array.isArray(mesures) ? mesures : [],
    livrable: row.livrable || '', outil: row.outil || 'edict',
    etat: row.etat, actif: ORCH_ETATS_ACTIFS.includes(row.etat),
    livraison: livraisons[0] || null, livraisons, motif: row.motif || null,
    cree: row.cree, distribue: row.distribue ?? null, debut: row.debut ?? null, fin: row.fin ?? null, maj: row.maj,
  }
}

function villeOrchUnitsIntersect(a = [], b = []) {
  const sa = new Set((a || []).map(villeAtlasTexteNorm).filter(Boolean))
  for (const u of (b || []).map(villeAtlasTexteNorm)) if (u && sa.has(u)) return true
  return false
}

function villeOrchMesuresArray(data) {
  const list = Array.isArray(data.mesures) ? data.mesures : (data.mesure ? String(data.mesure).split(/\s*[;,]\s*/) : [])
  return [...new Set(list.map(x => String(x || '').trim()).filter(Boolean))]
}

// Rôle de mesure effectif : l'identifiant historique du ministère, ou le rôle métier
// porté par un agent recruté par le RH (roleMesure). Aucune liste de rôles en dur.
async function villeOrchRoleMesure(db, agentId) {
  const ch = await getPersonnage(db, agentId).catch(() => null)
  return String(ch?.roleMesure || ch?.atlasRole || '').trim() || null
}

async function villeTacheAgentCreer(db, data = {}) {
  const now = Number.isFinite(data.now) ? data.now : Date.now()
  const agent = EDICT_ALIAS(data.agent || data.role || '')
  const titre = String(data.titre || '').trim().slice(0, 180)
  if (!agent) return { ok: false, raison: 'agent manquant' }
  if (!titre) return { ok: false, raison: 'titre manquant' }
  const mesures = villeOrchMesuresArray(data)
  if (!mesures.length) return { ok: false, raison: 'aucune mesure cible : une tâche doit porter une mesure réelle' }
  const eq = await sql(db, 'SELECT * FROM ville_equipe WHERE agent=?', agent).first()
  const ch = await getPersonnage(db, agent)
  if (!eq || eq.statut !== 'actif' || !ch) return { ok: false, raison: `agent « ${agent} » retiré ou hors équipe : aucune tâche distribuée` }
  const bureau = eq.bureau
  const mesuresNorm = mesures.map(villeAtlasTexteNorm)
  // Un seul couple (zone, source, mesure) actif : deux tâches actives ne peuvent pas
  // mesurer la même chose sur la même zone depuis la même source.
  const zoneEntry = data.zoneKey || data.zone
  let zoneInfo = null
  let zoneKey = null
  if (typeof data.zoneKey === 'string' && data.zoneKey) {
    zoneKey = data.zoneKey
    try {
      const entry = villeAtlasZoneCatalog().find(e => e.key === zoneKey)
      if (entry) zoneInfo = villeAtlasSlimZone(entry.zone)
    } catch {}
  } else if (data.zone && typeof data.zone === 'object') {
    zoneKey = villeAtlasZoneKey(data.zone)
    zoneInfo = villeAtlasSlimZone(data.zone)
  }
  if (!zoneKey) return { ok: false, raison: 'zone cible manquante' }
  if (!zoneInfo) zoneInfo = { key: zoneKey }
  const sourceKeys = (Array.isArray(data.sourceKeys) && data.sourceKeys.length ? data.sourceKeys : String(data.source || '').split(/\s*;\s*/)).map(x => String(x || '').trim()).filter(Boolean)
  if (!sourceKeys.length) return { ok: false, raison: 'source cible manquante : une tâche doit citer sa source' }
  const source = sourceKeys.join(' ; ')
  const zoneJson = JSON.stringify(zoneInfo)
  const activeRows = (await sql(db, `SELECT * FROM ville_taches_agents WHERE etat IN ('planifiee','distribuee','en_cours')`).all()).results
  const mine = activeRows.find(r => r.agent === agent)
  if (mine) return { ok: false, raison: `agent ${agent} déjà occupé par la tâche n°${mine.id} « ${mine.titre} » (une seule tâche active par agent)`, tacheActive: mine.id }
  for (const row of activeRows) {
    const rz = villeOrchZoneDeTache(row)
    if (rz.key !== zoneKey) continue
    const rSrc = String(row.source || '').split(/\s*;\s*/).map(x => String(x || '').trim()).filter(Boolean)
    if (!sourceKeys.some(k => rSrc.includes(k))) continue
    const rMes = villeOrchMesuresArray({ mesures: villeOrchParse(row.mesures, []) })
    const rNorm = new Set(rMes.map(villeAtlasTexteNorm))
    if (mesuresNorm.some(u => rNorm.has(u))) {
      return { ok: false, raison: `couple (zone, source, mesure) déjà tenu par ${row.agent} sur la tâche n°${row.id} « ${row.titre} »`, tacheActive: row.id }
    }
  }
  const mesureTexte = mesures.join(', ')
  const livrable = String(data.livrable || `Livraisons ATLAS neuves (${mesureTexte}) pour ${zoneInfo.label || zoneKey}`).slice(0, 300)
  const objectif = String(data.objectif || data.consigne || data.titre || '').slice(0, 800)
  let ins
  try {
    ins = await sql(db, `INSERT INTO ville_taches_agents(ordre,titre,objectif,bureau,agent,zone,source,mesure,mesures,livrable,outil,etat,motif,cree,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'planifiee',?,?,?)`,
      data.ordre ?? null, titre, objectif, bureau, agent, zoneJson, source, mesureTexte, JSON.stringify(mesures),
      livrable, 'edict', data.motif || null, now, now).run()
  } catch (error) {
    const msg = String(error?.message || error)
    if (/UNIQUE|constraint/i.test(msg)) return { ok: false, raison: 'conflit d’unicité : un agent n’a qu’une tâche active et un couple (zone, source, mesure) n’appartient qu’à une tâche active' }
    throw error
  }
  const row = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', ins.meta.last_row_id).first()
  const ctx = await villeOrchContexte(db)
  return { ok: true, tache: villeOrchTacheView(row, ctx) }
}

async function villeTacheAgentDistribuer(db, id, { par = 'shangshu', now = Date.now() } = {}) {
  const row = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, raison: 'tâche inconnue' }
  if (row.etat === 'distribuee' || row.etat === 'en_cours') {
    const outbox = await sql(db, "SELECT * FROM ville_outbox WHERE source_id=?", 'tache:' + row.id).first().catch(() => null)
    return { ok: true, deja: true, tache: row, outil: 'edict', outbox: outbox ? villeOutboxRowView(outbox) : null }
  }
  if (row.etat !== 'planifiee') return { ok: false, raison: `tâche n°${row.id} déjà ${row.etat} : distribution impossible` }
  const eq = await sql(db, 'SELECT * FROM ville_equipe WHERE agent=?', row.agent).first()
  if (!eq || eq.statut !== 'actif') return { ok: false, raison: `agent ${row.agent} retiré ou hors équipe : distribution refusée` }
  // Distribution par les droits existants : le poste de l'agent doit exister et accorder l'outil edict.
  const droit = await villeDroitsVerifier(db, row.agent, 'edict', { contexte: `distribution tâche n°${row.id}`, par })
  if (!droit.ok) return { ok: false, raison: droit.motif || 'droits insuffisants pour la distribution' }
  await sql(db, "UPDATE ville_taches_agents SET etat='distribuee',distribue=?,maj=?,motif=NULL WHERE id=?", now, now, row.id).run()
  const updated = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', row.id).first()
  const ctx = await villeOrchContexte(db)
  const view = villeOrchTacheView(updated, ctx)
  const zone = view.zone ? { key: view.zone.key, country: view.zone.country, type: view.zone.type, code: view.zone.code, label: view.zone.label, title: view.zone.title } : null
  const contenu = [
    `# Tâche n°${row.id} · ${row.titre}`, '',
    `- Ordre parent : ${row.ordre != null ? 'n°' + row.ordre : '—'}`,
    `- Agent : ${ctx.names.get(row.agent) || row.agent} (${row.agent}) · bureau ${ctx.bureauLabel(row.bureau)} (${row.bureau})`,
    `- Mission : ${eq.mission_label} (${eq.mission})`,
    `- Objectif : ${row.objectif || '—'}`,
    `- Zone cible : ${view.zone ? view.zone.title + ' [' + view.zone.key + ']' : '—'}`,
    `- Source cible : ${row.source || '—'}`,
    `- Mesures attendues : ${(view.mesures || []).join(', ') || '—'}`,
    `- Livrable attendu : ${row.livrable || '—'}`,
    `- Outil de distribution : edict (droits vérifiés sur le poste de ${row.agent})`,
    `- Distribuée le : ${new Date(now).toISOString()} par ${par}`, '',
    `La tâche ne peut être terminée que par une livraison neuve rattachée à cette tâche, cet agent, ce bureau, cette zone, cette source et cette mesure.`, '',
  ].join('\n')
  const outbox = await villeOutboxDeposer(db, {
    bureau: row.bureau, nom: `tache-${row.id}-distribution.md`, contenu, type: 'text/markdown',
    agent: row.agent, agentNom: ctx.names.get(row.agent) || row.agent, tache: row.ordre ?? null,
    zone, mesure: { texte: row.mesure, mesures: view.mesures }, source: row.source, sourceId: 'tache:' + row.id,
  }).catch(() => null)
  return { ok: true, tache: view, outil: 'edict', outbox }
}

async function villeOrchLivraisonRow(db, livraisonId) {
  const id = String(livraisonId || '').trim()
  if (!id) return null
  try { return await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at,contenu FROM ville_livraisons WHERE id=?', id).first() } catch { return null }
}

// Termine une tâche uniquement avec une livraison neuve vérifiable, rattachée à la tâche,
// à l'agent, au bureau, à la zone, à la source et à la mesure. Anti-réutilisation incluse.
async function villeTacheAgentTerminer(db, id, livraisonIds, { now = Date.now() } = {}) {
  const row = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, raison: 'tâche inconnue' }
  if (!ORCH_ETATS_ACTIFS.includes(row.etat)) return { ok: false, raison: `tâche n°${row.id} déjà ${row.etat}` }
  const ids = (Array.isArray(livraisonIds) ? livraisonIds : [livraisonIds]).map(x => String(x || '').trim()).filter(Boolean)
  if (!ids.length) return { ok: false, raison: 'aucune livraison neuve : une tâche ne peut pas être marquée finie sans livraison neuve' }
  const tz = villeOrchZoneDeTache(row)
  const tUnits = new Set(villeOrchMesuresArray({ mesures: villeOrchParse(row.mesures, []) }).map(villeAtlasTexteNorm))
  const tSources = String(row.source || '').split(/\s*;\s*/).map(x => String(x || '').trim()).filter(Boolean)
  const otherDone = (await sql(db, "SELECT id,livraison FROM ville_taches_agents WHERE etat='terminee' AND id<>?", row.id).all()).results
  const used = new Set()
  for (const r of otherDone) {
    try {
      const list = JSON.parse(r.livraison || '[]')
      for (const x of (Array.isArray(list) ? list : [r.livraison])) if (x) used.add(String(x))
    } catch { if (r.livraison) used.add(String(r.livraison)) }
  }
  const verifiees = []
  for (const lid of ids) {
    if (used.has(lid)) return { ok: false, raison: `livraison ${lid} déjà utilisée par une autre tâche terminée` }
    const liv = await villeOrchLivraisonRow(db, lid)
    if (!liv) return { ok: false, raison: `livraison inconnue : ${lid}` }
    const cls = villeAtlasEstCompteurInterne({ id: liv.id, unite: liv.unite })
    if (cls.compteur) return { ok: false, raison: `livraison refusée : ${cls.raison}` }
    if (liv.agent !== row.agent) return { ok: false, raison: `livraison ${lid} d'un autre agent (${liv.agent} au lieu de ${row.agent})` }
    if ((liv.bureau || '') !== row.bureau) return { ok: false, raison: `livraison ${lid} d'un autre bureau (${liv.bureau} au lieu de ${row.bureau})` }
    if (Number(liv.tache_agent) !== Number(row.id)) return { ok: false, raison: `livraison ${lid} non rattachée à la tâche n°${row.id} (tache_agent=${liv.tache_agent ?? '—'})` }
    if (row.ordre != null && Number(liv.tache) !== Number(row.ordre)) return { ok: false, raison: `livraison ${lid} rattachée à un autre ordre (${liv.tache ?? '—'} au lieu de ${row.ordre})` }
    if (row.ordre == null && liv.tache != null) return { ok: false, raison: `livraison ${lid} rattachée à un ordre inattendu` }
    const lz = villeOrchParse(liv.zone, {})
    const lKey = villeAtlasZoneKey(lz)
    let lKeyNorm = lKey
    try {
      const cat = villeAtlasZoneCatalog()
      const le = cat.find(e => e.key === lKey) || cat.find(e => e.key === lz.key) ||
        ((lz.scope === 'country' || lz.type === 'country') ? cat.find(e => e.key === `${lz.country}:country`) : null)
      if (le) lKeyNorm = le.key
    } catch {}
    if (tz.key && lKeyNorm !== tz.key) return { ok: false, raison: `livraison ${lid} sur une autre zone (${lKeyNorm} au lieu de ${tz.key})` }
    const lSrc = villeOrchParse(liv.source, {})
    const lSrcKey = villeAtlasSourceKey(lSrc)
    if (!tSources.some(s => villeAtlasTexteNorm(s) === villeAtlasTexteNorm(lSrcKey))) return { ok: false, raison: `livraison ${lid} d'une autre source (${lSrcKey || '—'} au lieu de ${row.source})` }
    if (!tUnits.has(villeAtlasTexteNorm(liv.unite))) return { ok: false, raison: `livraison ${lid} d'une autre mesure (${liv.unite} hors de ${row.mesure})` }
    if (Number(liv.at) < Number(row.cree)) return { ok: false, raison: `livraison ${lid} antérieure à la création de la tâche : pas une livraison neuve` }
    if (!villeAtlasProvenanceOk(lSrc)) return { ok: false, raison: `livraison ${lid} sans provenance (source, URL ou fichier)` }
    verifiees.push(liv)
  }
  const list = verifiees.map(l => l.id)
  await sql(db, "UPDATE ville_taches_agents SET etat='terminee',livraison=?,fin=?,maj=?,motif=NULL WHERE id=?", JSON.stringify(list), now, now, row.id).run()
  const updated = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', row.id).first()
  const ctx = await villeOrchContexte(db)
  return { ok: true, tache: villeOrchTacheView(updated, ctx), livraisons: list }
}

async function villeTacheAgentMarquerBloquee(db, id, motif, { now = Date.now() } = {}) {
  await sql(db, "UPDATE ville_taches_agents SET etat='bloquee',motif=?,fin=?,maj=? WHERE id=? AND etat IN ('planifiee','distribuee','en_cours')",
    String(motif || 'bloquée').slice(0, 500), now, now, Number(id)).run()
  const row = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, raison: 'tâche inconnue' }
  const ctx = await villeOrchContexte(db)
  return { ok: true, tache: villeOrchTacheView(row, ctx) }
}

// Exécute une tâche : distribution (droits + OUTBOX), mesure réelle par le ministère,
// livraison neuve liée, puis terminaison vérifiée.
async function villeTacheAgentExecuter(db, env, id, { now = Date.now(), par = 'shangshu' } = {}) {
  let row = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, raison: 'tâche inconnue', livraisons: [] }
  if (ORCH_ETATS_FINIS.includes(row.etat)) return { ok: false, raison: `tâche n°${row.id} déjà ${row.etat}`, livraisons: [], tache: row }
  if (row.etat === 'planifiee') {
    const dist = await villeTacheAgentDistribuer(db, row.id, { par, now })
    if (!dist.ok) {
      await villeTacheAgentMarquerBloquee(db, row.id, dist.raison, { now })
      return { ok: false, raison: dist.raison, livraisons: [], tache: dist.tache || null }
    }
  }
  await sql(db, "UPDATE ville_taches_agents SET etat='en_cours',debut=COALESCE(debut,?),maj=? WHERE id=?", now, now, row.id).run()
  row = await sql(db, 'SELECT * FROM ville_taches_agents WHERE id=?', row.id).first()
  const ctx = await villeOrchContexte(db)
  const role = row.agent
  const roleMesure = (await villeOrchRoleMesure(db, role)) || role
  const tz = villeOrchZoneDeTache(row)
  const mesures = villeOrchMesuresArray({ mesures: villeOrchParse(row.mesures, []) })
  const fail = async (raison) => {
    await villeTacheAgentMarquerBloquee(db, row.id, raison, { now: Date.now() })
    await villeMarkActivity(db, role, { status: 'blocked', action: `Tâche n°${row.id} · ${row.titre}`.slice(0, 180), detail: raison, ok: false, kind: 'cycle', extra: { tache: row.ordre, tache_agent: row.id, zone: tz.key } }).catch(() => {})
    return { ok: false, raison, livraisons: [], tache: null }
  }
  if (!villeAtlasDeliveryRoles().includes(roleMesure)) return fail(`aucun livrable mesurable pour ${role} (${roleMesure}) : sa mission n'est pas de mesurer une source`)
  if (!tz.key) return fail('zone cible absente ou illisible')
  let entry = null
  try { entry = villeAtlasZoneCatalog().find(e => e.key === tz.key) || null } catch {}
  if (!entry) return fail(`zone ${tz.key} hors catalogue des sources datées`)
  await villeMarkActivity(db, role, { status: 'working', action: `Tâche n°${row.id} · ${row.titre}`.slice(0, 180), detail: row.objectif || '', kind: 'cycle', extra: { tache: row.ordre, tache_agent: row.id, zone: tz.key } }).catch(() => {})
  let out = []
  try {
    out = await villeAtlasRoleDeliveries(db, env, {
      tacheId: row.ordre ?? null, tacheTitre: row.titre, role: roleMesure, agentId: role, texte: row.objectif || '',
      zoneKey: tz.key, strictZone: true, onlyMissing: false, units: mesures, tacheAgent: row.id,
    })
  } catch (error) {
    return fail('échec de mesure : ' + String(error?.message || error).slice(0, 240))
  }
  const fraiches = out.filter(d => d?.neuve && d?.record)
  if (!fraiches.length) return fail(`aucune livraison neuve pour ${role} sur ${tz.key} (${mesures.join(', ')}) : mesure déjà livrée aujourd'hui ou source absente`)
  const fin = await villeTacheAgentTerminer(db, row.id, fraiches.map(d => d.id), { now: Date.now() })
  if (!fin.ok) return fail(fin.raison)
  const livraisons = fraiches.map(d => ({
    id: d.id, theme: d.record.theme, zone: { ...villeAtlasSlimZone(d.record.zone), key: d.record.zone?.key || villeAtlasZoneKey(d.record.zone) }, value: d.record.value, unit: d.record.unit,
    measuredAt: d.record.measuredAt, source: d.record.source, agent: d.record.agent, task: d.record.task, fichier: d.file, bureau: row.bureau,
  }))
  const line = `${role} · ${row.titre} : ${livraisons.map(l => `${l.value} ${l.unit} (${l.zone?.label || tz.zone?.label || tz.key})`).join(' ; ')} · ${livraisons.length} livraison(s) neuve(s) → ${fraiches.map(d => d.file).join(', ')}`
  await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
    role, 'autonome', row.outil || 'edict',
    JSON.stringify({ tache: row.ordre ?? null, tache_agent: row.id, zone: tz.key, mesures, livraisons: livraisons.map(l => l.id) }).slice(0, 1000),
    line.slice(0, 900), 1, Date.now(), Math.max(0, Date.now() - now)).run()
  await villeMarkActivity(db, role, { status: 'done', action: `Livraison · tâche n°${row.id}`.slice(0, 180), detail: line, kind: 'cycle', extra: { tache: row.ordre, tache_agent: row.id, zone: tz.key, livraisons: livraisons.map(l => l.id) } }).catch(() => {})
  return { ok: true, tache: fin.tache, livraisons, texte: line, entry }
}

// Plan concret pour une zone : une tâche par ministère qui a des mesures manquantes.
function villeOrchSourceKeysPourMesures(entry, measures = []) {
  const keys = new Set()
  for (const m of measures) {
    const src = m.sourceKind && entry.sources?.[m.sourceKind] ? entry.sources[m.sourceKind] : entry.source
    const key = src ? (src.file || src.dataset || src.name || src.url) : ''
    if (key) keys.add(String(key))
  }
  if (!keys.size && entry.source) {
    const src = entry.source
    const key = src.file || src.dataset || src.name || src.url
    if (key) keys.add(String(key))
  }
  return [...keys]
}

function villeOrchMesuresManquantes(entry, deliveredIds = null) {
  let delivered = deliveredIds
  if (!delivered) return null
  return entry.measures.filter(m => !delivered.has(villeAtlasDeliveryId(m.office, m.unit, entry.zone, m.measuredAt || entry.measuredAt)))
}

async function villeOrchDeliveredIds(db) {
  return new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
}

function villeOrchPlanPourZone(entry, eqMap, deliveredIds) {
  if (!entry) return []
  const missing = entry.measures.filter(m => !deliveredIds.has(villeAtlasDeliveryId(m.office, m.unit, entry.zone, m.measuredAt || entry.measuredAt)))
  const items = []
  const zoneRef = `${entry.zone.label || entry.zone.code || entry.zone.country} (${entry.zone.code || entry.zone.region || entry.zone.country})`
  const files = (() => { try { return villeAtlasFiles(entry).join(' ; ') } catch { return '' } })()
  const roles = [...new Set(missing.map(m => m.role).filter(Boolean))]
  for (const role of roles) {
    const list = missing.filter(m => m.role === role)
    if (!list.length) continue
    const eq = eqMap?.get(role) || null
    if (!eq || eq.statut !== 'actif') continue
    const units = [...new Set(list.map(m => m.unit))]
    const sourceKeys = villeOrchSourceKeysPourMesures(entry, list)
    items.push({
      role, agent: role, action: 'lecture', bureau: eq.bureau,
      titre: `${zoneRef} · ${units.join(', ')}`,
      consigne: `Lire ${files || sourceKeys.join(' ; ')} pour ${zoneRef} et livrer ${units.join(', ')} à ATLAS (${list.length} mesure(s) manquante(s)).`,
      objectif: `Mesurer ${units.join(', ')} pour ${zoneRef} depuis ${sourceKeys.join(' ; ')} et livrer un fichier ATLAS daté.`,
      zoneKey: entry.key,
      mesures: units, sourceKeys, source: sourceKeys.join(' ; '),
      livrable: `${list.length} livraison(s) ATLAS neuve(s) dans data/atlas/idle-it (${units.join(', ')})`,
      outil: 'edict', nom: '', directive: '', parent: '', fonction: '',
    })
  }
  return items
}

async function villeOrchCreerTacheItem(db, { ordre = null, item, entry = null, zoneKey = null, texte = '', now = Date.now() } = {}) {
  const ctx = await villeOrchContexte(db)
  const assigned = EDICT_ALIAS(item?.agent || item?.role || '')
  const eq = ctx.equipe.get(assigned) || null
  if (!eq || eq.statut !== 'actif') return { ok: false, raison: `agent « ${assigned} » retiré ou hors équipe : aucune tâche créée` }
  const role = EDICT_ALIAS(item?.role || await villeOrchRoleMesure(db, assigned) || assigned)
  let cat = entry
  if (!cat) {
    const key = item?.zoneKey || zoneKey || null
    if (key) { try { cat = villeAtlasZoneCatalog().find(e => e.key === key) || null } catch {} }
  }
  if (!cat) return { ok: false, raison: 'zone cible absente du catalogue : aucun livrable réel possible' }
  if (!villeAtlasDeliveryRoles().includes(role)) return { ok: false, raison: `${role} ne mesure aucune source : aucun livrable réel pour cette tâche` }
  const roleMeasures = cat.measures.filter(m => m.role === role)
  if (!roleMeasures.length) return { ok: false, raison: `aucune mesure ${role} sur ${cat.zone.label || cat.zone.code || cat.zone.country}` }
  const delivered = await villeOrchDeliveredIds(db)
  const missingRole = roleMeasures.filter(m => !delivered.has(villeAtlasDeliveryId(m.office, m.unit, cat.zone, m.measuredAt || cat.measuredAt)))
  const asked = Array.isArray(item?.mesures) && item.mesures.length ? item.mesures.map(villeAtlasTexteNorm) : null
  let chosen = missingRole
  if (asked) chosen = missingRole.filter(m => asked.includes(villeAtlasTexteNorm(m.unit)))
  if (!chosen.length) return { ok: false, raison: `aucune mesure manquante pour ${role} sur ${cat.zone.label || cat.zone.code} (déjà livrée aujourd'hui)` }
  // Une mesure déjà tenue par une tâche active sur la même zone et la même source
  // reste à cette tâche : le nouvel agent prend les autres mesures libres.
  const activeRows = (await sql(db, "SELECT agent,zone,source,mesures FROM ville_taches_agents WHERE etat IN ('planifiee','distribuee','en_cours')").all()).results || []
  const baseSources = new Set(villeOrchSourceKeysPourMesures(cat, chosen).map(villeAtlasTexteNorm))
  const tenues = new Set()
  for (const r of activeRows) {
    const rz = villeOrchZoneDeTache(r)
    if (rz.key !== cat.key) continue
    const rSrc = String(r.source || '').split(/\s*;\s*/).map(x => villeAtlasTexteNorm(x)).filter(Boolean)
    if (!rSrc.some(k => baseSources.has(k))) continue
    for (const u of villeOrchMesuresArray({ mesures: villeOrchParse(r.mesures, []) })) tenues.add(villeAtlasTexteNorm(u))
  }
  if (tenues.size) chosen = chosen.filter(m => !tenues.has(villeAtlasTexteNorm(m.unit)))
  if (!chosen.length) return { ok: false, raison: `mesures ${role} de ${cat.zone.label || cat.zone.code} déjà tenues par une tâche active` }
  const units = [...new Set(chosen.map(m => m.unit))]
  const sourceKeys = villeOrchSourceKeysPourMesures(cat, chosen)
  const titre = String(item?.titre || `${cat.zone.label || cat.zone.code || cat.zone.country} · ${units.join(', ')}`).slice(0, 180)
  const res = await villeTacheAgentCreer(db, {
    ordre, titre, bureau: eq.bureau, agent: assigned,
    objectif: item?.objectif || item?.consigne || texte || titre,
    zoneKey: cat.key, zone: cat.zone, sourceKeys, source: sourceKeys.join(' ; '), mesures: units,
    livrable: item?.livrable || `${chosen.length} livraison(s) ATLAS neuve(s) (${units.join(', ')})`, outil: 'edict', now,
  })
  if (!res.ok) return res
  return { ...res, entry: cat, mesures: units, sourceKeys }
}

async function villeOrchExecuterItem(db, env, { ordre = null, item, entry = null, zoneKey = null, texte = '', par = 'shangshu', now = Date.now() } = {}) {
  const role = EDICT_ALIAS(item?.agent || item?.role || '')
  const titre = item?.titre || role
  const created = await villeOrchCreerTacheItem(db, { ordre, item, entry, zoneKey, texte, now })
  if (!created.ok) {
    const collision = /déjà occupé|déjà tenu|conflit d’unicité|conflit d'unicité/i.test(String(created.raison || ''))
    return { ok: false, attente: collision, tacheActive: created.tacheActive ?? null, role, titre, action: item?.action || 'lecture', texte: created.raison, tacheId: null, livraisons: [] }
  }
  const exec = await villeTacheAgentExecuter(db, env, created.tache.id, { now, par })
  if (!exec.ok) return { ok: false, role, titre, action: item?.action || 'lecture', texte: exec.raison, tacheId: created.tache.id, livraisons: [] }
  return { ok: true, role, titre, action: item?.action || 'lecture', texte: exec.texte, tacheId: created.tache.id, livraisons: exec.livraisons, entry: exec.entry }
}

// Besoins réels : zones sans mesure, sources non intégrées, tâches ouvertes.
async function villeOrchBesoins(db, plan = null) {
  const catalog = (() => { try { return villeAtlasZoneCatalog() } catch { return [] } })()
  const delivered = await villeOrchDeliveredIds(db)
  const pending = plan?.pending || await villeAtlasPendingZones(db, delivered)
  const rows = (await sql(db, 'SELECT id,source FROM ville_livraisons').all()).results
  const deliveredSources = new Set()
  for (const r of rows) {
    try {
      const s = JSON.parse(r.source || '{}')
      const k = villeAtlasSourceKey(s)
      if (k) deliveredSources.add(k)
    } catch {}
  }
  const sourceMap = new Map()
  for (const entry of catalog) {
    const list = [entry.source, ...Object.values(entry.sources || {})].filter(Boolean)
    for (const src of list) {
      const key = src.file || src.dataset || src.name || src.url
      if (!key) continue
      const cur = sourceMap.get(key) || { key, name: src.name || '', dataset: src.dataset || '', file: src.file || '', url: villeAtlasSourceUrl(src), releve: src.releve || '', zones: new Set(), mesures: 0 }
      cur.zones.add(entry.key)
      cur.mesures += entry.measures.length
      sourceMap.set(key, cur)
    }
  }
  const sourcesNonIntegrees = [...sourceMap.values()].filter(s => !deliveredSources.has(s.key)).map(s => ({ ...s, zones: s.zones.size })).sort((a, b) => String(a.key).localeCompare(String(b.key)))
  const tachesOuvertes = (await sql(db, "SELECT * FROM ville_taches_agents WHERE etat IN ('planifiee','distribuee','en_cours') ORDER BY id").all()).results
  const fileHierarchie = typeof villeHierarchyFileOuverte === 'function'
    ? await villeHierarchyFileOuverte(db).catch(() => null)
    : null
  const zoneKeysLivrees = new Set()
  for (const r of rows) { try { zoneKeysLivrees.add(villeAtlasZoneKey(JSON.parse(r.zone || '{}'))) } catch {} }
  const zonesSansAucuneMesure = catalog.filter(e => !zoneKeysLivrees.has(e.key)).length
  return {
    at: Date.now(),
    pending, zonesSansMesure: pending.length, zonesSansAucuneMesure,
    mesuresAttendues: pending.reduce((n, z) => n + (z.missing?.length || 0), 0),
    sourcesNonIntegrees, tachesOuvertes,
    tachesHierarchie: fileHierarchie?.taches || [],
    tachesHierarchieTotal: fileHierarchie?.total || 0,
    tachesHierarchieOuvertes: fileHierarchie?.ouvertes || 0,
    tachesHierarchiePlanifiees: (Number(fileHierarchie?.planifiees) || 0) + (Number(fileHierarchie?.sousTachesPlanifiees) || 0),
    tachesHierarchieExecutables: fileHierarchie?.executables || 0,
    tachesHierarchieParBureau: fileHierarchie?.parBureau || {},
    sousTachesHierarchiePlanifiees: fileHierarchie?.sousTachesPlanifiees || 0,
  }
}

function villeOrchLivraisonCompact(row, ctx) {
  const z = villeOrchParse(row.zone, {})
  const s = villeOrchParse(row.source, {})
  const zoneKey = z.key && !z.country ? String(z.key) : villeAtlasZoneKey(z)
  const agent = ctx.chars.find(c => c.id === row.agent) || null
  return {
    id: row.id, theme: row.theme, value: row.valeur, unit: row.unite, measuredAt: row.mesure_le,
    writtenAt: Number.isFinite(Number(row.at)) ? new Date(Number(row.at)).toISOString() : null,
    zone: { key: zoneKey, label: z.label || '', title: z.label || z.code || z.country || zoneKey, country: z.country || '', type: String(z.type || z.scope || 'zone'), code: String(z.code ?? z.region ?? '') },
    source: { key: villeAtlasSourceKey(s), name: s.name || '', dataset: s.dataset || '', file: s.file || '', url: villeAtlasSourceUrl(s), releve: s.releve || '' },
    provenance: { source: s.name || s.dataset || s.file || '', url: villeAtlasSourceUrl(s) || null, file: s.file || null, releve: s.releve || null },
    agent: { id: row.agent, name: agent?.name || row.agent, role: agent?.role || '', bureau: row.bureau, actif: agent ? (agent.actif !== false && agent.retire !== true) : false },
    bureau: { id: row.bureau, label: ctx.bureauLabel(row.bureau) },
    task: row.tache != null || row.tache_agent != null
      ? { ...(row.tache != null ? { id: Number(row.tache) } : {}), ...(row.tache_agent != null ? { agentTask: Number(row.tache_agent) } : {}) }
      : null,
    tacheAgent: row.tache_agent != null ? Number(row.tache_agent) : null,
    fichier: row.fichier || '',
  }
}

async function villeOrchLivraisonsNeufs(db, { hours = 24, now = Date.now() } = {}) {
  const cutoff = now - hours * 3600 * 1000
  const rows = (await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at FROM ville_livraisons WHERE at>=? ORDER BY at DESC, id DESC', cutoff).all()).results
  const ctx = await villeOrchContexte(db)
  const seen = new Set()
  const out = []
  for (const row of rows) {
    const cls = villeAtlasEstCompteurInterne({ id: row.id, unite: row.unite })
    if (cls.compteur) continue
    const z = villeOrchParse(row.zone, {})
    const s = villeOrchParse(row.source, {})
    if (!villeAtlasProvenanceOk(s)) continue
    const zoneKey = z.key && !z.country ? String(z.key) : villeAtlasZoneKey(z)
    const key = [zoneKey, villeAtlasSourceKey(s), villeAtlasTexteNorm(row.unite), villeAtlasDay(row.mesure_le)].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    const view = villeOrchLivraisonCompact(row, ctx)
    view.neuve = true
    out.push(view)
  }
  return out
}

async function villeOrchCompteursInternes(db) {
  const rows = (await sql(db, 'SELECT id,unite,at FROM ville_livraisons').all()).results
  const counters = rows.filter(r => villeAtlasEstCompteurInterne({ id: r.id, unite: r.unite }).compteur)
  const cutoff = Date.now() - 24 * 3600 * 1000
  const parUnite = {}
  for (const r of counters) parUnite[r.unite || '—'] = (parUnite[r.unite || '—'] || 0) + 1
  return {
    total: counters.length,
    recentes24h: counters.filter(r => Number(r.at) >= cutoff).length,
    parUnite, unites: Object.keys(parUnite).sort(),
    note: 'Compteurs internes historiques : exclus des livraisons réelles et des livraisons neuves.',
  }
}

function villeOrchTravail(equipeActifs, tachesAgents) {
  const active = tachesAgents.filter(t => t.actif)
  const byAgent = new Map(active.map(t => [t.agent, t]))
  const parAgent = (equipeActifs || []).map(e => {
    const t = byAgent.get(e.agent) || null
    return {
      agent: e.agent, nom: e.nom, bureau: e.bureau, bureau_label: e.bureau_label,
      mission: e.mission, mission_label: e.mission_label,
      tache: t ? { id: t.id, titre: t.titre, objectif: t.objectif, zone: t.zone, source: t.source, mesures: t.mesures, livrable: t.livrable, etat: t.etat } : null,
      objectif: t?.objectif || null, zone: t?.zone || null,
    }
  })
  return { enCours: active, parAgent }
}

async function villeOrchHierarchieTravail(db, { limit = 12 } = {}) {
  const ctx = await villeOrchContexte(db)
  const ordres = (await sql(db, 'SELECT id,titre,ordre,etat,auteur,cree,maj,plan,revue,revue_motif,resultats,rapport,distribution FROM ville_edict_taches ORDER BY id DESC LIMIT ?', limit).all()).results
  const allTasks = (await sql(db, 'SELECT * FROM ville_taches_agents ORDER BY id').all()).results
  const allLivs = (await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at FROM ville_livraisons ORDER BY at DESC, id DESC LIMIT 500').all()).results
  const realLivs = allLivs.filter(r => !villeAtlasEstCompteurInterne({ id: r.id, unite: r.unite }).compteur)
  return ordres.map(o => {
    const tasks = allTasks.filter(t => Number(t.ordre) === Number(o.id)).map(t => villeOrchTacheView(t, ctx))
    const taskIds = new Set(tasks.map(t => t.id))
    const livs = realLivs.filter(l => Number(l.tache) === Number(o.id) || (l.tache_agent != null && taskIds.has(Number(l.tache_agent)))).map(l => villeOrchLivraisonCompact(l, ctx))
    const plan = villeOrchParse(o.plan, [])
    const resultats = villeOrchParse(o.resultats, [])
    return {
      ordre: { id: o.id, titre: o.titre || '', ordre: o.ordre || '', etat: o.etat || '', auteur: o.auteur || '', cree: o.cree, maj: o.maj, revue: o.revue || '', revue_motif: o.revue_motif || '', distribution: villeOrchParse(o.distribution, []) },
      plan: Array.isArray(plan) ? plan : [],
      taches: tasks,
      livraisons: livs,
      rapport: o.rapport || '',
      resultats: Array.isArray(resultats) ? resultats : [],
      progression: { tachesTotal: tasks.length, tachesTerminees: tasks.filter(t => t.etat === 'terminee').length, livraisonsNeufs: livs.length },
    }
  })
}

async function villeOrchestrationVue(db) {
  const equipe = await villeEquipeVue(db)
  const ctx = await villeOrchContexte(db)
  const rows = (await sql(db, `SELECT * FROM ville_taches_agents ORDER BY CASE etat WHEN 'en_cours' THEN 0 WHEN 'distribuee' THEN 1 WHEN 'planifiee' THEN 2 WHEN 'terminee' THEN 3 ELSE 4 END, id DESC LIMIT 160`).all()).results
  const tachesAgents = rows.map(r => villeOrchTacheView(r, ctx))
  const travail = villeOrchTravail(equipe.actifs, tachesAgents)
  const livraisonsNeufs24h = await villeOrchLivraisonsNeufs(db)
  const hierarchieTravail = await villeOrchHierarchieTravail(db)
  const compteursInternes = await villeOrchCompteursInternes(db)
  let besoins = null
  try {
    const b = await villeOrchBesoins(db)
    besoins = {
      at: b.at, zonesSansMesure: b.zonesSansMesure, zonesSansAucuneMesure: b.zonesSansAucuneMesure,
      mesuresAttendues: b.mesuresAttendues, tachesOuvertes: b.tachesOuvertes.length,
      tachesHierarchie: b.tachesHierarchieTotal, tachesHierarchieOuvertes: b.tachesHierarchieOuvertes, tachesHierarchiePlanifiees: b.tachesHierarchiePlanifiees, tachesHierarchieExecutables: b.tachesHierarchieExecutables,
      tachesHierarchieParBureau: b.tachesHierarchieParBureau, sousTachesHierarchiePlanifiees: b.sousTachesHierarchiePlanifiees,
      sourcesNonIntegrees: b.sourcesNonIntegrees.length,
      sourcesNonIntegreesListe: b.sourcesNonIntegrees.slice(0, 12),
    }
  } catch {}
  return { equipe, tachesAgents, travail, livraisonsNeufs24h, hierarchieTravail, compteursInternes, besoins }
}

// ── Activité permanente : tout le travail réel, seul ou en équipe, dans les trois natures ──
// Missionné = ordre de Taizi ou de Jules. Planifié = routine, quart de nuit, cycle autonome.
// Spontané = l'agent agit de lui-même (échange direct, outil appelé hors ordre).
// Chaque entrée porte qui, quoi, pour qui, depuis quand, où ça en est et la production liée.
const ACTIVITE_NATURES = {
  missionne: { label: 'Missionné', aide: 'Ordre de Taizi ou de Jules' },
  planifie: { label: 'Planifié', aide: 'Routine, quart de nuit, cycle' },
  spontane: { label: 'Spontané', aide: 'L’agent décide' },
}
const ACTIVITE_ETATS = {
  recue: 'Reçu', planifiee: 'Planifié', en_revue: 'En revue', rejetee: 'Rejeté', decoupee: 'Découpé',
  distribuee: 'Attribué', attribuee: 'Attribué', en_cours: 'En cours', bloquee: 'Bloqué', terminee: 'Terminé',
  annulee: 'Annulé', pending: 'En attente', done: 'Terminé', running: 'En cours', 'interrompu': 'Interrompu', 'erreur': 'Erreur',
}

function villeActiviteTexte(v) {
  if (v === null || v === undefined || v === '') return null
  return String(v)
}

// Un lot du cahier bouge réellement : attribue → en_cours → livre, ou bloque avec un motif
// daté. Sans mouvement au-delà du seuil, il apparaît bloqué à la date où le seuil est franchi.
const ACTIVITE_LOT_SEUIL_MS = 15 * 60 * 1000
const ACTIVITE_LOT_ETATS = { attribue: 'Attribué', en_cours: 'En cours', livre: 'Livré', bloque: 'Bloqué' }

function villeActiviteIso(t) {
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : null
}

function villeActiviteSeuilImmobilite() {
  const raw = Number(globalThis.process?.env?.EDICT_LOT_SEUIL_MS)
  return Number.isFinite(raw) && raw > 0 ? raw : ACTIVITE_LOT_SEUIL_MS
}

function villeActiviteLotView(p, { now, seuilMs, agentTitle, bureauLabel } = {}) {
  const etatBrut = String(p?.etat || 'attribue')
  const dernier = Number(p?.maj) || Number(p?.fin) || Number(p?.livre_at) || Number(p?.bloque_at) || Number(p?.debut) || Number(p?.attribue) || null
  const immobile = dernier != null && Number.isFinite(now) ? Math.max(0, now - dernier) : null
  let etat = ['attribue', 'en_cours', 'livre', 'bloque'].includes(etatBrut) ? etatBrut : etatBrut
  let bloqueAuto = false
  let bloqueAt = Number(p?.bloque_at) || (etatBrut === 'bloque' ? dernier : null)
  let motif = p?.motif || null
  if ((etatBrut === 'attribue' || etatBrut === 'en_cours') && immobile != null && immobile > seuilMs) {
    etat = 'bloque'; bloqueAuto = true
    bloqueAt = bloqueAt || (dernier + seuilMs)
    motif = motif || `Aucun mouvement depuis ${Math.max(1, Math.round(immobile / 60000))} min (seuil ${Math.max(1, Math.round(seuilMs / 60000))} min) : lot bloqué par immobilité.`
  }
  const bloque = etat === 'bloque'
  const attribue = Number(p?.attribue) || null
  const debut = Number(p?.debut) || null
  const fin = Number(p?.fin) || Number(p?.livre_at) || bloqueAt || null
  const livreAt = Number(p?.livre_at) || (etatBrut === 'livre' ? fin : null) || null
  const qui = p?.agent_nom || agentTitle?.(p?.role) || p?.role || null
  const depuis = etat === 'livre' ? (livreAt || fin || dernier) : (bloque ? (bloqueAt || fin || dernier) : (debut || attribue || dernier))
  return {
    ...p, etat, etat_brut: etatBrut, etat_label: ACTIVITE_LOT_ETATS[etat] || etat,
    bloque, bloque_auto: bloqueAuto, bloque_at: bloqueAt, motif,
    qui, agent_nom: qui, bureau_label: p?.bureau_label || bureauLabel?.(p?.bureau) || p?.bureau || null,
    attribue, debut, fin, livre_at: livreAt, depuis, depuis_iso: villeActiviteIso(depuis),
    immobile_ms: (etat === 'attribue' || etat === 'en_cours' || bloqueAuto) ? immobile : null,
    attribue_iso: villeActiviteIso(attribue), debut_iso: villeActiviteIso(debut), fin_iso: villeActiviteIso(fin),
    livre_at_iso: villeActiviteIso(livreAt), bloque_at_iso: villeActiviteIso(bloqueAt), maj_iso: villeActiviteIso(p?.maj),
    historique: Array.isArray(p?.historique) ? p.historique.map(h => ({ ...h, at_iso: villeActiviteIso(h?.at) })) : [],
  }
}

async function villeActiviteVue(db, { now = Date.now() } = {}) {
  const ctx = await villeOrchContexte(db)
  const seuilLots = villeActiviteSeuilImmobilite()
  const safe = async (query, ...params) => { try { return (await sql(db, query, ...params).all()).results || [] } catch { return [] } }
  const edictRows = await safe('SELECT * FROM ville_edict_taches ORDER BY id DESC LIMIT 80')
  const edictById = new Map(edictRows.map(t => [Number(t.id), t]))
  const traceRows = await safe('SELECT * FROM ville_edict_trace ORDER BY id DESC LIMIT 700')
  const traceByTask = new Map()
  for (const x of traceRows) { const k = Number(x.tache); if (!traceByTask.has(k)) traceByTask.set(k, []); traceByTask.get(k).push(x) }
  for (const list of traceByTask.values()) list.reverse()
  const taskAgentRows = await safe('SELECT * FROM ville_taches_agents ORDER BY id DESC LIMIT 160')
  const taskAgentByOrder = new Map()
  for (const r of taskAgentRows) { const k = Number(r.ordre); if (!Number.isFinite(k)) continue; if (!taskAgentByOrder.has(k)) taskAgentByOrder.set(k, []); taskAgentByOrder.get(k).push(r) }
  const rawLivRows = await safe('SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at FROM ville_livraisons ORDER BY at DESC, id DESC LIMIT 500')
  const livRows = rawLivRows.filter(r => !villeAtlasEstCompteurInterne({ id: r.id, unite: r.unite }).compteur && villeAtlasProvenanceOk(villeOrchParse(r.source, {})))
  const outboxRows = await safe('SELECT id,bureau,nom,agent,agent_nom,tache,zone,mesure,source,livraison_id,at FROM ville_outbox ORDER BY id DESC LIMIT 100')
  const routineRows = await safe('SELECT * FROM ville_taches ORDER BY id DESC LIMIT 40')
  const cycleRows = await safe('SELECT * FROM ville_autonomie_cycles ORDER BY id DESC LIMIT 16')
  const decisionRows = await safe('SELECT * FROM ville_autonomie_decisions ORDER BY id DESC LIMIT 120')
  const execRows = await safe("SELECT id,personnage,kind,tool,input,output,ok,at,ms FROM ville_executions WHERE kind IN ('modele','chat') ORDER BY id DESC LIMIT 40")
  const deliveredByAgentTask = new Map()
  for (const l of livRows) { const k = l.tache_agent != null ? Number(l.tache_agent) : null; if (k == null) continue; if (!deliveredByAgentTask.has(k)) deliveredByAgentTask.set(k, []); deliveredByAgentTask.get(k).push(l) }
  const coutRows = await safe("SELECT input,cout FROM ville_executions WHERE kind IN ('modele','outil','mission','execution','planification','revue') ORDER BY id DESC LIMIT 500")
  const coutByAgentTask = new Map()
  for (const e of coutRows) {
    const inp = villeOrchParse(e.input, {})
    const k = inp?.tache_agent != null ? Number(inp.tache_agent) : null
    if (k == null) continue
    const cur = coutByAgentTask.get(k) || { cout: 0, executions: 0 }
    cur.cout += Number(e.cout) || 0
    cur.executions += 1
    coutByAgentTask.set(k, cur)
  }

  const agentInfo = id => {
    const c = ctx.chars.find(x => x.id === id)
    const eq = ctx.equipe.get(id)
    return { id, name: c?.name || id || null, bureau: eq?.bureau || c?.office || null, bureau_label: eq?.bureau || c?.office ? ctx.bureauLabel(eq?.bureau || c?.office) : null, role: c?.role || null }
  }
  const agentsFor = ids => {
    const seen = new Set(); const out = []
    for (const raw of ids || []) {
      const id = EDICT_ALIAS(raw || '')
      if (!id || seen.has(id)) continue
      if (!ctx.names.has(id)) continue
      seen.add(id); out.push(agentInfo(id))
    }
    return out
  }
  const zoneLabel = z => {
    if (!z) return null
    const o = typeof z === 'string' ? villeOrchParse(z, null) : z
    if (!o || typeof o !== 'object') return zoneLabelParseSafe(z)
    return o.label || o.title || o.name || (o.type === 'country' ? o.code : null) || (o.code ? `Zone ${o.code}` : null) || o.key || null
  }
  function zoneLabelParseSafe(z) { return typeof z === 'string' && z.trim() ? z.trim() : null }
  const livView = l => {
    const z = villeOrchParse(l.zone, {})
    return {
      kind: 'livraison', id: l.id, label: `${l.valeur ?? '—'} ${l.unite || ''} · ${zoneLabel(z) || '—'}`.trim(),
      value: l.valeur ?? null, unit: l.unite || null, theme: l.theme || null, zone: zoneLabel(z),
      fichier: l.fichier || null, at: l.at, agent: l.agent || null, tache: l.tache ?? null, tache_agent: l.tache_agent ?? null,
    }
  }
  const fileView = o => ({ kind: 'fichier', id: 'outbox:' + o.id, outbox_id: o.id, label: o.nom || 'Fichier OUTBOX', fichier: o.nom || null, at: o.at, agent: o.agent || null, bureau: o.bureau || null, livraison_id: o.livraison_id || null })
  const orderFiles = oid => outboxRows.filter(o => Number(o.tache) === Number(oid)).map(fileView)
  const outboxByDeliveryId = new Map()
  for (const o of outboxRows) if (o.livraison_id) outboxByDeliveryId.set(String(o.livraison_id), o)
  const agentTitle = id => (ctx.chars.find(c => c.id === id)?.name || id || null)
  const items = []

  // 1) Les ordres (Taizi / Jules) et le cahier : missionnés.
  for (const t of edictRows) {
    const trace = traceByTask.get(Number(t.id)) || []
    const parsedPlan = villeOrchParse(t.plan, [])
    const plan = Array.isArray(parsedPlan) ? parsedPlan : []
    const tasks = taskAgentByOrder.get(Number(t.id)) || []
    const taskIds = new Set(tasks.map(r => Number(r.id)))
    const distribution = villeOrchParse(t.distribution, [])
    const roleIds = [...new Set([...plan.map(p => p.role), ...tasks.map(r => r.agent), ...(Array.isArray(distribution) ? distribution : [])])]
    const executing = roleIds.map(EDICT_ALIAS).filter(id => !['taizi', 'main'].includes(id))
    const traceRoles = trace.map(x => x.role).filter(Boolean)
    const agents = agentsFor([...roleIds, ...traceRoles].filter(id => !['taizi', 'main'].includes(id)))
    const teamIds = new Set([...executing, ...traceRoles].filter(id => !['taizi', 'main'].includes(id)))
    const equipe = teamIds.size > 1 ? 'equipe' : 'solo'
    const prod = [
      ...livRows.filter(l => Number(l.tache) === Number(t.id) || (l.tache_agent != null && taskIds.has(Number(l.tache_agent)))).map(livView),
      ...orderFiles(t.id),
    ]
    const etatLabel = ACTIVITE_ETATS[t.etat] || t.etat || '—'
    const enAttente = ['recue', 'planifiee', 'en_revue', 'decoupee'].includes(t.etat)
    const lotViews = plan.filter(p => p?.cahier).map(p => villeActiviteLotView(p, { now, seuilMs: seuilLots, agentTitle, bureauLabel: ctx.bureauLabel }))
    const lotsBloques = lotViews.filter(p => p.bloque).length
    const enCours = ['distribuee', 'en_cours', 'attribuee'].includes(t.etat)
    items.push({
      id: 'ordre:' + t.id, ref: { kind: 'ordre', id: t.id }, source: plan.some(p => p?.cahier) ? 'cahier' : 'ordre',
      nature: 'missionne', nature_label: ACTIVITE_NATURES.missionne.label, nature_aide: ACTIVITE_NATURES.missionne.aide,
      equipe, equipe_label: equipe === 'equipe' ? 'En équipe' : 'Seul',
      agents, qui: agents.map(a => a.name).filter(Boolean).join(', ') || 'Taizi',
      quoi: t.titre || ('Ordre n°' + t.id), pour_qui: t.auteur === 'proprietaire' ? 'Jules' : (t.auteur === 'autonome' ? 'la ville' : (t.auteur || '—')),
      depuis: t.cree, depuis_ms: t.cree, maj: t.maj, ou: etatLabel, etape: etatLabel, zone: null,
      etat: t.etat, etat_label: etatLabel, cahier: plan.some(p => p?.cahier), distribution: Array.isArray(distribution) ? distribution : [],
      lots_total: lotViews.length, lots_livres: lotViews.filter(p => p.etat === 'livre').length, lots_bloques: lotsBloques,
      lots_en_cours: lotViews.filter(p => p.etat === 'en_cours').length, lots_attribues: lotViews.filter(p => p.etat === 'attribue').length,
      production: prod, production_count: prod.length,
      en_cours: enCours, en_attente: enAttente, bloque: t.etat === 'bloquee' || lotsBloques > 0,
      reference: `tâche n°${t.id}`, detail: t.rapport || '',
      trace: trace.slice(-12).map(x => ({ role: x.role, role_nom: agentTitle(x.role), action: x.action, detail: x.detail, ok: x.ok, at: x.at, at_iso: villeActiviteIso(x.at) })),
    })
  }

  // 2) Les tâches d'agents : missionnées ou planifiées selon l'ordre parent.
  for (const r of taskAgentRows) {
    const parent = r.ordre != null ? edictById.get(Number(r.ordre)) : null
    const nature = parent?.auteur === 'autonome' || r.ordre == null ? (parent?.auteur === 'autonome' ? 'planifie' : 'spontane') : 'missionne'
    const parentTasks = r.ordre != null ? (taskAgentByOrder.get(Number(r.ordre)) || []) : []
    const executing = [...new Set(parentTasks.map(x => x.agent).filter(Boolean))]
    const equipe = executing.length > 1 ? 'equipe' : 'solo'
    const agents = agentsFor([r.agent])
    const zOne = (() => { try { const z = JSON.parse(r.zone || '{}'); return zoneLabel(z) } catch { return null } })()
    const livsTask = deliveredByAgentTask.get(Number(r.id)) || []
    const prod = [...livsTask.map(livView), ...livsTask.map(l => outboxByDeliveryId.get(String(l.id))).filter(Boolean).map(fileView)]
    const coutTask = coutByAgentTask.get(Number(r.id)) || { cout: 0, executions: 0 }
    const etatLabel = ACTIVITE_ETATS[r.etat] || r.etat || '—'
    items.push({
      id: 'tache_agent:' + r.id, ref: { kind: 'tache_agent', id: r.id, ordre: r.ordre ?? null }, source: parent?.auteur === 'autonome' ? 'cycle' : (r.ordre != null ? 'ordre' : 'agent'),
      nature, nature_label: ACTIVITE_NATURES[nature].label, nature_aide: ACTIVITE_NATURES[nature].aide,
      equipe, equipe_label: equipe === 'equipe' ? 'En équipe' : 'Seul',
      agents, qui: agents.map(a => a.name).filter(Boolean).join(', ') || r.agent,
      quoi: r.titre || 'Tâche d’agent', pour_qui: parent?.auteur === 'proprietaire' ? 'Jules' : (parent?.auteur === 'autonome' ? 'la ville' : (parent?.auteur || 'Taizi')),
      depuis: r.cree, depuis_ms: r.cree, maj: r.maj, ou: etatLabel, etape: etatLabel, zone: zOne,
      etat: r.etat, etat_label: etatLabel, objectif: r.objectif || null, source_cible: r.source || null, mesures: villeOrchMesuresArray({ mesures: r.mesures, mesure: r.mesure }),
      production: prod, production_count: prod.length,
      cout: coutTask.cout, cout_executions: coutTask.executions,
      en_cours: r.etat === 'en_cours', en_attente: ['planifiee', 'distribuee'].includes(r.etat), bloque: r.etat === 'bloquee',
      reference: `tâche agent n°${r.id}` + (r.ordre != null ? ` · ordre n°${r.ordre}` : ''), detail: r.livrable || r.motif || '',
    })
  }

  // 3) Les routines planifiées (ville_taches).
  for (const r of routineRows) {
    const agents = agentsFor([r.personnage])
    items.push({
      id: 'routine:' + r.id, ref: { kind: 'routine', id: r.id }, source: 'routine',
      nature: 'planifie', nature_label: ACTIVITE_NATURES.planifie.label, nature_aide: ACTIVITE_NATURES.planifie.aide,
      equipe: 'solo', equipe_label: 'Seul', agents,
      qui: agents.map(a => a.name).filter(Boolean).join(', ') || r.personnage || '—',
      quoi: r.title || 'Routine planifiée', pour_qui: 'la ville',
      depuis: r.created, depuis_ms: r.created, maj: r.last_run || r.created,
      ou: r.status === 'pending' ? 'En attente' : (ACTIVITE_ETATS[r.status] || r.status || '—'),
      etat: r.status || 'pending', etat_label: ACTIVITE_ETATS[r.status] || r.status || '—',
      prochaine_echeance: r.due ?? null, frequence_minutes: r.every_minutes ?? null,
      production: [], production_count: 0,
      en_cours: r.status === 'running', en_attente: r.status === 'pending', bloque: r.status === 'blocked' || r.status === 'bloquee',
      reference: `routine n°${r.id}`, detail: r.last_result || '',
    })
  }

  // 4) Les cycles autonomes (planifiés) et le quart de nuit (xingbu).
  for (const c of cycleRows) {
    const decs = decisionRows.filter(d => Number(d.cycle) === Number(c.id))
    const actors = [...new Set(decs.map(d => d.acteur).filter(Boolean))]
    const agents = agentsFor(actors)
    const equipe = actors.filter(id => !['taizi', 'main'].includes(id)).length > 0 && actors.length > 1 ? 'equipe' : (actors.length > 1 ? 'equipe' : 'solo')
    const linkedTask = c.tache != null ? edictById.get(Number(c.tache)) : null
    const tIds = new Set((taskAgentByOrder.get(Number(c.tache)) || []).map(r => Number(r.id)))
    const prod = [
      ...livRows.filter(l => Number(l.tache) === Number(c.tache) || (l.tache_agent != null && tIds.has(Number(l.tache_agent)))).map(livView),
      ...(c.tache != null ? orderFiles(c.tache) : []),
    ]
    items.push({
      id: 'cycle:' + c.id, ref: { kind: 'cycle', id: c.id, tache: c.tache ?? null }, source: 'cycle',
      nature: 'planifie', nature_label: ACTIVITE_NATURES.planifie.label, nature_aide: ACTIVITE_NATURES.planifie.aide,
      equipe, equipe_label: equipe === 'equipe' ? 'En équipe' : 'Seul', agents,
      qui: agents.map(a => a.name).filter(Boolean).join(', ') || 'Taizi',
      quoi: `Cycle autonome · ${c.declencheur || 'routine planifiée'}`, pour_qui: 'la ville',
      depuis: c.at, depuis_ms: c.at, maj: c.fin || c.at, duree_ms: c.duree_ms ?? null,
      ou: ACTIVITE_ETATS[c.statut] || c.statut || '—', etat: c.statut || '—', etat_label: ACTIVITE_ETATS[c.statut] || c.statut || '—',
      production: prod, production_count: prod.length, cahier: false,
      en_cours: c.statut === 'en_cours', en_attente: false, bloque: c.statut === 'erreur' || c.statut === 'interrompu',
      reference: `cycle n°${c.id}`, detail: c.resume || (linkedTask?.titre ? 'Tâche n°' + linkedTask.id + ' · ' + linkedTask.titre : ''),
    })
  }
  for (const d of decisionRows.filter(x => x.action === 'auditer').slice(0, 6)) {
    const agents = agentsFor([d.acteur])
    const task = d.ref_tache != null ? edictById.get(Number(d.ref_tache)) : null
    const prod = livRows.filter(l => Number(l.tache) === Number(d.ref_tache)).slice(0, 6).map(livView)
    items.push({
      id: 'nuit:' + d.id, ref: { kind: 'decision', id: d.id }, source: 'quart_nuit',
      nature: 'planifie', nature_label: ACTIVITE_NATURES.planifie.label, nature_aide: ACTIVITE_NATURES.planifie.aide,
      equipe: 'solo', equipe_label: 'Seul', agents,
      qui: agents.map(a => a.name).filter(Boolean).join(', ') || d.acteur_nom || d.acteur || 'Xingbu',
      quoi: 'Quart de nuit · journal et audit', pour_qui: 'la ville',
      depuis: d.at, depuis_ms: d.at, maj: d.at,
      ou: d.statut === 'refusee' ? 'Refusé' : 'Journalisé', etat: d.statut || 'appliquee', etat_label: d.statut === 'refusee' ? 'Refusé' : 'Journalisé',
      production: prod, production_count: prod.length,
      en_cours: false, en_attente: false, bloque: d.statut === 'refusee',
      reference: task ? `ordre n°${task.id}` : `décision n°${d.id}`, detail: d.motif || '',
    })
  }

  // 5) Le travail spontané : l'agent agit de lui-même (échange direct, hors ordre).
  const seenSpont = new Set()
  for (const e of execRows) {
    if (['taizi', 'main'].includes(e.personnage)) continue
    if (seenSpont.has(e.personnage)) continue
    const ag = agentsFor([e.personnage])[0]
    if (!ag) continue
    const input = villeOrchParse(e.input, {})
    const question = String(input?.question || input?.text || '').trim()
    if (!question) continue
    seenSpont.add(e.personnage)
    const z = null
    items.push({
      id: 'spontane:' + e.id, ref: { kind: 'execution', id: e.id }, source: 'agent',
      nature: 'spontane', nature_label: ACTIVITE_NATURES.spontane.label, nature_aide: ACTIVITE_NATURES.spontane.aide,
      equipe: 'solo', equipe_label: 'Seul', agents: [ag],
      qui: ag.name || e.personnage, quoi: question.slice(0, 140), pour_qui: 'Jules',
      depuis: e.at, depuis_ms: e.at, maj: e.at, ou: e.ok ? 'Réponse livrée' : 'Échec', etat: e.ok ? 'done' : 'erreur', etat_label: e.ok ? 'Réponse livrée' : 'Échec', zone: z,
      production: [], production_count: 0,
      en_cours: false, en_attente: false, bloque: e.ok === 0,
      reference: `exécution n°${e.id}`, detail: String(e.output || '').slice(0, 300),
    })
  }

  items.sort((a, b) => (Number(b.depuis) || 0) - (Number(a.depuis) || 0) || String(b.id).localeCompare(String(a.id)))
  const publicItem = it => ({ ...it, depuis_iso: Number.isFinite(Number(it.depuis)) ? new Date(Number(it.depuis)).toISOString() : null })
  const travail = items.map(publicItem)
  const enCours = travail.filter(it => it.en_cours)
  const enAttente = travail.filter(it => it.en_attente && !it.en_cours && !it.bloque)
  const bloques = travail.filter(it => it.bloque)
  const parNature = { missionne: travail.filter(i => i.nature === 'missionne').length, planifie: travail.filter(i => i.nature === 'planifie').length, spontane: travail.filter(i => i.nature === 'spontane').length }
  let lastDelivery = null
  if (livRows[0]) {
    const lastRow = livRows[0]
    lastDelivery = { ...livView(lastRow), depuis_iso: new Date(Number(lastRow.at)).toISOString() }
    if (lastRow.theme === 'mission' && lastRow.tache != null) {
      const missionId = Number(lastRow.tache)
      const tacheMission = edictById.get(missionId)
      const planMission = villeOrchParse(tacheMission?.plan, [])
      const livsMission = livRows.filter(l => Number(l.tache) === missionId && l.theme === 'mission')
      const totalPlan = Array.isArray(planMission) ? planMission.length : 0
      const totalMission = totalPlan || livsMission.length
      const fichiersMission = await safe("SELECT id,bureau,nom,agent,agent_nom,tache,livraison_id,at FROM ville_outbox WHERE tache=? AND livraison_id IS NOT NULL ORDER BY id", missionId)
      const livParId = new Map(livsMission.map(l => [String(l.id), l]))
      const livrables = fichiersMission.map(o => {
        const l = livParId.get(String(o.livraison_id)) || null
        const agentId = o.agent || l?.agent || null
        const ag = agentInfo(agentId)
        const bureau = o.bureau || l?.bureau || null
        return {
          agent: agentId,
          agent_nom: ag.name || o.agent_nom || agentId,
          bureau,
          bureau_label: ag.bureau_label || (bureau ? ctx.bureauLabel(bureau) : null),
          outbox_id: o.id,
          livraison_id: l?.id || o.livraison_id || null,
          fichier: l?.fichier || o.nom || null,
          at: o.at ?? l?.at ?? null,
          valeur: l?.valeur ?? null,
          unite: l?.unite || null,
        }
      })
      lastDelivery.mission_id = missionId
      lastDelivery.fichiers = fichiersMission.length
      lastDelivery.fichiers_outbox = fichiersMission.length
      lastDelivery.total = totalMission
      lastDelivery.mission_total = totalMission
      lastDelivery.livrables = livrables
      lastDelivery.mission = { id: missionId, fichiers: fichiersMission.length, total: totalMission, livrables }
    }
  }
  const escalades = decisionRows.filter(d => d.action === 'escalader_jules' || d.statut === 'escaladee').slice(0, 20).map(d => ({
    id: d.id, at: d.at, depuis_iso: new Date(Number(d.at)).toISOString(), acteur: d.acteur, acteur_nom: d.acteur_nom,
    tache: d.ref_tache, cible: d.cible, cible_label: d.cible_label, motif: d.motif, statut: d.statut,
    declencheur: villeOrchParse(d.declencheur, null),
  }))
  // Le dernier cahier remis à Taizi, avec son texte entier et ses étapes réelles.
  const cahierRow = edictRows.find(t => (villeOrchParse(t.plan, []) || []).some(p => p?.cahier)) || null
  let cahier = null
  if (cahierRow) {
    const plan = villeOrchParse(cahierRow.plan, []) || []
    const trace = traceByTask.get(Number(cahierRow.id)) || []
    const findAt = action => trace.find(x => x.action === action)?.at || null
    const parts = plan.filter(p => p?.cahier).map(p => {
      const base = { ...p, agent_nom: agentTitle(p.role), bureau_label: ctx.bureauLabel(p.bureau) || p.bureau || null }
      return villeActiviteLotView(base, { now, seuilMs: seuilLots, agentTitle, bureauLabel: ctx.bureauLabel })
    })
    const lots = { attribue: 0, en_cours: 0, livre: 0, bloque: 0 }
    for (const p of parts) if (Object.hasOwn(lots, p.etat)) lots[p.etat]++
    const recuAt = Number(cahierRow.cree) || null
    const decoupeAt = findAt('decoupage') || trace.find(x => x.action === 'plan')?.at || null
    const attribueAt = findAt('distribution') || findAt('attribution') || null
    cahier = {
      id: cahierRow.id, titre: cahierRow.titre, texte: cahierRow.ordre || '', longueur: String(cahierRow.ordre || '').length,
      etat: cahierRow.etat, etat_label: ACTIVITE_ETATS[cahierRow.etat] || cahierRow.etat,
      cree: cahierRow.cree, maj: cahierRow.maj, recu_at: recuAt, recu_at_iso: villeActiviteIso(recuAt),
      maj_iso: villeActiviteIso(cahierRow.maj),
      decoupe_at: decoupeAt, decoupe_at_iso: villeActiviteIso(decoupeAt),
      attribue_at: attribueAt, attribue_at_iso: villeActiviteIso(attribueAt),
      seuil_immobilite_ms: seuilLots, lots,
      revue: cahierRow.revue || null, revue_motif: cahierRow.revue_motif || null,
      rapport: cahierRow.rapport || '', auteur: cahierRow.auteur || null,
      parts,
      trace: trace.map(x => ({ id: x.id, role: x.role, role_nom: agentTitle(x.role), action: x.action, detail: x.detail, ok: x.ok, at: x.at, at_iso: villeActiviteIso(x.at) })),
    }
  }
  return {
    ok: true, at: now,
    natures: ACTIVITE_NATURES, etats: ACTIVITE_ETATS,
    counts: {
      total: travail.length, enCours: enCours.length, enAttente: enAttente.length, bloques: bloques.length,
      escalades: escalades.length, parNature, equipe: travail.filter(i => i.equipe === 'equipe').length, solo: travail.filter(i => i.equipe === 'solo').length,
      productionLiee: travail.reduce((n, i) => n + (i.production_count || 0), 0),
    },
    travail, enCours, enAttente, bloques, escalades, derniereLivraison: lastDelivery, cahier,
    equipe: await villeEquipeVue(db).catch(() => null),
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeOrchTestHooks = {
    villeTacheAgentCreer, villeTacheAgentDistribuer, villeTacheAgentExecuter, villeTacheAgentTerminer,
    villeTacheAgentMarquerBloquee, villeOrchBesoins, villeOrchestrationVue, villeOrchLivraisonsNeufs,
    villeOrchPlanPourZone, villeOrchCreerTacheItem, villeOrchExecuterItem, villeOrchContexte,
    villeAtlasWriteDelivery, villeAtlasRoleDeliveries, villeAtlasDeliveryId,
    villeAtlasEstCompteurInterne, villeAtlasZoneCatalog, villeAtlasZoneKey, villeAtlasSlimZone, villeActiviteVue,
  }
}
