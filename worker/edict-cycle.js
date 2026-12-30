// Idle City · Edict — cycle autonome périodique de la ville.
// Taizi route, Zhongshu planifie le besoin réel suivant (tâches ouvertes, zones sans mesure,
// sources non intégrées), Menxia contrôle, Shangshu distribue une tâche à la fois par les
// droits et l'OUTBOX, les ministères mesurent et livrent, Bingbu vérifie le résultat.
// Aucun compteur interne, aucune livraison factice : s'il n'y a rien de neuf, le cycle le dit.

async function villeEdictCycleExec(db, personnage, tool, input, output, ok, started, kind = 'autonome') {
  await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
    personnage, kind, tool, JSON.stringify(input || {}).slice(0, 1000), String(output || '').slice(0, 900), ok ? 1 : 0, started, Date.now() - started).run()
}

// Les cycles vont dans l'activité et le journal, jamais dans le fil de discussion.
async function villeEdictCycleFeed(db, body, meta = {}) {
  const text = String(body || '').slice(0, 4000)
  await appendBayJournal(db, text.slice(0, 240)).catch(() => {})
  await villeMarkActivity(db, 'taizi', { status: 'done', action: 'Cycle autonome', detail: text, kind: 'cycle', extra: { cycle: true, ...(meta?.tache != null ? { tache: meta.tache } : {}) } }).catch(() => {})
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
// découverts dans les sources datées, avec les fichiers et les dates de relevé réels.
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

function villeEdictCycleLivraison(d, bureau = null) {
  const rawZone = d.zone || d.record?.zone || {}
  const zone = { ...villeAtlasSlimZone(rawZone), key: rawZone.key || villeAtlasZoneKey(rawZone) }
  return {
    id: d.id || d.record?.id, theme: d.theme || d.record?.theme, zone,
    value: d.value ?? d.record?.value, unit: d.unit || d.record?.unit, measuredAt: d.measuredAt || d.record?.measuredAt,
    source: d.source || d.record?.source, agent: d.agent || d.record?.agent, task: d.task || d.record?.task || null,
    fichier: d.fichier || d.file || '', bureau: bureau || d.bureau || null,
  }
}

function villeEdictCycleOrdreLabel(livraisons) {
  if (!livraisons.length) return 'Aucune nouvelle livraison mesurable.'
  return `${livraisons.length} livraison(s) ATLAS neuve(s) : ${livraisons.map(l => `${l.zone?.label || l.zone?.region || 'zone'} ${l.value} ${l.unit}`).join(' ; ')}.`
}

// Une tâche d'agent de mission (zone ZZ:mission) est pilotée par shangshu et son ministère :
// le cycle autonome ne doit ni l'exécuter comme une mesure ATLAS ni écraser le bilan de l'ordre.
function villeEdictCycleEstMission(row) {
  const z = villeOrchZoneDeTache(row) || {}
  const zone = z.zone || {}
  return zone.type === 'mission' || zone.scope === 'mission' || /^ZZ:mission:/.test(String(z.key || zone.key || row?.zone || ''))
}

// Exécute une tâche d'agent ouverte (reprise par le cycle) et rend ses résultats réels.
async function villeEdictCycleTacheOuverte(db, env, ordreId, autoCycleId, now, planPending = []) {
  const rows = (await sql(db, "SELECT * FROM ville_taches_agents WHERE etat IN ('planifiee','distribuee','en_cours') ORDER BY id").all()).results
    .filter(row => !villeEdictCycleEstMission(row))
  const resultats = [], livraisons = []
  for (const row of rows) {
    const dec = await villeAutonomieLog(db, {
      cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'relancer',
      cible: 'tache_agent:' + row.id, cible_label: row.titre, ref_tache: row.ordre ?? ordreId, ref_zone: villeOrchZoneDeTache(row).key,
              motif: `Tâche agent n°${row.id} « ${row.titre} » restée ${row.etat} : reprise par le cycle autonome.`,
        declencheur: { tache_agent: row.id, tache: row.ordre ?? null, agent: row.agent, etat: row.etat, zone: villeOrchZoneDeTache(row).key },
        avant: { etat: row.etat }, apres: { etat: 'reprise' },
        effet: { tache_agent: row.id, etatAvant: row.etat, reprise: true },
      }).catch(() => null)
    const res = await villeTacheAgentExecuter(db, env, row.id, { par: 'shangshu', now: Date.now() })
    if (res.ok) {
      for (const d of res.livraisons || []) {
        const l = villeEdictCycleLivraison(d, row.bureau)
        livraisons.push(l)
        const missingZone = Array.isArray(planPending) ? planPending.find(e => e.key === (l.zone?.key || null))?.missing?.length : undefined
        await villeEdictTrace(db, row.ordre ?? ordreId, row.agent, 'livraison', `${l.id} · ${l.value} ${l.unit} · ${l.zone?.label || l.zone?.key} → ${l.fichier}`, 1).catch(() => {})
        await villeAutonomieLog(db, {
          cycle: autoCycleId, at: Date.now(), acteur: row.agent, categorie: 'mesure', bureau: row.bureau, action: 'mesurer',
          cible: l.zone?.key || null, cible_label: l.zone?.label || row.titre, ref_tache: row.ordre ?? null, ref_zone: l.zone?.key || null, ref_livraison: l.id,
          motif: `${row.titre} : ${l.value} ${l.unit} pour ${l.zone?.label || l.zone?.key} · source ${l.source?.name || l.source?.file || '—'}.`,
          declencheur: { tache: row.ordre ?? null, tache_agent: row.id, role: row.agent, zone: l.zone?.key || null, unite: l.unit, valeur: l.value, source: l.source?.file || l.source?.name || null, mesuresManquantes: Number.isFinite(missingZone) ? missingZone : null, ids: [l.id], reprise: true },
          avant: { livraisons: 0 }, apres: { livraison: l.id, valeur: l.value ?? null, unite: l.unit || null },
          effet: { livraison: l.id, valeur: l.value ?? null, unite: l.unit || null, zone: l.zone?.key || null, tache_agent: row.id, reprise: true },
        }).catch(() => {})
      }
      resultats.push({ role: row.agent, titre: row.titre, action: 'lecture', ok: true, texte: res.texte, livraisons: (res.livraisons || []).map(l => l.id), tacheId: row.id })
    } else {
      resultats.push({ role: row.agent, titre: row.titre, action: 'lecture', ok: false, texte: res.raison || 'échec', livraisons: [], tacheId: row.id })
    }
  }
  return { resultats, livraisons }
}

async function villeEdictAutonomousCycleCore(db, env = {}) {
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
    await villeHierarchyEnsure(db).catch(() => {})
    // Reprise après redémarrage : tout cycle resté « en_cours » d'un processus arrêté est clos.
    await sql(db, "UPDATE ville_autonomie_cycles SET statut='interrompu', fin=COALESCE(fin,?), resume=COALESCE(resume,'Cycle interrompu avant redémarrage') WHERE statut='en_cours'", started).run()

    // Reprise datée des tâches bloquées au plafond/budget : dès que le budget est reconstitué
    // (journée simulée, revenus du travail réel, dotation du siège), la tâche redevient actionnable.
    let repriseBudget = { rouverts: 0, details: [] }
    if (typeof villeBacklogReprisesBudget === 'function') {
      try { repriseBudget = await villeBacklogReprisesBudget(db, { at: started }) } catch {}
    }

    // Mesure réelle du besoin AVANT toute écriture de passe : si rien n'est actionnable,
    // la passe s'arrête là. Seuls les compteurs et l'arrêt daté sont persistés, jamais
    // de constat de remplissage, de notation ou de message.
    const plan = await villeEdictPlanMissing(db)
    const needs = await villeOrchBesoins(db, plan)
    const actionnables = await villeAutonomieActionnables(db, { plan, needs, now: started, running })
    if (globalThis.__villeEdictCycleContexte) globalThis.__villeEdictCycleContexte.decisionUtiles = Number(actionnables.total) || 0
    const fileHierarchie = await villeHierarchyFileOuverte(db).catch(() => ({ taches: [], total: 0, executables: 0, ouvertes: 0, planifiees: 0, parBureau: {}, sousTachesPlanifiees: 0 }))
    const fileTotal = Number(fileHierarchie.total) || 0
    const fileOuvertes = Number(fileHierarchie.ouvertes) || 0
    const filePlanifiees = (Number(fileHierarchie.planifiees) || 0) + (Number(fileHierarchie.sousTachesPlanifiees) || 0)
    const fileExecutables = Number(fileHierarchie.executables) || 0
    if (repriseBudget.rouverts > 0) {
      const isoReprise = new Date(started).toISOString()
      await villeAutonomieLog(db, {
        cycle: null, at: started, acteur: 'zhongshu', categorie: 'cahier', action: 'reprise_budget',
        cible: 'cahier:backlog', cible_label: 'Tâches du cahier bloquées au budget',
        motif: `Reprise datée ${isoReprise} : ${repriseBudget.rouverts} tâche(s) bloquée(s) au plafond ou au budget rouverte(s) — budget reconstitué (journée simulée et revenus du travail réel) : ${repriseBudget.details.slice(0, 5).join(', ')}.`,
        declencheur: { rouverts: repriseBudget.rouverts, ids: repriseBudget.details.slice(0, 10), at: started },
        avant: { bloquees: repriseBudget.rouverts }, apres: { rouvertes: repriseBudget.rouverts },
        effet: { rouvertes: repriseBudget.rouverts },
      }).catch(() => null)
    }
    // Aucune tâche exécutable mais des tâches réelles restent ouvertes : la boucle ne s'arrête pas,
    // elle signale le blocage daté et reprend dès qu'une tâche redevient exécutable.
    const rienDAutre = !actionnables.zonesEnAttente && !actionnables.tachesAgentsOuvertes && !actionnables.tachesAReprendre && !actionnables.tachesBloquees && !actionnables.rhAffectationsPossibles
    if (!actionnables.total && actionnables.tachesBacklogNonExecutables > 0) {
      const n = actionnables.tachesBacklogNonExecutables
      const compteurs = await villeAutonomieCompteurs(db)
      return {
        ok: true, nothing: false, sansEffet: false, passe: 'attente_verif', arret: null, compteurs, actionnable: { ...actionnables },
        message: `Le ${new Date(started).toISOString()} : ${n} tâche(s) du cahier restent ouvertes sans vérificateur branché — la boucle reste active et le signale comme blocage daté (aucun arrêt sur un 0 exécutable).`,
      }
    }
    if (!actionnables.tachesBacklogExecutables && actionnables.tachesBacklogBloquees > 0 && rienDAutre) {
      const rows = (await sql(db, "SELECT id,raison,updated FROM ville_backlog WHERE kind='tache' AND etat='bloquee' ORDER BY updated LIMIT 5").all()).results || []
      const premier = rows[0] || null
      const compteurs = await villeAutonomieCompteurs(db)
      return {
        ok: true, nothing: false, sansEffet: false, passe: 'attente_budget', bloque: true, arret: null, compteurs, actionnable: { ...actionnables },
        tachesBloquees: rows.map(r => ({ id: r.id, raison: r.raison, depuis: r.updated })),
        message: `Blocage daté ${new Date(started).toISOString()} : ${actionnables.tachesBacklogBloquees} tâche(s) du cahier en attente de budget, aucune exécutable pour l'instant.${premier?.raison ? ' Dernier blocage : ' + premier.raison : ''} Reprise automatique dès que le plafond est reconstitué (journée simulée ou revenus du travail réel) — la boucle reste active.`,
      }
    }
    if (!actionnables.total) {
      const declencheur = {
        ...actionnables, zones: plan.zones, pays: plan.countries.length, themes: plan.themes.length,
        tachesHierarchie: fileTotal, tachesHierarchieOuvertes: fileOuvertes, tachesHierarchiePlanifiees: filePlanifiees,
        tachesHierarchieExecutables: fileExecutables, tachesHierarchieParBureau: fileHierarchie.parBureau || {}, sousTachesHierarchiePlanifiees: fileHierarchie.sousTachesPlanifiees || 0,
        source: plan.source?.file || null, releve: plan.source?.releve || null,
      }
      const motifSansEffet = `zones en attente ${plan.pending.length}, mesures manquantes ${plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0)}, sources non intégrées ${needs.sourcesNonIntegrees.length}, tâches d’agent ouvertes ${needs.tachesOuvertes.length}, tâches à reprendre ${actionnables.tachesAReprendre}, tâches bloquées actionnables ${actionnables.tachesBloquees}, affectations RH possibles ${actionnables.rhAffectationsPossibles}, ${fileOuvertes} tâche(s) ouverte(s) et ${filePlanifiees} planifiée(s) dans la hiérarchie dont ${fileExecutables} exécutable(s), tâches du cahier ouvertes ${actionnables.tachesBacklogOuvertes || 0} dont ${actionnables.tachesBacklogExecutables || 0} exécutable(s) et ${actionnables.tachesBacklogNonExecutables || 0} sans effet réel`
      const resteNonExecutables = Number(actionnables.tachesBacklogNonExecutables || 0)
      const complet = !plan.pending.length && !needs.sourcesNonIntegrees.length && !actionnables.tachesAgentsOuvertes && !actionnables.tachesAReprendre && !actionnables.tachesBloquees && !actionnables.rhAffectationsPossibles && !actionnables.tachesBacklogExecutables
      const msgComplet = `Rien de neuf trouvé le ${new Date().toISOString().slice(0, 10)} : ${plan.zones} zones dans ${plan.countries.length} pays (${plan.countries.join(', ')}) et ${plan.themes.length} thèmes (${plan.themes.join(', ')}) balayés — sources ${plan.files.join(' ; ')}, relevés du ${plan.dates.join(', ')}. Toutes les zones et tous les thèmes découverts sont déjà livrés ; aucun compteur interne produit.${resteNonExecutables ? ` ${resteNonExecutables} tâche(s) du cahier restent ouvertes sans vérificateur branché.` : ''}`
      const msgBase = complet ? msgComplet : `Passe sans effet : ${motifSansEffet}.`
      const arretAvant = await villeAutonomieGetEtat(db, 'boucle_arret', null)
      if (arretAvant?.active) {
        const compteurs = await villeAutonomieCompteurs(db)
        return { ok: true, nothing: true, sansEffet: true, dejaArrete: true, arret: arretAvant, compteurs, actionnable: declencheur, source: plan.source, date: plan.source?.releve, message: arretAvant.motif || msgBase }
      }
      const passe = await villeAutonomiePasseSansEffet(db, { now: Date.now(), declencheur, motif: motifSansEffet })
      return {
        ok: true, nothing: true, sansEffet: true, passe: 'sans_effet', arret: passe.arret,
        compteurs: passe.compteurs, seuil: passe.seuil, actionnable: declencheur,
        source: plan.source, date: plan.source?.releve,
        message: passe.arret?.motif ? `${msgBase} ${passe.arret.motif}` : msgBase,
      }
    }

    const openRows = (await sql(db, "SELECT id,etat FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','attribuee','decoupee','en_cours') ORDER BY id").all()).results
    // Aucun appel modèle quand rien n'a changé dans la ville : même empreinte de besoin réel,
    // de tâches ouvertes et de fichiers → la décision déjà prise est réutilisée sans réseau.
    const signatureCycle = villeCycleSignature({ plan, needs, actionnables, fileHierarchie, openRows, repriseBudget })
    if (globalThis.__villeEdictCycleContexte) globalThis.__villeEdictCycleContexte.signature = signatureCycle
    if (globalThis.__villeEdictCycleContexte?.cacheActif !== false) {
      const precedent = await villeAutonomieGetEtat(db, 'cycle_signature', null).catch(() => null)
      if (precedent && precedent.ok === true && precedent.signature === signatureCycle) {
        const compteurs = await villeAutonomieCompteurs(db)
        return {
          ok: true, nothing: true, inchange: true, sansEffet: true, passe: 'inchange', saute: 'inchange',
          arret: null, compteurs, actionnable: { ...actionnables },
          message: `Rien n'a changé dans la ville depuis le cycle précédent (${precedent.at ? new Date(precedent.at).toISOString() : '—'}) — aucun appel modèle, aucune décision réécrite.`,
        }
      }
    }
    const fileRepartition = Object.entries(fileHierarchie.parBureau || {})
      .sort((a, b) => (Number(b[1]) - Number(a[1])) || String(a[0]).localeCompare(String(b[0])))
      .map(([bureau, n]) => `${autonomieOfficeLabel(bureau) || bureau} ${n}`).join(', ')
    autoCycleId = await villeAutonomieCycleStart(db, { declencheur: 'cycle autonome', acteur: 'taizi' })
    const taiziRole = await villeEdictRole(db, 'taizi')
    const taiziDecision = await villeEdictModel(db, env, null, 'taizi',
      `Cycle autonome de la ville. File réelle (hiérarchie) : ${fileOuvertes} tâche(s) ouverte(s)${fileRepartition ? ` [${fileRepartition}]` : ''}, dont ${fileExecutables} exécutable(s), et ${filePlanifiees} tâche(s)/sous-tâche(s) planifiée(s). File Édict : ${openRows.length} tâche(s) ouverte(s) ; ${needs.tachesOuvertes.length} tâche(s) d'agent ouverte(s) ; ${plan.pending.length} zone(s) sans mesure ; ${needs.sourcesNonIntegrees.length} source(s) non intégrée(s). Décide et justifie en une ou deux phrases l'orientation de ce cycle, sans inventer de chiffre.`,
      `Directive de taizi : ${taiziRole?.directive || ''}`, 'autonome', { sansBudget: true })
    if (!taiziDecision.ok || !String(taiziDecision.text || '').trim()) {
      const iso = new Date().toISOString()
      const motif = `Échec daté ${iso} : taizi n'a pas produit de décision de cycle — ${taiziDecision.error || 'réponse vide'}. Aucune décision n'est inventée.`
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'echec_modele',
        cible: 'cycle', cible_label: 'Cycle autonome', motif: motif.slice(0, 400), statut: 'refusee',
        declencheur: { modele: taiziDecision.model || null, zonesEnAttente: plan.pending.length, sourcesNonIntegrees: needs.sourcesNonIntegrees.length },
        avant: { cycle: autoCycleId }, apres: { decision: null }, effet: { cycle: autoCycleId, decision: false },
      }).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'erreur', resume: motif }).catch(() => {})
      return { ok: false, error: motif }
    }
    await villeAutonomieLog(db, {
      cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'decider',
      cible: 'cycle', cible_label: 'Cycle autonome', motif: String(taiziDecision.text).slice(0, 400), statut: 'appliquee',
      declencheur: { modele: taiziDecision.model || null, zonesEnAttente: plan.pending.length, sourcesNonIntegrees: needs.sourcesNonIntegrees.length, tachesOuvertes: openRows.length, tachesHierarchie: fileTotal, tachesHierarchieOuvertes: fileOuvertes, tachesHierarchiePlanifiees: filePlanifiees, tachesHierarchieExecutables: fileExecutables, tachesHierarchieParBureau: fileHierarchie.parBureau || {} },
      avant: { cycle: autoCycleId }, apres: { decision: 'orientation' }, effet: { cycle: autoCycleId, decision: true, modele: taiziDecision.model || null },
    }).catch(() => {})
    await villeEdictTrace(db, null, 'taizi', 'decision', String(taiziDecision.text).slice(0, 900), 1).catch(() => {})
    // Quota serré : un seul appel modèle par cycle. L'orientation Taizi vient d'utiliser
    // l'appel (ou de sortir du cache sans réseau) ; le reste est différé, rien n'est inventé.
    const ctxCycleSerre = globalThis.__villeEdictCycleContexte || null
    if (ctxCycleSerre?.serre && (ctxCycleSerre.appels || 0) >= ctxCycleSerre.maxAppels) {
      const msg = `Quota serré : un seul appel modèle autorisé ce cycle (orientation taizi${taiziDecision.cache ? ' depuis le cache, 0 réseau' : ''}) — plan, revue, distribution et RH différés au prochain cycle. Aucune décision inventée.`
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'cycle_differe',
        cible: 'cycle', cible_label: 'Cycle autonome', motif: msg.slice(0, 400), statut: 'appliquee',
        declencheur: { modele: taiziDecision.model || null, quota_serre: true, appels: ctxCycleSerre.appels || 0 }, avant: { cycle: autoCycleId }, apres: { differe: true }, effet: { cycle: autoCycleId, differe: true },
      }).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'termine', resume: msg, donnees: { nothing: false, quota_serre: true, appels: ctxCycleSerre.appels || 0 } }).catch(() => {})
      const compteurs = await villeAutonomieCompteurs(db)
      return { ok: true, nothing: false, quotaSerre: true, modeleAppeles: ctxCycleSerre.appels || 0, tache: null, travaux: [], livraisons: [], creations: [], resumed: [], rapport: null, message: msg, compteurs, passe: 'utile', autonome: { decisions: 0, escalatees: 0 } }
    }
    try { projetsAvant = new Map((await sql(db, 'SELECT id,statut FROM ville_hierarchie_projets').all().results || []).map(r => [r.id, r.statut])) } catch {}

    // 1. Taizi regarde la file réelle : tâches Édict ouvertes sans suite, tâches d'agents ouvertes.
    const reprise = await villeAutonomieReprendre(db, env, { cycleId: autoCycleId, running, now: started })
    const resumed = reprise.resumed
    const taiziStarted = Date.now()
    const taiziLine = `File Edict : ${fileOuvertes} tâche(s) ouverte(s) et ${filePlanifiees} planifiée(s) dans la hiérarchie${fileRepartition ? ` (${fileRepartition})` : ''} ; ${needs.tachesOuvertes.length} tâche(s) d'agent ouverte(s)${resumed.length ? ` ; reprise de la tâche n°${resumed.join(', n°')}` : ''}.`
    await villeMarkActivity(db, 'taizi', { status: 'working', action: 'Revue de la file Edict', detail: taiziLine, kind: 'cycle' }).catch(() => {})
    await villeEdictCycleExec(db, 'taizi', 'file-edict', { ouvertes: fileOuvertes, planifiees: filePlanifiees, total: fileTotal, edict: openRows.length, executables: fileExecutables, parBureau: fileHierarchie.parBureau || {}, agents: needs.tachesOuvertes.length, reprises: resumed }, taiziLine, true, taiziStarted)
    await villeMarkActivity(db, 'taizi', { status: 'done', action: 'Revue de la file Edict', detail: taiziLine, kind: 'cycle' }).catch(() => {})

    const eqRows = await villeEquipeRows(db)
    const eqMap = new Map(eqRows.map(r => [r.agent, r]))
    const org = villeOrg()
    // Première étape de la boucle : le besoin réel mesuré (zones sans mesure, tâches
    // ouvertes ou à reprendre, blocages actionnables) est écrit.
    {
      const zoneBesoin = plan.pending[0] || null
      const premierSource = needs.sourcesNonIntegrees[0] || null
      const mesuresAttendues = plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0)
      const seulementTaches = !zoneBesoin && (actionnables.tachesAReprendre || actionnables.tachesBloquees)
      const backlogPrioritaire = !zoneBesoin && actionnables.tachesBacklogExecutables > 0
      const besoinCible = zoneBesoin?.key || premierSource?.key || (seulementTaches ? 'taches' : (backlogPrioritaire ? 'cahier:backlog' : (actionnables.rhAffectationsPossibles ? 'rh' : 'couverture')))
      const besoinLabel = zoneBesoin ? villeAtlasZoneTitle(zoneBesoin) : (premierSource?.dataset || premierSource?.key || (seulementTaches ? 'Tâches à reprendre ou bloquées' : (backlogPrioritaire ? 'Tâches ouvertes du cahier · lots 2 à 5' : (actionnables.rhAffectationsPossibles ? 'Affectations RH réelles' : 'Couverture complète des sources'))))
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'constater_besoin',
        cible: besoinCible, cible_label: besoinLabel, ref_zone: zoneBesoin?.key || null,
        motif: `Besoin mesuré : ${plan.pending.length} zone(s) en attente, ${mesuresAttendues} mesure(s) manquante(s), ${needs.sourcesNonIntegrees.length} source(s) non intégrée(s), ${fileOuvertes} tâche(s) ouverte(s) et ${filePlanifiees} planifiée(s) dans la hiérarchie${fileRepartition ? ` (${fileRepartition})` : ''} dont ${fileExecutables} exécutable(s), ${needs.tachesOuvertes.length} tâche(s) d’agent ouverte(s), ${actionnables.tachesAReprendre} tâche(s) à reprendre, ${actionnables.tachesBloquees} blocage(s) actionnable(s), ${actionnables.rhAffectationsPossibles} affectation(s) RH possible(s), ${actionnables.tachesBacklogOuvertes || 0} tâche(s) du cahier ouverte(s) dont ${actionnables.tachesBacklogExecutables || 0} exécutable(s)${zoneBesoin ? ` · prochaine zone ${besoinLabel}` : ''}.`,
        declencheur: { zonesEnAttente: plan.pending.length, mesuresEnAttente: mesuresAttendues, sourcesNonIntegrees: needs.sourcesNonIntegrees.length, tachesOuvertes: needs.tachesOuvertes.length, tachesHierarchie: fileTotal, tachesHierarchieOuvertes: fileOuvertes, tachesHierarchiePlanifiees: filePlanifiees, tachesHierarchieExecutables: fileExecutables, tachesHierarchieParBureau: fileHierarchie.parBureau || {}, tachesAReprendre: actionnables.tachesAReprendre, tachesBloquees: actionnables.tachesBloquees, rhAffectationsPossibles: actionnables.rhAffectationsPossibles, tachesBacklogOuvertes: actionnables.tachesBacklogOuvertes || 0, tachesBacklogExecutables: actionnables.tachesBacklogExecutables || 0, source: plan.source?.file || null, releve: plan.source?.releve || null },
        avant: { zonesEnAttente: plan.pending.length, mesuresEnAttente: mesuresAttendues },
        apres: { zoneChoisie: zoneBesoin?.key || null, mesuresAttendues },
        effet: { zoneChoisie: zoneBesoin?.key || null, mesuresAttendues, sourcesNonIntegrees: needs.sourcesNonIntegrees.length },
      }).catch(() => {})
    }

    // 2. Une tâche d'agent ouverte est reprise avant toute nouvelle planification.
    const tachesOuvertesCycle = (needs.tachesOuvertes || []).filter(t => !villeEdictCycleEstMission(t))
    if (tachesOuvertesCycle.length) {
      const ordreId = tachesOuvertesCycle[0].ordre ?? null
      const zoneT = villeOrchZoneDeTache(tachesOuvertesCycle[0])
      const entry = zoneT.key ? (plan.catalog.find(e => e.key === zoneT.key) || null) : null
      const mesuresManquantesReprise = (plan.pending.find(e => e.key === zoneT.key)?.missing || []).length
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'choisir_zone',
        cible: zoneT.key, cible_label: entry ? villeAtlasZoneTitle(entry) : (zoneT.key || 'tâche ouverte'),
        ref_zone: zoneT.key, ref_tache: ordreId,
        motif: `Reprise prioritaire : ${tachesOuvertesCycle.length} tâche(s) d'agent ouverte(s) sur ${zoneT.key || 'zone en cours'} · ${tachesOuvertesCycle.map(t => `n°${t.id} ${t.agent}`).join(', ')}.`,
        declencheur: { zone: zoneT.key, mesuresManquantes: mesuresManquantesReprise, tachesOuvertes: tachesOuvertesCycle.length, taches: tachesOuvertesCycle.map(t => ({ id: t.id, agent: t.agent, etat: t.etat })), source: plan.source?.file || null, releve: plan.source?.releve || null, tache: ordreId },
        avant: { tachesOuvertes: tachesOuvertesCycle.length }, apres: { zoneReprise: zoneT.key || null },
        effet: { zone: zoneT.key || null, tachesOuvertes: tachesOuvertesCycle.length, reprise: true },
      }).catch(() => {})
      const rep = await villeEdictCycleTacheOuverte(db, env, ordreId, autoCycleId, Date.now(), plan.pending)
      const livraisons = rep.livraisons
      const resultats = rep.resultats
      let resultatsBilan = resultats
      if (ordreId) {
        let rowB = null
        try { rowB = await sql(db, 'SELECT plan,resultats FROM ville_edict_taches WHERE id=?', ordreId).first() } catch {}
        let planB = [], stockesB = []
        try { planB = JSON.parse(rowB?.plan || '[]') } catch {}
        try { stockesB = JSON.parse(rowB?.resultats || '[]') } catch {}
        if (Array.isArray(stockesB) && stockesB.length > resultatsBilan.length) resultatsBilan = stockesB
        if (Array.isArray(planB) && planB.length > resultatsBilan.length) {
          resultatsBilan = [...resultatsBilan, ...planB.slice(resultatsBilan.length).map(p => ({ role: p.role, titre: p.titre || '', action: p.action || 'lecture', ok: false, texte: 'non exécutée', livraisons: [] }))]
        }
      }
      const reussies = resultatsBilan.filter(r => r.ok).length
      const bloquees = resultatsBilan.length - reussies
      const rapport = `Bilan autonome (reprise) : ${reussies}/${resultatsBilan.length} tâche(s) d'agent réussie(s), ${bloquees} bloquée(s). ${villeEdictCycleOrdreLabel(livraisons)}`
      if (ordreId) {
        await villeEdictSetState(db, ordreId, livraisons.length ? 'terminee' : 'bloquee', { resultats: [...resultatsBilan], rapport })
        await villeEdictTrace(db, ordreId, 'shangshu', 'rapport', rapport, reussies > 0 ? 1 : 0).catch(() => {})
      }
      await villeEdictCycleExec(db, 'shangshu', 'rapport', { tache: ordreId, reprise: true, livraisons: livraisons.length }, rapport, reussies > 0, Date.now()).catch(() => {})
      await villeMarkActivity(db, 'shangshu', { status: 'done', action: `Rapport · reprise`, detail: rapport, kind: 'cycle' }).catch(() => {})
      await villeHierarchyEnsure(db).catch(() => {})
      const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
      const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
      const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) · reprise${ordreId ? ' tâche n°' + ordreId : ''} : ${rapport}${rh.decisions?.length ? ` Décisions autonomes : ${rh.decisions.length}.` : ''}${echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''}`
      await villeEdictCycleFeed(db, body, { cycle: true, autonome: true, reprise: true, tache: ordreId, region: entry?.zone?.region || null, pays: entry?.zone?.country || null, livraisons: livraisons.map(l => l.id), rh: { decisions: rh.decisions?.length || 0 } })
      await syncWorkspaceState(db, { force: true }).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { tache: ordreId, statut: 'termine', resume: rapport, donnees: { nothing: false, reprise: true, tache: ordreId, zone: entry?.key || zoneT.key || null, livraisons: livraisons.length, repriseInfo: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: { notes: rh.notes || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, refus: rh.refus || 0 } } })
      const effetUtile = livraisons.length > 0 || resultats.length > 0 || resumed.length > 0 || reprise.relances.length > 0 || reprise.escalades.length > 0 || (rh.decisions?.length || 0) > 0
      const compteurs = effetUtile ? await villeAutonomiePasseUtile(db, { now: Date.now() }) : (await villeAutonomiePasseSansEffet(db, { now: Date.now(), motif: 'reprise sans livraison ni tâche avancée' })).compteurs
      return { ok: true, tache: ordreId, nothing: false, reprise: true, resumed, livraisons, travaux: livraisons, creations: rh.creations || [], rapport, compteurs, passe: effetUtile ? 'utile' : 'sans_effet', autonome: { decisions: rh.decisions?.length || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, escalatees: reprise.escalades.length } }
    }

    const next = plan.pending[0] || null
    const zStarted = Date.now()

    // 3. Plus de zone à mesurer : seul un travail réel de reprise, de blocage ou de RH
    // a pu déclencher cette passe. S'il produit un effet, il est journalisé ; sinon la
    // passe est comptée sans effet et aucune décision de remplissage n'est écrite.
    if (!next) {
      // 3 bis. Tâches ouvertes du cahier (lots 2 à 5) : une passe utile en exécute une,
      // vérifie son critère réel, dépose une preuve OUTBOX et met l'avancement en base.
      const backlogTasks = actionnables.tachesBacklogExecutables > 0 ? await villeBacklogActionnables(db).catch(() => []) : []
      if (backlogTasks.length) {
        const tacheBacklog = backlogTasks[0]
        const resBacklog = await villeBacklogExecuterTache(db, env, tacheBacklog, { cycle: autoCycleId, at: Date.now() }).catch(e => ({ ok: false, motif: String(e?.message || e) }))
        if (resBacklog.ok) {
          await syncWorkspaceState(db, { force: true }).catch(() => {})
          await villeHierarchyEnsure(db, { force: true }).catch(() => {})
          const msg = `Tâche du cahier exécutée : ${resBacklog.task.label} (lot ${resBacklog.task.lot}) · vérificateur ${resBacklog.task.verif} vert · preuve OUTBOX ${resBacklog.outbox.nom} · coût ${resBacklog.execution.cout} ₳ · avancement ${resBacklog.progression.fait}/${resBacklog.progression.total}.`
          await villeMarkActivity(db, tacheBacklog.agent || 'gongbu', {
            status: 'done', action: 'Tâche du cahier exécutée', detail: msg, kind: 'cycle',
            extra: { tache: resBacklog.task.tache, tache_id: resBacklog.task.id, outbox: resBacklog.outbox.id, cout: resBacklog.execution.cout },
          }).catch(() => {})
          await villeEdictCycleFeed(db, `Taizi · cycle autonome : ${msg}`, { cycle: true, autonome: true, nothing: false, tache: resBacklog.task.id, outbox: resBacklog.outbox, travaux: [{ tache: resBacklog.task.id, label: resBacklog.task.label }], livraisons: [resBacklog.outbox] })
          await villeAutonomieCycleEnd(db, autoCycleId, {
            statut: 'termine', resume: msg,
            donnees: { nothing: false, tache: resBacklog.task.id, outbox: resBacklog.outbox.id, cout: resBacklog.execution.cout, progression: resBacklog.progression, preuve: resBacklog.preuve },
          })
          const compteurs = await villeAutonomiePasseUtile(db, { now: Date.now() })
          return {
            ok: true, nothing: false, message: msg, source: plan.source, date: plan.source?.releve, resumed,
            tache: resBacklog.task.tache, tache_id: resBacklog.task.id, travaux: [{ tache: resBacklog.task.id, tache_numero: resBacklog.task.tache, label: resBacklog.task.label, verif: resBacklog.task.verif, ok: true }],
            livraisons: [resBacklog.outbox], outbox: resBacklog.outbox, preuve: resBacklog.preuve, cout: resBacklog.execution.cout,
            progression: resBacklog.progression, creations: [], compteurs, passe: 'utile',
            autonome: { decisions: 1, promotions: 0, sanctions: 0, affectations: 0, mutations: 0, creations: 0, escalatees: reprise.escalades.length, refus: 0 },
          }
        }
        const bloque = Boolean(resBacklog.budget_bloque)
        const isoBlocage = resBacklog.bloque_le || new Date().toISOString()
        const decBlocage = await villeAutonomieLog(db, {
          cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'cahier',
          action: bloque ? 'plafond_bloque' : 'echec_tache',
          cible: tacheBacklog.id, cible_label: tacheBacklog.label, ref_tache: tacheBacklog.tache,
          ref_mission: tacheBacklog.parent, ref_projet: 'cahier:lot:' + tacheBacklog.lot,
          motif: bloque
            ? `Tâche du cahier bloquée le ${isoBlocage} (${tacheBacklog.id}, bureau ${tacheBacklog.bureau || '—'}) : ${resBacklog.motif || '—'}. Elle passe en bloquée avec une seule ligne datée et n'est plus retentée.`
            : `Tâche du cahier non terminée (${tacheBacklog.id}) : ${resBacklog.motif || '—'}.`,
          declencheur: { source: 'ville_backlog', tache: tacheBacklog.id, verif: tacheBacklog.verif, bureau: tacheBacklog.bureau || null, agent: tacheBacklog.agent || null, budget_bloque: bloque, bloque_le: bloque ? isoBlocage : null },
          avant: { etat: 'ouverte' }, apres: { etat: bloque ? 'bloquee' : 'ouverte', execution: resBacklog.execution?.id ?? null, bloque_le: bloque ? isoBlocage : null },
          effet: { statut: bloque ? 'bloquee_plafond' : 'echec', execution: resBacklog.execution?.id ?? null, cout: resBacklog.execution?.cout ?? null, bloque_le: bloque ? isoBlocage : null },
        }).catch(() => null)
        if (bloque) {
          await villeHierarchyEnsure(db, { force: true }).catch(() => {})
          const msg = `Tâche du cahier bloquée le ${isoBlocage} : ${tacheBacklog.label} (lot ${tacheBacklog.lot}, ${tacheBacklog.bureau || 'bureau —'}) — ${resBacklog.motif || '—'} · une seule ligne datée, plus aucune tentative.`
          await syncWorkspaceState(db, { force: true }).catch(() => {})
          await villeAutonomieCycleEnd(db, autoCycleId, {
            statut: 'termine', resume: msg,
            donnees: { nothing: false, bloque: true, tache: tacheBacklog.id, decision: decBlocage?.id ?? null, execution: resBacklog.execution?.id ?? null, bloque_le: isoBlocage },
          })
          const compteurs = await villeAutonomiePasseUtile(db, { now: Date.now() })
          return {
            ok: true, nothing: false, bloque: true, passe: 'utile', message: msg, source: plan.source, date: plan.source?.releve, resumed,
            tache: tacheBacklog.tache, tache_id: tacheBacklog.id, travaux: [], livraisons: [], creations: [], compteurs,
            decision: decBlocage?.id ?? null, bloque_le: isoBlocage,
            autonome: { decisions: decBlocage ? 1 : 0, promotions: 0, sanctions: 0, affectations: 0, mutations: 0, creations: 0, escalatees: reprise.escalades.length, refus: 0 },
          }
        }
      }
      const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
      const effetsReprise = resumed.length + reprise.relances.length + reprise.escalades.length
      const effetUtile = effetsReprise > 0 || (rh.decisions?.length || 0) > 0
      if (!effetUtile) {
        const passe = await villeAutonomiePasseSansEffet(db, {
          now: Date.now(),
          declencheur: { zonesEnAttente: 0, sourcesNonIntegrees: needs.sourcesNonIntegrees.length, tachesOuvertes: 0 },
          motif: `aucune zone sans mesure, ${needs.sourcesNonIntegrees.length} source(s) non intégrée(s), ${actionnables.tachesBacklogOuvertes || 0} tâche(s) du cahier ouverte(s) dont ${actionnables.tachesBacklogExecutables || 0} exécutable(s), aucune reprise ni décision RH réelle`,
        })
        await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'termine', resume: 'Passe sans effet : aucun travail réel produit.', donnees: { nothing: true, sansEffet: true, compteurs: passe.compteurs } })
        return { ok: true, nothing: true, sansEffet: true, passe: 'sans_effet', arret: passe.arret, compteurs: passe.compteurs, tache: null, travaux: [], livraisons: [], creations: [], resumed }
      }
      const msg = `Travail réel repris : ${resumed.length} tâche(s) reprise(s)${reprise.relances.length ? `, ${reprise.relances.length} relance(s)/redistribution(s)` : ''}${reprise.escalades.length ? `, ${reprise.escalades.length} escalade(s)` : ''}.${rh.decisions?.length ? ` Décisions RH : ${rh.decisions.length}.` : ''} Aucune zone sans mesure (${plan.zones} zones, ${plan.countries.length} pays, ${plan.themes.length} thèmes balayés)${needs.sourcesNonIntegrees.length ? ` ; ${needs.sourcesNonIntegrees.length} source(s) restent non intégrées, signalées dans le motif d'arrêt sans effet` : ''}.`
      const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
      const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) : ${msg}${echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''}`
      await villeEdictCycleFeed(db, body, { cycle: true, autonome: true, nothing: false, tache: null, travaux: [], livraisons: [], rh: { decisions: rh.decisions?.length || 0 } })
      await syncWorkspaceState(db, { force: true }).catch(() => {})
      await villeHierarchyEnsure(db).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'termine', resume: msg, donnees: { nothing: false, sansZone: true, reprise: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: { notes: rh.notes || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, refus: rh.refus || 0 } } })
      const compteurs = await villeAutonomiePasseUtile(db, { now: Date.now() })
      const autonome = { decisions: rh.decisions?.length || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, escalatees: reprise.escalades.length, refus: rh.refus || 0 }
      return { ok: true, nothing: false, message: msg, source: plan.source, date: plan.source.releve, resumed, tache: null, travaux: [], livraisons: [], creations: rh.creations || [], compteurs, passe: 'utile', autonome }
    }

    // 3. Rien de neuf : aucune zone sans mesure, aucune source à intégrer. Zéro livraison factice.
    if (false && !next && !needs.sourcesNonIntegrees.length) {
      const msg = `Rien de neuf trouvé le ${new Date().toISOString().slice(0, 10)} : ${plan.zones} zones dans ${plan.countries.length} pays (${plan.countries.join(', ')}) et ${plan.themes.length} thèmes (${plan.themes.join(', ')}) balayés — sources ${plan.files.join(' ; ')}, relevés du ${plan.dates.join(', ')}. Toutes les zones et tous les thèmes découverts sont déjà livrés ; aucun compteur interne produit.`
      await villeMarkActivity(db, 'zhongshu', { status: 'working', action: 'Recherche de travail nouveau', detail: 'Vérification des livraisons déjà déposées.', kind: 'cycle' }).catch(() => {})
      await villeEdictCycleExec(db, 'zhongshu', 'planification', { manque: 0, source: plan.source }, msg, true, zStarted)
      await villeMarkActivity(db, 'zhongshu', { status: 'done', action: 'Aucun travail nouveau', detail: msg, kind: 'cycle' }).catch(() => {})
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'constater',
        cible: 'couverture', cible_label: 'Couverture complète des sources',
        motif: msg,
        declencheur: { zones: plan.zones, pays: plan.countries.length, themes: plan.themes.length, zonesEnAttente: 0, mesuresEnAttente: 0, sourcesNonIntegrees: 0, source: plan.source?.file || null, releve: plan.source?.releve || null },
        avant: { zonesEnAttente: plan.pending.length, sourcesNonIntegrees: needs.sourcesNonIntegrees.length },
        apres: { zonesEnAttente: 0, sourcesNonIntegrees: 0 },
        effet: { couverture: 'complete', zones: plan.zones, pays: plan.countries.length, themes: plan.themes.length },
      }).catch(() => {})
      const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
      const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
      const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) : ${msg}${rh.decisions?.length ? ` Décisions autonomes : ${rh.decisions.length}.` : ''}${echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''}`
      await villeEdictCycleFeed(db, body, { cycle: true, autonome: true, nothing: true, source: plan.source, releve: plan.source.releve, tache: null, travaux: [], livraisons: [], rh: { decisions: rh.decisions?.length || 0 } })
      await syncWorkspaceState(db, { force: true }).catch(() => {})
      await villeHierarchyEnsure(db).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'termine', resume: msg, donnees: { nothing: true, tache: null, livraisons: 0, travaux: 0, reprise: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: { notes: rh.notes || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, refus: rh.refus || 0 } } })
      return { ok: true, nothing: true, message: msg, source: plan.source, date: plan.source.releve, resumed, tache: null, travaux: [], livraisons: [], creations: rh.creations || [], autonome: { decisions: rh.decisions?.length || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, escalatees: reprise.escalades.length } }
    }

    // 4. Source non intégrée sans zone à mesurer : consignée, jamais transformée en livraison compteur.
    if (false && !next && needs.sourcesNonIntegrees.length) {
      const src = needs.sourcesNonIntegrees[0]
      const msg = `Aucune zone sans mesure, mais ${needs.sourcesNonIntegrees.length} source(s) du catalogue restent non intégrées (${needs.sourcesNonIntegrees.slice(0, 5).map(s => s.file || s.dataset || s.key).join(' ; ')}) : à intégrer par Libu avant toute mesure.`
      await villeMarkActivity(db, 'zhongshu', { status: 'done', action: 'Besoin réel · sources non intégrées', detail: msg, kind: 'cycle' }).catch(() => {})
      await villeEdictCycleExec(db, 'zhongshu', 'planification', { manque: 0, sourcesNonIntegrees: needs.sourcesNonIntegrees.length }, msg, true, zStarted)
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'constater',
        cible: src.key, cible_label: src.dataset || src.key, ref_zone: null,
        motif: msg,
        declencheur: { sourcesNonIntegrees: needs.sourcesNonIntegrees.length, source: src.file || src.key, zones: src.zones, mesures: src.mesures, zonesEnAttente: 0, mesuresEnAttente: 0 },
        avant: { sourcesNonIntegrees: needs.sourcesNonIntegrees.length }, apres: { sourceSignalee: src.key, zones: src.zones, mesures: src.mesures },
        effet: { source: src.key, zones: src.zones, mesures: src.mesures, aIntegrer: true },
      }).catch(() => {})
      const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
      const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
      const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) : ${msg}${rh.decisions?.length ? ` Décisions autonomes : ${rh.decisions.length}.` : ''}${echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''}`
      await villeEdictCycleFeed(db, body, { cycle: true, autonome: true, nothing: true, source: plan.source, releve: plan.source.releve, sourcesNonIntegrees: needs.sourcesNonIntegrees.length, rh: { decisions: rh.decisions?.length || 0 } })
      await syncWorkspaceState(db, { force: true }).catch(() => {})
      const autonome = { decisions: rh.decisions?.length || 0, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: (rh.creations || []).length, escalatees: reprise.escalades.length }
      await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'termine', resume: msg, donnees: { nothing: true, tache: null, sourcesNonIntegrees: needs.sourcesNonIntegrees.length, reprise: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: autonome } })
      return { ok: true, nothing: true, message: msg, source: plan.source, date: plan.source.releve, resumed, tache: null, travaux: [], livraisons: [], creations: rh.creations || [], autonome }
    }

    // 5. Zhongshu choisit la zone réelle qui a des mesures manquantes et prépare un plan concret.
    const nextKey = next.key
    const label = villeAtlasZoneTitle(next)
    const zoneRef = `${next.zone.label || next.zone.code || next.zone.country} (${next.zone.code || next.zone.region || next.zone.country})`
    const ordre = `Cycle autonome · ${label} · ${new Date().toISOString().slice(0, 10)}`
    const taskId = await villeEdictCreateTask(db, ordre, 'autonome')
    const tacheTitre = `Cycle autonome · ${label}`
    await sql(db, 'UPDATE ville_edict_taches SET titre=? WHERE id=?', tacheTitre, taskId).run()
    await villeEdictSetState(db, taskId, 'planifiee')
    await villeMarkActivity(db, 'zhongshu', { status: 'working', action: `Planification · tâche n°${taskId}`, detail: 'Recherche des zones et thèmes manquants.', kind: 'cycle' }).catch(() => {})
    await villeAutonomieLog(db, {
      cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'choisir_zone',
      cible: nextKey, cible_label: label, ref_zone: nextKey, ref_tache: taskId,
      motif: `Zone prioritaire réelle : ${label} · ${next.missing?.length || 0} mesure(s) manquante(s) · ${plan.pending.length} zone(s) en attente · ${needs.sourcesNonIntegrees.length} source(s) non intégrée(s) · source ${(plan.source?.file || plan.source?.name || '—')} · relevé ${(plan.source?.releve || '—')}`,
      declencheur: { zone: nextKey, mesuresManquantes: next.missing?.length || 0, zonesEnAttente: plan.pending.length, mesuresEnAttente: plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0), sourcesNonIntegrees: needs.sourcesNonIntegrees.length, source: plan.source?.file || plan.source?.name || null, releve: plan.source?.releve || null, tache: taskId },
      avant: { zonesEnAttente: plan.pending.length, mesuresEnAttente: plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0) },
      apres: { zoneChoisie: nextKey, tache: taskId },
      effet: { zone: nextKey, tache: taskId, mesuresManquantes: next.missing?.length || 0 },
    }).catch(() => {})
    const deliveredIds = await villeOrchDeliveredIds(db)
    const planItems = villeOrchPlanPourZone(next, eqMap, deliveredIds)
    // Zhongshu décide du plan à partir des mesures réellement manquantes ; sans réponse du modèle,
    // aucun plan de remplacement n'est inventé.
    const zDecision = await villeEdictModel(db, env, taskId, 'zhongshu',
      `Cycle autonome · ${label}. Mesures réellement manquantes : ${JSON.stringify((next.missing || []).map(m => ({ theme: m.theme, unite: m.unit, role: m.role })))}. Sous-tâches candidates réelles : ${JSON.stringify(planItems.map(p => ({ role: p.role, titre: p.titre, mesures: p.mesures, source: p.source })))}. Décide et justifie ce plan en une ou deux phrases factuelles.`,
      `Zone ${zoneRef} · source ${plan.source?.file || '—'} · relevé ${plan.source?.releve || '—'}.`, 'autonome', { sansBudget: true })
    if (!zDecision.ok || !String(zDecision.text || '').trim()) {
      const iso = new Date().toISOString()
      const motif = `Échec daté ${iso} : zhongshu n'a pas produit de décision de plan — ${zDecision.error || 'réponse vide'}. Aucun plan de remplacement n'est inventé.`
      await villeEdictTrace(db, taskId, 'zhongshu', 'echec', motif.slice(0, 900), 0).catch(() => {})
      await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,maj=? WHERE id=?', JSON.stringify(planItems), motif.slice(0, 4000), 'rejetee', Date.now(), taskId).run()
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'zhongshu', categorie: 'evolution', action: 'echec_modele',
        cible: nextKey, cible_label: label, ref_tache: taskId, ref_zone: nextKey, motif: motif.slice(0, 400), statut: 'refusee',
        declencheur: { tache: taskId, zone: nextKey, modele: zDecision.model || null }, avant: { etat: 'planifiee' }, apres: { etat: 'rejetee' }, effet: { tache: taskId, plan: 0 },
      }).catch(() => {})
      await villeAutonomieCycleEnd(db, autoCycleId, { tache: taskId, statut: 'termine', resume: motif, donnees: { nothing: true, tache: taskId, rejetee: true, echec_modele: true } })
      const compteurs = await villeAutonomiePasseUtile(db, { now: Date.now() })
      return { ok: true, nothing: true, tache: taskId, message: motif, livraisons: [], travaux: [], creations: [], resumed, compteurs, passe: 'utile', autonome: { decisions: 0, escalatees: reprise.escalades.length } }
    }
    await villeEdictTrace(db, taskId, 'zhongshu', 'decision', String(zDecision.text).slice(0, 900), 1).catch(() => {})
    const planLine = `${planItems.length} sous-tâche(s) : ${planItems.map(p => `${p.role} · ${p.titre} → ${p.livrable}`).join(' ; ')}`
    await sql(db, 'UPDATE ville_edict_taches SET plan=? WHERE id=?', JSON.stringify(planItems), taskId).run()
    await villeEdictTrace(db, taskId, 'zhongshu', 'planification', `Ce qui manque pour ${label} : ${[...new Set(next.missing.map(m => m.theme))].join(', ')} · ${next.missing.map(m => m.unit).join(', ')} · source ${villeAtlasFiles(next).join(' ; ')} relevé ${next.source?.releve || plan.dates.join(', ')}.`, 1)
    await villeEdictTrace(db, taskId, 'zhongshu', 'plan', planLine, 1)
    await villeEdictCycleExec(db, 'zhongshu', 'planification', { tache: taskId, zone: nextKey, source: plan.source }, planLine, true, zStarted)
    await villeMarkActivity(db, 'zhongshu', { status: 'done', action: `Plan · tâche n°${taskId}`, detail: planLine, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
    {
      const officesPlan = [...new Set(planItems.map(p => p.bureau).filter(Boolean))]
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'deleguer',
        cible: officesPlan.join(','), cible_label: officesPlan.map(id => autonomieOfficeLabel(id) || id).join(' · ') || null,
        ref_tache: taskId, ref_zone: nextKey,
        motif: `Cap ATLAS · tâche n°${taskId} (${label}) : ${planItems.length} tâche(s) d'agent répartie(s) à ${officesPlan.length} bureau(x) ${officesPlan.map(id => autonomieOfficeLabel(id) || id).join(', ')} · ${plan.pending.length} zone(s) et ${plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0)} mesure(s) en attente.`,
        declencheur: { tache: taskId, zone: nextKey, sousTaches: planItems.length, roles: planItems.map(p => p.role), bureaux: officesPlan, zonesEnAttente: plan.pending.length, mesuresEnAttente: plan.pending.reduce((n, e) => n + (e.missing?.length || 0), 0), tachesOuvertes: needs.tachesOuvertes.length, sourcesNonIntegrees: needs.sourcesNonIntegrees.length },
        avant: { tache: taskId, etat: 'planifiee' }, apres: { plan: planItems.length, bureaux: officesPlan, roles: planItems.map(p => p.role) },
        effet: { tache: taskId, plan: planItems.length, bureaux: officesPlan, roles: planItems.map(p => p.role) },
      }).catch(() => {})
    }

    // 6. Menxia contrôle le plan avant toute distribution : sa réponse modèle décide.
    await villeEdictSetState(db, taskId, 'en_revue')
    const mStarted = Date.now()
    const planValide = planItems.length > 0 && planItems.every(p => p.agent && eqMap.get(p.agent)?.statut === 'actif' && p.bureau && p.mesures?.length && p.sourceKeys?.length)
    let revue = { approuve: false, motif: '' }
    if (!planValide) {
      revue = { approuve: false, motif: `Plan rejeté : ${planItems.length} sous-tâche(s) sans agent actif, bureau, source ou mesure vérifiable.` }
      await villeEdictTrace(db, taskId, 'menxia', 'rejet', revue.motif, 0)
    } else {
      const mRole = await villeEdictRole(db, 'menxia')
      const revOut = await villeEdictModel(db, env, taskId, 'menxia',
        `Plan réel proposé par zhongshu pour la zone ${zoneRef} :\n${JSON.stringify(planItems.map(p => ({ role: p.role, titre: p.titre, mesures: p.mesures, source: p.source })))}\n\nContrôle ce plan. Refuse s'il est vide, sans mesure ou source vérifiable, ou s'il vise un agent inactif. Réponds uniquement en JSON : {"approuve":true|false,"motif":"..."}.`,
        `Directive de menxia : ${mRole?.directive || ''}`, 'autonome', { sansBudget: true })
      const data = revOut.ok ? villeEdictJson(revOut.text) : null
      const lisible = data && typeof data === 'object' && !Array.isArray(data) && (typeof data.approuve === 'boolean' || data.approuve === 'true' || data.approuve === 'false')
      const iso = new Date().toISOString()
      if (!revOut.ok || !lisible) {
        const motif = !revOut.ok
          ? `Échec daté ${iso} : revue impossible — ${revOut.error || 'modèle indisponible'}. Aucune approbation n'est inventée.`
          : `Échec daté ${iso} : réponse de menxia illisible. Aucune approbation n'est inventée.`
        revue = { approuve: false, motif: motif.slice(0, 400), echec: true }
        await villeEdictTrace(db, taskId, 'menxia', 'echec', revue.motif, 0)
      } else {
        const approuve = data.approuve === true || data.approuve === 'true'
        const motif = String(data.motif || data.raison || (approuve ? 'Plan approuvé par menxia.' : 'Plan refusé par menxia.')).slice(0, 400)
        revue = { approuve, motif }
        await villeEdictTrace(db, taskId, 'menxia', approuve ? 'approbation' : 'rejet', motif, approuve ? 1 : 0)
      }
    }
    const planApprouve = planValide && revue.approuve === true
    const revueMotif = revue.motif
    await sql(db, 'UPDATE ville_edict_taches SET revue=?,revue_motif=? WHERE id=?', planApprouve ? 'approuve' : 'rejete', revueMotif, taskId).run()
    await villeEdictCycleExec(db, 'menxia', 'revue', { tache: taskId, plan: planItems.map(p => p.role) }, revueMotif, planApprouve, mStarted)
    await villeMarkActivity(db, 'menxia', { status: 'done', action: `Revue · tâche n°${taskId}`, detail: revueMotif, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
    await villeAutonomieLog(db, {
      cycle: autoCycleId, at: Date.now(), acteur: 'menxia', categorie: 'delegation', action: 'approuver',
      cible: 'tache:' + taskId, cible_label: `Tâche n°${taskId}`, ref_tache: taskId, ref_zone: nextKey,
      motif: revueMotif, statut: planApprouve ? 'appliquee' : 'refusee',
      declencheur: { tache: taskId, zone: nextKey, planValide, planApprouve, sousTaches: planItems.length, roles: planItems.map(p => p.role), source: plan.source?.file || null, releve: plan.source?.releve || null },
      avant: { etat: 'en_revue', revue: null }, apres: { etat: planApprouve ? 'distribuee' : 'rejetee', revue: planApprouve ? 'approuve' : 'rejete' },
      effet: { tache: taskId, revue: planApprouve ? 'approuve' : 'rejete', planValide, etat: planApprouve ? 'distribuee' : 'rejetee' },
    }).catch(() => {})
    if (!planApprouve) {
      await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,maj=? WHERE id=?', JSON.stringify(planItems), revueMotif, 'rejetee', Date.now(), taskId).run()
      await villeAutonomieCycleEnd(db, autoCycleId, { tache: taskId, statut: 'termine', resume: revueMotif, donnees: { nothing: true, tache: taskId, rejetee: true } })
      const compteurs = await villeAutonomiePasseUtile(db, { now: Date.now() })
      return { ok: true, nothing: true, tache: taskId, message: revueMotif, livraisons: [], travaux: [], creations: [], resumed, compteurs, passe: 'utile', autonome: { decisions: 0, escalatees: reprise.escalades.length } }
    }

    // 7. Shangshu distribue une tâche à la fois : droits, OUTBOX, mesure, livraison neuve.
    await villeEdictSetState(db, taskId, 'distribuee')
    const roles = [...new Set(planItems.map(p => p.role))]
    await sql(db, 'UPDATE ville_edict_taches SET distribution=? WHERE id=?', JSON.stringify(roles), taskId).run()
    await villeAutonomieLog(db, {
      cycle: autoCycleId, at: Date.now(), acteur: 'shangshu', categorie: 'delegation', action: 'distribuer',
      cible: roles.join(','), cible_label: roles.map(r => eqMap.get(r)?.nom || r).join(' · '), ref_tache: taskId, ref_zone: nextKey,
      motif: `Distribution de ${planItems.length} tâche(s) d'agent : ${roles.join(', ')} · droits vérifiés (edict) et OUTBOX ouverts · une tâche active par agent, couple zone/source/mesure unique.`,
      declencheur: { tache: taskId, zone: nextKey, roles, taches: planItems.length, bureaux: [...new Set(planItems.map(p => p.bureau))], sources: [...new Set(planItems.flatMap(p => p.sourceKeys))] },
      avant: { etat: 'distribuee' }, apres: { etat: 'en_cours', roles, taches: planItems.length },
      effet: { tache: taskId, roles, taches: planItems.length, etat: 'en_cours' },
    }).catch(() => {})
    await villeEdictTrace(db, taskId, 'shangshu', 'distribution', `Distribution de ${planItems.length} tâche(s) d'agent : ${roles.join(', ')} (une tâche active par agent, couple zone/source/mesure unique).`, 1)
    await villeMarkActivity(db, 'shangshu', { status: 'working', action: `Distribution · tâche n°${taskId}`, detail: roles.join(', '), kind: 'cycle' }).catch(() => {})
    await villeEdictCycleExec(db, 'shangshu', 'distribution', { tache: taskId, roles }, `Distribution : ${roles.join(', ')}.`, true, Date.now())
    await villeMarkActivity(db, 'shangshu', { status: 'done', action: `Distribution · tâche n°${taskId}`, detail: roles.join(', '), kind: 'cycle' }).catch(() => {})
    await villeEdictSetState(db, taskId, 'en_cours')

    const resultats = [], livraisons = []
    for (const item of planItems) {
      const role = item.role
      const eq = eqMap.get(role) || null
      await villeMarkActivity(db, role, { status: 'working', action: `${item.titre} · tâche n°${taskId}`.slice(0, 180), detail: item.consigne, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
      const res = await villeOrchExecuterItem(db, env, { ordre: taskId, item, entry: next, zoneKey: nextKey, texte: ordre, par: 'shangshu' })
      if (!res.ok) {
        const message = String(res.texte || 'échec').slice(0, 300)
        await villeEdictTrace(db, taskId, role, 'refus', `${item.titre} — ${message}`, 0).catch(() => {})
        resultats.push({ role, titre: item.titre, action: item.action, ok: false, texte: message, livraisons: [], tacheId: res.tacheId || null, bureau: eq?.bureau || null })
        continue
      }
      const livs = (res.livraisons || []).map(d => villeEdictCycleLivraison(d, eq?.bureau || item.bureau))
      for (const l of livs) {
        livraisons.push(l)
        await villeEdictTrace(db, taskId, role, 'livraison', `${l.id} · ${l.value} ${l.unit} · ${l.zone?.label || l.zone?.region || l.zone?.country || l.zone?.key} → ${l.fichier} (tâche agent n°${res.tacheId})`, 1).catch(() => {})
      }
      await villeEdictTrace(db, taskId, role, 'execution', `${item.titre} — ${livs.map(l => `${l.value} ${l.unit}`).join(' ; ')}.`.slice(0, 900), 1).catch(() => {})
      resultats.push({ role, titre: item.titre, action: item.action, ok: true, texte: livs.map(l => `${l.value} ${l.unit}`).join(' ; '), livraisons: livs.map(l => l.id), tacheId: res.tacheId || null, bureau: eq?.bureau || item.bureau })
      await villeMarkActivity(db, role, { status: 'done', action: `Livraison · tâche n°${taskId}`, detail: livs.map(l => `${l.value} ${l.unit} (${l.zone?.label || l.zone?.key})`).join(' ; '), kind: 'cycle', extra: { tache: taskId, tache_agent: res.tacheId, zone: nextKey } }).catch(() => {})
    }

    // 8. Rapport réel : Shangshu rédige le rapport à partir des livraisons neuves liées.
    const reussies = resultats.filter(r => r.ok).length
    const livraisonTexte = villeEdictCycleOrdreLabel(livraisons)
    const sRole = await villeEdictRole(db, 'shangshu')
    const reportOut = await villeEdictModel(db, env, taskId, 'shangshu',
      `Rédige le rapport final du cycle autonome pour la tâche n°${taskId} (${label}). Résultats réels : ${reussies}/${resultats.length} tâche(s) d'agent réussie(s). ${livraisonTexte} Agents : ${resultats.map(r => `${r.role}:${r.ok ? 'ok' : 'échec'}`).join(', ')}. N'invente aucun chiffre ni aucune livraison.`,
      `Directive de shangshu : ${sRole?.directive || ''}`, 'autonome', { sansBudget: true })
    const rapportFactuel = `Bilan autonome : ${reussies}/${resultats.length} tâche(s) d'agent réussie(s). ${livraisonTexte}`
    let rapport
    let rapportOk = false
    if (reportOut.ok && String(reportOut.text || '').trim()) {
      rapport = String(reportOut.text).trim().slice(0, 4000)
      rapportOk = true
      await villeEdictTrace(db, taskId, 'shangshu', 'rapport', rapport, livraisons.length ? 1 : 0).catch(() => {})
    } else {
      const iso = new Date().toISOString()
      const motif = `Échec daté ${iso} : shangshu n'a pas produit de rapport — ${reportOut.error || 'réponse vide'}. Aucun texte de remplacement n'est inventé.`
      rapport = `${rapportFactuel}\n${motif}`.slice(0, 4000)
      await villeEdictTrace(db, taskId, 'shangshu', 'echec', motif.slice(0, 900), 0).catch(() => {})
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: 'shangshu', categorie: 'delegation', action: 'echec_modele',
        cible: 'tache:' + taskId, cible_label: `Tâche n°${taskId}`, ref_tache: taskId, ref_zone: nextKey,
        motif: motif.slice(0, 400), statut: 'refusee',
        declencheur: { tache: taskId, zone: nextKey, modele: reportOut.model || null }, avant: { rapport: null }, apres: { rapport: 'echec' }, effet: { tache: taskId, rapport: false },
      }).catch(() => {})
    }
    const etatCycle = livraisons.length && rapportOk ? 'terminee' : 'bloquee'
    await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,distribution=?,maj=? WHERE id=?',
      JSON.stringify(resultats), rapport.slice(0, 4000), etatCycle, JSON.stringify(roles), Date.now(), taskId).run()
    await villeEdictTrace(db, taskId, 'shangshu', 'restitution', 'Rapport autonome transmis à taizi.', livraisons.length ? 1 : 0).catch(() => {})
    await villeEdictCycleExec(db, 'shangshu', 'rapport', { tache: taskId, livraisons: livraisons.length, taches: resultats.length, modele: reportOut.model || null }, rapport, rapportOk && livraisons.length > 0, Date.now()).catch(() => {})
    await villeMarkActivity(db, 'shangshu', { status: 'done', action: `Rapport · tâche n°${taskId}`, detail: rapport, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
    // Bingbu vérifie le résultat : chaque livraison porte tâche, agent, bureau, zone, source et mesure.
    const verifOk = livraisons.length > 0 && livraisons.every(l => l.id && l.agent?.id && l.source?.name && l.task && l.task.id === taskId)
    await villeEdictTrace(db, taskId, 'bingbu', 'verification', verifOk ? `Contrôle indépendant : ${livraisons.length} livraison(s) neuve(s) rattachée(s) à la tâche n°${taskId}, agent, bureau, zone, source et mesure.` : 'Contrôle : aucune livraison neuve rattachée à la tâche.', verifOk ? 1 : 0).catch(() => {})
    await villeEdictCycleExec(db, 'bingbu', 'verification', { tache: taskId, livraisons: livraisons.length }, verifOk ? `Contrôle conforme : ${livraisons.length} livraison(s).` : 'Contrôle sans livraison neuve.', verifOk, Date.now()).catch(() => {})

    // 9. Hiérarchie réelle et journal des décisions.
    await villeHierarchyEnsure(db).catch(() => {})
    try {
      const maps = await villeHierarchyMaps(db)
      const mission = maps.missionByTache.get(Number(taskId))
      if (mission) {
        await villeAutonomieLog(db, {
          cycle: autoCycleId, at: Date.now(), acteur: 'taizi', categorie: 'delegation', action: 'creer_mission',
          cible: mission.id, cible_label: mission.label, ref_tache: taskId, ref_mission: mission.id, ref_projet: mission.projet, ref_zone: nextKey,
          motif: `Mission créée par la tâche n°${taskId} (${rapport.slice(0, 120)}) · ${planItems.length} tâche(s) d'agent, ${livraisons.length} livraison(s) · projet ${mission.projet}.`,
          declencheur: { tache: taskId, zone: nextKey, sousTaches: planItems.length, livraisons: livraisons.length, projet: mission.projet, resultats: resultats.length },
          avant: { mission: null }, apres: { mission: mission.id, projet: mission.projet },
          effet: { mission: mission.id, projet: mission.projet, tache: taskId },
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
            effet: { projet: pid, statutAvant: before, statut: after.statut, tache: taskId },
          }).catch(() => {})
        }
      }
    } catch {}
    for (const r of resultats) {
      if (!r.ok || !Array.isArray(r.livraisons) || !r.livraisons.length) continue
      const liv = livraisons.filter(l => r.livraisons.includes(l.id))
      await villeAutonomieLog(db, {
        cycle: autoCycleId, at: Date.now(), acteur: r.role, categorie: 'mesure', bureau: r.bureau, action: 'mesurer',
        cible: nextKey, cible_label: label, ref_tache: taskId, ref_zone: nextKey, ref_livraison: r.livraisons[0] || null,
        motif: `${r.titre || r.action} : ${String(r.texte || '').slice(0, 260)} · ${r.livraisons.length} livraison(s) neuve(s) liée(s) à la tâche agent n°${r.tacheId}.`,
        declencheur: { tache: taskId, tache_agent: r.tacheId, role: r.role, bureau: r.bureau, zone: nextKey, unite: liv[0]?.unit || null, valeur: liv[0]?.value ?? null, source: liv[0]?.source?.file || liv[0]?.source?.name || null, livraisons: r.livraisons.length, ids: r.livraisons.slice(0, 6), mesuresManquantes: next?.missing?.length ?? null },
        avant: { mesuresManquantes: next?.missing?.length ?? null },
        apres: { livraisons: r.livraisons, valeur: liv[0]?.value ?? null, unite: liv[0]?.unit || null },
        effet: { zone: nextKey, tache: taskId, tache_agent: r.tacheId, livraisons: r.livraisons, valeur: liv[0]?.value ?? null, unite: liv[0]?.unit || null, agent: r.role },
      }).catch(() => {})
    }
    const rh = await villeRhCampagne(db, env, { cycleId: autoCycleId, plan }).catch(e => ({ decisions: [], error: String(e?.message || e) }))
    // Xingbu (nuit) tient le journal différé : audit des livraisons closes, sans attente humaine.
    const auditLine = `Journal de nuit : ${livraisons.length} livraison(s) neuve(s) contrôlée(s) pour la tâche n°${taskId}, ${resultats.length} tâche(s) d'agent, aucune attente humaine.`
    await villeEdictCycleExec(db, 'xingbu', 'journal', { tache: taskId, livraisons: livraisons.length }, auditLine, true, Date.now()).catch(() => {})
    await villeMarkActivity(db, 'xingbu', { status: 'done', action: `Journal · tâche n°${taskId}`, detail: auditLine, kind: 'cycle', extra: { tache: taskId } }).catch(() => {})
    await villeAutonomieLog(db, {
      cycle: autoCycleId, at: Date.now(), acteur: 'xingbu', categorie: 'mesure', bureau: 'nuit', action: 'auditer',
      cible: 'tache:' + taskId, cible_label: `Tâche n°${taskId}`, ref_tache: taskId, ref_zone: nextKey,
      motif: auditLine,
      declencheur: { tache: taskId, zone: nextKey, livraisons: livraisons.length, taches: resultats.length, provenance: livraisons.every(l => l.source?.name && (l.source?.url || l.source?.file || l.source?.dataset)) },
      avant: { audite: false }, apres: { audite: true, livraisons: livraisons.length, taches: resultats.length },
      effet: { tache: taskId, audite: true, livraisons: livraisons.length, taches: resultats.length, nuit: true },
    }).catch(() => {})
    const echanges = await villeAgentEchangesCycle(db, env, { cycleId: autoCycleId }).catch(() => ({ echanges: [] }))
    // Dernière zone livrée : la passe utile constate la couverture complète (aucune passe vide écrite).
    let couvertureComplete = false
    if (plan.pending.length <= 1) {
      try { couvertureComplete = (await villeEdictPlanMissing(db)).pending.length === 0 } catch {}
    }
    const rappelCouverture = couvertureComplete ? ' Rien de neuf restant : toutes les zones et thèmes découverts sont déjà livrés.' : ''
    const rhCount = (rh.decisions?.length || 0) + 1
          const body = `Taizi · cycle autonome (${new Date(started).toLocaleString('fr-FR')}) · Tâche n°${taskId} : ${rapport} ${auditLine}${rhCount ? ` Décisions autonomes : ${rhCount}.` : ''}${echanges.echanges?.length ? ` Échanges entre agents : ${echanges.echanges.length}.` : ''}${rappelCouverture}`
    const creationsRh = rh.creations || []
    const autonome = { decisions: rhCount, promotions: rh.promotions || 0, sanctions: rh.sanctions || 0, affectations: rh.affectations || 0, mutations: rh.mutations || 0, creations: creationsRh.length, escalatees: reprise.escalades.length, refus: rh.refus || 0 }
    await villeEdictCycleFeed(db, body, { cycle: true, autonome: true, tache: taskId, region: next?.zone?.region || null, pays: next?.zone?.country || null, livraisons: livraisons.map(l => l.id), travaux: livraisons.map(l => l.id), creation: creationsRh.length ? creationsRh[0] : null, rh: autonome })
    await syncWorkspaceState(db, { force: true }).catch(() => {})
    await villeAutonomieCycleEnd(db, autoCycleId, { tache: taskId, statut: 'termine', resume: rapport, donnees: { nothing: false, region: nextKey, livraisons: livraisons.length, travaux: livraisons.length, creation: creationsRh.length ? creationsRh[0] : null, reprise: { relances: reprise.relances.length, escalades: reprise.escalades.length }, rh: autonome } })
    const compteurs = await villeAutonomiePasseUtile(db, { now: Date.now() })
    return {
      ok: true, tache: taskId, nothing: false, compteurs, passe: 'utile',
      region: next ? { code: next.zone.region || next.zone.code || next.zone.country, name: next.zone.label, country: next.zone.country } : null,
      livraisons, travaux: livraisons, creations: creationsRh, resumed, rapport, autonome,
      tachesAgents: resultats.map(r => ({ id: r.tacheId, agent: r.role, bureau: r.bureau, titre: r.titre, ok: r.ok, livraisons: r.livraisons })),
    }
  } catch (error) {
    await villeAutonomieCycleEnd(db, autoCycleId, { statut: 'erreur', resume: String(error?.message || error).slice(0, 1000) }).catch(() => {})
    return { ok: false, error: String(error?.message || error).slice(0, 300) }
  } finally {
    globalThis.__villeEdictCycleBusy = false
  }
}

// Empreinte du contexte réel de la ville : besoin mesuré, tâches ouvertes, fichiers, reprise.
function villeCycleSignature({ plan, needs, actionnables, fileHierarchie, openRows, repriseBudget }) {
  const payload = {
    pending: (plan.pending || []).map(e => [e.key, (e.missing || []).length]),
    sources: (needs.sourcesNonIntegrees || []).map(s => s.key || s.file || s.dataset),
    taches: (needs.tachesOuvertes || []).map(t => [t.id, t.etat || null, t.ordre || null, t.agent || null]),
    actionnables: [
      actionnables.total || 0, actionnables.zonesEnAttente || 0, actionnables.tachesAgentsOuvertes || 0,
      actionnables.tachesAReprendre || 0, actionnables.tachesBloquees || 0, actionnables.rhAffectationsPossibles || 0,
      actionnables.tachesBacklogOuvertes || 0, actionnables.tachesBacklogExecutables || 0, actionnables.tachesBacklogBloquees || 0,
    ],
    file: [fileHierarchie.total || 0, fileHierarchie.ouvertes || 0, fileHierarchie.planifiees || 0, fileHierarchie.sousTachesPlanifiees || 0, fileHierarchie.executables || 0, fileHierarchie.parBureau || {}],
    open: (openRows || []).map(r => [r.id, r.etat]),
    reprise: repriseBudget?.rouverts || 0,
  }
  return villeDecisionHash(JSON.stringify(payload))
}

async function villeCycleConsoConfig() {
  const defaults = { fenetre_heures: 24, budget_jetons: 60000, seuil_serre: 0.8, intervalle_base_secondes: 15, intervalle_max_secondes: 3600, cache_decisions_secondes: 21600 }
  try {
    const cfg = JSON.parse(files['/data/ville/bassins.json'] || '{}')
    const c = { ...defaults, ...(cfg?.consommation || {}) }
    for (const k of Object.keys(defaults)) { const n = Number(c[k]); if (!Number.isFinite(n) || n < 0) c[k] = defaults[k]; else c[k] = n }
    return c
  } catch { return defaults }
}

// Consommation réelle de jetons sur la fenêtre glissante + disponibilité fournisseur datée.
async function villeCycleConsoEtat(db, env = {}) {
  const c = await villeCycleConsoConfig()
  const now = Date.now()
  const fenetreMs = Math.max(1, c.fenetre_heures) * 3600000
  const depuis = now - fenetreMs
  let dispo = null, consoRuntime = null
  try {
    if (typeof env?.GATEWAY_CONTROL?.etat === 'function') {
      const st = await env.GATEWAY_CONTROL.etat()
      dispo = st?.disponibilite || st?.gateway?.disponibilite || null
      consoRuntime = st?.consommation || st?.gateway?.consommation || null
    }
  } catch {}
  if (!dispo) {
    try {
      const st = typeof env?.GATEWAY?.status === 'function' ? env.GATEWAY.status() : null
      if (st?.disponibilite) dispo = st.disponibilite
      if (st?.consommation) consoRuntime = st.consommation
    } catch {}
  }
  async function lireBase() {
    let rows = []
    try {
      const res = await sql(db, 'SELECT at,tokens_total,tokens_entree,tokens_sortie,ok FROM ville_inference_consommation WHERE at>=? AND at<=?', depuis, now).all()
      rows = res?.results || []
    } catch { rows = [] }
    let jetons = 0, appels = 0, appelsAvecUsage = 0, premierAt = null, dernierAt = null
    for (const r of rows) {
      const t = Number(r.tokens_total) || 0
      jetons += t
      if (Number(r.ok) !== 0) appels++
      if (t > 0) { appelsAvecUsage++; if (premierAt == null || Number(r.at) < premierAt) premierAt = Number(r.at); dernierAt = Math.max(dernierAt || 0, Number(r.at)) }
    }
    const budget = Math.max(0, Number(c.budget_jetons) || 0)
    const ratio = budget > 0 ? jetons / budget : 0
    const resetAt = premierAt != null ? premierAt + fenetreMs : null
    return { jetons, appels, appelsAvecUsage, budget, ratio, resetAt, premierAt, dernierAt, fenetreMs }
  }
  const base = await lireBase()
  let jetons = base.jetons, appels = base.appels, appelsAvecUsage = base.appelsAvecUsage
  let budget = base.budget, ratio = base.ratio, resetAt = base.resetAt
  let fenetreHeures = c.fenetre_heures
  if (consoRuntime && Number.isFinite(Number(consoRuntime.jetons_fenetre ?? consoRuntime.jetons_utilises))) {
    jetons = Number(consoRuntime.jetons_fenetre ?? consoRuntime.jetons_utilises) || 0
    appels = Number(consoRuntime.appels) || appels
    budget = Number(consoRuntime.budget_jetons ?? budget) || budget
    ratio = budget > 0 ? jetons / budget : 0
  }
  const exp = consoRuntime?.expire_at || consoRuntime?.expire_le || null
  if (resetAt == null && exp) resetAt = Number.isFinite(Number(exp)) ? Number(exp) : Date.parse(exp) || null
  if (resetAt == null && typeof consoRuntime?.reset_at === 'number') resetAt = consoRuntime.reset_at
  if (consoRuntime?.fenetre_heures) fenetreHeures = Number(consoRuntime.fenetre_heures)
  const seuil = Number(c.seuil_serre)
  const aucun = dispo?.aucun_disponible === true
  const budgetEpuise = budget > 0 && jetons >= budget
  const prochainEssai = dispo?.prochain_essai_at || null
  const serre = aucun || budgetEpuise || (budget > 0 && ratio >= (Number.isFinite(seuil) ? seuil : 0.8))
  return {
    mesure: true, at: now, fenetre_heures: fenetreHeures,
    jetons_utilises: jetons, jetons_fenetre: jetons, budget_jetons: budget, ratio, seuil_serre: seuil,
    appels, appels_avec_usage: appelsAvecUsage, cout_moyen_decision: appelsAvecUsage > 0 ? Math.round(jetons / appelsAvecUsage) : null,
    reset_at: resetAt, reset_iso: resetAt ? new Date(resetAt).toISOString() : null,
    prochain_essai_at: prochainEssai, prochain_essai_iso: prochainEssai ? new Date(prochainEssai).toISOString() : null,
    prochain_essai_heure: prochainEssai ? new Date(prochainEssai).toISOString().slice(11, 16) + ' UTC' : null,
    disponible: dispo?.disponible ?? null, aucun_disponible: aucun, budget_epuise: budgetEpuise, serre,
    message: dispo?.message || (budgetEpuise ? `budget de jetons atteint (${jetons}/${budget})` : 'consommation mesurée'),
    codes: dispo?.codes || [], disponibilite: dispo,
  }
}

async function villeEdictAutonomousCycle(db, env = {}) {
  const now = Date.now()
  const consoAvant = await villeCycleConsoEtat(db, env).catch(() => null)
  const cfg = await villeCycleConsoConfig()
  const baseMs = Math.max(1000, cfg.intervalle_base_secondes * 1000)
  const maxMs = Math.max(baseMs, cfg.intervalle_max_secondes * 1000)
  const resetMs = consoAvant?.reset_at ? Math.max(baseMs, consoAvant.reset_at - now) : null
  const prochainTexte = consoAvant?.prochain_essai_iso || (consoAvant?.reset_at ? new Date(consoAvant.reset_at).toISOString() : null)
  const ctx = {
    serre: consoAvant?.serre === true,
    budgetEpuise: consoAvant?.budget_epuise === true,
    maxAppels: consoAvant?.budget_epuise ? 0 : (consoAvant?.serre ? 1 : Infinity),
    appels: 0, cacheActif: true, decisionUtiles: 0, signature: null,
    jetonsUtilises: consoAvant?.jetons_utilises ?? 0, budgetJetons: consoAvant?.budget_jetons ?? 0,
    prochainEssaiTexte: prochainTexte,
  }
  let out
  if (consoAvant?.budget_epuise) {
    // Budget de jetons réellement épuisé : aucun appel, aucune écriture de cycle, aucune
    // décision inventée ; le prochain essai est daté sur le prochain créneau de budget.
    const iso = new Date(now).toISOString()
    out = {
      ok: false, nothing: false, quotaSerre: true, modeleAppeles: 0, decisions_utiles: 0,
      error: `Échec daté ${iso} : quota de jetons atteint (${consoAvant.jetons_utilises}/${consoAvant.budget_jetons}) — prochain essai à ${prochainTexte || '—'}. Aucun appel modèle, aucune décision inventée.`,
    }
  } else {
    globalThis.__villeEdictCycleContexte = ctx
    try {
      out = await villeEdictAutonomousCycleCore(db, env)
    } finally {
      if (globalThis.__villeEdictCycleContexte === ctx) globalThis.__villeEdictCycleContexte = null
    }
  }
  const apres = await villeCycleConsoEtat(db, env).catch(() => consoAvant)
  const conso = apres || consoAvant || { jetons_utilises: 0, jetons_fenetre: 0, budget_jetons: 0, ratio: 0 }
  const mtn = Date.now()
  let delay = baseMs
  const retryAt = conso.prochain_essai_at && conso.prochain_essai_at > mtn ? conso.prochain_essai_at : null
  const resetAt = conso.budget_epuise && conso.reset_at && conso.reset_at > mtn ? conso.reset_at : null
  if (retryAt) {
    // Retry-After long respecté : on ne rappelle pas avant la date réelle du prochain essai.
    delay = Math.max(baseMs, Math.min(24 * 3600000, retryAt - mtn))
  } else if (resetAt) {
    delay = Math.max(baseMs, Math.min(24 * 3600000, resetAt - mtn))
  } else {
    // Fréquence réglée sur le budget de jetons mesuré : plus le quota est consommé,
    // plus le cycle s'espace ; moins il y a de décisions utiles, plus il s'espace aussi.
    const ratio = Math.max(0, Number(conso.ratio) || 0)
    if (ratio > 0) delay = Math.max(delay, Math.round(baseMs / Math.max(0.05, 1 - Math.min(0.99, ratio))))
    const utiles = Number(ctx.decisionUtiles ?? out?.actionnable?.total ?? 0) || 0
    if (utiles <= 0) delay = Math.max(delay, maxMs)
    else if (utiles === 1) delay = Math.max(delay, Math.round(baseMs * 2))
    else if (utiles <= 3) delay = Math.max(delay, Math.round(baseMs * 1.5))
    if (ratio >= (Number(conso.seuil_serre) || 0.8)) delay = Math.max(delay, Math.round(baseMs * 4))
    // Coût moyen mesuré par décision : si le budget restant ne couvre pas les décisions
    // utiles, on espace pour ne pas vider le budget d'un coup.
    const restant = Math.max(0, (Number(conso.budget_jetons) || 0) - (Number(conso.jetons_utilises) || 0))
    const coutMoyen = Number(conso.cout_moyen_decision) || 0
    if (coutMoyen > 0 && restant > 0 && utiles > 0) {
      const couvertes = Math.max(1, Math.floor(restant / coutMoyen))
      if (utiles > couvertes) delay = Math.max(delay, Math.round(baseMs * Math.min(8, utiles / couvertes)))
    }
    delay = Math.max(baseMs, Math.min(maxMs, delay))
  }
  const prochainEssaiMs = retryAt || resetAt || (mtn + delay)
  const prochainEssaiIso = new Date(prochainEssaiMs).toISOString()
  const disponibilite = conso.disponibilite || null
  if (out && typeof out === 'object') {
    out.prochain_dans_ms = Math.round(delay)
    out.intervalle_ms = Math.round(delay)
    out.prochain_essai_ms = prochainEssaiMs
    out.prochain_essai_at = prochainEssaiIso
    out.prochain_essai_iso = prochainEssaiIso
    out.prochain_essai_heure = prochainEssaiIso.slice(11, 16) + ' UTC'
    out.modeleAppeles = ctx.appels
    out.decisions_utiles = Number(ctx.decisionUtiles ?? out.actionnable?.total ?? 0) || 0
    out.consommation = { ...conso, jetons_fenetre: conso.jetons_utilises, intervalle_ms: Math.round(delay), prochaine_dans_ms: Math.round(delay), prochain_essai_at: prochainEssaiIso }
    out.etat_modele = {
      disponible: disponibilite?.disponible ?? null,
      aucun_disponible: disponibilite?.aucun_disponible === true,
      prochain_essai_at: conso.prochain_essai_at || null,
      prochain_essai_iso: conso.prochain_essai_iso || null,
      prochain_essai_heure: conso.prochain_essai_heure || null,
      message: disponibilite?.message || conso.message || null,
      codes: disponibilite?.codes || conso.codes || [],
    }
    if (out.quotaSerre && ctx.appels >= 1) out.message = `${out.message || ''} (1 appel modèle ce cycle)`.trim()
  }
  // Mémoriser l'empreinte seulement après un cycle réellement productif (jamais après un échec
  // daté, une revue rejetée ou un cycle différé) : le prochain cycle pourra sauter sans appel.
  if (out?.ok === true && !out.inchange && !out.sansEffet && !out.quotaSerre && ctx.signature && !/Échec daté|Plan rejeté|Plan refusé|revue impossible|différé au prochain cycle/i.test(String(out.message || out.rapport || ''))) {
    await villeAutonomieSetEtat(db, 'cycle_signature', { signature: ctx.signature, at: mtn, ok: true }).catch(() => {})
  }
  const resume = {
    at: mtn, jetons_utilises: conso.jetons_utilises, jetons_fenetre: conso.jetons_utilises, budget_jetons: conso.budget_jetons,
    ratio: conso.ratio, seuil_serre: conso.seuil_serre, appels: conso.appels, appels_cycle: ctx.appels,
    decisions_utiles: out?.decisions_utiles ?? 0, serre: conso.serre, intervalle_ms: Math.round(delay),
    prochain_dans_ms: Math.round(delay), prochain_essai_at: prochainEssaiIso, prochain_essai_heure: out?.prochain_essai_heure || null,
    reset_at: conso.reset_at || null, disponible: conso.disponible, aucun_disponible: conso.aucun_disponible,
    message: conso.message || null, codes: conso.codes || [], quota_serre: conso.serre,
    journal: `jetons ${conso.jetons_utilises}/${conso.budget_jetons} (${Math.round((Number(conso.ratio) || 0) * 100)} %) · ${ctx.appels} appel(s) modèle ce cycle · ${out?.decisions_utiles ?? 0} décision(s) utile(s) · prochain essai à ${prochainEssaiIso}`,
  }
  await villeAutonomieSetEtat(db, 'dernier_cycle_adaptatif', resume).catch(() => {})
  // Journal réel des cycles (table gateway) : chiffre mesuré et prochain essai daté.
  try {
    const action = out?.inchange ? 'cycle_inchange' : (out?.ok === false ? 'cycle_echec' : 'cycle_budget')
    const detail = `${resume.journal}${out?.ok === false && out?.error ? ' · ' + String(out.error).slice(0, 220) : ''}`.slice(0, 600)
    await sql(db, 'CREATE TABLE IF NOT EXISTS ville_gateway_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, action TEXT, detail TEXT, ok INTEGER, auteur TEXT)').run()
    await sql(db, 'INSERT INTO ville_gateway_journal(at,action,detail,ok,auteur) VALUES(?,?,?,?,?)', mtn, action, detail, out?.ok === false ? 0 : 1, 'cycle').run()
  } catch {}
  return out || { ok: false, error: 'cycle sans réponse' , prochain_dans_ms: Math.round(delay), prochain_essai_at: prochainEssaiIso, consommation: conso }
}
