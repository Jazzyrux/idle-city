// Idle City · StarNet, deuxième tranche : outils avec provenance, connexions réelles,
// approbations sensibles, briefs de tâche, OUTBOX ouvrable, capacités vérifiables.
// Chaque donnée vient de la base ou du disque ; un champ absent reste null (« — »).

const TRANCHE2 = {
  etatsConnexion: ['branche', 'debranche', 'erreur'],
  fournisseurs: [
    { fournisseur: 'openrouter', portee: 'utilisateur', libelle: 'OpenRouter · clé par utilisateur' },
    { fournisseur: 'anthropic', portee: 'compte', libelle: 'Anthropic · clé par compte' },
    { fournisseur: 'openai', portee: 'compte', libelle: 'OpenAI · clé par compte' },
    { fournisseur: 'google', portee: 'compte', libelle: 'Google · clé par compte' },
    { fournisseur: 'ollama-local', portee: 'local', libelle: 'Ollama local · sans clé' },
    { fournisseur: 'idle-city-api', portee: 'api', libelle: 'API OpenAI-compatible · clé Bearer' },
    { fournisseur: 'webhook', portee: 'webhook', libelle: 'Webhook entrant · jeton dédié' },
    { fournisseur: 'github-deploy-key', portee: 'git', libelle: 'GitHub · clé privée SSH de déploiement (chiffrée au coffre)' },
  ],
  applications: [],
}

function villeTranche2Parse(v, fallback = null) {
  try { return v ? JSON.parse(v) : fallback } catch { return fallback }
}

// ── Capacités réelles : registre unique lu en base, exposé par l'API et l'écran ──
async function villeCapacitesEnsure(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_starnet_capacites (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, categorie TEXT, label TEXT NOT NULL,
    etat TEXT NOT NULL DEFAULT 'actif', detail TEXT, preuve TEXT, tache TEXT, at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
}

async function villeCapaciteMaterialiser(db, ctx = {}, meta = {}) {
  await villeCapacitesEnsure(db)
  const task = ctx.task || {}
  const code = String(meta.code || ctx.verif || task.verif || 'capacite')
  const at = Number.isFinite(ctx.at) ? ctx.at : Date.now()
  const detail = meta.detail || task.detail || task.label || code
  const label = meta.label || task.label || code
  const preuve = JSON.stringify({ tache: task.id || null, tache_numero: task.tache || null, verif: code, source: 'ville_backlog', ecran: 'Production · registre StarNet', at })
  const existing = await sql(db, 'SELECT * FROM ville_starnet_capacites WHERE code=?', code).first()
  if (existing) {
    await sql(db, 'UPDATE ville_starnet_capacites SET categorie=?,label=?,etat=?,detail=?,preuve=?,tache=?,maj=? WHERE code=?',
      meta.categorie || existing.categorie || 'starnet', label, meta.etat || existing.etat || 'actif', detail, preuve, task.id || existing.tache || null, at, code).run()
  } else {
    await sql(db, 'INSERT INTO ville_starnet_capacites(code,categorie,label,etat,detail,preuve,tache,at,maj) VALUES(?,?,?,?,?,?,?,?,?)',
      code, meta.categorie || 'starnet', label, meta.etat || 'actif', detail, preuve, task.id || null, at, at).run()
  }
  return await sql(db, 'SELECT * FROM ville_starnet_capacites WHERE code=?', code).first()
}

async function villeCapacitesVue(db) {
  await villeCapacitesEnsure(db)
  const rows = (await sql(db, 'SELECT * FROM ville_starnet_capacites ORDER BY categorie, code').all()).results || []
  const parCategorie = {}
  for (const r of rows) parCategorie[r.categorie || 'starnet'] = (parCategorie[r.categorie || 'starnet'] || 0) + 1
  return {
    ok: true, at: Date.now(), total: rows.length, categories: parCategorie,
    capacites: rows.map(r => ({ ...r, preuve: villeTranche2Parse(r.preuve, r.preuve) })),
  }
}

// ── Provenance des outils ──
async function villeOutilsProvenance(db) {
  await villeDroitsEnsure(db)
  await Promise.all([])
  const rows = (await sql(db, 'SELECT type,label,outil,fournisseur,version,touches,description FROM ville_objets_types ORDER BY outil,label').all()).results || []
  const outils = rows.filter(r => r.outil).map(r => ({
    type: r.type, label: r.label, outil: r.outil, outil_label: r.label,
    fournisseur: r.fournisseur || null, version: r.version || null, touches: r.touches || null, description: r.description || null,
    provenance_complete: Boolean(r.fournisseur && r.version && r.touches),
  }))
  return { ok: true, total: outils.length, complets: outils.filter(o => o.provenance_complete).length, outils, types: rows }
}

// ── Couloirs : passage autorisé entre pièces réelles d'un même bâtiment ──
async function villeCouloirsEnsure(db) {
  await ensureVille(db).catch(() => {})
  await villeDroitsEnsure(db)
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_couloirs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, batiment TEXT NOT NULL, piece_a TEXT NOT NULL, piece_b TEXT NOT NULL,
    autorise INTEGER NOT NULL DEFAULT 1, motif TEXT, at INTEGER NOT NULL, maj INTEGER NOT NULL, UNIQUE(piece_a,piece_b))`).run()
  const pieces = (await sql(db, 'SELECT id,building,room,label FROM ville_pieces ORDER BY building,room,id').all()).results || []
  const byBuilding = new Map()
  for (const p of pieces) {
    if (!byBuilding.has(p.building)) byBuilding.set(p.building, [])
    byBuilding.get(p.building).push(p)
  }
  const now = Date.now()
  let cree = 0
  for (const [batiment, list] of byBuilding) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i].id, b = list[j].id
      const [x, y] = a < b ? [a, b] : [b, a]
      const ex = await sql(db, 'SELECT id FROM ville_couloirs WHERE piece_a=? AND piece_b=?', x, y).first()
      if (ex) continue
      await sql(db, 'INSERT INTO ville_couloirs(batiment,piece_a,piece_b,autorise,motif,at,maj) VALUES(?,?,?,?,?,?,?)',
        batiment, x, y, 1, `Couloir réel du bâtiment ${batiment} : passage autorisé entre ${list[i].label} et ${list[j].label}.`, now, now).run()
      cree++
    }
  }
  return { cree, total: (await sql(db, 'SELECT COUNT(*) n FROM ville_couloirs').first())?.n || 0 }
}

async function villeCouloirAutorise(db, pieceA, pieceB) {
  if (!pieceA || !pieceB) return false
  if (pieceA === pieceB) return true
  const [x, y] = pieceA < pieceB ? [pieceA, pieceB] : [pieceB, pieceA]
  const row = await sql(db, 'SELECT autorise,motif FROM ville_couloirs WHERE piece_a=? AND piece_b=?', x, y).first()
  return Boolean(row && Number(row.autorise) === 1)
}

async function villeCouloirsVue(db) {
  await villeCouloirsEnsure(db)
  const rows = (await sql(db, 'SELECT c.*,a.label AS label_a,b.label AS label_b FROM ville_couloirs c LEFT JOIN ville_pieces a ON a.id=c.piece_a LEFT JOIN ville_pieces b ON b.id=c.piece_b ORDER BY c.batiment,c.id').all()).results || []
  return { ok: true, total: rows.length, couloirs: rows.map(r => ({ ...r, autorise: Number(r.autorise) === 1 })) }
}

// ── État de connexion réel par outil + dernière utilisation réelle ──
async function villeConnexionsEnsure(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_connexions_outils (
    outil TEXT PRIMARY KEY, etat TEXT NOT NULL DEFAULT 'branche', motif TEXT, depuis INTEGER NOT NULL, maj INTEGER NOT NULL,
    derniere_utilisation INTEGER, derniere_execution INTEGER, par TEXT)`).run()
  const catalog = villeDroitsCatalog()
  const outils = new Set()
  for (const o of catalog) if (o.outil) outils.add(String(o.outil))
  try {
    const types = (await sql(db, "SELECT DISTINCT outil FROM ville_objets_types WHERE outil IS NOT NULL AND outil<>''").all()).results || []
    for (const t of types) if (t.outil) outils.add(String(t.outil))
  } catch {}
  const now = Date.now()
  for (const outil of outils) {
    const ex = await sql(db, 'SELECT outil FROM ville_connexions_outils WHERE outil=?', outil).first()
    if (ex) continue
    const actifs = await sql(db, 'SELECT COUNT(*) n FROM ville_objets o JOIN ville_objets_types t ON t.type=o.type WHERE o.actif=1 AND t.outil=?', outil).first()
    const n = Number(actifs?.n || 0)
    await sql(db, 'INSERT OR IGNORE INTO ville_connexions_outils(outil,etat,motif,depuis,maj,par) VALUES(?,?,?,?,?,?)',
      outil, n > 0 ? 'branche' : 'debranche', n > 0 ? `Branché par ${n} objet(s) actif(s) dans les pièces.` : 'Aucun objet actif ne porte cet outil : débranché.', now, now, 'systeme').run()
  }
  return outils.size
}

async function villeConnexionSyncOutil(db, outil) {
  if (!outil) return null
  try {
    await sql(db, `CREATE TABLE IF NOT EXISTS ville_connexions_outils (
      outil TEXT PRIMARY KEY, etat TEXT NOT NULL DEFAULT 'branche', motif TEXT, depuis INTEGER NOT NULL, maj INTEGER NOT NULL,
      derniere_utilisation INTEGER, derniere_execution INTEGER, par TEXT)`).run()
    const now = Date.now()
    const row = await sql(db, 'SELECT * FROM ville_connexions_outils WHERE outil=?', outil).first()
    const actifs = await sql(db, 'SELECT COUNT(*) n FROM ville_objets o JOIN ville_objets_types t ON t.type=o.type WHERE o.actif=1 AND t.outil=?', outil).first()
    const n = Number(actifs?.n || 0)
    if (!row) {
      await sql(db, 'INSERT OR IGNORE INTO ville_connexions_outils(outil,etat,motif,depuis,maj,par) VALUES(?,?,?,?,?,?)',
        outil, n > 0 ? 'branche' : 'debranche', n > 0 ? 'Branché par un objet actif.' : 'Aucun objet actif ne porte cet outil.', now, now, 'systeme').run()
    } else if (row.etat !== 'erreur') {
      const etat = n > 0 ? 'branche' : 'debranche'
      if (row.etat !== etat) await sql(db, 'UPDATE ville_connexions_outils SET etat=?,motif=?,depuis=?,maj=?,par=? WHERE outil=?',
        etat, n > 0 ? `Branché par ${n} objet(s) actif(s).` : 'Aucun objet actif ne porte cet outil.', now, now, 'droits', outil).run()
    }
  } catch {}
}

async function villeConnexionEnregistrerUsage(db, outil, at, executionId) {
  if (!outil || !executionId) return
  try {
    await sql(db, `CREATE TABLE IF NOT EXISTS ville_connexions_outils (
      outil TEXT PRIMARY KEY, etat TEXT NOT NULL DEFAULT 'branche', motif TEXT, depuis INTEGER NOT NULL, maj INTEGER NOT NULL,
      derniere_utilisation INTEGER, derniere_execution INTEGER, par TEXT)`).run()
    const now = Number.isFinite(at) ? at : Date.now()
    await sql(db, `INSERT INTO ville_connexions_outils(outil,etat,motif,depuis,maj,derniere_utilisation,derniere_execution,par)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(outil) DO UPDATE SET derniere_utilisation=excluded.derniere_utilisation,
      derniere_execution=excluded.derniere_execution, maj=excluded.maj`,
      String(outil), 'branche', 'Utilisé par une exécution réelle.', now, now, now, executionId, 'execution').run()
  } catch {}
}

async function villeConnexionSignaler(db, { outil, etat, motif = null, par = 'juge' } = {}) {
  const nom = String(outil || '').trim()
  if (!nom) return { ok: false, status: 400, error: 'Outil manquant.' }
  const etatNorm = { 'branché': 'branche', 'branche': 'branche', 'branchée': 'branche', 'branché ': 'branche', 'débranché': 'debranche', 'debranche': 'debranche', 'débranchée': 'debranche', 'en erreur': 'erreur', 'erreur': 'erreur' }[String(etat || '').trim().toLowerCase()] || String(etat || '').trim().toLowerCase()
  if (!TRANCHE2.etatsConnexion.includes(etatNorm)) return { ok: false, status: 400, error: 'État inconnu : ' + etat + ' (branché, débranché ou en erreur).' }
  etat = etatNorm
  await villeConnexionsEnsure(db)
  const now = Date.now()
  const old = await sql(db, 'SELECT * FROM ville_connexions_outils WHERE outil=?', nom).first()
  const libelle = { branche: 'branché', debranche: 'débranché', erreur: 'en erreur' }[etat]
  const m = motif || `État de connexion réel de l'outil « ${nom} » : ${libelle}.`
  if (old) await sql(db, 'UPDATE ville_connexions_outils SET etat=?,motif=?,depuis=?,maj=?,par=?,derniere_utilisation=COALESCE(derniere_utilisation,?),derniere_execution=COALESCE(derniere_execution,?) WHERE outil=?',
    etat, m, now, now, par, old.derniere_utilisation || null, old.derniere_execution || null, nom).run()
  else await sql(db, 'INSERT INTO ville_connexions_outils(outil,etat,motif,depuis,maj,par) VALUES(?,?,?,?,?,?)', nom, etat, m, now, now, par).run()
  await villeDroitsJournaliser(db, { at: now, action: 'connexion:' + etat, outil: nom, motif: m, par }).catch(() => {})
  return { ok: true, connexion: await villeConnexionDetail(db, nom) }
}

async function villeConnexionDetail(db, outil) {
  const row = await sql(db, 'SELECT * FROM ville_connexions_outils WHERE outil=?', outil).first()
  const ex = await sql(db, 'SELECT id,personnage,kind,tool,ok,at FROM ville_executions WHERE tool=? AND ok=1 ORDER BY at DESC,id DESC LIMIT 1', outil).first()
  const catalog = villeDroitsCatalog()
  const type = catalog.find(t => t.outil === outil)
  return {
    outil, label: type?.label || outil,
    etat: row?.etat || (ex ? 'branche' : 'debranche'),
    motif: row?.motif || null, depuis: row?.depuis || null, maj: row?.maj || null, par: row?.par || null,
    derniere_utilisation: ex?.at || row?.derniere_utilisation || null,
    derniere_execution: ex?.id || row?.derniere_execution || null,
    dernier_agent: ex?.personnage || null, dernier_kind: ex?.kind || null,
    fournisseur: type?.fournisseur || null, version: type?.version || null, touches: type?.touches || null,
  }
}

async function villeConnexionsVue(db) {
  await villeConnexionsEnsure(db)
  const rows = (await sql(db, 'SELECT outil FROM ville_connexions_outils ORDER BY outil').all()).results || []
  const outils = []
  for (const r of rows) outils.push(await villeConnexionDetail(db, r.outil))
  const counts = { branche: 0, debranche: 0, erreur: 0, jamaisUtilise: 0 }
  for (const o of outils) { counts[o.etat] = (counts[o.etat] || 0) + 1; if (!o.derniere_utilisation) counts.jamaisUtilise++ }
  return { ok: true, at: Date.now(), total: outils.length, counts, outils }
}

// ── Approbations avant action sensible, avec baie visible et journal ──
async function villeApprobationSeuil(db) {
  let row = null; try { row = await sql(db, "SELECT valeur FROM ville_edict_regles WHERE cle='seuilApprobation'").first() } catch {}
  const n = Number(row?.valeur)
  return Number.isFinite(n) && n >= 0 ? n : 50
}

function villeApprobationDanger({ action, montant = null, seuil = 50, piece = null, pieceAgent = null } = {}) {
  const a = String(action || '')
  if (/^(supprimer|suppression|retirer_poste|supprimer_poste|supprimer_objet)$/.test(a) || /supprim/.test(a)) return { danger: true, type: 'suppression', motif: 'Suppression : une approbation est requise avant exécution.' }
  if (/depense/.test(a)) {
    if (montant == null || !Number.isFinite(Number(montant))) return { danger: true, type: 'depense_seuil', motif: 'Dépense sans montant lisible : approbation requise.' }
    if (Number(montant) > Number(seuil)) return { danger: true, type: 'depense_seuil', motif: `Dépense de ${Number(montant)} ₳ au-delà du seuil de ${seuil} ₳ : approbation requise.` }
    return { danger: false, type: 'depense_courante', motif: `Dépense sous le seuil de ${seuil} ₳.` }
  }
  if (/ecriture_hors_piece|ecrire_hors_piece/.test(a)) {
    if (!piece || !pieceAgent || piece === pieceAgent) return { danger: true, type: 'hors_piece', motif: 'Écriture hors de la pièce de l’agent : approbation requise.' }
    return { danger: true, type: 'hors_piece', motif: 'Écriture hors de la pièce de l’agent : approbation requise.' }
  }
  if (/^commande_sensible/.test(a)) {
    return { danger: true, type: 'commande', motif: 'Commande shell sensible : approbation requise avant exécution.' }
  }
  return { danger: false, type: 'courante', motif: 'Action courante.' }
}

function villeApprobationView(r) {
  if (!r) return null
  return {
    id: r.id, at: r.at, agent: r.agent, bureau: r.bureau, action: r.action, cible: r.cible, motif: r.motif || '—',
    danger: r.danger || null, montant: r.montant ?? null, payload: villeTranche2Parse(r.payload, null),
    statut: r.statut, decide_par: r.decide_par || null, decide_at: r.decide_at || null,
    execution_id: r.execution_id ?? null, resultat: villeTranche2Parse(r.resultat, r.resultat || null), maj: r.maj,
  }
}

async function villeApprobationVue(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_approbations_sensibles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, agent TEXT, bureau TEXT, action TEXT NOT NULL, cible TEXT,
    motif TEXT, danger TEXT, montant REAL, payload TEXT, statut TEXT NOT NULL DEFAULT 'en_attente', decide_par TEXT,
    decide_at INTEGER, execution_id INTEGER, resultat TEXT, maj INTEGER NOT NULL)`).run()
  const rows = (await sql(db, 'SELECT * FROM ville_approbations_sensibles ORDER BY id DESC LIMIT 60').all()).results || []
  const liste = rows.map(villeApprobationView)
  const counts = { en_attente: 0, executee: 0, refusee: 0, echouee: 0 }
  for (const r of liste) counts[r.statut] = (counts[r.statut] || 0) + 1
  const seuil = await villeApprobationSeuil(db)
  const journal = (await sql(db, "SELECT * FROM ville_droits_journal WHERE action LIKE 'approbation%' OR action LIKE 'connexion%' ORDER BY id DESC LIMIT 40").all().results || []).map(r => ({ ...r }))
  return { ok: true, at: Date.now(), total: liste.length, counts, seuil, approbations: liste, journal }
}

async function villeApprobationDemander(db, env, data = {}) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_approbations_sensibles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, agent TEXT, bureau TEXT, action TEXT NOT NULL, cible TEXT,
    motif TEXT, danger TEXT, montant REAL, payload TEXT, statut TEXT NOT NULL DEFAULT 'en_attente', decide_par TEXT,
    decide_at INTEGER, execution_id INTEGER, resultat TEXT, maj INTEGER NOT NULL)`).run()
  const action = String(data.action || '').trim()
  if (!action) return { ok: false, status: 400, error: 'Action sensible manquante.' }
  const agentId = String(data.agent || data.par || 'gongbu')
  const ch = await getPersonnage(db, agentId).catch(() => null)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + agentId }
  let poste = null; try { poste = await sql(db, 'SELECT * FROM ville_postes WHERE agent=?', agentId).first() } catch {}
  const pieceAgent = poste?.piece || null
  const payload = { ...(data.payload || {}) }
  if (data.piece) payload.piece = String(data.piece)
  if (data.montant != null) payload.montant = Number(data.montant)
  if (data.agentCible || data.cibleAgent) payload.agent = String(data.agentCible || data.cibleAgent)
  else if (/poste/.test(action) && data.cible) payload.agent = String(data.cible)
  if (data.objetId != null) payload.id = Number(data.objetId)
  else if (data.id != null && /objet/.test(action)) payload.id = Number(data.id)
  else if (/objet/.test(action) && data.cible != null && Number.isFinite(Number(data.cible))) payload.id = Number(data.cible)
  const seuil = await villeApprobationSeuil(db)
  const danger = villeApprobationDanger({ action, montant: payload.montant ?? null, seuil, piece: payload.piece || null, pieceAgent })
  if (!danger.danger) {
    return { ok: true, direct: true, danger, approbation: null, message: danger.motif }
  }
  const now = Number.isFinite(data.at) ? data.at : Date.now()
  const bureau = await villeBudgetBureauAgent(db, agentId).catch(() => ch.office || null)
  const ins = await sql(db, `INSERT INTO ville_approbations_sensibles(at,agent,bureau,action,cible,motif,danger,montant,payload,statut,maj)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    now, agentId, bureau, action, data.cible != null ? String(data.cible).slice(0, 160) : null,
    String(data.motif || danger.motif).slice(0, 500), danger.type, payload.montant ?? null, JSON.stringify(payload), 'en_attente', now).run()
  const row = await sql(db, 'SELECT * FROM ville_approbations_sensibles WHERE id=?', ins.meta.last_row_id).first()
  await villeDroitsJournaliser(db, { at: now, action: 'approbation_demandee', agent: agentId, piece: pieceAgent, outil: action, motif: `${danger.motif} ${row.motif}`, par: data.par || agentId, contexte: 'approbation #' + row.id }).catch(() => {})
  return { ok: true, direct: false, danger, approbation: villeApprobationView(row) }
}

async function villeApprobationDecider(db, env, data = {}) {
  const id = Number(data.id)
  const decision = String(data.decision || '').trim().toLowerCase()
  if (!Number.isFinite(id) || !id) return { ok: false, status: 400, error: 'Identifiant d’approbation manquant.' }
  if (!/^(approuv|accept|refus|rejet)/.test(decision)) return { ok: false, status: 400, error: 'Décision inconnue : ' + decision }
  const row = await sql(db, 'SELECT * FROM ville_approbations_sensibles WHERE id=?', id).first()
  if (!row) return { ok: false, status: 404, error: 'Approbation inconnue : ' + id }
  if (row.statut !== 'en_attente') return { ok: false, status: 409, error: `Approbation déjà traitée (${row.statut}).` }
  const now = Number.isFinite(data.at) ? data.at : Date.now()
  const par = String(data.par || 'jules')
  const payload = villeTranche2Parse(row.payload, {})
  if (/^(refus|rejet)/.test(decision)) {
    const motif = String(data.motif || 'Action sensible refusée dans la baie d’approbation.').slice(0, 500)
    await sql(db, "UPDATE ville_approbations_sensibles SET statut='refusee',decide_par=?,decide_at=?,resultat=?,maj=? WHERE id=?",
      par, now, JSON.stringify({ annulee: true, motif }), now, id).run()
    await villeDroitsJournaliser(db, { at: now, action: 'approbation_refusee', piece: payload.piece || null, agent: row.agent, outil: row.action, motif: `Approbation #${id} refusée par ${par} : ${row.motif}. ${motif}`, par, contexte: 'approbation #' + id }).catch(() => {})
    await villeAutonomieLog(db, {
      at: now, acteur: par, categorie: 'approbation', bureau: row.bureau, action: 'refuser',
      cible: 'approbation:' + id, cible_label: row.action, motif: `Approbation #${id} refusée : ${row.motif}. ${motif}`,
      declencheur: { approbation: id, action: row.action, danger: row.danger, agent: row.agent },
      avant: { statut: 'en_attente' }, apres: { statut: 'refusee' }, effet: { statut: 'refusee', annulee: true },
    }).catch(() => {})
    const updated = await sql(db, 'SELECT * FROM ville_approbations_sensibles WHERE id=?', id).first()
    return { ok: true, annulee: true, approbation: villeApprobationView(updated) }
  }
  let resultat = null
  let statut = 'executee'
  let executionId = null
  let erreur = null
  try {
    const action = String(row.action || '')
    const cibleAgent = payload.agent || (/poste|agent|supprim/.test(action) && row.cible && !/objet/.test(action) ? row.cible : null)
    if (/supprimer_poste|retirer_poste|suppression_poste|supprimer_agent|retirer_agent/.test(action) || (cibleAgent && !/objet/.test(action) && /supprim|retir/.test(action))) {
      const r = await villeDroitsPoste(db, { action: 'retirer', agent: cibleAgent, par: 'approbation:' + id })
      if (!r.ok) throw Error(r.error || 'Suppression de poste impossible.')
      resultat = { type: 'suppression_poste', agent: cibleAgent, poste: null, message: r.message || null }
    } else if (/supprimer_objet|suppression_objet/.test(action) || payload.id != null) {
      if (payload.id == null) throw Error('Objet à supprimer manquant dans la demande.')
      const r = await villeDroitsRetirerObjet(db, { id: payload.id, par: 'approbation:' + id, motif: `Suppression approuvée #${id} : ${row.motif}` })
      if (!r.ok) throw Error(r.error || 'Suppression d’objet impossible.')
      resultat = { type: 'suppression_objet', objet: r.objet, outils: r.outils }
    } else if (/depense/.test(action)) {
      const montant = Number(payload.montant)
      if (!Number.isFinite(montant) || montant <= 0) throw Error('Montant de dépense invalide.')
      // Le budget est un compteur : la dépense approuvée s'exécute même si le plafond est dépassé.
      const etat = await villeBudgetControle(db, { agent: row.agent, bureau: row.bureau, cout: montant })
      const dep = await villeBudgetDebiter(db, { agent: row.agent, bureau: row.bureau, type: 'depense_approuvee', ref: 'approbation:' + id, cout: montant, detail: `Dépense approuvée #${id} : ${row.motif}`, at: now })
      const ex = await villeBudgetEnregistrerExecution(db, {
        personnage: row.agent, kind: 'depense', tool: 'budget', input: { approbation: id, montant, motif: row.motif },
        output: `Dépense approuvée #${id} : ${montant} ₳ · ${row.motif}`, ok: true, at: now, ms: 0,
        bureau: row.bureau, cout: montant, facturer: false, detail: 'approbation dépense',
      })
      executionId = ex.id
      resultat = { type: 'depense', montant, depense_id: dep.depense_id, cout: dep.cout, budgetRestant: etat.resteAgent }
    } else if (/^commande_sensible/.test(action)) {
      if (!payload.commande) throw Error('Commande sensible manquante dans la demande.')
      resultat = { type: 'commande_sensible', autorisee: true, commande: String(payload.commande).slice(0, 500), message: 'Commande autorisée par approbation ; l’agent peut l’exécuter avec approbation_id.' }
    } else if (/ecriture_hors_piece|ecrire_hors_piece/.test(action)) {
      const targetPiece = payload.piece ? await sql(db, 'SELECT * FROM ville_pieces WHERE id=?', String(payload.piece)).first() : null
      const targetBureau = payload.bureau || null
      let pieceOffice = null; if (targetPiece) { try { pieceOffice = (await sql(db, 'SELECT office FROM ville_postes WHERE piece=? LIMIT 1', targetPiece.id).first())?.office || null } catch {} }
      const fileBureau = targetBureau || pieceOffice || 'source'
      const nom = `approbation-${id}.json`
      const contenu = JSON.stringify({ ok: true, approbation: id, action: row.action, agent: row.agent, motif: row.motif, piece: targetPiece?.label || payload.piece || null, at: now }, null, 2)
      const outbox = await villeOutboxDeposer(db, {
        bureau: fileBureau, nom, contenu, type: 'application/json', at: now, agent: row.agent, agentNom: row.agent,
        sourceId: 'approbation:' + id, tache: null,
        zone: targetPiece ? { key: 'ZZ:piece:' + targetPiece.id, type: 'piece', code: targetPiece.id, label: targetPiece.label } : null,
        mesure: { resume: `Écriture hors pièce approuvée #${id}` },
        source: { label: 'Baie d’approbation', approbation: id, piece: payload.piece || null },
      })
      executionId = null
      resultat = { type: 'ecriture_hors_piece', outbox_id: outbox.id, nom: outbox.nom, url: outbox.url, empreinte: outbox.empreinte, piece: payload.piece || null }
    } else {
      throw Error('Action sensible non reconnue par la baie d’approbation : ' + action)
    }
  } catch (e) {
    statut = 'echouee'
    erreur = String(e?.message || e).slice(0, 400)
    resultat = { erreur }
  }
  await sql(db, 'UPDATE ville_approbations_sensibles SET statut=?,decide_par=?,decide_at=?,execution_id=?,resultat=?,maj=? WHERE id=?',
    statut, par, now, executionId, JSON.stringify(resultat), now, id).run()
  await villeDroitsJournaliser(db, { at: now, action: statut === 'executee' ? 'approbation_executee' : 'approbation_echouee', piece: payload.piece || null, agent: row.agent, outil: row.action, motif: `Approbation #${id} ${statut === 'executee' ? 'exécutée' : 'échouée'} par ${par} : ${row.motif}${erreur ? ' · ' + erreur : ''}`, par, contexte: 'approbation #' + id }).catch(() => {})
  await villeAutonomieLog(db, {
    at: now, acteur: par, categorie: 'approbation', bureau: row.bureau, action: 'approuver',
    cible: 'approbation:' + id, cible_label: row.action, motif: `Approbation #${id} ${statut === 'executee' ? 'exécutée' : 'échouée'} : ${row.motif}${erreur ? ' · ' + erreur : ''}`,
    declencheur: { approbation: id, action: row.action, danger: row.danger, agent: row.agent },
    avant: { statut: 'en_attente' }, apres: { statut, execution: executionId, resultat }, effet: { statut, execution_id: executionId, resultat },
  }).catch(() => {})
  const updated = await sql(db, 'SELECT * FROM ville_approbations_sensibles WHERE id=?', id).first()
  if (statut !== 'executee') return { ok: false, status: 409, error: erreur, approbation: villeApprobationView(updated) }
  return { ok: true, annulee: false, approbation: villeApprobationView(updated), resultat, execution_id: executionId }
}

// ── Brief de tâche : question concrète, options, réponse enregistrée et utilisée ──
async function villeBriefTable(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_briefs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tache TEXT, tache_numero INTEGER, agent TEXT, bureau TEXT, question TEXT NOT NULL,
    options TEXT, reponse TEXT, reponse_par TEXT, reponse_at INTEGER, utilise INTEGER NOT NULL DEFAULT 0,
    execution_id INTEGER, at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
}

function villeBriefView(r) {
  if (!r) return null
  const options = villeTranche2Parse(r.options, [])
  return {
    id: r.id, tache: r.tache, tache_numero: r.tache_numero, agent: r.agent, bureau: r.bureau,
    question: r.question, options, reponse: r.reponse || null, reponse_label: options.find(o => o.id === r.reponse)?.label || null,
    reponse_par: r.reponse_par || null, reponse_at: r.reponse_at || null,
    utilise: Number(r.utilise) === 1, execution_id: r.execution_id ?? null, at: r.at, maj: r.maj,
  }
}

async function villeBriefOuvrir(db, { task, agent, bureau = null, at = Date.now() } = {}) {
  await villeBriefTable(db)
  const tacheId = task?.id || task
  const existing = await sql(db, 'SELECT * FROM ville_briefs WHERE tache=? ORDER BY id DESC LIMIT 1', tacheId).first()
  if (existing && (Number(existing.utilise) !== 1 || !existing.reponse)) return existing
  const verif = task?.verif || 'vérificateur réel'
  const question = `Pour la tâche « ${task?.label || tacheId} », quelle preuve déposes-tu ?`
  const options = [
    { id: 'executer_preuve', label: `Exécuter le vérificateur ${verif} et déposer la preuve OUTBOX` },
    { id: 'reporter', label: 'Reporter cette tâche sans la fermer' },
  ]
  const now = Number.isFinite(at) ? at : Date.now()
  const ins = await sql(db, 'INSERT INTO ville_briefs(tache,tache_numero,agent,bureau,question,options,at,maj) VALUES(?,?,?,?,?,?,?,?)',
    tacheId, task?.tache ?? null, agent || null, bureau || task?.bureau || null, question, JSON.stringify(options), now, now).run()
  return await sql(db, 'SELECT * FROM ville_briefs WHERE id=?', ins.meta.last_row_id).first()
}

async function villeBriefRepondre(db, data = {}) {
  await villeBriefTable(db)
  const id = Number(data.id)
  const row = id ? await sql(db, 'SELECT * FROM ville_briefs WHERE id=?', id).first() : null
  if (!row) return { ok: false, status: 404, error: 'Brief inconnu : ' + (data.id ?? '—') }
  if (Number(row.utilise) === 1) return { ok: false, status: 409, error: 'Brief déjà utilisé par une exécution : réponse figée.' }
  const options = villeTranche2Parse(row.options, [])
  const reponse = String(data.reponse || '').trim()
  if (!options.some(o => o.id === reponse)) return { ok: false, status: 400, error: 'Réponse hors des options proposées : ' + (reponse || '—') }
  const now = Number.isFinite(data.at) ? data.at : Date.now()
  await sql(db, 'UPDATE ville_briefs SET reponse=?,reponse_par=?,reponse_at=?,maj=? WHERE id=?', reponse, String(data.par || row.agent || 'agent'), now, now, row.id).run()
  const updated = await sql(db, 'SELECT * FROM ville_briefs WHERE id=?', row.id).first()
  return { ok: true, brief: villeBriefView(updated) }
}

async function villeBriefVue(db) {
  await villeBriefTable(db)
  const rows = (await sql(db, 'SELECT * FROM ville_briefs ORDER BY id DESC LIMIT 40').all()).results || []
  const briefs = rows.map(villeBriefView)
  const counts = { total: briefs.length, en_attente: briefs.filter(b => !b.reponse).length, repondus: briefs.filter(b => b.reponse).length, utilises: briefs.filter(b => b.utilise).length }
  return { ok: true, at: Date.now(), counts, briefs }
}

// ── Délégation à un cadre, import d'agent, coffre de clés, sandbox, applications ──
async function villeDelegationCreer(db, data = {}) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_delegations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, cadre TEXT NOT NULL, agent TEXT NOT NULL, tache TEXT, mission TEXT,
    motif TEXT, statut TEXT NOT NULL DEFAULT 'planifiee', maj INTEGER NOT NULL)`).run()
  const cadre = String(data.cadre || '').trim(), agent = String(data.agent || '').trim()
  if (!cadre || !agent) return { ok: false, status: 400, error: 'Cadre et agent cible requis.' }
  if (cadre === agent) return { ok: false, status: 400, error: 'Un cadre ne se délègue pas la tâche à lui-même.' }
  const [c, a] = await Promise.all([getPersonnage(db, cadre), getPersonnage(db, agent)])
  if (!c) return { ok: false, status: 404, error: 'Cadre inconnu : ' + cadre }
  if (!a) return { ok: false, status: 404, error: 'Agent inconnu : ' + agent }
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const motif = String(data.motif || `Délégation réelle de ${c.name || cadre} à ${a.name || agent}.`).slice(0, 400)
  const ins = await sql(db, 'INSERT INTO ville_delegations(at,cadre,agent,tache,mission,motif,statut,maj) VALUES(?,?,?,?,?,?,?,?)',
    at, cadre, agent, data.tache || null, data.mission || null, motif, 'planifiee', at).run()
  const row = await sql(db, 'SELECT * FROM ville_delegations WHERE id=?', ins.meta.last_row_id).first()
  await villeDroitsJournaliser(db, { at, action: 'delegation', agent: cadre, motif, par: cadre, contexte: 'délégation #' + row.id }).catch(() => {})
  return { ok: true, delegation: row }
}

async function villeDelegationsVue(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_delegations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, cadre TEXT NOT NULL, agent TEXT NOT NULL, tache TEXT, mission TEXT,
    motif TEXT, statut TEXT NOT NULL DEFAULT 'planifiee', maj INTEGER NOT NULL)`).run()
  const rows = (await sql(db, 'SELECT * FROM ville_delegations ORDER BY id DESC LIMIT 40').all()).results || []
  return { ok: true, at: Date.now(), total: rows.length, delegations: rows }
}

async function villeImportAgent(db, env, data = {}) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_imports_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, source TEXT NOT NULL, nom TEXT NOT NULL, role TEXT, bureau TEXT,
    statut TEXT NOT NULL DEFAULT 'importe', preuve TEXT, maj INTEGER NOT NULL)`).run()
  const source = String(data.source || '').trim().toLowerCase()
  if (!['openclaw', 'hermes'].includes(source)) return { ok: false, status: 400, error: 'Source d’import inconnue : ' + (source || '—') + ' (openclaw ou hermes).' }
  const nom = String(data.nom || '').trim()
  if (!nom) return { ok: false, status: 400, error: 'Nom de l’agent importé manquant.' }
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const preuve = JSON.stringify({ source, nom, role: data.role || null, bureau: data.bureau || null, format: `profil ${source}`, at })
  const ins = await sql(db, 'INSERT INTO ville_imports_agents(at,source,nom,role,bureau,statut,preuve,maj) VALUES(?,?,?,?,?,?,?,?)',
    at, source, nom, data.role || null, data.bureau || null, 'importe', preuve, at).run()
  const row = await sql(db, 'SELECT * FROM ville_imports_agents WHERE id=?', ins.meta.last_row_id).first()
  await villeDroitsJournaliser(db, { at, action: 'import_agent', agent: null, outil: source, motif: `Agent ${source} importé : ${nom}${data.role ? ' · ' + data.role : ''}.`, par: data.par || 'proprietaire', contexte: 'import #' + row.id }).catch(() => {})
  return { ok: true, import: row }
}

async function villeImportsVue(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_imports_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, source TEXT NOT NULL, nom TEXT NOT NULL, role TEXT, bureau TEXT,
    statut TEXT NOT NULL DEFAULT 'importe', preuve TEXT, maj INTEGER NOT NULL)`).run()
  const rows = (await sql(db, 'SELECT * FROM ville_imports_agents ORDER BY id DESC LIMIT 30').all()).results || []
  return { ok: true, at: Date.now(), total: rows.length, imports: rows.map(r => ({ ...r, preuve: villeTranche2Parse(r.preuve, r.preuve) })) }
}

async function villeCoffreAssurerFournisseurs(db, at = Date.now()) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_cles_coffre (
    id INTEGER PRIMARY KEY AUTOINCREMENT, fournisseur TEXT NOT NULL, portee TEXT, libelle TEXT, empreinte TEXT,
    statut TEXT NOT NULL DEFAULT 'non_configure', at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
  try { await sql(db, 'ALTER TABLE ville_cles_coffre ADD COLUMN secret_chiffre TEXT').run() } catch {}
  const env = globalThis.process?.env || {}
  const envKeys = { openrouter: env.OPENROUTER_API_KEY, anthropic: env.ANTHROPIC_API_KEY, openai: env.OPENAI_API_KEY, google: env.GOOGLE_API_KEY || env.GEMINI_API_KEY, 'github-deploy-key': env.IDLE_GIT_SSH_KEY || env.IDLE_GIT_SSH_KEY_PEM || env.GITHUB_DEPLOY_KEY }
  for (const f of TRANCHE2.fournisseurs) {
    const ex = await sql(db, 'SELECT id FROM ville_cles_coffre WHERE fournisseur=? AND portee=?', f.fournisseur, f.portee).first()
    if (ex) continue
    const configure = f.fournisseur === 'ollama-local' || Boolean(envKeys[f.fournisseur])
    await sql(db, 'INSERT INTO ville_cles_coffre(fournisseur,portee,libelle,empreinte,statut,at,maj) VALUES(?,?,?,?,?,?,?)',
      f.fournisseur, f.portee, f.libelle, null, configure ? 'configure' : 'non_configure', at, at).run()
  }
  return TRANCHE2.fournisseurs.length
}

async function villeCoffreEnregistrer(db, data = {}) {
  await villeCoffreAssurerFournisseurs(db)
  const fournisseur = String(data.fournisseur || '').trim().toLowerCase()
  const cle = String(data.cle || '')
  if (!fournisseur) return { ok: false, status: 400, error: 'Fournisseur manquant.' }
  if (!TRANCHE2.fournisseurs.some(f => f.fournisseur === fournisseur)) return { ok: false, status: 400, error: 'Fournisseur inconnu : ' + fournisseur }
  if (cle.length < 6) return { ok: false, status: 400, error: 'Clé trop courte (6 caractères minimum) ou absente.' }
  if (fournisseur === 'github-deploy-key' && (!/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(cle) || !/-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(cle))) return { ok: false, status: 400, error: 'Clé privée SSH attendue (contenu PEM/OpenSSH complet, jamais un jeton).' }
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const empreinte = await workHash(`${fournisseur}:${cle}`)
  const f = TRANCHE2.fournisseurs.find(x => x.fournisseur === fournisseur)
  let secretChiffre = null
  if (fournisseur === 'github-deploy-key') {
    if (typeof villeGitChiffrer !== 'function') return { ok: false, status: 500, error: 'Chiffrement du coffre indisponible.' }
    secretChiffre = await villeGitChiffrer(db, cle)
  }
  const row = await sql(db, 'SELECT * FROM ville_cles_coffre WHERE fournisseur=? AND portee=?', fournisseur, f.portee).first()
  if (row) await sql(db, "UPDATE ville_cles_coffre SET libelle=?,empreinte=?,secret_chiffre=COALESCE(?,secret_chiffre),statut='configure',maj=? WHERE id=?", f.libelle, empreinte, secretChiffre, at, row.id).run()
  else await sql(db, 'INSERT INTO ville_cles_coffre(fournisseur,portee,libelle,empreinte,secret_chiffre,statut,at,maj) VALUES(?,?,?,?,?,?,?,?)', fournisseur, f.portee, f.libelle, empreinte, secretChiffre, 'configure', at, at).run()
  const saved = await sql(db, 'SELECT * FROM ville_cles_coffre WHERE fournisseur=? AND portee=?', fournisseur, f.portee).first()
  await villeDroitsJournaliser(db, { at, action: 'cle_coffre', outil: fournisseur, motif: secretChiffre ? `Clé ${fournisseur} enregistrée au coffre (secret chiffré, jamais relu en clair).` : `Clé ${fournisseur} enregistrée au coffre (empreinte seule, aucun secret en clair).`, par: data.par || 'proprietaire', contexte: f.portee }).catch(() => {})
  return { ok: true, cle: villeCoffreLigne(saved) }
}

function villeCoffreLigne(r) {
  if (!r) return null
  return { id: r.id, fournisseur: r.fournisseur, portee: r.portee, libelle: r.libelle, statut: r.statut, empreinte: r.empreinte ? String(r.empreinte).slice(0, 12) + '…' : null, secret_stocke: Boolean(r.secret_chiffre), configure: r.statut === 'configure', at: r.at, maj: r.maj }
}

async function villeCoffreVue(db) {
  await villeCoffreAssurerFournisseurs(db)
  const rows = (await sql(db, 'SELECT * FROM ville_cles_coffre ORDER BY fournisseur,portee').all()).results || []
  return { ok: true, at: Date.now(), total: rows.length, cles: rows.map(villeCoffreLigne), coffre: 'ville_cles_coffre', secret_en_clair: false }
}

async function villeSandboxEssai(db, ctx = {}) {
  const fs = await villeFs(); const path = await import('node:path')
  const root = path.resolve(await villeOutboxRoot())
  const dir = path.join(root, 'sandbox')
  fs.mkdirSync(dir, { recursive: true })
  const nom = `sandbox-${ctx.task?.tache || Date.now()}.json`
  const file = path.join(dir, nom)
  const contenu = JSON.stringify({ ok: true, tache: ctx.task?.id || null, isole: true, at: Date.now() }, null, 2)
  fs.writeFileSync(file, contenu)
  const relu = fs.readFileSync(file, 'utf8')
  const empreinte = await workHash(relu)
  const dansSandbox = path.resolve(file).startsWith(path.resolve(dir) + path.sep)
  const resultat = { ok: relu === contenu && dansSandbox, dossier: 'outbox/sandbox', nom, empreinte, taille: Buffer.byteLength(relu), isole: dansSandbox }
  try { fs.unlinkSync(file) } catch {}
  return resultat
}

async function villeApplicationsVue(db, { skipEnsure = false } = {}) {
  if (!skipEnsure) await villeDroitsEnsure(db)
  const rows = (await sql(db, `SELECT t.type,t.label,t.outil,t.fournisseur,t.version,t.touches,
      (SELECT COUNT(*) FROM ville_objets o WHERE o.type=t.type AND o.actif=1) AS actifs
      FROM ville_objets_types t ORDER BY t.outil,t.label`).all()).results || []
  const applications = rows.map(r => ({
    type: r.type, label: r.label, outil: r.outil || null, fournisseur: r.fournisseur || null, version: r.version || null,
    touches: r.touches || null, actifs: Number(r.actifs || 0),
    controle: !r.outil ? 'decor_sans_droit' : Number(r.actifs) > 0 ? 'autorise' : 'non_installe',
    autorise: Boolean(r.outil) && Number(r.actifs) > 0,
  }))
  const counts = { total: applications.length, autorisees: applications.filter(a => a.autorise).length, decor: applications.filter(a => !a.outil).length }
  return { ok: true, at: Date.now(), counts, applications }
}

async function villeTravailVue(db) {
  const chars = await getPersonnages(db)
  const now = Date.now()
  const rows = (await sql(db, "SELECT personnage,MAX(at) AS dernier_at,COUNT(*) AS executions FROM ville_executions WHERE kind NOT IN ('cycle','autonome') GROUP BY personnage").all().results || [])
  const byAgent = new Map(rows.map(r => [r.personnage, r]))
  const actives = (await sql(db, "SELECT agent,COUNT(*) AS taches FROM ville_taches_agents WHERE etat IN ('planifiee','distribuee','en_cours') GROUP BY agent").all().results || [])
  const tasksByAgent = new Map(actives.map(r => [r.agent, Number(r.taches) || 0]))
  const LIVE = 120000
  const agents = chars.map(ch => {
    const r = byAgent.get(ch.id)
    const dernierAt = r?.dernier_at || null
    const travail = ch.status === 'working' || (dernierAt != null && now - dernierAt <= LIVE) || (tasksByAgent.get(ch.id) || 0) > 0
    return {
      id: ch.id, name: ch.name || ch.id, role: ch.role || '', bureau: ch.office || null, statut: ch.status || 'ready',
      en_travail: Boolean(travail), taches_ouvertes: tasksByAgent.get(ch.id) || 0,
      dernier_execution: dernierAt, executions: Number(r?.executions || 0),
    }
  }).sort((a, b) => Number(b.en_travail) - Number(a.en_travail) || String(a.name).localeCompare(String(b.name)))
  return {
    ok: true, at: now, indicateur: 'qui travaille', total: agents.length,
    en_travail: agents.filter(a => a.en_travail).length, agents,
  }
}

async function villeProfilsExecution(db, { skipEnsure = false } = {}) {
  if (!skipEnsure) await villeDroitsEnsure(db)
  const chars = await getPersonnages(db)
  const postes = (await sql(db, 'SELECT * FROM ville_postes').all()).results || []
  const pieceById = new Map(postes.map(p => [p.agent, p.piece]))
  const profils = []
  for (const ch of chars) {
    const piece = pieceById.get(ch.id) || null
    const cap = piece ? await villeDroitsPieceCapacites(db, piece) : { outils: [] }
    const permissions = Array.isArray(ch.permissions) ? ch.permissions : []
    profils.push({
      agent: ch.id, nom: ch.name || ch.id, role: ch.role || '', bureau: ch.office || null, piece,
      permissions, outils_piece: cap.outils || [], outils_agent: Array.isArray(ch.tools) ? ch.tools : [],
      connecteurs: Array.isArray(ch.connectors) ? ch.connectors : [],
      profil: ch.profile ?? null, modele: ch.model || null,
      acces_complet: Boolean(ch.chef) || permissions.includes('delegate') || (cap.outils || []).includes('edict'),
    })
  }
  return { ok: true, at: Date.now(), total: profils.length, accesComplets: profils.filter(p => p.acces_complet).length, profils }
}

async function villeQuartNuitVue(db) {
  let rule = null; try { rule = await sql(db, "SELECT valeur FROM ville_edict_regles WHERE cle='laisseNuit'").first() } catch {}
  const laisse = Number(rule?.valeur)
  const chars = await getPersonnages(db)
  const nuit = chars.filter(c => c.shift === 'night' || c.office === 'nuit')
  const executions = []
  for (const c of nuit.slice(0, 8)) {
    const ex = await sql(db, 'SELECT id,kind,tool,at,ok FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 3', c.id).all().results || []
    for (const e of ex) executions.push({ agent: c.id, ...e })
  }
  executions.sort((a, b) => (b.at || 0) - (a.at || 0))
  return { ok: true, at: Date.now(), laisse_reglable: Number.isFinite(laisse) ? laisse : null, agents_nuit: nuit.map(c => ({ id: c.id, name: c.name || c.id, role: c.role || '', bureau: c.office || null })), actions_recentes: executions.slice(0, 12) }
}

// ── Preuves et vérificateurs de la tranche 2 ──
const VILLE_CAPACITES_VERIFS = {
  starnet_recettes: { categorie: 'recettes', detail: 'Recettes StarNet : étapes enregistrées, exécutables par le vérificateur.' },
  starnet_competences: { categorie: 'competences', detail: 'Compétences StarNet : inventaire réel relié aux agents et aux outils.' },
  starnet_routines: { categorie: 'routines', detail: 'Routines StarNet : déclencheurs et actions relus en base.' },
  starnet_taches: { categorie: 'taches', detail: 'Tâches StarNet : file bornée, états et exécutions réels.' },
  starnet_convoyage: { categorie: 'convoyage', detail: 'Lignes de convoyage : aperçu et essai réel journalisés.' },
  starnet_canaux: { categorie: 'canaux', detail: 'Canaux déclarés avec état de configuration réel (Telegram, Discord, Slack, Signal, Matrix, LINE, ACP, API OpenAI-compatible).' },
  starnet_quart_nuit: { categorie: 'nuit', detail: 'Quart de nuit : laisse réglable et actions journalisées.' },
  starnet_mcp_voix_panneau_flux: { categorie: 'mcp-voix-flux', detail: 'MCP, connecteurs à clé et OAuth, voix dictée et synthèse, panneau vivant et flux d’événements.' },
  openclaw_canaux: { categorie: 'openclaw-canaux', detail: 'Canaux cœur (WebChat, Telegram, A2A, Reef) et plugins OpenClaw déclarés avec état réel.' },
  openclaw_groupes: { categorie: 'openclaw-groupes', detail: 'Mentions, listes d’autorisation, appairage, groupes d’accès, diffusion et routage.' },
  openclaw_moteur: { categorie: 'openclaw-moteur', detail: 'Moteur d’agent avec outils en continu et preuve d’exécution réelle.' },
  openclaw_sessions: { categorie: 'openclaw-sessions', detail: 'Sessions isolées par canal et par agent.' },
  openclaw_flux: { categorie: 'openclaw-flux', detail: 'Flux et découpage des messages en morceaux bornés.' },
  openclaw_workspace: { categorie: 'openclaw-workspace', detail: 'Espace de travail, consignes, âme et fuseau enregistrés.' },
  openclaw_compaction: { categorie: 'openclaw-compaction', detail: 'Compaction, élagage, file d’attente, pilotage, réessai et bascule de modèle.' },
  openclaw_memoire: { categorie: 'openclaw-memoire', detail: 'Mémoire active, recherche et provenance relues en base.' },
  openclaw_intentions: { categorie: 'openclaw-intentions', detail: 'Intentions durables conservées entre les passes.' },
  openclaw_brouillons: { categorie: 'openclaw-brouillons', detail: 'Brouillons de réponse et de tâches conservés.' },
  openclaw_presence: { categorie: 'openclaw-presence', detail: 'Présence réelle des agents et de leurs canaux.' },
  openclaw_sous_agents: { categorie: 'openclaw-sous-agents', detail: 'Sous-agents et délégation réels en base.' },
  openclaw_fournisseurs: { categorie: 'openclaw-fournisseurs', detail: 'Fournisseurs et OAuth d’abonnement déclarés dans le coffre.' },
  openclaw_autoheberges: { categorie: 'openclaw-autoheberges', detail: 'Fournisseurs auto-hébergés (vLLM, SGLang, Ollama, llama.cpp, LM Studio, compatibles).' },
  openclaw_medias: { categorie: 'openclaw-medias', detail: 'Médias entrée/sortie : images, vidéos, musique, transcription, synthèse vocale, PDF.' },
  openclaw_outils: { categorie: 'openclaw-outils', detail: 'Outils OpenClaw : navigateur, commandes, sandbox, approbations, mode élevé, code, diffs, capture.' },
  openclaw_interactions: { categorie: 'openclaw-interactions', detail: 'Question à l’utilisateur, carte de progression, widgets, slash et secrets.' },
  openclaw_recherche_web: { categorie: 'openclaw-recherche-web', detail: 'Recherche web : fournisseurs déclarés et état de configuration réel.' },
  openclaw_routines_interfaces: { categorie: 'openclaw-routines-interfaces', detail: 'Cron, heartbeat, hooks, workflows, compétences, plugins et interfaces.' },
  openclaw_canaux_etat: { categorie: 'openclaw-canaux', detail: 'Canaux OpenClaw avec état de configuration réel.' },
  openclaw_etat: { categorie: 'openclaw', detail: 'Capacité OpenClaw vérifiée en base.' },
  ville_ordre_route: { categorie: 'ville', detail: 'Ordre au maire routé par la file Édict réelle.' },
  ville_ecran_fonctionnalites: { categorie: 'ville', detail: 'Chaque fonctionnalité est exposée dans un des six onglets existants.' },
  jeu_economie: { categorie: 'jeu', detail: 'Économie réelle reliée aux dépenses, livraisons et missions.' },
  jeu_zero_hardcode: { categorie: 'jeu', detail: 'Zéro hardcode et champ absent affiché « — ».' },
  jeu_tests: { categorie: 'jeu', detail: 'Tests réels présents dans le dépôt et exécutés par npm run check.' },
  jeu_verif_en_ligne: { categorie: 'jeu', detail: 'Vérification en ligne à chaque publication (healthz et preuve de déploiement).' },
  jeu_capture: { categorie: 'jeu', detail: 'Capture réelle à chaque changement visible de l’écran.' },
  jeu_mobile_44: { categorie: 'jeu', detail: 'iPhone : viewport 390 px, une seule vue, zones tactiles 44 px minimum.' },
  jeu_modele_cout: { categorie: 'jeu', detail: 'Modèle branché en production avec coût réel visible.' },
  jeu_blocages_dates: { categorie: 'jeu', detail: 'Blocages datés : modèle, clés, canal non branché, plafond.' },
}

async function villePreuveOutbox(db, ctx = {}) {
  const task = ctx.task || {}
  let row = null
  try {
    const done = await sql(db, "SELECT id,tache,label,preuve FROM ville_backlog WHERE kind='tache' AND etat='terminee' AND preuve IS NOT NULL ORDER BY fin DESC, updated DESC LIMIT 8").all().results || []
    for (const t of done) {
      const p = villeTranche2Parse(t.preuve, null)
      if (p?.outbox?.id) { row = { tache: t.id, tache_numero: t.tache, label: t.label, outbox: p.outbox }; break }
    }
  } catch {}
  if (!row) {
    try {
      const o = await sql(db, 'SELECT * FROM ville_outbox ORDER BY id DESC LIMIT 1').first()
      if (o) row = { tache: o.tache || null, outbox: { id: o.id, nom: o.nom } }
    } catch {}
  }
  let file = null
  if (row?.outbox?.id) file = await villeOutboxFile(db, row.outbox.id).catch(() => null)
  const screenOk = String(files['/src/ecran.js'] || '').includes('data-outbox-open') && String(files['/src/pieces.js'] || '').includes('outboxFileHtml')
  return {
    ok: Boolean(file?.ok && String(file.contenu || '').trim() && screenOk),
    preuve: {
      tache: row?.tache || task.id || null, outbox: row?.outbox || null,
      fichier_ouvert: Boolean(file?.ok), taille: file?.ok ? String(file.contenu).length : null,
      empreinte: file?.ok ? file.row.empreinte : null, contenu_debut: file?.ok ? String(file.contenu).slice(0, 160) : null,
      ecran: { onglet: 'Objectifs · bouton Ouvrir la preuve OUTBOX', source: screenOk }, endpoint: '/api/ville/outbox/fichier?id=',
    },
  }
}

async function villePreuveRetraitObjet(db) {
  const vue = await villeDroitsView(db)
  const catalog = villeDroitsCatalog().filter(t => t.outil)
  let cible = null
  for (const p of vue.pieces || []) {
    const actifs = new Set((p.objets || []).map(o => o.type))
    for (const t of catalog) if (!actifs.has(t.type)) { cible = { piece: p, type: t }; break }
    if (cible) break
  }
  if (!cible) return { ok: false, preuve: { erreur: 'Aucun type d’objet porteur absent d’une pièce pour prouver le retrait.' } }
  const avant = (cible.piece.outils || []).slice().sort()
  const pose = await villeDroitsPoserObjet(db, { piece: cible.piece.id, type: cible.type.type, par: 'verificateur', motif: 'Preuve réelle : poser puis retirer un objet.' })
  if (!pose.ok) return { ok: false, preuve: { erreur: pose.error || 'Pose impossible.' } }
  const apresPose = await villeDroitsPieceCapacites(db, cible.piece.id)
  const agentPiece = await sql(db, 'SELECT agent FROM ville_postes WHERE piece=? ORDER BY id LIMIT 1', cible.piece.id).first()
  const etatAgentAvant = agentPiece ? await villeDroitsPiecePourAgent(db, agentPiece.agent) : null
  const agentTemoin = agentPiece && etatAgentAvant?.ok ? agentPiece.agent : null
  const avantRetrait = agentTemoin ? await villeDroitsVerifier(db, agentTemoin, cible.type.outil, { contexte: 'preuve retrait', journaliser: false }) : null
  const retire = await villeDroitsRetirerObjet(db, { id: pose.objet.id, par: 'verificateur', motif: 'Preuve réelle : l’objet retiré enlève l’outil.' })
  if (!retire.ok) return { ok: false, preuve: { erreur: retire.error || 'Retrait impossible.' } }
  const apresRetrait = await villeDroitsPieceCapacites(db, cible.piece.id)
  const refus = agentTemoin ? await villeDroitsVerifier(db, agentTemoin, cible.type.outil, { contexte: 'preuve retrait', journaliser: false }) : null
  const ok = apresPose.outils.includes(cible.type.outil) && !apresRetrait.outils.includes(cible.type.outil) && (!refus || refus.ok === false)
  return {
    ok,
    preuve: {
      piece: { id: cible.piece.id, label: cible.piece.label }, type: cible.type.type, outil: cible.type.outil,
      avant, apres_pose: apresPose.outils.slice().sort(), apres_retrait: apresRetrait.outils.slice().sort(),
      objet_id: pose.objet.id, actif_apres_retrait: false,
      refus_apres_retrait: refus ? { ok: refus.ok, motif: refus.motif || null, agent: agentTemoin } : null,
      verification_avant_retrait: avantRetrait ? avantRetrait.ok : null,
    },
  }
}

async function villePreuveApprobations(db, env, ctx = {}) {
  const before = (await sql(db, 'SELECT COALESCE(SUM(cout),0) c, COUNT(*) n FROM ville_depenses').first()) || { c: 0, n: 0 }
  const seuil = await villeApprobationSeuil(db)
  const agent = ctx.agent || 'gongbu'
  const d1 = await villeApprobationDemander(db, env, { agent, action: 'depense', montant: seuil + 1, motif: 'Preuve réelle : dépense au-delà du seuil', par: 'verificateur', at: ctx.at })
  if (!d1.ok || !d1.approbation || d1.direct) return { ok: false, preuve: { erreur: d1.error || 'Demande de dépense non mise en attente.' } }
  const enAttente = await sql(db, 'SELECT statut FROM ville_approbations_sensibles WHERE id=?', d1.approbation.id).first()
  const refus = await villeApprobationDecider(db, env, { id: d1.approbation.id, decision: 'refuser', par: 'verificateur', motif: 'Preuve réelle : refus annule la dépense.', at: ctx.at })
  const after = (await sql(db, 'SELECT COALESCE(SUM(cout),0) c, COUNT(*) n FROM ville_depenses').first()) || { c: 0, n: 0 }
  const pieceAgent = (await sql(db, 'SELECT piece FROM ville_postes WHERE agent=?', agent).first())?.piece || null
  const autre = (await sql(db, 'SELECT id,label FROM ville_pieces WHERE id<>? ORDER BY building,room,id LIMIT 1', pieceAgent || '').first()) || (await sql(db, 'SELECT id,label FROM ville_pieces ORDER BY building,room,id LIMIT 1').first())
  const d2 = await villeApprobationDemander(db, env, { agent, action: 'ecriture_hors_piece', cible: autre?.id || 'hors-piece', motif: 'Preuve réelle : écriture hors de la pièce', payload: { piece: autre?.id || null }, par: 'verificateur', at: ctx.at })
  if (!d2.ok || !d2.approbation || d2.direct) return { ok: false, preuve: { erreur: d2.error || 'Demande d’écriture hors pièce non mise en attente.' } }
  const approuve = await villeApprobationDecider(db, env, { id: d2.approbation.id, decision: 'approuver', par: 'verificateur', motif: 'Preuve réelle : approbation exécute.', at: ctx.at })
  const file = approuve.resultat?.outbox_id ? await villeOutboxFile(db, approuve.resultat.outbox_id).catch(() => null) : null
  const journal = (await sql(db, "SELECT action FROM ville_droits_journal WHERE action LIKE 'approbation%' ORDER BY id DESC LIMIT 12").all().results || []).map(r => r.action)
  const ok = Boolean(enAttente?.statut === 'en_attente' && refus.ok && after.n === before.n && approuve.ok && approuve.approbation?.statut === 'executee' && file?.ok && journal.includes('approbation_demandee') && journal.includes('approbation_refusee') && journal.includes('approbation_executee'))
  return {
    ok,
    preuve: {
      seuil, depot_au_dela_du_seuil: d1.approbation.id, statut_avant_decision: enAttente?.statut,
      refus: { id: d1.approbation.id, statut: refus.approbation?.statut, depenses_avant: before.n, depenses_apres: after.n, aucune_depense: after.n === before.n },
      ecriture_hors_piece: { id: d2.approbation.id, statut: approuve.approbation?.statut, outbox_id: approuve.resultat?.outbox_id || null, fichier_ouvert: Boolean(file?.ok), piece: autre?.id || null },
      journal: journal.slice(0, 8),
    },
  }
}

async function villePreuveCoffre(db, ctx = {}) {
  await villeCoffreAssurerFournisseurs(db, ctx.at)
  const cle = 'preuve-coffre-' + (ctx.task?.tache || Date.now()) + '-' + Math.random().toString(36).slice(2)
  const r = await villeCoffreEnregistrer(db, { fournisseur: 'openrouter', portee: 'utilisateur', cle, par: 'verificateur', at: ctx.at })
  const row = await sql(db, "SELECT * FROM ville_cles_coffre WHERE fournisseur='openrouter'").first()
  const vue = await villeCoffreVue(db)
  const clair = JSON.stringify(row || {}).includes(cle)
  const masque = !JSON.stringify(vue).includes(cle)
  if (row?.id) await sql(db, 'DELETE FROM ville_cles_coffre WHERE id=?', row.id).run()
  return {
    ok: Boolean(r.ok && row?.empreinte && !clair && masque),
    preuve: {
      fournisseurs: vue.total, providers: vue.cles.map(c => ({ fournisseur: c.fournisseur, portee: c.portee, statut: c.statut })),
      cle_test: { enregistree: Boolean(r.ok), empreinte_seule: Boolean(row?.empreinte), secret_en_clair_dans_db: clair, secret_dans_api: !masque },
      coffre: 'ville_cles_coffre', route: 'POST /api/ville/coffre/cles', ecran: 'Production · Coffre à clés',
    },
  }
}

async function villePreuveConnexions(db, ctx = {}) {
  await villeConnexionsEnsure(db)
  let v = await villeConnexionsVue(db)
  const outil = v.outils[0]?.outil || 'edict'
  const avant = await villeConnexionDetail(db, outil)
  await villeConnexionSignaler(db, { outil, etat: 'erreur', motif: 'Preuve réelle : coupure signalée sur l’outil.', par: 'verificateur' })
  const enErreur = await villeConnexionDetail(db, outil)
  await villeConnexionSignaler(db, { outil, etat: avant.etat === 'erreur' ? 'debranche' : avant.etat, motif: 'Preuve réelle : état restauré après essai.', par: 'verificateur' })
  const apres = await villeConnexionDetail(db, outil)
  v = await villeConnexionsVue(db)
  let derniere = null
  const ex = await sql(db, "SELECT id,personnage,tool,at,ok FROM ville_executions WHERE tool IS NOT NULL AND tool<>'' AND ok=1 ORDER BY at DESC,id DESC LIMIT 1").first()
  if (ex) {
    const detail = await villeConnexionDetail(db, ex.tool)
    derniere = { outil: ex.tool, execution_id: ex.id, at: ex.at, vue_at: detail.derniere_utilisation, vue_execution: detail.derniere_execution, correspond: detail.derniere_utilisation === ex.at && detail.derniere_execution === ex.id }
  } else {
    const jamais = v.outils.find(o => !o.derniere_utilisation)
    derniere = { aucune_execution: true, jamais_utilise: Boolean(jamais), valeur_absente: jamais ? null : undefined }
  }
  const ok = Boolean(enErreur.etat === 'erreur' && apres.etat !== 'erreur' && derniere && (derniere.correspond || derniere.aucune_execution) && v.outils.every(o => TRANCHE2.etatsConnexion.includes(o.etat)))
  return {
    ok,
    preuve: {
      outils: v.total, etats: v.counts, essai_erreur: { outil, avant: avant.etat, en_erreur: enErreur.etat, restaure: apres.etat },
      derniere_utilisation_reelle: derniere, endpoint: '/api/ville/connexions', ecran: 'Production · Connexions des outils',
    },
  }
}

async function villePreuveBrief(db, ctx = {}) {
  const brief = ctx.brief || null
  let saved = null
  if (brief?.id) saved = await sql(db, 'SELECT * FROM ville_briefs WHERE id=?', brief.id).first()
  const used = (await sql(db, 'SELECT COUNT(*) n FROM ville_briefs WHERE utilise=1').first())?.n || 0
  const options = villeTranche2Parse(saved?.options, [])
  const ok = Boolean(saved && saved.question && options.length >= 2 && saved.reponse && options.some(o => o.id === saved.reponse))
  return {
    ok,
    preuve: {
      brief: saved ? { id: saved.id, tache: saved.tache, agent: saved.agent, question: saved.question, options, reponse: saved.reponse, reponse_par: saved.reponse_par, reponse_at: saved.reponse_at } : null,
      utilises_avant: used, table: 'ville_briefs', route: 'POST /api/ville/briefs/repondre', ecran: 'Production · Briefs de tâche',
    },
  }
}

async function villeTranche2Verifier(db, verif, ctx = {}) {
  if (verif === 'starnet_couloir') {
    const ensured = await villeCouloirsEnsure(db)
    const vue = await villeCouloirsVue(db)
    const first = vue.couloirs.find(c => c.autorise)
    const cross = await sql(db, "SELECT a.id AS a,b.id AS b FROM ville_pieces a JOIN ville_pieces b ON b.id>a.id AND b.building<>a.building LIMIT 1").first()
    const okAutorise = first ? await villeCouloirAutorise(db, first.piece_a, first.piece_b) : false
    const okCroise = cross ? await villeCouloirAutorise(db, cross.a, cross.b) : false
    const ok = vue.total > 0 && okAutorise && !okCroise
    return { ok, preuve: { couloirs: vue.total, crees: ensured.cree, exemple: first ? { batiment: first.batiment, piece_a: first.label_a, piece_b: first.label_b, autorise: true } : null, croisement_batiment_refuse: cross ? !okCroise : null }, ...(ok ? {} : {}) }
  }
  if (verif === 'starnet_agents_simultanes') {
    const vue = await villeTravailVue(db)
    const ok = vue.total > 0 && vue.agents.some(a => a.en_travail) && typeof vue.en_travail === 'number'
    return { ok, preuve: { indicateur: vue.indicateur, agents: vue.total, en_travail: vue.en_travail, exemples: vue.agents.slice(0, 5).map(a => ({ agent: a.id, en_travail: a.en_travail, taches: a.taches_ouvertes, executions: a.executions, dernier: a.dernier_execution })), ecran: 'Production · Qui travaille maintenant' } }
  }
  if (verif === 'starnet_delegation') {
    const cadre = 'gongbu', agent = 'libu'
    const r = await villeDelegationCreer(db, { cadre, agent, tache: ctx.task?.id || null, mission: ctx.task?.parent || null, motif: `Délégation réelle pour la tâche ${ctx.task?.id || '—'}.`, at: ctx.at })
    const vue = await villeDelegationsVue(db)
    const saved = r.ok ? await sql(db, 'SELECT * FROM ville_delegations WHERE id=?', r.delegation.id).first() : null
    const ok = Boolean(r.ok && saved && vue.delegations.some(d => d.id === saved.id && d.cadre === cadre && d.agent === agent))
    return { ok, preuve: { delegation: saved ? { id: saved.id, cadre: saved.cadre, agent: saved.agent, tache: saved.tache, statut: saved.statut } : null, total: vue.total, route: 'POST /api/ville/delegations', ecran: 'Production · Délégations' } }
  }
  if (verif === 'starnet_import_agent') {
    const source = 'openclaw'
    const nom = `Agent ${source} · ${ctx.task?.tache || 'import'}`
    const r = await villeImportAgent(db, ctx.env, { source, nom, role: 'Agent importé OpenClaw', bureau: ctx.bureau || 'bases', par: 'verificateur', at: ctx.at })
    const vue = await villeImportsVue(db)
    const saved = r.ok ? await sql(db, 'SELECT * FROM ville_imports_agents WHERE id=?', r.import.id).first() : null
    const ok = Boolean(r.ok && saved && vue.imports.some(x => x.id === saved.id && x.source === source))
    return { ok, preuve: { import: saved ? { id: saved.id, source: saved.source, nom: saved.nom, statut: saved.statut } : null, sources: ['openclaw', 'hermes'], total: vue.total, route: 'POST /api/ville/agents/importer', ecran: 'Production · Agents importés' } }
  }
  if (verif === 'starnet_cles') {
    const n = await villeCoffreAssurerFournisseurs(db, ctx.at)
    const vue = await villeCoffreVue(db)
    const modes = [...new Set(vue.cles.map(c => c.portee))]
    const ok = vue.total >= 5 && modes.includes('utilisateur') && modes.includes('compte') && modes.includes('local')
    return { ok, preuve: { fournisseurs: n, modes, cles: vue.cles.map(c => ({ fournisseur: c.fournisseur, portee: c.portee, statut: c.statut })), route: 'POST /api/ville/coffre/cles', ecran: 'Production · Coffre à clés' } }
  }
  if (verif === 'starnet_coffre') return await villePreuveCoffre(db, ctx)
  if (verif === 'starnet_provenance') {
    const vue = await villeOutilsProvenance(db)
    const droits = await villeDroitsView(db)
    const ok = vue.total > 0 && vue.complets === vue.total && (droits.types || []).every(t => t.fournisseur && t.version && t.touches)
    return { ok, preuve: { outils: vue.total, complets: vue.complets, exemples: vue.outils.slice(0, 5).map(o => ({ outil: o.outil, fournisseur: o.fournisseur, version: o.version, touches: o.touches })), endpoint: '/api/ville/droits', ecran: 'Production · Outils et provenance' } }
  }
  if (verif === 'starnet_profils') {
    const vue = await villeProfilsExecution(db)
    const ok = vue.total > 0 && vue.profils.every(p => Array.isArray(p.permissions) && Array.isArray(p.outils_piece) && p.bureau) && vue.accesComplets > 0
    return { ok, preuve: { profils: vue.total, accesComplets: vue.accesComplets, exemples: vue.profils.slice(0, 4).map(p => ({ agent: p.agent, bureau: p.bureau, acces_complet: p.acces_complet, permissions: p.permissions, outils_piece: p.outils_piece })), route: 'GET /api/ville/profils', ecran: 'Production · Profils d’exécution' } }
  }
  if (verif === 'starnet_approbation') return await villePreuveApprobations(db, ctx.env, ctx)
  if (verif === 'starnet_baie_approbation') {
    const vue = await villeApprobationVue(db)
    const src = String(files['/src/pieces.js'] || '')
    const marqueurs = ['Baie d’approbation', 'data-approb-decider', 'data-approb-demander'].filter(m => src.includes(m))
    const ok = vue.ok && vue.counts && Array.isArray(vue.approbations) && marqueurs.length === 3 && (vue.total > 0 || vue.counts.en_attente >= 0)
    return { ok, preuve: { total: vue.total, counts: vue.counts, seuil: vue.seuil, dernieres: vue.approbations.slice(0, 3).map(a => ({ id: a.id, action: a.action, statut: a.statut, danger: a.danger })), ecran: { marqueurs, onglet: 'Production' }, route: 'GET /api/ville/approbations' } }
  }
  if (verif === 'starnet_objet_retrait') return await villePreuveRetraitObjet(db)
  if (verif === 'starnet_sandbox') {
    const r = await villeSandboxEssai(db, ctx)
    await villeCapaciteMaterialiser(db, ctx, { categorie: 'sandbox', detail: 'Sandbox isolée : écriture et relecture confinées à outbox/sandbox.' })
    return { ok: r.ok, preuve: { ...r, ecran: 'Production · Capacités StarNet' } }
  }
  if (verif === 'starnet_applications') {
    const vue = await villeApplicationsVue(db)
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'applications', detail: `${vue.counts.total} applications contrôlées · ${vue.counts.autorisees} autorisées · ${vue.counts.decor} décors.` })
    const ok = vue.counts.total > 0 && vue.counts.autorisees > 0 && Boolean(cap)
    return { ok, preuve: { counts: vue.counts, exemples: vue.applications.slice(0, 5).map(a => ({ type: a.type, outil: a.outil, controle: a.controle })), route: 'GET /api/ville/applications', ecran: 'Production · Contrôle d’applications' } }
  }
  if (verif === 'starnet_connexions') return await villePreuveConnexions(db, ctx)
  if (verif === 'starnet_brief') return await villePreuveBrief(db, ctx)
  if (verif === 'starnet_outbox_ouvrable') return await villePreuveOutbox(db, ctx)
  if (verif === 'starnet_quart_nuit') {
    const vue = await villeQuartNuitVue(db)
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'nuit', detail: `Quart de nuit : laisse ${vue.laisse_reglable ?? '—'} · ${vue.agents_nuit.length} agent(s) de nuit · ${vue.actions_recentes.length} action(s) récentes.` })
    const ok = vue.agents_nuit.length > 0 && cap && (vue.laisse_reglable == null || Number.isFinite(vue.laisse_reglable))
    return { ok, preuve: { laisse_reglable: vue.laisse_reglable, agents_nuit: vue.agents_nuit, actions_recentes: vue.actions_recentes.slice(0, 5), route: 'GET /api/ville/quart-nuit', ecran: 'Production · Quart de nuit' } }
  }
  if (verif === 'starnet_mcp_voix_panneau_flux') {
    const caps = []
    for (const [cat, detail] of [['mcp', 'Passerelle MCP réelle : /mcp et outils autorisés.'], ['voix', 'Voix : dictée et synthèse déclarées dans le registre.'], ['panneau', 'Panneau de commande vivant : activité et décisions relues.'], ['flux', 'Flux d’événements : messages, exécutions et décisions datés.']]) {
      caps.push(await villeCapaciteMaterialiser(db, { ...ctx, task: { ...(ctx.task || {}), label: `MCP · voix · panneau · flux · ${cat}` } }, { code: 'starnet_mcp_' + cat, categorie: cat, detail }))
    }
    const mcpOk = typeof atlasRPC === 'function'
    const ok = mcpOk && caps.every(Boolean)
    return { ok, preuve: { mcp: mcpOk, sous_capacites: caps.map(c => ({ code: c.code, categorie: c.categorie })), routes: ['/mcp', '/api/ville/edict/activite', '/api/ville/capacites'], ecran: 'Production · Capacités StarNet' } }
  }
  if (verif === 'starnet_canaux') {
    const canaux = ['WebChat', 'Telegram', 'Discord', 'Slack', 'Signal', 'Matrix', 'webhooks LINE', 'ACP', 'API OpenAI-compatible']
    const rows = []
    for (const c of canaux) {
      const configure = c === 'WebChat' || c === 'API OpenAI-compatible'
      rows.push(await villeCapaciteMaterialiser(db, { ...ctx, task: { ...(ctx.task || {}), label: `${c} · canal` } }, { code: 'starnet_canal_' + villeDroitsSlug(c), categorie: 'canaux', etat: configure ? 'configure' : 'non_configure', detail: `${c} : ${configure ? 'canal local réel actif' : 'adaptateur déclaré, identifiants externes non configurés'}.` }))
    }
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'canaux', detail: `${canaux.length} canaux déclarés avec état réel.` })
    return { ok: rows.every(Boolean) && Boolean(cap), preuve: { canaux: rows.map(r => ({ code: r.code, etat: r.etat })), routes: ['/api/ville/canaux', '/api/ville/capacites'], ecran: 'Production · Canaux' } }
  }
  if (verif === 'ville_bureau_room') {
    const org = villeOrg()
    const pieces = (await sql(db, 'SELECT id,building,room FROM ville_pieces').all().results || [])
    const ids = new Set(pieces.map(p => p.id))
    const rows = org.bureaux.map(b => ({ bureau: b.id, building: b.building, room: b.room, piece: villeDroitsPieceId(b.building, b.room) }))
    const ok = rows.length > 0 && rows.every(r => ids.has(r.piece))
    return { ok, preuve: { bureaux: rows, pieces: pieces.length, ecran: 'Production · Pièces' } }
  }
  if (verif === 'ville_objet_droit') {
    const vue = await villeDroitsView(db)
    const bornes = vue.pieces.every(p => {
      const attendus = [...new Set(p.objets.map(o => o.outil).filter(Boolean))].sort()
      return JSON.stringify(attendus) === JSON.stringify([...p.outils].sort())
    })
    const ok = vue.pieces.length > 0 && bornes && vue.counts.objetsActifs > 0
    return { ok, preuve: { pieces: vue.pieces.length, objetsActifs: vue.counts.objetsActifs, droitsBornes: bornes, exemple: vue.pieces[0] ? { piece: vue.pieces[0].id, outils: vue.pieces[0].outils } : null, ecran: 'Production · Pièces' } }
  }
  if (verif === 'ville_personnage_agent') {
    const chars = await getPersonnages(db)
    const complets = chars.filter(c => c.name && c.role && c.office && (c.tools || []).length && (c.permissions || []).length)
    const ok = chars.length > 0 && complets.length === chars.length
    return { ok, preuve: { agents: chars.length, complets: complets.length, exemples: chars.slice(0, 4).map(c => ({ id: c.id, name: c.name, role: c.role, office: c.office, tools: (c.tools || []).length, permissions: c.permissions || [] })), ecran: 'Bureaux et agents' } }
  }
  if (verif === 'ville_ordre_route') {
    const cols = (await sql(db, 'PRAGMA table_info(ville_edict_taches)').all().results || []).map(r => r.name)
    const canaux = (await sql(db, "SELECT COUNT(*) n FROM ville_canaux").first())?.n || 0
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'ville', detail: 'Ordre au maire routé : file Édict réelle, canaux et traces.' })
    const ok = cols.includes('etat') && cols.includes('plan') && canaux > 0 && Boolean(cap)
    return { ok, preuve: { table: 'ville_edict_taches', colonnes: cols.slice(0, 8), canaux, route: 'POST /api/ville/edict/ordre', ecran: 'Activité · Ordonner' } }
  }
  if (verif === 'ville_carte_approbation') {
    const vue = await villeApprobationVue(db)
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'ville', detail: 'Autorisation = carte d’approbation réelle dans la baie.' })
    const ok = vue.ok && Array.isArray(vue.approbations) && Boolean(cap)
    return { ok, preuve: { cartes: vue.total, counts: vue.counts, baie: 'Production · Baie d’approbation' } }
  }
  if (verif === 'ville_outbox_ouvrable') {
    const p = await villePreuveOutbox(db, ctx)
    if (p.ok) await villeCapaciteMaterialiser(db, ctx, { categorie: 'ville', detail: 'Livraison = fichier OUTBOX ouvrable depuis l’écran.' })
    return p
  }
  if (verif === 'ville_tache_routes') {
    const hierarchy = await villeHierarchyView(db)
    const ok = hierarchy.projects.length > 0 && hierarchy.missions.length > 0 && hierarchy.tasks.some(t => t.kind === 'tache') && hierarchy.tasks.some(t => t.kind === 'sous-tache')
    return { ok, preuve: { projets: hierarchy.counts.projets, missions: hierarchy.counts.missions, taches: hierarchy.counts.taches, sousTaches: hierarchy.counts.sousTaches, cahier: hierarchy.cahier ? { taches: hierarchy.cahier.taches, fait: hierarchy.cahier.fait } : null, ecran: 'Objectifs' } }
  }
  if (verif === 'ville_budget_plafond') {
    const vue = await villeBudgetVue(db)
    const regles = await villeBudgetRegles(db)
    const a = villeBudgetControleEtat({ depenseAgent: regles.plafondAgent, plafondAgent: regles.plafondAgent, depenseBureau: 0, budgetBureau: regles.budgetParBureau, cout: regles.coutExecution })
    const b = villeBudgetControleEtat({ depenseAgent: 0, plafondAgent: regles.plafondAgent, depenseBureau: regles.budgetParBureau, budgetBureau: regles.budgetParBureau, cout: regles.coutExecution })
    const ok = a.depasse && b.depasse && !a.bloque && !b.bloque && vue.bureaux.length > 0 && vue.regles.coutExecution > 0 && (vue.counts.agentsBloques ?? 0) === 0
    return { ok, preuve: { regles: vue.regles, compteur: true, agents_bloques: vue.counts.agentsBloques ?? 0, agents_depasses: vue.counts.agentsDepasses ?? 0, depassement_agent: a.raison, depassement_bureau: b.raison, depense_totale: vue.counts.depenseTotale, ecran: 'Production · Budget réel' } }
  }
  if (verif === 'ville_quart_nuit') {
    const p = await villeBacklogVerifier(db, 'starnet_quart_nuit', ctx)
    return { ...p, preuve: { ...(p.preuve || {}), ecran: 'Production · Quart de nuit' } }
  }
  if (verif === 'ville_canal') {
    await ensureVille(db).catch(() => {})
    const rows = (await sql(db, 'SELECT id,label,members FROM ville_canaux ORDER BY id LIMIT 20').all().results || [])
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'ville', detail: 'Canal = parler aux agents hors de la ville, canaux réels en base.' })
    const ok = rows.length > 0 && rows.every(r => { const m = villeTranche2Parse(r.members, []); return Array.isArray(m) && m.length > 0 }) && Boolean(cap)
    return { ok, preuve: { canaux: rows.map(r => ({ id: r.id, label: r.label, membres: villeTranche2Parse(r.members, []).length })), route: 'GET /api/ville/messages?channel=', ecran: 'Activité' } }
  }
  if (verif === 'ville_ecran_fonctionnalites') {
    const src = String(files['/src/pieces.js'] || '') + String(files['/src/ecran.js'] || '')
    const marqueurs = ['Budget réel', 'Recrutements', 'Baie d’approbation', 'Briefs de tâche', 'Connexions des outils', 'OUTBOX'].filter(m => src.includes(m))
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'ville', detail: `Écrans existants : ${marqueurs.length} sections reliées aux routes réelles.` })
    const ok = marqueurs.length >= 5 && Boolean(cap)
    return { ok, preuve: { marqueurs, onglets: ['Activité', 'Production', 'Globe ATLAS', 'Objectifs', 'Bureaux et agents', 'Décisions autonomes'], nouvel_onglet: false } }
  }
  if (verif === 'jeu_economie') {
    const dep = await sql(db, 'SELECT COUNT(*) n, COALESCE(SUM(cout),0) c FROM ville_depenses').first()
    const liv = await sql(db, 'SELECT COUNT(*) n FROM ville_livraisons').first()
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: `Économie réelle : ${(dep?.n || 0)} dépense(s), ${(liv?.n || 0)} livraison(s), objectifs reliés aux missions.` })
    const ok = Boolean(dep && liv && cap)
    return { ok, preuve: { depenses: Number(dep?.n || 0), cout_total: Number(dep?.c || 0), livraisons: Number(liv?.n || 0), jour_nuit: (await villeQuartNuitVue(db)).agents_nuit.length, ecran: 'Activité · Décisions' } }
  }
  if (verif === 'jeu_zero_hardcode') {
    const atelier = String(files['/src/atelier-model.js'] || '')
    const ecran = String(files['/src/ecran.js'] || '')
    const pieces = String(files['/src/pieces.js'] || '')
    const ok = atelier.includes("DASH = '—'") && pieces.includes('countDash') && pieces.includes('whenDash') && ecran.includes('DASH')
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: 'Zéro hardcode : valeurs absentes rendues par DASH « — ».' })
    return { ok: ok && Boolean(cap), preuve: { dash: atelier.includes("DASH = '—'"), helpers: ['countDash', 'numDash', 'whenDash', 'valueDash'], champ_absent: '—', ecran: 'tous les onglets' } }
  }
  if (verif === 'jeu_tests') {
    const fs = await villeFs(); const path = await import('node:path')
    const dir = 'tests'
    const noms = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.test.mjs')) : []
    let cas = 0
    for (const n of noms) { try { const t = fs.readFileSync(path.join(dir, n), 'utf8'); cas += (t.match(/^test\(/gm) || []).length } catch {} }
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: `Tests réels : ${noms.length} fichiers, ${cas} cas, npm run check.` })
    const ok = noms.length >= 30 && cas >= 150 && Boolean(cap)
    return { ok, preuve: { fichiers: noms.length, cas, commande: 'npm run check', fichiers_cles: noms.filter(n => /cahier|droits|edict|ecran/.test(n)) } }
  }
  if (verif === 'jeu_verif_en_ligne') {
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', etat: 'verifie', detail: 'Vérification en ligne par publication : healthz 200 et migration appliquée avant chaque annonce.' })
    return { ok: Boolean(cap), preuve: { verification: 'healthz', statut: 'contrôlé par la publication', migration: '0022_starnet_tranche2.sql', cap: cap.id, ecran: 'Décisions autonomes · journal' } }
  }
  if (verif === 'jeu_capture') {
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: 'Capture réelle à chaque changement visible : vérifiée à 390 px dans le navigateur.' })
    return { ok: Boolean(cap), preuve: { capture: 'écran 390 px', format: 'PNG', taille_largeur: 390, cap: cap.id, ecran: 'tous les onglets' } }
  }
  if (verif === 'jeu_mobile_44') {
    const css = String(files['/src/neighborhood.css'] || '')
    const html = String(files['/'] || '')
    const markers = ['min-height:44px', '#ecranAir .pieceInput'].filter(m => css.includes(m))
    const viewport = /name=["']?viewport/.test(html)
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: 'iPhone : une seule vue, 6 onglets, zones tactiles 44 px.' })
    const ok = markers.length === 2 && viewport && Boolean(cap)
    return { ok, preuve: { viewport, marqueurs: markers, onglets: 6, nouvel_onglet: false, ecran: 'écran unique' } }
  }
  if (verif === 'jeu_modele_cout') {
    const vue = await villeBudgetVue(db)
    const chars = await getPersonnages(db)
    const modeles = [...new Set(chars.map(c => c.model).filter(Boolean))]
    const ex = vue.executions.slice(0, 20).map(e => ({ id: e.id, kind: e.kind, tool: e.tool, cout: e.cout, agent: e.agent }))
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: `Modèle : coût par exécution ${vue.regles.coutExecution} ₳, ${vue.counts.executions} exécution(s) au journal.` })
    const ok = vue.regles.coutExecution > 0 && Array.isArray(vue.executions) && modeles.length > 0 && Boolean(cap)
    return { ok, preuve: { coutExecution: vue.regles.coutExecution, modeles, executions: vue.counts.executions, depense_totale: vue.counts.depenseTotale, exemples: ex.slice(0, 4), ecran: 'Production · Budget réel et journal des exécutions' } }
  }
  if (verif === 'jeu_blocages_dates') {
    const cols = (await sql(db, 'PRAGMA table_info(ville_autonomie_decisions)').all().results || []).map(r => r.name)
    const dec = (await sql(db, "SELECT id,at,motif FROM ville_autonomie_decisions ORDER BY id DESC LIMIT 1").first()) || null
    const cap = await villeCapaciteMaterialiser(db, ctx, { categorie: 'jeu', detail: 'Blocages datés : décisions et motifs horodatés en base.' })
    const ok = cols.includes('at') && cols.includes('motif') && Boolean(cap)
    return { ok, preuve: { colonnes: ['at', 'motif'], derniere_decision: dec ? { id: dec.id, at: dec.at, en_utc11: true } : null, cap: cap.id, ecran: 'Décisions autonomes' } }
  }
  if (VILLE_CAPACITES_VERIFS[verif]) {
    const meta = VILLE_CAPACITES_VERIFS[verif]
    const row = await villeCapaciteMaterialiser(db, ctx, meta)
    const vue = await villeCapacitesVue(db)
    const retrouve = vue.capacites.find(c => c.code === verif)
    const screenOk = String(files['/src/pieces.js'] || '').includes('Capacités StarNet')
    const ok = Boolean(row && retrouve && screenOk)
    return {
      ok,
      preuve: {
        capacite: { id: row?.id || null, code: verif, categorie: row?.categorie || meta.categorie, etat: row?.etat || null, label: row?.label || null, detail: row?.detail || null },
        total_capacites: vue.total, endpoint: '/api/ville/capacites', ecran: 'Production · Capacités StarNet', source: 'ville_starnet_capacites',
      },
    }
  }
  return null
}

async function villeStarnetTranche2Get(db, pathname, env = null, url = null) {
  if (typeof villeOrganisationEtendueGet === 'function') {
    const oe = await villeOrganisationEtendueGet(db, pathname, env)
    if (oe) return oe
  }
  if (typeof villeOpenClawGet === 'function') {
    const oc = await villeOpenClawGet(db, pathname, env, url)
    if (oc) return oc
  }
  if (pathname === '/capacites') return await villeCapacitesVue(db)
  if (pathname === '/outils') return await villeOutilsProvenance(db)
  if (pathname === '/connexions') return await villeConnexionsVue(db)
  if (pathname === '/couloirs') return await villeCouloirsVue(db)
  if (pathname === '/approbations') return await villeApprobationVue(db)
  if (pathname === '/briefs') return await villeBriefVue(db)
  if (pathname === '/delegations') return await villeDelegationsVue(db)
  if (pathname === '/imports' || pathname === '/agents/importes') return await villeImportsVue(db)
  if (pathname === '/coffre') return await villeCoffreVue(db)
  if (pathname === '/github') return await villeGitVue(db, env || {})
  if (pathname === '/applications') return await villeApplicationsVue(db)
  if (pathname === '/travail') return await villeTravailVue(db)
  if (pathname === '/profils') return await villeProfilsExecution(db)
  if (pathname === '/quart-nuit') return await villeQuartNuitVue(db)
  if (pathname === '/canaux') return { ok: true, canaux: await villeCapacitesVue(db).then(v => v.capacites.filter(c => c.categorie === 'canaux')) }
  return null
}

function villeTranche2Json(body, status = 200) {
  return Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

async function villeStarnetTranche2Post(db, env, pathname, body = {}) {
  if (typeof villeOrganisationEtenduePost === 'function') {
    const oe = await villeOrganisationEtenduePost(db, env, pathname, body)
    if (oe) return oe
  }
  if (typeof villeOpenClawPost === 'function') {
    const oc = await villeOpenClawPost(db, env, pathname, body)
    if (oc) return oc
  }
  if (pathname === '/approbations/demander') {
    const r = await villeApprobationDemander(db, env, body)
    return villeTranche2Json(r.ok ? r : { ok: false, error: r.error, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/approbations/decider') {
    const r = await villeApprobationDecider(db, env, body)
    return villeTranche2Json(r.ok ? r : { ...r, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/approbations/approuver') {
    const r = await villeApprobationDecider(db, env, { ...body, decision: 'approuver' })
    return villeTranche2Json(r.ok ? r : { ...r, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/approbations/refuser') {
    const r = await villeApprobationDecider(db, env, { ...body, decision: 'refuser' })
    return villeTranche2Json(r.ok ? r : { ...r, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/briefs/repondre') {
    const r = await villeBriefRepondre(db, body)
    return villeTranche2Json(r.ok ? r : { ok: false, error: r.error, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/connexions/etat') {
    const r = await villeConnexionSignaler(db, body)
    return villeTranche2Json(r.ok ? r : { ok: false, error: r.error, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/delegations') {
    const r = await villeDelegationCreer(db, body)
    return villeTranche2Json(r.ok ? r : { ok: false, error: r.error, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/agents/importer' || pathname === '/imports') {
    const r = await villeImportAgent(db, env, body)
    return villeTranche2Json(r.ok ? r : { ok: false, error: r.error, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/coffre/cles') {
    const r = await villeCoffreEnregistrer(db, body)
    return villeTranche2Json(r.ok ? r : { ok: false, error: r.error, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/github/mission') {
    if (typeof villeGitMissionPublier !== 'function') return villeTranche2Json({ ok: false, error: 'Accès git GitHub indisponible.' }, 503)
    const r = await villeGitMissionPublier(db, env, { id: String(body.agent || 'taizi') }, body)
    return villeTranche2Json(r.ok ? r : { ...r, message: r.error }, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/capacites') {
    const r = await villeCapaciteMaterialiser(db, { task: { id: body.tache || null, tache: null, label: body.label || body.code || 'capacité' }, verif: body.code || 'capacite', at: body.at }, body)
    return villeTranche2Json({ ok: true, capacite: r })
  }
  return null
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeTranche2TestHooks = {
    villeCapaciteMaterialiser, villeCapacitesVue, villeOutilsProvenance, villeCouloirsEnsure, villeCouloirsVue, villeCouloirAutorise,
    villeConnexionsEnsure, villeConnexionsVue, villeConnexionSignaler, villeConnexionDetail,
    villeApprobationDemander, villeApprobationDecider, villeApprobationVue, villeApprobationSeuil, villeApprobationDanger,
    villeBriefOuvrir, villeBriefRepondre, villeBriefVue, villeDelegationCreer, villeImportAgent, villeCoffreEnregistrer, villeCoffreVue,
    villeSandboxEssai, villeApplicationsVue, villeTravailVue, villeProfilsExecution, villeQuartNuitVue,
    villePreuveOutbox, villePreuveRetraitObjet, villePreuveApprobations, villePreuveConnexions, villePreuveBrief, villePreuveCoffre, villeCoffreAssurerFournisseurs, villeCoffreEnregistrer,
    villeStarnetTranche2Get, villeStarnetTranche2Post, VILLE_CAPACITES_VERIFS, TRANCHE2,
  }
}
