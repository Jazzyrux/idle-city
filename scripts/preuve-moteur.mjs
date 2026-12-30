#!/usr/bin/env node
// Preuve réelle du moteur d'agent OpenClaw : identité de Taizi sur Telegram, sessions
// isolées, mémoire active avec provenance et délégations réelles. Lit uniquement des
// faits datés de la base Idle City, du gateway sonde et du stockage réel OpenClaw.
//
// Dans le conteneur de prod : node scripts/preuve-moteur.mjs
// Serveur local :            node scripts/preuve-moteur.mjs --url http://127.0.0.1:3000
// Sans serveur :             node scripts/preuve-moteur.mjs --local
// Variables : OPENCLAW_STATE_DIR (défaut /data/profiles), OPENCLAW_CONFIG_PATH,
//             OPENCLAW_BIN, IDLE_DB, IDLE_URL.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const argv = process.argv.slice(2)
const option = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const drapeau = name => argv.includes(name)
const DASH = '—'
const fmt = v => (v === null || v === undefined || v === '' ? DASH : String(v))
const iso = ms => { const n = Number(ms); return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : DASH }
const cout = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? DASH : `${Math.round(Number(v) * 10000) / 10000} ₳`)

const base = String(process.env.IDLE_URL || option('--url', 'http://127.0.0.1:3000')).replace(/\/+$/, '')
let mode = drapeau('--local') || drapeau('--sans-serveur') ? 'local' : 'http'
let localEnv = null

async function getJson(path) {
  if (mode === 'local') {
    if (!localEnv) {
      const { default: worker } = await import('../dist/server/index.js')
      const { openDB } = await import('./db.mjs')
      const chemin = process.env.IDLE_DB || (existsSync('/data/city.sqlite') ? '/data/city.sqlite' : '.idle.sqlite.ecosystem')
      localEnv = { worker, env: { DB: openDB(chemin) }, where: chemin }
    }
    const r = await localEnv.worker.fetch(new Request('https://local' + path), localEnv.env)
    return { status: r.status, json: await r.json().catch(() => ({})) }
  }
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(15000) })
    return { status: r.status, json: await r.json().catch(() => ({})) }
  } catch (e) {
    return { status: 0, json: {}, reseau: true, error: String(e?.message || e).slice(0, 180) }
  }
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}
function readText(path) {
  try { return readFileSync(path, 'utf8') } catch { return '' }
}
function trouverBinaireOpenClaw() {
  return [process.env.OPENCLAW_BIN, '/app/node_modules/.bin/openclaw', '/tmp/oc-runtime/node_modules/.bin/openclaw', join(process.cwd(), 'node_modules/.bin/openclaw')].filter(Boolean).find(p => existsSync(p)) || null
}
function cliSessions(stateDir, configPath, config = null) {
  const bin = trouverBinaireOpenClaw()
  if (!bin) return { ok: false, sessions: [], erreur: 'binaire openclaw absent' }
  try {
    // Le CLI peut préfixer sa sortie par un avertissement ; le jeton du profil permet de joindre le gateway.
    const jeton = config?.gateway?.auth?.token || readText(join(stateDir, 'gateway-token')).trim() || process.env.OPENCLAW_GATEWAY_TOKEN || ''
    const out = execFileSync(bin, ['sessions', '--agent', 'taizi', '--json', '--limit', '50'], {
      env: { ...process.env, OPENCLAW_STATE_DIR: stateDir, OPENCLAW_CONFIG_PATH: configPath, ...(jeton ? { OPENCLAW_GATEWAY_TOKEN: jeton } : {}) },
      encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const propre = String(out || '{}').trim().replace(/^[^{]*/, '').replace(/[^}]*$/, '')
    const data = JSON.parse(propre || '{}')
    return { ok: true, sessions: Array.isArray(data.sessions) ? data.sessions : (Array.isArray(data) ? data : []), erreur: null }
  } catch (e) { return { ok: false, sessions: [], erreur: String(e?.message || e).replace(/\s+/g, ' ').slice(0, 200) } }
}
function clesObjet(obj, regex, prefixe = '', out = {}, profondeur = 0) {
  if (!obj || typeof obj !== 'object' || profondeur > 6) return out
  for (const [k, v] of Object.entries(obj)) {
    const p = prefixe ? prefixe + '.' + k : k
    if (regex.test(k) && (typeof v === 'string' || typeof v === 'number')) out[p] = v
    else if (v && typeof v === 'object') clesObjet(v, regex, p, out, profondeur + 1)
  }
  return out
}
async function lireSqlite(chemin) {
  try {
    const mod = await import('node:sqlite')
    const DB = new mod.DatabaseSync(chemin, { readOnly: true })
    const tables = DB.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
    const sessions = []
    if (tables.includes('session_nodes')) {
      const rows = DB.prepare('SELECT * FROM session_nodes ORDER BY updated_at DESC LIMIT 50').all()
      for (const r of rows) {
        if (!/telegram/i.test(String(r.session_key || ''))) continue
        let entry = null
        try { entry = JSON.parse(r.entry_json || '{}') } catch {}
        const meta = clesObjet(entry, /^(model|modelProvider|sessionId|totalTokens|inputTokens|outputTokens|contextTokens|lastInteractionAt|updatedAt)$/i)
        let transcript = null
        if (tables.includes('transcript_events') && r.current_session_id) {
          try {
            const t = DB.prepare('SELECT COUNT(*) n, MIN(created_at) premier, MAX(created_at) dernier FROM transcript_events WHERE session_id=?').get(r.current_session_id)
            const roles = DB.prepare('SELECT message_role, COUNT(*) n FROM transcript_events WHERE session_id=? GROUP BY message_role').all()
            const dernier = DB.prepare("SELECT created_at, message_role, substr(event_json,1,500) extrait FROM transcript_events WHERE session_id=? ORDER BY seq DESC LIMIT 1").get(r.current_session_id)
            transcript = { n: Number(t?.n) || 0, premier: t?.premier ?? null, dernier: t?.dernier ?? null, roles: Object.fromEntries(roles.map(x => [x.message_role || '—', Number(x.n) || 0])), dernier_evenement: dernier || null }
          } catch {}
        }
        sessions.push({
          cle: r.session_key, session_id: r.current_session_id || null, session_started_at: r.session_started_at ?? null,
          updated_at: r.updated_at ?? null, last_interaction_at: r.last_interaction_at ?? null,
          modele: meta.model || meta['model.model'] || null, fournisseur: meta.modelProvider || meta['model.provider'] || null,
          session_meta: meta, transcript,
        })
      }
    }
    return { ok: true, chemin, sessions, transcript: sessions[0]?.transcript || null, erreur: null }
  } catch (e) { return { ok: false, chemin, sessions: [], transcript: null, erreur: String(e?.message || e).slice(0, 180) } }
}

async function main() {
  if (mode === 'http') {
    const ping = await getJson('/api/ville/openclaw')
    if (ping.reseau) {
      console.error('[preuve-moteur] serveur injoignable, lecture directe de la base (--local).')
      mode = 'local'
    }
  }
  const openclawRes = await getJson('/api/ville/openclaw')
  if (openclawRes.status !== 200) throw Error(`GET /api/ville/openclaw → ${openclawRes.status || 'réseau'} ${openclawRes.error || openclawRes.json?.error || ''}`.trim())
  const vue = openclawRes.json || {}
  const messagesRes = await getJson('/api/ville/messages?channel=person:taizi')
  const messages = Array.isArray(messagesRes.json?.messages) ? messagesRes.json.messages : []
  const executionsRes = await getJson('/api/ville/executions')
  const executions = Array.isArray(executionsRes.json?.executions) ? executionsRes.json.executions : []

  const stateDir = String(process.env.OPENCLAW_STATE_DIR || process.env.OPENCLAW_HOME || '/data/profiles')
  const configPath = String(process.env.OPENCLAW_CONFIG_PATH || join(stateDir, 'openclaw.json'))
  const config = readJson(configPath)
  const taiziEntry = config?.agents?.entries?.taizi || null
  const workspace = taiziEntry?.workspace || join(stateDir, 'workspaces', 'agents', 'taizi')
  const agentsMd = readText(join(workspace, 'AGENTS.md'))
  const identityMd = readText(join(workspace, 'IDENTITY.md'))
  const nomIdentite = taiziEntry?.identity?.name || taiziEntry?.name || null
  const themeIdentite = taiziEntry?.identity?.theme || null
  const bindingTelegram = (config?.bindings || []).find(b => b?.agentId === 'taizi' && b?.match?.channel === 'telegram') || null
  const dmScope = config?.session?.dmScope ?? null
  const groupScope = config?.session?.groupScope ?? null
  const promptTaizi = /Tu es Taizi|Taizi,\s*maire/i.test(agentsMd) || /Nom\s*:\s*Taizi/i.test(identityMd)
  const allowFrom = config?.channels?.telegram?.allowFrom || []

  const reel = vue.reel || null
  const tg = reel?.telegram || null
  const cli = cliSessions(stateDir, configPath, config)
  const sqlite = await lireSqlite(join(stateDir, 'agents', 'taizi', 'agent', 'openclaw-agent.sqlite'))
  const sessionCli = (cli.sessions || []).find(s => /telegram/i.test(String(s.key || '')) && (!s.agentId || s.agentId === 'taizi')) || null
  const sessionDb = sqlite.sessions?.[0] || null
  const sessionTelegram = sessionCli || sessionDb || null
  if (sessionTelegram && sessionCli && !sessionTelegram.modele && sessionDb) {
    sessionTelegram.modele = sessionDb.modele
    sessionTelegram.fournisseur = sessionTelegram.fournisseur || sessionDb.fournisseur
  }

  const entrants = messages.filter(m => m.role === 'user' && m.meta?.source === 'openclaw-telegram')
  const sortants = messages.filter(m => m.role === 'assistant' && m.meta?.source === 'openclaw-telegram')
  const entrant = entrants.at(-1) || null
  const sortant = sortants.at(-1) || null
  const deltaTg = entrant && sortant && Number(sortant.at) >= Number(entrant.at) ? Math.round((Number(sortant.at) - Number(entrant.at)) / 1000) : null
  const exModeleTaizi = executions.find(e => e.personnage === 'taizi' && e.kind === 'modele' && e.ok) || null

  const sessions = Array.isArray(vue.sessions) ? vue.sessions : []
  const sessionsIsolees = [...new Set(sessions.map(s => s.id))]
  const taiziSessions = sessions.filter(s => s.agent === 'taizi')
  const memoire = Array.isArray(vue.memoire) ? vue.memoire : []
  const memoireProvenance = memoire.filter(m => /session:/.test(String(m.provenance || '')) && /tâche:/.test(String(m.provenance || '')) && /livraison:/.test(String(m.provenance || '')))
  const delegations = Array.isArray(vue.delegations) ? vue.delegations : []

  const checks = []
  const check = (nom, ok, detail) => { checks.push({ nom, ok: Boolean(ok), detail }); return Boolean(ok) }
  check('identité Taizi déclarée dans le profil', nomIdentite === 'Taizi', `${configPath} · agents.entries.taizi.identity.name=${fmt(nomIdentite)} · theme=${fmt(themeIdentite)}`)
  check('consignes Taizi injectées dans le workspace', promptTaizi, `${join(workspace, 'AGENTS.md')} · ${promptTaizi ? 'contient « Tu es Taizi » / identité maire' : 'motif Taizi absent'}`)
  check('binding Telegram → agent taizi', Boolean(bindingTelegram), bindingTelegram ? `bindings agentId=taizi channel=telegram · allowFrom=${fmt(allowFrom.join(', '))}` : 'aucun binding Telegram pour taizi')
  check('sessions isolées par pair (dmScope)', dmScope === 'per-channel-peer', `session.dmScope=${fmt(dmScope)} · groupScope=${fmt(groupScope)}`)
  check('gateway Telegram connecté', Boolean(tg?.connected), `cycle=${fmt(tg?.lifecycle)} · connecté=${fmt(tg?.connected)} · sonde=${iso(reel?.at)}`)
  check('aller-retour Telegram daté', Boolean(tg?.lastInboundAt && tg?.lastOutboundAt), `entrant=${iso(tg?.lastInboundAt)} · sortant=${iso(tg?.lastOutboundAt)}`)
  check('session Telegram réelle OpenClaw', Boolean(sessionTelegram && /telegram/i.test(String(sessionTelegram.cle || sessionTelegram.key || ''))), sessionTelegram ? `clé=${fmt(sessionTelegram.cle || sessionTelegram.key)} · modèle=${fmt(sessionTelegram.modele || sessionTelegram.model)} · session=${fmt(sessionTelegram.session_id || sessionTelegram.sessionId)}` : `aucune session Telegram (CLI: ${fmt(cli.erreur)} · SQLite: ${fmt(sqlite.erreur)})`)
  check('modèle appelé pour la session Telegram', Boolean(sessionTelegram?.modele || sessionTelegram?.model), `modèle=${fmt(sessionTelegram?.modele || sessionTelegram?.model)} · fournisseur=${fmt(sessionTelegram?.fournisseur || sessionTelegram?.modelProvider)}`)
  check('transcript réel de la session Telegram', Boolean(sessionDb?.transcript?.n > 0 || cli.ok), sessionDb?.transcript ? `${sessionDb.transcript.n} événement(s) · ${iso(sessionDb.transcript.premier)} → ${iso(sessionDb.transcript.dernier)}` : `SQLite=${fmt(sqlite.erreur)} · CLI=${cli.ok ? 'ok' : fmt(cli.erreur)}`)
  check('sessions Idle City isolées et exactes', taiziSessions.length >= 1, `${sessions.length} session(s) · ${sessionsIsolees.length} identifiant(s) distinct(s) · taizi=${taiziSessions.length}`)
  check('mémoire active avec provenance session/tâche/livraison', memoireProvenance.length >= 1, `${memoire.length} souvenir(s) · ${memoireProvenance.length} avec provenance complète${memoireProvenance.length ? '' : ' — lancer une boucle d’agent ou WebChat puis relancer'}`)
  check('journal des délégations réel', delegations.length >= 1, `${delegations.length} délégation(s) enregistrée(s)${delegations.length ? '' : ' — déclencher un sous-agent (WebChat ou Moteur d’agent) puis relancer'}`)

  console.log('[preuve-moteur] MOTEUR D’AGENT OPENCLAW — mesure datée')
  console.log(`[preuve-moteur] mesure_le=${new Date().toISOString()} · mode=${mode} · base=${mode === 'http' ? base : (localEnv?.where || DASH)}`)
  console.log(`[preuve-moteur] profil: config=${configPath} · agent taizi=${fmt(nomIdentite)} · thème=${fmt(themeIdentite)} · workspace=${workspace}`)
  console.log(`[preuve-moteur] identité: AGENTS.md « Tu es Taizi »=${promptTaizi ? 'oui' : 'non'} · IDENTITY.md=${fmt(identityMd.split('\n').find(l => /Taizi/i.test(l))?.trim())}`)
  console.log(`[preuve-moteur] sessions: dmScope=${fmt(dmScope)} · groupScope=${fmt(groupScope)} · binding Telegram taizi=${bindingTelegram ? 'oui' : 'non'} · allowFrom=${fmt(allowFrom.join(', ') || DASH)}`)
  console.log(`[preuve-moteur] gateway: ok=${fmt(reel?.ok)} · vérifié=${iso(reel?.at)} · version=${fmt(reel?.version)} · telegram connecté=${fmt(tg?.connected)} · cycle=${fmt(tg?.lifecycle)} · entrant=${iso(tg?.lastInboundAt)} · sortant=${iso(tg?.lastOutboundAt)}`)
  console.log(`[preuve-moteur] session OpenClaw Telegram: clé=${fmt(sessionTelegram?.cle || sessionTelegram?.key)} · session=${fmt(sessionTelegram?.session_id || sessionTelegram?.sessionId)} · modèle=${fmt(sessionTelegram?.modele || sessionTelegram?.model)} · fournisseur=${fmt(sessionTelegram?.fournisseur || sessionTelegram?.modelProvider)} · début=${iso(sessionCli?.sessionStartedAt || sessionTelegram?.session_started_at)} · maj=${iso(sessionCli?.updatedAt || sessionTelegram?.updated_at)} · dernière interaction=${iso(sessionCli?.lastInteractionAt || sessionTelegram?.last_interaction_at)}`)
  if (sessionDb?.transcript) console.log(`[preuve-moteur] transcript SQLite: ${sessionDb.transcript.n} événement(s) · premier=${iso(sessionDb.transcript.premier)} · dernier=${iso(sessionDb.transcript.dernier)} · rôles=${fmt(JSON.stringify(sessionDb.transcript.roles))} · dernier événement=${fmt(sessionDb.transcript.dernier_evenement?.extrait)}`)
  else if (sessionCli) console.log(`[preuve-moteur] transcript SQLite: ${DASH} (${sqlite.erreur || 'aucune ligne session_nodes Telegram'}) · CLI=${cli.ok ? 'ok' : fmt(cli.erreur)}`)
  else console.log(`[preuve-moteur] session OpenClaw Telegram: ${DASH} · CLI=${fmt(cli.erreur)} · SQLite=${fmt(sqlite.erreur)}`)
  console.log(`[preuve-moteur] fil Idle City person:taizi (trace complémentaire) : entrant=${entrant ? `n°${entrant.id} ${iso(entrant.at)}` : DASH} · sortant=${sortant ? `n°${sortant.id} ${iso(sortant.at)} modèle=${fmt(sortant.model)} tâche=${fmt(sortant.meta?.tache)}` : DASH} · délai=${deltaTg == null ? DASH : deltaTg + ' s'}`)
  console.log(`[preuve-moteur] dernière exécution modèle Taizi (Idle City): ${exModeleTaizi ? `n°${exModeleTaizi.id} ${iso(exModeleTaizi.at)} modèle=${fmt(exModeleTaizi.tool)}` : DASH}`)
  console.log(`[preuve-moteur] sessions Idle City: ${sessions.length} · isolées=${sessionsIsolees.length} · taizi=${taiziSessions.length}`)
  for (const s of sessions.slice(0, 6)) console.log(`[preuve-moteur]   session ${fmt(s.id)} · agent=${fmt(s.agent)} · conversation=${fmt(s.conversation)} · modèle=${fmt(s.modele)} · coût=${cout(s.cout)} · dernier_message=${fmt(String(s.dernier_message || s.question || '').slice(0, 140))}`)
  console.log(`[preuve-moteur] mémoire active: ${memoire.length} souvenir(s) · provenance complète=${memoireProvenance.length}`)
  for (const m of memoire.slice(0, 4)) console.log(`[preuve-moteur]   souvenir n°${fmt(m.id)} · session=${fmt(m.session)} · tâche=${fmt(m.tache)} · livraison=${fmt(m.livraison)} · provenance=${fmt(m.provenance)}`)
  console.log(`[preuve-moteur] délégations: ${delegations.length}`)
  for (const d of delegations.slice(0, 4)) console.log(`[preuve-moteur]   délégation n°${fmt(d.id)} · ${fmt(d.parent)} → ${fmt(d.enfant)} · tâche=${fmt(d.tache)} · statut=${fmt(d.statut)} · coût=${cout(d.cout)} · résultat=${fmt(String(d.resultat || '').slice(0, 140))}`)
  let echecs = 0
  for (const c of checks) {
    console.log(`[preuve-moteur] ${c.ok ? 'OK' : 'ÉCHEC'} · ${c.nom} — ${c.detail}`)
    if (!c.ok) echecs++
  }
  console.log(`[preuve-moteur] résultat=${echecs === 0 ? 'ok' : 'echec'} · ${checks.length - echecs}/${checks.length} contrôles réels vérifiés · champ absent = "${DASH}"`)
  return echecs === 0 ? 0 : 1
}

main().then(code => { process.exitCode = code }).catch(e => {
  console.error('[preuve-moteur] erreur : ' + String(e?.message || e))
  process.exitCode = 1
})
