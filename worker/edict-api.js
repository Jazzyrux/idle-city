// Idle City · Edict — API de l'écran Ordonner (Taizi, tâches, créations) et fil de Taizi.
async function villeEdictOrderReply(db, env, text) {
  const channel = 'person:taizi'
  const ch = await getPersonnage(db, 'taizi')
  if (!ch) return { status: 404, body: { error: 'Personnage Taizi inconnu' } }
  // Conversation simple : Taizi répond en son nom, sans créer de tâche.
  if (!villeEdictIsOrder(text)) return villeChat(db, env, { channel, text })
  const userMsg = await villeAddMessage(db, { channel, sender: 'proprietaire', role: 'user', body: text, kind: 'chat' })
  let tacheId
  try { tacheId = await villeEdictCreateTask(db, text, 'proprietaire') } catch { tacheId = null }
  if (!tacheId) {
    const r = await villeRespond(db, env, ch, channel, text)
    return r.ok ? { status: 200, body: { ok: true, message: r.message, messages: await villeHistory(db, channel, 6) } } : { status: r.status || 502, body: { error: r.error } }
  }
  const history = (await villeHistory(db, channel, 12)).slice(0, -1)
  const toolRun = await villeRunTools(db, env, ch, text, channel)
  const baseContext = await villeContext(db, env, ch)
  const extra = `Tâche réelle n°${tacheId} créée dans ville_edict_taches (état reçue). Elle passe maintenant par zhongshu (plan), menxia (contrôle), shangshu (distribution aux ministères) puis rapport final. Confirme au propriétaire que la tâche est créée et lancée.`
  const context = [toolRun.facts.join('\n'), baseContext, extra].filter(Boolean).join('\n')
  const started = Date.now()
  try {
    const { text: modelAnswer, model } = await villeModel(env, ch, history, text, context)
    let answer = modelAnswer
    for (const refusal of toolRun.refusals) if (!answer.toLowerCase().includes('refus')) answer += '\n\n' + refusal
    const msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: answer, kind: 'ordre', model, meta: { contextUsed: Boolean(context), tools: toolRun.tools, edict: { tache: tacheId, etat: 'recue' } } })
    await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
      ch.id, 'modele', model, JSON.stringify({ question: text.slice(0, 300) }), answer.slice(0, 900), 1, started, Date.now() - started).run()
    await villeRemember(db, ch.id, `Ordre : ${text.slice(0, 160)} → tâche n°${tacheId} : ${answer.slice(0, 200)}`, 'courte', 'ordre')
    const at = Date.now()
    await sql(db, 'UPDATE ville_personnages SET data=?,updated=? WHERE id=?',
      JSON.stringify({ ...ch, status: 'done', lastAt: at, history: [{ at, kind: 'ordre', question: text.slice(0, 160), answer: answer.slice(0, 200), ok: true, tache: tacheId }, ...(ch.history || [])].slice(0, 30) }), at, ch.id).run()
    if (env?.GATEWAY) { villeEdictRun(db, env, tacheId, text).catch(() => {}) }
    else await villeEdictRun(db, env, tacheId, text)
    return { status: 200, body: { ok: true, message: msg, tache: tacheId, messages: await villeHistory(db, channel, 6) } }
  } catch (error) {
    const message = String(error?.message || error).slice(0, 240)
    await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
      ch.id, 'modele', ch.model || 'auto', JSON.stringify({ question: text.slice(0, 300) }), message, 0, started, Date.now() - started).run()
    await villeAddMessage(db, { channel, personnage: ch.id, sender: 'systeme', role: 'assistant', body: `Réponse impossible : ${message}. Aucune réponse factice n'est affichée.`, kind: 'erreur', meta: { error: message } })
    return { status: error?.status || 502, body: { error: message, tache: tacheId } }
  }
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
  if (req.method === 'GET' && pathname === '/livraisons') return VILLE_JSON({ ok: true, dossier: 'data/atlas/idle-it', livraisons: await villeAtlasReadDeliveries() })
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
