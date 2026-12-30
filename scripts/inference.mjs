// Rotation automatique entre fournisseurs compatibles OpenAI pour l'inférence de la ville.
// Chaque appel essaie les fournisseurs dans l'ordre ; un échec passe immédiatement au suivant.
// Les quotas épuisés (429, 402) mettent le fournisseur en repos, puis il redevient éligible.
// Les bascules et retours sont écrits dans le journal des décisions autonomes existant.
// Deux bassins séparés, classés par rôle/agent (jamais par taille de prompt) :
// - direction : une seule clé payante DeepSeek officielle, aucune rotation, aucun repli gratuit ;
// - micro-workers : rotation des fournisseurs gratuits, cooldown 60 s, attente si aucun gratuit.

import { readFileSync } from 'node:fs'

export const PROVIDERS_CONFIG_URL = new URL('../deploiement/providers.json', import.meta.url)
export const DEFAULT_COOLDOWN_SECONDS = 60
export const DEFAULT_TIMEOUT_MS = 45000
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_TOKENS = 1600

export function loadInferenceConfig(url = PROVIDERS_CONFIG_URL) {
  try { return JSON.parse(readFileSync(url, 'utf8')) } catch { return null }
}

function infNorm(s) {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

// Classement par rôle/agent uniquement, à partir de deploiement/providers.json.
// Sans configuration de bassins, tout reste sur la rotation gratuite (ancien comportement).
export function bassinPourAgent(agent = {}, config = null) {
  const bassins = config && typeof config === 'object' ? config.bassins : null
  if (!bassins) return 'micro'
  const direction = bassins.direction || {}
  const micro = bassins.micro || {}
  const kind = infNorm(agent?.kind)
  const kindsMicro = (Array.isArray(micro.kinds) ? micro.kinds : ['robot', 'sous-agent']).map(infNorm)
  if (kind && kindsMicro.includes(kind)) return 'micro'
  const id = String(agent?.id || '').trim().toLowerCase()
  const agentsDir = (Array.isArray(direction.agents) ? direction.agents : []).map(a => String(a).trim().toLowerCase())
  if (id && agentsDir.includes(id)) return 'direction'
  if (direction.inclure_chefs !== false && agent?.chef === true) return 'direction'
  const role = infNorm(agent?.role)
  if (!role) return 'micro'
  for (const brut of (Array.isArray(direction.roles) ? direction.roles : [])) {
    const motif = infNorm(brut)
    if (!motif) continue
    if (motif.length <= 3) {
      const re = new RegExp('(^|[^a-z0-9])' + motif.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)')
      if (re.test(role)) return 'direction'
    } else if (role.includes(motif)) return 'direction'
  }
  return 'micro'
}

const infNombre = v => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null }

// Coût réel du bassin direction en $ à partir de l'usage renvoyé par DeepSeek.
// Entrée non cache : prix entrée ; entrée cache : prix cache hit ; sortie : prix sortie.
export function coutDirectionUsd(usage, prix = {}) {
  const p = { entree: Number(prix?.entree ?? 0.15), sortie: Number(prix?.sortie ?? 0.60), cache_hit: Number(prix?.cache_hit ?? 0.003) }
  const entree = infNombre(usage?.prompt_tokens) ?? infNombre(usage?.input_tokens)
  const sortie = infNombre(usage?.completion_tokens) ?? infNombre(usage?.output_tokens)
  if (entree == null && sortie == null) return null
  const cache = infNombre(usage?.prompt_cache_hit_tokens) ?? infNombre(usage?.prompt_tokens_details?.cached_tokens) ?? 0
  const missBrut = infNombre(usage?.prompt_cache_miss_tokens)
  const entreeMiss = missBrut != null ? missBrut : Math.max(0, (entree ?? 0) - cache)
  const tokensEntree = entree ?? (entreeMiss + cache)
  const tokensSortie = sortie ?? 0
  return {
    tokens_entree: Math.round(tokensEntree), tokens_sortie: Math.round(tokensSortie), tokens_cache: Math.round(cache),
    cout_usd: (entreeMiss * p.entree + cache * p.cache_hit + tokensSortie * p.sortie) / 1e6,
  }
}

const INF_BASSINS_SQL = `CREATE TABLE IF NOT EXISTS ville_inference_bassins (
  bassin TEXT PRIMARY KEY, appels INTEGER NOT NULL DEFAULT 0, appels_ok INTEGER NOT NULL DEFAULT 0,
  echecs INTEGER NOT NULL DEFAULT 0, attentes INTEGER NOT NULL DEFAULT 0, tokens_entree INTEGER,
  tokens_sortie INTEGER, tokens_cache INTEGER, cout_usd REAL NOT NULL DEFAULT 0, dernier_at INTEGER, maj INTEGER)`
const infTablesPretes = new WeakSet()
function infBassinsTable(db) {
  if (!db || typeof db.prepare !== 'function') return false
  try {
    if (!infTablesPretes.has(db)) { db.prepare(INF_BASSINS_SQL).run(); infTablesPretes.add(db) }
    return true
  } catch { return false }
}
function infEnregistrer(db, bassin, { at = Date.now(), ok = null, attente = false, cout = null } = {}) {
  if (!infBassinsTable(db)) return
  try {
    if (bassin === 'micro') {
      if (attente) {
        db.prepare(`INSERT INTO ville_inference_bassins(bassin,attentes,dernier_at,maj) VALUES('micro',1,?,?)
          ON CONFLICT(bassin) DO UPDATE SET attentes=attentes+1, dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(at, at).run()
      } else {
        const okN = ok ? 1 : 0, koN = ok ? 0 : 1
        db.prepare(`INSERT INTO ville_inference_bassins(bassin,appels,appels_ok,echecs,dernier_at,maj) VALUES('micro',1,?,?,?,?)
          ON CONFLICT(bassin) DO UPDATE SET appels=appels+1, appels_ok=appels_ok+excluded.appels_ok, echecs=echecs+excluded.echecs, dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(okN, koN, at, at).run()
      }
      return
    }
    if (ok && cout) {
      db.prepare(`INSERT INTO ville_inference_bassins(bassin,appels,appels_ok,echecs,tokens_entree,tokens_sortie,tokens_cache,cout_usd,dernier_at,maj)
        VALUES('direction',1,1,0,?,?,?,?,?,?)
        ON CONFLICT(bassin) DO UPDATE SET appels=appels+1, appels_ok=appels_ok+1,
          tokens_entree=COALESCE(tokens_entree,0)+excluded.tokens_entree, tokens_sortie=COALESCE(tokens_sortie,0)+excluded.tokens_sortie,
          tokens_cache=COALESCE(tokens_cache,0)+excluded.tokens_cache, cout_usd=cout_usd+excluded.cout_usd,
          dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(cout.tokens_entree, cout.tokens_sortie, cout.tokens_cache, cout.cout_usd, at, at).run()
    } else {
      const okN = ok ? 1 : 0, koN = ok ? 0 : 1
      db.prepare(`INSERT INTO ville_inference_bassins(bassin,appels,appels_ok,echecs,dernier_at,maj) VALUES('direction',1,?,?,?,?)
        ON CONFLICT(bassin) DO UPDATE SET appels=appels+1, appels_ok=appels_ok+excluded.appels_ok, echecs=echecs+excluded.echecs, dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(okN, koN, at, at).run()
    }
  } catch {}
}
function infLireBassins(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function') return out
  try { for (const r of (db.prepare('SELECT * FROM ville_inference_bassins').all()?.results || [])) out[r.bassin] = r } catch {}
  return out
}

export function parseProviders(raw) {
  let data = raw
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return []
    try { data = JSON.parse(text) } catch { return [] }
  }
  if (!Array.isArray(data)) return []
  const out = []
  const seen = new Set()
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const name = String(item.name || '').trim()
    const baseUrl = String(item.baseUrl || '').trim().replace(/\/+$/, '')
    const model = String(item.model || '').trim()
    if (!name || !baseUrl || !model || seen.has(name)) continue
    try {
      const url = new URL(baseUrl)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    } catch { continue }
    const cooldown = Number(item.cooldownSeconds)
    seen.add(name)
    out.push({
      name, baseUrl, model,
      apiKey: item.apiKey == null ? '' : String(item.apiKey),
      cooldownSeconds: Number.isFinite(cooldown) && cooldown > 0 ? cooldown : DEFAULT_COOLDOWN_SECONDS,
    })
  }
  return out
}

export function providersFromEnv(env = globalThis.process?.env || {}) {
  return parseProviders(env?.IDLE_INFERENCE_PROVIDERS)
}

function completionsUrl(baseUrl) {
  return /\/chat\/completions$/i.test(baseUrl) ? baseUrl : baseUrl + '/chat/completions'
}

function errorDetailFromBody(raw, json) {
  if (json && typeof json === 'object') {
    const e = json.error
    if (typeof e === 'string' && e.trim()) return e.trim()
    if (e && typeof e === 'object' && typeof e.message === 'string' && e.message.trim()) return e.message.trim()
    if (typeof json.message === 'string' && json.message.trim()) return json.message.trim()
  }
  const text = String(raw || '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 180) : ''
}

function parseDurationMs(text) {
  let total = 0
  let matched = false
  const rest = text.replace(/(\d+(?:\.\d+)?)\s*(ms|s|m|h)/gi, (_, num, unit) => {
    matched = true
    total += Number(num) * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[unit.toLowerCase()])
    return ''
  })
  return matched && !rest.trim() && Number.isFinite(total) ? Math.round(total) : null
}

function parseResetValue(raw, nowMs) {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (!text) return null
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text)
    if (!Number.isFinite(n)) return null
    if (n > 1e12) return Math.max(0, Math.round(n - nowMs))
    if (n > 1e9) return Math.max(0, Math.round(n * 1000 - nowMs))
    return Math.max(0, Math.round(n * 1000))
  }
  const duration = parseDurationMs(text)
  if (duration !== null) return duration
  const date = Date.parse(text)
  if (Number.isFinite(date)) return Math.max(0, Math.round(date - nowMs))
  return null
}

function retryDelayMs(response, json, nowMs) {
  const header = name => {
    try { return response?.headers?.get?.(name) ?? null } catch { return null }
  }
  for (const name of ['retry-after', 'x-ratelimit-reset', 'ratelimit-reset', 'x-rate-limit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens']) {
    const ms = parseResetValue(header(name), nowMs)
    if (ms !== null && ms > 0) return ms
  }
  for (const value of [json?.retry_after, json?.retryAfter, json?.reset_at, json?.resets_at, json?.error?.retry_after, json?.error?.retryAfter, json?.error?.resets_at]) {
    const ms = parseResetValue(value, nowMs)
    if (ms !== null && ms > 0) return ms
  }
  return null
}

function readContent(data) {
  const choice = data?.choices?.[0]
  const message = choice?.message
  let content = message?.content
  if (Array.isArray(content)) content = content.map(part => typeof part === 'string' ? part : (part?.text ?? part?.content ?? '')).filter(Boolean).join('\n')
  if ((content == null || content === '') && typeof choice?.text === 'string') content = choice.text
  if ((content == null || content === '') && typeof data?.output_text === 'string') content = data.output_text
  // Un tour d'outil peut n'avoir aucun texte : seuls les appels de fonctions comptent.
  const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls.filter(t => t && (t.function?.name || t.name)) : []
  if (Array.isArray(content)) content = content.map(part => typeof part === 'string' ? part : (part?.text ?? part?.content ?? '')).filter(Boolean).join('\n')
  if (typeof content === 'string' && content.trim()) return content
  return toolCalls.length ? '[tool_calls]' : ''
}

async function writeDecisionJournal(db, { at, action, de, vers, raison }) {
  if (!db || typeof db.prepare !== 'function') return
  try {
    const iso = new Date(at).toISOString()
    const ancien = de || 'aucun'
    const titre = action === 'retour_fournisseur' ? 'Retour de fournisseur' : 'Bascule de fournisseur'
    const motif = `${titre} le ${iso} : ${ancien} → ${vers} — ${raison}.`.slice(0, 800)
    const declencheur = JSON.stringify({ de: de || null, vers, raison })
    const avant = JSON.stringify({ fournisseur: de || null })
    const apres = JSON.stringify({ fournisseur: vers })
    const effet = JSON.stringify({ de: de || null, vers, raison })
    db.prepare(`INSERT INTO ville_autonomie_decisions
      (cycle,at,acteur,acteur_nom,categorie,bureau,action,cible,cible_label,motif,declencheur,avant,apres,effet,statut,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(null, at, 'systeme', 'Inférence', 'evolution', null, action, vers, `${ancien} → ${vers}`, motif, declencheur, avant, apres, effet, 'appliquee', at)
      .run()
  } catch {}
}

export function createProviderGateway({ providers, db = null, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS, config = null, env = globalThis.process?.env || {} } = {}) {
  const list = parseProviders(providers)
  const dirBrut = config?.bassins?.direction?.fournisseur
  let dir = null
  if (dirBrut && typeof dirBrut === 'object') {
    const baseUrl = String(dirBrut.baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '')
    const model = String(dirBrut.model || 'deepseek-flash').trim()
    try {
      const u = new URL(baseUrl)
      if ((u.protocol === 'http:' || u.protocol === 'https:') && model) {
        dir = {
          name: String(dirBrut.nom || 'deepseek').trim() || 'deepseek',
          libelle: String(dirBrut.libelle || 'DeepSeek officiel'),
          baseUrl, model,
          cleEnv: String(dirBrut.cle_env || 'DEEPSEEK_API_KEY').trim() || 'DEEPSEEK_API_KEY',
          prix: dirBrut.prix_usd_par_million_tokens || {},
        }
      }
    } catch { dir = null }
  }
  if (!list.length && !dir) return null
  infBassinsTable(db)
  const state = list.map(p => ({ ...p, coolUntil: 0, down: false, lastReason: null }))
  const providerUrl = new Map(state.map(p => [p.name, completionsUrl(p.baseUrl)]))
  let active = null

  async function callProvider(p, { messages, options }) {
    const startedAt = now()
    const headers = { 'content-type': 'application/json' }
    if (p.apiKey) headers.authorization = 'Bearer ' + p.apiKey
    const body = { model: p.model, messages, max_tokens: Math.max(256, Number(options?.maxTokens ?? globalThis.process?.env?.IDLE_GATEWAY_MAX_TOKENS) || DEFAULT_MAX_TOKENS) }
    if (typeof options?.session === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(options.session)) body.user = options.session
    if (Array.isArray(options?.tools) && options.tools.length) { body.tools = options.tools; if (options.tool_choice) body.tool_choice = options.tool_choice }
    let response
    try {
      response = await fetchImpl(providerUrl.get(p.name), {
        method: 'POST', redirect: 'error', headers,
        signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)),
        body: JSON.stringify(body),
      })
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      return { ok: false, quota: false, short: timedOut ? 'délai dépassé' : 'erreur réseau' }
    }
    if (!response || !response.ok) {
      const status = Number(response?.status) || 0
      let raw = ''
      try { raw = await response.text() } catch {}
      let json = null
      try { json = raw ? JSON.parse(raw) : null } catch {}
      const detail = errorDetailFromBody(raw, json)
      if (status === 429 || status === 402) {
        const short = status === 429 ? 'HTTP 429 (quota épuisé)' : 'HTTP 402 (crédit épuisé)'
        const hinted = retryDelayMs(response, json, startedAt)
        const cooldownMs = hinted && hinted > 0 ? Math.min(hinted, MAX_COOLDOWN_MS) : Math.round(p.cooldownSeconds * 1000)
        return { ok: false, quota: true, short, cooldownMs, detail }
      }
      const short = status === 401 ? 'HTTP 401 (clé refusée)' : status === 403 ? 'HTTP 403 (clé refusée)'
        : status >= 500 ? `HTTP ${status} (erreur serveur)` : `HTTP ${status || '?'}`
      return { ok: false, quota: false, short, detail }
    }
    let raw = ''
    let data = null
    try {
      raw = await response.text()
      data = JSON.parse(raw)
    } catch {
      return { ok: false, quota: false, short: 'réponse illisible' }
    }
    if (!readContent(data)) return { ok: false, quota: false, short: 'réponse illisible' }
    return { ok: true, data }
  }

  async function appelerDirection(messages, options = {}) {
    if (!dir) return Response.json({ error: { message: 'Bassin direction non configuré.', type: 'direction_indisponible' } }, { status: 503 })
    const cle = String(env?.[dir.cleEnv] || '').trim()
    if (!cle) {
      return Response.json({ error: { message: `Bassin direction indisponible : clé payante absente (${dir.cleEnv}). Aucun repli sur les fournisseurs gratuits.`, type: 'direction_indisponible' } }, { status: 503 })
    }
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + cle }
    const body = { model: dir.model, messages, max_tokens: Math.max(256, Number(options?.maxTokens ?? globalThis.process?.env?.IDLE_GATEWAY_MAX_TOKENS) || DEFAULT_MAX_TOKENS) }
    if (typeof options?.session === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(options.session)) body.user = options.session
    if (Array.isArray(options?.tools) && options.tools.length) { body.tools = options.tools; if (options.tool_choice) body.tool_choice = options.tool_choice }
    let response
    try {
      response = await fetchImpl(completionsUrl(dir.baseUrl), {
        method: 'POST', redirect: 'error', headers,
        signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)),
        body: JSON.stringify(body),
      })
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      infEnregistrer(db, 'direction', { at: now(), ok: false })
      return Response.json({ error: { message: `bassin direction (${dir.model}) : ${timedOut ? 'délai dépassé' : 'erreur réseau'} — aucun repli sur les fournisseurs gratuits`, type: 'direction_error' } }, { status: 502 })
    }
    if (!response || !response.ok) {
      const status = Number(response?.status) || 0
      let raw = ''
      try { raw = await response.text() } catch {}
      let json = null
      try { json = raw ? JSON.parse(raw) : null } catch {}
      const detail = errorDetailFromBody(raw, json)
      const short = status === 401 || status === 403 ? `HTTP ${status} (clé refusée)`
        : status === 402 ? 'HTTP 402 (crédit épuisé)' : status === 429 ? 'HTTP 429 (quota épuisé)'
        : status >= 500 ? `HTTP ${status} (erreur serveur)` : `HTTP ${status || '?'}`
      infEnregistrer(db, 'direction', { at: now(), ok: false })
      return Response.json({ error: { message: `bassin direction (${dir.model}) : ${short}${detail ? ' — ' + detail : ''} — aucun repli sur les fournisseurs gratuits`, type: 'direction_error' } }, { status: 502 })
    }
    let raw = ''
    let data = null
    try { raw = await response.text(); data = JSON.parse(raw) } catch {
      infEnregistrer(db, 'direction', { at: now(), ok: false })
      return Response.json({ error: { message: `bassin direction (${dir.model}) : réponse illisible — aucun repli sur les fournisseurs gratuits`, type: 'direction_error' } }, { status: 502 })
    }
    if (!readContent(data)) {
      infEnregistrer(db, 'direction', { at: now(), ok: false })
      return Response.json({ error: { message: `bassin direction (${dir.model}) : réponse vide — aucun repli sur les fournisseurs gratuits`, type: 'direction_error' } }, { status: 502 })
    }
    const cout = coutDirectionUsd(data?.usage, dir.prix)
    infEnregistrer(db, 'direction', { at: now(), ok: true, cout })
    return Response.json({ ...data, model: `${dir.name}/${dir.model}` })
  }

  async function appelerMicro(messages, options = {}) {
    const nowMs = now()
    if (!state.length) {
      infEnregistrer(db, 'micro', { at: nowMs, attente: true })
      return Response.json({ error: { message: 'tous les fournisseurs sont épuisés — bassin micro en attente : aucun fournisseur gratuit configuré (IDLE_INFERENCE_PROVIDERS), aucun repli sur le bassin payant.', type: 'providers_exhausted' } }, { status: 503 })
    }
    const cooling = state.filter(p => p.coolUntil > nowMs)
    const eligible = state.filter(p => p.coolUntil <= nowMs)
    if (!eligible.length) {
      const attente = Math.max(1, Math.ceil((Math.min(...state.map(p => p.coolUntil)) - nowMs) / 1000))
      infEnregistrer(db, 'micro', { at: nowMs, attente: true })
      return Response.json({ error: { message: `tous les fournisseurs sont épuisés — en repos encore ${attente} s (${cooling.map(p => `${p.name} : ${p.lastReason || 'en repos'}`).join(', ')}) · bassin micro en attente, aucun repli sur le bassin payant`, type: 'providers_exhausted' } }, { status: 503 })
    }
    const failures = []
    for (const p of eligible) {
      const result = await callProvider(p, { messages, options })
      infEnregistrer(db, 'micro', { at: now(), ok: result.ok })
      if (result.ok) {
        const wasDown = p.down
        const previous = active
        active = p.name
        p.coolUntil = 0
        p.down = false
        if (wasDown) {
          const de = previous && previous !== p.name ? previous : (previous || p.name)
          const raison = `${p.name} de nouveau disponible${p.lastReason ? ` (après ${p.lastReason})` : ''}`
          p.lastReason = null
          await writeDecisionJournal(db, { at: now(), action: 'retour_fournisseur', de, vers: p.name, raison })
        } else if (previous && previous !== p.name) {
          const first = failures[0]
          const raison = first ? `${first.short}${first.cooldownMs ? `, repos ${Math.round(first.cooldownMs / 1000)} s` : ''}` : 'fournisseur actif changé'
          await writeDecisionJournal(db, { at: now(), action: 'bascule_fournisseur', de: previous, vers: p.name, raison })
        } else if (!previous && failures.length) {
          const first = failures[0]
          await writeDecisionJournal(db, { at: now(), action: 'bascule_fournisseur', de: first.name, vers: p.name, raison: `${first.short}${first.cooldownMs ? `, repos ${Math.round(first.cooldownMs / 1000)} s` : ''}` })
        }
        const data = result.data && typeof result.data === 'object' ? result.data : {}
        return Response.json({ ...data, model: `${p.name}/${p.model}` })
      }
      p.down = true
      p.lastReason = result.short
      if (result.quota) p.coolUntil = now() + (result.cooldownMs || Math.round(p.cooldownSeconds * 1000))
      failures.push({ name: p.name, short: result.short, cooldownMs: result.quota ? (result.cooldownMs || Math.round(p.cooldownSeconds * 1000)) : 0 })
    }
    const pieces = []
    for (const f of failures) pieces.push(`${f.name} : ${f.short}${f.cooldownMs ? `, repos ${Math.round(f.cooldownMs / 1000)} s` : ''}`)
    for (const p of cooling) pieces.push(`${p.name} : en repos (${p.lastReason || 'quota'})`)
    return Response.json({ error: { message: `tous les fournisseurs sont épuisés — ${pieces.join(' ; ') || 'aucun fournisseur disponible'} · bassin micro en attente, aucun repli sur le bassin payant`, type: 'providers_exhausted' } }, { status: 503 })
  }

  async function infosAgent(id) {
    if (!id || !db || typeof db.prepare !== 'function') return null
    try {
      const row = await db.prepare('SELECT data FROM ville_personnages WHERE id=?').bind(id).first()
      if (!row?.data) return null
      const d = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
      return { role: d?.role || '', chef: d?.chef === true, kind: d?.kind || '' }
    } catch { return null }
  }

  async function gateway(profile, messages, options = {}) {
    const id = typeof options?.agent === 'string' ? options.agent.trim() : ''
    const infos = id ? await infosAgent(id) : null
    const bassin = bassinPourAgent({ id, ...(infos || {}) }, config)
    if (bassin === 'direction') return appelerDirection(messages, options)
    return appelerMicro(messages, options)
  }

  gateway.status = () => {
    const nowMs = now()
    const couts = infLireBassins(db)
    return {
      active,
      providers: state.map(p => ({ name: p.name, model: p.model, cooling: p.coolUntil > nowMs, cooldownUntil: p.coolUntil || null, lastReason: p.lastReason || null })),
      allCooling: state.length > 0 && state.every(p => p.coolUntil > nowMs),
      bassins: {
        direction: {
          disponible: Boolean(dir && String(env?.[dir.cleEnv] || '').trim()), fournisseur: dir?.name || null, modele: dir?.model || null,
          cle_env: dir?.cleEnv || 'DEEPSEEK_API_KEY', appels: Number(couts.direction?.appels) || 0, cout_usd: Number(couts.direction?.cout_usd) || 0,
        },
        micro: {
          fournisseurs: state.map(p => p.name), en_repos: state.filter(p => p.coolUntil > nowMs).map(p => p.name),
          en_attente: !state.length || state.every(p => p.coolUntil > nowMs),
          appels_gratuits: Number(couts.micro?.appels) || 0, attentes: Number(couts.micro?.attentes) || 0,
        },
      },
    }
  }
  return gateway
}

export function inferenceGatewayFromEnv(env = globalThis.process?.env || {}, options = {}) {
  const providers = providersFromEnv(env)
  if (!providers.length) return null
  const config = options.config !== undefined ? options.config : loadInferenceConfig()
  return createProviderGateway({ ...options, providers, config, env: options.env || env })
}
