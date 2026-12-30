// Idle City · Edict — orchestration multi-agents (pack inséré en base par la migration 0012).
// Le flux réel : ordre → taizi → zhongshu (plan) → menxia (approve/rejette) → shangshu → ministères → rapport.
const EDICT_ALIAS = id => (String(id || '').toLowerCase() === 'main' ? 'taizi' : String(id || '').toLowerCase())
const EDICT_STATES = ['recue', 'planifiee', 'en_revue', 'rejetee', 'decoupee', 'distribuee', 'attribuee', 'en_cours', 'bloquee', 'terminee']

function villeEdictSlug(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'agent'
}

async function villeEdictRules(db) {
  const rows = (await sql(db, 'SELECT cle,valeur FROM ville_edict_regles').all()).results
  const out = {}
  for (const r of rows) { try { out[r.cle] = JSON.parse(r.valeur) } catch { out[r.cle] = r.valeur } }
  return out
}

async function villeEdictRoles(db) {
  const rows = (await sql(db, 'SELECT * FROM ville_edict_roles ORDER BY rang,id').all()).results
  return rows.map(r => ({ ...r, peutParlerA: JSON.parse(r.peut_parler_a || '[]') }))
}

// Rôles Édict avec leur statut d'équipe : seuls les agents actifs sont planifiés et distribués.
async function villeEdictRolesEquipe(db) {
  const roles = await villeEdictRoles(db)
  const eqRows = await villeEquipeRows(db)
  const eqMap = new Map(eqRows.map(r => [r.agent, r]))
  return roles.map(r => {
    const eq = eqMap.get(r.id) || null
    const actif = eq?.statut === 'actif'
    return {
      ...r, actif, retire: !actif, mission: eq?.mission || null, missionLabel: eq?.mission_label || null,
      objectifMission: eq?.objectif || null, remplacant: eq?.remplacant || null, retireMotif: eq?.motif || null,
    }
  })
}

async function villeEdictRole(db, id) {
  const rid = EDICT_ALIAS(id)
  const r = await sql(db, 'SELECT * FROM ville_edict_roles WHERE id=?', rid).first()
  return r ? { ...r, peutParlerA: JSON.parse(r.peut_parler_a || '[]') } : null
}

async function villeEdictCanTalk(db, from, to) {
  const a = await villeEdictRole(db, from), b = await villeEdictRole(db, to)
  return Boolean(a && b && a.peutParlerA.includes(b.id))
}

async function villeEdictTrace(db, tache, role, action, detail, ok = 1) {
  await sql(db, 'INSERT INTO ville_edict_trace(tache,role,action,detail,ok,at) VALUES(?,?,?,?,?,?)',
    tache ?? null, role, action, String(detail ?? '').slice(0, 1800), ok ? 1 : 0, Date.now()).run()
}

const villeEdictActionLabels = { autonome: 'décision autonome', reception: 'réception', decoupage: 'découpage', lecture: 'lecture de l’ordre', attribution: 'attribution du lot', planification: 'planification', plan: 'plan', approbation: 'approbation', rejet: 'rejet', retour: 'retour au planificateur', distribution: 'distribution', execution: 'exécution', rapport: 'rapport final', restitution: 'restitution', refus: 'refus', erreur: 'erreur', livraison: 'livraison', cloture: 'clôture sans attente', creer_agent: 'création agent', creer_sous_agent: 'création sous-agent', creer_robot: 'création robot' }

function villeEdictEtape(t, trace = []) {
  const last = trace.length ? trace[trace.length - 1] : null
  const label = { recue: 'reçu', planifiee: 'planifié', en_revue: 'en revue', rejetee: 'rejeté', decoupee: 'découpé', distribuee: 'distribué', attribuee: 'attribué', en_cours: 'en cours', bloquee: 'bloqué', terminee: 'terminé' }[t.etat] || t.etat
  if (last) {
    const action = villeEdictActionLabels[last.action] || last.action
    return { etape: `${last.role} · ${action}`, etape_detail: String(last.detail || '').slice(0, 300), etape_role: last.role, etape_action: last.action, etape_at: last.at, etat_label: label }
  }
  return { etape: label, etape_detail: '', etape_role: null, etape_action: null, etape_at: t.maj || t.cree || null, etat_label: label }
}

async function villeEdictTachesList(db, id = null) {
  const rows = id ? (await sql(db, 'SELECT * FROM ville_edict_taches WHERE id=?', id).all()).results : (await sql(db, 'SELECT * FROM ville_edict_taches ORDER BY id DESC LIMIT 50').all()).results
  const parse = (v, d) => { try { return v ? JSON.parse(v) : d } catch { return d } }
  const out = []
  for (const t of rows) {
    const traceRows = (await sql(db, 'SELECT * FROM ville_edict_trace WHERE tache=? ORDER BY id', t.id).all()).results
    const trace = traceRows.map(x => ({ id: x.id, role: x.role, action: x.action, detail: x.detail, ok: x.ok, at: x.at }))
    const etape = villeEdictEtape(t, trace)
    const plan = parse(t.plan, [])
    out.push({
      id: t.id, titre: t.titre, ordre: t.ordre, etat: t.etat, statut: t.etat, ...etape,
      plan, cahier: Array.isArray(plan) && plan.some(p => p?.cahier), nature: 'missionne',
      revue: t.revue, revue_motif: t.revue_motif, resultats: parse(t.resultats, []),
      rapport: t.rapport, auteur: t.auteur, cree: t.cree, maj: t.maj, trace,
    })
  }
  return out
}

async function villeEdictSetState(db, id, etat, patch = {}) {
  const sets = ['etat=?', 'maj=?']; const vals = [etat, Date.now()]
  for (const k of ['plan', 'revue', 'revue_motif', 'resultats', 'rapport', 'titre', 'distribution']) {
    if (!Object.hasOwn(patch, k)) continue
    sets.push(k + '=?'); vals.push(typeof patch[k] === 'string' ? patch[k] : JSON.stringify(patch[k]))
  }
  await sql(db, `UPDATE ville_edict_taches SET ${sets.join(',')} WHERE id=?`, ...vals, id).run()
}

// Conversation simple ou vraie demande ? Taizi trie.
function villeEdictIsOrder(text) {
  const t = String(text || '').trim()
  if (!t) return false
  if (villeEdictEstCahier(t)) return true
  if (/^\/(?:ordre|edict)\b/i.test(t)) return true
  const action = /\b(ordonne|ordre|mission|cr[ée]e|cr[ée]er|fabrique|produis|produire|livre|livrer|livraison|alimente|alimenter|lance|organise|planifie|pr[ée]pare|v[ée]rifie|analyse|mesure|distribue|g[èe]re|rapport|audite|d[ée]ploie|construis|surveille|collecte|enregistre|nomme|ajoute|recrute|compile|contr[ôo]le|fais)\b/i
  if (!action.test(t)) return false
  const greeting = /^(salut|bonjour|bonsoir|coucou|hello|hey|ça va|comment (?:va|vas)|comment va la ville|o[ùu] en est|qui es[- ]tu|tu es l[àa]|merci|ok|d'accord)\b/i
  if (greeting.test(t) && !/\b(cr[ée]e|fabrique|produis|lance|organise|planifie|pr[ée]pare|v[ée]rifie|analyse|mesure|distribue|rapport|audite|d[ée]ploie|construis|surveille|collecte|enregistre|nomme|recrute)\b/i.test(t)) return false
  return true
}

function villeEdictJsonFermer(s) {
  const stack = []
  let inStr = false, esc = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; continue }
    if (c === '{') stack.push('}')
    else if (c === '[') stack.push(']')
    else if (c === '}' || c === ']') { if (stack.pop() !== c) return null }
  }
  let out = s.replace(/[\s,]+$/, '')
  if (inStr) out += '"'
  out += stack.reverse().join('')
  return out
}

function villeEdictJsonReparer(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  const start = raw.search(/[\[{]/)
  if (start < 0) return null
  const s = raw.slice(start)
  const candidats = []
  // D'abord garder les objets/tableaux complets avant un dernier fragment coupé.
  for (let i = s.length - 1; i >= 0; i--) {
    if (s[i] === '}' || s[i] === ']') {
      const c = villeEdictJsonFermer(s.slice(0, i + 1))
      if (c) candidats.push(c)
      break
    }
  }
  const ferme = villeEdictJsonFermer(s)
  if (ferme) candidats.push(ferme)
  for (const c of candidats) {
    try { const d = JSON.parse(c); if (d !== null && typeof d === 'object') return c } catch {}
  }
  return null
}

function villeEdictJsonStrict(text) {
  const raw = String(text || '').trim()
  if (!raw) return null
  const tries = []
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(raw)
  if (fence) tries.push(fence[1].trim())
  tries.push(raw)
  const f = raw.indexOf('{'), l = raw.lastIndexOf('}')
  if (f >= 0 && l > f) tries.push(raw.slice(f, l + 1))
  const af = raw.indexOf('['), al = raw.lastIndexOf(']')
  if (af >= 0 && al > af) tries.push(raw.slice(af, al + 1))
  for (const s of tries) { try { const d = JSON.parse(s); if (d !== null && typeof d === 'object') return d } catch {} }
  return null
}

function villeEdictJson(text) {
  const strict = villeEdictJsonStrict(text)
  if (strict !== null) return strict
  const repare = villeEdictJsonReparer(text)
  if (repare) { try { const d = JSON.parse(repare); if (d !== null && typeof d === 'object') return d } catch {} }
  return null
}

function villeEdictParsePlan(text, roles) {
  const data = villeEdictJson(text)
  const raw = Array.isArray(data) ? data
    : data && Array.isArray(data.taches) ? data.taches
    : data && Array.isArray(data.plan) ? data.plan
    : data && Array.isArray(data.sous_taches) ? data.sous_taches : null
  if (!raw) return { parsed: false, taches: [] }
  const ids = new Set(roles.map(r => r.id))
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const given = String(item.role || item.ministre || item.ministere || '').trim().toLowerCase()
    let role = given ? EDICT_ALIAS(given) : 'libu'
    if (given && !ids.has(given) && given !== 'main') role = given
    const action = ['creer_agent', 'creer_sous_agent', 'creer_robot'].includes(String(item.action || '').toLowerCase()) ? String(item.action).toLowerCase() : 'lecture'
    const titre = String(item.titre || item.title || item.nom || '').trim().slice(0, 140)
    const consigne = String(item.consigne || item.instruction || item.description || '').trim().slice(0, 600)
    if (!role && !titre && !consigne) continue
    out.push({
      role: role || 'libu', titre: titre || role || 'Sous-tâche', action, consigne,
      objectif: item.objectif ? String(item.objectif).slice(0, 400) : '',
      livrable: item.livrable ? String(item.livrable).slice(0, 200) : '',
      nom: item.nom ? String(item.nom).slice(0, 60) : '',
      directive: item.directive ? String(item.directive).slice(0, 400) : '',
      bureau: item.bureau ? String(item.bureau).slice(0, 40) : '',
      parent: item.parent ? String(item.parent).slice(0, 60) : '',
      fonction: item.fonction ? String(item.fonction).slice(0, 120) : '',
    })
    if (out.length >= 6) break
  }
  return { parsed: true, taches: out }
}

// Consigne de repli quand le modèle ne rend pas de JSON lisible : une lecture et une vérification.
function villeEdictFallbackPlan(texte) {
  return [
    { role: 'hubu', action: 'lecture', titre: 'Lecture des données réelles', consigne: String(texte).slice(0, 500), nom: '', directive: '', bureau: '', parent: '', fonction: '' },
    { role: 'bingbu', action: 'lecture', titre: 'Vérification indépendante', consigne: `Contrôle et recoupe ce qui a été mesuré pour cet ordre : ${String(texte).slice(0, 300)}`, nom: '', directive: '', bureau: '', parent: '', fonction: '' },
  ]
}

// Les créations demandées dans l'ordre sont toujours prises en compte, même si le modèle les omet.
function villeEdictCreationItems(text) {
  const t = String(text || '')
  const items = []
  if (!/\b(cr[ée]e|cr[ée]er|fabrique|produis|ajoute|engendre|forme|nomme|recrute|g[ée]n[èe]re)\b/i.test(t)) return items
  const nameFor = kind => {
    const k = kind.replace('-', '[- ]?')
    const m = t.match(new RegExp('(?:' + k + 's?)\\s+(?:nomm[ée]e?|appel[ée]e?)\\s+[«"\'’]?([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,24})', 'i'))
      || t.match(new RegExp('(?:nomm[ée]e?|appel[ée]e?)\\s+[«"\'’]?([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,24})', 'i'))
      || t.match(new RegExp('(?:' + k + 's?)\\s+([A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{1,20})\\b'))
    return m ? m[1].trim() : ''
  }
  if (/\brobots?\b/i.test(t)) {
    const f = t.match(/robot[^.]*?\b(?:pour|afin de)\s+([^.]{3,140})/i)
    const rn = nameFor('robot'), fn = f ? f[1].trim() : 'surveillance et assistance de la ville'
    items.push({ role: 'gongbu', action: 'creer_robot', titre: 'Fabriquer le robot ' + (rn || 'de service'), nom: rn, fonction: fn, consigne: t.slice(0, 300), directive: `Fabriquer un robot nommé ${rn || 'de service'} pour ${fn}.`, bureau: 'bases', parent: '' })
  }
  if (/\bsous-agents?\b/i.test(t)) {
    const p = t.match(/(?:de|à|pour)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9_-]{1,24})/i)
    items.push({ role: 'libu_hr', action: 'creer_sous_agent', titre: 'Créer le sous-agent ' + (nameFor('sous-agent') || ''), nom: nameFor('sous-agent'), parent: p ? p[1].toLowerCase() : 'taizi', consigne: t.slice(0, 300), directive: t.slice(0, 300), fonction: 'sous-agent délégué', bureau: 'mairie' })
  } else if (/\bagents?\b/i.test(t)) {
    items.push({ role: 'libu_hr', action: 'creer_agent', titre: 'Créer l’agent ' + (nameFor('agent') || ''), nom: nameFor('agent'), consigne: t.slice(0, 300), directive: t.slice(0, 300), fonction: 'agent de la ville', bureau: 'mairie', parent: '' })
  }
  return items
}

// Un cahier des charges est un ordre long et structuré : Taizi le reçoit en entier,
// le découpe en lots et les attribue aux ministères, sans troncature ni modèle requis.
function villeEdictEstCahier(texte) {
  const t = String(texte || '')
  if (t.length < 1200) return false
  return /(?:^|\n)#{1,4}\s*(?:cahier des charges|to-do|idle city\s*[—–-]\s*cahier)/i.test(t) || /(?:^|\n)(?:#{1,4}\s*)?0\.\s*[ÉE]cosyst[èe]me autonome/i.test(t)
}

// Découpe le cahier réel : chaque section numérotée 0..5 devient un lot confié à un
// ministère actif selon son métier. Le texte de chaque lot reste celui du cahier.
function villeEdictCahierLots(texte, roles, equipeMap) {
  const src = String(texte || '').replace(/\r\n/g, '\n')
  const lines = src.split('\n')
  const heads = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(?:#{1,4}\s*)?([0-5])\.\s+(.+?)\s*$/)
    if (m && String(m[2]).length >= 4 && !/^\[\s*\]/.test(m[2])) heads.push({ num: Number(m[1]), titre: String(m[2]).replace(/^\*\*|\*\*$/g, '').trim(), line: i })
  }
  // Une seule section par numéro : la première occurrence est le titre réel du cahier.
  const unique = []
  for (const h of heads) if (!unique.some(x => x.num === h.num)) unique.push(h)
  unique.sort((a, b) => a.num - b.num)
  const regles = [
    { test: /devient|ce que [çc]a/i, role: 'libu' },
    { test: /jeu|mobile|preuves?/i, role: 'xingbu' },
    { test: /openclaw|passerelle|moteur/i, role: 'bingbu' },
    { test: /starnet|station d.agents/i, role: 'gongbu' },
    { test: /hi[ée]rarchie/i, role: 'hubu' },
    { test: /autonom|RH|écosystème|ecosystem/i, role: 'libu_hr' },
  ]
  const allowed = ['libu_hr', 'hubu', 'libu', 'bingbu', 'gongbu', 'xingbu'].filter(id => equipeMap.get(id)?.statut === 'actif')
  const roleById = new Map(roles.map(r => [r.id, r]))
  const used = new Set()
  const lots = []
  for (const h of unique) {
    let role = (regles.find(r => r.test.test(h.titre)) || {}).role
    if (!allowed.includes(role) || used.has(role)) role = allowed.find(id => !used.has(id)) || null
    if (!role) continue
    used.add(role)
    const end = unique.find(x => x.line > h.line)?.line ?? lines.length
    // Le texte du lot s'arrête au prochain titre de niveau égal ou supérieur (## / ###).
    let stop = end
    for (let j = h.line + 1; j < end; j++) {
      if (/^#{1,2}\s+/.test(lines[j])) { stop = j; break }
    }
    const bodyLines = lines.slice(h.line + 1, stop).map(x => x.trimEnd())
    const points = bodyLines.filter(x => /^\s*[-*]\s+/.test(x)).map(x => x.replace(/^\s*[-*]\s+/, '').replace(/^\[\s*\]\s*/, '').trim()).filter(Boolean)
    const corps = bodyLines.join('\n').trim()
    const r = roleById.get(role)
    const eq = equipeMap.get(role)
    lots.push({
      role, bureau: eq?.bureau || r?.office || '', action: 'mission', cahier: true, lot: h.num,
      titre: `Lot ${h.num} · ${h.titre}`.slice(0, 160),
      consigne: (points[0] || corps || h.titre).slice(0, 500),
      objectif: (points[0] || h.titre).slice(0, 500), livrable: `Lot ${h.num} livré et vérifié : ${h.titre}`.slice(0, 200),
      points, texte: corps.slice(0, 3500), nb_points: points.length, etat: 'attribue', attribue: null, par: 'shangshu',
    })
  }
  return lots
}

async function villeEdictCreateTask(db, ordre, auteur = 'proprietaire') {
  const now = Date.now()
  const full = String(ordre).replace(/^\/(?:ordre|edict)\s+/i, '').trim().slice(0, 20000)
  const heading = (full.match(/^#\s+(.+)$/m) || [])[1]
  const titre = (heading ? String(heading).replace(/^Idle City\s*[—–-]\s*/i, '').trim() : full).slice(0, 160) || 'Ordre'
  const ins = await sql(db, 'INSERT INTO ville_edict_taches(titre,ordre,etat,auteur,cree,maj) VALUES(?,?,?,?,?,?)',
    titre, full, 'recue', auteur, now, now).run()
  const id = ins.meta.last_row_id
  await villeEdictTrace(db, id, 'taizi', 'reception', `Ordre reçu (${full.length} caractères) : ${titre}`, 1)
  return id
}

// ── Exécution bornée des lots d'un cahier : une tâche réelle par lot, un état qui bouge
// (attribue → en_cours → livre, ou bloque avec motif daté), une livraison réelle par lot.
// Déclenchée uniquement par l'attribution de l'ordre ou par la reprise du cahier déjà
// attribué : aucun cycle, aucun réveil périodique, aucune tâche créée sans lot.
const EDICT_LOT_SEUIL_MS = 15 * 60 * 1000
const EDICT_LOT_UNITE = 'dossier de lot (OUTBOX)'
const EDICT_MISSION_UNITE = 'livrable (OUTBOX)'
const villeEdictLotsRunning = globalThis.__villeEdictLotsEnCours ||= new Set()
const villeEdictLotsReprise = globalThis.__villeEdictLotsReprises ||= new Set()
// Les verrous sont propres à chaque base : deux bases ouvertes en parallèle (tests, workers)
// ne doivent jamais se bloquer sur le même numéro de tâche.
const villeEdictDbKeys = globalThis.__villeEdictDbKeys ||= new WeakMap()
const villeEdictDbSeq = globalThis.__villeEdictDbSeq ||= { n: 0 }
function villeEdictCle(db, id) {
  if (db && typeof db === 'object') {
    let k = villeEdictDbKeys.get(db)
    if (!k) { k = ++villeEdictDbSeq.n; villeEdictDbKeys.set(db, k) }
    return k + ':' + id
  }
  return ':' + id
}

function villeEdictLotSeuilMs() {
  const v = Number(globalThis.process?.env?.EDICT_LOT_SEUIL_MS)
  return Number.isFinite(v) && v > 0 ? v : EDICT_LOT_SEUIL_MS
}

function villeEdictLotTitreCourt(p) {
  return String(p?.titre || ('Lot ' + (p?.lot ?? '?'))).replace(/^Lot\s+\d+\s*·\s*/i, '').trim() || String(p?.titre || 'Lot')
}

function villeEdictLotPoints(p) {
  const pts = Array.isArray(p?.points) ? p.points.map(x => String(x || '').trim()).filter(Boolean) : []
  if (pts.length) return pts
  const c = String(p?.consigne || '').trim()
  return c ? [c] : [String(p?.titre || '')]
}

function villeEdictLotZone(tacheId, lot) {
  const code = `${tacheId}-${lot.lot}`
  const label = String(lot.titre || ('Lot ' + lot.lot)).trim()
  return { key: `ZZ:lot:${code}`, type: 'lot', scope: 'lot', code, label, title: label }
}

function villeEdictLotObjectif(tacheId, lot) {
  return [
    `Lot ${lot.lot} du cahier n°${tacheId} — ${lot.titre || ''}`.trim(),
    `Consigne : ${lot.consigne || '—'}`,
    `Objectif : ${lot.objectif || '—'}`,
    `Livrable attendu : ${lot.livrable || '—'}`,
    '',
    'Texte du cahier (ville_edict_taches.plan) :',
    String(lot.texte || ''),
  ].join('\n')
}

function villeEdictLotPlanPoint(point, index, nom, bureauLabel, tacheId) {
  const raw = String(point || '').replace(/\s+/g, ' ').trim()
  const sep = raw.indexOf(' : ')
  const intitule = (sep > 0 ? raw.slice(0, sep) : raw).slice(0, 180)
  const detail = sep > 0 ? raw.slice(sep + 3).trim() : raw
  return {
    n: index + 1,
    intitule,
    detail,
    action: `${nom} (${bureauLabel}) prend en charge « ${intitule} » et le réalise selon le cahier n°${tacheId} : ${detail}`,
    preuve: `Un écran, un fichier OUTBOX ou une mesure datée montre « ${intitule} » en fonctionnement et vérifie chaque élément avec le cahier n°${tacheId}.`,
  }
}

function villeEdictLotDocument({ tacheId, tacheTitre, lot, role, nom, bureau, bureauLabel, tacheAgentId, at, fichier, deliveryId, zone }) {
  const points = villeEdictLotPoints(lot)
  const plans = points.map((pt, i) => villeEdictLotPlanPoint(pt, i, nom, bureauLabel || role, tacheId))
  const iso = new Date(at).toISOString()
  const titre = lot.titre || `Lot ${lot.lot}`
  const lignes = []
  lignes.push(`# Cahier n°${tacheId} · ${titre}`, '')
  lignes.push('## Identification', '')
  lignes.push(`- Ordre parent : tâche n°${tacheId} — ${tacheTitre || 'Cahier des charges'}`)
  lignes.push(`- Lot : ${lot.lot} — ${villeEdictLotTitreCourt(lot)}`)
  lignes.push(`- Ministère : ${nom} (${role})`)
  lignes.push(`- Bureau : ${bureauLabel || bureau || role} (${bureau || role})`)
  lignes.push(`- Tâche agent : n°${tacheAgentId} (une tâche réelle par lot)`)
  lignes.push(`- Livraison : ${deliveryId}`)
  lignes.push(`- Fichier OUTBOX : ${fichier}`)
  lignes.push(`- Horodatage serveur : ${iso}`)
  lignes.push(`- Zone de travail : ${zone.label || titre} [${zone.key}]`)
  if (lot.consigne) lignes.push(`- Consigne du cahier : ${lot.consigne}`)
  if (lot.objectif) lignes.push(`- Objectif : ${lot.objectif}`)
  if (lot.livrable) lignes.push(`- Livrable attendu : ${lot.livrable}`)
  lignes.push('', '## Ce qui a été produit', '')
  lignes.push(`Dossier de mise en œuvre du lot ${lot.lot} par ${nom} (${bureauLabel || bureau || role}) : ${plans.length} point(s) du cahier transformés en actions suivies et en preuves attendues.`, '')
  lignes.push('## Mise en œuvre point par point', '')
  for (const p of plans) {
    lignes.push(`### Point ${p.n} — ${p.intitule}`, '')
    lignes.push(`- Exigence du cahier : ${p.detail}`)
    lignes.push(`- Action du ministère : ${p.action}`)
    lignes.push(`- Preuve attendue : ${p.preuve}`, '')
  }
  lignes.push('## Vérification', '')
  for (const p of plans) lignes.push(`- [ ] Point ${p.n} : « ${p.intitule} » réalisé et vérifiable (${bureauLabel || role}).`)
  lignes.push(`- [ ] Le présent dossier est lisible dans l’OUTBOX (${fichier}) et relié à la livraison ${deliveryId}.`, '')
  lignes.push('## Texte du cahier pour ce lot', '', String(lot.texte || lot.consigne || '').trim(), '')
  lignes.push('## Où lire ce dossier', '')
  lignes.push(`- Fichier OUTBOX : ${fichier} (ouvrable depuis l’écran Activité et l’onglet Production)`)
  lignes.push(`- Écran Activité : ordre n°${tacheId}, lot ${lot.lot} (${titre})`)
  lignes.push(`- Livraison enregistrée : ${deliveryId} dans ville_livraisons (agent ${role}, bureau ${bureau || role}, tâche agent n°${tacheAgentId})`, '')
  return {
    texte: lignes.join('\n'), points: plans.length,
    produit: `Dossier de mise en œuvre · ${plans.length} point(s) du cahier`,
    resume: `Dossier de mise en œuvre du lot ${lot.lot} (${plans.length} point(s) du cahier)`,
  }
}

function villeEdictLotResultats(lots) {
  return lots.filter(l => l?.cahier).map(l => {
    const etat = l.etat || 'attribue'
    const texte = etat === 'livre'
      ? `Livré : ${l.produit || 'dossier de mise en œuvre'} → OUTBOX ${l.fichier || '—'} (livraison ${l.livraison_id || '—'}, tâche agent n°${l.tache_id ?? '—'}).`
      : etat === 'bloque'
        ? `Bloqué : ${l.motif || 'motif non renseigné'}`
        : etat === 'en_cours'
          ? `En cours par ${l.qui || l.role || '—'}${l.debut ? ' depuis ' + new Date(Number(l.debut)).toISOString() : ''}${l.tache_id ? ' (tâche agent n°' + l.tache_id + ')' : ''}.`
          : `Attribué à ${l.role || '—'}${l.bureau ? ' (' + l.bureau + ')' : ''}.`
    return {
      role: l.role, titre: l.titre, action: 'mission', etat,
      ok: etat === 'livre' ? true : (etat === 'bloque' ? false : null), texte,
      livraisons: l.livraison_id ? [l.livraison_id] : [], tacheId: l.tache_id ?? null, tache_agent: l.tache_id ?? null,
      lot: l.lot, fichier: l.fichier || null, livraison_id: l.livraison_id || null,
    }
  })
}

function villeEdictLotRapport(base, lots) {
  const cahierLots = lots.filter(l => l?.cahier)
  const livres = cahierLots.filter(l => l.etat === 'livre')
  const bloques = cahierLots.filter(l => l.etat === 'bloque')
  const actifs = cahierLots.filter(l => ['attribue', 'en_cours'].includes(l.etat))
  const lignes = cahierLots.map(l => {
    const t = l.titre || ('Lot ' + l.lot)
    if (l.etat === 'livre') return `${t} → ${l.role} : livré — ${l.produit || 'dossier'} · ${l.fichier || '—'} · livraison ${l.livraison_id || '—'}`
    if (l.etat === 'bloque') return `${t} → ${l.role} : bloqué le ${l.bloque_at ? new Date(Number(l.bloque_at)).toISOString() : '—'} — ${l.motif || '—'}`
    if (l.etat === 'en_cours') return `${t} → ${l.role} : en cours${l.tache_id ? ' · tâche agent n°' + l.tache_id : ''}`
    return `${t} → ${l.role} : attribué`
  })
  const entete = `Exécution des lots : ${livres.length}/${cahierLots.length} lot(s) livré(s)${bloques.length ? `, ${bloques.length} bloqué(s)` : ''}${actifs.length ? `, ${actifs.length} en attente` : ''}.`
  return [String(base || '').trim(), entete, ...lignes].filter(Boolean).join('\n').slice(0, 4000)
}

async function villeEdictLotPersist(db, tacheId, lots, { etat, baseRapport, now } = {}) {
  const at = Number.isFinite(now) ? now : Date.now()
  const rapport = villeEdictLotRapport(baseRapport, lots)
  await sql(db, 'UPDATE ville_edict_taches SET plan=?,resultats=?,rapport=?,etat=?,maj=? WHERE id=?',
    JSON.stringify(lots), JSON.stringify(villeEdictLotResultats(lots)), rapport, etat || 'en_cours', at, tacheId).run()
  return rapport
}

async function villeEdictLotsExecuter(db, env, tacheId, { now = Date.now() } = {}) {
  const id = Number(tacheId)
  if (!Number.isFinite(id)) return { ok: false, raison: 'tâche inconnue' }
  const cleVerrou = villeEdictCle(db, id)
  if (villeEdictLotsRunning.has(cleVerrou)) return { ok: false, deja: true, raison: 'exécution des lots déjà en cours' }
  villeEdictLotsRunning.add(cleVerrou)
  try {
    const row = await sql(db, 'SELECT * FROM ville_edict_taches WHERE id=?', id).first()
    if (!row) return { ok: false, raison: 'tâche inconnue' }
    const lots = villeOrchParse(row.plan, [])
    if (!Array.isArray(lots) || !lots.some(l => l?.cahier)) return { ok: false, raison: 'aucun lot de cahier dans cette tâche' }
    const eligibles = lots.filter(l => l?.cahier && l.etat === 'attribue')
    if (!eligibles.length) {
      return { ok: true, deja: true, id, etat: row.etat, plan: lots, resultats: villeOrchParse(row.resultats, []), rapport: row.rapport || '' }
    }
    const baseRapport = String(row.rapport || '')
    const ctx = await villeOrchContexte(db)
    let parentEtat = 'en_cours'
    for (const lot of lots) {
      if (!lot?.cahier || lot.etat !== 'attribue') continue
      const t0 = Date.now()
      const role = EDICT_ALIAS(lot.role)
      const eq = ctx.equipe.get(role) || null
      const bureau = eq?.bureau || lot.bureau || ''
      const bureauLabel = ctx.bureauLabel(bureau) || bureau || role
      const nom = ctx.names.get(role) || role
      const nomFichier = `cahier-${id}-lot-${lot.lot}-${role}.md`
      const fichierAttendu = `${villeDroitsSlug(bureau || 'mairie')}/${nomFichier}`
      const lotZone = villeEdictLotZone(id, lot)
      const deliveryId = `cahier-${id}-lot-${lot.lot}`
      let taskId = null
      let deliveryInseree = false
      const trace = Array.isArray(lot.historique) ? lot.historique : (lot.attribue ? [{ etat: 'attribue', at: Number(lot.attribue) }] : [])
      try {
        lot.role = role; lot.bureau = bureau; lot.bureau_label = bureauLabel; lot.qui = role; lot.agent_nom = nom
        lot.etat = 'en_cours'; lot.debut = t0; lot.maj = t0; lot.historique = [...trace, { etat: 'en_cours', at: t0 }]
        await villeEdictLotPersist(db, id, lots, { etat: 'en_cours', baseRapport, now: t0 })
        await villeEdictTrace(db, id, role, 'execution', `${lot.titre} — pris en charge par ${nom} (${role}, ${bureauLabel}).`, 1)
        await villeMarkActivity(db, role, { status: 'working', action: `${lot.titre} · ordre n°${id}`, detail: lot.consigne || lot.objectif || '', kind: 'ordre', extra: { tache: id, lot: lot.lot } }).catch(() => {})
        const created = await villeTacheAgentCreer(db, {
          ordre: id, titre: lot.titre, agent: role, objectif: villeEdictLotObjectif(id, lot),
          zone: lotZone, sourceKeys: [fichierAttendu], mesures: [EDICT_LOT_UNITE],
          livrable: lot.livrable || lot.titre, outil: 'edict', now: t0,
        })
        if (!created.ok) throw Error(created.raison || 'création de la tâche impossible')
        taskId = created.tache.id
        // La tâche réelle porte la consigne et le texte du cahier stockés dans le plan.
        await sql(db, 'UPDATE ville_taches_agents SET objectif=?,zone=?,maj=? WHERE id=?',
          villeEdictLotObjectif(id, lot), JSON.stringify(lotZone), Date.now(), taskId).run()
        lot.tache_id = taskId; lot.tache_agent = taskId; lot.maj = Date.now()
        const dist = await villeTacheAgentDistribuer(db, taskId, { par: 'shangshu', now: Date.now() })
        if (!dist.ok) throw Error(dist.raison || 'distribution impossible')
        await sql(db, "UPDATE ville_taches_agents SET etat='en_cours',debut=COALESCE(debut,?),maj=? WHERE id=?", Date.now(), Date.now(), taskId).run()
        const at = Date.now()
        const doc = villeEdictLotDocument({ tacheId: id, tacheTitre: row.titre, lot, role, nom, bureau, bureauLabel, tacheAgentId: taskId, at, fichier: fichierAttendu, deliveryId, zone: lotZone })
        const sourceObj = {
          name: `Cahier n°${id} · ${lot.titre}`.slice(0, 200), dataset: 'cahier des charges',
          file: fichierAttendu, releve: new Date(at).toISOString().slice(0, 10),
        }
        const outbox = await villeOutboxDeposer(db, {
          bureau, nom: nomFichier, contenu: doc.texte, type: 'text/markdown; charset=utf-8',
          agent: role, agentNom: nom, tache: id, zone: lotZone,
          mesure: { unite: EDICT_LOT_UNITE, lot: lot.lot, resume: doc.resume },
          source: sourceObj, sourceId: `lot:${id}:${lot.lot}`, livraisonId: deliveryId, at,
        })
        sourceObj.file = outbox.fichier
        sourceObj.url = outbox.url
        const contenu = {
          kind: 'dossier-lot', lot: lot.lot, lot_titre: lot.titre, ordre: id, tache_agent: taskId,
          agent: role, bureau, consigne: lot.consigne || '', objectif: lot.objectif || '', livrable: lot.livrable || '',
          produit: doc.produit, resume: doc.resume, points_traites: doc.points, outbox_id: outbox.id,
          fichier: outbox.fichier, ou_lire: { fichier_outbox: outbox.fichier, url_outbox: outbox.url, ecran: `Activité · ${lot.titre}` },
        }
        await sql(db, `INSERT OR REPLACE INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at,contenu)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          deliveryId, 'cahier', JSON.stringify(lotZone), 1, EDICT_LOT_UNITE, new Date(at).toISOString(),
          JSON.stringify(sourceObj), bureau, role, id, taskId, outbox.fichier, at, JSON.stringify(contenu)).run()
        deliveryInseree = true
        const fin = await villeTacheAgentTerminer(db, taskId, [deliveryId], { now: at })
        if (!fin.ok) throw Error(fin.raison || 'clôture de la tâche impossible')
        lot.etat = 'livre'; lot.fin = at; lot.livre_at = at; lot.maj = at
        lot.livraison_id = deliveryId; lot.fichier = outbox.fichier; lot.outbox_id = outbox.id
        lot.produit = doc.produit; lot.resume = doc.resume
        lot.historique = [...lot.historique, { etat: 'livre', at }]
        await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
          role, 'lot', 'edict', JSON.stringify({ tache: id, lot: lot.lot, tache_agent: taskId, livraison: deliveryId }).slice(0, 1000),
          `${lot.titre} : ${doc.produit} → OUTBOX ${outbox.fichier} (${deliveryId})`.slice(0, 900), 1, t0, Math.max(0, Date.now() - t0)).run()
        await villeEdictTrace(db, id, role, 'livraison', `${lot.titre} — livré : ${doc.produit} → OUTBOX ${outbox.fichier} · livraison ${deliveryId} · tâche agent n°${taskId}.`, 1)
        await villeMarkActivity(db, role, { status: 'done', action: `Livraison · ${lot.titre}`.slice(0, 180), detail: `${doc.produit} → ${outbox.fichier}`, kind: 'ordre', extra: { tache: id, lot: lot.lot, livraison: deliveryId, tache_agent: taskId } }).catch(() => {})
      } catch (error) {
        const motif = String(error?.message || error).slice(0, 300) || 'échec inconnu'
        const atB = Date.now()
        if (taskId) await villeTacheAgentMarquerBloquee(db, taskId, motif, { now: atB }).catch(() => {})
        if (deliveryInseree && !lot.livraison_id) { try { await sql(db, 'DELETE FROM ville_livraisons WHERE id=?', deliveryId).run() } catch {} }
        lot.etat = 'bloque'; lot.bloque_at = atB; lot.fin = atB; lot.maj = atB; lot.motif = motif
        lot.qui = role; lot.agent_nom = nom; lot.bureau = bureau; lot.bureau_label = bureauLabel
        lot.historique = [...(lot.historique || []), { etat: 'bloque', at: atB, motif }]
        try {
          await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
            role, 'lot', 'edict', JSON.stringify({ tache: id, lot: lot.lot, tache_agent: taskId || null }).slice(0, 1000), motif.slice(0, 900), 0, t0, Math.max(0, atB - t0)).run()
        } catch {}
        await villeEdictTrace(db, id, role, 'blocage', `${lot.titre} — bloqué le ${new Date(atB).toISOString()} : ${motif}`, 0).catch(() => {})
        await villeMarkActivity(db, role, { status: 'blocked', action: `Blocage · ${lot.titre}`.slice(0, 180), detail: motif, ok: false, kind: 'ordre', extra: { tache: id, lot: lot.lot, tache_agent: taskId || null } }).catch(() => {})
      }
      await villeEdictLotPersist(db, id, lots, { etat: 'en_cours', baseRapport, now: Date.now() })
    }
    const cahierLots = lots.filter(l => l?.cahier)
    const restants = cahierLots.filter(l => ['attribue', 'en_cours'].includes(l.etat))
    const livres = cahierLots.filter(l => l.etat === 'livre').length
    parentEtat = restants.length ? 'en_cours' : (livres > 0 ? 'terminee' : 'bloquee')
    const nowFin = Date.now()
    const rapport = await villeEdictLotPersist(db, id, lots, { etat: parentEtat, baseRapport, now: nowFin })
    const resultats = villeEdictLotResultats(lots)
    await villeEdictTrace(db, id, 'shangshu', livres > 0 ? 'rapport' : 'blocage', `Exécution des lots : ${livres}/${cahierLots.length} lot(s) livré(s), ${cahierLots.length - livres} bloqué(s).`, livres > 0 ? 1 : 0).catch(() => {})
    await villeEdictTrace(db, id, 'shangshu', 'restitution', 'Rapport des lots transmis à taizi.', livres > 0 ? 1 : 0).catch(() => {})
    await villeAddMessage(db, {
      channel: 'person:taizi', personnage: 'taizi', sender: 'taizi', role: 'assistant',
      body: `Cahier n°${id} · ${livres}/${cahierLots.length} lot(s) livré(s). ${cahierLots.map(l => `${l.titre} → ${l.etat === 'livre' ? 'livré' : l.etat === 'bloque' ? 'bloqué' : l.etat}`).join(' ; ')}.`,
      kind: 'rapport', meta: { edict: { tache: id, etat: parentEtat }, tools: [] },
    }).catch(() => {})
    await syncWorkspaceState(db, { force: true }).catch(() => {})
    await villeHierarchyEnsure(db, { force: true }).catch(() => {})
    return { ok: true, id, etat: parentEtat, plan: lots, resultats, rapport }
  } finally {
    villeEdictLotsRunning.delete(cleVerrou)
  }
}

async function villeEdictLotsExecuterSafe(db, env, tacheId) {
  try { return await villeEdictLotsExecuter(db, env, tacheId) } catch { return null }
}

function villeEdictLotsPlanifier(db, env, tacheId) {
  const id = Number(tacheId)
  const cle = villeEdictCle(db, id)
  if (!Number.isFinite(id) || villeEdictLotsReprise.has(cle)) return false
  villeEdictLotsReprise.add(cle)
  // Une exécution précédente peut encore finir ses écritures après avoir marqué la tâche
  // terminée : on attend qu'elle libère son verrou au lieu de perdre la reprise.
  const tenter = n => setTimeout(async () => {
    if (villeEdictLotsRunning.has(cle) && n < 400) { tenter(n + 1); return }
    try { await villeEdictLotsExecuter(db, env, id) } catch {} finally { villeEdictLotsReprise.delete(cle) }
  }, n ? 25 : 0)
  setTimeout(() => tenter(0), 0)
  return true
}

// Traitement réel d'un cahier : reçu → découpé → attribué. Aucun modèle externe n'est
// nécessaire ; chaque ministère actif reçoit son lot avec le texte réel du cahier.
async function villeEdictRunCahier(db, env, tacheId, texte) {
  try {
    await villeEdictTrace(db, tacheId, 'taizi', 'lecture', `Taizi lit l’ordre entier (${String(texte).length} caractères) et saisit le cap.`, 1)
    await villeMarkActivity(db, 'taizi', { status: 'working', action: 'Découpage de l’ordre · tâche n°' + tacheId, detail: String(texte).slice(0, 160), kind: 'ordre', extra: { tache: tacheId } }).catch(() => {})
    const roles = await villeEdictRoles(db)
    const equipeMap = await villeEquipeMap(db)
    const zStarted = Date.now()
    const lots = villeEdictCahierLots(texte, roles, equipeMap)
    await sql(db, 'UPDATE ville_edict_taches SET plan=? WHERE id=?', JSON.stringify(lots), tacheId).run()
    await villeEdictTrace(db, tacheId, 'zhongshu', 'planification', `Découpage du cahier en ${lots.length} lot(s), un par ministère actif.`, 1)
    for (const l of lots) await villeEdictTrace(db, tacheId, 'zhongshu', 'plan', `${l.titre} → ${l.role} (${l.bureau || 'bureau —'}) · ${l.nb_points} point(s) du cahier.`, 1)
    await sql(db, 'UPDATE ville_edict_taches SET etat=?,maj=? WHERE id=?', 'decoupee', Date.now(), tacheId).run()
    await villeEdictTrace(db, tacheId, 'taizi', 'decoupage', `Ordre découpé en ${lots.length} lot(s) confiés aux ministères : ${lots.map(l => `${l.role} → ${l.titre}`).join(' ; ')}`, 1)
    await villeMarkActivity(db, 'zhongshu', { status: 'done', action: 'Plan du cahier · tâche n°' + tacheId, detail: `${lots.length} lot(s) découpés`, kind: 'ordre', extra: { tache: tacheId } }).catch(() => {})
    // Menxia contrôle la conformité du découpage.
    const canTalk = new Set((await villeEdictRole(db, 'shangshu'))?.peutParlerA || [])
    const rolesOk = lots.length > 0 && lots.every(l => l.role && equipeMap.get(l.role)?.statut === 'actif' && canTalk.has(l.role) && l.titre && l.texte)
    const rolesUniques = new Set(lots.map(l => l.role)).size === lots.length
    const approuve = rolesOk && rolesUniques
    const motif = approuve
      ? `Découpage conforme : ${lots.length} lot(s), un ministère actif distinct par lot (${lots.map(l => l.role).join(', ')}), texte réel du cahier conservé, aucune troncature.`
      : `Découpage non conforme : ${lots.length} lot(s), ministères actifs distincts ${rolesUniques ? 'oui' : 'non'}, rôles autorisés ${rolesOk ? 'oui' : 'non'}.`
    await sql(db, 'UPDATE ville_edict_taches SET revue=?,revue_motif=? WHERE id=?', approuve ? 'approuve' : 'rejete', motif, tacheId).run()
    await villeEdictTrace(db, tacheId, 'menxia', approuve ? 'approbation' : 'rejet', motif, approuve ? 1 : 0)
    if (!approuve) {
      await sql(db, 'UPDATE ville_edict_taches SET etat=?,rapport=?,maj=? WHERE id=?', 'bloquee', `Cahier non distribuable : ${motif}`, Date.now(), tacheId).run()
      return { ok: false, etat: 'bloquee', raison: motif }
    }
    // Shangshu attribue chaque lot à son ministère.
    const at = Date.now()
    for (const l of lots) { l.attribue = at; l.etat = 'attribue'; l.par = 'shangshu'; l.maj = at; l.historique = [{ etat: 'attribue', at }] }
    await sql(db, 'UPDATE ville_edict_taches SET plan=?,distribution=?,etat=?,resultats=?,rapport=?,maj=? WHERE id=?',
      JSON.stringify(lots), JSON.stringify(lots.map(l => l.role)), 'attribuee',
      JSON.stringify(lots.map(l => ({ role: l.role, titre: l.titre, action: 'mission', etat: 'attribue', ok: null, texte: `Lot attribué à ${l.role} (${l.bureau || 'bureau —'}) par shangshu.` }))),
      `Cahier découpé en ${lots.length} lot(s) et attribué aux ministères : ${lots.map(l => `${l.titre} → ${l.role}`).join(' ; ')}. Revue menxia : ${motif}`, at, tacheId).run()
    await villeEdictTrace(db, tacheId, 'shangshu', 'distribution', `Distribution du cahier aux ministères : ${lots.map(l => `${l.role} (${l.bureau || 'bureau —'}) → ${l.titre}`).join(' ; ')}.`, 1)
    for (const l of lots) {
      await villeEdictTrace(db, tacheId, l.role, 'attribution', `${l.titre} — ${l.nb_points} point(s) du cahier attribué(s) à ${l.role} (${l.bureau || 'bureau —'}) par shangshu.`, 1)
      await villeMarkActivity(db, l.role, { status: 'working', action: `${l.titre} · ordre n°${tacheId}`, detail: l.objectif || l.titre, kind: 'ordre', extra: { tache: tacheId, lot: l.lot } }).catch(() => {})
    }
    await villeEdictTrace(db, tacheId, 'shangshu', 'restitution', `Cahier attribué : ${lots.length}/${lots.length} lot(s) confiés aux ministères ; chaque ministère a sa part.`, 1)
    await villeMarkActivity(db, 'taizi', { status: 'done', action: 'Cahier attribué · tâche n°' + tacheId, detail: `${lots.length} lot(s) attribués aux ministères`, kind: 'ordre', extra: { tache: tacheId } }).catch(() => {})
    await villeAddMessage(db, {
      channel: 'person:taizi', personnage: 'taizi', sender: 'taizi', role: 'assistant',
      body: `Cahier n°${tacheId} découpé et attribué à ${lots.length} ministères : ${lots.map(l => `${l.titre} → ${l.role}`).join(' ; ')}.`, kind: 'rapport', meta: { edict: { tache: tacheId, etat: 'attribuee' }, tools: [] },
    }).catch(() => {})
    await syncWorkspaceState(db, { force: true }).catch(() => {})
    // Chaque ministère prend son lot immédiatement après l'attribution : une passe bornée,
    // une tâche réelle par lot, sans cycle ni réveil périodique.
    const exec = await villeEdictLotsExecuter(db, env, tacheId).catch(() => null)
    return {
      id: tacheId, etat: exec?.etat || 'attribuee', rapport: exec?.rapport || 'Cahier découpé et attribué.',
      resultats: exec?.resultats || [], plan: exec?.plan || lots,
    }
  } catch (error) {
    const message = `Traitement du cahier impossible : ${String(error?.message || error).slice(0, 240)}`
    try { await sql(db, 'UPDATE ville_edict_taches SET etat=?,rapport=?,maj=? WHERE id=?', 'bloquee', message, Date.now(), tacheId).run() } catch {}
    await villeEdictTrace(db, tacheId, 'taizi', 'erreur', message, 0).catch(() => {})
    return { id: tacheId, etat: 'bloquee', rapport: message, resultats: [], plan: [] }
  }
}

// Plan et revue attendent du JSON brut : pas de lissage en prose.
// Budget de sortie propre au plan : le raisonnement des modèles deepseek-flash
// consomme une partie du quota avant le JSON, 1600 tokens ne suffisent pas.
const EDICT_PLAN_MAX_TOKENS = 4096
const villeEdictRunning = globalThis.__villeEdictEnCours ||= new Set()

async function villeEdictRunSafe(db, env, tacheId, texte) {
  const cle = villeEdictCle(db, tacheId)
  if (villeEdictRunning.has(cle)) return null
  villeEdictRunning.add(cle)
  try { return await villeEdictRun(db, env, tacheId, texte) }
  finally { villeEdictRunning.delete(cle) }
}

async function villeEdictJsonModel(env, ch, question, context, opts = {}) {
  const sys = `Tu es ${ch.name}, ${ch.role}. ${ch.temperament} ${ch.speech} ${ch.instruction} Tu ne mens jamais et tu cites uniquement les faits réels fournis.`
  let maxTokens = Math.max(256, Number(opts.maxTokens ?? EDICT_PLAN_MAX_TOKENS) || EDICT_PLAN_MAX_TOKENS)
  const attendreJson = opts.json !== false
  const appel = async budget => {
    if (env?.VILLE_MODEL) {
      const r = await env.VILLE_MODEL({ personnage: ch, system: sys, history: [], question, context, maxTokens: budget })
      const text = String(r?.text || '').trim()
      if (!text) return { text: '', empty: true, model: r?.model || ch.model || 'auto' }
      return { text, model: r?.model || ch.model || 'auto' }
    }
    if (env?.GATEWAY) {
      const lines = []
      if (context) lines.push('Faits réels disponibles :', context)
      lines.push('Message du propriétaire : ' + question)
      const prompt = `Tu es ${ch.name}, ${ch.role}. ${ch.temperament} ${ch.speech} ${ch.instruction} Réponds uniquement en JSON valide, sans texte autour et sans balises Markdown.\n\n` + lines.join('\n')
      const r = await env.GATEWAY(ch.profile ?? 0, [{ role: 'user', content: prompt.slice(-6000) }], { session: 'ville-' + ch.id, agent: ch.id, maxTokens: budget })
      if (!r?.ok) {
        let detail = ''
        try { const e = await r.json(); detail = String(e?.error?.message || (typeof e?.error === 'string' ? e.error : '')).trim().slice(0, 240) } catch {}
        throw Object.assign(Error(detail || 'Modèle HTTP ' + (r?.status ?? '?')), { status: 502 })
      }
      const data = await r.json()
      const text = String(data?.choices?.[0]?.message?.content || '').trim()
      if (!text) return { text: '', empty: true, model: data?.model || ch.model || 'auto' }
      return { text, model: data?.model || ch.model || 'auto' }
    }
    const r = await villeModel(env, ch, [], question, context, { raw: true, maxTokens: budget })
    return { text: String(r?.text || '').trim(), model: r?.model || ch.model || 'auto' }
  }
  let relance = false
  while (true) {
    const res = await appel(maxTokens)
    let text = String(res?.text || '').trim()
    if (!text) {
      if (!relance) {
        relance = true
        const next = Math.min(64000, Math.max(8000, maxTokens * 2))
        maxTokens = Math.max(next, maxTokens + 1)
        continue
      }
      throw Object.assign(Error(`Réponse vide du modèle après relance (max_tokens ${maxTokens})`), { status: 502 })
    }
    if (attendreJson && villeEdictJsonStrict(text) === null) {
      if (!relance) {
        relance = true
        const next = Math.min(64000, Math.max(8000, maxTokens * 2))
        maxTokens = Math.max(next, maxTokens + 1)
        continue
      }
      const repare = villeEdictJsonReparer(text)
      if (repare) {
        let valide = false
        try { const d = JSON.parse(repare); valide = d !== null && typeof d === 'object' } catch {}
        if (valide) text = repare
      }
      if (villeEdictJsonStrict(text) === null) {
        throw Object.assign(Error(`Réponse JSON tronquée ou illisible du modèle après relance (max_tokens ${maxTokens})`), { status: 502 })
      }
    }
    return { text, model: res?.model || ch.model || 'auto' }
  }
}

// Empreinte stable d'une décision : même rôle, même question, même contexte → même clé.
function villeDecisionHash(texte) {
  let h1 = 0x811c9dc5, h2 = 0x1000193
  const s = String(texte ?? '')
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 + c + 1, 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + '-' + s.length.toString(16)
}
function villeDecisionCacheTtlSecondes() {
  try {
    const cfg = JSON.parse(files['/data/ville/bassins.json'] || '{}')
    const n = Number(cfg?.consommation?.cache_decisions_secondes)
    if (Number.isFinite(n) && n >= 0) return n
  } catch {}
  return 21600
}
async function villeDecisionCacheTable(db) {
  try {
    await sql(db, `CREATE TABLE IF NOT EXISTS ville_decision_cache (
      cle TEXT PRIMARY KEY, role TEXT, kind TEXT, empreinte TEXT, reponse TEXT NOT NULL, modele TEXT,
      at INTEGER NOT NULL, expire_at INTEGER, hits INTEGER NOT NULL DEFAULT 0)`).run()
  } catch {}
}

async function villeEdictModel(db, env, tache, roleId, question, context, kind = 'edict', opts = {}) {
  const role = EDICT_ALIAS(roleId)
  const ch = await getPersonnage(db, role)
  if (!ch) return { ok: false, error: 'Rôle inconnu : ' + roleId, text: '' }
  const started = Date.now()
  const actionLabel = `${villeEdictActionLabels[kind] || kind}${tache ? ' · tâche n°' + tache : ''}`
  const bureau = opts.bureau || ch.office || null
  const tool = tache ? `tache-${tache}` : 'edict'
  const inputBase = { role, tache: tache ?? null, question: String(question).slice(0, 300), ...(opts.tacheAgent != null ? { tache_agent: Number(opts.tacheAgent) } : {}), ...(opts.zone ? { zone: String(opts.zone) } : {}) }
  await villeMarkActivity(db, ch.id, { status: 'working', action: actionLabel, detail: String(question).slice(0, 200), kind: 'edict', extra: { tache: tache ?? null, ...(opts.tacheAgent != null ? { tache_agent: Number(opts.tacheAgent) } : {}) } }).catch(() => {})
  try {
    const droit = await villeDroitsVerifier(db, ch.id, 'edict', { contexte: `Édict ${kind}${tache ? ' · tâche n°' + tache : ''}`, par: ch.id, sansBudget: Boolean(opts.sansBudget) })
    if (!droit.ok) {
      await villeBudgetEnregistrerExecution(db, {
        personnage: ch.id, kind, tool, input: inputBase, output: droit.motif, ok: false,
        at: started, ms: Date.now() - started, bureau, cout: 0, facturer: false, detail: 'droit vérifié',
      }).catch(() => null)
      if (tache) await villeEdictTrace(db, tache, ch.id, 'refus', droit.motif, 0).catch(() => {})
      await villeMarkActivity(db, ch.id, { status: 'blocked', action: actionLabel, detail: droit.motif, ok: false, kind: 'edict', extra: { tache: tache ?? null, ok: false } }).catch(() => {})
      return { ok: false, text: droit.motif, error: droit.motif, ch, execution: null }
    }
    // Cache persistant des décisions déjà prises : même rôle + même question + même contexte
    // → la réponse modèle réelle est réutilisée sans nouvel appel réseau. Le contexte changeant
    // (zone, mesures, tâches, état) change l'empreinte et redemande une décision.
    const ctxCycle = globalThis.__villeEdictCycleContexte || null
    const cacheable = opts.cache !== false && kind !== 'chat'
    let cleCache = null
    if (cacheable) {
      await villeDecisionCacheTable(db)
      cleCache = villeDecisionHash(JSON.stringify([role, kind, ch.role || '', ch.instruction || '', String(question || ''), String(context || ''), Number(opts.maxTokens) || 0]))
      let row = null
      try { row = await sql(db, 'SELECT * FROM ville_decision_cache WHERE cle=?', cleCache).first() } catch {}
      if (row && String(row.reponse || '').trim() && (!row.expire_at || Number(row.expire_at) > Date.now())) {
        try { await sql(db, 'UPDATE ville_decision_cache SET hits=COALESCE(hits,0)+1 WHERE cle=?', cleCache).run() } catch {}
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind, tool, input: { ...inputBase, modele: row.modele || ch.model || 'cache', cache: true }, output: String(row.reponse).slice(0, 900), ok: true,
          at: started, ms: Date.now() - started, bureau, cout: 0, facturer: false, detail: 'décision en cache — contexte identique, aucun appel modèle',
        }).catch(() => null)
        await villeMarkActivity(db, ch.id, { status: 'done', action: actionLabel, detail: row.reponse, kind: 'edict', extra: { tache: tache ?? null, ok: true, modele: row.modele || null, cache: true } }).catch(() => {})
        return { ok: true, text: row.reponse, model: row.modele || ch.model || 'cache', cache: true, ch, execution: ex ? { id: ex.id, cout: ex.cout, bureau: ex.bureau } : null }
      }
    }
    // Quota serré ou budget de jetons atteint : un seul appel modèle par cycle, daté.
    if (ctxCycle) {
      if (ctxCycle.budgetEpuise) {
        const iso = new Date().toISOString()
        const message = `Échec daté ${iso} : quota de jetons atteint (${ctxCycle.jetonsUtilises ?? '—'}/${ctxCycle.budgetJetons ?? '—'}) — prochain essai à ${ctxCycle.prochainEssaiTexte || '—'}. Aucun appel modèle, aucune décision inventée.`
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind, tool, input: { ...inputBase, modele: ch.model || 'auto' }, output: message.slice(0, 900), ok: false,
          at: started, ms: Date.now() - started, bureau, cout: 0, facturer: false, detail: 'budget de jetons atteint — appel non effectué',
        }).catch(() => null)
        if (tache) await villeEdictTrace(db, tache, ch.id, 'echec', message, 0).catch(() => {})
        await villeMarkActivity(db, ch.id, { status: 'blocked', action: actionLabel, detail: message, ok: false, kind: 'edict', extra: { tache: tache ?? null, ok: false, differe: true } }).catch(() => {})
        return { ok: false, text: message, error: message, ch, execution: ex ? { id: ex.id, cout: ex.cout, bureau: ex.bureau } : null, differe: true, quota: true }
      }
      if ((ctxCycle.appels || 0) >= ctxCycle.maxAppels) {
        const iso = new Date().toISOString()
        const message = `Échec daté ${iso} : quota serré — un seul appel modèle par cycle, l'appel ${ch.id} est différé au prochain cycle. Aucune décision n'est inventée.`
        const ex = await villeBudgetEnregistrerExecution(db, {
          personnage: ch.id, kind, tool, input: { ...inputBase, modele: ch.model || 'auto' }, output: message.slice(0, 900), ok: false,
          at: started, ms: Date.now() - started, bureau, cout: 0, facturer: false, detail: 'quota serré — un seul appel modèle par cycle, appel différé',
        }).catch(() => null)
        if (tache) await villeEdictTrace(db, tache, ch.id, 'echec', message, 0).catch(() => {})
        await villeMarkActivity(db, ch.id, { status: 'blocked', action: actionLabel, detail: message, ok: false, kind: 'edict', extra: { tache: tache ?? null, ok: false, differe: true } }).catch(() => {})
        return { ok: false, text: message, error: message, ch, execution: ex ? { id: ex.id, cout: ex.cout, bureau: ex.bureau } : null, differe: true, quotaSerre: true }
      }
      ctxCycle.appels = (ctxCycle.appels || 0) + 1
    }
    const res = ['zhongshu', 'menxia'].includes(role)
      ? await villeEdictJsonModel(env, ch, question, context, { maxTokens: opts.maxTokens ?? EDICT_PLAN_MAX_TOKENS, json: opts.json !== false && (kind === 'planification' || kind === 'revue' || role === 'menxia') })
      : await villeModel(env, ch, [], question, context, { raw: Boolean(opts.raw), ...(opts.maxTokens != null ? { maxTokens: Number(opts.maxTokens) } : {}) })
    const modelUsed = res.model || ch.model || 'auto'
    if (cacheable && cleCache && String(res.text || '').trim()) {
      const ttl = villeDecisionCacheTtlSecondes()
      const expireAt = Date.now() + ttl * 1000
      try {
        await sql(db, `INSERT INTO ville_decision_cache(cle,role,kind,empreinte,reponse,modele,at,expire_at,hits) VALUES(?,?,?,?,?,?,?,?,0)
          ON CONFLICT(cle) DO UPDATE SET reponse=excluded.reponse, modele=excluded.modele, at=excluded.at, expire_at=excluded.expire_at`,
          cleCache, ch.id, kind, cleCache, String(res.text), modelUsed, Date.now(), expireAt).run()
      } catch {}
    }
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind, tool, input: { ...inputBase, modele: modelUsed }, output: String(res.text).slice(0, 900), ok: true,
      at: started, ms: Date.now() - started, bureau, cout: opts.sansBudget ? 0 : null, facturer: !opts.sansBudget,
      detail: opts.detail || (opts.tacheAgent != null ? 'appel modèle pour livrable' : 'appel modèle Édict'),
    }).catch(() => null)
    await villeMarkActivity(db, ch.id, { status: 'done', action: actionLabel, detail: res.text, kind: 'edict', extra: { tache: tache ?? null, ok: true, modele: modelUsed } }).catch(() => {})
    return { ok: true, text: res.text, model: modelUsed, ch, execution: ex ? { id: ex.id, cout: ex.cout, bureau: ex.bureau } : null }
  } catch (error) {
    const iso = new Date(started).toISOString()
    const message = `Échec daté ${iso} : ${String(error?.message || error).slice(0, 200)}`
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind, tool, input: { ...inputBase, modele: ch.model || 'auto' }, output: message, ok: false,
      at: started, ms: Date.now() - started, bureau, cout: opts.sansBudget ? 0 : null, facturer: !opts.sansBudget, detail: 'appel modèle Édict en échec',
    }).catch(() => null)
    if (tache) await villeEdictTrace(db, tache, ch.id, 'echec', message, 0).catch(() => {})
    await villeMarkActivity(db, ch.id, { status: 'blocked', action: actionLabel, detail: message, ok: false, kind: 'edict', extra: { tache: tache ?? null, ok: false } }).catch(() => {})
    return { ok: false, text: message, error: message, ch, execution: ex ? { id: ex.id, cout: ex.cout, bureau: ex.bureau } : null }
  }
}

// Création réelle : agent, sous-agent ou robot, avec plafonds, coût en ₳ et budget par bureau.
async function villeEdictCreate(db, env, { type = 'agent', nom = '', role = '', directive = '', bureau = '', parent = null, par = 'libu_hr', tache = null, texte = '', recrutementId = null, roleMesure = null } = {}) {
  type = ['agent', 'sous-agent', 'robot'].includes(type) ? type : 'agent'
  const rules = await villeEdictRules(db)
  const org = villeOrg()
  // Le plafond compte les agents actifs, pas les personnages retirés : même mesure que
  // le diagnostic des besoins (villeAutonomieBesoins), pour que la décision et la
  // commande de création ne se contredisent plus.
  const allChars = await getPersonnages(db)
  const agentsCount = allChars.filter(c => c.kind !== 'robot' && estAgentActif(c)).length
  const robotsCount = Number((await sql(db, "SELECT COUNT(*) n FROM ville_edict_robots WHERE statut!='retire'").first())?.n || 0)
  const capAgents = Number.isFinite(Number(rules.plafondAgents)) ? Number(rules.plafondAgents) : 0
  const capRobots = Number.isFinite(Number(rules.plafondRobots)) ? Number(rules.plafondRobots) : 0
  const budget = Number.isFinite(Number(rules.budgetParBureau)) ? Number(rules.budgetParBureau) : 0
  const coutRule = type === 'robot' ? rules.coutRobot : type === 'sous-agent' ? rules.coutSousAgent : rules.coutAgent
  const cost = Number.isFinite(Number(coutRule)) ? Number(coutRule) : 0
  const refuse = async (message, status = 409) => {
    if (tache) await villeEdictTrace(db, tache, par || 'libu_hr', 'refus', message, 0).catch(() => {})
    return { ok: false, status, message }
  }
  if (par) {
    const actor = await getPersonnage(db, par)
    if (!actor) return refuse(`Auteur inconnu : ${par}.`, 404)
  }
  if (type === 'robot' && robotsCount >= capRobots) return refuse(`Plafond de robots atteint (${robotsCount}/${capRobots}).`, 409)
  if (type !== 'robot' && agentsCount >= capAgents) return refuse(`Plafond d'agents atteint (${agentsCount}/${capAgents}).`, 409)
  let office = org.bureaux.some(b => b.id === bureau) ? bureau : null
  if (!office && parent) { const p = await getPersonnage(db, parent); if (org.bureaux.some(b => b.id === p?.office)) office = p.office }
  if (!office && par) { const a = await getPersonnage(db, par); if (org.bureaux.some(b => b.id === a?.office)) office = a.office }
  office ||= org.bureaux[0]?.id || 'mairie'
  const b = org.bureaux.find(x => x.id === office)
  // Le budget du bureau est un compteur de dépense : une création n'est jamais refusée pour budget.
  const spent = Number((await sql(db, 'SELECT COALESCE(SUM(cout),0) c FROM ville_depenses WHERE bureau=?', office).first())?.c || 0)
  const now = Date.now()
  if (type === 'robot') {
    const name = String(nom || '').trim().slice(0, 60) || `Robot-${robotsCount + 1}`
    const fonction = String(role || directive || texte || 'Assistant de la ville').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Assistant de la ville'
    const ins = await sql(db, 'INSERT INTO ville_edict_robots(nom,fonction,statut,cout,cree_par,bureau,tache,at) VALUES(?,?,?,?,?,?,?,?)',
      name, fonction, 'actif', cost, par || 'gongbu', office, tache, now).run()
    const cible = 'robot-' + ins.meta.last_row_id
    const cre = await sql(db, 'INSERT INTO ville_edict_creations(type,cible,nom,bureau,parent,cout,par,tache,at) VALUES(?,?,?,?,?,?,?,?,?)',
      'robot', cible, name, office, par || 'gongbu', cost, par || 'gongbu', tache, now).run()
    await villeBudgetDebiter(db, { agent: cible, bureau: office, type: 'creation', ref: 'creation:' + cre.meta.last_row_id, tache, cout: cost, at: now, detail: 'Création robot · ' + name }).catch(() => null)
    const message = `Robot « ${name} » fabriqué par ${par || 'gongbu'} · fonction : ${fonction} · statut : actif · coût ${cost} ₳ · bureau ${b?.label || office}.`
    return { ok: true, message, cible, cout: cost, budgetRestant: Math.max(0, budget - spent - cost), robot: { id: cible, nom: name, fonction, statut: 'actif', cout: cost, cree_par: par || 'gongbu', bureau: office, tache, at: now } }
  }
  if (!parent && type === 'sous-agent') parent = 'taizi'
  if (parent) { const p = await getPersonnage(db, parent); if (!p) return refuse(`Parent inconnu : ${parent}.`, 404) }
  const baseName = (String(nom || '').trim() || role || (type === 'sous-agent' ? 'Sous-agent' : 'Agent')).slice(0, 40)
  let id = villeEdictSlug(baseName), suffix = 1
  while (await sql(db, 'SELECT 1 FROM ville_personnages WHERE id=?', id).first()) id = villeEdictSlug(baseName).slice(0, 12) + '-' + (++suffix)
  // Une seule mission par agent : on ne crée jamais un doublon de mission déjà portée.
  const missionLabel = String(role || (type === 'sous-agent' ? 'Sous-agent' : 'Agent créé')).slice(0, 120)
  const missionCode = villeEquipeSlug(role || baseName)
  const missionClash = await sql(db, 'SELECT agent FROM ville_equipe WHERE mission=? AND agent<>?', missionCode, id).first()
  if (missionClash) return refuse(`Mission « ${missionLabel} » (${missionCode}) déjà portée par ${missionClash.agent} : un seul agent par mission, aucune création en double.`, 409)
  const maxProfile = Number((await sql(db, "SELECT COALESCE(MAX(CAST(json_extract(data,'$.profile') AS INTEGER)),0) p FROM ville_personnages").first())?.p || 0)
  const profile = Math.min(95, maxProfile + 1)
  const direct = String(directive || `Agent créé par ${par || 'libu_hr'} pour la tâche ${tache ? 'n°' + tache : 'de la ville'}.`).replace(/\s+/g, ' ').trim().slice(0, 500)
  const data = {
    id, name: baseName, role: role || (type === 'sous-agent' ? 'Sous-agent' : 'Agent créé'), office, chef: false,
    actif: true, retire: false, mission: missionCode, missionLabel, objectifMission: direct,
    parent: parent || null, kind: type, createdBy: par || 'libu_hr', createdAt: now,
    temperament: `Créé pour la mission confiée${parent ? ' par ' + parent : ''}.`,
    speech: 'Direct, factuel, cite les résultats réels.',
    instruction: direct, directive: direct,
    tools: ['documents', 'production', 'factions', 'edict'], connectors: ['observations'], permissions: ['chat', 'mission'],
    shift: office === 'nuit' ? 'night' : 'day', building: b?.building || 'Mairie', room: b?.room || 'Conseil', profile,
    glyph: type === 'sous-agent' ? '↳' : '✦', model: 'auto', pack: 'ville', roleMesure: roleMesure || null,
  }
  await sql(db, 'INSERT INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)',
    id, JSON.stringify(data), 'ready', 'auto', now, now).run()
  await villeEquipeCreer(db, { agent: id, bureau: office, mission: missionCode, missionLabel, objectif: direct, motif: `Créé par ${par || 'libu_hr'} pour la tâche ${tache ? 'n°' + tache : 'de la ville'}.` }).catch(() => null)
  await villeDroitsCreerPostePourAgent(db, id, { building: data.building, room: data.room, par: par || 'libu_hr' }).catch(() => {})
  const cre = await sql(db, 'INSERT INTO ville_edict_creations(type,cible,nom,bureau,parent,cout,par,tache,at) VALUES(?,?,?,?,?,?,?,?,?)',
    type, id, baseName, office, parent || null, cost, par || 'libu_hr', tache, now).run()
  await villeBudgetDebiter(db, { agent: id, bureau: office, type: 'creation', ref: 'creation:' + cre.meta.last_row_id, tache, cout: cost, at: now, detail: `Création ${type} · ${baseName}` }).catch(() => null)
  if (!recrutementId) await villeRecrutementEnregistrerAccepte(db, { candidat: baseName, role: data.role, bureau: office, motif: direct, par: par || 'libu_hr', agent: id, tache, at: now }).catch(() => null)
  for (const canalId of ['place:conseil', 'bureau:' + office]) {
    const c = await sql(db, 'SELECT members FROM ville_canaux WHERE id=?', canalId).first()
    if (c) { const members = JSON.parse(c.members || '[]'); if (!members.includes(id)) { members.push(id); await sql(db, 'UPDATE ville_canaux SET members=? WHERE id=?', JSON.stringify(members), canalId).run() } }
  }
  if (parent) {
    await villeAddMessage(db, { channel: 'person:' + parent, personnage: parent, sender: 'libu_hr', role: 'assistant', body: `${baseName} (${type === 'sous-agent' ? 'sous-agent' : 'agent'}) enregistré par libu_hr : ${direct.slice(0, 200)}`, kind: 'sous-agent', meta: { agent: id, parent, cout: cost } }).catch(() => {})
    await sql(db, 'INSERT INTO ville_memoire(personnage,body,kind,at,source) VALUES(?,?,?,?,?)', parent, `Sous-agent créé : ${baseName} (${id}) — ${direct.slice(0, 200)}`, 'longue', now, 'libu_hr').run()
  }
  const reste = Math.max(0, budget - spent - cost)
  const message = `${type === 'sous-agent' ? 'Sous-agent' : 'Agent'} « ${baseName} » enregistré par libu_hr (id ${id}, bureau ${b?.label || office}${parent ? ', parent ' + parent : ''}) · coût ${cost} ₳ · reste ${reste} ₳ sur le bureau.`
  return { ok: true, message, cible: id, cout: cost, budgetRestant: reste, agent: { id, name: baseName, role: data.role, office, parent: parent || null, directive: direct } }
}

async function villeEdictExecuteCreation(db, env, { item, tacheId, par, texte }) {
  return villeEdictCreate(db, env, {
    type: item.action === 'creer_robot' ? 'robot' : item.action === 'creer_sous_agent' ? 'sous-agent' : 'agent',
    nom: item.nom, role: item.titre, directive: item.directive || item.consigne || texte,
    bureau: item.bureau, parent: item.parent || (item.action === 'creer_sous_agent' ? 'taizi' : null),
    par: item.action === 'creer_robot' ? par : 'libu_hr', tache: tacheId, texte,
  })
}

// Contrôle des chiffres d'un rapport : chaque nombre doit être retrouvé dans une
// livraison ou une trace déterministe de la tâche en cours, avec sa zone réelle.
// Un nombre absent ou rattaché à une autre zone fait rejeter le texte du modèle.
function villeEdictNorm(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function villeEdictNumberTokens(text) {
  const out = []
  const re = /\d+(?:[\s\u00a0\u202f'’]\d{3})*(?:[.,]\d+)?/g
  const s = String(text || '')
  let m
  while ((m = re.exec(s))) {
    out.push({
      raw: m[0], index: m.index,
      norm: m[0].replace(/[\s\u00a0\u202f'’]/g, '').replace(',', '.'),
    })
  }
  return out
}

function villeEdictReportZoneList() {
  const names = new Set()
  try {
    const release = JSON.parse(files['/data/it-release.json'])
    for (const row of release.rows || []) if (row.name) names.add(String(row.name))
  } catch {}
  try { for (const entry of villeAtlasZoneCatalog()) if (entry.zone?.label) names.add(String(entry.zone.label)) } catch {}
  return [...names].map(label => {
    const norm = villeEdictNorm(label)
    const keys = new Set([norm])
    for (const word of norm.split(/[^a-z0-9]+/).filter(Boolean)) if (word.length >= 5) keys.add(word.slice(0, 5))
    return { label, keys: [...keys] }
  })
}

function villeEdictReportAudit(text, { livraisons = [], trace = [], counts = [] } = {}) {
  const allowed = new Set()
  for (const n of counts) allowed.add(String(n))
  for (const tok of villeEdictNumberTokens(new Date().toISOString())) allowed.add(tok.norm)
  const byValue = new Map()
  for (const l of livraisons) {
    const light = {
      id: l.id, value: l.value, unit: l.unit, measuredAt: l.measuredAt,
      source: { name: l.source?.name, dataset: l.source?.dataset },
      zone: { label: l.zone?.label, country: l.zone?.country, region: l.zone?.region, code: l.zone?.code },
    }
    for (const tok of villeEdictNumberTokens(JSON.stringify(light))) allowed.add(tok.norm)
    if (l.value === null || l.value === undefined) continue
    const label = l.zone?.label || l.zone?.region || l.zone?.country
    if (!label) continue
    const key = String(l.value)
    if (!byValue.has(key)) byValue.set(key, new Set())
    byValue.get(key).add(villeEdictNorm(label))
  }
  for (const x of trace) for (const tok of villeEdictNumberTokens(x.detail || '')) allowed.add(tok.norm)
  const zones = villeEdictReportZoneList()
  const str = String(text || '')
  const invalid = []
  for (const tok of villeEdictNumberTokens(str)) {
    if (!allowed.has(tok.norm)) { invalid.push({ token: tok.raw, reason: 'absent' }); continue }
    const expected = byValue.get(tok.norm)
    if (!expected || !zones.length) continue
    // Contexte : la phrase qui contient le nombre.
    const before = str.slice(0, tok.index)
    const start = Math.max(before.lastIndexOf('\n') + 1, before.lastIndexOf('.') + 1, before.lastIndexOf(';') + 1, before.lastIndexOf('!') + 1, before.lastIndexOf('?') + 1)
    const after = str.slice(tok.index + tok.raw.length)
    const ends = ['\n', '.', ';', '!', '?'].map(c => after.indexOf(c)).filter(i => i >= 0)
    const end = tok.index + tok.raw.length + (ends.length ? Math.min(...ends) : after.length)
    const ctx = villeEdictNorm(str.slice(start, end))
    const rel = tok.index - start
    let nearest = null
    for (const z of zones) for (const key of z.keys) {
      let at = ctx.indexOf(key)
      while (at >= 0) {
        const dist = Math.abs(at - rel)
        if (!nearest || dist < nearest.dist) nearest = { dist, label: z.label }
        at = ctx.indexOf(key, at + 1)
      }
    }
    if (!nearest) continue
    const want = villeEdictNorm(nearest.label)
    const okZone = [...expected].some(z => z === want || z.includes(want) || want.includes(z))
    if (!okZone) invalid.push({ token: tok.raw, reason: 'zone', attendu: [...expected], trouve: nearest.label })
  }
  return { ok: invalid.length === 0, invalid }
}

// Rapport de repli : uniquement les livraisons réelles de la tâche, avec leur zone.
function villeEdictSafeReport(resultats) {
  if (!resultats.length) return 'Aucun résultat réel dans la trace de cette tâche.'
  const lignes = resultats.map((r, i) => {
    const livs = Array.isArray(r.livraisons) ? r.livraisons : []
    const etat = r.ok ? 'réussi' : 'échec'
    if (livs.length) {
      const mesures = livs.map(l => `${l.value} ${l.unit} (${l.zone?.label || l.zone?.region || l.zone?.country || 'zone inconnue'})`).join(' ; ')
      return `${i + 1}. ${r.role} · ${r.titre} : ${etat} — ${mesures}.`
    }
    if (etat === 'échec') return `${i + 1}. ${r.role} · ${r.titre} : échec — voir la trace de la tâche.`
    return `${i + 1}. ${r.role} · ${r.titre} : réussi — aucun chiffre livré dans la trace pour cette sous-tâche.`
  })
  return `Rapport compilé depuis la trace réelle de la tâche (tout chiffre hors livraison ou hors exécution est écarté) :\n${lignes.join('\n')}`
}

async function villeEdictReportFacts(db, tacheId, resultats, plan) {
  const dbLivs = (await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at FROM ville_livraisons WHERE tache=?', tacheId).all()).results
    .map(l => ({ id: l.id, theme: l.theme, value: l.valeur, unit: l.unite, zone: JSON.parse(l.zone || '{}'), measuredAt: l.mesure_le, source: JSON.parse(l.source || '{}'), fichier: l.fichier, at: l.at }))
  const livraisons = [...resultats.flatMap(r => Array.isArray(r.livraisons) ? r.livraisons : []), ...dbLivs]
  const traceRows = (await sql(db, 'SELECT role,action,detail,ok FROM ville_edict_trace WHERE tache=?', tacheId).all()).results
    .filter(x => ['livraison', 'distribution', 'rapport', 'refus'].includes(x.action) || String(x.action || '').startsWith('creer_'))
  const reussies = resultats.filter(r => r.ok).length
  const bloquees = resultats.length - reussies
  const livrees = resultats.filter(r => Array.isArray(r.livraisons) && r.livraisons.length > 0).length
  return {
    livraisons,
    trace: traceRows,
    counts: [tacheId, resultats.length, reussies, plan.length, bloquees, livrees],
  }
}

async function villeEdictMissionDeposer(db, { tacheId, index = 0, item, role, ch = null, equipeRoles = null, taskId = null, contenu, kind = 'livrable-mission', modele = null, executionModele = null, coutModele = null, executionLivraison = null, coutLivraison = null, outils = [], extrait = '', forceUnique = false } = {}) {
  const eq = (equipeRoles?.get ? equipeRoles.get(role) : null) || {}
  const bureau = eq.bureau || ch?.office || 'mairie'
  const org = villeOrg()
  const bureauLabel = org.bureaux.find(b => b.id === bureau)?.label || bureau
  const nom = ch?.name || role
  const titre = String(item?.titre || role).trim().slice(0, 160)
  const code = `${tacheId}-${index + 1}`
  const zone = { key: `ZZ:mission:${code}`, type: 'mission', scope: 'mission', code, label: titre || ('Mission ' + code), title: titre || ('Mission ' + code) }
  const nomFichier = `mission-${tacheId}-${index + 1}-${villeEdictSlug(role)}.md`
  const fichierAttendu = `${villeDroitsSlug(bureau)}/${nomFichier}`
  const at = Date.now()
  const iso = new Date(at).toISOString()
  // Une livraison déjà consommée ou rattachée à une autre tâche n'est jamais réécrite :
  // chaque tentative réelle reçoit son propre identifiant de livraison.
  const baseDeliveryId = `mission-${tacheId}-${index + 1}-${villeEdictSlug(role)}`
  let deliveryId = baseDeliveryId
  try {
    const deja = await sql(db, 'SELECT id,tache_agent FROM ville_livraisons WHERE id=?', baseDeliveryId).first()
    const consommee = deja ? await sql(db, "SELECT 1 AS n FROM ville_taches_agents WHERE etat='terminee' AND livraison LIKE ?", `%${baseDeliveryId}%`).first() : null
    const autreTache = Boolean(deja && taskId != null && Number(deja.tache_agent) !== Number(taskId))
    if (forceUnique || (deja && (autreTache || consommee))) {
      const suffixe = `-t${taskId ?? 'x'}-${at}`
      deliveryId = baseDeliveryId + suffixe
      for (let n = 1; await sql(db, 'SELECT 1 FROM ville_livraisons WHERE id=?', deliveryId).first(); n++) deliveryId = baseDeliveryId + suffixe + '-' + n
    }
  } catch {}
  const sourceObj = {
    name: `Livrable mission n°${tacheId} · ${titre}`.slice(0, 200), dataset: 'livrable de mission (OUTBOX)',
    file: fichierAttendu, releve: iso.slice(0, 10),
  }
  const texte = String(contenu || '').replace(/\s+$/, '')
  const outbox = await villeOutboxDeposer(db, {
    bureau, nom: nomFichier, contenu: (texte || '# Livrable vide') + '\n', type: 'text/markdown; charset=utf-8',
    agent: role, agentNom: nom, tache: tacheId, zone,
    mesure: { unite: EDICT_MISSION_UNITE, modele, execution_id: executionModele },
    source: sourceObj, sourceId: `mission:${taskId || code}`, livraisonId: deliveryId, at,
  })
  sourceObj.file = outbox.fichier
  sourceObj.url = outbox.url
  const coutTotal = (Number(coutModele) || 0) + (Number(coutLivraison) || 0)
  const contenuJson = {
    kind, ordre: tacheId, tache_agent: taskId, titre,
    consigne: item?.consigne || '', objectif: item?.objectif || '', livrable_attendu: item?.livrable || '',
    agent: role, bureau, modele: modele || null,
    execution_modele: executionModele, cout_modele: coutModele,
    execution_livraison: executionLivraison, cout_livraison: coutLivraison, cout_total: coutTotal,
    outils: Array.isArray(outils) ? outils : [],
    outbox_id: outbox.id, fichier: outbox.fichier, url_outbox: outbox.url,
    extrait: String(extrait || '').slice(0, 2000),
  }
  await sql(db, `INSERT OR REPLACE INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at,contenu)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    deliveryId, 'mission', JSON.stringify(zone), 1, EDICT_MISSION_UNITE, iso,
    JSON.stringify(sourceObj), bureau, role, tacheId, taskId, outbox.fichier, at, JSON.stringify(contenuJson)).run()
  return {
    outbox, deliveryId, fichier: outbox.fichier, zone, sourceObj, bureau, bureauLabel, nom, titre, at, iso, coutTotal,
    liv: { id: deliveryId, value: 1, unit: EDICT_MISSION_UNITE, zone, source: sourceObj, agent: role, bureau, measuredAt: iso, fichier: outbox.fichier },
  }
}

function villeEdictMissionDocBlocage({ tacheId, index = 0, titre, role, nom, bureauLabel, taskId, motifDate, dateIso, outilsTexte = 'aucun', facts = [], consigne = '', item = null, blocage = null }) {
  const lignes = [
    `# Livrable de mission · ${titre}`,
    '',
    `- Ordre : n°${tacheId} · sous-tâche ${index + 1}`,
    `- Ministère : ${nom} (${role}, ${bureauLabel})`,
    `- Tâche agent : ${taskId ? 'n°' + taskId : 'non créée'}`,
    `- Date : ${dateIso}`,
    `- Statut : bloqué — livrable de traçabilité, aucun texte du modèle inventé`,
    '',
    '## Ce qui manque',
    '',
    `- ${motifDate}`,
  ]
  if (blocage?.etat === 'bloquee' && blocage?.motif) lignes.push(`- Blocage déjà enregistré en base : ${String(blocage.motif).slice(0, 500)}${blocage.fin ? ' (depuis le ' + new Date(Number(blocage.fin)).toISOString() + ')' : ''}`)
  lignes.push('', '## Ce qui a été vérifié', '', `- Outils réellement appelés : ${outilsTexte}`, `- Consigne : ${consigne || titre}`, `- Livrable attendu : ${item?.livrable || titre}`)
  if (facts.length) lignes.push('', 'Faits réels retournés par les outils :', ...facts.slice(0, 12).map(f => `- ${String(f).slice(0, 800)}`))
  lignes.push('', "Aucune donnée absente n'a été inventée.")
  return lignes.join('\n')
}

async function villeEdictMissionDeposerBlocage(db, { tacheId, index = 0, item, role, ch = null, equipeRoles = null, taskId = null, motif, at = Date.now(), outils = [], outilsTexte = 'aucun', facts = [], consigne = '', blocage = null } = {}) {
  const eq = (equipeRoles?.get ? equipeRoles.get(role) : null) || {}
  const bureau = eq.bureau || ch?.office || 'mairie'
  const org = villeOrg()
  const bureauLabel = org.bureaux.find(b => b.id === bureau)?.label || bureau
  const nom = ch?.name || role
  const titre = String(item?.titre || role).trim().slice(0, 160)
  const iso = new Date(at).toISOString()
  const motifDate = /^Échec daté/.test(String(motif || '')) ? String(motif) : `Échec daté ${iso} : ${String(motif || 'échec inconnu')}`
  const doc = villeEdictMissionDocBlocage({ tacheId, index, titre, role, nom, bureauLabel, taskId, motifDate, dateIso: iso, outilsTexte, facts, consigne, item, blocage })
  try {
    const dep = await villeEdictMissionDeposer(db, {
      tacheId, index, item: { ...(item || {}), titre }, role, ch, equipeRoles, taskId,
      contenu: doc, kind: 'livrable-mission-blocage', outils, extrait: doc.slice(0, 2000),
    })
    return { dep, motifDate, iso }
  } catch (error) {
    return { dep: null, motifDate: `${motifDate} · dépôt OUTBOX impossible : ${String(error?.message || error).slice(0, 160)}`, iso }
  }
}

// Une sous-tâche de mission non ATLAS produit un vrai livrable : tâche d'agent réelle,
// outils réels, appel du modèle du ministère, fichier OUTBOX et livraison liée.
// En cas d'échec (modèle vide/illisible/JSON coupé, tâche bloquée, création impossible),
// un fichier OUTBOX daté dit ce qui manque et ce qui a été vérifié : aucun ministère sans livrable.
async function villeEdictMissionExecuter(db, env, { tacheId, item, index = 0, role, ch, consigne, texte, equipeRoles, now = Date.now() } = {}) {
  const t0 = now
  const eq = (equipeRoles?.get ? equipeRoles.get(role) : null) || {}
  const bureau = eq.bureau || ch?.office || 'mairie'
  const org = villeOrg()
  const bureauLabel = org.bureaux.find(b => b.id === bureau)?.label || bureau
  const nom = ch?.name || role
  const titre = String(item?.titre || role).trim().slice(0, 160)
  const code = `${tacheId}-${index + 1}`
  const zone = { key: `ZZ:mission:${code}`, type: 'mission', scope: 'mission', code, label: titre || ('Mission ' + code), title: titre || ('Mission ' + code) }
  const nomFichier = `mission-${tacheId}-${index + 1}-${villeEdictSlug(role)}.md`
  const fichierAttendu = `${villeDroitsSlug(bureau)}/${nomFichier}`
  const deliveryId = `mission-${tacheId}-${index + 1}-${villeEdictSlug(role)}`
  let taskId = null
  let toolRun = { facts: [], tools: [], refusals: [] }
  const outilsMeta = () => (toolRun.tools || []).map(t => ({ connector: t.connector, ok: Boolean(t.ok), rows: t.rows ?? null, summary: t.summary || '' }))
  const outilsTexte = () => (toolRun.tools || []).map(t => `${t.connector} (${t.ok ? 'ok' : 'échec'})`).join(', ') || 'aucun'
  const fail = async (motif, { at = Date.now(), taskId: tid = taskId, blocage = null, markBlocked = false } = {}) => {
    const iso = new Date(at).toISOString()
    const motifDate = /^Échec daté/.test(String(motif || '')) ? String(motif) : `Échec daté ${iso} : ${String(motif || 'échec inconnu')}`
    if (markBlocked && tid) await villeTacheAgentMarquerBloquee(db, tid, motifDate.slice(0, 500), { now: at }).catch(() => {})
    const fb = await villeEdictMissionDeposerBlocage(db, {
      tacheId, index, item, role, ch, equipeRoles, taskId: tid || null, motif: motifDate, at,
      outils: outilsMeta(), outilsTexte: outilsTexte(), facts: toolRun.facts || [], consigne, blocage,
    })
    const dep = fb.dep
    if (dep) await villeEdictTrace(db, tacheId, role, 'livraison', `${titre} — livrable de traçabilité (bloqué le ${iso}) : OUTBOX ${dep.fichier} · livraison ${dep.deliveryId}${tid ? ' · tâche agent n°' + tid : ''} · ${motifDate}`.slice(0, 900), 0).catch(() => {})
    await villeEdictTrace(db, tacheId, role, 'blocage', `${titre} — bloqué le ${iso}${tid ? ' (tâche agent n°' + tid + ')' : ''} : ${motifDate}`.slice(0, 900), 0).catch(() => {})
    await villeMarkActivity(db, role, { status: 'blocked', action: `Blocage · ${titre}`.slice(0, 180), detail: motifDate.slice(0, 300), ok: false, kind: 'ordre', extra: { tache: tacheId, tache_agent: tid || null, ok: false, ...(dep ? { outbox: dep.outbox.id, livraison: dep.deliveryId } : {}) } }).catch(() => {})
    return {
      ok: false, tacheId: tid || null, livraisons: dep ? [dep.liv] : [],
      ...(dep ? { fichier: dep.fichier, outbox_id: dep.outbox.id, outbox: dep.outbox } : {}), texte: fb.motifDate,
    }
  }
  try {
    const created = await villeTacheAgentCreer(db, {
      ordre: tacheId, titre, agent: role,
      objectif: [item?.objectif || titre, consigne ? `Consigne : ${consigne}` : '', `Ordre : ${String(texte || '').slice(0, 1800)}`].filter(Boolean).join('\n').slice(0, 4000),
      zone, sourceKeys: [fichierAttendu], mesures: [EDICT_MISSION_UNITE],
      livrable: item?.livrable || titre, outil: 'edict', now: t0,
    })
    if (!created.ok) {
      const collision = /déjà occupé|déjà tenu|conflit d’unicité|conflit d'unicité/i.test(String(created.raison || ''))
      if (collision) {
        // Collision réelle d'agent ou de couple zone/source/mesure : la sous-tâche attend
        // son tour, sans livrable d'échec, sans blocage et sans escalade humaine.
        return { ok: false, attente: true, tacheActive: created.tacheActive ?? null, tacheId: null, livraisons: [], texte: `En attente de la tâche agent n°${created.tacheActive ?? '—'} : ${created.raison || 'agent occupé'}` }
      }
      return await fail(`Tâche agent impossible : ${created.raison || 'création impossible'}`)
    }
    taskId = created.tache.id
    await villeTacheAgentDistribuer(db, taskId, { par: 'shangshu', now: Date.now() })
    await sql(db, "UPDATE ville_taches_agents SET etat='en_cours',debut=COALESCE(debut,?),maj=? WHERE id=?", Date.now(), Date.now(), taskId).run()
    await villeEdictTrace(db, tacheId, role, 'execution', `${titre} — pris en charge par ${nom} (${role}, ${bureauLabel}) · tâche agent n°${taskId}.`, 1)
    await villeMarkActivity(db, role, { status: 'working', action: `${titre} · ordre n°${tacheId}`, detail: consigne || titre, kind: 'ordre', extra: { tache: tacheId, tache_agent: taskId, zone: zone.key } }).catch(() => {})

    // Outils réels du ministère, exécutés et journalisés pour cette tâche d'agent.
    toolRun = await villeRunTools(db, env, ch, consigne, 'mission-' + taskId, { tacheAgent: taskId }).catch(() => ({ facts: [], tools: [], refusals: [] }))
    if (!(toolRun.tools || []).some(t => t.ok)) {
      // Aucun outil déclenché par la consigne : le ministère utilise son propre outil local
      // (observations, ISTAT, registre des notices, baie des connecteurs) avant de rédiger.
      const possibles = []
      for (const c of ['observations', 'istat', 'documents', 'connecteurs']) {
        const ok = (ch.connectors || []).includes(c) || (['documents', 'connecteurs'].includes(c) && (ch.tools || []).includes(c))
        if (ok) possibles.push(c)
      }
      for (const c of (ch.connectors || [])) if (!possibles.includes(c) && ['ckan', 'annuaire'].includes(c)) possibles.push(c)
      for (const connector of possibles) {
        const extra = await villeRunTools(db, env, ch, `/outil ${connector}`, 'mission-' + taskId, { tacheAgent: taskId }).catch(() => ({ facts: [], tools: [], refusals: [] }))
        toolRun = {
          facts: [...(toolRun.facts || []), ...(extra.facts || [])],
          tools: [...(toolRun.tools || []), ...(extra.tools || [])],
          refusals: [...(toolRun.refusals || []), ...(extra.refusals || [])],
        }
        if ((extra.tools || []).some(t => t.ok)) break
      }
    }
    const contexte = [
      `Directive de ton rôle : ${ch?.instruction || ''}`,
      `Ordre du propriétaire : ${texte}`,
      `Sous-tâche ${index + 1} du plan validé par menxia, tâche agent n°${taskId} de l'ordre n°${tacheId} : ${titre}`,
      `Consigne : ${consigne}`,
      item?.objectif ? `Objectif fixé par le plan : ${item.objectif}` : '',
      item?.livrable ? `Livrable attendu : ${item.livrable}` : '',
      toolRun.facts?.length ? `Faits réels obtenus par tes outils :\n${toolRun.facts.join('\n')}` : '',
      `Outils réellement appelés : ${outilsTexte()}.`,
    ].filter(Boolean).join('\n\n')
    const question = `Rédige maintenant le livrable complet de cette sous-tâche, prêt à être lu et utilisé, en Markdown. Ce texte sera écrit tel quel dans l'OUTBOX comme livrable réel : ne recopie pas la consigne, ne commente pas ton travail, n'invente aucun fait ni chiffre absent du contexte.`
    const optsModele = { tacheAgent: taskId, zone: zone.key, bureau, raw: true, detail: 'appel modèle pour livrable mission' }
    let out = await villeEdictModel(db, env, tacheId, role, question, contexte, 'execution', optsModele)
    if (!out.ok && !/droit|budget|plafond|refus|interdit|autoris/i.test(String(out.error || ''))) {
      // Relance de la sous-tâche avec un budget de sortie plus grand avant tout abandon.
      out = await villeEdictModel(db, env, tacheId, role, question, contexte, 'execution', { ...optsModele, maxTokens: 8192, detail: 'relance modèle pour livrable mission (budget augmenté)' })
    }
    if (!out.ok) {
      let row = null
      try { row = await sql(db, 'SELECT etat,motif,fin FROM ville_taches_agents WHERE id=?', taskId).first() } catch {}
      const atB = Date.now()
      const motif = /^Échec daté/.test(String(out.error || '')) ? String(out.error) : `Échec daté ${new Date(atB).toISOString()} : ${String(out.error || 'modèle indisponible')}`
      return await fail(motif, { at: atB, blocage: row, markBlocked: true })
    }
    const texteLivrable = String(out.text || '').trim()
    if (!texteLivrable) return await fail('réponse vide du modèle après relance : aucun livrable inventé', { markBlocked: true })

    // Si une reprise concurrente a marqué la tâche bloquée pendant l'appel, la rouvrir pour
    // clôturer avec la vraie livraison au lieu de perdre le fichier déjà produit.
    let avantCloture = null
    try { avantCloture = await sql(db, 'SELECT etat,motif FROM ville_taches_agents WHERE id=?', taskId).first() } catch {}
    if (avantCloture?.etat === 'bloquee') {
      await sql(db, "UPDATE ville_taches_agents SET etat='en_cours',motif=NULL,fin=NULL,maj=? WHERE id=? AND etat='bloquee'", Date.now(), taskId).run()
      await villeEdictTrace(db, tacheId, role, 'execution', `${titre} — tâche agent n°${taskId} rouverte pour livraison réelle (blocage antérieur : ${String(avantCloture.motif || '—').slice(0, 200)}).`, 1).catch(() => {})
    }
    const at = Date.now()
    const iso = new Date(at).toISOString()
    const exMission = await villeBudgetEnregistrerExecution(db, {
      personnage: role, kind: 'mission', tool: 'edict',
      input: { tache: tacheId, tache_agent: taskId, zone: zone.key, source: fichierAttendu, livraison: deliveryId, execution_modele: out.execution?.id ?? null },
      output: `${titre} → OUTBOX ${fichierAttendu} (${deliveryId}) · modèle ${out.model} · ${texteLivrable.length} caractères`,
      ok: true, at: t0, ms: Math.max(0, Date.now() - t0), bureau, facturer: true, detail: 'livrable mission écrit dans OUTBOX',
    }).catch(() => null)
    let dep = await villeEdictMissionDeposer(db, {
      tacheId, index, item, role, ch, equipeRoles, taskId, contenu: texteLivrable, kind: 'livrable-mission',
      modele: out.model, executionModele: out.execution?.id ?? null, coutModele: out.execution?.cout ?? null,
      executionLivraison: exMission?.id ?? null, coutLivraison: exMission?.cout ?? null,
      outils: outilsMeta(), extrait: texteLivrable.slice(0, 2000),
    })
    let fin = await villeTacheAgentTerminer(db, taskId, [dep.deliveryId], { now: at })
    if (!fin.ok && /déjà bloquee/i.test(String(fin.raison || ''))) {
      await sql(db, "UPDATE ville_taches_agents SET etat='en_cours',motif=NULL,fin=NULL,maj=? WHERE id=? AND etat='bloquee'", Date.now(), taskId).run()
      fin = await villeTacheAgentTerminer(db, taskId, [dep.deliveryId], { now: Date.now() })
    }
    if (!fin.ok && /déjà utilisée/i.test(String(fin.raison || ''))) {
      // La livraison a été consommée par une autre tâche : on dépose une livraison
      // neuve avec un identifiant propre à cette tentative, sans bloquer la mission.
      dep = await villeEdictMissionDeposer(db, {
        tacheId, index, item, role, ch, equipeRoles, taskId, contenu: texteLivrable, kind: 'livrable-mission',
        modele: out.model, executionModele: out.execution?.id ?? null, coutModele: out.execution?.cout ?? null,
        executionLivraison: exMission?.id ?? null, coutLivraison: exMission?.cout ?? null,
        outils: outilsMeta(), extrait: texteLivrable.slice(0, 2000), forceUnique: true,
      })
      fin = await villeTacheAgentTerminer(db, taskId, [dep.deliveryId], { now: Date.now() })
    }
    if (!fin.ok && /déjà utilisée/i.test(String(fin.raison || ''))) {
      // Collision persistante : la tâche en cours est libérée et la mission reprendra
      // plus tard, sans blocage ni attente humaine.
      await sql(db, "UPDATE ville_taches_agents SET etat='annulee',motif=?,fin=?,maj=? WHERE id=? AND etat='en_cours'", String(fin.raison || 'livraison déjà utilisée').slice(0, 500), Date.now(), Date.now(), taskId).run()
      return { ok: false, attente: true, tacheActive: null, tacheId: null, livraisons: [], texte: `En attente : ${fin.raison || 'livraison déjà utilisée'}` }
    }
    if (!fin.ok) {
      const motif = `Échec daté ${iso} : clôture de la tâche agent n°${taskId} impossible — ${fin.raison || 'refus de clôture'}`
      await villeTacheAgentMarquerBloquee(db, taskId, motif.slice(0, 500), { now: Date.now() }).catch(() => {})
      await villeEdictTrace(db, tacheId, role, 'blocage', `${titre} — ${motif} · livrable conservé : OUTBOX ${dep.fichier} · livraison ${dep.deliveryId}.`.slice(0, 900), 0).catch(() => {})
      await villeMarkActivity(db, role, { status: 'blocked', action: `Blocage · ${titre}`.slice(0, 180), detail: motif.slice(0, 300), ok: false, kind: 'ordre', extra: { tache: tacheId, tache_agent: taskId, ok: false, outbox: dep.outbox.id, livraison: dep.deliveryId } }).catch(() => {})
      return { ok: false, tacheId, livraisons: [dep.liv], fichier: dep.fichier, outbox_id: dep.outbox.id, outbox: dep.outbox, texte: motif }
    }
    const outbox = dep.outbox
    await villeEdictTrace(db, tacheId, role, 'livraison', `${titre} — livré par ${nom} (${role}, ${bureauLabel}) : OUTBOX ${dep.fichier} · livraison ${dep.deliveryId} · tâche agent n°${taskId} · modèle ${out.model} · coût ${out.execution?.cout ?? 0} + ${exMission?.cout ?? 0} = ${dep.coutTotal} ₳ · outils ${outilsTexte()}.`, 1)
    await villeMarkActivity(db, role, { status: 'done', action: `Livraison · ${titre}`.slice(0, 180), detail: `${dep.fichier} · ${dep.deliveryId} · ${dep.coutTotal} ₳`, kind: 'ordre', extra: { tache: tacheId, tache_agent: taskId, livraison: dep.deliveryId, outbox: dep.outbox.id, cout: dep.coutTotal } }).catch(() => {})
    return {
      ok: true, tacheId, livraisons: [dep.liv], fichier: dep.fichier, outbox_id: dep.outbox.id, outbox,
      cout: dep.coutTotal, execution_modele: out.execution?.id ?? null, execution_livraison: exMission?.id ?? null,
      texte: `Livrable ${dep.fichier} (${dep.deliveryId}) — modèle ${out.model} · coût ${dep.coutTotal} ₳.`,
    }
  } catch (error) {
    let row = null
    if (taskId) { try { row = await sql(db, 'SELECT etat,motif,fin FROM ville_taches_agents WHERE id=?', taskId).first() } catch {} }
    return await fail(String(error?.message || error).slice(0, 300) || 'échec inconnu', { markBlocked: Boolean(taskId) && row?.etat !== 'bloquee', blocage: row })
  }
}

async function villeEdictRun(db, env, tacheId, texte) {
  if (villeEdictEstCahier(texte)) return villeEdictRunCahier(db, env, tacheId, texte)
  const rules = await villeEdictRules(db)
  const roles = await villeEdictRoles(db)
  const equipeRoles = await villeEquipeMap(db)
  const rolesActifs = roles.filter(r => equipeRoles.get(r.id)?.statut === 'actif')
  const maxReplans = Number.isFinite(Number(rules.maxReplanifications)) ? Number(rules.maxReplanifications) : 1
  let attempt = 0, plan = [], resultats = [], rapport = '', etat = 'bloquee', dernierMotif = ''
  let attente = null
  try {
    while (true) {
      attempt++
      await villeEdictSetState(db, tacheId, 'planifiee')
      await villeEdictTrace(db, tacheId, 'zhongshu', 'planification', `Préparation du plan (tentative ${attempt}).`, 1)
      const zRole = await villeEdictRole(db, 'zhongshu')
      const ministeres = rolesActifs.filter(r => !['taizi', 'zhongshu', 'menxia', 'shangshu'].includes(r.id)).map(r => `${r.id} (${r.titre || r.nom})`).join(', ')
      const rappel = dernierMotif ? `\n\nTon plan précédent a été rejeté par menxia pour ce motif : ${dernierMotif}\nCorrige le plan en conséquence.` : ''
      const planPrompt = `Ordre du propriétaire : ${texte}\n\nAgents actifs disponibles pour les sous-tâches : ${ministeres}. Chaque sous-tâche vise un seul agent actif, avec un titre, une consigne concrète et un livrable attendu (document Markdown écrit dans l'OUTBOX ou mesure réelle de source datée). Pour une mission générale, répartis le travail entre les ministères utiles : chacun produit un vrai livrable avec ses outils et son modèle. Aucune sous-tâche compteur (exécutions, agents, robots, tâches, zones au catalogue).\nRéponds uniquement en JSON : {"taches":[{"role":"...","titre":"...","action":"lecture","consigne":"...","livrable":"..."}]}. Actions possibles : lecture, creer_agent, creer_sous_agent, creer_robot. Une entrée par sous-tâche, sans doublon, avec une consigne concrète distincte du titre.${rappel}`
      const planOut = await villeEdictModel(db, env, tacheId, 'zhongshu', planPrompt, `Directive de zhongshu : ${zRole?.directive || ''}`, 'planification')
      let parsed = { parsed: false, taches: [] }
      if (planOut.ok) parsed = villeEdictParsePlan(planOut.text, roles)
      if (!planOut.ok) {
        const iso = new Date().toISOString()
        await villeEdictTrace(db, tacheId, 'zhongshu', 'echec', `Échec daté ${iso} : plan non produit par zhongshu — ${planOut.error || 'modèle indisponible'}. Aucun plan de remplacement n'est inventé.`, 0).catch(() => {})
        plan = []
      } else if (!parsed.parsed) {
        const iso = new Date().toISOString()
        await villeEdictTrace(db, tacheId, 'zhongshu', 'echec', `Échec daté ${iso} : réponse de zhongshu illisible, aucun plan n'en est déduit.`, 0).catch(() => {})
        plan = []
      } else {
        plan = parsed.taches.slice()
      }
      for (const c of villeEdictCreationItems(texte)) if (!plan.some(p => p.action === c.action)) plan.push(c)
      const atlasOrder = villeEdictDeliveryItems(texte).length > 0
      let zoneChoice = null
      try { zoneChoice = await villeAtlasResolveOrderZone(db, texte) } catch {}
      const atlasZone = zoneChoice?.target || null
      const zoneNote = zoneChoice?.note || ''
      if (atlasOrder) for (const c of villeEdictDeliveryItems(texte, atlasZone)) {
        const i = plan.findIndex(p => p.role === c.role)
        if (i >= 0) plan[i] = c
        else plan.push(c)
      }
      await sql(db, 'UPDATE ville_edict_taches SET plan=? WHERE id=?', JSON.stringify(plan), tacheId).run()
      await villeEdictTrace(db, tacheId, 'zhongshu', 'plan', plan.length ? `${plan.length} sous-tâche(s) : ${plan.map(p => `${p.role} · ${p.titre}`).join(' ; ')}` : 'Plan vide.', 1)
      await villeEdictSetState(db, tacheId, 'en_revue')

      const mRole = await villeEdictRole(db, 'menxia')
      let revue
      if (!plan.length) {
        revue = { approuve: false, motif: 'Plan vide : aucune sous-tâche concrète à exécuter.' }
        await villeEdictTrace(db, tacheId, 'menxia', 'rejet', revue.motif, 0)
      } else {
        const revPrompt = `Plan proposé par zhongshu :\n${JSON.stringify(plan)}\n\nContrôle ce plan : refuse uniquement s'il est vide, sans consigne concrète, s'il vise un agent retiré ou un compteur interne (exécutions, agents, robots, tâches, zones au catalogue), ou s'il est incohérent avec l'ordre. Les sous-tâches marquées action creer_agent, creer_sous_agent ou creer_robot sont fournies par le système avec nom, fonction/directive et bureau renseignés : elles sont valides. Les sous-tâches de livraison ATLAS (hubu, bingbu, libu) sont elles aussi fournies par le système et doivent produire une livraison neuve par ministère actif. Une mission générale doit produire un document OUTBOX réel par ministère actif. Réponds uniquement en JSON : {"approuve":true|false,"motif":"..."}.`
        const revOut = await villeEdictModel(db, env, tacheId, 'menxia', revPrompt, `Directive de menxia : ${mRole?.directive || ''}`, 'revue')
        const data = revOut.ok ? villeEdictJson(revOut.text) : null
        const lisible = data && typeof data === 'object' && !Array.isArray(data) && (typeof data.approuve === 'boolean' || data.approuve === 'true' || data.approuve === 'false' || data.ok === true)
        const iso = new Date().toISOString()
        if (!revOut.ok || !lisible) {
          const motif = !revOut.ok
            ? `Échec daté ${iso} : revue impossible — ${revOut.error || 'modèle indisponible'}. Aucune approbation n'est inventée.`
            : `Échec daté ${iso} : réponse de menxia illisible. Aucune approbation n'est inventée.`
          revue = { approuve: false, motif: motif.slice(0, 400), echec: true }
          await villeEdictTrace(db, tacheId, 'menxia', 'echec', revue.motif, 0)
        } else {
          const approuve = data.approuve === true || data.approuve === 'true' || data.ok === true
          const motif = String(data.motif || data.raison || (approuve ? 'Plan non vide, conforme.' : 'Plan refusé par menxia.')).slice(0, 400)
          revue = { approuve, motif }
          await villeEdictTrace(db, tacheId, 'menxia', approuve ? 'approbation' : 'rejet', motif, approuve ? 1 : 0)
        }
      }
      await sql(db, 'UPDATE ville_edict_taches SET revue=?,revue_motif=? WHERE id=?', revue.approuve ? 'approuve' : 'rejete', revue.motif, tacheId).run()
      if (!revue.approuve) {
        dernierMotif = revue.motif
        await villeEdictSetState(db, tacheId, 'rejetee')
        if (attempt <= maxReplans) {
          await villeEdictTrace(db, tacheId, 'menxia', 'retour', 'Rejet renvoyé à zhongshu pour replanification.', 0)
          continue
        }
        rapport = `Plan rejeté par menxia : ${revue.motif}`
        etat = 'rejetee'
        break
      }

      await villeEdictSetState(db, tacheId, 'distribuee')
      const sRole = await villeEdictRole(db, 'shangshu')
      const canTalk = new Set(sRole?.peutParlerA || [])
      const distribution = [...new Set(plan.map(p => p.role))]
      await sql(db, 'UPDATE ville_edict_taches SET distribution=? WHERE id=?', JSON.stringify(distribution), tacheId).run()
      await villeEdictTrace(db, tacheId, 'shangshu', 'distribution', `Distribution à ${plan.length} sous-tâche(s) : ${distribution.join(', ')}.`, 1)
      resultats = []
      if (zoneNote) await villeEdictTrace(db, tacheId, 'zhongshu', 'zone', zoneNote, 1).catch(() => {})
      for (let itemIndex = 0; itemIndex < plan.length; itemIndex++) {
        const item = plan[itemIndex]
        await villeEdictSetState(db, tacheId, 'en_cours')
        const role = EDICT_ALIAS(item.role)
        const mCh = await getPersonnage(db, role).catch(() => null)
        const consigne = item.consigne || item.titre || texte
        if (!canTalk.has(role)) {
          const motif = `shangshu ne peut pas parler à « ${item.role} » (hors matrice de permissions).`
          await villeEdictTrace(db, tacheId, 'shangshu', 'refus', motif, 0)
          const fb = await villeEdictMissionDeposerBlocage(db, { tacheId, index: itemIndex, item, role, ch: mCh, equipeRoles, motif, consigne })
          if (fb.dep) await villeEdictTrace(db, tacheId, role, 'livraison', `${item.titre} — hors matrice de permissions, livrable de traçabilité : OUTBOX ${fb.dep.fichier} · livraison ${fb.dep.deliveryId} · ${fb.motifDate}`.slice(0, 900), 0).catch(() => {})
          resultats.push({ role: item.role, titre: item.titre, action: item.action, ok: false, texte: fb.motifDate, livraisons: fb.dep ? [fb.dep.liv] : [], ...(fb.dep ? { fichier: fb.dep.fichier, outbox_id: fb.dep.outbox.id } : {}) })
          continue
        }
        if (['creer_agent', 'creer_sous_agent', 'creer_robot'].includes(item.action)) {
          const cr = await villeEdictExecuteCreation(db, env, { item, tacheId, par: role, texte })
          if (cr.ok) await villeEdictTrace(db, tacheId, role, item.action, cr.message, 1)
          const isoCr = new Date().toISOString()
          const docCr = [
            `# Livrable de mission · ${item.titre || role}`,
            '',
            `- Ordre : n°${tacheId} · sous-tâche ${itemIndex + 1}`,
            `- Ministère : ${mCh?.name || role} (${role})`,
            `- Date : ${isoCr}`,
            `- Statut : ${cr.ok ? 'création réalisée' : 'création refusée — livrable de traçabilité'}`,
            '',
            '## Ce qui a été vérifié',
            '',
            `- ${cr.message || (cr.ok ? 'création enregistrée' : 'création refusée')}`,
            ...(cr.cible ? [`- Cible réelle en base : ${cr.cible}`] : []),
            ...(cr.cout != null ? [`- Coût enregistré : ${cr.cout} ₳`] : []),
            ...(cr.ok ? [] : ['', '## Ce qui manque', '', `- ${cr.message || 'création non réalisée'}`, "- Aucun agent, robot ou sous-agent supplémentaire n'a été inventé."]),
            '',
            "Aucune donnée absente n'a été inventée.",
          ].join('\n')
          let dep = null
          try {
            dep = await villeEdictMissionDeposer(db, {
              tacheId, index: itemIndex, item, role, ch: mCh, equipeRoles, contenu: docCr,
              kind: cr.ok ? 'livrable-mission-creation' : 'livrable-mission-blocage',
              outils: [{ connector: item.action, ok: Boolean(cr.ok), rows: null, summary: String(cr.message || '').slice(0, 400) }],
              extrait: docCr.slice(0, 2000),
            })
            await villeEdictTrace(db, tacheId, role, 'livraison', `${item.titre} — ${cr.ok ? 'création livrée' : 'refus de création tracé'} : OUTBOX ${dep.fichier} · livraison ${dep.deliveryId}${cr.cible ? ' · cible ' + cr.cible : ''}.`, cr.ok ? 1 : 0)
          } catch (error) {
            await villeEdictTrace(db, tacheId, role, 'blocage', `Échec daté ${isoCr} : dépôt OUTBOX impossible pour ${item.titre} — ${String(error?.message || error).slice(0, 200)}`, 0).catch(() => {})
          }
          resultats.push({
            role, titre: item.titre, action: item.action, ok: cr.ok, texte: cr.message, cible: cr.cible || null,
            livraisons: dep ? [dep.liv] : [], ...(dep ? { fichier: dep.fichier, outbox_id: dep.outbox.id } : {}),
          })
          continue
        }
        if (!mCh) {
          const motif = `Rôle inconnu : ${role}.`
          await villeEdictTrace(db, tacheId, 'shangshu', 'refus', motif, 0)
          const fb = await villeEdictMissionDeposerBlocage(db, { tacheId, index: itemIndex, item, role, ch: null, equipeRoles, motif, consigne })
          if (fb.dep) await villeEdictTrace(db, tacheId, role, 'livraison', `${item.titre} — rôle inconnu, livrable de traçabilité : OUTBOX ${fb.dep.fichier} · livraison ${fb.dep.deliveryId} · ${fb.motifDate}`.slice(0, 900), 0).catch(() => {})
          resultats.push({ role: item.role, titre: item.titre, action: item.action, ok: false, texte: fb.motifDate, livraisons: fb.dep ? [fb.dep.liv] : [], ...(fb.dep ? { fichier: fb.dep.fichier, outbox_id: fb.dep.outbox.id } : {}) })
          continue
        }
        if (equipeRoles.get(role)?.statut !== 'actif') {
          const motif = `Agent ${role} retiré de l'équipe après la revue des agents : aucune tâche distribuée.`
          await villeEdictTrace(db, tacheId, 'shangshu', 'refus', motif, 0)
          const fb = await villeEdictMissionDeposerBlocage(db, { tacheId, index: itemIndex, item, role, ch: mCh, equipeRoles, motif, consigne })
          if (fb.dep) await villeEdictTrace(db, tacheId, role, 'livraison', `${item.titre} — agent retiré, livrable de traçabilité : OUTBOX ${fb.dep.fichier} · livraison ${fb.dep.deliveryId} · ${fb.motifDate}`.slice(0, 900), 0).catch(() => {})
          resultats.push({ role: item.role, titre: item.titre, action: item.action, ok: false, texte: fb.motifDate, livraisons: fb.dep ? [fb.dep.liv] : [], ...(fb.dep ? { fichier: fb.dep.fichier, outbox_id: fb.dep.outbox.id } : {}) })
          continue
        }
        const mesureItem = Boolean(atlasOrder || zoneChoice?.matched)
        if (!mesureItem) {
          const mr = await villeEdictMissionExecuter(db, env, { tacheId, item, index: itemIndex, role, ch: mCh, consigne, texte, equipeRoles })
          if (mr.attente) {
            attente = { role, index: itemIndex, titre: item.titre, tacheActive: mr.tacheActive ?? null, raison: mr.texte || 'agent occupé' }
            await villeEdictTrace(db, tacheId, role, 'attente', `${item.titre || role} — en attente de la tâche agent n°${attente.tacheActive ?? '—'} : ${attente.raison}`, 1).catch(() => {})
            break
          }
          resultats.push({
            role, titre: item.titre, action: item.action, ok: Boolean(mr.ok), texte: mr.texte,
            tacheId: mr.tacheId || null, livraisons: mr.livraisons || [],
            ...(mr.ok ? { fichier: mr.fichier, outbox_id: mr.outbox_id, cout: mr.cout, execution_modele: mr.execution_modele, execution_livraison: mr.execution_livraison } : {}),
          })
          continue
        }
        let facts = []
        try { facts = (await villeRunTools(db, env, mCh, consigne, 'tache-' + tacheId)).facts } catch {}
        // Une tâche d'agent à la fois : Shangshu crée la tâche, vérifie les droits et la
        // distribue par l'OUTBOX, l'agent mesure et livre, puis la tâche est terminée par
        // une livraison neuve liée (agent, bureau, zone, source, mesure).
        const orchRes = await villeOrchExecuterItem(db, env, {
          ordre: tacheId, item, entry: atlasZone, zoneKey: atlasZone?.key || null, texte, par: 'shangshu',
        })
        const livraisons = orchRes.livraisons || []
        if (orchRes.attente) {
          attente = { role, index: itemIndex, titre: item.titre, tacheActive: orchRes.tacheActive ?? null, raison: orchRes.texte || 'agent occupé' }
          await villeEdictTrace(db, tacheId, role, 'attente', `${item.titre || role} — en attente de la tâche agent n°${attente.tacheActive ?? '—'} : ${attente.raison}`, 1).catch(() => {})
          break
        }
        if (!orchRes.ok) {
          const motif = String(orchRes.texte || 'échec').slice(0, 400)
          await villeEdictTrace(db, tacheId, role, 'refus', `${item.titre} — ${motif}`, 0).catch(() => {})
          await villeEdictTrace(db, tacheId, role, 'execution', `${item.titre} — ${motif}`.slice(0, 900), 0).catch(() => {})
          const fb = await villeEdictMissionDeposerBlocage(db, {
            tacheId, index: itemIndex, item, role, ch: mCh, equipeRoles, taskId: orchRes.tacheId || null, motif, consigne,
            outilsTexte: facts.length ? 'outils du ministère (faits réels ci-dessous)' : 'aucun', facts,
          })
          if (fb.dep) await villeEdictTrace(db, tacheId, role, 'livraison', `${item.titre} — livrable de traçabilité (bloqué) : OUTBOX ${fb.dep.fichier} · livraison ${fb.dep.deliveryId} · ${fb.motifDate}`.slice(0, 900), 0).catch(() => {})
          resultats.push({
            role, titre: item.titre, action: item.action, ok: false, texte: fb.motifDate, tacheId: orchRes.tacheId || null,
            livraisons: fb.dep ? [fb.dep.liv] : [], ...(fb.dep ? { fichier: fb.dep.fichier, outbox_id: fb.dep.outbox.id } : {}),
          })
          continue
        }
        for (const d of livraisons) {
          const z = d.zone || {}
          await villeEdictTrace(db, tacheId, role, 'livraison', `${d.id} · ${d.value} ${d.unit} · ${z.label || z.region || z.country} → ${d.fichier} (tâche agent n°${orchRes.tacheId})`, 1)
        }
        if (livraisons.length) facts = [...facts, `Livraisons ATLAS écrites dans data/atlas/idle-it : ${livraisons.map(l => `${l.value} ${l.unit} (${l.zone?.label || l.zone?.country || l.zone?.key})`).join(' ; ')}.`]
        const question = `Sous-tâche n°${tacheId} (${item.titre}) confiée par shangshu.\nOrdre initial : ${texte}\nConsigne : ${consigne}\nTâche agent n°${orchRes.tacheId} · livraisons neuves liées : ${livraisons.map(l => l.id).join(', ')}\nRéponds en une ou deux phrases factuelles.`
        const out = await villeEdictModel(db, env, tacheId, role, question, facts.join('\n'), 'execution')
        const ok = out.ok && Boolean(out.text) && livraisons.length > 0
        await villeEdictTrace(db, tacheId, role, 'execution', `${item.titre} — ${ok ? out.text : (out.error || 'échec')}`.slice(0, 900), ok ? 1 : 0)
        resultats.push({ role, titre: item.titre, action: item.action, ok, texte: ok ? out.text : (out.error || 'échec'), livraisons, tacheId: orchRes.tacheId || null })
      }

      if (attente) {
        etat = 'en_cours'
        rapport = `En attente de la tâche agent n°${attente.tacheActive ?? '—'} pour ${attente.role} : ${attente.raison || 'agent occupé'}. La mission reprendra automatiquement, sans blocage ni attente humaine.`
        break
      }
      const total = resultats.length
      const reussies = resultats.filter(r => r.ok).length
      const bloquees = total - reussies
      const livrees = resultats.filter(r => Array.isArray(r.livraisons) && r.livraisons.length > 0).length
      const lignes = resultats.map((r, i) => `${i + 1}. ${r.role} · ${r.titre} : ${r.ok ? 'réussi' : 'échec'} — ${String(r.texte).slice(0, 200)}`).join('\n')
      const compPrompt = `Résultats réels des ministères (${reussies}/${total} sous-tâches réussies, ${bloquees} bloquée(s), ${livrees} fichier(s) OUTBOX) :\n${lignes}\n\nCompile le rapport final pour le propriétaire. Commence par le compte exact ${reussies}/${total}. N'invente rien.`
      const compOut = await villeEdictModel(db, env, tacheId, 'shangshu', compPrompt, `Directive de shangshu : ${sRole?.directive || ''}`, 'rapport')
      const entete = `Bilan shangshu : ${reussies}/${total} sous-tâche(s) réussie(s), ${bloquees} bloquée(s), ${livrees}/${total} fichier(s) OUTBOX livré(s).`
      const compText = compOut.ok ? String(compOut.text || '').trim() : ''
      const noteLine = zoneNote ? `${zoneNote}\n` : ''
      let rapportEchec = false
      if (!compText) {
        const iso = new Date().toISOString()
        const motif = !compOut.ok ? (compOut.error || 'modèle indisponible') : 'réponse vide du modèle'
        rapportEchec = true
        await villeEdictTrace(db, tacheId, 'shangshu', 'echec', `Échec daté ${iso} : rapport impossible — ${motif}. Aucun texte de remplacement n'est inventé.`, 0)
        rapport = `${entete}\n${noteLine}Rapport non produit par shangshu (échec daté ${iso}) : ${motif}.`
      } else {
        let audit = { ok: false, invalid: [{ token: '', reason: 'contrôle indisponible' }] }
        try { audit = villeEdictReportAudit(compText, await villeEdictReportFacts(db, tacheId, resultats, plan)) } catch { audit = { ok: false, invalid: [{ token: '', reason: 'contrôle indisponible' }] } }
        if (audit.ok) {
          rapport = `${entete}\n${noteLine}${compText}`
        } else {
          const motifs = audit.invalid.map(x => `${x.token || '?'}${x.reason === 'zone' ? ` (zone ${x.trouve || '?'})` : x.reason === 'absent' ? ' (absent de la trace)' : ' (' + x.reason + ')'}`).join(', ').slice(0, 240)
          await villeEdictTrace(db, tacheId, 'shangshu', 'rapport', `Rapport du modèle rejeté : ${motifs}.`, 0)
          rapport = `${entete}\n${noteLine}${villeEdictSafeReport(resultats)}`
        }
      }
      await villeEdictTrace(db, tacheId, 'shangshu', 'rapport', `${entete} ${resultats.map(r => `${r.role}:${r.ok ? 'ok' : 'échec'}`).join(', ')}`, reussies > 0 ? 1 : 0)
      if (canTalk.has('taizi')) await villeEdictTrace(db, tacheId, 'shangshu', 'restitution', 'Rapport final transmis à taizi.', reussies > 0 ? 1 : 0)
      etat = reussies > 0 && !rapportEchec ? 'terminee' : 'bloquee'
      break
    }
  } catch (error) {
    etat = 'bloquee'
    rapport = `Tâche bloquée : ${String(error?.message || error).slice(0, 240)}`
    await villeEdictTrace(db, tacheId, 'shangshu', 'erreur', rapport, 0).catch(() => {})
  }
  await sql(db, 'UPDATE ville_edict_taches SET resultats=?,rapport=?,etat=?,maj=? WHERE id=?',
    JSON.stringify(resultats), rapport.slice(0, 4000), etat, Date.now(), tacheId).run()
  await villeAddMessage(db, {
    channel: 'person:taizi', personnage: 'taizi', sender: 'taizi', role: 'assistant',
    body: `Tâche n°${tacheId} · ${etat === 'terminee' ? 'terminée' : etat === 'rejetee' ? 'rejetée' : etat === 'bloquee' ? 'bloquée' : etat} — ${rapport}`.slice(0, 4000),
    kind: 'rapport', meta: { edict: { tache: tacheId, etat }, tools: [] },
  }).catch(() => {})
  await syncWorkspaceState(db, { force: true }).catch(() => {})
  await villeHierarchyEnsure(db, { force: true }).catch(() => {})
  if (attente) {
    // Reprise automatique de la mission dès que la tâche occupante a eu sa chance ;
    // le timer non bloquant ne retient pas le processus et aucun humain n'est sollicité.
    const delay = Math.max(20, Number(process.env.EDICT_ATTENTE_RETRY_MS) || 1500)
    const timer = setTimeout(() => { villeEdictRunSafe(db, env, tacheId, texte).catch(() => {}) }, delay)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }
  return { id: tacheId, etat, rapport, resultats, plan, attente: Boolean(attente) }
}

async function villeEdictOverview(db) {
  const rules = await villeEdictRules(db)
  const roles = await villeEdictRolesEquipe(db)
  const org = villeOrg()
  const budgetsDefaut = Number(rules.budgetParBureau ?? 300)
  const tachesRows = (await sql(db, 'SELECT * FROM ville_edict_taches ORDER BY id DESC LIMIT 15').all()).results
  const traceRows = (await sql(db, 'SELECT * FROM ville_edict_trace ORDER BY id DESC LIMIT 600').all()).results.reverse()
  const byTask = {}
  for (const t of traceRows) (byTask[t.tache] ||= []).push({ id: t.id, role: t.role, action: t.action, detail: t.detail, ok: t.ok, at: t.at })
  const parse = (v, d) => { try { return v ? JSON.parse(v) : d } catch { return d } }
  const taches = tachesRows.map(t => {
    const trace = byTask[t.id] || []
    const plan = parse(t.plan, [])
    return {
      id: t.id, titre: t.titre, ordre: t.ordre, etat: t.etat, statut: t.etat, ...villeEdictEtape(t, trace),
      plan, cahier: Array.isArray(plan) && plan.some(p => p?.cahier), nature: 'missionne',
      revue: t.revue, revue_motif: t.revue_motif,
      resultats: parse(t.resultats, []), rapport: t.rapport, auteur: t.auteur, cree: t.cree, maj: t.maj, trace,
    }
  })
  const creations = (await sql(db, 'SELECT * FROM ville_edict_creations ORDER BY id DESC LIMIT 60').all()).results
  const robots = (await sql(db, "SELECT * FROM ville_edict_robots WHERE statut!='retire' ORDER BY id DESC LIMIT 60").all()).results
    .map(r => ({ id: 'robot-' + r.id, nom: r.nom, fonction: r.fonction, statut: r.statut, cout: r.cout, cree_par: r.cree_par, bureau: r.bureau, tache: r.tache, at: r.at }))
  const spentRows = (await sql(db, 'SELECT bureau,COALESCE(SUM(cout),0) c FROM ville_depenses GROUP BY bureau').all()).results
  const spent = Object.fromEntries(spentRows.map(r => [r.bureau, Number(r.c)]))
  const budgets = org.bureaux.map(b => ({ bureau: b.id, label: b.label, budget: budgetsDefaut, depense: spent[b.id] || 0, restant: Math.max(0, budgetsDefaut - (spent[b.id] || 0)) }))
  const allLivRows = (await sql(db, 'SELECT * FROM ville_livraisons ORDER BY at DESC, id DESC LIMIT 300').all()).results
  const counterRows = allLivRows.filter(l => villeAtlasEstCompteurInterne({ id: l.id, unite: l.unite }).compteur)
  const livraisons = allLivRows.filter(l => !villeAtlasEstCompteurInterne({ id: l.id, unite: l.unite }).compteur)
    .slice(0, 80)
    .map(l => ({ id: l.id, theme: l.theme, zone: villeAtlasSlimZone(JSON.parse(l.zone || '{}')), valeur: l.valeur, unite: l.unite, mesure_le: l.mesure_le, source: JSON.parse(l.source || '{}'), bureau: l.bureau, agent: l.agent, tache: l.tache, tache_agent: l.tache_agent ?? null, fichier: l.fichier, at: l.at }))
  const agentsCount = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
  const orch = await villeOrchestrationVue(db).catch(() => null)
  const compteurs = {
    agents: agentsCount, robots: robots.length,
    agentsActifs: orch?.equipe?.counts?.actifs ?? 0, agentsRetires: orch?.equipe?.counts?.retires ?? 0,
    plafondAgents: Number.isFinite(Number(rules.plafondAgents)) ? Number(rules.plafondAgents) : null,
    plafondRobots: Number.isFinite(Number(rules.plafondRobots)) ? Number(rules.plafondRobots) : null,
    coutAgent: Number.isFinite(Number(rules.coutAgent)) ? Number(rules.coutAgent) : null,
    coutSousAgent: Number.isFinite(Number(rules.coutSousAgent)) ? Number(rules.coutSousAgent) : null,
    coutRobot: Number.isFinite(Number(rules.coutRobot)) ? Number(rules.coutRobot) : null,
    compteursInternes: orch?.compteursInternes?.total ?? counterRows.length,
  }
  return {
    regles: rules, flux: ['ordre', 'taizi', 'zhongshu', 'menxia', 'shangshu', 'ministeres', 'rapport'],
    compteurs, budgets, roles, rolesActifs: roles.filter(r => r.actif), rolesRetires: roles.filter(r => !r.actif),
    taches, creations, robots, livraisons,
    equipe: orch?.equipe || null,
    tachesAgents: orch?.tachesAgents || [],
    travail: orch?.travail || { enCours: [], parAgent: [] },
    hierarchieTravail: orch?.hierarchieTravail || [],
    livraisonsNeufs24h: orch?.livraisonsNeufs24h || [],
    compteursInternes: orch?.compteursInternes || { total: counterRows.length, recentes24h: 0, unites: [] },
    besoins: orch?.besoins || null,
    agents: creations.filter(c => c.type !== 'robot').map(c => ({ id: c.cible, nom: c.nom, type: c.type, bureau: c.bureau, parent: c.parent, cout: c.cout, par: c.par, tache: c.tache, at: c.at })),
  }
}
