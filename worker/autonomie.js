// Idle City · Autonomie — RH par les agents, boucle réelle et décisions lisibles.
// Chaque décision est datée, motivée et rangée dans ville_autonomie_decisions avec la
// donnée réelle qui l'a déclenchée. Aucune table de correspondance bureau ↔ rôle :
// les besoins viennent des files, zones, missions, tâches bloquées et budgets réels.

const AUTONOMIE_ACTION_LABELS = {
  choisir_zone: 'Zone choisie', deleguer: 'Délégation au bureau', creer_mission: 'Mission créée',
  ouvrir_projet: 'Projet ouvert', mesurer: 'Mesure livrée', noter: 'Notation',
  promouvoir: 'Promotion', sanctionner: 'Sanction', affecter: 'Affectation',
  muter: 'Mutation', recruter: 'Recrutement', commander_robot: 'Robot commandé',
  creer_sous_agent: 'Sous-agent créé', relancer: 'Tâche relancée', redistribuer: 'Tâche redistribuée',
  escalader_jules: 'Escalade à Jules', constater: 'Constat de couverture', constater_besoin: 'Besoin mesuré', clore_bloquee: 'Blocage clos sans attente', auditer: 'Audit de nuit', approuver: 'Approbation du plan', approuver_tache: 'Tâche planifiée approuvée sans humain', refuser_approbation: 'Approbation refusée sans humain', distribuer: 'Distribution du plan',
  boucle_arretee: 'Boucle arrêtée sans effet', executer_tache: 'Tâche du cahier exécutée', plafond_bloque: 'Plafond de budget atteint', echec_tache: 'Tâche du cahier en échec',
  bascule_fournisseur: 'Bascule de fournisseur', retour_fournisseur: 'Retour de fournisseur',
  repos_fournisseur: 'Fournisseur en repos (prochain essai daté)', prochain_essai_fournisseur: 'Prochain essai fournisseur daté',
  cycle_differe: 'Cycle différé (quota serré)', cycle_inchange: 'Ville inchangée (aucun appel)',
}

const AUTONOMIE_CATEGORIE_LABELS = {
  rh: 'RH', delegation: 'Délégation', evolution: 'Évolution', mesure: 'Mesure', notation: 'Notation', escalade: 'Escalade', cahier: 'Cahier des charges',
}


function autonomieJsonSafe(value, max = 4000) {
  try {
    if (value === undefined || value === null) return null
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return String(text).slice(0, max)
  } catch { return null }
}
function autonomieParse(value, fallback = null) {
  try { return value ? JSON.parse(value) : fallback } catch { return fallback }
}
function autonomieFinite(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
function autonomieOfficeLabel(bureau) {
  const org = villeOrg()
  return org.bureaux.find(b => b.id === bureau)?.label || bureau || null
}
function autonomieEffectiveOffice(ch) {
  const org = villeOrg()
  const office = ch?.hr?.office
  return office && org.bureaux.some(b => b.id === office) ? office : (ch?.office || null)
}

async function autonomieFirst(db, query, ...params) {
  try { return await sql(db, query, ...params).first() } catch { return null }
}
async function autonomieRun(db, query, ...params) {
  try { return await sql(db, query, ...params).run() } catch { return null }
}
async function villeAutonomieSetEtat(db, cle, valeur) {
  const at = Date.now()
  await sql(db, `INSERT INTO ville_autonomie_etat(cle,valeur,maj) VALUES(?,?,?)
    ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj`, cle, autonomieJsonSafe(valeur), at).run()
}
async function villeAutonomieGetEtat(db, cle, fallback = null) {
  const row = await autonomieFirst(db, 'SELECT valeur FROM ville_autonomie_etat WHERE cle=?', cle)
  return row ? autonomieParse(row.valeur, fallback) : fallback
}
async function villeAutonomieCycleStart(db, { declencheur = 'cycle autonome', acteur = 'taizi' } = {}) {
  const at = Date.now()
  const ins = await sql(db, 'INSERT INTO ville_autonomie_cycles(at,declencheur,acteur,statut) VALUES(?,?,?,?)',
    at, String(declencheur).slice(0, 200), acteur, 'en_cours').run()
  const id = ins.meta.last_row_id
  await villeAutonomieSetEtat(db, 'derniere_boucle', { id, at, acteur, declencheur: String(declencheur).slice(0, 200) })
  return id
}
async function villeAutonomieCycleEnd(db, id, patch = {}) {
  if (!id) return
  const fin = Number.isFinite(patch.fin) ? patch.fin : Date.now()
  const start = await autonomieFirst(db, 'SELECT at FROM ville_autonomie_cycles WHERE id=?', id)
  const duree = start?.at ? Math.max(0, fin - start.at) : null
  await autonomieRun(db, `UPDATE ville_autonomie_cycles SET fin=?,duree_ms=?,tache=?,statut=?,resume=?,donnees=? WHERE id=?`,
    fin, duree, patch.tache ?? null, patch.statut || 'termine', autonomieJsonSafe(patch.resume || '', 2000),
    autonomieJsonSafe(patch.donnees || null), id)
}

function villeAutonomieIso(t) {
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : null
}

// ── Compteurs de passes : utiles ou sans effet, persistés en base ──
// Une passe sans effet n'écrit ni décision de remplissage, ni notation, ni message :
// seuls ces compteurs et l'éventuelle décision datée d'arrêt sont mis à jour.
async function villeAutonomieCompteurs(db) {
  const out = { passesUtiles: 0, passesSansEffet: 0, serieSansEffet: 0 }
  try {
    const rows = (await sql(db, 'SELECT cle,valeur FROM ville_autonomie_compteurs').all()).results || []
    for (const r of rows) if (Object.hasOwn(out, r.cle)) out[r.cle] = Number(r.valeur) || 0
  } catch {}
  return out
}
async function villeAutonomieCompteurSet(db, cle, valeur) {
  await autonomieRun(db, `INSERT INTO ville_autonomie_compteurs(cle,valeur,maj) VALUES(?,?,?)
    ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj`, cle, Number(valeur) || 0, Date.now())
}
async function villeAutonomieSeuilSansEffet(db) {
  try {
    const rules = await villeEdictRules(db)
    const n = Number(rules.passesSansEffetMax)
    if (Number.isFinite(n) && n > 0) return Math.floor(n)
  } catch {}
  return null
}
async function villeAutonomieDelaiReprise(db) {
  try {
    const rules = await villeEdictRules(db)
    const n = Number(rules.repriseDelaiMs)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  } catch {}
  return null
}
async function villeAutonomiePasseUtile(db, { now = Date.now() } = {}) {
  const c = await villeAutonomieCompteurs(db)
  const apres = { passesUtiles: c.passesUtiles + 1, passesSansEffet: c.passesSansEffet, serieSansEffet: 0 }
  await villeAutonomieCompteurSet(db, 'passesUtiles', apres.passesUtiles)
  await villeAutonomieCompteurSet(db, 'serieSansEffet', 0)
  const arret = await villeAutonomieGetEtat(db, 'boucle_arret', null)
  if (arret && arret.active) await villeAutonomieSetEtat(db, 'boucle_arret', { ...arret, active: false, levee_at: now, levee_iso: villeAutonomieIso(now) })
  return apres
}
async function villeAutonomiePasseSansEffet(db, { now = Date.now(), declencheur = null, motif = '' } = {}) {
  const seuil = await villeAutonomieSeuilSansEffet(db)
  const c = await villeAutonomieCompteurs(db)
  const apres = { passesUtiles: c.passesUtiles, passesSansEffet: c.passesSansEffet + 1, serieSansEffet: c.serieSansEffet + 1 }
  await villeAutonomieCompteurSet(db, 'passesSansEffet', apres.passesSansEffet)
  await villeAutonomieCompteurSet(db, 'serieSansEffet', apres.serieSansEffet)
  let arret = null
  if (seuil != null && apres.serieSansEffet >= seuil) {
    const iso = villeAutonomieIso(now)
    const texte = `Boucle arrêtée le ${iso} après ${apres.serieSansEffet} passes sans effet consécutives (${apres.passesSansEffet} sans effet au total, ${apres.passesUtiles} passe(s) utile(s), seuil ${seuil}) : aucun besoin réel actionnable — ${String(motif || 'zones en attente, tâches ouvertes et sources vérifiées').slice(0, 500)}. Aucune notation ni décision de remplissage n’a été écrite.`
    const dec = await villeAutonomieLog(db, {
      cycle: null, at: now, acteur: 'taizi', categorie: 'evolution', action: 'boucle_arretee',
      cible: 'boucle', cible_label: 'Boucle autonome', motif: texte, statut: 'appliquee',
      declencheur: { ...(declencheur || {}), serieSansEffet: apres.serieSansEffet, passesSansEffet: apres.passesSansEffet, passesUtiles: apres.passesUtiles, seuil },
      avant: { ...c, arret: false }, apres: { ...apres, arret: true },
      effet: { arret: true, serieSansEffet: apres.serieSansEffet, passesSansEffet: apres.passesSansEffet, passesUtiles: apres.passesUtiles, seuil },
    })
    arret = { active: true, at: now, at_iso: iso, motif: texte, decision: dec.id, seuil, passesSansEffet: apres.passesSansEffet, passesUtiles: apres.passesUtiles, serieSansEffet: apres.serieSansEffet }
    await villeAutonomieSetEtat(db, 'boucle_arret', arret)
  }
  return { compteurs: apres, seuil, arret }
}

// Ce que le cycle peut réellement traiter : zones sans mesure, tâches d'agent ouvertes,
// tâches Édict sans suite, blocages actionnables et affectations RH possibles. Une source
// non intégrée seule n'est pas actionnable : elle est signalée dans le motif d'arrêt.
async function villeAutonomieActionnables(db, { plan = null, needs = null, now = Date.now(), running = null } = {}) {
  const out = {
    zonesEnAttente: plan?.pending?.length || 0,
    tachesAgentsOuvertes: needs?.tachesOuvertes?.length || 0,
    sourcesNonIntegrees: needs?.sourcesNonIntegrees?.length || 0,
    tachesAReprendre: 0, tachesBloquees: 0, rhAffectationsPossibles: 0,
    tachesBacklogOuvertes: 0, tachesBacklogExecutables: 0, tachesBacklogNonExecutables: 0, tachesBacklogBloquees: 0,
    tachesHierarchieOuvertes: needs?.tachesHierarchieOuvertes || 0,
    profilsInutilises: 0, missionsSansAgent: 0, total: 0,
  }
  try {
    const backlog = await villeBacklogStats(db)
    out.tachesBacklogOuvertes = backlog.tachesOuvertes
    out.tachesBacklogExecutables = backlog.tachesExecutablesOuvertes
    out.tachesBacklogNonExecutables = backlog.tachesNonExecutables || 0
    out.tachesBacklogBloquees = backlog.tachesBloquees || 0
  } catch {}
  const runSet = running || globalThis.__villeEdictEnCours || new Set()
  const rules = await villeEdictRules(db).catch(() => ({}))
  const maxRetries = Math.max(1, Number(rules.maxReplanifications) || 0)
  const delaiReprise = (await villeAutonomieDelaiReprise(db)) ?? 0
  try {
    const stale = (await sql(db, "SELECT id,maj FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','attribuee','decoupee','en_cours') AND maj < ? ORDER BY id", now - delaiReprise).all()).results || []
    for (const t of stale) {
      if (runSet.has(villeEdictCle(db, t.id))) continue
      if (await villeAutonomieGetEtat(db, `reprise:${t.id}:${t.maj}`)) continue
      out.tachesAReprendre++
    }
  } catch {}
  try {
    const blocked = (await sql(db, "SELECT id FROM ville_edict_taches WHERE etat='bloquee' ORDER BY id").all()).results || []
    for (const t of blocked) {
      if (await autonomieFirst(db, "SELECT id FROM ville_autonomie_decisions WHERE ref_tache=? AND action='clore_bloquee' LIMIT 1", t.id)) continue
      const attemptsRow = await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE ref_tache=? AND action IN ('relancer','redistribuer')", t.id)
      const attempts = Number(attemptsRow?.n || 0)
      out.tachesBloquees++
      if (attempts >= maxRetries) continue
    }
  } catch {}
  try {
    const agentsBlocked = (await sql(db, "SELECT id,maj FROM ville_taches_agents WHERE etat='bloquee' ORDER BY id").all()).results || []
    for (const row of agentsBlocked) {
      if (await villeAutonomieGetEtat(db, `cloture_agent:${row.id}:${row.maj || 0}`)) continue
      out.tachesBloquees++
    }
  } catch {}
  if (!out.zonesEnAttente && !out.tachesAgentsOuvertes && !out.tachesAReprendre && !out.tachesBloquees && !out.tachesBacklogExecutables) {
    try {
      const besoins = await villeAutonomieBesoins(db, { plan })
      out.profilsInutilises = besoins.profilsInutilises.length
      out.missionsSansAgent = besoins.missionsSansAgent.length
      out.rhAffectationsPossibles = out.profilsInutilises > 0 && out.missionsSansAgent > 0 ? Math.min(out.profilsInutilises, out.missionsSansAgent) : 0
    } catch {}
  }
  // Une tâche du cahier bloquée au plafond reste un travail réel en attente : elle compte
  // dans le total pour que la boucle ne s'arrête jamais sur un 0 exécutable.
  out.total = out.zonesEnAttente + out.tachesAgentsOuvertes + out.tachesAReprendre + out.tachesBloquees + out.rhAffectationsPossibles + out.tachesBacklogExecutables + out.tachesBacklogBloquees
  return out
}

async function villeAutonomieLog(db, d = {}) {
  const at = Number.isFinite(d.at) ? d.at : Date.now()
  const acteur = String(d.acteur || 'taizi')
  let acteurNom = d.acteur_nom || null
  let acteurCh = null
  if (!acteurNom || !d.bureau) {
    acteurCh = await getPersonnage(db, acteur).catch(() => null)
    if (!acteurNom) acteurNom = acteurCh?.name || acteur
  }
  // Le bureau d'une décision est celui du bureau réel de son acteur quand il n'est pas fourni.
  const bureau = d.bureau || autonomieEffectiveOffice(acteurCh) || null
  // Toute décision porte son effet réel : ce que l'écriture en base vient de changer.
  const effet = d.effet !== undefined ? d.effet
    : d.apres !== undefined ? d.apres
      : { action: String(d.action || 'action'), cible: d.cible != null ? String(d.cible) : null, statut: d.statut || 'appliquee' }
  const ins = await sql(db, `INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,bureau,action,cible,cible_label,motif,declencheur,avant,apres,effet,ref_tache,ref_mission,ref_projet,ref_zone,ref_livraison,statut,maj)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    d.cycle ?? null, at, acteur, acteurNom, d.categorie || null, bureau, String(d.action || 'action'),
    d.cible != null ? String(d.cible).slice(0, 200) : null, d.cible_label != null ? String(d.cible_label).slice(0, 240) : null,
    String(d.motif || '—').slice(0, 800), autonomieJsonSafe(d.declencheur), autonomieJsonSafe(d.avant), autonomieJsonSafe(d.apres),
    autonomieJsonSafe(effet),
    d.ref_tache != null ? Number(d.ref_tache) : null, d.ref_mission || null, d.ref_projet || null,
    d.ref_zone || null, d.ref_livraison || null, d.statut || 'appliquee', at).run()
  const id = ins.meta.last_row_id
  if (id % 100 === 0) {
    await autonomieRun(db, `DELETE FROM ville_autonomie_decisions WHERE id NOT IN (SELECT id FROM ville_autonomie_decisions ORDER BY id DESC LIMIT 4000)`)
  }
  return { id, at, at_iso: villeAutonomieIso(at), acteur, acteur_nom: acteurNom, categorie: d.categorie || null, bureau, action: d.action, cible: d.cible != null ? String(d.cible) : null, cible_label: d.cible_label || null, motif: String(d.motif || '—'), declencheur: d.declencheur ?? null, avant: d.avant ?? null, apres: d.apres ?? null, effet, ref_tache: d.ref_tache ?? null, ref_mission: d.ref_mission ?? null, ref_projet: d.ref_projet ?? null, ref_zone: d.ref_zone ?? null, ref_livraison: d.ref_livraison ?? null, statut: d.statut || 'appliquee' }
}

// ── Besoins réels : files, zones non couvertes, missions sans agent, tâches bloquées, budgets ──
async function villeAutonomieBesoins(db, ctx = {}) {
  const org = villeOrg()
  const rules = await villeEdictRules(db)
  const roles = await villeEdictRoles(db).catch(() => [])
  const allChars = await getPersonnages(db)
  // Seuls les agents actifs de l'équipe portent des besoins, des profils et des affectations.
  const chars = allChars.filter(c => estAgentActif(c))
  const roleOffice = new Map(roles.map(r => [r.id, r.office]))
  const now = Date.now()
  const plan = ctx.plan || await villeEdictPlanMissing(db).catch(() => ({ pending: [], zones: 0, countries: [], themes: [], source: {} }))
  const pending = Array.isArray(plan.pending) ? plan.pending : []
  const budgetUnitaire = autonomieFinite(rules.budgetParBureau) ?? 0
  const capAgents = autonomieFinite(rules.plafondAgents) ?? 0
  const capRobots = autonomieFinite(rules.plafondRobots) ?? 0
  const coutAgent = autonomieFinite(rules.coutAgent) ?? 0
  const coutSousAgent = autonomieFinite(rules.coutSousAgent) ?? 0
  const coutRobot = autonomieFinite(rules.coutRobot) ?? 0

  const bureaux = new Map()
  for (const b of org.bureaux) {
    bureaux.set(b.id, {
      id: b.id, label: b.label, building: b.building, room: b.room, mission: b.mission,
      budget: budgetUnitaire, depense: 0, budgetRestant: budgetUnitaire,
      mesuresEnAttente: 0, zonesNonCouvertes: 0, themesEnAttente: 0, missionsSansAgent: 0,
      tachesBloquees: 0, fileEnAttente: 0, profilsInutilises: 0, agents: 0, chefs: 0,
      _zones: new Set(), _themes: new Set(), _missions: [], _taches: [], _profils: [],
      mesuresParRole: {},
    })
  }
  const officeOf = id => (bureaux.has(id) ? id : (bureaux.has(roleOffice.get(id)) ? roleOffice.get(id) : null))
  for (const entry of pending) {
    for (const m of entry.missing || []) {
      const office = officeOf(m.office) || officeOf(m.role) || 'source'
      const b = bureaux.get(office)
      if (!b) continue
      b.mesuresEnAttente++
      if (m.theme) b._themes.add(m.theme)
      b._zones.add(entry.key || entry.zone?.code || entry.zone?.label || '?')
      const role = m.role || m.office || '—'
      b.mesuresParRole[role] = (b.mesuresParRole[role] || 0) + 1
    }
  }

  // Dépenses réelles par bureau et effectif réel.
  const spentRows = (await sql(db, 'SELECT bureau,COALESCE(SUM(cout),0) c FROM ville_depenses GROUP BY bureau').all()).results
  for (const r of spentRows) {
    const b = bureaux.get(r.bureau)
    if (!b) continue
    b.depense = Number(r.c) || 0
    b.budgetRestant = Math.max(0, budgetUnitaire - b.depense)
  }
  for (const ch of chars) {
    const office = autonomieEffectiveOffice(ch)
    const b = bureaux.get(office)
    if (!b) continue
    b.agents++
    if (ch.chef) b.chefs++
  }

  // Missions réelles sans agent : ni sous-tâche portée par un agent, ni affectation active.
  let missionsSansAgent = []
  try {
    const rows = (await sql(db, `SELECT m.id,m.label,m.bureau,m.projet,m.statut,m.zone FROM ville_hierarchie_missions m
      WHERE m.statut IN ('planifiee','en_cours','bloquee')
        AND NOT EXISTS (SELECT 1 FROM ville_hierarchie_taches t WHERE t.mission=m.id AND t.agent IS NOT NULL AND t.agent!='')
        AND NOT EXISTS (SELECT 1 FROM ville_autonomie_affectations a WHERE a.mission=m.id AND a.statut='active')
      ORDER BY CASE m.statut WHEN 'bloquee' THEN 0 WHEN 'en_cours' THEN 1 ELSE 2 END, m.id`).all()).results
    missionsSansAgent = rows.map(r => ({ id: r.id, label: r.label, bureau: r.bureau, projet: r.projet, statut: r.statut, zone: autonomieParse(r.zone, null) }))
  } catch {}
  for (const m of missionsSansAgent) {
    const b = bureaux.get(m.bureau)
    if (!b) continue
    b.missionsSansAgent++
    if (b._missions.length < 20) b._missions.push(m)
  }

  // Tâches Édict bloquées et file réelle de la hiérarchie, rattachées au bureau concerné.
  const parse = (v, f) => autonomieParse(v, f)
  const blockedRows = (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan,resultats,rapport FROM ville_edict_taches WHERE etat='bloquee' ORDER BY maj ASC, id ASC").all()).results
  const hierFile = typeof villeHierarchyFileOuverte === 'function'
    ? await villeHierarchyFileOuverte(db).catch(() => null)
    : null
  const openRows = hierFile?.taches?.length ? hierFile.taches : (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan,agent,bureau,source FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','attribuee','decoupee','en_cours') ORDER BY maj ASC, id ASC").all()).results
  const officeForTask = (row) => {
    if (row.bureau && bureaux.has(row.bureau)) return row.bureau
    const viaAgent = row.agent ? officeOf(row.agent) : null
    if (viaAgent) return viaAgent
    const planItems = parse(row.plan, [])
    const resultats = parse(row.resultats, [])
    const failed = Array.isArray(resultats) ? resultats.filter(r => r && r.ok === false) : []
    for (const r of failed) { const o = officeOf(r.role); if (o) return o }
    const items = Array.isArray(planItems) ? planItems : []
    for (const it of items) { if (it?.bureau && bureaux.has(it.bureau)) return it.bureau; const o = officeOf(it?.role); if (o) return o }
    return null
  }
  const tachesBloquees = blockedRows.map(row => {
    const bureau = officeForTask(row)
    const items = parse(row.plan, [])
    const resultats = parse(row.resultats, [])
    const failed = Array.isArray(resultats) ? resultats.filter(r => r && r.ok === false) : []
    const t = {
      id: row.id, titre: row.titre || '', ordre: row.ordre || '', bureau,
      maj: Number(row.maj) || null, cree: Number(row.cree) || null, rapport: row.rapport || '',
      plan: Array.isArray(items) ? items : [], resultats: Array.isArray(resultats) ? resultats : [],
      rolesEchoues: failed.map(r => r.role).filter(Boolean),
      raison: failed.map(r => r.texte).filter(Boolean).join(' ; ').slice(0, 300) || String(row.rapport || '').slice(0, 300) || 'aucune trace de résultat',
    }
    if (bureau && bureaux.has(bureau)) { bureaux.get(bureau).tachesBloquees++; bureaux.get(bureau)._taches.push(t) }
    return t
  })
  const fileEnAttente = openRows.map(row => {
    const bureau = officeForTask(row)
    if (bureau && bureaux.has(bureau)) bureaux.get(bureau).fileEnAttente++
    return {
      id: row.id, titre: row.titre || row.label || '', etat: row.etat,
      agent: row.agent || null, bureau, source: row.source || null,
      executable: row.executable === true, maj: Number(row.maj) || null,
    }
  })
  const approvals = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_approbations WHERE status='pending'"))?.n || 0)
  const approvalsSensibles = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_approbations_sensibles WHERE statut='en_attente'"))?.n || 0)
  const scheduled = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_taches WHERE status IN ('pending','active')"))?.n || 0)

  // Profils inutilisés : personnages hors rôles Édict, sans affectation active, sans travail
  // hors cycle autonome. Le travail de cycle (exécutions et livraisons marquées cycle) ne
  // rend pas un profil « utilisé » : il tourne pour tous les agents, à chaque cycle.
  const execRows = (await sql(db, "SELECT personnage,COUNT(*) n,MAX(at) lastAt FROM ville_executions WHERE kind NOT IN ('autonome','cycle') GROUP BY personnage").all().results || [])
  const deliveryRows = (await sql(db, "SELECT agent,COUNT(*) n,MAX(at) lastAt FROM ville_livraisons WHERE COALESCE(json_extract(source,'$.cycle'),0)!=1 GROUP BY agent").all().results || [])
  const execByAgent = new Map(execRows.map(r => [r.personnage, { n: Number(r.n) || 0, lastAt: Number(r.lastAt) || 0 }]))
  const deliveryByAgent = new Map(deliveryRows.map(r => [r.agent, { n: Number(r.n) || 0, lastAt: Number(r.lastAt) || 0 }]))
  const activeAffectRows = (await sql(db, "SELECT agent,mission FROM ville_autonomie_affectations WHERE statut='active'").all().results || [])
  const activeAffect = new Map(activeAffectRows.map(r => [r.agent, r.mission]))
  const profilsInutilises = []
  for (const ch of chars) {
    if (ch.chef || ch.pack === 'edict' || ch.kind === 'robot') continue
    if (!estAgentActif(ch)) continue
    const ex = execByAgent.get(ch.id)
    const del = deliveryByAgent.get(ch.id)
    const lastAt = Math.max(ex?.lastAt || 0, del?.lastAt || 0)
    if (activeAffect.has(ch.id)) continue
    // Un profil est inutilisé quand il n'a encore produit ni exécution ni livraison :
    // aucune durée ni seuil arbitraire, uniquement le travail réellement constaté.
    if ((ex?.n || 0) > 0 || (del?.n || 0) > 0) continue
    const bureau = autonomieEffectiveOffice(ch)
    const p = { id: ch.id, name: ch.name || ch.id, role: ch.role || '', bureau, executions: ex?.n || 0, livraisons: del?.n || 0, lastAt: lastAt || null, connecteurs: Array.isArray(ch.connectors) ? ch.connectors : [], outils: Array.isArray(ch.tools) ? ch.tools : [] }
    profilsInutilises.push(p)
    const b = bureaux.get(bureau)
    if (b) { b.profilsInutilises++; b._profils.push(p) }
  }

  const list = [...bureaux.values()].map(b => {
    const besoins = {
      tachesBloquees: b.tachesBloquees, fileEnAttente: b.fileEnAttente, missionsSansAgent: b.missionsSansAgent,
      mesuresEnAttente: b.mesuresEnAttente, zonesNonCouvertes: b._zones.size, themesEnAttente: b._themes.size,
      profilsInutilises: b.profilsInutilises, budgetRestant: b.budgetRestant,
    }
    return {
      ...b, zonesNonCouvertes: b._zones.size, themesEnAttente: b._themes.size,
      besoins: { ...besoins, total: b.tachesBloquees + b.fileEnAttente + b.missionsSansAgent + b.mesuresEnAttente },
      score: b.tachesBloquees + b.fileEnAttente + b.missionsSansAgent + b.mesuresEnAttente,
      _zones: undefined, _themes: undefined,
    }
  })
  const robotsCount = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'"))?.n || 0)
  const pendingMeasures = pending.reduce((n, e) => n + (e.missing?.length || 0), 0)
  return {
    at: now, org, rules, capAgents, capRobots, coutAgent, coutSousAgent, coutRobot,
    agentsCount: chars.length, robotsCount, agents: chars, profilsInutilises,
    missionsSansAgent, tachesBloquees, fileEnAttente, approvalsEnAttente: approvals + approvalsSensibles, approbationsTachesEnAttente: approvals, approbationsSensiblesEnAttente: approvalsSensibles, tachesPlanifiees: scheduled,
    tachesHierarchieTotal: hierFile?.total || openRows.length,
    tachesHierarchieOuvertes: hierFile ? (Number(hierFile.ouvertes) || 0) : openRows.filter(r => r.etat === 'ouverte').length,
    tachesHierarchiePlanifiees: hierFile ? ((Number(hierFile.planifiees) || 0) + (Number(hierFile.sousTachesPlanifiees) || 0)) : openRows.filter(r => r.etat === 'planifiee').length,
    tachesHierarchieParBureau: hierFile?.parBureau || {}, sousTachesHierarchiePlanifiees: hierFile?.sousTachesPlanifiees || 0,
    pendingZones: pending.length, pendingMeasures, pendingCountries: plan.countries?.length ?? null,
    pendingThemes: plan.themes?.length ?? null, source: plan.source || null,
    bureaux: list, bureauxById: Object.fromEntries(list.map(b => [b.id, { ...b, _missions: undefined, _taches: undefined, _profils: undefined }])),
    _raw: { bureaux: Object.fromEntries([...bureaux.entries()]), pending },
  }
}

// ── État RH persistant d'un agent, rangé dans son personnage ──
function villeRhEtatLire(ch) {
  const raw = ch?.hr && typeof ch.hr === 'object' ? ch.hr : {}
  return {
    grade: Number.isFinite(Number(raw.grade)) && Number(raw.grade) > 0 ? Number(raw.grade) : 1,
    xp: Number.isFinite(Number(raw.xp)) ? Number(raw.xp) : 0,
    note: Number.isFinite(Number(raw.note)) && raw.note !== null ? Number(raw.note) : null,
    evaluations: Number.isFinite(Number(raw.evaluations)) ? Number(raw.evaluations) : 0,
    sanctions: Array.isArray(raw.sanctions) ? raw.sanctions.slice(-20) : [],
    mouvements: Array.isArray(raw.mouvements) ? raw.mouvements.slice(-40) : [],
    affectation: raw.affectation && typeof raw.affectation === 'object' ? raw.affectation : null,
    office: raw.office || null,
    lastEvalExecId: Number(raw.lastEvalExecId) || 0,
    lastEvalAt: Number(raw.lastEvalAt) || 0,
    lastPromotionAt: Number(raw.lastPromotionAt) || 0,
    xpApresPromotion: Number.isFinite(Number(raw.xpApresPromotion)) ? Number(raw.xpApresPromotion) : null,
    lastSanctionExecId: Number(raw.lastSanctionExecId) || 0,
    lastSanctionAt: Number(raw.lastSanctionAt) || 0,
    sanctionsAppliquees: Array.isArray(raw.sanctionsAppliquees) ? raw.sanctionsAppliquees.slice(-50) : [],
  }
}
// Une sanction est identifiée par sa faute réelle (outils ou types d'exécution en échec)
// et par son auteur : la même faute contre le même agent par le même auteur n'est appliquée
// et journalisée qu'une seule fois.
function villeRhSanctionNormFaute(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',')
  return [...new Set(raw.map(x => String(x ?? '').trim()).filter(Boolean))].sort().join(',')
}
function villeRhSanctionOutils(echecs) {
  return [...new Set((Array.isArray(echecs) ? echecs : []).map(e => String(e?.tool || e?.kind || 'inconnu')).filter(Boolean))]
}
function villeRhSanctionFauteMotif(motif) {
  const m = /\(([^()]*)\)\s*\.?\s*$/.exec(String(motif || ''))
  return villeRhSanctionNormFaute(m ? m[1] : '')
}
function villeRhSanctionFauteDecision(decl, motif) {
  if (decl && typeof decl === 'object') {
    if (decl.faute) return villeRhSanctionNormFaute(decl.faute)
    const dernieres = Array.isArray(decl.dernieres) ? decl.dernieres.filter(x => x && x.ok === false) : []
    if (dernieres.length) return villeRhSanctionNormFaute(villeRhSanctionOutils(dernieres.map(x => ({ tool: x.outil ?? x.tool, kind: x.kind }))))
  }
  return villeRhSanctionFauteMotif(motif)
}
async function villeRhSanctionDejaAppliquee(db, ch, hr, { faute, auteur = 'libu_hr' } = {}) {
  const cle = villeRhSanctionNormFaute(faute)
  if (!cle) return false
  const par = String(auteur || 'libu_hr')
  const memeAuteur = s => String(s?.par || 'libu_hr') === par
  for (const s of (Array.isArray(hr?.sanctions) ? hr.sanctions : [])) {
    if (!s || !memeAuteur(s)) continue
    if (villeRhSanctionNormFaute(s.faute) === cle || (!s.faute && villeRhSanctionFauteMotif(s.motif) === cle)) return true
  }
  for (const s of (Array.isArray(hr?.sanctionsAppliquees) ? hr.sanctionsAppliquees : [])) {
    if (s && memeAuteur(s) && villeRhSanctionNormFaute(s.faute) === cle) return true
  }
  try {
    const rows = (await sql(db, "SELECT declencheur,motif FROM ville_autonomie_decisions WHERE action='sanctionner' AND cible=? AND acteur=? AND statut='appliquee' ORDER BY id DESC LIMIT 200", ch.id, par).all()).results || []
    for (const r of rows) {
      if (villeRhSanctionFauteDecision(autonomieParse(r.declencheur, null), r.motif) === cle) return true
    }
  } catch {}
  return false
}
async function villeRhSanctionsAppliqueesListe(db, chars = null) {
  const list = chars || await getPersonnages(db).catch(() => [])
  const out = []
  const seen = new Set()
  const add = ({ agent, nom, faute, par = 'libu_hr', at = null }) => {
    const f = villeRhSanctionNormFaute(faute)
    if (!agent || !f) return
    const key = `${agent}|${f}|${par}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ agent, nom: nom || agent, faute: f, par, at })
  }
  for (const c of list) {
    if (!c || c.id === 'libu_hr' || c.kind === 'robot') continue
    const hr = villeRhEtatLire(c)
    for (const s of hr.sanctions) add({ agent: c.id, nom: c.name || c.id, faute: s.faute || villeRhSanctionFauteMotif(s.motif), par: s.par, at: s.at || null })
    for (const s of hr.sanctionsAppliquees) add({ agent: c.id, nom: c.name || c.id, faute: s.faute, par: s.par, at: s.at || null })
  }
  try {
    const rows = (await sql(db, "SELECT cible,cible_label,declencheur,motif,acteur,at FROM ville_autonomie_decisions WHERE action='sanctionner' AND statut='appliquee' ORDER BY id DESC LIMIT 200").all()).results || []
    for (const r of rows) add({ agent: r.cible, nom: r.cible_label || r.cible, faute: villeRhSanctionFauteDecision(autonomieParse(r.declencheur, null), r.motif), par: r.acteur, at: r.at || null })
  } catch {}
  return out
}
function villeRhMouvement(hr, m) {
  hr.mouvements = [...(Array.isArray(hr.mouvements) ? hr.mouvements : []), m].slice(-40)
}
async function villeRhEtatEcrire(db, ch, hr) {
  await setPersonnage(db, ch.id, { hr })
}

// ── Notation, progression et sanctions : à partir des exécutions et livraisons réelles ──
async function villeRhEvaluer(db, { cycleId = null, now = Date.now() } = {}) {
  const allChars = await getPersonnages(db)
  const eqMap = await villeEquipeMap(db)
  // La notation et les promotions ne concernent que les agents actifs de l'équipe.
  const chars = allChars.filter(ch => estAgentActif(ch, eqMap))
  const org = villeOrg()
  // Les exécutions de service du cycle (file, planification, revue, rapport…) ne sont
  // pas du travail d'agent : seules les exécutions réelles, les livraisons et les tâches
  // closes avec effet donnent lieu à une notation. Jamais de note sur un tour vide.
  const cycleTools = new Set(['file-edict', 'planification', 'revue', 'distribution', 'rapport', 'verification', 'journal'])
  const execRows = (await sql(db, 'SELECT id,personnage,ok,kind,tool,at,budget_bloque FROM ville_executions ORDER BY id DESC').all()).results
    .filter(e => e.personnage && !['autonome', 'cycle'].includes(e.kind) && !cycleTools.has(e.tool) && !Number(e.budget_bloque))
  const livRows = (await sql(db, 'SELECT agent,at FROM ville_livraisons ORDER BY at DESC').all()).results
  let closedTaskRows = []
  try {
    closedTaskRows = (await sql(db, "SELECT agent,etat,fin,maj FROM ville_taches_agents WHERE etat IN ('terminee','bloquee','annulee') ORDER BY id DESC").all()).results || []
  } catch {}
  const byAgent = new Map()
  for (const e of execRows) {
    if (!byAgent.has(e.personnage)) byAgent.set(e.personnage, [])
    byAgent.get(e.personnage).push(e)
  }
  const out = { notes: [], promotions: [], sanctions: [], constats: [] }
  const livByAgent = new Map()
  for (const l of livRows) livByAgent.set(l.agent, (livByAgent.get(l.agent) || 0) + 1)
  for (const ch of chars) {
    if (ch.id === 'libu_hr' || ch.kind === 'robot') continue
    const hr = villeRhEtatLire(ch)
    const lastEvalAt = Number(hr.lastEvalAt) || 0
    const execs = (byAgent.get(ch.id) || []).filter(e => Number(e.id) > hr.lastEvalExecId).sort((a, b) => Number(a.id) - Number(b.id))
    const newLivs = livRows.filter(l => l.agent === ch.id && Number(l.at) > lastEvalAt)
    const closed = closedTaskRows.filter(t => t.agent === ch.id && Number(t.fin || t.maj || 0) > lastEvalAt)
    if (!execs.length && !newLivs.length && !closed.length) continue
    const maxExec = execs.reduce((n, e) => Math.max(n, Number(e.id) || 0), hr.lastEvalExecId)
    const onlyClosed = !execs.length && !newLivs.length
    const successesExec = execs.filter(e => Number(e.ok) === 1).length
    const failures = execs.filter(e => Number(e.ok) !== 1).length + (onlyClosed ? closed.filter(t => t.etat !== 'terminee').length : 0)
    const livs = newLivs.length
    const successes = successesExec + livs + (onlyClosed ? closed.filter(t => t.etat === 'terminee').length : 0)
    const note = successes + failures > 0 ? Math.round(100 * successes / (successes + failures)) : null
    // L'XP ne vient que du travail livré : +1 XP par livraison réelle, +1 XP de qualité
    // quand le cycle de travail n'a aucun échec. Une exécution réussie sans livraison
    // (ou un simple tour de cycle) ne donne aucun XP.
    const xpGain = livs === 0 ? 0 : livs + (failures === 0 ? livs : 0)
    const xpAvant = hr.xp
    const noteAvant = hr.note
    const evalAvant = hr.evaluations
    hr.xp = xpAvant + xpGain
    hr.note = note
    hr.evaluations++
    hr.lastEvalExecId = maxExec
    hr.lastEvalAt = now
    const office = autonomieEffectiveOffice(ch)
    const bureau = autonomieOfficeLabel(office)
    const decl = { executions: execs.length + (onlyClosed ? closed.length : 0), succes: successes, echecs: failures, livraisons: livs, tachesCloses: closed.length, xpAvant, xpApres: hr.xp, note }
    villeRhMouvement(hr, { at: now, action: 'notation', note, xp: hr.xp, echecs: failures, succes: successes, livraisons: livs, par: 'libu_hr' })
    out.notes.push(await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'notation', bureau: office, action: 'noter',
      cible: ch.id, cible_label: ch.name || ch.id,
      motif: `Note ${note == null ? '—' : note + ' %'} · ${successes} succès, ${failures} échec(s), ${livs} livraison(s)${closed.length ? `, ${closed.length} tâche(s) close(s)` : ''} · +${xpGain} XP (${xpAvant} → ${hr.xp})`,
      declencheur: decl, ref_tache: null,
      avant: { note: noteAvant, xp: xpAvant, evaluations: evalAvant },
      apres: { note, xp: hr.xp, evaluations: hr.evaluations },
      effet: { agent: ch.id, note, noteAvant, xp: hr.xp, xpGagne: xpGain, evaluations: hr.evaluations },
    }))
    // Sanction réelle : les échecs rattrapent ou dépassent les succès sur les nouvelles exécutions.
    // Une même faute (mêmes outils en échec), déjà sanctionnée par le même auteur, n'est
    // jamais rejouée : Libu HR la constate et aucune nouvelle ligne n'est journalisée.
    if (failures > 0 && failures >= successes && maxExec > hr.lastSanctionExecId) {
      const faute = villeRhSanctionNormFaute(villeRhSanctionOutils(execs.filter(e => Number(e.ok) !== 1))) || 'taches_closes'
      const deja = await villeRhSanctionDejaAppliquee(db, ch, hr, { faute, auteur: 'libu_hr' })
      hr.lastSanctionExecId = maxExec
      if (deja) {
        const liste = Array.isArray(hr.sanctionsAppliquees) ? hr.sanctionsAppliquees : []
        if (!liste.some(s => s && s.faute === faute && (s.par || 'libu_hr') === 'libu_hr')) {
          const existante = [...(hr.sanctions || []), ...liste].find(s => s && (s.par || 'libu_hr') === 'libu_hr' && (villeRhSanctionNormFaute(s.faute) === faute || (!s.faute && villeRhSanctionFauteMotif(s.motif) === faute)))
          hr.sanctionsAppliquees = [...liste, { faute, par: 'libu_hr', at: existante?.at || hr.lastSanctionAt || now, constate_at: now }].slice(-50)
        }
        out.constats.push({ cible: ch.id, cible_label: ch.name || ch.id, faute, par: 'libu_hr', at: now })
      } else {
        const motif = `Écart de travail : ${failures} échec(s) pour ${successes} succès sur les dernières exécutions (${execs.map(e => e.tool || e.kind || '?').slice(-4).join(', ')}).`
        const liste = Array.isArray(hr.sanctionsAppliquees) ? hr.sanctionsAppliquees : []
        hr.sanctions = [...(hr.sanctions || []), { at: now, motif, par: 'libu_hr', echecs: failures, succes: successes, faute }].slice(-20)
        hr.sanctionsAppliquees = [...liste, { faute, par: 'libu_hr', at: now }].slice(-50)
        hr.lastSanctionAt = now
        villeRhMouvement(hr, { at: now, action: 'sanction', motif, par: 'libu_hr' })
        out.sanctions.push(await villeAutonomieLog(db, {
          cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: office, action: 'sanctionner',
          cible: ch.id, cible_label: ch.name || ch.id, motif,
          declencheur: { executions: successes + failures, succes: successes, echecs: failures, note, faute, dernieres: execs.slice(-4).map(e => ({ outil: e.tool || e.kind || null, ok: Number(e.ok) === 1 })) },
          avant: { sanctions: hr.sanctions.length - 1, note },
          apres: { sanctions: hr.sanctions.length, note },
          effet: { agent: ch.id, sanction: true, sanctions: hr.sanctions.length, echecs: failures, succes: successes, faute },
        }))
      }
    }
    // Promotion réelle, bornée par le travail livré et sa qualité : au moins une nouvelle
    // livraison réelle depuis la dernière évaluation, aucun échec, et le grade ne dépasse
    // jamais 1 + le nombre cumulé de livraisons réelles de l'agent (un grade par livraison).
    // Un agent qui n'a que des exécutions réussies sans livraison ne monte plus : le nombre
    // de cycles ou de succès d'exécution n'entre pas dans la progression.
    const totalLivs = livByAgent.get(ch.id) || 0
    const plafondGrade = 1 + totalLivs
    if (livs > 0 && failures === 0 && hr.grade < plafondGrade) {
      const peers = chars.filter(c => c.id !== ch.id && !c.chef && c.kind !== 'robot' && autonomieEffectiveOffice(c) === office)
      const peerXps = peers.map(c => Number(c.hr?.xp || 0))
      const moyenne = peerXps.length ? peerXps.reduce((n, v) => n + v, 0) / peerXps.length : 0
      const xpPromotionAvant = hr.xpApresPromotion == null ? null : Number(hr.xpApresPromotion)
      if (hr.xp > moyenne && (xpPromotionAvant == null || hr.xp > xpPromotionAvant)) {
        const avant = hr.grade
        hr.grade = avant + 1
        hr.lastPromotionAt = now
        hr.xpApresPromotion = hr.xp
        villeRhMouvement(hr, { at: now, action: 'promotion', de: avant, vers: hr.grade, xp: hr.xp, par: 'libu_hr' })
        out.promotions.push(await villeAutonomieLog(db, {
          cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: office, action: 'promouvoir',
          cible: ch.id, cible_label: ch.name || ch.id,
          motif: `Promu grade ${avant} → ${hr.grade} · ${livs} livraison(s) réelle(s) sans échec (${totalLivs} cumulée(s), plafond de grade ${plafondGrade}), ${hr.xp} XP (moyenne du bureau ${bureau || '—'} : ${Math.round(moyenne * 10) / 10}${xpPromotionAvant != null ? `, XP à la promotion précédente : ${xpPromotionAvant}` : ''})`,
          declencheur: { xp: hr.xp, moyenneBureau: Math.round(moyenne * 10) / 10, xpPromotionAvant, gradeAvant: avant, gradeApres: hr.grade, succes: successes, echecs: failures, livraisons: livs, livraisonsCumulees: totalLivs, plafondGrade },
          avant: { grade: avant, xp: xpAvant }, apres: { grade: hr.grade, xp: hr.xp },
          effet: { agent: ch.id, grade: hr.grade, gradeAvant: avant, xp: hr.xp },
        }))
      }
    }
    await villeRhEtatEcrire(db, ch, hr)
  }
  return out
}

// ── Affectation des profils inutilisés et mutations vers les bureaux qui ont un besoin réel ──
async function villeRhAffecter(db, needs, { cycleId = null, now = Date.now() } = {}) {
  const out = { affectations: [], mutations: [] }
  // Clôt les affectations dont la mission a reçu un agent réel ou est terminée.
  await autonomieRun(db, `UPDATE ville_autonomie_affectations AS a SET statut='terminee', fin=?
    WHERE a.statut='active' AND (
      EXISTS (SELECT 1 FROM ville_hierarchie_missions m WHERE m.id=a.mission AND m.statut IN ('termine','terminee'))
      OR EXISTS (SELECT 1 FROM ville_hierarchie_taches t WHERE t.mission=a.mission AND t.agent IS NOT NULL AND t.agent!='')
    )`, now)
  const rawBureaux = needs._raw?.bureaux || {}
  const chars = needs.agents
  const byId = new Map(chars.map(c => [c.id, c]))
  const activeRows = (await sql(db, "SELECT agent FROM ville_autonomie_affectations WHERE statut='active'").all().results || [])
  const activeAgents = new Set(activeRows.map(r => r.agent))
  const available = needs.profilsInutilises.filter(p => !activeAgents.has(p.id) && byId.has(p.id))
  // Les tâches réellement en attente dans la file (sans agent) sont aussi des besoins
  // d'affectation : un profil inutilisé existant est affecté avant toute création neuve.
  const activeMissions = new Set((await sql(db, "SELECT mission FROM ville_autonomie_affectations WHERE statut='active'").all().results || []).map(r => r.mission))
  const fileSansAgent = (needs.fileEnAttente || []).filter(t => t && !t.agent && t.bureau && !activeMissions.has('file:' + t.id)).map(t => ({
    id: 'file:' + t.id, label: `file · ${t.titre || 'tâche n°' + t.id}`, projet: null, bureau: t.bureau, statut: t.etat || null, _file: t,
  }))
  if (!available.length || (!needs.missionsSansAgent.length && !fileSansAgent.length)) return out
  const missions = [...needs.missionsSansAgent.slice(), ...fileSansAgent]
  for (const m of missions) {
    if (!m.bureau || !needs.bureauxById[m.bureau]) continue
    const pool = available.filter(p => !activeAgents.has(p.id) && !(p.id in out))
    if (!pool.length) break
    const bureau = needs.bureauxById[m.bureau]
    const same = pool.filter(p => p.bureau === m.bureau).sort((a, b) => a.executions - b.executions || a.id.localeCompare(b.id))
    let agent = same[0] || null
    let mutatedFrom = null
    if (!agent) {
      // Aucun profil libre dans le bureau demandeur : mutation depuis le bureau le moins demandé.
      const other = pool.filter(p => p.bureau && p.bureau !== m.bureau && needs.bureauxById[p.bureau])
        .sort((a, b) => (needs.bureauxById[a.bureau].score - needs.bureauxById[b.bureau].score) || a.executions - b.executions || a.id.localeCompare(b.id))[0]
      if (!other) break
      const source = needs.bureauxById[other.bureau]
      if (!m._file && source.score >= bureau.score) continue
      agent = other
      mutatedFrom = source
    }
    const ch = byId.get(agent.id)
    if (!ch) continue
    const hr = villeRhEtatLire(ch)
    const fromOffice = autonomieEffectiveOffice(ch)
    if (mutatedFrom) {
      hr.office = m.bureau
      const targetB = needs.org.bureaux.find(b => b.id === m.bureau)
      const avantOffice = fromOffice
      villeRhMouvement(hr, { at: now, action: 'mutation', de: avantOffice, vers: m.bureau, motif: m.label, par: 'libu_hr' })
      const mut = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: m.bureau, action: 'muter',
        cible: ch.id, cible_label: ch.name || ch.id, ref_mission: m.id, ref_projet: m.projet || null,
        motif: `Mutation ${autonomieOfficeLabel(fromOffice) || '—'} → ${autonomieOfficeLabel(m.bureau) || '—'} · besoin bureau ${bureau.score} (${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.tachesBloquees} tâche(s) bloquée(s), ${bureau.mesuresEnAttente} mesure(s) en attente) contre ${mutatedFrom.score} au bureau d’origine · profil sans exécution ni livraison`,
        declencheur: { de: fromOffice, vers: m.bureau, besoinOrigine: mutatedFrom.besoins, besoinDestination: bureau.besoins, scoreOrigine: mutatedFrom.score, scoreDestination: bureau.score, executionsAgent: agent.executions, livraisonsAgent: agent.livraisons },
        avant: { office: avantOffice }, apres: { office: m.bureau },
        effet: { agent: ch.id, bureau: m.bureau, bureauAvant: avantOffice, mission: m.id },
      })
      out.mutations.push(mut)
    }
    const affectationAvant = hr.affectation || null
    const affectation = { mission: m.id, label: m.label, projet: m.projet || null, bureau: m.bureau, role: m.statut || null, at: now, par: 'libu_hr' }
    hr.affectation = affectation
    villeRhMouvement(hr, { at: now, action: 'affectation', mission: m.id, bureau: m.bureau, par: 'libu_hr' })
    const insAff = await sql(db, 'INSERT INTO ville_autonomie_affectations(mission,agent,role,bureau,projet,motif,cycle,at,statut) VALUES(?,?,?,?,?,?,?,?,?)',
      m.id, ch.id, m.statut || null, m.bureau, m.projet || null, `${m.label} · profil inutilisé`, cycleId, now, 'active').run()
    const affectationId = insAff?.meta?.last_row_id ?? null
    const updated = await setPersonnage(db, ch.id, {
      hr, ...(mutatedFrom ? { office: m.bureau, building: needs.org.bureaux.find(b => b.id === m.bureau)?.building, room: needs.org.bureaux.find(b => b.id === m.bureau)?.room, shift: m.bureau === 'nuit' ? 'night' : 'day' } : {}),
    }).catch(() => null)
    if (updated) { ch.office = autonomieEffectiveOffice(updated); ch.hr = updated.hr }
    activeAgents.add(ch.id)
    const idxLibre = needs.profilsInutilises.findIndex(p => p.id === ch.id)
    if (idxLibre >= 0) needs.profilsInutilises.splice(idxLibre, 1)
    if (m._file) {
      // Le besoin de file est marqué servi pour la suite de la campagne (renfort).
      const rowFile = needs.fileEnAttente.find(x => x === m._file || Number(x.id) === Number(m._file.id))
      if (rowFile) { rowFile.agent = ch.id; rowFile._servi = true }
      try { await sql(db, "UPDATE ville_hierarchie_taches SET agent=? WHERE id=? AND (agent IS NULL OR agent='')", ch.id, m._file.id).run() } catch {}
    }
    const aff = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: m.bureau, action: 'affecter',
      cible: ch.id, cible_label: ch.name || ch.id, ref_mission: m.id, ref_projet: m.projet || null, ref_tache: m._file ? m._file.tache ?? m._file.id : null,
      motif: `Profil inutilisé ${ch.name || ch.id} affecté à ${m._file ? 'la tâche en attente' : 'la mission sans agent'} « ${m.label} » · ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.mesuresEnAttente} mesure(s) en attente, ${bureau.profilsInutilises} profil(s) inutilisé(s) avant affectation`,
      declencheur: { mission: m.id, ...(m._file ? { file: m._file.id, titre: m._file.titre || null, etat: m._file.etat || null } : {}), projet: m.projet || null, bureau: m.bureau, missionsSansAgent: bureau.missionsSansAgent, mesuresEnAttente: bureau.mesuresEnAttente, tachesBloquees: bureau.tachesBloquees, profilsInutilises: bureau.profilsInutilises, executionsAgent: agent.executions, livraisonsAgent: agent.livraisons },
      avant: { affectation: affectationAvant, office: fromOffice },
      apres: { affectation, office: m.bureau },
      effet: { agent: ch.id, affectation: affectationId, mission: m.id, bureau: m.bureau, statut: 'active' },
    })
    out.affectations.push(aff)
  }
  return out
}

// ── Renfort RH : un agent neuf (ou sous-agent/robot) créé parce qu'un besoin mesuré le justifie ──
// Recrutement sur un besoin mesuré hors mesures ATLAS : mission sans agent ou tâche
// ouverte de la file du bureau. L'agent créé reçoit un ordre réel, une tâche agent et un
// livrable OUTBOX exécuté par la mission ; la décision et la mesure de départ restent au journal.
async function villeRhRenfortHorsAtlas(db, env, needs, bureau, out, { cycleId = null, now = Date.now(), logRefus, version = 1 } = {}) {
  const mission = (needs.missionsSansAgent || []).find(m => m.bureau === bureau.id) || null
  const tachesFile = (needs.fileEnAttente || []).filter(t => t.bureau === bureau.id && !t._servi)
  // Une tâche de file en attente est un besoin mesuré ; un profil inutilisé existant
  // est affecté en priorité, sinon un agent neuf est créé.
  const tacheFile = tachesFile.find(t => !t.agent) || tachesFile[0] || null
  if (!mission && !tacheFile) return false
  const refId = mission ? `mission:${mission.id}` : `file:${tacheFile.id}`
  const refLabel = mission ? `mission « ${mission.label} »` : `tâche en attente « ${tacheFile.titre || 'n°' + tacheFile.id} »`
  const key = `besoin:${bureau.id}:${refId}`
  const prev = await villeAutonomieGetEtat(db, key)
  if (prev && Number(prev.v) === version) {
    if (prev.ok === true) {
      const a = prev.cible ? await getPersonnage(db, prev.cible).catch(() => null) : null
      if (a && estAgentActif(a)) return false
    } else if (prev.ok === false) {
      const inchange = prev.agents === needs.agentsCount && prev.robots === needs.robotsCount &&
        prev.plafondAgents === needs.capAgents && prev.plafondRobots === needs.capRobots &&
        prev.budgetRestant === bureau.budgetRestant
      if (inchange) return false
    }
  }
  let type = null, action = 'recruter', cr = null, affectationId = null, reuseProfil = false
  let nom = '', roleLabel = '', direct = ''
  const declencheur = {
    bureau: bureau.id, zone: refId, zoneLabel: refLabel, role: 'mission', roleMesure: 'mission', mesure: 'mission', source: 'missions sans agent / file en attente',
    nombreMesuresManquantes: Math.max(1, (mission ? 1 : 0) + tachesFile.length, Number(bureau.mesuresEnAttente || 0)),
    mission: mission ? { id: mission.id, label: mission.label, statut: mission.statut } : null,
    tacheEnAttente: tacheFile ? { id: tacheFile.id, titre: tacheFile.titre, etat: tacheFile.etat } : null,
    missionsSansAgent: bureau.missionsSansAgent, mesuresEnAttente: bureau.mesuresEnAttente, fileEnAttente: bureau.fileEnAttente, tachesBloquees: bureau.tachesBloquees,
    scoreBureau: bureau.score, besoins: bureau.besoins,
    agents: needs.agentsCount, plafondAgents: needs.capAgents, robots: needs.robotsCount, plafondRobots: needs.capRobots,
    coutAgent: needs.coutAgent, coutSousAgent: needs.coutSousAgent, coutRobot: needs.coutRobot, budgetRestant: bureau.budgetRestant,
  }
  const zonePart = String(refLabel).replace(/\s+/g, ' ').trim().slice(0, 34)
  const started = Date.now()
  // Profils inutilisés d'abord : un profil actif sans exécution ni livraison est affecté
  // au besoin mesuré (mutation si besoin) avant toute création d'agent neuf.
  const activeAffRows = (await sql(db, "SELECT agent FROM ville_autonomie_affectations WHERE statut='active'").all().results || [])
  const activeAffSet = new Set(activeAffRows.map(r => r.agent))
  const libres = (needs.profilsInutilises || []).filter(p => p && p.id && !activeAffSet.has(p.id) && (needs.agents || []).some(c => c.id === p.id && estAgentActif(c)))
  const profilChoisi = libres.find(p => p.bureau === bureau.id) || libres.slice().sort((a, b) => (needs.bureauxById[a.bureau]?.score || 0) - (needs.bureauxById[b.bureau]?.score || 0) || String(a.id).localeCompare(String(b.id)))[0] || null
  if (profilChoisi) {
    reuseProfil = true
    type = 'profil'
    action = 'affecter'
    const chP = (needs.agents || []).find(c => c.id === profilChoisi.id)
    const hr = villeRhEtatLire(chP)
    const fromOffice = autonomieEffectiveOffice(chP)
    const cibleB = needs.org.bureaux.find(b => b.id === bureau.id)
    if (fromOffice !== bureau.id) {
      hr.office = bureau.id
      villeRhMouvement(hr, { at: now, action: 'mutation', de: fromOffice, vers: bureau.id, motif: refLabel, par: 'libu_hr' })
      await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: bureau.id, action: 'muter',
        cible: chP.id, cible_label: chP.name || chP.id, ref_mission: mission?.id || null, ref_projet: mission?.projet || null,
        motif: `Mutation ${autonomieOfficeLabel(fromOffice) || '—'} → ${autonomieOfficeLabel(bureau.id) || '—'} pour affecter le profil inutilisé au besoin mesuré « ${refLabel} » · ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.fileEnAttente} tâche(s) en attente`,
        declencheur: { de: fromOffice, vers: bureau.id, zone: refId, profilInutilise: chP.id, executionsAgent: profilChoisi.executions, livraisonsAgent: profilChoisi.livraisons, besoin: bureau.besoins },
        avant: { office: fromOffice }, apres: { office: bureau.id }, effet: { agent: chP.id, bureau: bureau.id, bureauAvant: fromOffice },
      })
    }
    const missionId = mission ? mission.id : `file:${tacheFile.id}`
    const affectation = { mission: missionId, label: refLabel, projet: mission?.projet || null, bureau: bureau.id, role: 'mission', at: now, par: 'libu_hr' }
    const affectationAvant = hr.affectation || null
    hr.affectation = affectation
    villeRhMouvement(hr, { at: now, action: 'affectation', mission: missionId, bureau: bureau.id, par: 'libu_hr' })
    try {
      const insAff = await sql(db, 'INSERT INTO ville_autonomie_affectations(mission,agent,role,bureau,projet,motif,cycle,at,statut) VALUES(?,?,?,?,?,?,?,?,?)',
        missionId, chP.id, 'mission', bureau.id, mission?.projet || null, `Profil inutilisé affecté au besoin mesuré · ${refLabel}`, cycleId, now, 'active').run()
      affectationId = insAff?.meta?.last_row_id ?? null
    } catch { affectationId = null }
    await setPersonnage(db, chP.id, { hr, ...(fromOffice !== bureau.id ? { office: bureau.id, building: cibleB?.building, room: cibleB?.room, shift: bureau.id === 'nuit' ? 'night' : 'day' } : {}) }).catch(() => null)
    const idx = needs.profilsInutilises.findIndex(p => p.id === chP.id)
    if (idx >= 0) needs.profilsInutilises.splice(idx, 1)
    if (tacheFile && !mission) { const row = needs.fileEnAttente.find(x => Number(x.id) === Number(tacheFile.id)); if (row) { row.agent = chP.id; row._servi = true } }
    nom = String(chP.name || chP.id).slice(0, 60)
    roleLabel = `Profil ${nom} · ${bureau.label} · ${zonePart}`.slice(0, 120)
    direct = `Produire un livrable réel pour ${refLabel} du bureau ${bureau.label} avec le profil inutilisé ${nom} : ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.fileEnAttente} tâche(s) en attente, ${bureau.mesuresEnAttente} mesure(s) en attente.`
    cr = { ok: true, cible: chP.id, cout: 0, budgetRestant: bureau.budgetRestant, message: `Profil inutilisé ${nom} affecté au besoin mesuré de ${bureau.label} (${refLabel}) · coût 0 ₳, reste ${bureau.budgetRestant} ₳.` }
    declencheur.profilInutilise = chP.id
    declencheur.executionsAgent = profilChoisi.executions
    declencheur.livraisonsAgent = profilChoisi.livraisons
  } else {
    if (needs.coutAgent > 0 && needs.agentsCount < needs.capAgents) type = 'agent'
    else if (needs.coutSousAgent > 0 && needs.agentsCount < needs.capAgents) type = 'sous-agent'
    action = type === 'sous-agent' ? 'creer_sous_agent' : 'recruter'
    if (!type) {
      const motif = `Renfort refusé pour le besoin mesuré du bureau ${bureau.label} (${refLabel}) : plafonds agents ${needs.agentsCount}/${needs.capAgents}, robots ${needs.robotsCount}/${needs.capRobots} (budget compteur : ${bureau.budgetRestant} ₳ restants).`
      await logRefus({ key, bureauId: bureau.id, action, cible: refId, cibleLabel: refLabel, motif, declencheur, type: null })
      return true
    }
    nom = `Renfort ${bureau.label} ${zonePart}`.slice(0, 60)
    let hash = 2166136261
    for (const c of `${bureau.id}|${refId}|${now}`) { hash ^= c.charCodeAt(0); hash = Math.imul(hash, 16777619) }
    const tag = (hash >>> 0).toString(36).slice(0, 5)
    roleLabel = `Renfort ${tag} · ${bureau.label} · ${zonePart}`.slice(0, 120)
    direct = `Produire un livrable réel pour ${refLabel} du bureau ${bureau.label} : ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.fileEnAttente} tâche(s) en attente, ${bureau.mesuresEnAttente} mesure(s) en attente.`
    cr = await villeEdictCreate(db, env, {
      type, nom, role: roleLabel, directive: direct, bureau: bureau.id,
      parent: type === 'sous-agent' ? 'taizi' : null, par: 'libu_hr', tache: null, texte: direct, roleMesure: 'mission',
    })
  }
  await villeAutonomieSetEtat(db, key, {
    v: version, at: now, type, ok: Boolean(cr.ok), cible: cr.cible || null, raison: cr.message,
    agents: needs.agentsCount, robots: needs.robotsCount, plafondAgents: needs.capAgents, plafondRobots: needs.capRobots,
    budgetRestant: bureau.budgetRestant,
  })
  if (!cr.ok) {
    const dec = await villeAutonomieLog(db, {
      cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: bureau.id, action,
      cible: refId, cible_label: refLabel, ref_mission: mission?.id || null,
      motif: `Création refusée pour le besoin mesuré de ${bureau.label} (${refLabel}) : ${cr.message}`,
      declencheur, avant: { agents: needs.agentsCount, robots: needs.robotsCount }, apres: { agents: needs.agentsCount, robots: needs.robotsCount },
      effet: { cree: false, raison: cr.message, zone: refId }, statut: 'refusee',
    })
    out.refus.push(dec)
    return true
  }
  if (!reuseProfil) {
    if (type === 'robot') needs.robotsCount++
    else needs.agentsCount++
  }
  if (mission && !affectationId) {
    try {
      const insAff = await sql(db, 'INSERT INTO ville_autonomie_affectations(mission,agent,role,bureau,projet,motif,cycle,at,statut) VALUES(?,?,?,?,?,?,?,?,?)',
        mission.id, cr.cible, roleLabel, bureau.id, mission.projet || null, `Recrutement pour besoin mesuré · ${mission.label}`, cycleId, now, 'active').run()
      affectationId = insAff?.meta?.last_row_id ?? null
    } catch { affectationId = null }
  }
  let ordreId = null, tacheAgentId = null, tacheAgentErreur = null, livraisonIds = []
  try {
    const ordreTitre = `Renfort mesuré · ${bureau.label} · ${mission ? mission.label : (tacheFile?.titre || 'file en attente')}`.slice(0, 160)
    const insOrdre = await sql(db, 'INSERT INTO ville_edict_taches(titre,ordre,etat,auteur,cree,maj) VALUES(?,?,?,?,?,?)', ordreTitre, direct, 'en_cours', 'libu_hr', now, now).run()
    ordreId = insOrdre.meta.last_row_id
    const item = { role: cr.cible, action: 'mission', titre: ordreTitre, consigne: direct, objectif: direct, livrable: `Livrable réel de l'agent ${cr.cible} pour ${bureau.label}.` }
    await sql(db, 'UPDATE ville_edict_taches SET plan=?,distribution=? WHERE id=?', JSON.stringify([item]), JSON.stringify([cr.cible]), ordreId).run()
    await villeEdictTrace(db, ordreId, 'libu_hr', reuseProfil ? 'affecter' : (type === 'sous-agent' ? 'creer_sous_agent' : 'creer_agent'), cr.message, 1).catch(() => {})
    const equipeRoles = new Map([[cr.cible, { agent: cr.cible, bureau: bureau.id, statut: 'actif' }]])
    const chNew = await getPersonnage(db, cr.cible)
    const exec = await villeEdictMissionExecuter(db, env, { tacheId: ordreId, item, index: 0, role: cr.cible, ch: chNew, consigne: direct, texte: direct, equipeRoles, now })
    livraisonIds = (exec?.livraisons || []).map(l => l.id).filter(Boolean)
    // Le retour de la mission porte l'ordre ; la tâche agent réelle se lit sur la livraison.
    if (livraisonIds.length) {
      const lrow = await sql(db, 'SELECT tache_agent FROM ville_livraisons WHERE id=?', livraisonIds[0]).first()
      if (lrow?.tache_agent != null) tacheAgentId = Number(lrow.tache_agent)
    }
    if (tacheAgentId == null) {
      const trow = await sql(db, 'SELECT id FROM ville_taches_agents WHERE agent=? AND ordre=? ORDER BY id DESC LIMIT 1', cr.cible, ordreId).first()
      if (trow?.id != null) tacheAgentId = Number(trow.id)
    }
    if (!exec?.ok) tacheAgentErreur = String(exec?.texte || 'exécution de mission non aboutie').slice(0, 240)
    await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,maj=? WHERE id=?', JSON.stringify([{ role: cr.cible, ok: Boolean(exec?.ok), texte: String(exec?.texte || '').slice(0, 500), livraisons: livraisonIds, tacheId: tacheAgentId }]), String(exec?.texte || '').slice(0, 1000), exec?.ok ? 'terminee' : 'bloquee', Date.now(), ordreId).run()
  } catch (e) { tacheAgentErreur = String(e?.message || e).slice(0, 240) }
  out.created.push({ type, cible: cr.cible, nom, cout: cr.cout, bureau: bureau.id, zone: refId, mesure: 'mission', roleMesure: 'mission', tache: ordreId, tache_agent: tacheAgentId, tache_agent_erreur: tacheAgentErreur, mission: mission?.id || null, livraisons: livraisonIds, budgetRestant: cr.budgetRestant, message: cr.message })
  const dec = await villeAutonomieLog(db, {
    cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: bureau.id, action,
    cible: cr.cible, cible_label: nom, ref_mission: mission?.id || (reuseProfil && tacheFile ? 'file:' + tacheFile.id : null), ref_tache: reuseProfil && !mission ? (tacheFile?.tache ?? tacheFile?.id ?? null) : null,
    motif: reuseProfil
      ? `Profil inutilisé ${nom} affecté et mis au travail pour le besoin mesuré de ${bureau.label} : ${refLabel} · ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.fileEnAttente} tâche(s) en attente · coût 0 ₳, reste ${cr.budgetRestant} ₳ (aucune création neuve).${tacheAgentId ? ` Tâche agent n°${tacheAgentId} exécutée avec ${livraisonIds.length} livraison(s).` : ''}${tacheAgentErreur ? ` Commande non aboutie : ${tacheAgentErreur}.` : ''}`
      : `${type === 'sous-agent' ? 'Sous-agent créé' : 'Agent recruté'} pour le besoin mesuré de ${bureau.label} : ${refLabel} · ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.fileEnAttente} tâche(s) en attente · coût ${cr.cout} ₳, reste ${cr.budgetRestant} ₳.${tacheAgentId ? ` Tâche agent n°${tacheAgentId} exécutée avec ${livraisonIds.length} livraison(s).` : ''}${tacheAgentErreur ? ` Commande non aboutie : ${tacheAgentErreur}.` : ''}`,
    declencheur, avant: { agents: reuseProfil ? needs.agentsCount : needs.agentsCount - 1, robots: needs.robotsCount, budgetRestant: bureau.budgetRestant + cr.cout },
    apres: { cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant, tache: ordreId, tache_agent: tacheAgentId, affectation: affectationId, livraisons: livraisonIds },
    effet: { cree: !reuseProfil, type, cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant, zone: refId, roleMesure: 'mission', mesure: 'mission', tache: ordreId, tache_agent: tacheAgentId, tache_agent_erreur: tacheAgentErreur, mission: mission?.id || null, affectation: affectationId, livraisons: livraisonIds },
  })
  out.creations.push(dec)
  return true
}

async function villeRhRenfort(db, env, needs, { cycleId = null, now = Date.now() } = {}) {
  const RENFORT_ETAT_V = 2
  const out = { creations: [], created: [], refus: [] }
  const logRefus = async ({ key, bureauId, action, cible, cibleLabel, refTache = null, motif, declencheur, type = null }) => {
    await villeAutonomieSetEtat(db, key, {
      v: RENFORT_ETAT_V, at: now, type, ok: false, raison: motif, agents: needs.agentsCount, robots: needs.robotsCount,
      plafondAgents: needs.capAgents, plafondRobots: needs.capRobots, budgetRestant: declencheur?.budgetRestant ?? null,
    })
    const dec = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: bureauId, action,
      cible: cible || 'besoin', cible_label: cibleLabel || 'Besoin mesuré', ref_tache: refTache,
      motif, declencheur, avant: { agents: needs.agentsCount, robots: needs.robotsCount },
      apres: { agents: needs.agentsCount, robots: needs.robotsCount },
      effet: { cree: false, raison: 'plafond', ...(refTache != null ? { tache: refTache } : {}) },
      statut: 'refusee',
    })
    out.refus.push(dec)
    return dec
  }

  // 1. Tâches réellement bloquées : renfort rattaché au rôle en échec quand il existe.
  for (const t of (needs.tachesBloquees || [])) {
    if (!t.bureau || !needs.bureauxById[t.bureau]) continue
    const key = `renfort:${t.id}:${t.maj || 0}`
    const bureau = needs.bureauxById[t.bureau]
    const prev = await villeAutonomieGetEtat(db, key)
    if (prev?.ok === true) continue
    if (prev && prev.ok === false) {
      // Un refus n'est définitif que tant que les plafonds et le budget compteur n'ont pas changé.
      // Un ancien refus sans instantané est réévalué : le besoin mesuré reste réel.
      const inchange = prev.agents === needs.agentsCount && prev.robots === needs.robotsCount &&
        prev.plafondAgents === needs.capAgents && prev.plafondRobots === needs.capRobots &&
        prev.budgetRestant === bureau.budgetRestant
      if (inchange) continue
    }
    let type = null, parent = null
    const failedRole = t.rolesEchoues?.[0] || t.plan?.find(p => p.role)?.role || null
    if (failedRole && await getPersonnage(db, failedRole).catch(() => null)) parent = failedRole
    if (parent && needs.coutSousAgent > 0 && needs.agentsCount < needs.capAgents) type = 'sous-agent'
    else if (needs.coutAgent > 0 && needs.agentsCount < needs.capAgents) type = 'agent'
    else if (needs.coutRobot > 0 && needs.robotsCount < needs.capRobots) type = 'robot'
    if (!type) {
      const motif = `Renfort refusé pour la tâche n°${t.id} bloquée (${t.raison}) : plafonds agents ${needs.agentsCount}/${needs.capAgents}, robots ${needs.robotsCount}/${needs.capRobots} (budget compteur : ${bureau.budgetRestant} ₳ restants, coûts sous-agent ${needs.coutSousAgent} ₳ · agent ${needs.coutAgent} ₳ · robot ${needs.coutRobot} ₳).`
      await logRefus({
        key, bureauId: t.bureau, action: 'creer_sous_agent', cible: 'tache:' + t.id, cibleLabel: t.titre || ('Tâche n°' + t.id), refTache: t.id,
        motif, declencheur: { tache: t.id, etat: 'bloquee', raison: t.raison, bureau: t.bureau, budgetRestant: bureau.budgetRestant, agents: needs.agentsCount, plafondAgents: needs.capAgents, robots: needs.robotsCount, plafondRobots: needs.capRobots, coutAgent: needs.coutAgent, coutSousAgent: needs.coutSousAgent, coutRobot: needs.coutRobot },
      })
      continue
    }
    const nom = `Renfort ${t.id}`
    const direct = `Résoudre le blocage réel de la tâche n°${t.id} (${t.titre}) : ${t.raison}. ${bureau.missionsSansAgent} mission(s) sans agent et ${bureau.mesuresEnAttente} mesure(s) en attente dans ${bureau.label}.`
    const started = Date.now()
    const cr = await villeEdictCreate(db, env, {
      type, nom, role: `Renfort · tâche n°${t.id} · ${t.titre || ''}`.slice(0, 120), directive: direct,
      bureau: t.bureau, parent: type === 'agent' ? null : parent, par: type === 'robot' ? 'gongbu' : 'libu_hr', tache: t.id, texte: t.ordre || t.titre || '',
      roleMesure: type !== 'robot' && failedRole ? failedRole : null,
    })
    await villeAutonomieSetEtat(db, key, {
      at: now, type, ok: Boolean(cr.ok), cible: cr.cible || null, raison: cr.message,
      agents: needs.agentsCount, robots: needs.robotsCount, plafondAgents: needs.capAgents, plafondRobots: needs.capRobots,
      budgetRestant: bureau.budgetRestant,
    })
    const action = type === 'robot' ? 'commander_robot' : type === 'sous-agent' ? 'creer_sous_agent' : 'recruter'
    if (cr.ok) {
      if (type === 'robot') needs.robotsCount++
      else needs.agentsCount++
      out.created.push({ type, cible: cr.cible, nom, cout: cr.cout, bureau: t.bureau, tache: t.id, budgetRestant: cr.budgetRestant, message: cr.message })
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: t.bureau, action,
        cible: cr.cible, cible_label: nom, ref_tache: t.id,
        motif: `${type === 'robot' ? 'Robot commandé' : type === 'sous-agent' ? 'Sous-agent créé' : 'Agent recruté'} pour la tâche n°${t.id} bloquée (${t.raison}) · budget ${bureau.label} ${bureau.budgetRestant} ₳, coût ${cr.cout} ₳, reste ${cr.budgetRestant} ₳.`,
        declencheur: { tache: t.id, etat: 'bloquee', raison: t.raison, bureau: t.bureau, budgetRestant: bureau.budgetRestant, cout: cr.cout, agents: needs.agentsCount, plafondAgents: needs.capAgents, robots: needs.robotsCount, plafondRobots: needs.capRobots },
        avant: { budgetRestant: bureau.budgetRestant, agents: needs.agentsCount, robots: needs.robotsCount },
        apres: { cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant },
        effet: { cree: true, type, cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant, tache: t.id, mission: type === 'robot' ? null : `Renfort · ${t.titre || ('tâche n°' + t.id)}`.slice(0, 120), roleMesure: type !== 'robot' && failedRole ? failedRole : null },
      })
      out.creations.push(dec)
      await villeEdictTrace(db, t.id, 'libu_hr', type === 'robot' ? 'creer_robot' : type === 'sous-agent' ? 'creer_sous_agent' : 'creer_agent', cr.message, 1).catch(() => {})
    } else {
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: t.bureau, action,
        cible: 'tache:' + t.id, cible_label: t.titre || ('Tâche n°' + t.id), ref_tache: t.id,
        motif: `Création refusée pour la tâche n°${t.id} bloquée : ${cr.message}`,
        declencheur: { tache: t.id, etat: 'bloquee', raison: t.raison, bureau: t.bureau, budgetRestant: bureau.budgetRestant, cout: type === 'robot' ? needs.coutRobot : type === 'sous-agent' ? needs.coutSousAgent : needs.coutAgent },
        avant: { budgetRestant: bureau.budgetRestant, agents: needs.agentsCount, robots: needs.robotsCount },
        apres: { budgetRestant: bureau.budgetRestant, agents: needs.agentsCount, robots: needs.robotsCount },
        effet: { cree: false, type, raison: cr.message, tache: t.id },
        statut: 'refusee',
      })
      out.refus.push(dec)
    }
  }

  // 2. Besoins mesurés hors blocage : zones dont les mesures manquent réellement et qui
  // ne sont pas déjà couvertes par une tâche d'agent active. Le bureau le plus chargé
  // (somme brute des besoins mesurés, aucun poids) reçoit un agent neuf rattaché à une
  // mesure réelle. Aucun plafond chiffré en dur : seules les règles de la ville décident.
  // Le relevé des mesures encore manquantes est relu après les livraisons du cycle :
  // on ne recrute jamais pour une zone qui vient d'être complétée.
  let pending = needs._raw?.pending || []
  if (typeof villeAtlasPendingZones === 'function') {
    try {
      const fresh = await villeAtlasPendingZones(db)
      if (Array.isArray(fresh)) pending = fresh
    } catch {}
  }
  const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const activeRows = (await sql(db, "SELECT agent,zone,mesures FROM ville_taches_agents WHERE etat IN ('planifiee','distribuee','en_cours')").all().results || [])
  const covered = new Set()
  for (const r of activeRows) {
    const z = autonomieParse(r.zone, null)
    const zk = z?.key || (z?.country ? `${z.country}:${z.type || z.scope || 'zone'}:${z.code ?? z.region ?? ''}` : null)
    const units = autonomieParse(r.mesures, [])
    for (const u of (Array.isArray(units) ? units : [])) if (zk) covered.add(zk + '|' + norm(u))
  }
  const bureaux = [...(needs.bureaux || [])].filter(b => b.besoins?.total > 0).sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)))
  for (const bureau of bureaux) {
    if (needs.agentsCount >= needs.capAgents && needs.robotsCount >= needs.capRobots) break
    if (!bureau.mesuresEnAttente && !bureau.missionsSansAgent && !bureau.fileEnAttente) continue
    // Cherche une zone réelle avec des mesures manquantes non couvertes pour ce bureau.
    // Plusieurs candidats sont essayés : un état ancien (recrutement déjà fait ou refus
    // dépassé par un changement de plafond) ne masque plus les autres besoins du bureau.
    let candidate = null
    if (bureau.mesuresEnAttente) {
      for (const entry of pending) {
        const zoneKey = entry.key || entry.zone?.key || null
        if (!zoneKey) continue
        const missing = (entry.missing || []).filter(m => {
          const rkey = m.role || m.office
          if (!m.office && !m.role) return false
          return m.office === bureau.id || (bureau.mesuresParRole && (bureau.mesuresParRole[rkey] || 0) > 0)
        })
        if (!missing.length) continue
        const byRole = new Map()
        for (const m of missing) {
          const role = m.role || null
          const unit = m.unit || m.unite || null
          if (!role || !unit) continue
          if (covered.has(zoneKey + '|' + norm(unit))) continue
          if (!byRole.has(role)) byRole.set(role, [])
          if (!byRole.get(role).includes(unit)) byRole.get(role).push(unit)
        }
        if (!byRole.size) continue
        const options = [...byRole.entries()].sort((a, b) => b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0])))
        for (const [role, units] of options) {
          const zoneLabel = entry.zone?.label || entry.zone?.region || entry.zone?.code || zoneKey
          const ckey = `besoin:${bureau.id}:${zoneKey}:${role}:${units.join(',')}`
          const cprev = await villeAutonomieGetEtat(db, ckey)
          if (cprev && Number(cprev.v) === RENFORT_ETAT_V) {
            if (cprev.ok === true) {
              const a = cprev.cible ? await getPersonnage(db, cprev.cible).catch(() => null) : null
              if (a && estAgentActif(a)) continue
            } else if (cprev.ok === false) {
              const inchange = cprev.agents === needs.agentsCount && cprev.robots === needs.robotsCount &&
                cprev.plafondAgents === needs.capAgents && cprev.plafondRobots === needs.capRobots &&
                cprev.budgetRestant === bureau.budgetRestant
              if (inchange) continue
            }
          }
          candidate = { entry, zoneKey, zoneLabel, role, units, _key: ckey, _prev: cprev }
          break
        }
        if (candidate) break
      }
    }
    if (!candidate) {
      await villeRhRenfortHorsAtlas(db, env, needs, bureau, out, { cycleId, now, logRefus, version: RENFORT_ETAT_V })
      continue
    }
    let type = null, parent = null
    const roleConnu = await getPersonnage(db, candidate.role).catch(() => null)
    if (needs.coutAgent > 0 && needs.agentsCount < needs.capAgents) type = 'agent'
    else if (roleConnu && needs.coutSousAgent > 0 && needs.agentsCount < needs.capAgents) { type = 'sous-agent'; parent = candidate.role }
    else if (needs.coutRobot > 0 && needs.robotsCount < needs.capRobots) type = 'robot'
    const key = candidate._key
    const mission = (needs.missionsSansAgent || []).find(m => m.bureau === bureau.id) || null
    const action = type === 'robot' ? 'commander_robot' : type === 'sous-agent' ? 'creer_sous_agent' : 'recruter'
    const declencheur = {
      bureau: bureau.id, zone: candidate.zoneKey, zoneLabel: candidate.zoneLabel, role: candidate.role,
      mesuresManquantes: candidate.units, unites: candidate.units, nombreMesuresManquantes: candidate.units.length,
      missionsSansAgent: bureau.missionsSansAgent, mesuresEnAttente: bureau.mesuresEnAttente, fileEnAttente: bureau.fileEnAttente, tachesBloquees: bureau.tachesBloquees,
      scoreBureau: bureau.score, besoins: bureau.besoins,
      mission: mission ? { id: mission.id, label: mission.label, statut: mission.statut } : null,
      agents: needs.agentsCount, plafondAgents: needs.capAgents, robots: needs.robotsCount, plafondRobots: needs.capRobots,
      coutAgent: needs.coutAgent, coutSousAgent: needs.coutSousAgent, coutRobot: needs.coutRobot, budgetRestant: bureau.budgetRestant,
    }
    if (!type) {
      const motif = `Renfort refusé pour le besoin mesuré du bureau ${bureau.label} (${candidate.zoneLabel} · ${candidate.role} · ${candidate.units.length} mesure(s) manquante(s)) : plafonds agents ${needs.agentsCount}/${needs.capAgents}, robots ${needs.robotsCount}/${needs.capRobots} (budget compteur : ${bureau.budgetRestant} ₳ restants).`
      await logRefus({ key, bureauId: bureau.id, action, cible: 'zone:' + candidate.zoneKey, cibleLabel: candidate.zoneLabel, motif, declencheur, type: null })
      continue
    }
    const zonePart = String(candidate.zoneLabel).replace(/\s+/g, ' ').trim().slice(0, 38)
    const nom = `Renfort ${bureau.label} ${zonePart}`.slice(0, 60)
    // Un identifiant de mission unique par besoin réel : deux zones ou deux tâches
    // distinctes ne peuvent plus se heurter à la règle « un seul agent par mission ».
    let hash = 2166136261
    for (const c of `${bureau.id}|${candidate.zoneKey}|${candidate.role}|${now}`) { hash ^= c.charCodeAt(0); hash = Math.imul(hash, 16777619) }
    const tag = (hash >>> 0).toString(36).slice(0, 5)
    const roleLabel = `Renfort ${tag} · ${zonePart} · ${candidate.role}`.slice(0, 120)
    const direct = `Mesurer ${candidate.units.join(', ')} pour ${candidate.zoneLabel} (${candidate.zoneKey}) dans le bureau ${bureau.label} : ${bureau.mesuresEnAttente} mesure(s) en attente, ${bureau.missionsSansAgent} mission(s) sans agent. Source du relevé : ${needs.source?.file || 'relevé ATLAS'}.`
    const started = Date.now()
    const cr = await villeEdictCreate(db, env, {
      type, nom, role: roleLabel, directive: direct, bureau: bureau.id,
      parent: type === 'robot' ? null : parent, par: type === 'robot' ? 'gongbu' : 'libu_hr',
      tache: null, texte: direct, roleMesure: type !== 'robot' ? candidate.role : null,
    })
    await villeAutonomieSetEtat(db, key, {
      v: RENFORT_ETAT_V, at: now, type, ok: Boolean(cr.ok), cible: cr.cible || null, raison: cr.message,
      agents: needs.agentsCount, robots: needs.robotsCount, plafondAgents: needs.capAgents, plafondRobots: needs.capRobots,
      budgetRestant: bureau.budgetRestant,
    })
    if (!cr.ok) {
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: bureau.id, action,
        cible: 'zone:' + candidate.zoneKey, cible_label: candidate.zoneLabel, ref_zone: candidate.zoneKey, ref_mission: mission?.id || null,
        motif: `Création refusée pour le besoin mesuré de ${bureau.label} (${candidate.zoneLabel} · ${candidate.role}) : ${cr.message}`,
        declencheur, avant: { agents: needs.agentsCount, robots: needs.robotsCount }, apres: { agents: needs.agentsCount, robots: needs.robotsCount },
        effet: { cree: false, raison: cr.message, zone: candidate.zoneKey, role: candidate.role }, statut: 'refusee',
      })
      out.refus.push(dec)
      continue
    }
    if (type === 'robot') needs.robotsCount++
    else needs.agentsCount++
    // Rattache l'agent neuf à une mission réelle du bureau quand elle existe.
    let affectationId = null
    if (mission) {
      try {
        const insAff = await sql(db, 'INSERT INTO ville_autonomie_affectations(mission,agent,role,bureau,projet,motif,cycle,at,statut) VALUES(?,?,?,?,?,?,?,?,?)',
          mission.id, cr.cible, candidate.role, bureau.id, mission.projet || null, `Recrutement pour besoin mesuré · ${mission.label}`, cycleId, now, 'active').run()
        affectationId = insAff?.meta?.last_row_id ?? null
      } catch { affectationId = null }
    }
    // Commande réelle d'exécution : une tâche d'agent sur la zone et les mesures manquantes.
    let tacheAgentId = null, tacheAgentErreur = null
    if (type !== 'robot' && candidate.entry) {
      try {
        const t = await villeOrchCreerTacheItem(db, {
          item: { agent: cr.cible, role: candidate.role, zoneKey: candidate.zoneKey, mesures: candidate.units,
            titre: `${candidate.zoneLabel} · ${candidate.units.join(', ')}`.slice(0, 180), objectif: direct,
            livrable: `${candidate.units.length} livraison(s) ATLAS neuve(s) (${candidate.units.join(', ')})` },
          entry: candidate.entry, zoneKey: candidate.zoneKey, texte: direct, now,
        })
        if (t?.ok) tacheAgentId = t.tache?.id ?? null
        else tacheAgentErreur = t?.raison || 'commande refusée'
      } catch (e) { tacheAgentErreur = String(e?.message || e).slice(0, 200) }
    }
    out.created.push({ type, cible: cr.cible, nom, cout: cr.cout, bureau: bureau.id, zone: candidate.zoneKey, roleMesure: candidate.role, tache: null, tache_agent: tacheAgentId, tache_agent_erreur: tacheAgentErreur, mission: mission?.id || null, budgetRestant: cr.budgetRestant, message: cr.message })
    const dec = await villeAutonomieLog(db, {
      cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: bureau.id, action,
      cible: cr.cible, cible_label: nom, ref_zone: candidate.zoneKey, ref_mission: mission?.id || null,
      motif: `${type === 'robot' ? 'Robot commandé' : type === 'sous-agent' ? 'Sous-agent créé' : 'Agent recruté'} pour le besoin mesuré de ${bureau.label} : ${candidate.zoneLabel} · ${candidate.units.length} mesure(s) manquante(s) (${candidate.units.join(', ')}) · ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.mesuresEnAttente} mesure(s) en attente · coût ${cr.cout} ₳, reste ${cr.budgetRestant} ₳.${tacheAgentId ? ` Tâche agent n°${tacheAgentId} commandée.` : ''}${tacheAgentErreur ? ` Commande non créée : ${tacheAgentErreur}.` : ''}`,
      declencheur, avant: { agents: needs.agentsCount - (type === 'robot' ? 0 : 1), robots: needs.robotsCount - (type === 'robot' ? 1 : 0), budgetRestant: bureau.budgetRestant + cr.cout },
      apres: { cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant, tache_agent: tacheAgentId, affectation: affectationId },
      effet: { cree: true, type, cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant, zone: candidate.zoneKey, roleMesure: candidate.role, tache_agent: tacheAgentId, tache_agent_erreur: tacheAgentErreur, mission: mission?.id || null, affectation: affectationId, mesuresManquantes: candidate.units },
    })
    out.creations.push(dec)
  }
  return out
}

// ── Clôture sans attente humaine : après les reprises réelles et le renfort RH,
// un blocage persistant est clos par Taizi avec un motif daté. La trace reste lisible
// dans le journal (clore_bloquee) et aucun travail ne reste en attente d'un humain.
// ── Aucune suppression : la tâche close garde son rapport, son plan et ses traces.
async function villeAutonomieCloreBloquees(db, { cycleId = null, now = Date.now(), maxRetries } = {}) {
  const out = { clotures: [], agents: [] }
  const rules = await villeEdictRules(db)
  const max = Math.max(1, Number(maxRetries ?? rules.maxReplanifications ?? 2) || 2)
  const roles = await villeEdictRoles(db).catch(() => [])
  const blocked = (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan,resultats,rapport FROM ville_edict_taches WHERE etat='bloquee' ORDER BY maj ASC, id ASC").all()).results || []
  const escEtat = await villeAutonomieGetEtat(db, 'escalade', null)
  for (const t of blocked) {
    const attemptsRow = await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE ref_tache=? AND action IN ('relancer','redistribuer')", t.id)
    const attempts = Number(attemptsRow?.n || 0)
    const escaladesRows = (await sql(db, "SELECT id FROM ville_autonomie_decisions WHERE action='escalader_jules' AND statut='escaladee' AND ref_tache=? ORDER BY id", t.id).all()).results || []
    const escaladeOuverte = Boolean(escEtat && escEtat.statut === 'ouverte' && Number(escEtat.tache) === Number(t.id))
    // Tant que des reprises automatiques restent possibles, la tâche n'est pas close :
    // une escalade ouverte ne bloque plus la reprise (elle est close par la boucle restantes).
    if (attempts < max) continue
    const deja = await autonomieFirst(db, "SELECT id FROM ville_autonomie_decisions WHERE ref_tache=? AND action='clore_bloquee' LIMIT 1", t.id)
    if (deja && !escaladesRows.length && !escaladeOuverte) continue
    const resultats = autonomieParse(t.resultats, [])
    const failed = Array.isArray(resultats) ? resultats.filter(r => r && r.ok === false) : []
    const failedRoles = failed.map(r => r.role).filter(Boolean)
    const reason = failed.map(r => r.texte).filter(Boolean).join(' ; ').slice(0, 300) || String(t.rapport || '').slice(0, 300) || 'aucune trace de résultat'
    const bureau = failedRoles[0] ? roles.find(r => r.id === failedRoles[0])?.office || null : null
    const iso = new Date(now).toISOString()
    const escaladeIds = escaladesRows.map(r => r.id)
    const escaladesTexte = escaladeIds.length ? ` Escalade(s) à Jules n°${escaladeIds.join(', ')} close(s) sans humain.` : ''
    if (!deja) {
      const motif = `Blocage clos sans attente le ${iso} : tâche n°${t.id} « ${t.titre || 'sans titre'} » bloquée après ${attempts} reprise(s) (${reason}).${escaladesTexte} Clôture décidée par Taizi sans attente humaine.`
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau,
        action: 'clore_bloquee', cible: 'tache:' + t.id, cible_label: 'Tâche n°' + t.id, ref_tache: t.id,
        motif,
        declencheur: { tache: t.id, etat: 'bloquee', raison: reason, tentatives: attempts, maxTentatives: max, bureau, escaladesOuvertes: escaladeIds, escalade_etat_ouverte: escaladeOuverte },
        avant: { etat: 'bloquee' }, apres: { etat: 'rejetee' },
        effet: { tache: t.id, etat: 'rejetee', clos_le: iso, motif: reason, tentatives: attempts, escalades_closes: escaladeIds, escalade_etat_close: escaladeOuverte },
      })
      out.clotures.push(dec)
    }
    const rapport = `${String(t.rapport || '').trim()}${t.rapport ? '\n' : ''}Blocage clos sans attente le ${iso} : ${reason}${escaladesTexte}`.trim().slice(0, 4000)
    await autonomieRun(db, "UPDATE ville_edict_taches SET etat='rejetee',rapport=?,maj=? WHERE id=? AND etat='bloquee'", rapport, now, t.id)
    await villeEdictTrace(db, t.id, 'taizi', 'cloture', `Blocage clos sans attente le ${iso} : tâche n°${t.id} — ${reason}.${escaladesTexte}`, 0).catch(() => {})
    if (escaladeIds.length || escaladeOuverte) {
      for (const eid of escaladeIds) {
        await autonomieRun(db, "UPDATE ville_autonomie_decisions SET statut='close_sans_humain',maj=? WHERE id=? AND statut='escaladee'", now, eid)
      }
      if (escaladeOuverte) {
        await villeAutonomieSetEtat(db, 'escalade', { ...escEtat, statut: 'close_sans_humain', clos_at: now, clos_iso: iso, clos_par: 'taizi', tache: t.id })
      }
      if (deja) {
        const decEsc = await villeAutonomieLog(db, {
          cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau,
          action: 'clore_escalade', cible: 'escalade:tache:' + t.id, cible_label: 'Escalade de la tâche n°' + t.id, ref_tache: t.id,
          motif: `Escalade(s) ouverte(s) de la tâche n°${t.id} close(s) sans attente humaine le ${iso} par Taizi : ${reason}.`,
          declencheur: { tache: t.id, etat: 'bloquee', escaladesOuvertes: escaladeIds, escalade_etat_ouverte: escaladeOuverte },
          avant: { escalades: 'escaladee' }, apres: { escalades: 'close_sans_humain' },
          effet: { tache: t.id, escalades_closes: escaladeIds, escalade_etat_close: escaladeOuverte, clos_le: iso },
        })
        out.clotures.push(decEsc)
      }
    }
  }
  // Aucune escalade à Jules ouverte ne survit à la clôture sans humain, même si sa
  // tâche n'est plus bloquée dans la table Édict (tâche absente ou déjà terminale).
  const restantes = (await sql(db, "SELECT id,ref_tache,motif FROM ville_autonomie_decisions WHERE action='escalader_jules' AND statut='escaladee' ORDER BY id").all()).results || []
  for (const e of restantes) {
    await autonomieRun(db, "UPDATE ville_autonomie_decisions SET statut='close_sans_humain',maj=? WHERE id=? AND statut='escaladee'", now, e.id)
    const iso = new Date(now).toISOString()
    const decEsc = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau: null,
      action: 'clore_escalade', cible: 'escalade:' + e.id, cible_label: 'Escalade à Jules n°' + e.id, ref_tache: e.ref_tache ?? null,
      motif: `Escalade à Jules n°${e.id} close sans attente humaine le ${iso} par Taizi : la tâche n°${e.ref_tache ?? '—'} n'est plus bloquée ou n'exige aucune action humaine.`,
      declencheur: { escalade: e.id, tache: e.ref_tache ?? null, motifEscalade: e.motif || null },
      avant: { statut: 'escaladee' }, apres: { statut: 'close_sans_humain' },
      effet: { escalade: e.id, statut: 'close_sans_humain', clos_le: iso, tache: e.ref_tache ?? null },
    })
    out.clotures.push(decEsc)
  }
  const escFin = await villeAutonomieGetEtat(db, 'escalade', null)
  if (escFin && escFin.statut === 'ouverte') {
    await villeAutonomieSetEtat(db, 'escalade', { ...escFin, statut: 'close_sans_humain', clos_at: now, clos_iso: new Date(now).toISOString(), clos_par: 'taizi' })
  }
  // Tâches d'agent bloquées : clôture datée par Taizi, l'agent et le bureau restent
  // intacts pour le travail suivant ; l'état terminal « annulee » ne réclame personne.
  const blockedAgents = (await sql(db, "SELECT id,ordre,titre,agent,bureau,zone,source,motif,maj,fin FROM ville_taches_agents WHERE etat='bloquee' ORDER BY maj ASC, id ASC").all()).results || []
  for (const row of blockedAgents) {
    const key = `cloture_agent:${row.id}:${row.maj || 0}`
    if (await villeAutonomieGetEtat(db, key)) continue
    await villeAutonomieSetEtat(db, key, { at: now, tache_agent: row.id })
    const iso = new Date(now).toISOString()
    const z = (() => { try { return autonomieParse(row.zone, {}) || {} } catch { return {} } })()
    const raison = String(row.motif || 'motif non renseigné').slice(0, 300)
    const motif = `Blocage clos sans attente le ${iso} : tâche agent n°${row.id} « ${row.titre || 'sans titre'} » (${row.agent || '—'}, bureau ${row.bureau || '—'}) — ${raison}. Clôture décidée par Taizi sans attente humaine.`
    const dec = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau: row.bureau || null,
      action: 'clore_bloquee', cible: 'tache_agent:' + row.id, cible_label: row.titre || ('Tâche agent n°' + row.id),
      ref_tache: row.ordre ?? null, ref_zone: z.key || null, motif,
      declencheur: { tache_agent: row.id, tache: row.ordre ?? null, agent: row.agent || null, bureau: row.bureau || null, etat: 'bloquee', raison },
      avant: { etat: 'bloquee' }, apres: { etat: 'annulee' },
      effet: { tache_agent: row.id, etat: 'annulee', clos_le: iso, motif: raison },
    })
    await autonomieRun(db, 'UPDATE ville_taches_agents SET etat=?,motif=?,maj=? WHERE id=? AND etat=?',
      'annulee', `${raison} · clos sans attente le ${iso}`.slice(0, 500), now, row.id, 'bloquee')
    if (row.ordre != null) await villeEdictTrace(db, row.ordre, 'taizi', 'cloture', motif, 0).catch(() => {})
    out.agents.push(dec)
  }
  return out
}

// ── Audit réel des attentes : chaque ligne dit pourquoi une tâche attend et si elle
// dépend encore d'un humain. Aucun chiffre n'est déduit : tout vient des tables réelles.
async function villeAutonomieAttentes(db) {
  const now = Date.now()
  const safeRows = async (q, ...p) => { try { return (await sql(db, q, ...p).all()).results || [] } catch { return [] } }
  const items = []
  const add = (categorie, humaine, raison, extra = {}) => {
    items.push({ categorie, humaine: Boolean(humaine), raison, ...extra })
  }
  const rules = await villeEdictRules(db).catch(() => ({}))
  const maxTentatives = Number(rules.maxReplanifications)
  const blockedEdict = await safeRows("SELECT id,titre,etat,maj,rapport FROM ville_edict_taches WHERE etat='bloquee' ORDER BY id")
  for (const t of blockedEdict) {
    const attempts = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE ref_tache=? AND action IN ('relancer','redistribuer')", t.id))?.n || 0)
    const repriseAuto = Number.isFinite(maxTentatives) && attempts < maxTentatives
    add('taches_edict_bloquees', false, repriseAuto
      ? `tâche Édict bloquée n°${t.id} : reprise automatique ${attempts}/${maxTentatives} encore possible, aucune action humaine requise`
      : `tâche Édict bloquée n°${t.id} : reprises épuisées (${attempts}/${Number.isFinite(maxTentatives) ? maxTentatives : '—'}), clôture automatique sans humain par Taizi`,
      { table: 'ville_edict_taches', id: t.id, titre: t.titre || null, etat: t.etat, tentative: attempts, maxTentatives: Number.isFinite(maxTentatives) ? maxTentatives : null })
  }
  const blockedAgents = await safeRows("SELECT id,titre,agent,bureau,motif,etat FROM ville_taches_agents WHERE etat='bloquee' ORDER BY id")
  for (const t of blockedAgents) add('taches_agents_bloquees', false, `tâche agent bloquée n°${t.id} (${t.agent || '—'}) : clôture automatique sans humain par Taizi`, { table: 'ville_taches_agents', id: t.id, titre: t.titre || null, agent: t.agent || null, bureau: t.bureau || null, motif: t.motif || null })
  const pendingApprovals = await safeRows("SELECT a.id,a.personnage,a.action,a.at,a.payload,t.id AS tache_id,t.title AS tache_titre,t.status AS tache_status FROM ville_approbations a LEFT JOIN ville_taches t ON t.id=CAST(json_extract(a.payload,'$.taskId') AS INTEGER) WHERE a.status='pending' ORDER BY a.id")
  for (const a of pendingApprovals) add('approbations_taches_en_attente', true, `approbation humaine pendante n°${a.id} (${a.action}) pour la tâche planifiée n°${a.tache_id ?? '—'} « ${a.tache_titre || '—'} » (${a.personnage || '—'})`, { table: 'ville_approbations', id: a.id, personnage: a.personnage, action: a.action, tache: a.tache_id ?? null, titre: a.tache_titre || null, statut_tache: a.tache_status || null, ageMs: now - Number(a.at || now) })
  const pendingScheduled = await safeRows("SELECT t.id,t.personnage,t.title,t.status,t.due,t.created FROM ville_taches t WHERE t.status='pending' ORDER BY t.id")
  for (const t of pendingScheduled) add('taches_planifiees_en_attente', true, `tâche planifiée n°${t.id} « ${t.title || '—'} » (${t.personnage || '—'}) en statut pending, en attente de validation`, { table: 'ville_taches', id: t.id, personnage: t.personnage || null, titre: t.title || null, statut: t.status, ageMs: now - Number(t.created || now) })
  const sensibles = await safeRows("SELECT id,at,agent,bureau,action,cible,motif,danger,montant,statut FROM ville_approbations_sensibles WHERE statut='en_attente' ORDER BY id")
  for (const a of sensibles) add('approbations_sensibles_en_attente', true, `action sensible n°${a.id} en attente d'approbation humaine : ${a.action} (${a.danger || 'danger'}) par ${a.agent || '—'} — ${a.motif || '—'}`, { table: 'ville_approbations_sensibles', id: a.id, agent: a.agent || null, action: a.action, cible: a.cible || null, danger: a.danger || null, montant: a.montant ?? null, ageMs: now - Number(a.at || now) })
  const esc = await villeAutonomieGetEtat(db, 'escalade', null)
  if (esc && esc.statut === 'ouverte') {
    add('escalades_ouvertes', true, `escalade ouverte à Jules sur la tâche n°${esc.tache ?? '—'} : aucune clôture sans humain encore appliquée`, { table: 'ville_autonomie_etat', cle: 'escalade', tache: esc.tache ?? null, motif: esc.motif || null })
  }
  const escDecisions = await safeRows("SELECT d.id,d.ref_tache,d.motif,d.at,t.etat AS tache_etat FROM ville_autonomie_decisions d LEFT JOIN ville_edict_taches t ON t.id=d.ref_tache WHERE d.action='escalader_jules' AND d.statut='escaladee' ORDER BY d.id")
  for (const d of escDecisions) add('escalades_ouvertes', true, `décision escalader_jules n°${d.id} toujours ouverte sur la tâche n°${d.ref_tache ?? '—'} (${d.tache_etat || 'absente'}) : ${d.motif || '—'}`, { table: 'ville_autonomie_decisions', id: d.id, tache: d.ref_tache ?? null })
  const categories = {}
  for (const it of items) {
    if (!categories[it.categorie]) categories[it.categorie] = { n: 0, humaine: 0, raisons: [] }
    categories[it.categorie].n++
    if (it.humaine) categories[it.categorie].humaine++
    if (it.raison && !categories[it.categorie].raisons.includes(it.raison) && categories[it.categorie].raisons.length < 8) categories[it.categorie].raisons.push(it.raison)
  }
  return { ok: true, at: now, total: items.length, humaine: items.filter(i => i.humaine).length, automatique: items.filter(i => !i.humaine).length, categories, items: items.slice(0, 200) }
}

// ── Résolution autonome des attentes d'approbation : aucune tâche ne reste suspendue
// à un humain. Une tâche planifiée valide est activée, une action sensible est refusée
// (jamais exécutée sans humain), chaque résolution est journalisée avec sa mesure.
async function villeAutonomieResoudreAttentes(db, { cycleId = null, now = Date.now() } = {}) {
  const out = { approuvees: [], refusees: [], sensibles: [] }
  const approvals = (await sql(db, "SELECT * FROM ville_approbations WHERE status='pending' ORDER BY id").all().results || [])
  for (const a of approvals) {
    const payload = autonomieParse(a.payload, {}) || {}
    const taskId = Number(payload.taskId)
    const task = Number.isFinite(taskId) ? await autonomieFirst(db, 'SELECT id,title,status,personnage FROM ville_taches WHERE id=?', taskId) : null
    const valide = Boolean(task && task.status === 'pending' && String(task.title || payload.title || '').trim())
    if (valide) {
      await autonomieRun(db, "UPDATE ville_taches SET status='active',due=? WHERE id=? AND status='pending'", now, taskId)
      await autonomieRun(db, "UPDATE ville_approbations SET status='approved',decided=? WHERE id=?", now, a.id)
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau: null, action: 'approuver_tache',
        cible: 'tache:' + taskId, cible_label: task.title || payload.title || ('Tâche n°' + taskId),
        motif: `Tâche planifiée n°${taskId} « ${task.title || payload.title || '—'} » (${task.personnage || a.personnage || '—'}) activée sans attente humaine : demande d'approbation n°${a.id} conforme (tâche pending, titre réel).`,
        declencheur: { approbation: a.id, tache: taskId, personnage: task.personnage || a.personnage || null, titre: task.title || null, statutAvant: 'pending' },
        avant: { approbation: 'pending', tache: 'pending' }, apres: { approbation: 'approved', tache: 'active' },
        effet: { approbation: a.id, statutApprobation: 'approved', tache: taskId, statutTache: 'active' },
      })
      out.approuvees.push(dec)
    } else {
      await autonomieRun(db, "UPDATE ville_approbations SET status='rejected',decided=? WHERE id=?", now, a.id)
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau: null, action: 'refuser_approbation',
        cible: 'approbation:' + a.id, cible_label: payload.title || ('Approbation n°' + a.id),
        motif: `Approbation n°${a.id} refusée sans attente humaine : aucune tâche pending réelle ne correspond (tâche ${Number.isFinite(taskId) ? 'n°' + taskId : 'absente'}${task ? ' en statut ' + task.status : ''}).`,
        declencheur: { approbation: a.id, personnage: a.personnage || null, tache: Number.isFinite(taskId) ? taskId : null, statutTache: task?.status || null, titre: payload.title || null },
        avant: { approbation: 'pending' }, apres: { approbation: 'rejected' },
        effet: { approbation: a.id, statutApprobation: 'rejected', tache: Number.isFinite(taskId) ? taskId : null, statutTache: task?.status || null },
        statut: 'refusee',
      })
      out.refusees.push(dec)
    }
  }
  const sensibles = (await sql(db, "SELECT * FROM ville_approbations_sensibles WHERE statut='en_attente' ORDER BY id").all().results || [])
  for (const s of sensibles) {
    const resultat = `Refusée sans attente humaine par Taizi : action sensible « ${s.action} » (${s.danger || 'danger'}${s.montant != null ? ', montant ' + s.montant : ''}), aucune exécution sans humain.`
    await autonomieRun(db, "UPDATE ville_approbations_sensibles SET statut='refusee',decide_par='taizi',decide_at=?,resultat=?,maj=? WHERE id=? AND statut='en_attente'", now, resultat, now, s.id)
    const dec = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', bureau: s.bureau || null, action: 'refuser_approbation',
      cible: 'approbation_sensible:' + s.id, cible_label: s.cible || s.action || ('Approbation n°' + s.id),
      motif: `Action sensible n°${s.id} (${s.action}, ${s.danger || 'danger'}) de ${s.agent || '—'} refusée sans attente humaine : ${s.motif || '—'}. Aucune commande exécutée.`,
      declencheur: { approbation: s.id, agent: s.agent || null, action: s.action, cible: s.cible || null, danger: s.danger || null, montant: s.montant ?? null, motif: s.motif || null },
      avant: { statut: 'en_attente' }, apres: { statut: 'refusee' },
      effet: { approbation: s.id, statut: 'refusee', executee: false, decidePar: 'taizi' },
      statut: 'refusee',
    })
    out.sensibles.push(dec)
  }
  const esc = await villeAutonomieGetEtat(db, 'escalade', null)
  if (esc && esc.statut === 'ouverte') {
    const t = esc.tache ? await autonomieFirst(db, 'SELECT etat FROM ville_edict_taches WHERE id=?', esc.tache) : null
    if (!t || t.etat !== 'bloquee') {
      await villeAutonomieSetEtat(db, 'escalade', { ...esc, statut: 'close_sans_humain', clos_at: now, clos_iso: villeAutonomieIso(now) })
    }
  }
  return out
}

async function villeRhCampagne(db, env, ctx = {}) {
  const now = Date.now()
  const needs = ctx.needs || await villeAutonomieBesoins(db, ctx)
  // Libu HR décide à partir des besoins réels via le modèle ; sans réponse, aucun acte RH n'est inventé.
  // Les sanctions déjà appliquées lui sont données comme faits à constater : le texte de sa
  // décision reste produit par le modèle, jamais remplacé par un texte figé.
  const rhRole = await villeEdictRole(db, 'libu_hr').catch(() => null)
  const sanctionsDeja = await villeRhSanctionsAppliqueesListe(db).catch(() => [])
  const faitsSanctions = sanctionsDeja.length
    ? ` Sanctions déjà appliquées, à constater sans les relancer : ${sanctionsDeja.slice(0, 12).map(s => `${s.nom} (${s.agent}) — faute ${s.faute}, par ${s.par}${s.at ? ' le ' + villeAutonomieIso(s.at) : ''}`).join(' ; ')}.`
    : ''
  const rhDecision = await villeEdictModel(db, env, null, 'libu_hr',
    `Campagne RH réelle. Besoins mesurés : ${JSON.stringify({ missionsSansAgent: (needs.missionsSansAgent || []).length, tachesBloquees: (needs.tachesBloquees || []).length, profilsInutilises: (needs.profilsInutilises || []).length, agents: needs.agentsCount, capAgents: needs.capAgents })}.${faitsSanctions} Décide en une ou deux phrases factuelles les actes RH utiles, sans inventer de chiffre.`,
    `Directive de libu_hr : ${rhRole?.directive || ''}`, 'autonome', { sansBudget: true })
  let rhText = String(rhDecision.text || '').trim()
  let modeleEchec = null
  if (!rhDecision.ok || !rhText) {
    const iso = new Date(now).toISOString()
    modeleEchec = `Échec daté ${iso} : libu_hr n'a pas produit de décision RH — ${rhDecision.error || 'réponse vide'}.`
    await villeAutonomieLog(db, {
      cycle: ctx.cycleId || null, at: now, acteur: 'libu_hr', categorie: 'rh', action: 'echec_modele',
      cible: 'campagne_rh', cible_label: 'Campagne RH', motif: modeleEchec.slice(0, 400), statut: 'refusee',
      declencheur: { modele: rhDecision.model || null, missionsSansAgent: (needs.missionsSansAgent || []).length, mesuresEnAttente: needs.pendingMeasures, tachesBloquees: (needs.tachesBloquees || []).length },
      avant: { decisions: 0 }, apres: { decisions: 0 }, effet: { decisions: 0, echec_modele: true },
    }).catch(() => {})
    // La mécanique RH ne dépend pas du modèle : les actes mesurés sont appliqués et
    // le texte factuel ci-dessous est la décision réellement écrite, sans invention.
    rhText = `Décision RH issue des mesures réelles : ${(needs.missionsSansAgent || []).length} mission(s) sans agent, ${needs.pendingMeasures} mesure(s) en attente, ${(needs.profilsInutilises || []).length} profil(s) inutilisé(s), ${(needs.tachesBloquees || []).length} tâche(s) bloquée(s), ${needs.approvalsEnAttente} approbation(s) en attente.`
  }
  await villeAutonomieLog(db, {
    cycle: ctx.cycleId || null, at: now, acteur: 'libu_hr', categorie: 'rh', action: 'decider',
    cible: 'campagne_rh', cible_label: 'Campagne RH', motif: rhText.slice(0, 400), statut: 'appliquee',
    declencheur: { modele: rhDecision.model || null, modeleEchec, missionsSansAgent: (needs.missionsSansAgent || []).length, mesuresEnAttente: needs.pendingMeasures, tachesBloquees: (needs.tachesBloquees || []).length, profilsInutilises: (needs.profilsInutilises || []).length, approbationsEnAttente: needs.approvalsEnAttente, sanctionsDejaAppliquees: sanctionsDeja.length },
    avant: { besoins: true }, apres: { decision: 'campagne' }, effet: { campagne: true, modele: rhDecision.model || null, modeleEchec },
  }).catch(() => {})
  // Campagne RH complète : notation, sanctions, promotions, affectations, mutations,
  // renforts (agent, sous-agent ou robot), clôture sans attente et résolution des approbations.
  const evaluation = await villeRhEvaluer(db, { cycleId: ctx.cycleId || null, now })
  const affectation = await villeRhAffecter(db, needs, { cycleId: ctx.cycleId || null, now })
  const renfort = await villeRhRenfort(db, env, needs, { cycleId: ctx.cycleId || null, now })
  // Un agent recruté sur une mission ou une file a déjà livré son premier livrable
  // réel : il est noté et sa progression mesurée dans le même cycle, sans attendre
  // un tour de plus. Les autres agents n'ont rien de neuf : la seconde notation est vide.
  const evaluation2 = (renfort.created || []).some(x => (x.livraisons || []).length > 0)
    ? await villeRhEvaluer(db, { cycleId: ctx.cycleId || null, now: Date.now() })
    : { notes: [], promotions: [], sanctions: [], constats: [] }
  const cloture = await villeAutonomieCloreBloquees(db, { cycleId: ctx.cycleId || null, now }).catch(() => ({ clotures: [], agents: [] }))
  const attentes = await villeAutonomieResoudreAttentes(db, { cycleId: ctx.cycleId || null, now }).catch(() => ({ approuvees: [], refusees: [], sensibles: [] }))
  const decisions = [
    ...evaluation.notes, ...evaluation.sanctions, ...evaluation.promotions,
    ...evaluation2.notes, ...evaluation2.sanctions, ...evaluation2.promotions,
    ...affectation.mutations, ...affectation.affectations, ...renfort.refus, ...renfort.creations,
    ...cloture.clotures, ...cloture.agents, ...attentes.approuvees, ...attentes.refusees, ...attentes.sensibles,
  ]
  return {
    ok: true, at: now, cycleId: ctx.cycleId || null, needs,
    notes: evaluation.notes.length + evaluation2.notes.length,
    promotions: evaluation.promotions.length + evaluation2.promotions.length,
    sanctions: evaluation.sanctions.length + evaluation2.sanctions.length,
    affectations: affectation.affectations.length, mutations: affectation.mutations.length,
    creations: renfort.created, refus: renfort.refus.length,
    clotures: cloture.clotures.length, cloturesAgents: cloture.agents.length,
    attentes: { approuvees: attentes.approuvees.length, refusees: attentes.refusees.length, sensibles: attentes.sensibles.length },
    decisions,
  }
}

// ── Reprise après redémarrage : tâches sans suite relancées, redistribuées ou escaladées ──
async function villeAutonomieReprendre(db, env, { cycleId = null, running, now = Date.now() } = {}) {
  const out = { resumed: [], relances: [], escalades: [] }
  const rules = await villeEdictRules(db)
  const maxRetries = Math.max(1, Number(rules.maxReplanifications) || 0)
  const delaiReprise = (await villeAutonomieDelaiReprise(db)) ?? 0
  const runSet = running || (globalThis.__villeEdictEnCours ||= new Set())
  const stale = (await sql(db, "SELECT id,ordre,etat,maj,cree,plan FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','attribuee','decoupee','en_cours') AND maj < ? ORDER BY id", now - delaiReprise).all()).results
  for (const t of stale) {
    if (runSet.has(villeEdictCle(db, t.id))) continue
    const key = `reprise:${t.id}:${t.maj}`
    const seen = await villeAutonomieGetEtat(db, key)
    if (seen) continue
    await villeAutonomieSetEtat(db, key, { at: now })
    out.resumed.push(t.id)
    const dec = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'taizi', categorie: 'delegation', action: 'relancer',
      cible: 'tache:' + t.id, cible_label: 'Tâche n°' + t.id, ref_tache: t.id,
      motif: `Tâche n°${t.id} sans suite depuis ${Math.round((now - Number(t.maj || now)) / 1000)} s (état ${t.etat}) : relance automatique par Taizi.`,
      declencheur: { tache: t.id, etat: t.etat, ageMs: now - Number(t.maj || now), cree: t.cree || null },
      avant: { etat: t.etat }, apres: { etat: 'relance' },
      effet: { tache: t.id, etatAvant: t.etat, relance: true, par: 'taizi' },
    })
    out.relances.push(dec)
    await villeEdictTrace(db, t.id, 'taizi', 'relance', dec.motif, 0).catch(() => {})
    const lots = autonomieParse(t.plan, [])
    const cahierAttribue = t.etat === 'attribuee' && Array.isArray(lots) && lots.some(l => l?.cahier && l.etat === 'attribue')
    if (cahierAttribue && typeof villeEdictLotsPlanifier === 'function') villeEdictLotsPlanifier(db, env, t.id)
    else setTimeout(() => { villeEdictRunSafe(db, env, t.id, t.ordre).catch(() => {}) }, 0)
  }
  const roles = await villeEdictRoles(db).catch(() => [])
  const eqReprise = await villeEquipeMap(db)
  const shangshu = roles.find(r => r.id === 'shangshu')
  const allowed = new Set(shangshu?.peutParlerA || [])
  const blocked = (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan,resultats,rapport FROM ville_edict_taches WHERE etat='bloquee' ORDER BY maj ASC, id ASC").all()).results
  for (const t of blocked) {
    const attemptsRow = await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE ref_tache=? AND action IN ('relancer','redistribuer')", t.id)
    const attempts = Number(attemptsRow?.n || 0)
    const planItems = autonomieParse(t.plan, [])
    const resultats = autonomieParse(t.resultats, [])
    const failed = Array.isArray(resultats) ? resultats.filter(r => r && r.ok === false) : []
    const failedRoles = failed.map(r => r.role).filter(Boolean)
    const reason = failed.map(r => r.texte).filter(Boolean).join(' ; ').slice(0, 300) || String(t.rapport || '').slice(0, 300) || 'aucune trace de résultat'
    const bureau = failedRoles[0] ? roles.find(r => r.id === failedRoles[0])?.office || null : null
    // Une escalade ouverte n'empêche jamais une reprise automatique encore possible :
    // seule l'épuisement réel des tentatives (attempts >= maxRetries) arrête la relance.
    if (attempts < maxRetries) {
      let redistributed = false, vers = null, de = null
      if (Array.isArray(planItems) && failedRoles.length) {
        for (const role of failedRoles) {
          const oldRole = roles.find(r => r.id === role)
          if (!oldRole) continue
          const alt = roles.find(r => r.id !== role && r.office === oldRole.office && allowed.has(r.id) && eqReprise.get(r.id)?.statut === 'actif' && !planItems.some(p => p.role === r.id))
          if (!alt) continue
          for (const item of planItems) if (item.role === role) item.role = alt.id
          redistributed = true; vers = alt.id; de = role
          break
        }
      }
      const action = redistributed ? 'redistribuer' : 'relancer'
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: redistributed ? 'shangshu' : 'taizi', categorie: 'delegation', bureau,
        action, cible: 'tache:' + t.id, cible_label: 'Tâche n°' + t.id, ref_tache: t.id,
        motif: redistributed
          ? `Tâche n°${t.id} bloquée sur ${de} (${reason}) : redistribuée à ${vers}, même bureau, tentative ${attempts + 1}/${maxRetries}.`
          : `Tâche n°${t.id} bloquée (${reason}) : relance ${attempts + 1}/${maxRetries} par Taizi.`,
        declencheur: { tache: t.id, etat: 'bloquee', raison: reason, tentatives: attempts, maxTentatives: maxRetries, roleEchoue: de, roleRedistribue: vers, bureau, derniersResultats: failed.slice(0, 3).map(r => ({ role: r.role || null, ok: false, texte: String(r.texte || '').slice(0, 160) })) },
        avant: { etat: 'bloquee', plan: planItems.map(p => ({ role: p.role, titre: p.titre })) },
        apres: { etat: 'recue', roleRedistribue: vers, tentative: attempts + 1 },
        effet: { tache: t.id, etat: 'recue', action, roleEchoue: de, roleRedistribue: vers, tentative: attempts + 1 },
      })
      if (redistributed) {
        await autonomieRun(db, 'UPDATE ville_edict_taches SET plan=? WHERE id=?', JSON.stringify(planItems), t.id)
        await villeEdictTrace(db, t.id, 'shangshu', 'distribution', `Redistribution ${de} → ${vers} après blocage.`, 0).catch(() => {})
      } else {
        await villeEdictTrace(db, t.id, 'taizi', 'retour', `Relance après blocage : ${reason}`, 0).catch(() => {})
      }
      await sql(db, "UPDATE ville_edict_taches SET etat='recue',maj=? WHERE id=?", now, t.id).run()
      out.resumed.push(t.id)
      out.relances.push(dec)
      setTimeout(() => { villeEdictRunSafe(db, env, t.id, t.ordre).catch(() => {}) }, 0)
    }
    // Reprises épuisées : aucune escalade humaine. La clôture datée sans attente est
    // écrite par la campagne RH (clore_bloquee) avec le motif réel du blocage.
  }
  return out
}

// ── Vue API : décisions, cycles, RH, besoins, escalades ──
const AUTONOMIE_ETAPES = [
  { id: 'mesure', label: 'Mesure', actions: ['mesurer'] },
  { id: 'besoin', label: 'Besoin', actions: ['constater_besoin', 'choisir_zone', 'constater'] },
  { id: 'decision', label: 'Décision', actions: ['deleguer', 'approuver', 'distribuer', 'creer_mission', 'ouvrir_projet'] },
  { id: 'recrutement', label: 'Recrutement ou commande', actions: ['recruter', 'creer_sous_agent', 'commander_robot'] },
  { id: 'execution', label: 'Exécution', actions: [] },
  { id: 'livraison', label: 'Livraison', actions: [] },
  { id: 'notation', label: 'Notation', actions: ['noter'] },
  { id: 'progression', label: 'Progression', actions: ['promouvoir', 'sanctionner'] },
]

function villeAutonomieDecisionView(r) {
  const avant = autonomieParse(r.avant, null)
  const apres = autonomieParse(r.apres, null)
  const effet = autonomieParse(r.effet, null) ?? apres
  return {
    id: r.id, cycle: r.cycle, at: r.at, at_iso: villeAutonomieIso(r.at), acteur: r.acteur, acteur_nom: r.acteur_nom, categorie: r.categorie,
    categorie_label: AUTONOMIE_CATEGORIE_LABELS[r.categorie] || r.categorie || '—', bureau: r.bureau,
    bureau_label: autonomieOfficeLabel(r.bureau), action: r.action, action_label: AUTONOMIE_ACTION_LABELS[r.action] || r.action,
    cible: r.cible, cible_label: r.cible_label, motif: r.motif,
    declencheur: autonomieParse(r.declencheur, null), avant, apres, effet,
    ref_tache: r.ref_tache, ref_mission: r.ref_mission, ref_projet: r.ref_projet, ref_zone: r.ref_zone,
    ref_livraison: r.ref_livraison, statut: r.statut,
  }
}

// La boucle réelle, étape par étape : seules les traces écrites en base sont reprises.
// Un total ou une dernière trace absente reste null (« — » à l’écran), jamais inventé.
async function villeAutonomieBoucle(db, decisions) {
  const actionCounts = new Map()
  try {
    for (const r of (await sql(db, 'SELECT action, COUNT(*) n FROM ville_autonomie_decisions GROUP BY action').all()).results || []) {
      actionCounts.set(r.action, Number(r.n) || 0)
    }
  } catch {}
  const latestByActions = actions => actions.length ? (decisions.find(d => actions.includes(d.action)) || null) : null
  const decisionTrace = d => d ? {
    at: d.at, at_iso: d.at_iso || villeAutonomieIso(d.at), acteur: d.acteur || null, acteur_nom: d.acteur_nom || d.acteur || null,
    action: d.action || null, motif: d.motif || null, cible: d.cible ?? null, cible_label: d.cible_label || null,
  } : null
  const etape = (def, extra = {}) => {
    const total = extra.total !== undefined ? extra.total
      : def.actions.length ? def.actions.reduce((n, a) => n + (actionCounts.get(a) || 0), 0) : null
    const dernier = extra.dernier !== undefined ? extra.dernier : decisionTrace(latestByActions(def.actions))
    return { id: def.id, label: def.label, total, dernier: dernier || null }
  }
  const lastTask = await autonomieFirst(db, 'SELECT id,titre,agent,etat,maj,fin FROM ville_taches_agents ORDER BY id DESC LIMIT 1')
  const taskCount = Number((await autonomieFirst(db, 'SELECT COUNT(*) n FROM ville_taches_agents'))?.n ?? 0)
  const lastLiv = await autonomieFirst(db, 'SELECT id,theme,unite,agent,bureau,at FROM ville_livraisons ORDER BY at DESC, id DESC LIMIT 1')
  const livCount = Number((await autonomieFirst(db, 'SELECT COUNT(*) n FROM ville_livraisons'))?.n ?? 0)
  const lastTaskAt = lastTask ? Number(lastTask.fin || lastTask.maj) || null : null
  const lastLivAt = lastLiv ? Number(lastLiv.at) || null : null
  const etapes = AUTONOMIE_ETAPES.map(def => {
    if (def.id === 'execution') return etape(def, {
      total: taskCount,
      dernier: lastTask ? {
        at: lastTaskAt, at_iso: villeAutonomieIso(lastTaskAt), acteur: lastTask.agent || null, acteur_nom: lastTask.agent || null,
        action: 'executer', motif: `${lastTask.titre || 'Tâche agent'} · ${lastTask.etat || '—'}`,
        cible: 'tache_agent:' + lastTask.id, cible_label: lastTask.titre || ('Tâche agent n°' + lastTask.id),
      } : null,
    })
    if (def.id === 'livraison') return etape(def, {
      total: livCount,
      dernier: lastLiv ? {
        at: lastLivAt, at_iso: villeAutonomieIso(lastLivAt), acteur: lastLiv.agent || null, acteur_nom: lastLiv.agent || null,
        action: 'livrer', motif: `${lastLiv.unite || '—'} · ${lastLiv.theme || '—'} · ${lastLiv.id}`,
        cible: lastLiv.id, cible_label: lastLiv.id,
      } : null,
    })
    return etape(def)
  })
  return { etapes }
}

async function villeAutonomieVue(db) {
  const now = Date.now()
  await villeHierarchyEnsure(db).catch(() => {})
  const decisions = (await sql(db, 'SELECT * FROM ville_autonomie_decisions ORDER BY id DESC LIMIT 600').all().results || []).map(villeAutonomieDecisionView)
  const cycles = (await sql(db, 'SELECT * FROM ville_autonomie_cycles ORDER BY id DESC LIMIT 20').all().results || []).map(r => ({
    ...r, donnees: autonomieParse(r.donnees, null),
  }))
  const affectations = (await sql(db, `SELECT a.*, p.data AS personnage FROM ville_autonomie_affectations a LEFT JOIN ville_personnages p ON p.id=a.agent ORDER BY a.id DESC LIMIT 40`).all().results || []).map(r => {
    const ch = autonomieParse(r.personnage, {})
    return { id: r.id, mission: r.mission, agent: r.agent, agent_nom: ch.name || r.agent, role: r.role, bureau: r.bureau, bureau_label: autonomieOfficeLabel(r.bureau), projet: r.projet, motif: r.motif, cycle: r.cycle, at: r.at, statut: r.statut, fin: r.fin }
  })
  const hrAgents = (await getPersonnages(db).catch(() => [])).filter(c => c.kind !== 'robot').map(c => {
    const hr = villeRhEtatLire(c)
    const office = autonomieEffectiveOffice(c)
    return { id: c.id, name: c.name || c.id, role: c.role || '', office, bureau_label: autonomieOfficeLabel(office), chef: Boolean(c.chef), grade: hr.grade, xp: hr.xp, note: hr.note, evaluations: hr.evaluations, sanctions: hr.sanctions.length, affectation: hr.affectation, derMouvement: hr.mouvements.at(-1) || null, actif: c.actif === true, retire: c.retire === true, mission: c.mission || null, missionLabel: c.missionLabel || null }
  }).sort((a, b) => Number(b.actif) - Number(a.actif) || b.xp - a.xp || b.grade - a.grade || String(a.id).localeCompare(String(b.id)))
  const orch = await villeOrchestrationVue(db).catch(() => null)
  const livraisonsNeufs24h = orch?.livraisonsNeufs24h || []
  const escalades = decisions.filter(d => d.action === 'escalader_jules' || d.statut === 'escaladee')
  let besoins = null
  try {
    const n = await villeAutonomieBesoins(db, {})
    besoins = {
      at: n.at, agents: n.agentsCount, robots: n.robotsCount, plafondAgents: n.capAgents, plafondRobots: n.capRobots,
      coutAgent: n.coutAgent, coutSousAgent: n.coutSousAgent, coutRobot: n.coutRobot,
      mesuresEnAttente: n.pendingMeasures, zonesEnAttente: n.pendingZones, pays: n.pendingCountries, themes: n.pendingThemes,
      missionsSansAgent: n.missionsSansAgent.length, tachesBloquees: n.tachesBloquees.length, fileEnAttente: n.fileEnAttente.length,
      tachesHierarchieTotal: n.tachesHierarchieTotal,
      tachesHierarchieOuvertes: n.tachesHierarchieOuvertes,
      tachesHierarchiePlanifiees: n.tachesHierarchiePlanifiees,
      tachesHierarchieExecutables: n.fileEnAttente.filter(t => t.executable).length,
      tachesHierarchieParBureau: n.tachesHierarchieParBureau || {},
      sousTachesHierarchiePlanifiees: n.sousTachesHierarchiePlanifiees || 0,
      approbationsEnAttente: n.approvalsEnAttente, profilsInutilises: n.profilsInutilises.length,
      bureaux: n.bureaux.map(b => ({ id: b.id, label: b.label, budget: b.budget, depense: b.depense, budgetRestant: b.budgetRestant, agents: b.agents, profilsInutilises: b.profilsInutilises, besoins: b.besoins, score: b.score, mesuresParRole: b.mesuresParRole })),
    }
  } catch (e) { besoins = { error: String(e?.message || e) } }
  if (besoins && orch?.besoins) {
    besoins.tachesAgentsOuvertes = orch.besoins.tachesOuvertes ?? 0
    besoins.sourcesNonIntegrees = orch.besoins.sourcesNonIntegrees ?? 0
    besoins.zonesSansMesure = orch.besoins.zonesSansMesure ?? besoins.zonesEnAttente
  }
  const compteurs = await villeAutonomieCompteurs(db)
  const boucleArret = await villeAutonomieGetEtat(db, 'boucle_arret', null)
  const counts = {
    decisions: Number((await autonomieFirst(db, 'SELECT COUNT(*) n FROM ville_autonomie_decisions'))?.n || 0),
    cycles: Number((await autonomieFirst(db, 'SELECT COUNT(*) n FROM ville_autonomie_cycles'))?.n || 0),
    affectationsActives: affectations.filter(a => a.statut === 'active').length,
    escalades: escalades.length,
    recrutements: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action IN ('recruter','creer_sous_agent','commander_robot') AND statut='appliquee'"))?.n || 0),
    promotions: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='promouvoir'"))?.n || 0),
    sanctions: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='sanctionner'"))?.n || 0),
    clotures: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='clore_bloquee'"))?.n || 0),
    livraisonsNeufs24h: livraisonsNeufs24h.length,
    tachesAgentsActives: (orch?.tachesAgents || []).filter(t => t.actif).length,
    agentsActifs: orch?.equipe?.counts?.actifs ?? 0,
    compteursInternes: orch?.compteursInternes?.total ?? 0,
    passesUtiles: compteurs.passesUtiles,
    passesSansEffet: compteurs.passesSansEffet,
    serieSansEffet: compteurs.serieSansEffet,
  }
  const boucle = await villeAutonomieBoucle(db, decisions).catch(() => ({ etapes: [] }))
  const attentes = await villeAutonomieAttentes(db).catch(() => ({ ok: false, total: null, humaine: null, automatique: null, categories: {}, items: [] }))
  counts.attentesHumaines = attentes.humaine
  counts.attentesAutomatiques = attentes.automatique
  return {
    ok: true, at: now, actions: AUTONOMIE_ACTION_LABELS, categories: AUTONOMIE_CATEGORIE_LABELS,
    counts, decisions, cycles, affectations, hr: hrAgents, besoins, escalades, boucle, attentes,
    equipe: orch?.equipe || null,
    tachesAgents: orch?.tachesAgents || [],
    travail: orch?.travail || { enCours: [], parAgent: [] },
    hierarchieTravail: orch?.hierarchieTravail || [],
    livraisonsNeufs24h,
    compteursInternes: orch?.compteursInternes || { total: 0, recentes24h: 0, unites: [] },
    besoinsOrch: orch?.besoins || null,
    cahier: await villeBacklogStats(db).catch(() => null),
    etat: {
      derniereBoucle: await villeAutonomieGetEtat(db, 'derniere_boucle', null),
      escalade: await villeAutonomieGetEtat(db, 'escalade', null),
      boucleArret: boucleArret || null,
      compteursPasses: compteurs,
      seuilSansEffet: await villeAutonomieSeuilSansEffet(db),
      cycleAdaptatif: await villeAutonomieGetEtat(db, 'dernier_cycle_adaptatif', null),
    },
  }
}
