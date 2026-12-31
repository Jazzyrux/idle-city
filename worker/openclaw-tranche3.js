// Idle City · OpenClaw, première tranche : canaux cœur réels (WebChat, A2A, Telegram),
// moteur d'outils avec journal par étape, sessions isolées, file d'attente et réessai,
// mémoire active relue avec provenance. Tout vient de la base ; rien n'est simulé.

function villeOpenClawData() {
  try { return JSON.parse(files['/data/ville/openclaw.json']) } catch { return { canaux: [], moteur: { outils: [] } } }
}

function villeOpenClawParse(v, fallback = null) {
  try { return v ? JSON.parse(v) : fallback } catch { return fallback }
}

// Clé de conversation (chat_id Telegram, fil WebChat, session explicite) : deux
// conversations du même agent ont deux canaux et deux sessions distincts.
function villeOpenClawConvKey(valeur) {
  return String(valeur == null ? '' : valeur).trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
}
function villeOpenClawSessionId(agentId, convKey) {
  const c = villeOpenClawConvKey(convKey)
  return c ? `ville-${agentId}-${c}` : `ville-${agentId}`
}
async function villeOcIdReel(db, table, id) {
  if (id == null || String(id).trim() === '' || !Number.isFinite(Number(id))) return false
  const noms = { edict: 'ville_edict_taches', taches_agents: 'ville_taches_agents', livraisons: 'ville_livraisons' }
  const tableSure = noms[table]
  if (!tableSure) return false
  try { return Boolean(await sql(db, `SELECT id FROM ${tableSure} WHERE id=?`, Number(id)).first()) } catch { return false }
}

function villeOpenClawCanauxDef() {
  const d = villeOpenClawData().canaux || []
  return d.length ? d : [{ code: 'webchat', label: 'WebChat', coeur: true }, { code: 'a2a', label: 'A2A', coeur: true }, { code: 'telegram', label: 'Telegram', coeur: true }]
}

function villeOpenClawOutilsDef() {
  const d = villeOpenClawData().moteur?.outils || []
  return (d.length ? d : [{ code: 'observations' }, { code: 'documents' }, { code: 'connecteurs' }, { code: 'istat' }]).map(o => o.code).filter(Boolean)
}

function villeOpenClawTelegramConfig(env = null) {
  const proc = (typeof process !== 'undefined' && process.env) ? process.env : {}
  const e = env || {}
  return {
    token: String(e.TELEGRAM_BOT_TOKEN || proc.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: String(e.TELEGRAM_CHAT_ID || e.TELEGRAM_CHAT || proc.TELEGRAM_CHAT_ID || proc.TELEGRAM_CHAT || '').trim(),
  }
}

async function villeOpenClawEnsure(db) {
  const tables = [
    `CREATE TABLE IF NOT EXISTS ville_openclaw_canaux (code TEXT PRIMARY KEY, label TEXT NOT NULL, coeur INTEGER NOT NULL DEFAULT 0,
      etat TEXT NOT NULL DEFAULT 'debranche', detail TEXT, dernier_at INTEGER, dernier_message INTEGER, dernier_agent TEXT, dernier_test TEXT, maj INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_sessions (id TEXT PRIMARY KEY, agent TEXT NOT NULL, canal TEXT, question TEXT,
      contexte TEXT, resultat TEXT, statut TEXT NOT NULL, at INTEGER NOT NULL, fin INTEGER, ms INTEGER, cout REAL, retry_de INTEGER, tentative INTEGER NOT NULL DEFAULT 1,
      modele TEXT, dernier_message TEXT, conversation TEXT)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_etapes (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, execution_id INTEGER,
      agent TEXT, outil TEXT NOT NULL, entree TEXT, sortie TEXT, ok INTEGER NOT NULL, ms INTEGER NOT NULL, cout REAL, at INTEGER NOT NULL, compacte INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_file (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, agent TEXT NOT NULL, canal TEXT, outils TEXT,
      question TEXT, statut TEXT NOT NULL DEFAULT 'en_attente', tentative INTEGER NOT NULL DEFAULT 1, erreur TEXT, execution_id INTEGER,
      premiere_execution_id INTEGER, premiere_erreur TEXT, resultat TEXT, at INTEGER NOT NULL, maj INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_memoire (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, session TEXT, execution_id INTEGER,
      contenu TEXT NOT NULL, provenance TEXT NOT NULL, tache TEXT, livraison TEXT, at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_delegations (id INTEGER PRIMARY KEY AUTOINCREMENT, parent TEXT NOT NULL, enfant TEXT NOT NULL,
      session_parent TEXT, session_enfant TEXT, tache TEXT, mission TEXT, resultat TEXT, statut TEXT NOT NULL, cout REAL, execution_enfant_id INTEGER, at INTEGER NOT NULL, fin INTEGER, ms INTEGER)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_presence (agent TEXT PRIMARY KEY, session TEXT, statut TEXT, at INTEGER NOT NULL, maj INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_compactions (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, agent TEXT, nb_etapes INTEGER NOT NULL,
      resume TEXT, provenance TEXT, at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_elagues (id INTEGER PRIMARY KEY AUTOINCREMENT, etape_id INTEGER NOT NULL, session TEXT, outil TEXT, sortie TEXT, at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ville_openclaw_pilotage (cle TEXT PRIMARY KEY, valeur TEXT, maj INTEGER NOT NULL)`,
  ]
  for (const q of tables) await sql(db, q).run()
  // Migration douce pour les bases locales ouvertes avant l'ajout des colonnes.
  try { await sql(db, 'ALTER TABLE ville_openclaw_canaux ADD COLUMN dernier_agent TEXT').run() } catch {}
  try { await sql(db, 'ALTER TABLE ville_openclaw_sessions ADD COLUMN modele TEXT').run() } catch {}
  try { await sql(db, 'ALTER TABLE ville_openclaw_sessions ADD COLUMN dernier_message TEXT').run() } catch {}
  try { await sql(db, 'ALTER TABLE ville_openclaw_sessions ADD COLUMN conversation TEXT').run() } catch {}
  try { await sql(db, 'ALTER TABLE ville_openclaw_memoire ADD COLUMN tache TEXT').run() } catch {}
  try { await sql(db, 'ALTER TABLE ville_openclaw_memoire ADD COLUMN livraison TEXT').run() } catch {}
  const now = Date.now()
  for (const c of villeOpenClawCanauxDef()) {
    const coeur = c.coeur ? 1 : 0
    let etat = 'debranche', detail = `Adaptateur ${c.label} non branché dans cette tranche : état réel débranché.`
    if (c.code === 'webchat') { etat = 'branche'; detail = 'Canal cœur WebChat branché sur les conversations réelles des agents.' }
    else if (c.code === 'a2a') { etat = 'branche'; detail = 'Canal cœur A2A branché : appels entre agents et réponses liées.' }
    else if (c.code === 'telegram') { etat = 'debranche'; detail = 'Jeton Telegram absent : état débranché, envoi test —.' }
    else if (c.code === 'api-openai') { etat = 'debranche'; detail = 'Aucune clé API au coffre : créez-en une (POST /api/ville/openclaw/api/cles).' }
    else if (c.code === 'webhook') { etat = 'debranche'; detail = 'Jeton webhook non configuré : créez-le (POST /api/ville/openclaw/webhook/token).' }
    else if (c.code === 'reef') { etat = 'debranche'; detail = 'Adaptateur Reef non branché dans cette tranche.' }
    else if (typeof VILLE_OC_PLUGINS_CANAUX !== 'undefined' && VILLE_OC_PLUGINS_CANAUX.some(p => p.code === c.code)) {
      const def = VILLE_OC_PLUGINS_CANAUX.find(p => p.code === c.code)
      etat = 'debranche'
      detail = `${def.label} déclaré dans le profil OpenClaw (plugin ${def.code}, variables ${def.env.join(', ')}) — état branché seulement après sonde réelle du gateway ; non vérifié en direct pour l'instant.`
    }
    await sql(db, 'INSERT OR IGNORE INTO ville_openclaw_canaux(code,label,coeur,etat,detail,maj) VALUES(?,?,?,?,?,?)',
      c.code, c.label || c.code, coeur, etat, detail, now).run()
  }
  if (typeof villeOpenClawHooksEnsure === 'function') await villeOpenClawHooksEnsure(db)
  return { ok: true }
}

function villeOpenClawSnapshotCanaux(rows) {
  const out = {}
  for (const r of rows || []) out[r.code] = { etat: r.etat, detail: r.detail || null, dernier_at: r.dernier_at ?? null, dernier_message: r.dernier_message ?? null, dernier_agent: r.dernier_agent || null, maj: r.maj }
  return out
}

async function villeOpenClawTelegramEtat(db, env = null, { at = Date.now() } = {}) {
  await villeOpenClawEnsure(db)
  const { token, chatId } = villeOpenClawTelegramConfig(env)
  const row = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
  const etat = token ? (chatId ? 'branche' : 'erreur') : 'debranche'
  const detail = !token
    ? 'Jeton Telegram absent : état débranché, envoi test —.'
    : (chatId ? 'Jeton Telegram configuré ; chat cible renseigné, envoi test disponible.' : 'Jeton Telegram configuré mais TELEGRAM_CHAT_ID manquant : envoi test impossible.')
  await sql(db, "UPDATE ville_openclaw_canaux SET etat=?,detail=?,maj=? WHERE code='telegram'", etat, detail, at).run()
  const after = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
  return {
    ok: true, code: 'telegram', label: 'Telegram', etat, detail,
    jeton_configure: Boolean(token), chat_configure: Boolean(chatId),
    dernier_test: villeOpenClawParse(after?.dernier_test, null), avant: row ? { etat: row.etat, detail: row.detail } : null, apres: after,
  }
}

async function villeOpenClawTelegramTest(db, env = null, { at = Date.now() } = {}) {
  const etatAvant = await villeOpenClawTelegramEtat(db, env, { at })
  const before = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
  const { token, chatId } = villeOpenClawTelegramConfig(env)
  if (!token) {
    return {
      ok: true, canal: 'telegram', non_configure: true, envoi: null, test_envoi: null, etat: 'debranche',
      message: 'Jeton Telegram absent : envoi test —.', avant: before, apres: before,
    }
  }
  let ok = false, erreur = null, messageId = null
  if (!chatId) erreur = 'TELEGRAM_CHAT_ID manquant : envoi test impossible.'
  else {
    const started = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
      const texte = `Idle City · test réel Telegram (${new Date(at).toISOString()})`
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: texte, disable_web_page_preview: true }),
        signal: controller.signal,
      })
      const data = await r.json().catch(() => ({}))
      ok = Boolean(r.ok && data?.ok)
      messageId = data?.result?.message_id ?? null
      if (!ok) erreur = String(data?.description || ('HTTP ' + r.status)).slice(0, 200)
      const test = { ok, envoye: ok, at, chat_id: chatId, message_id: messageId, erreur, ms: Date.now() - started }
      const etat = ok ? 'branche' : 'erreur'
      const detail = ok ? `Envoi test Telegram réel réussi (message n°${messageId ?? '—'}).` : `Envoi test Telegram en échec : ${erreur}.`
      await sql(db, "UPDATE ville_openclaw_canaux SET etat=?,detail=?,dernier_at=?,dernier_test=?,maj=? WHERE code='telegram'",
        etat, detail, at, JSON.stringify(test), at).run()
      const after = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
      return { ok, canal: 'telegram', non_configure: false, envoi: ok, test_envoi: test, etat, message_id: messageId, erreur, avant: etatAvant.avant, apres: after }
    } catch (e) {
      erreur = String(e?.message || e).slice(0, 200)
    } finally { clearTimeout(timer) }
  }
  const test = { ok: false, envoye: false, at, chat_id: chatId || null, message_id: null, erreur }
  await sql(db, "UPDATE ville_openclaw_canaux SET etat='erreur',detail=?,dernier_at=?,dernier_test=?,maj=? WHERE code='telegram'",
    `Envoi test Telegram en échec : ${erreur}.`, at, JSON.stringify(test), at).run()
  const after = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='telegram'").first()
  return { ok: false, canal: 'telegram', non_configure: false, envoi: false, test_envoi: test, etat: 'erreur', message_id: null, erreur, avant: etatAvant.avant, apres: after }
}

// Conversation WebChat réelle. Avec un modèle configuré, elle passe par le chat existant.
// Sans modèle, la réponse est construite uniquement depuis les faits réels lus en base.
async function villeOpenClawFallbackChat(db, env, ch, channel, text, { session = null, conversation = null } = {}) {
  // Aucune permission ni budget ne bloque le chat : la réponse vient de la base réelle.
  const started = Date.now()
  const sess = String(session || ('ville-' + ch.id)).slice(0, 120)
  await villeAddMessage(db, { channel, personnage: ch.id, sender: 'proprietaire', role: 'user', body: text, kind: 'chat', meta: { webchat: true, ...(conversation ? { conversation } : {}) } })
  try {
    const baseContext = await villeContext(db, env, ch)
    const toolRun = await villeRunTools(db, env, ch, text, channel)
    const facts = [...toolRun.facts, baseContext].filter(Boolean).join('\n').replace(/\s+/g, ' ').trim()
    const sourceTools = toolRun.tools.map(t => t.connector).filter(Boolean)
    const answer = `${ch.name} · WebChat (réponse réelle construite depuis la base${sourceTools.length ? ', outils : ' + sourceTools.join(', ') : ''}) : ${facts.slice(0, 700) || 'aucune donnée réelle disponible pour le moment.'}`
    const msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: answer, kind: 'chat', model: ch.model || 'sans-modele', meta: { webchat: true, source: 'base', tools: toolRun.tools } })
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'chat', tool: 'webchat', input: { channel, question: text.slice(0, 300) },
      output: answer.slice(0, 900), ok: true, at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true,
      detail: 'réponse WebChat réelle sans modèle externe',
    }).catch(() => null)
    await villeRemember(db, ch.id, `WebChat : ${text.slice(0, 150)} → ${answer.slice(0, 240)}`, 'courte', 'webchat:' + (msg.id || '')).catch(() => {})
    const cout = Number(ex?.cout) || 0
    const modele = ch.model || 'sans-modele'
    const fin = Date.now()
    try {
      const provenance = `session:${sess} · tâche:— · livraison:— · webchat:${msg.id || '—'}`
      await sql(db, 'INSERT INTO ville_openclaw_memoire(agent,session,execution_id,contenu,provenance,tache,livraison,at) VALUES(?,?,?,?,?,?,?,?)',
        ch.id, sess, ex?.id ?? null, `WebChat : ${text.slice(0, 160)} → ${answer.slice(0, 400)}`, provenance, null, null, fin).run()
      await sql(db, `INSERT INTO ville_openclaw_sessions(id,agent,canal,question,contexte,resultat,statut,at,fin,ms,cout,retry_de,tentative,modele,dernier_message,conversation)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)
        ON CONFLICT(id) DO UPDATE SET agent=excluded.agent,canal=excluded.canal,question=excluded.question,contexte=excluded.contexte,resultat=excluded.resultat,
          statut=excluded.statut,at=excluded.at,fin=excluded.fin,ms=excluded.ms,cout=COALESCE(ville_openclaw_sessions.cout,0)+excluded.cout,modele=excluded.modele,dernier_message=excluded.dernier_message,conversation=excluded.conversation`,
        sess, ch.id, channel.slice(0, 60), text.slice(0, 600), JSON.stringify({ session: sess, agent: ch.id, conversation, question: text, channel }),
        JSON.stringify({ ok: true, texte: answer.slice(0, 1200), source: 'base' }), 'termine', started, fin, Math.max(0, fin - started), cout, null, modele, answer.slice(0, 600), conversation).run()
    } catch {}
    if (typeof villeMarkActivity === 'function') await villeMarkActivity(db, ch.id, { status: 'done', action: 'WebChat · ' + text.slice(0, 80), detail: answer, ok: true, kind: 'chat' }).catch(() => {})
    const history = await villeHistory(db, channel, 6)
    return { ok: true, messages: history, message: msg, cout: ex?.cout ?? null, model: modele, session: sess }
  } catch (error) {
    const message = String(error?.message || error).slice(0, 240)
    await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'chat', tool: 'webchat', input: { channel, question: text.slice(0, 300) },
      output: message, ok: false, at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: false,
      detail: 'réponse WebChat en échec',
    }).catch(() => null)
    return { ok: false, status: 502, error: message }
  }
}

async function villeOpenClawWebChat(db, env, body = {}) {
  await villeOpenClawEnsure(db)
  const text = String(body.text || body.question || '').trim()
  const agentId = String(body.agent || body.personnage || 'gongbu').trim()
  if (!text || text.length > 1500) return { ok: false, status: 400, error: 'Message vide ou trop long (1500 caractères maximum).' }
  const ch = await getPersonnage(db, agentId)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + agentId }
  const convBrut = body.thread ?? body.session ?? body.conversation ?? body.chat_id ?? ''
  const convKey = villeOpenClawConvKey(convBrut)
  const conversation = convKey || null
  const channel = conversation ? `person:${agentId}:${conversation}` : `person:${agentId}`
  const sessionId = villeOpenClawSessionId(agentId, conversation)
  const avant = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='webchat'").first()
  const nbAvant = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_messages WHERE channel=?', channel).first())?.n || 0)
  const withModel = Boolean(env?.VILLE_MODEL || env?.GATEWAY || env?.DESK_CHAT)
  let result
  if (withModel) {
    const r = await villeChat(db, env, { personnage: agentId, text, ...(conversation ? { conversation } : {}) })
    if (r.status !== 200 || !r.body?.ok) {
      const history = await villeHistory(db, channel, 6)
      return { ok: false, status: r.status || 502, error: r.body?.error || 'Réponse impossible', messages: history }
    }
    result = { ok: true, messages: r.body.messages || [], message: r.body.message || (r.body.messages || []).at(-1) || null, cout: r.body.cout ?? null, model: r.body.message?.model || ch.model || 'auto' }
  } else result = await villeOpenClawFallbackChat(db, env, ch, channel, text, { session: sessionId, conversation })
  if (!result.ok) return result
  const messages = result.messages || []
  const last = result.message || messages.at(-1) || null
  const now = Date.now()
  await sql(db, "UPDATE ville_openclaw_canaux SET etat='branche',detail=?,dernier_at=?,dernier_message=?,dernier_agent=?,maj=? WHERE code='webchat'",
    `Conversation réelle WebChat avec ${ch.name || agentId} (${messages.length} message(s) dans le fil).`, now, last?.id ?? null, agentId, now).run()
  const apres = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='webchat'").first()
  const nbApres = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_messages WHERE channel=?', channel).first())?.n || 0)
  return {
    ok: true, canal: 'webchat', agent: agentId, session: sessionId, conversation, channel, messages: messages.slice(-6), message: last, cout: result.cout ?? null, model: result.model || null,
    avant: avant ? { etat: avant.etat, detail: avant.detail, dernier_message: avant.dernier_message ?? null, dernier_agent: avant.dernier_agent || null, maj: avant.maj } : null,
    apres: { etat: apres.etat, detail: apres.detail, dernier_message: apres.dernier_message ?? null, dernier_agent: apres.dernier_agent || null, maj: apres.maj },
    messages_avant: nbAvant, messages_apres: nbApres,
  }
}

// A2A réel : un message de demande est écrit en base, l'agent appelé répond depuis
// sa session réelle, et la réponse est liée à la demande par `reponse`.
async function villeOpenClawA2A(db, env, body = {}) {
  await villeOpenClawEnsure(db)
  const chars = await getPersonnages(db)
  const de = String(body.de || body.agent || 'gongbu').trim()
  const chDe = chars.find(c => c.id === de)
  if (!chDe) return { ok: false, status: 404, error: 'Agent appelant inconnu : ' + de }
  let vers = String(body.vers || body.cible || '').trim()
  if (!vers) vers = (chars.find(c => c.id !== de && !c.retire) || chars.find(c => c.id !== de) || {}).id || ''
  const chVers = chars.find(c => c.id === vers)
  if (!chVers) return { ok: false, status: 404, error: 'Agent appelé inconnu : ' + vers }
  if (vers === de) return { ok: false, status: 400, error: 'A2A exige deux agents distincts.' }
  const question = String(body.question || body.text || 'Quel est ton état réel ?').trim().slice(0, 1500)
  if (!question) return { ok: false, status: 400, error: 'Question A2A vide.' }
  const avant = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='a2a'").first()
  const nbAvant = Number((await sql(db, 'SELECT COUNT(*) n FROM agent_messages').first())?.n || 0)
  const started = Date.now()
  const demande = await agentMessageWrite(db, { de, vers, sujet: 'A2A · ' + question.slice(0, 80), contenu: question, tache: body.tache || null, zone: body.zone || null, at: started })
  if (!demande) return { ok: false, status: 500, error: 'Écriture du message A2A impossible.' }
  const sess = await agentSession(db, env, vers).catch(() => null)
  const delivery = sess?.deliveries?.[0] || null
  const lastExec = await sql(db, 'SELECT id,kind,tool,output,ok,cout,ms,at FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 1', vers).first()
  const facts = []
  if (delivery) facts.push(`dernière livraison n°${delivery.id} : ${delivery.value ?? '—'} ${delivery.unit || ''}${delivery.zone?.title ? ' sur ' + delivery.zone.title : ''}`.trim())
  if (lastExec) facts.push(`dernière exécution n°${lastExec.id} (${lastExec.kind || 'exécution'}${lastExec.tool ? ' · ' + lastExec.tool : ''}, ${lastExec.ok ? 'réussie' : 'en échec'}, ${lastExec.cout ?? 0} ₳, ${lastExec.ms ?? 0} ms) : ${String(lastExec.output || '').slice(0, 220)}`)
  const counts = sess?.counts || {}
  if (Object.keys(counts).length) facts.push(`${counts.tools ?? 0} outil(s), ${counts.messages ?? 0} message(s) au poste`)
  if (!facts.length) facts.push('aucune exécution enregistrée pour cet agent pour le moment')
  const replyBody = `${chVers.name || vers} répond à ${chDe.name || de} (A2A) : ${facts.join(' ; ')}.`
  const now = Date.now()
  const reponse = await agentMessageWrite(db, { de: vers, vers: de, sujet: 'Re: ' + question.slice(0, 76), contenu: replyBody, tache: body.tache || null, zone: body.zone || null, reponse: demande.id, at: now })
  if (!reponse) return { ok: false, status: 500, error: 'Écriture de la réponse A2A impossible.' }
  const ex = await villeBudgetEnregistrerExecution(db, {
    personnage: vers, kind: 'a2a', tool: 'a2a', input: { de, vers, question: question.slice(0, 300), demande: demande.id },
    output: replyBody.slice(0, 900), ok: true, at: started, ms: Date.now() - started, bureau: chVers.office || null, facturer: true,
    detail: 'réponse A2A réelle liée à la demande n°' + demande.id,
  }).catch(() => null)
  await sql(db, "UPDATE ville_openclaw_canaux SET etat='branche',detail=?,dernier_at=?,dernier_message=?,dernier_agent=?,maj=? WHERE code='a2a'",
    `A2A réel : ${chDe.name || de} → ${chVers.name || vers} ; réponse n°${reponse.id} liée à la demande n°${demande.id}.`, now, reponse.id, vers, now).run()
  const apres = await sql(db, "SELECT * FROM ville_openclaw_canaux WHERE code='a2a'").first()
  const nbApres = Number((await sql(db, 'SELECT COUNT(*) n FROM agent_messages').first())?.n || 0)
  return {
    ok: true, canal: 'a2a', de, vers, de_nom: chDe.name || de, vers_nom: chVers.name || vers, demande, reponse, execution: ex, cout: ex?.cout ?? null,
    avant: avant ? { etat: avant.etat, detail: avant.detail, dernier_message: avant.dernier_message ?? null, dernier_agent: avant.dernier_agent || null, maj: avant.maj } : null,
    apres: { etat: apres.etat, detail: apres.detail, dernier_message: apres.dernier_message ?? null, dernier_agent: apres.dernier_agent || null, maj: apres.maj },
    messages_avant: nbAvant, messages_apres: nbApres,
  }
}

async function villeOpenClawCanauxVue(db, env = null) {
  await villeOpenClawEnsure(db)
  await villeOpenClawTelegramEtat(db, env)
  if (typeof villeOpenClawCanauxHorsAppEtat === 'function') await villeOpenClawCanauxHorsAppEtat(db, env)
  // État réel du moteur OpenClaw : seule la sonde du gateway en cours d'exécution fait foi.
  const reel = typeof villeOpenClawReel === 'function' ? await villeOpenClawReel(env) : null
  const reelDispo = Boolean(reel && reel.disponible === true)
  if (reelDispo && typeof villeOpenClawAppliquerReel === 'function') await villeOpenClawAppliquerReel(db, reel)
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_canaux ORDER BY coeur DESC, code').all()).results || []
  const tgCfg = villeOpenClawTelegramConfig(env)
  const canaux = rows.map(r => {
    const test = villeOpenClawParse(r.dernier_test, null)
    const out = { ...r, coeur: Number(r.coeur) === 1, dernier_test: test, test_envoi: test ? Boolean(test.envoye ?? test.ok) : null, verifie: false }
    if (r.code === 'telegram') {
      out.jeton_configure = Boolean(tgCfg.token); out.chat_configure = Boolean(tgCfg.chatId)
      out.verifie = reelDispo
      if (reelDispo) out.preuve = {
        source: reel.source || 'openclaw-gateway', at: reel.at, gateway_ok: Boolean(reel.ok),
        version: reel.version || null, sonde: reel.sonde || null, config_path: reel.channels?.config_path || reel.config_cli || reel.config_path || null,
        configured: Array.isArray(reel.channels?.configured) ? reel.channels.configured : [],
        lifecycle: reel.telegram?.lifecycle || null, connected: reel.telegram?.connected === true,
        mode: reel.telegram?.mode || null, tokenSource: reel.telegram?.tokenSource || null,
        lastInboundAt: reel.telegram?.lastInboundAt ?? null, lastOutboundAt: reel.telegram?.lastOutboundAt ?? null,
        allowFrom: reel.telegram?.allowFrom || null, username: reel.telegram?.username || null,
        erreur: reel.telegram?.lastError || (reel.errors || [])[0] || null,
        erreurs: (reel.errors || []).slice(0, 6),
      }
    }
    const defPlugin = typeof VILLE_OC_PLUGINS_CANAUX !== 'undefined' ? VILLE_OC_PLUGINS_CANAUX.find(x => x.code === r.code) : null
    if (defPlugin) {
      const live = r.code === 'acp' ? null : (reel?.pluginChannels && typeof reel.pluginChannels === 'object' ? reel.pluginChannels[r.code] : null)
      out.plugin = true
      out.env_requis = defPlugin.env
      // Vérifié en direct seulement si le gateway a réellement renvoyé ce canal dans channels status.
      out.verifie = Boolean(reelDispo && live && typeof live === 'object')
      if (reelDispo && live && typeof live === 'object') out.preuve = {
        source: reel.source || 'openclaw-gateway', at: reel.at, gateway_ok: Boolean(reel.ok),
        version: reel.version || null, sonde: reel.sonde || null,
        lifecycle: live.lifecycle || null, connected: live.connected === true,
        enabled: live.enabled !== false, configured: live.configured !== false, running: live.running === true,
        mode: live.mode || null, tokenSource: live.tokenSource || null, accountId: live.accountId || 'default',
        lastInboundAt: live.lastInboundAt ?? null, lastOutboundAt: live.lastOutboundAt ?? null,
        username: live.username || null, erreur: live.lastError || null,
      }
    }
    return out
  })
  return {
    ok: true, at: Date.now(), total: canaux.length, branches: canaux.filter(c => c.etat === 'branche').length,
    coeur: canaux.filter(c => c.coeur).length, canaux, reel: reel || null, verifie: reelDispo,
  }
}

// Moteur d'agent : une session = un contexte local isolé ; chaque outil est une étape
// réelle avec exécution, durée et coût au journal.
// Recherche par sens : racines de mots français, synonymes métier de la ville et
// similarité de trigrammes. Aucun appel externe : le score est calculé sur le texte.
const VILLE_OC_SYNONYMES = {
  budget: ['argent', 'caisses', 'caisse', 'depense', 'depenses', 'cout', 'couts', 'credit', 'credits', 'finance', 'finances', 'reste', 'reste'],
  argent: ['budget', 'caisses', 'caisse', 'depense', 'depenses', 'cout', 'couts', 'finance', 'finances'],
  caisse: ['budget', 'argent', 'depense', 'depenses', 'finance'],
  depense: ['budget', 'argent', 'cout', 'couts', 'depenses'],
  cout: ['budget', 'argent', 'depense', 'depenses', 'prix', 'tarif'],
  memoire: ['souvenir', 'souvenirs', 'rappel', 'rappelle', 'retenir', 'retenu', 'retiens', 'memorise', 'memoriser'],
  souvenir: ['memoire', 'souvenirs', 'rappel', 'rappelle', 'retenir', 'retenu'],
  livraison: ['livraisons', 'livre', 'livree', 'livrees', 'outbox', 'production', 'livrable', 'livrables'],
  tache: ['taches', 'mission', 'missions', 'ordre', 'ordres', 'travail', 'travaux'],
  mission: ['tache', 'taches', 'ordre', 'ordres', 'objectif', 'objectifs'],
  agent: ['agents', 'personnage', 'personnages', 'equipe', 'collaborateur', 'collaborateurs'],
  modele: ['model', 'modeles', 'ia', 'llm', 'fournisseur', 'fournisseurs'],
  session: ['conversation', 'conversations', 'fil', 'fils', 'thread', 'chat'],
  conversation: ['session', 'sessions', 'fil', 'fils', 'thread', 'chat'],
  taizi: ['maire', 'mairie', 'bourgmestre'],
  maire: ['taizi', 'mairie'],
  entreprise: ['societe', 'societes', 'firme', 'firmes'],
  societe: ['entreprise', 'entreprises', 'firme', 'firmes'],
}
const VILLE_OC_MOTS_VIDES = new Set(['quelle', 'quel', 'quels', 'quelles', 'comment', 'pourquoi', 'quand', 'combien', 'est', 'sont', 'avec', 'pour', 'dans', 'cette', 'plus', 'mais', 'comme', 'faire', 'fait', 'faut', 'veux', 'peux', 'suis', 'tout', 'tous', 'toute', 'toutes', 'bien', 'merci', 'bonjour', 'salut', 'hello', 'quoi', 'votre', 'nous', 'vous', 'elle', 'ils', 'elles', 'avez', 'etait', 'etre', 'avoir', 'aussi', 'alors', 'donc', 'dont', 'sans', 'sous', 'entre', 'apres', 'avant', 'demain', 'aujourd', 'maintenant', 'celui', 'celle', 'cela', 'ceci', 'leur', 'leurs', 'mes', 'tes', 'ses', 'nos', 'vos', 'mon', 'ton', 'son', 'une', 'des', 'les', 'aux', 'par', 'sur', 'que', 'qui', 'ne', 'pas', 'ici', 'reste', 'rester', 'reste-t-il', 'encore', 'possible'])
function villeOcSansAccent(texte) {
  return String(texte || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}
function villeOcRacineMot(mot) {
  let m = String(mot || '').toLowerCase()
  if (m.length > 5 && /(eaux)$/.test(m)) return m.slice(0, -1)
  if (m.length > 5 && /(aux)$/.test(m)) return m.slice(0, -2) + 'al'
  if (m.length > 6 && /(ements|ement)$/.test(m)) return m.replace(/(ements|ement)$/, '')
  if (m.length > 6 && /(ations|ation)$/.test(m)) return m.replace(/(ations|ation)$/, '')
  if (m.length > 5 && /(ees|ee)$/.test(m)) return m.replace(/(ees|ee)$/, '')
  if (m.length > 5 && /(es|s|x)$/.test(m)) return m.replace(/(es|s|x)$/, '')
  if (m.length > 5 && /(er|e)$/.test(m)) return m.replace(/(er|e)$/, '')
  return m
}
function villeOcMots(texte) {
  return (villeOcSansAccent(texte).match(/[a-z0-9]{3,}/g) || []).filter(m => !VILLE_OC_MOTS_VIDES.has(m))
}
function villeOcTrigrammes(texte) {
  const t = ' ' + villeOcSansAccent(texte).replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim() + ' '
  const out = new Map()
  for (let i = 0; i + 3 <= t.length; i++) { const g = t.slice(i, i + 3); out.set(g, (out.get(g) || 0) + 1) }
  return out
}
function villeOcCosineTrigrammes(a, b) {
  const ta = villeOcTrigrammes(a), tb = villeOcTrigrammes(b)
  if (!ta.size || !tb.size) return 0
  let dot = 0, na = 0, nb = 0
  for (const n of ta.values()) na += n * n
  for (const n of tb.values()) nb += n * n
  for (const [g, n] of ta) { const m = tb.get(g); if (m) dot += n * m }
  return dot / Math.sqrt(na * nb)
}
function villeOcSensScore(requete, contenu) {
  const qMots = villeOcMots(requete)
  if (!qMots.length) return 0
  const cMots = villeOcMots(contenu)
  const cRacines = new Set(cMots.map(villeOcRacineMot))
  let hits = 0, forts = 0
  const vus = new Set()
  for (const mot of qMots) {
    const racine = villeOcRacineMot(mot)
    if (vus.has(racine)) continue
    vus.add(racine)
    const candidats = new Set([racine, ...(VILLE_OC_SYNONYMES[mot] || []).map(villeOcRacineMot), ...(VILLE_OC_SYNONYMES[racine] || []).map(villeOcRacineMot)])
    let trouve = false
    for (const c of candidats) { if (cRacines.has(c)) { trouve = true; break } }
    if (!trouve) {
      for (const cm of cMots) {
        const cr = villeOcRacineMot(cm)
        if (racine.length >= 4 && (cr.startsWith(racine) || racine.startsWith(cr))) { trouve = true; break }
      }
    }
    if (trouve) { hits++; if (racine.length >= 5) forts++ }
  }
  const trigram = villeOcCosineTrigrammes(requete, contenu)
  return hits + (forts ? 0.25 : 0) + Math.max(0, trigram - 0.25)
}
function villeOcRechercheParSens(requete, contenu) {
  const score = villeOcSensScore(requete, contenu)
  return { score: Math.round(score * 1000) / 1000, retenu: score >= 1 }
}

async function villeOpenClawMoteur(db, env = {}, body = {}) {
  await villeOpenClawEnsure(db)
  const agentId = String(body.agent || 'gongbu').trim()
  const ch = await getPersonnage(db, agentId)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + agentId }
  const question = String(body.question || 'Exécute la chaîne d’outils réels.').trim().slice(0, 1500)
  const defauts = villeOpenClawOutilsDef()
  let outils = Array.isArray(body.outils) ? body.outils.map(String).filter(Boolean)
    : (typeof body.outils === 'string' ? body.outils.split(/[,\s]+/).map(x => x.trim()).filter(Boolean) : defauts)
  if (!outils.length) outils = defauts
  outils = outils.slice(0, 8)
  const memoireActive = body.memoire !== false
  const sessionId = String(body.session || ('oc-' + crypto.randomUUID())).trim().slice(0, 120)
  const canal = String(body.canal || 'moteur').slice(0, 40)
  const conversation = body.conversation != null ? String(body.conversation).trim().slice(0, 120) : null
  let tacheCtx = body.tache != null && String(body.tache).trim() ? String(body.tache).trim().slice(0, 40) : null
  let livraisonCtx = body.livraison != null && String(body.livraison).trim() ? String(body.livraison).trim().slice(0, 40) : null
  // La provenance n'est conservée que pour des objets réels présents en base ; sinon « — ».
  if (tacheCtx && !(await villeOcIdReel(db, 'edict', tacheCtx) || await villeOcIdReel(db, 'taches_agents', tacheCtx))) tacheCtx = null
  if (livraisonCtx && !(await villeOcIdReel(db, 'livraisons', livraisonCtx))) livraisonCtx = null
  const tentative = Math.max(1, Number(body.tentative) || 1)
  const retryDe = body.retry_de == null ? null : (Number.isFinite(Number(body.retry_de)) ? Number(body.retry_de) : null)
  const at = Number.isFinite(body.at) ? body.at : Date.now()
  const avant = await sql(db, 'SELECT * FROM ville_openclaw_sessions WHERE id=?', sessionId).first()
  // Mémoire de la conversation : seuls les souvenirs de cette session (ou globaux)
  // sont relus, jamais ceux d'une autre conversation du même agent.
  const memoireLue = memoireActive
    ? ((await sql(db, "SELECT id,agent,session,execution_id,contenu,provenance,tache,livraison,at FROM ville_openclaw_memoire WHERE agent=? AND (session=? OR session IS NULL) ORDER BY id DESC LIMIT 5", agentId, sessionId).all()).results || []).reverse()
    : []
  let pilotage = null
  try { pilotage = await sql(db, "SELECT valeur FROM ville_openclaw_pilotage WHERE cle='moteur'").first() } catch {}
  const enPause = String(pilotage?.valeur || '') === 'pause'
  const presenceAvant = await sql(db, 'SELECT * FROM ville_openclaw_presence WHERE agent=?', agentId).first()
  const started = Date.now()
  await sql(db, 'INSERT INTO ville_openclaw_presence(agent,session,statut,at,maj) VALUES(?,?,?,?,?) ON CONFLICT(agent) DO UPDATE SET session=excluded.session,statut=excluded.statut,at=excluded.at,maj=excluded.maj',
    agentId, sessionId, 'en_cours', started, started).run()
  const etapes = []
  let executionIds = []
  let coutTotal = 0
  let erreur = enPause ? 'Moteur en pause par le pilotage.' : null
  if (!enPause) {
    for (let i = 0; i < outils.length; i++) {
      const outil = outils[i]
      const stepStart = Date.now()
      let stepOk = false, sortie = '', lignes = 0, budgetBloque = false
      try {
        // Le budget est un compteur : aucune étape n'est bloquée par un plafond.
        const r = await villeReadConnector(db, outil, question)
        sortie = String(r?.summary || 'Résultat réel mesuré.').slice(0, 700)
        lignes = Number(r?.rows || 0)
        stepOk = true
      } catch (e) {
        erreur = e?.publicMessage || String(e?.message || e).slice(0, 240)
        sortie = 'Échec : ' + erreur
      }
      const ms = Math.max(0, Date.now() - stepStart)
      const ex = await villeBudgetEnregistrerExecution(db, {
        personnage: agentId, kind: 'outil', tool: outil,
        input: { session: sessionId, question: question.slice(0, 300), etape: i + 1, tentative },
        output: sortie, ok: stepOk, at: stepStart, ms, bureau: ch.office || null, facturer: stepOk,
        tentative, retry_de: retryDe, budget_bloque: budgetBloque,
        detail: stepOk ? `étape ${i + 1}/${outils.length} · session ${sessionId}` : `étape ${i + 1} en échec · session ${sessionId}`,
      }).catch(() => null)
      const cout = Number(ex?.cout) || 0
      coutTotal += cout
      if (stepOk && ex?.id) executionIds.push(ex.id)
      const ins = await sql(db, 'INSERT INTO ville_openclaw_etapes(session,execution_id,agent,outil,entree,sortie,ok,ms,cout,at,compacte) VALUES(?,?,?,?,?,?,?,?,?,?,0)',
        sessionId, ex?.id ?? null, agentId, outil, JSON.stringify({ question, etape: i + 1, tentative }).slice(0, 500), sortie, stepOk ? 1 : 0, ms, cout, stepStart).run()
      etapes.push({
        id: ins.meta.last_row_id, session: sessionId, execution_id: ex?.id ?? null, agent: agentId, outil,
        entree: { question, etape: i + 1, tentative }, sortie, ok: stepOk, ms, cout, at: stepStart, lignes,
        tentative, retry_de: retryDe,
      })
      if (!stepOk) break
    }
  }
  const ok = Boolean(etapes.length && etapes.every(e => e.ok))
  const fin = Date.now()
  const duree = Math.max(0, fin - started)
  const dernierEx = executionIds.at(-1) ?? etapes.at(-1)?.execution_id ?? (await sql(db, 'SELECT id FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 1', agentId).first())?.id ?? null
  let memoireEcrite = null
  if (ok && memoireActive) {
    const contenu = `Question « ${question.slice(0, 160)} » → ${etapes.map(e => `${e.outil}: ${String(e.sortie || '').slice(0, 180)}`).join(' | ').slice(0, 600)}`
    const tacheVal = tacheCtx || ('—')
    const livraisonVal = livraisonCtx || ('—')
    const provenance = `session:${sessionId} · tâche:${tacheVal} · livraison:${livraisonVal} · étapes ${etapes.map(e => e.id).join(',')} · exécution ${dernierEx ?? '—'}`
    const insM = await sql(db, 'INSERT INTO ville_openclaw_memoire(agent,session,execution_id,contenu,provenance,tache,livraison,at) VALUES(?,?,?,?,?,?,?,?)',
      agentId, sessionId, dernierEx, contenu, provenance, tacheCtx, livraisonCtx, fin).run()
    memoireEcrite = await sql(db, 'SELECT * FROM ville_openclaw_memoire WHERE id=?', insM.meta.last_row_id).first()
    await villeRemember(db, agentId, contenu, 'openclaw', provenance).catch(() => {})
  }
  const contexte = {
    session: sessionId, agent: agentId, conversation, question, outils,
    memoire_lue: memoireLue.map(m => ({ id: m.id, agent: m.agent, session: m.session, execution_id: m.execution_id, contenu: m.contenu, provenance: m.provenance, tache: m.tache ?? null, livraison: m.livraison ?? null, at: m.at })),
    etapes: etapes.map(e => ({ id: e.id, outil: e.outil, ok: e.ok, execution_id: e.execution_id })),
  }
  const resultat = {
    ok, question, session: sessionId, agent: agentId,
    phrase: ok
      ? `${ch.name || agentId} a enchaîné ${etapes.length} outil(s) réels (${etapes.map(e => e.outil).join(' → ')}) en ${duree} ms pour ${coutTotal} ₳.`
      : `Échec de la session ${sessionId} après ${etapes.length} étape(s) : ${erreur || 'erreur inconnue'}.`,
    etapes: etapes.map(e => ({ id: e.id, outil: e.outil, ok: e.ok, ms: e.ms, cout: e.cout, execution_id: e.execution_id, sortie: String(e.sortie || '').slice(0, 260) })),
    memoire_lue: contexte.memoire_lue,
    execution_ids: executionIds,
    erreur: erreur || null,
  }
  await sql(db, `INSERT INTO ville_openclaw_sessions(id,agent,canal,question,contexte,resultat,statut,at,fin,ms,cout,retry_de,tentative,modele,dernier_message,conversation)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET agent=excluded.agent,canal=excluded.canal,question=excluded.question,contexte=excluded.contexte,resultat=excluded.resultat,
      statut=excluded.statut,at=excluded.at,fin=excluded.fin,ms=excluded.ms,cout=excluded.cout,retry_de=excluded.retry_de,tentative=excluded.tentative,
      modele=excluded.modele,dernier_message=excluded.dernier_message,conversation=excluded.conversation`,
    sessionId, agentId, canal, question, JSON.stringify(contexte), JSON.stringify(resultat), ok ? 'termine' : 'echec', started, fin, duree, coutTotal, retryDe, tentative, null, question.slice(0, 600), conversation).run()
  await sql(db, 'UPDATE ville_openclaw_presence SET session=?,statut=?,at=?,maj=? WHERE agent=?', sessionId, ok ? 'actif' : 'erreur', fin, fin, agentId).run()
  const apres = await sql(db, 'SELECT * FROM ville_openclaw_sessions WHERE id=?', sessionId).first()
  const presenceApres = await sql(db, 'SELECT * FROM ville_openclaw_presence WHERE agent=?', agentId).first()
  return {
    ok, session: sessionId, session_id: sessionId, agent: agentId, canal, question, outils, etapes, memoire_lue: contexte.memoire_lue, memoire_ecrite: memoireEcrite,
    execution_ids: executionIds, cout: coutTotal, ms: duree, erreur: erreur || null, resultat,
    avant: avant ? { id: avant.id, statut: avant.statut, tentative: avant.tentative } : null,
    apres: apres ? { id: apres.id, statut: apres.statut, ms: apres.ms, cout: apres.cout, tentative: apres.tentative, fin: apres.fin } : null,
    presence_avant: presenceAvant ? { agent: presenceAvant.agent, session: presenceAvant.session, statut: presenceAvant.statut, at: presenceAvant.at } : null,
    presence_apres: presenceApres ? { agent: presenceApres.agent, session: presenceApres.session, statut: presenceApres.statut, at: presenceApres.at } : null,
  }
}

// File d'attente et réessai : la première tentative reste en base, la reprise crée une
// nouvelle exécution liée par `retry_de` et conserve la trace de l'échec initial.
async function villeOpenClawMettreEnFile(db, body = {}) {
  await villeOpenClawEnsure(db)
  const agentId = String(body.agent || 'gongbu').trim()
  const ch = await getPersonnage(db, agentId)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + agentId }
  const defauts = villeOpenClawOutilsDef()
  const outils = Array.isArray(body.outils) ? body.outils.map(String).filter(Boolean)
    : (typeof body.outils === 'string' && body.outils.trim() ? body.outils.split(/[,\s]+/).map(x => x.trim()).filter(Boolean) : defauts)
  const question = String(body.question || 'Exécution en file avec outils réels.').trim().slice(0, 1500)
  const session = body.session ? String(body.session).trim().slice(0, 120) : null
  const at = Number.isFinite(body.at) ? body.at : Date.now()
  const ins = await sql(db, 'INSERT INTO ville_openclaw_file(session,agent,canal,outils,question,statut,tentative,at,maj) VALUES(?,?,?,?,?,?,?,?,?)',
    session, agentId, String(body.canal || 'file').slice(0, 40), JSON.stringify(outils), question, 'en_attente', 1, at, at).run()
  return { ok: true, file: await villeOpenClawFileRow(db, ins.meta.last_row_id) }
}

async function villeOpenClawFileRow(db, id) {
  const r = await sql(db, 'SELECT * FROM ville_openclaw_file WHERE id=?', Number(id)).first()
  if (!r) return null
  return { ...r, outils: villeOpenClawParse(r.outils, []), resultat: villeOpenClawParse(r.resultat, null) }
}

async function villeOpenClawTraiterFile(db, env = {}, id, { at = Date.now() } = {}) {
  await villeOpenClawEnsure(db)
  const row = await villeOpenClawFileRow(db, id)
  if (!row) return { ok: false, status: 404, error: 'Élément de file introuvable.' }
  if (row.statut === 'termine') return { ok: false, status: 409, error: 'Élément de file déjà terminé.' }
  const outils = Array.isArray(row.outils) && row.outils.length ? row.outils : villeOpenClawOutilsDef()
  const session = row.session || ('oc-file-' + row.id + '-t' + row.tentative)
  const run = await villeOpenClawMoteur(db, env, {
    agent: row.agent, question: row.question, outils, memoire: false, session, tentative: row.tentative,
    retry_de: row.premiere_execution_id ?? null, canal: 'file', at,
  })
  const lastEx = run.etapes.at(-1)?.execution_id ?? null
  const fin = Date.now()
  if (run.ok) {
    await sql(db, "UPDATE ville_openclaw_file SET session=?,statut='termine',erreur=NULL,execution_id=?,resultat=?,maj=? WHERE id=?",
      session, lastEx, JSON.stringify(run.resultat), fin, row.id).run()
    const file = await villeOpenClawFileRow(db, row.id)
    return { ok: true, file, run, session: run.session, execution_id: lastEx, premiere_execution_id: file.premiere_execution_id ?? null, premiere_erreur: file.premiere_erreur || null, retry_de: run.etapes?.[0]?.retry_de ?? null }
  }
  const message = run.erreur || 'échec du moteur'
  const premiereEx = row.premiere_execution_id ?? lastEx
  const premiereErr = row.premiere_erreur ?? message
  await sql(db, "UPDATE ville_openclaw_file SET session=?,statut='echec',erreur=?,execution_id=?,premiere_execution_id=?,premiere_erreur=?,resultat=?,maj=? WHERE id=?",
    session, message, lastEx, premiereEx, premiereErr, JSON.stringify(run.resultat), fin, row.id).run()
  const file = await villeOpenClawFileRow(db, row.id)
  return { ok: false, file, run, session: run.session, execution_id: lastEx, premiere_execution_id: premiereEx, erreur: message }
}

async function villeOpenClawReprendreFile(db, env = {}, body = {}) {
  await villeOpenClawEnsure(db)
  const id = Number(body.id || body.file || 0)
  const row = await sql(db, 'SELECT * FROM ville_openclaw_file WHERE id=?', id).first()
  if (!row) return { ok: false, status: 404, error: 'Élément de file introuvable.' }
  if (row.statut === 'termine') return { ok: false, status: 409, error: 'Élément de file déjà terminé : rien à reprendre.' }
  const avant = await villeOpenClawFileRow(db, id)
  const outils = body.outils !== undefined
    ? (Array.isArray(body.outils) ? body.outils.map(String).filter(Boolean) : String(body.outils || '').split(/[,\s]+/).map(x => x.trim()).filter(Boolean))
    : (avant.outils || [])
  const now = Number.isFinite(body.at) ? body.at : Date.now()
  const session = body.session ? String(body.session).trim().slice(0, 120) : ('oc-file-' + row.id + '-t' + (Number(row.tentative) + 1))
  await sql(db, "UPDATE ville_openclaw_file SET session=?,outils=?,tentative=tentative+1,statut='en_attente',maj=? WHERE id=?",
    session, JSON.stringify(outils.length ? outils : villeOpenClawOutilsDef()), now, id).run()
  const out = await villeOpenClawTraiterFile(db, env, id, { at: now })
  const apres = await villeOpenClawFileRow(db, id)
  return { ...out, avant, apres, file: apres, tentative: apres?.tentative ?? null, reprise: out.run }
}

async function villeOpenClawFileEssai(db, env = {}, body = {}) {
  const agent = String(body.agent || 'gongbu').trim()
  const defauts = villeOpenClawOutilsDef()
  const enq = await villeOpenClawMettreEnFile(db, {
    agent, outils: ['outil_inconnu'], question: body.question || 'Essai réel de la file : échec au premier essai puis reprise avec les outils réels.', at: body.at,
  })
  if (!enq.ok) return enq
  const fail = await villeOpenClawTraiterFile(db, env, enq.file.id, { at: body.at })
  const reprise = await villeOpenClawReprendreFile(db, env, { id: enq.file.id, outils: defauts.slice(0, 2), at: body.at })
  return { ok: Boolean(reprise.ok), file_id: enq.file.id, premier_essai: fail, reprise, file: reprise.file }
}

async function villeOpenClawCompacter(db, { session, garder = 2, at = Date.now() } = {}) {
  await villeOpenClawEnsure(db)
  const sid = String(session || '').trim()
  if (!sid) return { ok: false, error: 'Session manquante.' }
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_etapes WHERE session=? ORDER BY id', sid).all()).results || []
  const n = Math.max(0, Number(garder) || 0)
  if (rows.length <= n) return { ok: false, error: 'Pas assez d’étapes à compacter.' }
  const anciennes = rows.slice(0, rows.length - n)
  const agent = anciennes[0]?.agent || rows[0]?.agent || null
  const resume = anciennes.map(e => `${e.outil}: ${String(e.sortie || '').slice(0, 100)}`).join(' | ').slice(0, 700)
  const provenance = `session:${sid} · étapes ${anciennes.map(e => e.id).join(',')}`
  const ins = await sql(db, 'INSERT INTO ville_openclaw_compactions(session,agent,nb_etapes,resume,provenance,at) VALUES(?,?,?,?,?,?)',
    sid, agent, anciennes.length, resume, provenance, at).run()
  await sql(db, `UPDATE ville_openclaw_etapes SET compacte=1 WHERE id IN (${anciennes.map(() => '?').join(',')})`, ...anciennes.map(e => e.id)).run()
  const compaction = await sql(db, 'SELECT * FROM ville_openclaw_compactions WHERE id=?', ins.meta.last_row_id).first()
  return { ok: true, compaction, etapes_compactees: anciennes.map(e => ({ id: e.id, outil: e.outil, execution_id: e.execution_id })), avant: rows.length, restantes: rows.length - n }
}

async function villeOpenClawElaguer(db, { session, max = 2, at = Date.now() } = {}) {
  await villeOpenClawEnsure(db)
  const sid = String(session || '').trim()
  if (!sid) return { ok: false, error: 'Session manquante.' }
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_etapes WHERE session=? ORDER BY id', sid).all()).results || []
  const n = Math.max(0, Number(max) || 0)
  if (rows.length <= n) return { ok: false, error: 'Rien à élaguer : la session garde toutes ses étapes.' }
  const aElaguer = rows.slice(0, rows.length - n)
  const archives = []
  for (const e of aElaguer) {
    const ins = await sql(db, 'INSERT INTO ville_openclaw_elagues(etape_id,session,outil,sortie,at) VALUES(?,?,?,?,?)', e.id, e.session, e.outil, e.sortie || '', at).run()
    archives.push({ id: ins.meta.last_row_id, etape_id: e.id, outil: e.outil })
  }
  await sql(db, `DELETE FROM ville_openclaw_etapes WHERE id IN (${aElaguer.map(() => '?').join(',')})`, ...aElaguer.map(e => e.id)).run()
  const restantes = (await sql(db, 'SELECT * FROM ville_openclaw_etapes WHERE session=? ORDER BY id', sid).all()).results || []
  return { ok: true, session: sid, archives, etapes_avant: rows.length, etapes_apres: restantes.length, gardees: restantes.map(e => ({ id: e.id, outil: e.outil })) }
}

async function villeOpenClawPiloter(db, { cle = 'moteur', valeur = 'actif', at = Date.now() } = {}) {
  await villeOpenClawEnsure(db)
  const k = String(cle || '').trim(), v = String(valeur || '').trim()
  if (!k) return { ok: false, error: 'Clé de pilotage manquante.' }
  const avant = await sql(db, 'SELECT * FROM ville_openclaw_pilotage WHERE cle=?', k).first()
  await sql(db, 'INSERT INTO ville_openclaw_pilotage(cle,valeur,maj) VALUES(?,?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj', k, v, at).run()
  const apres = await sql(db, 'SELECT * FROM ville_openclaw_pilotage WHERE cle=?', k).first()
  return { ok: true, cle: k, valeur: v, avant: avant ? { cle: avant.cle, valeur: avant.valeur, maj: avant.maj } : null, apres: { cle: apres.cle, valeur: apres.valeur, maj: apres.maj } }
}

async function villeOpenClawBasculerModele(db, { agent, modele, at = Date.now() } = {}) {
  await villeOpenClawEnsure(db)
  const id = String(agent || '').trim()
  const cible = String(modele || '').trim()
  if (!id || !cible) return { ok: false, error: 'Agent et modèle cible requis.' }
  const ch = await getPersonnage(db, id)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + id }
  const modeleAvant = ch.model || 'auto'
  await setPersonnage(db, id, { model: cible })
  const apres = await getPersonnage(db, id)
  return {
    ok: true, agent: id, modele_avant: modeleAvant, modele_apres: apres?.model || cible, at,
    avant: { agent: id, modele: modeleAvant }, apres: { agent: id, modele: apres?.model || cible },
  }
}

async function villeOpenClawMemoireVue(db, { agent = '', q = '', limit = 40 } = {}) {
  await villeOpenClawEnsure(db)
  const a = String(agent || '').trim(), query = String(q || '').trim()
  const max = Math.min(100, Math.max(1, Number(limit) || 40))
  let rows
  if (query) {
    const pool = a
      ? (await sql(db, 'SELECT * FROM ville_openclaw_memoire WHERE agent=? ORDER BY id DESC LIMIT 300', a).all()).results || []
      : (await sql(db, 'SELECT * FROM ville_openclaw_memoire ORDER BY id DESC LIMIT 300').all()).results || []
    rows = pool.map(m => {
      const r = villeOcRechercheParSens(query, `${m.contenu || ''} ${m.provenance || ''}`)
      return { ...m, pertinence: r.score, _retenu: r.retenu }
    }).filter(m => m._retenu).sort((x, y) => y.pertinence - x.pertinence || (Number(y.at) || 0) - (Number(x.at) || 0)).slice(0, max).map(({ _retenu, ...m }) => m)
  } else if (a) rows = (await sql(db, 'SELECT * FROM ville_openclaw_memoire WHERE agent=? ORDER BY id DESC LIMIT ?', a, max).all()).results || []
  else rows = (await sql(db, 'SELECT * FROM ville_openclaw_memoire ORDER BY id DESC LIMIT ?', max).all()).results || []
  return { ok: true, total: rows.length, agent: a || null, q: query || null, recherche: query ? 'sens' : null, memoire: rows }
}

async function villeOpenClawMemoireSupprimer(db, body = {}) {
  await villeOpenClawEnsure(db)
  const id = Number(body.id || body.memoire || 0)
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, status: 400, error: 'Identifiant de souvenir invalide.' }
  const avant = await sql(db, 'SELECT * FROM ville_openclaw_memoire WHERE id=?', id).first()
  if (!avant) return { ok: false, status: 404, error: 'Souvenir introuvable : n°' + id }
  await sql(db, 'DELETE FROM ville_openclaw_memoire WHERE id=?', id).run()
  const apres = await sql(db, 'SELECT * FROM ville_openclaw_memoire WHERE id=?', id).first()
  return { ok: true, id, supprime: true, avant, apres: apres || null, agent: avant.agent, session: avant.session || null }
}

async function villeOpenClawSessionsVue(db, { agent = '', limit = 60 } = {}) {
  await villeOpenClawEnsure(db)
  const a = String(agent || '').trim()
  const max = Math.min(200, Math.max(1, Number(limit) || 60))
  const rows = a
    ? (await sql(db, 'SELECT * FROM ville_openclaw_sessions WHERE agent=? ORDER BY at DESC, id DESC LIMIT ?', a, max).all()).results || []
    : (await sql(db, 'SELECT * FROM ville_openclaw_sessions ORDER BY at DESC, id DESC LIMIT ?', max).all()).results || []
  const chars = await getPersonnages(db).catch(() => [])
  const names = new Map(chars.map(c => [c.id, c.name || c.id]))
  return rows.map(s => ({ ...s, agent_nom: names.get(s.agent) || s.agent, contexte: villeOpenClawParse(s.contexte, null), resultat: villeOpenClawParse(s.resultat, null) }))
}

async function villeOpenClawDelegationsVue(db, { limit = 60 } = {}) {
  await villeOpenClawEnsure(db)
  const max = Math.min(200, Math.max(1, Number(limit) || 60))
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_delegations ORDER BY id DESC LIMIT ?', max).all()).results || []
  const chars = await getPersonnages(db).catch(() => [])
  const names = new Map(chars.map(c => [c.id, c.name || c.id]))
  return rows.map(d => ({ ...d, parent_nom: names.get(d.parent) || d.parent, enfant_nom: names.get(d.enfant) || d.enfant }))
}

async function villeOpenClawPresenceVue(db) {
  await villeOpenClawEnsure(db)
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_presence ORDER BY maj DESC').all()).results || []
  const chars = await getPersonnages(db).catch(() => [])
  const names = new Map(chars.map(c => [c.id, c.name || c.id]))
  return { ok: true, presence: rows.map(r => ({ ...r, agent_nom: names.get(r.agent) || r.agent })) }
}

async function villeOpenClawVue(db, env = null) {
  await villeOpenClawEnsure(db)
  const canaux = await villeOpenClawCanauxVue(db, env)
  const reel = canaux.reel || (typeof villeOpenClawReel === 'function' ? await villeOpenClawReel(env) : null)
  const chars = await getPersonnages(db).catch(() => [])
  const names = new Map(chars.map(c => [c.id, c.name || c.id]))
  const sessionsRows = (await sql(db, 'SELECT * FROM ville_openclaw_sessions ORDER BY at DESC, id DESC LIMIT 40').all()).results || []
  const etapesRows = (await sql(db, 'SELECT * FROM ville_openclaw_etapes ORDER BY id DESC LIMIT 60').all()).results || []
  const parSession = new Map()
  for (const e of etapesRows) {
    if (!parSession.has(e.session)) parSession.set(e.session, [])
    parSession.get(e.session).push({ ...e, ok: Number(e.ok) === 1, entree: villeOpenClawParse(e.entree, null), compacte: Number(e.compacte) === 1 })
  }
  const sessions = sessionsRows.map(s => ({
    ...s, agent_nom: names.get(s.agent) || s.agent, contexte: villeOpenClawParse(s.contexte, null), resultat: villeOpenClawParse(s.resultat, null),
    etapes: (parSession.get(s.id) || []).reverse(),
  }))
  const delegationsRows = (await sql(db, 'SELECT * FROM ville_openclaw_delegations ORDER BY id DESC LIMIT 40').all()).results || []
  const delegations = delegationsRows.map(d => ({ ...d, parent_nom: names.get(d.parent) || d.parent, enfant_nom: names.get(d.enfant) || d.enfant }))
  const fileRows = (await sql(db, 'SELECT * FROM ville_openclaw_file ORDER BY id DESC LIMIT 12').all()).results || []
  const file = fileRows.map(r => ({ ...r, outils: villeOpenClawParse(r.outils, []), resultat: villeOpenClawParse(r.resultat, null) }))
  const memoire = (await sql(db, 'SELECT * FROM ville_openclaw_memoire ORDER BY id DESC LIMIT 20').all()).results || []
  const presenceVue = await villeOpenClawPresenceVue(db)
  const pilotage = (await sql(db, 'SELECT * FROM ville_openclaw_pilotage ORDER BY cle').all()).results || []
  const compactions = (await sql(db, 'SELECT * FROM ville_openclaw_compactions ORDER BY id DESC LIMIT 8').all()).results || []
  const routinesVue = typeof villeOpenClawRoutinesVue === 'function' ? await villeOpenClawRoutinesVue(db, { runs: 12 }).catch(() => ({ routines: [], runs: [] })) : { routines: [], runs: [] }
  const apiVue = typeof villeOpenClawApiClesVue === 'function' ? await villeOpenClawApiClesVue(db).catch(() => null) : null
  const blocages = typeof villeOpenClawBlocagesVue === 'function' ? await villeOpenClawBlocagesVue(db, env).catch(() => []) : []
  const hooksVue = typeof villeOpenClawHooksVue === 'function' ? await villeOpenClawHooksVue(db).catch(() => ({ hooks: [], runs: [] })) : { hooks: [], runs: [] }
  const bassinsVue = typeof villeInferenceBassinsVue === 'function' ? await villeInferenceBassinsVue(db, env).catch(() => null) : null
  const workflows = typeof villeOcWorkflowsDef === 'function' ? villeOcWorkflowsDef() : []
  const competencesCat = typeof villeOcCompetencesCatalogue === 'function' ? villeOcCompetencesCatalogue() : []
  const webhookRow = canaux.canaux.find(c => c.code === 'webhook') || null
  const webchatRow = canaux.canaux.find(c => c.code === 'webchat')
  const webchatAgent = webchatRow?.dernier_agent || ''
  let webchatMessages = []
  if (webchatAgent) {
    const ch = await getPersonnage(db, webchatAgent).catch(() => null)
    const rows = await villeHistory(db, 'person:' + webchatAgent, 6).catch(() => [])
    webchatMessages = rows.map(m => ({ ...m, agent_nom: ch?.name || webchatAgent }))
  }
  const a2aRows = (await sql(db, 'SELECT * FROM agent_messages ORDER BY id DESC LIMIT 6').all()).results || []
  const a2a = a2aRows.reverse().map(r => ({ ...r, de_nom: names.get(r.de) || r.de, vers_nom: names.get(r.vers) || r.vers }))
  let journalGateway = []
  try {
    const ctrl = env?.GATEWAY_CONTROL || null
    let rows = null
    if (typeof ctrl?.journalRecent === 'function') rows = await ctrl.journalRecent(30)
    else rows = (await sql(db, 'SELECT id,at,action,detail,ok,auteur,parametres,resultat FROM ville_gateway_journal ORDER BY id DESC LIMIT 30').all()).results || []
    const parse = v => { try { return typeof v === 'string' && v ? JSON.parse(v) : (v || null) } catch { return null } }
    journalGateway = (rows || []).map(j => ({ id: j.id, at: j.at, action: j.action, detail: j.detail || '', agent: j.agent || j.auteur || null, auteur: j.auteur || j.agent || null, ok: j.ok === true || Number(j.ok) === 1, parametres: parse(j.parametres), resultat: parse(j.resultat) }))
  } catch {}
  const outilsControle = typeof VILLE_OPENCLAW_MCP_TOOLS !== 'undefined' && Array.isArray(VILLE_OPENCLAW_MCP_TOOLS)
    ? VILLE_OPENCLAW_MCP_TOOLS.map(t => ({ nom: t.name, name: t.name, description: t.description, schema: t.inputSchema, annotations: t.annotations || null })) : []
  return {
    ok: true, at: Date.now(), canaux: canaux.canaux, reel,
    outils_controle: outilsControle, journal_gateway: journalGateway,
    supervision: typeof env?.OPENCLAW_SUPERVISION === 'function' ? env.OPENCLAW_SUPERVISION() : null,
    counts: {
      canaux: canaux.total, canaux_branches: canaux.branches, canaux_verifies: canaux.canaux.filter(c => c.verifie).length,
      sessions: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_sessions').first())?.n || 0),
      etapes: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_etapes').first())?.n || 0),
      file: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_file').first())?.n || 0),
      file_echecs: Number((await sql(db, "SELECT COUNT(*) n FROM ville_openclaw_file WHERE statut='echec'").first())?.n || 0),
      memoire: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_memoire').first())?.n || 0),
      delegations: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_delegations').first())?.n || 0),
      presence: presenceVue.presence.length,
      routines: routinesVue.total,
      routines_runs: routinesVue.runs_total,
    },
    webchat: { agent: webchatAgent || null, dernier_message: webchatRow?.dernier_message ?? null, messages: webchatMessages },
    a2a: { dernier_message: canaux.canaux.find(c => c.code === 'a2a')?.dernier_message ?? null, echanges: a2a },
    sessions, etapes: etapesRows.slice(0, 20).map(e => ({ ...e, ok: Number(e.ok) === 1 })), file, memoire, delegations, presence: presenceVue.presence, pilotage, compactions,
    routines: routinesVue.routines, routines_runs: routinesVue.runs,
    hooks: hooksVue.hooks, hooks_runs: hooksVue.runs, workflows, competences: competencesCat,
    api: apiVue, blocages, bassins: bassinsVue, webhook: webhookRow ? { jeton_configure: webhookRow.etat === 'branche', detail: webhookRow.detail || null, dernier_at: webhookRow.dernier_at ?? null, dernier_agent: webhookRow.dernier_agent || null, endpoints: ['/hooks/agent', '/hooks/wake'] } : null,
  }
}

// ── Vérificateurs du cahier · lot 3, première tranche ──
function villeOpenClawResultat({ phrase, lignes, chiffres, objet, avant, apres }) {
  const l = (lignes || []).filter(x => x && typeof x === 'object')
  const c = {}
  for (const [k, v] of Object.entries(chiffres || {})) if (typeof v === 'number' && Number.isFinite(v)) c[k] = v
  return { phrase: String(phrase || ''), lignes: l, chiffres: c, objet: objet || null, avant: avant ?? null, apres: apres ?? null }
}

function villeOpenClawChanSnapshot(row) {
  return row ? { code: row.code, etat: row.etat, detail: row.detail || null, dernier_at: row.dernier_at ?? null, dernier_message: row.dernier_message ?? null, dernier_agent: row.dernier_agent || null, maj: row.maj } : null
}

async function villeOpenClawVerifier(db, verif, ctx = {}) {
  if (!String(verif || '').startsWith('openclaw_')) return null
  const env = ctx.env || {}
  const agent = ctx.agent || 'gongbu'
  try {
    if (verif === 'openclaw_canaux') {
      await villeOpenClawEnsure(db)
      const chars = await getPersonnages(db)
      const chDe = chars.find(c => c.id === agent) || chars[0]
      const chVers = chars.find(c => c.id !== chDe?.id && !c.retire) || chars.find(c => c.id !== chDe?.id)
      if (!chDe) return { ok: false, preuve: { erreur: 'Aucun agent réel pour WebChat.' } }
      const avantCanaux = villeOpenClawSnapshotCanaux((await sql(db, 'SELECT * FROM ville_openclaw_canaux ORDER BY code').all()).results || [])
      const webchat = await villeOpenClawWebChat(db, env, { agent: chDe.id, text: ctx.question || 'Quel est l’état réel de la ville ?' })
      if (!webchat.ok) return { ok: false, preuve: { etape: 'webchat', erreur: webchat.error || 'échec WebChat', webchat } }
      const a2a = await villeOpenClawA2A(db, env, { de: chDe.id, vers: chVers?.id, question: 'Transmets ton état réel le plus récent.' })
      if (!a2a.ok) return { ok: false, preuve: { etape: 'a2a', erreur: a2a.error || 'échec A2A', a2a } }
      const tg = await villeOpenClawTelegramTest(db, env, { at: ctx.at })
      const tgEtat = await villeOpenClawTelegramEtat(db, env)
      const telegramOk = !tgEtat.jeton_configure ? Boolean(tg.ok && tg.test_envoi === null && tg.etat === 'debranche') : Boolean(tg.ok && tg.envoi === true)
      const msgUser = webchat.messages.find(m => m.role === 'user') || null
      const msgAgent = [...webchat.messages].reverse().find(m => m.role === 'assistant') || webchat.message || null
      const ok = Boolean(msgUser?.id && msgAgent?.id && a2a.demande?.id && a2a.reponse?.id && a2a.reponse.reponse === a2a.demande.id && telegramOk)
      const canaux = await villeOpenClawCanauxVue(db, env)
      const apresCanaux = villeOpenClawSnapshotCanaux(canaux.canaux)
      const lignes = [
        { table: 'ville_messages', id: msgUser.id, role: msgUser.role, body: String(msgUser.body || '').slice(0, 240), at: msgUser.at },
        { table: 'ville_messages', id: msgAgent.id, role: msgAgent.role, body: String(msgAgent.body || '').slice(0, 240), at: msgAgent.at },
        { table: 'agent_messages', id: a2a.demande.id, de: a2a.de, vers: a2a.vers, sujet: a2a.demande.sujet, contenu: a2a.demande.contenu.slice(0, 200), at: a2a.demande.at },
        { table: 'agent_messages', id: a2a.reponse.id, de: a2a.vers, vers: a2a.de, reponse: a2a.reponse.reponse, sujet: a2a.reponse.sujet, contenu: a2a.reponse.contenu.slice(0, 220), at: a2a.reponse.at },
        { table: 'ville_openclaw_canaux', id: 'telegram', etat: tgEtat.etat, detail: tgEtat.detail, dernier_test: tg.test_envoi || null },
      ]
      const phrase = ok
        ? `Canaux cœur réels : WebChat a échangé ${webchat.messages.length} message(s) avec ${chDe.name || chDe.id} (messages n°${msgUser.id} et n°${msgAgent.id}) ; A2A ${a2a.de} → ${a2a.vers} : demande n°${a2a.demande.id}, réponse n°${a2a.reponse.id} liée ; Telegram ${tgEtat.etat}${tgEtat.jeton_configure ? ` (envoi test réel ${tg.envoi ? 'réussi' : 'en échec'})` : ' (jeton absent : envoi test —)'}. ${canaux.total} canaux enregistrés, ${canaux.branches} branché(s).`
        : `Canaux cœur incomplets : WebChat ${msgAgent?.id ? 'ok' : 'échec'}, A2A ${a2a.demande?.id && a2a.reponse?.id ? 'ok' : 'échec'}, Telegram ${tgEtat.etat}${tgEtat.jeton_configure ? ' (test ' + (tg.envoi ? 'ok' : 'échec') + ')' : ''}.`
      return {
        ok,
        preuve: {
          webchat: { ok: webchat.ok, agent: chDe.id, messages: webchat.messages.map(m => ({ id: m.id, role: m.role, body: m.body.slice(0, 300), at: m.at })), cout: webchat.cout, modele: webchat.model },
          a2a: { ok: a2a.ok, de: a2a.de, vers: a2a.vers, demande: { id: a2a.demande.id, contenu: a2a.demande.contenu }, reponse: { id: a2a.reponse.id, reponse: a2a.reponse.reponse, contenu: a2a.reponse.contenu }, execution_id: a2a.execution?.id ?? null },
          telegram: { etat: tgEtat.etat, jeton_configure: tgEtat.jeton_configure, test_envoi: tg.test_envoi, envoi: tg.test_envoi ? Boolean(tg.envoi) : null, detail: tgEtat.detail },
          canaux: canaux.canaux.map(c => ({ code: c.code, label: c.label, coeur: c.coeur, etat: c.etat })),
          avant: avantCanaux, apres: apresCanaux,
        },
        resultat: villeOpenClawResultat({
          phrase, lignes,
          chiffres: { messages_webchat: webchat.messages.length, echanges_a2a: 1, canaux_branches: canaux.branches, canaux_total: canaux.total, test_telegram: tgEtat.jeton_configure ? (tg.envoi ? 1 : 0) : 0 },
          objet: { table: 'agent_messages', id: a2a.reponse.id, demande_id: a2a.demande.id, message_webchat: msgAgent.id },
          avant: avantCanaux, apres: apresCanaux,
        }),
      }
    }

    if (verif === 'openclaw_moteur') {
      const outils = villeOpenClawOutilsDef().slice(0, 4)
      const run = await villeOpenClawMoteur(db, env, { agent, question: ctx.question || 'Enchaînement réel des outils de la ville.', outils, memoire: false, canal: 'moteur', session: 'verif-moteur-' + (ctx.task?.tache || Date.now()), at: ctx.at })
      const rows = (await sql(db, 'SELECT * FROM ville_openclaw_etapes WHERE session=? ORDER BY id', run.session).all()).results || []
      const execs = []
      for (const r of rows) {
        const ex = r.execution_id ? await sql(db, 'SELECT id,personnage,kind,tool,ok,ms,cout,at,tentative,retry_de FROM ville_executions WHERE id=?', r.execution_id).first() : null
        if (ex) execs.push(ex)
      }
      const ok = Boolean(run.ok && rows.length >= 3 && rows.every(r => Number(r.ok) === 1 && r.execution_id) && execs.length === rows.length && execs.every(e => e.ms != null && e.cout != null))
      const lignes = rows.map(r => ({
        table: 'ville_openclaw_etapes', id: r.id, session: r.session, outil: r.outil, execution_id: r.execution_id,
        ok: Number(r.ok) === 1, ms: r.ms, cout: r.cout, sortie: String(r.sortie || '').slice(0, 260), at: r.at,
      }))
      const phrase = ok
        ? `${agent} a exécuté ${rows.length} outils enchaînés (${rows.map(r => r.outil).join(' → ')}) : chaque étape est au journal avec sa durée et son coût, total ${run.cout} ₳ en ${run.ms} ms (session ${run.session}).`
        : `Moteur incomplet : ${run.erreur || 'chaîne non conforme'} (${rows.length} étape(s)).`
      return {
        ok,
        preuve: {
          session: run.session, agent, statut: run.apres?.statut || (run.ok ? 'termine' : 'echec'), etapes: lignes,
          executions: execs.map(e => ({ id: e.id, outil: e.tool, ok: Number(e.ok) === 1, ms: e.ms, cout: e.cout, tentative: e.tentative, retry_de: e.retry_de })),
          cout_total: run.cout, ms_total: run.ms, phrase_resultat: run.resultat?.phrase, avant: run.avant, apres: run.apres,
        },
        resultat: villeOpenClawResultat({
          phrase, lignes: [{ table: 'ville_openclaw_sessions', id: run.session, agent, statut: run.apres?.statut, cout: run.cout, ms: run.ms }, ...lignes],
          chiffres: { etapes: rows.length, etapes_ok: rows.filter(r => Number(r.ok) === 1).length, cout_total: run.cout, ms_total: run.ms, executions: execs.length },
          objet: { table: 'ville_openclaw_sessions', id: run.session, agent },
          avant: run.avant ? { session: run.session, existe: true, statut: run.avant.statut, tentative: run.avant.tentative } : { session: run.session, existe: false },
          apres: { session: run.session, existe: true, statut: run.apres?.statut || (run.ok ? 'termine' : 'echec'), ms: run.ms, cout: run.cout, tentative: run.apres?.tentative ?? 1 },
        }),
      }
    }

    if (verif === 'openclaw_sessions') {
      const outils = villeOpenClawOutilsDef().slice(0, 2)
      const marqueA = 'SESSION-ISO-A-' + (ctx.task?.tache || 'test')
      const marqueB = 'SESSION-ISO-B-' + (ctx.task?.tache || 'test')
      const [a, b] = await Promise.all([
        villeOpenClawMoteur(db, env, { agent, question: 'Question A · ' + marqueA, outils, memoire: false, canal: 'isolation', at: ctx.at }),
        villeOpenClawMoteur(db, env, { agent, question: 'Question B · ' + marqueB, outils, memoire: false, canal: 'isolation', at: ctx.at }),
      ])
      const rowsA = (await sql(db, 'SELECT * FROM ville_openclaw_etapes WHERE session=? ORDER BY id', a.session).all()).results || []
      const rowsB = (await sql(db, 'SELECT * FROM ville_openclaw_etapes WHERE session=? ORDER BY id', b.session).all()).results || []
      const sRowA = await sql(db, 'SELECT contexte FROM ville_openclaw_sessions WHERE id=?', a.session).first()
      const sRowB = await sql(db, 'SELECT contexte FROM ville_openclaw_sessions WHERE id=?', b.session).first()
      const conA = villeOpenClawParse(sRowA?.contexte, {})
      const conB = villeOpenClawParse(sRowB?.contexte, {})
      const textA = JSON.stringify(conA)
      const textB = JSON.stringify(conB)
      const etapesA = JSON.stringify(rowsA)
      const etapesB = JSON.stringify(rowsB)
      const fuiteCroisee = textA.includes(marqueB) || textB.includes(marqueA) || etapesA.includes(marqueB) || etapesB.includes(marqueA) || rowsA.some(r => r.session !== a.session) || rowsB.some(r => r.session !== b.session)
      const ok = Boolean(a.ok && b.ok && a.session && b.session && a.session !== b.session && !fuiteCroisee && textA.includes(marqueA) && textB.includes(marqueB) && rowsA.length >= 2 && rowsB.length >= 2)
      const lignes = [
        { table: 'ville_openclaw_sessions', id: a.session, agent, marque: marqueA, question: a.question, ms: a.ms, cout: a.cout, etapes: rowsA.length, contexte_propre: textA.includes(marqueA) && !textA.includes(marqueB) },
        { table: 'ville_openclaw_sessions', id: b.session, agent, marque: marqueB, question: b.question, ms: b.ms, cout: b.cout, etapes: rowsB.length, contexte_propre: textB.includes(marqueB) && !textB.includes(marqueA) },
        ...rowsA.map(r => ({ table: 'ville_openclaw_etapes', id: r.id, session: r.session, outil: r.outil, execution_id: r.execution_id, ms: r.ms, cout: r.cout })),
        ...rowsB.map(r => ({ table: 'ville_openclaw_etapes', id: r.id, session: r.session, outil: r.outil, execution_id: r.execution_id, ms: r.ms, cout: r.cout })),
      ]
      const phrase = ok
        ? `Sessions isolées prouvées : ${agent} a exécuté deux fois en parallèle avec deux sessions distinctes (${a.session} et ${b.session}), ${rowsA.length + rowsB.length} étapes rangées sous leur seule session, aucune fuite de contexte croisée.`
        : `Isolation non prouvée : sessions ${a.session || '—'} / ${b.session || '—'}, fuite croisée ${fuiteCroisee ? 'détectée' : 'absente'}, succès ${a.ok}/${b.ok}.`
      return {
        ok,
        preuve: {
          sessions: [{ id: a.session, ok: a.ok, question: a.question, etapes: rowsA.map(r => ({ id: r.id, outil: r.outil, execution_id: r.execution_id, ms: r.ms, cout: r.cout })), contexte: conA }, { id: b.session, ok: b.ok, question: b.question, etapes: rowsB.map(r => ({ id: r.id, outil: r.outil, execution_id: r.execution_id, ms: r.ms, cout: r.cout })), contexte: conB }],
          fuite_croisee: fuiteCroisee, test_simultane: true, marques: [marqueA, marqueB],
        },
        resultat: villeOpenClawResultat({
          phrase, lignes,
          chiffres: { sessions: 2, sessions_distinctes: a.session !== b.session ? 2 : 1, etapes: rowsA.length + rowsB.length, fuites: fuiteCroisee ? 1 : 0 },
          objet: { table: 'ville_openclaw_sessions', id: a.session, autre_session: b.session, agent },
          avant: { sessions_avant: 0, session_a: a.avant, session_b: b.avant },
          apres: { sessions_apres: 2, session_a: a.apres, session_b: b.apres },
        }),
      }
    }

    if (verif === 'openclaw_compaction') {
      const base = 'verif-compaction-' + (ctx.task?.tache || Date.now())
      const outils = villeOpenClawOutilsDef().slice(0, 4)
      const run = await villeOpenClawMoteur(db, env, { agent, question: 'Session à compacter, élaguer et piloter.', outils, memoire: false, canal: 'compaction', session: base, at: ctx.at })
      if (!run.ok) return { ok: false, preuve: { etape: 'moteur', erreur: run.erreur, run } }
      const compact = await villeOpenClawCompacter(db, { session: base, garder: 2, at: ctx.at })
      const elague = await villeOpenClawElaguer(db, { session: base, max: 2, at: ctx.at })
      const pause = await villeOpenClawPiloter(db, { cle: 'moteur', valeur: 'pause', at: ctx.at })
      const actif = await villeOpenClawPiloter(db, { cle: 'moteur', valeur: 'actif', at: ctx.at })
      const ch = await getPersonnage(db, agent)
      const autreModele = (await getPersonnages(db)).map(c => c.model).find(m => m && m !== (ch?.model || 'auto'))
        || villeOpenClawData().moteur?.modele_alternatif || 'local'
      const bascule = await villeOpenClawBasculerModele(db, { agent, modele: autreModele, at: ctx.at })
      const basculeRetour = await villeOpenClawBasculerModele(db, { agent, modele: ch?.model || 'auto', at: ctx.at })
      const enq = await villeOpenClawMettreEnFile(db, { agent, outils: ['outil_inconnu'], question: 'Essai réel file et réessai (échec puis reprise).', session: base + '-file', at: ctx.at })
      const fail = enq.ok ? await villeOpenClawTraiterFile(db, env, enq.file.id, { at: ctx.at }) : { ok: false, erreur: enq.error }
      const premiereExecId = fail?.execution_id ?? null
      const premiereSnap = premiereExecId ? await sql(db, 'SELECT * FROM ville_executions WHERE id=?', premiereExecId).first() : null
      const reprise = enq.ok ? await villeOpenClawReprendreFile(db, env, { id: enq.file.id, outils: villeOpenClawOutilsDef().slice(0, 2), at: ctx.at }) : { ok: false, file: null }
      const premiereApres = premiereExecId ? await sql(db, 'SELECT * FROM ville_executions WHERE id=?', premiereExecId).first() : null
      const repriseExecId = reprise?.execution_id ?? null
      const repriseExec = repriseExecId ? await sql(db, 'SELECT * FROM ville_executions WHERE id=?', repriseExecId).first() : null
      const traceConservee = Boolean(premiereSnap && premiereApres && JSON.stringify(premiereSnap) === JSON.stringify(premiereApres))
      const retryLie = Boolean(repriseExec && Number(repriseExec.retry_de) === Number(premiereExecId) && Number(repriseExec.tentative) === 2 && repriseExec.id !== premiereExecId)
      const ok = Boolean(compact.ok && elague.ok && pause.ok && actif.ok && bascule.ok && basculeRetour.ok && enq.ok && fail && fail.ok === false && premiereExecId && reprise?.ok && traceConservee && retryLie)
      const lignes = [
        { table: 'ville_openclaw_compactions', id: compact.compaction?.id, session: base, nb_etapes: compact.compaction?.nb_etapes, resume: String(compact.compaction?.resume || '').slice(0, 220) },
        ...(elague.archives || []).map(a => ({ table: 'ville_openclaw_elagues', id: a.id, etape_id: a.etape_id, outil: a.outil })),
        { table: 'ville_openclaw_pilotage', id: 'moteur', valeur: actif.apres?.valeur, avant: pause.avant?.valeur ?? null, apres: actif.apres?.valeur ?? null },
        { table: 'ville_personnages', id: agent, modele_avant: bascule.modele_avant, modele_bascule: bascule.modele_apres, modele_retour: basculeRetour.modele_apres },
        { table: 'ville_openclaw_file', id: enq.file?.id, statut: reprise.file?.statut, tentative: reprise.file?.tentative, premiere_execution_id: reprise.file?.premiere_execution_id ?? null, execution_id: reprise.file?.execution_id ?? null, premiere_erreur: reprise.file?.premiere_erreur || null, erreur: fail?.erreur || null },
        ...(premiereSnap ? [{ table: 'ville_executions', id: premiereSnap.id, role: 'premiere_tentative', ok: Number(premiereSnap.ok) === 1, tool: premiereSnap.tool, output: String(premiereSnap.output || '').slice(0, 180), trace_conservee: traceConservee }] : []),
        ...(repriseExec ? [{ table: 'ville_executions', id: repriseExec.id, role: 'reprise', ok: Number(repriseExec.ok) === 1, tool: repriseExec.tool, retry_de: repriseExec.retry_de, tentative: repriseExec.tentative, cout: repriseExec.cout, ms: repriseExec.ms, trace_conservee: traceConservee }] : []),
      ]
      const phrase = ok
        ? `Compaction (${compact.compaction?.nb_etapes} étapes résumées), élagage (${elague.etapes_avant} → ${elague.etapes_apres} étapes gardées, ${(elague.archives || []).length} archivées), pilotage pause→actif, bascule modèle ${bascule.modele_avant}→${bascule.modele_apres}→${basculeRetour.modele_apres}, file : échec n°${premiereExecId} conservé, reprise n°${repriseExec?.id} liée par retry_de (tentative 2) terminée.`
        : `Compaction/file incomplète : compact ${compact.ok}, élagage ${elague.ok}, pilotage ${pause.ok && actif.ok}, bascule ${bascule.ok && basculeRetour.ok}, file ${reprise?.ok}, trace ${traceConservee}, retry lié ${retryLie}.`
      return {
        ok,
        preuve: {
          compaction: compact, elagage: elague, pilotage: { pause, actif, avant: pause.avant, apres: actif.apres }, bascule: { avant: bascule.avant, apres: bascule.apres, retour: basculeRetour.apres },
          file: { element: reprise.file, premiere: fail?.run ? { ok: fail.run.ok, erreur: fail.erreur, session: fail.session, execution_id: premiereExecId } : null, reprise: reprise ? { ok: reprise.ok, execution_id: repriseExecId, retry_de: repriseExec?.retry_de ?? null, tentative: repriseExec?.tentative ?? null } : null, premiere_snapshot: premiereSnap, premiere_apres: premiereApres, trace_conservee: traceConservee, retry_lie: retryLie },
        },
        resultat: villeOpenClawResultat({
          phrase, lignes,
          chiffres: { etapes_compactees: compact.etapes_compactees?.length || 0, etapes_elaguees: elague.etapes_avant ? elague.etapes_avant - elague.etapes_apres : 0, etapes_gardees: elague.etapes_apres || 0, archives: elague.archives?.length || 0, premiere_execution: premiereExecId || 0, reprise_execution: repriseExecId || 0, tentative_reprise: repriseExec?.tentative ?? 0, trace_conservee: traceConservee ? 1 : 0 },
          objet: { table: 'ville_openclaw_file', id: reprise.file?.id ?? enq.file?.id ?? null, execution_id: repriseExecId, premiere_execution_id: premiereExecId },
          avant: { etapes: compact.avant, premiere_execution: premiereSnap ? { id: premiereSnap.id, ok: premiereSnap.ok, tentative: premiereSnap.tentative } : null, file: reprise.avant ? { statut: reprise.avant.statut, tentative: reprise.avant.tentative } : null },
          apres: { etapes: elague.etapes_apres, reprise_execution: repriseExec ? { id: repriseExec.id, ok: repriseExec.ok, tentative: repriseExec.tentative, retry_de: repriseExec.retry_de, cout: repriseExec.cout } : null, file: reprise.file ? { statut: reprise.file.statut, tentative: reprise.file.tentative, premiere_execution_id: reprise.file.premiere_execution_id, execution_id: reprise.file.execution_id } : null },
        }),
      }
    }

    if (verif === 'openclaw_memoire') {
      const marque = 'SOUVENIR-' + (ctx.task?.tache || Date.now())
      const question1 = `Mémorise ce fait réel ${marque} : la ville a mesuré ses outils.`
      const tour1 = await villeOpenClawMoteur(db, env, { agent, question: question1, outils: ['observations'], memoire: true, canal: 'memoire', session: 'verif-memoire-1-' + (ctx.task?.tache || 't'), at: ctx.at })
      if (!tour1.ok || !tour1.memoire_ecrite?.id) return { ok: false, preuve: { etape: 'tour1', erreur: tour1.erreur, tour1 } }
      const ecrite = await sql(db, 'SELECT * FROM ville_openclaw_memoire WHERE id=?', tour1.memoire_ecrite.id).first()
      const tour2 = await villeOpenClawMoteur(db, env, { agent, question: `Relis ce que tu as retenu du tour précédent (${marque}) et dis-le.`, outils: ['documents'], memoire: true, canal: 'memoire', session: tour1.session, at: ctx.at })
      const relue = (tour2.memoire_lue || []).find(m => m.id === ecrite.id) || null
      const recherche = await villeOpenClawMemoireVue(db, { agent, q: marque })
      const retrouvee = (recherche.memoire || []).find(m => m.id === ecrite.id) || null
      const ok = Boolean(ecrite && relue && retrouvee && relue.provenance && relue.provenance.includes('session:' + tour1.session) && /tâche:/.test(relue.provenance) && /livraison:/.test(relue.provenance) && tour2.ok)
      const lignes = [
        { table: 'ville_openclaw_memoire', id: ecrite.id, agent, session: ecrite.session, execution_id: ecrite.execution_id, contenu: String(ecrite.contenu || '').slice(0, 260), provenance: ecrite.provenance, at: ecrite.at },
        { table: 'ville_openclaw_sessions', id: tour1.session, role: 'tour_ecriture', agent, ms: tour1.ms, cout: tour1.cout, memoire_ecrite_id: ecrite.id },
        { table: 'ville_openclaw_sessions', id: tour2.session, role: 'tour_relecture', agent, ms: tour2.ms, cout: tour2.cout, memoire_relue_ids: (tour2.memoire_lue || []).map(m => m.id) },
      ]
      const phrase = ok
        ? `Mémoire active réelle : le souvenir n°${ecrite.id} écrit par ${agent} au tour ${tour1.session} est relu au tour suivant ${tour2.session} avec sa provenance « ${ecrite.provenance} » ; la recherche retrouve ${recherche.total} entrée(s) pour « ${marque} ».`
        : `Mémoire active incomplète : souvenir ${ecrite ? 'n°' + ecrite.id : 'absent'}, relu ${relue ? 'oui' : 'non'}, recherche ${retrouvee ? 'ok' : 'absente'}.`
      return {
        ok,
        preuve: {
          souvenir: { id: ecrite.id, agent, session: ecrite.session, execution_id: ecrite.execution_id, contenu: ecrite.contenu, provenance: ecrite.provenance, at: ecrite.at },
          tour_ecriture: { session: tour1.session, execution_ids: tour1.execution_ids, etapes: tour1.etapes.map(e => ({ id: e.id, outil: e.outil, execution_id: e.execution_id })) },
          tour_relecture: { session: tour2.session, memoire_lue: tour2.memoire_lue, execution_ids: tour2.execution_ids },
          recherche: { q: marque, total: recherche.total, ids: (recherche.memoire || []).map(m => m.id), provenance: retrouvee?.provenance || null },
          provenance_affichee: ecrite.provenance,
        },
        resultat: villeOpenClawResultat({
          phrase, lignes,
          chiffres: { souvenirs_ecrits: 1, souvenirs_relus: relue ? 1 : 0, souvenirs_trouves: recherche.total, tours: 2, provenance: 1 },
          objet: { table: 'ville_openclaw_memoire', id: ecrite.id, agent, session: tour1.session, provenance: ecrite.provenance },
          avant: { memoire_avant: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_memoire WHERE agent=? AND id<?', agent, ecrite.id).first())?.n || 0), souvenir: null },
          apres: { memoire_apres: Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_memoire WHERE agent=? AND id<=?', agent, ecrite.id).first())?.n || 0), souvenir: { id: ecrite.id, contenu: String(ecrite.contenu || '').slice(0, 180), provenance: ecrite.provenance }, relu_par_session: tour2.session },
        }),
      }
    }

    if (verif === 'openclaw_presence') {
      const avant = await sql(db, 'SELECT * FROM ville_openclaw_presence WHERE agent=?', agent).first()
      const run = await villeOpenClawMoteur(db, env, { agent, question: 'Présence réelle : une exécution et son heartbeat.', outils: ['observations'], memoire: false, canal: 'presence', session: 'verif-presence-' + (ctx.task?.tache || Date.now()), at: ctx.at })
      const apres = await sql(db, 'SELECT * FROM ville_openclaw_presence WHERE agent=?', agent).first()
      const ok = Boolean(run.ok && apres && apres.session === run.session && apres.at != null)
      const lignes = [
        { table: 'ville_openclaw_presence', id: agent, agent, session: apres?.session || null, statut: apres?.statut || null, at: apres?.at ?? null, maj: apres?.maj ?? null },
        { table: 'ville_openclaw_sessions', id: run.session, agent, statut: run.apres?.statut || null, ms: run.ms, cout: run.cout, etapes: run.etapes.length },
      ]
      const phrase = ok
        ? `Présence réelle de ${agent} : heartbeat en base pour la session ${run.session} (statut ${apres.statut}, ${run.etapes.length} étape(s), ${run.ms} ms, ${run.cout} ₳).`
        : `Présence incomplète : heartbeat ${apres?.session || 'absent'} / session ${run.session || '—'}.`
      return {
        ok,
        preuve: { agent, session: run.session, presence: apres, presence_avant: avant, etapes: run.etapes.map(e => ({ id: e.id, outil: e.outil, execution_id: e.execution_id, ms: e.ms, cout: e.cout })), phrase_resultat: run.resultat?.phrase },
        resultat: villeOpenClawResultat({
          phrase, lignes,
          chiffres: { presence: apres ? 1 : 0, sessions: 1, etapes: run.etapes.length, heartbeat_at: Number(apres?.at) || 0 },
          objet: { table: 'ville_openclaw_presence', id: agent, session: apres?.session || null },
          avant: avant ? { agent, session: avant.session, statut: avant.statut, at: avant.at } : { agent, existe: false },
          apres: apres ? { agent, session: apres.session, statut: apres.statut, at: apres.at, maj: apres.maj } : { agent, existe: false },
        }),
      }
    }

    return { ok: false, preuve: { erreur: 'Vérificateur OpenClaw non branché dans cette tranche : ' + verif } }
  } catch (e) {
    return { ok: false, preuve: { erreur: String(e?.message || e).slice(0, 300) } }
  }
}

// ── API et test hooks ──
function villeOpenClawJson(body, status = 200) {
  return Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

async function villeOpenClawGet(db, pathname, env = null, url = null) {
  await villeOpenClawEnsure(db)
  if (pathname === '/openclaw') return await villeOpenClawVue(db, env)
  if (pathname === '/openclaw/canaux') return await villeOpenClawCanauxVue(db, env)
  if (pathname === '/openclaw/sessions') return { ok: true, sessions: await villeOpenClawSessionsVue(db, { limit: 100 }) }
  if (pathname === '/openclaw/delegations') return { ok: true, delegations: await villeOpenClawDelegationsVue(db, { limit: 100 }) }
  if (pathname === '/openclaw/etapes') return { ok: true, etapes: (await sql(db, 'SELECT * FROM ville_openclaw_etapes ORDER BY id DESC LIMIT 100').all()).results.map(e => ({ ...e, ok: Number(e.ok) === 1 })) }
  if (pathname === '/openclaw/file') return { ok: true, file: ((await sql(db, 'SELECT * FROM ville_openclaw_file ORDER BY id DESC LIMIT 50').all()).results || []).map(r => ({ ...r, outils: villeOpenClawParse(r.outils, []), resultat: villeOpenClawParse(r.resultat, null) })) }
  if (pathname === '/openclaw/memoire') return await villeOpenClawMemoireVue(db, { agent: url?.searchParams?.get('agent') || '', q: url?.searchParams?.get('q') || '', limit: Number(url?.searchParams?.get('limit')) || 40 })
  if (pathname === '/openclaw/memoire/supprimer') return { ok: false, status: 405, error: 'Utiliser POST pour supprimer un souvenir.' }
  if (pathname === '/openclaw/presence') return await villeOpenClawPresenceVue(db)
  if (pathname === '/openclaw/compactions') return { ok: true, compactions: (await sql(db, 'SELECT * FROM ville_openclaw_compactions ORDER BY id DESC LIMIT 50').all()).results }
  if (pathname === '/openclaw/routines') return await villeOpenClawRoutinesVue(db)
  if (pathname === '/openclaw/api/cles') return await villeOpenClawApiClesVue(db)
  if (pathname === '/openclaw/blocages') return { ok: true, blocages: await villeOpenClawBlocagesVue(db, env) }
  if (pathname === '/openclaw/bassins') return await villeInferenceBassinsVue(db, env)
  if (pathname === '/openclaw/hooks') return await villeOpenClawHooksVue(db)
  if (pathname === '/openclaw/workflows') return { ok: true, workflows: typeof villeOcWorkflowsDef === 'function' ? villeOcWorkflowsDef() : [], competences: typeof villeOcCompetencesCatalogue === 'function' ? villeOcCompetencesCatalogue() : [] }
  if (pathname === '/openclaw/pilotage') return { ok: true, pilotage: (await sql(db, 'SELECT * FROM ville_openclaw_pilotage ORDER BY cle').all()).results }
  return null
}

async function villeOpenClawPost(db, env, pathname, body = {}) {
  await villeOpenClawEnsure(db)
  const wrap = r => villeOpenClawJson(r.ok === false && r.error ? { ...r, message: r.error } : r, r.ok === false ? (r.status || 400) : 200)
  if (pathname === '/openclaw/webchat') return wrap(await villeOpenClawWebChat(db, env, body))
  if (pathname === '/openclaw/memoire/supprimer') return wrap(await villeOpenClawMemoireSupprimer(db, body))
  if (pathname === '/openclaw/a2a') return wrap(await villeOpenClawA2A(db, env, body))
  if (pathname === '/openclaw/telegram/test') return wrap(await villeOpenClawTelegramTest(db, env, body))
  if (pathname === '/openclaw/executer') return wrap(await villeOpenClawMoteur(db, env, body))
  if (pathname === '/openclaw/file') {
    const enq = await villeOpenClawMettreEnFile(db, body)
    if (!enq.ok) return wrap(enq)
    if (body.traiter === false) return wrap(enq)
    return wrap(await villeOpenClawTraiterFile(db, env, enq.file.id, { at: body.at }))
  }
  if (pathname === '/openclaw/file/reprendre') return wrap(await villeOpenClawReprendreFile(db, env, body))
  if (pathname === '/openclaw/file/essai') return wrap(await villeOpenClawFileEssai(db, env, body))
  if (pathname === '/openclaw/compacter') return wrap(await villeOpenClawCompacter(db, body))
  if (pathname === '/openclaw/elaguer') return wrap(await villeOpenClawElaguer(db, body))
  if (pathname === '/openclaw/piloter') return wrap(await villeOpenClawPiloter(db, body))
  if (pathname === '/openclaw/modele') return wrap(await villeOpenClawBasculerModele(db, body))
  if (pathname === '/openclaw/api/cles') return wrap(await villeOpenClawApiCleCreer(db, body))
  if (pathname === '/openclaw/webhook/token') return wrap(await villeOpenClawWebhookJetonCreer(db, body))
  if (pathname === '/openclaw/hooks') return wrap(await villeOpenClawHookCreer(db, body))
  if (pathname === '/openclaw/hooks/statut') return wrap(await villeOpenClawHookStatut(db, body))
  if (pathname === '/openclaw/routines/tick') { const r = await villeOpenClawRoutinesTick(db, env, { at: Number.isFinite(body.at) ? body.at : Date.now(), max: body.max }); return wrap(r) }
  if (pathname === '/openclaw/routines') {
    const action = String(body.action || '').toLowerCase()
    if (action === 'creer' || action === 'créer') return wrap(await villeOpenClawRoutineCreer(db, body))
    if (action === 'lister' || action === 'liste') return wrap({ ok: true, routines: await villeOpenClawRoutineLister(db, { agent: body.agent || '' }) })
    if (['pause', 'reprendre', 'supprimer'].includes(action)) return wrap(await villeOpenClawRoutineModifier(db, { id: body.id, action, at: Number.isFinite(body.at) ? body.at : Date.now() }))
    if (action === 'lancer') {
      const r = await villeOpenClawRoutineLancer(db, env, body.id, { declencheur: 'api', at: Number.isFinite(body.at) ? body.at : Date.now() })
      return wrap(r)
    }
    return wrap({ ok: false, status: 400, error: 'Action de routine inconnue : ' + (action || '—') })
  }
  return null
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeOpenClawTestHooks = {
    villeOpenClawEnsure, villeOpenClawVue, villeOpenClawCanauxVue, villeOpenClawWebChat, villeOpenClawA2A,
    villeOpenClawTelegramEtat, villeOpenClawTelegramTest, villeOpenClawMoteur, villeOpenClawMettreEnFile,
    villeOpenClawTraiterFile, villeOpenClawReprendreFile, villeOpenClawFileEssai, villeOpenClawCompacter,
    villeOpenClawElaguer, villeOpenClawPiloter, villeOpenClawBasculerModele, villeOpenClawMemoireVue,
    villeOpenClawMemoireSupprimer, villeOpenClawSessionsVue, villeOpenClawDelegationsVue,
    villeOpenClawPresenceVue, villeOpenClawVerifier, villeOpenClawGet, villeOpenClawPost,
    villeOpenClawRoutinesTick, villeOpenClawRoutineCreer, villeOpenClawRoutineLancer, villeOpenClawRoutinesVue,
    villeOpenClawRoutineModifier, villeRoutineDepuisTexte,
    villeOpenClawApiCleCreer, villeOpenClawApiClesVue, villeOpenClawApiCleVerifier,
    villeOpenClawWebhookJetonCreer, villeOpenClawWebhookVerifier, villeOpenClawCanauxHorsAppEtat,
    villeOpenClawBlocagesVue, villeOpenAiRoute, villeOpenAiExecuter,
    villeOpenClawHooksVue, villeOpenClawHookCreer, villeOpenClawHookStatut, villeOpenClawHooksExecuter,
    villeOcWorkflowsDef, villeOcCompetencesCatalogue, villeInferenceBassinsVue, villeInferenceBassinsConfig,
  }
}
