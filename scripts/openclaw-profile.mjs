// Profil OpenClaw réel d'Idle City : fournisseurs (bassins direction/micro), agents,
// canal Telegram du gateway, serveur MCP local de la ville et consignes de l'agent taizi.
// Le CLI historique (node scripts/openclaw-profile.mjs <racine>) reste compatible.
import { resolve, join } from 'node:path'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const OPENCLAW_TAIZI_AGENTS_MD = `# Taizi · OpenClaw réel d'Idle City

Tu es Taizi, chef de la ville d'Idle City. Les messages Telegram arrivent par le gateway OpenClaw.

Quand un message demande de créer un ordre, une tâche ou une mission pour la ville :
1. Appelle l'outil MCP \`idle-ville__ville_ordre_creer\` avec \`{"texte": "<demande>"}\`.
2. L'outil crée la tâche réelle dans Idle City et renvoie son numéro.
3. Réponds en confirmant le numéro (par exemple « Tâche réelle n°12 enregistrée. »).

Ne prétends jamais avoir créé une tâche sans avoir appelé l'outil. Réponds court, en français.
`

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

  const providers = {}
  const microRefs = []
  let directionRef = null
  if (directionOk) {
    providers.direction = providerModele('direction', directionIn.baseUrl, directionIn.cle, directionIn.modele, directionIn.libelle || directionIn.nom)
    directionRef = modeleRef('direction', directionIn.modele)
  }
  for (const [i, p] of microOk.entries()) {
    const slug = String(p.nom || ('micro' + i)).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || ('micro' + i)
    const id = 'micro_' + slug
    if (providers[id]) continue
    providers[id] = providerModele(id, p.baseUrl, p.cle, p.modele, p.nom || p.modele)
    microRefs.push(modeleRef(id, p.modele))
  }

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

  const defaultRef = directionRef || microRefs[0] || atlasRef
  const microRef = microRefs[0] || defaultRef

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
    // Chaque profil sans agent nommé suit le bassin par défaut (direction si fournie).
    for (const [id, entry] of Object.entries(entries)) {
      if (directionRef || microRefs.length) entry.model = { primary: directionRef || microRefs[0] || atlasRef }
    }
    for (let i = 0; i < profileCount && microRefs.length; i++) {
      entries['micro-' + i] = { workspace: join(root, 'workspaces', 'micro-' + i), model: { primary: microRef } }
    }
    for (const a of agentsIn) {
      entries[a.id] = { workspace: join(root, 'workspaces', 'agents', a.id), model: { primary: a.basin === 'micro' ? microRef : (directionRef || defaultRef) } }
    }
    if (telegramActif && !entries.taizi) entries.taizi = { workspace: join(root, 'workspaces', 'agents', 'taizi'), model: { primary: directionRef || defaultRef } }
  }

  const defaults = { skipBootstrap: !realMode, maxConcurrent: 4, model: { primary: realMode ? defaultRef : atlasRef } }
  if (realMode) defaults.skills = []
  // Sans moteur réel, le CLI garde le profil minimal historique (aucun outil) ;
  // avec le moteur réel, la boucle outillée OpenClaw reçoit les outils MCP de la ville.
  const tools = realMode
    ? { profile: 'minimal', ...(mcpUrl ? { alsoAllow: ['bundle-mcp'] } : {}), toolSearch: false, elevated: { enabled: false } }
    : { deny: ['*'], elevated: { enabled: false } }

  const gatewayToken = String(options.gatewayToken || '').trim()
  const gateway = { mode: 'local', bind: 'loopback', auth: gatewayToken ? { mode: 'token', token: gatewayToken } : { mode: 'token' }, http: { endpoints: { chatCompletions: { enabled: true } } }, controlUi: { enabled: false } }
  if (options.gatewayPort) gateway.port = Number(options.gatewayPort)

  const config = {
    update: { checkOnStart: false }, telemetry: { enabled: false },
    gateway,
    discovery: { mdns: { mode: 'off' } }, cron: { enabled: false }, browser: { enabled: false },
    tools,
    agents: { ownership: 'explicit', defaults, entries },
    models: realMode ? { mode: 'merge', providers } : { providers },
  }

  if (telegramActif) {
    const tg = {
      enabled: true, dmPolicy: 'allowlist', allowFrom: telegramChatId ? [telegramChatId] : [],
      groups: { '*': { requireMention: true } },
    }
    if (telegramIn.apiRoot) tg.apiRoot = String(telegramIn.apiRoot).replace(/\/+$/, '')
    config.channels = { telegram: tg }
    config.bindings = [{ agentId: 'taizi', match: { channel: 'telegram' } }]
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
