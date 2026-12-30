// Sonde réelle du gateway OpenClaw : /readyz, /v1/models et état des canaux lus par le CLI
// `openclaw channels status --json` sur le gateway en cours d'exécution. Résultat mis en cache
// quelques secondes ; aucune valeur n'est supposée sans réponse du processus réel.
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

function normaliserTelegram(parsed) {
  const ch = parsed?.channels?.telegram
  const acc = parsed?.channelAccounts?.telegram?.[0] || null
  const src = ch || acc
  if (!src) return null
  return {
    enabled: src.enabled !== false,
    configured: src.configured !== false,
    running: src.running === true,
    connected: src.connected === true,
    lifecycle: src.lifecycle || null,
    mode: src.mode || null,
    tokenSource: src.tokenSource || null,
    tokenStatus: src.tokenStatus || null,
    accountId: src.accountId || 'default',
    lastStartAt: src.lastStartAt ?? null,
    lastInboundAt: src.lastInboundAt ?? null,
    lastOutboundAt: src.lastOutboundAt ?? null,
    lastConnectedAt: src.lastConnectedAt ?? null,
    lastError: src.lastError ? String(src.lastError).slice(0, 300) : null,
    reconnectAttempts: src.reconnectAttempts ?? null,
  }
}

export function createOpenClawProbe(options = {}) {
  const env = options.env || process.env || {}
  const bin = options.bin || env.OPENCLAW_BIN || 'openclaw'
  const url = options.url || env.IDLE_OPENCLAW_URL || 'http://127.0.0.1:18789'
  const token = options.token || env.OPENCLAW_GATEWAY_TOKEN || ''
  const cacheMs = Number(options.cacheMs ?? 5000)
  const timeoutMs = Number(options.timeoutMs ?? 8000)
  const configPath = options.configPath || env.OPENCLAW_CONFIG_PATH || null
  const fetchImpl = options.fetchImpl || globalThis.fetch
  let cache = null
  let cacheAt = 0
  let versionCache

  async function lireVersion() {
    if (versionCache !== undefined) return versionCache
    try {
      const { stdout } = await execFileP(bin, ['--version'], {
        env: envCli(), timeout: Math.min(timeoutMs, 5000), maxBuffer: 1024 * 1024,
      })
      const ligne = String(stdout).split('\n').map(l => l.trim()).filter(Boolean)[0] || ''
      versionCache = ligne || null
    } catch { versionCache = null }
    return versionCache
  }

  function envCli() {
    const out = {
      PATH: env.PATH || process.env.PATH,
      HOME: env.HOME || env.OPENCLAW_STATE_DIR,
      OPENCLAW_STATE_DIR: env.OPENCLAW_STATE_DIR,
      OPENCLAW_NO_AUTO_UPDATE: '1',
      DO_NOT_TRACK: '1',
    }
    for (const k of ['OPENCLAW_CONFIG_PATH', 'OPENCLAW_STATE_DIR', 'HOME', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_API_ROOT']) {
      if (env[k] !== undefined && out[k] === undefined) out[k] = env[k]
    }
    if (token) out.OPENCLAW_GATEWAY_TOKEN = token
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]
    return out
  }

  return async function probe(opts = {}) {
    const now = Date.now()
    if (!opts.force && cache && now - cacheAt < cacheMs) {
      return { ...cache, cache: true, age_ms: now - cacheAt }
    }
    const started = Date.now()
    const out = {
      ok: false, disponible: true, source: 'openclaw-gateway', at: now, duree_ms: 0,
      gateway_url: url || null, config_path: configPath, version: null,
      readyz: null, models: null, channels: null, telegram: null, errors: [],
    }
    try {
      out.version = await lireVersion()
      if (url) {
        try {
          const r = await fetchImpl(new URL('/readyz', url), { signal: AbortSignal.timeout(timeoutMs) })
          const body = await r.json().catch(() => null)
          out.readyz = { http: r.status, ...(body && typeof body === 'object' ? body : {}) }
        } catch (e) { out.errors.push('readyz: ' + String(e?.message || e).slice(0, 160)) }
        if (token) {
          try {
            const r = await fetchImpl(new URL('/v1/models', url), {
              headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(timeoutMs),
            })
            const body = await r.json().catch(() => null)
            out.models = {
              http: r.status, ok: Boolean(r.ok && body?.object === 'list'),
              ids: Array.isArray(body?.data) ? body.data.map(m => String(m?.id || '')).filter(Boolean).slice(0, 200) : [],
            }
          } catch (e) { out.errors.push('models: ' + String(e?.message || e).slice(0, 160)) }
        }
      }
      try {
        const { stdout } = await execFileP(bin, ['channels', 'status', '--json'], {
          env: envCli(), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024,
        })
        const parsed = parseJsonSortie(stdout)
        out.channels = {
          gatewayReachable: Boolean(parsed.gatewayReachable !== false && !parsed.error),
          error: parsed.error ? String(parsed.error).slice(0, 300) : null,
          order: Array.isArray(parsed.channelOrder) ? parsed.channelOrder : Object.keys(parsed.channels || {}),
          statusIssues: Array.isArray(parsed.statusIssues) ? parsed.statusIssues.slice(0, 20) : [],
          configured: Object.keys(parsed.channels || {}),
        }
        out.telegram = normaliserTelegram(parsed)
      } catch (e) {
        const detail = String(e?.stderr || e?.message || e).trim().slice(0, 300)
        out.errors.push('channels: ' + detail)
        out.channels = { gatewayReachable: false, error: detail, order: [], statusIssues: [], configured: [] }
      }
      out.ok = Boolean(out.readyz && out.readyz.ready === true)
      if (!out.telegram) out.telegram = null
    } catch (e) {
      out.errors.push(String(e?.message || e).slice(0, 200))
    }
    out.duree_ms = Date.now() - started
    cache = out
    cacheAt = Date.now()
    return out
  }
}
