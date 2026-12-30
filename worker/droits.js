// Idle City · droits réels par pièce, objets posés et postes des agents.
// Une pièce = une salle réelle (bâtiment + salle). Ses capacités sont déduites des
// seuls objets actifs posés dans la pièce : aucun décor ne donne de droit, aucune
// table écrite en dur ne remplace les données de la base.

function villeDroitsSlug(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'piece'
}
function villeDroitsPieceId(building, room) {
  return villeDroitsSlug(building || 'bâtiment') + '--' + villeDroitsSlug(room || 'salle')
}
function villeDroitsPieceLabel(building, room) {
  return [building, room].filter(Boolean).join(' · ') || 'Pièce sans nom'
}
function villeDroitsCatalog() {
  try { return JSON.parse(files['/data/ville/equipements.json']).objets || [] } catch { return [] }
}
function villeDroitsEffectiveLocation(ch, org) {
  const hrOffice = ch?.hr?.office && org?.bureaux?.some(b => b.id === ch.hr.office) ? ch.hr.office : null
  const b = org?.bureaux?.find(x => x.id === (hrOffice || ch?.office))
  return { building: (hrOffice ? b?.building : ch?.building) || b?.building || 'Ville', room: (hrOffice ? b?.room : ch?.room) || b?.room || 'Bureau' }
}
function villeDroitsOutilLabel(outil, catalog) {
  const type = (catalog || []).find(x => x.outil === outil)
  return type?.label || outil
}

async function villeDroitsAssurerPiece(db, building, room) {
  if (!building || !room) return null
  const id = villeDroitsPieceId(building, room)
  const now = Date.now()
  await sql(db, 'INSERT OR IGNORE INTO ville_pieces(id,label,building,room,created,updated) VALUES(?,?,?,?,?,?)',
    id, villeDroitsPieceLabel(building, room), building, room, now, now).run()
  return id
}

async function villeDroitsJournaliser(db, entry = {}) {
  const at = Number.isFinite(entry.at) ? entry.at : Date.now()
  const ins = await sql(db, 'INSERT INTO ville_droits_journal(at,action,piece,agent,outil,objet,motif,par,contexte) VALUES(?,?,?,?,?,?,?,?,?)',
    at, String(entry.action || 'refus'), entry.piece || null, entry.agent || null, entry.outil || null, entry.objet || null,
    String(entry.motif || '—').slice(0, 800), entry.par || null, entry.contexte || null).run()
  return { id: ins.meta.last_row_id, at, action: entry.action || 'refus', piece: entry.piece || null, agent: entry.agent || null, outil: entry.outil || null, objet: entry.objet || null, motif: String(entry.motif || '—'), par: entry.par || null, contexte: entry.contexte || null }
}

async function villeDroitsPieceCapacites(db, pieceId) {
  const catalog = villeDroitsCatalog()
  const rows = (await sql(db, `SELECT o.id,o.piece,o.type,o.actif,o.at,o.par,o.motif,o.retire_at,
      t.label,t.outil,t.icone,t.description,t.fournisseur,t.version,t.touches
    FROM ville_objets o LEFT JOIN ville_objets_types t ON t.type=o.type
    WHERE o.piece=? AND o.actif=1 ORDER BY o.id`, pieceId).all()).results || []
  // StarNet réel : chaque type d'objet porte des grants (capId, outil, portée, consentement,
  // réseau). Une famille désactivée dans l'outilset retire ses grants de la pièce.
  const desactivees = typeof villeStarCapsDesactivees === 'function' ? await villeStarCapsDesactivees(db) : new Set()
  const objets = rows.map(r => {
    const bruts = typeof villeStarGrantsType === 'function'
      ? villeStarGrantsType(r.type, r.outil, null)
      : (r.outil ? [{ capId: 'outil', tool: r.outil, scope: 'execute', requiresConsent: false, network: false }] : [])
    const grants = (bruts || []).filter(g => g && g.tool && (g.capId === 'compute' || !desactivees.has(g.capId)))
    return {
      id: r.id, piece: r.piece, type: r.type, label: r.label || r.type, outil: r.outil || null,
      outils: grants.filter(g => g.capId !== 'compute').map(g => g.tool), grants,
      outil_label: r.outil ? villeDroitsOutilLabel(r.outil, catalog) : null, icone: r.icone || null, description: r.description || null,
      fournisseur: r.fournisseur || null, version: r.version || null, touches: r.touches || null,
      at: r.at, par: r.par || null, motif: r.motif || null,
    }
  })
  const byOutil = new Map()
  for (const o of objets) {
    for (const outil of (o.outils || [])) {
      if (!outil) continue
      const cur = byOutil.get(outil) || { outil, label: villeDroitsOutilLabel(outil, catalog), icone: o.icone || null, objets: [] }
      cur.objets.push({ id: o.id, type: o.type, label: o.label })
      byOutil.set(outil, cur)
    }
  }
  return { objets, outils: [...byOutil.keys()], capacites: [...byOutil.values()], familles_desactivees: [...desactivees] }
}

async function villeDroitsPostesRows(db) {
  return (await sql(db, 'SELECT * FROM ville_postes ORDER BY piece,id').all()).results || []
}

// Crée le poste d'un nouvel agent dans sa pièce réelle (un seul poste par agent).
async function villeDroitsCreerPostePourAgent(db, agentId, { building, room, par = 'libu_hr', poste = null } = {}) {
  const ch = await getPersonnage(db, agentId)
  if (!ch) return null
  const org = villeOrg()
  const loc = building && room ? { building, room } : villeDroitsEffectiveLocation(ch, org)
  const piece = await villeDroitsAssurerPiece(db, loc.building, loc.room)
  if (!piece) return null
  const now = Date.now()
  const existing = await sql(db, 'SELECT * FROM ville_postes WHERE agent=?', agentId).first()
  if (existing) return { agent: agentId, piece: existing.piece, poste: existing.poste, depuis: existing.depuis }
  const label = poste || `Poste de ${ch.name || agentId}`
  await sql(db, 'INSERT OR IGNORE INTO ville_postes(agent,piece,poste,depuis,par,maj) VALUES(?,?,?,?,?,?)',
    agentId, piece, label, now, par, now).run()
  await villeDroitsJournaliser(db, { at: now, action: 'poste_pose', piece, agent: agentId, motif: `Poste créé pour ${ch.name || agentId} dans ${villeDroitsPieceLabel(loc.building, loc.room)}.`, par })
  return { agent: agentId, piece, poste: label, depuis: now }
}

// Mutation RH ou changement de local : le poste existant suit l'agent, un poste retiré n'est pas recréé.
async function villeDroitsMovePosteSiExiste(db, agentId, building, room, office) {
  try {
    const poste = await sql(db, 'SELECT * FROM ville_postes WHERE agent=?', agentId).first()
    if (!poste) return null
    const org = villeOrg()
    const b = org.bureaux.find(x => x.id === office)
    const loc = building && room ? { building, room } : { building: b?.building, room: b?.room }
    if (!loc.building || !loc.room) return null
    const piece = await villeDroitsAssurerPiece(db, loc.building, loc.room)
    if (!piece || piece === poste.piece) return poste
    const now = Date.now()
    await sql(db, 'UPDATE ville_postes SET piece=?,maj=?,par=? WHERE agent=?', piece, now, 'mutation', agentId).run()
    await villeDroitsJournaliser(db, { at: now, action: 'poste_deplace', piece, agent: agentId, motif: `Poste déplacé de ${poste.piece} vers ${piece} après changement de bureau.`, par: 'rh' })
    return { ...poste, piece }
  } catch { return null }
}

async function villeDroitsEnsure(db) {
  const catalog = villeDroitsCatalog()
  const now = Date.now()
  if (!(await getPersonnages(db)).length) await ensureVille(db).catch(() => {})
  for (const o of catalog) {
    await sql(db, `INSERT INTO ville_objets_types(type,label,outil,icone,description,fournisseur,version,touches,maj) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(type) DO UPDATE SET label=excluded.label,outil=excluded.outil,icone=excluded.icone,description=excluded.description,
        fournisseur=excluded.fournisseur,version=excluded.version,touches=excluded.touches,maj=excluded.maj`,
      o.type, o.label || o.type, o.outil || '', o.icone || null, o.description || null,
      o.fournisseur || null, o.version || null, o.touches || null, now).run()
  }
  const org = villeOrg()
  const chars = await getPersonnages(db)
  const pieceCache = new Map()
  for (const b of org.bureaux) {
    const id = await villeDroitsAssurerPiece(db, b.building, b.room)
    if (id) pieceCache.set(id, true)
  }
  for (const ch of chars) {
    const loc = villeDroitsEffectiveLocation(ch, org)
    const id = await villeDroitsAssurerPiece(db, loc.building, loc.room)
    if (id) pieceCache.set(id, true)
  }
  const seededPostes = await sql(db, "SELECT valeur FROM ville_droits_etat WHERE cle='postes_initialises'").first()
  if (!seededPostes) {
    for (const ch of chars) {
      const loc = villeDroitsEffectiveLocation(ch, org)
      const piece = villeDroitsPieceId(loc.building, loc.room)
      const existing = await sql(db, 'SELECT 1 FROM ville_postes WHERE agent=?', ch.id).first()
      if (existing) continue
      await sql(db, 'INSERT OR IGNORE INTO ville_postes(agent,piece,poste,depuis,par,maj) VALUES(?,?,?,?,?,?)',
        ch.id, piece, `Poste de ${ch.name || ch.id}`, now, 'organisation', now).run()
    }
    await sql(db, 'INSERT OR REPLACE INTO ville_droits_etat(cle,valeur,maj) VALUES(?,?,?)', 'postes_initialises', JSON.stringify({ at: now, agents: chars.length }), now).run()
  }
  // Équipement initial d'une pièce : les objets réels correspondant aux outils et
  // connecteurs réels de l'équipe qui y travaille. Une seule fois par pièce.
  const postes = await villeDroitsPostesRows(db)
  const postsByAgent = new Map(postes.map(p => [p.agent, p]))
  const charById = new Map(chars.map(c => [c.id, c]))
  const typeByOutil = new Map(catalog.map(o => [o.outil, o.type]))
  const pieces = (await sql(db, 'SELECT * FROM ville_pieces ORDER BY id').all()).results || []
  let equipementNeuf = false
  for (const piece of pieces) {
    const key = 'equipement_initial:' + piece.id
    const seeded = await sql(db, 'SELECT valeur FROM ville_droits_etat WHERE cle=?', key).first()
    if (seeded) continue
    const outils = new Set()
    for (const poste of postes) {
      if (poste.piece !== piece.id) continue
      const ch = charById.get(poste.agent)
      if (!ch) continue
      for (const t of ch.tools || []) outils.add(String(t))
      for (const c of ch.connectors || []) outils.add(String(c))
    }
    for (const outil of outils) {
      const type = typeByOutil.get(outil)
      if (!type) continue
      const exists = await sql(db, 'SELECT 1 FROM ville_objets WHERE piece=? AND type=? AND actif=1', piece.id, type).first()
      if (exists) continue
      await sql(db, 'INSERT INTO ville_objets(piece,type,actif,at,par,motif,maj) VALUES(?,?,?,?,?,?,?)',
        piece.id, type, 1, now, 'systeme', `Équipement initial déduit des outils réels de l'équipe (${outil}).`, now).run()
    }
    await sql(db, 'INSERT OR REPLACE INTO ville_droits_etat(cle,valeur,maj) VALUES(?,?,?)', key, JSON.stringify({ at: now, outils: [...outils] }), now).run()
    equipementNeuf = true
  }
  if (equipementNeuf && typeof villeConnexionSyncOutil === 'function') {
    for (const outil of new Set(catalog.map(o => o.outil).filter(Boolean))) await villeConnexionSyncOutil(db, outil)
  }
}

async function villeDroitsPiecePourAgent(db, agentId, { sansBudget = false } = {}) {
  const ch = await getPersonnage(db, agentId)
  if (!ch) return { ok: false, motif: `Agent inconnu : ${agentId}.`, agent: null, poste: null, piece: null, outils: [] }
  const poste = await sql(db, 'SELECT * FROM ville_postes WHERE agent=?', agentId).first()
  if (!poste) return { ok: false, motif: `${ch.name || agentId} n'a pas de poste : aucune exécution autorisée.`, agent: ch, poste: null, piece: null, outils: [] }
  const piece = await sql(db, 'SELECT * FROM ville_pieces WHERE id=?', poste.piece).first()
  if (!piece) return { ok: false, motif: `Pièce introuvable pour le poste de ${ch.name || agentId}.`, agent: ch, poste, piece: null, outils: [] }
  const cap = await villeDroitsPieceCapacites(db, piece.id)
  // Le budget est un compteur de dépense : il n'arrête plus aucune exécution.
  const budget = await villeBudgetControle(db, { agent: agentId, bureau: ch.office || null })
  return { ok: true, agent: ch, poste, piece, outils: cap.outils, objets: cap.objets, capacites: cap.capacites, budget }
}

async function villeDroitsVerifierPoste(db, agentId, { contexte = 'exécution', journaliser = true, par = null, sansBudget = false } = {}) {
  await villeDroitsEnsure(db)
  const state = await villeDroitsPiecePourAgent(db, agentId, { sansBudget })
  if (state.ok) return state
  if (journaliser) await villeDroitsJournaliser(db, { action: 'refus', piece: state.piece?.id || null, agent: agentId, outil: null, motif: `${state.motif} (${contexte})`, par, contexte })
  return state
}

async function villeDroitsVerifier(db, agentId, outil, { contexte = 'exécution', journaliser = true, par = null, sansBudget = false } = {}) {
  const state = await villeDroitsVerifierPoste(db, agentId, { contexte, journaliser: false, par, sansBudget })
  if (!state.ok) {
    const motif = `${state.motif} (${contexte})`
    if (journaliser) await villeDroitsJournaliser(db, { action: 'refus', piece: state.piece?.id || null, agent: agentId, outil: outil || null, motif, par, contexte })
    return { ...state, ok: false, motif }
  }
  const wanted = String(outil || '')
  if (!state.outils.includes(wanted)) {
    let motif = `Droit « ${wanted} » refusé à ${state.agent?.name || agentId} : la pièce « ${state.piece.label} » ne possède aucun objet actif qui accorde cet outil (${contexte}).`
    if (typeof villeStarFamilleOutil === 'function' && typeof villeStarCapsDesactivees === 'function') {
      const capId = await villeStarFamilleOutil(db, wanted)
      if (capId && (await villeStarCapsDesactivees(db)).has(capId)) {
        motif = `Droit « ${wanted} » refusé à ${state.agent?.name || agentId} : la famille de capacités StarNet « ${capId} » est désactivée (${contexte}).`
      }
    }
    if (journaliser) await villeDroitsJournaliser(db, { action: 'refus', piece: state.piece.id, agent: agentId, outil: wanted, motif, par, contexte })
    return { ...state, ok: false, motif }
  }
  return state
}

async function villeDroitsPoserObjet(db, { piece, type, par = 'proprietaire', motif = null } = {}) {
  await villeDroitsEnsure(db)
  const pieceRow = await sql(db, 'SELECT * FROM ville_pieces WHERE id=?', String(piece || '')).first()
  if (!pieceRow) return { ok: false, status: 404, error: 'Pièce inconnue : ' + (piece || '—') }
  const typeRow = await sql(db, 'SELECT * FROM ville_objets_types WHERE type=?', String(type || '')).first()
  if (!typeRow) return { ok: false, status: 404, error: 'Type d’objet inconnu : ' + (type || '—') }
  const now = Date.now()
  const m = motif || `Objet ${typeRow.label} posé dans ${pieceRow.label} : il accorde l'outil « ${typeRow.outil} ».`
  const ins = await sql(db, 'INSERT INTO ville_objets(piece,type,actif,at,par,motif,maj) VALUES(?,?,?,?,?,?,?)',
    pieceRow.id, typeRow.type, 1, now, par, m, now).run()
  const objet = { id: ins.meta.last_row_id, piece: pieceRow.id, type: typeRow.type, label: typeRow.label, outil: typeRow.outil, at: now, par, motif: m }
  await villeDroitsJournaliser(db, { at: now, action: 'poser', piece: pieceRow.id, agent: null, outil: typeRow.outil, objet: typeRow.type, motif: m, par })
  if (typeRow.outil && typeof villeConnexionSyncOutil === 'function') await villeConnexionSyncOutil(db, typeRow.outil)
  const cap = await villeDroitsPieceCapacites(db, pieceRow.id)
  return { ok: true, objet, piece: { id: pieceRow.id, label: pieceRow.label }, outils: cap.outils, capacites: cap.capacites }
}

async function villeDroitsRetirerObjet(db, { id = null, piece = null, type = null, par = 'proprietaire', motif = null } = {}) {
  await villeDroitsEnsure(db)
  let row = null
  if (id != null) row = await sql(db, "SELECT * FROM ville_objets WHERE id=? AND actif=1", Number(id)).first()
  else if (piece && type) row = await sql(db, "SELECT * FROM ville_objets WHERE piece=? AND type=? AND actif=1 ORDER BY id DESC LIMIT 1", String(piece), String(type)).first()
  if (!row) return { ok: false, status: 404, error: 'Objet actif introuvable.' }
  const typeRow = await sql(db, 'SELECT * FROM ville_objets_types WHERE type=?', row.type).first()
  const pieceRow = await sql(db, 'SELECT * FROM ville_pieces WHERE id=?', row.piece).first()
  const now = Date.now()
  await sql(db, 'UPDATE ville_objets SET actif=0,retire_at=?,maj=?,par=? WHERE id=?', now, now, par, row.id).run()
  const m = motif || `Objet ${typeRow?.label || row.type} retiré de ${pieceRow?.label || row.piece} : l'outil « ${typeRow?.outil || '—'} » n'est plus accordé.`
  await villeDroitsJournaliser(db, { at: now, action: 'retirer', piece: row.piece, agent: null, outil: typeRow?.outil || null, objet: row.type, motif: m, par })
  if (typeRow?.outil && typeof villeConnexionSyncOutil === 'function') await villeConnexionSyncOutil(db, typeRow.outil)
  const cap = await villeDroitsPieceCapacites(db, row.piece)
  return { ok: true, objet: { id: row.id, piece: row.piece, type: row.type, outil: typeRow?.outil || null }, piece: { id: row.piece, label: pieceRow?.label || row.piece }, outils: cap.outils, capacites: cap.capacites }
}

async function villeDroitsPoste(db, { action = 'retirer', agent = '', piece = '', par = 'proprietaire' } = {}) {
  await villeDroitsEnsure(db)
  const ch = await getPersonnage(db, agent)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + agent }
  const now = Date.now()
  if (action === 'retirer') {
    const old = await sql(db, 'SELECT * FROM ville_postes WHERE agent=?', agent).first()
    if (!old) return { ok: true, agent: { id: agent, name: ch.name }, poste: null, message: `${ch.name} n'a déjà aucun poste.` }
    await sql(db, 'DELETE FROM ville_postes WHERE agent=?', agent).run()
    const motif = `Poste retiré à ${ch.name} (${old.piece}) : l'agent n'exécute plus aucune tâche tant qu'il n'a pas de poste.`
    await villeDroitsJournaliser(db, { at: now, action: 'poste_retire', piece: old.piece, agent, motif, par })
    return { ok: true, agent: { id: agent, name: ch.name }, poste: null, message: motif }
  }
  if (!['poser', 'affecter', 'deplacer'].includes(action)) return { ok: false, status: 400, error: 'Action de poste inconnue : ' + action }
  const pieceRow = await sql(db, 'SELECT * FROM ville_pieces WHERE id=?', String(piece || '')).first()
  if (!pieceRow) return { ok: false, status: 404, error: 'Pièce inconnue : ' + (piece || '—') }
  const label = `Poste de ${ch.name || agent}`
  await sql(db, `INSERT INTO ville_postes(agent,piece,poste,depuis,par,maj) VALUES(?,?,?,?,?,?)
    ON CONFLICT(agent) DO UPDATE SET piece=excluded.piece,poste=excluded.poste,par=excluded.par,maj=excluded.maj`,
    agent, pieceRow.id, label, now, par, now).run()
  const motif = `Poste de ${ch.name} affecté à ${pieceRow.label} : un seul poste par agent, la pièce peut être partagée.`
  await villeDroitsJournaliser(db, { at: now, action: 'poste_pose', piece: pieceRow.id, agent, motif, par })
  const cap = await villeDroitsPieceCapacites(db, pieceRow.id)
  return { ok: true, agent: { id: agent, name: ch.name }, poste: { agent, piece: pieceRow.id, label, depuis: now }, outils: cap.outils, message: motif }
}

function villeDroitsJournalView(row, chars) {
  const ch = row.agent ? chars?.get(row.agent) : null
  return {
    id: row.id, at: row.at, action: row.action, piece: row.piece || null, agent: row.agent || null,
    agent_nom: ch?.name || row.agent || null, outil: row.outil || null, objet: row.objet || null,
    motif: row.motif || '—', par: row.par || null,
    par_nom: row.par && row.par !== 'proprietaire' && row.par !== 'systeme' ? (chars?.get(row.par)?.name || row.par) : row.par || null,
    contexte: row.contexte || null,
  }
}

async function villeDroitsView(db, env = null) {
  await villeDroitsEnsure(db)
  const org = villeOrg()
  const chars = await getPersonnages(db)
  const charById = new Map(chars.map(c => [c.id, c]))
  const postes = await villeDroitsPostesRows(db)
  const piecesRows = (await sql(db, 'SELECT * FROM ville_pieces ORDER BY building,room,id').all()).results || []
  const pieceLabel = new Map(piecesRows.map(p => [p.id, p.label]))
  const postesByPiece = new Map()
  for (const p of postes) {
    if (!postesByPiece.has(p.piece)) postesByPiece.set(p.piece, [])
    postesByPiece.get(p.piece).push(p)
  }
  const bureauMap = new Map(org.bureaux.map(b => [b.id, b]))
  const pieceHasBureau = (piece, ch) => {
    if (ch) return ch.office || null
    return null
  }
  const pieces = []
  const activeObjectCount = { n: 0 }
  for (const row of piecesRows) {
    const cap = await villeDroitsPieceCapacites(db, row.id)
    activeObjectCount.n += cap.objets.length
    const pp = postesByPiece.get(row.id) || []
    const postesOut = pp.map(p => {
      const ch = charById.get(p.agent)
      const office = ch?.office || null
      return {
        agent: p.agent, agent_nom: ch?.name || p.agent, role: ch?.role || '', office,
        bureau_label: bureauMap.get(office)?.label || office || null,
        poste: p.poste || null, depuis: p.depuis || null, par: p.par || null,
      }
    })
    const bureauIds = new Set()
    for (const b of org.bureaux) if (villeDroitsPieceId(b.building, b.room) === row.id) bureauIds.add(b.id)
    for (const p of postesOut) if (p.office) bureauIds.add(p.office)
    pieces.push({
      id: row.id, label: row.label, building: row.building, room: row.room,
      bureaux: [...bureauIds].map(id => ({ id, label: bureauMap.get(id)?.label || id })),
      objets: cap.objets, outils: cap.outils, capacites: cap.capacites,
      postes: postesOut, agents: postesOut,
    })
  }
  const posteByAgent = new Map(postes.map(p => [p.agent, p]))
  const agents = chars.map(ch => {
    const poste = posteByAgent.get(ch.id) || null
    const piece = poste ? piecesRows.find(p => p.id === poste.piece) : null
    const cap = piece ? (pieces.find(p => p.id === piece.id) || { outils: [] }) : { outils: [] }
    const office = ch.office || null
    return {
      id: ch.id, name: ch.name || ch.id, role: ch.role || '', office,
      bureau_label: bureauMap.get(office)?.label || office || null,
      poste: poste ? { agent: ch.id, piece: poste.piece, piece_label: pieceLabel.get(poste.piece) || poste.piece, label: poste.poste || null, depuis: poste.depuis || null, par: poste.par || null } : null,
      piece: poste?.piece || null, piece_label: poste ? (pieceLabel.get(poste.piece) || poste.piece) : null,
      outils_piece: cap.outils || [], droits: poste ? (cap.outils || []) : [],
      authorised: Boolean(poste),
    }
  })
  agents.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const sansPoste = agents.filter(a => !a.poste)
  const journalRows = (await sql(db, 'SELECT * FROM ville_droits_journal ORDER BY id DESC LIMIT 80').all()).results || []
  const journal = journalRows.map(r => villeDroitsJournalView(r, charById))
  const refus = journal.filter(x => x.action === 'refus').slice(0, 40)
  const types = (await sql(db, 'SELECT * FROM ville_objets_types ORDER BY outil,label').all()).results || []
  const budget = await villeBudgetVue(db).catch(() => null)
  const recrutementVue = await villeRecrutementVue(db).catch(() => ({ recrutements: [], counts: {}, total: 0 }))
  const call = async (fn, ...args) => typeof fn === 'function' ? fn(db, ...args).catch(() => null) : null
  const approbations = await call(villeApprobationVue)
  const briefs = await call(villeBriefVue)
  const connexions = await call(villeConnexionsVue)
  const capacites = await call(villeCapacitesVue)
  const profils = typeof villeProfilsExecution === 'function' ? await villeProfilsExecution(db, { skipEnsure: true }).catch(() => null) : null
  const travail = await call(villeTravailVue)
  const delegations = await call(villeDelegationsVue)
  const imports = await call(villeImportsVue)
  const coffre = await call(villeCoffreVue)
  const applications = typeof villeApplicationsVue === 'function' ? await villeApplicationsVue(db, { skipEnsure: true }).catch(() => null) : null
  const couloirs = await call(villeCouloirsVue)
  const quartNuit = await call(villeQuartNuitVue)
  const openclaw = typeof villeOpenClawVue === 'function' ? await villeOpenClawVue(db, env).catch(() => null) : null
  const github = typeof villeGitVue === 'function' ? await villeGitVue(db, env || {}).catch(() => null) : null
  const outils = types.filter(t => t.outil).map(t => ({
    type: t.type, label: t.label, outil: t.outil, fournisseur: t.fournisseur || null, version: t.version || null,
    touches: t.touches || null, provenance_complete: Boolean(t.fournisseur && t.version && t.touches),
  }))
  // Lignes de convoyage et préférences d'agent : preuves réelles déjà en base (tranche 4),
  // exposées telles quelles pour l'écran de preuve ; absentes = tableau vide, jamais inventées.
  let convoyages = []
  try {
    const rows = (await sql(db, 'SELECT * FROM ville_t4_convoyages ORDER BY id DESC LIMIT 12').all()).results || []
    convoyages = rows.map(r => {
      let essai = null, etapes = []
      try { essai = JSON.parse(r.essai || 'null') } catch {}
      try { etapes = JSON.parse(r.etapes || '[]') } catch {}
      return { id: r.id, code: r.code, label: r.label, essai, etapes: Array.isArray(etapes) ? etapes : [], at: r.at }
    })
  } catch {}
  let preferencesAgents = []
  try {
    const rows = (await sql(db, 'SELECT * FROM ville_t4_espaces ORDER BY id DESC LIMIT 24').all()).results || []
    preferencesAgents = rows.map(r => ({ id: r.id, agent: r.agent, consignes: r.consignes, ame: r.ame, fuseau: r.fuseau, heure_locale: r.heure_locale, at: r.at }))
  } catch {}
  return {
    ok: true, at: Date.now(), org,
    pieces, agents, sansPoste, types, journal, refus, outils,
    budget, recrutements: recrutementVue.recrutements, recrutementCounts: recrutementVue.counts, recrutementsTotal: recrutementVue.total,
    approbations, briefs, connexions, capacites, profils, travail, delegations, imports, coffre, applications, couloirs, quartNuit, openclaw, github,
    convoyages, preferencesAgents,
    counts: {
      pieces: pieces.length, objetsActifs: activeObjectCount.n, postes: postes.length, agents: chars.length,
      sansPoste: sansPoste.length, refus: refus.length,
    },
  }
}

async function villeDroitsEspaceBureau(db, bureauId) {
  const view = await villeDroitsView(db)
  const org = villeOrg()
  const b = org.bureaux.find(x => x.id === bureauId)
  const pieceIds = new Set()
  if (b) pieceIds.add(villeDroitsPieceId(b.building, b.room))
  for (const a of view.agents) if (a.office === bureauId && a.piece) pieceIds.add(a.piece)
  const pieces = view.pieces.filter(p => pieceIds.has(p.id))
  return {
    bureau: b ? { id: b.id, label: b.label, building: b.building, room: b.room } : { id: bureauId, label: bureauId },
    pieces, agents: view.agents.filter(a => a.office === bureauId),
    sansPoste: view.sansPoste.filter(a => a.office === bureauId), refus: view.refus.filter(r => pieces.some(p => p.id === r.piece)),
  }
}

async function villeDroitsAgentDetail(db, agentId) {
  const view = await villeDroitsView(db)
  const a = view.agents.find(x => x.id === agentId)
  return a || null
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeDroitsTestHooks = { villeDroitsEnsure, villeDroitsView, villeDroitsVerifier, villeDroitsPoserObjet, villeDroitsRetirerObjet, villeDroitsPoste }
}
