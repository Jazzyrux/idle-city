// Idle City · OpenClaw — personnages, conversations réelles, canaux, mémoire,
// tâches planifiées, approbations, sous-agents, modèles.
const VILLE_JSON = body => Response.json(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
const villeError = (message, status = 400) => Response.json({ error: message }, { status, headers: { 'cache-control': 'no-store' } })

// État réel d'un personnage : statut, dernière action, heure, dernière exécution.
async function villeMarkActivity(db, personnage, { status = 'done', action = null, detail = '', ok = true, kind = 'action', extra = null } = {}) {
  const ch = await getPersonnage(db, personnage)
  if (!ch) return null
  const now = Date.now()
  const data = {
    ...ch, status,
    lastAt: now, lastExecutionAt: now,
    lastAction: action || ch.lastAction || null,
    lastOk: ok ? 1 : 0,
    lastResult: String(detail || '').slice(0, 300),
    history: [{ at: now, kind, action: action || '', detail: String(detail || '').slice(0, 200), ok: Boolean(ok), ...(extra || {}) }, ...(ch.history || [])].slice(0, 30),
  }
  await sql(db, 'UPDATE ville_personnages SET data=?,status=?,updated=? WHERE id=?',
    JSON.stringify(data), status, now, personnage).run()
  return data
}

function villeMessageText(value, limit = 8000) {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .slice(0, limit)
}
function villeMessageMetaJson(meta) {
  if (!meta) return null
  try { return JSON.stringify(meta, (_, v) => typeof v === 'bigint' ? String(v) : v).replace(/\u0000/g, '') } catch { return null }
}

async function villeHistory(db, channel, limit = 40) {
  // Le fil de discussion ne montre que les vrais échanges : les anciens cycles restent au journal.
  const rows = (await sql(db, "SELECT * FROM ville_messages WHERE channel=? AND COALESCE(kind,'chat')<>'cycle' ORDER BY id DESC LIMIT ?", channel, limit).all()).results.reverse()
  return rows.map(r => {
    let meta = null
    try { meta = r.meta ? JSON.parse(r.meta) : null } catch {}
    return { id: r.id, channel: r.channel, personnage: r.personnage, sender: r.sender, role: r.role, body: r.body, kind: r.kind, model: r.model, at: r.at, meta }
  })
}

async function villeAddMessage(db, { channel, personnage = null, sender, role, body, kind = 'chat', model = null, meta = null }) {
  const at = Date.now()
  const stored = {
    channel, personnage, sender, role, body: villeMessageText(body, 8000), kind,
    model: model == null ? null : villeMessageText(model, 120), at,
  }
  const metaJson = villeMessageMetaJson(meta)
  const insert = json => sql(db, 'INSERT INTO ville_messages(channel,personnage,sender,role,body,kind,model,at,meta) VALUES(?,?,?,?,?,?,?,?,?)',
    stored.channel, stored.personnage, stored.sender, stored.role, stored.body, stored.kind, stored.model, stored.at, json).run()
  let r
  try {
    r = await insert(metaJson)
  } catch (error) {
    if (metaJson == null) throw error
    // Les métadonnées ne doivent jamais empêcher l'écriture de la réponse dans le fil.
    r = await insert(null)
  }
  const id = r?.meta?.last_row_id
  if (id == null) throw Error('Message non enregistré dans le fil')
  let row = null
  try { row = await sql(db, 'SELECT id FROM ville_messages WHERE id=?', id).first() } catch {}
  if (!row) throw Error('Message non enregistré dans le fil')
  return { id, ...stored, meta: metaJson ? JSON.parse(metaJson) : null }
}

async function villeRecordReplyError(db, ch, channel, message, kind = 'erreur') {
  const text = `Réponse impossible : ${villeMessageText(message || 'erreur inconnue', 500)}. Aucune réponse factice n'est affichée.`
  const data = { channel, personnage: ch?.id || null, sender: 'systeme', role: 'assistant', body: text, kind, meta: { error: villeMessageText(message, 500), at: Date.now() } }
  try { return await villeAddMessage(db, data) } catch {
    try {
      const at = Date.now()
      const r = await sql(db, 'INSERT INTO ville_messages(channel,personnage,sender,role,body,kind,model,at,meta) VALUES(?,?,?,?,?,?,?,?,?)',
        channel, ch?.id || null, 'systeme', 'assistant', text, kind, null, at, null).run()
      return { id: r?.meta?.last_row_id ?? null, ...data, at, meta: null }
    } catch { return null }
  }
}

async function villeMemory(db, personnage, limit = 12) {
  return (await sql(db, 'SELECT id,body,kind,at,source FROM ville_memoire WHERE personnage=? ORDER BY id DESC LIMIT ?', personnage, limit).all()).results
}

async function villeRemember(db, personnage, body, kind, source = null) {
  await sql(db, 'INSERT INTO ville_memoire(personnage,body,kind,at,source) VALUES(?,?,?,?,?)',
    personnage, String(body).slice(0, 1200), kind, Date.now(), source).run()
  await sql(db, 'DELETE FROM ville_memoire WHERE personnage=? AND id NOT IN (SELECT id FROM ville_memoire WHERE personnage=? ORDER BY id DESC LIMIT 80)', personnage, personnage).run()
}

// Outils réels d'un personnage : chaque lecture vient de la base ou des fichiers réels.
async function villeContext(db, env, ch) {
  const facts = []
  const tools = new Set(ch.tools || [])
  try {
    if (tools.has('documents')) {
      const n = Number((await sql(db, 'SELECT COUNT(*) n FROM staff_documents').first())?.n || 0)
      const rows = (await sql(db, 'SELECT title FROM staff_documents ORDER BY rowid DESC LIMIT 3').all()).results
      facts.push(`Registre des notices : ${n} notices réelles${rows.length ? ' ; dernières : ' + rows.map(r => r.title).join(' ; ') : ''}.`)
    }
    if (tools.has('sources')) {
      const cat = JSON.parse(files['/data/starnet-catalog.json'])
      facts.push(`Sources sans clé : ${(cat.keyless || []).length} sources ; sources à compte : ${(cat.account || []).length} ; registres mondiaux : ${(cat.registers || []).length} (relevé ${cat.AUDIT_DATE || ''}).`)
    }
    if (tools.has('connectors')) {
      const c = JSON.parse(files['/data/connecteurs.json'])
      const entries = Array.isArray(c.inventory?.entries) ? c.inventory.entries : []
      facts.push(`Connecteurs natifs : ${entries.length} connecteurs d'entreprise dans l'inventaire daté du ${String(c.generatedAt || '').slice(0, 10)} ; exemples : ${entries.slice(0, 6).map(e => e.id).join(', ')}.`)
    }
    if (tools.has('mcp')) {
      const cat = JSON.parse(files['/data/starnet-catalog.json'])
      facts.push(`Serveurs MCP et sources API publiques : ${(cat.keyless || []).filter(x => x.kind === 'api').length} sources API sans clé dans le catalogue.`)
    }
    if (tools.has('observations')) {
      const rows = (await sql(db, 'SELECT id,source,at,digest,payload FROM observations ORDER BY id DESC LIMIT 20').all()).results
      let valid = 0; const src = new Set()
      for (const r of rows) if (await starVerified(r)) { valid++; src.add(r.source) }
      facts.push(`Observations datées : ${rows.length} relevés récents, ${valid} vérifiés par SHA-256 sur ${src.size} source(s).`)
    }
    if (tools.has('istat')) {
      const raw = JSON.parse(files['/data/it-health.json'])
      const release = JSON.parse(files['/data/it-release.json'])
      const valid = raw.filter(([k, r, c]) => [0, 1].includes(k) && /^\d{6}$/.test(c) && release.rows.some(x => x.it_regione === r))
      const regions = new Set(valid.map(x => x[1])).size
      const towns = new Set(valid.map(x => x[2])).size
      facts.push(`Registre sanitaire ISTAT / Ministero della Salute (16 décembre 2026) : ${valid.length} lignes pharmacies et parapharmacies, ${towns} communes, ${regions} régions.`)
    }
    if (tools.has('production')) {
      const outs = (await sql(db, 'SELECT COUNT(*) n, COALESCE(SUM(rows),0) r FROM ville_outputs').first()) || {}
      const latest = await sql(db, 'SELECT personnage,connector,summary,at FROM ville_outputs ORDER BY id DESC LIMIT 1').first()
      facts.push(`Production de la ville : ${outs.n || 0} livrables réels, ${outs.r || 0} lignes lues${latest ? ' ; dernier : ' + latest.summary : ''}.`)
    }
    if (tools.has('chantier')) {
      // Les chantiers réels sont les projets de la hiérarchie (table ville_hierarchie_projets),
      // calculés depuis le catalogue ATLAS, la feuille de route et le cahier.
      await villeHierarchyEnsure(db).catch(() => null)
      const rows = (await sql(db, "SELECT label,statut,progression,mesure FROM ville_hierarchie_projets WHERE kind='projet' ORDER BY CASE statut WHEN 'en_cours' THEN 0 WHEN 'bloque' THEN 1 WHEN 'planifie' THEN 2 ELSE 3 END, id").all()).results || []
      const list = rows.slice(0, 3).map(t => {
        let mesure = null
        try { mesure = t.mesure ? JSON.parse(t.mesure) : null } catch {}
        const cible = Number(mesure?.cible), atteint = Number(mesure?.atteint)
        const avancement = Number.isFinite(cible) && Number.isFinite(atteint)
          ? `${atteint}/${cible}${mesure?.unite ? ' ' + mesure.unite : ''}`
          : (Number.isFinite(Number(t.progression)) ? `${Math.round(Number(t.progression) * 100)} %` : '—')
        return `${t.label} ${avancement}`
      })
      facts.push(`Chantier : ${rows.length} chantier(s)${list.length ? ' — ' + list.join(' ; ') : ''}.`)
    }
    if (tools.has('roadmap')) {
      const roadmap = JSON.parse(files['/data/starnet/roadmap.json'])
      facts.push(`Feuille de route ATLAS / StarNet : ${(roadmap.phases || []).length} phases, version ${roadmap.version || '—'}, statut ${roadmap.status || '—'}.`)
    }
    if (tools.has('factions')) {
      const org = villeOrg()
      facts.push(`Organisation : ${org.bureaux.length} bureaux, ${org.personnages.length} personnages (source public/data/ville/organisation.json).`)
    }
    if (tools.has('runtime')) {
      try {
        const r = await supervision(env || {})
        facts.push(`Runtime : moteur ${r.engine}, discussion ${r.chat ? 'configurée' : 'désactivée'}, navigateur ${r.browser ? 'configuré' : 'désactivé'}, capacité ${r.slots}/${r.limit}, verrou ${r.lock}.`)
      } catch {}
    }
    if (tools.has('ville')) {
      const row = await sql(db, 'SELECT body FROM bay WHERE id=1').first()
      let life = ''
      try { const s = JSON.parse(row?.body || '{}'); life = `jour ${s.day || '—'}, caisse ${s.cash ?? '—'} ₳, ${Object.keys(s.life?.lots || {}).length} habitants enregistrés` } catch {}
      facts.push(`Ville : ${life || 'partie non encore sauvegardée'}.`)
    }
  } catch (error) {
    facts.push(`Lecture partielle des outils : ${String(error?.message || error).slice(0, 120)}.`)
  }
  return facts.join('\n')
}

// Réponse lissée : JSON structuré ou Markdown simple deviennent de la prose propre.
function villeFlatten(value, depth = 0) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(x => villeFlatten(x, depth + 1)).filter(Boolean).join(depth ? ', ' : ' ; ')
  if (typeof value === 'object') {
    return Object.entries(value).map(([k, x]) => {
      const t = villeFlatten(x, depth + 1)
      if (!t) return ''
      const key = k.replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase())
      return `${key} : ${t}`
    }).filter(Boolean).join(depth ? ', ' : ' ; ')
  }
  return ''
}
function villeReasoningText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return ''
  if (Array.isArray(value)) return value.map(villeReasoningText).filter(Boolean).join('\n')
  if (typeof value === 'object') return villeReasoningText(value.text ?? value.reasoning ?? value.reasoning_content ?? value.content ?? '')
  return ''
}
function villeModelContent(raw, message = {}, opts = {}) {
  const parts = ['reasoning_content', 'reasoning', 'reasoning_details'].map(k => villeReasoningText(message[k])).filter(Boolean)
  let text = String(raw ?? '').trim()
  text = text.replace(/<(think|thinking|reasoning)>([\s\S]*?)<\/\1>/gi, (_, __, inner) => { parts.push(String(inner).trim()); return '' }).trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(text)
  const candidate = fenced ? fenced[1].trim() : text
  if (/^[\[{]/.test(candidate)) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nested = villeReasoningText(parsed.reasoning ?? parsed.reasoning_content)
        if (nested) parts.push(nested)
        if (typeof parsed.text === 'string') text = parsed.text
        else if (typeof parsed.contenu === 'string') text = parsed.contenu
      }
    } catch {}
  }
  const reasoning = parts.map(villeReasoningText).filter(Boolean).join('\n').trim().slice(0, 6000)
  return { text: opts.raw ? text.trim() : smoothVilleText(text), reasoning }
}
function smoothVilleText(input) {
  let text = String(input ?? '').trim()
  if (!text) return ''
  if (/^[\[{]/.test(text)) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.text === 'string' && parsed.text.trim()) text = parsed.text.trim()
        else if (typeof parsed.contenu === 'string' && parsed.contenu.trim()) text = parsed.contenu.trim()
        else text = villeFlatten(parsed)
      }
    } catch {}
  }
  text = text
    .replace(/```[a-z]*\n?([\s\S]*?)```/gi, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text
}

// Outils réellement appelés depuis le message : commande explicite `/outil <connecteur>`
// ou demande de donnée reconnue. Chaque appel vérifie les droits du personnage.
function villeToolQuery(connector, text) {
  const clean = String(text || '').replace(/^\/(?:outil|tool)\s+\S+\s*/i, '').trim()
  if (connector === 'istat') {
    const m = clean.match(/\b(?:r[ée]gion|istat)\s*(?:n[°o]\s*)?(0[1-9]|1\d|20)\b/i) || clean.match(/(?<![A-Za-z0-9-])(0[1-9]|1\d|20)\b/)
    return m ? m[1] : clean.slice(0, 80)
  }
  if (connector === 'ckan' || connector === 'annuaire') {
    const stop = /^(recherche|cherche|trouve|donne|moi|les|le|la|des|un|une|dans|sur|au|aux|pour|avec|annuaire|ckan|dati|gov|entreprises?|jeux?|données|donnees|quelle|que|combien|est|ce|qui|et|de|du|en)$/i
    const words = clean.replace(/[?!.,;:()«»"]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !stop.test(w))
    return words.slice(0, 6).join(' ').slice(0, 80)
  }
  if (connector === 'mcp') return clean.slice(0, 120)
  return ''
}
function villeToolIntents(text) {
  const raw = String(text || '').trim()
  const explicit = /^\/(?:outil|tool)\s+([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(raw)
  if (explicit) return [{ connector: explicit[1].toLowerCase(), query: (explicit[2] || '').trim().slice(0, 120), explicit: true }]
  const lower = raw.toLowerCase()
  const rules = [
    ['mcp', /\bmcp\b|outils? mcp|appel(le)? d[’']outil/],
    ['istat', /\bistat\b|pharmac|parapharmac|calabre|lombard|sicile|toscan|registre sanitaire|minist[èe]re de la sant/],
    ['annuaire', /annuaire|entreprises?\b|siren\b|soci[ée]t[ée]s?\b/],
    ['ckan', /\bckan\b|dati\.gov|open ?data|jeux? de donn[ée]es/],
    ['observations', /observations?\b|relev[ée]s?\b|empreinte|sha-?256/],
    ['connecteurs', /connecteurs?\b|postgres|mysql|netsuite|\bs3\b/],
    ['documents', /registre des notices|notices?\b|registre\b/],
  ]
  const out = []
  for (const [connector, re] of rules) if (re.test(lower) && out.length < 2) out.push({ connector, query: ['documents', 'observations', 'connecteurs'].includes(connector) ? '' : villeToolQuery(connector, raw), explicit: false })
  return out
}
async function villeRunTools(db, env, ch, text, channel, meta = {}) {
  const intents = villeToolIntents(text)
  if (!intents.length) return { facts: [], tools: [], refusals: [] }
  const facts = [], tools = [], refusals = []
  for (const intent of intents) {
    const connector = intent.connector
    const started = Date.now()
    const log = async (output, ok, opts = {}) => await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'outil', tool: connector,
      input: { question: text.slice(0, 300), query: intent.query || '', channel, ...(meta.tacheAgent != null ? { tache_agent: Number(meta.tacheAgent) } : {}) },
      output: String(output).slice(0, 900), ok, at: started, ms: Date.now() - started, bureau: ch.office || null,
      facturer: opts.facturer ?? false, budget_bloque: Boolean(opts.budget_bloque), cout: opts.budget_bloque ? 0 : null,
      detail: opts.detail || null,
    }).catch(() => null)
    const known = ['istat', 'ckan', 'annuaire', 'observations', 'documents', 'connecteurs', 'mcp'].includes(connector)
    const localTool = ['documents', 'connecteurs'].includes(connector) && (ch.tools || []).includes(connector)
    const allowed = known && (connector === 'mcp' ? (ch.tools || []).includes('mcp') : ((ch.connectors || []).includes(connector) || localTool))
    if (!allowed) {
      const reason = known
        ? `Outil « ${connector} » refusé : ${ch.name} n'a pas ce droit (connecteurs autorisés : ${(ch.connectors || []).join(', ') || 'aucun'}${(ch.tools || []).includes('mcp') ? ', mcp' : ''}).`
        : `Outil « ${connector} » inconnu : aucun outil de ce nom n'existe dans la ville.`
      await villeDroitsJournaliser(db, { action: 'refus', agent: ch.id, outil: connector, motif: reason, par: ch.id, contexte: 'outil' }).catch(() => {})
      await log(reason, 0)
      facts.push(reason); tools.push({ connector, ok: false, refused: true, summary: reason }); refusals.push(reason)
      continue
    }
    const droit = await villeDroitsVerifier(db, ch.id, connector, { contexte: 'outil ' + connector, par: ch.id })
    if (!droit.ok) {
      await log(droit.motif, 0, { facturer: false, budget_bloque: droit.budget_bloque, detail: droit.budget_bloque ? 'plafond atteint' : 'droit refusé' })
      facts.push(droit.motif); tools.push({ connector, ok: false, refused: true, budget_bloque: Boolean(droit.budget_bloque), summary: droit.motif }); refusals.push(droit.motif)
      continue
    }
    // Plafonds StarNet réels (run/agent/jour/global) : l'exécution est arrêtée avant de dépenser.
    if (typeof villeStarBudgetVerifier === 'function') {
      const reglesBudget = await villeBudgetRegles(db).catch(() => ({ coutExecution: 1 }))
      const garde = await villeStarBudgetVerifier(db, { agent: ch.id, bureau: ch.office || null, cout: reglesBudget.coutExecution }).catch(() => ({ ok: true }))
      if (garde.ok === false) {
        await log(garde.motif, 0, { facturer: false, budget_bloque: true, detail: 'plafond StarNet' })
        facts.push(garde.motif); tools.push({ connector, ok: false, refused: true, budget_bloque: true, summary: garde.motif }); refusals.push(garde.motif)
        continue
      }
    }
    try {
      const result = await villeReadConnector(db, connector, intent.query)
      await log(result.summary, 1, { facturer: true, detail: 'exécution outil' })
      facts.push(`Résultat réel de l'outil ${connector} (appelé à l'instant) : ${result.summary}`)
      tools.push({ connector, ok: true, rows: result.rows || 0, summary: String(result.summary).slice(0, 400) })
      await villeRemember(db, ch.id, `Outil ${connector} : ${String(result.summary).slice(0, 300)}`, 'courte', 'outil:' + connector)
    } catch (error) {
      const message = error?.publicMessage || String(error?.message || error).slice(0, 240)
      const reason = `Outil « ${connector} » en échec : ${message}.`
      await log(message, 0, { facturer: true, detail: 'exécution outil en échec' })
      facts.push(reason); tools.push({ connector, ok: false, error: message, summary: reason })
    }
  }
  return { facts, tools, refusals }
}

function villeModeleJsonCoupe(text) {
  const raw = String(text || '').trim()
  if (!/^[\[{]/.test(raw)) return false
  try {
    const parsed = JSON.parse(raw)
    return !(parsed && typeof parsed === 'object')
  } catch { return true }
}

async function villeModel(env, ch, history, question, context, opts = {}) {
  const sys = `Tu es ${ch.name}, ${ch.role}. Caractère : ${ch.temperament} Façon de parler : ${ch.speech} Consigne : ${ch.instruction} Tu ne mens jamais et tu cites uniquement les faits réels fournis.`
  if (env?.VILLE_MODEL) {
    const modelInput = { personnage: ch, system: sys, history, question, context }
    if (Number.isFinite(Number(opts.maxTokens)) && Number(opts.maxTokens) > 0) modelInput.maxTokens = Number(opts.maxTokens)
    const r = await env.VILLE_MODEL(modelInput)
    if (!r?.text || !String(r.text).trim()) throw Object.assign(Error('Réponse vide du modèle'), { status: 502 })
    const parsed = villeModelContent(r.text, { reasoning: r.reasoning ?? r.reasoning_content }, { raw: Boolean(opts.raw) })
    if (!parsed.text) throw Object.assign(Error('Réponse vide du modèle'), { status: 502 })
    if (opts.raw && villeModeleJsonCoupe(parsed.text)) throw Object.assign(Error('Réponse JSON tronquée ou illisible du modèle'), { status: 502 })
    return { text: parsed.text, model: r.model || ch.model || 'auto', ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}) }
  }
  if (env?.GATEWAY) {
    const lines = []
    if (context) lines.push('Faits réels disponibles :', context)
    if (history.length) lines.push('Historique récent de la conversation :', ...history.slice(-8).map(m => `${m.role === 'user' ? 'Propriétaire' : (m.senderName || 'Agent')} : ${m.body}`))
    lines.push('Message du propriétaire : ' + question)
    const format = opts.raw
      ? 'Réponds en Markdown structuré et complet, sans JSON, sans inventer de fait ni de chiffre.'
      : 'Réponds en français, brièvement, en texte simple, sans JSON et sans balises Markdown, sans inventer de chiffre.'
    const prompt = `Tu es ${ch.name}, ${ch.role}. ${ch.temperament} ${ch.speech} ${ch.instruction} ${format} Tiens compte de l'historique et cite les résultats réels des outils fournis.\n\n` + lines.join('\n')
    const gwOpts = { session: opts.session || ('ville-' + ch.id), agent: ch.id }
    if (Number.isFinite(Number(opts.maxTokens)) && Number(opts.maxTokens) > 0) gwOpts.maxTokens = Number(opts.maxTokens)
    let r
    try { r = await env.GATEWAY(ch.profile ?? 0, [{ role: 'user', content: prompt.slice(-6000) }], gwOpts) }
    catch (error) { throw Object.assign(Error('Passerelle OpenClaw indisponible : ' + String(error?.message || error).slice(0, 160)), { status: 503 }) }
    if (!r?.ok) {
      let detail = ''
      try { const e = await r.json(); detail = String(e?.error?.message || (typeof e?.error === 'string' ? e.error : '')).trim().slice(0, 240) } catch {}
      if (r?.status === 504) throw Object.assign(Error(detail || 'Le modèle n’a pas répondu à temps (délai dépassé).'), { status: 504 })
      if (/^tous les fournisseurs sont épuisés/i.test(detail)) throw Object.assign(Error(detail), { status: 503 })
      throw Object.assign(Error(detail ? 'Passerelle OpenClaw : ' + detail : 'Passerelle OpenClaw indisponible (HTTP ' + (r?.status ?? '—') + ').'), { status: 503 })
    }
    const data = await r.json().catch(() => null)
    const message = data?.choices?.[0]?.message || {}
    let raw = message.content
    if (Array.isArray(raw)) raw = raw.map(p => typeof p === 'string' ? p : (p?.text ?? p?.content ?? '')).filter(Boolean).join('\n')
    if ((raw == null || raw === '') && typeof data?.choices?.[0]?.text === 'string') raw = data.choices[0].text
    if ((raw == null || raw === '') && typeof data?.output_text === 'string') raw = data.output_text
    const parsed = villeModelContent(raw, message, { raw: Boolean(opts.raw) })
    if (!parsed.text) {
      const reason = parsed.reasoning ? 'Le modèle a rendu un raisonnement sans réponse finale' : 'Réponse vide du modèle'
      throw Object.assign(Error(reason), { status: 502 })
    }
    if (opts.raw && villeModeleJsonCoupe(parsed.text)) throw Object.assign(Error('Réponse JSON tronquée ou illisible du modèle'), { status: 502 })
    return { text: parsed.text, model: data?.model || ch.model || 'auto', ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}) }
  }
  if (env?.DESK_CHAT) {
    const answer = await env.DESK_CHAT({ agent: ch.profile ?? 0, question, work: context, personnage: ch.name, system: sys, session: 'ville-' + ch.id })
    const parsed = typeof answer?.text === 'string' ? villeModelContent(answer.text, { reasoning: answer.reasoning ?? answer.reasoning_content }, { raw: Boolean(opts.raw) }) : { text: '', reasoning: '' }
    if (!parsed.text) throw Object.assign(Error('Réponse vide du modèle'), { status: 502 })
    return { text: parsed.text, model: 'DESK_CHAT', ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}) }
  }
  throw Object.assign(Error('Aucun modèle configuré sur ce serveur'), { status: 503 })
}

async function villeRespond(db, env, ch, channel, text, { kind = 'chat', conversation = null, session: sessionOpt = null, tache = null, livraison = null } = {}) {
  // Aucune permission, aucun budget, aucune approbation ne bloque une demande de Jules :
  // l'agent exécute réellement la demande avec ses outils et rend le résultat dans le fil.
  const suffixeConv = String(channel || '').startsWith('person:' + ch.id + ':') ? String(channel).slice(('person:' + ch.id + ':').length) : ''
  const conv = villeOpenClawConvKey(conversation ?? suffixeConv) || null
  const sessionChoisie = sessionOpt || villeOpenClawSessionId(ch.id, conv)
  // Le contexte est relu depuis la base pour CE canal (jamais depuis une variable globale).
  const allHistory = await villeHistory(db, channel, 12)
  // Le message en cours est déjà stocké : on ne le renvoie pas une seconde fois comme historique.
  const history = allHistory.length && allHistory.at(-1).role === 'user' && allHistory.at(-1).body === text ? allHistory.slice(0, -1) : allHistory
  const started = Date.now()
  try {
    let modelAnswer = '', model = ch.model || 'auto', reasoning = '', toolsTrace = [], session = sessionChoisie, competences = [], contextUsed = false, engine = null, memoireLue = [], memoireCitee = []
    let toolRun = { tools: [], refusals: [], facts: [] }
    if (env?.GATEWAY && typeof villeOcAgentBoucle === 'function') {
      // Moteur OpenClaw réel : modèle + appels d'outils (fichiers, commandes, web, mémoire, sous-agents).
      // File d'attente par agent : deux messages rapprochés passent tous les deux, dans l'ordre.
      // Chaque conversation a sa session : le contexte et la mémoire ne débordent pas d'un fil à l'autre.
      const lancer = () => villeOcAgentBoucle(db, env, ch, { question: text, history, channel, session: sessionChoisie, conversation: conv, tache, livraison, maxEtapes: 8 })
      const r = typeof villeOcEnFile === 'function' ? await villeOcEnFile('agent:' + ch.id, lancer) : await lancer()
      engine = { ...(r.engine || {}) }
      if (r.file) engine.file = r.file
      if (!r.ok) {
        const suffix = r.tools?.length ? ` (outils exécutés avant l'échec : ${r.tools.map(t => `${t.outil} ${t.ok ? 'ok' : 'échec'}`).join(', ')})` : ''
        throw Object.assign(Error(String(r.error || 'Réponse impossible') + suffix), { status: r.status || 502 })
      }
      modelAnswer = r.text; model = r.model || model; reasoning = r.reasoning || ''; toolsTrace = r.tools || []; session = r.session || session; competences = r.competences || []; memoireLue = r.memoire_lue || []; memoireCitee = r.memoire_citee || []
      contextUsed = true
    } else {
      const baseContext = await villeContext(db, env, ch)
      toolRun = await villeRunTools(db, env, ch, text, channel)
      const context = [toolRun.facts.join('\n'), baseContext].filter(Boolean).join('\n')
      const res = await villeModel(env, ch, history, text, context, { session: sessionChoisie })
      modelAnswer = res.text; model = res.model; reasoning = res.reasoning || ''; contextUsed = Boolean(context)
      toolsTrace = toolRun.tools || []
      for (const refusal of toolRun.refusals) if (!String(modelAnswer).toLowerCase().includes('refus')) modelAnswer += '\n\n' + refusal
    }
    let answer = villeMessageText(modelAnswer, 8000)
    if (!answer && toolsTrace.length) answer = `Outils exécutés : ${toolsTrace.map(t => `${t.outil} → ${t.resume}`).join(' | ')}`
    const meta = { contextUsed, tools: toolsTrace, session, ...(conv ? { conversation: conv } : {}), ...(competences.length ? { competences } : {}), ...(reasoning ? { reasoning } : {}), ...(engine ? { engine, memoire_lue: memoireLue, memoire_citee: memoireCitee } : {}) }
    let msg
    try {
      msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: answer, kind, model, meta })
    } catch (firstError) {
      // Un stockage minimal sans métadonnées reste préférable à une réponse perdue pour l'écran.
      msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: answer, kind, model, meta: null })
    }
    let stored = null
    try { stored = await sql(db, 'SELECT id,channel,role,kind,model FROM ville_messages WHERE id=?', msg.id).first() } catch {}
    if (!stored || stored.channel !== channel || stored.role !== 'assistant') throw Error('Réponse du modèle non enregistrée dans le fil')
    const exModele = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'modele', tool: model, input: { question: text.slice(0, 300), modele: model, session }, 
      output: answer.slice(0, 900), ok: true, at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true,
      detail: 'réponse modèle',
    }).catch(() => null)
    // Trace de session : modèle, dernier message et coût réel cumulé (lus par l'écran).
    try {
      const fin = Date.now(), coutEx = Number(exModele?.cout) || 0
      const avantS = await sql(db, 'SELECT id FROM ville_openclaw_sessions WHERE id=?', session).first()
      if (avantS) {
        await sql(db, 'UPDATE ville_openclaw_sessions SET cout=COALESCE(cout,0)+?, modele=?, dernier_message=?, fin=?, ms=?, statut=?, conversation=COALESCE(conversation, ?) WHERE id=?',
          coutEx, model || null, answer.slice(0, 600), fin, Math.max(0, fin - started), 'termine', conv, session).run()
      } else {
        await sql(db, `INSERT INTO ville_openclaw_sessions(id,agent,canal,question,contexte,resultat,statut,at,fin,ms,cout,retry_de,tentative,modele,dernier_message,conversation)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
          session, ch.id, String(channel).slice(0, 60), text.slice(0, 600),
          JSON.stringify({ session, agent: ch.id, conversation: conv, question: text, channel }).slice(0, 2000),
          JSON.stringify({ ok: true, texte: answer.slice(0, 1200), source: env?.GATEWAY ? 'moteur' : 'modele' }).slice(0, 4000),
          'termine', started, fin, Math.max(0, fin - started), coutEx, model || null, answer.slice(0, 600), conv).run()
      }
    } catch {}
    // La mémoire et l'activité ne doivent pas transformer une réponse déjà écrite en échec.
    await villeRemember(db, ch.id, `Échange : ${text.slice(0, 160)} → ${answer.slice(0, 240)}`, 'courte', 'chat:' + channel).catch(() => null)
    const at = Date.now()
    try {
      await sql(db, 'UPDATE ville_personnages SET data=?,updated=? WHERE id=?',
        JSON.stringify({ ...ch, status: 'done', lastAt: at, lastExecutionAt: at, lastAction: 'Chat · ' + String(text).slice(0, 80), lastOk: 1, lastResult: answer.slice(0, 200), history: [{ at, kind: 'chat', question: text.slice(0, 160), answer: answer.slice(0, 200), ok: true }, ...(ch.history || [])].slice(0, 30) }), at, ch.id).run()
    } catch {}
    return { ok: true, message: msg, cout: exModele?.cout ?? null, session, conversation: conv }
  } catch (error) {
    const message = villeMessageText(error?.message || error, 240)
    await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'modele', tool: ch.model || 'auto', input: { question: text.slice(0, 300) },
      output: message, ok: false, at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true,
      detail: 'réponse modèle en échec',
    }).catch(() => null)
    const reply = await villeRecordReplyError(db, ch, channel, message)
    return { ok: false, status: error?.status || 502, error: message, message: reply }
  }
}

function villeMentions(text, members) {
  const lower = String(text || '').toLowerCase()
  const found = members.filter(m => lower.includes('@' + m.name.toLowerCase()))
  return found
}

async function villeChat(db, env, body) {
  const text = String(body?.text || '').trim()
  if (!text || text.length > 1500) return { status: 400, body: { error: 'Message vide ou trop long (1500 caractères maximum)' } }
  const chars = await getPersonnages(db)
  const channelBrut = String(body?.channel || (body?.personnage ? 'person:' + body.personnage : '')).trim()
  if (!channelBrut) return { status: 400, body: { error: 'Canal manquant' } }

  if (channelBrut.startsWith('person:')) {
    const morceaux = channelBrut.slice(7).split(':')
    const id = morceaux[0]
    const convBrut = body?.conversation ?? body?.thread ?? body?.session ?? body?.chat_id ?? morceaux.slice(1).join(':') ?? ''
    const convKey = villeOpenClawConvKey(convBrut)
    const conversation = convKey || null
    // Deux conversations du même agent = deux canaux et deux sessions isolés.
    const channel = 'person:' + id + (conversation ? ':' + conversation : '')
    const tacheBody = body?.tache ?? null
    const livraisonBody = body?.livraison ?? null
    const ch = chars.find(c => c.id === id)
    if (!ch) return { status: 404, body: { error: 'Personnage inconnu' } }
    // Routines OpenClaw : créer, voir, mettre en pause, reprendre, lancer ou supprimer depuis le chat.
    const routineAction = typeof villeRoutineDepuisTexte === 'function' ? villeRoutineDepuisTexte(text) : null
    const souviens = /^\/souviens\s+/i.test(text)
    const command = /^!(?:mission|m)\s+(\w+)(?:\s+([\s\S]*))?$/i.exec(text)
    // Mission d'organisation adressée à Taizi : tâche réelle routée aux ministères, jamais une conversation simple.
    if (!routineAction && !souviens && !command && ch.id === 'taizi' && typeof villeEdictOrderReply === 'function' && /\b(organise[rz]?|planifie[rz]?|pr[ée]pare[rz]?|coordonne[rz]?|mets? en place|mettre en place)\b/i.test(text)) {
      const rr = await villeEdictOrderReply(db, env, text)
      return { status: rr.status || 200, body: rr.body }
    }
    const userMsg = await villeAddMessage(db, { channel, personnage: ch.id, sender: 'proprietaire', role: 'user', body: text, kind: 'chat' })
    if (routineAction) {
      const rr = await villeRoutineChat(db, env, ch, channel, text, routineAction)
      return { status: rr.status || 200, body: rr.body }
    }
    if (souviens) {
      const note = text.replace(/^\/souviens\s+/i, '').trim()
      await villeRemember(db, ch.id, note, 'longue', 'proprietaire')
      const reply = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: `Mémorisé : ${note}`, kind: 'memoire' })
      return { status: 200, body: { ok: true, messages: [userMsg, reply] } }
    }
    if (command) {
      const connector = command[1].toLowerCase()
      const query = (command[2] || '').trim()
      const result = await runVilleMission(db, env, { personnage: ch.id, connector, query, mission: query || connector })
      if (!result.ok) return { status: result.status || 502, body: { error: result.error } }
      const messages = await villeHistory(db, channel, 4)
      return { status: 200, body: { ok: true, output: result.output, messages } }
    }
    const result = await villeRespond(db, env, ch, channel, text, { conversation, tache: tacheBody, livraison: livraisonBody })
    const messages = await villeHistory(db, channel, 4)
    if (!result.ok) return { status: result.status, body: { ok: false, error: result.error, budget_bloque: Boolean(result.budget_bloque), messages } }
    return { status: 200, body: { ok: true, message: result.message, cout: result.cout ?? null, messages, session: result.session || null, conversation: result.conversation || null } }
  }

  // Canal de groupe : mention @Nom ou chef du bureau par défaut.
  const channelGroupe = channelBrut
  const canal = await sql(db, 'SELECT * FROM ville_canaux WHERE id=?', channelGroupe).first()
  if (!canal) return { status: 404, body: { error: 'Canal inconnu' } }
  const memberIds = JSON.parse(canal.members || '[]')
  const members = chars.filter(c => memberIds.includes(c.id))
  let responders = villeMentions(text, members)
  if (!responders.length) {
    const lead = members.find(m => m.chef) || members[0]
    if (lead) responders = [lead]
  }
  responders = responders.slice(0, 3)
  if (!responders.length) return { status: 400, body: { error: 'Aucun membre dans ce canal' } }
  await villeAddMessage(db, { channel: channelGroupe, personnage: null, sender: 'proprietaire', role: 'user', body: text, kind: 'chat' })
  const replies = []
  for (const ch of responders) {
    const r = await villeRespond(db, env, ch, channelGroupe, text, { kind: 'groupe' })
    if (r.ok) replies.push(r.message)
  }
  const messages = await villeHistory(db, channelGroupe, 12)
  if (!replies.length) return { status: 502, body: { error: 'Aucune réponse du modèle', messages, replies: responders.map(c => c.id) } }
  return { status: 200, body: { ok: true, replies, messages } }
}

async function villeWake(db, env) {
  const due = (await sql(db, "SELECT * FROM ville_taches WHERE status='active' AND due<=? ORDER BY due LIMIT 5", Date.now()).all()).results
  const results = []
  for (const task of due) {
    const ch = await getPersonnage(db, task.personnage)
    if (!ch) { await sql(db, "UPDATE ville_taches SET status='error' WHERE id=?", task.id).run(); continue }
    const connector = (ch.connectors || [])[0] || 'observations'
    const mission = await runVilleMission(db, env, { personnage: ch.id, connector, query: '', mission: task.title, kind: 'tache' })
    const nextDue = Date.now() + Math.max(1, Number(task.every_minutes) || 60) * 60000
    const resultText = mission.ok ? mission.output.summary : (mission.error || 'échec')
    await sql(db, 'UPDATE ville_taches SET due=?,last_run=?,last_result=? WHERE id=?', nextDue, Date.now(), String(resultText).slice(0, 500), task.id).run()
    await villeAddMessage(db, { channel: 'person:' + ch.id, personnage: ch.id, sender: ch.id, role: 'assistant', body: `Réveil planifié · ${task.title} : ${resultText}`, kind: 'tache', meta: { task: task.id, ok: mission.ok } })
    results.push({ id: task.id, personnage: ch.id, title: task.title, ok: mission.ok, summary: String(resultText).slice(0, 300), nextDue })
  }
  // Déblocage budget : toute tâche bloquée sur un plafond est rouverte, le budget étant un compteur.
  try { if (typeof villeBacklogReprisesBudget === 'function') await villeBacklogReprisesBudget(db, { at: Date.now() }) } catch {}
  // Phase 3 §20.4 : les missions autonomes dues s'exécutent à chaque réveil réel (toutes les 60 s en production).
  try { if (typeof villeOrgEtendueTick === 'function') await villeOrgEtendueTick(db, Date.now(), { env }) } catch {}
  // Routines OpenClaw dues : chaque réveil lance la vraie boucle d'outils et laisse sa trace datée.
  try { if (typeof villeOpenClawRoutinesTick === 'function') results.push(...(await villeOpenClawRoutinesTick(db, env, { at: Date.now() })).executes.map(x => ({ id: x.id, personnage: x.agent, title: x.titre, ok: x.ok, summary: `routine n°${x.id}·${x.outils || 0} outil(s)`, nextDue: x.prochain_at }))) } catch {}
  return results
}

async function villeApi(req, env, url) {
  const db = env.DB
  await ensureVille(db)
  const pathname = url.pathname.replace(/^\/api\/ville/, '').replace(/\/+$/, '') || '/'
  if (pathname === '/console' || pathname.startsWith('/console/')) return await villeConsoleApi(req, env, pathname, url)
  if (req.method === 'GET') {
    if (pathname === '/organisation') {
      const org = villeOrg()
      await ensureVille(db)
      const chars = await getPersonnages(db)
      const known = new Map(org.personnages.map(p => [p.id, p]))
      const personnages = chars.map(c => ({ ...(known.get(c.id) || {}), ...c, id: c.id, name: c.name, role: c.role, office: c.office, chef: Boolean(c.chef) }))
      const counts = {}
      for (const b of org.bureaux) counts[b.id] = personnages.filter(p => p.office === b.id).length
      const equipe = await villeEquipeVue(db)
      return VILLE_JSON({ ...org, personnages, counts, equipe })
    }
    if (pathname === '/personnages') {
      await ensureVille(db)
      const id = url.searchParams.get('id')
      if (id) {
        const ch = await getPersonnage(db, id)
        if (!ch) return villeError('Personnage inconnu', 404)
        const org = villeOrg()
        const bureau = org.bureaux.find(b => b.id === ch.office)
        const prod = await villeAtlasProductionDetail(db, env, url.href, 'agent', id).catch(() => null)
        return VILLE_JSON({
          personnage: ch, bureau,
          livraisons: prod ? { count: prod.count, items: prod.deliveries.slice(0, 60) } : { count: 0, items: [] },
          memoire: await villeMemory(db, id, 30),
          executions: (await sql(db, 'SELECT * FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 20', id).all()).results,
          livrables: (await sql(db, 'SELECT id,at,connector,query,summary,rows,run_id FROM ville_outputs WHERE personnage=? ORDER BY id DESC LIMIT 15', id).all()).results,
          messages: await villeHistory(db, 'person:' + id, 80),
          routines: typeof villeOpenClawRoutineLister === 'function' ? await villeOpenClawRoutineLister(db, { agent: id, limit: 20 }).catch(() => []) : [],
          connecteurs: ch.connectors, outils: ch.tools,
        })
      }
      const chars = await getPersonnages(db)
      const org = villeOrg()
      const equipe = await villeEquipeVue(db)
      return VILLE_JSON({
        personnages: chars.map(c => ({
          id: c.id, name: c.name, role: c.role, office: c.office, chef: Boolean(c.chef), status: c.status, model: c.model, profile: c.profile ?? 0,
          kind: c.kind || null, parent: c.parent || null, createdBy: c.createdBy || null,
          temperament: c.temperament, speech: c.speech, instruction: c.instruction, tools: c.tools, connectors: c.connectors,
          permissions: c.permissions, shift: c.shift, building: c.building, room: c.room, glyph: c.glyph,
          bureau: org.bureaux.find(b => b.id === c.office)?.label || c.office, lastAt: c.lastAt || null,
          lastAction: c.lastAction || null, lastExecutionAt: c.lastExecutionAt || c.lastAt || null,
          lastOk: c.lastOk ?? null, lastResult: c.lastResult || null, updated: c.updated || null,
          hr: c.hr || null, grade: Number(c.hr?.grade) || null, xp: Number.isFinite(Number(c.hr?.xp)) ? Number(c.hr.xp) : null,
          actif: c.actif === true, retire: c.retire === true, mission: c.mission || null, missionLabel: c.missionLabel || null,
          objectifMission: c.objectifMission || null, retireMotif: c.retireMotif || null, remplacant: c.remplacant || null,
        })),
        bureaux: org.bureaux, equipe,
        counts: { total: chars.length, actifs: chars.filter(c => c.actif === true).length, retires: chars.filter(c => c.retire === true).length },
      })
    }
    if (pathname === '/canaux') {
      await ensureVille(db)
      const rows = (await sql(db, 'SELECT * FROM ville_canaux ORDER BY id').all()).results
      return VILLE_JSON({ canaux: rows.map(r => ({ id: r.id, label: r.label, members: JSON.parse(r.members || '[]') })) })
    }
    if (pathname === '/messages') {
      const channel = url.searchParams.get('channel') || ''
      if (!channel) return villeError('Canal manquant')
      return VILLE_JSON({ channel, messages: await villeHistory(db, channel, 100) })
    }
    if (pathname === '/taches') {
      const tasks = (await sql(db, 'SELECT * FROM ville_taches ORDER BY id DESC LIMIT 50').all()).results
      const approvals = (await sql(db, "SELECT * FROM ville_approbations WHERE status='pending' ORDER BY id DESC LIMIT 50").all()).results.map(a => ({ ...a, payload: JSON.parse(a.payload || '{}') }))
      const routines = typeof villeOpenClawRoutinesVue === 'function' ? await villeOpenClawRoutinesVue(db, { runs: 8 }).catch(() => ({ routines: [], runs: [] })) : { routines: [], runs: [] }
      return VILLE_JSON({ taches: tasks, approbations: approvals, routines: routines.routines || [], routines_runs: routines.runs || [] })
    }
    { const starnet = await villeStarnetGet(db, pathname, env, url); if (starnet) return VILLE_JSON(starnet) }
    if (pathname === '/executions') {
      const executions = (await sql(db, 'SELECT * FROM ville_executions ORDER BY id DESC LIMIT 100').all()).results.map(e => ({ ...e, input: e.input ? JSON.parse(e.input) : null }))
      const livrables = (await sql(db, 'SELECT id,at,personnage,bureau,connector,query,summary,rows,run_id,file FROM ville_outputs ORDER BY id DESC LIMIT 50').all()).results
      return VILLE_JSON({ executions, livrables })
    }
    if (pathname === '/droits' || pathname === '/pieces') return VILLE_JSON(await villeDroitsView(db, env))
    if (pathname === '/outbox') {
      const limit = Number(url.searchParams.get('limit') || 60)
      return VILLE_JSON(await villeOutboxView(db, { bureau: url.searchParams.get('bureau') || '', limit: Number.isFinite(limit) && limit > 0 ? Math.min(200, limit) : 60 }))
    }
    if (pathname === '/outbox/fichier') return villeOutboxResponse(db, url)
    if (pathname === '/modeles') {
      await ensureVille(db)
      let runtime = {}
      try { runtime = await supervision(env) } catch {}
      const chars = await getPersonnages(db)
      const envModels = String(globalThis.process?.env?.ATLAS_MODELS || '').split(',').map(x => x.trim()).filter(Boolean)
      return VILLE_JSON({
        runtime: { engine: runtime.engine || '—', chat: Boolean(runtime.chat), browser: Boolean(runtime.browser), relayOnline: Boolean(runtime.relayOnline), lock: runtime.lock || 'free' },
        disponibles: envModels.length ? ['auto', ...envModels] : ['auto'],
        personnages: chars.map(c => ({ id: c.id, name: c.name, model: c.model })),
      })
    }
    return villeError('Route inconnue', 404)
  }
  if (req.method !== 'POST') return villeError('Méthode non autorisée', 405)
  if (req.headers.get('x-city') !== '1' || !villeEdictOrigineOk(req, url)) return villeError('Origine refusée', 403)
  let body
  try { body = JSON.parse((await req.text()) || '{}') } catch { return villeError('Corps JSON illisible') }

  if (pathname === '/chat') {
    const r = await villeChat(db, env, body)
    return r.status === 200 ? VILLE_JSON(r.body) : Response.json({ ...r.body, error: r.body.error || 'Échec' }, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }
  if (pathname === '/mission') {
    const r = await runVilleMission(db, env, { personnage: body.personnage, connector: body.connector, query: body.query || '', mission: body.mission || '' })
    if (!r.ok) return villeError(r.error, r.status || 502)
    return VILLE_JSON({ ok: true, output: r.output, messages: await villeHistory(db, 'person:' + body.personnage, 10) })
  }
  if (pathname === '/memoire') {
    const ch = await getPersonnage(db, body.personnage)
    if (!ch) return villeError('Personnage inconnu', 404)
    if (body.action === 'remember') {
      const text = String(body.text || '').trim().slice(0, 400)
      if (!text) return villeError('Mémoire vide')
      await villeRemember(db, ch.id, text, 'longue', 'proprietaire')
      return VILLE_JSON({ ok: true, memoire: await villeMemory(db, ch.id, 30) })
    }
    if (body.action === 'forget') {
      if (!Number.isSafeInteger(body.id)) return villeError('Identifiant invalide')
      await sql(db, 'DELETE FROM ville_memoire WHERE personnage=? AND id=?', ch.id, body.id).run()
      return VILLE_JSON({ ok: true, memoire: await villeMemory(db, ch.id, 30) })
    }
    return villeError('Action inconnue')
  }
  if (pathname === '/taches') {
    if (body.action === 'create') {
      const ch = await getPersonnage(db, body.personnage)
      if (!ch) return villeError('Personnage inconnu', 404)
      if (!(ch.permissions || []).includes('schedule')) return villeError(`${ch.name} n'a pas le droit de planifier`, 403)
      const title = String(body.title || '').trim().slice(0, 300)
      const every = Math.max(5, Math.min(1440, Number(body.everyMinutes) || 60))
      if (!title) return villeError('Titre de tâche requis')
      const now = Date.now()
      const ins = await sql(db, 'INSERT INTO ville_taches(personnage,title,every_minutes,status,due,created) VALUES(?,?,?,?,?,?)',
        ch.id, title, every, 'pending', now, now).run()
      const taskId = ins.meta.last_row_id
      const app = await sql(db, 'INSERT INTO ville_approbations(personnage,action,payload,status,at) VALUES(?,?,?,?,?)',
        ch.id, 'tache_planifiee', JSON.stringify({ taskId, title, everyMinutes: every }), 'pending', now).run()
      return VILLE_JSON({ ok: true, tache: { id: taskId, personnage: ch.id, title, every_minutes: every, status: 'pending' }, approbation: { id: app.meta.last_row_id, personnage: ch.id, action: 'tache_planifiee', status: 'pending' } })
    }
    if (['approve', 'reject', 'cancel'].includes(body.action)) {
      const id = Number(body.id)
      if (!Number.isSafeInteger(id)) return villeError('Identifiant invalide')
      if (body.action === 'cancel') {
        const r = await sql(db, "UPDATE ville_taches SET status='cancelled' WHERE id=? AND status IN ('pending','active')", id).run()
        if (!r.meta.changes) return villeError('Tâche introuvable', 404)
        return VILLE_JSON({ ok: true })
      }
      const app = await sql(db, "SELECT * FROM ville_approbations WHERE action='tache_planifiee' AND status='pending' AND json_extract(payload,'$.taskId')=? ORDER BY id DESC LIMIT 1", id).first()
      if (!app) return villeError('Approbation introuvable', 404)
      const now = Date.now()
      await sql(db, 'UPDATE ville_approbations SET status=?,decided=? WHERE id=?', body.action === 'approve' ? 'approved' : 'rejected', now, app.id).run()
      if (body.action === 'approve') {
        await sql(db, "UPDATE ville_taches SET status='active',due=? WHERE id=?", now, id).run()
      } else {
        await sql(db, "UPDATE ville_taches SET status='rejected' WHERE id=?", id).run()
      }
      return VILLE_JSON({ ok: true, status: body.action === 'approve' ? 'active' : 'rejected' })
    }
    return villeError('Action inconnue')
  }
  if (pathname === '/wake') {
    return VILLE_JSON({ ok: true, executed: await villeWake(db, env) })
  }
  if (pathname === '/deleguer') {
    const from = await getPersonnage(db, body.from)
    const to = await getPersonnage(db, body.to)
    if (!from || !to) return villeError('Personnage inconnu', 404)
    if (!(from.permissions || []).includes('delegate')) return villeError(`${from.name} n'a pas le droit de déléguer`, 403)
    if (from.id === to.id) return villeError('Un personnage ne peut pas se déléguer à lui-même')
    const connector = body.connector || (to.connectors || [])[0]
    if (!(to.connectors || []).includes(connector)) return villeError(`Connecteur « ${connector} » non attribué à ${to.name}`, 403)
    // Atténuation StarNet : le sous-agent ne peut recevoir qu'un outil que son cadre possède
    // réellement dans sa propre pièce (intersection cadre ∩ agent).
    const droitCadre = await villeDroitsVerifier(db, from.id, connector, { contexte: `délégation ${from.id} → ${to.id}`, par: from.id })
    if (!droitCadre.ok) return villeError(`Délégation refusée : ${droitCadre.motif}`, 403)
    const started = Date.now()
    await villeAddMessage(db, { channel: 'person:' + from.id, personnage: from.id, sender: from.id, role: 'assistant', body: `Sous-agent ${to.name} → ${body.mission || connector}`, kind: 'delegation', meta: { to: to.id, connector } })
    const mission = await runVilleMission(db, env, { personnage: to.id, connector, query: body.query || '', mission: body.mission || '', kind: 'sous-agent' })
    await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
      from.id, 'delegation', to.id, JSON.stringify({ connector, query: body.query || '', mission: body.mission || '' }), mission.ok ? mission.output.summary : (mission.error || 'échec'), mission.ok ? 1 : 0, started, Date.now() - started).run()
    if (!mission.ok) return villeError('Sous-agent en échec : ' + (mission.error || 'erreur'), mission.status || 502)
    const reply = await villeAddMessage(db, { channel: 'person:' + from.id, personnage: from.id, sender: from.id, role: 'assistant', body: `${to.name} (sous-agent) a terminé : ${mission.output.summary}`, kind: 'delegation', meta: { to: to.id, runId: mission.output.runId } })
    return VILLE_JSON({ ok: true, output: mission.output, reply })
  }
  { const starnet = await villeStarnetPost(db, env, pathname, body); if (starnet) return starnet }
  if (pathname === '/droits/objet') {
    const r = await villeDroitsPoserObjet(db, { piece: body.piece, type: body.type, par: body.par || 'proprietaire', motif: body.motif || null })
    return r.ok ? VILLE_JSON(r) : villeError(r.error, r.status || 400)
  }
  if (pathname === '/droits/retirer') {
    const r = await villeDroitsRetirerObjet(db, { id: body.id, piece: body.piece, type: body.type, par: body.par || 'proprietaire', motif: body.motif || null })
    return r.ok ? VILLE_JSON(r) : villeError(r.error, r.status || 404)
  }
  if (pathname === '/droits/poste') {
    const r = await villeDroitsPoste(db, { action: body.action || 'retirer', agent: body.agent || '', piece: body.piece || '', par: body.par || 'proprietaire' })
    return r.ok ? VILLE_JSON(r) : villeError(r.error, r.status || 400)
  }
  if (pathname === '/modeles') {
    const ch = await getPersonnage(db, body.personnage)
    if (!ch) return villeError('Personnage inconnu', 404)
    const model = String(body.model || '').trim().slice(0, 60)
    if (!model) return villeError('Modèle requis')
    const updated = await setPersonnage(db, ch.id, { model })
    return VILLE_JSON({ ok: true, personnage: { id: updated.id, name: updated.name, model: updated.model } })
  }
  return villeError('Route inconnue', 404)
}
