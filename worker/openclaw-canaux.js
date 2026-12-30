// Idle City · OpenClaw — canaux hors app : API OpenAI-compatible (/v1/chat/completions,
// /v1/models) branchée sur un agent réel avec outils, webhook entrant (/hooks/agent,
// /hooks/wake, /api/ville/openclaw/webhook), clés et jetons dédiés rangés au coffre
// (empreinte seule, aucun secret en clair), et blocages datés (Telegram sans jeton).
// Formats repris du dépôt OpenClaw (docs/gateway/openai-http-api.md, docs/automation/cron-jobs/webhooks.md).

async function villeCanauxEnsure(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_openclaw_api_cles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, prefix TEXT NOT NULL, empreinte TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'active', at INTEGER NOT NULL, dernier_at INTEGER, dernier_agent TEXT,
    nb_appels INTEGER NOT NULL DEFAULT 0)`).run()
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_openclaw_blocages (
    code TEXT PRIMARY KEY, motif TEXT NOT NULL, at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
}

function villeCanauxJson(body, status = 200, extraHeaders = {}) {
  return Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders } })
}
function villeCanauxErreurOpenAi(message, status, type = 'invalid_request_error', code = null) {
  return villeCanauxJson({ error: { message: String(message || 'Erreur'), type, ...(code ? { code } : {}) } }, status)
}
function villeCanauxHex(octets = 24) {
  const b = new Uint8Array(octets)
  crypto.getRandomValues(b)
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}
function villeCanauxEnv(env, nom) {
  return String(env?.[nom] || globalThis.process?.env?.[nom] || '').trim()
}

async function villeOpenClawApiCleCreer(db, data = {}) {
  await villeCanauxEnsure(db)
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const cle = 'idle_' + villeCanauxHex(24)
  const empreinte = await workHash('idle-city-api:' + cle)
  let coffre = null
  try { coffre = await villeCoffreEnregistrer(db, { fournisseur: 'idle-city-api', cle, par: data.par || 'proprietaire', at }) } catch (e) { coffre = { ok: false, error: String(e?.message || e).slice(0, 200) } }
  if (!coffre?.ok) return { ok: false, status: coffre?.status || 500, error: 'Enregistrement au coffre impossible : ' + (coffre?.error || 'erreur inconnue') }
  const prefix = cle.slice(0, 12) + '…' + cle.slice(-4)
  const label = String(data.label || 'Clé API OpenAI-compatible').replace(/\s+/g, ' ').slice(0, 80)
  const ins = await sql(db, 'INSERT INTO ville_openclaw_api_cles(label,prefix,empreinte,statut,at) VALUES(?,?,?,?,?)',
    label, prefix, empreinte, 'active', at).run()
  const row = await sql(db, 'SELECT id,label,prefix,statut,at,nb_appels FROM ville_openclaw_api_cles WHERE id=?', ins.meta.last_row_id).first()
  if (typeof villeOpenClawCanauxHorsAppEtat === 'function') await villeOpenClawCanauxHorsAppEtat(db, {}, at).catch(() => {})
  return {
    ok: true, cle, affichee_une_fois: true, cle_meta: row, coffre: coffre.cle || null,
    endpoint: '/v1/chat/completions', modele_exemple: 'idle-city/taizi',
    message: 'Clé créée et rangée au coffre (empreinte seule). Copiez-la maintenant : elle n’est plus jamais renvoyée.',
  }
}

async function villeOpenClawApiClesVue(db) {
  await villeCanauxEnsure(db)
  const rows = (await sql(db, 'SELECT id,label,prefix,statut,at,dernier_at,dernier_agent,nb_appels FROM ville_openclaw_api_cles ORDER BY id DESC LIMIT 40').all()).results || []
  const vault = await villeCanauxPremier(db, "SELECT id,statut,empreinte,at,maj FROM ville_cles_coffre WHERE fournisseur='idle-city-api' ORDER BY id DESC LIMIT 1")
  const envKey = Boolean(villeCanauxEnv({}, 'IDLE_CITY_API_KEY'))
  const actives = rows.filter(r => r.statut === 'active').length + (envKey ? 1 : 0)
  return {
    ok: true, total: rows.length, actives, configuree: actives > 0 || vault?.statut === 'configure',
    coffre: vault ? { statut: vault.statut, empreinte: vault.empreinte ? String(vault.empreinte).slice(0, 12) + '…' : null, at: vault.at } : null,
    cle_environnement: envKey, endpoint: '/v1/chat/completions', modele_exemple: 'idle-city/taizi', cles: rows, secret_en_clair: false,
  }
}

async function villeOpenClawApiCleVerifier(db, req, env = {}) {
  await villeCanauxEnsure(db)
  const auth = String(req.headers.get('authorization') || '')
  const m = /^Bearer\s+(.+)$/i.exec(auth)
  const cle = m ? m[1].trim() : ''
  if (!cle) return { ok: false, motif: 'Clé API absente : en-tête Authorization: Bearer <clé> requis.' }
  const empreinte = await workHash('idle-city-api:' + cle)
  const envKey = villeCanauxEnv(env, 'IDLE_CITY_API_KEY')
  if (envKey && await workHash('idle-city-api:' + envKey) === empreinte) return { ok: true, cle_id: null, prefix: 'env', source: 'environnement' }
  const row = await sql(db, "SELECT * FROM ville_openclaw_api_cles WHERE empreinte=? AND statut='active' ORDER BY id DESC LIMIT 1", empreinte).first()
  if (row) return { ok: true, cle_id: row.id, prefix: row.prefix, source: 'coffre' }
  const vault = await sql(db, "SELECT id,statut FROM ville_cles_coffre WHERE fournisseur='idle-city-api' AND empreinte=? AND statut='configure' LIMIT 1", empreinte).first()
  if (vault) return { ok: true, cle_id: null, prefix: 'coffre', source: 'coffre' }
  return { ok: false, motif: 'Clé API refusée : empreinte absente du coffre.' }
}

async function villeOpenClawWebhookJetonCreer(db, data = {}) {
  await villeCanauxEnsure(db)
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const jeton = 'hook_' + villeCanauxHex(24)
  let coffre = null
  try { coffre = await villeCoffreEnregistrer(db, { fournisseur: 'webhook', cle: jeton, par: data.par || 'proprietaire', at }) } catch (e) { coffre = { ok: false, error: String(e?.message || e).slice(0, 200) } }
  if (!coffre?.ok) return { ok: false, status: coffre?.status || 500, error: 'Enregistrement du jeton webhook au coffre impossible : ' + (coffre?.error || 'erreur inconnue') }
  if (typeof villeOpenClawCanauxHorsAppEtat === 'function') await villeOpenClawCanauxHorsAppEtat(db, {}, at).catch(() => {})
  return {
    ok: true, jeton, affiche_une_fois: true, coffre: coffre.cle || null,
    endpoints: ['/hooks/agent', '/hooks/wake', '/api/ville/openclaw/webhook'],
    message: 'Jeton webhook créé et rangé au coffre (empreinte seule). Copiez-le maintenant : il n’est plus jamais renvoyé.',
  }
}

async function villeOpenClawWebhookVerifier(db, req, env = {}) {
  await villeCanauxEnsure(db)
  const auth = String(req.headers.get('authorization') || '')
  const m = /^Bearer\s+(.+)$/i.exec(auth)
  const jeton = m ? m[1].trim() : String(req.headers.get('x-openclaw-token') || '').trim()
  if (!jeton) return { ok: false, motif: 'Jeton webhook absent (Authorization: Bearer ou x-openclaw-token).' }
  const envJeton = villeCanauxEnv(env, 'OPENCLAW_HOOKS_TOKEN')
  if (envJeton && await workHash('webhook:' + envJeton) === await workHash('webhook:' + jeton)) return { ok: true, source: 'environnement' }
  const empreinte = await workHash('webhook:' + jeton)
  const row = await sql(db, "SELECT id FROM ville_cles_coffre WHERE fournisseur='webhook' AND empreinte=? AND statut='configure' LIMIT 1", empreinte).first()
  if (row) return { ok: true, source: 'coffre' }
  return { ok: false, motif: 'Jeton webhook refusé : empreinte absente du coffre.' }
}

// État réel des canaux hors app (API et webhook) + blocage daté de Telegram sans jeton.
async function villeCanauxPremier(db, q, ...p) { try { return (await sql(db, q, ...p).first()) || null } catch { return null } }

async function villeOpenClawCanauxHorsAppEtat(db, env = {}, at = Date.now()) {
  await villeCanauxEnsure(db)
  const now = Number.isFinite(at) ? at : Date.now()
  const clesActives = Number((await sql(db, "SELECT COUNT(*) n FROM ville_openclaw_api_cles WHERE statut='active'").first())?.n || 0)
  const derniereCle = await villeCanauxPremier(db, 'SELECT * FROM ville_openclaw_api_cles ORDER BY COALESCE(dernier_at,0) DESC, id DESC LIMIT 1')
  const vaultApi = await villeCanauxPremier(db, "SELECT id,statut FROM ville_cles_coffre WHERE fournisseur='idle-city-api' ORDER BY id DESC LIMIT 1")
  const envApi = Boolean(villeCanauxEnv(env, 'IDLE_CITY_API_KEY'))
  const apiConfiguree = clesActives > 0 || envApi || vaultApi?.statut === 'configure'
  const apiDetail = apiConfiguree
    ? `Clé API au coffre${derniereCle ? ` (préfixe ${derniereCle.prefix})` : envApi ? ' (environnement)' : ''} · ${clesActives + (envApi ? 1 : 0)} clé(s) active(s) · POST /v1/chat/completions${derniereCle?.dernier_at ? ' · dernier appel ' + new Date(derniereCle.dernier_at).toISOString() + ' par ' + (derniereCle.dernier_agent || '—') : ' · aucun appel encore'}`
    : 'Aucune clé API au coffre : créez-en une (POST /api/ville/openclaw/api/cles), puis appelez POST /v1/chat/completions avec Authorization: Bearer <clé>.'
  await sql(db, "UPDATE ville_openclaw_canaux SET etat=?,detail=?,dernier_at=?,dernier_agent=?,maj=? WHERE code='api-openai'",
    apiConfiguree ? 'branche' : 'debranche', apiDetail, derniereCle?.dernier_at ?? null, derniereCle?.dernier_agent || null, now).run()
  const envHook = Boolean(villeCanauxEnv(env, 'OPENCLAW_HOOKS_TOKEN'))
  const vaultHook = await villeCanauxPremier(db, "SELECT id,statut FROM ville_cles_coffre WHERE fournisseur='webhook' ORDER BY id DESC LIMIT 1")
  const hookConfigure = envHook || vaultHook?.statut === 'configure'
  const hookRow = await villeCanauxPremier(db, "SELECT dernier_at,dernier_agent FROM ville_openclaw_canaux WHERE code='webhook'")
  const hookDetail = hookConfigure
    ? `Jeton webhook ${envHook ? 'dans l’environnement' : 'au coffre'} · POST /hooks/agent et /hooks/wake${hookRow?.dernier_at ? ' · dernier appel ' + new Date(hookRow.dernier_at).toISOString() + ' par ' + (hookRow.dernier_agent || '—') : ' · aucun appel encore'}`
    : 'Jeton webhook non configuré : créez-le (POST /api/ville/openclaw/webhook/token).'
  await sql(db, "UPDATE ville_openclaw_canaux SET etat=?,detail=?,maj=? WHERE code='webhook'", hookConfigure ? 'branche' : 'debranche', hookDetail, now).run()
  // Telegram : jeton absent côté Jules → blocage daté, conservé jusqu'à configuration réelle.
  const tgToken = villeCanauxEnv(env, 'TELEGRAM_BOT_TOKEN')
  const blocage = await villeCanauxPremier(db, "SELECT * FROM ville_openclaw_blocages WHERE code='telegram'")
  if (!tgToken) {
    const motif = 'Jeton Telegram absent (TELEGRAM_BOT_TOKEN) : branchement complet prêt (envoi test, réception), bloqué côté Jules.'
    if (!blocage) await sql(db, 'INSERT INTO ville_openclaw_blocages(code,motif,at,maj) VALUES(?,?,?,?)', 'telegram', motif, now, now).run()
    else await sql(db, "UPDATE ville_openclaw_blocages SET motif=?,maj=? WHERE code='telegram'", motif, now).run()
  } else if (blocage) await sql(db, "DELETE FROM ville_openclaw_blocages WHERE code='telegram'").run()
  // Bassin direction payant : clé absente de l'environnement et du coffre → blocage daté visible, aucun repli gratuit.
  const dirCle = villeCanauxEnv(env, 'DEEPSEEK_API_KEY')
  let dirPrete = Boolean(dirCle)
  try { const st = typeof env?.GATEWAY?.status === 'function' ? env.GATEWAY.status() : null; if (st?.bassins?.direction?.disponible) dirPrete = true } catch {}
  if (env?.GATEWAY_CONTROL?.etat) {
    try { const e = await env.GATEWAY_CONTROL.etat(); if (e?.resume?.direction?.disponible) dirPrete = true } catch {}
  }
  const blocDir = await villeCanauxPremier(db, "SELECT * FROM ville_openclaw_blocages WHERE code='direction'")
  if (!dirPrete) {
    const motifDir = 'Clé payante DeepSeek absente (DEEPSEEK_API_KEY) : le bassin direction est indisponible, aucun repli sur les fournisseurs gratuits. Ajoutez la clé depuis Paramètres → Fournisseurs et clés.'
    if (!blocDir) await sql(db, 'INSERT INTO ville_openclaw_blocages(code,motif,at,maj) VALUES(?,?,?,?)', 'direction', motifDir, now, now).run()
    else await sql(db, "UPDATE ville_openclaw_blocages SET motif=?,maj=? WHERE code='direction'", motifDir, now).run()
  } else if (blocDir) await sql(db, "DELETE FROM ville_openclaw_blocages WHERE code='direction'").run()
  return { api: { configuree: apiConfiguree, cles_actives: clesActives, detail: apiDetail }, webhook: { configure: hookConfigure, detail: hookDetail } }
}

async function villeOpenClawBlocagesVue(db, env = {}) {
  await villeCanauxEnsure(db)
  if (typeof villeOpenClawCanauxHorsAppEtat === 'function') await villeOpenClawCanauxHorsAppEtat(db, env)
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_blocages ORDER BY at').all()).results || []
  return rows.map(r => ({ ...r, date: new Date(r.at).toISOString() }))
}

// Configuration des bassins d'inférence (même source que la passerelle : deploiement/providers.json).
function villeInferenceBassinsConfig() {
  try { return JSON.parse(files['/data/ville/bassins.json']) } catch { return null }
}

// Vue réelle des deux bassins : disponibilité, coût payant en $ (direction), appels gratuits (micro).
async function villeInferenceBassinsVue(db, env = {}, at = Date.now()) {
  const cfg = villeInferenceBassinsConfig()
  const dirCfg = cfg?.bassins?.direction || {}
  const microCfg = cfg?.bassins?.micro || {}
  let rows = []
  try { rows = (await sql(db, 'SELECT * FROM ville_inference_bassins').all()).results || [] } catch { rows = [] }
  const parBassin = new Map(rows.map(r => [r.bassin, r]))
  const d = parBassin.get('direction') || {}
  const m = parBassin.get('micro') || {}
  const cleEnv = String(dirCfg.fournisseur?.cle_env || 'DEEPSEEK_API_KEY')
  let rt = null
  try { if (typeof env?.GATEWAY_CONTROL?.etat === 'function') rt = await env.GATEWAY_CONTROL.etat() } catch {}
  let stGateway = null
  try { stGateway = typeof env?.GATEWAY?.status === 'function' ? env.GATEWAY.status() : null } catch {}
  const rtDir = rt?.resume?.direction || stGateway?.bassins?.direction || null
  const rtMicro = rt?.resume?.micro || stGateway?.bassins?.micro || null
  let cleGateway = Boolean(stGateway?.bassins?.direction?.disponible)
  let clePresente = Boolean(villeCanauxEnv(env, cleEnv)) || cleGateway || Boolean(rtDir?.disponible)
  const rotation = Array.isArray(rtMicro?.fournisseurs) && rtMicro.fournisseurs.length ? rtMicro.fournisseurs : (Array.isArray(microCfg.fournisseurs_gratuits) ? microCfg.fournisseurs_gratuits : [])
  const dispoRuntime = rt?.disponibilite || stGateway?.disponibilite || null
  const consoRuntime = rt?.consommation || stGateway?.consommation || null
  // Consommation mesurée (table réelle) si le runtime ne la fournit pas.
  let conso = consoRuntime && typeof consoRuntime === 'object' ? { ...consoRuntime } : null
  if (!conso) {
    try {
      const cfgConso = { fenetre_heures: 24, budget_jetons: 60000, seuil_serre: 0.8, ...(cfg?.consommation || {}) }
      const fenetreMs = Math.max(1, Number(cfgConso.fenetre_heures) || 24) * 3600000
      const depuis = at - fenetreMs
      const rows = (await sql(db, 'SELECT at,tokens_total,ok FROM ville_inference_consommation WHERE at>=? AND at<=?', depuis, at).all().results) || []
      const jetons = rows.reduce((n, r) => n + (Number(r.tokens_total) || 0), 0)
      const appels = rows.filter(r => Number(r.ok) !== 0).length
      const budget = Math.max(0, Number(cfgConso.budget_jetons) || 0)
      conso = { source: 'mesure', fenetre_heures: Number(cfgConso.fenetre_heures) || 24, jetons_utilises: jetons, jetons_fenetre: jetons, budget_jetons: budget, ratio: budget > 0 ? jetons / budget : 0, appels, seuil_serre: Number(cfgConso.seuil_serre) || 0.8 }
    } catch { conso = { source: 'mesure', jetons_utilises: 0, jetons_fenetre: 0, budget_jetons: 60000, ratio: 0, appels: 0, seuil_serre: 0.8 } }
  }
  const compteVue = (c, fournisseur, bassin) => ({
    fournisseur: c.fournisseur || c.nom || fournisseur || null, compte: c.compte || 'principal', bassin: c.bassin || bassin || null,
    http: c.http ?? null, ok: c.ok ?? null, erreur: c.erreur || c.lastReason || '', at: c.at ?? null,
    cooling: c.cooling === true, prochain_essai_at: c.prochain_essai_at ?? c.prochain_essai_iso ?? c.retry_until ?? null,
    prochain_essai_iso: c.prochain_essai_iso || (Number(c.prochain_essai_at) > 0 ? new Date(Number(c.prochain_essai_at)).toISOString() : null),
  })
  const codesParFournisseur = new Map()
  const ajouterCode = (fournisseur, c, bassin) => {
    if (!fournisseur) return
    if (!codesParFournisseur.has(fournisseur)) codesParFournisseur.set(fournisseur, [])
    const d2 = compteVue(c, fournisseur, bassin)
    if (!codesParFournisseur.get(fournisseur).some(x => x.compte === d2.compte)) codesParFournisseur.get(fournisseur).push(d2)
  }
  for (const c of (rtDir?.codes || rtDir?.comptes || [])) ajouterCode(rtDir?.fournisseur || rtDir?.slug || dirCfg.fournisseur?.nom || 'direction', c, 'direction')
  for (const c of (rtMicro?.codes || rtMicro?.comptes || [])) ajouterCode(c.fournisseur || c.nom || c.name, c, 'micro')
  if (dispoRuntime?.codes) {
    for (const g of dispoRuntime.codes) {
      for (const c of (g.codes || [])) ajouterCode(g.fournisseur || g.nom, c, c.bassin || null)
    }
  }
  const codesInference = [...codesParFournisseur.entries()].map(([fournisseur, codes]) => ({
    fournisseur, codes: codes.map(c => ({
      compte: c.compte, http: c.http, ok: c.ok, erreur: c.erreur || '', at: c.at,
      prochain_essai_at: c.prochain_essai_at, prochain_essai_iso: c.prochain_essai_iso,
      code: c.http != null ? `HTTP ${c.http}` : (c.erreur || 'non mesuré'),
    })),
  }))
  const prochains = []
  if (dispoRuntime?.prochain_essai_at) prochains.push(Number(dispoRuntime.prochain_essai_at))
  for (const g of codesInference) for (const c of g.codes) if (Number(c.prochain_essai_at) > 0) prochains.push(Number(c.prochain_essai_at))
  const prochainGlobal = prochains.filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)[0] || null
  const prochainIso = prochainGlobal ? new Date(prochainGlobal).toISOString() : (dispoRuntime?.prochain_essai_iso || null)
  const heureProchain = prochainGlobal ? prochainIso.slice(11, 16) + ' UTC' : (dispoRuntime?.prochain_essai_heure || null)
  const aucunDisponible = dispoRuntime?.aucun_disponible === true
  const etatInference = {
    disponible: dispoRuntime?.disponible ?? (aucunDisponible ? false : null),
    aucun_disponible: aucunDisponible,
    prochain_essai_at: prochainGlobal, prochain_essai_iso: prochainIso, prochain_essai_heure: heureProchain,
    message: dispoRuntime?.message || (aucunDisponible
      ? `aucun fournisseur disponible — prochain essai à ${heureProchain || '—'} (${prochainIso || '—'})`
      : (conso?.ratio >= (Number(conso?.seuil_serre) || 0.8) ? `quota serré : ${conso.jetons_utilises ?? conso.jetons_fenetre ?? 0}/${conso.budget_jetons ?? '—'} jetons mesurés` : 'fournisseur disponible')),
    codes: codesInference,
    source: rt ? 'runtime' : (stGateway ? 'gateway' : 'configuration'),
  }
  return {
    ok: true, at,
    direction: {
      code: 'direction', label: dirCfg.label || 'Direction',
      disponible: clePresente, cle_env: cleEnv, cle_environnement: Boolean(villeCanauxEnv(env, cleEnv)), cle_au_coffre: Boolean(rtDir?.source === 'base' || cleGateway),
      fournisseur: rtDir?.slug || rtDir?.fournisseur || dirCfg.fournisseur?.nom || 'deepseek', libelle: rtDir?.nom || rtDir?.libelle || dirCfg.fournisseur?.libelle || 'DeepSeek officiel',
      base_url: rtDir?.base_url || dirCfg.fournisseur?.baseUrl || null, modele: rtDir?.modele || dirCfg.fournisseur?.model || 'deepseek-flash',
      modele_servi: rtDir?.modele_servi || dirCfg.fournisseur?.modele_servi || null,
      prix_usd_par_million_tokens: rtDir?.prix || dirCfg.fournisseur?.prix_usd_par_million_tokens || null,
      horaire: dirCfg.fournisseur?.horaire || null,
      roles: Array.isArray(dirCfg.roles) ? dirCfg.roles : [], agents: Array.isArray(dirCfg.agents) ? dirCfg.agents : [],
      appels: Number(d.appels) || 0, appels_ok: Number(d.appels_ok) || 0, echecs: Number(d.echecs) || 0,
      tokens_entree: d.tokens_entree == null ? null : Number(d.tokens_entree), tokens_sortie: d.tokens_sortie == null ? null : Number(d.tokens_sortie), tokens_cache: d.tokens_cache == null ? null : Number(d.tokens_cache),
      cout_usd: Number(d.cout_usd) || 0, dernier_at: d.dernier_at ?? null,
      disponible_maintenant: rtDir?.disponible_maintenant ?? (rtDir?.en_repos === true ? false : null),
      en_repos: rtDir?.en_repos === true, prochain_essai_at: rtDir?.prochain_essai_at ?? null, prochain_essai_iso: rtDir?.prochain_essai_iso || null,
      compte_effectif: rtDir?.compte_effectif ?? null, http: rtDir?.http ?? null, codes: rtDir?.codes || [], comptes: rtDir?.comptes || [],
      mesure: rtDir?.mesure || null,
      raison: rtDir?.en_repos === true ? `en repos — prochain essai à ${rtDir?.prochain_essai_iso || '—'}` : (rtDir?.http != null ? `dernier code HTTP ${rtDir.http}` : null),
    },
    micro: {
      code: 'micro', label: microCfg.label || 'Micro-workers',
      rotation,
      en_repos: Array.isArray(rtMicro?.en_repos) ? rtMicro.en_repos : [],
      cooldown_seconds: microCfg.cooldown_seconds ?? 60,
      kinds: Array.isArray(microCfg.kinds) ? microCfg.kinds : [],
      appels_gratuits: Number(m.appels) || 0, appels_ok: Number(m.appels_ok) || 0, echecs: Number(m.echecs) || 0,
      attentes: Number(m.attentes) || 0, dernier_at: m.dernier_at ?? null,
      en_attente: rtMicro?.en_attente === true, disponible_maintenant: rtMicro?.disponible_maintenant ?? (rtMicro?.en_attente === true ? false : null),
      prochain_essai_at: rtMicro?.prochain_essai_at ?? null, prochain_essai_iso: rtMicro?.prochain_essai_iso || null,
      compte_effectif: rtMicro?.compte_effectif ?? null, codes: rtMicro?.codes || [], comptes: rtMicro?.comptes || [],
      mesures: rtMicro?.mesures || {},
    },
    etat_inference: etatInference,
    disponibilite: dispoRuntime,
    consommation: { ...conso, jetons_fenetre: conso.jetons_fenetre ?? conso.jetons_utilises ?? 0, source: conso.source || 'mesure' },
  }
}

// Exécuteur commun API/webhook : un agent réel, sa boucle d'outils, une trace et un coût.
async function villeOpenAiExecuter(db, env, { agent, question, history = [], session = null, canal = 'api', meta = {} } = {}) {
  const ch = await getPersonnage(db, agent)
  if (!ch) return { ok: false, status: 404, erreur: 'Agent inconnu : ' + agent, tools: [] }
  const q = String(question || '').trim()
  if (!q) return { ok: false, status: 400, erreur: 'Message vide.', tools: [] }
  const sess = String(session || ('api-' + ch.id + '-' + villeCanauxHex(6))).slice(0, 120)
  const started = Date.now()
  const lancer = () => villeOcAgentBoucle(db, env, ch, { question: q, history, channel: canal, session: sess, maxEtapes: 8 })
  let r
  try { r = await (typeof villeOcEnFile === 'function' ? villeOcEnFile('agent:' + ch.id, lancer) : lancer()) }
  catch (e) { r = { ok: false, status: 502, error: String(e?.message || e).slice(0, 240), tools: [], model: ch.model || null } }
  const fin = Date.now()
  const ms = Math.max(0, fin - started)
  let ex = null
  try {
    ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'modele', tool: r.model || ch.model || 'auto',
      input: { question: q.slice(0, 300), session: sess, canal, ...meta },
      output: String(r.ok ? r.text : r.error || '').slice(0, 900), ok: Boolean(r.ok), at: started, ms,
      bureau: ch.office || null, facturer: Boolean(r.ok), detail: meta.detail || 'appel API OpenAI-compatible',
    })
  } catch {}
  const outils = (r.tools || []).map(t => ({ outil: t.outil, args: t.args || null, ok: Boolean(t.ok), resume: String(t.resume || '').slice(0, 300), ms: t.ms ?? null, execution_id: t.execution_id ?? null, etape_id: t.etape_id ?? null }))
  const ids = outils.map(t => t.execution_id).filter(Boolean)
  let coutOutils = 0
  if (ids.length) {
    try { coutOutils = Number((await sql(db, `SELECT COALESCE(SUM(cout),0) c FROM ville_executions WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).first())?.c || 0) } catch {}
  }
  const cout = Math.round((coutOutils + Number(ex?.cout || 0)) * 10000) / 10000
  try {
    await sql(db, 'UPDATE ville_openclaw_sessions SET cout=?, modele=?, dernier_message=?, fin=?, ms=?, statut=? WHERE id=?',
      cout, r.model || ch.model || null, String(r.ok ? r.text : r.error || '').slice(0, 600), fin, ms, r.ok ? 'termine' : 'echec', r.session || sess).run()
  } catch {}
  return {
    ok: Boolean(r.ok), status: r.ok ? 200 : (r.status || 502), erreur: r.ok ? null : String(r.error || 'échec du moteur'),
    agent: ch.id, agent_nom: ch.name || ch.id, session: r.session || sess, texte: String(r.text || ''), tools: outils,
    modele: r.model || ch.model || null, ms, cout, execution_id: ex?.id ?? null, debut: started, fin,
  }
}

function villeOpenAiAgentDepuisModele(db, modele) {
  const brut = String(modele || '').trim().toLowerCase()
  const s = brut.replace(/^(?:idle-city|openclaw|idle)[/:]/, '')
  if (!s || ['auto', 'openclaw', 'idle-city', 'idle', 'default'].includes(s)) return 'taizi'
  if (/^(?:gpt|o[1-4]|deepseek|claude|llama|mistral|qwen|gemini|ministral)/.test(s)) return 'taizi'
  return s
}

async function villeOpenAiRoute(req, env, url) {
  const db = env.DB
  const pathname = url.pathname.replace(/\/+$/, '') || '/'
  const estChat = pathname === '/v1/chat/completions' || pathname === '/api/ville/openclaw/v1/chat/completions'
  const estModeles = pathname === '/v1/models' || pathname === '/api/ville/openclaw/v1/models'
  const estWebhook = pathname === '/hooks/agent' || pathname === '/hooks/wake' || pathname === '/api/ville/openclaw/webhook'
  if (!estChat && !estModeles && !estWebhook) return null
  await villeCanauxEnsure(db)
  if (estWebhook) return await villeOpenClawWebhookTraiter(db, env, req, url, pathname)
  const verif = await villeOpenClawApiCleVerifier(db, req, env)
  if (!verif.ok) return villeCanauxErreurOpenAi(verif.motif, 401, 'authentication_error', 'invalid_api_key')
  if (estModeles) {
    if (req.method !== 'GET') return villeCanauxErreurOpenAi('Méthode non autorisée : GET requis.', 405)
    const chars = await getPersonnages(db)
    const created = 1767225600
    return villeCanauxJson({
      object: 'list',
      data: chars.map(c => ({ id: 'idle-city/' + c.id, object: 'model', created, owned_by: 'idle-city', agent: c.id, name: c.name || c.id })),
    })
  }
  if (req.method !== 'POST') return villeCanauxErreurOpenAi('Méthode non autorisée : POST requis.', 405)
  let body
  try { body = JSON.parse((await req.text()) || '{}') } catch { return villeCanauxErreurOpenAi('Corps JSON illisible.', 400) }
  if (body?.stream === true) return villeCanauxErreurOpenAi('Le flux SSE n’est pas pris en charge : envoyez stream=false.', 400)
  const messages = Array.isArray(body?.messages) ? body.messages : []
  if (!messages.length) return villeCanauxErreurOpenAi('Champ messages requis (tableau non vide).', 400)
  const texteMessage = m => {
    const c = m?.content
    if (typeof c === 'string') return c
    if (Array.isArray(c)) return c.map(p => typeof p === 'string' ? p : (p?.text ?? p?.content ?? '')).filter(Boolean).join('\n')
    return ''
  }
  let dernierUser = -1
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]?.role === 'user') { dernierUser = i; break }
  if (dernierUser < 0) return villeCanauxErreurOpenAi('Aucun message utilisateur (role: user) dans messages.', 400)
  const question = texteMessage(messages[dernierUser]).trim().slice(0, 1500)
  if (!question) return villeCanauxErreurOpenAi('Message utilisateur vide.', 400)
  const systeme = messages.filter(m => m?.role === 'system' || m?.role === 'developer').map(m => texteMessage(m).trim()).filter(Boolean).join(' ').slice(0, 600)
  const history = messages.slice(0, dernierUser).filter(m => ['user', 'assistant'].includes(m?.role)).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', sender: m.role === 'assistant' ? 'assistant' : undefined, body: texteMessage(m).slice(0, 600) }))
  const agentId = villeOpenAiAgentDepuisModele(db, body.model)
  const ch = await getPersonnage(db, agentId)
  if (!ch) {
    const ids = (await getPersonnages(db)).map(c => c.id)
    return villeCanauxErreurOpenAi('Agent inconnu : ' + agentId + ' (agents réels : ' + ids.slice(0, 12).join(', ') + ').', 404, 'invalid_request_error', 'model_not_found')
  }
  const cleSession = String(req.headers.get('x-openclaw-session-key') || '').trim()
  const user = String(body.user || '').trim().slice(0, 60).replace(/[^a-zA-Z0-9_-]/g, '_')
  const session = /^[a-zA-Z0-9:_-]{1,100}$/.test(cleSession) ? cleSession : (user ? `api-${ch.id}-${user}` : `api-${ch.id}-${villeCanauxHex(6)}`).slice(0, 120)
  const r = await villeOpenAiExecuter(db, env, {
    agent: ch.id, question: systeme ? `Consigne système : ${systeme}\n\n${question}` : question, history, session, canal: 'api:' + ch.id,
    meta: { detail: 'API OpenAI-compatible', modele_demande: String(body.model || '').slice(0, 80) || null, cle: verif.prefix || null },
  })
  if (verif.cle_id) {
    try { await sql(db, 'UPDATE ville_openclaw_api_cles SET nb_appels=nb_appels+1,dernier_at=?,dernier_agent=? WHERE id=?', Date.now(), ch.id, verif.cle_id).run() } catch {}
  }
  if (typeof villeOpenClawCanauxHorsAppEtat === 'function') await villeOpenClawCanauxHorsAppEtat(db, env).catch(() => {})
  const idleCity = {
    ok: r.ok, agent: ch.id, session: r.session, modele: r.modele, ms: r.ms, cout: r.cout,
    tools: r.tools, execution_id: r.execution_id, cle: verif.prefix || null,
  }
  if (!r.ok) return villeCanauxJson({ error: { message: r.erreur || 'Échec de l’agent', type: 'server_error' }, idle_city: idleCity }, r.status === 404 ? 404 : 502)
  return villeCanauxJson({
    id: 'chatcmpl-' + crypto.randomUUID(), object: 'chat.completion', created: Math.floor(Date.now() / 1000),
    model: r.modele || 'idle-city/' + ch.id,
    choices: [{ index: 0, message: { role: 'assistant', content: r.texte }, finish_reason: 'stop' }],
    idle_city: idleCity,
  })
}

async function villeOpenClawWebhookTraiter(db, env, req, url, pathname) {
  if (req.method !== 'POST') return villeCanauxJson({ ok: false, error: 'Méthode non autorisée : POST requis.' }, 405)
  if (url.searchParams.has('token')) return villeCanauxJson({ ok: false, error: 'Jeton en query refusé : utilisez Authorization: Bearer ou x-openclaw-token.' }, 401)
  const verif = await villeOpenClawWebhookVerifier(db, req, env)
  if (!verif.ok) return villeCanauxJson({ ok: false, error: verif.motif }, 401)
  let body
  try { body = JSON.parse((await req.text()) || '{}') } catch { return villeCanauxJson({ ok: false, error: 'Corps JSON illisible.' }, 400) }
  const wake = pathname === '/hooks/wake'
  const agent = String(body.agent || 'taizi').trim()
  const texte = String(wake ? (body.text || body.message || '') : (body.message || body.text || '')).trim().slice(0, 1500)
  if (!texte) return villeCanauxJson({ ok: false, error: wake ? 'Champ text requis pour /hooks/wake.' : 'Champ message requis pour le webhook agent.' }, 400)
  const question = wake ? `Réveil webhook : ${texte}` : texte
  const r = await villeOpenAiExecuter(db, env, {
    agent, question, history: [], session: 'hook-' + villeCanauxHex(6), canal: wake ? 'webhook:wake' : 'webhook',
    meta: { detail: wake ? 'webhook /hooks/wake' : 'webhook /hooks/agent', nom: body.name || null },
  })
  if (r.status === 404) return villeCanauxJson({ ok: false, error: r.erreur }, 404)
  const now = Date.now()
  try {
    await sql(db, "UPDATE ville_openclaw_canaux SET etat='branche',detail=?,dernier_at=?,dernier_agent=?,maj=? WHERE code='webhook'",
      `Webhook réel ${wake ? '/hooks/wake' : '/hooks/agent'} · ${r.agent_nom || agent} · ${r.tools.length} outil(s) · exécution n°${r.execution_id ?? '—'}.`, now, agent, now).run()
  } catch {}
  if (typeof villeOpenClawCanauxHorsAppEtat === 'function') await villeOpenClawCanauxHorsAppEtat(db, env).catch(() => {})
  if (!r.ok) return villeCanauxJson({ ok: false, wake, agent: r.agent, session: r.session, error: r.erreur || 'échec de l’agent', tools: r.tools, idle_city: { ok: false, agent: r.agent, session: r.session, tools: r.tools, execution_id: r.execution_id } }, r.status === 404 ? 404 : 502)
  return villeCanauxJson({
    ok: true, wake, agent: r.agent, agent_nom: r.agent_nom, session: r.session, text: r.texte, response: r.texte,
    tools: r.tools, modele: r.modele, ms: r.ms, cout: r.cout, execution_id: r.execution_id,
    idle_city: { ok: true, agent: r.agent, session: r.session, tools: r.tools, modele: r.modele, ms: r.ms, cout: r.cout, execution_id: r.execution_id },
  })
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeCanauxTestHooks = {
    villeCanauxEnsure, villeOpenClawApiCleCreer, villeOpenClawApiClesVue, villeOpenClawApiCleVerifier,
    villeOpenClawWebhookJetonCreer, villeOpenClawWebhookVerifier, villeOpenClawCanauxHorsAppEtat,
    villeOpenClawBlocagesVue, villeOpenAiExecuter, villeOpenAiRoute, villeOpenAiAgentDepuisModele,
  }
}
