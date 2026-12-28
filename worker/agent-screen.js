// Idle City · Ordinateur des agents : session réelle (messages, outils, livraisons, tâches),
// navigation cloud enregistrée et messages entre agents. Tout vient de la base, rien n'est simulé.

const AGENT_NAV_ACTIVE_MS = 120000
const AGENT_NAV_CAPTURE_MAX = 600000

function agentZoneInfo(raw) {
  let z = raw
  if (typeof raw === 'string') { try { z = JSON.parse(raw) } catch { z = null } }
  if (!z || typeof z !== 'object') return { key: '', title: '', label: '', type: '', code: '', country: '' }
  return {
    key: [z.country || 'ZZ', z.type || z.scope || 'zone', z.code ?? z.region ?? ''].join(':'),
    title: z.title || z.label || z.code || z.country || '',
    label: z.label || z.title || z.code || z.country || '',
    type: z.type || z.scope || 'zone',
    code: z.code ?? z.region ?? '',
    country: z.country || '',
  }
}

function agentNavView(row, withCapture = false) {
  if (!row) return null
  const view = {
    id: row.id, agent: row.agent, agentNom: row.agent_nom ?? null, tache: row.tache ?? null,
    url: row.url, titre: row.titre ?? null, extrait: row.extrait ?? null,
    empreinte: row.empreinte ?? null, at: row.at,
  }
  if (withCapture) view.capture = row.capture ?? null
  return view
}

// Enregistre une page réellement atteinte par le navigateur cloud de l'agent.
// L'agent du poste (index numérique du staff) est rapproché du personnage de la ville par son nom.
async function agentRecordNavigation(db, { agent, agentName = null, tache = null, frame } = {}) {
  if (!frame || typeof frame !== 'object') return null
  const url = String(frame.url || '').trim()
  if (!url) return null
  let id = String(agent ?? '')
  let name = agentName == null ? null : String(agentName)
  try {
    const chars = await getPersonnages(db)
    const known = chars.find(c => c.id === id)
    if (known) name = name || known.name || null
    else if (name) {
      const match = chars.find(c => String(c.name || '').toLowerCase() === name.toLowerCase())
      if (match) { id = match.id; name = match.name || name }
    }
    if (!id) id = name ? 'staff:' + name : 'staff:inconnu'
  } catch {}
  const titre = String(frame.title || '').slice(0, 500)
  const extrait = String(frame.excerpt || '').slice(0, 4000)
  const capture = typeof frame.image === 'string' && frame.image.startsWith('data:image/')
    ? frame.image.slice(0, AGENT_NAV_CAPTURE_MAX) : null
  const empreinte = await workHash(url + '\n' + titre + '\n' + extrait).catch(() => null)
  const at = Number.isFinite(frame.at) ? frame.at : Date.now()
  const ins = await sql(db, `INSERT INTO agent_navigations(agent,agent_nom,tache,url,titre,extrait,empreinte,capture,at)
    VALUES(?,?,?,?,?,?,?,?,?)`,
    id, name || null, tache != null && tache !== '' ? String(tache).slice(0, 200) : null,
    url.slice(0, 2000), titre, extrait, empreinte, capture, at).run()
  return { id: ins.meta.last_row_id, agent: id, agentNom: name || null, tache: tache ?? null, url: url.slice(0, 2000), titre, extrait, empreinte, at, capture }
}

async function agentMessageWrite(db, { de, vers, sujet = '', contenu, tache = null, zone = null, mesure = null, reponse = null, at = Date.now() } = {}) {
  const from = String(de || '').trim()
  const to = String(vers || '').trim()
  const body = String(contenu || '').trim()
  if (!from || !to || from === to || !body) return null
  const clean = (v, max) => v == null || v === '' ? null : String(v).slice(0, max)
  const ins = await sql(db, `INSERT INTO agent_messages(de,vers,sujet,contenu,tache,zone,mesure,at,reponse)
    VALUES(?,?,?,?,?,?,?,?,?)`,
    from, to, clean(sujet, 240), body.slice(0, 4000), clean(tache, 200), clean(zone, 200), clean(mesure, 200),
    Number.isFinite(at) ? at : Date.now(), reponse ?? null).run()
  const id = ins.meta.last_row_id
  if (id % 100 === 0) {
    try { await sql(db, 'DELETE FROM agent_messages WHERE id NOT IN (SELECT id FROM agent_messages ORDER BY id DESC LIMIT 600)').run() } catch {}
  }
  return { id, de: from, vers: to, sujet: clean(sujet, 240), contenu: body.slice(0, 4000), tache: clean(tache, 200), zone: clean(zone, 200), mesure: clean(mesure, 200), at: Number.isFinite(at) ? at : Date.now(), reponse: reponse ?? null }
}

// Session de travail d'un agent : ce qu'il a dit, fait, appelé comme outils, livré et demandé à ses collègues.
async function agentSession(db, env, id) {
  await ensureVille(db)
  const cleanId = String(id || '').trim()
  if (!cleanId) return { ok: false, status: 400, error: 'Session manquante' }
  const ch = await getPersonnage(db, cleanId)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + cleanId }
  const now = Date.now()
  const org = villeOrg()
  const bureau = org.bureaux.find(b => b.id === ch.office) || null
  const chars = await getPersonnages(db)
  const names = new Map(chars.map(c => [c.id, c.name || c.id]))

  // Fil de discussion du poste, exécutions réelles, livraisons, échanges entre agents.
  const thread = (await sql(db, "SELECT * FROM ville_messages WHERE channel=? AND COALESCE(kind,'chat')<>'cycle' ORDER BY id DESC LIMIT 80", 'person:' + cleanId).all()).results.reverse()
  const execs = (await sql(db, 'SELECT * FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 60', cleanId).all()).results
  const deliveryRows = (await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,agent,bureau,tache,at FROM ville_livraisons WHERE agent=? ORDER BY at DESC, id DESC LIMIT 30', cleanId).all()).results
  const deliveryCount = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_livraisons WHERE agent=?', cleanId).first())?.n || 0)
  const exchanges = (await sql(db, 'SELECT * FROM agent_messages WHERE de=? OR vers=? ORDER BY id DESC LIMIT 80', cleanId, cleanId).all()).results

  const deliveries = deliveryRows.map(r => ({
    id: r.id, theme: r.theme, value: r.valeur, unit: r.unite, zone: agentZoneInfo(r.zone),
    measuredAt: r.mesure_le, source: r.source, bureau: r.bureau, tache: r.tache, at: r.at,
  }))

  const timeline = []
  for (const m of thread) {
    let meta = null
    try { meta = m.meta ? JSON.parse(m.meta) : null } catch {}
    timeline.push({
      type: 'message', key: 'm' + m.id, id: m.id, sender: m.sender,
      senderName: m.sender === 'proprietaire' ? 'Vous' : m.sender === 'systeme' ? 'Système' : (names.get(m.sender) || m.sender),
      recipient: cleanId, kind: m.kind, body: m.body, model: m.model || null, at: m.at, meta,
      side: m.sender === 'proprietaire' ? 'owner' : m.sender === cleanId ? 'agent' : 'system',
    })
  }
  for (const e of execs) {
    let input = null
    try { input = e.input ? JSON.parse(e.input) : null } catch { input = e.input || null }
    timeline.push({
      type: 'outil', key: 'e' + e.id, id: e.id, tool: e.tool || null, kind: e.kind || null,
      ok: Number(e.ok) === 1, input, output: String(e.output || '').slice(0, 800), at: e.at, ms: e.ms ?? null,
    })
  }
  for (const d of deliveries) {
    timeline.push({
      type: 'livraison', key: 'd' + d.id, id: d.id, deliveryId: d.id, theme: d.theme,
      value: d.value, unit: d.unit, zone: d.zone, measuredAt: d.measuredAt, source: d.source,
      bureau: d.bureau, tache: d.tache, at: d.at,
    })
  }
  for (const x of exchanges) {
    const fromId = x.de === cleanId ? cleanId : x.de
    timeline.push({
      type: 'collegue', key: 'x' + x.id, id: x.id, de: x.de, vers: x.vers,
      deNom: names.get(x.de) || x.de, versNom: names.get(x.vers) || x.vers,
      sujet: x.sujet || '', body: x.contenu, tache: x.tache || null, zone: x.zone || null,
      mesure: x.mesure || null, at: x.at, reponse: x.reponse ?? null,
      side: fromId === cleanId ? 'agent' : 'peer',
    })
  }
  timeline.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0) || String(a.key).localeCompare(String(b.key)))

  // Tâches en cours : affectations réelles, tâches hiérarchiques et tâches Édict liées.
  const tasks = []
  const seenTask = new Set()
  try {
    const aff = (await sql(db, `SELECT a.id,a.mission,a.role,a.statut,a.at,m.label,m.statut AS mstatut,m.tache,m.zone,m.bureau
      FROM ville_autonomie_affectations a LEFT JOIN ville_hierarchie_missions m ON m.id=a.mission
      WHERE a.agent=? ORDER BY a.id DESC LIMIT 8`, cleanId).all()).results
    for (const a of aff) {
      if (a.statut !== 'active') continue
      const key = 'mission:' + a.mission
      if (seenTask.has(key)) continue
      seenTask.add(key)
      tasks.push({ key, kind: 'mission', fiche: 'mission:' + a.mission, label: a.label || a.mission, statut: a.mstatut || a.statut, bureau: a.bureau || null, zone: agentZoneInfo(a.zone).title || null, at: a.at })
    }
  } catch {}
  try {
    const missions = ch.office ? (await sql(db, `SELECT id,label,statut,bureau,zone,tache
      FROM ville_hierarchie_missions WHERE bureau=? AND statut NOT IN ('termine','terminee','annule','annulee','rejetee')
      ORDER BY maj DESC LIMIT 8`, ch.office).all()).results : []
    for (const m of missions) {
      const key = 'mission:' + m.id
      if (seenTask.has(key)) continue
      seenTask.add(key)
      tasks.push({ key, kind: 'mission', fiche: 'mission:' + m.id, label: m.label || m.id, statut: m.statut, bureau: m.bureau || ch.office || null, zone: agentZoneInfo(m.zone).title || null, at: m.tache ?? null })
    }
  } catch {}
  try {
    const rows = (await sql(db, `SELECT id,mission,label,etat,agent,bureau,zone,parent,kind,maj,tache
      FROM ville_hierarchie_taches WHERE agent=? AND etat NOT IN ('termine','terminee','annule','annulee')
      ORDER BY maj DESC LIMIT 12`, cleanId).all()).results
    for (const t of rows) {
      const fiche = t.tache != null ? 'task:' + t.tache : ''
      const key = fiche || ('h:' + t.id)
      if (seenTask.has(key)) continue
      seenTask.add(key)
      tasks.push({ key, kind: 'tache', fiche, ref: t.tache != null ? String(t.tache) : '', label: t.label || t.id, statut: t.etat, bureau: t.bureau || null, zone: agentZoneInfo(t.zone).title || null, at: t.maj })
    }
  } catch {}
  try {
    const plan = (await sql(db, "SELECT id,title,status,due,last_run FROM ville_taches WHERE personnage=? AND status IN ('pending','active') ORDER BY due LIMIT 8", cleanId).all()).results
    for (const t of plan) {
      const key = 'plan:' + t.id
      if (seenTask.has(key)) continue
      seenTask.add(key)
      tasks.push({ key, kind: 'planifiee', fiche: '', ref: String(t.id), label: t.title, statut: t.status, bureau: null, zone: null, at: t.due ?? null })
    }
  } catch {}

  // Navigateur cloud : dernière page réellement atteinte et historique des visites enregistrées.
  const navRows = (await sql(db, `SELECT id,agent,agent_nom,tache,url,titre,extrait,empreinte,at
    FROM agent_navigations WHERE agent=? OR (agent_nom IS NOT NULL AND agent_nom=?)
    ORDER BY at DESC, id DESC LIMIT 20`, cleanId, ch.name || '').all()).results
  let dernier = null
  if (navRows.length) {
    const full = await sql(db, 'SELECT id,agent,agent_nom,tache,url,titre,extrait,empreinte,capture,at FROM agent_navigations WHERE id=?', navRows[0].id).first()
    dernier = agentNavView(full, true)
  }
  const navigation = {
    active: Boolean(dernier && now - Number(dernier.at || 0) <= AGENT_NAV_ACTIVE_MS),
    dernier,
    historique: navRows.map(r => agentNavView(r, false)),
    navigateur: env?.DESK_WEB ? 'connecté' : 'non connecté',
  }

  return {
    ok: true, at: now,
    agent: {
      id: ch.id, name: ch.name || ch.id, role: ch.role || '', glyph: ch.glyph || '●',
      status: ch.status || 'ready', model: ch.model || null, office: ch.office || null,
      building: ch.building || null, room: ch.room || null, chef: Boolean(ch.chef),
      lastAction: ch.lastAction || null, lastResult: ch.lastResult || null,
      lastAt: ch.lastExecutionAt || ch.lastAt || null, instruction: ch.instruction || null,
      tools: ch.tools || [], connectors: ch.connectors || [], permissions: ch.permissions || [],
      hr: ch.hr || null,
    },
    bureau: bureau ? { id: bureau.id, label: bureau.label, building: bureau.building, room: bureau.room, mission: bureau.mission } : null,
    tasks, timeline, messages: timeline,
    deliveries, deliveryCount,
    navigation,
    counts: { messages: thread.length, tools: execs.length, deliveries: deliveryCount, exchanges: exchanges.length, tasks: tasks.length },
  }
}

// Échanges réels entre agents d'un bureau (ou de plusieurs bureaux) pour l'affichage en direct.
async function agentBureauExchanges(db, bureauIds, limit = 30) {
  const ids = String(bureauIds || '').split(',').map(x => x.trim()).filter(Boolean)
  if (!ids.length) return { ok: true, echanges: [] }
  const chars = await getPersonnages(db)
  const org = villeOrg()
  const members = chars.filter(c => { const o = c.hr?.office || c.office; return ids.includes(o) || ids.includes(org.bureaux.find(b => b.id === c.office)?.id) })
  const memberIds = members.map(c => c.id)
  if (!memberIds.length) return { ok: true, echanges: [] }
  const names = new Map(chars.map(c => [c.id, c.name || c.id]))
  const n = Math.max(1, Math.min(100, Number(limit) || 30))
  const rows = (await sql(db, `SELECT * FROM agent_messages WHERE de IN (SELECT value FROM json_each(?)) OR vers IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT ?`, JSON.stringify(memberIds), JSON.stringify(memberIds), n).all()).results.reverse()
  return {
    ok: true, bureau: ids,
    echanges: rows.map(x => ({ id: x.id, de: x.de, vers: x.vers, deNom: names.get(x.de) || x.de, versNom: names.get(x.vers) || x.vers, sujet: x.sujet || '', contenu: x.contenu, tache: x.tache || null, zone: x.zone || null, mesure: x.mesure || null, at: x.at, reponse: x.reponse ?? null })),
  }
}

// À partir des besoins réels d'un bureau, un agent demande une mesure ou un résultat à un collègue,
// et le collègue répond avec sa dernière livraison ou exécution réelle. Aucune phrase figée : le texte
// est construit avec les libellés, compteurs, tâches, zones et mesures lus en base.
async function villeAgentEchangesCycle(db, env, { cycleId = null, now = Date.now() } = {}) {
  const out = { echanges: [] }
  try {
    const chars = await getPersonnages(db)
    if (chars.length < 2) return out
    const byId = new Map(chars.map(c => [c.id, c]))
    const needs = await villeAutonomieBesoins(db, {}).catch(() => null)
    if (!needs) return out
    const lockKey = `agent-echange:${cycleId ?? 'hors-cycle'}`
    if (await villeAutonomieGetEtat(db, lockKey)) return out
    const officeOf = c => (typeof autonomieEffectiveOffice === 'function' ? autonomieEffectiveOffice(c) : c.office) || c.office || null

    const lastDelivery = new Map()
    const deliveryRows = (await sql(db, 'SELECT agent,zone,valeur,unite,theme,mesure_le,at FROM ville_livraisons ORDER BY at DESC, id DESC LIMIT 400').all()).results
    for (const r of deliveryRows) if (!lastDelivery.has(r.agent)) lastDelivery.set(r.agent, r)
    const lastExec = new Map()
    const execRows = (await sql(db, 'SELECT personnage,tool,output,ok,at FROM ville_executions ORDER BY id DESC LIMIT 400').all()).results
    for (const r of execRows) if (!lastExec.has(r.personnage)) lastExec.set(r.personnage, r)

    const exchange = async ({ de, vers, sujet, contenu, tache = null, zone = null, mesure = null }) => {
      if (!byId.has(de) || !byId.has(vers) || de === vers) return null
      const base = now + out.echanges.length * 2
      const premier = await agentMessageWrite(db, { de, vers, sujet, contenu, tache, zone, mesure, at: base })
      if (!premier) return null
      const d = lastDelivery.get(vers)
      const ex = lastExec.get(vers)
      const z = d ? agentZoneInfo(d.zone) : null
      const pieces = []
      if (d) {
        const date = d.mesure_le || d.at
        pieces.push(`dernière mesure livrée ${d.valeur} ${d.unite} (${d.theme}) sur ${z.title || z.label || z.key || 'zone inconnue'}${date ? ', mesurée le ' + new Date(date).toISOString() : ''}`)
      } else pieces.push('aucune livraison enregistrée pour ce poste')
      if (ex) pieces.push(`dernière exécution ${ex.tool || '—'} ${Number(ex.ok) === 1 ? 'réussie' : 'en échec'}${ex.output ? ' : ' + String(ex.output).slice(0, 180) : ''}`)
      const reponse = await agentMessageWrite(db, {
        de: vers, vers: de, sujet: 'Re: ' + (sujet || 'demande'),
        contenu: `${byId.get(vers)?.name || vers} répond à ${byId.get(de)?.name || de} (${sujet}) : ${pieces.join(' ; ')}.`,
        tache, zone: z?.key || zone, mesure: d ? `${d.valeur} ${d.unite}` : mesure, at: base + 1, reponse: premier.id,
      })
      if (reponse) out.echanges.push({ premier, reponse })
      return premier
    }

    let count = 0
    for (const b of needs.bureaux || []) {
      if (count >= 3) break
      const team = (needs.agents || []).filter(c => officeOf(c) === b.id && c.kind !== 'robot' && c.id !== 'taizi')
      if (team.length < 2) continue
      if (!(b.mesuresEnAttente > 0 || b.missionsSansAgent > 0 || b.tachesBloquees > 0)) continue
      const sender = team.find(c => c.chef) || team[0]
      const recipient = team.find(c => c.id !== sender.id && ((c.connectors || []).length || (c.tools || []).length)) || team.find(c => c.id !== sender.id)
      if (!recipient) continue
      const mission = (needs.missionsSansAgent || []).find(m => m.bureau === b.id) || null
      const blocked = (needs.tachesBloquees || []).find(t => t.bureau === b.id) || null
      const roles = Object.entries(b.mesuresParRole || {}).filter(([, n]) => Number(n) > 0).sort((a, c2) => c2[1] - a[1])
      const topRole = roles[0] ? `${byId.get(roles[0][0])?.name || roles[0][0]} ${roles[0][1]}` : null
      const faits = []
      if (b.mesuresEnAttente) faits.push(`${b.mesuresEnAttente} mesure(s) en attente${topRole ? ' (dont ' + topRole + ')' : ''}`)
      if (b.missionsSansAgent) faits.push(`${b.missionsSansAgent} mission(s) sans agent`)
      if (b.tachesBloquees) faits.push(`${b.tachesBloquees} tâche(s) bloquée(s)`)
      if (b.fileEnAttente) faits.push(`${b.fileEnAttente} tâche(s) en file`)
      if (!faits.length) continue
      const sujet = `${b.label} · ${mission ? mission.label : blocked ? 'tâche n°' + blocked.id : 'besoin réel'}`
      const contenu = `${sender.name || sender.id} (${sender.role || b.label}) demande à ${recipient.name || recipient.id} : ${faits.join(', ')}`
        + (mission ? ` · mission « ${mission.label} » (${mission.statut})` : '')
        + (blocked ? ` · tâche n°${blocked.id} « ${blocked.titre || '—'} » bloquée : ${blocked.raison || '—'}` : '')
        + '. Peux-tu fournir la mesure ou le résultat disponible ?'
      const first = await exchange({
        de: sender.id, vers: recipient.id, sujet, contenu,
        tache: blocked ? `tache:${blocked.id}` : mission ? mission.id : null,
        zone: mission?.zone?.key || null,
        mesure: roles[0] ? `${byId.get(roles[0][0])?.name || roles[0][0]} · ${roles[0][1]} mesure(s)` : null,
      })
      if (first) count++
    }

    // Aucun bureau avec besoin chiffré : Taizi interroge l'agent réellement concerné par le travail en attente.
    if (!count) {
      const mission = (needs.missionsSansAgent || [])[0] || null
      const blocked = (needs.tachesBloquees || [])[0] || null
      const taizi = byId.get('taizi') || null
      const bureauId = mission?.bureau || blocked?.bureau || null
      const team = (needs.agents || []).filter(c => officeOf(c) === bureauId && c.id !== 'taizi' && c.kind !== 'robot')
      const target = (blocked && byId.get(blocked.rolesEchoues?.[0])) || team.find(c => c.chef) || team[0] || byId.get('zhongshu') || null
      if (taizi && target && target.id !== taizi.id) {
        const faits = []
        if (mission) faits.push(`mission « ${mission.label} » (${mission.statut}) sans agent dans le bureau ${mission.bureau || '—'}`)
        if (blocked) faits.push(`tâche n°${blocked.id} « ${blocked.titre || '—'} » bloquée : ${blocked.raison || '—'}`)
        if (needs.pendingMeasures != null) faits.push(`${needs.pendingMeasures} mesure(s) en attente sur ${needs.pendingZones ?? '—'} zone(s)`)
        if (needs.pendingThemes != null) faits.push(`${needs.pendingThemes} thème(s) à couvrir`)
        if (needs.pendingCountries != null) faits.push(`${needs.pendingCountries} pays dans les registres`)
        const sujet = mission ? `Mission sans agent · ${mission.label}` : blocked ? `Tâche bloquée n°${blocked.id} · ${blocked.titre || '—'}` : `Couverture réelle · ${needs.pendingZones ?? '—'} zone(s)`
        const first = await exchange({
          de: taizi.id, vers: target.id, sujet,
          contenu: `${taizi.name || taizi.id} demande à ${target.name || target.id} : ${faits.join(', ')}. Quel résultat réel peux-tu livrer ?`,
          tache: blocked ? `tache:${blocked.id}` : mission ? mission.id : null,
          zone: mission?.zone?.key || null,
          mesure: needs.pendingMeasures != null ? `${needs.pendingMeasures} mesure(s) en attente` : null,
        })
        if (first) count++
      }
    }

    await villeAutonomieSetEtat(db, lockKey, { at: now, cycle: cycleId, echanges: out.echanges.length })
  } catch (error) {
    out.error = String(error?.message || error).slice(0, 200)
  }
  return out
}

async function agentApi(req, env, url) {
  const db = env.DB
  await ensureVille(db)
  const pathname = url.pathname.replace(/^\/api\/ville\/agent/, '').replace(/\/+$/, '') || ''
  const fail = (status, error) => Response.json({ ok: false, error }, { status, headers: { 'cache-control': 'no-store' } })
  const okJson = body => Response.json(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  if (req.method === 'GET' && (pathname === '' || pathname === '/session')) {
    const id = url.searchParams.get('session') || url.searchParams.get('id') || ''
    if (!id) return fail(400, 'Session manquante')
    const session = await agentSession(db, env, id)
    if (!session.ok) return fail(session.status || 404, session.error)
    return okJson(session)
  }
  if (req.method === 'GET' && pathname === '/navigation') {
    const id = Number(url.searchParams.get('id'))
    if (!Number.isInteger(id) || id <= 0) return fail(400, 'Navigation inconnue')
    const row = await sql(db, 'SELECT * FROM agent_navigations WHERE id=?', id).first()
    if (!row) return fail(404, 'Navigation introuvable')
    return okJson({ ok: true, navigation: agentNavView(row, true) })
  }
  if (req.method === 'GET' && pathname === '/exchanges') {
    return okJson(await agentBureauExchanges(db, url.searchParams.get('bureau') || '', url.searchParams.get('limit')))
  }
  if (req.method !== 'POST') return fail(405, 'Méthode non autorisée')
  if (req.headers.get('x-city') !== '1' || !villeEdictOrigineOk(req, url)) return fail(403, 'Origine refusée')
  let body
  try { body = JSON.parse((await req.text()) || '{}') } catch { return fail(400, 'Corps JSON illisible') }
  if (body?.action === 'note') {
    const id = String(body.session || body.agent || '').trim()
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!id) return fail(400, 'Session manquante')
    if (!text || text.length > 1500) return fail(400, 'Message vide ou trop long (1500 caractères maximum)')
    const ch = await getPersonnage(db, id)
    if (!ch) return fail(404, 'Agent inconnu : ' + id)
    const message = await villeAddMessage(db, { channel: 'person:' + id, personnage: id, sender: 'proprietaire', role: 'user', body: text, kind: 'note' })
    return okJson({ ok: true, message })
  }
  if (body?.action === 'message') {
    const de = String(body.de || '').trim()
    const vers = String(body.vers || '').trim()
    const contenu = typeof body.contenu === 'string' ? body.contenu.trim() : ''
    if (!de || !vers) return fail(400, 'Expéditeur ou destinataire manquant')
    if (de === vers) return fail(400, 'Un agent ne peut pas s’écrire à lui-même')
    if (!contenu || contenu.length > 4000) return fail(400, 'Message vide ou trop long')
    if (!(await getPersonnage(db, de))) return fail(404, 'Expéditeur inconnu : ' + de)
    if (!(await getPersonnage(db, vers))) return fail(404, 'Destinataire inconnu : ' + vers)
    if (body.sujet != null && String(body.sujet).length > 240) return fail(400, 'Sujet trop long')
    const message = await agentMessageWrite(db, {
      de, vers, sujet: body.sujet || '', contenu,
      tache: body.tache ?? null, zone: body.zone ?? null, mesure: body.mesure ?? null,
      reponse: Number.isInteger(body.reponse) ? body.reponse : null,
    })
    if (!message) return fail(400, 'Message invalide')
    return okJson({ ok: true, message })
  }
  return fail(400, 'Action inconnue')
}
