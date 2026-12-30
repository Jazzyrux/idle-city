// Idle City · Budget réel : dépenses par agent et par bureau, coût par exécution,
// plafond qui arrête l'agent, journal des exécutions et réessai propre.
// Le grand livre unique est ville_depenses : créations (backfill inclus) + exécutions.
// Aucun chiffre n'est inventé : une donnée absente reste null (« — » à l'écran).

async function villeSqlTry(fn, fallback = null) {
  try { return await fn() } catch { return fallback }
}

function villeBudgetNombre(v, fallback = null) {
  if (v === null || v === undefined || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

async function villeBudgetRegles(db) {
  const rules = await villeEdictRules(db).catch(() => ({}))
  return {
    coutExecution: Math.max(0, villeBudgetNombre(rules.coutExecution, 1)),
    plafondAgent: Math.max(0, villeBudgetNombre(rules.plafondAgent, 100)),
    budgetParBureau: Math.max(0, villeBudgetNombre(rules.budgetParBureau, 300)),
    salaireExecution: Math.max(0, villeBudgetNombre(rules.salaireExecution, 2)),
  }
}

// Période budgétaire = journée simulée en cours (epoch de truman_state), à défaut journée UTC.
// Dépenses et revenus du travail réel repartent à chaque journée simulée : un plafond
// n'est jamais un mur définitif.
async function villeBudgetPeriode(db, now = Date.now()) {
  const jourMs = 86400000
  let epoch = null
  try {
    const row = await sql(db, "SELECT valeur FROM truman_state WHERE cle='monde'").first()
    const m = row?.valeur ? JSON.parse(row.valeur) : null
    if (m && Number.isFinite(Number(m.epoch))) epoch = Number(m.epoch)
  } catch {}
  if (!epoch) {
    const debut = Math.floor(now / jourMs) * jourMs
    return { debut, fin: debut + jourMs, jour: null, simule: false, libelle: 'Journée UTC' }
  }
  const abs = 36000 + Math.max(0, now - epoch) / 1000
  const jour = 1 + Math.floor(abs / 86400)
  let debut = epoch + ((jour - 1) * 86400 - 36000) * 1000
  if (jour === 1) debut = Math.max(epoch, debut)
  const fin = epoch + (jour * 86400 - 36000) * 1000
  return { debut, fin, jour, simule: true, libelle: `Journée simulée · Jour ${jour}`, epoch }
}

async function villeBudgetBureauAgent(db, agentId, bureauHint = null) {
  const org = villeOrg()
  if (bureauHint && org.bureaux.some(b => b.id === bureauHint)) return bureauHint
  const eq = await villeSqlTry(() => sql(db, 'SELECT bureau FROM ville_equipe WHERE agent=?', String(agentId || '')).first(), null)
  if (eq?.bureau && org.bureaux.some(b => b.id === eq.bureau)) return eq.bureau
  const ch = await getPersonnage(db, agentId).catch(() => null)
  if (ch?.office && org.bureaux.some(b => b.id === ch.office)) return ch.office
  return bureauHint || null
}

async function villeBudgetDepenseBureau(db, bureau, periode = null) {
  if (!bureau) return 0
  const p = periode || await villeBudgetPeriode(db)
  const row = await villeSqlTry(() => sql(db, 'SELECT COALESCE(SUM(cout),0) c FROM ville_depenses WHERE bureau=? AND at>=? AND at<?', bureau, p.debut, p.fin).first(), null)
  return Number(row?.c || 0)
}
async function villeBudgetDepenseAgent(db, agentId, periode = null) {
  if (!agentId) return 0
  const p = periode || await villeBudgetPeriode(db)
  const row = await villeSqlTry(() => sql(db, 'SELECT COALESCE(SUM(cout),0) c FROM ville_depenses WHERE agent=? AND at>=? AND at<?', agentId, p.debut, p.fin).first(), null)
  return Number(row?.c || 0)
}

// Revenus simulés du travail réel (circuit « pont_reel ») : salaires crédités aux agents.
async function villeBudgetRevenuAgent(db, agentId, periode = null) {
  if (!agentId) return 0
  const p = periode || await villeBudgetPeriode(db)
  const row = await villeSqlTry(() => sql(db, "SELECT COALESCE(SUM(montant),0) m FROM ville_economie WHERE circuit='pont_reel' AND categorie IN ('salaire_reel','dotation_reelle') AND compte=? AND at>=? AND at<?", 'agent:' + agentId, p.debut, p.fin).first(), null)
  return Math.max(0, Number(row?.m || 0))
}
// Le bureau est crédité du montant des salaires réels de ses agents : travail produit par l'équipe.
async function villeBudgetRevenuBureau(db, bureau, periode = null) {
  if (!bureau) return 0
  const p = periode || await villeBudgetPeriode(db)
  const rows = await villeSqlTry(() => sql(db, "SELECT compte, COALESCE(SUM(montant),0) m FROM ville_economie WHERE circuit='pont_reel' AND categorie IN ('salaire_reel','dotation_reelle') AND compte LIKE 'agent:%' AND at>=? AND at<? GROUP BY compte", p.debut, p.fin).all(), { results: [] })
  let total = 0
  for (const r of rows.results || []) {
    const agentId = String(r.compte || '').slice(6)
    if (!agentId) continue
    const b = await villeBudgetBureauAgent(db, agentId)
    if (b === bureau) total += Number(r.m || 0)
  }
  return Math.max(0, total)
}

// Compteur de dépense : le budget en ₳ mesure ce qui est dépensé et ce qu'il reste.
// Il n'arrête plus aucune exécution : `bloque` reste toujours faux et `depasse` signale
// un dépassement comme une information lisible (datée dans les bilans et à l'écran).
function villeBudgetControleEtat({ depenseAgent = 0, plafondAgent = null, revenuAgent = 0, depenseBureau = 0, budgetBureau = null, revenuBureau = 0, cout = 0 } = {}) {
  const da = Number(depenseAgent) || 0, db = Number(depenseBureau) || 0, c = Math.max(0, Number(cout) || 0)
  const ra = Math.max(0, Number(revenuAgent) || 0), rb = Math.max(0, Number(revenuBureau) || 0)
  const pa = plafondAgent == null ? null : Number(plafondAgent)
  const pb = budgetBureau == null ? null : Number(budgetBureau)
  const paEff = pa == null ? null : pa + ra
  const pbEff = pb == null ? null : pb + rb
  const depasseAgent = paEff != null && (da >= paEff || da + c > paEff)
  const depasseBureau = pbEff != null && (db >= pbEff || db + c > pbEff)
  const raison = depasseAgent
    ? `plafond de l'agent dépassé (${da}/${paEff} ₳, exécution à ${c} ₳${ra > 0 ? `, dont ${ra} ₳ de revenus de travail réel` : ''})`
    : depasseBureau
      ? `budget du bureau dépassé (${db}/${pbEff} ₳, exécution à ${c} ₳${rb > 0 ? `, dont ${rb} ₳ de revenus de travail réel` : ''})`
      : null
  return {
    ok: true, bloque: false, depasse: depasseAgent || depasseBureau, depasseAgent, depasseBureau, raison,
    depenseAgent: da, plafondAgent: pa, revenuAgent: ra, plafondEffectifAgent: paEff, resteAgent: paEff == null ? null : Math.max(0, paEff - da),
    depassementAgent: paEff == null ? 0 : Math.max(0, da - paEff),
    depenseBureau: db, budgetBureau: pb, revenuBureau: rb, budgetEffectifBureau: pbEff, resteBureau: pbEff == null ? null : Math.max(0, pbEff - db),
    depassementBureau: pbEff == null ? 0 : Math.max(0, db - pbEff),
    cout: c,
  }
}

async function villeBudgetControle(db, { agent = null, bureau = null, cout = null } = {}) {
  const regles = await villeBudgetRegles(db)
  const periode = await villeBudgetPeriode(db)
  const b = await villeBudgetBureauAgent(db, agent, bureau)
  const depenseAgent = agent ? await villeBudgetDepenseAgent(db, agent, periode) : 0
  const depenseBureau = b ? await villeBudgetDepenseBureau(db, b, periode) : 0
  const revenuAgent = agent ? await villeBudgetRevenuAgent(db, agent, periode) : 0
  const revenuBureau = b ? await villeBudgetRevenuBureau(db, b, periode) : 0
  const c = cout == null ? regles.coutExecution : Math.max(0, Number(cout) || 0)
  const etat = villeBudgetControleEtat({ depenseAgent, plafondAgent: regles.plafondAgent, revenuAgent, depenseBureau, budgetBureau: regles.budgetParBureau, revenuBureau, cout: c })
  return { ...etat, agent: agent || null, bureau: b, regles, periode, cout: c, motif: etat.raison ? `Budget compteur : ${etat.raison} — la production continue.` : null }
}

async function villeBudgetDebiter(db, { agent = null, bureau = null, type = 'execution', ref = null, tache = null, cout = null, detail = null, at = Date.now() } = {}) {
  const regles = await villeBudgetRegles(db)
  const b = await villeBudgetBureauAgent(db, agent, bureau)
  const c = cout == null ? (type === 'execution' ? regles.coutExecution : 0) : Math.max(0, Number(cout) || 0)
  const ins = await sql(db, 'INSERT INTO ville_depenses(at,bureau,agent,type,ref,tache,cout,detail) VALUES(?,?,?,?,?,?,?,?)',
    at, b, agent || null, type, ref, tache, c, detail ? String(detail).slice(0, 400) : null).run()
  const periode = await villeBudgetPeriode(db, at)
  return {
    depense_id: ins.meta.last_row_id, at, agent: agent || null, bureau: b, type, ref, tache: tache ?? null,
    cout: c, detail: detail || null,
    depenseAgent: await villeBudgetDepenseAgent(db, agent, periode), depenseBureau: await villeBudgetDepenseBureau(db, b, periode),
  }
}


// Enregistre une exécution réelle dans le journal (ville_executions) et débite son coût.
// `facturer:false` pour un refus ou une exécution interne non facturée (cout null).
async function villeBudgetEnregistrerExecution(db, {
  personnage, kind, tool, input, output, ok, at = Date.now(), ms = 0, bureau = null,
  cout = null, facturer = false, tentative = 1, retry_de = null, budget_bloque = false, detail = null,
} = {}) {
  const regles = await villeBudgetRegles(db)
  const b = await villeBudgetBureauAgent(db, personnage, bureau)
  const c = budget_bloque ? 0 : (cout == null ? (facturer ? regles.coutExecution : null) : Math.max(0, Number(cout) || 0))
  let depenseId = null
  if (facturer && !budget_bloque && c != null && c > 0) {
    const dep = await villeBudgetDebiter(db, {
      agent: personnage, bureau: b, type: 'execution', ref: `${kind || 'execution'}:${tool || 'poste'}`,
      cout: c, at, detail: detail || (String(output || '').slice(0, 180) || null),
    })
    depenseId = dep.depense_id
  }
  const ins = await sql(db, `INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,bureau,cout,tentative,retry_de,budget_bloque)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    personnage, kind, tool, JSON.stringify(input || {}).slice(0, 1000), String(output || '').slice(0, 900), ok ? 1 : 0,
    at, Math.max(0, Number(ms) || 0), b, c, tentative || 1, retry_de ?? null, budget_bloque ? 1 : 0).run()
  const id = ins.meta.last_row_id
  if (ok && tool && typeof villeConnexionEnregistrerUsage === 'function') await villeConnexionEnregistrerUsage(db, tool, at, id).catch(() => {})
  // Travail réel confirmé : salaire simulé versé à l'agent (et au bureau) via l'économie du jeu.
  if (ok && !budget_bloque && typeof villeEconomiePayerTravail === 'function') {
    await villeEconomiePayerTravail(db, {
      id, personnage, kind, tool, input, output, ok: true, at, ms, bureau: b, cout: c, budget_bloque: 0,
    }).catch(() => null)
  }
  return { id, depense_id: depenseId, bureau: b, cout: c, ok: Boolean(ok), budget_bloque: Boolean(budget_bloque) }
}

async function villeBudgetVue(db) {
  const org = villeOrg()
  const regles = await villeBudgetRegles(db)
  const periode = await villeBudgetPeriode(db)
  const chars = await getPersonnages(db).catch(() => [])
  const postes = (await villeSqlTry(() => sql(db, 'SELECT * FROM ville_postes ORDER BY agent').all(), { results: [] })).results || []
  const posteByAgent = new Map(postes.map(p => [p.agent, p]))
  const depBureau = new Map((await villeSqlTry(() => sql(db, 'SELECT bureau,COALESCE(SUM(cout),0) c FROM ville_depenses WHERE at>=? AND at<? GROUP BY bureau', periode.debut, periode.fin).all(), { results: [] })).results.map(r => [r.bureau, Number(r.c) || 0]))
  const depAgent = new Map((await villeSqlTry(() => sql(db, 'SELECT agent,COALESCE(SUM(cout),0) c FROM ville_depenses WHERE agent IS NOT NULL AND at>=? AND at<? GROUP BY agent', periode.debut, periode.fin).all(), { results: [] })).results.map(r => [r.agent, Number(r.c) || 0]))
  const revRows = (await villeSqlTry(() => sql(db, "SELECT compte,COALESCE(SUM(montant),0) m FROM ville_economie WHERE circuit='pont_reel' AND categorie IN ('salaire_reel','dotation_reelle') AND compte LIKE 'agent:%' AND at>=? AND at<? GROUP BY compte", periode.debut, periode.fin).all(), { results: [] })).results || []
  const revAgent = new Map(revRows.map(r => [String(r.compte || '').slice(6), Math.max(0, Number(r.m) || 0)]))
  const revBureau = new Map()
  for (const [agentId, montant] of revAgent) {
    const b = await villeBudgetBureauAgent(db, agentId)
    if (b) revBureau.set(b, (revBureau.get(b) || 0) + montant)
  }
  const execCounts = new Map((await villeSqlTry(() => sql(db, 'SELECT personnage,COUNT(*) n,SUM(CASE WHEN ok=1 THEN 1 ELSE 0 END) ok FROM ville_executions GROUP BY personnage').all(), { results: [] })).results.map(r => [r.personnage, { total: Number(r.n) || 0, ok: Number(r.ok) || 0 }]))
  const bureauLabel = id => org.bureaux.find(b => b.id === id)?.label || id || null
  const bureaux = org.bureaux.map(b => {
    const depense = depBureau.get(b.id) || 0
    const revenu = revBureau.get(b.id) || 0
    const budgetEffectif = regles.budgetParBureau + revenu
    const agents = chars.filter(c => c.office === b.id).map(c => {
      const dep = depAgent.get(c.id) || 0
      const rev = revAgent.get(c.id) || 0
      const plafondEffectif = regles.plafondAgent + rev
      return { id: c.id, name: c.name || c.id, depense: dep, plafond: regles.plafondAgent, revenu: rev, plafondEffectif, reste: Math.max(0, plafondEffectif - dep), bloque: false, depasse: dep >= plafondEffectif }
    })
    return {
      bureau: b.id, label: b.label, building: b.building, room: b.room,
      budget: regles.budgetParBureau, revenu, budgetEffectif, depense,
      restant: Math.max(0, regles.budgetParBureau - depense), restantEffectif: Math.max(0, budgetEffectif - depense),
      agents: agents.length, agentsBloques: 0, agentsDepasses: agents.filter(a => a.depasse).length,
    }
  })
  const agents = chars.map(c => {
    const b = c.office || null
    const dep = depAgent.get(c.id) || 0
    const rev = revAgent.get(c.id) || 0
    const depB = depBureau.get(b) || 0
    const revB = revBureau.get(b) || 0
    const plafondEffectif = regles.plafondAgent + rev
    const budgetEffectif = regles.budgetParBureau + revB
    const ex = execCounts.get(c.id) || { total: 0, ok: 0 }
    const poste = posteByAgent.get(c.id) || null
    return {
      id: c.id, name: c.name || c.id, role: c.role || '', office: b, bureau_label: bureauLabel(b),
      piece: poste?.piece || null, poste: poste?.poste || null,
      depense: dep, plafond: regles.plafondAgent, revenu: rev, plafondEffectif,
      reste: Math.max(0, plafondEffectif - dep), reste_base: Math.max(0, regles.plafondAgent - dep), resteEffectif: Math.max(0, plafondEffectif - dep),
      depense_bureau: depB, budget_bureau: regles.budgetParBureau, revenu_bureau: revB, budget_bureau_effectif: budgetEffectif,
      reste_bureau: Math.max(0, budgetEffectif - depB), reste_bureau_base: Math.max(0, regles.budgetParBureau - depB),
      executions: ex.total, succes: ex.ok,
      bloque: false, depasse: dep >= plafondEffectif || depB >= budgetEffectif,
      actif: c.actif !== false && c.retire !== true,
    }
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const depRows = (await villeSqlTry(() => sql(db, `SELECT d.*, p.data AS personnage_data FROM ville_depenses d
    LEFT JOIN ville_personnages p ON p.id=d.agent ORDER BY d.id DESC LIMIT 120`).all(), { results: [] })).results || []
  const depenses = depRows.map(r => {
    let nom = r.agent || null
    try { const data = r.personnage_data ? JSON.parse(r.personnage_data) : null; nom = data?.name || nom } catch {}
    return {
      id: r.id, at: r.at, bureau: r.bureau || null, bureau_label: bureauLabel(r.bureau),
      agent: r.agent || null, agent_nom: nom, type: r.type, ref: r.ref || null, tache: r.tache ?? null,
      cout: r.cout == null ? null : Number(r.cout), detail: r.detail || null,
    }
  })
  const execRows = (await villeSqlTry(() => sql(db, `SELECT e.id,e.personnage,e.kind,e.tool,e.output,e.ok,e.at,e.ms,e.bureau,e.cout,e.tentative,e.retry_de,e.budget_bloque
    FROM ville_executions e ORDER BY e.id DESC LIMIT 120`).all(), { results: [] })).results || []
  const charNames = new Map(chars.map(c => [c.id, c.name || c.id]))
  const executions = execRows.map(r => ({
    id: r.id, at: r.at, personnage: r.personnage, agent_nom: charNames.get(r.personnage) || r.personnage || null,
    bureau: r.bureau || null, bureau_label: bureauLabel(r.bureau), kind: r.kind || null, tool: r.tool || null,
    output: r.output || null, ok: Number(r.ok) === 1, ms: r.ms == null ? null : Number(r.ms),
    cout: r.cout == null ? null : Number(r.cout), tentative: r.tentative ?? null, retry_de: r.retry_de ?? null,
    budget_bloque: Number(r.budget_bloque) === 1, reessayable: Number(r.ok) !== 1,
  }))
  const pontAgg = (await villeSqlTry(() => sql(db, "SELECT COUNT(DISTINCT execution_id) n, COALESCE(SUM(CASE WHEN categorie='salaire_reel' AND compte LIKE 'agent:%' THEN montant ELSE 0 END),0) salaires, COALESCE(SUM(CASE WHEN categorie='salaire_reel' THEN montant ELSE 0 END),0) caisse FROM ville_economie WHERE circuit='pont_reel'").first(), null)) || {}
  const pontDerniers = (await villeSqlTry(() => sql(db, "SELECT at,compte,montant,execution_id,modele,libelle,ref FROM ville_economie WHERE circuit='pont_reel' AND categorie='salaire_reel' AND compte LIKE 'agent:%' ORDER BY id DESC LIMIT 12").all(), { results: [] })).results || []
  const dotAgg = (await villeSqlTry(() => sql(db, "SELECT COUNT(*) n, COALESCE(SUM(montant),0) total FROM ville_economie WHERE circuit='pont_reel' AND categorie='dotation_reelle' AND compte LIKE 'agent:%'").first(), null)) || {}
  const dotDerniers = (await villeSqlTry(() => sql(db, "SELECT at,compte,montant,sim_jour,libelle FROM ville_economie WHERE circuit='pont_reel' AND categorie='dotation_reelle' AND compte LIKE 'agent:%' ORDER BY id DESC LIMIT 6").all(), { results: [] })).results || []
  const pontReel = {
    executionsPayees: Number(pontAgg.n || 0),
    salairesVerses: Math.round(Number(pontAgg.salaires || 0) * 100) / 100,
    caisseSolde: Math.round(Number(pontAgg.caisse || 0) * 100) / 100,
    dotationsVersees: Math.round(Number(dotAgg.total || 0) * 100) / 100,
    dotationsNombre: Number(dotAgg.n || 0),
    dotationDerniers: dotDerniers.map(r => ({ at: r.at, agent: String(r.compte || '').slice(6), montant: Number(r.montant), sim_jour: r.sim_jour ?? null, libelle: r.libelle })),
    derniers: pontDerniers.map(r => ({ at: r.at, agent: String(r.compte || '').slice(6), montant: Number(r.montant), execution_id: r.execution_id ?? null, modele: r.modele || null, libelle: r.libelle, ref: r.ref || null })),
  }
  return {
    ok: true, at: Date.now(), regles, periode, bureaux, agents, depenses, executions, pontReel,
    counts: {
      depenseTotale: [...depBureau.values()].reduce((n, x) => n + x, 0),
      revenuTravailReel: Math.round([...revAgent.values()].reduce((n, x) => n + x, 0) * 100) / 100,
      executions: executions.length,
      echecs: executions.filter(e => !e.ok).length,
      bloquesBudget: executions.filter(e => e.budget_bloque).length,
      agentsBloques: 0,
      agentsDepasses: agents.filter(a => a.depasse).length,
      paiementsTravailReel: pontReel.executionsPayees,
    },
  }
}

// Réessai propre : l'ancienne ligne du journal reste immuable ; une nouvelle ligne
// porte retry_de + tentative+1, le même agent et le même outil, et les droits comme
// le budget sont revérifiés avant toute nouvelle dépense.
async function villeExecutionReessayer(db, env, { id, par = 'shangshu' } = {}) {
  const old = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', Number(id)).first()
  if (!old) return { ok: false, status: 404, error: 'Exécution inconnue : ' + (id ?? '—') }
  if (Number(old.ok) === 1) return { ok: false, status: 409, error: 'Exécution réussie : rien à réessayer.' }
  const ch = await getPersonnage(db, old.personnage)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu pour cette exécution : ' + (old.personnage || '—') }
  let input = {}
  try { input = old.input ? JSON.parse(old.input) : {} } catch {}
  const tentative = Math.max(1, Number(old.tentative) || 1) + 1
  const kind = old.kind || 'execution'
  const outil = ['chat', 'modele', 'poste', 'delegation', 'ordre', 'cycle'].includes(kind) || ['poste', 'auto', 'chat'].includes(old.tool) ? null : (old.tool || null)
  const etat = await villeDroitsVerifierPoste(db, ch.id, { contexte: `réessai exécution n°${old.id}`, journaliser: false, par })
  let droitOk = etat.ok
  let motifDroit = etat.motif || null
  if (droitOk && outil && !(etat.outils || []).includes(outil)) {
    droitOk = false
    motifDroit = `Droit « ${outil} » refusé à ${ch.name || ch.id} : la pièce n'accorde plus cet outil (réessai exécution n°${old.id}).`
    await villeDroitsJournaliser(db, { action: 'refus', piece: etat.piece?.id || null, agent: ch.id, outil, motif: motifDroit, par, contexte: 'réessai' }).catch(() => {})
  }
  if (!droitOk) {
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind, tool: old.tool || 'poste', input, output: motifDroit || 'Refus', ok: false,
      at: Date.now(), ms: 0, bureau: etat.agent?.office || null, facturer: false,
      budget_bloque: Boolean(etat.budget_bloque), cout: etat.budget_bloque ? 0 : null,
      tentative, retry_de: old.id, detail: etat.budget_bloque ? 'plafond atteint au réessai' : 'droit refusé au réessai',
    })
    return { ok: false, status: etat.budget_bloque ? 402 : 403, error: motifDroit, budget_bloque: Boolean(etat.budget_bloque), execution: ex, retry_de: old.id, tentative }
  }
  const marquer = async (newId, patch = {}) => {
    if (!newId) return null
    await sql(db, 'UPDATE ville_executions SET retry_de=?,tentative=?,bureau=COALESCE(bureau,?) WHERE id=?', old.id, tentative, ch.office || null, newId).run()
    return await sql(db, 'SELECT * FROM ville_executions WHERE id=?', newId).first()
  }
  const started = Date.now()
  try {
    if (kind === 'mission' || kind === 'sous-agent') {
      const r = await runVilleMission(db, env, { personnage: ch.id, connector: old.tool, query: input.query || '', mission: input.mission || '', kind })
      const newId = r.output?.execution_id || r.execution_id || null
      const row = newId ? await marquer(newId) : null
      return { ok: r.ok, status: r.ok ? 200 : (r.status || 502), error: r.error, output: r.output, execution: row ? villeBudgetExecView(row, ch) : null, retry_de: old.id, tentative }
    }
    if (kind === 'outil' && old.tool) {
      try {
        const result = await villeReadConnector(db, old.tool, input.query || '')
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind: 'outil', tool: old.tool, input, output: String(result.summary).slice(0, 900), ok: true,
          at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true, tentative, retry_de: old.id, detail: 'réessai',
        })
        const row = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', ex.id).first()
        return { ok: true, status: 200, execution: row ? villeBudgetExecView(row, ch) : null, result: { summary: result.summary, rows: result.rows || 0 }, retry_de: old.id, tentative, cout: ex.cout }
      } catch (e) {
        const message = e?.publicMessage || String(e?.message || e).slice(0, 240)
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind: 'outil', tool: old.tool, input, output: message, ok: false,
          at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true, tentative, retry_de: old.id, detail: 'réessai en échec',
        })
        const row = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', ex.id).first()
        return { ok: false, status: 502, error: message, execution: row ? villeBudgetExecView(row, ch) : null, retry_de: old.id, tentative, cout: ex.cout }
      }
    }
    if (kind === 'cahier' && input.tache) {
      const rows = await villeBacklogActionnables(db)
      const t = rows.find(x => x.id === input.tache)
      if (!t) return { ok: false, status: 409, error: 'Tâche du cahier déjà terminée ou non exécutable.' }
      const r = await villeBacklogExecuterTache(db, env, t, { at: Date.now() })
      const row = r.ok ? await marquer(r.execution?.id) : null
      return { ok: r.ok, status: r.ok ? 200 : 502, error: r.motif, execution: row ? villeBudgetExecView(row, ch) : (r.execution || null), outbox: r.outbox, preuve: r.preuve, retry_de: old.id, tentative }
    }
    if (kind === 'chat' || kind === 'modele') {
      if (kind === 'chat') {
        const r = await villeRespond(db, env, ch, input.channel || 'person:' + ch.id, input.question || '', { kind: 'chat' })
        const last = await sql(db, 'SELECT id FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 1', ch.id).first()
        if (last) await sql(db, 'UPDATE ville_executions SET kind=?,tool=? WHERE id=?', kind, old.tool || 'poste', last.id).run()
        const row = last ? await marquer(last.id) : null
        return { ok: r.ok, status: r.ok ? 200 : (r.status || 502), error: r.error, message: r.message, execution: row ? villeBudgetExecView(row, ch) : null, retry_de: old.id, tentative }
      }
      try {
        const model = String(old.tool || 'auto')
        const res = await villeCallModelForRetry(db, env, ch, input, model)
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind: 'modele', tool: res.model || model, input, output: String(res.text).slice(0, 900), ok: true,
          at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true, tentative, retry_de: old.id, detail: 'réessai',
        })
        const row = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', ex.id).first()
        return { ok: true, status: 200, execution: row ? villeBudgetExecView(row, ch) : null, text: res.text, model: res.model, retry_de: old.id, tentative, cout: ex.cout }
      } catch (e) {
        const message = String(e?.message || e).slice(0, 240)
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind: 'modele', tool: old.tool || 'auto', input, output: message, ok: false,
          at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true, tentative, retry_de: old.id, detail: 'réessai en échec',
        })
        const row = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', ex.id).first()
        return { ok: false, status: 502, error: message, execution: row ? villeBudgetExecView(row, ch) : null, retry_de: old.id, tentative, cout: ex.cout }
      }
    }
    return { ok: false, status: 409, error: `Type d'exécution non réessayable : ${kind}.` }
  } catch (e) {
    return { ok: false, status: 502, error: String(e?.message || e).slice(0, 240), retry_de: old.id, tentative }
  }
}

function villeBudgetExecView(r, ch = null) {
  return {
    id: r.id, personnage: r.personnage, agent_nom: ch?.name || r.personnage, kind: r.kind, tool: r.tool,
    output: r.output, ok: Number(r.ok) === 1, at: r.at, ms: r.ms, bureau: r.bureau || null,
    cout: r.cout == null ? null : Number(r.cout), tentative: r.tentative ?? null, retry_de: r.retry_de ?? null,
    budget_bloque: Number(r.budget_bloque) === 1,
  }
}

async function villeCallModelForRetry(db, env, ch, input, model) {
  if (typeof villeModel === 'function') {
    const history = await villeHistory(db, input.channel || 'person:' + ch.id, 12).catch(() => [])
    const question = String(input.question || 'Réessaie la dernière demande.')
    return await villeModel(env, { ...ch, model: model || ch.model }, history, question, '')
  }
  throw Error('Modèle indisponible pour le réessai.')
}


async function villeStarnetGet(db, pathname, env = null, url = null) {
  if (typeof villeStarnetTranche2Get === 'function') {
    const t2 = await villeStarnetTranche2Get(db, pathname, env, url)
    if (t2) return t2
  }
  if (typeof villeStarReelGet === 'function') {
    const reel = await villeStarReelGet(db, pathname, env)
    if (reel) return reel
  }
  if (pathname === '/budget') return await villeBudgetVue(db)
  if (pathname === '/recrutements') return await villeRecrutementVue(db)
  if (pathname === '/executions') {
    const executions = (await sql(db, 'SELECT * FROM ville_executions ORDER BY id DESC LIMIT 100').all()).results.map(e => ({
      ...e, input: e.input ? (() => { try { return JSON.parse(e.input) } catch { return e.input } })() : null,
      ok: Number(e.ok), ok_bool: Number(e.ok) === 1, cout: e.cout == null ? null : Number(e.cout), tentative: e.tentative ?? null,
      retry_de: e.retry_de ?? null, budget_bloque: Number(e.budget_bloque) === 1, reessayable: Number(e.ok) !== 1,
    }))
    const livrables = (await villeSqlTry(() => sql(db, 'SELECT id,at,personnage,bureau,connector,query,summary,rows,run_id,file FROM ville_outputs ORDER BY id DESC LIMIT 50').all(), { results: [] })).results || []
    return { ok: true, at: Date.now(), executions, livrables }
  }
  return null
}

async function villeStarnetPost(db, env, pathname, body = {}) {
  if (typeof villeStarnetTranche2Post === 'function') {
    const t2 = await villeStarnetTranche2Post(db, env, pathname, body)
    if (t2) return t2
  }
  if (typeof villeStarReelPost === 'function') {
    const reel = await villeStarReelPost(db, env, pathname, body)
    if (reel) return reel
  }
  if (pathname === '/executions/reessayer') {
    const r = await villeExecutionReessayer(db, env, { id: body.id, par: body.par || 'shangshu' })
    if (r.ok) return Response.json(r, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
    return Response.json({ ...r, message: r.error }, { status: r.status || 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (pathname === '/budget/regles') {
    const allowed = ['coutExecution', 'plafondAgent', 'budgetParBureau', 'salaireExecution', 'coutAgent', 'coutSousAgent', 'coutRobot', 'plafondAgents', 'plafondRobots', 'seuilApprobation', 'laisseNuit', 'starnetPlafondRun', 'starnetPlafondAgent', 'starnetPlafondJour', 'starnetPlafondGlobal']
    for (const cle of allowed) {
      if (body[cle] === undefined || body[cle] === null) continue
      const n = Number(body[cle])
      if (!Number.isFinite(n) || n < 0) return Response.json({ ok: false, error: `Valeur invalide pour ${cle}.` }, { status: 400, headers: { 'content-type': 'application/json; charset=utf-8' } })
      await sql(db, 'INSERT INTO ville_edict_regles(cle,valeur) VALUES(?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur', cle, String(n)).run()
    }
    return Response.json({ ok: true, regles: await villeBudgetRegles(db), budget: await villeBudgetVue(db) }, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (pathname === '/recrutements/dossier') {
    const r = await villeRecrutementOuvrirDossier(db, body)
    return Response.json(r.ok ? r : { ok: false, error: r.error, message: r.error }, { status: r.ok ? 200 : (r.status || 400), headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (pathname === '/recrutements/entrevue') {
    const r = await villeRecrutementEntrevue(db, body)
    return Response.json(r.ok ? r : { ok: false, error: r.error, message: r.error }, { status: r.ok ? 200 : (r.status || 400), headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (pathname === '/recrutements/decision') {
    const r = await villeRecrutementDecider(db, env, body)
    return Response.json(r.ok ? r : { ok: false, error: r.error, message: r.error }, { status: r.ok ? 200 : (r.status || 400), headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  return null
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeBudgetTestHooks = {
    villeBudgetRegles, villeBudgetControle, villeBudgetControleEtat, villeBudgetDebiter, villeBudgetPeriode,
    villeBudgetRevenuAgent, villeBudgetRevenuBureau,
    villeBudgetEnregistrerExecution, villeBudgetVue, villeBudgetDepenseAgent, villeBudgetDepenseBureau,
    villeExecutionReessayer, villeStarnetGet, villeStarnetPost,
  }
}
