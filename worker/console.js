// Idle City · Console de l'écran Paramètres : fournisseurs et clés, modèles,
// gestionnaire d'agents et contrôle de la gateway. Toutes les lectures et écritures
// passent par des routes réelles ; aucune liste n'est figée dans le front.

function villeConsoleJson(body, status = 200) {
  return Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}
function villeConsoleErreur(message, status = 400) { return villeConsoleJson({ ok: false, error: message }, status) }
function villeConsoleReponse(r) {
  if (!r || typeof r !== 'object') return villeConsoleErreur('Réponse vide du contrôle.', 500)
  const status = r.ok === false ? (Number(r.status) || 400) : 200
  const { status: _status, ...body } = r
  return villeConsoleJson(body, status)
}
function villeConsoleSlug(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'agent'
}
function villeConsoleTexte(v, max = 200) { return String(v ?? '').trim().slice(0, max) }
function villeConsoleOutilsDisponibles() {
  const out = []
  const vus = new Set()
  const ajouter = (nom, description) => {
    if (!nom || vus.has(nom)) return
    vus.add(nom)
    out.push({ nom, description: description || '' })
  }
  try {
    if (typeof villeOcAgentSchemas === 'function') for (const s of villeOcAgentSchemas()) ajouter(s.function?.name, s.function?.description)
  } catch {}
  try {
    if (typeof VILLE_OPENCLAW_MCP_TOOLS !== 'undefined' && Array.isArray(VILLE_OPENCLAW_MCP_TOOLS)) for (const t of VILLE_OPENCLAW_MCP_TOOLS) ajouter(t.name, t.description)
  } catch {}
  return out
}
function villeConsoleOutilsListe(raw) {
  if (raw === undefined) return { fourni: false, liste: [] }
  let arr = raw
  if (typeof arr === 'string') arr = arr.split(',').map(x => x.trim()).filter(Boolean)
  if (!Array.isArray(arr)) return { error: 'Outils invalides : liste attendue.' }
  const dispo = new Set(villeConsoleOutilsDisponibles().map(o => o.nom))
  const out = []
  for (const x of arr) {
    const nom = villeConsoleTexte(x, 60)
    if (!nom) continue
    if (dispo.size && !dispo.has(nom)) return { error: 'Outil inconnu : ' + nom + '.' }
    if (!out.includes(nom)) out.push(nom)
  }
  return { fourni: true, liste: out }
}
function villeConsoleBudget(raw) {
  if (raw === undefined) return { fourni: false, valeur: null }
  if (raw === null || raw === '') return { fourni: true, valeur: null }
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return { error: 'Budget invalide : nombre positif attendu.' }
  return { fourni: true, valeur: Math.round(n * 100) / 100 }
}
function villeConsolePermissionsListe(raw) {
  if (raw === undefined) return { fourni: false, liste: [] }
  let arr = raw
  if (typeof arr === 'string') arr = arr.split(/[,\s]+/).map(x => x.trim()).filter(Boolean)
  if (!Array.isArray(arr)) return { error: 'Permissions invalides : liste ou texte séparé par des virgules attendu.' }
  if (arr.length > 60) return { error: 'Trop de permissions (60 maximum).' }
  const out = []
  for (const x of arr) {
    const nom = villeConsoleTexte(x, 48).toLowerCase()
    if (!nom) continue
    if (!/^[a-z0-9_-]{1,40}$/.test(nom)) return { error: 'Permission invalide : ' + nom + '.' }
    if (!out.includes(nom)) out.push(nom)
  }
  return { fourni: true, liste: out }
}
function villeConsoleOutilsControle() {
  try {
    if (typeof VILLE_OPENCLAW_MCP_TOOLS !== 'undefined' && Array.isArray(VILLE_OPENCLAW_MCP_TOOLS)) {
      return VILLE_OPENCLAW_MCP_TOOLS.map(t => ({ nom: t.name, description: t.description, schema: t.inputSchema, annotations: t.annotations || null }))
    }
  } catch {}
  return []
}

async function villeConsoleAgentsVue(db, env = {}) {
  await ensureVille(db)
  const chars = await getPersonnages(db)
  const controle = env?.GATEWAY_CONTROL || null
  let eqMap = new Map()
  try { if (typeof villeEquipeRows === 'function') eqMap = new Map((await villeEquipeRows(db)).map(r => [r.agent, r])) } catch {}
  const depMap = new Map()
  try { for (const r of (await sql(db, 'SELECT agent, COALESCE(SUM(cout),0) AS c FROM ville_depenses WHERE agent IS NOT NULL GROUP BY agent').all()).results || []) depMap.set(r.agent, Number(r.c) || 0) } catch {}
  const agents = chars.map(c => {
    const eq = eqMap.get(c.id) || null
    const bassinForce = c.bassin === 'direction' || c.bassin === 'micro' ? c.bassin : null
    let bassin = bassinForce
    if (!bassin) {
      try { bassin = typeof controle?.classerAgent === 'function' ? controle.classerAgent({ id: c.id, role: c.role || '', chef: Boolean(c.chef), kind: c.kind || '' }) : 'micro' } catch { bassin = 'micro' }
    }
    const modeleBrut = c.model && c.model !== 'auto' ? String(c.model) : ''
    let modeleDefaut = null
    try { if (typeof controle?.modeleBassin === 'function') modeleDefaut = controle.modeleBassin(bassin) } catch {}
    const actif = eq ? eq.statut === 'actif' : (c.actif !== false && c.retire !== true)
    const budgetBrut = c.budget
    const budget = budgetBrut !== null && budgetBrut !== undefined && budgetBrut !== '' && Number.isFinite(Number(budgetBrut)) ? Number(budgetBrut) : null
    const permissions = Array.isArray(c.permissions) ? c.permissions.map(x => String(x)).filter(Boolean) : []
    return {
      id: c.id, nom: c.name || c.id, role: c.role || '', chef: Boolean(c.chef), kind: c.kind || 'agent', parent: c.parent || null,
      bureau: c.office || null, bassin, bassin_force: Boolean(bassinForce), bassin_origine: bassinForce ? 'agent' : 'role',
      modele: modeleBrut || 'auto', modele_effectif: modeleBrut || modeleDefaut || null,
      outils: Array.isArray(c.outils) ? c.outils : [], permissions, budget, depense: depMap.get(c.id) || 0,
      actif, etat: actif ? 'actif' : 'arrete', retire_motif: c.retireMotif || null,
      statut: c.status || null, at: c.createdAt || null, maj: c.updated || null,
    }
  })
  const permsDispo = [...new Set(['chat', 'mission', 'schedule', 'delegate', ...agents.flatMap(a => a.permissions)])]
  const counts = {
    total: agents.length, actifs: agents.filter(a => a.actif).length, arretes: agents.filter(a => !a.actif).length,
    direction: agents.filter(a => a.bassin === 'direction').length, micro: agents.filter(a => a.bassin === 'micro').length,
  }
  return {
    ok: true, at: Date.now(), agents, counts, bassins: ['direction', 'micro'],
    outils_disponibles: villeConsoleOutilsDisponibles(),
    permissions_disponibles: permsDispo,
  }
}

async function villeConsoleAgentCreer(db, env, data = {}, { type = 'agent' } = {}) {
  await ensureVille(db)
  const nom = villeConsoleTexte(data.nom, 60)
  if (!nom) return { ok: false, status: 400, error: 'Nom de l’agent requis.' }
  const role = villeConsoleTexte(data.role, 120)
  if (!role) return { ok: false, status: 400, error: 'Rôle de l’agent requis.' }
  const kind = type === 'sous-agent' ? 'sous-agent' : (data.kind === 'robot' ? 'robot' : 'agent')
  let parent = data.parent != null && String(data.parent).trim() !== '' ? String(data.parent).trim() : null
  if (kind === 'sous-agent') {
    if (!parent) return { ok: false, status: 400, error: 'Parent requis pour créer un sous-agent.' }
    const p = await getPersonnage(db, parent)
    if (!p) return { ok: false, status: 404, error: 'Parent inconnu : ' + parent + '.' }
  }
  if (parent) { const p = await getPersonnage(db, parent); if (!p) return { ok: false, status: 404, error: 'Parent inconnu : ' + parent + '.' } }
  let bassin = data.bassin === 'direction' || data.bassin === 'micro' ? data.bassin : 'micro'
  if (kind === 'sous-agent' || kind === 'robot') bassin = 'micro'
  const modele = villeConsoleTexte(data.modele ?? data.model, 80) || 'auto'
  const outils = villeConsoleOutilsListe(data.outils)
  if (outils.error) return { ok: false, status: 400, error: outils.error }
  const budget = villeConsoleBudget(data.budget)
  if (budget.error) return { ok: false, status: 400, error: budget.error }
  const perms = villeConsolePermissionsListe(data.permissions)
  if (perms.error) return { ok: false, status: 400, error: perms.error }
  const org = villeOrg()
  const parentRow = parent ? await getPersonnage(db, parent) : null
  const bureauChoisi = villeConsoleTexte(data.bureau, 60)
  let office = org.bureaux.some(b => b.id === bureauChoisi) ? bureauChoisi : null
  if (!office && parentRow && org.bureaux.some(b => b.id === parentRow.office)) office = parentRow.office
  office ||= org.bureaux[0]?.id || 'mairie'
  const b = org.bureaux.find(x => x.id === office)
  const baseSlug = villeConsoleSlug(nom)
  let id = baseSlug, suffix = 1
  while (await sql(db, 'SELECT 1 FROM ville_personnages WHERE id=?', id).first()) id = baseSlug.slice(0, 26) + '-' + (++suffix)
  const maxProfile = Number((await sql(db, "SELECT COALESCE(MAX(CAST(json_extract(data,'$.profile') AS INTEGER)),0) p FROM ville_personnages").first())?.p || 0)
  const profile = Math.min(95, maxProfile + 1)
  const direct = villeConsoleTexte(data.directive, 800) || `Agent créé depuis le gestionnaire d’agents : ${role}.`
  const now = Date.now()
  const chData = {
    id, name: nom, role, office, chef: data.chef === true, bassin,
    actif: true, retire: false, parent: parent || null, kind, createdBy: 'proprietaire', createdAt: now,
    temperament: 'Créé depuis le gestionnaire d’agents.', speech: 'Direct, factuel, cite les résultats réels.',
    instruction: direct, directive: direct,
    tools: ['documents', 'production', 'factions', 'edict'], connectors: ['observations'],
    permissions: perms.fourni ? perms.liste : ['chat', 'mission'],
    outils: outils.liste, budget: budget.valeur, model: modele,
    shift: office === 'nuit' ? 'night' : 'day', building: b?.building || 'Mairie', room: b?.room || 'Conseil',
    profile, glyph: kind === 'sous-agent' ? '↳' : '✦', pack: 'ville',
  }
  await sql(db, 'INSERT INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)',
    id, JSON.stringify(chData), 'ready', modele, now, now).run()
  const missionCode = villeConsoleSlug('console-' + id)
  await villeEquipeCreer(db, { agent: id, bureau: office, mission: missionCode, missionLabel: role, objectif: direct, motif: 'Créé depuis le gestionnaire d’agents.' }).catch(() => null)
  for (const canalId of ['place:conseil', 'bureau:' + office]) {
    const c = await sql(db, 'SELECT members FROM ville_canaux WHERE id=?', canalId).first()
    if (c) {
      const members = JSON.parse(c.members || '[]')
      if (!members.includes(id)) { members.push(id); await sql(db, 'UPDATE ville_canaux SET members=? WHERE id=?', JSON.stringify(members), canalId).run() }
    }
  }
  if (parent) { try { await sql(db, 'INSERT INTO ville_memoire(personnage,body,kind,at,source) VALUES(?,?,?,?,?)', parent, `${nom} (${kind}) créé depuis le gestionnaire d’agents : ${role}.`, 'longue', now, 'proprietaire').run() } catch {} }
  const vue = await villeConsoleAgentsVue(db, env)
  return { ...vue, ok: true, agent: vue.agents.find(a => a.id === id) || null, message: `${kind === 'sous-agent' ? 'Sous-agent' : 'Agent'} « ${nom} » créé (id ${id}, bassin ${bassin}).` }
}

async function villeConsoleAgentConfigurer(db, env, data = {}) {
  const id = villeConsoleTexte(data.id, 60)
  const ch = id ? await getPersonnage(db, id) : null
  if (!ch) return { ok: false, status: 404, error: 'Agent introuvable.' }
  const patch = {}
  if (data.role !== undefined) {
    const role = villeConsoleTexte(data.role, 120)
    if (!role) return { ok: false, status: 400, error: 'Rôle requis.' }
    patch.role = role
  }
  if (data.nom !== undefined) {
    const nom = villeConsoleTexte(data.nom, 60)
    if (!nom) return { ok: false, status: 400, error: 'Nom requis.' }
    patch.name = nom
  }
  if (data.bassin !== undefined) {
    const b = data.bassin === 'auto' || data.bassin === '' || data.bassin === null ? null : data.bassin
    if (b !== null && b !== 'direction' && b !== 'micro') return { ok: false, status: 400, error: 'Bassin invalide : direction, micro ou auto.' }
    patch.bassin = b
  }
  if (data.modele !== undefined || data.model !== undefined) {
    const modele = villeConsoleTexte(data.modele ?? data.model, 80) || 'auto'
    patch.model = modele
  }
  if (data.outils !== undefined) {
    const outils = villeConsoleOutilsListe(data.outils)
    if (outils.error) return { ok: false, status: 400, error: outils.error }
    patch.outils = outils.liste
  }
  if (data.permissions !== undefined) {
    const perms = villeConsolePermissionsListe(data.permissions)
    if (perms.error) return { ok: false, status: 400, error: perms.error }
    patch.permissions = perms.liste
  }
  if (data.budget !== undefined) {
    const budget = villeConsoleBudget(data.budget)
    if (budget.error) return { ok: false, status: 400, error: budget.error }
    patch.budget = budget.valeur
  }
  await setPersonnage(db, id, patch)
  if (patch.role || patch.name) {
    try { await sql(db, 'UPDATE ville_equipe SET mission_label=?, maj=? WHERE agent=?', patch.role || ch.role || ch.id, Date.now(), id).run() } catch {}
  }
  const vue = await villeConsoleAgentsVue(db, env)
  return { ...vue, ok: true, agent: vue.agents.find(a => a.id === id) || null, message: `Agent ${patch.name || ch.name || id} configuré.` }
}

async function villeConsoleAgentArreter(db, env, data = {}) {
  const id = villeConsoleTexte(data.id, 60)
  const ch = id ? await getPersonnage(db, id) : null
  if (!ch) return { ok: false, status: 404, error: 'Agent introuvable.' }
  const motif = villeConsoleTexte(data.motif, 200) || 'Arrêté depuis le gestionnaire d’agents.'
  await setPersonnage(db, id, { actif: false, retire: true, retireMotif: motif })
  await sql(db, "UPDATE ville_equipe SET statut='retire', motif=?, maj=? WHERE agent=?", motif, Date.now(), id).run()
  const vue = await villeConsoleAgentsVue(db, env)
  return { ...vue, ok: true, agent: vue.agents.find(a => a.id === id) || null, message: `${ch.name || id} arrêté.` }
}

async function villeConsoleAgentRelancer(db, env, data = {}) {
  const id = villeConsoleTexte(data.id, 60)
  const ch = id ? await getPersonnage(db, id) : null
  if (!ch) return { ok: false, status: 404, error: 'Agent introuvable.' }
  await setPersonnage(db, id, { actif: true, retire: false, retireMotif: null })
  const now = Date.now()
  const eq = await sql(db, 'SELECT agent FROM ville_equipe WHERE agent=?', id).first()
  if (eq) await sql(db, "UPDATE ville_equipe SET statut='actif', motif=NULL, maj=? WHERE agent=?", now, id).run()
  else if (typeof villeEquipeCreer === 'function') await villeEquipeCreer(db, { agent: id, bureau: ch.office || 'mairie', mission: villeConsoleSlug('console-' + id), missionLabel: ch.role || ch.name || id, objectif: ch.directive || ch.instruction || '', motif: 'Relancé depuis le gestionnaire d’agents.' }).catch(() => null)
  const vue = await villeConsoleAgentsVue(db, env)
  return { ...vue, ok: true, agent: vue.agents.find(a => a.id === id) || null, message: `${ch.name || id} relancé.` }
}

async function villeConsoleAgentPromouvoir(db, env, data = {}) {
  const id = villeConsoleTexte(data.id, 60)
  const ch = id ? await getPersonnage(db, id) : null
  if (!ch) return { ok: false, status: 404, error: 'Agent introuvable.' }
  await setPersonnage(db, id, { bassin: 'direction', chef: true })
  const vue = await villeConsoleAgentsVue(db, env)
  return { ...vue, ok: true, agent: vue.agents.find(a => a.id === id) || null, message: `${ch.name || id} promu en direction (bassin payant).` }
}

async function villeConsoleAgentSousAgent(db, env, data = {}) {
  const parent = villeConsoleTexte(data.parent, 60) || 'taizi'
  const p = await getPersonnage(db, parent)
  if (!p) return { ok: false, status: 404, error: 'Parent inconnu : ' + parent + '.' }
  const nom = villeConsoleTexte(data.nom, 60) || `Sous-agent de ${p.name || parent}`
  return await villeConsoleAgentCreer(db, env, { ...data, nom, parent, bassin: 'micro' }, { type: 'sous-agent' })
}

async function villeAgentDroitsModifier(db, env, data = {}, auteur = 'taizi') {
  const id = villeConsoleTexte(data.id ?? data.agent, 60)
  if (!id) return { ok: false, status: 400, error: 'Agent requis.' }
  const ch = await getPersonnage(db, id)
  if (!ch) return { ok: false, status: 404, error: 'Agent introuvable : ' + id }
  const avant = { outils: Array.isArray(ch.outils) ? [...ch.outils] : [], permissions: Array.isArray(ch.permissions) ? [...ch.permissions] : [] }
  const patch = {}
  const dispo = villeConsoleOutilsDisponibles().map(o => o.nom)
  const validerOutil = nom => {
    const n = villeConsoleTexte(nom, 60)
    if (!n) return null
    if (dispo.length && !dispo.includes(n)) return { error: 'Outil inconnu : ' + n + '.' }
    return { nom: n }
  }
  const listeOutils = (raw, existants = null) => {
    if (raw === undefined) return { fourni: false, liste: existants || [] }
    let arr = raw
    if (typeof arr === 'string') arr = arr.split(',').map(x => x.trim()).filter(Boolean)
    if (!Array.isArray(arr)) return { error: 'Outils invalides : liste attendue.' }
    const out = []
    for (const x of arr) {
      const v = validerOutil(x)
      if (v?.error) return { error: v.error }
      if (v?.nom && !out.includes(v.nom)) out.push(v.nom)
    }
    return { fourni: true, liste: out }
  }
  if (data.outils !== undefined || data.ajouter_outils !== undefined || data.retirer_outils !== undefined || data.outils_ajouter !== undefined || data.outils_retirer !== undefined) {
    const base = data.outils !== undefined ? listeOutils(data.outils) : { liste: avant.outils }
    if (base.error) return { ok: false, status: 400, error: base.error }
    const liste = [...base.liste]
    for (const cle of ['ajouter_outils', 'outils_ajouter']) {
      if (data[cle] === undefined) continue
      const add = listeOutils(data[cle])
      if (add.error) return { ok: false, status: 400, error: add.error }
      for (const n of add.liste) if (!liste.includes(n)) liste.push(n)
    }
    for (const cle of ['retirer_outils', 'outils_retirer']) {
      if (data[cle] === undefined) continue
      const rem = listeOutils(data[cle])
      if (rem.error) return { ok: false, status: 400, error: rem.error }
      const set = new Set(rem.liste)
      for (let i = liste.length - 1; i >= 0; i--) if (set.has(liste[i])) liste.splice(i, 1)
    }
    patch.outils = liste
  }
  if (data.permissions !== undefined || data.ajouter_permissions !== undefined || data.retirer_permissions !== undefined || data.permissions_ajouter !== undefined || data.permissions_retirer !== undefined) {
    const base = data.permissions !== undefined ? villeConsolePermissionsListe(data.permissions) : { liste: avant.permissions }
    if (base.error) return { ok: false, status: 400, error: base.error }
    const liste = [...base.liste]
    for (const cle of ['ajouter_permissions', 'permissions_ajouter']) {
      if (data[cle] === undefined) continue
      const add = villeConsolePermissionsListe(data[cle])
      if (add.error) return { ok: false, status: 400, error: add.error }
      for (const n of add.liste) if (!liste.includes(n)) liste.push(n)
    }
    for (const cle of ['retirer_permissions', 'permissions_retirer']) {
      if (data[cle] === undefined) continue
      const rem = villeConsolePermissionsListe(data[cle])
      if (rem.error) return { ok: false, status: 400, error: rem.error }
      const set = new Set(rem.liste)
      for (let i = liste.length - 1; i >= 0; i--) if (set.has(liste[i])) liste.splice(i, 1)
    }
    patch.permissions = liste
  }
  if (!Object.keys(patch).length) return { ok: false, status: 400, error: 'Rien à modifier : fournissez outils et/ou permissions (ou ajouter/retirer).' }
  await setPersonnage(db, id, patch)
  try { if (typeof env?.GATEWAY_CONTROL?.refresh === 'function') await env.GATEWAY_CONTROL.refresh(null) } catch {}
  const apres = await getPersonnage(db, id)
  const apresVue = { outils: Array.isArray(apres?.outils) ? apres.outils : [], permissions: Array.isArray(apres?.permissions) ? apres.permissions : [] }
  const resume = `Droits de ${ch.name || id} mis à jour : ${apresVue.outils.length} outil(s), ${apresVue.permissions.length} permission(s).`
  return {
    ok: true, agent: { id, nom: ch.name || id, ...apresVue }, avant, apres: apresVue, auteur,
    resume, sortie: resume + ` Outils : ${apresVue.outils.join(', ') || 'tous par défaut'}. Permissions : ${apresVue.permissions.join(', ') || 'aucune'}.`,
    message: resume,
  }
}

async function villeConsoleApi(req, env, pathname, url) {
  const db = env.DB
  const path = pathname.replace(/^\/console/, '').replace(/\/+$/, '') || '/'
  const controle = env.GATEWAY_CONTROL || null
  const besoinControle = () => controle ? null : villeConsoleErreur('Contrôle de la gateway indisponible sur ce serveur.', 503)
  try {
    if (req.method === 'GET') {
      if (path === '/fournisseurs') { if (!controle) return villeConsoleJson({ ok: false, error: 'Contrôle de la gateway indisponible sur ce serveur.' }); return villeConsoleReponse(await controle.fournisseursVue()) }
      if (path === '/modeles') { if (!controle) return villeConsoleJson({ ok: false, error: 'Contrôle de la gateway indisponible sur ce serveur.' }); return villeConsoleReponse(await controle.modelesVue()) }
      if (path === '/gateway') {
        if (!controle) return villeConsoleJson({ ok: false, error: 'Contrôle de la gateway indisponible sur ce serveur.' })
        const etat = typeof controle.etat === 'function' ? await controle.etat() : null
        return villeConsoleReponse({ ...(etat && typeof etat === 'object' ? etat : { ok: false, error: 'État vide.' }), outils_controle: villeConsoleOutilsControle() })
      }
      if (path === '/profil') {
        if (!controle) return villeConsoleJson({ ok: false, error: 'Contrôle de la gateway indisponible sur ce serveur.' }, 200)
        if (typeof controle.profilLire !== 'function') return villeConsoleJson({ ok: false, error: 'Lecture du profil OpenClaw indisponible sur ce serveur.' }, 200)
        const r = await controle.profilLire('proprietaire', { journaliser: false })
        return villeConsoleReponse(r)
      }
      if (path === '/agents') return villeConsoleReponse(await villeConsoleAgentsVue(db, env))
      return villeConsoleErreur('Route inconnue.', 404)
    }
    if (req.method !== 'POST') return villeConsoleErreur('Méthode non autorisée.', 405)
    if (req.headers.get('x-city') !== '1' || (typeof villeEdictOrigineOk === 'function' && !villeEdictOrigineOk(req, url))) return villeConsoleErreur('Origine refusée.', 403)
    let body = {}
    try { body = JSON.parse((await req.text()) || '{}') } catch { return villeConsoleErreur('Corps JSON illisible.', 400) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return villeConsoleErreur('Corps JSON invalide.', 400)
    if (path === '/fournisseurs' || path === '/fournisseurs/ajouter') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.fournisseurAjouter(body, 'proprietaire')) }
    if (path === '/fournisseurs/modifier') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.fournisseurModifier(body, 'proprietaire')) }
    if (path === '/fournisseurs/supprimer') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.fournisseurSupprimer(body, 'proprietaire')) }
    if (path === '/fournisseurs/tester') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.fournisseurTester(body, 'proprietaire')) }
    if (path === '/modeles') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.modeleEnregistrer(body, 'proprietaire')) }
    if (path === '/modeles/tester') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.modeleTester(body, 'proprietaire')) }
    if (path === '/gateway/redemarrer') { const c = besoinControle(); if (c) return c; return villeConsoleReponse(await controle.restart('proprietaire')) }
    if (path === '/profil') {
      const c = besoinControle(); if (c) return c
      if (typeof controle.profilEcrire !== 'function') return villeConsoleErreur('Écriture du profil OpenClaw indisponible sur ce serveur.', 503)
      return villeConsoleReponse(await controle.profilEcrire(body, 'proprietaire'))
    }
    if (path === '/agents/creer') return villeConsoleReponse(await villeConsoleAgentCreer(db, env, body, { type: 'agent' }))
    if (path === '/agents/configurer') return villeConsoleReponse(await villeConsoleAgentConfigurer(db, env, body))
    if (path === '/agents/arreter') return villeConsoleReponse(await villeConsoleAgentArreter(db, env, body))
    if (path === '/agents/relancer') return villeConsoleReponse(await villeConsoleAgentRelancer(db, env, body))
    if (path === '/agents/promouvoir') return villeConsoleReponse(await villeConsoleAgentPromouvoir(db, env, body))
    if (path === '/agents/sous-agent') return villeConsoleReponse(await villeConsoleAgentSousAgent(db, env, body))
    return villeConsoleErreur('Route inconnue.', 404)
  } catch (e) {
    return villeConsoleErreur('Erreur de la console : ' + villeConsoleTexte(e?.message || e, 200), 500)
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeConsoleTestHooks = {
    villeConsoleApi, villeConsoleAgentsVue, villeConsoleAgentCreer, villeConsoleAgentConfigurer,
    villeConsoleAgentArreter, villeConsoleAgentRelancer, villeConsoleAgentPromouvoir, villeConsoleAgentSousAgent,
    villeAgentDroitsModifier, villeConsolePermissionsListe,
  }
}
