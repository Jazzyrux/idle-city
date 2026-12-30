// Idle City · Edict — API de l'écran Ordonner (Taizi, tâches, créations) et fil de Taizi.
// Une tâche rejetée car le plan n'a pas été produit (réponse vide d'un modèle à raisonnement)
// est reprise au même identifiant quand le même ordre est relancé, au lieu de créer un doublon.
function villeEdictOrdreNorm(text) {
  return String(text || '')
    .replace(/^\/(?:ordre|edict)\s+/i, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function villeEdictOrdreRacine(mot) {
  let m = String(mot || '')
  let avant = ''
  while (m.length > 4 && m !== avant) {
    avant = m
    m = m.replace(/(?:er|ez|ons|ent|es|e|s|x)$/, '')
  }
  return m
}

const VILLE_EDICT_MOTS_VIDES = new Set(['le', 'la', 'les', 'un', 'une', 'de', 'du', 'des', 'et', 'a', 'au', 'aux', 'en', 'pour', 'par', 'sur', 'avec', 'ce', 'cette', 'ces', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa', 'ses', 'dans', 'qui', 'que', 'quoi', 'dont', 'ou', 'est', 'sont', 'fais', 'faire', 'peux', 'tu', 'je', 'il', 'elle', 'nous', 'vous', 'ils', 'elles'])
const VILLE_EDICT_MOIS = new Set(['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'])

function villeEdictOrdreMots(text) {
  return villeEdictOrdreNorm(text).split(' ')
    .filter(m => m && !VILLE_EDICT_MOTS_VIDES.has(m) && !/^\d+$/.test(m) && !VILLE_EDICT_MOIS.has(m))
    .map(villeEdictOrdreRacine)
}

// Deux textes désignent le même ordre si leur forme normalisée est égale, si l'un contient
// l'autre, ou si les mots significatifs du plus court (racines : organise/organiser) se
// retrouvent dans le plus long. Un ordre court de l'API correspond ainsi à la version
// enrichie par Taizi (date, contexte), sans confondre deux demandes différentes.
function villeEdictOrdreCorrespond(a, b) {
  const na = villeEdictOrdreNorm(a)
  const nb = villeEdictOrdreNorm(b)
  if (!na || !nb) return false
  if (na === nb) return true
  if (na.length >= 12 && nb.length >= 12 && (na.includes(nb) || nb.includes(na))) return true
  const ma = [...new Set(villeEdictOrdreMots(a))]
  const mb = [...new Set(villeEdictOrdreMots(b))]
  if (!ma.length || !mb.length) return false
  const petits = ma.length <= mb.length ? ma : mb
  const grands = new Set(ma.length <= mb.length ? mb : ma)
  const trouves = petits.filter(m => grands.has(m)).length
  if (petits.length === 1) return trouves === 1 && Math.max(ma.length, mb.length) <= 6
  return trouves >= 2 && trouves / petits.length >= 0.8
}

async function villeEdictTacheRejouable(db, ordre) {
  const cible = villeEdictOrdreNorm(ordre)
  if (!cible) return null
  const rows = (await sql(db, "SELECT id,ordre,titre,etat,plan FROM ville_edict_taches WHERE etat IN ('rejetee','bloquee') ORDER BY id DESC LIMIT 500").all()).results || []
  for (const row of rows) {
    if (!villeEdictOrdreCorrespond(row.ordre, ordre) && !villeEdictOrdreCorrespond(row.titre, ordre)) continue
    let plan = []
    try { plan = JSON.parse(row.plan || '[]') } catch { plan = [] }
    if (Array.isArray(plan) && plan.length) continue
    // Un plan vide sur une tâche rejetée ou bloquée vient d'un échec de planification :
    // le même ordre relancé reprend cette tâche, même si Taizi a enrichi le texte enregistré.
    return row
  }
  return null
}

async function villeEdictTacheReprendre(db, row) {
  // Si l'ancienne exécution vient d'écrire son rejet et achève son nettoyage en arrière-plan,
  // on attend sa fin réelle avant de remettre la tâche en file, pour ne pas perdre la reprise.
  const cle = typeof villeEdictCle === 'function' && typeof villeEdictRunning !== 'undefined' ? villeEdictCle(db, row.id) : null
  if (cle) for (let i = 0; i < 200 && villeEdictRunning.has(cle); i++) await new Promise(r => setTimeout(r, 25))
  const now = Date.now()
  await sql(db, 'UPDATE ville_edict_taches SET etat=?,plan=?,revue=?,revue_motif=?,distribution=?,resultats=?,rapport=?,maj=? WHERE id=?',
    'recue', '[]', null, null, '[]', '[]', null, now, row.id).run()
  await villeEdictTrace(db, row.id, 'taizi', 'reprise', `Ordre relancé correspondant (texte normalisé, enrichissement Taizi accepté) : tâche n°${row.id} reprise (plan vide précédent), l'historique de trace est conservé.`, 1).catch(() => {})
}

async function villeEdictOrderReply(db, env, text) {
  const channel = 'person:taizi'
  const ch = await getPersonnage(db, 'taizi')
  if (!ch) return { status: 404, body: { error: 'Personnage Taizi inconnu' } }
  // Conversation simple : Taizi répond en son nom, sans créer de tâche.
  if (!villeEdictIsOrder(text)) return villeChat(db, env, { channel, text })
  const started = Date.now()
  const cahier = villeEdictEstCahier(text)
  // Anti-doublon : un même cahier déjà enregistré n'est pas recréé une seconde fois.
  if (cahier) {
    const deja = await sql(db, 'SELECT id,etat,plan FROM ville_edict_taches WHERE ordre=? ORDER BY id LIMIT 1', text.trim().slice(0, 20000)).first()
    if (deja) {
      // Un cahier déjà attribué mais dont les lots n'ont pas encore de tâche est repris
      // une seule fois (passe bornée), pour que le déploiement débloque l'ordre existant.
      const plan = (() => { try { return JSON.parse(deja.plan || '[]') } catch { return [] } })()
      if (Array.isArray(plan) && plan.some(p => p?.cahier && p.etat === 'attribue')) villeEdictLotsPlanifier(db, env, deja.id)
      const messages = await villeHistory(db, channel, 6)
      return { status: 200, body: { ok: true, deja: true, tache: deja.id, etat: deja.etat, cahier: true, message: { body: `Cahier déjà enregistré sous la tâche n°${deja.id} (${deja.etat}).` }, messages } }
    }
  }
  await villeAddMessage(db, { channel, sender: 'proprietaire', role: 'user', body: text, kind: 'chat' })
  let tacheId
  let reprise = false
  const rejouable = cahier ? null : await villeEdictTacheRejouable(db, text)
  if (rejouable) {
    tacheId = rejouable.id
    reprise = true
    await villeEdictTacheReprendre(db, rejouable)
  } else {
    try { tacheId = await villeEdictCreateTask(db, text, 'proprietaire') } catch { tacheId = null }
  }
  if (!tacheId) {
    const r = await villeRespond(db, env, ch, channel, text)
    return r.ok ? { status: 200, body: { ok: true, message: r.message, messages: await villeHistory(db, channel, 6) } } : { status: r.status || 502, body: { error: r.error } }
  }
  // Réponse immédiate : la tâche est enregistrée et rendue avec son identifiant.
  // Le travail réel (plan, revue, ministères, rapport) continue derrière.
  let zoneNote = ''
  if (villeEdictDeliveryItems(text).length) {
    try { zoneNote = (await villeAtlasResolveOrderZone(db, text))?.note || '' } catch {}
  }
  const answer = reprise
    ? `Tâche réelle n°${tacheId} reprise (même identifiant, historique conservé) : zhongshu replanifie avec le budget adapté, menxia contrôle, shangshu distribue aux ministères, puis rapport final.${zoneNote ? ' ' + zoneNote : ''}`
    : cahier
      ? `Cahier des charges reçu en entier (${text.length} caractères) et enregistré sous la tâche réelle n°${tacheId}. Taizi le découpe et le distribue aux ministères ; l’avancement se voit dans l’écran Activité.`
      : `Tâche réelle n°${tacheId} enregistrée. Le travail continue derrière : zhongshu planifie, menxia contrôle, shangshu distribue aux ministères, puis rapport final.${zoneNote ? ' ' + zoneNote : ''}`
  const msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: answer, kind: 'ordre', meta: { edict: { tache: tacheId, etat: 'recue' }, tools: [] } })
  await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
    ch.id, 'ordre', 'edict', JSON.stringify({ question: text.slice(0, 300), tache: tacheId }), answer, 1, started, Date.now() - started).run()
  await villeRemember(db, ch.id, `Ordre : ${text.slice(0, 160)} → tâche n°${tacheId}`, 'courte', 'ordre')
  await villeMarkActivity(db, ch.id, { status: 'done', action: 'Ordre reçu · tâche n°' + tacheId, detail: text.slice(0, 200), kind: 'ordre', extra: { tache: tacheId } }).catch(() => {})
  // Lancement en arrière-plan, sans bloquer la réponse HTTP.
  setTimeout(() => { villeEdictRunSafe(db, env, tacheId, text).catch(() => {}) }, 0)
  return { status: 200, body: { ok: true, message: msg, tache: tacheId, etat: 'recue', cahier, ...(reprise ? { reprise: true } : {}), messages: await villeHistory(db, channel, 6) } }
}

// L'origine d'un POST est acceptée si elle est celle de la requête (accès direct)
// ou celle du proxy local qui réécrit Host en boucle locale et annonce l'hôte
// public dans X-Forwarded-Host (Caddy). Une origine étrangère reste refusée.
function villeEdictOrigineOk(req, url) {
  const origin = req.headers.get('origin')
  if (!origin) return true
  if (origin === url.origin) return true
  const host = String(req.headers.get('host') || url.host || '')
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const forwarded = String(req.headers.get('x-forwarded-host') || '').split(',')[0].trim()
    return Boolean(forwarded) && parsed.host === forwarded
  } catch { return false }
}

async function edictApi(req, env, url) {
  const db = env.DB
  await ensureVille(db)
  // Les directives du pack Édict sont resynchronisées en base, complétées par la mission
  // propre de l'équipe : rôles actifs seulement, aucun compteur interne dans les planifications.
  try {
    const pack = JSON.parse(files['/data/ville/edict.json'])
    const equipeRows = await villeEquipeRows(db)
    const eqById = new Map(equipeRows.map(r => [r.agent, r]))
    const actifs = equipeRows.filter(r => r.statut === 'actif').map(r => `${r.agent} (${r.mission_label})`).join(', ')
    for (const r of pack.roles || []) {
      let directive = String(r.directive || '')
      const eq = eqById.get(r.id)
      if (r.id === 'zhongshu') directive = `Tu planifies pour l'équipe active : ${actifs}. Chaque sous-tâche cite un agent actif, un bureau, un objectif, une zone ou une source cible et un livrable attendu. Pour une mission générale, chaque ministère utile produit un document Markdown réel dans l'OUTBOX avec ses outils et son modèle ; pour ATLAS, le plan couvre les ministères qui mesurent réellement la zone (hubu, bingbu, libu) et livrent des mesures datées. N'inclus jamais de compteur interne (exécutions, agents, robots, tâches, zones au catalogue).`
      if (r.id === 'menxia') directive = `Tu contrôles chaque plan avant distribution. Refuse tout plan vide, sans consigne concrète, visant un agent retiré ou un compteur interne (exécutions, agents, robots, tâches, zones au catalogue). Vérifie que chaque sous-tâche promet une livraison neuve vérifiable avec sa provenance. Réponds uniquement en JSON {"approuve":true|false,"motif":"..."}. Pour ATLAS, tu vérifies que le plan produit des livraisons réelles par les bureaux ; pour une mission générale, un document OUTBOX réel par ministère actif.`
      if (r.id === 'shangshu') directive = `Tu distribues une tâche à la fois par les droits et l'OUTBOX. Chaque tâche finit par une livraison neuve liée à l'agent, au bureau, à la zone, à la source et à la mesure ; sans livraison neuve, tu refuses de clore la tâche. Puis tu compiles le rapport réel. Pour ATLAS, tu comptes les livraisons réellement écrites et tu les cites dans le rapport.`
      if (eq && eq.statut === 'actif') directive += ` Ta mission propre : ${eq.objectif}`
      await sql(db, 'UPDATE ville_edict_roles SET nom=?,titre=?,directive=?,office=?,peut_parler_a=?,profil=? WHERE id=?',
        r.name, r.titre, directive, r.office, JSON.stringify(r.peutParlerA || []), Number(r.profile) || 0, r.id).run()
      const prow = await sql(db, 'SELECT data FROM ville_personnages WHERE id=?', r.id).first()
      if (prow) {
        try {
          const data = JSON.parse(prow.data || '{}')
          if (data.directive !== directive || data.instruction !== directive) {
            data.directive = directive
            data.instruction = directive
            await sql(db, 'UPDATE ville_personnages SET data=?,updated=? WHERE id=?', JSON.stringify(data), Date.now(), r.id).run()
          }
        } catch {}
      }
    }
  } catch {}
  const pathname = url.pathname.replace(/^\/api\/ville\/edict/, '').replace(/\/+$/, '') || '/'
  if (req.method === 'GET' && pathname === '/') return VILLE_JSON(await villeEdictOverview(db))
  if (req.method === 'GET' && pathname === '/hierarchie') return VILLE_JSON(await villeHierarchyView(db))
  if (req.method === 'GET' && pathname === '/activite') {
    const vue = await villeActiviteVue(db)
    // Reprise unique d'un cahier déjà attribué avant cette version : ses lots encore
    // « attribue » sont exécutés une seule fois. Une fois livrés ou bloqués, plus rien.
    if (vue.cahier && Array.isArray(vue.cahier.parts) && vue.cahier.parts.some(p => p.etat_brut === 'attribue')) {
      villeEdictLotsPlanifier(db, env, vue.cahier.id)
    }
    return VILLE_JSON(vue)
  }
  if (req.method === 'GET' && pathname === '/autonomie') return VILLE_JSON(await villeAutonomieVue(db))
  if (req.method === 'GET' && pathname === '/droits') return VILLE_JSON(await villeDroitsView(db, env))
  if (req.method === 'GET' && (['/budget', '/recrutements', '/executions', '/github'].includes(pathname) || pathname.startsWith('/openclaw'))) { const starnet = await villeStarnetGet(db, pathname, env, url); if (starnet) return VILLE_JSON(starnet) }
  if (req.method === 'GET' && pathname === '/outbox') {
    const limit = Number(url.searchParams.get('limit') || 60)
    return VILLE_JSON(await villeOutboxView(db, { bureau: url.searchParams.get('bureau') || '', limit: Number.isFinite(limit) && limit > 0 ? Math.min(200, limit) : 60 }))
  }
  if (req.method === 'GET' && pathname === '/outbox/fichier') return villeOutboxResponse(db, url)
  if (req.method === 'GET' && pathname === '/taches') {
    const id = url.searchParams.get('id')
    return VILLE_JSON({ ok: true, taches: await villeEdictTachesList(db, id ? Number(id) : null) })
  }
  if (req.method === 'GET' && pathname === '/livraisons') {
    // Vue légère par défaut (contour dit en clair, sans coordonnées) ; `?geometry=1` sert le MultiPolygon complet à la demande.
    const geometry = url.searchParams.get('geometry') === '1'
    const list = await villeAtlasReadDeliveries()
    return VILLE_JSON({ ok: true, dossier: 'data/atlas/idle-it', geometry, livraisons: geometry ? list : list.map(d => ({ ...d, zone: villeAtlasSlimZone(d.zone) })) })
  }
  if (req.method === 'GET' && pathname === '/production') {
    // Écran unique de production : qui travaille, ce qui vient d'être livré, comptes réels,
    // et fiches liées (agent, bureau, tâche, zone, source) avec retour vers chaque livraison.
    const kind = url.searchParams.get('kind')
    const out = kind
      ? await villeAtlasProductionDetail(db, env, req.url, kind, url.searchParams.get('id') || '', req.headers)
      : await villeAtlasProductionOverview(db, env, req.url, req.headers)
    return Response.json(out, { status: out.ok ? 200 : (out.status || 404), headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (req.method === 'GET' && pathname === '/atlas') {
    // Calque ATLAS (sans géométrie) et contour servi à la demande par le pipeline.
    const out = await villeAtlasAtlasView(db, env, req.url, url.searchParams, req.headers)
    return Response.json(out, { status: out.ok ? 200 : (out.status || 502), headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (req.method !== 'POST') return villeError('Méthode non autorisée', 405)
  if (req.headers.get('x-city') !== '1' || !villeEdictOrigineOk(req, url)) return villeError('Origine refusée', 403)
  let body
  try { body = JSON.parse((await req.text()) || '{}') } catch { return villeError('Corps JSON illisible') }
  { const starnet = await villeStarnetPost(db, env, pathname, body); if (starnet) return starnet }
  if (pathname === '/ordre') {
    const text = String(body?.text || '').trim()
    if (!text || text.length > 20000) return villeError('Message vide ou trop long (20000 caractères maximum)')
    const r = await villeEdictOrderReply(db, env, text)
    return r.status === 200 ? VILLE_JSON(r.body) : villeError(r.body.error || 'Échec', r.status)
  }
  if (pathname === '/cycle') {
    const r = await villeEdictAutonomousCycle(db, env)
    return VILLE_JSON(r)
  }
  if (pathname === '/creer') {
    const r = await villeEdictCreate(db, env, {
      type: body.type || 'agent', nom: body.nom || '', role: body.role || '', directive: body.directive || '',
      bureau: body.bureau || '', parent: body.parent || null, par: body.par || (body.type === 'robot' ? 'gongbu' : 'libu_hr'),
      tache: body.tache ?? null,
    })
    if (!r.ok) return villeError(r.message, r.status || 409)
    return VILLE_JSON({ ok: true, message: r.message, cible: r.cible, cout: r.cout, budgetRestant: r.budgetRestant, agent: r.agent, robot: r.robot })
  }
  return villeError('Route inconnue', 404)
}
