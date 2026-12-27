// Idle City · OpenClaw — personnages, conversations, canaux, tâches, journal, modèles.
// Tout vit dans la ville : aucun écran séparé /starnet ou /openclaw.
import { mountStarNet } from './starnet.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
// Texte lissé : JSON structuré et Markdown simple rendus en prose propre dans la bulle.
function flattenText(value, depth = 0) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(x => flattenText(x, depth + 1)).filter(Boolean).join(depth ? ', ' : ' ; ')
  if (typeof value === 'object') return Object.entries(value).map(([k, x]) => {
    const t = flattenText(x, depth + 1)
    if (!t) return ''
    return k.replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase()) + ' : ' + t
  }).filter(Boolean).join(depth ? ', ' : ' ; ')
  return ''
}
export function smoothText(input) {
  let text = String(input ?? '').trim()
  if (!text) return ''
  if (/^[\[{]/.test(text)) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.text === 'string' && parsed.text.trim()) text = parsed.text.trim()
        else if (typeof parsed.contenu === 'string' && parsed.contenu.trim()) text = parsed.contenu.trim()
        else text = flattenText(parsed)
      }
    } catch {}
  }
  return text
    .replace(/```[a-z]*\n?([\s\S]*?)```/gi, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
const when = t => t ? new Date(t).toLocaleString('fr-FR') : '—'
const short = t => t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ''
const stateLabels = { ready: 'disponible', working: 'en cours', done: 'a livré', blocked: 'bloqué' }

async function api(path, body) {
  const options = body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }
  const r = await fetch('/api/ville' + path, options)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(Error(data.error || ('HTTP ' + r.status)), { status: r.status })
  return data
}

let dialog, mounted = false
let state = { tab: 'personnages', char: null, channel: null, org: null, chars: [], canaux: [], taches: [], approbations: [], executions: [], livrables: [], modeles: null, edict: null, messages: [], memory: [], prod: null, prodView: null, prodStack: [], prodAtlasLoading: null, livraisons: null, busy: false, error: '', notice: '' }
let refreshTimer = null

function ensureDialog() {
  if (mounted) return
  mounted = true
  dialog = document.createElement('dialog')
  dialog.id = 'parler'
  dialog.setAttribute('aria-label', 'Personnages et conversations')
  document.body.append(dialog)
  dialog.addEventListener('close', () => { clearInterval(refreshTimer); refreshTimer = null; state.char = null; state.channel = null })
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close() })
}

export function openVille({ personnage = null, channel = null, tab = null } = {}) {
  ensureDialog()
  state.char = personnage
  state.channel = channel
  state.tab = tab || (personnage || channel ? 'thread' : (state.tab === 'thread' ? 'personnages' : state.tab))
  if (state.tab === 'production' && !personnage && !channel) { state.prodView = null; state.prodStack = []; state.prodAtlasLoading = null }
  if (!dialog.open) dialog.showModal()
  render()
  load()
  if (!refreshTimer) refreshTimer = setInterval(() => {
    if (!dialog.open || state.busy) return
    if (state.tab === 'ordonner') refreshEdict()
    else if (state.tab === 'production' && !state.prodView) refreshProduction()
    else if (state.tab === 'thread' || state.tab === 'taches') refreshThread()
  }, 4000)
}
window.addEventListener('open-ville', e => openVille(e.detail || {}))

async function load() {
  try {
    if (!state.org) state.org = await api('/organisation')
    if (state.tab === 'thread' && (state.char || state.channel)) return await refreshThread()
    if (state.tab === 'ordonner') {
      const [e, m] = await Promise.all([api('/edict'), api('/messages?channel=person:taizi')])
      state.edict = e; state.messages = m.messages
      state.error = ''
      return render()
    }
    if (state.tab === 'production') {
      state.prod = await api('/edict/production')
      state.error = ''
      return render()
    }
    const [list, canaux] = await Promise.all([api('/personnages'), api('/canaux')])
    state.chars = list.personnages
    state.canaux = canaux.canaux
    if (state.tab === 'taches') {
      const t = await api('/taches')
      state.taches = t.taches; state.approbations = t.approbations
    }
    if (state.tab === 'journal') {
      const j = await api('/executions')
      state.executions = j.executions; state.livrables = j.livrables
    }
    if (state.tab === 'modeles') state.modeles = await api('/modeles')
    state.error = ''
  } catch (e) { state.error = e.message }
  render()
}

async function refreshThread() {
  try {
    if (state.char) {
      const d = await api('/personnages?id=' + encodeURIComponent(state.char))
      state.current = d.personnage; state.bureau = d.bureau
      state.messages = d.messages; state.memory = d.memoire; state.execs = d.executions; state.livrables = d.livrables
      state.livraisons = d.livraisons || { count: 0, items: [] }
    } else if (state.channel) {
      const d = await api('/messages?channel=' + encodeURIComponent(state.channel))
      state.messages = d.messages
    }
    state.error = ''
  } catch (e) { state.error = e.message }
  render()
}

function messagesHtml(list, group = false, whoName = '') {
  if (!list.length) return '<p class="muted">Aucun échange pour le moment. Écrivez votre premier message.</p>'
  return list.map(m => {
    if (m.sender === 'systeme') return `<div class="msg err"><small>Système · ${esc(when(m.at))}</small>${esc(m.body)}</div>`
    const who = m.role === 'user' ? 'Vous' : (m.role === 'assistant' ? (group ? esc((state.chars.find(c => c.id === m.sender)?.name) || m.sender) : esc(whoName || state.current?.name || m.sender)) : m.sender)
    const cls = m.role === 'user' ? 'msg mine' : 'msg'
    const badge = m.kind === 'mission' ? '<span class="tag">mission</span>' : m.kind === 'groupe' ? '<span class="tag">groupe</span>' : m.kind === 'memoire' ? '<span class="tag">mémoire</span>' : m.kind === 'delegation' ? '<span class="tag">sous-agent</span>' : m.kind === 'sous-agent' ? '<span class="tag">sous-agent</span>' : m.kind === 'tache' ? '<span class="tag">réveil</span>' : m.kind === 'ordre' ? '<span class="tag">ordre</span>' : m.kind === 'rapport' ? '<span class="tag">rapport</span>' : m.kind === 'cycle' ? '<span class="tag">cycle autonome</span>' : ''
    const tools = Array.isArray(m.meta?.tools) && m.meta.tools.length ? `<small class="toolTrace">${m.meta.tools.map(t => 'Outil ' + esc(t.connector) + (t.ok ? ' · ' + esc(String(t.summary || '').slice(0, 140)) : t.refused ? ' · refusé' : ' · échec')).join(' | ')}</small>` : ''
    return `<div class="${cls}"><small>${who} · ${esc(when(m.at))}${m.model ? ' · ' + esc(m.model) : ''} ${badge}</small>${esc(smoothText(m.body))}${tools}</div>`
  }).join('')
}

function threadView() {
  const group = !state.char
  const ch = state.current
  if (!group && !ch) return '<p>Chargement du personnage…</p>'
  const label = group ? (state.canaux.find(c => c.id === state.channel)?.label || state.channel) : `${ch.glyph || '●'} ${ch.name} · ${ch.role}`
  const canal = state.canaux.find(c => c.id === state.channel)
  const members = group && canal ? state.chars.filter(c => canal.members.includes(c.id)) : []
  const connectors = (!group && ch) ? (ch.connectors || []) : []
  const delegateTargets = (!group && ch && (ch.permissions || []).includes('delegate')) ? state.chars.filter(c => c.id !== ch.id && (c.connectors || []).length) : []
  return `
  <header class="threadTop">
    <button type="button" data-act="back" class="ghost">← Retour</button>
    <div><b>${esc(label)}</b><small>${group ? 'Canal de groupe · mentionnez @Nom' : esc(ch.bureau || '') + ' · ' + esc(stateLabels[ch.status] || ch.status) + ' · ' + (ch.lastAction ? esc(ch.lastAction) + ' · ' + esc(when(ch.lastExecutionAt || ch.lastAt)) : 'aucune exécution') + ' · ' + (ch.shift === 'night' ? 'quart de nuit' : 'jour')}</small></div>
  </header>
  <div id="thread" class="thread" role="log" aria-live="polite">${messagesHtml(state.messages, group)}</div>
  ${state.error ? `<p class="errline" role="alert">${esc(state.error)}</p>` : ''}
  ${state.notice ? `<p class="okline" role="status">${esc(state.notice)}</p>` : ''}
  ${group ? `<div class="mentions">${members.map(m => `<button type="button" class="chip" data-mention="${esc(m.name)}">@${esc(m.name)}</button>`).join('')}</div>`
    : `<details class="tools"><summary>Mémoire longue · ${state.memory.length} repère(s)</summary>
        <ul class="mem">${state.memory.map(m => `<li><small>${esc(when(m.at))} · ${esc(m.kind)}</small> ${esc(m.body)} <button type="button" class="mini" data-forget="${m.id}">Oublier</button></li>`).join('') || '<li>Aucun repère.</li>'}</ul>
        <form data-form="remember"><input name="text" maxlength="400" placeholder="Ajouter un souvenir durable" aria-label="Souvenir"><button type="submit" class="mini">Mémoriser</button></form>
      </details>
      ${connectors.length ? `<details class="tools"><summary>Confier une mission · connecteurs</summary>
        <form data-form="mission" class="rowform">
          <select name="connector" aria-label="Connecteur">${connectors.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
          <input name="query" maxlength="120" placeholder="Filtre (ex. 18, santé, nom d'entreprise)" aria-label="Filtre">
          <button type="submit">Lancer la mission</button>
        </form>
        <small>L'agent lit la source réelle, écrit un livrable dans le volume et met à jour le journal.</small></details>` : ''}
      ${delegateTargets.length ? `<details class="tools"><summary>Déléguer à un sous-agent</summary>
        <form data-form="delegate" class="rowform">
          <select name="to" aria-label="Sous-agent">${delegateTargets.map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.bureau)}</option>`).join('')}</select>
          <input name="mission" maxlength="200" placeholder="Mission confiée" aria-label="Mission déléguée">
          <button type="submit">Déléguer</button>
        </form></details>` : ''}
      ${(ch.permissions || []).includes('schedule') ? `<details class="tools"><summary>Planifier une tâche (approbation requise)</summary>
        <form data-form="schedule" class="rowform">
          <input name="title" maxlength="200" placeholder="Ex. Relire les notices" aria-label="Titre de la tâche">
          <input name="every" type="number" min="5" max="1440" value="60" aria-label="Toutes les minutes">
          <button type="submit">Planifier</button>
        </form></details>` : ''}
      <details class="tools"><summary>Dernières exécutions · ${(state.execs || []).length}</summary>
        <ul class="mem">${(state.execs || []).slice(0, 8).map(e => `<li><small>${esc(when(e.at))} · ${esc(e.kind)} · ${esc(e.tool || '')} · ${e.ok ? 'ok' : 'échec'} · ${esc(e.ms ?? '—')} ms</small> ${esc(String(e.output || '').slice(0, 160))}</li>`).join('') || '<li>Aucune exécution.</li>'}</ul>
        <p><small>Droits : ${esc((ch.permissions || []).join(', '))} · Outils : ${esc((ch.tools || []).join(', '))} · Modèle : ${esc(ch.model || 'auto')}</small></p>
      </details>`}
  ${!group && ch ? (() => { const liv = state.livraisons || { count: 0, items: [] }; return `<details class="tools" ${liv.count ? 'open' : ''}><summary>Livraisons ATLAS · ${liv.count}</summary>${liv.items.slice(0, 12).map(prodDeliveryRow).join('') || '<p class="muted">Aucune livraison ATLAS pour cet agent.</p>'}<button type="button" class="mini" data-prod-open="agent:${esc(ch.id)}">Voir tout dans Production</button></details>` })() : ''}
  <form id="compose" class="compose">
    <textarea name="text" rows="2" maxlength="1500" placeholder="${group ? 'Message au canal (mentionnez @Nom)…' : 'Écrire à ' + esc(ch?.name || '') + '…'}" aria-label="Message" ${state.busy ? 'disabled' : ''}></textarea>
    <button type="submit" class="primary" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Envoi…' : 'Envoyer'}</button>
  </form>`
}

const etatLabels = { recue: 'reçue', planifiee: 'planifiée', en_revue: 'en revue', rejetee: 'rejetée', distribuee: 'distribuée', en_cours: 'en cours', bloquee: 'bloquée', terminee: 'terminée' }
const actionLabels = { reception: 'réception', planification: 'planification', plan: 'plan', approbation: 'approbation', rejet: 'rejet', retour: 'retour au planificateur', distribution: 'distribution', execution: 'exécution', rapport: 'rapport final', restitution: 'restitution', refus: 'refus', erreur: 'erreur', livraison: 'livraison', creer_agent: 'création agent', creer_sous_agent: 'création sous-agent', creer_robot: 'création robot' }
async function refreshEdict() {
  try {
    const [e, m] = await Promise.all([api('/edict'), api('/messages?channel=person:taizi')])
    state.edict = e; state.messages = m.messages; state.error = ''
  } catch (e) { state.error = e.message }
  const active = document.activeElement
  if (state.tab === 'ordonner' && !(active && dialog.contains(active) && ['TEXTAREA', 'INPUT'].includes(active.tagName))) render()
}
function ordonnerView() {
  const e = state.edict
  const roleName = id => e?.roles?.find(r => r.id === (id === 'main' ? 'taizi' : id))?.nom || (id === 'main' ? 'Main' : id)
  const head = `<header class="threadTop"><div><b>♛ Taizi · point d'entrée de la ville</b><small>Une conversation simple reçoit une réponse. Un ordre crée une tâche réelle : zhongshu planifie, menxia contrôle, shangshu distribue aux ministères, puis rapport final.</small></div></header>`
  const thread = `<div id="thread" class="thread ordThread" role="log" aria-live="polite">${messagesHtml(state.messages, false, 'Taizi')}</div>`
  const form = `<form id="composeOrdonner" class="compose ordCompose"><textarea name="text" rows="2" maxlength="1500" placeholder="Donner un ordre à Taizi (ex. Crée un robot nommé Rivet pour surveiller les sources, puis fais un rapport sur les pharmacies ISTAT de la région 18)…" aria-label="Ordre à Taizi" ${state.busy ? 'disabled' : ''}></textarea><button type="submit" class="primary" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Envoi…' : 'Ordonner'}</button></form>`
  const alerts = `${state.error ? `<p class="errline" role="alert">${esc(state.error)}</p>` : ''}${state.notice ? `<p class="okline" role="status">${esc(state.notice)}</p>` : ''}`
  if (!e) return head + thread + alerts + form + '<p class="muted">Chargement des tâches et de la ville autonome…</p>'
  const c = e.compteurs
  const cadres = `<section class="edictRules"><h3>Ville autonome · cadres affichés</h3>
    <p class="muted">${c.agents} / ${c.plafondAgents} agents · ${c.robots} / ${c.plafondRobots} robots · coût : agent ${c.coutAgent} ₳, sous-agent ${c.coutSousAgent} ₳, robot ${c.coutRobot} ₳. Chaque création est enregistrée par libu_hr et débitée du budget du bureau.</p>
    <div class="cards">${e.budgets.map(b => `<div class="card"><b>${esc(b.label)}</b><small>${b.depense} / ${b.budget} ₳ dépensés · reste ${b.restant} ₳</small></div>`).join('')}</div>
    <details class="tools"><summary>Les ${e.roles.length} rôles du pack Edict et leurs directives</summary><ul class="mem">${e.roles.map(r => `<li><small>${esc(r.id)} · ${esc(r.office)} · peut parler à : ${esc((r.peutParlerA || []).join(', ') || '—')}</small><b>${esc(r.nom)}</b> · ${esc(r.titre)}<br>${esc(r.directive)}</li>`).join('')}</ul></details></section>`
  const taches = e.taches.length ? e.taches.map(t => `<article class="edictTask">
      <div class="taskHead"><b>#${t.id} · ${esc(t.titre)}</b><span class="tag">${esc(etatLabels[t.etat] || t.etat)}</span></div>
      <small>créée ${esc(when(t.cree))} · mise à jour ${esc(when(t.maj))} · étape : ${esc(t.etape || t.etat)}${t.etape_detail ? ' — ' + esc(String(t.etape_detail).slice(0, 180)) : ''}</small>
      <small>${t.plan.length} sous-tâche(s)${t.revue ? ' · revue : ' + (t.revue === 'approuve' ? 'approuvé' : 'rejeté') : ''}${t.revue_motif ? ' — ' + esc(t.revue_motif) : ''}</small>
      <ol class="trace">${t.trace.map(x => `<li class="${x.ok ? 'ok' : 'ko'}"><b>${esc(roleName(x.role))}</b> · ${esc(actionLabels[x.action] || x.action)} — ${esc(x.detail)}</li>`).join('') || '<li>En attente de la première étape.</li>'}</ol>
      ${t.rapport ? `<div class="rapport">${esc(smoothText(t.rapport))}</div>` : ''}
    </article>`).join('') : '<p class="muted">Aucune tâche pour le moment. Donnez un ordre à Taizi.</p>'
  const robots = e.robots.map(r => `<article><b>${esc(r.nom)}</b> · ${esc(r.fonction)}<small>${esc(when(r.at))} · fabriqué par ${esc(roleName(r.cree_par))} · ${esc(r.statut)} · ${r.cout} ₳${r.tache ? ' · tâche #' + r.tache : ''}</small></article>`).join('') || '<p class="muted">Aucun robot fabriqué.</p>'
  const agents = e.agents.map(a => `<article><b>${esc(a.nom)}</b> · ${esc(a.type)}<small>${esc(when(a.at))} · ${esc(a.id)} · bureau ${esc(a.bureau || '—')}${a.parent ? ' · parent ' + esc(a.parent) : ''} · ${a.cout} ₳${a.tache ? ' · tâche #' + a.tache : ''}</small></article>`).join('') || '<p class="muted">Aucun agent créé pour le moment.</p>'
  return `${head}${thread}${alerts}${form}
    <h3>Tâches en cours et terminées · ${e.taches.length}</h3>
    <p class="muted">Trajet réel : ordre → taizi → zhongshu (plan) → menxia (approbation ou rejet motivé) → shangshu (distribution) → ministères → rapport final.</p>
    ${taches}
    ${cadres}
    <h3>Robots · ${e.robots.length}</h3><div class="cards">${robots}</div>
    <h3>Agents créés · ${e.agents.length}</h3><div class="cards">${agents}</div>`
}

// ── Écran unique de production : agents au travail, livraisons liées, calque ATLAS ──
const prodKindLabels = { delivery: 'Livraison', agent: 'Agent', bureau: 'Bureau', zone: 'Zone', source: 'Source', task: 'Tâche' }
const numFr = v => typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('fr-FR') : (v ?? '—')

function prodScroll() { const b = dialog?.querySelector('.vbody'); return b ? b.scrollTop : 0 }
function prodRestore(top) { const b = dialog?.querySelector('.vbody'); if (b) b.scrollTop = top }

function prodDeliveryRow(d) {
  const z = d.zone || {}
  return `<button type="button" class="prodRow" data-prod-open="delivery:${esc(d.id)}">
    <span class="prodNum"><b>${esc(numFr(d.value))}</b><small>${esc(d.unit)}</small></span>
    <span class="prodTxt"><b>${esc(z.title || z.label || '—')}</b><small>${esc(d.theme)} · ${esc(d.agent?.name || '—')} · ${esc(d.bureau?.label || '—')} · ${esc(when(d.measuredAt))}</small></span>
  </button>`
}
function prodLink(kind, id, label, sub = '') {
  return `<button type="button" class="prodLink" data-prod-open="${esc(kind + ':' + id)}"><small>${esc(prodKindLabels[kind] || kind)}</small><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`
}
function prodZoneChip(z) {
  if (!z?.key) return ''
  return `<button type="button" class="chip prodZone" data-prod-open="zone:${esc(z.key)}">${esc(z.title || z.label || z.key)}</button>`
}
function prodSourceLinks(url) {
  if (!url) return '<p class="muted">Aucune URL de source enregistrée.</p>'
  return String(url).split(/\s*;\s*/).filter(Boolean).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)} ↗</a>`).join('<br>')
}
function prodMapSvg(geometry) {
  const rings = []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, total = 0
  for (const poly of geometry?.coordinates || []) for (const ring of poly) {
    if (!Array.isArray(ring) || ring.length < 3) continue
    rings.push(ring); total += ring.length
    for (const p of ring) {
      const x = p?.[0], y = p?.[1]
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y
    }
  }
  if (!rings.length || !Number.isFinite(minX)) return '<p class="muted">Contour reçu sans coordonnées lisibles.</p>'
  const W = 620, pad = 8
  const spanX = Math.max(1e-9, maxX - minX), spanY = Math.max(1e-9, maxY - minY)
  const H = Math.round(Math.min(420, Math.max(170, W * spanY / spanX)))
  const project = p => [((p[0] - minX) / spanX * (W - 2 * pad) + pad).toFixed(1), ((maxY - p[1]) / spanY * (H - 2 * pad) + pad).toFixed(1)]
  let path = '', drawn = 0
  for (const ring of rings) {
    const step = Math.max(1, Math.ceil(ring.length / 800))
    const pts = []
    for (let i = 0; i < ring.length; i += step) {
      const p = ring[i]
      if (Number.isFinite(p?.[0]) && Number.isFinite(p?.[1])) pts.push(project(p).join(' '))
    }
    if (pts.length >= 3) { path += 'M' + pts.join(' L') + ' Z'; drawn += pts.length }
  }
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contour ATLAS de la zone"><path d="${path}" fill="#2f7f86" fill-opacity="0.72" stroke="#a8f2db" stroke-width="0.9" fill-rule="evenodd"/></svg><small>Aperçu ${numFr(drawn)} points dessinés sur ${numFr(total)} reçus.</small>`
}

async function refreshProduction() {
  try { state.prod = await api('/edict/production'); state.error = '' } catch (e) { state.error = e.message }
  if (state.tab === 'production' && dialog.open) { const keep = prodScroll(); render(); prodRestore(keep) }
}

async function openProduction(kind, id) {
  ensureDialog()
  state.tab = 'production'
  if (state.prodView) state.prodStack.push(state.prodView)
  state.prodAtlasLoading = null
  state.prodView = { kind, id, data: null, atlas: null, geometry: null }
  state.char = null; state.channel = null; state.error = ''
  if (!dialog.open) dialog.showModal()
  render()
  try {
    const data = await api('/edict/production?kind=' + encodeURIComponent(kind) + '&id=' + encodeURIComponent(id))
    if (state.prodView && state.prodView.kind === kind && state.prodView.id === id) state.prodView.data = data
    state.error = ''
  } catch (e) { state.error = e.message }
  if (state.tab === 'production') { const keep = prodScroll(); render(); prodRestore(keep) }
  if (!state.prod) refreshProduction()
}

function prodBack() {
  state.prodView = state.prodStack.pop() || null
  state.prodAtlasLoading = null
  render()
}

async function loadProdAtlas(mode) {
  const v = state.prodView
  if (!v || v.kind !== 'delivery') return
  state.prodAtlasLoading = mode
  state.error = ''
  render()
  try {
    const r = await api('/edict/atlas?id=' + encodeURIComponent(v.id) + (mode === 'geometry' ? '&geometry=1' : ''))
    if (state.prodView === v) {
      if (mode === 'layer') v.atlas = r
      else { v.atlas = v.atlas || r; v.geometry = r.geometry || null }
    }
  } catch (e) { state.error = e.message }
  state.prodAtlasLoading = null
  if (state.tab === 'production') { const keep = prodScroll(); render(); prodRestore(keep) }
}

function prodAtlasBlock(d, v) {
  const at = v.atlas
  let html = `<article class="prodAtlas"><h3>Calque et carte ATLAS</h3>
    <p class="muted">La carte ATLAS reçoit le calque (<code>/api/pipeline/deliveries/layer</code>) sans les géométries ; le contour est servi à la demande par <code>${esc((at && at.geometryUrl) || d.atlas.geometryUrl)}</code>.</p>
    <div class="bar">
      <button type="button" class="mini" data-prod-atlas ${state.prodAtlasLoading ? 'disabled' : ''}>${state.prodAtlasLoading === 'layer' ? 'Lecture du calque…' : 'Lire le calque ATLAS'}</button>
      <button type="button" class="mini" data-prod-geo ${state.prodAtlasLoading ? 'disabled' : ''}>${state.prodAtlasLoading === 'geometry' ? 'Lecture du contour…' : 'Afficher le contour'}</button>
      <a href="${esc(d.atlas.layerUrl)}" target="_blank" rel="noopener noreferrer">Ouvrir le calque ATLAS ↗</a>
    </div>`
  if (at) {
    if (at.ok === false) html += `<p class="errline">${esc(at.error || 'Calque ATLAS illisible')}</p>`
    else {
      if (at.noContour) html += `<p class="muted">Zone sans contour (position seule) : absente du calque dessiné, aucun contour livré · ${esc(numFr(at.layer?.count ?? '—'))} entrées dans le calque · géométrie embarquée dans le calque : ${at.layer?.embedsGeometry ? 'oui' : 'non'}</p>`
      else html += `<p class="${at.same ? 'okline' : 'errline'}">${at.same ? 'Identique au calque ATLAS' : 'Écart avec le calque ATLAS'} · feature ${esc(at.layer?.feature?.id || 'absente')} · ${esc(numFr(at.layer?.count ?? '—'))} entrées dans le calque · géométrie embarquée dans le calque : ${at.layer?.embedsGeometry ? 'oui' : 'non'}</p>`
      html += `<ul class="prodChecks">${(at.checks || []).map(c => `<li class="${c.ok ? 'ok' : 'ko'}"><b>${esc(c.field)}</b> — Idle City : ${esc(c.local ?? '—')} · ATLAS : ${esc(c.atlas ?? '—')} ${c.ok ? '✓' : '✗'}</li>`).join('')}</ul>`
      if (at.layer?.feature?.name) html += `<p class="muted">${esc(at.layer.feature.name)}${at.layer.feature.contour ? ' · ' + esc(at.layer.feature.contour) : ''}</p>`
      html += `<p class="muted">Contour demandé à : <code>${esc(at.geometryUrl)}</code></p>`
    }
  }
  const g = v.geometry
  if (g) {
    if (g.ok === false) html += `<p class="errline">${esc(g.error || 'Contour indisponible')}</p>`
    else if (!g.available) html += `<p class="muted">${esc(g.message || 'Aucun contour livré pour cette zone.')}</p>`
    else {
      html += `<p class="${g.same ? 'okline' : 'errline'}">Contour reçu : ${esc(numFr(g.points))} points · Idle City : ${esc(numFr(d.zone.geometryPoints ?? '—'))} · ${g.same ? 'identique' : 'écart'}</p>`
      html += `<ul class="prodChecks">${(g.checks || []).map(c => `<li class="${c.ok ? 'ok' : 'ko'}"><b>${esc(c.field)}</b> — ${esc(c.local ?? '—')} / ${esc(c.atlas ?? '—')} ${c.ok ? '✓' : '✗'}</li>`).join('')}</ul>`
      html += prodMapSvg(g.geometry)
      html += `<p class="muted">${esc(g.geometryType || '')} · zones liées : ${esc((g.ids || []).join(', ') || '—')} · <code>${esc(g.geometryUrl)}</code></p>`
    }
  }
  return html + '</article>'
}

function prodDetailView(v) {
  const back = `<button type="button" class="ghost mini" data-prod-back>← Retour</button>`
  if (!v.data) return `<header class="threadTop">${back}<div><b>${esc(prodKindLabels[v.kind] || v.kind)}</b><small>${state.error ? esc(state.error) : 'Lecture de la fiche…'}</small></div></header>`
  const d = v.data
  if (v.kind === 'delivery') {
    const x = d.delivery, z = x.zone, s = x.source
    return `<header class="threadTop">${back}<div><b>Livraison</b><small class="mono">${esc(x.id)}</small></div></header>
      <article class="prodFact"><small>Mesure</small><b>${esc(numFr(x.value))} ${esc(x.unit)}</b><small>Thème ${esc(x.theme)} · mesurée le ${esc(when(x.measuredAt))} · écrite le ${esc(when(x.writtenAt))}</small><small>${esc(x.fichier)}</small></article>
      <div class="prodLinks">
        ${prodLink('agent', x.agent.id, x.agent.name, x.agent.role)}
        ${prodLink('bureau', x.bureau.id, x.bureau.label)}
        ${x.task ? prodLink('task', x.task.id, 'Tâche n°' + x.task.id, x.task.titre || 'titre inconnu') : '<span class="tag">tâche non liée</span>'}
        ${prodLink('zone', z.key, z.title || z.label, [z.type, z.code, z.country].filter(Boolean).join(' · '))}
        ${prodLink('source', s.key, s.name || s.dataset || 'Source', s.dataset || s.file)}
      </div>
      <article><small>Source · URL</small><p>${prodSourceLinks(s.url)}</p><small>${esc([s.file, s.licence, s.releve ? 'relevé ' + s.releve : ''].filter(Boolean).join(' · '))}</small></article>
      ${prodAtlasBlock(x, v)}`
  }
  if (v.kind === 'agent') {
    const a = d.agent
    return `<header class="threadTop">${back}<div><b>${esc(a.name)} · ${esc(a.role)}</b><small>${esc(a.bureau?.label || '')} · ${esc(stateLabels[a.status] || a.status)} · ${esc(a.lastAction || 'aucune action')}${a.lastAt ? ' · ' + esc(when(a.lastAt)) : ''}</small></div></header>
      ${a.lastResult ? `<p class="muted">Dernier résultat : ${esc(a.lastResult)}</p>` : ''}
      <div class="bar">${prodLink('bureau', a.bureau.id, a.bureau.label)}<button type="button" class="mini" data-prod-char="${esc(a.id)}">Ouvrir le fil de ${esc(a.name)}</button></div>
      <h3>Livraisons produites · ${d.count}</h3>
      ${d.deliveries.length ? `<div class="prodList">${d.deliveries.map(prodDeliveryRow).join('')}</div>` : '<p class="muted">Aucune livraison ATLAS pour cet agent.</p>'}`
  }
  if (v.kind === 'bureau') {
    const b = d.bureau
    return `<header class="threadTop">${back}<div><b>${esc(b.label)}</b><small>${esc(b.building || '')}${b.room ? ' · ' + esc(b.room) : ''}</small></div></header>
      ${b.mission ? `<p class="muted">${esc(b.mission)}</p>` : ''}
      <h3>Agents du bureau · ${d.agents.length}</h3>
      <div class="prodChips">${d.agents.map(a => `<button type="button" class="chip prodCount" data-prod-open="agent:${esc(a.id)}"><b>${a.count}</b> ${esc(a.name)}</button>`).join('') || '<span class="muted">Aucun agent producteur.</span>'}</div>
      <h3>Livraisons produites · ${d.count}</h3>
      ${d.deliveries.length ? `<div class="prodList">${d.deliveries.map(prodDeliveryRow).join('')}</div>` : '<p class="muted">Aucune livraison ATLAS pour ce bureau.</p>'}`
  }
  if (v.kind === 'zone') {
    const z = d.zone
    return `<header class="threadTop">${back}<div><b>${esc(z.title || z.label)}</b><small>${esc([z.country, z.type, z.code].filter(Boolean).join(' · '))}</small></div></header>
      <article class="prodFact"><small>Contour</small><b>${z.hasContour ? esc(numFr(z.geometryPoints)) + ' points' : 'Aucun contour livré'}</b>${z.contourSource ? `<small>${esc(z.contourSource.dataset || '')} · ${esc(z.contourSource.level || '')}${z.contourSource.url ? ` · <a href="${esc(z.contourSource.url)}" target="_blank" rel="noopener noreferrer">source du contour ↗</a>` : ''}</small>` : ''}</article>
      <h3>Mesures livrées pour cette zone · ${d.count}</h3>
      ${d.deliveries.length ? `<div class="prodList">${d.deliveries.map(prodDeliveryRow).join('')}</div>` : `<p class="muted">${esc(d.message || 'Aucune mesure pour le moment.')}</p>`}`
  }
  if (v.kind === 'source') {
    const s = d.source
    return `<header class="threadTop">${back}<div><b>${esc(s.name || s.dataset || 'Source')}</b><small>${esc(s.dataset || '')}</small></div></header>
      <article class="prodFact"><small>URL de la source</small><p>${prodSourceLinks(s.url)}</p><small>${esc([s.file, s.licence, s.releve ? 'relevé ' + s.releve : ''].filter(Boolean).join(' · '))}</small><small>${d.count} livraison(s) · ${Object.entries(s.themes || {}).map(([k, n]) => k + ' ' + n).join(' · ')} · ${s.zones} zone(s)</small></article>
      <h3>Livraisons produites · ${d.count}</h3>
      <div class="prodList">${d.deliveries.map(prodDeliveryRow).join('')}</div>`
  }
  if (v.kind === 'task') {
    const t = d.task
    return `<header class="threadTop">${back}<div><b>Tâche n°${t.id} · ${esc(t.titre)}</b><small>${esc(etatLabels[t.etat] || t.etat)} · auteur ${esc(t.auteur || '—')} · créée ${esc(when(t.cree))} · mise à jour ${esc(when(t.maj))}</small></div></header>
      ${t.rapport ? `<div class="rapport">${esc(smoothText(t.rapport))}</div>` : ''}
      <h3>Livraisons de cette tâche · ${d.count}</h3>
      ${d.deliveries.length ? `<div class="prodList">${d.deliveries.map(prodDeliveryRow).join('')}</div>` : `<p class="muted">${esc(d.message || 'Aucune livraison pour cette tâche.')}</p>`}`
  }
  return back
}

function productionView() {
  if (state.prodView) return prodDetailView(state.prodView)
  const p = state.prod
  if (!p) return '<p class="muted">Chargement de la production…</p>'
  const w = p.working || {}
  const openTasks = w.openTasks || []
  const active = w.agents || []
  const card = (n, label) => `<div class="card"><strong>${esc(numFr(n))}</strong><small>${esc(label)}</small></div>`
  const openHtml = openTasks.map(t => `<article class="prodWork">
      <div class="taskHead"><b>Tâche #${t.id} · ${esc(t.titre)}</b><span class="tag">${esc(etatLabels[t.etat] || t.etat)}</span></div>
      <small>mise à jour ${esc(when(t.maj))}${t.auteur ? ' · auteur ' + esc(t.auteur) : ''}</small>
      ${t.zone ? `<div class="prodInline">${prodZoneChip(t.zone)}</div>` : ''}
      <ol class="trace">${(t.roles || []).map(r => `<li class="${r.latest && !r.latest.ok ? 'ko' : 'ok'}"><b>${esc(r.name)}</b> · ${esc(r.bureau?.label || '')} · ${esc(r.titre)}${r.latest ? ' — ' + esc(r.latest.detail || r.latest.action || '') : ' — en attente'}</li>`).join('') || (t.latest ? `<li>${esc(t.latest.name)} · ${esc(t.latest.detail || '')}</li>` : '<li>En attente de la première étape.</li>')}</ol>
    </article>`).join('')
  const activeHtml = active.map(a => `<article class="prodWork">
      <div class="taskHead"><b>${esc(a.agent.name)}</b><span class="tag">${esc(stateLabels[a.status] || a.status)}</span></div>
      <small>${esc(a.bureau?.label || '')} · ${esc(a.action || '—')}${a.at ? ' · ' + esc(when(a.at)) : ''}</small>
      <p>${esc(a.detail || '')}</p>
      ${(a.task || a.zone) ? `<div class="prodInline">${a.task ? `<button type="button" class="chip" data-prod-open="task:${esc(a.task.id)}">Tâche n°${a.task.id} · ${esc(a.task.titre || '')}</button>` : ''}${a.zone ? prodZoneChip(a.zone) : ''}</div>` : ''}
    </article>`).join('')
  const zonesWithout = (p.zones || []).filter(z => !z.hasMeasure).length
  const dsc = p.discovery || { pendingZones: 0, pendingMeasures: 0, pendingThemes: 0, catalogThemes: [], themes: [], next: null }
  const discoveryHtml = `<h3>Découverte · ce qui reste à produire</h3>
    <div class="cards">${card(dsc.pendingZones, 'zones à découvrir')}${card(dsc.pendingThemes, 'thèmes à découvrir')}${card(dsc.pendingMeasures, 'mesures à découvrir')}${card((dsc.catalogThemes || []).length, 'thèmes disponibles')}</div>
    <p class="muted">${dsc.next ? `Prochain travail : ${esc(dsc.next.title)} · ${esc((dsc.next.missing || []).join(', '))}` : 'Toutes les zones et tous les thèmes découverts dans les sources sont livrés.'}${(dsc.catalogThemes || []).length ? ' Thèmes disponibles : ' + esc(dsc.catalogThemes.join(', ')) + '.' : ''}</p>
    ${(dsc.themes || []).length ? `<div class="prodChips">${dsc.themes.map(t => `<span class="chip prodCount"><b>${t.measures}</b> ${esc(t.theme)}<small>${t.zones} zone(s)</small></span>`).join('')}</div>` : ''}`
  return `<header class="threadTop"><div><b>Production ATLAS · ce que les agents livrent</b><small>Chiffres lus dans la base ville_livraisons. Chaque livraison relie agent, bureau, tâche, zone, source et mesure, jusqu'au calque ATLAS.</small></div><button type="button" class="mini" data-prod-refresh>Actualiser</button></header>
    <div class="cards">${card(p.total, 'livraisons')}${card(p.counts.agents, 'agents producteurs')}${card(p.counts.bureaux, 'bureaux')}${card(p.counts.zones, 'zones livrées')}${card(p.counts.sources, 'sources')}${card(p.counts.tasks, 'tâches')}</div>
    <p class="muted">Dernière livraison ${esc(when(p.lastDeliveredAt))} · liens réels : agent ${p.linked.agent}/${p.total}, bureau ${p.linked.bureau}/${p.total}, tâche ${p.linked.task}/${p.total}, zone ${p.linked.zone}/${p.total}, source ${p.linked.source}/${p.total}, URL de source ${p.linked.sourceUrl}/${p.total}, mesure ${p.linked.measure}/${p.total}.</p>
    ${discoveryHtml}
    <h3>En ce moment · ${openTasks.length + active.length}</h3>
    ${openHtml}${activeHtml || `<p class="muted">Aucun agent actif sur les 2 dernières minutes.${w.lastCycleAt ? ' Dernier cycle autonome : ' + esc(when(w.lastCycleAt)) + '.' : ''}</p>`}
    <h3>Vient d'être livré · ${p.recent.length} dernières sur ${numFr(p.total)}</h3>
    <div class="prodList">${p.recent.map(prodDeliveryRow).join('') || '<p class="muted">Aucune livraison pour le moment.</p>'}</div>
    <h3>Comptes réels par agent · ${p.agents.length}</h3>
    <p class="muted">Base ville_livraisons. Cliquez un agent pour voir ce qu'il a produit.</p>
    <div class="prodChips">${p.agents.map(a => `<button type="button" class="chip prodCount" data-prod-open="agent:${esc(a.id)}"><b>${a.count}</b> ${esc(a.name)}<small>${esc(a.bureau?.label || '')}</small></button>`).join('')}</div>
    <h3>Comptes réels par bureau · ${p.bureaux.length}</h3>
    <div class="prodChips">${p.bureaux.map(b => `<button type="button" class="chip prodCount" data-prod-open="bureau:${esc(b.id)}"><b>${b.count}</b> ${esc(b.label)}<small>${(b.agents || []).filter(x => x.count > 0).length} agent(s) producteur(s)</small></button>`).join('')}</div>
    <details class="tools"><summary>Zones · ${p.zones.length}${zonesWithout ? ' · ' + zonesWithout + ' sans mesure' : ''}</summary>
      <div class="prodList">${p.zones.map(z => `<button type="button" class="prodRow" data-prod-open="zone:${esc(z.key)}"><span class="prodNum"><b>${z.count}</b><small>mesure(s)</small></span><span class="prodTxt"><b>${esc(z.title || z.label)}</b><small>${z.count ? esc([z.type, z.code, z.country].filter(Boolean).join(' · ')) : 'Aucune mesure pour le moment.'}</small></span></button>`).join('')}</div>
    </details>
    <details class="tools"><summary>Sources · ${p.sources.length}</summary>
      <div class="prodList">${p.sources.map(s => `<button type="button" class="prodRow" data-prod-open="source:${esc(s.key)}"><span class="prodNum"><b>${s.count}</b><small>livraison(s)</small></span><span class="prodTxt"><b>${esc(s.dataset || s.name || s.key)}</b><small>${esc(s.file || '')}${s.url ? ' · URL' : ' · sans URL'}</small></span></button>`).join('')}</div>
    </details>
    <details class="tools"><summary>Tâches · ${p.tasks.length}</summary>
      <div class="prodList">${p.tasks.map(t => `<button type="button" class="prodRow" data-prod-open="task:${esc(t.id)}"><span class="prodNum"><b>${t.count}</b><small>livraison(s)</small></span><span class="prodTxt"><b>#${t.id} · ${esc(t.titre)}</b><small>${esc(etatLabels[t.etat] || t.etat || '—')}${t.auteur ? ' · ' + esc(t.auteur) : ''}</small></span></button>`).join('')}</div>
    </details>`
}

function listView() {
  const org = state.org
  if (!org) return '<p>Chargement de l’organisation…</p>'
  if (state.tab === 'personnages') {
    return `<p class="muted">${org.bureaux.length} bureaux · ${org.personnages.length} personnages réels. Ouvrez un personnage pour lui parler.</p>` + org.bureaux.map(b => {
      const members = state.chars.filter(c => c.office === b.id)
      return `<section class="bureau"><h3>${esc(b.label)} <small>${esc(b.building)} · ${esc(b.room)}</small></h3>
        <p class="muted">${esc(b.mission)}</p>
        <div class="cards">${members.map(c => `<button type="button" class="perso" data-char="${esc(c.id)}">
          <span class="glyph">${esc(c.glyph || '●')}</span><span><b>${esc(c.name)}</b><small>${esc(c.role)}</small><small class="st ${esc(c.status)}">${esc(stateLabels[c.status] || c.status)} · ${c.shift === 'night' ? 'nuit' : 'jour'}</small><small>${esc(c.lastAction || 'aucune action')}${c.lastAt ? ' · ' + esc(when(c.lastAt)) : ''}</small></span></button>`).join('')}</div>
        <button type="button" class="ghost" data-channel="bureau:${esc(b.id)}">Ouvrir le canal ${esc(b.channel || b.label)}</button></section>`
    }).join('') + `<section class="bureau"><h3>Canal collectif</h3><button type="button" class="ghost" data-channel="place:conseil">Conseil de ville · tous les personnages</button></section>`
  }
  if (state.tab === 'canaux') {
    return `<p class="muted">Canaux de la passerelle : un fil par personnage et un canal par bureau. Mentionnez un personnage avec @Nom.</p>` + state.canaux.map(c => `<button type="button" class="perso wide" data-channel="${esc(c.id)}"><span class="glyph">#</span><span><b>${esc(c.label)}</b><small>${JSON.parse(c.members || '[]').length} membre(s)</small></span></button>`).join('')
  }
  if (state.tab === 'taches') {
    const appr = state.approbations.map(a => `<article class="appr"><b>Approbation requise</b><p>${esc(state.chars.find(c => c.id === a.personnage)?.name || a.personnage)} · ${esc(a.action)} : ${esc(a.payload.title || '')} toutes les ${esc(a.payload.everyMinutes || '—')} min</p>
      <button type="button" class="mini" data-approve="${a.payload.taskId}">Approuver</button> <button type="button" class="mini" data-reject="${a.payload.taskId}">Refuser</button></article>`).join('')
    const tasks = state.taches.map(t => `<article><b>${esc(t.title)}</b> · ${esc(state.chars.find(c => c.id === t.personnage)?.name || t.personnage)}<small>${esc(t.status)} · toutes les ${esc(t.every_minutes)} min · prochain réveil ${esc(when(t.due))}</small>${t.last_result ? `<p>${esc(t.last_result)}</p>` : ''}${['active', 'pending'].includes(t.status) ? `<button type="button" class="mini" data-cancel="${t.id}">Annuler</button>` : ''}</article>`).join('')
    return `<div class="bar"><button type="button" class="primary" data-act="wake">Réveiller les tâches dues maintenant</button></div>${appr}${tasks || '<p class="muted">Aucune tâche planifiée. Ouvrez un chef de bureau pour en planifier une.</p>'}`
  }
  if (state.tab === 'journal') {
    return `<h3>Livrables réels · ${state.livrables.length}</h3>` + (state.livrables.map(o => `<article><b>${esc(state.chars.find(c => c.id === o.personnage)?.name || o.personnage)}</b> · ${esc(o.connector)} · ${o.rows} ligne(s)<small>${esc(when(o.at))} · ${esc(o.run_id || '')}</small><p>${esc(o.summary)}</p></article>`).join('') || '<p class="muted">Aucun livrable.</p>') +
      `<h3>Journal des exécutions · ${state.executions.length}</h3>` + state.executions.slice(0, 40).map(e => `<article><b>${esc(state.chars.find(c => c.id === e.personnage)?.name || e.personnage)}</b> · ${esc(e.kind)} · ${esc(e.tool || '')} · ${e.ok ? 'réussi' : 'échec'} · ${esc(e.ms ?? '—')} ms<small>${esc(when(e.at))}</small><p>${esc(String(e.output || '').slice(0, 220))}</p></article>`).join('')
  }
  if (state.tab === 'modeles') {
    const m = state.modeles
    if (!m) return '<p>Chargement des modèles…</p>'
    return `<article><b>Moteur : ${esc(m.runtime.engine)}</b><small>discussion ${m.runtime.chat ? 'configurée' : 'désactivée'} · navigateur ${m.runtime.browser ? 'configuré' : 'désactivé'} · verrou ${esc(m.runtime.lock)}</small></article>` +
      `<p class="muted">Choisissez le modèle de chaque personnage parmi les modèles disponibles.</p>` +
      m.personnages.map(p => `<form class="rowform" data-model="${esc(p.id)}"><b>${esc(p.name)}</b><select name="model">${m.disponibles.map(d => `<option value="${esc(d)}" ${d === p.model ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select><button type="submit" class="mini">Enregistrer</button></form>`).join('')
  }
  if (state.tab === 'starnet') return '<div id="starnetMount"></div>'
  if (state.tab === 'production') return productionView()
  return ''
}

function render() {
  if (!dialog) return
  const tabs = [['ordonner', 'Ordonner'], ['production', 'Production'], ['personnages', 'Personnages'], ['canaux', 'Canaux'], ['taches', 'Tâches'], ['journal', 'Journal'], ['modeles', 'Modèles'], ['starnet', 'StarNet']]
  const inThread = state.tab === 'thread'
  dialog.innerHTML = `<div class="villeWrap ${inThread ? 'inThread' : ''}">
    <div class="villeHead"><strong>Idle City · OpenClaw</strong><button type="button" class="mini" data-act="close" aria-label="Fermer">Fermer ×</button></div>
    ${inThread ? '' : `<nav class="vtabs" aria-label="Sections">${tabs.map(([id, label]) => `<button type="button" data-tab="${id}" aria-pressed="${state.tab === id}">${label}</button>`).join('')}</nav>`}
    <main class="vbody">${state.tab === 'ordonner' ? ordonnerView() : state.tab === 'production' ? productionView() : inThread ? threadView() : listView()}</main>
    ${!inThread && state.error ? `<p class="errline" role="alert">${esc(state.error)}</p>` : ''}
  </div>`
  bind()
  if (state.tab === 'starnet') mountStarNet(dialog.querySelector('#starnetMount'))
  const thread = dialog.querySelector('#thread')
  if (thread) thread.scrollTop = thread.scrollHeight
}

function bind() {
  dialog.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
    if (b.dataset.act === 'close') dialog.close()
    if (b.dataset.act === 'back') { state.tab = 'personnages'; state.char = null; state.channel = null; state.notice = ''; load() }
    if (b.dataset.act === 'wake') wake()
  })
  dialog.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; state.char = null; state.channel = null; state.error = ''; if (state.tab === 'production') { state.prodView = null; state.prodStack = []; state.prodAtlasLoading = null } render(); load() })
  dialog.querySelectorAll('[data-char]').forEach(b => b.onclick = () => openVille({ personnage: b.dataset.char }))
  dialog.querySelectorAll('[data-channel]').forEach(b => b.onclick = () => openVille({ channel: b.dataset.channel }))
  dialog.querySelectorAll('[data-prod-open]').forEach(b => b.onclick = () => {
    const raw = b.dataset.prodOpen || ''
    const i = raw.indexOf(':')
    if (i > 0) openProduction(raw.slice(0, i), raw.slice(i + 1))
  })
  dialog.querySelectorAll('[data-prod-back]').forEach(b => b.onclick = () => prodBack())
  dialog.querySelectorAll('[data-prod-refresh]').forEach(b => b.onclick = () => refreshProduction())
  dialog.querySelectorAll('[data-prod-atlas]').forEach(b => b.onclick = () => loadProdAtlas('layer'))
  dialog.querySelectorAll('[data-prod-geo]').forEach(b => b.onclick = () => loadProdAtlas('geometry'))
  dialog.querySelectorAll('[data-prod-char]').forEach(b => b.onclick = () => openVille({ personnage: b.dataset.prodChar }))
  dialog.querySelectorAll('[data-mention]').forEach(b => b.onclick = () => {
    const ta = dialog.querySelector('#compose textarea')
    ta.value = (ta.value ? ta.value + ' ' : '') + '@' + b.dataset.mention + ' '
    ta.focus()
  })
  dialog.querySelectorAll('[data-forget]').forEach(b => b.onclick = async () => {
    try { state.memory = (await api('/memoire', { action: 'forget', personnage: state.char, id: +b.dataset.forget })).memoire; render() } catch (e) { state.error = e.message; render() }
  })
  dialog.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => decideTask(+b.dataset.approve, 'approve'))
  dialog.querySelectorAll('[data-reject]').forEach(b => b.onclick = () => decideTask(+b.dataset.reject, 'reject'))
  dialog.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => cancelTask(+b.dataset.cancel))
  const compose = dialog.querySelector('#compose')
  if (compose) compose.onsubmit = async e => {
    e.preventDefault()
    const text = compose.elements.text.value.trim()
    if (!text || state.busy) return
    state.busy = true; state.error = ''; state.notice = ''
    render()
    const ta = dialog.querySelector('#compose textarea')
    if (ta) ta.value = ''
    try {
      if (state.char) {
        const r = await api('/chat', { channel: 'person:' + state.char, text })
        state.messages = r.messages || state.messages
      } else {
        const r = await api('/chat', { channel: state.channel, text })
        state.messages = r.messages || state.messages
      }
    } catch (err) {
      state.error = err.message
      try { const d = state.char ? await api('/personnages?id=' + encodeURIComponent(state.char)) : await api('/messages?channel=' + encodeURIComponent(state.channel)); state.messages = d.messages || state.messages } catch {}
    } finally { state.busy = false; render(); refreshThread().then(() => { const th = dialog.querySelector('#thread'); if (th) th.scrollTop = th.scrollHeight }) }
  }
  const ord = dialog.querySelector('#composeOrdonner')
  if (ord) ord.onsubmit = async e => {
    e.preventDefault()
    const text = ord.elements.text.value.trim()
    if (!text || state.busy) return
    state.busy = true; state.error = ''; state.notice = 'Taizi lit votre message…'
    render()
    try {
      const r = await api('/edict/ordre', { text })
      state.messages = r.messages || state.messages
      if (r.tache) state.notice = `Tâche n°${r.tache} enregistrée. Le travail continue derrière et l’avancement se met à jour.`
    } catch (err) {
      state.error = err.message
      try { const d = await api('/messages?channel=person:taizi'); state.messages = d.messages || state.messages } catch {}
    } finally {
      state.busy = false
      try { state.edict = await api('/edict') } catch {}
      render()
      const th = dialog.querySelector('#thread'); if (th) th.scrollTop = th.scrollHeight
      if (state.edict?.taches?.some(t => !['terminee', 'rejetee', 'bloquee'].includes(t.etat))) setTimeout(() => { if (state.tab === 'ordonner' && dialog.open) refreshEdict() }, 3000)
    }
  }
  const remember = dialog.querySelector('[data-form="remember"]')
  if (remember) remember.onsubmit = async e => {
    e.preventDefault()
    const text = remember.elements.text.value.trim()
    if (!text) return
    try { state.memory = (await api('/memoire', { action: 'remember', personnage: state.char, text })).memoire; state.notice = 'Souvenir enregistré.'; render() } catch (err) { state.error = err.message; render() }
  }
  const mission = dialog.querySelector('[data-form="mission"]')
  if (mission) mission.onsubmit = async e => {
    e.preventDefault()
    if (state.busy) return
    state.busy = true; state.error = ''; state.notice = 'Mission en cours…'
    render()
    try {
      const r = await api('/mission', { personnage: state.char, connector: mission.elements.connector.value, query: mission.elements.query.value.trim() })
      state.notice = 'Mission accomplie : ' + r.output.summary
      state.messages = r.messages || state.messages
      await loadCurrentChar()
    } catch (err) { state.error = err.message } finally { state.busy = false; render(); const th = dialog.querySelector('#thread'); if (th) th.scrollTop = th.scrollHeight }
  }
  const delegate = dialog.querySelector('[data-form="delegate"]')
  if (delegate) delegate.onsubmit = async e => {
    e.preventDefault()
    if (state.busy) return
    state.busy = true; state.error = ''; state.notice = 'Sous-agent au travail…'
    render()
    try {
      const r = await api('/deleguer', { from: state.char, to: delegate.elements.to.value, mission: delegate.elements.mission.value.trim(), query: delegate.elements.mission.value.trim() })
      state.notice = 'Sous-agent terminé : ' + r.output.summary
      await loadCurrentChar()
    } catch (err) { state.error = err.message } finally { state.busy = false; render(); refreshThread() }
  }
  const schedule = dialog.querySelector('[data-form="schedule"]')
  if (schedule) schedule.onsubmit = async e => {
    e.preventDefault()
    try {
      await api('/taches', { action: 'create', personnage: state.char, title: schedule.elements.title.value.trim(), everyMinutes: +schedule.elements.every.value })
      state.notice = 'Tâche proposée : elle attend votre approbation dans l’onglet Tâches.'
      render()
    } catch (err) { state.error = err.message; render() }
  }
  dialog.querySelectorAll('[data-model]').forEach(f => f.onsubmit = async e => {
    e.preventDefault()
    try { await api('/modeles', { personnage: f.dataset.model, model: f.elements.model.value }); state.notice = 'Modèle enregistré.'; load() } catch (err) { state.error = err.message; render() }
  })
}

async function loadCurrentChar() {
  if (!state.char) return
  const d = await api('/personnages?id=' + encodeURIComponent(state.char))
  state.current = d.personnage; state.bureau = d.bureau
  state.messages = d.messages; state.memory = d.memoire; state.execs = d.executions; state.livrables = d.livrables
  state.livraisons = d.livraisons || { count: 0, items: [] }
}
async function decideTask(id, action) {
  try { await api('/taches', { action, id }); state.notice = action === 'approve' ? 'Tâche approuvée et activée.' : 'Tâche refusée.'; load() } catch (e) { state.error = e.message; render() }
}
async function cancelTask(id) {
  try { await api('/taches', { action: 'cancel', id }); load() } catch (e) { state.error = e.message; render() }
}
async function wake() {
  try {
    const r = await api('/wake', {})
    state.notice = r.executed.length ? r.executed.map(x => `${x.title} : ${x.summary}`).join(' | ') : 'Aucune tâche due pour le moment.'
    load()
  } catch (e) { state.error = e.message; render() }
}

// Ouverture depuis la ville (bâtiment, fiche d'un habitant).
document.addEventListener('click', e => {
  const b = e.target.closest('[data-parler]')
  if (b) { e.preventDefault(); openVille({ personnage: b.dataset.parler }) }
  const o = e.target.closest('[data-ordonner]')
  if (o) { e.preventDefault(); openVille({ tab: 'ordonner' }) }
  const pr = e.target.closest('[data-production]')
  if (pr) { e.preventDefault(); openVille({ tab: 'production' }) }
})
