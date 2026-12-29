// Idle City · Phase 3 §20.4 « Organisation étendue » : équipes réelles, missions
// indépendantes sous budgets et permissions distincts, délégation structurée, règles
// d'approbation, bilans d'exploitation, le tout relié aux agents réellement disponibles
// après inventaire de leurs accès (droits, outils, connecteurs, bureau, modèle).
// Les missions tournent sans intervention : chaque réveil (villeWake, toutes les 60 s en
// production) exécute les missions dues et écrit un bilan mesuré en base.

const VILLE_ORG_DELAI_INITIAL_MS = 30000
const VILLE_ORG_EXTENSION_APPROBATION = 5
const VILLE_ORG_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ville_org_equipes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, chef TEXT, bureau TEXT, membres TEXT NOT NULL, outils TEXT, statut TEXT NOT NULL DEFAULT 'active', at INTEGER NOT NULL, maj INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ville_org_missions (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, equipe_id INTEGER NOT NULL, titre TEXT NOT NULL, type TEXT NOT NULL, objectif TEXT, budget REAL NOT NULL DEFAULT 0, depense REAL NOT NULL DEFAULT 0, executions INTEGER NOT NULL DEFAULT 0, permissions TEXT NOT NULL, agents TEXT NOT NULL, regles TEXT, statut TEXT NOT NULL DEFAULT 'active', autonomie INTEGER NOT NULL DEFAULT 1, cadence_ms INTEGER NOT NULL DEFAULT 120000, prochaine INTEGER, dernier_bilan_at INTEGER, at INTEGER NOT NULL, maj INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ville_org_bilans (id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id INTEGER NOT NULL, equipe_id INTEGER, agent TEXT, type TEXT, at INTEGER NOT NULL, cout REAL NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 0, statut TEXT NOT NULL, resume TEXT, mesures TEXT, objet_table TEXT, objet_id INTEGER)`,
  `CREATE TABLE IF NOT EXISTS ville_org_approbations (id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id INTEGER, action TEXT NOT NULL, montant REAL, motif TEXT, statut TEXT NOT NULL DEFAULT 'en_attente', demandeur TEXT, approbateur TEXT, decide_par TEXT, decide_at INTEGER, at INTEGER NOT NULL, maj INTEGER NOT NULL)`,
]

function villeOrgParse(v, fallback = null) {
  if (v == null) return fallback
  if (typeof v !== 'string') return v
  try { return JSON.parse(v) } catch { return fallback }
}

async function villeOrgEtendueEnsure(db, now = Date.now()) {
  for (const statement of VILLE_ORG_SCHEMA) await sql(db, statement).run()
  const n = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_org_equipes').first())?.n || 0)
  if (!n) await villeOrgEtendueSeed(db, now)
}

// Inventaire réel des agents disponibles et de leurs accès (aucune invention) :
// personnages actifs de l'équipe, outils accordés par les droits, connecteurs, permissions.
async function villeOrgInventaire(db) {
  const chars = await getPersonnages(db).catch(() => [])
  let equipeMap = new Map()
  try { if (typeof villeEquipeMap === 'function') equipeMap = await villeEquipeMap(db) } catch {}
  const outilsParAgent = new Map()
  try {
    const vue = await villeDroitsView(db)
    for (const p of vue.pieces || []) for (const poste of p.postes || []) {
      const set = outilsParAgent.get(poste.agent) || new Set()
      for (const o of p.outils || []) set.add(o)
      outilsParAgent.set(poste.agent, set)
    }
  } catch {}
  const out = []
  for (const c of chars || []) {
    if (!c || !c.id) continue
    const actif = typeof estAgentActif === 'function' ? estAgentActif(c, equipeMap) : (c.actif !== false && c.retire !== true)
    if (!actif) continue
    const droits = [...(outilsParAgent.get(c.id) || [])]
    const acces = [...new Set(['lire', ...(c.permissions || []), ...(c.tools || []), ...(c.connectors || []), ...droits])]
    out.push({
      id: c.id, nom: c.name || c.id, role: c.role || 'Agent', bureau: c.office || null, modele: c.model || 'auto',
      connecteurs: c.connectors || [], outils: c.tools || [], droits_outils: droits, permissions: c.permissions || [], acces,
    })
  }
  return out
}

async function villeOrgEtendueSeed(db, now = Date.now()) {
  const inv = await villeOrgInventaire(db)
  if (!inv.length) return { ok: false, raison: 'aucun agent actif inventorié' }
  const utilise = new Set()
  const specs = [
    { equipe: 'veille', nom: 'Équipe Veille', titre: 'Veille du cahier et de la santé', type: 'veille', requis: ['sources', 'documents'], budget: 20, cadence: 120000, objectif: 'Lire l’état réel du cahier et du service, produire un bilan mesuré et daté.' },
    { equipe: 'production', nom: 'Équipe Production', titre: 'Production réelle du cahier', type: 'production', requis: ['edict', 'production'], budget: 15, cadence: 120000, objectif: 'Exécuter une tâche réelle du cahier avec preuve OUTBOX quand il en reste.' },
    { equipe: 'exploitation', nom: 'Équipe Exploitation', titre: 'Exploitation · économie du quartier', type: 'economie', requis: ['runtime', 'edict'], budget: 10, cadence: 180000, objectif: 'Mesurer les flux réels du quartier et le budget des agents, produire un bilan d’exploitation.' },
  ]
  const creerEquipe = async (code, nom, bureau, chef, membres, outils) => {
    const ins = await sql(db, 'INSERT INTO ville_org_equipes(code,nom,chef,bureau,membres,outils,statut,at,maj) VALUES(?,?,?,?,?,?,?,?,?)',
      code, nom, chef, bureau, JSON.stringify(membres), JSON.stringify(outils), 'active', now, now).run()
    return ins.meta.last_row_id
  }
  for (const sp of specs) {
    let requis = sp.requis.filter(p => inv.some(a => a.acces.includes(p)))
    let candidats = inv.filter(a => requis.every(p => a.acces.includes(p)))
    if (!candidats.length) { requis = []; candidats = inv }
    const libres = candidats.filter(a => !utilise.has(a.id))
    const pool = libres.length ? libres : [...candidats, ...inv.filter(a => !candidats.some(c => c.id === a.id))].filter(a => !utilise.has(a.id))
    const chef = pool[0] || inv.find(a => !utilise.has(a.id)) || inv[0]
    const second = pool[1] || inv.find(a => a.id !== chef.id && !utilise.has(a.id)) || inv.find(a => a.id !== chef.id) || chef
    const membres = [...new Set([chef.id, second.id])]
    for (const id of membres) utilise.add(id)
    const outils = [...new Set(membres.flatMap(id => (inv.find(a => a.id === id)?.acces || []).filter(x => ['sources', 'documents', 'edict', 'production', 'runtime', 'connectors', 'mcp'].includes(x))))]
    const equipeId = await creerEquipe(sp.equipe, sp.nom, chef.bureau || 'bases', chef.id, membres, outils)
    const regles = { seuil_depassement: 0, action_sensible: 'depassement_budget', approbateur: chef.id, extension: VILLE_ORG_EXTENSION_APPROBATION }
    await sql(db, `INSERT INTO ville_org_missions(code,equipe_id,titre,type,objectif,budget,depense,executions,permissions,agents,regles,statut,autonomie,cadence_ms,prochaine,dernier_bilan_at,at,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      'mission-' + sp.equipe, equipeId, sp.titre, sp.type, sp.objectif, sp.budget, 0, 0, JSON.stringify(requis), JSON.stringify(membres), JSON.stringify(regles), 'active', 1, sp.cadence, now + VILLE_ORG_DELAI_INITIAL_MS, null, now, now).run()
  }
  return { ok: true, equipes: specs.length, missions: specs.length }
}

async function villeOrgBilanEcrire(db, { mission, equipeId, agent = null, at, cout = 0, ok = false, statut, resume, mesures = {}, objetTable = null, objetId = null }) {
  const ins = await sql(db, 'INSERT INTO ville_org_bilans(mission_id,equipe_id,agent,type,at,cout,ok,statut,resume,mesures,objet_table,objet_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    mission.id, equipeId ?? mission.equipe_id ?? null, agent, mission.type, at, Math.round((Number(cout) || 0) * 100) / 100, ok ? 1 : 0, statut,
    String(resume || '').slice(0, 800), JSON.stringify(mesures || {}), objetTable, objetId ?? null).run()
  return await sql(db, 'SELECT * FROM ville_org_bilans WHERE id=?', ins.meta.last_row_id).first()
}

// Exécute une mission due : contrôle budget de la mission (dépassement → approbation),
// inventaire des accès (permission requise), budget réel de l'agent, puis action réelle.
async function villeOrgEtendueExecuter(db, missionId, { now = Date.now(), env = {} } = {}) {
  const m = await sql(db, 'SELECT * FROM ville_org_missions WHERE id=?', Number(missionId)).first()
  if (!m) return { ok: false, error: 'Mission inconnue : ' + (missionId ?? '—') }
  const equipe = await sql(db, 'SELECT * FROM ville_org_equipes WHERE id=?', m.equipe_id).first()
  const requis = villeOrgParse(m.permissions, [])
  const agentsMission = villeOrgParse(m.agents, [])
  const reglesMission = villeOrgParse(m.regles, {})
  if (m.statut !== 'active') return { ok: false, non_active: true, statut: m.statut, message: `Mission ${m.code} non active (${m.statut}) : aucune exécution.` }
  const reglesBudget = await villeBudgetRegles(db).catch(() => ({ coutExecution: 1 }))
  const cout = Math.max(0, Number(reglesBudget.coutExecution) || 1)
  const dateIso = new Date(now).toISOString()
  const cadence = Math.max(1000, Number(m.cadence_ms) || 120000)
  // 1. Règle d'approbation : tout dépassement du budget de la mission exige une approbation datée.
  if (Number(m.depense) + cout > Number(m.budget) + 1e-9) {
    let app = await sql(db, "SELECT * FROM ville_org_approbations WHERE mission_id=? AND action='depassement_budget' AND statut='en_attente' ORDER BY id DESC LIMIT 1", m.id).first()
    if (!app) {
      const approbateur = equipe?.chef || agentsMission[0] || null
      const motif = `Dépassement du budget de la mission « ${m.titre} » le ${dateIso} : dépense ${Number(m.depense).toFixed(2)} ₳ + coût ${cout.toFixed(2)} ₳ > budget ${Number(m.budget).toFixed(2)} ₳ — approbation requise par ${approbateur || '—'}.`
      const ins = await sql(db, 'INSERT INTO ville_org_approbations(mission_id,action,montant,motif,statut,demandeur,approbateur,at,maj) VALUES(?,?,?,?,?,?,?,?,?)',
        m.id, 'depassement_budget', cout, motif, 'en_attente', 'mission:' + m.code, approbateur, now, now).run()
      app = await sql(db, 'SELECT * FROM ville_org_approbations WHERE id=?', ins.meta.last_row_id).first()
    }
    await sql(db, "UPDATE ville_org_missions SET statut='attente_approbation',maj=? WHERE id=?", now, m.id).run()
    const b = await villeOrgBilanEcrire(db, { mission: m, agent: null, at: now, cout: 0, ok: false, statut: 'attente_approbation', resume: app.motif, mesures: { budget: Number(m.budget), depense: Number(m.depense), cout, approbation: app.id }, objetTable: 'ville_org_approbations', objetId: app.id })
    return { ok: false, attente: true, approbation: app, bilan: b, message: app.motif }
  }
  // 2. Inventaire réel des accès : l'agent doit être actif et détenir toutes les permissions de la mission.
  const inv = await villeOrgInventaire(db)
  const parId = new Map(inv.map(a => [a.id, a]))
  const agentInv = agentsMission.map(id => parId.get(id)).find(a => a && requis.every(p => a.acces.includes(p))) || null
  if (!agentInv) {
    const resume = `Aucun agent disponible avec les permissions [${requis.join(', ') || '—'}] le ${dateIso} : la mission attend un agent autorisé, aucun coût engagé.`
    const b = await villeOrgBilanEcrire(db, { mission: m, agent: null, at: now, cout: 0, ok: false, statut: 'sans_agent_autorise', resume, mesures: { permissions: requis, agents_mission: agentsMission.length, inventaire: inv.length }, objetTable: 'ville_org_equipes', objetId: m.equipe_id })
    await sql(db, 'UPDATE ville_org_missions SET prochaine=?, maj=? WHERE id=?', now + cadence, now, m.id).run()
    return { ok: false, bloque: true, bilan: b, message: resume }
  }
  // 3. Budget réel de l'agent (plafond de la journée simulée + revenus + dotation) : blocage daté lisible.
  const ctrl = await villeBudgetControle(db, { agent: agentInv.id, bureau: agentInv.bureau }).catch(() => ({ bloque: false }))
  if (ctrl.bloque) {
    const resume = `Blocage daté ${dateIso} : ${ctrl.raison || 'budget de l’agent indisponible'}. Mission maintenue, reprise automatique dès que le budget est reconstitué (journée simulée, revenus, dotation).`
    const b = await villeOrgBilanEcrire(db, { mission: m, agent: agentInv.id, at: now, cout: 0, ok: false, statut: 'bloque_budget', resume, mesures: { depense_agent: ctrl.depenseAgent ?? null, plafond_effectif: ctrl.plafondEffectifAgent ?? null, cout, journal: 'reprise automatique' }, objetTable: 'ville_org_missions', objetId: m.id })
    await sql(db, 'UPDATE ville_org_missions SET prochaine=?, maj=? WHERE id=?', now + cadence, now, m.id).run()
    return { ok: false, bloque: true, bilan: b, message: resume }
  }
  const t0 = Date.now()
  let res
  if (m.type === 'veille') {
    const stats = await villeBacklogStats(db)
    const sante = await villeSanteVue(db)
    const mesures = { taches_ouvertes: stats.tachesOuvertes, executables: stats.tachesExecutablesOuvertes, bloquees: stats.tachesBloquees, terminees: stats.tachesTerminees, total: stats.taches, sante_ok: sante.ok ? 1 : 0, migrations: sante.migrations, tables: sante.tables }
    res = { ok: true, cout, dejaFacture: false, resume: `Veille : ${stats.tachesOuvertes} tâche(s) ouverte(s) dont ${stats.tachesExecutablesOuvertes} exécutable(s) et ${stats.tachesBloquees} bloquée(s) sur ${stats.taches} ; service ${sante.ok ? 'ok' : 'dégradé'}, ${sante.migrations} migration(s), ${sante.tables} table(s).`, mesures, objetTable: 'ville_org_missions', objetId: m.id }
  } else if (m.type === 'production') {
    const list = await villeBacklogActionnables(db).catch(() => [])
    const eqAgents = new Set(agentsMission)
    const ordonnees = [...list.filter(t => eqAgents.has(t.agent)), ...list.filter(t => !eqAgents.has(t.agent))]
    let fait = null
    const essais = []
    for (const t of ordonnees.slice(0, 4)) {
      const r = await villeBacklogExecuterTache(db, env, t, { at: now }).catch(e => ({ ok: false, motif: String(e?.message || e) }))
      essais.push({ tache: t.id, ok: Boolean(r.ok), motif: r.motif || null })
      if (r.ok) { fait = { t, r }; break }
    }
    if (fait) {
      const { t, r } = fait
      res = { ok: true, cout: Number(r.execution.cout) || 0, dejaFacture: true, agent: t.agent || agentInv.id, resume: `Production : tâche du cahier « ${String(t.label).slice(0, 120)} » (lot ${t.lot}) terminée par ${t.agent || agentInv.id} · vérificateur ${t.verif} vert · preuve OUTBOX ${r.outbox.nom} · progression ${r.progression.fait}/${r.progression.total}.`, mesures: { tache: t.id, verif: t.verif, outbox: r.outbox.id, cout: r.execution.cout, fait: r.progression.fait, total: r.progression.total, essais: essais.length }, objetTable: 'ville_outbox', objetId: r.outbox.id }
    } else {
      res = { ok: true, cout: 0, dejaFacture: true, agent: agentInv.id, resume: `Production : aucune tâche exécutable du cahier disponible le ${dateIso} (${list.length} tâche(s) actionnable(s)) ; aucun coût engagé.`, mesures: { taches_actionnables: list.length, essais: essais.length }, objetTable: 'ville_org_missions', objetId: m.id }
    }
  } else if (m.type === 'economie') {
    const budget = typeof villeBudgetVue === 'function' ? await villeBudgetVue(db).catch(() => null) : null
    let quartier = { n: 0, flux: 0 }
    try { quartier = (await sql(db, "SELECT COUNT(DISTINCT compte) n, COUNT(*) flux FROM ville_economie WHERE circuit='quartier'").first()) || quartier } catch {}
    const mesures = {
      comptes_quartier: Number(quartier.n || 0), flux_quartier: Number(quartier.flux || 0),
      agents_budget: budget?.agents?.length ?? null, agents_bloques: budget?.counts?.agentsBloques ?? null,
      executions_payees: budget?.counts?.paiementsTravailReel ?? null, salaires_reels: budget?.pontReel?.salairesVerses ?? null,
      dotations_reelles: budget?.pontReel?.dotationsVersees ?? null,
    }
    const chiffres = Object.entries(mesures).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')
    res = { ok: true, cout, dejaFacture: false, resume: `Exploitation : ${chiffres || 'aucune mesure disponible'}.`, mesures, objetTable: 'ville_org_missions', objetId: m.id }
  } else {
    res = { ok: false, cout: 0, dejaFacture: true, agent: agentInv.id, resume: `Type de mission inconnu : ${m.type}.`, mesures: { type: m.type }, objetTable: 'ville_org_missions', objetId: m.id }
  }
  const executeur = res.agent || agentInv.id
  let executionId = null
  if (res.ok && !res.dejaFacture && res.cout > 0) {
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: executeur, kind: 'mission_org', tool: m.type, input: { mission: m.code, mission_id: m.id, permissions: requis },
      output: String(res.resume || '').slice(0, 900), ok: true, at: now, ms: Date.now() - t0, bureau: agentInv.bureau,
      facturer: true, cout: res.cout, detail: 'mission ' + m.code,
    }).catch(() => null)
    executionId = ex?.id ?? null
  }
  const coutEffectif = res.ok ? Math.max(0, Number(res.cout) || 0) : 0
  const depense = Math.round((Number(m.depense) + coutEffectif) * 100) / 100
  await sql(db, 'UPDATE ville_org_missions SET depense=?,executions=executions+?,dernier_bilan_at=?,prochaine=?,maj=? WHERE id=?',
    depense, res.ok ? 1 : 0, now, now + cadence, now, m.id).run()
  const bilan = await villeOrgBilanEcrire(db, {
    mission: m, agent: executeur, at: now, cout: coutEffectif, ok: Boolean(res.ok), statut: res.ok ? 'ok' : 'echec',
    resume: res.resume, mesures: { ...(res.mesures || {}), execution: executionId, permissions: requis }, objetTable: res.objetTable, objetId: res.objetId,
  })
  const maj = await sql(db, 'SELECT * FROM ville_org_missions WHERE id=?', m.id).first()
  return { ok: Boolean(res.ok), bilan, mission: maj, execution: executionId, message: res.resume }
}

// Réveil des missions : exécute les missions autonomes actives dont l'échéance est passée.
// `force` permet d'exécuter tout de suite une mission précise (bouton ou test).
async function villeOrgEtendueTick(db, now = Date.now(), { env = {}, force = null } = {}) {
  await villeOrgEtendueEnsure(db, now)
  if (globalThis.__villeOrgEtendueBusy) return { ok: true, skipped: true, at: now, executees: 0, bilans: [] }
  globalThis.__villeOrgEtendueBusy = true
  const bilans = []
  try {
    const dues = force != null
      ? ((await sql(db, 'SELECT * FROM ville_org_missions WHERE id=?', Number(force)).all()).results || [])
      : ((await sql(db, "SELECT * FROM ville_org_missions WHERE autonomie=1 AND statut='active' AND prochaine<=? ORDER BY prochaine, id LIMIT 6", now).all()).results || [])
    for (const m of dues) {
      try { const r = await villeOrgEtendueExecuter(db, m.id, { now, env }); if (r.non_active) continue; bilans.push({ mission: m.code, mission_id: m.id, ok: Boolean(r.ok), statut: r.bilan?.statut || null, bilan: r.bilan?.id ?? null, message: r.message || null }) } catch (e) {
        bilans.push({ mission: m.code, mission_id: m.id, ok: false, statut: 'erreur', message: String(e?.message || e).slice(0, 200) })
      }
    }
  } finally { globalThis.__villeOrgEtendueBusy = false }
  return { ok: true, at: now, executees: bilans.length, bilans }
}

// Décision d'approbation : approuver étend le budget de la mission (règle : +5 ₳), refuser la suspend.
async function villeOrgEtendueDecider(db, { id, decision = '', par = 'proprietaire', montant = null, motif = null, at = Date.now() } = {}) {
  await villeOrgEtendueEnsure(db, at)
  const app = await sql(db, 'SELECT * FROM ville_org_approbations WHERE id=?', Number(id)).first()
  if (!app) return { ok: false, status: 404, error: 'Approbation inconnue : ' + (id ?? '—') }
  if (app.statut !== 'en_attente') return { ok: false, status: 409, error: `Approbation déjà traitée (${app.statut}).` }
  const mission = app.mission_id ? await sql(db, 'SELECT * FROM ville_org_missions WHERE id=?', app.mission_id).first() : null
  const approuve = /^(approuv|accept)/i.test(String(decision || ''))
  const regles = villeOrgParse(mission?.regles, {})
  const extension = Math.max(0, Number(montant != null ? montant : (regles.extension ?? VILLE_ORG_EXTENSION_APPROBATION)))
  const statut = approuve ? 'approuvee' : 'refusee'
  await sql(db, 'UPDATE ville_org_approbations SET statut=?,decide_par=?,decide_at=?,maj=?,motif=? WHERE id=?',
    statut, String(par || 'proprietaire'), at, at, String(motif || app.motif || '').slice(0, 600), app.id).run()
  if (mission) {
    if (approuve) await sql(db, "UPDATE ville_org_missions SET budget=?,statut='active',prochaine=?,maj=? WHERE id=?", Math.round((Number(mission.budget) + extension) * 100) / 100, at, at, mission.id).run()
    else await sql(db, "UPDATE ville_org_missions SET statut='suspendue',maj=? WHERE id=?", at, mission.id).run()
  }
  const maj = await sql(db, 'SELECT * FROM ville_org_approbations WHERE id=?', app.id).first()
  const missionMaj = mission ? await sql(db, 'SELECT * FROM ville_org_missions WHERE id=?', mission.id).first() : null
  return { ok: true, approbation: maj, mission: missionMaj, extension: approuve ? extension : 0 }
}

async function villeOrgEtendueDemander(db, { mission_id, action = 'depassement_budget', montant = null, motif = null, at = Date.now(), par = 'mission' } = {}) {
  await villeOrgEtendueEnsure(db, at)
  const m = await sql(db, 'SELECT * FROM ville_org_missions WHERE id=?', Number(mission_id)).first()
  if (!m) return { ok: false, status: 404, error: 'Mission inconnue : ' + (mission_id ?? '—') }
  const equipe = await sql(db, 'SELECT * FROM ville_org_equipes WHERE id=?', m.equipe_id).first()
  const approbateur = equipe?.chef || null
  const texte = String(motif || `Approbation demandée le ${new Date(at).toISOString()} pour la mission « ${m.titre} » (${action}).`).slice(0, 600)
  const ins = await sql(db, 'INSERT INTO ville_org_approbations(mission_id,action,montant,motif,statut,demandeur,approbateur,at,maj) VALUES(?,?,?,?,?,?,?,?,?)',
    m.id, String(action), montant == null ? null : Number(montant), texte, 'en_attente', String(par), approbateur, at, at).run()
  const row = await sql(db, 'SELECT * FROM ville_org_approbations WHERE id=?', ins.meta.last_row_id).first()
  return { ok: true, approbation: row }
}

function villeOrgBilanView(r, missionsById = new Map(), equipesById = new Map(), noms = new Map()) {
  if (!r) return null
  const m = missionsById.get(r.mission_id)
  const e = equipesById.get(r.equipe_id)
  return {
    id: r.id, mission_id: r.mission_id, mission: m?.code || null, mission_titre: m?.titre || null,
    equipe: e?.code || null, equipe_nom: e?.nom || null, agent: r.agent || null, agent_nom: r.agent ? (noms.get(r.agent) || r.agent) : null,
    type: r.type || null, at: r.at, cout: Number(r.cout) || 0, ok: Number(r.ok) === 1, statut: r.statut,
    resume: r.resume || null, mesures: villeOrgParse(r.mesures, {}), objet_table: r.objet_table || null, objet_id: r.objet_id ?? null,
  }
}

function villeOrgApprobationView(r, missionsById = new Map()) {
  if (!r) return null
  const m = missionsById.get(r.mission_id)
  return { id: r.id, mission_id: r.mission_id, mission: m?.code || null, mission_titre: m?.titre || null, action: r.action, montant: r.montant ?? null, motif: r.motif || null, statut: r.statut, demandeur: r.demandeur || null, approbateur: r.approbateur || null, decide_par: r.decide_par || null, decide_at: r.decide_at ?? null, at: r.at }
}

// Vue complète pour l'écran : équipes, missions, bilans, approbations, inventaire des accès.
async function villeOrgEtendueVue(db, now = Date.now()) {
  await villeOrgEtendueEnsure(db, now)
  const inv = await villeOrgInventaire(db)
  const noms = new Map(inv.map(a => [a.id, a.nom]))
  const equipesRows = (await sql(db, 'SELECT * FROM ville_org_equipes ORDER BY id').all()).results || []
  const missionsRows = (await sql(db, 'SELECT * FROM ville_org_missions ORDER BY id').all()).results || []
  const bilansRows = (await sql(db, 'SELECT * FROM ville_org_bilans ORDER BY id DESC LIMIT 30').all()).results || []
  const appRows = (await sql(db, 'SELECT * FROM ville_org_approbations ORDER BY id DESC LIMIT 20').all()).results || []
  const equipesById = new Map(equipesRows.map(e => [e.id, e]))
  const missionsById = new Map(missionsRows.map(m => [m.id, m]))
  const equipes = equipesRows.map(e => ({ id: e.id, code: e.code, nom: e.nom, chef: e.chef, chef_nom: noms.get(e.chef) || e.chef, bureau: e.bureau, membres: villeOrgParse(e.membres, []), membres_noms: villeOrgParse(e.membres, []).map(id => noms.get(id) || id), outils: villeOrgParse(e.outils, []), statut: e.statut, at: e.at }))
  const aggBilans = new Map()
  for (const r of (await sql(db, 'SELECT mission_id, COUNT(*) n, COALESCE(SUM(cout),0) cout, SUM(CASE WHEN ok=1 THEN 1 ELSE 0 END) ok FROM ville_org_bilans GROUP BY mission_id').all()).results || []) aggBilans.set(r.mission_id, { executions: Number(r.n) || 0, cout: Math.round(Number(r.cout || 0) * 100) / 100, ok: Number(r.ok) || 0 })
  const dernierParMission = new Map()
  for (const r of bilansRows) if (!dernierParMission.has(r.mission_id)) dernierParMission.set(r.mission_id, r)
  const missions = missionsRows.map(m => {
    const e = equipesById.get(m.equipe_id)
    const agents = villeOrgParse(m.agents, [])
    const regles = villeOrgParse(m.regles, {})
    const dernier = dernierParMission.get(m.id) ? villeOrgBilanView(dernierParMission.get(m.id), missionsById, equipesById, noms) : null
    const agg = aggBilans.get(m.id) || { executions: 0, cout: 0, ok: 0 }
    return {
      id: m.id, code: m.code, equipe_id: m.equipe_id, equipe: e?.code || null, equipe_nom: e?.nom || null, equipe_chef: e?.chef || null,
      titre: m.titre, type: m.type, objectif: m.objectif || null, budget: Number(m.budget) || 0, depense: Number(m.depense) || 0,
      reste: Math.round(Math.max(0, (Number(m.budget) || 0) - (Number(m.depense) || 0)) * 100) / 100,
      executions: Number(m.executions) || 0, permissions: villeOrgParse(m.permissions, []), agents, agents_noms: agents.map(id => noms.get(id) || id),
      regles_approbation: regles, statut: m.statut, autonomie: Number(m.autonomie) === 1, cadence_ms: Number(m.cadence_ms) || 0,
      prochaine: m.prochaine ?? null, dernier_bilan_at: m.dernier_bilan_at ?? null, dernier_bilan: dernier,
      bilan: agg, at: m.at, maj: m.maj,
    }
  })
  const bilans = bilansRows.map(r => villeOrgBilanView(r, missionsById, equipesById, noms))
  const approbations = appRows.map(r => villeOrgApprobationView(r, missionsById))
  const totalBudget = Math.round(missions.reduce((n, m) => n + m.budget, 0) * 100) / 100
  const totalDepense = Math.round(missions.reduce((n, m) => n + m.depense, 0) * 100) / 100
  const totalBilans = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_org_bilans').first())?.n || 0)
  const bilansOk = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_org_bilans WHERE ok=1').first())?.n || 0)
  return {
    ok: true, at: now, source: 'ville_org_equipes, ville_org_missions, ville_org_bilans, ville_org_approbations, ville_personnages, droits',
    comptes: {
      equipes: equipes.length, missions: missions.length, actives: missions.filter(m => m.statut === 'active').length,
      attente_approbation: missions.filter(m => m.statut === 'attente_approbation').length,
      bilans: totalBilans, bilans_ok: bilansOk, approbations_en_attente: approbations.filter(a => a.statut === 'en_attente').length,
      agents_inventories: inv.length, budget_total: totalBudget, depense_totale: totalDepense,
    },
    equipes, missions, bilans, approbations, inventaire: inv,
    regles: { seuil_depassement: 0, extension_approbation: VILLE_ORG_EXTENSION_APPROBATION, delai_initial_ms: VILLE_ORG_DELAI_INITIAL_MS },
  }
}

async function villeOrganisationEtendueGet(db, pathname, env = null) {
  if (pathname === '/organisation/etendue') return await villeOrgEtendueVue(db)
  if (pathname === '/organisation/etendue/bilans') {
    await villeOrgEtendueEnsure(db)
    const rows = (await sql(db, 'SELECT * FROM ville_org_bilans ORDER BY id DESC LIMIT 60').all()).results || []
    return { ok: true, at: Date.now(), total: rows.length, bilans: rows.map(r => ({ ...r, mesures: villeOrgParse(r.mesures, {}), ok: Number(r.ok) === 1 })) }
  }
  return null
}

function villeOrgJson(body, status = 200) {
  return Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

async function villeOrganisationEtenduePost(db, env, pathname, body = {}) {
  const wrap = r => villeOrgJson(r.ok === false && r.error ? { ...r, message: r.error } : r, r.ok === false ? (r.status || 400) : 200)
  if (pathname === '/organisation/etendue/executer') {
    const at = Number.isFinite(body.at) ? body.at : Date.now()
    return wrap(await villeOrgEtendueTick(db, at, { env, force: body.mission_id ?? null }))
  }
  if (pathname === '/organisation/etendue/approbations/decider') return wrap(await villeOrgEtendueDecider(db, body))
  if (pathname === '/organisation/etendue/approbations/demander') return wrap(await villeOrgEtendueDemander(db, body))
  return null
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeOrgEtendueTestHooks = {
    villeOrgEtendueEnsure, villeOrgEtendueSeed, villeOrgInventaire, villeOrgEtendueExecuter, villeOrgEtendueTick,
    villeOrgEtendueDecider, villeOrgEtendueDemander, villeOrgEtendueVue, villeOrganisationEtendueGet, villeOrganisationEtenduePost,
    VILLE_ORG_EXTENSION_APPROBATION, VILLE_ORG_DELAI_INITIAL_MS,
  }
}
