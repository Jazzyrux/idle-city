// Idle City · état réel du moteur OpenClaw : la sonde du gateway (scripts/openclaw-probe.mjs)
// est la seule source d'un état « vérifié en direct ». Sans sonde, l'écran le dit clairement.

async function villeOpenClawReel(env = null) {
  const sonde = env?.OPENCLAW_REEL
  if (typeof sonde !== 'function') {
    return {
      ok: false, disponible: false, source: 'absent', at: Date.now(),
      raison: 'Sonde du gateway OpenClaw absente : état non vérifié (branchement seulement dans le serveur de production).',
    }
  }
  try {
    const r = await sonde()
    if (!r || typeof r !== 'object') return { ok: false, disponible: false, source: 'openclaw-gateway', at: Date.now(), raison: 'Réponse de sonde vide.' }
    return { ...r, disponible: r.disponible !== false }
  } catch (e) {
    return { ok: false, disponible: false, source: 'openclaw-gateway', at: Date.now(), raison: 'Sonde en erreur : ' + String(e?.message || e).slice(0, 160) }
  }
}

// Applique l'état réellement sondé du canal Telegram du gateway OpenClaw à la ligne
// ville_openclaw_canaux : « branché » seulement si le gateway est prêt et Telegram connecté.
async function villeOpenClawAppliquerReel(db, reel) {
  if (!reel || reel.disponible === false || !reel.at) return null
  const now = Date.now()
  const tg = reel.telegram || null
  const erreurs = (reel.errors || []).filter(Boolean)
  const diagnostic = erreurs.slice(0, 2).join(' · ')
  const config = reel.channels?.config_path || reel.config_cli || reel.config_path || '—'
  const configures = Array.isArray(reel.channels?.configured) ? reel.channels.configured : []
  let etat, detail, dernierAt = null, dernierAgent = null
  if (!reel.ok) {
    etat = 'erreur'
    const motif = diagnostic || (Array.isArray(reel.readyz?.failing) && reel.readyz.failing.join(', ')) || (reel.sonde?.note || 'gateway non prêt')
    const corps = reel.readyz ? ` /readyz HTTP ${reel.readyz.http ?? '—'} (${reel.readyz.body_kind || 'corps inconnu'})` : ''
    detail = `Gateway OpenClaw réelle non prête : ${motif}.${corps} · sonde ${reel.sonde?.type || 'aucune'} · config ${config}.`
  } else if (!tg) {
    etat = 'debranche'
    detail = `Gateway OpenClaw réelle prête, mais aucun canal Telegram dans le gateway (canaux configurés : ${configures.join(', ') || 'aucun'} ; TELEGRAM_BOT_TOKEN et TELEGRAM_CHAT_ID requis) · config ${config}${diagnostic ? ' · ' + diagnostic : ''}.`
  } else if (tg.enabled && tg.configured && tg.connected && tg.lifecycle === 'ready') {
    etat = 'branche'
    const activity = Math.max(Number(tg.lastInboundAt) || 0, Number(tg.lastOutboundAt) || 0)
    detail = `Telegram reçu par le gateway OpenClaw${reel.version ? ' ' + reel.version : ''} (${tg.mode || 'polling'}, compte ${tg.accountId || 'default'}, jeton ${tg.tokenSource || '—'})`
      + (activity ? ` · dernier message ${new Date(activity).toISOString()}` : ' · aucun message encore') + '.'
    if (activity) { dernierAt = activity; dernierAgent = 'taizi' }
  } else {
    etat = 'erreur'
    detail = `Gateway OpenClaw prête mais Telegram non connecté (cycle ${tg.lifecycle || '—'}, connecté ${tg.connected ? 'oui' : 'non'}, jeton ${tg.tokenSource || '—'}${tg.lastError ? ', erreur ' + tg.lastError : ''}${tg.configured === false ? ', canal non configuré (jeton ou allowlist)' : ''}${diagnostic ? ' · ' + diagnostic : ''}).`
  }
  await sql(db, "UPDATE ville_openclaw_canaux SET etat=?,detail=?,dernier_at=COALESCE(?,dernier_at),dernier_agent=COALESCE(?,dernier_agent),maj=? WHERE code='telegram'",
    etat, detail.slice(0, 600), dernierAt, dernierAgent, now).run()
  return { etat, detail }
}
