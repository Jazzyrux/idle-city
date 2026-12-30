// Idle City · état réel du moteur OpenClaw : la sonde du gateway (scripts/openclaw-probe.mjs)
// est la seule source d'un état « vérifié en direct ». Sans sonde, l'écran le dit clairement.

// Canaux par plugins OpenClaw déclarés dans le profil (scripts/openclaw-profile.mjs).
// Un canal n'est « branché » et « vérifié » que si la sortie réelle du gateway le donne
// connecté et prêt ; absent de la sortie = déclaré mais non branché, non vérifié.
const VILLE_OC_PLUGINS_CANAUX = [
  { code: 'discord', label: 'Discord', env: ['DISCORD_BOT_TOKEN'] },
  { code: 'slack', label: 'Slack', env: ['SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN'] },
  { code: 'signal', label: 'Signal', env: ['SIGNAL_ACCOUNT', 'SIGNAL_HTTP_URL'] },
  { code: 'matrix', label: 'Matrix', env: ['MATRIX_HOMESERVER', 'MATRIX_ACCESS_TOKEN'] },
  { code: 'line', label: 'LINE', env: ['LINE_CHANNEL_ACCESS_TOKEN', 'LINE_CHANNEL_SECRET'] },
  { code: 'acp', label: 'ACP', env: ['OPENCLAW_ACP_BACKEND'] },
]

async function villeOpenClawAppliquerPluginsReel(db, reel) {
  const now = Date.now()
  const live = reel?.pluginChannels && typeof reel.pluginChannels === 'object' ? reel.pluginChannels : {}
  const configures = Array.isArray(reel?.channels?.configured) ? reel.channels.configured : []
  const out = {}
  for (const def of VILLE_OC_PLUGINS_CANAUX) {
    let etat = 'debranche', detail = '', dernierAt = null
    if (def.code === 'acp') {
      detail = `ACP déclaré dans le profil OpenClaw (dispatch commandes) ; aucun backend ACP probé par le gateway (variable ${def.env.join(', ')} pour un backend) — non branché, non vérifié en direct.`
    } else {
      const p = live[def.code] && typeof live[def.code] === 'object' ? live[def.code] : null
      if (!p) {
        detail = `${def.label} déclaré dans le profil OpenClaw (plugin ${def.code}) mais absent de la sortie du gateway sondé (plugin non chargé ou variables ${def.env.join(', ')} absentes ; canaux configurés : ${configures.join(', ') || 'aucun'}) — non branché, non vérifié en direct.`
      } else if (p.enabled && p.configured && p.connected && p.lifecycle === 'ready') {
        etat = 'branche'
        const activity = Math.max(Number(p.lastInboundAt) || 0, Number(p.lastOutboundAt) || 0)
        detail = `${def.label} reçu par le gateway OpenClaw${reel.version ? ' ' + reel.version : ''} (${p.mode || '—'}, compte ${p.accountId || 'default'}, jeton ${p.tokenSource || '—'})`
          + (activity ? ` · dernier message ${new Date(activity).toISOString()}` : ' · aucun message encore') + '.'
        if (activity) dernierAt = activity
      } else if (!p.enabled || !p.configured) {
        etat = 'debranche'
        detail = `${def.label} présent dans le gateway mais ${!p.enabled ? 'désactivé' : 'non configuré'} (actif ${p.enabled ? 'oui' : 'non'}, configuré ${p.configured ? 'oui' : 'non'}, cycle ${p.lifecycle || '—'}${p.lastError ? ', erreur ' + p.lastError : ''}) — non branché.`
      } else if (p.lastError || !p.connected) {
        etat = 'erreur'
        detail = `${def.label} déclaré dans le gateway mais non connecté (cycle ${p.lifecycle || '—'}, connecté ${p.connected ? 'oui' : 'non'}${p.lastError ? ', erreur ' + p.lastError : ''}).`
      } else {
        detail = `${def.label} présent dans le gateway mais non prêt (cycle ${p.lifecycle || '—'}) — non branché.`
      }
    }
    await sql(db, 'UPDATE ville_openclaw_canaux SET etat=?,detail=?,dernier_at=COALESCE(?,dernier_at),maj=? WHERE code=?',
      etat, detail.slice(0, 700), dernierAt, now, def.code).run()
    out[def.code] = { etat, detail }
  }
  return out
}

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
  await villeOpenClawAppliquerPluginsReel(db, reel)
  return { etat, detail }
}
