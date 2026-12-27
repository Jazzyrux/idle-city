// Idle City · Edict — API de l'écran Ordonner (Taizi, tâches, créations) et fil de Taizi.
async function villeEdictOrderReply(db, env, text) {
  const channel = 'person:taizi'
  const ch = await getPersonnage(db, 'taizi')
  if (!ch) return { status: 404, body: { error: 'Personnage Taizi inconnu' } }
  // Conversation simple : Taizi répond en son nom, sans créer de tâche.
  if (!villeEdictIsOrder(text)) return villeChat(db, env, { channel, text })
  const started = Date.now()
  await villeAddMessage(db, { channel, sender: 'proprietaire', role: 'user', body: text, kind: 'chat' })
  let tacheId
  try { tacheId = await villeEdictCreateTask(db, text, 'proprietaire') } catch { tacheId = null }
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
  const answer = `Tâche réelle n°${tacheId} enregistrée. Le travail continue derrière : zhongshu planifie, menxia contrôle, shangshu distribue aux ministères, puis rapport final.${zoneNote ? ' ' + zoneNote : ''}`
  const msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: answer, kind: 'ordre', meta: { edict: { tache: tacheId, etat: 'recue' }, tools: [] } })
  await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
    ch.id, 'ordre', 'edict', JSON.stringify({ question: text.slice(0, 300), tache: tacheId }), answer, 1, started, Date.now() - started).run()
  await villeRemember(db, ch.id, `Ordre : ${text.slice(0, 160)} → tâche n°${tacheId}`, 'courte', 'ordre')
  await villeMarkActivity(db, ch.id, { status: 'done', action: 'Ordre reçu · tâche n°' + tacheId, detail: text.slice(0, 200), kind: 'ordre', extra: { tache: tacheId } }).catch(() => {})
  // Lancement en arrière-plan, sans bloquer la réponse HTTP.
  setTimeout(() => { villeEdictRunSafe(db, env, tacheId, text).catch(() => {}) }, 0)
  return { status: 200, body: { ok: true, message: msg, tache: tacheId, etat: 'recue', messages: await villeHistory(db, channel, 6) } }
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
  // Les directives du pack Édict font foi : elles sont resynchronisées en base.
  try {
    const pack = JSON.parse(files['/data/ville/edict.json'])
    for (const r of pack.roles || []) {
      await sql(db, 'UPDATE ville_edict_roles SET nom=?,titre=?,directive=?,office=?,peut_parler_a=?,profil=? WHERE id=?',
        r.name, r.titre, r.directive, r.office, JSON.stringify(r.peutParlerA || []), Number(r.profile) || 0, r.id).run()
    }
  } catch {}
  const pathname = url.pathname.replace(/^\/api\/ville\/edict/, '').replace(/\/+$/, '') || '/'
  if (req.method === 'GET' && pathname === '/') return VILLE_JSON(await villeEdictOverview(db))
  if (req.method === 'GET' && pathname === '/hierarchie') return VILLE_JSON(await villeHierarchyView(db))
  if (req.method === 'GET' && pathname === '/autonomie') return VILLE_JSON(await villeAutonomieVue(db))
  if (req.method === 'GET' && pathname === '/droits') return VILLE_JSON(await villeDroitsView(db))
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
  if (pathname === '/ordre') {
    const text = String(body?.text || '').trim()
    if (!text || text.length > 1500) return villeError('Message vide ou trop long (1500 caractères maximum)')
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
