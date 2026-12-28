// Boucle unique du cycle autonome Édict, partagée par le serveur local et le VPS.
// Strictement pilotée par EDICT_CYCLE_ON=1 : sans cette variable, aucun minuteur n'est posé.
// Intervalle court et réel (EDICT_CYCLE_MS, 15 s par défaut), journalisé à chaque tour.
// Après un cycle qui a livré du travail neuf, le suivant part au plus tôt (15 s), jamais en rafale.
// Si le serveur décide l'arrêt automatique après des passes sans effet, plus aucune passe n'est planifiée.
// Quand tous les fournisseurs d'inférence sont épuisés, le cycle attend au moins 30 s avant de réessayer.
export const INFERENCE_EXHAUSTED_RETRY_MS = 30000

export function cycleNextDelayMs(out, error, cycleMs) {
  const text = [out?.error, out?.message, out?.rapport, error?.message].filter(Boolean).join(' ')
  const exhausted = out?.fournisseursEpuises === true || /tous les fournisseurs sont épuisés/i.test(text)
  let nextMs = cycleMs
  if (exhausted) nextMs = Math.max(nextMs, INFERENCE_EXHAUSTED_RETRY_MS)
  else if (out && error === null && out.nothing === false && (out.livraisons?.length || 0) > 0) nextMs = Math.min(cycleMs, 15000)
  return { nextMs, exhausted }
}

export function startEdictCycleLoop({ request, log = console.log, logError = console.error, initialDelayMs = 8000, enabled = process.env.EDICT_CYCLE_ON === '1' } = {}) {
  if (!enabled) {
    log('[cycle] désactivé : EDICT_CYCLE_ON=1 requis, aucune passe planifiée')
    return () => {}
  }
  const cycleMs = Math.max(15000, Number(process.env.EDICT_CYCLE_MS) || 15000)
  let cycling = false, timer = null, stopped = false
  async function tick() {
    if (cycling || stopped) return
    cycling = true
    let out = null, error = null
    const started = Date.now()
    try {
      const r = await request('/api/ville/edict/cycle', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}' })
      out = await r.json().catch(() => null)
      if (!r.ok || !out || out.ok === false) error = new Error(out?.error || ('statut HTTP ' + r.status))
    } catch (e) { error = e } finally {
      cycling = false
      const at = new Date().toISOString()
      const arret = out?.arret && out.arret.active !== false ? out.arret : null
      if (arret) stopped = true
      const { nextMs, exhausted } = cycleNextDelayMs(out, error, cycleMs)
      if (error) logError(`[cycle ${at}] erreur après ${Date.now() - started} ms : ${String(error?.message || error)}${exhausted ? ' · fournisseurs épuisés, repos avant nouvel essai' : ''} · prochain dans ${Math.round(nextMs / 1000)} s`)
      else {
        const c = out.compteurs || {}
        log(`[cycle ${at}] tâche n°${out.tache ?? '—'} · ${out.sansEffet ? 'passe sans effet' : (out.nothing ? 'rien de neuf côté sources' : 'travail réel')} · ${out.livraisons?.length || 0} mesure(s) · ${out.travaux?.length || 0} livraison(s) de bureau · ${out.travail?.agents || 0} agent(s) · ${out.autonome?.decisions ?? '—'} décision(s) · passes utiles ${c.passesUtiles ?? '—'} / sans effet ${c.passesSansEffet ?? '—'} · ${Date.now() - started} ms${stopped ? ' · boucle arrêtée automatiquement, aucune nouvelle passe planifiée' : ` · prochain dans ${Math.round(nextMs / 1000)} s`}${exhausted ? ' · fournisseurs épuisés, repos avant nouvel essai' : ''}`)
      }
      clearTimeout(timer)
      if (!stopped) timer = setTimeout(tick, nextMs)
    }
  }
  timer = setTimeout(tick, Math.min(initialDelayMs, cycleMs))
  return () => { stopped = true; clearTimeout(timer) }
}
