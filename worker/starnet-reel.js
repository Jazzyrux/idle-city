// Idle City · StarNet réel — mécaniques reprises de androoAGI/starnet
// (commit 100e68a10801dc7a373ef09869462e92e1a0f291, licence MIT) :
//   sidecar/capability/registry.js, resolve.js, capGate.js, toolsets.js
//   sidecar/budget.js (evaluate + plafonds run/agent/jour/global + reprise)
//   sidecar/runstore.js (journal immuable des runs)
//   sidecar/deliverable-store.js (cycle de vie des livrables, sans toucher aux fichiers)
// Les données de la ville restent la source : pièces (ville_pieces), postes (ville_postes),
// objets actifs (ville_objets) et dépenses réelles (ville_depenses). Aucune valeur inventée.

const STARNET_REEL_RUN_REASONS = new Set(['done', 'max_iters', 'budget', 'cancelled', 'error', 'empty', 'refusal', 'clarifying', 'interrupted'])
const STARNET_REEL_LIVRABLE_STATUTS = new Set(['kept', 'implemented', 'discarded', 'failed'])
const STARNET_REEL_SCOPES = ['run', 'agent', 'day', 'global']
const STARNET_REEL_DAY_MS = 24 * 60 * 60 * 1000
const STARNET_REEL_WARN_FRAC = 0.8

function villeStarJson(body, status = 200) {
  return Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

function villeStarRegistre() {
  try {
    const r = JSON.parse(files['/data/ville/starnet-registre.json'])
    return {
      version: r.version || 1, source: r.source || {}, regles: r.regles || {},
      familles: Array.isArray(r.familles) ? r.familles : [],
      objets: r.objets && typeof r.objets === 'object' ? r.objets : {},
      _poste: Array.isArray(r._poste) ? r._poste : [],
    }
  } catch {
    return { version: 1, source: {}, regles: {}, familles: [], objets: {}, _poste: [] }
  }
}

function villeStarRegistreObjets(registre = null) {
  const r = registre || villeStarRegistre()
  return { ...(r.objets || {}), _poste: Array.isArray(r._poste) ? r._poste : [] }
}

function villeStarGrantsType(type, outil = null, registre = null) {
  const reg = villeStarRegistreObjets(registre)
  if (Array.isArray(reg[type])) return reg[type]
  if (outil) return [{ capId: 'outil', tool: String(outil), scope: 'execute', requiresConsent: false, network: false }]
  return []
}

// Projection pure des objets actifs de la pièce sur les outils de l'agent.
// Portée de sidecar/capability/resolve.js : la capacité suit la pièce assignée (le poste),
// jamais la position du corps ; compute est une porte, pas un outil appelable ; une famille
// désactivée retire ses grants avant la porte ; les doublons d'outil sont fusionnés.
function villeStarResoudre({ agentId, station, capRegistry = null, disabledCaps = null } = {}) {
  const registry = capRegistry || villeStarRegistreObjets()
  const dc = disabledCaps
  const isDisabled = !dc ? (() => false)
    : (typeof dc.has === 'function') ? (c => dc.has(c))
    : Array.isArray(dc) ? (c => dc.includes(c))
    : (c => Boolean(dc[c]))
  const agent = station?.agents?.[agentId] || null
  const roomId = agent?.room || null
  const room = roomId ? station?.rooms?.[roomId] : null
  const objects = Array.isArray(room?.objects) ? room.objects : []
  const tools = [], deferred = [], grants = [], approvalRules = {}, networkCaps = {}
  let hasCompute = false
  const seen = new Set()
  for (const obj of objects) {
    if (!obj || !Object.hasOwn(registry, obj.objectType)) continue
    const list = registry[obj.objectType] || []
    for (const g of list) {
      if (!g || !g.tool) continue
      if (g.capId === 'compute') { hasCompute = true; continue }
      if (isDisabled(g.capId)) continue
      if (seen.has(g.tool)) continue
      seen.add(g.tool)
      tools.push(g.tool)
      if (g.deferred) deferred.push(g.tool)
      grants.push(g)
      approvalRules[g.tool] = { requiresConsent: Boolean(g.requiresConsent), scope: g.scope || 'execute', network: Boolean(g.network) }
      networkCaps[g.tool] = Boolean(g.network)
    }
  }
  return { agentId, room: roomId, hasCompute, tools, deferred, grants, approvalRules, networkCaps }
}

// Portée de sidecar/capability/capGate.js : un sous-agent ne dépasse jamais le sous-ensemble
// autorisé de son cadre (atténuation monotone, outils et différés compris).
function villeStarAttenuer(resolved, allowedSubset) {
  const allow = allowedSubset instanceof Set ? allowedSubset : new Set(allowedSubset || [])
  return {
    ...resolved,
    tools: (resolved.tools || []).filter(t => allow.has(t)),
    deferred: (resolved.deferred || []).filter(t => allow.has(t)),
  }
}

function villeStarPeutUtiliser(resolved, outil) {
  if (!resolved) return { ok: false, motif: 'aucune capacité résolue' }
  if ((resolved.tools || []).includes(outil)) return { ok: true }
  return { ok: false, motif: `aucune capacité pour ${outil}${resolved.room ? ' dans la pièce ' + resolved.room : ''}` }
}

async function villeStarEnsure(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_starnet_toolsets (
    capId TEXT PRIMARY KEY, actif INTEGER NOT NULL DEFAULT 1, maj INTEGER NOT NULL)`).run()
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_starnet_budget_overrides (
    scope TEXT PRIMARY KEY, montant REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL)`).run()
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_starnet_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL UNIQUE, agent TEXT, bureau TEXT, kind TEXT, tool TEXT, titre TEXT,
    outcome TEXT NOT NULL, raison TEXT NOT NULL, tours INTEGER, tokens INTEGER, cout REAL, ts INTEGER NOT NULL,
    started_at INTEGER, ended_at INTEGER, livrable_id TEXT, livrable_fichier TEXT, erreur TEXT, artefacts TEXT, meta TEXT,
    immuable INTEGER NOT NULL DEFAULT 1)`).run()
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_starnet_livrables (
    id INTEGER PRIMARY KEY AUTOINCREMENT, livrable_id TEXT NOT NULL UNIQUE, run_id TEXT, agent TEXT, bureau TEXT,
    titre TEXT, resume TEXT, source TEXT NOT NULL DEFAULT 'run', statut TEXT NOT NULL DEFAULT 'kept', kind TEXT NOT NULL DEFAULT 'files',
    fichiers TEXT, outbox_id INTEGER, kept_in TEXT, cree_at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
}

async function villeStarCapsDesactivees(db) {
  try {
    const rows = (await sql(db, 'SELECT capId FROM ville_starnet_toolsets WHERE actif=0').all()).results || []
    return new Set(rows.map(r => r.capId).filter(Boolean))
  } catch { return new Set() }
}

async function villeStarFamilleOutil(db, outil) {
  const reg = villeStarRegistreObjets()
  for (const [type, list] of Object.entries(reg)) {
    for (const g of list || []) if (g && g.tool === outil) return g.capId || null
  }
  return null
}

async function villeStarStationDb(db) {
  await villeDroitsEnsure(db)
  const pieces = (await sql(db, 'SELECT id,building,room,label FROM ville_pieces ORDER BY building,room,id').all()).results || []
  const objets = (await sql(db, `SELECT o.id,o.piece,o.type,t.outil FROM ville_objets o
    LEFT JOIN ville_objets_types t ON t.type=o.type WHERE o.actif=1 ORDER BY o.id`).all()).results || []
  const postes = (await sql(db, 'SELECT agent,piece,poste FROM ville_postes ORDER BY agent').all()).results || []
  const rooms = {}
  for (const p of pieces) rooms[p.id] = { id: p.id, label: p.label, building: p.building, room: p.room, objects: [] }
  for (const o of objets) {
    if (!rooms[o.piece]) continue
    rooms[o.piece].objects.push({ instanceId: 'objet:' + o.id, objectType: o.type, outil: o.outil || null })
  }
  const agents = {}
  for (const p of postes) {
    if (!rooms[p.piece]) continue
    // Le poste réel porte la capacité compute (adaptation documentée du computer StarNet).
    rooms[p.piece].objects.push({ instanceId: 'poste:' + p.agent, objectType: '_poste', poste: p.poste || null })
    agents[p.agent] = { id: p.agent, room: p.piece }
  }
  return { rooms, agents }
}

async function villeStarResoudreAgent(db, agentId) {
  await villeStarEnsure(db)
  const station = await villeStarStationDb(db)
  const desactivees = await villeStarCapsDesactivees(db)
  return villeStarResoudre({ agentId, station, disabledCaps: desactivees })
}

async function villeStarToolsetsVue(db) {
  await villeStarEnsure(db)
  const reg = villeStarRegistre()
  const rows = (await sql(db, 'SELECT capId,actif,maj FROM ville_starnet_toolsets').all()).results || []
  const byId = new Map(rows.map(r => [r.capId, r]))
  const familles = (reg.familles || []).map(f => ({
    id: f.id, label: f.label, desc: f.desc || '', actif: byId.has(f.id) ? Number(byId.get(f.id).actif) === 1 : true,
    maj: byId.get(f.id)?.maj || null,
  }))
  return { ok: true, at: Date.now(), familles, desactivees: familles.filter(f => !f.actif).map(f => f.id) }
}

async function villeStarToolsetBasculer(db, data = {}) {
  await villeStarEnsure(db)
  const reg = villeStarRegistre()
  const capId = String(data.capId || '').trim()
  const famille = (reg.familles || []).find(f => f.id === capId)
  if (!famille) return { ok: false, status: 404, error: 'Famille de capacités inconnue : ' + (capId || '—') }
  if (capId === 'compute') return { ok: false, status: 400, error: 'La famille compute ne peut pas être désactivée.' }
  const actif = data.actif === false || data.actif === 0 || data.actif === '0' || data.actif === 'false' ? 0 : 1
  const now = Date.now()
  await sql(db, `INSERT INTO ville_starnet_toolsets(capId,actif,maj) VALUES(?,?,?)
    ON CONFLICT(capId) DO UPDATE SET actif=excluded.actif, maj=excluded.maj`, capId, actif, now).run()
  await villeDroitsJournaliser(db, {
    at: now, action: actif ? 'toolset_active' : 'toolset_desactive', outil: null,
    motif: `Famille de capacités StarNet « ${capId} » ${actif ? 'activée' : 'désactivée'} : ses grants sont ${actif ? 'rétablis' : 'retirés'} de toutes les pièces.`,
    par: String(data.par || 'proprietaire'), contexte: 'starnet_toolsets',
  }).catch(() => {})
  return { ok: true, ...(await villeStarToolsetsVue(db)), capId, actif: Boolean(actif) }
}

// ── Budget réel StarNet : évaluation pure des plafonds + gouvernor persistant ──
// Portée de sidecar/budget.js evaluate() : priorité run < agent < jour < global, bande
// d'avertissement à 80 %, dépassement à 100 %. Un plafond <= 0 ou absent = non gouverné.
function villeStarBudgetEval(caps = {}, totals = {}, overrides = {}, warnFrac = STARNET_REEL_WARN_FRAC) {
  const capOf = v => (typeof v === 'number' && Number.isFinite(v) && v > 0) ? v : null
  const num = v => (typeof v === 'number' && Number.isFinite(v)) ? v : 0
  const out = { blocked: null, scopes: {}, warn: [] }
  for (const scope of STARNET_REEL_SCOPES) {
    const base = capOf(caps[scope])
    if (base == null) continue
    const cap = base + num(overrides[scope])
    const usd = num(totals[scope])
    const frac = cap > 0 ? usd / cap : 0
    out.scopes[scope] = { usd, cap, base, frac }
    if (frac >= 1) { if (!out.blocked) out.blocked = scope }
    else if (frac >= warnFrac) out.warn.push(scope)
  }
  return out
}

async function villeStarBudgetCaps(db) {
  const out = { run: null, agent: null, day: null, global: null }
  try {
    const rows = (await sql(db, `SELECT cle,valeur FROM ville_edict_regles WHERE cle IN
      ('starnetPlafondRun','starnetPlafondAgent','starnetPlafondJour','starnetPlafondGlobal')`).all()).results || []
    const map = { starnetPlafondRun: 'run', starnetPlafondAgent: 'agent', starnetPlafondJour: 'day', starnetPlafondGlobal: 'global' }
    for (const r of rows) {
      const scope = map[r.cle]
      const n = Number(r.valeur)
      if (scope && Number.isFinite(n) && n > 0) out[scope] = n
    }
  } catch {}
  return out
}

async function villeStarBudgetOverrides(db) {
  const out = { run: 0, agent: 0, day: 0, global: 0 }
  try {
    const rows = (await sql(db, 'SELECT scope,montant FROM ville_starnet_budget_overrides').all()).results || []
    for (const r of rows) if (STARNET_REEL_SCOPES.includes(r.scope)) out[r.scope] = Math.max(0, Number(r.montant) || 0)
  } catch {}
  return out
}

async function villeStarBudgetTotaux(db, { agent = null, now = Date.now() } = {}) {
  const since = Number(now) - STARNET_REEL_DAY_MS
  const un = async (q, ...params) => {
    try { return Number((await sql(db, q, ...params).first())?.c || 0) } catch { return 0 }
  }
  const day = await un('SELECT COALESCE(SUM(cout),0) c FROM ville_depenses WHERE at>=?', since)
  const global = await un('SELECT COALESCE(SUM(cout),0) c FROM ville_depenses')
  const agentUsd = agent ? await un('SELECT COALESCE(SUM(cout),0) c FROM ville_depenses WHERE agent=?', agent) : 0
  return { run: 0, agent: agentUsd, day, global }
}

async function villeStarBudgetVerifier(db, { agent = null, bureau = null, cout = null, runSpent = 0, now = Date.now() } = {}) {
  await villeStarEnsure(db)
  const regles = await villeBudgetRegles(db).catch(() => ({ coutExecution: 1 }))
  const caps = await villeStarBudgetCaps(db)
  const overrides = await villeStarBudgetOverrides(db)
  const totals = await villeStarBudgetTotaux(db, { agent, now })
  totals.run = Math.max(0, Number(runSpent) || 0)
  const c = cout == null ? Number(regles.coutExecution) || 0 : Math.max(0, Number(cout) || 0)
  const ev = villeStarBudgetEval(caps, totals, overrides)
  let blocked = ev.blocked
  let projecte = false
  if (!blocked) {
    for (const scope of STARNET_REEL_SCOPES) {
      const base = caps[scope]
      if (!(typeof base === 'number' && base > 0)) continue
      const cap = base + (overrides[scope] || 0)
      // Une exécution qui ferait dépasser le plafond est arrêtée avant de dépenser.
      if ((totals[scope] || 0) + c > cap) { blocked = scope; projecte = true; break }
    }
  }
  let motif = null
  let detail = null
  if (blocked) {
    const capEff = (caps[blocked] || 0) + (overrides[blocked] || 0)
    const usd = totals[blocked] || 0
    detail = { scope: blocked, usd, cap: capEff, cout: c, projecte }
    motif = `Exécution arrêtée : plafond StarNet « ${blocked} » atteint (${usd}/${capEff} ₳, exécution à ${c} ₳${projecte ? ', projetée au-dessus du plafond' : ''}).`
  }
  return {
    ok: !blocked, blocked: blocked || null, scope: blocked || null, motif, detail,
    warn: ev.warn || [], caps, overrides, totals, cout: c, eval: ev, regles, agent, bureau,
  }
}

async function villeStarBudgetVue(db) {
  await villeStarEnsure(db)
  const caps = await villeStarBudgetCaps(db)
  const overrides = await villeStarBudgetOverrides(db)
  const now = Date.now()
  const totaux = await villeStarBudgetTotaux(db, { now })
  const ev = villeStarBudgetEval(caps, totaux, overrides)
  const chars = await getPersonnages(db).catch(() => [])
  const agents = []
  for (const ch of chars) {
    if (!caps.agent) continue
    const usd = await villeStarBudgetTotaux(db, { agent: ch.id, now })
    const e = villeStarBudgetEval({ agent: caps.agent }, { agent: usd.agent }, { agent: overrides.agent })
    agents.push({
      agent: ch.id, name: ch.name || ch.id, usd: usd.agent,
      cap: (caps.agent || 0) + (overrides.agent || 0), frac: e.scopes.agent?.frac ?? 0,
      warn: e.warn.includes('agent'), blocked: e.blocked === 'agent',
    })
  }
  return {
    ok: true, at: now, source: 'sidecar/budget.js (androoAGI/starnet ' + (villeStarRegistre().source.commit || '').slice(0, 7) + ')',
    ledger: 'ville_depenses', regles: await villeBudgetRegles(db).catch(() => null),
    caps, overrides, totals: { day: totaux.day, global: totaux.global }, eval: ev,
    blocked: ev.blocked, warn: ev.warn, agents,
  }
}

async function villeStarBudgetDefinir(db, data = {}) {
  await villeStarEnsure(db)
  await villeEdictRules(db).catch(() => ({}))
  const map = { run: 'starnetPlafondRun', agent: 'starnetPlafondAgent', day: 'starnetPlafondJour', global: 'starnetPlafondGlobal' }
  let modified = 0
  for (const [scope, cle] of Object.entries(map)) {
    if (data[scope] === undefined) continue
    const raw = data[scope] === null || data[scope] === '' ? 0 : Number(data[scope])
    if (!Number.isFinite(raw) || raw < 0) return { ok: false, status: 400, error: `Plafond invalide pour ${scope} : ${data[scope]}` }
    await sql(db, 'INSERT INTO ville_edict_regles(cle,valeur) VALUES(?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur', cle, String(raw)).run()
    modified++
  }
  return { ok: true, modified, ...(await villeStarBudgetVue(db)) }
}

async function villeStarBudgetReprendre(db, data = {}) {
  await villeStarEnsure(db)
  const scope = String(data.scope || '').trim()
  if (!STARNET_REEL_SCOPES.includes(scope)) return { ok: false, status: 400, error: 'Scope de budget inconnu : ' + (scope || '—') }
  const caps = await villeStarBudgetCaps(db)
  const base = caps[scope]
  if (!(typeof base === 'number' && base > 0)) return { ok: false, status: 409, error: `Aucun plafond StarNet actif pour « ${scope} » : rien à reprendre.` }
  const demandé = Number(data.montant)
  const inc = Number.isFinite(demandé) && demandé > 0 ? demandé : base
  const now = Date.now()
  const old = (await sql(db, 'SELECT montant FROM ville_starnet_budget_overrides WHERE scope=?', scope).first())?.montant || 0
  const next = Math.max(0, Number(old) || 0) + inc
  await sql(db, `INSERT INTO ville_starnet_budget_overrides(scope,montant,at) VALUES(?,?,?)
    ON CONFLICT(scope) DO UPDATE SET montant=excluded.montant, at=excluded.at`, scope, next, now).run()
  const vue = await villeStarBudgetVue(db)
  return { ok: true, scope, montant_ajoute: inc, override: next, nouveau_plafond: base + next, ...vue }
}

// ── Journal immuable des runs (sidecar/runstore.js) ──
function villeStarRunView(r) {
  if (!r) return null
  const parse = (v, f) => { try { return v ? JSON.parse(v) : f } catch { return f } }
  return {
    id: r.id, runId: r.run_id, run_id: r.run_id, agent: r.agent, agentId: r.agent, bureau: r.bureau,
    kind: r.kind || null, tool: r.tool || null, titre: r.titre || null,
    outcome: r.outcome, raison: r.raison, reason: r.raison,
    tours: r.tours == null ? null : Number(r.tours), tokens: r.tokens == null ? null : Number(r.tokens),
    cout: r.cout == null ? null : Number(r.cout), usd: r.cout == null ? null : Number(r.cout),
    ts: r.ts, startedAt: r.started_at ?? null, endedAt: r.ended_at ?? null,
    livrable_id: r.livrable_id || null, livrable_fichier: r.livrable_fichier || null,
    erreur: r.erreur || null, artefacts: parse(r.artefacts, []), meta: parse(r.meta, null),
    immuable: Number(r.immuable) !== 0,
  }
}

async function villeStarRunEnregistrer(db, entry = {}) {
  await villeStarEnsure(db)
  const runId = String(entry.runId || ('run-' + crypto.randomUUID())).slice(0, 120)
  const existing = await sql(db, 'SELECT * FROM ville_starnet_runs WHERE run_id=?', runId).first()
  // Append-only : une ligne de run terminé n'est jamais réécrite (sidecar/runstore.js).
  if (existing) return villeStarRunView(existing)
  const outcome = STARNET_REEL_RUN_REASONS.has(String(entry.outcome)) ? String(entry.outcome) : 'error'
  const raison = STARNET_REEL_RUN_REASONS.has(String(entry.raison || entry.reason)) ? String(entry.raison || entry.reason) : outcome
  const now = Date.now()
  const artefacts = (Array.isArray(entry.artefacts) ? entry.artefacts : []).slice(0, 50).map(a => ({
    kind: String(a?.kind || 'file').slice(0, 20), path: a?.path ? String(a.path).slice(0, 260) : undefined,
    ...(Number.isFinite(Number(a?.bytes)) ? { bytes: Math.max(0, Math.floor(Number(a.bytes))) } : {}),
  })).filter(a => a.path)
  const ts = Number.isFinite(entry.ts) ? entry.ts : now
  const ins = await sql(db, `INSERT INTO ville_starnet_runs(run_id,agent,bureau,kind,tool,titre,outcome,raison,tours,tokens,cout,ts,started_at,ended_at,livrable_id,livrable_fichier,erreur,artefacts,meta,immuable)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`,
    runId, entry.agent || entry.agentId || null, entry.bureau || null, entry.kind || null, entry.tool || null,
    entry.titre ? String(entry.titre).slice(0, 200) : null, outcome, raison,
    Number.isFinite(Number(entry.tours)) ? Number(entry.tours) : null,
    Number.isFinite(Number(entry.tokens)) ? Number(entry.tokens) : null,
    entry.cout == null || !Number.isFinite(Number(entry.cout)) ? null : Number(entry.cout),
    ts, entry.startedAt ?? entry.started_at ?? null, entry.endedAt ?? entry.ended_at ?? null,
    entry.livrableId || entry.livrable_id || null, entry.livrableFichier || entry.livrable_fichier || null,
    entry.erreur ? String(entry.erreur).slice(0, 500) : null,
    JSON.stringify(artefacts), entry.meta ? JSON.stringify(entry.meta).slice(0, 2000) : null).run()
  const row = await sql(db, 'SELECT * FROM ville_starnet_runs WHERE id=?', ins.meta.last_row_id).first()
  return villeStarRunView(row)
}

async function villeStarRunsVue(db, { agent = null, limit = 60 } = {}) {
  await villeStarEnsure(db)
  const lim = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(200, Math.floor(Number(limit))) : 60
  const rows = agent
    ? (await sql(db, 'SELECT * FROM ville_starnet_runs WHERE agent=? ORDER BY id DESC LIMIT ?', String(agent), lim).all()).results || []
    : (await sql(db, 'SELECT * FROM ville_starnet_runs ORDER BY id DESC LIMIT ?', lim).all()).results || []
  const runs = rows.map(villeStarRunView)
  return { ok: true, at: Date.now(), total: runs.length, agent: agent || null, runs }
}

// ── Livrables réels (sidecar/deliverable-store.js) : métadonnées liées au fichier OUTBOX ──
function villeStarLivrableView(r, extra = {}) {
  if (!r) return null
  let fichiers = []
  try { fichiers = r.fichiers ? JSON.parse(r.fichiers) : [] } catch { fichiers = [] }
  if (!Array.isArray(fichiers)) fichiers = []
  return {
    id: r.id, livrable_id: r.livrable_id, run_id: r.run_id || null, agent: r.agent || null, bureau: r.bureau || null,
    titre: r.titre || null, resume: r.resume || null, source: r.source || 'run', statut: r.statut || 'kept',
    statut_valide: STARNET_REEL_LIVRABLE_STATUTS.has(r.statut), kind: r.kind || 'files', fichiers,
    outbox_id: r.outbox_id ?? null, kept_in: r.kept_in || null, cree_at: r.cree_at, maj: r.maj,
    ouvrir_url: r.outbox_id ? '/api/ville/outbox/fichier?id=' + r.outbox_id : null,
    download_url: r.outbox_id ? '/api/ville/outbox/fichier?id=' + r.outbox_id + '&download=1' : null,
    ...extra,
  }
}

async function villeStarLivrableEnregistrer(db, data = {}) {
  await villeStarEnsure(db)
  const id = String(data.livrableId || data.livrable_id || ('liv-' + crypto.randomUUID())).slice(0, 120)
  const statut = STARNET_REEL_LIVRABLE_STATUTS.has(String(data.statut)) ? String(data.statut) : 'kept'
  const fichiers = (Array.isArray(data.fichiers) ? data.fichiers : []).slice(0, 50).map(f => ({
    path: String(f?.path || '').slice(0, 300),
    ...(Number.isFinite(Number(f?.bytes)) ? { bytes: Math.max(0, Math.floor(Number(f.bytes))) } : {}),
    ...(f?.sha256 || f?.empreinte ? { sha256: String(f.sha256 || f.empreinte).slice(0, 128) } : {}),
    ...(f?.outbox_id != null ? { outbox_id: f.outbox_id } : {}),
    ...(f?.nom ? { nom: String(f.nom).slice(0, 160) } : {}),
  })).filter(f => f.path)
  const now = Date.now()
  const row = await sql(db, 'SELECT * FROM ville_starnet_livrables WHERE livrable_id=?', id).first()
  if (row) {
    await sql(db, `UPDATE ville_starnet_livrables SET run_id=?,agent=?,bureau=?,titre=?,resume=?,source=?,statut=?,kind=?,
      fichiers=?,outbox_id=?,kept_in=?,maj=? WHERE id=?`,
      data.runId || data.run_id || row.run_id || null, data.agent || row.agent || null, data.bureau || row.bureau || null,
      data.titre ? String(data.titre).slice(0, 250) : row.titre, data.resume ? String(data.resume).slice(0, 1200) : row.resume,
      data.source || row.source || 'run', statut, data.kind || row.kind || 'files', JSON.stringify(fichiers),
      data.outboxId ?? data.outbox_id ?? row.outbox_id ?? null, data.keptIn || data.kept_in || row.kept_in || null, now, row.id).run()
    const updated = await sql(db, 'SELECT * FROM ville_starnet_livrables WHERE id=?', row.id).first()
    return villeStarLivrableView(updated, { remplace: true })
  }
  const ins = await sql(db, `INSERT INTO ville_starnet_livrables(livrable_id,run_id,agent,bureau,titre,resume,source,statut,kind,fichiers,outbox_id,kept_in,cree_at,maj)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, data.runId || data.run_id || null, data.agent || null, data.bureau || null,
    data.titre ? String(data.titre).slice(0, 250) : null, data.resume ? String(data.resume).slice(0, 1200) : null,
    data.source || 'run', statut, data.kind || 'files', JSON.stringify(fichiers),
    data.outboxId ?? data.outbox_id ?? null, data.keptIn || data.kept_in || null, now, now).run()
  const created = await sql(db, 'SELECT * FROM ville_starnet_livrables WHERE id=?', ins.meta.last_row_id).first()
  return villeStarLivrableView(created)
}

async function villeStarLivrablesVue(db, { limit = 60 } = {}) {
  await villeStarEnsure(db)
  const lim = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(200, Math.floor(Number(limit))) : 60
  const rows = (await sql(db, 'SELECT * FROM ville_starnet_livrables ORDER BY id DESC LIMIT ?', lim).all()).results || []
  const livrables = []
  for (const r of rows) {
    let existe = null
    if (r.outbox_id != null && typeof villeOutboxFile === 'function') {
      try { existe = (await villeOutboxFile(db, r.outbox_id)).ok === true } catch { existe = false }
    }
    livrables.push(villeStarLivrableView(r, { existe }))
  }
  return { ok: true, at: Date.now(), total: livrables.length, source: 'sidecar/deliverable-store.js (androoAGI/starnet)', livrables }
}

async function villeStarLivrableStatut(db, data = {}) {
  await villeStarEnsure(db)
  const statut = String(data.statut || '').trim()
  if (!STARNET_REEL_LIVRABLE_STATUTS.has(statut)) return { ok: false, status: 400, error: 'Statut de livrable inconnu : ' + (statut || '—') }
  const id = data.id ?? data.livrable_id
  if (id == null || id === '') return { ok: false, status: 400, error: 'Identifiant de livrable manquant.' }
  const row = /^\d+$/.test(String(id))
    ? await sql(db, 'SELECT * FROM ville_starnet_livrables WHERE id=?', Number(id)).first()
    : await sql(db, 'SELECT * FROM ville_starnet_livrables WHERE livrable_id=?', String(id)).first()
  if (!row) return { ok: false, status: 404, error: 'Livrable inconnu : ' + id }
  // Le fichier OUTBOX n'est jamais supprimé : seul le statut de la bibliothèque change.
  await sql(db, 'UPDATE ville_starnet_livrables SET statut=?, maj=? WHERE id=?', statut, Date.now(), row.id).run()
  const updated = await sql(db, 'SELECT * FROM ville_starnet_livrables WHERE id=?', row.id).first()
  return { ok: true, livrable: villeStarLivrableView(updated) }
}

async function villeStarStationVue(db, env = null) {
  await villeStarEnsure(db)
  await villeDroitsEnsure(db)
  const reg = villeStarRegistre()
  const droits = await villeDroitsView(db, env)
  const desactivees = [...(await villeStarCapsDesactivees(db))]
  const pieces = droits.pieces.map(p => ({
    ...p, objets: p.objets.map(o => ({ ...o, grants: villeStarGrantsType(o.type, o.outil, reg) })),
  }))
  const agents = []
  for (const a of droits.agents) {
    const resolved = await villeStarResoudreAgent(db, a.id)
    agents.push({ ...a, star: resolved })
  }
  let couloirs = null
  try {
    if (typeof villeCouloirsEnsure === 'function' && typeof villeCouloirsVue === 'function') {
      await villeCouloirsEnsure(db)
      couloirs = await villeCouloirsVue(db)
    }
  } catch {}
  return {
    ok: true, at: Date.now(), source: reg.source, regles: reg.regles,
    familles: (await villeStarToolsetsVue(db)).familles, desactivees,
    pieces, agents, couloirs,
  }
}

// Exécution StarNet réelle : la pièce (poste + objets actifs + familles) et le budget
// gouvernent l'appel au connecteur réel, puis le fichier part dans l'OUTBOX.
async function villeStarExecuter(db, env, data = {}) {
  await villeStarEnsure(db)
  await villeDroitsEnsure(db)
  const agentId = String(data.agent || data.personnage || '').trim()
  const outil = String(data.outil || data.connector || '').trim()
  if (!agentId || !outil) return { ok: false, status: 400, error: 'Agent et outil requis.' }
  const ch = await getPersonnage(db, agentId)
  if (!ch) return { ok: false, status: 404, error: 'Personnage inconnu : ' + agentId }
  const resolved = await villeStarResoudreAgent(db, agentId)
  if (!resolved.room || !resolved.hasCompute) {
    const motif = `${ch.name || agentId} n'a pas de poste (capacité compute) : aucune exécution StarNet autorisée.`
    await villeDroitsJournaliser(db, { action: 'refus', agent: agentId, outil, motif, par: data.par || agentId, contexte: 'starnet' }).catch(() => {})
    return { ok: false, status: 403, error: motif, resolu: resolved }
  }
  if (!resolved.tools.includes(outil)) {
    const capId = await villeStarFamilleOutil(db, outil)
    const desactivees = await villeStarCapsDesactivees(db)
    const motif = capId && desactivees.has(capId)
      ? `Droit « ${outil} » refusé à ${ch.name || agentId} : famille de capacités StarNet « ${capId} » désactivée.`
      : `Droit « ${outil} » refusé à ${ch.name || agentId} : la pièce ne possède aucun objet actif qui accorde cet outil.`
    await villeDroitsJournaliser(db, { action: 'refus', piece: resolved.room || null, agent: agentId, outil, motif, par: data.par || agentId, contexte: 'starnet' }).catch(() => {})
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: agentId, kind: data.kind || 'starnet', tool: outil,
      input: { query: data.query || '', mission: data.mission || '' }, output: motif, ok: false,
      at: Date.now(), ms: 0, bureau: ch.office || null, facturer: false, budget_bloque: false, cout: null, detail: 'droit refusé',
    }).catch(() => null)
    return { ok: false, status: 403, error: motif, execution_id: ex?.id ?? null, resolu: resolved }
  }
  const grant = resolved.grants.find(g => g.tool === outil) || null
  if (grant?.requiresConsent) {
    const motif = `Approbation requise avant l'outil « ${outil} » (capacité StarNet avec consentement).`
    await villeDroitsJournaliser(db, { action: 'approbation_requise', piece: resolved.room || null, agent: agentId, outil, motif, par: data.par || agentId, contexte: 'starnet' }).catch(() => {})
    return { ok: false, status: 403, error: motif, approbation_requise: true, capacite: grant, resolu: resolved }
  }
  return await runVilleMission(db, env, {
    personnage: agentId, connector: outil, query: data.query || '', mission: data.mission || data.titre || '', kind: data.kind || 'starnet',
  })
}

async function villeStarReelGet(db, pathname, env = null) {
  if (!pathname.startsWith('/starnet')) return null
  await villeStarEnsure(db)
  if (pathname === '/starnet/registre') {
    const reg = villeStarRegistre()
    return { ok: true, at: Date.now(), ...reg }
  }
  if (pathname === '/starnet/station') return await villeStarStationVue(db, env)
  if (pathname === '/starnet/toolsets') return await villeStarToolsetsVue(db)
  if (pathname === '/starnet/budget') return await villeStarBudgetVue(db)
  if (pathname === '/starnet/runs') return await villeStarRunsVue(db)
  if (pathname === '/starnet/livrables') return await villeStarLivrablesVue(db)
  return null
}

async function villeStarReelPost(db, env, pathname, body = {}) {
  if (!pathname.startsWith('/starnet')) return null
  await villeStarEnsure(db)
  if (pathname === '/starnet/toolsets') {
    const r = await villeStarToolsetBasculer(db, body)
    return villeStarJson(r, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/starnet/budget/plafonds') {
    const r = await villeStarBudgetDefinir(db, body)
    return villeStarJson(r, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/starnet/budget/reprendre') {
    const r = await villeStarBudgetReprendre(db, body)
    return villeStarJson(r, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/starnet/livrables/statut') {
    const r = await villeStarLivrableStatut(db, body)
    return villeStarJson(r, r.ok ? 200 : (r.status || 400))
  }
  if (pathname === '/starnet/executer') {
    const r = await villeStarExecuter(db, env, body)
    if (r instanceof Response) return r
    return villeStarJson(r, r.ok ? 200 : (r.status || 400))
  }
  return null
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeStarReelTestHooks = {
    villeStarRegistre, villeStarRegistreObjets, villeStarGrantsType, villeStarResoudre, villeStarAttenuer,
    villeStarPeutUtiliser, villeStarBudgetEval, villeStarBudgetCaps, villeStarBudgetVerifier, villeStarBudgetVue,
    villeStarRunEnregistrer, villeStarRunsVue, villeStarLivrableEnregistrer, villeStarLivrablesVue,
    villeStarStationVue, villeStarResoudreAgent, villeStarExecuter,
  }
}
