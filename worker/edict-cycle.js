// Idle City · Edict — cycle autonome périodique de la ville.
// Taizi regarde la file, Zhongshu planifie ce qui manque réellement, Menxia contrôle,
// Shangshu distribue et les ministères mesurent de nouvelles zones et de nouveaux thèmes
// dans les vraies sources. Aucun scénario figé : ce qui est déjà livré est sauté.

async function villeEdictCycleExec(db, personnage, tool, input, output, ok, started, kind = 'autonome') {
  await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
    personnage, kind, tool, JSON.stringify(input || {}).slice(0, 1000), String(output || '').slice(0, 900), ok ? 1 : 0, started, Date.now() - started).run()
}

async function villeEdictCycleFeed(db, body, meta = {}) {
  const text = String(body || '').slice(0, 4000)
  await villeAddMessage(db, { channel: 'person:taizi', personnage: 'taizi', sender: 'taizi', role: 'assistant', body: text, kind: 'cycle', meta }).catch(() => {})
  await villeAddMessage(db, { channel: 'place:conseil', sender: 'taizi', role: 'assistant', body: text, kind: 'cycle', meta }).catch(() => {})
  await appendBayJournal(db, text.slice(0, 180)).catch(() => {})
}

async function villeEdictDeliveredSet(db) {
  const set = new Set((await sql(db, 'SELECT id FROM ville_livraisons').all()).results.map(r => r.id))
  try {
    const fs = await villeFs()
    const dir = await villeAtlasDir()
    if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) if (name.endsWith('.json')) set.add(name.slice(0, -5))
  } catch {}
  return set
}

// Ce qui manque vraiment en base et sur disque : toutes les zones et tous les thèmes
// découverts dans les sources (régions italiennes, zones administratives françaises,
// autres pays des registres), pas seulement la santé et le territoire d'un pays.
async function villeEdictPlanMissing(db) {
  const release = (() => { try { return JSON.parse(files['/data/it-release.json']) } catch { return {} } })()
  const releaseAt = release?.report?.at && Number.isFinite(Date.parse(release.report.at)) ? new Date(release.report.at).toISOString() : null
  const catalog = villeAtlasZoneCatalog()
  const pending = await villeAtlasPendingZones(db)
  const sourceFiles = [...new Set(catalog.flatMap(e => villeAtlasFiles(e)))]
  const dates = [...new Set(catalog.map(e => String(e.source?.releve || e.measuredAt || '').slice(0, 10)).filter(Boolean))]
  const countries = [...new Set(catalog.map(e => e.zone.country).filter(Boolean))]
  const themes = [...new Set(catalog.flatMap(e => e.measures.map(m => m.theme)).filter(Boolean))]
  return {
    release, releaseAt, rows: release.rows || [], catalog, pending,
    countries, themes, files: sourceFiles, dates, zones: catalog.length,
    source: {
      name: 'Idle City · relevé ATLAS',
      dataset: `${countries.length} pays, ${catalog.length} zones, ${themes.length} thèmes découverts`,
      file: sourceFiles.join(' ; '),
      releve: dates.join(', '),
    },
  }
}

async function villeEdictCityState(db, role) {
  const unit = role === 'libu_hr' ? 'agents' : 'robots'
  const current = role === 'libu_hr'
    ? Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
    : Number((await sql(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'").first())?.n || 0)
  const last = await sql(db, 'SELECT valeur,mesure_le,at FROM ville_livraisons WHERE unite=? ORDER BY at DESC, id LIMIT 1', unit).first()
  const today = new Date().toISOString().slice(0, 10)
  const sameDay = last && String(last.mesure_le || '').slice(0, 10) === today
  const needed = !last || Number(last.valeur) !== current || !sameDay
  return {
    needed, unit, current,
    reason: needed
      ? `${unit} : ${current} (dernière livraison ${last ? `${last.valeur} au ${String(last.mesure_le).slice(0, 10)}` : 'absente'})`
      : `${unit} inchangés (${current}) depuis la livraison du ${String(last.mesure_le).slice(0, 10)}`,
  }
}

async function villeEdictCycleCityMeasure(db, { role, tacheId, tacheTitre }) {
  const state = await villeEdictCityState(db, role)
  if (!state.needed) return { skipped: true, reason: state.reason, unit: state.unit, value: state.current }
  const d = await villeAtlasWriteDelivery(db, {
    theme: 'ville', zone: { country: 'IT', scope: 'ville', label: 'Idle City' }, value: state.current, unit: state.unit,
    measuredAt: new Date().toISOString(),
    source: { name: 'Idle City', dataset: role === 'libu_hr' ? 'ville_personnages (city.sqlite)' : 'ville_edict_robots (city.sqlite)', licence: 'interne' },
    bureau: role === 'libu_hr' ? 'mairie' : 'bases', agentId: role, tache: tacheId, tacheTitre,
  })
  return { skipped: false, delivery: d, unit: state.unit, value: state.current }
}

// Un personnage hors rôles Édict fait sa garde réelle à chaque cycle : lecture datée d'une source locale.
async function villeEdictCycleGarde(db, env, queryRegion = '18') {
  const chars = await getPersonnages(db)
  const edictIds = new Set(['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'libu', 'bingbu', 'xingbu', 'gongbu', 'libu_hr', 'zaochao', 'main'])
  const candidates = chars.filter(c => !edictIds.has(c.id) && c.pack !== 'edict' && c.kind !== 'robot' && c.kind !== 'sous-agent')
  if (!candidates.length) return null
  candidates.sort((a, b) => Number(a.lastExecutionAt || a.lastAt || 0) - Number(b.lastExecutionAt || b.lastAt || 0) || String(a.id).localeCompare(String(b.id)))
  const ch = candidates[0]
  const started = Date.now()
  const conn = ch.connectors || []
  let tool = 'contexte', summary = ''
  await villeMarkActivity(db, ch.id, { status: 'working', action: 'Garde autonome · lecture de source', detail: ch.instruction || '', kind: 'cycle' }).catch(() => {})
  try {
    const droit = tool === 'contexte'
      ? await villeDroitsVerifierPoste(db, ch.id, { contexte: 'garde autonome', par: 'cycle' })
      : await villeDroitsVerifier(db, ch.id, tool, { contexte: 'garde autonome · ' + tool, par: 'cycle' })
    if (!droit.ok) throw Object.assign(Error(droit.motif), { publicMessage: droit.motif })
    if (conn.includes('istat')) {
      tool = 'istat'
      summary = (await villeIstat(queryRegion)).summary
    } else if (conn.includes('observations')) {
      tool = 'observations'
      summary = (await villeObservations(db)).summary
    } else if (conn.includes('documents')) {
      tool = 'documents'
      summary = (await villeDocuments(db)).summary
    } else if (conn.includes('connecteurs')) {
      tool = 'connecteurs'
      summary = (await villeConnectorState()).summary
    } else {
      summary = await villeContext(db, env, ch)
      summary = String(summary || '').split('\n').filter(Boolean).slice(0, 2).join(' · ')
      if (!summary) summary = 'Contexte réel relu dans la base de la ville.'
    }
    summary = String(summary).slice(0, 700)
    await villeEdictCycleExec(db, ch.id, tool, { cycle: true, garde: true, query: queryRegion }, summary, true, started)
    await villeMarkActivity(db, ch.id, { status: 'done', action: `Garde autonome · ${tool}`, detail: summary, kind: 'cycle' })
    return { id: ch.id, name: ch.name, tool, summary: summary.slice(0, 240) }
  } catch (error) {
    const message = String(error?.message || error).slice(0, 240)
    await villeEdictCycleExec(db, ch.id, tool, { cycle: true, garde: true, query: queryRegion }, message, false, started)
    await villeMarkActivity(db, ch.id, { status: 'blocked', action: `Garde autonome · ${tool}`, detail: message, ok: false, kind: 'cycle' }).catch(() => {})
    return { id: ch.id, name: ch.name, tool, error: message }
  }
}

async function villeEdictAutonomousCycle(db, env = {}) {
  if (globalThis.__villeEdictCycleBusy) return { ok: false, skipped: true, reason: 'cycle déjà en cours' }
  globalThis.__villeEdictCycleBusy = true
  const started = Date.now()
  const running = globalThis.__villeEdictEnCours ||= new Set()
  let autoCycleId = null
  let projetsAvant = new Map()
  try {
    await ensureVille(db)
    await villeAtlasMigrateTypedIds(db).catch(() => null)
    await villeAtlasRegenZoneContours(db).catch(() => null)
    await villeAtlasPruneLegacyUnits(db).catch(() => 0)
    // Reprise après redémarrage : tout cycle resté « en_cours » d'un processus arrêté est clos.
    await sql(db, "UPDATE ville_autonomie_cycles SET statut='interrompu', fin=COALESCE(fin,?), resume=COALESCE(resume,'Cycle interrompu avant redémarrage') WHERE statut='en_cours'", started).run()
    autoCycleId = await villeAutonomieCycleStart(db, { declencheur: 'cycle autonome', acteur: 'taizi' })
    try { projetsAvant = new Map((await sql(db, 'SELECT id,statut FROM ville_hierarchie_projets').all().results || []).map(r => [r.id, r.statut])) } catch {}
    // 1. Taizi regarde la file, relance les tâches sans suite, redistribue ou escalade les vrais blocages.
    const openRows = (await sql(db, "SELECT id,etat FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','en_cours') ORDER BY id").all()).results
    const reprise = await villeAutonomieReprendre(db, env, { cycleId: autoCycleId, running, now: started })
    const resumed = reprise.resumed
    const taiziStarted = Date.now()
    const taiziLine = `File Edict : ${openRows.length} tâche(s) ouverte(s)${resumed.length ? ` ; reprise de la tâche n°${resumed.join(', n°')}` : ''}${reprise.escalades.length ? ` ; ${reprise.escalades.length} blocage(s) escaladé(s) à Jules` : ''}.`
    await villeMarkActivity(db, 'taizi', { status: 'working', action: 'Revue de la file Edict', detail: taiziLine, kind: 'cycle' }).catch(() => {})
    await villeEdictCycleExec(db, 'taizi', 'file-edict', { ouvertes: openRows.length, reprises: resumed }, taiziLine, true, taiziStarted)
    await villeMarkActivity(db, 'taizi', { status: 'done', action: 'Revue de la file Edict', detail: taiziLine, kind: 'cycle' }).catch(() => {})

    // 2. Zhongshu planifie ce qui manque réellement dans les sources datées.
    const org = villeOrg()
    const plan = await villeEdictPlanMissing(db)
    const next = plan.pending[0]
    const zStarted = Date.now()
    if (!next && !(await villeEdictCityState(db, 'libu_hr')).needed && !(await villeEdictCityState(db, 'gongbu')).needed) {
      const msg = `Rien de neuf trouvé le ${new Date().toISOString().slice(0, 10)} : ${plan.zones} zones dans ${plan.countries.length} pays (${plan.countries.join(', ')}) et ${plan.themes.length} thèmes (${plan.themes.join(', ')}) balayés — sources ${plan.files.join(' ; ')}, relevés du ${plan.dates.join(', ')}. Toutes les zones et tous les thèmes découverts sont déjà livrés.`
      await villeMarkActivity(db, 'zhongshu', { status: 'working', action: 'Recherche de travail nouveau', detail: 'Vérification des livraisons déjà déposées.', kind: 'cycle' }).catch(() => {})
      await villeEdictCycleExec(db, 'zhongshu', 'planification', { manque: 0, source: plan.source }, msg, true, zStarted)
      await villeMarkActivity(db, 'zhongshu', { status: 'done', action: 'Aucun travail nouveau', detail: msg, kind: 'cycle' }).catch(() => {})
      // Même sans mesure source manquante, chaque bureau et chaque agent travaillent : tâche
      // réelle, zone réelle la moins récemment livrée, livraison datée par bureau.
      const workOrder = `Cycle autonome · travail des bureaux · ${new Date().toISOString().slice(0, 10)}`
      const workTaskId = await villeEdictCreateTask(db, workOrder, 'autonome')
      await sql(db, 'UPDATE ville_edict_taches SET titre=? WHERE id=?', 'Cycle autonome · travail des bureaux', workTaskId).run()
      await villeEdictSetState(db, workTaskId, 'planifiee')
      const workZonePreview = await villeAutonomieZoneTravail(db, null)
      const workZoneKey = workZonePreview ? (workZonePreview.key || villeAtlasZoneKey(workZonePreview.zone)) : null
      if (workZonePreview) {
        await villeAutonomieLog(db, {
          cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'choisir_zone',
          cible: workZoneKey, cible_label: villeAtlasZoneTitle(workZonePreview), ref_zone: workZoneKey, ref_tache: workTaskId,
          motif: `Zone de travail réelle : ${villeAtlasZoneTitle(workZonePreview)} (la moins récemment livrée) · aucune mesure source ne manque (${plan.zones} zones déjà livrées) · tâche n°${workTaskId}.`,
          declencheur: { zone: workZoneKey, zonesLivrees: plan.zones, zonesEnAttente: 0, mesuresEnAttente: 0, source: plan.source?.file || plan.source?.name || null, releve: plan.source?.releve || null, tache: workTaskId },
        }).catch(() => {})
      }
      const zhongTrace = `Aucune mesure source ne manque (${plan.zones} zones, ${plan.themes.length} thèmes déjà livrés) : zhongshu ouvre le travail réel des bureaux.`
      await villeEdictTrace(db, workTaskId, 'zhongshu', 'planification', zhongTrace, 1)
      await villeEdictCycleExec(db, 'zhongshu', 'planification', { tache: workTaskId, zones: plan.zones }, zhongTrace, true, Date.now())
      await villeEdictSetState(db, workTaskId, 'en_revue')
      await villeEdictTrace(db, workTaskId, 'menxia', 'approbation', `Plan de travail des bureaux réel : ${org.bureaux.length} bureaux, agents réels de ville_personnages.`, 1)
      await villeEdictSetState(db, workTaskId, 'distribuee')
      const officesWork = org.bureaux.map(b => b.id)
      await sql(db, 'UPDATE ville_edict_taches SET distribution=? WHERE id=?', JSON.stringify(officesWork), workTaskId).run()
      await villeEdictTrace(db, workTaskId, 'shangshu', 'distribution', `Distribution du travail réel aux ${officesWork.length} bureaux : ${officesWork.join(', ')}.`, 1)
      await villeEdictSetState(db, workTaskId, 'en_cours')
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'deleguer',
        cible: officesWork.join(','), cible_label: org.bureaux.map(b => b.label).join(' · '), ref_tache: workTaskId, ref_zone: workZoneKey,
        motif: `Travail des bureaux · tâche n°${workTaskId} : ${officesWork.length} bureau(x) et leurs agents réels engagés sur la zone la moins récemment livrée · aucune mesure source en attente.`,
        declencheur: { tache: workTaskId, bureaux: officesWork, zones: plan.zones, mesuresEnAttente: 0, source: plan.source?.file || plan.source?.name || null },
      }).catch(() => {})
      const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
      const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
      const travail = await villeAutonomieTravailBureaux(db, env, { cycleId: autoCycleId, tacheId: workTaskId, tacheTitre: 'Cycle autonome · travail des bureaux', zone: workZonePreview, now: Date.now() }).catch(e => ({ zone: null, deliveries: [], agents: 0, bureaux: [], error: String(e?.message || e) }))
      const travailOk = travail.deliveries?.length || 0
      const workRapport = `Bilan du travail des bureaux : ${travailOk}/${org.bureaux.length} bureau(x) ont livré, ${travail.agents || 0} agent(s) ont exécuté leur tâche sur ${travail.zone?.title || '—'}.`
      await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,distribution=?,maj=? WHERE id=?',
        JSON.stringify(travail.bureaux || []), workRapport, travailOk > 0 ? 'terminee' : 'bloquee', JSON.stringify(officesWork), Date.now(), workTaskId).run()
      await villeEdictTrace(db, workTaskId, 'shangshu', 'rapport', workRapport, travailOk > 0 ? 1 : 0).catch(() => {})
      await villeEdictTrace(db, workTaskId, 'shangshu', 'restitution', 'Rapport du travail des bureaux transmis à taizi.', travailOk > 0 ? 1 : 0).catch(() => {})
      await villeEdictCycleExec(db, 'shangshu', 'rapport', { tache: workTaskId, bureaux: travailOk, agents: travail.agents || 0 }, workRapport, travailOk > 0, Date.now()).catch(() => {})
      await villeMarkActivity(db, 'shangshu', { status: 'done', action: `Rapport · tâche n°${workTaskId}`, detail: workRapport, kind: 'cycle', extra: { tache: workTaskId } }).catch(() => {})
      await villeHierarchyEnsure(db).catch(() => {})
      try {
        const maps = await villeHierarchyMaps(db)
        const mission = maps.missionByTache.get(Number(workTaskId))
        if (mission) await villeAutonomieLog(db, {
          cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'creer_mission',
          cible: mission.id, cible_label: mission.label, ref_tache: workTaskId, ref_mission: mission.id, ref_projet: mission.projet, ref_zone: travail.zone?.key || workZoneKey,
          motif: `Mission créée par le cycle autonome (tâche n°${workTaskId}) : ${workRapport}`,
          declencheur: { tache: workTaskId, zone: travail.zone?.key || workZoneKey, bureaux: officesWork, livraisons: travailOk, agents: travail.agents || 0, projet: mission.projet },
        }).catch(() => {})
      } catch {}
      const garde = await villeEdictCycleGarde(db, env, plan.rows[0]?.it_regione || '18').catch(() => null)
      const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) : ${msg}${garde ? ` Garde : ${garde.name} a relu ${garde.tool}.` : ''} ${workRapport}`
      await villeEdictCycleFeed(db, body + (rh.decisions?.length ? ` Décisions autonomes : ${rh.decisions.length}.` : '') + (echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''), { cycle: true, autonome: true, nothing: true, source: plan.source, releve: plan.source.releve, garde, tache: workTaskId, travaux: travail.deliveries?.map(d => d.id) || [], rh: { decisions: rh.decisions?.length || 0, promotions: rh.promotions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, sanctions: rh.sanctions || 0, creations: rh.creations?.length || 0 } })
      await syncWorkspaceState(db, { force: true }).catch(() => {})
      await villeHierarchyEnsure(db).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { tache: workTaskId, statut: 'termine', resume: `${msg} ${workRapport}`, donnees: { nothing: true, tache: workTaskId, zone: travail.zone, travaux: travailOk, travail: travail.bureaux || [], reprise: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: { notes: rh.notes || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: rh.creations?.length || 0 } } })
      return { ok: true, nothing: true, message: msg, source: plan.source, date: plan.source.releve, resumed, garde, tache: workTaskId, travaux: travail.deliveries, travail, autonome: { decisions: rh.decisions?.length || 0, escalatees: reprise.escalades.length } }
    }

    const nextKey = next?.key || null
    if (next) {
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'choisir_zone',
        cible: nextKey, cible_label: villeAtlasZoneTitle(next), ref_zone: nextKey,
        motif: `Zone prioritaire réelle : ${villeAtlasZoneTitle(next)} · ${next.missing?.length || 0} mesure(s) manquante(s) · ${plan.pending.length} zone(s) en attente · source ${(plan.source?.file || plan.source?.name || '—')} · relevé ${(plan.source?.releve || '—')}`,
        declencheur: { zone: nextKey, mesuresManquantes: next.missing?.length || 0, zonesEnAttente: plan.pending.length, mesuresEnAttente: plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0), source: plan.source?.file || plan.source?.name || null, releve: plan.source?.releve || null },
      }).catch(() => {})
    }

    const label = next ? villeAtlasZoneTitle(next) : 'Mesures de la ville'
    const ordre = `Cycle autonome · ${label} · ${new Date().toISOString().slice(0, 10)}`
    const taskId = await villeEdictCreateTask(db, ordre, 'autonome')
    const tacheTitre = `Cycle autonome · ${label}`
    await sql(db, 'UPDATE ville_edict_taches SET titre=? WHERE id=?', tacheTitre, taskId).run()
    await villeEdictSetState(db, taskId, 'planifiee')
    await villeMarkActivity(db, 'zhongshu', { status: 'working', action: `Planification · tâche n°${taskId}`, detail: 'Recherche des zones et thèmes manquants.', kind: 'cycle' }).catch(() => {})

    const cityAgents = await villeEdictCityState(db, 'libu_hr')
    const cityRobots = await villeEdictCityState(db, 'gongbu')
    const planItems = []
    const edictRolesForCycle = await villeEdictRoles(db).catch(() => [])
    const roleOfficeForCycle = new Map(edictRolesForCycle.map(r => [r.id, r.office]))
    const missing = next?.missing || []
    const byRole = { hubu: missing.filter(m => m.role === 'hubu'), bingbu: missing.filter(m => m.role === 'bingbu'), libu: missing.filter(m => m.role === 'libu') }
    const zoneRef = next ? `${next.zone.label} (${next.zone.code || next.zone.region || next.zone.country})` : ''
    if (byRole.hubu.length) {
      planItems.push({ role: 'hubu', action: 'lecture', titre: `Mesures ${zoneRef} · ${[...new Set(byRole.hubu.map(m => m.unit))].join(', ')}`, consigne: `Lire ${villeAtlasFiles(next).join(' ; ')} pour ${zoneRef} et livrer ${byRole.hubu.map(m => m.unit).join(', ')} à ATLAS.`, nom: '', directive: '', bureau: 'analyses', parent: '', fonction: '' })
    }
    if (byRole.bingbu.length) {
      planItems.push({ role: 'bingbu', action: 'lecture', titre: `Contrôle indépendant ${zoneRef}`, consigne: `Recalculer indépendamment ${byRole.bingbu.map(m => m.unit).join(', ')} pour ${zoneRef} et livrer le contrôle à ATLAS.`, nom: '', directive: '', bureau: 'bases', parent: '', fonction: '' })
    }
    if (byRole.libu.length) {
      planItems.push({ role: 'libu', action: 'lecture', titre: `Relevé ${zoneRef} · ${[...new Set(byRole.libu.map(m => m.theme))].join(', ')}`, consigne: `Mesurer ${byRole.libu.map(m => `${m.unit} (${m.value ?? 'calculée'})`).join(', ')} dans ${villeAtlasFiles(next).join(' ; ')} et livrer à ATLAS.`, nom: '', directive: '', bureau: 'source', parent: '', fonction: '' })
    }
    if (cityAgents.needed) planItems.push({ role: 'libu_hr', action: 'lecture', titre: 'Effectifs réels de la ville', consigne: 'Compter les personnages réels de ville_personnages et livrer le chiffre daté à ATLAS.', nom: '', directive: '', bureau: 'mairie', parent: '', fonction: '' })
    if (cityRobots.needed) planItems.push({ role: 'gongbu', action: 'lecture', titre: 'Robots réels actifs', consigne: 'Compter les robots actifs de ville_edict_robots et livrer le chiffre daté à ATLAS.', nom: '', directive: '', bureau: 'bases', parent: '', fonction: '' })
    // Le travail manquant est réel : un plan ne peut pas être vide ici.
    const planLine = `${planItems.length} sous-tâche(s) : ${planItems.map(p => `${p.role} · ${p.titre}`).join(' ; ')}`
    await sql(db, 'UPDATE ville_edict_taches SET plan=? WHERE id=?', JSON.stringify(planItems), taskId).run()
    await villeEdictTrace(db, taskId, 'zhongshu', 'planification', next ? `Ce qui manque pour ${label} : ${[...new Set(next.missing.map(m => m.theme))].join(', ')} · ${next.missing.map(m => m.unit).join(', ')} · source ${villeAtlasFiles(next).join(' ; ')} relevé ${next.source?.releve || plan.dates.join(', ')}.` : `Mesures de la ville à rafraîchir.`, 1)
    await villeEdictTrace(db, taskId, 'zhongshu', 'plan', planLine, 1)
    await villeEdictCycleExec(db, 'zhongshu', 'planification', { tache: taskId, zone: next?.key || null, source: plan.source }, planLine, true, zStarted)
    await villeMarkActivity(db, 'zhongshu', { status: 'done', action: `Plan · tâche n°${taskId}`, detail: planLine, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
    // Le maire répartit le cap aux bureaux par la hiérarchie existante ; chaque bureau agit ensuite dans son périmètre.
    {
      const officesPlan = [...new Set(planItems.map(p => p.bureau || roleOfficeForCycle.get(p.role)).filter(Boolean))]
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'deleguer',
        cible: officesPlan.join(','), cible_label: officesPlan.map(id => autonomieOfficeLabel(id) || id).join(' · ') || null,
        ref_tache: taskId, ref_zone: nextKey,
        motif: `Cap ATLAS · tâche n°${taskId} (${label}) : ${planItems.length} sous-tâche(s) réparties à ${officesPlan.length} bureau(x) ${officesPlan.map(id => autonomieOfficeLabel(id) || id).join(', ')} · ${plan.pending.length} zone(s) et ${plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0)} mesure(s) en attente.`,
        declencheur: { tache: taskId, zone: nextKey, sousTaches: planItems.length, roles: planItems.map(p => p.role), bureaux: officesPlan, zonesEnAttente: plan.pending.length, mesuresEnAttente: plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0) },
      }).catch(() => {})
    }

    // 3. Menxia contrôle le plan.
    await villeEdictSetState(db, taskId, 'en_revue')
    const mStarted = Date.now()
    const revueMotif = `Plan réel et daté : ${planItems.length} sous-tâche(s) sur des sources locales (${plan.source.file}), relevé ${plan.source.releve}.`
    await sql(db, 'UPDATE ville_edict_taches SET revue=?,revue_motif=? WHERE id=?', 'approuve', revueMotif, taskId).run()
    await villeEdictTrace(db, taskId, 'menxia', 'approbation', revueMotif, 1)
    await villeEdictCycleExec(db, 'menxia', 'revue', { tache: taskId, plan: planItems.map(p => p.role) }, revueMotif, true, mStarted)
    await villeMarkActivity(db, 'menxia', { status: 'done', action: `Revue · tâche n°${taskId}`, detail: revueMotif, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})

    // 4. Shangshu distribue aux ministères.
    await villeEdictSetState(db, taskId, 'distribuee')
    const roles = [...new Set(planItems.map(p => p.role))]
    await sql(db, 'UPDATE ville_edict_taches SET distribution=? WHERE id=?', JSON.stringify(roles), taskId).run()
    await villeEdictTrace(db, taskId, 'shangshu', 'distribution', `Distribution à ${planItems.length} sous-tâche(s) : ${roles.join(', ')}.`, 1)
    await villeMarkActivity(db, 'shangshu', { status: 'working', action: `Distribution · tâche n°${taskId}`, detail: roles.join(', '), kind: 'cycle' }).catch(() => {})
    await villeEdictCycleExec(db, 'shangshu', 'distribution', { tache: taskId, roles }, `Distribution : ${roles.join(', ')}.`, true, Date.now())
    await villeMarkActivity(db, 'shangshu', { status: 'done', action: `Distribution · tâche n°${taskId}`, detail: roles.join(', '), kind: 'cycle' }).catch(() => {})
    await villeEdictSetState(db, taskId, 'en_cours')

    // 5. Ministères : lecture réelle et livraison datée.
    const resultats = [], livraisons = []
    for (const item of planItems) {
      const role = item.role
      const rStarted = Date.now()
      await villeMarkActivity(db, role, { status: 'working', action: `${item.titre} · tâche n°${taskId}`, detail: item.consigne, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
      try {
        if (role === 'libu_hr' || role === 'gongbu') {
          const m = await villeEdictCycleCityMeasure(db, { role, tacheId: taskId, tacheTitre })
          if (m.delivery) {
            const d = m.delivery
            const line = `${d.id} · ${d.record.value} ${d.record.unit} · ${d.record.zone.label} → ${d.file}`
            await villeEdictTrace(db, taskId, role, 'livraison', line, 1)
            livraisons.push({ id: d.id, theme: d.record.theme, zone: villeAtlasSlimZone(d.record.zone), value: d.record.value, unit: d.record.unit, measuredAt: d.record.measuredAt, source: d.record.source, agent: d.record.agent, task: d.record.task, fichier: d.file })
            await villeEdictCycleExec(db, role, role === 'libu_hr' ? 'ville_personnages' : 'ville_edict_robots', { tache: taskId, mesure: m.unit }, line, true, rStarted)
            await villeEdictTrace(db, taskId, role, 'execution', `${item.titre} — ${line}`, 1)
            resultats.push({ role, titre: item.titre, action: item.action, ok: true, texte: line, livraisons: [d.id] })
            await villeMarkActivity(db, role, { status: 'done', action: `Livraison ${m.unit} · tâche n°${taskId}`, detail: line, kind: 'cycle', extra: { tache: taskId } })
          } else {
            await villeEdictTrace(db, taskId, role, 'execution', `${item.titre} — rien de neuf : ${m.reason}`, 1)
            await villeEdictCycleExec(db, role, 'mesure', { tache: taskId, mesure: m.unit }, m.reason, true, rStarted)
            resultats.push({ role, titre: item.titre, action: item.action, ok: true, texte: m.reason, livraisons: [] })
            await villeMarkActivity(db, role, { status: 'done', action: `Mesure inchangée · ${m.unit}`, detail: m.reason, kind: 'cycle', extra: { tache: taskId } })
          }
          continue
        }
        const out = await villeAtlasRoleDeliveries(db, env, { tacheId: taskId, tacheTitre, role, zoneKey: next?.key || null, onlyMissing: true })
        if (!out.length) {
          const reason = `Rien de neuf pour ${role} sur ${label} : déjà livré.`
          await villeEdictTrace(db, taskId, role, 'execution', `${item.titre} — ${reason}`, 1)
          await villeEdictCycleExec(db, role, 'lecture', { tache: taskId, zone: next?.key || null }, reason, true, rStarted)
          resultats.push({ role, titre: item.titre, action: item.action, ok: true, texte: reason, livraisons: [] })
          await villeMarkActivity(db, role, { status: 'done', action: `Rien de neuf · ${label}`, detail: reason, kind: 'cycle', extra: { tache: taskId } })
          continue
        }
        for (const d of out) {
          const z = d.record.zone || {}
          const line = `${d.id} · ${d.record.value} ${d.record.unit} · ${z.label || z.region || z.country} → ${d.file}`
          await villeEdictTrace(db, taskId, role, 'livraison', line, 1)
          livraisons.push({ id: d.id, theme: d.record.theme, zone: villeAtlasSlimZone(d.record.zone), value: d.record.value, unit: d.record.unit, measuredAt: d.record.measuredAt, source: d.record.source, agent: d.record.agent, task: d.record.task, fichier: d.file })
        }
        const summary = out.map(d => `${d.record.value} ${d.record.unit}`).join(' ; ')
        await villeEdictCycleExec(db, role, 'source', { tache: taskId, zone: next?.key || null }, `${item.titre} : ${summary}.`, true, rStarted)
        await villeEdictTrace(db, taskId, role, 'execution', `${item.titre} — ${summary}.`, 1)
        resultats.push({ role, titre: item.titre, action: item.action, ok: true, texte: summary, livraisons: out.map(d => d.id) })
        await villeMarkActivity(db, role, { status: 'done', action: `Livraison · tâche n°${taskId}`, detail: summary, kind: 'cycle', extra: { tache: taskId } })
      } catch (error) {
        const message = String(error?.message || error).slice(0, 240)
        await villeEdictTrace(db, taskId, role, 'execution', `${item.titre} — échec : ${message}`, 0).catch(() => {})
        await villeEdictCycleExec(db, role, 'lecture', { tache: taskId, zone: next?.key || null }, message, false, rStarted).catch(() => {})
        resultats.push({ role, titre: item.titre, action: item.action, ok: false, texte: message })
        await villeMarkActivity(db, role, { status: 'blocked', action: `Échec · ${item.titre}`, detail: message, ok: false, kind: 'cycle' }).catch(() => {})
      }
    }

    // 6. Création justifiée : quand il reste du travail neuf et que le budget du bureau le permet.
    let creation = null
    const remaining = (await villeEdictPlanMissing(db)).pending.length
    if (remaining > 0) {
      const rules = await villeEdictRules(db)
      const costRobot = Number(rules.coutRobot ?? 60), costAgent = Number(rules.coutAgent ?? 40)
      const budget = Number(rules.budgetParBureau ?? 300)
      const capRobots = Number(rules.plafondRobots ?? 8), capAgents = Number(rules.plafondAgents ?? 48)
      const robotsCount = Number((await sql(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'").first())?.n || 0)
      const agentsCount = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
      const autoCreations = (await sql(db, "SELECT type FROM ville_edict_creations WHERE tache IN (SELECT id FROM ville_edict_taches WHERE auteur='autonome')").all()).results
      const hasAutoRobot = autoCreations.some(c => c.type === 'robot'), hasAutoAgent = autoCreations.some(c => c.type === 'agent')
      const spentFor = async bureau => Number((await sql(db, 'SELECT COALESCE(SUM(cout),0) c FROM ville_edict_creations WHERE bureau=?', bureau).first())?.c || 0)
      const restantBases = budget - await spentFor('bases')
      const restantAnalyses = budget - await spentFor('analyses')
      let choice = null
      if (!hasAutoRobot && robotsCount < capRobots && restantBases >= costRobot + 20) {
        choice = { role: 'gongbu', action: 'creer_robot', type: 'robot', par: 'gongbu', bureau: 'bases', cout: costRobot, restant: restantBases }
      } else if (!hasAutoAgent && agentsCount < capAgents && restantAnalyses >= costAgent + 20) {
        choice = { role: 'libu_hr', action: 'creer_agent', type: 'agent', par: 'libu_hr', bureau: 'analyses', cout: costAgent, restant: restantAnalyses }
      }
      if (choice) {
        const cStarted = Date.now()
        const nom = choice.type === 'robot' ? 'Atlas' : 'Veilleur ATLAS'
        await villeMarkActivity(db, choice.role, { status: 'working', action: `${choice.action} · tâche n°${taskId}`, detail: `Besoin : ${remaining} zone(s) restante(s), budget ${choice.restant} ₳.`, kind: 'cycle' }).catch(() => {})
        const cr = choice.type === 'robot'
          ? await villeEdictCreate(db, env, { type: 'robot', nom, role: 'Mesurer les nouvelles zones et thèmes réels puis livrer à ATLAS', bureau: 'bases', par: 'gongbu', tache: taskId, texte: ordre })
          : await villeEdictCreate(db, env, { type: 'agent', nom, role: 'Veilleur des zones ATLAS', directive: 'Mesurer les nouvelles zones et thèmes réels dans les sources datées et livrer à ATLAS.', bureau: 'analyses', par: 'libu_hr', tache: taskId, texte: ordre })
        if (cr.ok) {
          creation = { type: choice.type, cible: cr.cible, nom, cout: cr.cout, bureau: choice.bureau, budgetRestant: cr.budgetRestant, message: cr.message }
          await villeAutonomieLog(db, {
            cycle: autoCycleId, at: cStarted, acteur: 'libu_hr', categorie: 'rh', bureau: choice.bureau,
            action: choice.type === 'robot' ? 'commander_robot' : 'recruter', cible: cr.cible, cible_label: nom,
            ref_tache: taskId, ref_zone: nextKey,
            motif: `${choice.type === 'robot' ? 'Robot commandé par la campagne RH' : 'Agent recruté par la campagne RH'} pour ${remaining} zone(s) restante(s) · bureau ${choice.bureau}, budget restant ${choice.restant} ₳, coût ${cr.cout} ₳, reste ${cr.budgetRestant} ₳ · exécuté par ${choice.role}.`,
            declencheur: { tache: taskId, zone: nextKey, zonesRestantes: remaining, mesuresEnAttente: plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0), bureau: choice.bureau, budgetRestant: choice.restant, cout: cr.cout, agents: agentsCount, plafondAgents: capAgents, robots: robotsCount, plafondRobots: capRobots },
            avant: { budgetRestant: choice.restant }, apres: { cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant, executePar: choice.role },
          }).catch(() => {})
          await villeEdictTrace(db, taskId, choice.role, choice.action, cr.message, 1)
          await villeEdictCycleExec(db, choice.role, choice.action, { tache: taskId, besoin: remaining, budget: choice.restant }, cr.message, true, cStarted)
          resultats.push({ role: choice.role, titre: choice.type === 'robot' ? 'Fabriquer le robot ' + nom : 'Créer l’agent ' + nom, action: choice.action, ok: true, texte: cr.message })
          await villeMarkActivity(db, choice.role, { status: 'done', action: `${choice.action} · ${nom}`, detail: cr.message, kind: 'cycle', extra: { tache: taskId } })
        } else {
          await villeAutonomieLog(db, {
            cycle: autoCycleId, at: cStarted, acteur: 'libu_hr', categorie: 'rh', bureau: choice.bureau,
            action: choice.type === 'robot' ? 'commander_robot' : 'recruter', cible: 'tache:' + taskId, cible_label: nom,
            ref_tache: taskId, motif: `Campagne RH refusée : ${cr.message}`,
            declencheur: { tache: taskId, zonesRestantes: remaining, bureau: choice.bureau, budgetRestant: choice.restant, cout: choice.cout }, statut: 'refusee',
          }).catch(() => {})
          await villeEdictTrace(db, taskId, choice.role, 'refus', cr.message, 0)
          await villeEdictCycleExec(db, choice.role, choice.action, { tache: taskId, besoin: remaining }, cr.message, false, cStarted)
          resultats.push({ role: choice.role, titre: choice.action, action: choice.action, ok: false, texte: cr.message })
          await villeMarkActivity(db, choice.role, { status: 'done', action: `${choice.action} refusé`, detail: cr.message, ok: false, kind: 'cycle' }).catch(() => {})
        }
      }
    }

    // 7. Rapport final et fil de la ville.
    const reussies = resultats.filter(r => r.ok).length
    const livraisonTexte = livraisons.length ? `${livraisons.length} livraison(s) ATLAS écrite(s) : ${livraisons.map(l => `${l.zone?.label || l.zone?.region || 'ville'} ${l.value} ${l.unit}`).join(' ; ')}.` : 'Aucune nouvelle livraison mesurable.'
    const rapport = `Bilan autonome : ${reussies}/${resultats.length} sous-tâche(s) réussie(s). ${livraisonTexte}${creation ? ` Création : ${creation.type} « ${creation.nom} » (${creation.cout} ₳).` : ''}`
    await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,distribution=?,maj=? WHERE id=?',
      JSON.stringify(resultats), rapport.slice(0, 4000), reussies > 0 ? 'terminee' : 'bloquee', JSON.stringify(roles), Date.now(), taskId).run()
    await villeEdictTrace(db, taskId, 'shangshu', 'rapport', rapport, reussies > 0 ? 1 : 0).catch(() => {})
    await villeEdictTrace(db, taskId, 'shangshu', 'restitution', 'Rapport autonome transmis à taizi.', reussies > 0 ? 1 : 0).catch(() => {})
    await villeEdictCycleExec(db, 'shangshu', 'rapport', { tache: taskId, livraisons: livraisons.length, creation: creation?.type || null }, rapport, reussies > 0, Date.now()).catch(() => {})
    await villeMarkActivity(db, 'shangshu', { status: 'done', action: `Rapport · tâche n°${taskId}`, detail: rapport, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
    // 8. Hiérarchie réelle : mission, objectifs, projet ouvert, mesures et décisions RH.
    await villeHierarchyEnsure(db, { force: true }).catch(() => {})
    try {
      const maps = await villeHierarchyMaps(db)
      const mission = maps.missionByTache.get(Number(taskId))
      if (mission) {
        await villeAutonomieLog(db, {
          cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'creer_mission',
          cible: mission.id, cible_label: mission.label, ref_tache: taskId, ref_mission: mission.id, ref_projet: mission.projet, ref_zone: nextKey,
          motif: `Mission créée par la tâche n°${taskId} (${rapport.slice(0, 120)}) · ${planItems.length} sous-tâche(s), ${livraisons.length} livraison(s) · projet ${mission.projet}.`,
          declencheur: { tache: taskId, zone: nextKey, sousTaches: planItems.length, livraisons: livraisons.length, projet: mission.projet, resultats: resultats.length },
        }).catch(() => {})
        const targetProjects = new Set(['atlas:integration'])
        for (const l of livraisons) if (l.zone?.country) targetProjects.add('atlas:pays:' + l.zone.country)
        if (next?.zone?.country) targetProjects.add('atlas:pays:' + next.zone.country)
        const rowsAfter = (await sql(db, 'SELECT id,label,statut FROM ville_hierarchie_projets').all().results || [])
        const afterMap = new Map(rowsAfter.map(r => [r.id, r]))
        for (const pid of targetProjects) {
          const after = afterMap.get(pid)
          if (!after || !['en_cours', 'termine'].includes(after.statut)) continue
          const before = projetsAvant.get(pid) || null
          if (before && ['en_cours', 'termine'].includes(before)) continue
          await villeAutonomieLog(db, {
            cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'ouvrir_projet',
            cible: pid, cible_label: after.label, ref_projet: pid, ref_zone: nextKey, ref_tache: taskId,
            motif: `Projet « ${after.label} » ${before ? 'débloqué' : 'ouvert'} par la tâche n°${taskId} : ${livraisons.length} livraison(s) réelle(s) · statut ${before || 'absent'} → ${after.statut}.`,
            declencheur: { projet: pid, statutAvant: before, statutApres: after.statut, tache: taskId, zone: nextKey, livraisons: livraisons.map(l => l.id).slice(0, 8) },
            avant: { statut: before }, apres: { statut: after.statut },
          }).catch(() => {})
        }
      }
    } catch {}
    for (const r of resultats) {
      if (!r?.ok || !Array.isArray(r.livraisons) || !r.livraisons.length) continue
      const office = r.bureau || roleOfficeForCycle.get(r.role) || null
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: r.role, categorie: 'mesure', bureau: office, action: 'mesurer',
        cible: nextKey, cible_label: label, ref_tache: taskId, ref_zone: nextKey, ref_livraison: r.livraisons[0] || null,
        motif: `${r.titre || r.action} : ${String(r.texte || '').slice(0, 260)} · ${r.livraisons.length} livraison(s) réelle(s).`,
        declencheur: { tache: taskId, role: r.role, zone: nextKey, livraisons: r.livraisons.length, ids: r.livraisons.slice(0, 6), mesuresManquantes: next?.missing?.length ?? null },
      }).catch(() => {})
    }
    const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
    if (rh.creations?.length) await villeHierarchyEnsure(db, { force: true }).catch(() => {})
    // Le travail des bureaux complète la tâche du cycle : chaque bureau et chaque agent
    // exécutent une tâche réelle et déposent une livraison datée liée à la zone, la mesure,
    // la tâche, la mission et le bureau.
    const travail = await villeAutonomieTravailBureaux(db, env, { cycleId: autoCycleId, tacheId: taskId, tacheTitre: tacheTitre || ('Tâche n°' + taskId), zone: next, now: Date.now() }).catch(e => ({ zone: null, deliveries: [], agents: 0, bureaux: [], error: String(e?.message || e) }))
    const travailOk = travail.deliveries?.length || 0
    const workRapport = `Travail des bureaux : ${travailOk}/${org.bureaux.length} livraison(s), ${travail.agents || 0} agent(s) sur ${travail.zone?.title || '—'}.`
    const rhCount = rh.decisions?.length || 0
    const gardeRegion = next?.zone?.country === 'IT' && next?.zone?.region ? next.zone.region : (plan.rows[0]?.it_regione || '18')
    const garde = await villeEdictCycleGarde(db, env, gardeRegion).catch(() => null)
    const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
    const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) · Tâche n°${taskId} : ${rapport}${garde ? ` Garde : ${garde.name} a relu ${garde.tool}.` : ''} ${workRapport}${rhCount ? ` Décisions autonomes : ${rhCount}.` : ''}${echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''}`
    const autonome = { decisions: rhCount, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: rh.creations?.length || 0, escalatees: reprise.escalades.length }
    await villeEdictCycleFeed(db, body, { cycle: true, autonome: true, tache: taskId, region: next?.zone?.region || null, pays: next?.zone?.country || null, livraisons: livraisons.map(l => l.id), travaux: travail.deliveries?.map(d => d.id) || [], creation, garde, rh: autonome })
    await syncWorkspaceState(db, { force: true }).catch(() => {})
    await villeAutonomieCycleEnd(db, autoCycleId, { tache: taskId, statut: 'termine', resume: `${rapport} ${workRapport}`, donnees: { nothing: false, region: nextKey, livraisons: livraisons.length, travaux: travailOk, travail: travail.bureaux || [], zone: travail.zone, creation: creation?.type || null, reprise: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: autonome } })
    return { ok: true, tache: taskId, nothing: false, region: next ? { code: next.zone.region || next.zone.code || next.zone.country, name: next.zone.label, country: next.zone.country } : null, livraisons, travaux: travail.deliveries, travail, creations: creation ? [creation] : [], resumed, garde, rapport, autonome }
  } catch (error) {
    await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'erreur', resume: String(error?.message || error).slice(0, 1000) }).catch(() => {})
    return { ok: false, error: String(error?.message || error).slice(0, 300) }
  } finally {
    globalThis.__villeEdictCycleBusy = false
  }
}
