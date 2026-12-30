// Boucle unique du cycle autonome Édict, partagée par le serveur local et le VPS.
// Strictement pilotée par EDICT_CYCLE_ON=1 : sans cette variable, aucun minuteur n'est posé.
// Intervalle court et réel (EDICT_CYCLE_MS, 15 s par défaut), journalisé à chaque tour.
// Après un cycle qui a livré du travail neuf, le suivant part au plus tôt (15 s), jamais en rafale.
// Si le serveur signale un arrêt automatique après des passes sans effet, le minuteur passe en veille
// longue (AUTONOMIE_VEILLE_MS) : il continue de sonder le serveur et reprend seul dès qu'un travail réel réapparaît.
// Quand tous les fournisseurs d'inférence sont épuisés, le cycle attend au moins 30 s avant de réessayer.
export const INFERENCE_EXHAUSTED_RETRY_MS = 30000
export const AUTONOMIE_VEILLE_MS = 300000

export function cycleNextDelayMs(out, error, cycleMs) {
  const text = [out?.error, out?.message, out?.rapport, error?.message].filter(Boolean).join(' ')
  const exhausted = out?.fournisseursEpuises === true || /tous les fournisseurs sont épuisés/i.test(text) || out?.etat_modele?.aucun_disponible === true
  let nextMs = cycleMs
  // Le serveur règle la fréquence sur le budget de jetons mesuré et sur le prochain essai
  // daté des fournisseurs (Retry-After long) : on respecte ce délai, plafonné à 24 h.
  const serverNext = Number(out?.prochain_dans_ms ?? out?.intervalle_ms)
  if (Number.isFinite(serverNext) && serverNext > 0) nextMs = Math.max(nextMs, Math.min(24 * 60 * 60 * 1000, serverNext))
  if (exhausted) nextMs = Math.max(nextMs, INFERENCE_EXHAUSTED_RETRY_MS)
  else if (out && error === null && out.nothing === false && (out.livraisons?.length || 0) > 0 && !(Number.isFinite(serverNext) && serverNext > 0)) nextMs = Math.min(cycleMs, 15000)
  return { nextMs, exhausted }
}

export function startEdictCycleLoop({ request, log = console.log, logError = console.error, initialDelayMs = 8000, veilleMs = AUTONOMIE_VEILLE_MS, gatewayReady = null, gatewayRetryMs = 5000, onGatewayState = null, enabled = process.env.EDICT_CYCLE_ON === '1' } = {}) {
  if (!enabled) {
    log('[cycle] désactivé : EDICT_CYCLE_ON=1 requis, aucune passe planifiée')
    return () => {}
  }
  const cycleMs = Math.max(15000, Number(process.env.EDICT_CYCLE_MS) || 15000)
  const veille = Math.max(1, Number(veilleMs) || AUTONOMIE_VEILLE_MS)
  const retryGatewayMs = Math.max(10, Number(gatewayRetryMs) || 5000)
  let cycling = false, timer = null, stopped = false, pausedSince = null
  async function tick() {
    if (cycling || stopped) return
    // Gateway OpenClaw indisponible : aucun nouveau cycle n'est lancé et aucun échec daté
    // n'est empilé. Un seul état daté est journalisé, puis la boucle sonde la gateway et
    // reprend seule dès qu'elle est prête (le superviseur la relance de son côté).
    if (gatewayReady) {
      let pret = false
      try { pret = Boolean(await gatewayReady()) } catch { pret = false }
      if (stopped) return
      if (!pret) {
        const at = Date.now()
        if (pausedSince == null) {
          pausedSince = at
          const iso = new Date(at).toISOString()
          log(`[cycle ${iso}] passerelle OpenClaw indisponible — cycle en pause, aucun échec daté en boucle ; reprise automatique dès qu'elle revient (vérification toutes les ${Math.max(1, Math.round(retryGatewayMs / 1000))} s)`)
          try { onGatewayState?.({ enPause: true, depuis: at, motif: 'Passerelle OpenClaw indisponible' }) } catch {}
        }
        clearTimeout(timer)
        if (!stopped) timer = setTimeout(tick, retryGatewayMs)
        return
      }
      if (pausedSince != null) {
        const at = Date.now(), depuis = pausedSince
        pausedSince = null
        const iso = new Date(at).toISOString()
        log(`[cycle ${iso}] passerelle OpenClaw de nouveau prête (pause depuis ${new Date(depuis).toISOString()}) — reprise automatique du cycle`)
        try { onGatewayState?.({ enPause: false, depuis, repriseAt: at }) } catch {}
      }
    }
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
      const { nextMs: nextBase, exhausted } = cycleNextDelayMs(out, error, cycleMs)
      const nextMs = arret && !error ? veille : nextBase
      const conso = out?.consommation || {}
      const jetonsTxt = Number.isFinite(Number(conso.jetons_fenetre ?? conso.jetons_utilises))
        ? ` · jetons ${conso.jetons_fenetre ?? conso.jetons_utilises}/${conso.budget_jetons ?? '—'} (${Math.round((Number(conso.ratio) || 0) * 100)} %)`
        : ''
      const essaiTxt = out?.prochain_essai_at ? ` · prochain essai à ${out.prochain_essai_at}` : ''
      if (error) logError(`[cycle ${at}] erreur après ${Date.now() - started} ms : ${String(error?.message || error)}${jetonsTxt}${essaiTxt}${exhausted ? ' · fournisseurs épuisés, repos avant nouvel essai' : ''} · prochain dans ${Math.round(nextMs / 1000)} s`)
      else {
        const c = out.compteurs || {}
        log(`[cycle ${at}] tâche n°${out.tache ?? '—'} · ${out.inchange ? 'ville inchangée, aucun appel' : (out.quotaSerre ? 'quota serré, appel unique' : (out.sansEffet ? 'passe sans effet' : (out.nothing ? 'rien de neuf côté sources' : 'travail réel')))} · ${out.livraisons?.length || 0} mesure(s) · ${out.travaux?.length || 0} livraison(s) de bureau · ${out.travail?.agents || 0} agent(s) · ${out.autonome?.decisions ?? '—'} décision(s) · passes utiles ${c.passesUtiles ?? '—'} / sans effet ${c.passesSansEffet ?? '—'} · ${Date.now() - started} ms${jetonsTxt}${arret ? ` · boucle arrêtée automatiquement (${arret.motif ? String(arret.motif).slice(0, 180) : 'passes sans effet'}) · veille ${Math.round(nextMs / 1000)} s, reprise automatique si un travail réel réapparaît` : ` · prochain dans ${Math.round(nextMs / 1000)} s${essaiTxt}`}${exhausted ? ' · fournisseurs épuisés, repos avant nouvel essai' : ''}`)
      }
      clearTimeout(timer)
      if (!stopped) timer = setTimeout(tick, nextMs)
    }
  }
  timer = setTimeout(tick, Math.min(initialDelayMs, cycleMs))
  return () => { stopped = true; clearTimeout(timer) }
}
