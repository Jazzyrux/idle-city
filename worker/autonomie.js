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
  escalader_jules: 'Escalade à Jules',
}

const AUTONOMIE_CATEGORIE_LABELS = {
  rh: 'RH', delegation: 'Délégation', evolution: 'Évolution', mesure: 'Mesure', notation: 'Notation', escalade: 'Escalade',
}

const AUTONOMIE_HR_UNUSED_MS = 10 * 60 * 1000
const AUTONOMIE_HR_MAX_AFFECTATIONS = 3
const AUTONOMIE_HR_MAX_RENFORTS = 1
const AUTONOMIE_STALE_MS = 30 * 1000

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

async function villeAutonomieLog(db, d = {}) {
  const at = Number.isFinite(d.at) ? d.at : Date.now()
  const acteur = String(d.acteur || 'taizi')
  let acteurNom = d.acteur_nom || null
  if (!acteurNom) {
    const ch = await getPersonnage(db, acteur).catch(() => null)
    acteurNom = ch?.name || acteur
  }
  const ins = await sql(db, `INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,bureau,action,cible,cible_label,motif,declencheur,avant,apres,ref_tache,ref_mission,ref_projet,ref_zone,ref_livraison,statut,maj)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    d.cycle ?? null, at, acteur, acteurNom, d.categorie || null, d.bureau || null, String(d.action || 'action'),
    d.cible != null ? String(d.cible).slice(0, 200) : null, d.cible_label != null ? String(d.cible_label).slice(0, 240) : null,
    String(d.motif || '—').slice(0, 800), autonomieJsonSafe(d.declencheur), autonomieJsonSafe(d.avant), autonomieJsonSafe(d.apres),
    d.ref_tache != null ? Number(d.ref_tache) : null, d.ref_mission || null, d.ref_projet || null,
    d.ref_zone || null, d.ref_livraison || null, d.statut || 'appliquee', at).run()
  const id = ins.meta.last_row_id
  if (id % 100 === 0) {
    await autonomieRun(db, `DELETE FROM ville_autonomie_decisions WHERE id NOT IN (SELECT id FROM ville_autonomie_decisions ORDER BY id DESC LIMIT 4000)`)
  }
  return { id, at, acteur, acteur_nom: acteurNom, categorie: d.categorie || null, bureau: d.bureau || null, action: d.action, cible: d.cible != null ? String(d.cible) : null, cible_label: d.cible_label || null, motif: String(d.motif || '—'), declencheur: d.declencheur ?? null, avant: d.avant ?? null, apres: d.apres ?? null, ref_tache: d.ref_tache ?? null, ref_mission: d.ref_mission ?? null, ref_projet: d.ref_projet ?? null, ref_zone: d.ref_zone ?? null, ref_livraison: d.ref_livraison ?? null, statut: d.statut || 'appliquee' }
}

// ── Besoins réels : files, zones non couvertes, missions sans agent, tâches bloquées, budgets ──
async function villeAutonomieBesoins(db, ctx = {}) {
  const org = villeOrg()
  const rules = await villeEdictRules(db)
  const roles = await villeEdictRoles(db).catch(() => [])
  const chars = await getPersonnages(db)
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
  const spentRows = (await sql(db, 'SELECT bureau,COALESCE(SUM(cout),0) c FROM ville_edict_creations GROUP BY bureau').all()).results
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

  // Tâches Édict bloquées et files ouvertes, rattachées au bureau réel du plan.
  const parse = (v, f) => autonomieParse(v, f)
  const blockedRows = (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan,resultats,rapport FROM ville_edict_taches WHERE etat='bloquee' ORDER BY maj ASC, id ASC LIMIT 80").all()).results
  const openRows = (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','en_cours') ORDER BY maj ASC, id ASC LIMIT 80").all()).results
  const officeForTask = (row) => {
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
    return { id: row.id, titre: row.titre || '', etat: row.etat, bureau, maj: Number(row.maj) || null }
  })
  const approvals = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_approbations WHERE status='pending'"))?.n || 0)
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
    const ex = execByAgent.get(ch.id)
    const del = deliveryByAgent.get(ch.id)
    const lastAt = Math.max(ex?.lastAt || 0, del?.lastAt || 0)
    if (activeAffect.has(ch.id)) continue
    if (lastAt && now - lastAt < AUTONOMIE_HR_UNUSED_MS) continue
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
      besoins, score: b.tachesBloquees * 3 + b.fileEnAttente * 3 + b.missionsSansAgent + b.mesuresEnAttente,
      _zones: undefined, _themes: undefined,
    }
  })
  const robotsCount = Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'"))?.n || 0)
  const pendingMeasures = pending.reduce((n, e) => n + (e.missing?.length || 0), 0)
  return {
    at: now, org, rules, capAgents, capRobots, coutAgent, coutSousAgent, coutRobot,
    agentsCount: chars.length, robotsCount, agents: chars, profilsInutilises,
    missionsSansAgent, tachesBloquees, fileEnAttente, approvalsEnAttente: approvals, tachesPlanifiees: scheduled,
    pendingZones: pending.length, pendingMeasures, pendingCountries: plan.countries?.length ?? null,
    pendingThemes: plan.themes?.length ?? null, source: plan.source || null,
    bureaux: list, bureauxById: Object.fromEntries(list.map(b => [b.id, { ...b, _missions: undefined, _taches: undefined, _profils: undefined }])),
    _raw: { bureaux: Object.fromEntries([...bureaux.entries()]) },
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
  }
}
function villeRhMouvement(hr, m) {
  hr.mouvements = [...(Array.isArray(hr.mouvements) ? hr.mouvements : []), m].slice(-40)
}
async function villeRhEtatEcrire(db, ch, hr) {
  await setPersonnage(db, ch.id, { hr })
}

// ── Notation, progression et sanctions : à partir des exécutions et livraisons réelles ──
async function villeRhEvaluer(db, { cycleId = null, now = Date.now() } = {}) {
  const chars = await getPersonnages(db)
  const org = villeOrg()
  const execRows = (await sql(db, 'SELECT id,personnage,ok,kind,tool,at FROM ville_executions ORDER BY id DESC LIMIT 1000').all()).results
  const livRows = (await sql(db, 'SELECT agent,at FROM ville_livraisons ORDER BY at DESC LIMIT 800').all()).results
  const byAgent = new Map()
  for (const e of execRows) {
    if (!e.personnage) continue
    if (!byAgent.has(e.personnage)) byAgent.set(e.personnage, [])
    byAgent.get(e.personnage).push(e)
  }
  const out = { notes: [], promotions: [], sanctions: [] }
  for (const ch of chars) {
    if (ch.id === 'libu_hr' || ch.kind === 'robot') continue
    const hr = villeRhEtatLire(ch)
    const execs = (byAgent.get(ch.id) || []).filter(e => Number(e.id) > hr.lastEvalExecId).sort((a, b) => Number(a.id) - Number(b.id))
    if (!execs.length) continue
    const maxExec = execs.reduce((n, e) => Math.max(n, Number(e.id) || 0), hr.lastEvalExecId)
    const successes = execs.filter(e => Number(e.ok) === 1).length
    const failures = execs.filter(e => Number(e.ok) !== 1).length
    const livs = livRows.filter(l => l.agent === ch.id && Number(l.at) > (hr.lastEvalAt || 0)).length
    const note = successes + failures > 0 ? Math.round(100 * successes / (successes + failures)) : null
    const xpGain = successes + livs
    const xpAvant = hr.xp
    hr.xp = xpAvant + xpGain
    hr.note = note
    hr.evaluations++
    hr.lastEvalExecId = maxExec
    hr.lastEvalAt = now
    const office = autonomieEffectiveOffice(ch)
    const bureau = autonomieOfficeLabel(office)
    const decl = { executions: successes + failures, succes: successes, echecs: failures, livraisons: livs, xpAvant, xpApres: hr.xp, note }
    villeRhMouvement(hr, { at: now, action: 'notation', note, xp: hr.xp, echecs: failures, succes: successes, livraisons: livs, par: 'libu_hr' })
    out.notes.push(await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'notation', bureau: office, action: 'noter',
      cible: ch.id, cible_label: ch.name || ch.id,
      motif: `Note ${note == null ? '—' : note + ' %'} · ${successes} succès, ${failures} échec(s), ${livs} livraison(s) · +${xpGain} XP (${xpAvant} → ${hr.xp})`,
      declencheur: decl, ref_tache: null,
    }))
    // Sanction réelle : les échecs rattrapent ou dépassent les succès sur les nouvelles exécutions.
    if (failures > 0 && failures >= successes && maxExec > hr.lastSanctionExecId) {
      const motif = `Écart de travail : ${failures} échec(s) pour ${successes} succès sur les dernières exécutions (${execs.map(e => e.tool || e.kind || '?').slice(-4).join(', ')}).`
      hr.sanctions = [...(hr.sanctions || []), { at: now, motif, par: 'libu_hr', echecs: failures, succes: successes }].slice(-20)
      hr.lastSanctionExecId = maxExec
      hr.lastSanctionAt = now
      villeRhMouvement(hr, { at: now, action: 'sanction', motif, par: 'libu_hr' })
      out.sanctions.push(await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: office, action: 'sanctionner',
        cible: ch.id, cible_label: ch.name || ch.id, motif,
        declencheur: { executions: successes + failures, succes: successes, echecs: failures, note, dernieres: execs.slice(-4).map(e => ({ outil: e.tool || e.kind || null, ok: Number(e.ok) === 1 })) },
      }))
    }
    // Promotion réelle : aucun échec, note parfaite, XP au-dessus de la moyenne du bureau,
    // et au moins le double de l'XP de la promotion précédente.
    if (successes > 0 && failures === 0) {
      const peers = chars.filter(c => c.id !== ch.id && !c.chef && c.kind !== 'robot' && autonomieEffectiveOffice(c) === office)
      const peerXps = peers.map(c => Number(c.hr?.xp || 0))
      const moyenne = peerXps.length ? peerXps.reduce((n, v) => n + v, 0) / peerXps.length : 0
      const seuil = hr.xpApresPromotion == null ? 0 : hr.xpApresPromotion * 2
      if (hr.xp >= 2 && hr.xp > moyenne && hr.xp >= seuil) {
        const avant = hr.grade
        hr.grade = avant + 1
        hr.lastPromotionAt = now
        hr.xpApresPromotion = hr.xp
        villeRhMouvement(hr, { at: now, action: 'promotion', de: avant, vers: hr.grade, xp: hr.xp, par: 'libu_hr' })
        out.promotions.push(await villeAutonomieLog(db, {
          cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: office, action: 'promouvoir',
          cible: ch.id, cible_label: ch.name || ch.id,
          motif: `Promu grade ${avant} → ${hr.grade} · ${successes} succès sans échec, ${livs} livraison(s), ${hr.xp} XP (moyenne du bureau ${bureau || '—'} : ${Math.round(moyenne * 10) / 10})`,
          declencheur: { xp: hr.xp, moyenneBureau: Math.round(moyenne * 10) / 10, gradeAvant: avant, gradeApres: hr.grade, succes: successes, echecs: failures, livraisons: livs },
          avant: { grade: avant, xp: xpAvant }, apres: { grade: hr.grade, xp: hr.xp },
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
  if (!available.length || !needs.missionsSansAgent.length) return out
  const missions = needs.missionsSansAgent.slice()
  let count = 0
  for (const m of missions) {
    if (count >= AUTONOMIE_HR_MAX_AFFECTATIONS) break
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
      if (source.score >= bureau.score) continue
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
        motif: `Mutation ${autonomieOfficeLabel(fromOffice) || '—'} → ${autonomieOfficeLabel(m.bureau) || '—'} · besoin bureau ${bureau.score} (${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.tachesBloquees} tâche(s) bloquée(s), ${bureau.mesuresEnAttente} mesure(s) en attente) contre ${mutatedFrom.score} au bureau d’origine · profil inutilisé sans exécution récente`,
        declencheur: { de: fromOffice, vers: m.bureau, besoinOrigine: mutatedFrom.besoins, besoinDestination: bureau.besoins, scoreOrigine: mutatedFrom.score, scoreDestination: bureau.score, executionsAgent: agent.executions, livraisonsAgent: agent.livraisons },
        avant: { office: avantOffice }, apres: { office: m.bureau },
      })
      out.mutations.push(mut)
    }
    const affectation = { mission: m.id, label: m.label, projet: m.projet || null, bureau: m.bureau, role: m.statut || null, at: now, par: 'libu_hr' }
    hr.affectation = affectation
    villeRhMouvement(hr, { at: now, action: 'affectation', mission: m.id, bureau: m.bureau, par: 'libu_hr' })
    await sql(db, 'INSERT INTO ville_autonomie_affectations(mission,agent,role,bureau,projet,motif,cycle,at,statut) VALUES(?,?,?,?,?,?,?,?,?)',
      m.id, ch.id, m.statut || null, m.bureau, m.projet || null, `${m.label} · profil inutilisé`, cycleId, now, 'active').run()
    const updated = await setPersonnage(db, ch.id, {
      hr, ...(mutatedFrom ? { office: m.bureau, building: needs.org.bureaux.find(b => b.id === m.bureau)?.building, room: needs.org.bureaux.find(b => b.id === m.bureau)?.room, shift: m.bureau === 'nuit' ? 'night' : 'day' } : {}),
    }).catch(() => null)
    if (updated) { ch.office = autonomieEffectiveOffice(updated); ch.hr = updated.hr }
    activeAgents.add(ch.id)
    const aff = await villeAutonomieLog(db, {
      cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: m.bureau, action: 'affecter',
      cible: ch.id, cible_label: ch.name || ch.id, ref_mission: m.id, ref_projet: m.projet || null,
      motif: `Profil inutilisé ${ch.name || ch.id} affecté à la mission sans agent « ${m.label} » · ${bureau.missionsSansAgent} mission(s) sans agent, ${bureau.mesuresEnAttente} mesure(s) en attente, ${bureau.profilsInutilises} profil(s) inutilisé(s) avant affectation`,
      declencheur: { mission: m.id, projet: m.projet || null, bureau: m.bureau, missionsSansAgent: bureau.missionsSansAgent, mesuresEnAttente: bureau.mesuresEnAttente, tachesBloquees: bureau.tachesBloquees, profilsInutilises: bureau.profilsInutilises, executionsAgent: agent.executions, livraisonsAgent: agent.livraisons },
    })
    out.affectations.push(aff)
    count++
  }
  return out
}

// ── Renfort RH pour une tâche réellement bloquée : sous-agent, agent ou robot dans les cadres existants ──
async function villeRhRenfort(db, env, needs, { cycleId = null, now = Date.now() } = {}) {
  const out = { creations: [], created: [], refus: [] }
  if (!needs.tachesBloquees.length) return out
  let created = 0
  for (const t of needs.tachesBloquees) {
    if (created >= AUTONOMIE_HR_MAX_RENFORTS) break
    if (!t.bureau || !needs.bureauxById[t.bureau]) continue
    const key = `renfort:${t.id}:${t.maj || 0}`
    if (await villeAutonomieGetEtat(db, key)) continue
    const bureau = needs.bureauxById[t.bureau]
    const org = needs.org
    let type = null, parent = null
    const failedRole = t.rolesEchoues[0] || t.plan.find(p => p.role)?.role || null
    const chef = needs.agents.find(c => c.office === t.bureau && c.chef && c.id !== 'taizi')
    if (failedRole && await getPersonnage(db, failedRole).catch(() => null)) parent = failedRole
    else if (chef) parent = chef.id
    else parent = 'taizi'
    if (bureau.budgetRestant >= needs.coutSousAgent && needs.coutSousAgent > 0 && needs.agentsCount < needs.capAgents && parent) type = 'sous-agent'
    else if (bureau.budgetRestant >= needs.coutAgent && needs.coutAgent > 0 && needs.agentsCount < needs.capAgents) type = 'agent'
    else if (bureau.budgetRestant >= needs.coutRobot && needs.coutRobot > 0 && needs.robotsCount < needs.capRobots) type = 'robot'
    if (!type) {
      await villeAutonomieSetEtat(db, key, { at: now, type: null, raison: 'budget ou plafond' })
      const refus = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'libu_hr', categorie: 'rh', bureau: t.bureau, action: 'creer_sous_agent',
        cible: 'tache:' + t.id, cible_label: t.titre || ('Tâche n°' + t.id), ref_tache: t.id,
        motif: `Renfort refusé pour la tâche n°${t.id} bloquée (${t.raison}) : budget restant ${bureau.budgetRestant} ₳, plafonds agents ${needs.agentsCount}/${needs.capAgents}, robots ${needs.robotsCount}/${needs.capRobots}, coûts sous-agent ${needs.coutSousAgent} ₳ · agent ${needs.coutAgent} ₳ · robot ${needs.coutRobot} ₳.`,
        declencheur: { tache: t.id, etat: 'bloquee', raison: t.raison, bureau: t.bureau, budgetRestant: bureau.budgetRestant, agents: needs.agentsCount, plafondAgents: needs.capAgents, robots: needs.robotsCount, plafondRobots: needs.capRobots, coutAgent: needs.coutAgent, coutSousAgent: needs.coutSousAgent, coutRobot: needs.coutRobot },
        statut: 'refusee',
      })
      out.refus.push(refus)
      continue
    }
    const nom = type === 'robot' ? `Renfort ${t.id}` : type === 'sous-agent' ? `Renfort ${t.id}` : `Renfort ${t.id}`
    const direct = `Résoudre le blocage réel de la tâche n°${t.id} (${t.titre}) : ${t.raison}. ${bureau.missionsSansAgent} mission(s) sans agent et ${bureau.mesuresEnAttente} mesure(s) en attente dans ${bureau.label}.`
    const started = Date.now()
    const cr = await villeEdictCreate(db, env, {
      type, nom, role: `Renfort · ${t.titre || ('tâche n°' + t.id)}`.slice(0, 120), directive: direct,
      bureau: t.bureau, parent: type === 'agent' ? null : parent, par: type === 'robot' ? 'gongbu' : 'libu_hr', tache: t.id, texte: t.ordre || t.titre || '',
    })
    await villeAutonomieSetEtat(db, key, { at: now, type, ok: Boolean(cr.ok), cible: cr.cible || null, raison: cr.message })
    if (cr.ok) {
      created++
      out.created.push({ type, cible: cr.cible, nom, cout: cr.cout, bureau: t.bureau, tache: t.id, budgetRestant: cr.budgetRestant, message: cr.message })
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: t.bureau,
        action: type === 'robot' ? 'commander_robot' : type === 'sous-agent' ? 'creer_sous_agent' : 'recruter',
        cible: cr.cible, cible_label: nom, ref_tache: t.id,
        motif: `${type === 'robot' ? 'Robot commandé' : type === 'sous-agent' ? 'Sous-agent créé' : 'Agent recruté'} pour la tâche n°${t.id} bloquée (${t.raison}) · budget ${bureau.label} ${bureau.budgetRestant} ₳, coût ${cr.cout} ₳, reste ${cr.budgetRestant} ₳.`,
        declencheur: { tache: t.id, etat: 'bloquee', raison: t.raison, bureau: t.bureau, budgetRestant: bureau.budgetRestant, cout: cr.cout, agents: needs.agentsCount, plafondAgents: needs.capAgents, robots: needs.robotsCount, plafondRobots: needs.capRobots },
        apres: { cible: cr.cible, cout: cr.cout, budgetRestant: cr.budgetRestant },
      })
      out.creations.push(dec)
      await villeEdictTrace(db, t.id, 'libu_hr', type === 'robot' ? 'creer_robot' : type === 'sous-agent' ? 'creer_sous_agent' : 'creer_agent', cr.message, 1).catch(() => {})
    } else {
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: started, acteur: 'libu_hr', categorie: 'rh', bureau: t.bureau,
        action: type === 'robot' ? 'commander_robot' : type === 'sous-agent' ? 'creer_sous_agent' : 'recruter',
        cible: 'tache:' + t.id, cible_label: t.titre || ('Tâche n°' + t.id), ref_tache: t.id,
        motif: `Création refusée pour la tâche n°${t.id} bloquée : ${cr.message}`,
        declencheur: { tache: t.id, etat: 'bloquee', raison: t.raison, bureau: t.bureau, budgetRestant: bureau.budgetRestant, cout: type === 'robot' ? needs.coutRobot : type === 'sous-agent' ? needs.coutSousAgent : needs.coutAgent },
        statut: 'refusee',
      })
      out.refus.push(dec)
    }
  }
  return out
}

async function villeRhCampagne(db, env, ctx = {}) {
  const now = Date.now()
  const needs = ctx.needs || await villeAutonomieBesoins(db, ctx)
  const evaluation = await villeRhEvaluer(db, { cycleId: ctx.cycleId || null, now })
  const affectation = await villeRhAffecter(db, needs, { cycleId: ctx.cycleId || null, now })
  const renfort = await villeRhRenfort(db, env, needs, { cycleId: ctx.cycleId || null, now })
  const decisions = [
    ...evaluation.notes, ...evaluation.sanctions, ...evaluation.promotions,
    ...affectation.mutations, ...affectation.affectations, ...renfort.refus, ...renfort.creations,
  ]
  return {
    ok: true, at: now, cycleId: ctx.cycleId || null, needs,
    notes: evaluation.notes.length, promotions: evaluation.promotions.length, sanctions: evaluation.sanctions.length,
    affectations: affectation.affectations.length, mutations: affectation.mutations.length,
    creations: renfort.created, refus: renfort.refus.length,
    decisions,
  }
}

// ── Reprise après redémarrage : tâches sans suite relancées, redistribuées ou escaladées ──
async function villeAutonomieReprendre(db, env, { cycleId = null, running, now = Date.now() } = {}) {
  const out = { resumed: [], relances: [], escalades: [] }
  const rules = await villeEdictRules(db)
  const maxRetries = Math.max(1, Number(rules.maxReplanifications ?? 2) || 2)
  const runSet = running || (globalThis.__villeEdictEnCours ||= new Set())
  const stale = (await sql(db, "SELECT id,ordre,etat,maj,cree FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','en_cours') AND maj < ? ORDER BY id LIMIT 3", now - AUTONOMIE_STALE_MS).all()).results
  for (const t of stale) {
    if (runSet.has(t.id)) continue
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
    })
    out.relances.push(dec)
    await villeEdictTrace(db, t.id, 'taizi', 'relance', dec.motif, 0).catch(() => {})
    setTimeout(() => { villeEdictRunSafe(db, env, t.id, t.ordre).catch(() => {}) }, 0)
  }
  const roles = await villeEdictRoles(db).catch(() => [])
  const shangshu = roles.find(r => r.id === 'shangshu')
  const allowed = new Set(shangshu?.peutParlerA || [])
  const blocked = (await sql(db, "SELECT id,titre,ordre,etat,maj,cree,plan,resultats,rapport FROM ville_edict_taches WHERE etat='bloquee' ORDER BY maj ASC, id ASC LIMIT 20").all()).results
  for (const t of blocked) {
    const attemptsRow = await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE ref_tache=? AND action IN ('relancer','redistribuer')", t.id)
    const attempts = Number(attemptsRow?.n || 0)
    const planItems = autonomieParse(t.plan, [])
    const resultats = autonomieParse(t.resultats, [])
    const failed = Array.isArray(resultats) ? resultats.filter(r => r && r.ok === false) : []
    const failedRoles = failed.map(r => r.role).filter(Boolean)
    const reason = failed.map(r => r.texte).filter(Boolean).join(' ; ').slice(0, 300) || String(t.rapport || '').slice(0, 300) || 'aucune trace de résultat'
    const bureau = failedRoles[0] ? roles.find(r => r.id === failedRoles[0])?.office || null : null
    if (attempts < maxRetries) {
      let redistributed = false, vers = null, de = null
      if (Array.isArray(planItems) && failedRoles.length) {
        for (const role of failedRoles) {
          const oldRole = roles.find(r => r.id === role)
          if (!oldRole) continue
          const alt = roles.find(r => r.id !== role && r.office === oldRole.office && allowed.has(r.id) && !planItems.some(p => p.role === r.id))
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
    } else {
      const key = `escalade:${t.id}:${t.maj}`
      if (await villeAutonomieGetEtat(db, key)) continue
      await villeAutonomieSetEtat(db, key, { at: now, tache: t.id })
      const motif = `Blocage réel : tâche n°${t.id} « ${t.titre} » bloquée après ${attempts} reprise(s) — ${reason}`
      const dec = await villeAutonomieLog(db, {
        cycle: cycleId, at: now, acteur: 'taizi', categorie: 'escalade', bureau,
        action: 'escalader_jules', cible: 'tache:' + t.id, cible_label: 'Tâche n°' + t.id, ref_tache: t.id,
        motif, statut: 'escaladee',
        declencheur: { tache: t.id, etat: 'bloquee', tentatives: attempts, maxTentatives: maxRetries, raison: reason, bureau, rapport: String(t.rapport || '').slice(0, 300) },
      })
      out.escalades.push(dec)
      await villeAutonomieSetEtat(db, 'escalade', { tache: t.id, at: now, motif, raison: reason, tentatives: attempts, statut: 'ouverte' })
      await villeAddMessage(db, { channel: 'place:conseil', sender: 'taizi', role: 'assistant', body: `Escalade à Jules · ${motif}`, kind: 'escalade', meta: { tache: t.id, decision: dec.id } }).catch(() => {})
      await villeAddMessage(db, { channel: 'person:taizi', personnage: 'taizi', sender: 'taizi', role: 'assistant', body: `Escalade à Jules · ${motif}`, kind: 'escalade', meta: { tache: t.id, decision: dec.id } }).catch(() => {})
    }
  }
  return out
}

// ── Travail réel des bureaux : à chaque cycle, chaque bureau distribue le travail à ses
// agents et dépose une livraison réelle. Chaque agent exécute sa tâche (celle de son poste,
// ou la suivante de la file réelle de son bureau). Aucune liste d'agents en dur : tout vient
// des personnages, des rôles et des files réelles en base.
async function villeAutonomieZoneTravail(db, planned = null) {
  const catalog = (() => { try { return villeAtlasZoneCatalog() } catch { return [] } })()
  if (!catalog.length) return null
  if (planned?.key && planned.zone) return planned
  // Zone réelle la moins récemment livrée, calculée depuis la base : la mesure tourne
  // ainsi sur toutes les zones découvertes sans liste écrite en dur.
  const rows = (await sql(db, 'SELECT zone,MAX(at) lastAt FROM ville_livraisons GROUP BY zone').all()).results || []
  const lastByKey = new Map()
  for (const r of rows) {
    try {
      const z = JSON.parse(r.zone || '{}')
      const k = villeAtlasZoneKey(z)
      lastByKey.set(k, Math.max(lastByKey.get(k) || 0, Number(r.lastAt) || 0))
    } catch {}
  }
  const sorted = catalog.slice().sort((a, b) => {
    const ka = a.key || villeAtlasZoneKey(a.zone), kb = b.key || villeAtlasZoneKey(b.zone)
    return (lastByKey.get(ka) || 0) - (lastByKey.get(kb) || 0) || String(ka).localeCompare(String(kb))
  })
  return sorted[0]
}

async function villeAutonomieMesureBureau(db, bureau, { zoneKey, members, catalogCount }) {
  const nombre = async (query, ...params) => Number((await autonomieFirst(db, query, ...params))?.n || 0)
  const [pays, type, code] = (() => {
    try { return zoneKey ? zoneKey.split(':') : ['', '', ''] } catch { return ['', '', ''] }
  })()
  const zoneCount = zoneKey ? await nombre("SELECT COUNT(*) n FROM ville_livraisons WHERE COALESCE(json_extract(zone,'$.country'),'')=? AND COALESCE(json_extract(zone,'$.type'),json_extract(zone,'$.scope'),'zone')=? AND COALESCE(json_extract(zone,'$.code'),json_extract(zone,'$.region'),'')=?", pays, type, code) : 0
  const baseSource = { name: 'Idle City', licence: 'interne', cycle: true }
  switch (bureau.id) {
    case 'mairie': {
      const decisions = await nombre('SELECT COUNT(*) n FROM ville_autonomie_decisions')
      const tachesOuvertes = await nombre("SELECT COUNT(*) n FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','en_cours')")
      return { theme: 'ville', unit: 'décisions autonomes', value: decisions, source: { ...baseSource, dataset: 'ville_autonomie_decisions (city.sqlite)' }, contenu: { bureau: bureau.id, decisions, tachesOuvertes, membres: members.length } }
    }
    case 'source': {
      return { theme: 'donnees', unit: 'zones au catalogue', value: catalogCount, source: { ...baseSource, dataset: 'catalogue ATLAS · zones et thèmes découverts', file: 'public/data/it-release.json' }, contenu: { bureau: bureau.id, zones: catalogCount, membres: members.length } }
    }
    case 'bases': {
      const robots = await nombre("SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'")
      return { theme: 'numerique', unit: 'robots actifs', value: robots, source: { ...baseSource, dataset: 'ville_edict_robots (city.sqlite)' }, contenu: { bureau: bureau.id, robots, membres: members.length } }
    }
    case 'analyses': {
      return { theme: 'atlas', unit: 'mesures de la zone', value: zoneCount, source: { ...baseSource, dataset: 'ville_livraisons (city.sqlite)' }, contenu: { bureau: bureau.id, zone: zoneKey, mesures: zoneCount, membres: members.length } }
    }
    case 'nuit': {
      const executions = await nombre("SELECT COUNT(*) n FROM ville_executions WHERE kind='autonome'")
      return { theme: 'ville', unit: 'exécutions autonomes', value: executions, source: { ...baseSource, dataset: 'ville_executions (city.sqlite)' }, contenu: { bureau: bureau.id, executions, membres: members.length } }
    }
    default: {
      return { theme: 'ville', unit: 'agents du bureau', value: members.length, source: { ...baseSource, dataset: 'ville_personnages (city.sqlite)' }, contenu: { bureau: bureau.id, membres: members.length } }
    }
  }
}

async function villeAutonomieTravailBureaux(db, env, { cycleId = null, tacheId = null, tacheTitre = '', zone = null, now = Date.now() } = {}) {
  const org = villeOrg()
  const roles = await villeEdictRoles(db).catch(() => [])
  const roleOffice = new Map(roles.map(r => [r.id, r.office]))
  const chars = await getPersonnages(db).catch(() => [])
  const entry = await villeAutonomieZoneTravail(db, zone)
  if (!entry) return { zone: null, deliveries: [], agents: 0, bureaux: [] }
  const zoneKey = entry.key || villeAtlasZoneKey(entry.zone)
  const zoneTitle = villeAtlasZoneTitle(entry)
  const workZone = villeAtlasSlimZone(entry.zone)
  const catalogCount = (() => { try { return villeAtlasZoneCatalog().length } catch { return 0 } })()
  // Comptes réels de livraisons par agent : le prochain livrable du bureau revient à l'agent
  // qui a le moins livré (puis au plus ancien), sans table de noms en dur.
  const deliveryStats = (await sql(db, 'SELECT agent,COUNT(*) n,MAX(at) lastAt FROM ville_livraisons GROUP BY agent').all()).results || []
  const statsByAgent = new Map(deliveryStats.map(r => [r.agent, { n: Number(r.n) || 0, lastAt: Number(r.lastAt) || 0 }]))
  const openTasks = (await sql(db, "SELECT id,titre,etat,plan FROM ville_edict_taches WHERE etat IN ('recue','planifiee','en_revue','distribuee','en_cours') ORDER BY id LIMIT 200").all()).results || []
  const officeQueues = new Map()
  for (const t of openTasks) {
    if (tacheId != null && Number(t.id) === Number(tacheId)) continue
    const items = autonomieParse(t.plan, [])
    if (!Array.isArray(items)) continue
    for (const it of items) {
      const office = (it?.bureau && org.bureaux.some(b => b.id === it.bureau)) ? it.bureau : roleOffice.get(it?.role)
      if (!office || !org.bureaux.some(b => b.id === office)) continue
      if (!officeQueues.has(office)) officeQueues.set(office, [])
      officeQueues.get(office).push({ tache: Number(t.id), titre: t.titre || ('Tâche n°' + t.id), item: it.titre || it.role || '' })
    }
  }
  const deliveries = [], bureauxOut = []
  let agentsWorked = 0
  for (const bureau of org.bureaux) {
    const members = chars.filter(ch => ch.kind !== 'robot' && autonomieEffectiveOffice(ch) === bureau.id).sort((a, b) => String(a.id).localeCompare(String(b.id)))
    const queue = officeQueues.get(bureau.id) || []
    const ranked = members.slice().sort((a, b) => {
      const sa = statsByAgent.get(a.id) || { n: 0, lastAt: 0 }, sb = statsByAgent.get(b.id) || { n: 0, lastAt: 0 }
      return sa.n - sb.n || sa.lastAt - sb.lastAt || String(a.id).localeCompare(String(b.id))
    })
    const deliverer = ranked[0] || null
    const mesure = await villeAutonomieMesureBureau(db, bureau, { zoneKey, members, catalogCount })
    let delivered = null
    if (deliverer) {
      try {
        const tache = tacheId
        const d = await villeAtlasWriteDelivery(db, {
          theme: mesure.theme, zone: workZone, value: mesure.value, unit: mesure.unit,
          measuredAt: new Date(now).toISOString(), source: mesure.source, bureau: bureau.id, agentId: deliverer.id,
          tache, tacheTitre, slim: true,
          contenu: { ...mesure.contenu, agent: deliverer.id, tache, zone: zoneKey, titreZone: zoneTitle, mesure: { theme: mesure.theme, unite: mesure.unit, valeur: mesure.value }, source: mesure.source.dataset },
        })
        delivered = { id: d.id, bureau: bureau.id, bureau_label: bureau.label, agent: { id: deliverer.id, name: deliverer.name }, zone: { key: zoneKey, title: zoneTitle }, theme: mesure.theme, value: mesure.value, unit: mesure.unit, tache, fichier: d.file }
        deliveries.push(delivered)
        await villeAutonomieLog(db, {
          cycle: cycleId, at: now, acteur: deliverer.id, acteur_nom: deliverer.name || deliverer.id, categorie: 'mesure', bureau: bureau.id,
          action: 'mesurer', cible: zoneKey, cible_label: zoneTitle, ref_tache: tache, ref_zone: zoneKey, ref_livraison: d.id,
          motif: `${bureau.label} · ${deliverer.name || deliverer.id} livre ${mesure.unit} = ${mesure.value} pour ${zoneTitle} (tâche n°${tache ?? '—'}) · source ${mesure.source.dataset}.`,
          declencheur: { bureau: bureau.id, agent: deliverer.id, tache, zone: zoneKey, unite: mesure.unit, valeur: mesure.value, source: mesure.source.dataset, file: queue.length, membres: members.length },
        })
      } catch (error) {
        await villeAutonomieLog(db, {
          cycle: cycleId, at: now, acteur: deliverer.id, acteur_nom: deliverer.name || deliverer.id, categorie: 'mesure', bureau: bureau.id,
          action: 'mesurer', cible: zoneKey, cible_label: zoneTitle, ref_tache: tacheId, ref_zone: zoneKey,
          motif: `Livraison du bureau ${bureau.label} non écrite : ${String(error?.message || error).slice(0, 240)}`,
          declencheur: { bureau: bureau.id, agent: deliverer.id, tache: tacheId, zone: zoneKey, unite: mesure.unit }, statut: 'refusee',
        }).catch(() => {})
      }
    }
    // Chaque agent du bureau exécute sa tâche réelle : celle du cycle s'il n'y en a pas
    // d'autre, ou la suivante dans la file réelle de son bureau.
    for (let i = 0; i < members.length; i++) {
      const member = members[i]
      const isDeliverer = deliverer && member.id === deliverer.id
      const next = queue.length ? queue[i % queue.length] : null
      const tache = isDeliverer || !next ? tacheId : next.tache
      const titreTache = isDeliverer || !next ? (tacheTitre || ('Tâche n°' + (tacheId ?? '—'))) : (next.titre + ' · ' + next.item)
      const line = `${bureau.label} · ${member.name || member.id} exécute « ${titreTache} » sur ${zoneTitle}${isDeliverer && delivered ? ` · livraison ${delivered.id} (${mesure.unit} = ${mesure.value})` : ''} · file du bureau : ${queue.length} tâche(s).`
      await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
        member.id, 'autonome', 'bureau:' + bureau.id, JSON.stringify({ tache, zone: zoneKey, bureau: bureau.id, file: queue.length, livraison: isDeliverer ? delivered?.id || null : null }).slice(0, 1000), line.slice(0, 900), 1, now, 0).run()
      await villeMarkActivity(db, member.id, { status: 'done', action: `Travail ${bureau.label} · ${titreTache}`.slice(0, 180), detail: line, kind: 'cycle', extra: { tache, zone: zoneKey, bureau: bureau.id } }).catch(() => {})
      agentsWorked++
    }
    bureauxOut.push({ id: bureau.id, label: bureau.label, agents: members.length, file: queue.length, livraison: delivered?.id || null })
  }
  return { zone: { key: zoneKey, title: zoneTitle }, deliveries, agents: agentsWorked, bureaux: bureauxOut }
}

// ── Vue API : décisions, cycles, RH, besoins, escalades ──
function villeAutonomieDecisionView(r) {
  return {
    id: r.id, cycle: r.cycle, at: r.at, acteur: r.acteur, acteur_nom: r.acteur_nom, categorie: r.categorie,
    categorie_label: AUTONOMIE_CATEGORIE_LABELS[r.categorie] || r.categorie || '—', bureau: r.bureau,
    bureau_label: autonomieOfficeLabel(r.bureau), action: r.action, action_label: AUTONOMIE_ACTION_LABELS[r.action] || r.action,
    cible: r.cible, cible_label: r.cible_label, motif: r.motif,
    declencheur: autonomieParse(r.declencheur, null), avant: autonomieParse(r.avant, null), apres: autonomieParse(r.apres, null),
    ref_tache: r.ref_tache, ref_mission: r.ref_mission, ref_projet: r.ref_projet, ref_zone: r.ref_zone,
    ref_livraison: r.ref_livraison, statut: r.statut,
  }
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
    return { id: c.id, name: c.name || c.id, role: c.role || '', office, bureau_label: autonomieOfficeLabel(office), chef: Boolean(c.chef), grade: hr.grade, xp: hr.xp, note: hr.note, evaluations: hr.evaluations, sanctions: hr.sanctions.length, affectation: hr.affectation, derMouvement: hr.mouvements.at(-1) || null }
  }).sort((a, b) => b.xp - a.xp || b.grade - a.grade || String(a.id).localeCompare(String(b.id)))
  const escalades = decisions.filter(d => d.action === 'escalader_jules' || d.statut === 'escaladee')
  let besoins = null
  try {
    const n = await villeAutonomieBesoins(db, {})
    besoins = {
      at: n.at, agents: n.agentsCount, robots: n.robotsCount, plafondAgents: n.capAgents, plafondRobots: n.capRobots,
      coutAgent: n.coutAgent, coutSousAgent: n.coutSousAgent, coutRobot: n.coutRobot,
      mesuresEnAttente: n.pendingMeasures, zonesEnAttente: n.pendingZones, pays: n.pendingCountries, themes: n.pendingThemes,
      missionsSansAgent: n.missionsSansAgent.length, tachesBloquees: n.tachesBloquees.length, fileEnAttente: n.fileEnAttente.length,
      approbationsEnAttente: n.approvalsEnAttente, profilsInutilises: n.profilsInutilises.length,
      bureaux: n.bureaux.map(b => ({ id: b.id, label: b.label, budget: b.budget, depense: b.depense, budgetRestant: b.budgetRestant, agents: b.agents, profilsInutilises: b.profilsInutilises, besoins: b.besoins, score: b.score, mesuresParRole: b.mesuresParRole })),
    }
  } catch (e) { besoins = { error: String(e?.message || e) } }
  const counts = {
    decisions: Number((await autonomieFirst(db, 'SELECT COUNT(*) n FROM ville_autonomie_decisions'))?.n || 0),
    cycles: Number((await autonomieFirst(db, 'SELECT COUNT(*) n FROM ville_autonomie_cycles'))?.n || 0),
    affectationsActives: affectations.filter(a => a.statut === 'active').length,
    escalades: escalades.length,
    recrutements: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action IN ('recruter','creer_sous_agent','commander_robot') AND statut='appliquee'"))?.n || 0),
    promotions: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='promouvoir'"))?.n || 0),
    sanctions: Number((await autonomieFirst(db, "SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='sanctionner'"))?.n || 0),
  }
  return {
    ok: true, at: now, actions: AUTONOMIE_ACTION_LABELS, categories: AUTONOMIE_CATEGORIE_LABELS,
    counts, decisions, cycles, affectations, hr: hrAgents, besoins, escalades,
    etat: { derniereBoucle: await villeAutonomieGetEtat(db, 'derniere_boucle', null), escalade: await villeAutonomieGetEtat(db, 'escalade', null) },
  }
}
