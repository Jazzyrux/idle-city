// Idle City · Ordinateur d'un agent : session de travail en direct (messages, outils,
// livraisons, tâches, échanges entre collègues) et navigateur cloud réel de l'agent.
// Aucune donnée inventée : tout est relu par /api/ville/agent ; un champ absent s'affiche « — ».
import { DASH, dash, valueDash, whenDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const STATUS = { ready: 'disponible', working: 'en cours', done: 'a livré', blocked: 'bloqué', ok: 'vérifié', review: 'en revue', error: 'échec', idle: 'disponible' }
const KINDS = { note: 'note', chat: 'message', mission: 'mission', cycle: 'cycle autonome', ordre: 'ordre', delegation: 'délégation', 'sous-agent': 'sous-agent', tache: 'réveil', groupe: 'groupe', erreur: 'erreur', memoire: 'mémoire', escalade: 'escalade' }
const TASK_KINDS = { mission: 'Mission', tache: 'Tâche', edict: 'Tâche', planifiee: 'Planifiée' }
const when = t => { const d = t == null ? null : new Date(t); return d && Number.isFinite(d.getTime()) ? d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : DASH }
const timeOnly = t => { const d = t == null ? null : new Date(t); return d && Number.isFinite(d.getTime()) ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : DASH }
const zoneTitle = z => z && typeof z === 'object' ? (z.title || z.label || z.key || DASH) : dash(z)

const state = {
  dlg: null, body: null, main: null, nav: null, full: null,
  id: null, data: null, error: '', loading: false, seq: 0,
  poll: null, clock: null, selectedNav: null, navFull: false, pending: false,
}

function ensureComputer() {
  if (state.dlg) return
  const dlg = document.createElement('dialog')
  dlg.id = 'computer'
  dlg.setAttribute('aria-label', 'Ordinateur de l’agent')
  dlg.innerHTML = '<div id="computerBody"><header class="cmpHead" id="computerHead"></header><p id="computerError" class="cmpError" role="status"></p><div class="cmpGrid"><main class="cmpMain" id="computerMain"></main><aside class="cmpSide" id="computerSide"></aside></div><div id="computerNavFull" class="cmpFull" hidden></div></div>'
  document.body.append(dlg)
  state.dlg = dlg
  state.body = dlg.querySelector('#computerBody')
  state.main = dlg.querySelector('#computerMain')
  state.nav = dlg.querySelector('#computerSide')
  state.full = dlg.querySelector('#computerNavFull')
  dlg.addEventListener('cancel', e => { if (state.navFull) { e.preventDefault(); state.navFull = false; renderNav() } })
  dlg.addEventListener('close', () => {
    clearInterval(state.poll); clearInterval(state.clock)
    state.poll = null; state.clock = null; state.id = null; state.data = null; state.error = ''
    state.selectedNav = null; state.navFull = false; state.pending = false; state.seq++
  })
  dlg.addEventListener('click', e => {
    if (e.target === dlg) { dlg.close(); return }
    if (e.target.closest('[data-cmp-close]')) { dlg.close(); return }
    if (e.target.closest('[data-nav-full]')) { if (currentNavView()?.capture) { state.navFull = true; renderNav() } return }
    if (e.target.closest('[data-nav-full-close]')) { state.navFull = false; renderNav(); return }
    const visit = e.target.closest('[data-nav-visit]')
    if (visit) { chooseNavigation(Number(visit.dataset.navVisit)); return }
    const tab = e.target.closest('[data-cmp-tab]')
    if (tab) { activateTab(tab.dataset.cmpTab); return }
  })
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-computer]')
    if (open) { e.preventDefault(); openAgentComputer(open.dataset.computer) }
  })
  window.addEventListener('visit-office', () => { if (state.dlg?.open) state.dlg.close() })
  window.addEventListener('focus-agent', () => { if (state.dlg?.open) state.dlg.close() })
}

function currentNavView() {
  const nav = state.data?.navigation || {}
  return state.selectedNav || nav.dernier || null
}

function activateTab(name) {
  for (const b of state.body.querySelectorAll('[data-cmp-tab]')) b.setAttribute('aria-pressed', b.dataset.cmpTab === name)
  for (const el of state.body.querySelectorAll('[data-cmp-pane]')) el.hidden = el.dataset.cmpPane !== name
}

function buildShell(id) {
  const agentName = state.data?.agent?.name || id
  state.main.innerHTML = `
    <section class="cmpSection">
      <h3>Liens de l’agent</h3>
      <div class="cmpLinks" id="computerLinks"></div>
    </section>
    <section class="cmpSection">
      <div class="cmpTabs" role="tablist" aria-label="Vue de la session">
        <button type="button" role="tab" data-cmp-tab="session" aria-pressed="true">Session</button>
        <button type="button" role="tab" data-cmp-tab="taches" aria-pressed="false">Tâches</button>
        <button type="button" role="tab" data-cmp-tab="navigateur" aria-pressed="false">Navigateur</button>
      </div>
      <div data-cmp-pane="session">
        <h3>Session de travail · en direct</h3>
        <div id="computerThread" class="cmpThread" role="log" aria-label="Session de ${esc(agentName)}"></div>
      </div>
      <div data-cmp-pane="taches" hidden>
        <h3>Tâches en cours</h3>
        <div id="computerTasks" class="cmpTasks"></div>
      </div>
      <div data-cmp-pane="navigateur" hidden class="cmpNavPaneOnly">
        <h3>Navigateur cloud</h3>
        <div id="computerNavInline" class="cmpNavInline"></div>
      </div>
    </section>
    <section class="cmpSection cmpComposeWrap">
      <h3>Écrire à ${esc(agentName)}</h3>
      <form id="computerCompose" class="cmpCompose">
        <textarea id="computerInput" aria-label="Message à ${esc(agentName)}" maxlength="1500" rows="2" placeholder="Écrire à ${esc(agentName)}…"></textarea>
        <div class="cmpComposeRow">
          <button type="button" value="note" data-cmp-send="note">Déposer une note</button>
          <button type="button" value="ask" data-cmp-send="ask">Demander à l’agent</button>
        </div>
        <small>Une note est enregistrée dans sa session sans modèle. « Demander » transmet la question au modèle configuré ; un échec réel est affiché tel quel.</small>
        <output id="computerFeedback" role="status"></output>
      </form>
    </section>`
  state.main.querySelector('#computerCompose').addEventListener('submit', e => { e.preventDefault(); sendMessage('note') })
  state.main.querySelectorAll('[data-cmp-send]').forEach(b => { b.onclick = () => sendMessage(b.dataset.cmpSend) })
  state.nav.innerHTML = '<h3>Navigateur de l’agent</h3><div id="computerNavBody"></div>'
}

function renderHead() {
  const s = state.data
  const head = state.body.querySelector('#computerHead')
  if (!s) {
    head.innerHTML = `<button type="button" class="cmpBack" data-cmp-close>← Fermer</button><div class="cmpWho"><b>Ordinateur de l’agent</b><small>Lecture de la session réelle…</small></div><time id="computerClock" class="cmpClock">${esc(new Date().toLocaleTimeString('fr-FR'))}</time>`
    return
  }
  const a = s.agent || {}
  const b = s.bureau
  const status = STATUS[a.status] || dash(a.status)
  const place = [b?.label || a.office, [a.building, a.room].filter(Boolean).join(' · ')].filter(Boolean).join(' — ')
  head.innerHTML = `
    <button type="button" class="cmpBack" data-cmp-close>← Fermer</button>
    <div class="cmpWho"><span class="cmpGlyph" aria-hidden="true">${esc(a.glyph || '●')}</span><div><b>${esc(a.name || a.id)}</b><small>${esc(dash(a.role))} · ${esc(place || DASH)}</small></div></div>
    <span class="cmpStatus st-${esc(a.status || '')}">${esc(status)}</span>
    <time id="computerClock" class="cmpClock" aria-label="Heure réelle">${esc(new Date().toLocaleTimeString('fr-FR'))}</time>`
}

function renderError() {
  const el = state.body.querySelector('#computerError')
  if (!el) return
  el.textContent = state.error ? 'Lecture interrompue : ' + state.error + ' · nouvelle tentative automatique' : ''
  el.hidden = !state.error
}

function renderLinks() {
  const s = state.data
  const el = state.body.querySelector('#computerLinks')
  if (!el || !s) return
  const a = s.agent || {}
  const b = s.bureau
  const latest = (s.deliveries || [])[0] || null
  const mission = (s.tasks || []).find(t => t.fiche && t.fiche.startsWith('mission:')) || null
  const zone = latest?.zone?.key || ''
  const items = []
  items.push(b?.id
    ? `<button type="button" class="cmpLink" data-visit-bureau="${esc(b.id)}"><small>Bureau</small><b>${esc(b.label || b.id)}</b><span>${esc([a.building, a.room].filter(Boolean).join(' · ') || DASH)}</span></button>`
    : `<span class="cmpLink off"><small>Bureau</small><b>${DASH}</b></span>`)
  items.push(mission
    ? `<button type="button" class="cmpLink" data-fiche="mission:${esc(mission.id)}"><small>Mission</small><b>${esc(mission.label)}</b><span>${esc(dash(mission.statut))}</span></button>`
    : `<span class="cmpLink off"><small>Mission</small><b>${DASH}</b></span>`)
  items.push(zone
    ? `<button type="button" class="cmpLink" data-fiche="zone:${esc(zone)}"><small>Zone</small><b>${esc(zoneTitle(latest.zone))}</b><span>${esc(latest.zone.country || '')}${latest.zone.code ? ' · ' + esc(latest.zone.code) : ''}</span></button>`
    : `<span class="cmpLink off"><small>Zone</small><b>${DASH}</b></span>`)
  items.push(latest
    ? `<button type="button" class="cmpLink" data-fiche="delivery:${esc(latest.id)}"><small>Dernière mesure</small><b>${esc(valueDash(latest.value, latest.unit))}</b><span>${esc(dash(latest.theme))} · ${esc(when(latest.measuredAt || latest.at))}</span></button>`
    : `<span class="cmpLink off"><small>Dernière mesure</small><b>${DASH}</b></span>`)
  if ((s.deliveries || []).length) {
    items.push(`<details class="cmpLink cmpDeliveries"><summary><small>Livraisons</small><b>${esc(dash(s.deliveryCount))}</b><span>Voir les dernières</span></summary><div>${s.deliveries.slice(0, 8).map(d => `<button type="button" data-fiche="delivery:${esc(d.id)}"><b>${esc(valueDash(d.value, d.unit))}</b><small>${esc(zoneTitle(d.zone))} · ${esc(dash(d.theme))} · ${esc(when(d.measuredAt || d.at))}</small></button>`).join('')}</div></details>`)
  } else {
    items.push(`<span class="cmpLink off"><small>Livraisons</small><b>${DASH}</b><span>${esc(dash(s.deliveryCount))}</span></span>`)
  }
  el.innerHTML = items.join('')
}

function taskLink(t) {
  const fiche = t.fiche || ''
  const body = `<small>${esc(TASK_KINDS[t.kind] || t.kind || DASH)} · ${esc(dash(t.statut))}</small><b>${esc(dash(t.label))}</b><span>${esc([t.bureau, t.zone].filter(Boolean).join(' · ') || DASH)}${t.at ? ' · ' + esc(when(t.at)) : ''}</span>`
  if (fiche.startsWith('mission:') || fiche.startsWith('task:')) return `<button type="button" class="cmpTask" data-fiche="${esc(fiche)}">${body}</button>`
  return `<div class="cmpTask off">${body}</div>`
}

function renderTasks() {
  const el = state.body.querySelector('#computerTasks')
  if (!el) return
  const tasks = state.data?.tasks || []
  el.innerHTML = tasks.length ? tasks.map(taskLink).join('') : '<p class="cmpEmpty">Aucune tâche en cours enregistrée pour cet agent.</p>'
}

function timelineHtml(items, agentName) {
  return items.map(it => {
    if (it.type === 'message') {
      const who = it.side === 'owner' ? 'Vous → ' + agentName : it.side === 'agent' ? agentName : (it.senderName || 'Système')
      return `<article class="cmpMsg ${it.side === 'owner' ? 'mine' : it.side === 'system' ? 'system' : ''}">
        <header><b>${esc(who)}</b><span>${esc(KINDS[it.kind] || it.kind || DASH)} · ${esc(when(it.at))}${it.id ? ' · #' + esc(it.id) : ''}</span></header>
        <p>${esc(it.body || DASH)}</p>
        ${it.model ? `<small>Modèle ${esc(it.model)}</small>` : ''}
      </article>`
    }
    if (it.type === 'collegue') {
      const linkChip = (label, value, fiche) => {
        if (value == null || value === '') return ''
        return fiche ? `<button type="button" class="cmpChip" data-fiche="${esc(fiche)}">${esc(label)} · ${esc(value)}</button>` : `<span class="cmpChip">${esc(label)} · ${esc(value)}</span>`
      }
      const tacheFiche = it.tache ? (String(it.tache).startsWith('mission:') || String(it.tache).startsWith('task:') ? it.tache : '') : ''
      const zoneFiche = it.zone && String(it.zone).includes(':') ? 'zone:' + it.zone : ''
      const chips = [
        linkChip('Tâche', it.tache || '', tacheFiche),
        linkChip('Zone', it.zone || '', zoneFiche),
        linkChip('Mesure', it.mesure || '', ''),
      ].filter(Boolean).join('')
      return `<article class="cmpMsg peer ${it.side === 'peer' ? 'received' : 'sent'}">
        <header><b>${esc(it.deNom || it.de)} → ${esc(it.versNom || it.vers)}</b><span>échange entre agents${it.sujet ? ' · ' + esc(it.sujet) : ''} · ${esc(when(it.at))}${it.reponse ? ' · ↩ #' + esc(it.reponse) : ''}</span></header>
        <p>${esc(it.body || DASH)}</p>
        ${chips ? `<div class="cmpChips">${chips}</div>` : ''}
      </article>`
    }
    if (it.type === 'outil') {
      const input = it.input == null ? '' : typeof it.input === 'string' ? it.input : JSON.stringify(it.input)
      return `<article class="cmpTool ${it.ok ? 'ok' : 'ko'}">
        <header><b>${esc(it.tool || DASH)}</b><span>${esc(it.kind || 'outil')} · ${it.ok ? 'réussi' : 'échec'}${it.ms != null ? ' · ' + esc(it.ms) + ' ms' : ''} · ${esc(when(it.at))}</span></header>
        <p>${esc(it.output || DASH)}</p>
        ${input && input !== '{}' ? `<details><summary>Entrée de l’outil</summary><pre>${esc(input)}</pre></details>` : ''}
      </article>`
    }
    if (it.type === 'livraison') {
      return `<button type="button" class="cmpDelivery" data-fiche="delivery:${esc(it.deliveryId)}">
        <b>${esc(valueDash(it.value, it.unit))}</b>
        <span>${esc(zoneTitle(it.zone))} · ${esc(dash(it.theme))}</span>
        <small>Livraison #${esc(it.deliveryId)} · mesurée le ${esc(when(it.measuredAt || it.at))}</small>
      </button>`
    }
    return ''
  }).join('')
}

function renderThread() {
  const el = state.body.querySelector('#computerThread')
  if (!el) return
  const s = state.data
  if (!s) return
  const old = el.dataset.last || ''
  const last = String(s.timeline?.at(-1)?.key || '') + '|' + String(s.timeline?.length || 0)
  if (old === last) return
  const mainEl = state.main
  const follow = !old || mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight < 140
  el.dataset.last = last
  const agentName = s.agent?.name || s.agent?.id || 'Agent'
  el.innerHTML = (s.timeline || []).length ? timelineHtml(s.timeline, agentName) : `<p class="cmpEmpty">Aucun échange enregistré pour cet agent. Dépose une note ou demande une action réelle.</p>`
  if (follow) mainEl.scrollTop = mainEl.scrollHeight
}

function renderNav() {
  const s = state.data
  const target = state.body.querySelector('#computerNavBody')
  if (!target || !s) return
  const nav = s.navigation || {}
  const view = currentNavView()
  const fresh = !state.selectedNav
  const active = fresh && Boolean(nav.active)
  const agentName = s.agent?.name || 'Agent'
  const badge = active ? '<span class="cmpBadge on">Navigation active</span>' : '<span class="cmpBadge off">Navigation inactive</span>'
  let html = `<div class="cmpNavHead">${badge}<span class="cmpNavMode">Navigateur cloud · ${esc(dash(nav.navigateur))}</span></div>`
  if (!view) {
    html += '<p class="cmpEmpty">Navigation inactive — cet agent n’a consulté aucune page.</p>'
  } else {
    const capture = view.capture
    html += `<p class="cmpNavMeta">${active ? 'Page en cours de consultation' : state.selectedNav ? 'Page consultée' : 'Dernière page consultée'} · ${esc(when(view.at))}${view.tache ? ' · tâche ' + esc(view.tache) : ''}</p>`
    html += `<p class="cmpNavTitle">${esc(dash(view.titre))}</p>`
    html += `<p class="cmpNavUrl"><a href="${esc(view.url)}" target="_blank" rel="noopener noreferrer">${esc(view.url)} ↗</a></p>`
    if (view.empreinte) html += `<p class="cmpNavHash">Empreinte SHA-256 · <code>${esc(view.empreinte)}</code></p>`
    if (capture) {
      html += `<button type="button" class="cmpCapture" data-nav-full aria-label="Ouvrir le rendu réel de la page en grand"><img alt="Rendu réel de la page consultée par ${esc(agentName)} : ${esc(view.titre || view.url)}" src="${esc(capture)}"><span>Ouvrir en grand</span></button>`
    } else {
      html += '<p class="cmpEmpty">Aucun rendu enregistré pour cette page.</p>'
    }
    html += `<h4>Contenu extrait</h4><pre class="cmpExcerpt">${esc(view.extrait || DASH)}</pre>`
  }
  const history = nav.historique || []
  if (history.length > 1) {
    html += `<h4>Pages visitées · ${history.length}</h4><div class="cmpHistory">${history.map(h => {
      const pressed = state.selectedNav ? state.selectedNav.id === h.id : nav.dernier?.id === h.id
      return `<button type="button" data-nav-visit="${esc(h.id)}" aria-pressed="${pressed}"><b>${esc(dash(h.titre || h.url))}</b><small>${esc(when(h.at))} · ${esc(h.url)}</small></button>`
    }).join('')}</div>`
  }
  target.innerHTML = html
  const inline = state.body.querySelector('#computerNavInline')
  if (inline) inline.innerHTML = html
  // Plein écran du rendu réel de la page.
  const full = state.full
  if (!full) return
  const showFull = Boolean(state.navFull && view?.capture)
  full.hidden = !showFull
  if (showFull) {
    full.innerHTML = `<div class="cmpFullBar"><div><b>${esc(dash(view.titre))}</b><small>${esc(when(view.at))} · ${esc(view.url)}</small></div><button type="button" data-nav-full-close>Fermer ×</button></div><div class="cmpFullPage"><img alt="Rendu réel de la page consultée par ${esc(agentName)} : ${esc(view.titre || view.url)}" src="${esc(view.capture)}"></div><div class="cmpFullText"><h4>Contenu extrait</h4><pre>${esc(view.extrait || DASH)}</pre></div>`
  } else full.innerHTML = ''
}

async function chooseNavigation(id) {
  if (!Number.isInteger(id) || id <= 0) return
  const s = state.data
  if (!s) return
  const nav = s.navigation || {}
  if (nav.dernier?.id === id) { state.selectedNav = null; renderNav(); return }
  if (nav.dernier?.id === id) return
  state.navFull = false
  try {
    const r = await fetch('/api/ville/agent/navigation?id=' + id, { cache: 'no-store' })
    const j = await r.json()
    if (!r.ok || j.ok === false) throw Error(j.error || ('HTTP ' + r.status))
    state.selectedNav = j.navigation
    renderNav()
  } catch (e) {
    state.error = String(e?.message || e)
    renderError()
  }
}

function renderAll() {
  if (!state.dlg?.open) return
  const head = state.body.querySelector('#computerHead')
  const clock = head?.querySelector('#computerClock')
  const scroll = state.main.scrollTop
  const hadFocus = document.activeElement && state.main.contains(document.activeElement) ? document.activeElement.id : ''
  renderHead()
  renderError()
  renderLinks()
  renderTasks()
  renderThread()
  renderNav()
  if (hadFocus) state.main.querySelector('#' + hadFocus)?.focus({ preventScroll: true })
  if (state.data) state.main.scrollTop = scroll
}

async function load() {
  const id = state.id
  if (!id) return
  const seq = ++state.seq
  state.loading = true
  try {
    const r = await fetch('/api/ville/agent?session=' + encodeURIComponent(id), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (seq !== state.seq || !state.dlg?.open || id !== state.id) return
    if (!r.ok || j.ok === false) throw Error(j.error || ('HTTP ' + r.status))
    state.data = j
    state.error = ''
    if (!state.body.querySelector('#computerThread')) buildShell(id)
    renderAll()
  } catch (e) {
    if (seq !== state.seq) return
    state.error = String(e?.message || e)
    if (!state.body.querySelector('#computerThread')) buildShell(id)
    renderHead(); renderError()
  } finally {
    if (seq === state.seq) state.loading = false
  }
}

async function sendMessage(action) {
  const id = state.id
  const input = state.body.querySelector('#computerInput')
  const feedback = state.body.querySelector('#computerFeedback')
  if (!id || !input || state.pending) return
  const text = input.value.trim()
  if (!text) { feedback.textContent = 'Écris un message avant d’envoyer.'; return }
  state.pending = true
  feedback.textContent = action === 'ask' ? 'Envoi au modèle…' : 'Enregistrement…'
  try {
    let r
    if (action === 'ask') {
      r = await fetch('/api/ville/chat', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'person:' + id, text }) })
    } else {
      r = await fetch('/api/ville/agent', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'note', session: id, text }) })
    }
    const j = await r.json().catch(() => ({}))
    if (!r.ok) {
      feedback.textContent = j.error || ('HTTP ' + r.status)
      await load()
      return
    }
    input.value = ''
    feedback.textContent = action === 'ask' ? 'Demande transmise et enregistrée.' : 'Note déposée dans la session.'
    await load()
  } catch (e) {
    feedback.textContent = 'Envoi impossible : ' + String(e?.message || e)
  } finally {
    state.pending = false
  }
}

export async function openAgentComputer(id) {
  ensureComputer()
  if (id == null || id === '') return
  const key = String(id)
  if (!state.dlg.open) state.dlg.showModal()
  if (state.id === key && state.data) {
    // Déjà ouvert sur cet agent : simple actualisation en direct.
    state.dlg.querySelector('#computerInput')?.focus({ preventScroll: true })
    load()
    return
  }
  state.id = key
  state.data = null
  state.error = ''
  state.selectedNav = null
  state.navFull = false
  state.loading = true
  state.body.querySelector('#computerHead').innerHTML = ''
  state.main.innerHTML = '<p class="cmpEmpty">Lecture de la session réelle de l’agent…</p>'
  state.nav.innerHTML = ''
  state.full.hidden = true
  state.full.innerHTML = ''
  buildShell(key)
  try { state.dlg.querySelector('#computerInput').focus({ preventScroll: true }) } catch {}
  await load()
  if (!state.dlg.open || state.id !== key) return
  clearInterval(state.poll); clearInterval(state.clock)
  state.poll = setInterval(() => { if (state.dlg.open && !document.hidden && !state.pending) load() }, 3000)
  state.clock = setInterval(() => {
    const el = state.dlg?.querySelector('#computerClock')
    if (el) el.textContent = new Date().toLocaleTimeString('fr-FR')
  }, 1000)
}

if (typeof window !== 'undefined') {
  window.addEventListener('open-computer', e => openAgentComputer(e.detail?.id))
}
