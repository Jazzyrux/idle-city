// Idle City · Organisation STARNET : une vue unique, navigation par niveaux réels.
// Objectif d'ensemble → projet → sous-projet → mission → objectif → tâche → sous-tâche.
// Chaque niveau lit sa fiche réelle via /api/ville/edict/production et ouvre la fiche partagée.
import { openFiche } from './outputs.js'
import { DASH, dash, numDash, countDash, whenDash, zoneName, zoneMeta, hierarchyState, progressPct, budgetDash, remainingCount } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const orgState = { dlg: null, body: null, kind: 'goal', id: '', data: null, loading: false, error: '', seq: 0 }

function parseTarget(raw) {
  const s = String(raw || '').trim()
  const i = s.indexOf(':')
  if (i <= 0) return { kind: 'goal', id: s || 'atlas-sources' }
  return { kind: s.slice(0, i), id: s.slice(i + 1) }
}

function ensureOrg() {
  if (orgState.dlg) return
  const dlg = document.createElement('dialog')
  dlg.id = 'organisation'
  dlg.setAttribute('aria-label', 'Organisation STARNET')
  dlg.innerHTML = '<main id="organisationBody"></main>'
  document.body.append(dlg)
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
  dlg.addEventListener('close', () => { orgState.data = null; orgState.error = ''; if (orgState.body) orgState.body.innerHTML = '' })
  orgState.dlg = dlg
  orgState.body = dlg.querySelector('#organisationBody')
}

function crumbsHtml(data) {
  const crumbs = Array.isArray(data?.breadcrumbs) ? data.breadcrumbs : []
  if (!crumbs.length) return ''
  return `<nav class="orgCrumbs" aria-label="Niveaux de l’organisation">${crumbs.map((c, i) => {
    const last = i === crumbs.length - 1
    const target = `${c.kind}:${c.id}`
    return `${i ? '<span aria-hidden="true">›</span>' : ''}${last
      ? `<b aria-current="page">${esc(c.label || DASH)}</b>`
      : `<button type="button" data-org-go="${esc(target)}">${esc(c.label || DASH)}</button>`}`
  }).join('')}</nav>`
}

function rowGo(target, label, sub, num) {
  return `<button type="button" class="orgRow" data-org-go="${esc(target)}">
    ${num != null ? `<span class="orgNum">${esc(num)}</span>` : ''}
    <span class="orgTxt"><b>${esc(label || DASH)}</b><small>${esc(sub || DASH)}</small></span>
    <span class="orgArrow" aria-hidden="true">›</span></button>`
}
function rowFiche(kind, id, label, sub, num) {
  return `<button type="button" class="orgRow" data-fiche="${esc(kind + ':' + id)}">
    ${num != null ? `<span class="orgNum">${esc(num)}</span>` : ''}
    <span class="orgTxt"><b>${esc(label || DASH)}</b><small>${esc(sub || DASH)}</small></span>
    <span class="orgArrow" aria-hidden="true">›</span></button>`
}
function deliveryList(list, limit = 12) {
  const rows = (list || []).slice(0, limit)
  return rows.length ? rows.map(d => rowFiche('delivery', d.id, `${d.zone?.title || d.zone?.label || DASH} · ${d.value ?? DASH} ${d.unit || ''}`, `${d.agent?.name || DASH} · ${d.bureau?.label || DASH} · ${whenDash(d.writtenAt || d.at || d.measuredAt)}`)).join('') : '<p class="muted">Aucune livraison rattachée.</p>'
}
function projectStatus(p) {
  return `${hierarchyState(p.statut)} · ${progressPct(p.progression)} · budget ${budgetDash(p.budget)}${p.echeance ? ' · échéance ' + p.echeance : ''}`
}
function missionStatus(m) {
  return `${hierarchyState(m.statut)}${m.bureau ? ' · bureau ' + m.bureau : ''}${m.debut ? ' · début ' + whenDash(m.debut) : ''}${m.fin ? ' · fin ' + whenDash(m.fin) : ''}`
}

function renderOrg() {
  if (!orgState.body) return
  const kind = orgState.kind, id = orgState.id
  let html = `<header class="orgHead"><div class="orgTop"><button type="button" class="btn ghost" data-org-close>← Ville</button><h1>Organisation STARNET</h1><button type="button" class="btn" data-org-refresh>Actualiser</button></div><p class="muted">Une seule hiérarchie réelle : objectif d’ensemble, projets, sous-projets, missions, objectifs, tâches et sous-tâches.</p></header>`
  if (orgState.loading && !orgState.data) { html += '<p class="muted">Lecture de l’organisation réelle…</p>'; orgState.body.innerHTML = html; return }
  if (orgState.error && !orgState.data) { html += `<p class="errline">${esc(orgState.error)}</p><button type="button" class="btn" data-org-refresh>Réessayer</button>`; orgState.body.innerHTML = html; return }
  const d = orgState.data || {}
  html += crumbsHtml(d)
  const openFicheBtn = `<button type="button" class="btn small" data-fiche="${esc(kind + ':' + id)}">Ouvrir la fiche complète</button>`
  if (kind === 'goal') {
    const g = d.goal || {}
    const rest = remainingCount(g.cible, g.atteint)
    const pct = fin(g.cible) && g.cible > 0 && fin(g.atteint) ? Math.max(0, Math.min(1, g.atteint / g.cible)) : null
    const c = d.counts || {}
    html += `<article class="orgCard"><small>Objectif d’ensemble</small><h2>${esc(dash(g.label))}</h2>
      <p class="orgBig">${esc(numDash(g.atteint))} / ${esc(numDash(g.cible))} ${esc(dash(g.unite))}</p>
      <progress value="${fin(g.atteint) ? g.atteint : 0}" max="${fin(g.cible) && g.cible > 0 ? g.cible : 1}" aria-label="Avancement de l’objectif d’ensemble"></progress>
      <p>${pct != null ? esc(progressPct(pct)) + ' · ' : ''}restant ${esc(numDash(rest))} · ${esc(dash(g.source))}</p>
      <div class="cards"><div class="card"><small>Projets</small><b>${esc(countDash(c.projets))}</b></div><div class="card"><small>Sous-projets</small><b>${esc(countDash(c.sousProjets))}</b></div><div class="card"><small>Missions</small><b>${esc(countDash(c.missions))}</b></div><div class="card"><small>Objectifs</small><b>${esc(countDash(c.objectifs))}</b></div><div class="card"><small>Tâches</small><b>${esc(countDash(c.taches))}</b></div><div class="card"><small>Sous-tâches</small><b>${esc(countDash(c.sousTaches))}</b></div></div>
      <div class="bar">${openFicheBtn}</div></article>
      <h2>Projets</h2><div class="orgList">${(d.projects || []).map(p => rowGo('project:' + p.id, p.label, projectStatus(p), hierarchyState(p.statut))).join('') || '<p class="muted">Aucun projet réel.</p>'}</div>`
  } else if (kind === 'project' || kind === 'subproject') {
    const p = d.project || {}
    const sub = p.kind === 'sous-projet'
    html += `<article class="orgCard"><small>${sub ? 'Sous-projet' : 'Projet'} · ${esc(hierarchyState(p.statut))}</small><h2>${esc(dash(p.label))}</h2>
      <p>${esc(projectStatus(p))}</p>
      <p>Zone : ${p.zone?.key ? `<button type="button" class="chip" data-fiche="zone:${esc(p.zone.key)}">${esc(zoneName(p.zone))}</button>` : DASH}${p.zone ? ' ' + esc(zoneMeta(p.zone)) : ''}</p>
      <p class="muted">source ${esc(dash(p.source))}</p>
      ${p.details ? `<p class="muted">${esc(JSON.stringify(p.details).replace(/[{}"]/g, '').replaceAll(',', ' · '))}</p>` : ''}
      <div class="bar">${d.root?.id && d.root.id !== p.id ? `<button type="button" class="btn small ghost" data-org-go="project:${esc(d.root.id)}">← ${esc(d.root.label || 'Projet parent')}</button>` : ''}${openFicheBtn}</div></article>
      ${(d.children || []).length ? `<h2>Sous-projets · ${d.children.length}</h2><div class="orgList">${d.children.map(x => rowGo('subproject:' + x.id, x.label, projectStatus(x), hierarchyState(x.statut))).join('')}</div>` : ''}
      <h2>Missions · ${(d.missions || []).length}</h2><div class="orgList">${(d.missions || []).map(m => rowGo('mission:' + m.id, m.label, missionStatus(m), hierarchyState(m.statut))).join('') || '<p class="muted">Aucune mission rattachée.</p>'}</div>
      <h2>Livraisons · ${(d.deliveries || []).length}</h2><div class="orgList">${deliveryList(d.deliveries)}</div>`
  } else if (kind === 'mission') {
    const m = d.mission || {}
    html += `<article class="orgCard"><small>Mission · ${esc(hierarchyState(m.statut))}</small><h2>${esc(dash(m.label))}</h2>
      <p>${esc(missionStatus(m))}</p>
      ${m.zone?.key ? `<p>Zone : <button type="button" class="chip" data-fiche="zone:${esc(m.zone.key)}">${esc(zoneName(m.zone))}</button> ${esc(zoneMeta(m.zone))}</p>` : '<p>Zone : —</p>'}
      ${m.bureau ? `<p>Bureau : <button type="button" class="chip" data-fiche="bureau:${esc(m.bureau)}">${esc(d.bureau?.label || m.bureau)}</button></p>` : ''}
      ${m.resultat ? `<p class="rapport">${esc(m.resultat)}</p>` : ''}
      <div class="bar">${d.root ? `<button type="button" class="btn small ghost" data-org-go="project:${esc(d.root.id)}">Projet</button>` : ''}${d.project?.kind === 'sous-projet' ? `<button type="button" class="btn small ghost" data-org-go="subproject:${esc(d.project.id)}">Sous-projet</button>` : ''}${openFicheBtn}</div></article>
      <h2>Objectifs · ${(d.objectives || []).length}</h2><div class="orgList">${(d.objectives || []).map(o => rowGo('objective:' + o.id, o.label, `atteint ${numDash(o.atteint)} / ${numDash(o.cible)} ${o.unite || ''} · reste ${numDash(remainingCount(o.cible, o.atteint))}`, `${numDash(o.atteint)}/${numDash(o.cible)}`)).join('') || '<p class="muted">Aucun objectif mesurable.</p>'}</div>
      <h2>Tâches · ${(d.tasks || []).length}</h2><div class="orgList">${(d.tasks || []).map(w => rowGo('task:' + w.tache, w.label, `${hierarchyState(w.etat)}${w.agent ? ' · ' + w.agent : ''}${w.fin ? ' · fin ' + whenDash(w.fin) : ''}`, hierarchyState(w.etat))).join('') || '<p class="muted">Aucune tâche Édict sur cette mission.</p>'}</div>
      <h2>Livraisons · ${(d.deliveries || []).length}</h2><div class="orgList">${deliveryList(d.deliveries)}</div>`
  } else if (kind === 'objective') {
    const o = d.objective || {}
    html += `<article class="orgCard"><small>Objectif mesurable</small><h2>${esc(dash(o.label))}</h2>
      <p class="orgBig">${esc(numDash(o.atteint))} / ${esc(numDash(o.cible))} ${esc(dash(o.unite))}</p>
      <p>Déjà atteint : ${esc(numDash(o.atteint))} · restant : ${esc(numDash(remainingCount(o.cible, o.atteint)))}</p>
      <p class="muted">source ${esc(dash(o.source))}</p>
      <div class="bar">${d.mission?.id ? `<button type="button" class="btn small ghost" data-org-go="mission:${esc(d.mission.id)}">Mission</button>` : ''}${openFicheBtn}</div></article>
      <h2>Tâches liées · ${(d.tasks || []).length}</h2><div class="orgList">${(d.tasks || []).map(w => rowGo('task:' + w.tache, w.label, `${hierarchyState(w.etat)}${w.agent ? ' · ' + w.agent : ''}`, hierarchyState(w.etat))).join('') || '<p class="muted">Aucune tâche liée.</p>'}</div>`
  } else if (kind === 'task') {
    const t = d.task || {}, h = d.hierarchie || {}
    html += `<article class="orgCard"><small>Tâche · ${esc(hierarchyState(t.etat))}</small><h2>${esc(dash(t.titre))}</h2>
      <p>auteur ${esc(dash(t.auteur))} · créée ${esc(whenDash(t.cree))} · mise à jour ${esc(whenDash(t.maj))}</p>
      ${t.rapport ? `<p class="rapport">${esc(t.rapport)}</p>` : ''}
      <div class="bar">${h.mission?.id ? `<button type="button" class="btn small ghost" data-org-go="mission:${esc(h.mission.id)}">Mission</button>` : ''}${h.objective?.id ? `<button type="button" class="btn small ghost" data-org-go="objective:${esc(h.objective.id)}">Objectif</button>` : ''}${openFicheBtn}</div></article>
      <h2>Sous-tâches · ${(d.subtasks || []).length}</h2><div class="orgList">${(d.subtasks || []).map(w => rowGo('subtask:' + w.id, w.label, `${hierarchyState(w.etat)}${w.agent ? ' · ' + w.agent : ''}${w.bureau ? ' · ' + w.bureau : ''}${w.fin ? ' · fin ' + whenDash(w.fin) : ''}`, hierarchyState(w.etat))).join('') || '<p class="muted">Aucune sous-tâche planifiée.</p>'}</div>
      <h2>Livraisons · ${(d.deliveries || []).length}</h2><div class="orgList">${deliveryList(d.deliveries)}</div>`
  } else if (kind === 'subtask') {
    const w = d.subtask || {}
    const z = d.zone || w.zone || null
    html += `<article class="orgCard"><small>Sous-tâche · ${esc(hierarchyState(w.etat))}</small><h2>${esc(dash(w.label))}</h2>
      <p>Agent : ${d.agent?.id ? `<button type="button" class="chip" data-fiche="agent:${esc(d.agent.id)}">${esc(d.agent.name || d.agent.id)}</button>` : esc(dash(w.agent))} · Bureau : ${d.bureau?.id ? `<button type="button" class="chip" data-fiche="bureau:${esc(d.bureau.id)}">${esc(d.bureau.label || d.bureau.id)}</button>` : esc(dash(w.bureau))}</p>
      <p>Zone : ${z?.key ? `<button type="button" class="chip" data-fiche="zone:${esc(z.key)}">${esc(zoneName(z))}</button>` : esc(dash(w.zone?.label))} · Source : ${d.sourceKey ? `<button type="button" class="chip" data-fiche="source:${esc(d.sourceKey)}">Source</button>` : DASH}</p>
      <p>Début ${esc(w.debut ? whenDash(w.debut) : DASH)} · fin ${esc(w.fin ? whenDash(w.fin) : DASH)}</p>
      ${w.resultat ? `<p class="rapport">${esc(w.resultat)}</p>` : ''}
      <div class="bar">${d.task ? `<button type="button" class="btn small ghost" data-org-go="task:${esc(d.task.tache)}">Tâche n°${esc(d.task.tache)}</button>` : ''}${d.mission?.id ? `<button type="button" class="btn small ghost" data-org-go="mission:${esc(d.mission.id)}">Mission</button>` : ''}${openFicheBtn}</div></article>
      <h2>Livraisons produites · ${(d.deliveries || []).length}</h2><div class="orgList">${deliveryList(d.deliveries)}</div>`
  } else {
    html += `<p class="muted">Niveau inconnu : ${esc(kind)}</p>`
  }
  orgState.body.innerHTML = html
  orgState.body.scrollTop = 0
}

async function loadOrg() {
  const seq = ++orgState.seq
  orgState.loading = true; orgState.error = ''
  renderOrg()
  try {
    const r = await fetch('/api/ville/edict/production?kind=' + encodeURIComponent(orgState.kind) + '&id=' + encodeURIComponent(orgState.id), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (seq !== orgState.seq) return
    if (!r.ok || j.ok === false) throw Error(j.error || ('HTTP ' + r.status))
    orgState.data = j; orgState.loading = false
  } catch (e) { if (seq !== orgState.seq) return; orgState.loading = false; orgState.error = String(e?.message || e) }
  renderOrg()
}

export function openOrganisation(target = 'goal:atlas-sources') {
  ensureOrg()
  const t = parseTarget(target)
  orgState.kind = t.kind; orgState.id = t.id; orgState.data = null; orgState.error = ''
  if (!orgState.dlg.open) orgState.dlg.showModal()
  loadOrg()
}

export function hierarchieSummaryHtml(h) {
  if (!h?.goal?.id) {
    return `<div class="goal orgGoal"><small>Objectif d’ensemble · Organisation STARNET</small><b>Lecture de la hiérarchie réelle…</b><div class="row wide"><button type="button" data-open-organisation="goal:atlas-sources">Explorer l’organisation</button></div></div>`
  }
  const g = h.goal
  const rest = remainingCount(g.cible, g.atteint)
  const projects = Array.isArray(h.projects) ? h.projects : []
  const blocked = projects.filter(p => p.statut === 'bloque')
  const done = projects.filter(p => p.statut === 'termine')
  const pct = fin(g.cible) && g.cible > 0 && fin(g.atteint) ? Math.max(0, Math.min(1, g.atteint / g.cible)) : null
  return `<div class="goal orgGoal">
    <small>Objectif d’ensemble</small>
    <b>${esc(dash(g.label))}</b>
    <progress value="${fin(g.atteint) ? g.atteint : 0}" max="${fin(g.cible) && g.cible > 0 ? g.cible : 1}" aria-label="Avancement de l’objectif d’ensemble"></progress>
    <small>${esc(numDash(g.atteint))} / ${esc(numDash(g.cible))} ${esc(dash(g.unite))}${rest != null ? ' · reste ' + esc(numDash(rest)) : ''}${pct != null ? ' · ' + esc(progressPct(pct)) : ''}</small>
    <small>${projects.length} projet(s) · ${blocked.length} bloqué(s) · ${done.length} terminé(s)</small>
    <div class="row wide">
      <button type="button" data-open-organisation="goal:${esc(g.id)}">Explorer l’organisation</button>
      ${blocked[0] ? `<button type="button" class="ghost" data-open-organisation="project:${esc(blocked[0].id)}">Projet bloqué · ${esc(blocked[0].label)}</button>` : ''}
    </div></div>`
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-open-organisation]')
    if (open) {
      e.preventDefault()
      const fiche = document.getElementById('fiche')
      if (fiche?.open) fiche.close()
      openOrganisation(open.dataset.openOrganisation)
      return
    }
    const go = e.target.closest('[data-org-go]')
    if (go) {
      const t = parseTarget(go.dataset.orgGo)
      orgState.kind = t.kind; orgState.id = t.id; orgState.data = null; orgState.error = ''
      loadOrg()
      return
    }
    if (e.target.closest('[data-org-close]')) { orgState.dlg?.close(); return }
    if (e.target.closest('[data-org-refresh]')) { loadOrg(); return }
  })
}
