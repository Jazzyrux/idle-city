// Rotation automatique entre fournisseurs compatibles OpenAI pour l'inférence de la ville.
// Chaque appel essaie les fournisseurs dans l'ordre ; un échec passe immédiatement au suivant.
// Les quotas épuisés (429, 402) mettent le fournisseur en repos, puis il redevient éligible.
// Les bascules et retours sont écrits dans le journal des décisions autonomes existant.

export const DEFAULT_COOLDOWN_SECONDS = 60
export const DEFAULT_TIMEOUT_MS = 45000
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_TOKENS = 1600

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

export function createProviderGateway({ providers, db = null, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const list = parseProviders(providers)
  if (!list.length) return null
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

  async function gateway(profile, messages, options = {}) {
    const nowMs = now()
    const cooling = state.filter(p => p.coolUntil > nowMs)
    const eligible = state.filter(p => p.coolUntil <= nowMs)
    if (!eligible.length) {
      const attente = Math.max(1, Math.ceil((Math.min(...state.map(p => p.coolUntil)) - nowMs) / 1000))
      return Response.json({ error: { message: `tous les fournisseurs sont épuisés — en repos encore ${attente} s (${cooling.map(p => `${p.name} : ${p.lastReason || 'en repos'}`).join(', ')})`, type: 'providers_exhausted' } }, { status: 503 })
    }
    const failures = []
    for (const p of eligible) {
      const result = await callProvider(p, { messages, options })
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
    return Response.json({ error: { message: `tous les fournisseurs sont épuisés — ${pieces.join(' ; ') || 'aucun fournisseur disponible'}`, type: 'providers_exhausted' } }, { status: 503 })
  }

  gateway.status = () => {
    const nowMs = now()
    return {
      active,
      providers: state.map(p => ({ name: p.name, model: p.model, cooling: p.coolUntil > nowMs, cooldownUntil: p.coolUntil || null, lastReason: p.lastReason || null })),
      allCooling: state.every(p => p.coolUntil > nowMs),
    }
  }
  return gateway
}

export function inferenceGatewayFromEnv(env = globalThis.process?.env || {}, options = {}) {
  const providers = providersFromEnv(env)
  if (!providers.length) return null
  return createProviderGateway({ providers, ...options })
}
