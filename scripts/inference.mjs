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

import { readFileSync, writeFileSync, renameSync, copyFileSync, chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'

export const PROVIDERS_CONFIG_URL = new URL('../deploiement/providers.json', import.meta.url)
export const DEFAULT_COOLDOWN_SECONDS = 60
export const DEFAULT_TIMEOUT_MS = 45000
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_TOKENS = 1600
const DEFAULT_CONSOMMATION = { fenetre_heures: 24, budget_jetons: 60000, seuil_serre: 0.8, intervalle_base_secondes: 15, intervalle_max_secondes: 3600, cache_decisions_secondes: 21600 }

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
  // Un bassin explicitement enregistré sur la fiche (promotion, création console)
  // prime sur le classement par rôle ; un sous-agent ou robot reste micro ci-dessus.
  const bassinForce = agent?.bassin === 'direction' || agent?.bassin === 'micro' ? agent.bassin : null
  if (bassinForce) return bassinForce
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
      for (const [col, type] of [['retry_until', 'INTEGER'], ['prochain_essai_at', 'INTEGER']]) {
        try { db.prepare(`ALTER TABLE ville_inference_mesures ADD COLUMN ${col} ${type}`).run() } catch {}
      }
      db.prepare(`CREATE TABLE IF NOT EXISTS ville_inference_effectifs (
        bassin TEXT PRIMARY KEY, fournisseur TEXT, modele TEXT, at INTEGER NOT NULL)`).run()
      try { db.prepare('ALTER TABLE ville_inference_effectifs ADD COLUMN compte TEXT').run() } catch {}
      db.prepare(`CREATE TABLE IF NOT EXISTS ville_inference_comptes (
        fournisseur TEXT NOT NULL, compte TEXT NOT NULL, bassin TEXT, base_url TEXT, modele TEXT, http INTEGER,
        ok INTEGER NOT NULL DEFAULT 0, modele_repondu TEXT, erreur TEXT, retry_until INTEGER, prochain_essai_at INTEGER,
        retry_hint INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, maj INTEGER NOT NULL, PRIMARY KEY(fournisseur, compte))`).run()
      try { db.prepare('ALTER TABLE ville_inference_comptes ADD COLUMN retry_hint INTEGER NOT NULL DEFAULT 0').run() } catch {}
      db.prepare(`CREATE TABLE IF NOT EXISTS ville_inference_consommation (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, bassin TEXT, fournisseur TEXT, compte TEXT,
        modele TEXT, tokens_entree INTEGER, tokens_sortie INTEGER, tokens_total INTEGER, source TEXT, ok INTEGER NOT NULL DEFAULT 1)`).run()
      infTablesMesures.add(db)
    }
    return true
  } catch { return false }
}
function infMesureEnregistrer(db, { fournisseur, bassin, baseUrl = null, modele = null, http = null, ok = false, modeleRepondu = null, erreur = '', retryUntil = null, prochainEssaiAt = null, at = Date.now() } = {}) {
  const nom = String(fournisseur || '').trim()
  if (!nom || !infMesuresTable(db)) return
  const code = Number.isFinite(Number(http)) && Number(http) > 0 ? Number(http) : null
  const txt = String(erreur || '').replace(/\s+/g, ' ').trim().slice(0, 240)
  const retry = Number.isFinite(Number(retryUntil)) && Number(retryUntil) > 0 ? Number(retryUntil) : null
  const prochain = Number.isFinite(Number(prochainEssaiAt)) && Number(prochainEssaiAt) > 0 ? Number(prochainEssaiAt) : retry
  try {
    db.prepare(`INSERT INTO ville_inference_mesures(fournisseur,bassin,base_url,modele,http,ok,modele_repondu,erreur,retry_until,prochain_essai_at,at,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(fournisseur) DO UPDATE SET bassin=excluded.bassin, base_url=excluded.base_url, modele=excluded.modele,
        http=excluded.http, ok=excluded.ok, modele_repondu=excluded.modele_repondu, erreur=excluded.erreur,
        retry_until=excluded.retry_until, prochain_essai_at=excluded.prochain_essai_at, at=excluded.at, maj=excluded.maj`)
      .bind(nom, bassin || null, baseUrl || null, modele || null, code, ok ? 1 : 0, modeleRepondu || null, txt, ok ? null : retry, ok ? null : prochain, at, at).run()
  } catch {}
}
function infCompteEnregistrer(db, { fournisseur, compte = 'principal', bassin = null, baseUrl = null, modele = null, http = null, ok = false, modeleRepondu = null, erreur = '', retryUntil = null, prochainEssaiAt = null, retryHint = false, at = Date.now() } = {}) {
  const nom = String(fournisseur || '').trim()
  if (!nom || !infMesuresTable(db)) return
  const compteId = String(compte || 'principal').trim() || 'principal'
  const code = Number.isFinite(Number(http)) && Number(http) > 0 ? Number(http) : null
  const txt = String(erreur || '').replace(/\s+/g, ' ').trim().slice(0, 240)
  const retry = Number.isFinite(Number(retryUntil)) && Number(retryUntil) > 0 ? Number(retryUntil) : null
  const prochain = Number.isFinite(Number(prochainEssaiAt)) && Number(prochainEssaiAt) > 0 ? Number(prochainEssaiAt) : retry
  try {
    db.prepare(`INSERT INTO ville_inference_comptes(fournisseur,compte,bassin,base_url,modele,http,ok,modele_repondu,erreur,retry_until,prochain_essai_at,retry_hint,at,maj)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(fournisseur,compte) DO UPDATE SET bassin=excluded.bassin, base_url=excluded.base_url, modele=excluded.modele,
        http=excluded.http, ok=excluded.ok, modele_repondu=excluded.modele_repondu, erreur=excluded.erreur,
        retry_until=excluded.retry_until, prochain_essai_at=excluded.prochain_essai_at, retry_hint=excluded.retry_hint, at=excluded.at, maj=excluded.maj`)
      .bind(nom, compteId, bassin || null, baseUrl || null, modele || null, code, ok ? 1 : 0, modeleRepondu || null, txt, ok ? null : retry, ok ? null : prochain, ok ? 0 : (retryHint ? 1 : 0), at, at).run()
  } catch {}
}
function infMesuresLire(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return out
  try { for (const r of (db.prepare('SELECT * FROM ville_inference_mesures').all()?.results || [])) out[r.fournisseur] = { ...r, ok: Number(r.ok) === 1, http: r.http == null ? null : Number(r.http) } } catch {}
  return out
}
function infComptesLire(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return out
  try {
    for (const r of (db.prepare('SELECT * FROM ville_inference_comptes').all()?.results || [])) {
      const cle = `${r.fournisseur}::${r.compte}`
      out[cle] = { ...r, ok: Number(r.ok) === 1, http: r.http == null ? null : Number(r.http), retry_until: r.retry_until == null ? null : Number(r.retry_until), prochain_essai_at: r.prochain_essai_at == null ? r.retry_until == null ? null : Number(r.retry_until) : Number(r.prochain_essai_at) }
    }
  } catch {}
  return out
}
function infEffectifEnregistrer(db, bassin, { fournisseur, modele, compte = null, at = Date.now() } = {}) {
  if (!bassin || !fournisseur || !modele || !infMesuresTable(db)) return
  try {
    db.prepare(`INSERT INTO ville_inference_effectifs(bassin,fournisseur,modele,compte,at) VALUES(?,?,?,?,?)
      ON CONFLICT(bassin) DO UPDATE SET fournisseur=excluded.fournisseur, modele=excluded.modele, compte=excluded.compte, at=excluded.at`)
      .bind(bassin, String(fournisseur), String(modele), compte ? String(compte) : null, at).run()
  } catch {}
}
function infEffectifsLire(db) {
  const out = {}
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return out
  try { for (const r of (db.prepare('SELECT * FROM ville_inference_effectifs').all()?.results || [])) out[r.bassin] = r } catch {}
  return out
}
function infUsageNormaliser(usage) {
  if (!usage || typeof usage !== 'object') return null
  const entree = infNombre(usage.prompt_tokens) ?? infNombre(usage.input_tokens)
  const sortie = infNombre(usage.completion_tokens) ?? infNombre(usage.output_tokens)
  const total = infNombre(usage.total_tokens)
  if (entree == null && sortie == null && total == null) return null
  const t = total != null ? total : ((entree ?? 0) + (sortie ?? 0))
  return { tokens_entree: entree == null ? null : Math.round(entree), tokens_sortie: sortie == null ? null : Math.round(sortie), tokens_total: Math.round(t) }
}
function infConsoEnregistrer(db, { bassin = null, fournisseur = null, compte = null, modele = null, usage = null, ok = true, at = Date.now() } = {}) {
  if (!infMesuresTable(db)) return
  const u = infUsageNormaliser(usage)
  try {
    db.prepare('INSERT INTO ville_inference_consommation(at,bassin,fournisseur,compte,modele,tokens_entree,tokens_sortie,tokens_total,source,ok) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(at, bassin || null, fournisseur || null, compte || null, modele || null, u?.tokens_entree ?? null, u?.tokens_sortie ?? null, u?.tokens_total ?? null, u ? 'fournisseur' : 'absent', ok ? 1 : 0).run()
  } catch {}
}
function infConsoLire(db, { depuis = 0, jusqu = Date.now() } = {}) {
  const out = { jetons: 0, appels: 0, appels_avec_usage: 0, par_bassin: {} }
  if (!db || typeof db.prepare !== 'function' || !infMesuresTable(db)) return out
  try {
    const rows = db.prepare('SELECT * FROM ville_inference_consommation WHERE at>=? AND at<=?').bind(depuis, jusqu).all()?.results || []
    for (const r of rows) {
      const j = Number(r.tokens_total) || ((Number(r.tokens_entree) || 0) + (Number(r.tokens_sortie) || 0))
      out.jetons += j
      out.appels++
      if (j > 0) out.appels_avec_usage++
      const b = r.bassin || 'inconnu'
      if (!out.par_bassin[b]) out.par_bassin[b] = { jetons: 0, appels: 0 }
      out.par_bassin[b].jetons += j
      out.par_bassin[b].appels++
    }
  } catch {}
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

// Comptes d'un fournisseur : une entrée peut porter apiKey, accounts/cles/apiKeys
// (chaque compte = chaîne ou { apiKey|key|cle, nom|label|id }), ou plusieurs entrées
// du même fournisseur dans IDLE_INFERENCE_PROVIDERS. Aucun nom de fournisseur en dur.
export function parseProviders(raw) {
  let data = raw
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return []
    try { data = JSON.parse(text) } catch { return [] }
  }
  if (!Array.isArray(data)) return []
  const groupes = new Map()
  const ordre = []
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const name = String(item.name || '').trim()
    const baseUrl = String(item.baseUrl || '').trim().replace(/\/+$/, '')
    const model = String(item.model || '').trim()
    if (!name || !baseUrl || !model) continue
    try {
      const url = new URL(baseUrl)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    } catch { continue }
    const cooldown = Number(item.cooldownSeconds)
    const cooldownSeconds = Number.isFinite(cooldown) && cooldown > 0 ? cooldown : DEFAULT_COOLDOWN_SECONDS
    if (!groupes.has(name)) { groupes.set(name, { name, baseUrl, model, cooldownSeconds, comptes: [] }); ordre.push(name) }
    const groupe = groupes.get(name)
    const liste = Array.isArray(item.accounts) ? item.accounts
      : Array.isArray(item.comptes) ? item.comptes
      : Array.isArray(item.cles) ? item.cles
      : Array.isArray(item.apiKeys) ? item.apiKeys
      : Array.isArray(item.keys) ? item.keys
      : null
    if (liste) {
      for (const c of liste) {
        if (c == null) continue
        const brut = typeof c === 'string' ? { apiKey: c } : c
        if (typeof brut !== 'object') continue
        const apiKey = brut.apiKey ?? brut.api_key ?? brut.key ?? brut.cle ?? ''
        groupe.comptes.push({
          apiKey: apiKey == null ? '' : String(apiKey),
          libelle: String(brut.libelle ?? brut.label ?? brut.nom ?? brut.name ?? '').trim() || null,
          id: String(brut.id ?? brut.compte ?? brut.account ?? '').trim() || null,
        })
      }
    } else {
      groupe.comptes.push({
        apiKey: item.apiKey == null ? '' : String(item.apiKey),
        libelle: String(item.accountLabel ?? item.compte_libelle ?? item.label ?? '').trim() || null,
        id: String(item.account ?? item.compte ?? '').trim() || null,
      })
    }
  }
  const out = []
  for (const name of ordre) {
    const g = groupes.get(name)
    const vus = new Set()
    let index = 0
    for (const c of g.comptes) {
      const signature = `${c.apiKey}\u0000${c.id || ''}`
      if (vus.has(signature)) continue
      vus.add(signature)
      index++
      const account = c.id || (g.comptes.length === 1 ? 'principal' : `compte-${index}`)
      const suffixeLibelle = c.libelle || (account === 'principal' ? null : account)
      out.push({
        name, baseUrl: g.baseUrl, model: g.model,
        apiKey: c.apiKey,
        cooldownSeconds: g.cooldownSeconds,
        account,
        accountLabel: suffixeLibelle,
        accountKey: `${name}::${account}`,
      })
    }
  }
  return out
}

// Clés d'un même fournisseur depuis l'environnement : variable principale, puis
// suffixes numérotés (_2, _3…) ou _COMPTE_n, sans nom de fournisseur codé en dur.
export function clesEnvMultiples(env = globalThis.process?.env || {}, cleEnv = '') {
  const base = String(cleEnv || '').trim()
  if (!base) return []
  const out = []
  const seen = new Set()
  const ajouter = v => {
    if (v == null) return
    let brut = String(v).trim()
    if (!brut) return
    if (brut.startsWith('[')) {
      try {
        const arr = JSON.parse(brut)
        if (Array.isArray(arr)) { for (const x of arr) ajouter(x); return }
      } catch {}
    }
    if (seen.has(brut)) return
    seen.add(brut)
    out.push(brut)
  }
  const exact = env?.[base]
  if (typeof exact === 'string' && exact.trim().startsWith('[')) {
    try { const arr = JSON.parse(exact); if (Array.isArray(arr)) { for (const x of arr) ajouter(x); return out } } catch {}
  }
  ajouter(exact)
  const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:_\\d+|_COMPTE_\\d+)$', 'i')
  const cles = Object.keys(env || {}).filter(k => re.test(k)).sort((a, b) => {
    const na = Number((a.match(/(\d+)$/) || [])[1] || 0)
    const nb = Number((b.match(/(\d+)$/) || [])[1] || 0)
    return na - nb || a.localeCompare(b)
  })
  for (const k of cles) ajouter(env[k])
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

// Texte libre d'un fournisseur : « retry in 7 hours », « try again in 15 minutes », etc.
function parseRetryTextMs(text) {
  const m = /\b(?:retry|try\s+again|r[ée]essayer|revenir)\s+(?:in|after|dans|apr[èe]s)\s+(\d+(?:\.\d+)?)\s*(ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|jours?|days?|d)\b/i.exec(String(text || ''))
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n) || n <= 0) return null
  const unite = m[2].toLowerCase()
  const facteur = unite === 'ms' ? 1
    : /^(?:s|sec)/.test(unite) ? 1000
    : /^(?:m|min)/.test(unite) ? 60000
    : /^(?:h|hr|hour)/.test(unite) ? 3600000
    : /^(?:j|jour|day)/.test(unite) ? 86400000 : 0
  return facteur ? Math.round(n * facteur) : null
}

function retryDelayMs(response, json, nowMs, detail = '') {
  const header = name => {
    try { return response?.headers?.get?.(name) ?? null } catch { return null }
  }
  for (const name of ['retry-after', 'x-ratelimit-reset', 'ratelimit-reset', 'x-rate-limit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens', 'x-ratelimit-reset-request', 'x-ratelimit-reset-token']) {
    const ms = parseResetValue(header(name), nowMs)
    if (ms !== null && ms > 0) return ms
  }
  for (const value of [json?.retry_after, json?.retryAfter, json?.reset_at, json?.resets_at, json?.error?.retry_after, json?.error?.retryAfter, json?.error?.resets_at, json?.error?.reset_at]) {
    const ms = parseResetValue(value, nowMs)
    if (ms !== null && ms > 0) return ms
  }
  const textes = [detail, json?.error, json?.message, json?.error?.message].filter(Boolean)
  for (const t of textes) {
    const ms = parseRetryTextMs(typeof t === 'string' ? t : JSON.stringify(t))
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

async function writeDecisionJournal(db, { at, action, de, vers, raison, compte = null, http = null, prochainEssaiAt = null }) {
  if (!db || typeof db.prepare !== 'function') return
  try {
    const iso = new Date(at).toISOString()
    const ancien = de || 'aucun'
    const titre = action === 'retour_fournisseur' ? 'Retour de fournisseur'
      : action === 'repos_fournisseur' ? 'Repos de fournisseur'
      : action === 'prochain_essai_fournisseur' ? 'Prochain essai fournisseur'
      : 'Bascule de fournisseur'
    const prochainIso = Number.isFinite(Number(prochainEssaiAt)) && Number(prochainEssaiAt) > 0 ? new Date(Number(prochainEssaiAt)).toISOString() : null
    const cible = compte && compte !== 'principal' ? `${vers} (${compte})` : String(vers || 'fournisseur')
    const motif = action === 'repos_fournisseur' || action === 'prochain_essai_fournisseur'
      ? `${titre} le ${iso} : ${cible} — ${raison}${prochainIso ? ` Prochain essai le ${prochainIso}.` : ''}`.slice(0, 800)
      : `${titre} le ${iso} : ${ancien} → ${vers}${compte && compte !== 'principal' ? ` (compte ${compte})` : ''} — ${raison}.`.slice(0, 800)
    const declencheur = JSON.stringify({ de: de || null, vers, compte: compte || null, http: http ?? null, prochain_essai_at: prochainIso, raison })
    const avant = JSON.stringify({ fournisseur: de || null, compte: compte || null })
    const apres = JSON.stringify({ fournisseur: vers, compte: compte || null, prochain_essai_at: prochainIso })
    const effet = JSON.stringify({ de: de || null, vers, compte: compte || null, raison, prochain_essai_at: prochainIso })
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

async function infAccolonneJournal(db) {
  await infAjouterColonne(db, 'ville_gateway_journal', 'parametres', 'TEXT')
  await infAjouterColonne(db, 'ville_gateway_journal', 'resultat', 'TEXT')
}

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
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT, ok INTEGER NOT NULL DEFAULT 1, auteur TEXT, parametres TEXT, resultat TEXT)`)
    await infAccolonneJournal(db)
    await infExec(db, `CREATE TABLE IF NOT EXISTS ville_inference_agents_primaires (
      agent TEXT PRIMARY KEY, fournisseur TEXT NOT NULL, modele TEXT, maj INTEGER NOT NULL)`)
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
async function infCoffreLireCles(db, slug) {
  const rows = await infAll(db, "SELECT id,libelle,secret_chiffre FROM ville_cles_coffre WHERE fournisseur=? AND portee='inference' AND statut='configure' ORDER BY id", slug)
  const out = []
  const seen = new Set()
  for (const row of rows) {
    if (!row?.secret_chiffre) continue
    const cle = await infDechiffrer(db, row.secret_chiffre)
    if (!cle || seen.has(cle)) continue
    seen.add(cle)
    out.push({ id: row.id, libelle: row.libelle || null, cle })
  }
  return out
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
const INF_CLE_SECRETE = /(^|[_\-.])(cle|api_?key|token|secret|password|passwd|authorization)([_\-.]|$)/i
function infSansSecret(valeur, profondeur = 0) {
  if (profondeur > 8 || valeur === null || valeur === undefined) return valeur
  if (Array.isArray(valeur)) return valeur.map(v => infSansSecret(v, profondeur + 1))
  if (typeof valeur === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(valeur)) {
      if (INF_CLE_SECRETE.test(k) && (typeof v === 'string' || typeof v === 'number')) { out[k] = '•••'; continue }
      out[k] = infSansSecret(v, profondeur + 1)
    }
    return out
  }
  if (typeof valeur === 'string' && valeur.length > 1500) return valeur.slice(0, 1500) + '…'
  return valeur
}
function infTrouverFournisseur(rows, valeur) {
  const q = String(valeur ?? '').trim().toLowerCase()
  if (!q) return null
  return rows.find(r => String(r.id) === q || String(r.slug || '').toLowerCase() === q || String(r.nom || '').toLowerCase() === q) || null
}
const INF_MASQUE = '•••'
function infFusionProfil(base, patch, profondeur = 0) {
  if (profondeur > 12) return patch
  if (patch === INF_MASQUE) return base !== undefined ? base : patch
  if (Array.isArray(patch)) return patch.map((v, i) => infFusionProfil(Array.isArray(base) ? base[i] : undefined, v, profondeur + 1))
  if (patch && typeof patch === 'object') {
    const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) }
    for (const [k, v] of Object.entries(patch)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      out[k] = infFusionProfil(out[k], v, profondeur + 1)
    }
    return out
  }
  return patch
}
function infValiderConfigOpenClaw(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return 'Configuration OpenClaw invalide : objet JSON attendu.'
  try { JSON.parse(JSON.stringify(config)) } catch { return 'Configuration OpenClaw non sérialisable en JSON.' }
  for (const cle of ['gateway', 'tools', 'agents', 'channels', 'session', 'models', 'mcp', 'bindings', 'discovery', 'plugins']) {
    if (config[cle] !== undefined && (config[cle] === null || typeof config[cle] !== 'object' || Array.isArray(config[cle]) && cle !== 'bindings')) {
      if (cle === 'bindings' && Array.isArray(config[cle])) continue
      return `Section « ${cle} » invalide dans la configuration OpenClaw.`
    }
  }
  if (config.agents?.entries !== undefined) {
    if (!config.agents.entries || typeof config.agents.entries !== 'object' || Array.isArray(config.agents.entries)) return 'agents.entries doit être un objet.'
    for (const [id, entree] of Object.entries(config.agents.entries)) {
      if (!entree || typeof entree !== 'object' || Array.isArray(entree)) return `Entrée d'agent invalide : ${id}.`
      if (entree.workspace !== undefined && typeof entree.workspace !== 'string') return `Workspace invalide pour l'agent ${id}.`
      if (entree.model !== undefined && (typeof entree.model !== 'object' || Array.isArray(entree.model))) return `Modèle invalide pour l'agent ${id}.`
      if (entree.tools !== undefined && (entree.tools === null || typeof entree.tools !== 'object' || Array.isArray(entree.tools))) return `Outils invalides pour l'agent ${id}.`
      if (entree.tools?.allow !== undefined && !Array.isArray(entree.tools.allow)) return `tools.allow doit être un tableau pour l'agent ${id}.`
    }
  }
  if (config.gateway !== undefined && config.gateway !== null) {
    if (config.gateway.port !== undefined && !Number.isInteger(Number(config.gateway.port))) return 'gateway.port doit être un entier.'
  }
  if (config.tools?.alsoAllow !== undefined && !Array.isArray(config.tools.alsoAllow)) return 'tools.alsoAllow doit être un tableau.'
  return null
}
function infResumeProfil(config) {
  const entries = config?.agents?.entries && typeof config.agents.entries === 'object' ? config.agents.entries : {}
  const modeles = {}
  for (const [id, e] of Object.entries(entries)) {
    if (e && typeof e === 'object' && (e.model || String(id).startsWith('idle-'))) continue
    const ref = e?.model?.primary || config?.agents?.defaults?.model?.primary || null
    if (ref || e?.model) modeles[id] = ref || '—'
  }
  const agents = Object.keys(entries).filter(id => !/^idle-\d+$/.test(id) && !/^micro-\d+$/.test(id))
  for (const id of agents) modeles[id] = entries[id]?.model?.primary || config?.agents?.defaults?.model?.primary || null
  return {
    modele_par_defaut: config?.agents?.defaults?.model?.primary || null,
    modeles_par_agent: modeles,
    sessions: config?.session ? { ...config.session } : null,
    outils: config?.tools ? infSansSecret(config.tools) : null,
    canaux: config?.channels && typeof config.channels === 'object' ? Object.keys(config.channels) : [],
    agents: Object.keys(entries).length,
  }
}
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
    const retryMs = retryDelayMs(response, data, started, detail)
    return { ok: false, reponse: null, http: response.status, retryDelayMs: retryMs, erreur: `HTTP ${response.status}${detail ? ' — ' + detail.slice(0, 160) : ''}`, ms: Date.now() - started }
  }
  const texte = infTexteReponse(data)
  if (!texte) return { ok: false, reponse: null, http: response.status, erreur: 'Réponse vide ou illisible.', ms: Date.now() - started }
  return { ok: true, reponse: texte.slice(0, 300), modele: String(data?.model || modele).slice(0, 120), http: response.status, usage: data?.usage || null, ms: Date.now() - started }
}
export async function infCompterFournisseurs(db) {
  await infAssurerTablesConsole(db)
  const row = await infOne(db, 'SELECT COUNT(*) AS n FROM ville_inference_fournisseurs WHERE actif=1')
  return Number(row?.n) || 0
}

export function createProviderGateway({ providers, db = null, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS, config = null, env = globalThis.process?.env || {}, direction } = {}) {
  infMesuresTable(db)
  const list = parseProviders(providers)
  const dirBrut = direction !== undefined ? direction : config?.bassins?.direction?.fournisseur
  const consoCfg = { ...DEFAULT_CONSOMMATION, ...(config?.consommation && typeof config.consommation === 'object' ? config.consommation : {}) }
  const cooldownDefautDir = Math.max(1, Number(dirBrut?.cooldown_seconds ?? config?.bassins?.micro?.cooldown_seconds ?? DEFAULT_COOLDOWN_SECONDS) || DEFAULT_COOLDOWN_SECONDS)
  let dir = null
  if (dirBrut && typeof dirBrut === 'object') {
    const baseUrl = String(dirBrut.baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '')
    const model = String(dirBrut.model || 'deepseek-flash').trim()
    try {
      const u = new URL(baseUrl)
      if ((u.protocol === 'http:' || u.protocol === 'https:') && model) {
        const cleEnv = String(dirBrut.cle_env || 'DEEPSEEK_API_KEY').trim() || 'DEEPSEEK_API_KEY'
        const comptesBruts = Array.isArray(dirBrut.comptes) ? dirBrut.comptes
          : Array.isArray(dirBrut.accounts) ? dirBrut.accounts
          : Array.isArray(dirBrut.cles) ? dirBrut.cles
          : Array.isArray(dirBrut.apiKeys) ? dirBrut.apiKeys
          : null
        const comptes = []
        const vus = new Set()
        const ajouter = (cle, libelle = null, id = null) => {
          const value = String(cle ?? '').trim()
          if (vus.has(value)) return
          vus.add(value)
          comptes.push({ cle: value, libelle: libelle || null, account: id || (comptes.length === 0 ? 'principal' : `compte-${comptes.length + 1}`) })
        }
        if (comptesBruts) {
          for (const c of comptesBruts) {
            if (c == null) continue
            if (typeof c === 'string') ajouter(c)
            else ajouter(c.cle ?? c.apiKey ?? c.api_key ?? c.key, c.libelle ?? c.label ?? c.nom ?? null, c.id ?? c.account ?? c.compte ?? null)
          }
        }
        if (dirBrut.cle) ajouter(dirBrut.cle)
        for (const c of clesEnvMultiples(env, cleEnv)) ajouter(c)
        if (!comptes.length) ajouter('')
        dir = {
          name: String(dirBrut.nom || 'deepseek').trim() || 'deepseek',
          libelle: String(dirBrut.libelle || 'DeepSeek officiel'),
          baseUrl, model, cooldownSeconds: cooldownDefautDir,
          cleEnv,
          cle: String(dirBrut.cle || comptes[0]?.cle || '').trim(),
          comptes,
          modele_servi: dirBrut.modele_servi || null,
          source: dirBrut.source || null,
          prix: dirBrut.prix_usd_par_million_tokens || dirBrut.prix || {},
        }
      }
    } catch { dir = null }
  }
  if (!list.length && !dir) return null
  infBassinsTable(db)
  const comptesPersistes = infComptesLire(db)
  const nowInit = now()
  const state = list.map(p => {
    const m = comptesPersistes[p.accountKey] || null
    const retry = m && Number(m.retry_until) > nowInit ? Number(m.retry_until) : 0
    return {
      ...p,
      coolUntil: retry,
      down: Boolean(m && !m.ok && retry > nowInit) || Boolean(m && !m.ok && !retry),
      lastReason: m?.erreur || null,
      lastHttp: m?.http ?? null,
      lastAt: m?.at ?? null,
      prochainEssaiAt: retry || null,
    }
  })
  const providerUrl = new Map(state.map(p => [p.accountKey, completionsUrl(p.baseUrl)]))
  if (dir) {
    for (const compte of dir.comptes) {
      const cleCompte = `${dir.name}::${compte.account}`
      const cleValeur = String(compte.cle || '').trim()
      const m = comptesPersistes[cleCompte] || null
      const retry = m && Number(m.retry_until) > nowInit ? Number(m.retry_until) : 0
      Object.assign(compte, {
        name: dir.name, baseUrl: dir.baseUrl, model: dir.model, cooldownSeconds: dir.cooldownSeconds,
        prix: dir.prix, libelleDir: dir.libelle,
        apiKey: cleValeur, cle: cleValeur,
        coolUntil: retry,
        down: Boolean(m && !m.ok && retry > nowInit) || Boolean(m && !m.ok && !retry),
        lastReason: m?.erreur || null, lastHttp: m?.http ?? null, lastAt: m?.at ?? null,
        prochainEssaiAt: retry || null, accountKey: cleCompte,
        accountLabel: compte.libelle || (compte.account === 'principal' ? null : compte.account),
      })
    }
  }
  let active = null
  let activeAccount = null
  let activeAccountKey = null
  let dirActiveAccount = null
  let mesureDemarrageCache = null
  const providerNames = () => [...new Set(state.map(p => p.name))]
  const nomCompte = p => p.account && p.account !== 'principal' ? `${p.name} (${p.account})` : p.name
  const etatCompteVue = p => {
    const cooling = p.coolUntil > now()
    return {
      nom: p.name, compte: p.account, libelle: p.accountLabel || null, modele: p.model,
      cooling, cooldownUntil: p.coolUntil || null, retry_until: p.coolUntil || null,
      prochain_essai_at: cooling ? p.coolUntil : null,
      prochain_essai_iso: cooling ? new Date(p.coolUntil).toISOString() : null,
      lastReason: p.lastReason || null, http: p.lastHttp ?? null,
      mesure: null,
    }
  }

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
      response = await fetchImpl(providerUrl.get(p.accountKey || p.name), {
        method: 'POST', redirect: 'error', headers,
        signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)),
        body: JSON.stringify(body),
      })
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      const short = timedOut ? 'délai dépassé' : 'erreur réseau'
      return { ok: false, quota: false, http: null, short, detail: '', cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.round(p.cooldownSeconds * 1000)) }
    }
    if (!response || !response.ok) {
      const status = Number(response?.status) || 0
      let raw = ''
      try { raw = await response.text() } catch {}
      let json = null
      try { json = raw ? JSON.parse(raw) : null } catch {}
      const detail = errorDetailFromBody(raw, json)
      const hinted = retryDelayMs(response, json, startedAt, detail)
      const cooldownMs = hinted && hinted > 0 ? Math.min(hinted, MAX_COOLDOWN_MS) : Math.min(MAX_COOLDOWN_MS, Math.round(p.cooldownSeconds * 1000))
      if (status === 429 || status === 402) {
        const short = status === 429 ? 'HTTP 429 (quota épuisé)' : 'HTTP 402 (crédit épuisé)'
        return { ok: false, quota: true, http: status || null, short, cooldownMs, detail, retryHintMs: hinted || null }
      }
      const short = status === 401 ? 'HTTP 401 (clé refusée)' : status === 403 ? 'HTTP 403 (clé refusée)'
        : status >= 500 ? `HTTP ${status} (erreur serveur)` : `HTTP ${status || '?'}`
      // 401/403/5xx : le compte est mis en repos aussi, pour ne pas être cogné à chaque cycle.
      return { ok: false, quota: false, http: status || null, short, cooldownMs, detail, retryHintMs: hinted || null }
    }
    let raw = ''
    let data = null
    try {
      raw = await response.text()
      data = JSON.parse(raw)
    } catch {
      return { ok: false, quota: false, http: response.status || null, short: 'réponse illisible', cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.round(p.cooldownSeconds * 1000)) }
    }
    if (!readContent(data)) return { ok: false, quota: false, http: response.status || null, short: 'réponse illisible', cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.round(p.cooldownSeconds * 1000)) }
    return { ok: true, data, model, http: response.status || 200, modeleRepondu: String(data?.model || model), usage: data?.usage || null }
  }

  async function enregistrerResultatCompte(p, result, { bassin, at, modele = null } = {}) {
    const cool = !result.ok && result.cooldownMs ? at + Math.max(0, Number(result.cooldownMs) || 0) : 0
    p.down = !result.ok
    p.lastHttp = result.http ?? null
    p.lastAt = at
    p.lastReason = result.ok ? null : result.short
    if (result.ok) {
      p.coolUntil = 0
      p.prochainEssaiAt = null
    } else {
      p.coolUntil = cool
      p.prochainEssaiAt = cool || null
    }
    infMesureEnregistrer(db, {
      fournisseur: p.name, bassin, baseUrl: p.baseUrl, modele: modele || p.model, http: result.http ?? null,
      ok: Boolean(result.ok), modeleRepondu: result.modeleRepondu || null,
      erreur: result.ok ? '' : (result.short || result.detail || ''), retryUntil: result.ok ? null : cool, prochainEssaiAt: result.ok ? null : cool, at,
    })
    infCompteEnregistrer(db, {
      fournisseur: p.name, compte: p.account || 'principal', bassin, baseUrl: p.baseUrl, modele: modele || p.model,
      http: result.http ?? null, ok: Boolean(result.ok), modeleRepondu: result.modeleRepondu || null,
      erreur: result.ok ? '' : (result.short || result.detail || ''), retryUntil: result.ok ? null : cool, prochainEssaiAt: result.ok ? null : cool,
      retryHint: Boolean(result.retryHintMs), at,
    })
    if (!result.ok && cool > at) {
      await writeDecisionJournal(db, {
        at, action: 'repos_fournisseur', de: bassin === 'direction' && dir ? dir.name : null, vers: p.name,
        compte: p.account || null, http: result.http ?? null, prochainEssaiAt: cool,
        raison: `${result.short || 'échec'}${result.detail ? ' — ' + result.detail : ''}${result.retryHintMs ? `, Retry-After ${Math.round(result.retryHintMs / 1000)} s` : ''}, repos ${Math.max(1, Math.round((cool - at) / 1000))} s`,
      })
    }
    return cool
  }

  function heureMinute(ms) {
    const d = new Date(ms)
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0')
  }
  function codesEtat(liste) {
    return liste.map(p => `${nomCompte(p)} HTTP ${p.lastHttp ?? (p.lastReason ? p.lastReason.replace(/^HTTP (\d+).*$/, '$1') : '—')}${p.lastReason && !/^HTTP/.test(p.lastReason) ? ' (' + p.lastReason + ')' : p.lastReason && /^HTTP \d+/.test(p.lastReason) && !p.lastHttp ? '' : ''}`).join(', ')
  }

  async function executerMicro(messages, options = {}, { de: deInitial = null, motif: motifInitial = '', bassinEffectif = 'micro' } = {}) {
    const nowMs = now()
    if (!state.length) {
      infEnregistrer(db, 'micro', { at: nowMs, attente: true })
      return { ok: false, status: 503, exhausted: true, message: 'tous les fournisseurs sont épuisés — bassin micro en attente : aucun fournisseur gratuit configuré (IDLE_INFERENCE_PROVIDERS), aucun repli sur le bassin payant.' }
    }
    const cooling = state.filter(p => p.coolUntil > nowMs)
    const eligible = state.filter(p => p.coolUntil <= nowMs)
    const fournisseurPrimaire = String(options?.fournisseurPrimaire || '').trim().toLowerCase()
    if (fournisseurPrimaire) {
      eligible.sort((a, b) => (a.name.toLowerCase() === fournisseurPrimaire ? 0 : 1) - (b.name.toLowerCase() === fournisseurPrimaire ? 0 : 1))
    }
    if (!eligible.length) {
      const prochain = Math.min(...state.map(p => p.coolUntil).filter(t => t > nowMs))
      const attente = Math.max(1, Math.ceil((prochain - nowMs) / 1000))
      infEnregistrer(db, 'micro', { at: nowMs, attente: true })
      const cause = deInitial && motifInitial ? `${deInitial} : ${motifInitial} ; ` : ''
      const details = cooling.map(p => `${nomCompte(p)} : ${p.lastReason || 'en repos'}`).join(', ')
      const codes = cooling.map(p => `${nomCompte(p)} HTTP ${p.lastHttp ?? '—'}${p.lastReason && !String(p.lastReason).startsWith('HTTP') ? ' (' + p.lastReason + ')' : ''}`).join(', ')
      const prochainIso = new Date(prochain).toISOString()
      return {
        ok: false, status: 503, exhausted: true, prochainEssaiAt: prochain, codes,
        message: `tous les fournisseurs sont épuisés — ${cause}en repos encore ${attente} s (${details}) · prochain essai à ${heureMinute(prochain)} (${prochainIso}) · codes : ${codes || 'aucun'} · bassin micro en attente, aucun repli sur le bassin payant`,
      }
    }
    const failures = []
    for (const p of eligible) {
      const wasDown = p.down
      const lastReasonAvant = p.lastReason
      const estPrimaire = Boolean(fournisseurPrimaire) && p.name.toLowerCase() === fournisseurPrimaire
      const optionsAppel = fournisseurPrimaire && !estPrimaire ? { ...options, model: undefined } : options
      const result = await callProvider(p, { messages, options: optionsAppel })
      const at = now()
      infEnregistrer(db, 'micro', { at, ok: result.ok })
      const cool = await enregistrerResultatCompte(p, result, { bassin: 'micro', at, modele: result.model || p.model })
      infConsoEnregistrer(db, { bassin: 'micro', fournisseur: p.name, compte: p.account, modele: result.model || p.model, usage: result.usage || null, ok: result.ok, at })
      if (result.ok) {
        const previous = active
        const previousAccount = activeAccount
        active = p.name
        activeAccount = p.account || 'principal'
        activeAccountKey = p.accountKey
        const modele = result.model || p.model
        infEffectifEnregistrer(db, bassinEffectif, { fournisseur: p.name, modele, compte: p.account, at })
        p.lastReason = null
        if (deInitial) {
          const details = [motifInitial || 'fournisseur précédent en échec']
          for (const f of failures) details.push(`${f.compte && f.compte !== 'principal' ? `${f.name} (${f.compte})` : f.name} : ${f.short}`)
          for (const c of cooling) details.push(`${nomCompte(c)} : ${c.lastReason || 'en repos'}`)
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: deInitial, vers: p.name, compte: p.account, http: result.http ?? null, raison: details.join(' ; ') })
        } else if (wasDown) {
          const de = previous && previous !== p.name ? previous : (previous || p.name)
          const raison = `${nomCompte(p)} de nouveau disponible${lastReasonAvant ? ` (après ${lastReasonAvant})` : ''}`
          await writeDecisionJournal(db, { at, action: 'retour_fournisseur', de, vers: p.name, compte: p.account, http: result.http ?? null, raison })
        } else if (previous && previous !== p.name) {
          const first = failures[0]
          const raison = first ? `${nomCompte(first)} : ${first.short}${first.cooldownMs ? `, repos ${Math.round(first.cooldownMs / 1000)} s` : ''}` : 'fournisseur actif changé'
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: previous, vers: p.name, compte: p.account, http: result.http ?? null, raison })
        } else if (previous && previous === p.name && previousAccount && previousAccount !== (p.account || 'principal')) {
          const first = failures[0]
          const raison = `compte ${previousAccount} → ${p.account}${first ? ` (${first.short})` : ''}`
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: `${previous} (${previousAccount})`, vers: p.name, compte: p.account, http: result.http ?? null, raison })
        } else if (!previous && failures.length) {
          const first = failures[0]
          await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: first.name, vers: p.name, compte: p.account, http: result.http ?? null, raison: `${first.compte && first.compte !== 'principal' ? `${first.name} (${first.compte})` : first.name} : ${first.short}${first.cooldownMs ? `, repos ${Math.round(first.cooldownMs / 1000)} s` : ''}` })
        }
        const data = result.data && typeof result.data === 'object' ? result.data : {}
        return { ok: true, data, model: `${p.name}/${modele}`, compte: p.account || 'principal' }
      }
      failures.push({ name: p.name, compte: p.account || 'principal', http: result.http ?? null, short: result.short, detail: result.detail || '', cooldownMs: result.cooldownMs || 0, retryAt: cool || null })
    }
    const pieces = []
    if (deInitial && motifInitial) pieces.push(`${deInitial} : ${motifInitial}`)
    for (const f of failures) pieces.push(`${f.compte && f.compte !== 'principal' ? `${f.name} (${f.compte})` : f.name} : ${f.short}${f.cooldownMs ? `, repos ${Math.round(f.cooldownMs / 1000)} s` : ''}`)
    for (const p of cooling) pieces.push(`${nomCompte(p)} : en repos (${p.lastReason || 'quota'})`)
    const restants = state.map(p => p.coolUntil).filter(t => t > now())
    const prochain = restants.length ? Math.min(...restants) : null
    const prochainIso = prochain ? new Date(prochain).toISOString() : null
    const codes = state.map(p => `${nomCompte(p)} HTTP ${p.lastHttp ?? '—'}`).join(', ')
    return {
      ok: false, status: 503, exhausted: true, prochainEssaiAt: prochain, codes,
      message: `tous les fournisseurs sont épuisés — ${pieces.join(' ; ') || 'aucun fournisseur disponible'}${prochain ? ` · prochain essai à ${heureMinute(prochain)} (${prochainIso})` : ''} · codes : ${codes || 'aucun'} · bassin micro en attente, aucun repli sur le bassin payant`,
    }
  }

  async function appelDirectionCompte(compte, modelDir, messages, options = {}) {
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + compte.apiKey }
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
        return { ok: false, http: null, short: timedOut ? 'délai dépassé' : 'erreur réseau', detail: '', cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.round(compte.cooldownSeconds * 1000)) }
      }
      if (!response || !response.ok) {
        const status = Number(response?.status) || 0
        let raw = ''
        try { raw = await response.text() } catch {}
        let json = null
        try { json = raw ? JSON.parse(raw) : null } catch {}
        const detail = errorDetailFromBody(raw, json)
        const hinted = retryDelayMs(response, json, now(), detail)
        const short = status === 401 || status === 403 ? `HTTP ${status} (clé refusée)`
          : status === 402 ? 'HTTP 402 (crédit épuisé)' : status === 429 ? 'HTTP 429 (quota épuisé)'
          : status >= 500 ? `HTTP ${status} (erreur serveur)` : `HTTP ${status || '?'}`
        return {
          ok: false, http: status || null, short, detail, retryHintMs: hinted || null,
          cooldownMs: hinted && hinted > 0 ? Math.min(hinted, MAX_COOLDOWN_MS) : Math.min(MAX_COOLDOWN_MS, Math.round(compte.cooldownSeconds * 1000)),
        }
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
        const why = `réponse illisible après relance (max_tokens ${maxTokens})`
        return { ok: false, http: response?.status || null, short: why, detail: '', cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.round(compte.cooldownSeconds * 1000)) }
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
        const why = aRaisonne
          ? `raisonnement sans contenu final${relance ? ' après relance' : ''} (max_tokens ${maxTokens})`
          : truncated ? `sortie tronquée sans contenu final (max_tokens ${maxTokens})` : 'réponse vide'
        return { ok: false, http: response?.status || null, short: why, detail: '', cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.round(compte.cooldownSeconds * 1000)) }
      }
      return { ok: true, data, http: response.status || 200, modeleRepondu: String(data?.model || modelDir), usage: data?.usage || null }
    }
  }

  async function appelerDirection(messages, options = {}) {
    const modelDir = String(options?.model || '').trim() || dir?.model || ''
    let dirFail = null
    if (!dir) {
      dirFail = { short: 'Bassin direction non configuré.', http: null, detail: '', cleAbsente: true }
    } else if (!dir.comptes.some(c => c.apiKey)) {
      dirFail = { short: `Bassin direction indisponible : clé payante absente (${dir.cleEnv}).`, http: null, detail: '', cleAbsente: true }
      infMesureEnregistrer(db, { fournisseur: dir.name, bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: null, ok: false, erreur: 'clé payante absente', at: now() })
      infCompteEnregistrer(db, { fournisseur: dir.name, compte: 'principal', bassin: 'direction', baseUrl: dir.baseUrl, modele: modelDir, http: null, ok: false, erreur: 'clé payante absente', at: now() })
    } else {
      const nowD = now()
      const avecCle = dir.comptes.filter(c => c.apiKey)
      const eligible = avecCle.filter(c => c.coolUntil <= nowD)
      const enRepos = avecCle.filter(c => c.coolUntil > nowD)
      const echecs = []
      for (const compte of eligible) {
        const result = await appelDirectionCompte(compte, modelDir, messages, options)
        const at = now()
        if (result.ok) {
          const cout = coutDirectionUsd(result.data?.usage, dir.prix)
          infEnregistrer(db, 'direction', { at, ok: true, cout })
          infConsoEnregistrer(db, { bassin: 'direction', fournisseur: dir.name, compte: compte.account, modele: modelDir, usage: result.data?.usage || null, ok: true, at })
          await enregistrerResultatCompte(compte, { ...result, modeleRepondu: String(result.data?.model || modelDir) }, { bassin: 'direction', at, modele: modelDir })
          compte.lastReason = null
          dirActiveAccount = compte.account
          infEffectifEnregistrer(db, 'direction', { fournisseur: dir.name, modele: modelDir, compte: compte.account, at })
          if (echecs.length || enRepos.length) {
            const details = [...echecs.map(f => `${f.nomCompte} : ${f.short}`), ...enRepos.map(c => `${nomCompte(c)} : en repos (${c.lastReason || 'quota'})`)]
            await writeDecisionJournal(db, { at, action: 'bascule_fournisseur', de: echecs[0]?.nom || enRepos[0]?.name || dir.name, vers: dir.name, compte: compte.account, http: result.http ?? null, raison: details.join(' ; ') })
          }
          return Response.json({ ...result.data, model: `${dir.name}/${modelDir}` })
        }
        infEnregistrer(db, 'direction', { at, ok: false })
        await enregistrerResultatCompte(compte, result, { bassin: 'direction', at, modele: modelDir })
        echecs.push({ nom: nomCompte(compte), nomCompte: nomCompte(compte), short: result.short, detail: result.detail, http: result.http, compte: compte.account })
      }
      if (echecs.length) {
        const dernier = echecs[0]
        dirFail = { short: dernier.short, http: dernier.http ?? null, detail: dernier.detail || '', cleAbsente: false, compte: dernier.compte, echecs }
      } else {
        const premier = enRepos[0]
        const prochain = enRepos.length ? Math.min(...enRepos.map(c => c.coolUntil)) : null
        dirFail = { short: premier?.lastReason || 'en repos', http: premier?.lastHttp ?? null, detail: '', cleAbsente: false, enRepos: true, prochainEssaiAt: prochain }
      }
    }
    if (state.length) {
      const motif = `${dirFail.short}${dirFail.detail ? ' — ' + dirFail.detail : ''}${dirFail.echecs && dirFail.echecs.length > 1 ? ' ; ' + dirFail.echecs.slice(1).map(f => `${f.nomCompte} : ${f.short}`).join(' ; ') : ''}`
      const repli = await executerMicro(messages, { ...options, model: undefined }, {
        de: dir?.name || 'direction',
        motif,
        bassinEffectif: 'direction',
      })
      if (repli.ok) return Response.json({ ...repli.data, model: repli.model })
      const prochain = repli.prochainEssaiAt || dirFail.prochainEssaiAt || null
      return Response.json({ error: { message: repli.message, type: 'providers_exhausted', prochain_essai_at: prochain ? new Date(prochain).toISOString() : null } }, { status: 503, headers: prochain ? { 'x-next-attempt-at': String(prochain) } : {} })
    }
    if (dirFail.cleAbsente) {
      const msg = dir ? dirFail.short : 'Bassin direction non configuré.'
      return Response.json({ error: { message: msg, type: 'direction_indisponible' } }, { status: 503 })
    }
    const suffixe = dirFail.detail ? ' — ' + dirFail.detail : ''
    const prochain = dirFail.prochainEssaiAt ? ` · prochain essai à ${heureMinute(dirFail.prochainEssaiAt)} (${new Date(dirFail.prochainEssaiAt).toISOString()})` : ''
    return Response.json({ error: { message: `bassin direction (${modelDir}) : ${dirFail.short}${suffixe}${prochain}`, type: 'direction_error' } }, { status: 502 })
  }

  async function appelerMicro(messages, options = {}) {
    const res = await executerMicro(messages, options)
    if (res.ok) return Response.json({ ...res.data, model: res.model })
    const prochain = res.prochainEssaiAt || null
    return Response.json(
      { error: { message: res.message, type: 'providers_exhausted', prochain_essai_at: prochain ? new Date(prochain).toISOString() : null } },
      { status: 503, headers: prochain ? { 'x-next-attempt-at': String(prochain) } : {} },
    )
  }

  async function infosAgent(id) {
    if (!id || !db || typeof db.prepare !== 'function') return null
    try {
      const row = await db.prepare('SELECT data,model FROM ville_personnages WHERE id=?').bind(id).first()
      if (!row?.data) return null
      const d = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
      let primaire = null
      try { primaire = (await db.prepare('SELECT * FROM ville_inference_agents_primaires WHERE agent=?').bind(id).first()) || null } catch {}
      return {
        role: d?.role || '', chef: d?.chef === true, kind: d?.kind || '',
        bassin: d?.bassin === 'direction' || d?.bassin === 'micro' ? d.bassin : null,
        model: row.model && row.model !== 'auto' ? String(row.model) : '',
        primaire: primaire && primaire.fournisseur ? { fournisseur: String(primaire.fournisseur), modele: primaire.modele || null } : null,
      }
    } catch { return null }
  }

  async function gateway(profile, messages, options = {}) {
    const id = typeof options?.agent === 'string' ? options.agent.trim() : ''
    const infos = id ? await infosAgent(id) : null
    const bassin = infos?.bassin || bassinPourAgent({ id, ...(infos || {}) }, config)
    const opts = { ...options }
    if (!opts.model && infos?.model) opts.model = infos.model
    const primaire = infos?.primaire || null
    if (primaire?.fournisseur) {
      const nom = String(primaire.fournisseur).toLowerCase()
      const modelePrimaire = String(primaire.modele || infos?.model || opts.model || '').trim()
      const libre = state.some(p => p.name.toLowerCase() === nom)
      // Un primaire n'est honoré que dans son propre bassin : un agent micro ne
      // consomme jamais le fournisseur payant, même si une ancienne ligne primaire
      // payante est restée en base (changement ville-wide ou reprise).
      if (bassin === 'micro' && libre) {
        return appelerMicro(messages, { ...opts, ...(modelePrimaire ? { model: modelePrimaire } : {}), fournisseurPrimaire: nom })
      }
      if (bassin === 'direction' && dir && dir.name.toLowerCase() === nom) {
        return appelerDirection(messages, { ...opts, ...(modelePrimaire ? { model: modelePrimaire } : {}) })
      }
    }
    if (bassin === 'direction') return appelerDirection(messages, opts)
    return appelerMicro(messages, opts)
  }

  gateway.status = () => {
    const nowMs = now()
    const couts = infLireBassins(db)
    const mesures = infMesuresLire(db)
    const mesuresComptes = infComptesLire(db)
    const effectifs = infEffectifsLire(db)
    const vueMesure = nom => {
      const m = nom ? mesures[nom] : null
      return m ? { ok: m.ok, http: m.http ?? null, at: m.at, modele: m.modele || null, modele_repondu: m.modele_repondu || null, erreur: m.erreur || '', retry_until: m.retry_until ?? null, prochain_essai_at: m.prochain_essai_at ?? m.retry_until ?? null } : null
    }
    const vueCompte = p => {
      const m = mesuresComptes[p.accountKey || `${p.name}::${p.account || 'principal'}`] || null
      const cooling = p.coolUntil > nowMs
      return {
        name: p.name, nom: p.name, compte: p.account || 'principal', libelle: p.accountLabel || null, modele: p.model,
        cooling, cooldownUntil: p.coolUntil || null, retry_until: p.coolUntil || null,
        prochain_essai_at: cooling ? p.coolUntil : null, prochain_essai_iso: cooling ? new Date(p.coolUntil).toISOString() : null,
        lastReason: p.lastReason || null, http: p.lastHttp ?? m?.http ?? null,
        ok: m ? m.ok : null, at: m?.at ?? p.lastAt ?? null,
        erreur: p.lastReason || m?.erreur || '',
        mesure: m ? { ok: m.ok, http: m.http ?? null, at: m.at, modele: m.modele || null, modele_repondu: m.modele_repondu || null, erreur: m.erreur || '', retry_until: m.retry_until ?? null, prochain_essai_at: m.prochain_essai_at ?? m.retry_until ?? null } : vueMesure(p.name),
      }
    }
    const providers = state.map(p => ({ ...vueCompte(p), model: p.model }))
    const groupes = new Map()
    for (const p of state) {
      if (!groupes.has(p.name)) groupes.set(p.name, { nom: p.name, fournisseur: p.name, comptes: [] })
      groupes.get(p.name).comptes.push(vueCompte(p))
    }
    const fournisseurs = [...groupes.values()].map(g => {
      const enRepos = g.comptes.length > 0 && g.comptes.every(c => c.cooling)
      const eligible = g.comptes.some(c => !c.cooling)
      const prochain = enRepos ? Math.min(...g.comptes.map(c => c.cooldownUntil).filter(Boolean)) : null
      const httpDernier = [...g.comptes].reverse().find(c => c.http != null)?.http ?? vueMesure(g.nom)?.http ?? null
      return {
        ...g, bassin: 'micro', disponible: eligible, en_repos: enRepos,
        prochain_essai_at: prochain, prochain_essai_iso: prochain ? new Date(prochain).toISOString() : null,
        http: httpDernier,
        codes: g.comptes.map(c => ({ compte: c.compte, http: c.http, ok: c.ok, erreur: c.erreur || '', at: c.at, prochain_essai_at: c.prochain_essai_at })),
        mesure: vueMesure(g.nom),
      }
    })
    const dirComptes = dir ? dir.comptes.filter(c => c.apiKey).map(c => ({ ...vueCompte(c), cle_configuree: Boolean(c.apiKey) })) : []
    const dirEnRepos = dirComptes.length > 0 && dirComptes.every(c => c.cooling)
    const dirEligible = dirComptes.some(c => !c.cooling)
    const dirProchain = dirEnRepos ? Math.min(...dirComptes.map(c => c.cooldownUntil).filter(Boolean)) : null
    const dirMesure = vueMesure(dir?.name)
    const dirHttp = [...dirComptes].reverse().find(c => c.http != null)?.http ?? dirMesure?.http ?? null
    const directionVue = {
      disponible: dirComptes.length > 0, fournisseur: dir?.name || null, modele: dir?.model || null,
      modele_effectif: effectifs.direction?.modele || dir?.model || null, compte_effectif: effectifs.direction?.compte || dirActiveAccount || null,
      libelle: dir?.libelle || null, base_url: dir?.baseUrl || null, prix: dir?.prix || null, modele_servi: dir?.modele_servi || null, source: dir?.source || null,
      cle_env: dir?.cleEnv || 'DEEPSEEK_API_KEY', appels: Number(couts.direction?.appels) || 0, cout_usd: Number(couts.direction?.cout_usd) || 0,
      mesure: dirMesure,
      disponible_maintenant: dirEligible, en_repos: dirEnRepos, prochain_essai_at: dirProchain,
      prochain_essai_iso: dirProchain ? new Date(dirProchain).toISOString() : null,
      retry_until: dirProchain, http: dirHttp,
      comptes: dirComptes.map(c => ({ compte: c.compte, libelle: c.libelle, cle_configuree: c.cle_configuree, cooling: c.cooling, http: c.http, ok: c.ok, lastReason: c.lastReason, prochain_essai_at: c.prochain_essai_at, prochain_essai_iso: c.prochain_essai_iso, retry_until: c.retry_until, at: c.at })),
      codes: dirComptes.map(c => ({ compte: c.compte, http: c.http, ok: c.ok, erreur: c.lastReason || '', at: c.at, prochain_essai_at: c.prochain_essai_at })),
    }
    const microComptes = [...groupes.values()].flatMap(g => g.comptes)
    const microEnAttente = !state.length || microComptes.every(c => c.cooling)
    const microEnReposNoms = [...groupes.values()].filter(g => g.comptes.length && g.comptes.every(c => c.cooling)).map(g => g.nom)
    const microProchain = microEnAttente && state.length ? Math.min(...state.map(p => p.coolUntil).filter(Boolean)) : null
    const tousComptes = [...state.map(p => ({ ...vueCompte(p), bassin: 'micro', avec_cle: true })), ...dirComptes.map(c => ({ ...c, bassin: 'direction', avec_cle: true }))]
    const aucunDisponible = tousComptes.length > 0 && tousComptes.every(c => c.cooling)
    const prochainGlobal = aucunDisponible ? Math.min(...tousComptes.map(c => c.cooldownUntil).filter(Boolean)) : null
    const prochainIso = prochainGlobal ? new Date(prochainGlobal).toISOString() : null
    const heureMinute = ms => {
      const d = new Date(ms)
      return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0')
    }
    const disponibilite = {
      disponible: tousComptes.length > 0 && !aucunDisponible,
      aucun_disponible: aucunDisponible,
      prochain_essai_at: prochainGlobal,
      prochain_essai_iso: prochainIso,
      prochain_essai_heure: prochainGlobal ? heureMinute(prochainGlobal) : null,
      message: aucunDisponible
        ? `aucun fournisseur disponible — prochain essai à ${heureMinute(prochainGlobal)} (${prochainIso})`
        : tousComptes.length ? 'fournisseur disponible' : 'aucun fournisseur configuré',
      codes: [...new Set(tousComptes.map(c => c.name))].map(nom => {
        const cs = tousComptes.filter(c => c.name === nom)
        return { fournisseur: nom, codes: cs.map(c => ({ compte: c.compte, http: c.http, erreur: c.lastReason || c.erreur || '', prochain_essai_at: c.prochain_essai_at })) }
      }),
    }
    return {
      active, activeAccount, providers, fournisseurs, disponibilite,
      allCooling: (state.length > 0 && state.every(p => p.coolUntil > nowMs)) || (state.length === 0 && dirComptes.length > 0 && dirComptes.every(c => c.cooling)),
      prochaineDisponibiliteAt: prochainGlobal,
      bassins: {
        direction: directionVue,
        micro: {
          fournisseurs: providerNames(), en_repos: microEnReposNoms,
          en_attente: microEnAttente, disponible_maintenant: !microEnAttente,
          prochain_essai_at: microProchain, prochain_essai_iso: microProchain ? new Date(microProchain).toISOString() : null,
          modele_effectif: effectifs.micro?.modele || state[0]?.model || null,
          compte_effectif: effectifs.micro?.compte || activeAccount || null,
          appels_gratuits: Number(couts.micro?.appels) || 0, attentes: Number(couts.micro?.attentes) || 0,
          mesures: Object.fromEntries(providerNames().map(nom => [nom, vueMesure(nom)])),
          comptes: microComptes,
          codes: microComptes.map(c => ({ fournisseur: c.name, compte: c.compte, http: c.http, ok: c.ok, erreur: c.lastReason || c.erreur || '', at: c.at, prochain_essai_at: c.prochain_essai_at })),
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
  let clesPourProfil = { direction: [], micro: new Map() }
  let effectifs = {}
  let ciblesSonde = { comptes: [] }
  let mesureDemarrageCache = null
  let mesureEnCours = false
  const notifier = async () => { if (typeof options.onChange === 'function') { try { await options.onChange(runtime) } catch {} } }

  const profileExplicite = Boolean(options.profilePath || env?.OPENCLAW_CONFIG_PATH)
  const profileFichier = String(options.profilePath || env?.OPENCLAW_CONFIG_PATH || '/data/profiles/openclaw.json').trim()
  const ctx = { db, env, cfg, fetchImpl, now, timeoutMs, profileFichier, profileExplicite }

  async function journaliser(action, detail, ok = true, auteur = 'systeme', meta = null) {
    if (!db) return
    await infAssurerTablesConsole(db)
    let parametres = null, resultat = null
    try { if (meta && meta.parametres !== undefined) parametres = JSON.stringify(infSansSecret(meta.parametres)).slice(0, 2400) } catch {}
    try { if (meta && meta.resultat !== undefined) resultat = JSON.stringify(infSansSecret(meta.resultat)).slice(0, 2400) } catch {}
    await infExec(db, 'INSERT INTO ville_gateway_journal(at,action,detail,ok,auteur,parametres,resultat) VALUES(?,?,?,?,?,?,?)',
      now(), infTexte(action, 80), infTexte(detail, 800), ok ? 1 : 0, infTexte(auteur || 'systeme', 60), parametres, resultat)
  }
  async function journalRecent(limit = 30) {
    if (!db) return []
    await infAssurerTablesConsole(db)
    const lire = v => { if (v === null || v === undefined || v === '') return null; try { return JSON.parse(v) } catch { return v } }
    return (await infAll(db, 'SELECT * FROM ville_gateway_journal ORDER BY id DESC LIMIT ?', limit)).map(r => ({
      ...r, ok: Number(r.ok) === 1, agent: r.auteur || null,
      parametres: lire(r.parametres), resultat: lire(r.resultat),
    }))
  }

  async function comptesDirection(slug, cleEnv, dirCfgBrut) {
    const comptes = []
    const vus = new Set()
    const ajouter = (cle, libelle = null, id = null) => {
      const v = String(cle ?? '').trim()
      if (!v || vus.has(v)) return
      vus.add(v)
      comptes.push({ cle: v, libelle: libelle || null, account: id || null })
    }
    for (const sourceCles of [dirCfgBrut?.comptes, dirCfgBrut?.accounts, dirCfgBrut?.cles, dirCfgBrut?.apiKeys]) {
      if (!Array.isArray(sourceCles)) continue
      for (const c of sourceCles) {
        if (c == null) continue
        if (typeof c === 'string') ajouter(c)
        else ajouter(c.cle ?? c.apiKey ?? c.api_key ?? c.key, c.libelle ?? c.label ?? c.nom ?? null, c.id ?? c.account ?? c.compte ?? null)
      }
    }
    if (dirCfgBrut?.cle) ajouter(dirCfgBrut.cle)
    if (db) for (const c of await infCoffreLireCles(db, slug)) ajouter(c.cle, c.libelle, null)
    for (const c of clesEnvMultiples(env, cleEnv)) ajouter(c)
    return comptes.map((c, i) => ({
      ...c, account: c.account || (comptes.length === 1 ? 'principal' : `compte-${i + 1}`),
      libelle: c.libelle || (comptes.length > 1 ? `compte-${i + 1}` : null),
    }))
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
      const comptes = await comptesDirection(selDirRow.slug, cleEnvDefaut, dirCfg)
      const cle = comptes[0]?.cle || ''
      direction = {
        nom: selDirRow.slug, libelle: selDirRow.nom, baseUrl: selDirRow.base_url,
        model: infTexte(selDir?.modele || selDirRow.modele, 120) || selDirRow.modele, cleEnv: cleEnvDefaut, cle, comptes,
        source: cle ? 'base' : 'aucune', modele_servi: dirCfg?.modele_servi || null,
        prix_usd_par_million_tokens: { entree: selDirRow.prix_entree ?? 0.15, sortie: selDirRow.prix_sortie ?? 0.60, cache_hit: selDirRow.prix_cache ?? 0.003 },
      }
    } else if (dirCfg || baseDeepseek) {
      const slugDir = baseDeepseek?.slug || slugDefaut
      const comptes = await comptesDirection(slugDir, cleEnvDefaut, dirCfg)
      const cle = comptes[0]?.cle || ''
      const cleVault = db && baseDeepseek ? (await infCoffreLireCles(db, slugDir).catch(() => [])).length > 0 : false
      direction = {
        nom: slugDir, libelle: baseDeepseek?.nom || dirCfg?.libelle || 'DeepSeek officiel',
        baseUrl: baseDeepseek?.base_url || dirCfg?.baseUrl || 'https://api.deepseek.com',
        model: baseDeepseek?.modele || dirCfg?.model || 'deepseek-flash',
        cleEnv: cleEnvDefaut, cle, comptes, source: cleVault ? 'base' : (clesEnvMultiples(env, cleEnvDefaut).length ? 'environnement' : 'aucune'),
        modele_servi: dirCfg?.modele_servi || null,
        prix_usd_par_million_tokens: baseDeepseek
          ? { entree: baseDeepseek.prix_entree ?? 0.15, sortie: baseDeepseek.prix_sortie ?? 0.60, cache_hit: baseDeepseek.prix_cache ?? 0.003 }
          : (dirCfg?.prix_usd_par_million_tokens || { entree: 0.15, sortie: 0.60, cache_hit: 0.003 }),
      }
    }
    let micro = []
    const envProviders = providersFromEnv(env)
    const nomsBase = new Set()
    if (libres.length) {
      const ordonnees = [...libres]
      if (selMicro?.fournisseur_id) {
        ordonnees.sort((a, b) => Number(a.id) === Number(selMicro.fournisseur_id) ? -1 : Number(b.id) === Number(selMicro.fournisseur_id) ? 1 : Number(a.id) - Number(b.id))
      }
      for (let i = 0; i < ordonnees.length; i++) {
        const r = ordonnees[i]
        nomsBase.add(String(r.slug).toLowerCase())
        const modele = (i === 0 && selMicro?.modele ? infTexte(selMicro.modele, 120) : '') || r.modele
        const cd = Number(r.cooldown_seconds) > 0 ? Number(r.cooldown_seconds) : DEFAULT_COOLDOWN_SECONDS
        const vaultCles = db ? await infCoffreLireCles(db, r.slug).catch(() => []) : []
        const envMemes = envProviders.filter(p => p.name.toLowerCase() === String(r.slug).toLowerCase())
        const entrees = []
        const vus = new Set()
        const ajouter = (cle, libelle = null, id = null) => {
          const v = String(cle ?? '').trim()
          if (vus.has(v)) return
          vus.add(v)
          entrees.push({ cle: v, libelle: libelle || null, id: id || null })
        }
        for (const c of vaultCles) ajouter(c.cle, c.libelle, null)
        for (const e of envMemes) ajouter(e.apiKey, e.accountLabel, e.account === 'principal' ? null : e.account)
        if (!entrees.length) ajouter('')
        for (let j = 0; j < entrees.length; j++) {
          const e = entrees[j]
          micro.push({
            name: r.slug, baseUrl: r.base_url, model: modele, apiKey: e.cle, cooldownSeconds: cd,
            account: entrees.length === 1 ? 'principal' : (e.id || `compte-${j + 1}`),
            accountLabel: e.libelle || (entrees.length === 1 ? null : `compte-${j + 1}`),
          })
        }
      }
    }
    // Tous les comptes gratuits configurés dans l'environnement, y compris ceux absents de la base.
    for (const p of envProviders) {
      if (nomsBase.has(p.name.toLowerCase())) continue
      micro.push({ ...p })
      nomsBase.add(p.name.toLowerCase())
    }
    source = rowsPourChoix.length ? 'base' : (envProviders.length ? 'environnement' : 'aucun')
    if (source === 'aucun' && direction?.cle) source = 'environnement'
    routeInference = source !== 'aucun'
    actif = (micro.length || direction) ? createProviderGateway({ providers: micro, db, fetchImpl, now, timeoutMs, config: cfg, env: { ...env }, direction }) : null
    effectifs = infEffectifsLire(db)
    const comptesSonde = []
    if (direction) {
      const liste = direction.comptes.length ? direction.comptes : [{ cle: '', account: 'principal' }]
      for (const c of liste) comptesSonde.push({
        nom: direction.nom, compte: c.account || 'principal', libelle: c.libelle || null, bassin: 'direction',
        baseUrl: direction.baseUrl, modele: direction.model, cle: String(c.cle || '').trim(), accountKey: `${direction.nom}::${c.account || 'principal'}`,
      })
    }
    for (const p of micro) comptesSonde.push({
      nom: p.name, compte: p.account || 'principal', libelle: p.accountLabel || null, bassin: 'micro',
      baseUrl: p.baseUrl, modele: p.model, cle: String(p.apiKey || '').trim(), accountKey: p.accountKey || `${p.name}::${p.account || 'principal'}`,
    })
    ciblesSonde = { comptes: comptesSonde }
    snapshot = {
      direction,
      micro: micro.map(p => ({ name: p.name, account: p.account || 'principal', accountLabel: p.accountLabel || null, model: p.model, baseUrl: p.baseUrl, cooldownSeconds: p.cooldownSeconds, cle_configuree: Boolean(p.apiKey), apiKey: p.apiKey || '' })),
      fournisseurs: rows,
    }
    // Fournisseurs réels transmis au profil OpenClaw : un fournisseur par nom, compte effectif choisi
    // parmi ceux mesurés (le compte qui répond devient le primaire mesuré).
    const vusPourProfil = new Set()
    const microProfil = []
    for (const p of micro) {
      if (vusPourProfil.has(p.name) || !p.baseUrl || !p.model) continue
      vusPourProfil.add(p.name)
      const tousComptes = micro.filter(x => x.name === p.name)
      const eff = effectifs?.micro?.fournisseur === p.name ? effectifs.micro.compte : null
      const choisi = (eff && tousComptes.find(x => (x.account || 'principal') === eff)) || tousComptes[0]
      microProfil.push({ nom: p.name, baseUrl: p.baseUrl, modele: p.model, cle: choisi?.apiKey || '', compte: choisi?.account || 'principal', comptes: tousComptes.length })
    }
    clesPourProfil = {
      direction: direction ? direction.comptes.filter(c => c.cle).map(c => ({ compte: c.account || 'principal', cle: c.cle })) : [],
      micro: new Map(microProfil.map(p => [p.nom, micro.filter(x => x.name === p.nom).map(x => ({ compte: x.account || 'principal', cle: x.apiKey || '' }))])),
    }
    pourOpenClaw = {
      direction: direction && direction.comptes.some(c => c.cle) ? {
        nom: direction.nom, libelle: direction.libelle, baseUrl: direction.baseUrl, modele: direction.model,
        cle: (direction.comptes.find(c => (c.account || 'principal') === (effectifs?.direction?.compte || direction.comptes[0]?.account)) || direction.comptes[0]).cle,
        source: direction.source || 'aucune', comptes: direction.comptes.length,
      } : null,
      micro: microProfil,
    }
    generation++
    dernierRechargement = now()
    const nbComptes = direction ? direction.comptes.filter(c => c.cle).length : 0
    const dirTxt = direction ? `${direction.nom} / ${direction.model}${nbComptes ? ` (${nbComptes} compte${nbComptes > 1 ? 's' : ''})` : ' (clé absente)'}` : 'aucune'
    const microTxt = micro.length ? `${[...new Set(micro.map(p => p.name))].join(' → ')}${micro.length > [...new Set(micro.map(p => p.name))].length ? ` (${micro.length} comptes)` : ''}` : 'aucun fournisseur gratuit'
    dernierDetail = `Direction : ${dirTxt} · Micro : ${microTxt} · Source : ${source}.`
  }

  async function refresh(reason = null, auteur = 'systeme', detail = null) {
    await construire()
    if (reason) await journaliser(reason, detail || dernierDetail, true, auteur)
    await notifier()
    return await etat()
  }
  async function restart(auteur = 'proprietaire') {
    // Redémarrage manuel : les petits repos configuraux sont relâchés pour permettre un test
    // immédiat ; les longs Retry-After datés restent respectés (jamais rejoués avant l'heure).
    if (db && infMesuresTable(db)) {
      try {
        db.prepare('UPDATE ville_inference_comptes SET retry_until=NULL, prochain_essai_at=NULL WHERE COALESCE(retry_hint,0)=0').run()
      } catch {}
      mesureDemarrageCache = null
    }
    await construire()
    await notifier()
    const detail = `Gateway redémarrée (génération ${generation}) · ${dernierDetail}`
    await journaliser('redemarrage', detail, true, auteur, { parametres: { redemarrage: true }, resultat: { generation, actif: Boolean(actif) && routeInference, source, detail: dernierDetail } })
    return { ...(await etat()), ok: true, redemarre: true, message: 'Gateway redémarrée et rechargée depuis la base.' }
  }

  const gateway = async (profile, messages, opts = {}) => {
    if (routeInference && actif) return actif(profile, messages, opts)
    if (!routeInference && legacy) return legacy(profile, messages, opts)
    if (actif) return actif(profile, messages, opts)
    return Response.json({ error: { message: 'Aucun fournisseur configuré : ajoutez une clé dans Paramètres → Fournisseurs et clés.', type: 'aucun_fournisseur' } }, { status: 503 })
  }
  function consommationEtat() {
    const conso = { ...DEFAULT_CONSOMMATION, ...(cfg?.consommation && typeof cfg.consommation === 'object' ? cfg.consommation : {}) }
    const fenetreMs = Math.max(1, Number(conso.fenetre_heures) || 24) * 3600000
    const at = now()
    const lu = infConsoLire(db, { depuis: at - fenetreMs, jusqu: at })
    const budget = Math.max(0, Number(conso.budget_jetons) || 0)
    const ratio = budget > 0 ? lu.jetons / budget : 0
    const seuil = Number.isFinite(Number(conso.seuil_serre)) ? Number(conso.seuil_serre) : 0.8
    const st = actif?.status?.() || { disponibilite: { disponible: false, aucun_disponible: false, prochain_essai_at: null } }
    const aucun = st.disponibilite?.aucun_disponible === true
    const disponible = st.disponibilite?.disponible !== false
    const serre = Boolean(aucun || !disponible || ratio >= seuil)
    const prochain = st.disponibilite?.prochain_essai_at || null
    return {
      ok: true, at, fenetre_heures: Number(conso.fenetre_heures) || 24, budget_jetons: budget,
      jetons_utilises: lu.jetons, jetons_restants: Math.max(0, budget - lu.jetons), ratio,
      appels: lu.appels, appels_avec_usage: lu.appels_avec_usage, par_bassin: lu.par_bassin,
      seuil_serre: seuil, serre, source: 'mesure',
      prochain_essai_at: prochain, prochain_essai_iso: prochain ? new Date(prochain).toISOString() : null,
      disponibilite: st.disponibilite || null,
      intervalle_base_ms: Math.max(1000, (Number(conso.intervalle_base_secondes) || 15) * 1000),
      intervalle_max_ms: Math.max(1000, (Number(conso.intervalle_max_secondes) || 3600) * 1000),
      cache_decisions_secondes: Math.max(0, Number(conso.cache_decisions_secondes) || 0),
    }
  }

  gateway.status = () => {
    const base = actif?.status?.() || {
      active: null, providers: [], allCooling: false,
      disponibilite: { disponible: false, aucun_disponible: false, prochain_essai_at: null, message: 'aucun fournisseur configuré', codes: [] },
      bassins: {
        direction: { disponible: false, fournisseur: null, modele: null, libelle: null, base_url: null, prix: null, modele_servi: null, source: null, cle_env: 'DEEPSEEK_API_KEY', appels: 0, cout_usd: 0 },
        micro: { fournisseurs: [], en_repos: [], en_attente: true, appels_gratuits: 0, attentes: 0 },
      },
    }
    return { ...base, consommation: consommationEtat(), runtime: { generation, source, actif: Boolean(actif) && routeInference, route_inference: routeInference, dernier_rechargement: dernierRechargement } }
  }

  async function etat() {
    const st = gateway.status()
    const journal = await journalRecent()
    const dir = snapshot.direction
    return {
      ok: true, at: now(), generation, source, actif: Boolean(actif) && routeInference, route_inference: routeInference,
      mode: routeInference ? 'bassins' : (legacy ? 'secours' : 'aucun'), dernier_rechargement: dernierRechargement,
      consommation: st.consommation || consommationEtat(),
      disponibilite: st.disponibilite || null,
      resume: {
        direction: dir ? {
          nom: dir.libelle || dir.nom, slug: dir.nom, modele: dir.model, modele_effectif: st.bassins?.direction?.modele_effectif || dir.model, base_url: dir.baseUrl, disponible: Boolean(st.bassins?.direction?.disponible),
          source: dir.source || null, cle_env: dir.cleEnv || 'DEEPSEEK_API_KEY', modele_servi: dir.modele_servi || null,
          prix: dir.prix_usd_par_million_tokens || null, appels: Number(st.bassins?.direction?.appels) || 0, cout_usd: Number(st.bassins?.direction?.cout_usd) || 0,
          mesure: st.bassins?.direction?.mesure || null,
          comptes: st.bassins?.direction?.comptes || [], codes: st.bassins?.direction?.codes || [],
          disponible_maintenant: st.bassins?.direction?.disponible_maintenant ?? null,
          prochain_essai_at: st.bassins?.direction?.prochain_essai_at ?? null, prochain_essai_iso: st.bassins?.direction?.prochain_essai_iso ?? null,
          compte_effectif: st.bassins?.direction?.compte_effectif ?? null,
        } : null,
        micro: {
          fournisseurs: Array.isArray(st.bassins?.micro?.fournisseurs) ? st.bassins.micro.fournisseurs : [],
          en_repos: Array.isArray(st.bassins?.micro?.en_repos) ? st.bassins.micro.en_repos : [],
          en_attente: st.bassins?.micro?.en_attente !== false,
          modele_effectif: st.bassins?.micro?.modele_effectif || null,
          appels_gratuits: Number(st.bassins?.micro?.appels_gratuits) || 0, attentes: Number(st.bassins?.micro?.attentes) || 0,
          compte_effectif: st.bassins?.micro?.compte_effectif ?? null,
          prochain_essai_at: st.bassins?.micro?.prochain_essai_at ?? null,
          comptes: st.bassins?.micro?.comptes || [], codes: st.bassins?.micro?.codes || [],
        },
      },
      gateway: st, journal,
    }
  }

  // Sonde réelle de chaque compte fournisseur au démarrage (une seule fois par démarrage) :
  // enregistre le code HTTP, le modèle répondu et le prochain essai daté. Un compte déjà en
  // repos (Retry-After long persisté) n'est PAS rappelé avant son échéance.
  async function mesurerFournisseurs({ auteur = 'sonde', force = false, fournisseur = null, compte = null } = {}) {
    await infAssurerTablesConsole(db)
    if (auteur === 'demarrage' && !force && mesureDemarrageCache) return { ...mesureDemarrageCache, deja_mesure: true }
    if (mesureEnCours) return { ok: true, at: now(), mesures: [], effectifs: JSON.parse(JSON.stringify(effectifs)), en_cours: true }
    mesureEnCours = true
    try {
      const at = now()
      const cooldownDefaut = Math.max(1, Number(cfg?.bassins?.micro?.cooldown_seconds ?? DEFAULT_COOLDOWN_SECONDS) || DEFAULT_COOLDOWN_SECONDS)
      const resultats = []
      const sonder = async (cible) => {
        if (!cible || !cible.baseUrl || !cible.modele) return null
        const bassin = cible.bassin || 'micro'
        const compte = cible.compte || 'principal'
        const accountKey = cible.accountKey || `${cible.nom}::${compte}`
        const label = compte !== 'principal' ? `${cible.nom} (${compte})` : cible.nom
        if (bassin === 'direction' && !cible.cle) {
          infMesureEnregistrer(db, { fournisseur: cible.nom, bassin, baseUrl: cible.baseUrl, modele: cible.modele, http: null, ok: false, erreur: 'clé payante absente', at })
          infCompteEnregistrer(db, { fournisseur: cible.nom, compte, bassin, baseUrl: cible.baseUrl, modele: cible.modele, http: null, ok: false, erreur: 'clé payante absente', at })
          const r = { fournisseur: cible.nom, compte, accountKey, bassin, ok: false, http: null, modele: cible.modele, erreur: 'clé payante absente' }
          resultats.push(r)
          return r
        }
        const existant = infComptesLire(db)[accountKey] || null
        if (existant && Number(existant.retry_until) > at) {
          const prochain = Number(existant.retry_until)
          const r = {
            fournisseur: cible.nom, compte, accountKey, bassin, ok: false, http: existant.http ?? null,
            modele: cible.modele, modele_repondu: existant.modele_repondu || null,
            erreur: existant.erreur || 'en repos', en_repos: true, sonde: false,
            prochain_essai_at: prochain, prochain_essai_iso: new Date(prochain).toISOString(),
          }
          resultats.push(r)
          return r
        }
        let r = await infAppelCourt({ baseUrl: cible.baseUrl, modele: cible.modele, cle: cible.cle, fetchImpl, timeoutMs: Math.min(Number(timeoutMs) || 15000, 15000), maxTokens: 256 })
        // Un modèle à raisonnement peut rendre HTTP 200 avec un contenu vide sur un budget court :
        // on retente une fois plus large avant de conclure à un échec de réponse.
        if (!r.ok && Number(r.http) === 200 && /vide|illisible/i.test(String(r.erreur || ''))) {
          r = await infAppelCourt({ baseUrl: cible.baseUrl, modele: cible.modele, cle: cible.cle, fetchImpl, timeoutMs: Math.min(Number(timeoutMs) || 15000, 15000), maxTokens: 2048 })
        }
        let retryUntil = null
        let erreurShort = ''
        if (!r.ok) {
          const hinted = Number(r.retryDelayMs) > 0 ? Number(r.retryDelayMs) : null
          const cooldownMs = Math.min(MAX_COOLDOWN_MS, hinted || Math.round(cooldownDefaut * 1000))
          retryUntil = at + cooldownMs
          const codeHttp = Number(r.http)
          const base = r.erreur ? String(r.erreur).replace(/^HTTP (\d+)\s*—\s*/, '') : ''
          erreurShort = Number.isFinite(codeHttp) && codeHttp > 0
            ? (codeHttp === 401 || codeHttp === 403 ? `HTTP ${codeHttp} (clé refusée)`
              : codeHttp === 402 ? 'HTTP 402 (crédit épuisé)'
              : codeHttp === 429 ? 'HTTP 429 (quota épuisé)'
              : codeHttp >= 500 ? `HTTP ${codeHttp} (erreur serveur)` : `HTTP ${codeHttp}`)
              + (base ? ` — ${base.slice(0, 160)}` : '')
            : (r.erreur || 'échec')
        }
        const mesure = {
          fournisseur: cible.nom, compte, accountKey, bassin, ok: Boolean(r.ok), http: r.http ?? null,
          modele: cible.modele, modele_repondu: r.modele || null, erreur: r.ok ? '' : erreurShort,
          ...(retryUntil ? { prochain_essai_at: retryUntil, prochain_essai_iso: new Date(retryUntil).toISOString(), retry_after_ms: r.retryDelayMs || null } : {}),
        }
        infMesureEnregistrer(db, { fournisseur: cible.nom, bassin, baseUrl: cible.baseUrl, modele: cible.modele, http: r.http ?? null, ok: Boolean(r.ok), modeleRepondu: r.modele || null, erreur: mesure.erreur, retryUntil, prochainEssaiAt: retryUntil, at })
        infCompteEnregistrer(db, { fournisseur: cible.nom, compte, bassin, baseUrl: cible.baseUrl, modele: cible.modele, http: r.http ?? null, ok: Boolean(r.ok), modeleRepondu: r.modele || null, erreur: mesure.erreur, retryUntil, prochainEssaiAt: retryUntil, retryHint: Boolean(r.retryDelayMs), at })
        if (r.ok) infConsoEnregistrer(db, { bassin, fournisseur: cible.nom, compte, modele: cible.modele, usage: r.usage || null, ok: true, at })
        else if (retryUntil) {
          await writeDecisionJournal(db, {
            at, action: 'repos_fournisseur', de: bassin === 'direction' ? cible.nom : null, vers: cible.nom,
            compte, http: r.http ?? null, prochainEssaiAt: retryUntil,
            raison: `mesure : ${r.erreur || 'échec'}${r.retryDelayMs ? `, Retry-After ${Math.round(Number(r.retryDelayMs) / 1000)} s` : ''}, prochain essai le ${new Date(retryUntil).toISOString()}`,
          })
        }
        resultats.push(mesure)
        return mesure
      }
      const mesures = []
      const filtreF = String(fournisseur || '').trim().toLowerCase()
      const filtreC = String(compte || '').trim()
      for (const cible of ciblesSonde.comptes || []) {
        if (filtreF && String(cible.nom || '').toLowerCase() !== filtreF) continue
        if (filtreC && String(cible.compte || 'principal') !== filtreC) continue
        const m = await sonder(cible)
        if (m) mesures.push(m)
      }
      const repond = m => Boolean(m && (m.ok || (Number(m.http) >= 200 && Number(m.http) < 300)))
      const premierOk = (bassin) => mesures.find(m => m.bassin === bassin && repond(m)) || null
      const dirOk = premierOk('direction') || premierOk('micro')
      if (dirOk) infEffectifEnregistrer(db, 'direction', { fournisseur: dirOk.fournisseur, modele: dirOk.modele, compte: dirOk.compte || 'principal', at })
      const microOk = premierOk('micro')
      if (microOk) infEffectifEnregistrer(db, 'micro', { fournisseur: microOk.fournisseur, modele: microOk.modele, compte: microOk.compte || 'principal', at })
      effectifs = infEffectifsLire(db)
      // Recharger le gateway avec les cooldowns persistés : aucun compte en repos n'est cogné
      // par un appel applicatif tant que son prochain essai daté n'est pas atteint.
      await construire()
      effectifs = infEffectifsLire(db)
      const resume = mesures.map(m => {
        const label = m.compte && m.compte !== 'principal' ? `${m.fournisseur} (${m.compte})` : m.fournisseur
        const code = m.ok ? 'HTTP ' + (m.http || 200) : (m.http ? 'HTTP ' + m.http : (m.erreur || 'échec'))
        if (m.en_repos && m.prochain_essai_iso) return `${label} : ${code} (en repos, prochain essai ${m.prochain_essai_iso})`
        if (m.prochain_essai_iso && !m.ok) return `${label} : ${code} (prochain essai ${m.prochain_essai_iso})`
        return `${label} : ${code}`
      }).join(' · ')
      await journaliser('mesure_fournisseurs', resume || 'aucun fournisseur à mesurer', mesures.some(m => m.ok), auteur)
      await notifier()
      const out = { ok: true, at, mesures, effectifs: JSON.parse(JSON.stringify(effectifs)), disponibilite: gateway.status().disponibilite }
      if (auteur === 'demarrage') mesureDemarrageCache = out
      return out
    } finally { mesureEnCours = false }
  }

  function aDesFournisseurs() { return routeInference }

  async function profilLire(auteur = 'taizi', { journaliser: avecJournal = true } = {}) {
    const at = now()
    let brut
    try {
      brut = readFileSync(profileFichier, 'utf8')
    } catch (e) {
      const error = `Profil OpenClaw introuvable ou illisible : ${profileFichier} (${e?.code || e?.message || 'erreur'}).`
      if (avecJournal) await journaliser('profil_lu', error, false, auteur, { parametres: { chemin: profileFichier }, resultat: { ok: false, error } })
      return { ok: false, status: 404, error, config_path: profileFichier, at }
    }
    let config
    try { config = JSON.parse(brut) } catch (e) {
      const error = `JSON du profil OpenClaw invalide : ${String(e?.message || e).slice(0, 180)}`
      if (avecJournal) await journaliser('profil_lu', error, false, auteur, { parametres: { chemin: profileFichier }, resultat: { ok: false, error } })
      return { ok: false, status: 409, error, config_path: profileFichier, at }
    }
    const resume = infResumeProfil(config)
    const configMasque = infSansSecret(config)
    if (avecJournal) await journaliser('profil_lu', `Profil OpenClaw lu : ${profileFichier} · ${Object.keys(config).length} section(s), ${resume.agents} agent(s), ${resume.canaux.length} canal(aux).`, true, auteur, {
      parametres: { chemin: profileFichier }, resultat: { ok: true, chemin: profileFichier, sections: Object.keys(config), resume },
    })
    return { ok: true, config_path: profileFichier, config: configMasque, resume, at, message: `Profil OpenClaw lu : ${profileFichier}.`, resume_texte: `Profil OpenClaw ${profileFichier} : ${resume.agents} agent(s), modèle par défaut ${resume.modele_par_defaut || '—'}, ${resume.canaux.length} canal(aux).` }
  }

  async function profilEcrire(data = {}, auteur = 'taizi') {
    const at = now()
    const dossier = data && typeof data === 'object' ? data : {}
    const echec = async (status, error) => {
      await journaliser('profil_ecrit', error, false, auteur, { parametres: infSansSecret(dossier), resultat: { ok: false, error, chemin: profileFichier } })
      return { ok: false, status, error, config_path: profileFichier, at }
    }
    const configFournie = dossier.config !== undefined ? dossier.config : dossier.json
    const modifications = dossier.modifications !== undefined ? dossier.modifications : dossier.patch
    if (configFournie === undefined && modifications === undefined) return await echec(400, 'Configuration attendue : champ config (objet ou JSON) ou modifications.')
    let base = null
    if (existsSync(profileFichier)) {
      try { base = JSON.parse(readFileSync(profileFichier, 'utf8')) } catch (e) { return await echec(409, `Profil existant illisible, écriture refusée : ${String(e?.message || e).slice(0, 180)}`) }
    } else if (!profileExplicite && dossier.creer !== true) {
      return await echec(404, `Profil OpenClaw introuvable : ${profileFichier}.`)
    }
    let candidat = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {}
    if (configFournie !== undefined) {
      let cfg = configFournie
      if (typeof cfg === 'string') {
        try { cfg = JSON.parse(cfg) } catch (e) { return await echec(400, `JSON invalide : ${String(e?.message || e).slice(0, 180)}`) }
      }
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return await echec(400, 'Configuration OpenClaw invalide : objet JSON attendu.')
      candidat = base ? infFusionProfil(candidat, cfg) : cfg
    }
    if (modifications !== undefined) {
      let mods = modifications
      if (typeof mods === 'string') {
        try { mods = JSON.parse(mods) } catch (e) { return await echec(400, `Modifications JSON invalides : ${String(e?.message || e).slice(0, 180)}`) }
      }
      if (!mods || typeof mods !== 'object' || Array.isArray(mods)) return await echec(400, 'Modifications invalides : objet JSON attendu.')
      candidat = infFusionProfil(candidat, mods)
    }
    const invalide = infValiderConfigOpenClaw(candidat)
    if (invalide) return await echec(400, invalide)
    let contenu
    try { contenu = JSON.stringify(candidat, null, 2) } catch (e) { return await echec(400, `Configuration non sérialisable : ${String(e?.message || e).slice(0, 120)}`) }
    let backup = null
    try {
      if (base !== null) {
        const iso = new Date(at).toISOString().replace(/[:.]/g, '-')
        backup = `${profileFichier}.bak-${iso}`
        copyFileSync(profileFichier, backup)
        try { chmodSync(backup, 0o600) } catch {}
      } else {
        mkdirSync(dirname(profileFichier), { recursive: true, mode: 0o700 })
      }
      const tmp = `${profileFichier}.tmp-${process.pid}-${at}`
      writeFileSync(tmp, contenu, { mode: 0o600 })
      renameSync(tmp, profileFichier)
      try { chmodSync(profileFichier, 0o600) } catch {}
      const relu = JSON.parse(readFileSync(profileFichier, 'utf8'))
      if (JSON.stringify(relu) !== JSON.stringify(candidat)) throw Error('Relecture du profil différente du contenu écrit.')
    } catch (e) {
      return await echec(500, `Écriture du profil OpenClaw impossible : ${String(e?.message || e).slice(0, 180)}`)
    }
    if (typeof options.onProfileWritten === 'function') {
      try { await options.onProfileWritten({ file: profileFichier, config: candidat, content: contenu }) } catch {}
    }
    const resume = infResumeProfil(candidat)
    const resumeTexte = `Profil OpenClaw écrit : ${profileFichier}${backup ? ' · sauvegarde ' + backup : ' · création'} · ${Object.keys(candidat).length} section(s), ${resume.agents} agent(s), ${resume.canaux.length} canal(aux).`
    await journaliser('profil_ecrit', resumeTexte, true, auteur, {
      parametres: { chemin: profileFichier, sections_modifiees: Object.keys(dossier.config && typeof dossier.config === 'object' ? dossier.config : (dossier.modifications || dossier.patch || {})) },
      resultat: { ok: true, chemin: profileFichier, backup, octets: Buffer.byteLength(contenu, 'utf8'), resume },
    })
    return { ok: true, config_path: profileFichier, backup, config: infSansSecret(candidat), resume, at, message: resumeTexte, resume_texte: resumeTexte }
  }

  const runtime = {
    gateway, refresh, restart, etat, journaliser, aDesFournisseurs, ctx, profilePath: profileFichier,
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
      let fournisseur = effectifs?.[b]?.fournisseur || (b === 'direction' ? snapshot.direction?.nom : snapshot.micro?.[0]?.name) || 'modele'
      let compte = effectifs?.[b]?.compte || null
      const prefixe = String(brut).match(/^(?:micro_)?([a-z0-9-]+)\//i)?.[1] || null
      if (prefixe) {
        const noms = new Set([...(snapshot.micro || []).map(p => p.name), snapshot.direction?.nom].filter(Boolean).map(x => String(x).toLowerCase()))
        if (noms.has(prefixe.toLowerCase())) fournisseur = prefixe
      }
      infEffectifEnregistrer(db, b, { fournisseur, modele: nu, compte, at: now() })
      effectifs = infEffectifsLire(db)
      return true
    },
    mesurerFournisseurs,
    etatConsommation: consommationEtat,
    consommationEtat,
    enregistrerConsommation({ bassin = null, fournisseur = null, compte = null, modele = null, usage = null, ok = true, at = null } = {}) {
      infConsoEnregistrer(db, { bassin, fournisseur, compte, modele, usage, ok, at: at ?? now() })
      return consommationEtat()
    },
    openclawConfig() {
      const out = JSON.parse(JSON.stringify(pourOpenClaw))
      const mesures = infMesuresLire(db)
      const eff = infEffectifsLire(db)
      const attacher = (p, nom) => {
        if (!p) return
        const m = mesures[nom]
        p.mesure = m ? { ok: m.ok, http: m.http, at: m.at, modele: m.modele || null, modele_repondu: m.modele_repondu || null, erreur: m.erreur || '', retry_until: m.retry_until ?? null, prochain_essai_at: m.prochain_essai_at ?? m.retry_until ?? null } : null
      }
      if (out.direction) {
        const compte = eff.direction?.fournisseur === out.direction.nom ? eff.direction.compte : null
        const choix = (compte && clesPourProfil.direction.find(c => c.compte === compte)) || clesPourProfil.direction[0]
        if (choix?.cle) out.direction.cle = choix.cle
        out.direction.compte = choix?.compte || null
        attacher(out.direction, out.direction.nom)
      }
      for (const p of out.micro || []) {
        const effMicro = eff.micro?.fournisseur === p.nom ? eff.micro.compte : null
        const choix = (effMicro && clesPourProfil.micro.get(p.nom)?.find(c => c.compte === effMicro)) || clesPourProfil.micro.get(p.nom)?.[0]
        if (choix?.cle) p.cle = choix.cle
        p.compte = choix?.compte || null
        attacher(p, p.nom)
      }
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
    fournisseurChanger: (args, auteur) => infRuntimeFournisseurChanger(ctx, runtime, args, auteur),
    fournisseurEssai: (args, auteur) => infRuntimeFournisseurEssai(ctx, runtime, args, auteur, mesurerFournisseurs),
    cleAjouterOutil: (args, auteur) => infRuntimeCleAjouterOutil(ctx, runtime, args, auteur),
    cleRemplacerOutil: (args, auteur) => infRuntimeCleRemplacerOutil(ctx, runtime, args, auteur),
    cleTesterOutil: (args, auteur) => infRuntimeCleTesterOutil(ctx, runtime, args, auteur),
    profilLire: (auteur, opts) => profilLire(auteur, opts),
    profilEcrire: (data, auteur) => profilEcrire(data, auteur),
  }
  return runtime
}

// Synchronisation idempotente des fournisseurs gratuits : chaque entrée de
// IDLE_INFERENCE_PROVIDERS (source des URL, modèles, clés et comptes) devient une
// ligne réelle de ville_inference_fournisseurs (type gratuit) et chaque compte non
// encore présent est rangé chiffré dans le coffre. Aucune ligne existante n'est
// supprimée ; les fournisseurs payants et les réglages déjà saisis sont conservés.
// Ainsi fournisseur_changer, modele_changer et la gateway retrouvent les gratuits
// par slug au démarrage, sans dépendre de la seule variable d'environnement.
export async function infSynchroniserFournisseursGratuits(db, runtime = null, env = globalThis.process?.env || {}, auteur = 'demarrage') {
  if (!db || typeof db.prepare !== 'function') return { ok: false, crees: [], comptes_ajoutes: 0, fournisseurs: [] }
  await infAssurerTablesConsole(db)
  infMesuresTable(db)
  const cfg = runtime?.ctx?.cfg || loadInferenceConfig()
  const providers = providersFromEnv(env)
  if (!providers.length) return { ok: true, crees: [], comptes_ajoutes: 0, fournisseurs: [] }
  const now = typeof runtime?.ctx?.now === 'function' ? runtime.ctx.now() : Date.now()
  const groupes = new Map()
  for (const p of providers) {
    const slug = infSlugify(p.name)
    if (!slug) continue
    if (!groupes.has(slug)) groupes.set(slug, {
      slug, nom: String(p.name).trim() || slug, baseUrl: p.baseUrl, modele: p.model,
      cooldownSeconds: Number(p.cooldownSeconds) > 0 ? Math.round(Number(p.cooldownSeconds)) : null,
      comptes: [],
    })
    const g = groupes.get(slug)
    g.comptes.push({
      cle: String(p.apiKey ?? '').trim(),
      compte: String(p.account || 'principal'),
      libelle: p.accountLabel || (p.account && p.account !== 'principal' ? p.account : null),
    })
  }
  const ordreCfg = (Array.isArray(cfg?.bassins?.micro?.fournisseurs_gratuits) ? cfg.bassins.micro.fournisseurs_gratuits : [])
    .map(n => infSlugify(n))
  const slugs = [...groupes.keys()].sort((a, b) => {
    const ia = ordreCfg.indexOf(a), ib = ordreCfg.indexOf(b)
    if (ia !== -1 || ib !== -1) return (ia === -1 ? Number.MAX_SAFE_INTEGER : ia) - (ib === -1 ? Number.MAX_SAFE_INTEGER : ib)
    return a.localeCompare(b)
  })
  const rows = await infRowsFournisseurs(db)
  const crees = []
  let comptesAjoutes = 0
  const details = []
  for (const slug of slugs) {
    const g = groupes.get(slug)
    if (!g.baseUrl || !g.modele) continue
    let row = rows.find(r => r.slug === slug) || null
    if (row && row.type !== 'gratuit') {
      details.push({ slug, ignore: 'fournisseur existant non gratuit' })
      continue
    }
    if (!row) {
      const cd = g.cooldownSeconds || Math.max(1, Number(cfg?.bassins?.micro?.cooldown_seconds) || DEFAULT_COOLDOWN_SECONDS)
      await infExec(db, 'INSERT INTO ville_inference_fournisseurs(slug,nom,base_url,modele,type,prix_entree,prix_sortie,prix_cache,cooldown_seconds,actif,at,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        slug, g.nom, g.baseUrl, g.modele, 'gratuit', 0, 0, 0, cd, 1, now, now)
      crees.push(slug)
      row = { slug, type: 'gratuit', actif: 1, base_url: g.baseUrl, modele: g.modele }
    } else {
      // Conserver les valeurs déjà réglées ; compléter seulement ce qui manque et
      // réactiver un fournisseur gratuit désactivé pour qu'il soit réellement choisi.
      const sets = [], vals = []
      if (Number(row.actif) === 0) sets.push('actif=1')
      if (!String(row.base_url || '').trim()) { sets.push('base_url=?'); vals.push(g.baseUrl) }
      if (!String(row.modele || '').trim()) { sets.push('modele=?'); vals.push(g.modele) }
      if (sets.length) await infExec(db, `UPDATE ville_inference_fournisseurs SET ${sets.join(',')}, maj=? WHERE id=?`, ...vals, now, row.id)
    }
    // Comptes du fournisseur : une ligne de coffre chiffrée par clé absente.
    const existantes = await infAll(db, "SELECT empreinte FROM ville_cles_coffre WHERE fournisseur=? AND portee='inference' AND statut='configure'", slug)
    const empreintes = new Set(existantes.map(r => String(r.empreinte || '')))
    for (const c of g.comptes) {
      if (!c.cle) continue
      const empreinte = infEmpreinte(slug, c.cle)
      if (empreintes.has(empreinte)) continue
      const chiffre = await infChiffrer(db, c.cle)
      const libelle = c.libelle || (g.comptes.length > 1 ? c.compte : g.nom)
      await infExec(db, "INSERT INTO ville_cles_coffre(fournisseur,portee,libelle,empreinte,statut,at,maj,secret_chiffre) VALUES(?,?,?,?,?,?,?,?)",
        slug, 'inference', infTexte(libelle, 120), empreinte, 'configure', now, now, chiffre)
      empreintes.add(empreinte)
      comptesAjoutes++
    }
    details.push({ slug, comptes: g.comptes.filter(c => c.cle).length })
  }
  const fournisseurs = slugs
  if (crees.length || comptesAjoutes) {
    try {
      await runtime?.journaliser?.('fournisseurs_gratuits_synchronises',
        `Fournisseurs gratuits en base : ${fournisseurs.join(' → ') || 'aucun'}${crees.length ? ` · ${crees.length} créé(s)` : ''}${comptesAjoutes ? ` · ${comptesAjoutes} compte(s) ajouté(s)` : ''}.`,
        true, auteur, { parametres: { source: 'IDLE_INFERENCE_PROVIDERS' }, resultat: { ok: true, fournisseurs, crees, comptes_ajoutes: comptesAjoutes } })
    } catch {}
  }
  return { ok: true, fournisseurs, crees, comptes_ajoutes: comptesAjoutes, details }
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

async function infRuntimeFournisseurChanger(ctx, runtime, args = {}, auteur = 'taizi') {
  const { db, now } = ctx
  await infAssurerTablesConsole(db)
  const rows = await infRowsFournisseurs(db)
  const idAgentBrut = infTexte(args.agent ?? args.personnage, 80)
  const idAgent = ['', 'ville', 'tous', '*', 'all'].includes(idAgentBrut.toLowerCase()) ? null : idAgentBrut
  const bassinArgs = args.bassin === 'direction' || args.bassin === 'micro' ? args.bassin : null
  let row = infTrouverFournisseur(rows, args.fournisseur ?? args.fournisseur_id ?? args.slug ?? args.nom)
  if (!row && bassinArgs && !args.fournisseur) {
    const sel = await infOne(db, 'SELECT * FROM ville_inference_modeles WHERE bassin=?', bassinArgs)
    const typeAttendu = bassinArgs === 'direction' ? 'payant' : 'gratuit'
    row = rows.find(r => Number(r.id) === Number(sel?.fournisseur_id)) || rows.find(r => r.type === typeAttendu && Number(r.actif) !== 0) || null
  }
  if (!row) {
    return { ok: false, status: 404, error: 'Fournisseur introuvable' + (args.fournisseur ? ' : ' + String(args.fournisseur).slice(0, 80) : ' (précisez fournisseur).') }
  }
  if (Number(row.actif) === 0) return { ok: false, status: 409, error: `Fournisseur ${row.nom} désactivé : réactivez-le avant de le choisir.` }
  const bassin = row.type === 'payant' ? 'direction' : 'micro'
  if (bassinArgs && bassinArgs !== bassin) return { ok: false, status: 400, error: `Le bassin ${bassinArgs} exige un fournisseur ${bassinArgs === 'direction' ? 'payant' : 'gratuit'} (${row.nom} est ${row.type}).` }
  const modele = infTexte(args.modele ?? args.model, 120) || row.modele
  if (!modele) return { ok: false, status: 400, error: 'Modèle requis.' }
  const at = now()
  if (idAgent) {
    const pRow = await infOne(db, 'SELECT data,model FROM ville_personnages WHERE id=?', idAgent)
    if (!pRow) return { ok: false, status: 404, error: 'Agent introuvable : ' + idAgent }
    let data = {}
    try { data = typeof pRow.data === 'string' ? JSON.parse(pRow.data || '{}') : (pRow.data || {}) } catch { data = {} }
    const avant = { bassin: data.bassin === 'direction' || data.bassin === 'micro' ? data.bassin : null, modele: pRow.model && pRow.model !== 'auto' ? pRow.model : 'auto' }
    data.bassin = bassin
    data.model = modele
    data.updated = at
    await infExec(db, 'UPDATE ville_personnages SET data=?, model=?, updated=? WHERE id=?', JSON.stringify(data), modele, at, idAgent)
    await infExec(db, `INSERT INTO ville_inference_agents_primaires(agent,fournisseur,modele,maj) VALUES(?,?,?,?)
      ON CONFLICT(agent) DO UPDATE SET fournisseur=excluded.fournisseur, modele=excluded.modele, maj=excluded.maj`, idAgent, row.slug, modele, at)
    const resume = `Agent ${idAgent} : fournisseur primaire ${row.nom} / ${modele} (bassin ${bassin}).`
    await runtime.journaliser('fournisseur_change', resume, true, auteur, {
      parametres: { portee: 'agent', agent: idAgent, fournisseur: row.slug, modele, bassin },
      resultat: { ok: true, avant, apres: { bassin, modele }, fournisseur: row.slug, agent: idAgent },
    })
    await runtime.refresh(null)
    return { ok: true, portee: 'agent', agent: idAgent, fournisseur: { id: row.id, slug: row.slug, nom: row.nom, type: row.type }, bassin, modele, avant, apres: { bassin, modele }, resume, sortie: resume + ' Enregistré en base, routeur rechargé et outil vérifié.' }
  }
  const res = await infRuntimeModeleEnregistrer(ctx, runtime, { bassin, fournisseur_id: row.id, modele }, auteur)
  if (!res.ok) return res
  const resume = `Fournisseur primaire de la ville (bassin ${bassin}) : ${row.nom} / ${modele}.`
  await runtime.journaliser('fournisseur_change', resume, true, auteur, {
    parametres: { portee: 'ville', fournisseur: row.slug, modele, bassin },
    resultat: { ok: true, bassin, modele, fournisseur: row.slug, generation: res.generation ?? null },
  })
  return { ok: true, portee: 'ville', bassin, fournisseur: { id: row.id, slug: row.slug, nom: row.nom, type: row.type }, modele, resume, sortie: resume + ' Enregistré en base et gateway rechargée.' }
}

async function infRuntimeFournisseurEssai(ctx, runtime, args = {}, auteur = 'taizi', mesurerFournisseurs = null) {
  const { db, now } = ctx
  await infAssurerTablesConsole(db)
  const rows = await infRowsFournisseurs(db)
  const row = infTrouverFournisseur(rows, args.fournisseur ?? args.fournisseur_id ?? args.slug ?? args.nom)
  if (!row) return { ok: false, status: 404, error: 'Fournisseur introuvable' + (args.fournisseur ? ' : ' + String(args.fournisseur).slice(0, 80) : '.') }
  const compte = infTexte(args.compte ?? args.account, 80) || null
  const at = now()
  try {
    if (compte) await infExec(db, 'UPDATE ville_inference_comptes SET retry_until=NULL, prochain_essai_at=NULL, retry_hint=0, maj=? WHERE fournisseur=? AND compte=?', at, row.slug, compte)
    else await infExec(db, 'UPDATE ville_inference_comptes SET retry_until=NULL, prochain_essai_at=NULL, retry_hint=0, maj=? WHERE fournisseur=?', at, row.slug)
    await infExec(db, 'UPDATE ville_inference_mesures SET retry_until=NULL, prochain_essai_at=NULL, maj=? WHERE fournisseur=?', at, row.slug)
  } catch (e) {
    return { ok: false, status: 500, error: 'Repos non remis à zéro : ' + String(e?.message || e).slice(0, 160) }
  }
  if (typeof mesurerFournisseurs !== 'function') return { ok: false, status: 503, error: 'Mesure des fournisseurs indisponible.' }
  const out = await mesurerFournisseurs({ auteur, force: true, fournisseur: row.slug, compte })
  const mesures = Array.isArray(out?.mesures) ? out.mesures : []
  const mesure = mesures[0] || null
  if (!mesure) {
    const error = `Aucun compte à sonder pour ${row.nom}${compte ? ' (' + compte + ')' : ''} : fournisseur inactif ou non chargé.`
    await runtime.journaliser('fournisseur_essai', error, false, auteur, { parametres: { fournisseur: row.slug, compte }, resultat: { ok: false, error } })
    return { ok: false, status: 409, error, fournisseur: { id: row.id, slug: row.slug, nom: row.nom }, compte }
  }
  const essaiOk = Boolean(mesure.ok)
  const http = mesure.http ?? null
  const codeTxt = essaiOk ? `HTTP ${http || 200} — réponse OK` : (mesure.erreur || (http ? `HTTP ${http}` : 'échec'))
  const resume = `${row.nom}${compte ? ' (' + compte + ')' : ''} remis en essai : ${codeTxt}${mesure.prochain_essai_iso ? ' · prochain essai ' + mesure.prochain_essai_iso : ''}.`
  await runtime.journaliser('fournisseur_essai', resume, true, auteur, {
    parametres: { fournisseur: row.slug, compte },
    resultat: { ok: true, essai_ok: essaiOk, http, prochain_essai_at: mesure.prochain_essai_at ?? null, prochain_essai_iso: mesure.prochain_essai_iso ?? null, erreur: mesure.erreur || null },
  })
  return { ok: true, fournisseur: { id: row.id, slug: row.slug, nom: row.nom }, compte, http, essai_ok: essaiOk, mesure, mesures, prochain_essai_at: mesure.prochain_essai_at ?? null, message: resume, resume, sortie: resume }
}

async function infRuntimeCleTesterOutil(ctx, runtime, args = {}, auteur = 'taizi') {
  const { db, fetchImpl, now } = ctx
  await infAssurerTablesConsole(db)
  const rows = await infRowsFournisseurs(db)
  const row = infTrouverFournisseur(rows, args.fournisseur ?? args.fournisseur_id ?? args.slug ?? args.id ?? args.nom)
  const nomFourni = infTexte(args.nom ?? args.fournisseur ?? args.fournisseur_id ?? args.id, 80)
  const cleFournie = String(args.cle ?? args.api_key ?? args.apiKey ?? '').trim()
  if (!row && !(nomFourni && (args.base_url ?? args.baseUrl) && (args.modele ?? args.model) && cleFournie)) {
    return { ok: false, status: 404, error: 'Fournisseur introuvable' + (nomFourni ? ' : ' + nomFourni : '.') }
  }
  const baseUrlBrute = args.base_url ?? args.baseUrl ?? row?.base_url
  const url = infValiderBaseUrl(baseUrlBrute)
  if (url.error) return { ok: false, status: 400, error: url.error }
  const modele = infTexte(args.modele ?? args.model, 120) || row?.modele || ''
  if (!modele) return { ok: false, status: 400, error: 'Modèle requis pour tester la clé.' }
  let cle = cleFournie
  if (!cle && row) cle = await infCoffreLireCle(db, row.slug)
  if (!cle) return { ok: false, status: 400, error: 'Clé requise : fournissez cle ou une clé déjà rangée au coffre pour ce fournisseur.' }
  const res = await infAppelCourt({ baseUrl: url.value, modele, cle, fetchImpl, timeoutMs: 15000 })
  const at = now()
  const compte = infTexte(args.compte ?? args.account, 80) || 'principal'
  const data = {
    ok: Boolean(res.ok), http: res.http ?? null, fournisseur: row?.nom || nomFourni, slug: row?.slug || infSlugify(args.slug || nomFourni),
    compte, modele, base_url: url.value, teste_cle: Boolean(cleFournie), ms: res.ms || 0,
    erreur: res.ok ? '' : (res.erreur || (res.http ? `HTTP ${res.http}` : 'échec réseau')),
    reponse: res.ok ? infTexte(res.reponse, 120) : null, at,
  }
  const detail = res.ok
    ? `${data.fournisseur} : HTTP ${data.http || 200} — réponse « ${data.reponse || 'OK'} » en ${data.ms} ms.`
    : `${data.fournisseur} : échec réel ${data.erreur}${data.http ? ' (HTTP ' + data.http + ')' : ''} — aucune écriture.`
  await runtime.journaliser('cle_tester', detail, data.ok, auteur, {
    parametres: { fournisseur: data.fournisseur, slug: data.slug, compte, modele, teste_cle: data.teste_cle },
    resultat: { ok: data.ok, http: data.http, erreur: data.erreur, ms: data.ms },
  })
  return { ...data, message: detail, resume: detail, sortie: detail, test: { ...data } }
}

async function infRuntimeCleRemplacerOutil(ctx, runtime, args = {}, auteur = 'taizi') {
  const { db, fetchImpl, now } = ctx
  await infAssurerTablesConsole(db)
  const rows = await infRowsFournisseurs(db)
  const row = infTrouverFournisseur(rows, args.fournisseur ?? args.fournisseur_id ?? args.slug ?? args.id ?? args.nom)
  if (!row) return { ok: false, status: 404, error: 'Fournisseur introuvable' + (args.fournisseur || args.nom ? ' : ' + String(args.fournisseur ?? args.nom).slice(0, 80) : '.') }
  const cle = String(args.cle ?? args.api_key ?? args.apiKey ?? '').trim()
  if (cle.length < 4) return { ok: false, status: 400, error: 'Clé requise (4 caractères minimum).' }
  const url = infValiderBaseUrl(args.base_url ?? args.baseUrl ?? row.base_url)
  if (url.error) return { ok: false, status: 400, error: url.error }
  const modele = infTexte(args.modele ?? args.model, 120) || row.modele
  const res = await infAppelCourt({ baseUrl: url.value, modele, cle, fetchImpl, timeoutMs: 15000 })
  const at = now()
  if (!res.ok) {
    const http = res.http ?? null
    const erreur = res.erreur || (http ? `HTTP ${http}` : 'échec réseau')
    const error = `Clé refusée par ${row.nom} : ${erreur}${http ? ' (HTTP ' + http + ')' : ''}. Rien n'a été écrit.`
    await runtime.journaliser('cle_remplacee', error, false, auteur, {
      parametres: { fournisseur: row.slug, modele, compte: infTexte(args.compte ?? args.account, 80) || 'principal' },
      resultat: { ok: false, http, erreur, ecriture: false },
    })
    return { ok: false, status: 422, error, http, http_code: http, ecriture: false, fournisseur: row.nom, modele, test: { ...res, at } }
  }
  const data = await infRuntimeFournisseurModifier(ctx, runtime, {
    id: row.id, cle, ...(infTexte(args.modele ?? args.model, 120) ? { modele } : {}), ...(args.base_url || args.baseUrl ? { base_url: url.value } : {}),
  }, auteur)
  if (!data?.ok) return data
  const resume = `Clé de ${row.nom} remplacée après test réel HTTP ${res.http || 200} (${res.ms || 0} ms) : coffre mis à jour, gateway rechargée.`
  await runtime.journaliser('cle_remplacee', resume, true, auteur, {
    parametres: { fournisseur: row.slug, modele, compte: infTexte(args.compte ?? args.account, 80) || 'principal' },
    resultat: { ok: true, http: res.http || 200, empreinte: data.fournisseur?.cle_empreinte || null },
  })
  return { ...data, ok: true, http: res.http || 200, test: { ...res, at }, resume, sortie: resume, message: resume }
}

async function infRuntimeCleAjouterOutil(ctx, runtime, args = {}, auteur = 'taizi') {
  const { cfg, fetchImpl, db, now } = ctx
  await infAssurerTablesConsole(db)
  const nom = infTexte(args.nom ?? args.fournisseur, 80)
  if (!nom) return { ok: false, status: 400, error: 'Nom du fournisseur requis.' }
  const url = infValiderBaseUrl(args.base_url ?? args.baseUrl)
  if (url.error) return { ok: false, status: 400, error: url.error }
  const modele = infTexte(args.modele ?? args.model, 120)
  if (!modele) return { ok: false, status: 400, error: 'Modèle requis.' }
  const cle = String(args.cle ?? args.api_key ?? args.apiKey ?? '').trim()
  if (cle.length < 4) return { ok: false, status: 400, error: 'Clé requise (4 caractères minimum).' }
  let type = args.type === 'payant' || args.type === 'gratuit' ? args.type : null
  if (!type) {
    const defNom = infSlugify(cfg?.bassins?.direction?.fournisseur?.nom || 'deepseek')
    type = infSlugify(args.slug || nom) === defNom ? 'payant' : 'gratuit'
  }
  const slug = infSlugify(args.slug || nom)
  const existe = await infTrouverFournisseur(await infRowsFournisseurs(db), slug)
  if (existe) return { ok: false, status: 409, error: `Un fournisseur « ${existe.slug} » existe déjà : utilisez cle_remplacer pour changer sa clé.`, fournisseur: existe.slug }
  const test = await infAppelCourt({ baseUrl: url.value, modele, cle, fetchImpl, timeoutMs: 15000 })
  const at = now()
  if (!test.ok) {
    const http = test.http ?? null
    const erreur = test.erreur || (http ? `HTTP ${http}` : 'échec réseau')
    const error = `Clé refusée par ${nom} : ${erreur}${http ? ' (HTTP ' + http + ')' : ''}. Rien n'a été écrit.`
    await runtime.journaliser('cle_ajoutee', error, false, auteur, {
      parametres: { nom, slug, type, base_url: url.value, modele },
      resultat: { ok: false, http, erreur, ecriture: false },
    })
    return { ok: false, status: 422, error, http, http_code: http, ecriture: false, fournisseur: nom, modele, test: { ...test, at }, resume: error, sortie: error }
  }
  const res = await infRuntimeFournisseurAjouter(ctx, runtime, {
    nom, slug: args.slug, base_url: url.value, modele, cle, type,
  }, auteur)
  if (!res.ok) return res
  const f = res.fournisseur
  const resume = `Clé de ${f.nom} testée HTTP ${test.http || 200} puis rangée au coffre (empreinte ${f.cle_empreinte}), gateway rechargée.`
  await runtime.journaliser('cle_ajoutee', resume, true, auteur, {
    parametres: { nom: f.nom, slug: f.slug, type: f.type, base_url: f.base_url, modele: f.modele },
    resultat: { ok: true, http: test.http || 200, empreinte: f.cle_empreinte },
  })
  return { ...res, ok: true, http: test.http || 200, test: { ...test, at }, resume, sortie: resume + ` Fournisseur ${f.nom} (${f.slug}) ajouté : type ${f.type}, base ${f.base_url}, modèle ${f.modele}, clé au coffre (empreinte ${f.cle_empreinte}, jamais réaffichée).` }
}
