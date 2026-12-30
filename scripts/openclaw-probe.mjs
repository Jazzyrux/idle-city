// Sonde réelle du gateway OpenClaw (version 2026.12.24 et suivantes) :
// - /readyz (et repli réel /ready, /startupz, /healthz, /health si la réponse est vide ou inutilisable) ;
// - /v1/models avec le jeton du gateway ;
// - `openclaw channels status --json` avec le même état (OPENCLAW_CONFIG_PATH, OPENCLAW_STATE_DIR,
//   OPENCLAW_GATEWAY_TOKEN) que le gateway lancé ;
// - repli `openclaw health --json` quand les canaux ne répondent pas.
// Aucune valeur n'est supposée sans réponse réelle ; une réponse vide est signalée comme vide.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)

function parseJsonSortie(text) {
  const raw = String(text || '')
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw Error('sortie JSON absente')
  return JSON.parse(raw.slice(start, end + 1))
}

function detailErreur(e) {
  const stderr = String(e?.stderr || '').trim()
  const msg = String(e?.message || e || '').trim()
  const brut = stderr || msg
  return brut.replace(/\s+/g, ' ').slice(0, 400)
}

function normaliserTelegram(parsed, env = null) {
  const ch = parsed?.channels?.telegram
  const acc = parsed?.channelAccounts?.telegram?.[0] || parsed?.channelAccounts?.telegram?.default || null
  const src = ch || acc
  if (!src || typeof src !== 'object') return null
  const bot = src.bot || src.probe?.bot || null
  // Le snapshot du gateway omet parfois allowFrom : on complète avec le chat autorisé
  // de l'environnement (celui qui a servi à écrire l'allowlist du profil).
  const chatEnv = String(env?.TELEGRAM_CHAT_ID || env?.TELEGRAM_CHAT || '').trim()
  return {
    enabled: src.enabled !== false,
    configured: src.configured !== false,
    running: src.running === true,
    connected: src.connected === true,
    lifecycle: src.lifecycle || null,
    mode: src.mode || null,
    tokenSource: src.tokenSource || null,
    tokenStatus: src.tokenStatus || null,
    dmPolicy: src.dmPolicy || null,
    allowFrom: Array.isArray(src.allowFrom) && src.allowFrom.length ? src.allowFrom.map(String).slice(0, 20) : (chatEnv ? [chatEnv] : null),
    allowFromSource: Array.isArray(src.allowFrom) && src.allowFrom.length ? 'gateway' : (chatEnv ? 'env' : null),
    username: bot?.username ? String(bot.username) : null,
    accountId: src.accountId || 'default',
    lastStartAt: src.lastStartAt ?? null,
    lastInboundAt: src.lastInboundAt ?? null,
    lastOutboundAt: src.lastOutboundAt ?? null,
    lastConnectedAt: src.lastConnectedAt ?? null,
    lastError: src.lastError ? String(src.lastError).slice(0, 300) : null,
    reconnectAttempts: src.reconnectAttempts ?? null,
  }
}

// Canal plugin (Discord, Slack, Signal, Matrix, LINE…) : mêmes champs réels que Telegram,
// sans valeur inventée. Un canal absent de la sortie du gateway n'est pas normalisé.
function normaliserCanal(src) {
  if (!src || typeof src !== 'object') return null
  const bot = src.bot || src.probe?.bot || null
  // Certains plugins exposent running + healthState « healthy » au lieu de connected/lifecycle.
  // Une preuve de connexion exige running vrai et un état sain ; aucune valeur par défaut inventée.
  const etatSain = src.running === true && /^(healthy|ready)$/i.test(String(src.healthState || src.lifecycle || ''))
  return {
    enabled: src.enabled !== false,
    configured: src.configured !== false,
    running: src.running === true,
    connected: src.connected === true || etatSain,
    lifecycle: src.lifecycle || (etatSain ? 'ready' : (src.running === true && src.healthState ? String(src.healthState) : null)),
    healthState: src.healthState || null,
    stateReason: src.stateReason || null,
    mode: src.mode || null,
    tokenSource: src.tokenSource || null,
    tokenStatus: src.tokenStatus || null,
    accountId: src.accountId || 'default',
    username: bot?.username ? String(bot.username) : (src.username ? String(src.username) : null),
    lastStartAt: src.lastStartAt ?? null,
    lastInboundAt: src.lastInboundAt ?? null,
    lastOutboundAt: src.lastOutboundAt ?? null,
    lastConnectedAt: src.lastConnectedAt ?? null,
    lastError: src.lastError ? String(src.lastError).slice(0, 300) : null,
    reconnectAttempts: src.reconnectAttempts ?? null,
  }
}

function estCorpsJson(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

export function createOpenClawProbe(options = {}) {
  const env = options.env || process.env || {}
  const bin = options.bin || env.OPENCLAW_BIN || 'openclaw'
  const url = options.url || env.IDLE_OPENCLAW_URL || 'http://127.0.0.1:18789'
  const token = options.token || env.OPENCLAW_GATEWAY_TOKEN || ''
  const cacheMs = Number(options.cacheMs ?? 5000)
  const httpTimeoutMs = Number(options.timeoutMs ?? options.httpTimeoutMs ?? 8000)
  const cliTimeoutMs = Number(options.cliTimeoutMs ?? options.timeoutMs ?? 25000)
  const versionTimeoutMs = Number(options.versionTimeoutMs ?? 15000)
  const configPath = options.configPath || env.OPENCLAW_CONFIG_PATH || null
  const fetchImpl = options.fetchImpl || globalThis.fetch
  let cache = null
  let cacheAt = 0
  let versionCache

  function envCli() {
    const out = {
      PATH: env.PATH || (typeof process !== 'undefined' ? process.env.PATH : undefined),
      HOME: env.HOME || env.OPENCLAW_STATE_DIR,
      OPENCLAW_STATE_DIR: env.OPENCLAW_STATE_DIR,
      OPENCLAW_HOME: env.OPENCLAW_HOME,
      OPENCLAW_CONFIG_PATH: env.OPENCLAW_CONFIG_PATH || configPath,
      OPENCLAW_NO_AUTO_UPDATE: '1',
      DO_NOT_TRACK: '1',
    }
    for (const k of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_CHAT', 'TELEGRAM_API_ROOT', 'ATLAS_INFERENCE_KEY',
      'DISCORD_BOT_TOKEN', 'SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN', 'SIGNAL_ACCOUNT', 'SIGNAL_HTTP_URL',
      'MATRIX_HOMESERVER', 'MATRIX_ACCESS_TOKEN', 'LINE_CHANNEL_ACCESS_TOKEN', 'LINE_CHANNEL_SECRET', 'OPENCLAW_ACP_BACKEND']) {
      if (env[k] !== undefined) out[k] = env[k]
    }
    if (token) out.OPENCLAW_GATEWAY_TOKEN = token
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]
    return out
  }

  async function lireVersion() {
    if (versionCache !== undefined) return versionCache
    try {
      const { stdout } = await execFileP(bin, ['--version'], {
        env: envCli(), timeout: versionTimeoutMs, maxBuffer: 1024 * 1024,
      })
      const lignes = String(stdout).split('\n').map(l => l.trim()).filter(Boolean)
      const ligne = lignes.find(l => /OpenClaw/i.test(l)) || lignes[0] || ''
      versionCache = { version: ligne || null, erreur: ligne ? null : 'sortie --version vide' }
    } catch (e) {
      versionCache = { version: null, erreur: detailErreur(e) || 'échec --version' }
    }
    return versionCache
  }

  async function fetchProbe(path, headers = {}) {
    try {
      const r = await fetchImpl(new URL(path, url), { headers, signal: AbortSignal.timeout(httpTimeoutMs) })
      const raw = String(await r.text().catch(() => ''))
      let json = null
      try { json = raw.trim() ? JSON.parse(raw) : null } catch {}
      return { path, http: r.status, ok: Boolean(r.ok && r.status >= 200 && r.status < 400), raw, json, erreur: null }
    } catch (e) {
      return { path, http: null, ok: false, raw: '', json: null, erreur: detailErreur(e) }
    }
  }

  async function execCli(args, timeoutMs) {
    try {
      const { stdout, stderr } = await execFileP(bin, args, {
        env: envCli(), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024,
      })
      return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || ''), erreur: null }
    } catch (e) {
      return { ok: false, stdout: String(e?.stdout || ''), stderr: String(e?.stderr || ''), erreur: detailErreur(e), code: e?.code ?? null, signal: e?.signal ?? null, tue: Boolean(e?.killed) }
    }
  }

  return async function probe(opts = {}) {
    const now = Date.now()
    if (!opts.force && cache && now - cacheAt < cacheMs) {
      return { ...cache, cache: true, age_ms: now - cacheAt }
    }
    const started = Date.now()
    const out = {
      ok: false, disponible: true, source: 'openclaw-gateway', at: now, duree_ms: 0,
      gateway_url: url || null, config_path: configPath, config_cli: null, version: null, version_erreur: null,
      readyz: null, sonde: null, liveness: null, models: null,
      channels: null, telegram: null, pluginChannels: {}, health: null, errors: [],
    }
    const ajouterErreur = msg => { const t = String(msg || '').trim(); if (t && !out.errors.includes(t)) out.errors.push(t.slice(0, 400)) }

    // Les sondes et le CLI tournent en parallèle : la sonde complète reste rapide même sous charge.
    const [versionRes, readyzRes, readyRes, startupRes, healthzRes, healthRes, modelsRes, cliRes] = await Promise.all([
      lireVersion(),
      url ? fetchProbe('/readyz') : Promise.resolve(null),
      url ? fetchProbe('/ready') : Promise.resolve(null),
      url ? fetchProbe('/startupz') : Promise.resolve(null),
      url ? fetchProbe('/healthz') : Promise.resolve(null),
      url ? fetchProbe('/health') : Promise.resolve(null),
      url && token ? fetchProbe('/v1/models', { authorization: 'Bearer ' + token }) : Promise.resolve(null),
      execCli(['channels', 'status', '--json'], cliTimeoutMs),
    ])

    out.version = versionRes.version
    out.version_erreur = versionRes.erreur

    // /readyz : on garde le corps brut, même vide, pour le montrer tel quel.
    if (readyzRes) {
      const kind = readyzRes.json ? 'json' : (readyzRes.raw.trim() ? 'texte' : 'vide')
      out.readyz = {
        http: readyzRes.http, ok: readyzRes.ok, path: '/readyz', body_kind: kind,
        raw: readyzRes.raw.slice(0, 600),
        ...(estCorpsJson(readyzRes.json) ? readyzRes.json : {}),
        ...(readyzRes.erreur ? { erreur: readyzRes.erreur } : {}),
      }
      if (readyzRes.erreur) ajouterErreur('readyz: ' + readyzRes.erreur)
      else if (kind === 'vide') ajouterErreur(`readyz: réponse vide (HTTP ${readyzRes.http})`)
    }
    if (modelsRes) {
      const j = estCorpsJson(modelsRes.json) ? modelsRes.json : null
      out.models = {
        path: '/v1/models', http: modelsRes.http, ok: Boolean(modelsRes.ok && j?.object === 'list'),
        ids: Array.isArray(j?.data) ? j.data.map(m => String(m?.id || '')).filter(Boolean).slice(0, 200) : [],
        ...(modelsRes.erreur ? { erreur: modelsRes.erreur } : {}),
      }
      if (modelsRes.erreur) ajouterErreur('models: ' + modelsRes.erreur)
      else if (!out.models.ok) ajouterErreur(`models: HTTP ${modelsRes.http} sans liste de modèles`)
    } else if (url && !token) ajouterErreur('models: jeton gateway absent de la sonde')

    // Choix de la vraie sonde de disponibilité de cette version.
    const readyzJson = estCorpsJson(readyzRes?.json) ? readyzRes.json : null
    const readyJson = estCorpsJson(readyRes?.json) ? readyRes.json : null
    const startupJson = estCorpsJson(startupRes?.json) ? startupRes.json : null
    const liveJson = estCorpsJson(healthzRes?.json) ? healthzRes.json : (estCorpsJson(healthRes?.json) ? healthRes.json : null)
    const liveEndpoint = estCorpsJson(healthzRes?.json) ? '/healthz' : '/health'
    const liveRaw = estCorpsJson(healthzRes?.json) ? healthzRes : healthRes
    let readyVerdict = null
    let liveOk = false
    let liveSource = null
    if (readyzJson && typeof readyzJson.ready === 'boolean') {
      readyVerdict = readyzJson.ready === true
      out.sonde = { type: 'readyz', endpoint: '/readyz', http: readyzRes.http, ok: readyVerdict, body_kind: 'json', note: null }
    } else if (readyJson && typeof readyJson.ready === 'boolean') {
      readyVerdict = readyJson.ready === true
      out.sonde = { type: 'ready', endpoint: '/ready', http: readyRes.http, ok: readyVerdict, body_kind: 'json', note: '/readyz inutilisable ; sonde /ready de la même famille' }
    } else {
      // Version sans /readyz exploitable (corps vide) : la sonde réelle de cette version est
      // /healthz (live) ou /startupz (startup), complétée par /v1/models et channels status.
      if (startupJson && (startupJson.ok === true || ['started', 'ready', 'live'].includes(String(startupJson.status || '')))) {
        liveOk = true; liveSource = 'startupz'
      }
      if (liveJson && (liveJson.ok === true || ['live', 'started', 'ready'].includes(String(liveJson.status || '')))) {
        liveOk = true; liveSource = liveSource || liveEndpoint.replace('/', '')
      }
      if (liveRaw) out.liveness = { endpoint: liveEndpoint, http: liveRaw.http, ok: Boolean(liveRaw.ok && liveOk), raw: liveRaw.raw.slice(0, 400), ...(estCorpsJson(liveRaw.json) ? liveRaw.json : {}) }
    }
    if (out.version == null) {
      const v = readyzJson?.version || readyJson?.version || startupJson?.version || liveJson?.version || null
      if (v) { out.version = String(v); out.version_erreur = null }
    }

    // CLI channels status --json : même configuration effective que le gateway.
    if (cliRes.ok) {
      try {
        const parsed = parseJsonSortie(cliRes.stdout)
        const channelsMap = estCorpsJson(parsed.channels) ? parsed.channels : {}
        const accountsMap = estCorpsJson(parsed.channelAccounts) ? parsed.channelAccounts : null
        const configured = [...new Set([
          ...(Array.isArray(parsed.configuredChannels) ? parsed.configuredChannels.map(String) : []),
          ...Object.keys(channelsMap),
          ...(accountsMap ? Object.keys(accountsMap) : []),
        ])].filter(Boolean)
        const erreurCli = parsed.error ? String(parsed.error).slice(0, 400) : null
        const echec = parsed.gatewayReachable === false || Boolean(erreurCli) || parsed.configOnly === true
        out.channels = {
          gatewayReachable: !echec,
          gatewayReachable_brut: parsed.gatewayReachable ?? null,
          champ_gatewayReachable_absent: parsed.gatewayReachable === undefined && !erreurCli,
          error: erreurCli,
          configOnly: parsed.configOnly === true,
          gatewayAuthUnavailable: parsed.gatewayAuthUnavailable === true,
          configured,
          order: Array.isArray(parsed.channelOrder) ? parsed.channelOrder.map(String) : configured,
          statusIssues: Array.isArray(parsed.statusIssues) ? parsed.statusIssues.slice(0, 20) : [],
          config_path: parsed.config?.path ? String(parsed.config.path) : null,
          config_mode: parsed.config?.mode ? String(parsed.config.mode) : null,
          ts: parsed.ts ?? null,
        }
        out.config_cli = out.channels.config_path
        out.telegram = normaliserTelegram(parsed, env)
        for (const [code, val] of Object.entries(channelsMap)) {
          if (code === 'telegram') continue
          const liste = accountsMap?.[code]
          const acc = Array.isArray(liste) ? liste[0] : (estCorpsJson(liste) ? (liste.default || Object.values(liste)[0]) : null)
          const canal = normaliserCanal(estCorpsJson(val) ? { ...(acc || {}), ...val } : acc)
          if (canal) out.pluginChannels[code] = canal
        }
        if (erreurCli) ajouterErreur('channels: ' + erreurCli)
        if (parsed.configOnly === true && !erreurCli) ajouterErreur('channels: statut config-only, gateway non joignable')
        if (out.channels.config_path && configPath && out.channels.config_path !== configPath) {
          ajouterErreur(`config: le CLI lit ${out.channels.config_path} au lieu de ${configPath}`)
        }
      } catch (e) {
        out.channels = { gatewayReachable: false, error: 'sortie CLI illisible: ' + detailErreur(e), configured: [], order: [], statusIssues: [] }
        ajouterErreur('channels: sortie CLI illisible (' + detailErreur(e) + ')')
      }
    } else {
      const motif = cliRes.tue ? `délai dépassé (${cliTimeoutMs} ms)` : (cliRes.erreur || 'échec du CLI')
      out.channels = { gatewayReachable: false, error: motif, configured: [], order: [], statusIssues: [] }
      ajouterErreur('channels: ' + motif)
      // Repli réel de cette version : openclaw health --json.
      const h = await execCli(['health', '--json'], cliTimeoutMs)
      if (h.ok) {
        try {
          const parsed = parseJsonSortie(h.stdout)
          out.health = {
            ok: parsed.ok !== false,
            channels: estCorpsJson(parsed.channels) ? Object.keys(parsed.channels) : [],
            version: parsed.version || null,
            raw: h.stdout.slice(0, 400),
          }
          if (!out.telegram) out.telegram = normaliserTelegram(parsed, env)
          if (out.version == null && parsed.version) { out.version = String(parsed.version); out.version_erreur = null }
        } catch (e) {
          out.health = { ok: false, error: 'sortie health illisible: ' + detailErreur(e) }
        }
      } else {
        const hmotif = h.tue ? `délai dépassé (${cliTimeoutMs} ms)` : (h.erreur || 'échec health')
        out.health = { ok: false, error: hmotif }
        ajouterErreur('health: ' + hmotif)
      }
    }

    if (out.telegram) {
      const tg = out.telegram
      if (tg.lastError) ajouterErreur('telegram: ' + tg.lastError)
      if (!tg.enabled) ajouterErreur('telegram: canal désactivé dans le profil')
      else if (!tg.configured) ajouterErreur('telegram: canal non configuré (jeton ou allowlist manquant)')
    } else if (out.channels?.gatewayReachable && out.channels.configured?.length && !out.channels.configured.includes('telegram')) {
      ajouterErreur('telegram: absent du gateway (canaux configurés : ' + out.channels.configured.join(', ') + ')')
    }

    // Disponibilité : readyz/ready explicite (JSON), sinon sonde de repli réelle de cette version
    // (live/startup + /v1/models ou channels status joignable). Jamais vrai sur une réponse vide.
    if (readyVerdict === null) {
      const modelsOk = Boolean(out.models?.ok)
      const canauxOk = out.channels?.gatewayReachable === true
      const usable = liveOk && (modelsOk || canauxOk)
      const endpoint = liveSource === 'startupz' ? '/startupz' : liveEndpoint
      const http = liveSource === 'startupz' ? startupRes?.http ?? null : liveRaw?.http ?? null
      out.sonde = {
        type: usable ? (liveSource || 'liveness') : 'aucune', endpoint: usable ? endpoint : null,
        http: usable ? http : out.readyz?.http ?? null, ok: usable, body_kind: 'json',
        note: usable
          ? '/readyz inutilisable sur cette version ; sonde réelle = ' + endpoint + (modelsOk ? ' + /v1/models' : '') + (canauxOk ? ' + channels status' : '')
          : '/readyz inutilisable et aucune sonde de repli valide',
      }
      out.ok = usable
    } else {
      out.ok = readyVerdict === true
    }
    out.duree_ms = Date.now() - started
    cache = out
    cacheAt = Date.now()
    return out
  }
}
