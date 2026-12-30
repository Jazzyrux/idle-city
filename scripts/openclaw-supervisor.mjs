// Supervision du processus gateway OpenClaw : le gateway est un enfant du serveur de la ville.
// S'il s'arrête pour n'importe quelle raison (code 0, SIGTERM, crash, OOM, erreur de spawn),
// le superviseur programme une relance courte avec backoff exponentiel plafonné. Le compteur
// de backoff est remis à zéro dès que la gateway est réellement prête (sonde HTTP), et le
// redémarrage manuel du profil passe par le même chemin sans laisser de processus orphelin.
import { spawn } from 'node:child_process'

export const OPENCLAW_RELANCE_MIN_MS = 1000
export const OPENCLAW_RELANCE_MAX_MS = 30000

function iso(ms) {
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null
}

export function createOpenClawSupervisor(options = {}) {
  const bin = options.bin || 'openclaw'
  const env = options.env || process.env
  const port = options.port ?? 18789
  const spawnImpl = options.spawnImpl || spawn
  const readyImpl = options.readyImpl || (async () => false)
  const syncProfile = options.syncProfile || null
  const onReady = options.onReady || null
  const log = options.log || console.log
  const logError = options.logError || console.error
  const now = options.now || Date.now
  const minDelayMs = Math.max(1, Number(options.minDelayMs) || OPENCLAW_RELANCE_MIN_MS)
  const maxDelayMs = Math.max(minDelayMs, Number(options.maxDelayMs) || OPENCLAW_RELANCE_MAX_MS)
  const probeDelayMs = Math.max(10, Number(options.probeDelayMs) || 1000)
  const startupTimeoutMs = Math.max(probeDelayMs, Number(options.startupTimeoutMs) || 180000)

  let timer = null
  const state = {
    status: 'arrete', proc: null, ready: false, stopping: false, attempt: 0,
    starts: 0, restarts: 0, lastStartAt: null, lastReadyAt: null, downSince: null,
    nextRestartAt: null, lastExit: null,
  }

  function isAlive(child = state.proc) {
    return Boolean(child && child.exitCode === null && child.signalCode === null)
  }

  function attendrePret(child) {
    const startedAt = now()
    void (async () => {
      while (!state.stopping && state.proc === child && isAlive(child)) {
        let pret = false
        try { pret = Boolean(await readyImpl()) } catch { pret = false }
        if (state.stopping || state.proc !== child || !isAlive(child)) return
        if (pret) {
          state.ready = true
          state.status = 'pret'
          state.attempt = 0
          state.nextRestartAt = null
          state.downSince = null
          state.lastReadyAt = now()
          log(`[openclaw] gateway prêt sur 127.0.0.1:${port} (pid ${child.pid ?? '—'})`)
          try { await onReady?.() } catch {}
          return
        }
        if (now() - startedAt >= startupTimeoutMs) {
          logError(`[openclaw] gateway non prêt après ${Math.round(startupTimeoutMs / 1000)} s : processus arrêté pour relance automatique`)
          try { child.kill('SIGTERM') } catch {}
          const killTimer = setTimeout(() => {
            if (state.proc === child && isAlive(child)) { try { child.kill('SIGKILL') } catch {} }
          }, 5000)
          killTimer.unref?.()
          return
        }
        await new Promise(resolve => setTimeout(resolve, probeDelayMs))
      }
    })().catch(() => {})
  }

  function planifierRelance(motif) {
    if (state.stopping || timer) return null
    const delay = Math.min(maxDelayMs, Math.round(minDelayMs * (2 ** Math.min(state.attempt, 10))))
    state.attempt += 1
    state.status = 'relance_attente'
    state.nextRestartAt = now() + delay
    logError(`[openclaw] ${motif} · relance automatique dans ${delay} ms (tentative ${state.attempt})`)
    timer = setTimeout(() => {
      timer = null
      void relancer()
    }, delay)
    return delay
  }

  async function relancer() {
    if (state.stopping || isAlive(state.proc)) return
    state.status = 'demarrage'
    if (syncProfile) {
      try { await syncProfile() } catch (error) {
        logError('[openclaw] profil non resynchronisé avant relance : ' + String(error?.message || error))
      }
    }
    if (state.stopping) return
    spawnGateway('relance automatique')
  }

  function spawnGateway(raison = 'démarrage') {
    if (state.stopping) return null
    if (isAlive(state.proc)) return state.proc
    if (timer) { clearTimeout(timer); timer = null }
    state.status = 'demarrage'
    state.ready = false
    state.nextRestartAt = null
    let child = null
    try {
      child = spawnImpl(bin, ['gateway', 'run', '--port', String(port)], { env, stdio: 'inherit' })
    } catch (error) {
      const at = now()
      state.proc = null
      state.downSince = state.downSince ?? at
      state.lastExit = { at, at_iso: iso(at), code: null, signal: null, motif: 'erreur ' + String(error?.message || error) }
      planifierRelance(`Passerelle OpenClaw introuvable (${error?.message || error})`)
      return null
    }
    state.proc = child
    state.starts += 1
    if (state.starts > 1) state.restarts += 1
    state.lastStartAt = now()
    log(`[openclaw] gateway ${raison} (pid ${child.pid ?? '—'})`)
    let traite = false
    const arret = (motif, detail = {}) => {
      if (state.proc !== child || traite) return
      traite = true
      state.proc = null
      state.ready = false
      const at = now()
      state.downSince = state.downSince ?? at
      state.lastExit = { at, at_iso: iso(at), code: detail.code ?? null, signal: detail.signal ?? null, motif }
      planifierRelance(`Passerelle OpenClaw arrêtée (${motif})`)
    }
    child.once('exit', (code, signal) => {
      if (state.proc !== child) return
      arret(`code ${code ?? '—'}${signal ? ', signal ' + signal : ''}`, { code, signal })
    })
    child.once('error', error => {
      if (state.proc !== child) return
      arret(`erreur ${error?.message || error}`, { code: null, signal: null })
    })
    attendrePret(child)
    return child
  }

  function start() {
    if (state.stopping) state.stopping = false
    if (state.status === 'arrete' && !isAlive(state.proc)) state.attempt = 0
    return spawnGateway('démarrage')
  }

  async function restart(raison = 'redémarrage manuel') {
    if (timer) { clearTimeout(timer); timer = null }
    const old = state.proc
    state.proc = null
    state.ready = false
    state.nextRestartAt = null
    state.attempt = 0
    state.status = 'demarrage'
    if (old && isAlive(old)) {
      const exited = new Promise(resolve => old.once('exit', resolve))
      try { old.kill('SIGTERM') } catch {}
      await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))])
      if (isAlive(old)) {
        try { old.kill('SIGKILL') } catch {}
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 1000))])
      }
    }
    if (syncProfile) {
      try { await syncProfile() } catch (error) {
        logError('[openclaw] profil non resynchronisé avant redémarrage : ' + String(error?.message || error))
      }
    }
    if (state.stopping) return null
    return spawnGateway(raison)
  }

  async function stop() {
    state.stopping = true
    if (timer) { clearTimeout(timer); timer = null }
    state.nextRestartAt = null
    state.ready = false
    state.status = 'arrete'
    const old = state.proc
    state.proc = null
    if (old && isAlive(old)) {
      const exited = new Promise(resolve => old.once('exit', resolve))
      try { old.kill('SIGTERM') } catch {}
      await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 1500))])
      if (isAlive(old)) { try { old.kill('SIGKILL') } catch {} }
    }
  }

  function verifier() {
    if (state.stopping || state.status === 'arrete' || state.status === 'demarrage') return
    if (isAlive(state.proc) || timer) return
    state.downSince = state.downSince ?? now()
    planifierRelance('processus OpenClaw absent')
  }

  function isReady() { return state.ready && isAlive(state.proc) }
  function isAliveNow() { return isAlive(state.proc) }

  async function waitReady(timeoutMs = 5000) {
    const deadline = now() + Math.max(0, Number(timeoutMs) || 0)
    while (now() < deadline) {
      if (isReady()) return true
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    return isReady()
  }

  function etat() {
    const alive = isAlive(state.proc)
    return {
      supervise: true,
      statut: state.status,
      actif: alive,
      pret: state.ready && alive,
      redemarrages: state.restarts,
      demarrages: state.starts,
      tentative: state.attempt,
      delai_max_ms: maxDelayMs,
      derniere_pret_at: state.lastReadyAt,
      derniere_pret_iso: iso(state.lastReadyAt),
      arret_depuis: state.downSince,
      arret_depuis_iso: iso(state.downSince),
      prochaine_relance_at: state.nextRestartAt,
      prochaine_relance_iso: iso(state.nextRestartAt),
      dernier_arret: state.lastExit,
      pid: alive ? (state.proc.pid ?? null) : null,
    }
  }

  return {
    start, restart, stop, verifier, isReady, isAlive: isAliveNow, waitReady, etat,
    pid: () => (isAlive(state.proc) ? state.proc.pid ?? null : null),
  }
}
