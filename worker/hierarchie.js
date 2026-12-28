// Idle City · Hiérarchie réelle du travail STARNET.
// Objectif d'ensemble → projets → sous-projets → missions → objectifs → tâches → sous-tâches.
// Chaque ligne est stockée en base et calculée depuis les données réelles : catalogue et
// livraisons ATLAS, tâches et sous-tâches Édict, feuille de route et mission STARNET, règles
// de budget du pack Édict. Aucun chiffre ni aucune liste ne sont inventés.

const HIERARCHIE_GOAL_ID = 'atlas-sources'
const HIERARCHIE_RECENT_MS = 30 * 60 * 1000

async function hReadRootJson(rel) {
  try {
    const fs = await villeFs()
    const path = await import('node:path')
    const file = path.join(await villeRoot(), rel)
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  } catch { return null }
}

function hParse(value, fallback) {
  try { return value ? JSON.parse(value) : fallback } catch { return fallback }
}
function hFinite(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
function hSlimZone(zone) {
  if (!zone || typeof zone !== 'object') return null
  const type = String(zone.type || zone.scope || 'zone')
  const code = String(zone.code ?? zone.region ?? '')
  const key = zone.key || `${zone.country || 'ZZ'}:${type}:${code}`
  const out = {
    key, country: zone.country || '', type, code,
    label: zone.label || zone.title || code || zone.country || '',
    title: zone.title || villeAtlasZoneTitle({ zone }),
  }
  if (zone.scope) out.scope = zone.scope
  if (zone.region) out.region = zone.region
  if (Number.isFinite(zone.lat)) out.lat = zone.lat
  if (Number.isFinite(zone.lon)) out.lon = zone.lon
  if (zone.hasContour != null) out.hasContour = Boolean(zone.hasContour)
  if (Number.isFinite(zone.geometryPoints)) out.geometryPoints = zone.geometryPoints
  return out
}
function hStoredZone(raw) {
  const z = typeof raw === 'string' ? hParse(raw, {}) : (raw || {})
  if (!z || !Object.keys(z).length) return null
  return hSlimZone(z)
}
function hCatalogZone(entry) {
  const z = entry?.zone || {}
  return hSlimZone({
    ...z,
    key: villeAtlasZoneKey(z),
    title: villeAtlasZoneTitle(entry),
    hasContour: Boolean(z.contourSource && Number(z.contourSource.points) > 2),
    geometryPoints: Number(z.contourSource?.points) || null,
  })
}
function hOfficeLabel(org, id) {
  return org.bureaux.find(b => b.id === id)?.label || id || null
}
function hOfficeBudget(rules) {
  const n = hFinite(rules?.budgetParBureau)
  return n != null && n >= 0 ? n : null
}
function hBudgetFor(rules, offices) {
  const unit = hOfficeBudget(rules)
  const list = [...new Set((offices || []).filter(Boolean))]
  return unit != null && list.length ? unit * list.length : null
}
function hEtiquetteEtat(etat) {
  if (etat === 'terminee' || etat === 'termine') return 'terminee'
  if (etat === 'bloquee' || etat === 'rejetee' || etat === 'bloque') return 'bloquee'
  if (etat === 'en_cours') return 'en_cours'
  return 'planifiee'
}
function hEtatProjet(etat) {
  if (etat === 'termine' || etat === 'terminee') return 'termine'
  if (etat === 'en_cours') return 'en_cours'
  if (etat === 'bloque' || etat === 'bloquee') return 'bloque'
  return 'planifie'
}
function hSourceKey(source) {
  return String(source?.file || source?.dataset || source?.name || '')
}
function hDateIso(ms) {
  return Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null
}
function hMesureDeLivraison(d) {
  if (!d) return null
  const m = { id: d.id, valeur: d.value ?? null, unite: d.unit ?? null, theme: d.theme ?? null, mesure_le: d.measuredAt ?? null }
  if (d.sourceKey) m.source = d.sourceKey
  return JSON.stringify(m)
}
function hMesureObj(o) {
  if (!o || typeof o !== 'object') return null
  return Object.values(o).some(v => v !== null && v !== undefined && v !== '') ? o : null
}

async function villeHierarchySignature(db) {
  const t = await sql(db, 'SELECT COUNT(*) n, COALESCE(MAX(maj),0) m FROM ville_edict_taches').first()
  const l = await sql(db, 'SELECT COUNT(*) n, COALESCE(MAX(at),0) m, COALESCE(MAX(id),\'\') i FROM ville_livraisons').first()
  const c = await sql(db, 'SELECT COUNT(*) n, COALESCE(SUM(cout),0) s FROM ville_edict_creations').first()
  let b = null
  try { b = await sql(db, 'SELECT COUNT(*) n, COALESCE(MAX(updated),0) m FROM ville_backlog').first() } catch {}
  return [t?.n || 0, t?.m || 0, l?.n || 0, l?.m || 0, l?.i || '', c?.n || 0, c?.s || 0, b?.n || 0, b?.m || 0].join('|')
}

const __hDeliveryCache = new WeakMap()
function hDeliveryCache(db) {
  let cache = __hDeliveryCache.get(db)
  if (!cache) { cache = new Map(); __hDeliveryCache.set(db, cache) }
  return cache
}
const __hExecCache = new WeakMap()
function hExecCache(db) {
  let cache = __hExecCache.get(db)
  if (!cache) { cache = new Map(); __hExecCache.set(db, cache) }
  return cache
}
const __hTaskCache = new WeakMap()
function hTaskCache(db) {
  let cache = __hTaskCache.get(db)
  if (!cache) { cache = new Map(); __hTaskCache.set(db, cache) }
  return cache
}

async function villeHierarchyCompute(db) {
  const now = Date.now()
  const org = villeOrg()
  await villeBacklogEnsure(db, now).catch(() => null)
  const chars = await getPersonnages(db).catch(() => [])
  const charById = new Map(chars.map(c => [c.id, c]))
  const rules = await villeEdictRules(db).catch(() => ({}))
  const catalog = (() => { try { return villeAtlasZoneCatalog() } catch { return [] } })()
  const catalogByKey = new Map()
  for (const entry of catalog) {
    const key = villeAtlasZoneKey(entry.zone)
    if (!catalogByKey.has(key)) catalogByKey.set(key, entry)
  }
  const catalogByCountry = new Map()
  for (const entry of catalog) {
    const code = String(entry.zone?.country || '')
    if (!code) continue
    if (!catalogByCountry.has(code)) catalogByCountry.set(code, { code, name: entry.countryName || entry.zone?.label || code, entries: [] })
    catalogByCountry.get(code).entries.push(entry)
  }
  const deliveryRows = (await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at FROM ville_livraisons ORDER BY at DESC, id DESC').all()).results
  const deliveredIds = new Set(deliveryRows.map(r => r.id))
  // Projection mémorisée par livraison : zone et source JSON ne sont dépliées qu'une fois
  // par livraison immuable, pas à chaque recalcul de la hiérarchie.
  const cache = hDeliveryCache(db)
  const deliveriesByTask = new Map()
  const deliveriesByTaskAgent = new Map()
  const deliveriesByCountry = new Map()
  const deliveriesByCountryOffice = new Map()
  for (const row of deliveryRows) {
    let d = cache.get(row.id)
    if (!d) {
      const z = hStoredZone(row.zone)
      const source = hParse(row.source, {})
      d = {
        id: row.id, theme: row.theme, value: row.valeur, unit: row.unite, measuredAt: row.mesure_le,
        at: Number(row.at) || null, zone: z, sourceKey: hSourceKey(source), source,
        bureau: row.bureau || '', agent: row.agent || '', tache: row.tache != null ? Number(row.tache) : null,
      }
      cache.set(row.id, d)
    }
    const z = d.zone
    if (d.tache != null) {
      if (!deliveriesByTask.has(d.tache)) deliveriesByTask.set(d.tache, [])
      deliveriesByTask.get(d.tache).push(d)
      const key = `${d.tache}|${d.agent}`
      if (!deliveriesByTaskAgent.has(key)) deliveriesByTaskAgent.set(key, [])
      deliveriesByTaskAgent.get(key).push(d)
    }
    if (z?.country) {
      if (!deliveriesByCountry.has(z.country)) deliveriesByCountry.set(z.country, [])
      deliveriesByCountry.get(z.country).push(d)
      const key = `${z.country}|${d.bureau}`
      if (!deliveriesByCountryOffice.has(key)) deliveriesByCountryOffice.set(key, [])
      deliveriesByCountryOffice.get(key).push(d)
    }
  }
  const taskRows = (await sql(db, 'SELECT * FROM ville_edict_taches ORDER BY id DESC LIMIT 120').all()).results
  const traceRows = (await sql(db, 'SELECT * FROM ville_edict_trace ORDER BY id DESC LIMIT 800').all()).results
  const traceByTask = new Map()
  for (const tr of traceRows) {
    const id = tr.tache != null ? Number(tr.tache) : null
    if (id == null) continue
    if (!traceByTask.has(id)) traceByTask.set(id, [])
    traceByTask.get(id).push(tr)
  }
  const execRows = (await sql(db, 'SELECT id,input,at FROM ville_executions ORDER BY id DESC LIMIT 400').all()).results
  const execZonesByTask = new Map()
  const execCache = hExecCache(db)
  for (const e of execRows) {
    let proj = execCache.get(e.id)
    if (proj === undefined) {
      const inp = hParse(e.input, {})
      proj = inp?.tache != null && inp?.zone ? { tache: Number(inp.tache), zone: inp.zone } : null
      execCache.set(e.id, proj)
    }
    if (!proj) continue
    if (!execZonesByTask.has(proj.tache)) execZonesByTask.set(proj.tache, proj.zone)
  }
  const zoneForTask = id => {
    const dl = deliveriesByTask.get(Number(id)) || []
    if (dl.length && dl[0].zone) return dl[0].zone
    const key = execZonesByTask.get(Number(id))
    const entry = key ? catalogByKey.get(key) : null
    return entry ? hCatalogZone(entry) : null
  }
  const openTaskCountries = new Set()
  for (const t of taskRows) {
    if (!['recue', 'planifiee', 'en_revue', 'distribuee', 'en_cours'].includes(t.etat)) continue
    const z = zoneForTask(t.id)
    if (z?.country) openTaskCountries.add(z.country)
  }

  // ── Catalogue réel : cible et avancement de l'objectif d'ensemble ──
  let catalogMeasures = 0
  let deliveredCatalog = 0
  let pendingMeasures = 0
  const pendingByCountry = new Map()
  const pendingZonesByCountry = new Map()
  const countryStats = new Map()
  for (const [code, group] of catalogByCountry) {
    countryStats.set(code, { code, name: group.name, zones: group.entries.length, measures: 0, delivered: 0, pending: 0, offices: new Set(), entries: group.entries })
  }
  const entryMissing = new Map()
  for (const entry of catalog) {
    const code = String(entry.zone?.country || '')
    const measures = Array.isArray(entry.measures) ? entry.measures : []
    const missing = []
    for (const m of measures) {
      const id = villeAtlasMeasureId(entry, m)
      catalogMeasures++
      countryStats.get(code).measures++
      if (deliveredIds.has(id)) { deliveredCatalog++; countryStats.get(code).delivered++ }
      else { missing.push(m); pendingMeasures++; countryStats.get(code).pending++ }
      if (m.office) countryStats.get(code).offices.add(m.office)
    }
    entryMissing.set(entry.key || villeAtlasZoneKey(entry.zone), missing)
    if (missing.length && code) {
      pendingByCountry.set(code, (pendingByCountry.get(code) || 0) + missing.length)
      if (!pendingZonesByCountry.has(code)) pendingZonesByCountry.set(code, [])
      pendingZonesByCountry.get(code).push(entry)
    }
  }
  const goalRow = {
    id: HIERARCHIE_GOAL_ID,
    parent: null,
    label: 'Intégrer toutes les sources d’ATLAS',
    cible: catalogMeasures || null,
    atteint: catalogMeasures ? deliveredCatalog : null,
    unite: 'mesures ATLAS',
    source: catalog.length ? `catalogue ATLAS · ${catalog.length} zones` : null,
    etat: null, agent: null, zone: null,
    mesure: catalogMeasures ? JSON.stringify({ cible: catalogMeasures, atteint: deliveredCatalog, unite: 'mesures ATLAS', reste: Math.max(0, catalogMeasures - deliveredCatalog) }) : null,
    maj: now,
  }

  const projects = new Map()
  const putProject = p => { projects.set(p.id, { ...p, maj: now }) }

  const rootOffices = new Set()
  for (const stats of countryStats.values()) for (const o of stats.offices) rootOffices.add(o)
  const nextPendingEntry = catalog.find(e => (entryMissing.get(e.key || villeAtlasZoneKey(e.zone)) || []).length)
  const lastDeliveryZone = deliveryRows[0] ? hStoredZone(deliveryRows[0].zone) : null
  const rootZone = nextPendingEntry ? hCatalogZone(nextPendingEntry) : lastDeliveryZone
  const anyRecentDelivery = deliveryRows.some(d => d.at && now - d.at <= HIERARCHIE_RECENT_MS)
  const goalDone = catalogMeasures > 0 && pendingMeasures === 0
  const goalStatus = goalDone ? 'termine' : (anyRecentDelivery ? 'en_cours' : (pendingMeasures > 0 ? 'bloque' : 'planifie'))
  goalRow.etat = goalStatus
  putProject({
    id: 'atlas:integration', parent: null, kind: 'projet', label: 'Intégration des sources ATLAS',
    source: goalRow.source, statut: goalStatus, etat: goalStatus, agent: null, budget: hBudgetFor(rules, [...rootOffices]), zone: rootZone ? JSON.stringify(rootZone) : null,
    echeance: null, progression: catalogMeasures ? deliveredCatalog / catalogMeasures : null,
    mesure: catalogMeasures ? JSON.stringify({ cible: catalogMeasures, atteint: deliveredCatalog, unite: 'mesures', reste: pendingMeasures }) : null,
    details: JSON.stringify({
      zones: catalog.length, mesures: catalogMeasures, livrees: deliveredCatalog, restantes: pendingMeasures,
      pays: countryStats.size, projetsBloques: null,
    }),
  })
  for (const stats of countryStats.values()) {
    const z = hCatalogZone({ zone: { country: stats.code, scope: 'country', code: stats.code, label: stats.name }, countryName: stats.name })
    const countryDeliveries = deliveriesByCountry.get(stats.code) || []
    const recent = countryDeliveries.some(d => d.at && now - d.at <= HIERARCHIE_RECENT_MS)
    const active = recent || openTaskCountries.has(stats.code)
    const statut = stats.pending === 0 ? 'termine' : (active ? 'en_cours' : 'bloque')
    const nextEntry = (pendingZonesByCountry.get(stats.code) || [])[0] || null
    putProject({
      id: `atlas:pays:${stats.code}`, parent: 'atlas:integration', kind: 'sous-projet',
      label: `Pays · ${stats.name}`, source: 'catalogue ATLAS · zones et thèmes réels',
      statut, etat: statut, agent: null, budget: hBudgetFor(rules, [...stats.offices]), zone: JSON.stringify(z), echeance: null,
      progression: stats.measures ? stats.delivered / stats.measures : null,
      mesure: JSON.stringify({ cible: stats.measures, atteint: stats.delivered, unite: 'mesures', reste: stats.pending }),
      details: JSON.stringify({
        pays: stats.code, zones: stats.zones, mesures: stats.measures, livrees: stats.delivered,
        restantes: stats.pending, prochaineZone: nextEntry ? villeAtlasZoneTitle(nextEntry) : null,
        bureaux: [...stats.offices],
      }),
    })
  }

  // ── STARNET : feuille de route réelle et mission pilote ──
  const roadmap = hParse(files['/data/starnet/roadmap.json'], null) || await hReadRootJson('data/starnet/roadmap.json')
  if (roadmap && Array.isArray(roadmap.phases)) {
    for (const phase of roadmap.phases) {
      const actions = Array.isArray(phase.actions) ? phase.actions : []
      const live = actions.filter(a => a.status === 'live').length
      const ready = actions.filter(a => a.status === 'ready').length
      const phaseStatut = actions.length && live === actions.length ? 'termine' : (live > 0 ? 'en_cours' : (ready > 0 ? 'planifie' : 'bloque'))
      putProject({
        id: `roadmap:${phase.id}`, parent: null, kind: 'projet', label: phase.label || `Phase ${phase.id}`,
        source: `feuille de route STARNET v${roadmap.version ?? '—'}`, statut: phaseStatut, etat: phaseStatut, agent: phase.owner || null,
        budget: null, zone: null, echeance: phase.window || null,
        progression: actions.length ? live / actions.length : null,
        mesure: actions.length ? JSON.stringify({ cible: actions.length, atteint: live, unite: 'actions live' }) : null,
        details: JSON.stringify({ phase: phase.id, gate: phase.gate || null, actions: actions.length, live, ready, statutSource: roadmap.status || null }),
      })
      for (const action of actions) {
        const actionEtat = action.status === 'live' ? 'termine' : 'planifie'
        putProject({
          id: `roadmap:${phase.id}:${action.id}`, parent: `roadmap:${phase.id}`, kind: 'sous-projet',
          label: action.label || action.id, source: 'feuille de route STARNET · action', statut: actionEtat, etat: actionEtat, agent: action.owner || null,
          budget: null, zone: null, echeance: phase.window || null, progression: action.status === 'live' ? 1 : null,
          mesure: action.status ? JSON.stringify({ cible: 1, atteint: action.status === 'live' ? 1 : 0, unite: 'action' }) : null,
          details: JSON.stringify({ owner: action.owner || null, acceptance: action.acceptance || null, statutSource: action.status || null, endpoint: action.endpoint || null }),
        })
      }
    }
  }
  const missionsFile = hParse(files['/data/atlas/missions.json'], null) || await hReadRootJson('data/atlas/missions.json')
  if (missionsFile && Array.isArray(missionsFile.missions)) {
    for (const m of missionsFile.missions) {
      const id = `atlas:mission:${m.id || 'sans-id'}`
      const statut = ['a-decider', 'draft', 'brouillon'].includes(String(m.status || '')) ? 'bloque' : (m.status === 'done' || m.status === 'terminee' ? 'termine' : (m.status === 'active' || m.status === 'en_cours' ? 'en_cours' : 'planifie'))
      putProject({
        id, parent: null, kind: 'projet', label: m.label || m.id || 'Mission ATLAS', source: 'data/atlas/missions.json',
        statut, etat: statut, agent: m.owner || null, budget: hFinite(m.budget), zone: null, echeance: m.deadline || null, progression: null, mesure: null,
        details: JSON.stringify({ objectif: m.objective || null, perimetre: m.scope || null, responsable: m.owner || null, statutSource: m.status || null, provenance: m.provenance || null, note: missionsFile.note || null }),
      })
      const chain = roadmap?.firstMission?.id === m.id && Array.isArray(roadmap.firstMission.chain) ? roadmap.firstMission.chain : []
      chain.forEach((step, i) => {
        putProject({
          id: `${id}:etape:${i}`, parent: id, kind: 'sous-projet', label: String(step), source: 'data/starnet/roadmap.json · firstMission.chain',
          statut: 'planifie', etat: 'planifie', agent: null, budget: null, zone: null, echeance: m.deadline || null, progression: null, mesure: null,
          details: JSON.stringify({ etape: i + 1, chaine: chain.length }),
        })
      })
    }
  }

  // ── Missions et objectifs, tâches et sous-tâches ──
  const missions = new Map()
  const objectives = new Map()
  const works = new Map()
  const putMission = m => { missions.set(m.id, { ...m, maj: now }) }
  const putObjective = o => { objectives.set(o.id, { ...o, maj: now }) }
  const putWork = w => { works.set(w.id, { ...w, maj: now }) }

  const taskCache = hTaskCache(db)
  for (const t of taskRows) {
    let parsed = taskCache.get(t.id)
    if (!parsed || parsed.planRaw !== t.plan || parsed.resultatsRaw !== t.resultats) {
      parsed = { planRaw: t.plan, resultatsRaw: t.resultats, plan: hParse(t.plan, []), resultats: hParse(t.resultats, []) }
      taskCache.set(t.id, parsed)
    }
    const plan = parsed.plan
    const resultats = parsed.resultats
    const trace = traceByTask.get(Number(t.id)) || []
    const zone = zoneForTask(t.id)
    const country = zone?.country || null
    const projetId = country && projects.has(`atlas:pays:${country}`) ? `atlas:pays:${country}` : 'atlas:integration'
    const leadRole = (Array.isArray(plan) && plan[0]?.role) || (Array.isArray(resultats) && resultats[0]?.role) || 'taizi'
    const leadOffice = charById.get(leadRole)?.office || org.bureaux.find(b => b.id === leadRole)?.id || 'mairie'
    const missionId = `mission:tache:${t.id}`
    const taskDeliveries = deliveriesByTask.get(Number(t.id)) || []
    const taskDeliveriesIds = taskDeliveries.map(d => d.id)
    const missionState = hEtiquetteEtat(t.etat)
    const missionStatut = missionState === 'terminee' ? 'terminee' : missionState === 'bloquee' ? 'bloquee' : (missionState === 'en_cours' ? 'en_cours' : 'planifiee')
    const planLen = Array.isArray(plan) ? plan.length : 0
    const planOk = Array.isArray(resultats) ? resultats.filter(r => r && r.ok).length : 0
    const missionMesure = planLen ? JSON.stringify({ cible: planLen, atteint: Array.isArray(resultats) ? planOk : 0, unite: 'sous-tâches', reste: Math.max(0, planLen - (Array.isArray(resultats) ? planOk : 0)) }) : null
    putMission({
      id: missionId, projet: projetId, tache: Number(t.id), label: `Tâche n°${t.id} · ${t.titre || ''}`.trim(),
      bureau: leadOffice, statut: missionStatut, etat: missionStatut, agent: leadRole || null, zone: zone ? JSON.stringify(zone) : null,
      source: `ville_edict_taches#${t.id}`, debut: Number(t.cree) || null,
      fin: ['terminee', 'bloquee', 'rejetee'].includes(t.etat) ? (Number(t.maj) || null) : null,
      resultat: t.rapport || null, mesure: missionMesure,
      details: JSON.stringify({ etat: t.etat, auteur: t.auteur || null, roles: Array.isArray(plan) ? [...new Set(plan.map(p => p.role).filter(Boolean))] : [], sousTaches: planLen }),
    })
    putObjective({
      id: `objectif:mission:tache:${t.id}`, mission: missionId, label: 'Sous-tâches de la mission',
      cible: planLen ? planLen : null,
      atteint: planLen ? (Array.isArray(resultats) ? planOk : null) : null,
      unite: 'sous-tâches', source: `trace de la tâche n°${t.id}`,
      etat: missionStatut, agent: leadRole || null, zone: zone ? JSON.stringify(zone) : null, mesure: missionMesure,
    })
    const leadBureau = leadRole ? (charById.get(leadRole)?.office || null) : null
    const parentTaskId = `tache:${t.id}`
    putWork({
      id: parentTaskId, mission: missionId, parent: null, kind: 'tache', tache: Number(t.id), ordre: 0,
      label: `Tâche n°${t.id} · ${t.titre || ''}`.trim(), etat: missionStatut === 'terminee' ? 'terminee' : missionStatut === 'bloquee' ? 'bloquee' : missionStatut,
      agent: leadRole || null, bureau: leadOffice || leadBureau || null, zone: zone ? JSON.stringify(zone) : null,
      source: taskDeliveries[0]?.sourceKey || null, livraison: taskDeliveriesIds[0] || null,
      livraisons: JSON.stringify(taskDeliveriesIds), debut: Number(t.cree) || null,
      fin: ['terminee', 'bloquee', 'rejetee'].includes(t.etat) ? (Number(t.maj) || null) : null,
      resultat: t.rapport || null, mesure: hMesureDeLivraison(taskDeliveries[0]),
    })
    if (!Array.isArray(plan)) continue
    plan.forEach((item, index) => {
      const role = item.role || ''
      const agentData = charById.get(role)
      const bureauId = agentData?.office || item.bureau || null
      const roleDeliveries = deliveriesByTaskAgent.get(`${t.id}|${role}`) || []
      const result = resultats.find((r, i) => i === index && r && (r.role === role || !r.role))
        || resultats.find(r => r && r.role === role && (!item.titre || r.titre === item.titre))
        || resultats.find(r => r && r.role === role)
      const roleTrace = trace.filter(x => x.role === role)
      let etat = 'planifiee'
      if (result) etat = result.ok ? 'terminee' : 'bloquee'
      else if (t.etat === 'terminee') etat = roleTrace.some(x => x.ok) ? 'terminee' : 'bloquee'
      else if (t.etat === 'bloquee' || t.etat === 'rejetee') etat = 'bloquee'
      else if (t.etat === 'en_cours') etat = roleTrace.length ? 'en_cours' : 'planifiee'
      const roleZone = roleDeliveries[0]?.zone || zone
      const sourceKey = roleDeliveries[0]?.sourceKey || null
      const finMs = etat === 'terminee' || etat === 'bloquee'
        ? (roleTrace.length ? Number(roleTrace[0].at) || null : (Number(t.maj) || null))
        : null
      putWork({
        id: `sous:${t.id}:${index}`, mission: missionId, parent: parentTaskId, kind: 'sous-tache', tache: Number(t.id), ordre: index + 1,
        label: item.titre || role || `Sous-tâche ${index + 1}`, etat, agent: role || null, bureau: bureauId || null,
        zone: roleZone ? JSON.stringify(roleZone) : null, source: sourceKey,
        livraison: roleDeliveries[0]?.id || null, livraisons: JSON.stringify(roleDeliveries.map(d => d.id)),
        debut: Number(t.cree) || null, fin: finMs, resultat: result?.texte ? String(result.texte).slice(0, 1800) : null,
        mesure: hMesureDeLivraison(roleDeliveries[0]),
      })
    })
  }

  // Missions d'intégration ATLAS par pays et par bureau, avec leur objectif mesurable réel.
  for (const stats of countryStats.values()) {
    const byOffice = new Map()
    for (const entry of stats.entries) {
      for (const m of (Array.isArray(entry.measures) ? entry.measures : [])) {
        const office = m.office || 'source'
        if (!byOffice.has(office)) byOffice.set(office, [])
        byOffice.get(office).push({ id: villeAtlasMeasureId(entry, m), unit: m.unit, theme: m.theme, zone: entry.zone?.label || entry.zone?.code || '' })
      }
    }
    const zone = hSlimZone({ key: `${stats.code}:country`, country: stats.code, scope: 'country', code: stats.code, label: stats.name, title: stats.name })
    const countryDeliveries = deliveriesByCountry.get(stats.code) || []
    const recent = countryDeliveries.some(d => d.at && now - d.at <= HIERARCHIE_RECENT_MS)
    for (const [office, list] of byOffice) {
      const unique = new Map(list.map(x => [x.id, x]))
      const target = unique.size
      const reached = [...unique.keys()].filter(id => deliveredIds.has(id)).length
      const remaining = Math.max(0, target - reached)
      const officeDeliveries = deliveriesByCountryOffice.get(`${stats.code}|${office}`) || []
      const firstAt = officeDeliveries.length ? Math.min(...officeDeliveries.map(d => d.at).filter(Boolean)) : null
      const lastAt = officeDeliveries.length ? Math.max(...officeDeliveries.map(d => d.at).filter(Boolean)) : null
      const missionId = `mission:atlas:${stats.code}:${office}`
      const statut = remaining === 0 ? 'terminee' : (recent || openTaskCountries.has(stats.code) ? 'en_cours' : 'bloquee')
      const zoneJson = JSON.stringify(zone)
      const mesureJson = JSON.stringify({ cible: target, atteint: reached, unite: 'mesures', reste: remaining })
      putMission({
        id: missionId, projet: `atlas:pays:${stats.code}`, tache: null,
        label: `Mesurer ${stats.name} · ${hOfficeLabel(org, office) || office}`,
        bureau: office, statut, etat: statut, agent: null, zone: zoneJson, source: 'catalogue ATLAS · mesures par bureau',
        debut: firstAt, fin: remaining === 0 ? lastAt : null,
        resultat: remaining === 0 ? `${reached}/${target} mesures livrées` : `${remaining} mesure(s) restante(s) sur ${target}`,
        mesure: mesureJson,
        details: JSON.stringify({ pays: stats.code, bureau: office, cible: target, atteint: reached, restant: remaining }),
      })
      putObjective({
        id: `objectif:mission:atlas:${stats.code}:${office}`, mission: missionId,
        label: `Mesures ${stats.name} · ${hOfficeLabel(org, office) || office}`,
        cible: target, atteint: reached, unite: 'mesures', source: 'catalogue ATLAS',
        etat: statut, agent: null, zone: zoneJson, mesure: mesureJson,
      })
    }
  }

  // ── Cahier des charges · lots 2 à 5 : projets, missions, objectifs, tâches et sous-tâches ouverts ──
  const backlogRows = await villeBacklogRows(db).catch(() => [])
  if (backlogRows.length) {
    const byId = new Map(backlogRows.map(r => [r.id, r]))
    const bgTasks = backlogRows.filter(r => r.kind === 'tache')
    const bgStats = villeBacklogStatsDepuis(backlogRows)
    const parsePreuve = r => { try { return r.preuve ? JSON.parse(r.preuve) : null } catch { return null } }
    const root = byId.get('cahier:lots')
    if (root) {
      putProject({
        id: root.id, parent: null, kind: 'projet', label: root.label, source: root.source || 'cahier des charges · lots 2 à 5',
        statut: root.etat === 'terminee' ? 'termine' : root.etat === 'en_cours' ? 'en_cours' : 'ouverte', etat: root.etat,
        agent: null, budget: hBudgetFor(rules, org.bureaux.map(b => b.id)), zone: null, echeance: null,
        progression: bgStats.taches ? bgStats.fait / bgStats.taches : null,
        mesure: JSON.stringify({ cible: bgStats.taches, atteint: bgStats.fait, unite: 'tâches' }),
        details: JSON.stringify({ source: 'ville_backlog', kinds: bgStats.etats, lots: bgStats.lots, ouvertes: bgStats.tachesOuvertes, executablesOuvertes: bgStats.tachesExecutablesOuvertes }),
      })
    }
    for (const row of backlogRows.filter(r => r.kind === 'sous-projet')) {
      const lt = bgStats.lots[row.lot] || { fait: 0, total: 0 }
      putProject({
        id: row.id, parent: 'cahier:lots', kind: 'sous-projet', label: row.label, source: row.source,
        statut: row.etat === 'terminee' ? 'termine' : row.etat === 'en_cours' ? 'en_cours' : 'ouverte', etat: row.etat,
        agent: row.agent || null, budget: hBudgetFor(rules, [row.bureau]), zone: null, echeance: null,
        progression: lt.total ? lt.fait / lt.total : null,
        mesure: JSON.stringify({ cible: lt.total, atteint: lt.fait, unite: 'tâches' }),
        details: JSON.stringify({ source: 'ville_backlog', lot: row.lot, bureau: row.bureau, fait: lt.fait, total: lt.total }),
      })
    }
    for (const row of backlogRows.filter(r => r.kind === 'mission')) {
      const tasks = bgTasks.filter(t => t.parent === row.id)
      const fait = tasks.filter(t => t.etat === 'terminee').length
      const obj = byId.get(row.id + ':objectif')
      const mesure = JSON.stringify({ cible: tasks.length, atteint: fait, unite: 'tâches', reste: tasks.length - fait })
      putMission({
        id: row.id, projet: row.parent, tache: null, label: row.label, bureau: row.bureau || null,
        statut: row.etat, etat: row.etat, agent: row.agent || null, zone: null, source: row.source,
        debut: row.created, fin: row.fin, resultat: `${fait}/${tasks.length} tâche(s) terminée(s) · ${tasks.filter(t => Number(t.executable) === 1 && t.etat === 'ouverte').length} exécutable(s) en attente`,
        details: JSON.stringify({ source: 'ville_backlog', cahier: true, lot: row.lot, point: row.rang, cible: tasks.length, atteint: fait, executable: tasks.filter(t => Number(t.executable) === 1).length }),
        mesure,
      })
      putObjective({
        id: obj?.id || row.id + ':objectif', mission: row.id, label: obj?.label || ('Objectif · ' + row.label),
        cible: tasks.length, atteint: fait, unite: 'tâches', source: obj?.source || row.source,
        etat: obj?.etat || row.etat, agent: row.agent || null, zone: null, mesure,
      })
    }
    for (const row of backlogRows.filter(r => r.kind === 'tache')) {
      const pv = parsePreuve(row)
      const outId = pv?.outbox?.id ?? null
      putWork({
        id: 'tache:' + row.tache, mission: row.parent, parent: null, kind: 'tache', tache: Number(row.tache), lot: row.lot ?? null, ordre: row.rang,
        label: row.label, etat: row.etat, agent: row.agent || null, bureau: row.bureau || null, zone: null, source: row.source,
        livraison: outId, livraisons: JSON.stringify(outId ? [outId] : []), debut: row.created, fin: row.fin,
        resultat: pv ? (pv.ligne_ecran || pv.resultat?.phrase || `Vérificateur ${row.verif} vert · preuve OUTBOX ${pv.outbox?.nom || '—'} · exécution n°${pv.execution ?? '—'}`) : (row.raison ? `${row.etat === 'bloquee' ? 'Tâche bloquée' : 'Tâche ouverte'} · ${row.raison}` : (Number(row.executable) === 1 ? `Exécutable automatiquement · vérificateur ${row.verif}` : 'Tâche ouverte · vérificateur réel absent')),
        mesure: JSON.stringify({ verif: row.verif || null, outbox: pv?.outbox || null, cout: pv?.cout ?? null, executable: Number(row.executable) === 1, raison: row.raison || null, resultat: pv?.resultat || null, ligne_ecran: pv?.ligne_ecran || pv?.resultat?.phrase || null }),
      })
    }
    for (const row of backlogRows.filter(r => r.kind === 'sous-tache')) {
      const task = byId.get(row.parent)
      const pv = parsePreuve(row)
      const outId = pv?.outbox?.id ?? null
      putWork({
        id: `sous:cahier:${row.tache}:${row.rang}`, mission: task?.parent || null, parent: 'tache:' + row.tache, kind: 'sous-tache',
        tache: Number(row.tache), lot: row.lot ?? null, ordre: row.rang, label: row.label, etat: row.etat, agent: row.agent || null, bureau: row.bureau || null,
        zone: null, source: row.source, livraison: outId, livraisons: JSON.stringify(outId ? [outId] : []),
        debut: row.created, fin: row.fin,
        resultat: pv ? (pv.ligne_ecran || pv.resultat?.phrase || `${row.verif} vérifié · preuve OUTBOX ${pv.outbox?.nom || '—'}`) : (row.raison ? `${row.etat === 'bloquee' ? 'Tâche bloquée' : 'Tâche ouverte'} · ${row.raison}` : (Number(row.executable) === 1 ? 'En attente de la passe de la boucle' : 'Tâche ouverte · vérificateur réel absent')),
        mesure: JSON.stringify({ verif: row.verif || null, outbox: pv?.outbox || null, executable: Number(row.executable) === 1, raison: row.raison || null, resultat: pv?.resultat || null, ligne_ecran: pv?.ligne_ecran || pv?.resultat?.phrase || null }),
      })
    }
  }

  return { goal: goalRow, projects: [...projects.values()], missions: [...missions.values()], objectives: [...objectives.values()], works: [...works.values()] }
}

async function villeHierarchyApply(db, data) {
  for (const table of ['ville_hierarchie_objectif', 'ville_hierarchie_projets', 'ville_hierarchie_missions', 'ville_hierarchie_objectifs', 'ville_hierarchie_taches']) {
    await sql(db, `DELETE FROM ${table}`).run()
  }
  const g = data.goal
  await sql(db, 'INSERT INTO ville_hierarchie_objectif(id,label,cible,atteint,unite,source,maj,parent,etat,agent,zone,mesure) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    g.id, g.label, g.cible, g.atteint, g.unite, g.source, g.maj, g.parent ?? null, g.etat ?? null, g.agent ?? null, g.zone ?? null, g.mesure ?? null).run()
  for (const p of data.projects) {
    await sql(db, `INSERT INTO ville_hierarchie_projets(id,parent,kind,label,source,statut,budget,zone,echeance,progression,details,maj,etat,agent,mesure)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      p.id, p.parent, p.kind, p.label, p.source, p.statut, p.budget, p.zone, p.echeance, p.progression, p.details, p.maj, p.etat ?? p.statut ?? null, p.agent ?? null, p.mesure ?? null).run()
  }
  for (const m of data.missions) {
    await sql(db, `INSERT INTO ville_hierarchie_missions(id,projet,tache,label,bureau,statut,zone,source,debut,fin,resultat,details,maj,etat,agent,mesure)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      m.id, m.projet, m.tache, m.label, m.bureau, m.statut, m.zone, m.source, m.debut, m.fin, m.resultat, m.details, m.maj, m.etat ?? m.statut ?? null, m.agent ?? null, m.mesure ?? null).run()
  }
  for (const o of data.objectives) {
    await sql(db, 'INSERT INTO ville_hierarchie_objectifs(id,mission,label,cible,atteint,unite,source,maj,etat,agent,zone,mesure) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      o.id, o.mission, o.label, o.cible, o.atteint, o.unite, o.source, o.maj, o.etat ?? null, o.agent ?? null, o.zone ?? null, o.mesure ?? null).run()
  }
  for (const w of data.works) {
    await sql(db, `INSERT INTO ville_hierarchie_taches(id,mission,parent,kind,tache,ordre,label,etat,agent,bureau,zone,source,livraison,livraisons,debut,fin,resultat,maj,mesure)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      w.id, w.mission, w.parent, w.kind, w.tache, w.ordre, w.label, w.etat, w.agent, w.bureau, w.zone, w.source, w.livraison, w.livraisons, w.debut, w.fin, w.resultat, w.maj, w.mesure ?? null).run()
  }
}

async function villeHierarchyEnsure(db, { force = false } = {}) {
  if (!db?.prepare) return null
  const memo = globalThis.__villeHierarchyMemo ||= new WeakMap()
  let state = memo.get(db)
  if (state?.pending) { try { await state.pending } catch {} }
  state = memo.get(db) || {}
  const sig = await villeHierarchySignature(db)
  if (!force && state.sig === sig && state.ready) return null
  if (!state.sig) {
    let existing = null
    try { existing = await sql(db, 'SELECT COUNT(*) n FROM ville_hierarchie_objectif').first() } catch {}
    if (!existing || !Number(existing.n)) force = true
  }
  const run = (async () => {
    const data = await villeHierarchyCompute(db)
    await villeHierarchyApply(db, data)
    memo.set(db, { sig, ready: true })
    return data
  })()
  memo.set(db, { ...state, pending: run })
  try { return await run } catch (error) { memo.delete(db); throw error }
}

function hRowProject(r) {
  if (!r) return null
  return { ...r, etat: r.etat || r.statut || null, agent: r.agent || null, zone: hStoredZone(r.zone), mesure: hParse(r.mesure, null), details: hParse(r.details, null) }
}
function hRowMission(r) {
  if (!r) return null
  return { ...r, parent: r.projet || null, etat: r.etat || r.statut || null, agent: r.agent || null, zone: hStoredZone(r.zone), mesure: hParse(r.mesure, null), details: hParse(r.details, null) }
}
function hRowObjective(r) {
  if (!r) return null
  return { ...r, parent: r.mission || null, etat: r.etat || null, agent: r.agent || null, zone: hStoredZone(r.zone), mesure: hParse(r.mesure, null) }
}
function hRowWork(r) {
  if (!r) return null
  const lot = /^cahier · lot (\d+)/.exec(String(r.source || ''))?.[1]
  return { ...r, etat: r.etat || null, agent: r.agent || null, lot: lot != null ? Number(lot) : null, zone: hStoredZone(r.zone), livraisons: hParse(r.livraisons, []), mesure: hParse(r.mesure, null), details: hParse(r.details, null) }
}

async function villeHierarchyMaps(db) {
  const [goals, pRows, mRows, oRows, wRows] = await Promise.all([
    sql(db, 'SELECT * FROM ville_hierarchie_objectif').all(),
    sql(db, 'SELECT * FROM ville_hierarchie_projets ORDER BY CASE kind WHEN \'projet\' THEN 0 ELSE 1 END, id').all(),
    sql(db, 'SELECT * FROM ville_hierarchie_missions ORDER BY id').all(),
    sql(db, 'SELECT * FROM ville_hierarchie_objectifs ORDER BY id').all(),
    sql(db, 'SELECT * FROM ville_hierarchie_taches ORDER BY COALESCE(tache,0) DESC, ordre, id').all(),
  ])
  const goalRaw = goals.results?.[0] || null
  const goal = goalRaw ? { ...goalRaw, parent: goalRaw.parent ?? null, etat: goalRaw.etat ?? null, agent: goalRaw.agent ?? null, zone: hStoredZone(goalRaw.zone), mesure: hParse(goalRaw.mesure, null) } : null
  const projects = new Map((pRows.results || []).map(r => [r.id, hRowProject(r)]))
  const missions = new Map((mRows.results || []).map(r => [r.id, hRowMission(r)]))
  const objectives = new Map((oRows.results || []).map(r => [r.id, hRowObjective(r)]))
  const works = new Map((wRows.results || []).map(r => [r.id, hRowWork(r)]))
  const missionByTache = new Map()
  for (const m of missions.values()) if (m.tache != null) missionByTache.set(Number(m.tache), m)
  const workByTache = new Map()
  const subtaskByTacheAgent = new Map()
  for (const w of works.values()) {
    if (w.kind === 'tache' && w.tache != null) workByTache.set(Number(w.tache), w)
    if (w.kind === 'sous-tache' && w.tache != null && w.agent) {
      const k = `${w.tache}|${w.agent}`
      if (!subtaskByTacheAgent.has(k)) subtaskByTacheAgent.set(k, w)
    }
  }
  const objectiveByMission = new Map()
  for (const o of objectives.values()) {
    if (!objectiveByMission.has(o.mission)) objectiveByMission.set(o.mission, [])
    objectiveByMission.get(o.mission).push(o)
  }
  return { goal, projects, missions, objectives, works, missionByTache, workByTache, subtaskByTacheAgent, objectiveByMission }
}

// File réelle lue dans la hiérarchie : tâches de tête non terminales (cahier et Édict).
// Chaque ligne porte son agent, son bureau et son exécutabilité réelle mesurée en base.
const HIERARCHIE_ETATS_OUVERTS = ['ouverte', 'recue', 'planifiee', 'en_revue', 'distribuee', 'attribuee', 'en_cours']
async function villeHierarchyFileOuverte(db) {
  await villeHierarchyEnsure(db).catch(() => {})
  const ph = HIERARCHIE_ETATS_OUVERTS.map(() => '?').join(',')
  const rows = (await sql(db, `SELECT id,mission,parent,kind,tache,ordre,label,etat,agent,bureau,zone,source,debut,fin,resultat,maj,mesure
    FROM ville_hierarchie_taches WHERE kind='tache' AND etat IN (${ph})
    ORDER BY CASE etat WHEN 'en_cours' THEN 0 WHEN 'ouverte' THEN 1 ELSE 2 END, COALESCE(tache,0), ordre, id`, ...HIERARCHIE_ETATS_OUVERTS).all()).results || []
  const taches = rows.map(r => {
    const mesure = hParse(r.mesure, null)
    const lot = /^cahier · lot (\d+)/.exec(String(r.source || ''))?.[1]
    return {
      id: r.id, mission: r.mission || null, tache: r.tache ?? null, label: r.label || r.id,
      etat: r.etat || null, agent: r.agent || null, bureau: r.bureau || null,
      source: r.source || null, lot: lot != null ? Number(lot) : null,
      executable: mesure?.executable === true, verif: mesure?.verif || null, raison: mesure?.raison || null,
      maj: Number(r.maj) || null,
    }
  })
  const parBureau = {}
  for (const t of taches) {
    const b = t.bureau || 'sans-bureau'
    parBureau[b] = (parBureau[b] || 0) + 1
  }
  let sousTachesPlanifiees = 0
  try {
    const sub = await sql(db, "SELECT COUNT(*) n FROM ville_hierarchie_taches WHERE kind='sous-tache' AND etat IN ('planifiee','en_cours')").first()
    sousTachesPlanifiees = Number(sub?.n || 0)
  } catch {}
  return {
    taches, total: taches.length, executables: taches.filter(t => t.executable).length,
    ouvertes: taches.filter(t => t.etat === 'ouverte').length,
    planifiees: taches.filter(t => t.etat === 'planifiee').length,
    parBureau, sousTachesPlanifiees,
  }
}

function villeHierarchyChainFor(hier, mission, work = null, subtask = null) {
  if (!hier) return null
  const project = mission ? hier.projects.get(mission.projet) || null : null
  const subproject = project && project.kind === 'sous-projet' ? project : null
  const rootProject = subproject && subproject.parent ? hier.projects.get(subproject.parent) || null : project
  const objective = mission ? (hier.objectiveByMission.get(mission.id) || [])[0] || null : null
  return {
    goal: hier.goal ? { id: hier.goal.id, label: hier.goal.label } : null,
    project: rootProject ? { id: rootProject.id, label: rootProject.label } : null,
    subproject: subproject ? { id: subproject.id, label: subproject.label } : null,
    mission: mission ? { id: mission.id, label: mission.label } : null,
    objective: objective ? { id: objective.id, label: objective.label } : null,
    task: work ? { id: work.id, tache: work.tache, label: work.label } : null,
    subtask: subtask ? { id: subtask.id, label: subtask.label } : null,
  }
}

function villeHierarchyForDelivery(d, ctx) {
  const hier = ctx?.hier
  if (!hier) return null
  const taskId = d?.task?.id != null ? Number(d.task.id) : null
  const agentId = d?.agent?.id || ''
  let mission = taskId != null ? hier.missionByTache.get(taskId) || null : null
  if (!mission && d?.zone?.country) mission = hier.missions.get(`mission:atlas:${d.zone.country}:${d.bureau?.id || ''}`) || null
  const work = taskId != null ? hier.workByTache.get(taskId) || null : null
  const subtask = taskId != null && agentId ? hier.subtaskByTacheAgent.get(`${taskId}|${agentId}`) || null : null
  return villeHierarchyChainFor(hier, mission, work, subtask)
}

function villeHierarchyCrumbs(hier, projectId, missionId, taskId) {
  const crumbs = []
  if (hier.goal) crumbs.push({ kind: 'goal', id: hier.goal.id, label: 'Objectif d’ensemble · ' + hier.goal.label })
  if (projectId) {
    const p = hier.projects.get(projectId)
    const root = p?.parent ? hier.projects.get(p.parent) : p
    if (root) crumbs.push({ kind: 'project', id: root.id, label: root.label })
    if (p && p.kind === 'sous-projet' && p.id !== root?.id) crumbs.push({ kind: 'subproject', id: p.id, label: p.label })
  }
  if (missionId) {
    const m = hier.missions.get(missionId)
    if (m) crumbs.push({ kind: 'mission', id: m.id, label: m.label })
  }
  if (taskId != null) {
    const w = hier.workByTache.get(Number(taskId))
    if (w) crumbs.push({ kind: 'task', id: String(w.tache), label: w.label })
  }
  return crumbs
}

async function villeHierarchyDetail(ctx, kind, cleanId, deliveries) {
  const hier = ctx?.hier
  if (!hier) return null
  if (kind === 'goal') {
    const g = hier.goal
    if (!g || g.id !== cleanId) return { ok: false, status: 404, error: 'Objectif inconnu : ' + cleanId }
    const roots = [...hier.projects.values()].filter(p => !p.parent).map(p => ({
      ...p, nbSousProjets: [...hier.projects.values()].filter(x => x.parent === p.id).length,
      nbMissions: [...hier.missions.values()].filter(m => m.projet === p.id || (hier.projects.get(m.projet)?.parent === p.id)).length,
    }))
    return {
      ok: true, kind, goal: g, projects: roots, breadcrumbs: [{ kind: 'goal', id: g.id, label: 'Objectif d’ensemble · ' + g.label }],
      counts: {
        projets: roots.length, sousProjets: [...hier.projects.values()].filter(p => p.kind === 'sous-projet').length,
        missions: hier.missions.size, objectifs: hier.objectives.size,
        taches: [...hier.works.values()].filter(w => w.kind === 'tache').length,
        sousTaches: [...hier.works.values()].filter(w => w.kind === 'sous-tache').length,
      },
    }
  }
  if (kind === 'project' || kind === 'subproject') {
    const p = hier.projects.get(cleanId)
    if (!p) return { ok: false, status: 404, error: 'Projet inconnu : ' + cleanId }
    const parent = p.parent ? hier.projects.get(p.parent) : null
    const root = p.kind === 'sous-projet' && parent ? parent : p
    const children = [...hier.projects.values()].filter(x => x.parent === p.id)
    const missions = [...hier.missions.values()].filter(m => m.projet === p.id).map(m => ({
      ...m, objectifs: hier.objectiveByMission.get(m.id) || [],
    }))
    const missionIds = new Set(missions.map(m => m.id))
    const related = deliveries.filter(d => missionIds.has(d.hierarchie?.mission?.id)).slice(0, 40)
    return {
      ok: true, kind, project: p, parent, root, goal: hier.goal, children, missions, deliveries: related,
      breadcrumbs: villeHierarchyCrumbs(hier, p.id),
    }
  }
  if (kind === 'mission') {
    const m = hier.missions.get(cleanId)
    if (!m) return { ok: false, status: 404, error: 'Mission inconnue : ' + cleanId }
    const project = hier.projects.get(m.projet) || null
    const parent = project?.parent ? hier.projects.get(project.parent) : null
    const root = project?.kind === 'sous-projet' && parent ? parent : project
    const objectives = hier.objectiveByMission.get(m.id) || []
    const tasks = [...hier.works.values()].filter(w => w.mission === m.id && w.kind === 'tache')
    const related = deliveries.filter(d => d.hierarchie?.mission?.id === m.id).slice(0, 40)
    let affectations = []
    try { affectations = (await sql(ctx.db, 'SELECT id,agent,role,bureau,projet,motif,statut,at,fin FROM ville_autonomie_affectations WHERE mission=? ORDER BY id DESC LIMIT 10', m.id).all()).results } catch {}
    const crumbs = [...villeHierarchyCrumbs(hier, m.projet), { kind: 'mission', id: m.id, label: m.label }]
    return {
      ok: true, kind, mission: m, project, root, goal: hier.goal, objectives, tasks, deliveries: related, affectations,
      bureau: m.bureau ? ctx.bureaux.get(m.bureau) || { id: m.bureau, label: m.bureau } : null,
      breadcrumbs: crumbs,
    }
  }
  if (kind === 'objective') {
    const o = hier.objectives.get(cleanId)
    if (!o) return { ok: false, status: 404, error: 'Objectif inconnu : ' + cleanId }
    const mission = hier.missions.get(o.mission) || null
    const project = mission ? hier.projects.get(mission.projet) || null : null
    const parent = project?.parent ? hier.projects.get(project.parent) : null
    const root = project?.kind === 'sous-projet' && parent ? parent : project
    const tasks = mission ? [...hier.works.values()].filter(w => w.mission === mission.id && w.kind === 'tache') : []
    const crumbs = mission ? [...villeHierarchyCrumbs(hier, mission.projet), { kind: 'mission', id: mission.id, label: mission.label }, { kind: 'objective', id: o.id, label: o.label }] : [{ kind: 'objective', id: o.id, label: o.label }]
    return { ok: true, kind, objective: o, mission, project, root, goal: hier.goal, tasks, breadcrumbs: crumbs }
  }
  if (kind === 'subtask') {
    const w = hier.works.get(cleanId) || hier.works.get('sous:' + cleanId)
    if (!w) return { ok: false, status: 404, error: 'Sous-tâche inconnue : ' + cleanId }
    const mission = hier.missions.get(w.mission) || null
    const project = mission ? hier.projects.get(mission.projet) || null : null
    const parent = project?.parent ? hier.projects.get(project.parent) : null
    const root = project?.kind === 'sous-projet' && parent ? parent : project
    const objective = hier.objectiveByMission.get(w.mission)?.[0] || null
    const task = w.parent ? hier.works.get(w.parent) : null
    const agent = w.agent ? ctx.agents.get(w.agent) || null : null
    const bureau = ctx.bureaux.get(w.bureau) || (agent?.office ? ctx.bureaux.get(agent.office) : null) || null
    const zone = w.zone || null
    const related = deliveries.filter(d => d.hierarchie?.subtask?.id === w.id || (Array.isArray(w.livraisons) && w.livraisons.includes(d.id)))
    const crumbs = mission ? [...villeHierarchyCrumbs(hier, mission.projet, mission.id, w.tache), { kind: 'subtask', id: w.id, label: w.label }] : [{ kind: 'subtask', id: w.id, label: w.label }]
    return {
      ok: true, kind, subtask: w, task, mission, objective, project, root, goal: hier.goal,
      agent: agent ? { id: agent.id, name: agent.name, role: agent.role || '' } : (w.agent ? { id: w.agent, name: w.agent, role: '' } : null),
      bureau: bureau ? { id: bureau.id, label: bureau.label } : null, zone, sourceKey: w.source || null, deliveries: related,
      breadcrumbs: crumbs,
    }
  }
  return null
}

async function villeHierarchyView(db) {
  await villeHierarchyEnsure(db)
  const hier = await villeHierarchyMaps(db)
  return {
    ok: true, at: Date.now(), goal: hier.goal,
    projects: [...hier.projects.values()], missions: [...hier.missions.values()],
    objectives: [...hier.objectives.values()], tasks: [...hier.works.values()],
    cahier: await villeBacklogStats(db).catch(() => null),
    counts: {
      projets: [...hier.projects.values()].filter(p => p.kind === 'projet').length,
      sousProjets: [...hier.projects.values()].filter(p => p.kind === 'sous-projet').length,
      missions: hier.missions.size, objectifs: hier.objectives.size,
      taches: [...hier.works.values()].filter(w => w.kind === 'tache').length,
      sousTaches: [...hier.works.values()].filter(w => w.kind === 'sous-tache').length,
    },
  }
}

function villeHierarchySummary(hier) {
  if (!hier) return { goal: null, projects: [], missions: [], counts: null }
  const compactProject = p => ({
    id: p.id, parent: p.parent, kind: p.kind, label: p.label, statut: p.statut, etat: p.etat,
    agent: p.agent, budget: p.budget, zone: p.zone, echeance: p.echeance, progression: p.progression,
    mesure: p.mesure, source: p.source, details: p.details,
  })
  const compactMission = m => ({
    id: m.id, parent: m.parent, projet: m.projet, tache: m.tache, label: m.label, bureau: m.bureau,
    statut: m.statut, etat: m.etat, agent: m.agent, zone: m.zone, mesure: m.mesure,
    debut: m.debut, fin: m.fin, resultat: m.resultat,
  })
  return {
    goal: hier.goal,
    projects: [...hier.projects.values()].map(compactProject),
    missions: [...hier.missions.values()].map(compactMission),
    counts: {
      projets: [...hier.projects.values()].filter(p => p.kind === 'projet').length,
      sousProjets: [...hier.projects.values()].filter(p => p.kind === 'sous-projet').length,
      missions: hier.missions.size, objectifs: hier.objectives.size,
      taches: [...hier.works.values()].filter(w => w.kind === 'tache').length,
      sousTaches: [...hier.works.values()].filter(w => w.kind === 'sous-tache').length,
    },
  }
}
