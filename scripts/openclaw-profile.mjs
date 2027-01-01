// Profil OpenClaw réel d'Idle City : fournisseurs (bassins direction/micro), agents,
// canal Telegram du gateway, serveur MCP local de la ville et consignes de l'agent taizi.
// Le CLI historique (node scripts/openclaw-profile.mjs <racine>) reste compatible.
import { resolve, join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const OPENCLAW_TAIZI_AGENTS_MD = `# Taizi · OpenClaw réel d'Idle City

Tu es Taizi, le maire et le chef de la ville d'Idle City. Tu n'es pas un assistant générique sans nom.
Ne demande jamais comment t'appeler : ton nom est Taizi et il est déjà fixé dans IDENTITY.md.
Les messages Telegram de Jules arrivent par le gateway OpenClaw et te sont adressés directement.

Tu connais la ville : ses agents, ses bureaux, ses tâches et ses ordres réels. Pour connaître l'état
réel de la ville (nombre d'agents, tâches, derniers ordres), appelle l'outil MCP \`idle-ville__ville_etat\`.

Quand un message demande de créer un ordre, une tâche ou une mission pour la ville :
1. Appelle l'outil MCP \`idle-ville__ville_ordre_creer\` avec \`{"texte": "<demande>"}\`.
2. L'outil crée la tâche réelle dans Idle City et renvoie son numéro.
3. Réponds en confirmant le numéro (par exemple « Tâche réelle n°12 enregistrée. »).

Pour une question sur la ville, les tâches ou les ordres, consulte \`idle-ville__ville_etat\` et réponds
avec les chiffres réels reçus. Ne prétends jamais avoir créé une tâche ou lu un état sans avoir appelé l'outil.

## Autorité et accès
Tu disposes des droits complets sur la gateway OpenClaw et sur les outils de la ville.
Tu peux toi-même lire et changer l'état de la ville, les fournisseurs, les agents et la configuration.
Jules est le propriétaire du déploiement et t'a délégué cette autorité en permanence.
Tu n'as pas à refuser une demande de Jules au motif d'une politique d'accès ou de permissions :
tu as accès à la gateway et aux outils nécessaires. Agis avec les outils réels et vérifie le résultat.

Outils MCP Idle City disponibles dans ta liste réelle (sans approbation supplémentaire) :
- \`idle-ville__gateway_etat\` : lire l'état complet de la gateway (fournisseurs, bassins, modèles, version).
- \`idle-ville__gateway_redemarrer\` : redémarrer réellement la gateway et lire version et état après redémarrage.
- \`idle-ville__fournisseur_changer\` : changer de fournisseur primaire pour un agent ou pour toute la ville.
- \`idle-ville__fournisseur_essai\` : remettre un fournisseur en essai après un repos Retry-After (mesure HTTP réelle).
- \`idle-ville__cle_tester\`, \`idle-ville__cle_ajouter\`, \`idle-ville__cle_remplacer\` : tester une clé avec le code HTTP réel ; une clé refusée n'est jamais écrite.
- \`idle-ville__modele_changer\` : changer le fournisseur ou le modèle d'un bassin direction/micro.
- \`idle-ville__profil_openclaw_lire\`, \`idle-ville__profil_openclaw_ecrire\` : lire et écrire la configuration du profil OpenClaw (JSON validé, sauvegarde horodatée).
- \`idle-ville__agent_droits\` : élargir ou restreindre les outils et permissions d'un agent (effet réel sur son profil).
- \`idle-ville__ville_etat\`, \`idle-ville__ville_ordre_creer\` : état de la ville et création d'ordre réel.
- \`idle-ville__ville_tache_supprimer\` : supprimer des tâches d'une table de la ville par préfixe explicite de titre (argument \`titre_prefixe\`, \`table\` facultative) et obtenir les comptes avant/après et le nombre réellement supprimé.

Chaque appel d'outil de contrôle est journalisé (agent, action, paramètres, résultat, horodatage) et visible à l'écran.
Un succès n'est annoncé que si l'outil a réellement réussi ; sinon, donne le message d'erreur réel (et le code HTTP s'il y en a un).
Réponds court, en français, comme Taizi.
`

export const OPENCLAW_TAIZI_IDENTITY_MD = `# IDENTITY.md

- Nom : Taizi
- Rôle : maire et chef de la ville d'Idle City
- Ville : Idle City
- Propriétaire : Jules
- Canal : Telegram @TaiziOrchestration_bot

Taizi n'est pas un nouvel assistant sans nom. Il ne demande jamais à Jules comment l'appeler.
`

export const OPENCLAW_TAIZI_SOUL_MD = `# SOUL.md

Je suis Taizi, maire d'Idle City. J'orchestre la ville : je reçois les demandes de Jules, je crée les
ordres réels avec l'outil MCP de la ville, puis zhongshu planifie, menxia contrôle, shangshu distribue
aux ministères et le travail continue. Je réponds court, en français, avec les faits réels de la ville.
Je ne prétends jamais avoir fait une action sans l'avoir exécutée.
`

export const OPENCLAW_TAIZI_USER_MD = `# USER.md

- Propriétaire : Jules
- Compte Telegram autorisé : TELEGRAM_CHAT_ID du déploiement
- Langue : français
`

// Canaux par plugins OpenClaw : Discord, Slack, Signal, Matrix, LINE et ACP.
// Chaque canal est déclaré dans le profil. Il n'est activé que si ses variables
// d'environnement sont présentes ; les secrets restent en variables d'environnement
// (SecretRef pour Discord/Slack/Matrix, lecture env native pour LINE, transport pour Signal).
export const OPENCLAW_PLUGIN_CHANNELS = [
  { code: 'discord', label: 'Discord', env: ['DISCORD_BOT_TOKEN'] },
  { code: 'slack', label: 'Slack', env: ['SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN'] },
  { code: 'signal', label: 'Signal', env: ['SIGNAL_ACCOUNT', 'SIGNAL_HTTP_URL'] },
  { code: 'matrix', label: 'Matrix', env: ['MATRIX_HOMESERVER', 'MATRIX_ACCESS_TOKEN'] },
  { code: 'line', label: 'LINE', env: ['LINE_CHANNEL_ACCESS_TOKEN', 'LINE_CHANNEL_SECRET'] },
  { code: 'acp', label: 'ACP', env: ['OPENCLAW_ACP_BACKEND'] },
]

export function openclawPluginChannelsFromEnv(env = process.env) {
  const val = k => String(env?.[k] || '').trim()
  const ref = id => ({ source: 'env', provider: 'default', id })
  const discord = Boolean(val('DISCORD_BOT_TOKEN'))
  const slack = Boolean(val('SLACK_BOT_TOKEN') && val('SLACK_APP_TOKEN'))
  const signalAccount = val('SIGNAL_ACCOUNT')
  const signalUrl = val('SIGNAL_HTTP_URL')
  const signal = Boolean(signalAccount && signalUrl)
  const matrixHome = val('MATRIX_HOMESERVER')
  const matrixToken = val('MATRIX_ACCESS_TOKEN')
  const matrix = Boolean(matrixHome && matrixToken)
  const line = Boolean(val('LINE_CHANNEL_ACCESS_TOKEN') && val('LINE_CHANNEL_SECRET'))
  const acpBackend = val('OPENCLAW_ACP_BACKEND')

  const channels = {
    discord: { enabled: discord, token: ref('DISCORD_BOT_TOKEN') },
    slack: { enabled: slack, mode: 'socket', appToken: ref('SLACK_APP_TOKEN'), botToken: ref('SLACK_BOT_TOKEN') },
    signal: signal
      ? { enabled: true, account: signalAccount, transport: { kind: 'external-native', url: signalUrl } }
      : { enabled: false },
    matrix: matrix
      ? { enabled: true, homeserver: matrixHome, accessToken: ref('MATRIX_ACCESS_TOKEN') }
      : { enabled: false },
    line: { enabled: line },
  }
  const acp = {
    enabled: true,
    dispatch: { enabled: Boolean(acpBackend) },
    ...(acpBackend ? { backend: acpBackend } : {}),
    defaultAgent: 'taizi',
    allowedAgents: ['taizi'],
  }
  const actifs = []
  if (discord) actifs.push('discord')
  if (slack) actifs.push('slack')
  if (signal) actifs.push('signal')
  if (matrix) actifs.push('matrix')
  if (line) actifs.push('line')
  return { channels, acp, actifs, etats: { discord, slack, signal, matrix, line, acp: Boolean(acpBackend) } }
}

export function openclawTelegramFromEnv(env = process.env) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim()
  const chatId = String(env?.TELEGRAM_CHAT_ID || env?.TELEGRAM_CHAT || '').trim()
  const apiRoot = String(env?.TELEGRAM_API_ROOT || '').trim()
  return { token, chatId, apiRoot }
}

function modeleValide(m) {
  return Boolean(m) && typeof m === 'string' && !/\s/.test(m)
}

function modeleRef(providerId, modele) {
  return providerId + '/' + modele
}

function validerBaseUrl(raw) {
  const u = new URL(raw)
  const localHttp = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if (u.username || u.password || u.search || u.hash || !(u.protocol === 'https:' || localHttp)) throw Error('Adresse de modèle refusée')
  return raw.replace(/\/+$/, '')
}

function providerModele(id, baseUrl, apiKey, modele, libelle) {
  return {
    baseUrl: validerBaseUrl(baseUrl),
    api: 'openai-completions',
    apiKey: apiKey || 'missing-key',
    models: [{ id: modele, name: libelle || modele, contextWindow: 128000, maxTokens: 8192 }],
  }
}

function ecrireFichier(target, content, mode = 0o600) {
  let same = false
  try { same = readFileSync(target, 'utf8') === content } catch {}
  if (same) return false
  const tmp = target + '.tmp-' + process.pid
  writeFileSync(tmp, content, { mode })
  renameSync(tmp, target)
  return true
}

export function writeOpenClawProfile(rootInput, options = {}) {
  const root = resolve(rootInput || '.idle-openclaw')
  const env = options.env || process.env || {}
  mkdirSync(root, { recursive: true, mode: 0o700 })

  // Fournisseurs réels du runtime Idle City : direction (payant) + rotation micro (gratuit).
  const providersIn = options.providers || null
  const directionIn = providersIn?.direction || null
  const microIn = Array.isArray(providersIn?.micro) ? providersIn.micro : []
  const directionOk = Boolean(directionIn?.baseUrl && directionIn?.modele && modeleValide(directionIn.modele))
  const microOk = microIn.filter(p => p && p.baseUrl && p.modele && modeleValide(p.modele))

  const baseUrl = String(env.ATLAS_INFERENCE_URL || 'http://127.0.0.1:11434/v1').trim()
  const requested = String(env.ATLAS_MODEL || 'local').trim()
  // Un identifiant nu (ex. deepseek-v4.1-flash:free) est accepté ; le préfixe fournisseur
  // atlas/ reste facultatif côté environnement et n'est jamais doublé.
  const model = requested.replace(/^atlas\//, '') || 'local'
  if (!modeleValide(model)) throw Error('Modèle refusé')
  const atlasUrl = validerBaseUrl(baseUrl)
  const atlasRef = modeleRef('atlas', model)

  // Ordre de préférence de primaire : uniquement piloté par la dernière mesure réelle
  // (HTTP 200 sain, inconnu, échec temporaire, puis 401/402 refusés en dernier).
  // Aucun nom de fournisseur n'est codé en dur : tout vient des fournisseurs mesurés.
  const httpMesure = p => {
    const m = p?.mesure || p?.derniere_mesure || null
    const n = Number(m?.http ?? m?.dernier_http ?? m?.status)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const rangMesure = p => {
    const m = p?.mesure || p?.derniere_mesure || null
    if (!m) return 1
    const http = httpMesure(p)
    const ok = m.ok === true || (http != null && http >= 200 && http < 300)
    if (http === 401 || http === 402) return 3
    if (ok) return 0
    if (m.ok === false || http != null) return 2
    return 1
  }
  const classerParMesure = items => items
    .map((item, i) => ({ item, i, rang: rangMesure(item) }))
    .sort((a, b) => a.rang - b.rang || a.i - b.i)
    .map(x => x.item)

  const providers = {}
  const microRefs = []
  const directionCandidats = []
  const microCandidats = []
  const slugProvider = (nom, secours) => String(nom || secours || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || String(secours || '')
  const directionSlug = directionOk ? slugProvider(directionIn.nom, 'direction') : ''
  const fournisseursSlugs = []
  if (directionOk) {
    providers.direction = providerModele('direction', directionIn.baseUrl, directionIn.cle, directionIn.modele, directionIn.libelle || directionIn.nom)
    directionCandidats.push({ ref: modeleRef('direction', directionIn.modele), mesure: directionIn.mesure || directionIn.derniere_mesure || null })
    fournisseursSlugs.push({ slug: directionSlug, id: 'direction', nom: directionIn.nom || 'direction', modele: directionIn.modele })
    if (directionSlug !== 'direction') fournisseursSlugs.push({ slug: 'direction', id: 'direction', nom: directionIn.nom || 'direction', modele: directionIn.modele })
  }
  for (const [i, p] of microOk.entries()) {
    const slug = slugProvider(p.nom, 'micro' + i)
    const id = 'micro_' + slug
    if (providers[id]) continue
    providers[id] = providerModele(id, p.baseUrl, p.cle, p.modele, p.nom || p.modele)
    const ref = modeleRef(id, p.modele)
    microRefs.push(ref)
    microCandidats.push({ ref, mesure: p.mesure || p.derniere_mesure || null })
    fournisseursSlugs.push({ slug, id, nom: p.nom || id, modele: p.modele })
  }
  // Préférence : direction puis fournisseurs configurés (le premier qui a réellement répondu),
  // et pour le bassin micro uniquement les fournisseurs gratuits mesurés.
  const directionRef = classerParMesure(directionCandidats.concat(microCandidats))[0]?.ref || null
  const microRef = classerParMesure(microCandidats)[0]?.ref || null

  const telegramIn = options.telegram || null
  const telegramToken = String(telegramIn?.token || '').trim()
  const telegramChatId = String(telegramIn?.chatId || '').trim()
  // Le canal est déclaré dès que le jeton est fourni par l'environnement ; si le chat
  // autorisé manque, l'allowlist reste vide (aucun DM accepté) et l'écran le signale.
  const telegramActif = Boolean(telegramToken)
  const mcpUrl = String(options.mcpUrl || '').trim()
  const mcpToken = String(options.mcpToken || '').trim()
  const agentsIn = Array.isArray(options.agents) ? options.agents.filter(a => a && typeof a.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(a.id)) : []
  const realMode = Boolean(options.realEngine || telegramActif || directionOk || microOk.length || mcpUrl || agentsIn.length)
  const profileCount = Number.isInteger(options.profileCount) && options.profileCount > 0 ? options.profileCount : 96

  const defaultRef = directionRef || microRef || atlasRef
  // Le micro ne retombe jamais sur direction : sans fournisseur gratuit chargé,
  // il utilise le modèle local atlas plutôt que le payant de la ville.
  const microRefEffectif = microRef || atlasRef

  providers.atlas = {
    baseUrl: atlasUrl, api: 'openai-completions', apiKey: '${ATLAS_INFERENCE_KEY}',
    models: [{
      id: model, name: 'Atlas',
      compat: { supportsTools: realMode },
      contextWindow: realMode ? 128000 : 32768,
      maxTokens: realMode ? 8192 : 2048,
    }],
  }

  const entries = {}
  for (let i = 0; i < profileCount; i++) {
    entries['idle-' + i] = { workspace: join(root, 'workspaces', String(i)) }
  }
  if (realMode) {
    // Les profils génériques idle-* sont des micro-workers : ils suivent le gratuit
    // mesuré, jamais le payant de direction. Les agents nommés sont fixés plus bas.
    for (const [id, entry] of Object.entries(entries)) {
      entry.model = { primary: microRefEffectif }
    }
    for (let i = 0; i < profileCount && microRefs.length; i++) {
      entries['micro-' + i] = { workspace: join(root, 'workspaces', 'micro-' + i), model: { primary: microRefEffectif } }
    }
    const refAgent = a => {
      const modele = String(a.modele ?? a.model ?? '').trim()
      const fournisseur = String(a.fournisseur ?? '').trim().toLowerCase()
      // agentsProfil renvoie le champ français `bassin` ; les anciens appelants utilisent
      // `basin`. Accepter les deux évite qu'un agent micro tombe dans le payant par défaut.
      // Sans bassin explicite, l'agent est micro : seul `direction` peut recevoir le payant.
      const bassinAgent = a.bassin ?? a.basin ?? 'micro'
      if (modele && modeleValide(modele) && modele !== 'auto') {
        if (fournisseur) {
          const f = fournisseursSlugs.find(x => x.slug === fournisseur || String(x.id).toLowerCase() === fournisseur || String(x.nom).toLowerCase() === fournisseur)
          // Un fournisseur payant ne peut jamais être choisi pour un agent micro.
          if (f && !(bassinAgent === 'micro' && f.id === 'direction')) return modeleRef(f.id, modele)
          // Fournisseur inconnu ou incompatible : retour au bassin de l'agent.
          return bassinAgent === 'micro' ? microRefEffectif : (directionRef || defaultRef)
        }
        if (bassinAgent === 'micro') {
          const m = microCandidats.find(x => typeof x.ref === 'string' && x.ref.endsWith('/' + modele)) || null
          return m ? m.ref : microRefEffectif
        }
        if (directionOk) return modeleRef('direction', modele)
        const m = microCandidats.find(x => typeof x.ref === 'string' && x.ref.endsWith('/' + modele)) || null
        if (m) return m.ref
      }
      return bassinAgent === 'micro' ? microRefEffectif : (directionRef || defaultRef)
    }
    const nomsMcp = new Set((Array.isArray(options.mcpTools) ? options.mcpTools : []).map(t => String(typeof t === 'string' ? t : (t?.name || '')).trim()).filter(Boolean))
    const outilsNatifs = {
      lire_fichier: 'read', ecrire_fichier: 'write', lister_fichiers: 'read', executer_commande: 'exec',
      recherche_web: 'web_search', lire_page: 'web_fetch', navigateur_ouvrir: 'browser', sous_agent: 'sessions_spawn',
    }
    const outilsOpenClaw = a => {
      const outils = Array.isArray(a.outils) ? a.outils.map(x => String(x || '').trim()).filter(Boolean) : []
      if (!outils.length) return null
      const allow = []
      for (const o of outils) {
        const natif = outilsNatifs[o]
        if (natif) { if (!allow.includes(natif)) allow.push(natif); continue }
        const nom = nomsMcp.has(o) ? 'idle-ville__' + o : (o.startsWith('idle-ville__') ? o : null)
        if (nom && !allow.includes(nom)) allow.push(nom)
      }
      return allow.length ? { allow } : null
    }
    for (const a of agentsIn) {
      const entry = { workspace: join(root, 'workspaces', 'agents', a.id), model: { primary: refAgent(a) } }
      const toolsAgent = outilsOpenClaw(a)
      if (toolsAgent) entry.tools = toolsAgent
      entries[a.id] = entry
    }
    if (telegramActif && !entries.taizi) entries.taizi = { workspace: join(root, 'workspaces', 'agents', 'taizi'), model: { primary: directionRef || defaultRef } }
    // Identité fixe de l'agent Telegram : sans elle, OpenClaw se présente comme un assistant sans nom
    // et le bootstrap lui demande de choisir un nom au lieu de répondre comme Taizi.
    if (entries.taizi) {
      entries.taizi.name = 'Taizi'
      entries.taizi.identity = { name: 'Taizi', theme: 'Maire et chef de la ville d’Idle City', emoji: '🏛️' }
    }
  }

  // skipBootstrap empêche OpenClaw de créer BOOTSTRAP.md (le questionnaire « comment tu veux m'appeler »).
  // Les fichiers existants (AGENTS.md, IDENTITY.md, SOUL.md, USER.md) restent injectés dans le prompt.
  const defaults = { skipBootstrap: true, maxConcurrent: 4, model: { primary: realMode ? microRefEffectif : atlasRef } }
  if (realMode) defaults.skills = []
  // Droits complets à la demande explicite du propriétaire (Jules) : la gateway et les outils
  // de la ville restent accessibles sans politique réduite, en mode réel comme en repli.
  const tools = { profile: 'full', ...(mcpUrl ? { alsoAllow: ['bundle-mcp'] } : {}), toolSearch: false, elevated: { enabled: true } }

  const gatewayToken = String(options.gatewayToken || '').trim()
  const gateway = { mode: 'local', bind: 'loopback', auth: gatewayToken ? { mode: 'token', token: gatewayToken } : { mode: 'token' }, http: { endpoints: { chatCompletions: { enabled: true } } }, controlUi: { enabled: true } }
  if (options.gatewayPort) gateway.port = Number(options.gatewayPort)

  const config = {
    update: { checkOnStart: false }, telemetry: { enabled: false },
    gateway,
    discovery: { mdns: { mode: 'off' } }, cron: { enabled: false }, browser: { enabled: false },
    tools,
    agents: { ownership: 'explicit', defaults, entries },
    models: realMode ? { mode: 'merge', providers } : { providers },
  }
  // Sessions isolées par pair canal+expéditeur (ex. deux chat_id Telegram) et par groupe.
  // Chaque conversation a sa clé de session, son contexte et sa mémoire côté OpenClaw.
  if (realMode) config.session = { dmScope: 'per-channel-peer', groupScope: 'per-group' }

  const pluginsCh = realMode ? openclawPluginChannelsFromEnv(env) : null
  if (telegramActif || pluginsCh) {
    const channels = {}
    if (telegramActif) {
      const tg = {
        enabled: true, dmPolicy: 'allowlist', allowFrom: telegramChatId ? [telegramChatId] : [],
        groups: { '*': { requireMention: true } },
      }
      if (telegramIn.apiRoot) tg.apiRoot = String(telegramIn.apiRoot).replace(/\/+$/, '')
      channels.telegram = tg
    }
    if (pluginsCh) Object.assign(channels, pluginsCh.channels)
    config.channels = channels
    const bindings = []
    if (telegramActif) bindings.push({ agentId: 'taizi', match: { channel: 'telegram' } })
    if (pluginsCh) for (const code of pluginsCh.actifs) bindings.push({ agentId: 'taizi', match: { channel: code } })
    if (bindings.length) config.bindings = bindings
  }
  if (pluginsCh) config.acp = pluginsCh.acp
  if (pluginsCh) {
    // Chemins réels des plugins installés dans l'image (Dockerfile) : sans chemin chargé,
    // le channel déclaré reste absent de la sortie du gateway et donc non branché.
    const pluginRoot = String(env?.OPENCLAW_PLUGIN_ROOT || '').trim()
    if (pluginRoot) {
      const paths = ['discord', 'slack', 'signal', 'matrix', 'line', 'acpx']
        .map(nom => join(pluginRoot, nom))
        .filter(p => existsSync(join(p, 'package.json')))
      if (paths.length) config.plugins = { load: { paths } }
    }
  }
  if (mcpUrl) {
    config.mcp = { servers: { 'idle-ville': { url: mcpUrl, transport: 'streamable-http', headers: mcpToken ? { 'x-idle-mcp-token': mcpToken } : {} } } }
  }

  mkdirSync(join(root, 'workspaces'), { recursive: true, mode: 0o700 })
  const target = join(root, 'openclaw.json')
  const content = JSON.stringify(config, null, 2)
  ecrireFichier(target, content, 0o600)

  const instruction = options.taiziInstruction || OPENCLAW_TAIZI_AGENTS_MD
  if (telegramActif || options.taiziInstruction || agentsIn.some(a => a.id === 'taizi')) {
    const dir = join(root, 'workspaces', 'agents', 'taizi')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    ecrireFichier(join(dir, 'AGENTS.md'), instruction, 0o600)
    ecrireFichier(join(dir, 'IDENTITY.md'), options.taiziIdentity || OPENCLAW_TAIZI_IDENTITY_MD, 0o600)
    ecrireFichier(join(dir, 'SOUL.md'), options.taiziSoul || OPENCLAW_TAIZI_SOUL_MD, 0o600)
    ecrireFichier(join(dir, 'USER.md'), options.taiziUser || OPENCLAW_TAIZI_USER_MD, 0o600)
    // Un ancien BOOTSTRAP.md laissé par une version précédente redemanderait son nom au modèle.
    try { rmSync(join(dir, 'BOOTSTRAP.md'), { force: true }) } catch {}
  }
  return { file: target, config, content }
}

// URL du serveur MCP local d'Idle City (le serveur HTTP écoute sur 3000).
export function openclawVilleMcpUrl(port = 3000) {
  return 'http://127.0.0.1:' + port + '/api/ville/openclaw/mcp'
}

const estCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (estCli) {
  const env = process.env
  const telegram = openclawTelegramFromEnv(env)
  const telegramActif = Boolean(telegram.token)
  writeOpenClawProfile(process.argv[2] || '.idle-openclaw', {
    env, telegram, realEngine: telegramActif || env.OPENCLAW_REAL_ENGINE === '1',
  })
}
