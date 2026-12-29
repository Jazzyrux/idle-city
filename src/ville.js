// Idle City · OpenClaw — personnages, conversations, canaux, tâches, journal, modèles.
// Tout vit dans la ville : aucun écran séparé /starnet ou /openclaw.
import { mountStarNet } from './starnet.js'
import { openProduction, liveDeliveryButton } from './outputs.js'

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
  text = text.replace(/^```(?:json)?\s*([\s\S]*?)```$/i, '$1').trim()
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
  text = text.replace(/<(?:think|thinking|reasoning)>[\s\S]*?<\/(?:think|thinking|reasoning)>/gi, '').trim()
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
const short11 = t => t ? new Date(t + 11 * 3600 * 1000).toISOString().slice(11, 16) : ''
const when11 = t => t ? new Date(t + 11 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC+11' : '—'
const stateLabels = { ready: 'disponible', working: 'en cours', done: 'a livré', blocked: 'bloqué' }

async function api(path, body) {
  const options = body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }
  const r = await fetch('/api/ville' + path, options)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(Error(data.error || ('HTTP ' + r.status)), { status: r.status })
  return data
}

let dialog, mounted = false
let state = { tab: 'personnages', char: null, channel: null, org: null, chars: [], canaux: [], taches: [], approbations: [], routines: [], executions: [], livrables: [], modeles: null, edict: null, messages: [], memory: [], livraisons: null, busy: false, error: '', notice: '' }
let refreshTimer = null
let renderedKey = null
const NEAR_BOTTOM_PX = 40

const currentThreadKey = () => state.tab === 'thread' ? (state.char ? 'person:' + state.char : state.channel ? 'canal:' + state.channel : null) : null
const viewScrollKey = () => state.tab === 'thread' ? currentThreadKey() : state.tab === 'ordonner' ? 'ordonner' : null
const threadAtBottom = el => !!el && el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX
const draftInCompose = () => {
  const ta = dialog?.querySelector('#compose textarea')
  return !!ta && (document.activeElement === ta || ta.value !== '')
}
function captureDraft() {
  const ta = dialog?.querySelector('#compose textarea, #composeOrdonner textarea')
  if (!ta) return null
  return { view: renderedKey, form: ta.form?.id, value: ta.value, start: ta.selectionStart, end: ta.selectionEnd, focused: document.activeElement === ta }
}
function restoreDraft(draft) {
  if (!draft || draft.view !== viewScrollKey()) return
  const ta = dialog?.querySelector('#' + draft.form + ' textarea')
  if (!ta) return
  ta.value = draft.value
  if (draft.focused) {
    ta.focus({ preventScroll: true })
    try { ta.setSelectionRange(draft.start, draft.end) } catch {}
  }
}

function ensureDialog() {
  if (mounted) return
  mounted = true
  dialog = document.createElement('dialog')
  dialog.id = 'parler'
  dialog.setAttribute('aria-label', 'Personnages et conversations')
  document.body.append(dialog)
  dialog.addEventListener('close', () => { clearInterval(refreshTimer); refreshTimer = null; state.char = null; state.channel = null; renderedKey = null })
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close() })
}

export function openVille({ personnage = null, channel = null, tab = null } = {}) {
  if (tab === 'production') { openProduction(); return }
  ensureDialog()
  state.char = personnage
  state.channel = channel
  state.tab = tab || (personnage || channel ? 'thread' : (state.tab === 'thread' ? 'personnages' : state.tab))
  if (!dialog.open) dialog.showModal()
  render()
  load()
  if (!refreshTimer) refreshTimer = setInterval(() => {
    if (!dialog.open || state.busy) return
    if (state.tab === 'ordonner') refreshEdict()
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
    const [list, canaux] = await Promise.all([api('/personnages'), api('/canaux')])
    state.chars = list.personnages
    state.canaux = canaux.canaux
    if (state.tab === 'taches') {
      const t = await api('/taches')
      state.taches = t.taches; state.approbations = t.approbations; state.routines = t.routines || []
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

async function refreshThread({ forceBottom = false } = {}) {
  try {
    if (state.char) {
      const d = await api('/personnages?id=' + encodeURIComponent(state.char))
      // Un envoi en cours garde son message optimiste et « écrit… » jusqu'à la réponse.
      if (state.busy) return
      state.current = d.personnage; state.bureau = d.bureau
      state.messages = d.messages; state.memory = d.memoire; state.execs = d.executions; state.livrables = d.livrables
      state.routines = d.routines || []
      state.livraisons = d.livraisons || { count: 0, items: [] }
    } else if (state.channel) {
      const d = await api('/messages?channel=' + encodeURIComponent(state.channel))
      if (state.busy) return
      state.messages = d.messages
    }
  } catch (e) { if (state.busy) return; state.error = e.message }
  // Rafraîchit le fil sans reconstruire le champ de saisie : brouillon, curseur et défilement restent intacts.
  updateThreadDom({ forceBottom })
}

function updateThreadDom({ forceBottom = false } = {}) {
  const key = currentThreadKey()
  const ready = dialog?.open && state.tab === 'thread' && key && renderedKey === key && (!state.char || state.current?.id === state.char)
  const thread = dialog?.querySelector('#thread')
  const log = dialog?.querySelector('#threadLog')
  if (!ready || !thread || !log) { render({ scroll: forceBottom ? 'bottom' : 'auto' }); return }
  const active = document.activeElement
  const editingPanel = !!(active && thread.contains(active) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))
  const wasAtBottom = threadAtBottom(thread)
  const prevTop = thread.scrollTop
  const userWriting = draftInCompose()
  if (!editingPanel) {
    const group = !state.char
    const ch = state.current
    log.innerHTML = threadLogHtml(group, ch)
    const extras = thread.querySelector('#threadExtras')
    if (extras && !extras.querySelector('details[open]')) { extras.innerHTML = agentExtrasHtml(group, ch); bind() }
  }
  const alerts = dialog.querySelector('#threadAlerts')
  if (alerts) alerts.innerHTML = alertsHtml()
  if (forceBottom || (!editingPanel && wasAtBottom && !userWriting)) thread.scrollTop = thread.scrollHeight
  else thread.scrollTop = prevTop
}

function messagesHtml(list, group = false, whoName = '') {
  list = list.filter(m => m.kind !== 'cycle')
  if (!list.length) return '<p class="muted chatEmpty">Aucun échange pour le moment. Écrivez votre premier message.</p>'
  return list.map(m => {
    const stamp = `<time datetime="${esc(m.at ? new Date(m.at).toISOString() : '')}" title="${esc(when11(m.at))}">${esc(short11(m.at))} UTC+11</time>`
    if (m.sender === 'systeme') return `<div class="msg err"><div class="msgHead"><b>Système</b>${stamp}</div><div class="msgBody">${esc(smoothText(m.body))}</div></div>`
    const agentName = group ? ((state.chars.find(c => c.id === m.sender)?.name) || m.sender) : (whoName || state.current?.name || m.sender)
    const who = m.role === 'user' ? 'Vous' : esc(agentName)
    const cls = m.role === 'user' ? 'msg mine' : 'msg'
    const role = (!group && m.role !== 'user' && state.current?.role) ? `<span class="msgRole">${esc(state.current.role)}</span>` : ''
    const badge = m.kind === 'mission' ? '<span class="tag">mission</span>' : m.kind === 'groupe' ? '<span class="tag">groupe</span>' : m.kind === 'memoire' ? '<span class="tag">mémoire</span>' : m.kind === 'delegation' ? '<span class="tag">sous-agent</span>' : m.kind === 'sous-agent' ? '<span class="tag">sous-agent</span>' : m.kind === 'tache' ? '<span class="tag">réveil</span>' : m.kind === 'routine' ? '<span class="tag">routine</span>' : m.kind === 'ordre' ? '<span class="tag">ordre</span>' : m.kind === 'rapport' ? '<span class="tag">rapport</span>' : m.kind === 'cycle' ? '<span class="tag">cycle autonome</span>' : ''
    const reasoning = m.meta?.reasoning ? `<details class="reasoning"><summary>raisonnement</summary><div class="reasoningBody">${esc(smoothText(m.meta.reasoning))}</div></details>` : ''
    const toolList = Array.isArray(m.meta?.tools) ? m.meta.tools : []
    const tools = toolList.length ? `<div class="toolTrace" role="list" aria-label="Outils appelés">${toolList.map(t => {
      const nom = t.outil || t.connector || 'outil'
      const args = t.args && typeof t.args === 'object' ? Object.entries(t.args).map(([k, v]) => `${k}=${String(v).slice(0, 100)}`).join(' ').slice(0, 220) : ''
      const res = String(t.resume || t.summary || '').slice(0, 360)
      return `<div class="toolStep ${t.ok ? 'ok' : 'ko'}" role="listitem"><b>${t.ok ? '✓' : (t.refused ? '⊘' : '✗')} ${esc(nom)}</b>${t.ms != null ? `<small>${esc(String(t.ms))} ms</small>` : ''}${args ? `<code>${esc(args)}</code>` : ''}${res ? `<span>${esc(res)}</span>` : ''}${t.refused ? '<span>refusé</span>' : (t.ok ? '' : '<span>échec</span>')}</div>`
    }).join('')}</div>` : ''
    const eng = m.meta?.engine
    const engineBits = []
    if (eng) {
      if (eng.file) engineBits.push(`file ${eng.file.cle} · rang ${eng.file.rang} · attente ${eng.file.attente_ms ?? 0} ms`)
      const cp = eng.compaction
      if (cp?.declenchee) engineBits.push(`compaction auto${cp.session ? ' session' : ''}${cp.en_vol ? ' + contexte' : ''}${cp.session && cp.avant != null ? ` (${cp.avant}→${cp.apres})` : cp.avant_vol != null ? ` (${cp.avant_vol}→${cp.apres_vol})` : ''}`)
      if (eng.essais > 1) engineBits.push(`réessai ${eng.essais - 1}${(eng.retries || []).length ? ' (' + eng.retries.map(r => r.status || 'réseau').join(', ') + ')' : ''}`)
      if (eng.bascule) engineBits.push(`bascule ${eng.bascule.de || '—'} → ${eng.bascule.vers || '—'}${eng.bascule.raison ? ' · ' + eng.bascule.raison : ''}`)
      if (eng.hooks && (eng.hooks.apres_outil || eng.hooks.apres_reponse)) engineBits.push(`hooks ${eng.hooks.apres_outil || 0} après outil · ${eng.hooks.apres_reponse || 0} après réponse`)
    }
    const engineLine = engineBits.length ? `<small class="engineTrace">${engineBits.map(esc).join(' · ')}</small>` : ''
    const memoireLue = Array.isArray(m.meta?.memoire_lue) ? m.meta.memoire_lue : []
    const memoireCitee = Array.isArray(m.meta?.memoire_citee) ? m.meta.memoire_citee : []
    const memoireLine = memoireLue.length ? `<small class="memTrace">mémoire relue : ${memoireLue.map(esc).join(', ')} · citée : ${memoireCitee.length ? memoireCitee.map(esc).join(', ') : 'aucune'}</small>` : ''
    const rt = m.meta?.routine
    const routineLine = m.kind === 'routine' && rt && (rt.id || rt.ms != null)
      ? `<small class="routineMeta">${[rt.id ? 'routine n°' + rt.id : null, rt.titre || null, rt.declencheur || null, rt.fin ? 'fin ' + when11(rt.fin) : null, rt.ms != null ? rt.ms + ' ms' : null, rt.cout != null ? rt.cout + ' ₳' : null, rt.prochaine_at ? 'prochain ' + when11(rt.prochaine_at) : null].filter(Boolean).map(esc).join(' · ')}</small>`
      : ''
    return `<div class="${cls}"><div class="msgHead"><b>${who}</b>${role}${stamp}${badge}</div><div class="msgBody">${esc(smoothText(m.body))}</div>${engineLine}${memoireLine}${routineLine}${reasoning}${tools}</div>`
  }).join('')
}

const alertsHtml = () => `${state.error ? `<p class="errline" role="alert">${esc(state.error)}</p>` : ''}${state.notice ? `<p class="okline" role="status">${esc(state.notice)}</p>` : ''}`

function threadLogHtml(group, ch) {
  const typing = state.busy ? `<div class="msg typing" role="status" aria-live="polite"><span class="typingDot" aria-hidden="true">●</span>${esc(group ? 'Un agent écrit…' : `${ch?.name || 'L’agent'} écrit…`)}</div>` : ''
  return messagesHtml(state.messages, group) + typing
}

function agentExtrasHtml(group, ch) {
  if (group || !ch) return ''
  const connectors = ch.connectors || []
  const delegateTargets = (ch.permissions || []).includes('delegate') ? state.chars.filter(c => c.id !== ch.id && (c.connectors || []).length) : []
  const liv = state.livraisons || { count: 0, items: [] }
  return `<details class="tools chatMore"><summary>Outils et mémoire de ${esc(ch.name)}</summary><div class="chatMoreBody">
      <details class="tools"><summary>Mémoire longue · ${state.memory.length} repère(s)</summary>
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
      <details class="tools"><summary>Routines planifiées · ${(state.routines || []).length}</summary>
        <ul class="mem">${(state.routines || []).map(r => `<li data-routine="${r.id}"><small>n°${r.id} · ${esc(r.statut)} · ${esc(r.planif || '')} · prochain ${esc(when11(r.prochain_at))} · ${r.nb_executions || 0} réveil(s)${r.dernier_at ? ' · dernier ' + esc(when11(r.dernier_at)) : ''}</small><b>${esc(r.titre)}</b>
          <div class="row"><button type="button" class="mini" data-routine-act="${r.statut === 'active' ? 'pause' : 'reprendre'}" data-routine-id="${r.id}">${r.statut === 'active' ? 'Mettre en pause' : 'Reprendre'}</button><button type="button" class="mini" data-routine-act="supprimer" data-routine-id="${r.id}">Supprimer</button><button type="button" class="mini" data-routine-act="lancer" data-routine-id="${r.id}">Lancer maintenant</button></div></li>`).join('') || '<li>Aucune routine. Demandez dans le chat : « Tous les matins à 8 h, résume-moi les dernières actualités ».</li>'}</ul>
        <small>Créez aussi une routine en toutes lettres dans le chat : « Toutes les 5 minutes, vérifie l’état du projet » ou « Heartbeat toutes les 5 minutes : regarde s’il y a quelque chose à faire ».</small>
      </details>
      ${(ch.permissions || []).includes('schedule') ? `<details class="tools"><summary>Planifier une tâche (approbation requise)</summary>
        <form data-form="schedule" class="rowform">
          <input name="title" maxlength="200" placeholder="Ex. Relire les notices" aria-label="Titre de la tâche">
          <input name="every" type="number" min="5" max="1440" value="60" aria-label="Toutes les minutes">
          <button type="submit">Planifier</button>
        </form></details>` : ''}
      <details class="tools"><summary>Dernières exécutions · ${(state.execs || []).length}</summary>
        <ul class="mem">${(state.execs || []).slice(0, 8).map(e => `<li><small>${esc(when(e.at))} · ${esc(e.kind)} · ${esc(e.tool || '')} · ${e.ok ? 'ok' : 'échec'} · ${esc(e.ms ?? '—')} ms</small> ${esc(String(e.output || '').slice(0, 160))}</li>`).join('') || '<li>Aucune exécution.</li>'}</ul>
        <p><small>Droits : ${esc((ch.permissions || []).join(', '))} · Outils : ${esc((ch.tools || []).join(', '))} · Modèle : ${esc(ch.model || 'auto')}</small></p>
      </details>
      <details class="tools"><summary>Livraisons ATLAS · ${liv.count}</summary>${liv.items.slice(0, 12).map(liveDeliveryButton).join('') || '<p class="muted">Aucune livraison ATLAS pour cet agent.</p>'}<button type="button" class="mini" data-fiche="agent:${esc(ch.id)}">Voir la fiche de l’agent</button></details>
    </div></details>`
}

function threadView() {
  const group = !state.char
  const ch = state.current
  if (!group && !ch) return '<p>Chargement du personnage…</p>'
  const canalLabel = state.canaux.find(c => c.id === state.channel)?.label || state.channel
  const canal = state.canaux.find(c => c.id === state.channel)
  const members = group && canal ? state.chars.filter(c => canal.members.includes(c.id)) : []
  const extras = agentExtrasHtml(group, ch)
  return `
  <header class="threadTop">
    <button type="button" data-act="back" class="ghost back" aria-label="Retour aux agents">←</button>
    <div class="threadWho"><b>${group ? esc(canalLabel) : esc(ch.name)}</b><small>${group ? 'Canal de groupe · mentionnez @Nom' : esc([ch.role, ch.bureau, stateLabels[ch.status] || ch.status].filter(Boolean).join(' · '))}</small></div>
  </header>
  <div id="thread" class="thread" role="log" aria-live="polite"><div id="threadLog" class="threadLog">${threadLogHtml(group, ch)}</div>${extras ? `<div id="threadExtras">${extras}</div>` : ''}</div>
  <div id="threadAlerts">${alertsHtml()}</div>
  ${group ? `<div class="mentions">${members.map(m => `<button type="button" class="chip" data-mention="${esc(m.name)}">@${esc(m.name)}</button>`).join('')}</div>` : ''}
  <form id="compose" class="compose">
    <textarea name="text" rows="2" maxlength="1500" placeholder="${group ? 'Message au canal (mentionnez @Nom)…' : 'Écrire à ' + esc(ch?.name || '') + '…'}" aria-label="Message" ${state.busy ? 'disabled' : ''}></textarea>
    <button type="submit" class="primary" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Envoi…' : 'Envoyer'}</button>
  </form>`
}

const etatLabels = { recue: 'reçu', planifiee: 'planifié', en_revue: 'en revue', rejetee: 'rejeté', decoupee: 'découpé', distribuee: 'distribué', attribuee: 'attribué', en_cours: 'en cours', bloquee: 'bloqué', terminee: 'terminé' }
const actionLabels = { reception: 'réception', lecture: 'lecture de l’ordre', decoupage: 'découpage', attribution: 'attribution du lot', planification: 'planification', plan: 'plan', approbation: 'approbation', rejet: 'rejet', retour: 'retour au planificateur', distribution: 'distribution', execution: 'exécution', rapport: 'rapport final', restitution: 'restitution', refus: 'refus', erreur: 'erreur', livraison: 'livraison', creer_agent: 'création agent', creer_sous_agent: 'création sous-agent', creer_robot: 'création robot' }
async function refreshEdict() {
  try {
    const [e, m] = await Promise.all([api('/edict'), api('/messages?channel=person:taizi')])
    state.edict = e; state.messages = m.messages; state.error = ''
  } catch (e) { state.error = e.message }
  if (state.tab !== 'ordonner') return
  const active = document.activeElement
  const activeField = !!(active && dialog?.contains(active) && ['TEXTAREA', 'INPUT'].includes(active.tagName))
  const draft = dialog?.querySelector('#composeOrdonner textarea')?.value || ''
  // Ne redessine jamais l'onglet pendant la rédaction : le cahier collé reste intact.
  if (!activeField && !draft) render()
}
function ordonnerView() {
  const e = state.edict
  const roleName = id => e?.roles?.find(r => r.id === (id === 'main' ? 'taizi' : id))?.nom || (id === 'main' ? 'Main' : id)
  const head = `<header class="threadTop"><div><b>♛ Taizi · point d'entrée de la ville</b><small>Une conversation simple reçoit une réponse. Un ordre crée une tâche réelle : zhongshu planifie, menxia contrôle, shangshu distribue aux ministères, puis rapport final.</small></div></header>`
  const thread = `<div id="thread" class="thread ordThread" role="log" aria-live="polite">${messagesHtml(state.messages, false, 'Taizi')}</div>`
  const form = `<form id="composeOrdonner" class="compose ordCompose"><textarea name="text" rows="4" maxlength="20000" placeholder="Donner un ordre à Taizi ou coller le cahier des charges complet (20000 caractères maximum)…" aria-label="Ordre à Taizi" ${state.busy ? 'disabled' : ''}></textarea><button type="submit" class="primary" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Envoi…' : 'Ordonner'}</button></form>`
  const alerts = `${state.error ? `<p class="errline" role="alert">${esc(state.error)}</p>` : ''}${state.notice ? `<p class="okline" role="status">${esc(state.notice)}</p>` : ''}`
  if (!e) return head + thread + alerts + form + '<p class="muted">Chargement des tâches et de la ville autonome…</p>'
  const c = e.compteurs
  const cadres = `<section class="edictRules"><h3>Ville autonome · cadres affichés</h3>
    <p class="muted">${c.agents} / ${c.plafondAgents} agents · ${c.robots} / ${c.plafondRobots} robots · coût : agent ${c.coutAgent} ₳, sous-agent ${c.coutSousAgent} ₳, robot ${c.coutRobot} ₳. Chaque création est enregistrée par libu_hr et débitée du budget du bureau.</p>
    <div class="cards">${e.budgets.map(b => `<div class="card"><b>${esc(b.label)}</b><small>${b.depense} / ${b.budget} ₳ dépensés · reste ${b.restant} ₳</small></div>`).join('')}</div>
    <details class="tools"><summary>Les ${e.roles.length} rôles du pack Edict et leurs directives</summary><ul class="mem">${e.roles.map(r => `<li><small>${esc(r.id)} · ${esc(r.office)} · peut parler à : ${esc((r.peutParlerA || []).join(', ') || '—')}</small><b>${esc(r.nom)}</b> · ${esc(r.titre)}<br>${esc(r.directive)}</li>`).join('')}</ul></details></section>`
  const stepAt = (t, actions) => { const x = (t.trace || []).find(y => actions.includes(y.action)); return x ? x.at : null }
  const taches = e.taches.length ? e.taches.map(t => `<article class="edictTask">
      <div class="taskHead"><b>#${t.id} · ${esc(t.titre)}</b><span class="tag">${esc(etatLabels[t.etat] || t.etat)}</span></div>
      <small>créée ${esc(when(t.cree))} · mise à jour ${esc(when(t.maj))} · étape : ${esc(t.etape || t.etat)}${t.etape_detail ? ' — ' + esc(String(t.etape_detail).slice(0, 180)) : ''}</small>
      ${t.cahier || /^(decoupee|attribuee|distribuee|en_cours|terminee)$/.test(t.etat) ? `<div class="row" aria-label="Étapes de l’ordre"><span class="tag">Reçu · ${esc(when(t.cree))}</span><span class="tag">Découpé · ${esc(when(stepAt(t, ['decoupage', 'plan'])))}</span><span class="tag">Attribué · ${esc(when(stepAt(t, ['distribution', 'attribution'])))}</span></div>` : ''}
      <small>${t.plan.length} sous-tâche(s)${t.revue ? ' · revue : ' + (t.revue === 'approuve' ? 'approuvé' : 'rejeté') : ''}${t.revue_motif ? ' — ' + esc(t.revue_motif) : ''}</small>
      ${Array.isArray(t.plan) && t.plan.length ? `<ul class="mem">${t.plan.map(p => `<li><b>${esc(roleName(p.role))}</b> · ${esc(p.titre || '—')}${p.bureau ? ' · bureau ' + esc(p.bureau) : ''}${p.etat ? ' · ' + esc(p.etat === 'attribue' ? 'attribué' : p.etat) : ''}${Array.isArray(p.points) && p.points.length ? ` — ${p.points.length} point(s) du cahier` : ''}</li>`).join('')}</ul>` : ''}
      ${t.ordre && String(t.ordre).length > 200 ? `<details class="tools"><summary>Lire l’ordre entier · ${esc(String(t.ordre).length)} caractères</summary><pre style="white-space:pre-wrap;font:12px/1.45 ui-monospace,monospace">${esc(t.ordre)}</pre></details>` : ''}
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
    const routines = state.routines.length ? state.routines.map(r => `<article data-routine="${r.id}"><b>Routine n°${r.id} · ${esc(r.titre)}</b> · ${esc(state.chars.find(c => c.id === r.agent)?.name || r.agent)}<small>${esc(r.statut)} · ${esc(r.planif || '')} · prochain réveil ${esc(when11(r.prochain_at))} · ${r.nb_executions || 0} réveil(s) · ${r.cout_total || 0} ₳${r.dernier_at ? ' · dernier ' + esc(when11(r.dernier_at)) : ''}</small>${r.dernier_texte ? `<p>${esc(String(r.dernier_texte).slice(0, 200))}</p>` : ''}<div class="row"><button type="button" class="mini" data-routine-act="${r.statut === 'active' ? 'pause' : 'reprendre'}" data-routine-id="${r.id}">${r.statut === 'active' ? 'Mettre en pause' : 'Reprendre'}</button><button type="button" class="mini" data-routine-act="lancer" data-routine-id="${r.id}">Lancer maintenant</button><button type="button" class="mini" data-routine-act="supprimer" data-routine-id="${r.id}">Supprimer</button></div></article>`).join('') : '<p class="muted">Aucune routine. Écrivez à un agent : « Tous les matins à 8 h, résume-moi les dernières actus ».</p>'
    return `<div class="bar"><button type="button" class="primary" data-act="wake">Réveiller les tâches dues maintenant</button></div>${appr}${tasks || '<p class="muted">Aucune tâche planifiée. Ouvrez un chef de bureau pour en planifier une.</p>'}<h3>Routines planifiées · ${state.routines.length}</h3><p class="muted">Chaque réveil lance la vraie boucle d’outils de l’agent et laisse sa trace datée dans son fil.</p>${routines}`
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
  return ''
}

function render({ scroll = 'auto' } = {}) {
  if (!dialog) return
  const key = viewScrollKey()
  const oldThread = dialog.querySelector('#thread')
  const sameView = !!key && renderedKey === key && !!oldThread && (state.tab !== 'thread' || !state.char || state.current?.id === state.char)
  const prevTop = oldThread ? oldThread.scrollTop : 0
  const wasAtBottom = sameView && threadAtBottom(oldThread)
  const userWriting = sameView && draftInCompose()
  const draft = captureDraft()
  const tabs = [['ordonner', 'Ordonner'], ['personnages', 'Personnages'], ['canaux', 'Canaux'], ['taches', 'Tâches'], ['journal', 'Journal'], ['modeles', 'Modèles'], ['starnet', 'StarNet']]
  const inThread = state.tab === 'thread'
  dialog.innerHTML = `<div class="villeWrap ${inThread ? 'inThread' : ''}">
    <div class="villeHead"><strong>Idle City · OpenClaw</strong><button type="button" class="mini" data-act="close" aria-label="Fermer">Fermer ×</button></div>
    ${inThread ? '' : `<nav class="vtabs" aria-label="Sections">${tabs.map(([id, label]) => `<button type="button" data-tab="${id}" aria-pressed="${state.tab === id}">${label}</button>`).join('')}</nav>`}
    <main class="vbody">${state.tab === 'ordonner' ? ordonnerView() : inThread ? threadView() : listView()}</main>
    ${!inThread && state.error ? `<p class="errline" role="alert">${esc(state.error)}</p>` : ''}
  </div>`
  renderedKey = viewScrollKey()
  bind()
  if (state.tab === 'starnet') mountStarNet(dialog.querySelector('#starnetMount'))
  restoreDraft(draft)
  const thread = dialog.querySelector('#thread')
  if (thread) {
    // Défile vers le bas seulement après un envoi, à l'ouverture, ou si l'utilisateur y était déjà et n'écrit pas.
    if (scroll === 'bottom' || !sameView || (wasAtBottom && !userWriting)) thread.scrollTop = thread.scrollHeight
    else thread.scrollTop = prevTop
  }
}

function bind() {
  dialog.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
    if (b.dataset.act === 'close') dialog.close()
    if (b.dataset.act === 'back') { state.tab = 'personnages'; state.char = null; state.channel = null; state.notice = ''; load() }
    if (b.dataset.act === 'wake') wake()
  })
  dialog.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; state.char = null; state.channel = null; state.error = ''; render(); load() })
  dialog.querySelectorAll('[data-char]').forEach(b => b.onclick = () => openVille({ personnage: b.dataset.char }))
  dialog.querySelectorAll('[data-channel]').forEach(b => b.onclick = () => openVille({ channel: b.dataset.channel }))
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
  dialog.querySelectorAll('[data-routine-act]').forEach(b => b.onclick = async () => {
    if (state.busy) return
    state.busy = true; state.error = ''; state.notice = ''
    try {
      const action = b.dataset.routineAct
      const r = await api('/openclaw/routines', { action: action === 'lancer' ? 'lancer' : action, id: +b.dataset.routineId })
      state.notice = action === 'pause' ? `Routine n°${r.routine_id || b.dataset.routineId} mise en pause.` : action === 'reprendre' ? `Routine n°${r.routine?.id || b.dataset.routineId} reprise.` : action === 'supprimer' ? `Routine n°${b.dataset.routineId} supprimée.` : r.ok ? `Routine n°${r.routine_id} lancée : ${String(r.texte || '').slice(0, 160)}` : `Routine n°${r.routine_id} en échec : ${r.erreur || 'erreur'}`
    } catch (e) { state.error = e.message } finally {
      state.busy = false
      if (state.tab === 'thread') refreshThread({ forceBottom: true })
      else load()
    }
  })
  const compose = dialog.querySelector('#compose')
  if (compose) compose.onsubmit = async e => {
    e.preventDefault()
    const text = compose.elements.text.value.trim()
    if (!text || state.busy) return
    compose.elements.text.value = ''
    state.busy = true; state.error = ''; state.notice = ''
    state.messages = [...state.messages, { id: 'local-' + Date.now(), channel: state.char ? 'person:' + state.char : state.channel, role: 'user', sender: 'proprietaire', body: text, kind: 'chat', model: null, at: Date.now(), meta: null }]
    render({ scroll: 'bottom' })
    try {
      const r = await api('/chat', state.char ? { channel: 'person:' + state.char, text } : { channel: state.channel, text })
      state.messages = r.messages || state.messages
      const last = state.messages.at(-1)
      if (!last || last.role !== 'assistant') throw Error('Aucune réponse reçue dans le fil. Vérifiez le journal ou réessayez.')
      state.notice = last.kind === 'erreur' ? '' : ''
    } catch (err) {
      state.error = err.message
      try { const d = state.char ? await api('/personnages?id=' + encodeURIComponent(state.char)) : await api('/messages?channel=' + encodeURIComponent(state.channel)); state.messages = d.messages || state.messages } catch {}
    } finally { state.busy = false; render({ scroll: 'bottom' }); refreshThread({ forceBottom: true }) }
  }
  const ord = dialog.querySelector('#composeOrdonner')
  if (ord) ord.onsubmit = async e => {
    e.preventDefault()
    const text = ord.elements.text.value.trim()
    if (!text || state.busy) return
    ord.elements.text.value = ''
    state.busy = true; state.error = ''; state.notice = 'Taizi lit votre message…'
    render({ scroll: 'bottom' })
    try {
      const r = await api('/edict/ordre', { text })
      state.messages = r.messages || state.messages
      if (r.tache) state.notice = r.deja ? `Cahier déjà enregistré sous la tâche n°${r.tache} (${etatLabels[r.etat] || r.etat || '—'}).` : (r.cahier ? `Cahier reçu en entier et enregistré sous la tâche n°${r.tache} : Taizi le découpe et le distribue aux ministères.` : `Tâche n°${r.tache} enregistrée. Le travail continue derrière et l’avancement se met à jour.`)
    } catch (err) {
      state.error = err.message
      try { const d = await api('/messages?channel=person:taizi'); state.messages = d.messages || state.messages } catch {}
    } finally {
      state.busy = false
      try { state.edict = await api('/edict') } catch {}
      render({ scroll: 'bottom' })
      if (state.edict?.taches?.some(t => !['terminee', 'rejetee', 'bloquee', 'attribuee'].includes(t.etat))) setTimeout(() => { if (state.tab === 'ordonner' && dialog.open) refreshEdict() }, 3000)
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
    } catch (err) { state.error = err.message } finally { state.busy = false; render({ scroll: 'bottom' }) }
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
    } catch (err) { state.error = err.message } finally { state.busy = false; render({ scroll: 'bottom' }); refreshThread({ forceBottom: true }) }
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
  state.routines = d.routines || []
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
  if (pr) { e.preventDefault(); openProduction() }
})
