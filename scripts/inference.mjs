// Rotation automatique entre fournisseurs compatibles OpenAI pour l'inférence de la ville.
// Chaque appel essaie les fournisseurs dans l'ordre ; un échec passe immédiatement au suivant.
// Les quotas épuisés (429, 402) mettent le fournisseur en repos, puis il redevient éligible.
// Les bascules et retours sont écrits dans le journal des décisions autonomes existant.
// Deux bassins séparés, classés par rôle/agent (jamais par taille de prompt) :
// - direction : fournisseur payant déclaré prioritaire, puis repli mesuré sur les fournisseurs
//   configurés qui répondent réellement (402/429/401/503 → suivant, journal avec code HTTP) ;
// - micro-workers : rotation des fournisseurs gratuits, cooldown 60 s, attente si aucun gratuit.
// La dernière mesure par fournisseur (HTTP réel, modèle répondu) pilote la préférence de primaire
// du profil OpenClaw ; aucun nom de fournisseur n'est codé en dur dans la logique.

import { readFileSync } from 'node:fs'
import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'

export const PROVIDERS_CONFIG_URL = new URL('../deploiement/providers.json', import.meta.url)
export const DEFAULT_COOLDOWN_SECONDS = 60
export const DEFAULT_TIMEOUT_MS = 45000
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_TOKENS = 1600

export function loadInferenceConfig(url = PROVIDERS_CONFIG_URL) {
  try { return JSON.parse(readFileSync(url, 'utf8')) } catch { return null }
}

function infNorm(s) {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

// Classement par rôle/agent uniquement, à partir de deploiement/providers.json.
// Sans configuration de bassins, tout reste sur la rotation gratuite (ancien comportement).
export function bassinPourAgent(agent = {}, config = null) {
  const bassins = config && typeof config === 'object' ? config.bassins : null
  if (!bassins) return 'micro'
  const direction = bassins.direction || {}
  const micro = bassins.micro || {}
  const kind = infNorm(agent?.kind)
  const kindsMicro = (Array.isArray(micro.kinds) ? micro.kinds : ['robot', 'sous-agent']).map(infNorm)
  if (kind && kindsMicro.includes(kind)) return 'micro'
  const id = String(agent?.id || '').trim().toLowerCase()
  const agentsDir = (Array.isArray(direction.agents) ? direction.agents : []).map(a => String(a).trim().toLowerCase())
  if (id && agentsDir.includes(id)) return 'direction'
  if (direction.inclure_chefs !== false && agent?.chef === true) return 'direction'
  const role = infNorm(agent?.role)
  if (!role) return 'micro'
  for (const brut of (Array.isArray(direction.roles) ? direction.roles : [])) {
    const motif = infNorm(brut)
    if (!motif) continue
    if (motif.length <= 3) {
      const re = new RegExp('(^|[^a-z0-9])' + motif.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)')
      if (re.test(role)) return 'direction'
    } else if (role.includes(motif)) return 'direction'
  }
  return 'micro'
}

const infNombre = v => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null }

// Coût réel du bassin direction en $ à partir de l'usage renvoyé par DeepSeek.
// Entrée non cache : prix entrée ; entrée cache : prix cache hit ; sortie : prix sortie.
export function coutDirectionUsd(usage, prix = {}) {
  const p = { entree: Number(prix?.entree ?? 0.15), sortie: Number(prix?.sortie ?? 0.60), cache_hit: Number(prix?.cache_hit ?? 0.003) }
  const entree = infNombre(usage?.prompt_tokens) ?? infNombre(usage?.input_tokens)
  const sortie = infNombre(usage?.completion_tokens) ?? infNombre(usage?.output_tokens)
  if (entree == null && sortie == null) return null
  const cache = infNombre(usage?.prompt_cache_hit_tokens) ?? infNombre(usage?.prompt_tokens_details?.cached_tokens) ?? 0
  const missBrut = infNombre(usage?.prompt_cache_miss_tokens)
  const entreeMiss = missBrut != null ? missBrut : Math.max(0, (entree ?? 0) - cache)
  const tokensEntree = entree ?? (entreeMiss + cache)
  const tokensSortie = sortie ?? 0
  return {
    tokens_entree: Math.round(tokensEntree), tokens_sortie: Math.round(tokensSortie), tokens_cache: Math.round(cache),
    cout_usd: (entreeMiss * p.entree + cache * p.cache_hit + tokensSortie * p.sortie) / 1e6,
  }
}

const INF_BASSINS_SQL = `CREATE TABLE IF NOT EXISTS ville_inference_bassins (
  bassin TEXT PRIMARY KEY, appels INTEGER NOT NULL DEFAULT 0, appels_ok INTEGER NOT NULL DEFAULT 0,
  echecs INTEGER NOT NULL DEFAULT 0, attentes INTEGER NOT NULL DEFAULT 0, tokens_entree INTEGER,
  tokens_sortie INTEGER, tokens_cache INTEGER, cout_usd REAL NOT NULL DEFAULT 0, dernier_at INTEGER, maj INTEGER)`
const infTablesPretes = new WeakSet()
function infBassinsTable(db) {
  if (!db || typeof db.prepare !== 'function') return false
  try {
    if (!infTablesPretes.has(db)) { db.prepare(INF_BASSINS_SQL).run(); infTablesPretes.add(db) }
    return true
  } catch { return false }
}
function infEnregistrer(db, bassin, { at = Date.now(), ok = null, attente = false, cout = null } = {}) {
  if (!infBassinsTable(db)) return
  try {
    if (bassin === 'micro') {
      if (attente) {
        db.prepare(`INSERT INTO ville_inference_bassins(bassin,attentes,dernier_at,maj) VALUES('micro',1,?,?)
          ON CONFLICT(bassin) DO UPDATE SET attentes=attentes+1, dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(at, at).run()
      } else {
        const okN = ok ? 1 : 0, koN = ok ? 0 : 1
        db.prepare(`INSERT INTO ville_inference_bassins(bassin,appels,appels_ok,echecs,dernier_at,maj) VALUES('micro',1,?,?,?,?)
          ON CONFLICT(bassin) DO UPDATE SET appels=appels+1, appels_ok=appels_ok+excluded.appels_ok, echecs=echecs+excluded.echecs, dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(okN, koN, at, at).run()
      }
      return
    }
    if (ok && cout) {
      db.prepare(`INSERT INTO ville_inference_bassins(bassin,appels,appels_ok,echecs,tokens_entree,tokens_sortie,tokens_cache,cout_usd,dernier_at,maj)
        VALUES('direction',1,1,0,?,?,?,?,?,?)
        ON CONFLICT(bassin) DO UPDATE SET appels=appels+1, appels_ok=appels_ok+1,
          tokens_entree=COALESCE(tokens_entree,0)+excluded.tokens_entree, tokens_sortie=COALESCE(tokens_sortie,0)+excluded.tokens_sortie,
          tokens_cache=COALESCE(tokens_cache,0)+excluded.tokens_cache, cout_usd=cout_usd+excluded.cout_usd,
          dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(cout.tokens_entree, cout.tokens_sortie, cout.tokens_cache, cout.cout_usd, at, at).run()
    } else {
      const okN = ok ? 1 : 0, koN = ok ? 0 : 1
      db.prepare(`INSERT INTO ville_inference_bassins(bassin,appels,appels_ok,echecs,dernier_at,maj) VALUES('direction',1,?,?,?,?)
        ON CONFLICT(bassin) DO UPDATE SET appels=appels+1, appels_ok=appels_ok+excluded.appels_ok, echecs=echecs+excluded.echecs, dernier_at=excluded.dernier_at, maj=excluded.maj`).bind(okN, koN, at, at).run()
    }
  } catch {}
}
function infLireBassins(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function') return out
  try { for (const r of (db.prepare('SELECT * FROM ville_inference_bassins').all()?.results || [])) out[r.bassin] = r } catch {}
  return out
}

// Mesures réelles par fournisseur et modèle effectivement répondu par bassin.
const infTablesMesures = new WeakSet()
function infMesuresTable(db) {
  if (!db || typeof db.prepare !== 'function') return false
  try {
    if (!infTablesMesures.has(db)) {
      db.prepare(`CREATE TABLE IF NOT EXISTS ville_inference_mesures (
        fournisseur TEXT PRIMARY KEY, bassin TEXT, base_url TEXT, modele TEXT, http INTEGER,
        ok INTEGER NOT NULL DEFAULT 0, modele_repondu TEXT, erreur TEXT, at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
      db.prepare(`CREATE TABLE IF NOT EXISTS ville_inference_effectifs (
        bassin TEXT PRIMARY KEY, fournisseur TEXT, modele TEXT, at INTEGER NOT NULL)`).run()
      infTablesMesures.add(db)
    }
    return true
  } catch { return false }
}
function infMesureEnregistrer(db, { fournisseur, bassin, baseUrl = null, modele = null, http = null, ok = false, modeleRepondu = null, erreur = '', at = Date.now() } = {}) {
  const nom = String(fournisseur || '').trim()
  if (!nom || !infMesuresTable(db)) return
  const code = Number.isFinite(Number(http)) && Number(http) > 0 ? Number(http) : null
  const txt = String(erreur || '').replace(/\s+/g, ' ').trim().slice(0, 240)
  try {
    db.prepare(`INSERT INTO ville_inference_mesures(fournisseur,bassin,base_url,modele,http,ok,modele_repondu,erreur,at,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(fournisseur) DO UPDATE SET bassin=excluded.bassin, base_url=excluded.base_url, modele=excluded.modele,
        http=excluded.http, ok=excluded.ok, modele_repondu=excluded.modele_repondu, erreur=excluded.erreur, at=excluded.at, maj=excluded.maj`)
      .bind(nom, bassin || null, baseUrl || null, modele || null, code, ok ? 1 : 0, modeleRepondu || null, txt, at, at).run()
  } catch {}
}
function infMesuresLire(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return out
  try { for (const r of (db.prepare('SELECT * FROM ville_inference_mesures').all()?.results || [])) out[r.fournisseur] = { ...r, ok: Number(r.ok) === 1, http: r.http == null ? null : Number(r.http) } } catch {}
  return out
}
function infEffectifEnregistrer(db, bassin, { fournisseur, modele, at = Date.now() } = {}) {
  if (!bassin || !fournisseur || !modele || !infMesuresTable(db)) return
  try {
    db.prepare(`INSERT INTO ville_inference_effectifs(bassin,fournisseur,modele,at) VALUES(?,?,?,?)
      ON CONFLICT(bassin) DO UPDATE SET fournisseur=excluded.fournisseur, modele=excluded.modele, at=excluded.at`)
      .bind(bassin, String(fournisseur), String(modele), at).run()
  } catch {}
}
function infEffectifsLire(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return out
  try { for (const r of (db.prepare('SELECT * FROM ville_inference_effectifs').all()?.results || [])) out[r.bassin] = r } catch {}
  return out
}
function infEffectifEffacer(db, bassin = null) {
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return
  try {
    if (bassin) db.prepare('DELETE FROM ville_inference_effectifs WHERE bassin=?').bind(bassin).run()
    else db.prepare('DELETE FROM ville_inference_effectifs').run()
  } catch {}
}
function infModeleNu(modele) {
  return String(modele || '').trim()
    .replace(/^(?:openclaw|idle-city|idle|atlas)\//i, '')
    .replace(/^(?:micro_[a-z0-9-]+|direction)\//i, '')
    .replace(/^atlas\//i, '')
}

export function parseProviders(raw) {
  let data = raw
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return []
    try { data = JSON.parse(text) } catch { return [] }
  }
  if (!Array.isArray(data)) return []
  const out = []
  const seen = new Set()
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const name = String(item.name || '').trim()
    const baseUrl = String(item.baseUrl || '').trim().replace(/\/+$/, '')
    const model = String(item.model || '').trim()
    if (!name || !baseUrl || !model || seen.has(name)) continue
    try {
      const url = new URL(baseUrl)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    } catch { continue }
    const cooldown = Number(item.cooldownSeconds)
    seen.add(name)
    out.push({
      name, baseUrl, model,
      apiKey: item.apiKey == null ? '' : String(item.apiKey),
      cooldownSeconds: Number.isFinite(cooldown) && cooldown > 0 ? cooldown : DEFAULT_COOLDOWN_SECONDS,
    })
  }
  return out
}

export function providersFromEnv(env = globalThis.process?.env || {}) {
  return parseProviders(env?.IDLE_INFERENCE_PROVIDERS)
}

function completionsUrl(baseUrl) {
  return /\/chat\/completions$/i.test(baseUrl) ? baseUrl : baseUrl + '/chat/completions'
}

function errorDetailFromBody(raw, json) {
  if (json && typeof json === 'object') {
    const e = json.error
    if (typeof e === 'string' && e.trim()) return e.trim()
    if (e && typeof e === 'object' && typeof e.message === 'string' && e.message.trim()) return e.message.trim()
    if (typeof json.message === 'string' && json.message.trim()) return json.message.trim()
  }
  const text = String(raw || '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 180) : ''
}

function parseDurationMs(text) {
  let total = 0
  let matched = false
  const rest = text.replace(/(\d+(?:\.\d+)?)\s*(ms|s|m|h)/gi, (_, num, unit) => {
    matched = true
    total += Number(num) * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[unit.toLowerCase()])
    return ''
  })
  return matched && !rest.trim() && Number.isFinite(total) ? Math.round(total) : null
}

function parseResetValue(raw, nowMs) {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (!text) return null
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text)
    if (!Number.isFinite(n)) return null
    if (n > 1e12) return Math.max(0, Math.round(n - nowMs))
    if (n > 1e9) return Math.max(0, Math.round(n * 1000 - nowMs))
    return Math.max(0, Math.round(n * 1000))
  }
  const duration = parseDurationMs(text)
  if (duration !== null) return duration
  const date = Date.parse(text)
  if (Number.isFinite(date)) return Math.max(0, Math.round(date - nowMs))
  return null
}

function retryDelayMs(response, json, nowMs) {
  const header = name => {
    try { return response?.headers?.get?.(name) ?? null } catch { return null }
  }
  for (const name of ['retry-after', 'x-ratelimit-reset', 'ratelimit-reset', 'x-rate-limit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens']) {
    const ms = parseResetValue(header(name), nowMs)
    if (ms !== null && ms > 0) return ms
  }
  for (const value of [json?.retry_after, json?.retryAfter, json?.reset_at, json?.resets_at, json?.error?.retry_after, json?.error?.retryAfter, json?.error?.resets_at]) {
    const ms = parseResetValue(value, nowMs)
    if (ms !== null && ms > 0) return ms
  }
  return null
}

function readContent(data) {
  const choice = data?.choices?.[0]
  const message = choice?.message
  let content = message?.content
  if (Array.isArray(content)) content = content.map(part => typeof part === 'string' ? part : (part?.text ?? part?.content ?? '')).filter(Boolean).join('\n')
  if ((content == null || content === '') && typeof choice?.text === 'string') content = choice.text
  if ((content == null || content === '') && typeof data?.output_text === 'string') content = data.output_text
  // Un tour d'outil peut n'avoir aucun texte : seuls les appels de fonctions comptent.
  const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls.filter(t => t && (t.function?.name || t.name)) : []
  if (Array.isArray(content)) content = content.map(part => typeof part === 'string' ? part : (part?.text ?? part?.content ?? '')).filter(Boolean).join('\n')
  if (typeof content === 'string' && content.trim()) return content
  return toolCalls.length ? '[tool_calls]' : ''
}

// Les modèles à raisonnement (deepseek-flash) écrivent d'abord dans reasoning_content.
// Un contenu final vide avec finish_reason « length » ou un raisonnement présent signifie
// que le quota de sortie a été mangé par le raisonnement : on relance une fois plus large.
const DIRECTION_MIN_RETRY_TOKENS = 8000
function readReasoning(data) {
  const choice = data?.choices?.[0]
  const message = choice?.message
  let reasoning = message?.reasoning_content ?? message?.reasoning ?? choice?.reasoning_content ?? data?.reasoning_content
  if (Array.isArray(reasoning)) reasoning = reasoning.map(part => typeof part === 'string' ? part : (part?.text ?? '')).filter(Boolean).join('')
  return typeof reasoning === 'string' ? reasoning.trim() : ''
}
function finishReason(data) {
  return String(data?.choices?.[0]?.finish_reason || '').trim().toLowerCase()
}

async function writeDecisionJournal(db, { at, action, de, vers, raison }) {
  if (!db || typeof db.prepare !== 'function') return
  try {
    const iso = new Date(at).toISOString()
    const ancien = de || 'aucun'
    const titre = action === 'retour_fournisseur' ? 'Retour de fournisseur' : 'Bascule de fournisseur'
    const motif = `${titre} le ${iso} : ${ancien} → ${vers} — ${raison}.`.slice(0, 800)
    const declencheur = JSON.stringify({ de: de || null, vers, raison })
    const avant = JSON.stringify({ fournisseur: de || null })
    const apres = JSON.stringify({ fournisseur: vers })
    const effet = JSON.stringify({ de: de || null, vers, raison })
    db.prepare(`INSERT INTO ville_autonomie_decisions
      (cycle,at,acteur,acteur_nom,categorie,bureau,action,cible,cible_label,motif,declencheur,avant,apres,effet,statut,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(null, at, 'systeme', 'Inférence', 'evolution', null, action, vers, `${ancien} → ${vers}`, motif, declencheur, avant, apres, effet, 'appliquee', at)
      .run()
  } catch {}
}

// ── Console de pilotage : coffre en base, fournisseurs, modèles et gateway ──
const infConsolePretes = new WeakSet()
async function infExec(db, sqlText, ...params) { return await db.prepare(sqlText).bind(...params).run() }
async function infAll(db, sqlText, ...params) { try { return (await db.prepare(sqlText).bind(...params).all())?.results || [] } catch { return [] } }
async function infOne(db, sqlText, ...params) { try { return (await db.prepare(sqlText).bind(...params).first()) || null } catch { return null } }
async function infColonnes(db, table) { const rows = await infAll(db, 'PRAGMA table_info(' + table + ')'); return new Set(rows.map(r => r.name)) }
async function infAjouterColonne(db, table, col, type) { const cols = await infColonnes(db, table); if (!cols.has(col)) await infExec(db, `ALTER TABLE ${table} ADD COLUMN ${col} ${type}`) }

export async function infAssurerTablesConsole(db) {
  if (!db || typeof db.prepare !== 'function') return false
  if (infConsolePretes.has(db)) return true
  try {
    await infExec(db, `CREATE TABLE IF NOT EXISTS ville_cles_coffre (id INTEGER PRIMARY KEY AUTOINCREMENT, fournisseur TEXT NOT NULL, portee TEXT, libelle TEXT, empreinte TEXT, statut TEXT NOT NULL DEFAULT 'non_configure', at INTEGER NOT NULL, maj INTEGER NOT NULL)`)
    await infAjouterColonne(db, 'ville_cles_coffre', 'secret_chiffre', 'TEXT')
    await infExec(db, `CREATE TABLE IF NOT EXISTS ville_coffre_meta (cle TEXT PRIMARY KEY, valeur TEXT)`)
    await infExec(db, `CREATE TABLE IF NOT EXISTS ville_inference_fournisseurs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, base_url TEXT NOT NULL, modele TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'gratuit', prix_entree REAL, prix_sortie REAL, prix_cache REAL,
      cooldown_seconds INTEGER NOT NULL DEFAULT 60, actif INTEGER NOT NULL DEFAULT 1,
      dernier_test_ok INTEGER, dernier_test_at INTEGER, dernier_test_detail TEXT,
      at INTEGER NOT NULL, maj INTEGER NOT NULL)`)
    await infExec(db, `CREATE TABLE IF NOT EXISTS ville_inference_modeles (
      bassin TEXT PRIMARY KEY, fournisseur_id INTEGER, modele TEXT, maj INTEGER NOT NULL)`)
    await infExec(db, `CREATE TABLE IF NOT EXISTS ville_gateway_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT, ok INTEGER NOT NULL DEFAULT 1, auteur TEXT)`)
    infConsolePretes.add(db)
    return true
  } catch { return false }
}

async function infCleMaitre(db) {
  let row = await infOne(db, "SELECT valeur FROM ville_coffre_meta WHERE cle='maitre'")
  if (!row?.valeur) {
    await infExec(db, "INSERT OR IGNORE INTO ville_coffre_meta(cle,valeur) VALUES('maitre',?)", randomBytes(32).toString('hex'))
    row = await infOne(db, "SELECT valeur FROM ville_coffre_meta WHERE cle='maitre'")
  }
  return Buffer.from(String(row?.valeur || ''), 'hex')
}
async function infChiffrer(db, texte) {
  const key = await infCleMaitre(db)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const chiffre = Buffer.concat([cipher.update(String(texte), 'utf8'), cipher.final()])
  return 'v1.' + iv.toString('base64url') + '.' + cipher.getAuthTag().toString('base64url') + '.' + chiffre.toString('base64url')
}
async function infDechiffrer(db, stocke) {
  try {
    const m = /^v1\.([^.]+)\.([^.]+)\.([^.]+)$/.exec(String(stocke || ''))
    if (!m) return ''
    const key = await infCleMaitre(db)
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(m[1], 'base64url'))
    decipher.setAuthTag(Buffer.from(m[2], 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(m[3], 'base64url')), decipher.final()]).toString('utf8')
  } catch { return '' }
}
function infEmpreinte(slug, cle) { return createHash('sha256').update(`inference:${slug}:${cle}`).digest('hex') }
async function infCoffreLireCle(db, slug) {
  const row = await infOne(db, "SELECT secret_chiffre FROM ville_cles_coffre WHERE fournisseur=? AND portee='inference' ORDER BY id DESC LIMIT 1", slug)
  return row?.secret_chiffre ? await infDechiffrer(db, row.secret_chiffre) : ''
}
async function infCoffreEcrireCle(db, slug, nom, cle, at) {
  const empreinte = infEmpreinte(slug, cle)
  const chiffre = await infChiffrer(db, cle)
  const row = await infOne(db, "SELECT id FROM ville_cles_coffre WHERE fournisseur=? AND portee='inference' ORDER BY id DESC LIMIT 1", slug)
  if (row) await infExec(db, "UPDATE ville_cles_coffre SET libelle=?, empreinte=?, secret_chiffre=?, statut='configure', maj=? WHERE id=?", nom, empreinte, chiffre, at, row.id)
  else await infExec(db, "INSERT INTO ville_cles_coffre(fournisseur,portee,libelle,empreinte,statut,at,maj,secret_chiffre) VALUES(?,?,?,?,?,?,?,?)", slug, 'inference', nom, empreinte, 'configure', at, at, chiffre)
  return empreinte
}
function infTexte(v, max = 200) { return String(v ?? '').trim().slice(0, max) }
function infSlugify(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'fournisseur' }
function infValiderBaseUrl(raw) {
  const s = infTexte(raw, 500).replace(/\/+$/, '')
  if (!s) return { error: 'Base URL requise.' }
  let u
  try { u = new URL(s) } catch { return { error: 'Base URL invalide.' } }
  if (!['http:', 'https:'].includes(u.protocol)) return { error: 'Base URL http(s) requise.' }
  if (u.username || u.password || u.search || u.hash) return { error: 'Base URL sans identifiants, requête ni fragment.' }
  return { value: s }
}
function infNombrePrix(v) { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null }
function infVueFournisseur(row) {
  if (!row) return null
  const cleConfiguree = Boolean(row.cle_empreinte) && row.cle_statut === 'configure'
  return {
    id: row.id, slug: row.slug, nom: row.nom, base_url: row.base_url, modele: row.modele, type: row.type,
    prix_usd_par_million_tokens: { entree: row.prix_entree ?? null, sortie: row.prix_sortie ?? null, cache_hit: row.prix_cache ?? null },
    cooldown_seconds: Number(row.cooldown_seconds) || DEFAULT_COOLDOWN_SECONDS, actif: Number(row.actif) !== 0,
    cle_configuree: cleConfiguree, cle_empreinte: row.cle_empreinte ? String(row.cle_empreinte).slice(0, 12) + '…' : null,
    etat: cleConfiguree ? 'configure' : 'sans_cle',
    dernier_test: row.dernier_test_at ? { ok: Number(row.dernier_test_ok) === 1, at: Number(row.dernier_test_at), detail: row.dernier_test_detail || '' } : null,
    at: row.at, maj: row.maj,
  }
}
const INF_SELECT_FOURNISSEURS = `SELECT f.*, c.empreinte AS cle_empreinte, c.statut AS cle_statut
  FROM ville_inference_fournisseurs f
  LEFT JOIN ville_cles_coffre c ON c.id = (SELECT MAX(id) FROM ville_cles_coffre WHERE fournisseur=f.slug AND portee='inference')`
async function infRowsFournisseurs(db) {
  await infAssurerTablesConsole(db)
  return await infAll(db, INF_SELECT_FOURNISSEURS + ' ORDER BY f.id')
}
async function infLigneFournisseur(db, id) { return await infOne(db, INF_SELECT_FOURNISSEURS + ' WHERE f.id=?', id) }
async function infLigneFournisseurSlug(db, slug) { return await infOne(db, INF_SELECT_FOURNISSEURS + ' WHERE f.slug=?', slug) }

function infCatalogue(cfg, env) {
  const out = []
  const dirCfg = cfg?.bassins?.direction?.fournisseur
  if (dirCfg?.nom) out.push({
    slug: infSlugify(dirCfg.nom), nom: dirCfg.libelle || dirCfg.nom, type: 'payant', base_url: dirCfg.baseUrl || '', modele: dirCfg.model || '',
    modele_servi: dirCfg.modele_servi || null, prix_usd_par_million_tokens: dirCfg.prix_usd_par_million_tokens || {},
  })
  for (const nom of (Array.isArray(cfg?.bassins?.micro?.fournisseurs_gratuits) ? cfg.bassins.micro.fournisseurs_gratuits : [])) {
    const p = providersFromEnv(env).find(x => x.name.toLowerCase() === String(nom).toLowerCase())
    out.push({ slug: infSlugify(nom), nom: String(nom), type: 'gratuit', base_url: p?.baseUrl || '', modele: p?.model || '', prix_usd_par_million_tokens: { entree: 0, sortie: 0, cache_hit: 0 } })
  }
  for (const p of providersFromEnv(env)) if (!out.some(x => x.slug === infSlugify(p.name))) out.push({ slug: infSlugify(p.name), nom: p.name, type: 'gratuit', base_url: p.baseUrl, modele: p.model, prix_usd_par_million_tokens: { entree: 0, sortie: 0, cache_hit: 0 } })
  return out
}

function infTexteReponse(data) {
  const choice = data?.choices?.[0], msg = choice?.message
  let content = msg?.content
  if (Array.isArray(content)) content = content.map(part => typeof part === 'string' ? part : (part?.text ?? '')).filter(Boolean).join('\n')
  if ((content == null || content === '') && typeof choice?.text === 'string') content = choice.text
  if ((content == null || content === '') && typeof data?.output_text === 'string') content = data.output_text
  return typeof content === 'string' ? content.trim() : ''
}
async function infAppelCourt({ baseUrl, modele, cle, fetchImpl = globalThis.fetch, timeoutMs = 15000, maxTokens = 16 } = {}) {
  const started = Date.now()
  if (!baseUrl || !modele) return { ok: false, reponse: null, erreur: 'Base URL et modèle requis.', ms: 0 }
  const headers = { 'content-type': 'application/json' }
  if (cle) headers.authorization = 'Bearer ' + cle
  let response
  try {
    response = await fetchImpl(completionsUrl(baseUrl), {
      method: 'POST', redirect: 'error', headers, signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 15000)),
      body: JSON.stringify({ model: modele, messages: [{ role: 'user', content: 'Réponds uniquement : OK' }], max_tokens: Math.max(1, Number(maxTokens) || 16), stream: false }),
    })
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    return { ok: false, reponse: null, erreur: timedOut ? 'Délai dépassé.' : 'Erreur réseau.', ms: Date.now() - started }
  }
  const raw = await response.text().catch(() => '')
  let data = null; try { data = raw ? JSON.parse(raw) : null } catch {}
  if (!response.ok) {
    const detail = errorDetailFromBody(raw, data)
    return { ok: false, reponse: null, http: response.status, erreur: `HTTP ${response.status}${detail ? ' — ' + detail.slice(0, 160) : ''}`, ms: Date.now() - started }
  }
  const texte = infTexteReponse(data)
  if (!texte) return { ok: false, reponse: null, http: response.status, erreur: 'Réponse vide ou illisible.', ms: Date.now() - started }
  return { ok: true, reponse: texte.slice(0, 300), modele: String(data?.model || modele).slice(0, 120), http: response.status, ms: Date.now() - started }
}
export async function infCompterFournisseurs(db) {
  await infAssurerTablesConsole(db)
  const row = await infOne(db, 'SELECT COUNT(*) AS n FROM ville_inference_fournisseurs WHERE actif=1')
  return Number(row?.n) || 0
}

export function createProviderGateway({ providers, db = null, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS, config = null, env = globalThis.process?.env || {}, direction } = {}) {
  const list = parseProviders(providers)
  const dirBrut = direction !== undefined ? direction : config?.bassins?.direction?.fournisseur
  let dir = null
  if (dirBrut && typeof dirBrut === 'object') {
    const baseUrl = String(dirBrut.baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '')
    const model = String(dirBrut.model || 'deepseek-flash').trim()
    try {
      const u = new URL(baseUrl)
      if ((u.protocol === 'http:' || u.protocol === 'https:') && model) {
        dir = {
          name: String(dirBrut.nom || 'deepseek').trim() || 'deepseek',
          libelle: String(dirBrut.libelle || 'DeepSeek officiel'),
          baseUrl, model,
          cleEnv: String(dirBrut.cle_env || 'DEEPSEEK_API_KEY').trim() || 'DEEPSEEK_API_KEY',
          cle: String(dirBrut.cle || '').trim(),
          modele_servi: dirBrut.modele_servi || null,
          source: dirBrut.source || null,
          prix: dirBrut.prix_usd_par_million_tokens || dirBrut.prix || {},
        }
      }
    } catch { dir = null }
  }
  if (!list.length && !dir) return null
  infBassinsTable(db)
  const state = list.map(p => ({ ...p, coolUntil: 0, down: false, lastReason: null }))
  const providerUrl = new Map(state.map(p => [p.name, completionsUrl(p.baseUrl)]))
  let active = null

  async function callProvider(p, { messages, options }) {
    const startedAt = now()
    const headers = { 'content-type': 'application/json' }
    if (p.apiKey) headers.authorization = 'Bearer ' + p.apiKey
    const model = String(options?.model || '').trim() || p.model
    const body = { model, messages, max_tokens: Math.max(256, Number(options?.maxTokens ?? globalThis.process?.env?.IDLE_GATEWAY_MAX_TOKENS) || DEFAULT_MAX_TOKENS) }
    if (typeof options?.session === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(options.session)) body.user = options.session
    if (Array.isArray(options?.tools) && options.tools.length) { body.tools = options.tools; if (options.tool_choice) body.tool_choice = options.tool_choice }
    let response
    try {
      response = await fetchImpl(providerUrl.get(p.name), {
        method: 'POST', redirect: 'error', headers,
        signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)),
        body: JSON.stringify(body),
      })
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      return { ok: false, quota: false, http: null, short: timedOut ? 'délai dépassé' : 'erreur réseau' }
    }
    if (!response || !response.ok) {
      const status = Number(response?.status) || 0
      let raw = ''
      try { raw = await response.text() } catch {}
      let json = null
      try { json = raw ? JSON.parse(raw) : null } catch {}
      const detail = errorDetailFromBody(raw, json)
      if (status === 429 || status === 402) {
        const short = status === 429 ? 'HTTP 429 (quota épuisé)' : 'HTTP 402 (crédit épuisé)'
        const hinted = retryDelayMs(response, json, startedAt)
        const cooldownMs = hinted && hinted > 0 ? Math.min(hinted, MAX_COOLDOWN_MS) : Math.round(p.cooldownSeconds * 1000)
        return { ok: false, quota: true, http: status || null, short, cooldownMs, detail }
      }
      const short = status === 401 ? 'HTTP 401 (clé refusée)' : status === 403 ? 'HTTP 403 (clé refusée)'
        : status >= 500 ? `HTTP ${status} (erreur serveur)` : `HTTP ${status || '?'}`
      return { ok: false, quota: false, http: status || null, short, detail }
    }
    let raw = ''
    let data = null
    try {
      raw = await response.text()
      data = JSON.parse(raw)
    } catch {
      return { ok: false, quota: false, http: response.status || null, short: 'réponse illisible' }
    }
    if (!readContent(data)) return { ok: false, quota: false, http: response.status || null, short: 'réponse illisible' }
    return { ok: true, data, model, http: response.status || 200, modeleRepondu: String(data?.model || model) }
  }

  async function executerMicro(messages, options = {}, { de: deInitial = null, motif: motifInitial = '', bassinEffectif = 'micro' } = {}) {
    const nowMs = now()
    if (!state.length) {
      infEnregistrer(db, 'micro', { at: nowMs, attente: true })
      return { ok: false, status: 503, exhausted: true, message: 'tous les fournisseurs sont épuisés — bassin micro en attente : aucun fournisseur gratuit configuré (IDLE_INFERENCE_PROVIDERS), aucun repli sur le bassin payant.' }
    }
    const cooling = state.filter(p => p.coolUntil > nowMs)
    const eligible = state.filter(p => p.coolUntil <= nowMs)
    if (!eligible.length) {
      const attente = Math.max(1, Math.ceil((Math.min(...state.map(p => p.coolUntil)) - nowMs) / 1000))
      infEnregistrer(db, 'micro', { at: nowMs, attente: true })
      const cause = deInitial && motifInitial ? `${deInitial} : ${motifInitial} ; ` : ''
      return { ok: false, status: 503, exhausted: true, message: `tous les fournisseurs sont épuisés — ${cause}en repos encore ${attente} s (${cooling.map(p => `${p.name} : ${p.lastReason || 'en repos'}`).join(', ')}) · bassin micro en attente, aucun repli sur le bassin payant` }
    }
    const failures = []
    for (const p of eligible) {
      const result = await callProvider(p, { messages, options })
      const at = now()
      infEnregistrer(db, 'micro', { at, ok: result.ok })
      infMesureEnregistrer(db, { fournisseur: p.name, bassin: 'micro', baseUrl: p.baseUrl, modele: p.model, http: result.http ?? null, ok: result.ok, modeleRepondu: result.modeleRepondu || null, erreur: result.ok ? '' : (result.short || result.detail || ''), at })
      if (result.ok) {
        const wasDown = p.down
        const previous = active
        active = p.name
        p.coolUntil = 0
        p.down = false
        const modele = result.model || p.model
        infEffectifEnregistrer(db, bassinEffectif, { fournisseur: p.name, modele, at })
        if (deInitial) {
          const details = [motifInitial || 'fournisseur précédent en échec']
          for (const f of failures) details.push(`${f.name} : ${f.short}`)
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: deInitial, vers: p.name, raison: details.join(' ; ') })
        } else if (wasDown) {
          const de = previous && previous !== p.name ? previous : (previous || p.name)
          const raison = `${p.name} de nouveau disponible${p.lastReason ? ` (après ${p.lastReason})` : ''}`
          p.lastReason = null
          await writeDecisionJournal(db, { at, action: 'retour_fournisseur', de, vers: p.name, raison })
        } else if (previous && previous !== p.name) {
          const first = failures[0]
          const raison = first ? `${first.short}${first.cooldownMs ? `, repos ${Math.round(first.cooldownMs / 1000)} s` : ''}` : 'fournisseur actif changé'
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: previous, vers: p.name, raison })
        } else if (!previous && failures.length) {
          const first = failures[0]
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: first.name, vers: p.name, raison: `${first.short}${first.cooldownMs ? `, repos ${Math.round(first.cooldownMs / 1000)} s` : ''}` })
        }
        const data = result.data && typeof result.data === 'object' ? result.data : {}
        return { ok: true, data, model: `${p.name}/${modele}` }
      }
      p.down = true
      p.lastReason = result.short
      if (result.quota) p.coolUntil = now() + (result.cooldownMs || Math.round(p.cooldownSeconds * 1000))
      failures.push({ name: p.name, short: result.short, cooldownMs: result.quota ? (result.cooldownMs || Math.round(p.cooldownSeconds * 1000)) : 0 })
    }
    const pieces = []
    if (deInitial && motifInitial) pieces.push(`${deInitial} : ${motifInitial}`)
    for (const f of failures) pieces.push(`${f.name} : ${f.short}${f.cooldownMs ? `, repos ${Math.round(f.cooldownMs / 1000)} s` : ''}`)
    for (const p of cooling) pieces.push(`${p.name} : en repos (${p.lastReason || 'quota'})`)
    return { ok: false, status: 503, exhausted: true, message: `tous les fournisseurs sont épuisés — ${pieces.join(' ; ') || 'aucun fournisseur disponible'} · bassin micro en attente, aucun repli sur le bassin payant` }
  }

  async function appelerDirection(messages, options = {}) {
    const modelDir = String(options?.model || '').trim() || dir?.model || ''
    const cle = dir ? String(dir.cle || env?.[dir.cleEnv] || '').trim() : ''
    let dirFail = null
    if (!dir) {
      dirFail = { short: 'Bassin direction non configuré.', http: null, detail: '', cleAbsente: true }
    } else if (!cle) {
      dirFail = { short: `Bassin direction indisponible : clé payante absente (${dir.cleEnv}).`, http: null, detail: '', cleAbsente: true }
      infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: null, ok: false, erreur: 'clé payante absente', at: now() })
    } else {
      const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + cle }
      let maxTokens = Math.max(256, Number(options?.maxTokens ?? globalThis.process?.env?.IDLE_GATEWAY_MAX_TOKENS) || DEFAULT_MAX_TOKENS)
      let relance = false
      let aRaisonne = false
      while (true) {
        const body = { model: modelDir, messages, max_tokens: maxTokens }
        if (typeof options?.session === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(options.session)) body.user = options.session
        if (Array.isArray(options?.tools) && options.tools.length) { body.tools = options.tools; if (options.tool_choice) body.tool_choice = options.tool_choice }
        let response
        try {
          response = await fetchImpl(completionsUrl(dir.baseUrl), {
            method: 'POST', redirect: 'error', headers,
            signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)),
            body: JSON.stringify(body),
          })
        } catch (error) {
          const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
          const short = timedOut ? 'délai dépassé' : 'erreur réseau'
          const at = now()
          infEnregistrer(db, 'direction', { at, ok: false })
          infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: null, ok: false, erreur: short, at })
          dirFail = { short, http: null, detail: '', cleAbsente: false }
          break
        }
        if (!response || !response.ok) {
          const status = Number(response?.status) || 0
          let raw = ''
          try { raw = await response.text() } catch {}
          let json = null
          try { json = raw ? JSON.parse(raw) : null } catch {}
          const detail = errorDetailFromBody(raw, json)
          const short = status === 401 || status === 403 ? `HTTP ${status} (clé refusée)`
            : status === 402 ? 'HTTP 402 (crédit épuisé)' : status === 429 ? 'HTTP 429 (quota épuisé)'
            : status >= 500 ? `HTTP ${status} (erreur serveur)` : `HTTP ${status || '?'}`
          const at = now()
          infEnregistrer(db, 'direction', { at, ok: false })
          infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: status || null, ok: false, erreur: `${short}${detail ? ' — ' + detail : ''}`, at })
          dirFail = { short, http: status || null, detail, cleAbsente: false }
          break
        }
        let raw = ''
        let data = null
        try { raw = await response.text(); data = JSON.parse(raw) } catch {
          if (!relance) {
            relance = true
            const next = Math.min(64000, Math.max(DIRECTION_MIN_RETRY_TOKENS, maxTokens * 2))
            maxTokens = Math.max(next, maxTokens + 1)
            continue
          }
          const at = now()
          infEnregistrer(db, 'direction', { at, ok: false })
          const why = `réponse illisible après relance (max_tokens ${maxTokens})`
          infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: response?.status || null, ok: false, erreur: why, at })
          dirFail = { short: why, http: response?.status || null, detail: '', cleAbsente: false }
          break
        }
        if (!readContent(data)) {
          const reasoned = Boolean(readReasoning(data))
          if (reasoned) aRaisonne = true
          const truncated = finishReason(data) === 'length'
          if (!relance && (truncated || reasoned)) {
            relance = true
            const next = Math.min(64000, Math.max(DIRECTION_MIN_RETRY_TOKENS, maxTokens * 2))
            maxTokens = Math.max(next, maxTokens + 1)
            continue
          }
          const at = now()
          infEnregistrer(db, 'direction', { at, ok: false })
          const why = aRaisonne
            ? `raisonnement sans contenu final${relance ? ' après relance' : ''} (max_tokens ${maxTokens})`
            : truncated ? `sortie tronquée sans contenu final (max_tokens ${maxTokens})` : 'réponse vide'
          infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: response?.status || null, ok: false, erreur: why, at })
          dirFail = { short: why, http: response?.status || null, detail: '', cleAbsente: false }
          break
        }
        const at = now()
        const cout = coutDirectionUsd(data?.usage, dir.prix)
        infEnregistrer(db, 'direction', { at, ok: true, cout })
        infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: response.status || 200, ok: true, modeleRepondu: String(data?.model || modelDir), at })
        infEffectifEnregistrer(db, 'direction', { fournisseur: dir.name, modele: modelDir, at })
        return Response.json({ ...data, model: `${dir.name}/${modelDir}` })
      }
    }
    if (state.length) {
      const repli = await executerMicro(messages, { ...options, model: undefined }, {
        de: dir?.name || 'direction',
        motif: `${dirFail.short}${dirFail.detail ? ' — ' + dirFail.detail : ''}`,
        bassinEffectif: 'direction',
      })
      if (repli.ok) return Response.json({ ...repli.data, model: repli.model })
      return Response.json({ error: { message: repli.message, type: 'providers_exhausted' } }, { status: 503 })
    }
    if (dirFail.cleAbsente) {
      const msg = dir ? dirFail.short : 'Bassin direction non configuré.'
      return Response.json({ error: { message: msg, type: 'direction_indisponible' } }, { status: 503 })
    }
    const suffixe = dirFail.detail ? ' — ' + dirFail.detail : ''
    return Response.json({ error: { message: `bassin direction (${modelDir}) : ${dirFail.short}${suffixe}`, type: 'direction_error' } }, { status: 502 })
  }

  async function appelerMicro(messages, options = {}) {
    const res = await executerMicro(messages, options)
    if (res.ok) return Response.json({ ...res.data, model: res.model })
    return Response.json({ error: { message: res.message, type: 'providers_exhausted' } }, { status: 503 })
  }

  async function infosAgent(id) {
    if (!id || !db || typeof db.prepare !== 'function') return null
    try {
      const row = await db.prepare('SELECT data,model FROM ville_personnages WHERE id=?').bind(id).first()
      if (!row?.data) return null
      const d = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
      return {
        role: d?.role || '', chef: d?.chef === true, kind: d?.kind || '',
        bassin: d?.bassin === 'direction' || d?.bassin === 'micro' ? d.bassin : null,
        model: row.model && row.model !== 'auto' ? String(row.model) : '',
      }
    } catch { return null }
  }

  async function gateway(profile, messages, options = {}) {
    const id = typeof options?.agent === 'string' ? options.agent.trim() : ''
    const infos = id ? await infosAgent(id) : null
    const bassin = infos?.bassin || bassinPourAgent({ id, ...(infos || {}) }, config)
    const opts = { ...options }
    if (!opts.model && infos?.model) opts.model = infos.model
    if (bassin === 'direction') return appelerDirection(messages, opts)
    return appelerMicro(messages, opts)
  }

  gateway.status = () => {
    const nowMs = now()
    const couts = infLireBassins(db)
    const mesures = infMesuresLire(db)
    const effectifs = infEffectifsLire(db)
    const vueMesure = nom => {
      const m = nom ? mesures[nom] : null
      return m ? { ok: m.ok, http: m.http ?? null, at: m.at, modele: m.modele || null, modele_repondu: m.modele_repondu || null, erreur: m.erreur || '' } : null
    }
    return {
      active,
      providers: state.map(p => ({ name: p.name, model: p.model, cooling: p.coolUntil > nowMs, cooldownUntil: p.coolUntil || null, lastReason: p.lastReason || null, mesure: vueMesure(p.name) })),
      allCooling: state.length > 0 && state.every(p => p.coolUntil > nowMs),
      bassins: {
        direction: {
          disponible: Boolean(dir && String(dir.cle || env?.[dir.cleEnv] || '').trim()), fournisseur: dir?.name || null, modele: dir?.model || null,
          modele_effectif: effectifs.direction?.modele || dir?.model || null,
          libelle: dir?.libelle || null, base_url: dir?.baseUrl || null, prix: dir?.prix || null, modele_servi: dir?.modele_servi || null, source: dir?.source || null,
          cle_env: dir?.cleEnv || 'DEEPSEEK_API_KEY', appels: Number(couts.direction?.appels) || 0, cout_usd: Number(couts.direction?.cout_usd) || 0,
          mesure: vueMesure(dir?.name),
        },
        micro: {
          fournisseurs: state.map(p => p.name), en_repos: state.filter(p => p.coolUntil > nowMs).map(p => p.name),
          en_attente: !state.length || state.every(p => p.coolUntil > nowMs),
          modele_effectif: effectifs.micro?.modele || state[0]?.model || null,
          appels_gratuits: Number(couts.micro?.appels) || 0, attentes: Number(couts.micro?.attentes) || 0,
          mesures: Object.fromEntries(state.map(p => [p.name, vueMesure(p.name)])),
        },
      },
    }
  }
  return gateway
}

export function createGatewayRuntime(options = {}) {
  const db = options.db || null
  const env = options.env || globalThis.process?.env || {}
  const cfg = options.config !== undefined ? options.config : loadInferenceConfig()
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let legacy = typeof options.legacy === 'function' ? options.legacy : null
  let actif = null
  let routeInference = false
  let generation = 0
  let dernierRechargement = null
  let source = 'aucun'
  let snapshot = { direction: null, micro: [], fournisseurs: [] }
  let dernierDetail = ''
  let pourOpenClaw = { direction: null, micro: [] }
  let effectifs = {}
  let ciblesSonde = { direction: null, micro: [] }
  const notifier = async () => { if (typeof options.onChange === 'function') { try { await options.onChange(runtime) } catch {} } }

  const ctx = { db, env, cfg, fetchImpl, now, timeoutMs }

  async function journaliser(action, detail, ok = true, auteur = 'systeme') {
    if (!db) return
    await infAssurerTablesConsole(db)
    await infExec(db, 'INSERT INTO ville_gateway_journal(at,action,detail,ok,auteur) VALUES(?,?,?,?,?)',
      now(), infTexte(action, 80), infTexte(detail, 600), ok ? 1 : 0, infTexte(auteur || 'systeme', 60))
  }
  async function journalRecent(limit = 30) {
    if (!db) return []
    await infAssurerTablesConsole(db)
    return (await infAll(db, 'SELECT * FROM ville_gateway_journal ORDER BY id DESC LIMIT ?', limit)).map(r => ({ ...r, ok: Number(r.ok) === 1 }))
  }

  async function construire() {
    let rows = []
    if (db) {
      await infAssurerTablesConsole(db)
      rows = await infRowsFournisseurs(db)
    }
    const rowsPourChoix = db ? rows : []
    const actifs = rowsPourChoix.filter(r => Number(r.actif) !== 0)
    const libres = actifs.filter(r => r.type === 'gratuit')
    const payants = actifs.filter(r => r.type === 'payant')
    const selects = db ? await infAll(db, 'SELECT * FROM ville_inference_modeles') : []
    const selDir = selects.find(s => s.bassin === 'direction') || null
    const selMicro = selects.find(s => s.bassin === 'micro') || null
    const dirCfg = cfg?.bassins?.direction?.fournisseur || null
    const cleEnvDefaut = String(dirCfg?.cle_env || 'DEEPSEEK_API_KEY')
    let direction = null
    const selDirRow = selDir?.fournisseur_id ? payants.find(r => Number(r.id) === Number(selDir.fournisseur_id)) : null
    const slugDefaut = infSlugify(dirCfg?.nom || 'deepseek')
    const baseDeepseek = payants.find(r => r.slug === slugDefaut) || payants.find(r => /deepseek/i.test(r.slug + ' ' + r.nom)) || (payants.length === 1 ? payants[0] : null)
    if (selDirRow) {
      const cle = await infCoffreLireCle(db, selDirRow.slug)
      direction = {
        nom: selDirRow.slug, libelle: selDirRow.nom, baseUrl: selDirRow.base_url,
        model: infTexte(selDir?.modele || selDirRow.modele, 120) || selDirRow.modele, cleEnv: cleEnvDefaut, cle,
        source: 'base', modele_servi: dirCfg?.modele_servi || null,
        prix_usd_par_million_tokens: { entree: selDirRow.prix_entree ?? 0.15, sortie: selDirRow.prix_sortie ?? 0.60, cache_hit: selDirRow.prix_cache ?? 0.003 },
      }
    } else if (dirCfg || baseDeepseek) {
      const cleBase = baseDeepseek ? await infCoffreLireCle(db, baseDeepseek.slug) : ''
      const cleEnv = String(env?.[cleEnvDefaut] || '').trim()
      direction = {
        nom: baseDeepseek?.slug || slugDefaut, libelle: baseDeepseek?.nom || dirCfg?.libelle || 'DeepSeek officiel',
        baseUrl: baseDeepseek?.base_url || dirCfg?.baseUrl || 'https://api.deepseek.com',
        model: baseDeepseek?.modele || dirCfg?.model || 'deepseek-flash',
        cleEnv, cle: cleBase || cleEnv, source: cleBase ? 'base' : cleEnv ? 'environnement' : 'aucune',
        modele_servi: dirCfg?.modele_servi || null,
        prix_usd_par_million_tokens: baseDeepseek
          ? { entree: baseDeepseek.prix_entree ?? 0.15, sortie: baseDeepseek.prix_sortie ?? 0.60, cache_hit: baseDeepseek.prix_cache ?? 0.003 }
          : (dirCfg?.prix_usd_par_million_tokens || { entree: 0.15, sortie: 0.60, cache_hit: 0.003 }),
      }
    }
    let micro = []
    if (libres.length) {
      const ordonnees = [...libres]
      if (selMicro?.fournisseur_id) {
        ordonnees.sort((a, b) => Number(a.id) === Number(selMicro.fournisseur_id) ? -1 : Number(b.id) === Number(selMicro.fournisseur_id) ? 1 : Number(a.id) - Number(b.id))
      }
      for (let i = 0; i < ordonnees.length; i++) {
        const r = ordonnees[i]
        const cle = await infCoffreLireCle(db, r.slug)
        const modele = (i === 0 && selMicro?.modele ? infTexte(selMicro.modele, 120) : '') || r.modele
        micro.push({ name: r.slug, baseUrl: r.base_url, model: modele, apiKey: cle, cooldownSeconds: Number(r.cooldown_seconds) > 0 ? Number(r.cooldown_seconds) : DEFAULT_COOLDOWN_SECONDS })
      }
    } else {
      // Aucun fournisseur gratuit en base : la rotation de l'environnement reste active,
      // même quand un fournisseur payant (DeepSeek migré) est enregistré en base.
      micro = providersFromEnv(env)
    }
    source = rowsPourChoix.length ? 'base' : (providersFromEnv(env).length ? 'environnement' : 'aucun')
    if (source === 'aucun' && direction?.cle) source = 'environnement'
    routeInference = source !== 'aucun'
    actif = (micro.length || direction) ? createProviderGateway({ providers: micro, db, fetchImpl, now, timeoutMs, config: cfg, env: { ...env }, direction }) : null
    effectifs = infEffectifsLire(db)
    ciblesSonde = {
      direction: direction ? { nom: direction.nom, baseUrl: direction.baseUrl, modele: direction.model, cle: String(direction.cle || env?.[direction.cleEnv] || '').trim(), libelle: direction.libelle } : null,
      micro: micro.map(p => ({ nom: p.name, baseUrl: p.baseUrl, modele: p.model, cle: p.apiKey || '' })),
    }
    snapshot = {
      direction,
      micro: micro.map(p => ({ name: p.name, model: p.model, baseUrl: p.baseUrl, cooldownSeconds: p.cooldownSeconds, cle_configuree: Boolean(p.apiKey) })),
      fournisseurs: rows,
    }
    // Fournisseurs réels transmis au profil OpenClaw : direction (payant) et rotation micro (gratuit).
    pourOpenClaw = {
      direction: direction && direction.cle ? { nom: direction.nom, libelle: direction.libelle, baseUrl: direction.baseUrl, modele: direction.model, cle: direction.cle, source: direction.source || 'aucune' } : null,
      micro: micro.filter(p => p.baseUrl && p.model).map(p => ({ nom: p.name, baseUrl: p.baseUrl, modele: p.model, cle: p.apiKey || '' })),
    }
    generation++
    dernierRechargement = now()
    const dirTxt = direction ? `${direction.nom} / ${direction.model}${direction.cle ? '' : ' (clé absente)'}` : 'aucune'
    const microTxt = micro.length ? micro.map(p => p.name).join(' → ') : 'aucun fournisseur gratuit'
    dernierDetail = `Direction : ${dirTxt} · Micro : ${microTxt} · Source : ${source}.`
  }

  async function refresh(reason = null, auteur = 'systeme', detail = null) {
    await construire()
    if (reason) await journaliser(reason, detail || dernierDetail, true, auteur)
    await notifier()
    return await etat()
  }
  async function restart(auteur = 'proprietaire') {
    await construire()
    await notifier()
    const detail = `Gateway redémarrée (génération ${generation}) · ${dernierDetail}`
    await journaliser('redemarrage', detail, true, auteur)
    return { ...(await etat()), ok: true, redemarre: true, message: 'Gateway redémarrée et rechargée depuis la base.' }
  }

  const gateway = async (profile, messages, opts = {}) => {
    if (routeInference && actif) return actif(profile, messages, opts)
    if (!routeInference && legacy) return legacy(profile, messages, opts)
    if (actif) return actif(profile, messages, opts)
    return Response.json({ error: { message: 'Aucun fournisseur configuré : ajoutez une clé dans Paramètres → Fournisseurs et clés.', type: 'aucun_fournisseur' } }, { status: 503 })
  }
  gateway.status = () => {
    const base = actif?.status?.() || {
      active: null, providers: [], allCooling: false,
      bassins: {
        direction: { disponible: false, fournisseur: null, modele: null, libelle: null, base_url: null, prix: null, modele_servi: null, source: null, cle_env: 'DEEPSEEK_API_KEY', appels: 0, cout_usd: 0 },
        micro: { fournisseurs: [], en_repos: [], en_attente: true, appels_gratuits: 0, attentes: 0 },
      },
    }
    return { ...base, runtime: { generation, source, actif: Boolean(actif) && routeInference, route_inference: routeInference, dernier_rechargement: dernierRechargement } }
  }

  async function etat() {
    const st = gateway.status()
    const journal = await journalRecent()
    const dir = snapshot.direction
    return {
      ok: true, at: now(), generation, source, actif: Boolean(actif) && routeInference, route_inference: routeInference,
      mode: routeInference ? 'bassins' : (legacy ? 'secours' : 'aucun'), dernier_rechargement: dernierRechargement,
      resume: {
        direction: dir ? {
          nom: dir.libelle || dir.nom, slug: dir.nom, modele: dir.model, modele_effectif: st.bassins?.direction?.modele_effectif || dir.model, base_url: dir.baseUrl, disponible: Boolean(st.bassins?.direction?.disponible),
          source: dir.source || null, cle_env: dir.cleEnv || 'DEEPSEEK_API_KEY', modele_servi: dir.modele_servi || null,
          prix: dir.prix_usd_par_million_tokens || null, appels: Number(st.bassins?.direction?.appels) || 0, cout_usd: Number(st.bassins?.direction?.cout_usd) || 0,
          mesure: st.bassins?.direction?.mesure || null,
        } : null,
        micro: {
          fournisseurs: Array.isArray(st.bassins?.micro?.fournisseurs) ? st.bassins.micro.fournisseurs : [],
          en_repos: Array.isArray(st.bassins?.micro?.en_repos) ? st.bassins.micro.en_repos : [],
          en_attente: st.bassins?.micro?.en_attente !== false,
          modele_effectif: st.bassins?.micro?.modele_effectif || null,
          appels_gratuits: Number(st.bassins?.micro?.appels_gratuits) || 0, attentes: Number(st.bassins?.micro?.attentes) || 0,
        },
      },
      gateway: st, journal,
    }
  }

  // Sonde réelle de chaque fournisseur au moment du démarrage/redémarrage : enregistre le code HTTP
  // et le modèle répondu, puis fixe le modèle effectif du bassin sur le premier qui répond.
  async function mesurerFournisseurs({ auteur = 'sonde' } = {}) {
    await infAssurerTablesConsole(db)
    const at = now()
    const resultats = []
    const sonder = async (cible, bassin) => {
      if (!cible || !cible.baseUrl || !cible.modele) return null
      if (bassin === 'direction' && !cible.cle) {
        infMesureEnregistrer(db, { fournisseur: cible.nom, bassin, baseUrl: cible.baseUrl, modele: cible.modele, http: null, ok: false, erreur: 'clé payante absente', at })
        const r = { fournisseur: cible.nom, bassin, ok: false, http: null, modele: cible.modele, erreur: 'clé payante absente' }
        resultats.push(r)
        return r
      }
      let r = await infAppelCourt({ baseUrl: cible.baseUrl, modele: cible.modele, cle: cible.cle, fetchImpl, timeoutMs: Math.min(Number(timeoutMs) || 15000, 15000), maxTokens: 256 })
      // Un modèle à raisonnement peut rendre HTTP 200 avec un contenu vide sur un budget court :
      // on retente une fois plus large avant de conclure à un échec de réponse.
      if (!r.ok && Number(r.http) === 200 && /vide|illisible/i.test(String(r.erreur || ''))) {
        r = await infAppelCourt({ baseUrl: cible.baseUrl, modele: cible.modele, cle: cible.cle, fetchImpl, timeoutMs: Math.min(Number(timeoutMs) || 15000, 15000), maxTokens: 2048 })
      }
      const mesure = { fournisseur: cible.nom, bassin, ok: Boolean(r.ok), http: r.http ?? null, modele: cible.modele, modele_repondu: r.modele || null, erreur: r.ok ? '' : (r.erreur || 'échec') }
      infMesureEnregistrer(db, { ...mesure, baseUrl: cible.baseUrl, at })
      resultats.push(mesure)
      return mesure
    }
    const mesures = []
    const dirMesure = await sonder(ciblesSonde.direction, 'direction')
    if (dirMesure) mesures.push(dirMesure)
    for (const cible of ciblesSonde.micro) {
      const m = await sonder(cible, 'micro')
      if (m) mesures.push(m)
    }
    const repond = m => Boolean(m && (m.ok || (Number(m.http) >= 200 && Number(m.http) < 300)))
    const premierOk = (bassin) => mesures.find(m => m.bassin === bassin && repond(m)) || null
    const dirOk = repond(dirMesure) ? dirMesure : (premierOk('direction') || premierOk('micro'))
    if (dirOk) infEffectifEnregistrer(db, 'direction', { fournisseur: dirOk.fournisseur, modele: dirOk.modele, at })
    const microOk = premierOk('micro')
    if (microOk) infEffectifEnregistrer(db, 'micro', { fournisseur: microOk.fournisseur, modele: microOk.modele, at })
    effectifs = infEffectifsLire(db)
    const resume = mesures.map(m => `${m.fournisseur} : ${m.ok ? 'HTTP ' + (m.http || 200) : (m.http ? 'HTTP ' + m.http : (m.erreur || 'échec'))}`).join(' · ')
    await journaliser('mesure_fournisseurs', resume || 'aucun fournisseur à mesurer', mesures.some(m => m.ok), auteur)
    await notifier()
    return { ok: true, at, mesures, effectifs: JSON.parse(JSON.stringify(effectifs)) }
  }

  function aDesFournisseurs() { return routeInference }

  const runtime = {
    gateway, refresh, restart, etat, journaliser, aDesFournisseurs, ctx,
    setLegacy(fn) { legacy = typeof fn === 'function' ? fn : null },
    classerAgent(agent = {}) { return bassinPourAgent(agent, cfg) },
    modeleBassin(bassin) {
      const frais = db ? infEffectifsLire(db) : null
      const effectif = frais?.[bassin]?.modele || effectifs?.[bassin]?.modele
      if (effectif) return effectif
      return bassin === 'direction' ? (snapshot.direction?.model || null) : (snapshot.micro?.[0]?.model || null)
    },
    async noterModeleEffectif(bassin, modele) {
      const brut = String(modele || '').trim()
      if (!brut || /^(?:openclaw|idle-city|idle)\//i.test(brut)) return false
      const nu = infModeleNu(brut)
      const b = bassin === 'direction' || bassin === 'micro' ? bassin : 'micro'
      if (!nu) return false
      const fournisseur = effectifs?.[b]?.fournisseur || (b === 'direction' ? snapshot.direction?.nom : snapshot.micro?.[0]?.name) || 'modele'
      infEffectifEnregistrer(db, b, { fournisseur, modele: nu, at: now() })
      effectifs = infEffectifsLire(db)
      return true
    },
    mesurerFournisseurs,
    openclawConfig() {
      const out = JSON.parse(JSON.stringify(pourOpenClaw))
      const mesures = infMesuresLire(db)
      const attacher = (p, nom) => { if (p) p.mesure = mesures[nom] ? { ok: mesures[nom].ok, http: mesures[nom].http, at: mesures[nom].at, modele: mesures[nom].modele || null, modele_repondu: mesures[nom].modele_repondu || null, erreur: mesures[nom].erreur || '' } : null }
      if (out.direction) attacher(out.direction, out.direction.nom)
      for (const p of out.micro || []) attacher(p, p.nom)
      return out
    },
    fournisseursVue: () => infRuntimeFournisseursVue(ctx),
    fournisseurAjouter: (data, auteur) => infRuntimeFournisseurAjouter(ctx, runtime, data, auteur),
    fournisseurModifier: (data, auteur) => infRuntimeFournisseurModifier(ctx, runtime, data, auteur),
    fournisseurSupprimer: (data, auteur) => infRuntimeFournisseurSupprimer(ctx, runtime, data, auteur),
    fournisseurTester: (data, auteur) => infRuntimeFournisseurTester(ctx, runtime, data, auteur),
    modelesVue: () => infRuntimeModelesVue(ctx, runtime),
    modeleEnregistrer: (data, auteur) => infRuntimeModeleEnregistrer(ctx, runtime, data, auteur),
    modeleTester: (data, auteur) => infRuntimeModeleTester(ctx, runtime, data, auteur),
    modeleChangerOutil: (args, auteur) => infRuntimeModeleChangerOutil(ctx, runtime, args, auteur),
    cleAjouterOutil: (args, auteur) => infRuntimeCleAjouterOutil(ctx, runtime, args, auteur),
  }
  return runtime
}

// Migration idempotente : range la clé payante fournie par l'environnement dans le coffre en base
// via la même opération que la route POST /api/ville/console/fournisseurs, puis recharge la gateway
// à chaud. Si le coffre possède déjà la clé de ce fournisseur, rien n'est réécrit.
// Les fournisseurs gratuits de l'environnement ne sont ni copiés ni modifiés.
export async function infMigrerCleEnvVault(db, runtime, env = globalThis.process?.env || {}, auteur = 'migration') {
  if (!db || !runtime || typeof runtime.fournisseurAjouter !== 'function') return { ok: false, migre: false, raison: 'runtime_indisponible' }
  const cfg = runtime.ctx?.cfg || loadInferenceConfig()
  const dirCfg = cfg?.bassins?.direction?.fournisseur || null
  const cleEnvNom = String(dirCfg?.cle_env || 'DEEPSEEK_API_KEY').trim() || 'DEEPSEEK_API_KEY'
  const cle = String(env?.[cleEnvNom] || '').trim()
  if (!cle) return { ok: true, migre: false, raison: 'cle_env_absente' }
  await infAssurerTablesConsole(db)
  const rows = await infRowsFournisseurs(db)
  const slug = infSlugify(dirCfg?.nom || 'deepseek')
  const row = rows.find(r => r.slug === slug) || rows.find(r => r.type === 'payant' && /deepseek/i.test(r.slug + ' ' + r.nom)) || null
  if (row && row.type !== 'payant') return { ok: true, migre: false, raison: 'fournisseur_existant_non_payant' }
  if (row?.cle_empreinte && row?.cle_statut === 'configure') {
    return { ok: true, migre: false, raison: 'deja_au_coffre', fournisseur_id: row.id, slug: row.slug, cle_empreinte: String(row.cle_empreinte).slice(0, 12) + '…' }
  }
  if (row) {
    const res = await runtime.fournisseurModifier({ id: row.id, cle }, auteur)
    if (!res?.ok) return { ok: false, migre: false, raison: res?.error || 'echec', error: res?.error || 'Échec de la migration de la clé.' }
    return { ok: true, migre: true, fournisseur_id: res.fournisseur?.id ?? row.id, slug: row.slug, cle_empreinte: res.fournisseur?.cle_empreinte || null }
  }
  const prix = dirCfg?.prix_usd_par_million_tokens || { entree: 0.15, sortie: 0.60, cache_hit: 0.003 }
  const res = await runtime.fournisseurAjouter({
    nom: dirCfg?.libelle || 'DeepSeek officiel', slug, type: 'payant',
    base_url: dirCfg?.baseUrl || 'https://api.deepseek.com', modele: dirCfg?.model || 'deepseek-flash',
    cle, prix_entree: prix.entree, prix_sortie: prix.sortie, prix_cache: prix.cache_hit,
    cooldown_seconds: cfg?.bassins?.micro?.cooldown_seconds ?? DEFAULT_COOLDOWN_SECONDS,
  }, auteur)
  if (!res?.ok) return { ok: false, migre: false, raison: res?.error || 'echec', error: res?.error || 'Échec de la migration de la clé.' }
  return { ok: true, migre: true, fournisseur_id: res.fournisseur?.id ?? null, slug: res.fournisseur?.slug || slug, cle_empreinte: res.fournisseur?.cle_empreinte || null }
}

export function inferenceGatewayFromEnv(env = globalThis.process?.env || {}, options = {}) {
  const providers = providersFromEnv(env)
  if (!providers.length) return null
  const config = options.config !== undefined ? options.config : loadInferenceConfig()
  return createProviderGateway({ ...options, providers, config, env: options.env || env })
}

// ── Opérations de la console (routes worker et outils de Taizi) ──
async function infRuntimeFournisseursVue(ctx) {
  const { db, env, cfg, now } = ctx
  const rows = await infRowsFournisseurs(db)
  return {
    ok: true, at: now(), fournisseurs: rows.map(infVueFournisseur), catalogue: infCatalogue(cfg, env),
    fournisseurs_environnement: providersFromEnv(env).map(p => p.name),
  }
}

async function infRuntimeFournisseurAjouter(ctx, runtime, data = {}, auteur = 'proprietaire') {
  const { db, cfg, now } = ctx
  await infAssurerTablesConsole(db)
  const nom = infTexte(data.nom, 80)
  if (!nom) return { ok: false, status: 400, error: 'Nom du fournisseur requis.' }
  const url = infValiderBaseUrl(data.base_url ?? data.baseUrl)
  if (url.error) return { ok: false, status: 400, error: url.error }
  const modele = infTexte(data.modele ?? data.model, 120)
  if (!modele) return { ok: false, status: 400, error: 'Modèle requis.' }
  const cle = String(data.cle ?? data.api_key ?? data.apiKey ?? '').trim()
  if (cle.length < 4) return { ok: false, status: 400, error: 'Clé requise (4 caractères minimum).' }
  const type = data.type === 'payant' || data.type === 'gratuit' ? data.type : (data.type ? null : 'gratuit')
  if (!type) return { ok: false, status: 400, error: 'Type de fournisseur invalide : payant ou gratuit.' }
  const slug = infSlugify(data.slug || nom)
  const existe = await infOne(db, 'SELECT id FROM ville_inference_fournisseurs WHERE slug=?', slug)
  if (existe) return { ok: false, status: 409, error: `Un fournisseur « ${slug} » existe déjà : ouvrez-le pour le modifier.` }
  const at = now()
  let pe = infNombrePrix(data.prix_entree ?? data.prix?.entree)
  let ps = infNombrePrix(data.prix_sortie ?? data.prix?.sortie)
  let pc = infNombrePrix(data.prix_cache ?? data.prix?.cache_hit ?? data.prix?.cache)
  if (type === 'gratuit' && pe == null && ps == null && pc == null) { pe = 0; ps = 0; pc = 0 }
  const cdBrut = Number(data.cooldown_seconds ?? cfg?.bassins?.micro?.cooldown_seconds ?? DEFAULT_COOLDOWN_SECONDS)
  const cooldown = Number.isFinite(cdBrut) && cdBrut > 0 ? Math.round(cdBrut) : DEFAULT_COOLDOWN_SECONDS
  const ins = await infExec(db, 'INSERT INTO ville_inference_fournisseurs(slug,nom,base_url,modele,type,prix_entree,prix_sortie,prix_cache,cooldown_seconds,actif,at,maj) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)',
    slug, nom, url.value, modele, type, pe, ps, pc, cooldown, at, at)
  infEffectifEffacer(db)
  const id = ins?.meta?.last_row_id ?? (await infOne(db, 'SELECT id FROM ville_inference_fournisseurs WHERE slug=?', slug))?.id
  const empreinte = await infCoffreEcrireCle(db, slug, nom, cle, at)
  await runtime.journaliser('cle_ajoutee', `Clé de ${nom} rangée dans le coffre (empreinte ${empreinte.slice(0, 12)}…), fournisseur ${type}, modèle ${modele}, base ${url.value}.`, true, auteur)
  await runtime.refresh(null)
  const ligne = await infLigneFournisseur(db, id)
  const vue = await infRuntimeFournisseursVue(ctx)
  return { ...vue, ok: true, fournisseur: infVueFournisseur(ligne), message: `Clé de ${nom} enregistrée au coffre et prise en compte à chaud.` }
}

async function infRuntimeFournisseurModifier(ctx, runtime, data = {}, auteur = 'proprietaire') {
  const { db, now } = ctx
  await infAssurerTablesConsole(db)
  const id = Number(data.id ?? data.fournisseur_id)
  const row = Number.isFinite(id) ? await infOne(db, 'SELECT * FROM ville_inference_fournisseurs WHERE id=?', id) : null
  if (!row) return { ok: false, status: 404, error: 'Fournisseur introuvable.' }
  const at = now()
  const sets = [], vals = []
  const nom = data.nom !== undefined ? infTexte(data.nom, 80) : row.nom
  if (!nom) return { ok: false, status: 400, error: 'Nom du fournisseur requis.' }
  if (data.base_url !== undefined || data.baseUrl !== undefined) {
    const url = infValiderBaseUrl(data.base_url ?? data.baseUrl)
    if (url.error) return { ok: false, status: 400, error: url.error }
    sets.push('base_url=?'); vals.push(url.value)
  }
  if (data.modele !== undefined || data.model !== undefined) {
    const modele = infTexte(data.modele ?? data.model, 120)
    if (!modele) return { ok: false, status: 400, error: 'Modèle requis.' }
    sets.push('modele=?'); vals.push(modele)
  }
  if (data.type !== undefined) {
    if (data.type !== 'payant' && data.type !== 'gratuit') return { ok: false, status: 400, error: 'Type de fournisseur invalide : payant ou gratuit.' }
    sets.push('type=?'); vals.push(data.type)
  }
  for (const [keys, col] of [[['prix_entree', 'prix.entree'], 'prix_entree'], [['prix_sortie', 'prix.sortie'], 'prix_sortie'], [['prix_cache', 'prix.cache_hit', 'prix.cache'], 'prix_cache']]) {
    let fourni = false, brut
    for (const k of keys) {
      const parts = k.split('.')
      if (parts.length === 1 ? Object.hasOwn(data, parts[0]) : data[parts[0]] && Object.hasOwn(data[parts[0]], parts[1])) { fourni = true; brut = parts.length === 1 ? data[parts[0]] : data[parts[0]][parts[1]] }
    }
    if (fourni) { sets.push(col + '=?'); vals.push(infNombrePrix(brut)) }
  }
  if (data.cooldown_seconds !== undefined) {
    const cd = Number(data.cooldown_seconds)
    if (!Number.isFinite(cd) || cd <= 0) return { ok: false, status: 400, error: 'Cooldown invalide.' }
    sets.push('cooldown_seconds=?'); vals.push(Math.round(cd))
  }
  if (data.actif !== undefined) { sets.push('actif=?'); vals.push(data.actif ? 1 : 0) }
  let empreinte = row.empreinte || null
  if (data.cle !== undefined && String(data.cle).trim() !== '') {
    const cle = String(data.cle).trim()
    if (cle.length < 4) return { ok: false, status: 400, error: 'Clé requise (4 caractères minimum).' }
    empreinte = await infCoffreEcrireCle(db, row.slug, nom, cle, at)
  } else if (nom !== row.nom) {
    await infExec(db, "UPDATE ville_cles_coffre SET libelle=?, maj=? WHERE fournisseur=? AND portee='inference'", nom, at, row.slug)
  }
  sets.push('nom=?'); vals.push(nom)
  sets.push('maj=?'); vals.push(at)
  await infExec(db, `UPDATE ville_inference_fournisseurs SET ${sets.join(',')} WHERE id=?`, ...vals, row.id)
  const cleChangee = data.cle !== undefined && String(data.cle).trim() !== ''
  if (cleChangee || sets.some(s => /^(?:base_url|modele|type|actif)=\?/.test(s))) infEffectifEffacer(db)
  await runtime.journaliser('fournisseur_modifie', `${nom} mis à jour${cleChangee ? ' · nouvelle clé rangée au coffre (empreinte ' + String(empreinte).slice(0, 12) + '…)' : ''}${data.actif !== undefined ? (data.actif ? ' · activé' : ' · désactivé') : ''}.`, true, auteur)
  await runtime.refresh(null)
  const vue = await infRuntimeFournisseursVue(ctx)
  const ligne = await infLigneFournisseur(db, row.id)
  return { ...vue, ok: true, fournisseur: infVueFournisseur(ligne), message: `${nom} modifié et pris en compte à chaud.` }
}

async function infRuntimeFournisseurSupprimer(ctx, runtime, data = {}, auteur = 'proprietaire') {
  const { db, now } = ctx
  await infAssurerTablesConsole(db)
  const id = Number(data.id ?? data.fournisseur_id)
  const row = Number.isFinite(id) ? await infOne(db, 'SELECT * FROM ville_inference_fournisseurs WHERE id=?', id) : null
  if (!row) return { ok: false, status: 404, error: 'Fournisseur introuvable.' }
  const at = now()
  await infExec(db, 'DELETE FROM ville_inference_fournisseurs WHERE id=?', row.id)
  await infExec(db, "DELETE FROM ville_cles_coffre WHERE fournisseur=? AND portee='inference'", row.slug)
  await infExec(db, 'UPDATE ville_inference_modeles SET fournisseur_id=NULL, modele=NULL, maj=? WHERE fournisseur_id=?', at, row.id)
  infEffectifEffacer(db)
  await runtime.journaliser('fournisseur_supprime', `${row.nom} supprimé avec sa clé du coffre.`, true, auteur)
  await runtime.refresh(null)
  return { ...(await infRuntimeFournisseursVue(ctx)), ok: true, supprime: row.slug, message: `${row.nom} supprimé.` }
}

async function infRuntimeFournisseurTester(ctx, runtime, data = {}, auteur = 'proprietaire') {
  const { db, now, fetchImpl } = ctx
  await infAssurerTablesConsole(db)
  const id = Number(data.id ?? data.fournisseur_id)
  const row = Number.isFinite(id) ? await infOne(db, 'SELECT * FROM ville_inference_fournisseurs WHERE id=?', id) : null
  if (!row) return { ok: false, status: 404, error: 'Fournisseur introuvable.' }
  const cle = await infCoffreLireCle(db, row.slug)
  const modele = infTexte(data.modele ?? data.model, 120) || row.modele
  const res = await infAppelCourt({ baseUrl: row.base_url, modele, cle, fetchImpl, timeoutMs: 15000 })
  const at = now()
  const detail = res.ok ? `OK · ${res.modele || modele} · ${res.ms} ms` : infTexte(res.erreur || 'échec', 200)
  await infExec(db, 'UPDATE ville_inference_fournisseurs SET dernier_test_ok=?, dernier_test_at=?, dernier_test_detail=?, maj=? WHERE id=?', res.ok ? 1 : 0, at, detail, at, row.id)
  await runtime.journaliser('test_fournisseur', `${row.nom} : ${res.ok ? `réponse « ${infTexte(res.reponse, 80)} » en ${res.ms} ms` : detail}`, res.ok, auteur)
  const vue = await infRuntimeFournisseursVue(ctx)
  const ligne = await infLigneFournisseur(db, row.id)
  return { ...vue, ok: true, fournisseur: infVueFournisseur(ligne), test: { ...res, fournisseur_id: row.id, fournisseur: row.nom, modele, at } }
}

async function infRuntimeModelesVue(ctx, runtime = null) {
  const { db, env, cfg, now } = ctx
  const rows = await infRowsFournisseurs(db)
  const views = rows.map(infVueFournisseur)
  const selects = await infAll(db, 'SELECT * FROM ville_inference_modeles')
  const selDir = selects.find(s => s.bassin === 'direction') || null
  const selMicro = selects.find(s => s.bassin === 'micro') || null
  const actifs = views.filter(v => v.actif)
  const dirOptions = actifs.filter(v => v.type === 'payant')
  const microOptions = actifs.filter(v => v.type === 'gratuit')
  const dirSel = dirOptions.find(v => Number(v.id) === Number(selDir?.fournisseur_id)) || null
  const effectifs = infEffectifsLire(db)
  const modeleEffectifDirection = effectifs.direction?.modele || null
  const modeleEffectifMicro = effectifs.micro?.modele || null
  const defCfg = cfg?.bassins?.direction?.fournisseur || null
  const cleEnv = String(defCfg?.cle_env || 'DEEPSEEK_API_KEY')
  const slugDefaut = infSlugify(defCfg?.nom || 'deepseek')
  const defRow = dirOptions.find(v => v.slug === slugDefaut) || dirOptions.find(v => /deepseek/i.test(v.slug + ' ' + v.nom)) || (dirOptions.length === 1 ? dirOptions[0] : null)
  const cleEnvPresente = Boolean(String(env?.[cleEnv] || '').trim())
  const direction = dirSel ? {
    ...dirSel, fournisseur_id: dirSel.id, choisi: true, enregistre: true, modele_effectif: modeleEffectifDirection || infTexte(selDir?.modele, 120) || dirSel.modele, options: dirOptions,
  } : {
    id: defRow?.id ?? null, fournisseur_id: defRow?.id ?? null,
    slug: defRow?.slug || slugDefaut, nom: defRow?.nom || defCfg?.libelle || 'DeepSeek officiel', type: 'payant',
    base_url: defRow?.base_url || defCfg?.baseUrl || null, modele: defRow?.modele || defCfg?.model || 'deepseek-flash',
    modele_effectif: modeleEffectifDirection || defRow?.modele || defCfg?.model || 'deepseek-flash',
    prix_usd_par_million_tokens: defRow?.prix_usd_par_million_tokens || defCfg?.prix_usd_par_million_tokens || null,
    modele_servi: defCfg?.modele_servi || null,
    cle_configuree: defRow ? defRow.cle_configuree : cleEnvPresente,
    cle_empreinte: defRow?.cle_empreinte || null,
    etat: defRow ? defRow.etat : (cleEnvPresente ? 'configure' : 'sans_cle'),
    dernier_test: defRow?.dernier_test || null, choisi: false, enregistre: false, source: 'config', options: dirOptions,
  }
  const microSelBrut = microOptions.find(v => Number(v.id) === Number(selMicro?.fournisseur_id)) || microOptions[0] || null
  const rotation = [...microOptions]
  if (microSelBrut) rotation.sort((a, b) => Number(a.id) === Number(microSelBrut.id) ? -1 : Number(b.id) === Number(microSelBrut.id) ? 1 : Number(a.id) - Number(b.id))
  const microEnv = providersFromEnv(env)
  const microRepli = !microSelBrut && (effectifs.micro || microEnv.length) ? (() => {
    const eff = effectifs.micro || null
    const cible = (eff?.fournisseur && microEnv.find(p => p.name === eff.fournisseur)) || microEnv[0] || null
    const nom = cible?.name || eff?.fournisseur || null
    if (!nom) return null
    const modele = eff?.modele || cible?.model || null
    return {
      id: null, fournisseur_id: null, slug: infSlugify(nom), nom, type: 'gratuit', base_url: cible?.baseUrl || null,
      modele, modele_effectif: modeleEffectifMicro || modele,
      prix_usd_par_million_tokens: { entree: 0, sortie: 0, cache_hit: 0 },
      cle_configuree: Boolean(cible?.apiKey), cle_empreinte: null, etat: 'configure', dernier_test: null,
      choisi: false, enregistre: false, source: 'environnement', options: [],
      rotation: microEnv.map(p => ({ id: null, nom: p.name, slug: infSlugify(p.name), modele: p.model, prix_usd_par_million_tokens: { entree: 0, sortie: 0, cache_hit: 0 } })),
    }
  })() : null
  const micro = microSelBrut ? {
    ...microSelBrut, fournisseur_id: microSelBrut.id, choisi: Boolean(selMicro), enregistre: Boolean(selMicro), modele_effectif: modeleEffectifMicro || infTexte(selMicro?.modele, 120) || microSelBrut.modele,
    options: microOptions, rotation: rotation.map(v => ({ id: v.id, nom: v.nom, slug: v.slug, modele: v.modele, prix_usd_par_million_tokens: v.prix_usd_par_million_tokens })),
  } : (microRepli || {
    id: null, slug: null, nom: null, type: 'gratuit', base_url: null, modele: null, modele_effectif: null,
    prix_usd_par_million_tokens: null, cle_configuree: false, cle_empreinte: null, etat: 'sans_cle', dernier_test: null,
    choisi: false, enregistre: false, options: [], rotation: [],
  })
  return { ok: true, at: now(), direction, micro }
}

async function infRuntimeModeleEnregistrer(ctx, runtime, data = {}, auteur = 'proprietaire') {
  const { db, cfg, now } = ctx
  await infAssurerTablesConsole(db)
  const items = []
  if (data.direction && typeof data.direction === 'object') items.push({ bassin: 'direction', ...data.direction })
  if (data.micro && typeof data.micro === 'object' && !Array.isArray(data.micro)) items.push({ bassin: 'micro', ...data.micro })
  if (data.bassin) items.push(data)
  if (!items.length) return { ok: false, status: 400, error: 'Bassin manquant : direction ou micro.' }
  const rows = await infRowsFournisseurs(db)
  const prets = []
  for (const item of items) {
    const bassin = item.bassin === 'direction' || item.bassin === 'micro' ? item.bassin : null
    if (!bassin) return { ok: false, status: 400, error: 'Bassin inconnu : direction ou micro.' }
    const typeAttendu = bassin === 'direction' ? 'payant' : 'gratuit'
    let row = null
    if (item.fournisseur_id != null && item.fournisseur_id !== '') row = rows.find(r => Number(r.id) === Number(item.fournisseur_id)) || null
    else if (item.fournisseur) row = rows.find(r => r.slug === infSlugify(item.fournisseur) || r.nom.toLowerCase() === String(item.fournisseur).toLowerCase()) || null
    if (!row) return { ok: false, status: 400, error: `Fournisseur introuvable pour le bassin ${bassin}.` }
    if (row.type !== typeAttendu) return { ok: false, status: 400, error: `Le bassin ${bassin} exige un fournisseur ${typeAttendu} (${row.nom} est ${row.type}).` }
    const modele = infTexte(item.modele ?? item.model, 120) || row.modele
    if (!modele) return { ok: false, status: 400, error: 'Modèle requis.' }
    prets.push({ bassin, fournisseur_id: row.id, modele })
  }
  const at = now()
  for (const p of prets) {
    await infExec(db, 'INSERT INTO ville_inference_modeles(bassin,fournisseur_id,modele,maj) VALUES(?,?,?,?) ON CONFLICT(bassin) DO UPDATE SET fournisseur_id=excluded.fournisseur_id, modele=excluded.modele, maj=excluded.maj',
      p.bassin, p.fournisseur_id, p.modele, at)
    infEffectifEffacer(db, p.bassin)
  }
  const libelle = p => { const r = rows.find(x => Number(x.id) === Number(p.fournisseur_id)); return `${p.bassin} → ${r?.nom || p.fournisseur_id} / ${p.modele}` }
  await runtime.journaliser('modele_change', 'Modèle enregistré en base : ' + prets.map(libelle).join(' · ') + '.', true, auteur)
  await runtime.refresh(null)
  return { ...(await infRuntimeModelesVue(ctx)), ok: true, message: 'Choix des modèles enregistré et lu par la gateway.' }
}

async function infRuntimeModeleTester(ctx, runtime, data = {}, auteur = 'proprietaire') {
  const { db, env, cfg, now, fetchImpl } = ctx
  await infAssurerTablesConsole(db)
  const bassin = data.bassin === 'direction' || data.bassin === 'micro' ? data.bassin : null
  if (!bassin) return { ok: false, status: 400, error: 'Bassin inconnu : direction ou micro.' }
  const typeAttendu = bassin === 'direction' ? 'payant' : 'gratuit'
  const rows = await infRowsFournisseurs(db)
  const sel = await infOne(db, 'SELECT * FROM ville_inference_modeles WHERE bassin=?', bassin)
  let row = null
  if (data.fournisseur_id != null && data.fournisseur_id !== '') {
    row = rows.find(r => Number(r.id) === Number(data.fournisseur_id)) || null
    if (row && row.type !== typeAttendu) return { ok: false, status: 400, error: `Le bassin ${bassin} exige un fournisseur ${typeAttendu}.` }
  }
  if (!row) row = rows.find(r => Number(r.id) === Number(sel?.fournisseur_id) && r.type === typeAttendu) || null
  if (!row) row = rows.find(r => r.type === typeAttendu && Number(r.actif) !== 0) || null
  const modeleSel = row && Number(sel?.fournisseur_id) === Number(row.id) ? infTexte(sel?.modele, 120) : ''
  let baseUrl = row?.base_url || null, modele = infTexte(data.modele ?? data.model, 120) || modeleSel || row?.modele || null, cle = row ? await infCoffreLireCle(db, row.slug) : '', nom = row?.nom || null
  if (!row && bassin === 'direction') {
    const defCfg = cfg?.bassins?.direction?.fournisseur || null
    baseUrl = defCfg?.baseUrl || 'https://api.deepseek.com'
    modele = modele || defCfg?.model || 'deepseek-flash'
    nom = defCfg?.libelle || 'DeepSeek officiel'
    cle = String(env?.[String(defCfg?.cle_env || 'DEEPSEEK_API_KEY')] || '').trim()
  }
  if (!baseUrl || !modele) {
    const erreur = bassin === 'micro' ? 'Aucun fournisseur gratuit configuré : ajoutez une clé dans Fournisseurs et clés.' : 'Aucun fournisseur payant configuré.'
    await runtime.journaliser('test_modele', `Test ${bassin} impossible : fournisseur absent.`, false, auteur)
    return { ...(await infRuntimeModelesVue(ctx)), ok: true, bassin, test: { ok: false, reponse: null, erreur, ms: 0 }, message: 'Test impossible : fournisseur absent.' }
  }
  if (!cle) {
    const erreur = `Clé absente pour ${nom || bassin} : ajoutez-la dans Fournisseurs et clés.`
    await runtime.journaliser('test_modele', `Test ${bassin} impossible (${nom || '—'} / ${modele}) : clé absente.`, false, auteur)
    return { ...(await infRuntimeModelesVue(ctx)), ok: true, bassin, test: { ok: false, reponse: null, erreur, ms: 0 }, message: 'Test impossible : clé absente.' }
  }
  const res = await infAppelCourt({ baseUrl, modele, cle, fetchImpl, timeoutMs: 15000 })
  const at = now()
  if (row) {
    const detail = res.ok ? `OK · ${res.modele || modele} · ${res.ms} ms` : infTexte(res.erreur || 'échec', 200)
    await infExec(db, 'UPDATE ville_inference_fournisseurs SET dernier_test_ok=?, dernier_test_at=?, dernier_test_detail=?, maj=? WHERE id=?', res.ok ? 1 : 0, at, detail, at, row.id)
  }
  await runtime.journaliser('test_modele', `Test ${bassin} (${nom || '—'} / ${modele}) : ${res.ok ? `réponse « ${infTexte(res.reponse, 80)} » en ${res.ms} ms` : infTexte(res.erreur, 200)}`, res.ok, auteur)
  return { ...(await infRuntimeModelesVue(ctx)), ok: true, bassin, test: { ...res, bassin, fournisseur: nom, modele, at }, message: res.ok ? `Réponse de ${nom} : ${res.reponse}` : `Échec du test : ${res.erreur}` }
}

async function infRuntimeModeleChangerOutil(ctx, runtime, args = {}, auteur = 'taizi') {
  const { db } = ctx
  await infAssurerTablesConsole(db)
  const bassin = args.bassin === 'direction' || args.bassin === 'micro' ? args.bassin : null
  if (!bassin) return { ok: false, status: 400, error: 'Bassin requis : direction ou micro.' }
  const typeAttendu = bassin === 'direction' ? 'payant' : 'gratuit'
  const rows = await infRowsFournisseurs(db)
  const candidats = rows.filter(r => Number(r.actif) !== 0 && r.type === typeAttendu)
  const demande = infTexte(args.fournisseur ?? args.fournisseur_id, 80).toLowerCase()
  let row = null
  if (demande) row = candidats.find(r => String(r.id) === demande || r.slug.toLowerCase() === demande || r.nom.toLowerCase() === demande) || null
  if (!row) {
    const sel = await infOne(db, 'SELECT * FROM ville_inference_modeles WHERE bassin=?', bassin)
    row = candidats.find(r => Number(r.id) === Number(sel?.fournisseur_id)) || candidats[0] || null
  }
  if (!row) return { ok: false, status: 409, error: `Aucun fournisseur ${typeAttendu} configuré pour le bassin ${bassin}. Ajoutez d'abord une clé avec cle_ajouter.` }
  const modele = infTexte(args.modele ?? args.model, 120) || row.modele
  const res = await infRuntimeModeleEnregistrer(ctx, runtime, { bassin, fournisseur_id: row.id, modele }, auteur)
  if (!res.ok) return res
  return { ok: true, bassin, fournisseur: row.nom, modele, resume: `Modèle du bassin ${bassin} : ${row.nom} / ${modele}.`, sortie: `Bassin ${bassin} → fournisseur ${row.nom}, modèle ${modele}. Choix enregistré en base et gateway rechargée.` }
}

async function infRuntimeCleAjouterOutil(ctx, runtime, args = {}, auteur = 'taizi') {
  const { cfg } = ctx
  const nom = infTexte(args.nom ?? args.fournisseur, 80)
  let type = args.type === 'payant' || args.type === 'gratuit' ? args.type : null
  if (!type) {
    const defNom = infSlugify(cfg?.bassins?.direction?.fournisseur?.nom || 'deepseek')
    type = infSlugify(args.slug || nom) === defNom ? 'payant' : 'gratuit'
  }
  const res = await infRuntimeFournisseurAjouter(ctx, runtime, {
    nom, slug: args.slug, base_url: args.base_url ?? args.baseUrl, modele: args.modele ?? args.model, cle: args.cle ?? args.api_key, type,
  }, auteur)
  if (!res.ok) return res
  const f = res.fournisseur
  return { ok: true, fournisseur: f, resume: `Clé de ${f.nom} rangée au coffre (empreinte ${f.cle_empreinte}), gateway rechargée.`, sortie: `Fournisseur ${f.nom} (${f.slug}) ajouté : type ${f.type}, base ${f.base_url}, modèle ${f.modele}, clé au coffre (empreinte ${f.cle_empreinte}, jamais réaffichée).` }
}
