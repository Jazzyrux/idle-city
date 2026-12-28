// Boucle unique du cycle autonome Édict, partagée par le serveur local et le VPS.
// Strictement pilotée par EDICT_CYCLE_ON=1 : sans cette variable, aucun minuteur n'est posé.
// Intervalle court et réel (EDICT_CYCLE_MS, 15 s par défaut), journalisé à chaque tour.
// Après un cycle qui a livré du travail neuf, le suivant part au plus tôt (15 s), jamais en rafale.
export function startEdictCycleLoop({ request, log = console.log, logError = console.error, initialDelayMs = 8000, enabled = process.env.EDICT_CYCLE_ON === '1' } = {}) {
  if (!enabled) {
    log('[cycle] désactivé : EDICT_CYCLE_ON=1 requis, aucune passe planifiée')
    return () => {}
  }
  const cycleMs = Math.max(15000, Number(process.env.EDICT_CYCLE_MS) || 15000)
  let cycling = false, timer = null
  async function tick() {
    if (cycling) return
    cycling = true
    let nextMs = cycleMs, out = null, error = null
    const started = Date.now()
    try {
      const r = await request('/api/ville/edict/cycle', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}' })
      out = await r.json().catch(() => null)
      if (!r.ok || !out || out.ok === false) error = new Error(out?.error || ('statut HTTP ' + r.status))
      else if (out.nothing === false && (out.livraisons?.length || 0) > 0) nextMs = Math.min(cycleMs, 15000)
    } catch (e) { error = e } finally {
      cycling = false
      const at = new Date().toISOString()
      if (error) logError(`[cycle ${at}] erreur après ${Date.now() - started} ms : ${String(error?.message || error)} · prochain dans ${Math.round(nextMs / 1000)} s`)
      else log(`[cycle ${at}] tâche n°${out.tache ?? '—'} · ${out.nothing ? 'rien de neuf côté sources' : 'mesures sources'} · ${out.livraisons?.length || 0} mesure(s) · ${out.travaux?.length || 0} livraison(s) de bureau · ${out.travail?.agents || 0} agent(s) · ${out.autonome?.decisions ?? '—'} décision(s) · ${Date.now() - started} ms · prochain dans ${Math.round(nextMs / 1000)} s`)
      clearTimeout(timer)
      timer = setTimeout(tick, nextMs)
    }
  }
  timer = setTimeout(tick, Math.min(initialDelayMs, cycleMs))
  return () => clearTimeout(timer)
}
