// Production ATLAS et fiches liées, intégrées au jeu Idle City.
// Lit uniquement les API réelles : /api/ville/edict/production, /atlas, /api/ville/city.
// Un champ absent s'affiche « — », jamais 0, NaN ou undefined.
import { DASH, dash, numDash, countDash, valueDash, clockDash, whenDash, clock as clockOf, utcClock as utcClockOf, typeLabel, zoneMeta, zoneName, sourceName, deliveryView, chainLinks, fullTime, hierarchyState, progressPct, budgetDash, remainingCount } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const num = v => fin(v) ? v.toLocaleString('fr-FR') : null
const asDate = t => { if (t == null || t === '') return null; const d = new Date(t); return Number.isFinite(d.getTime()) ? d : null }
// Heure locale de Jules : UTC+11 fixe ; l'UTC reste lisible à côté en infobulle.
const TZ_JULES = 'Etc/GMT-11', TZ_JULES_LABEL = 'UTC+11'
const tzShort = d => {
  try {
    const name = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ_JULES, timeZoneName: 'short' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value || ''
    return /11/.test(name) ? TZ_JULES_LABEL : (name || TZ_JULES_LABEL)
  } catch { return TZ_JULES_LABEL }
}
const clock = t => { const d = asDate(t); return d ? [d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: TZ_JULES }), tzShort(d)].filter(Boolean).join(' ') : null }
const utcClock = t => { const d = asDate(t); return d ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }) + ' UTC' : null }
function age(ms) {
  if (!Number.isFinite(ms)) return null
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 5) return "à l'instant"
  if (s < 60) return 'il y a ' + s + ' s'
  const m = Math.round(s / 60)
  if (m < 60) return 'il y a ' + m + ' min'
  const h = Math.round(m / 60)
  if (h < 48) return 'il y a ' + h + ' h'
  return 'il y a ' + Math.round(h / 24) + ' j'
}
const ageOf = t => { const d = asDate(t); return d ? age(Date.now() - d.getTime()) : null }
const ageSpan = (t, text) => {
  const d = asDate(t)
  if (!d) return esc(text || DASH)
  return `<span data-age="${esc(d.toISOString())}">${esc(ageOf(d) || DASH)}</span>`
}
const etatLabels = { recue: 'reçue', planifiee: 'planifiée', en_revue: 'en revue', rejetee: 'rejetée', distribuee: 'distribuée', en_cours: 'en cours', bloquee: 'bloquée', terminee: 'terminée' }
const stateLabels = { ready: 'disponible', working: 'en cours', done: 'a livré', blocked: 'bloqué' }
const prodStateLabels = { ready: 'disponible', working: 'en cours', done: 'a fini', blocked: 'bloqué' }

// ── Petits composants réutilisés par la ville et par l'atelier ──
export function liveDeliveryButton(d) {
  const v = deliveryView(d)
  return `<button type="button" class="liveRow" data-fiche="delivery:${esc(v.id)}">
    <span class="liveNum"><b>${esc(v.value)}</b><small>${esc(v.theme)}</small></span>
    <span class="liveTxt"><b>${esc(v.zone)}</b><small>${esc(v.agent)} · ${esc(v.bureau)} · ${esc(v.atText)}</small></span>
  </button>`
}
function deliveryListRow(d) {
  const v = deliveryView(d)
  return `<button type="button" class="prodRow" data-fiche="delivery:${esc(v.id)}">
    <span class="prodNum"><b>${esc(v.value)}</b><small>${esc(v.theme)}</small></span>
    <span class="prodTxt"><b>${esc(v.zone)}</b><small>${esc(v.agent)} · ${esc(v.bureau)} · ${esc(v.atText)}</small></span>
  </button>`
}
function linkBtn(kind, id, label, sub = '') {
  if (id == null || id === '') return `<span class="chainMiss"><small>${esc(sub || kind)}</small><b>${esc(label || DASH)}</b></span>`
  return `<button type="button" class="prodLink" data-fiche="${esc(kind + ':' + id)}"><small>${esc(sub || kind)}</small><b>${esc(label || DASH)}</b></button>`
}
function sourceLinks(url) {
  if (!url) return '<p class="muted">Aucune URL de source enregistrée.</p>'
  return String(url).split(/\s*;\s*/).filter(Boolean).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)} ↗</a>`).join('<br>')
}
function mapSvg(geometry) {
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
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contour ATLAS de la zone"><path d="${path}" fill="#2f7f86" fill-opacity="0.72" stroke="#a8f2db" stroke-width="0.9" fill-rule="evenodd"/></svg><small>Aperçu ${num(drawn) || DASH} points dessinés sur ${num(total) || DASH} reçus.</small>`
}

// ── Fiche unique : livraison, agent, bureau, zone, source, tâche, mesure ATLAS ──
const ficheState = { dlg: null, body: null, stack: [], seq: 0, data: null, atlas: null, atlasError: '', loading: false, error: '', measureFocus: false }

// Route réelle du contrôle ATLAS d'une livraison, lue par l'écran unique.
export const FICHE_ATLAS_ROUTE = '/api/ville/edict/atlas'
export function ficheAtlasUrl(id, hasContour) { return FICHE_ATLAS_ROUTE + '?id=' + encodeURIComponent(id) + (hasContour ? '&geometry=1' : '') }

// Un seul écran : la fiche s'ouvre dans l'écran flottant (src/ecran.js), avec retour lisible.
function dispatchEcran(detail) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-open', { detail }))
}

export function openFiche(kind, id, { push = false } = {}) {
  if (kind === 'measure') kind = 'delivery'
  const k = String(kind || '').trim()
  const cleanId = String(id ?? '')
  if (!k || !cleanId) return
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-fiche', { detail: { kind: k, id: cleanId, push } }))
}

function atlasBlock(d, x) {
  const at = ficheState.atlas
  let html = `<article class="atlas prodAtlas" id="ficheAtlas"><h3>Mesure sur la carte ATLAS</h3>
    <p class="muted">La carte ATLAS reçoit le calque (<code>/api/pipeline/deliveries/layer</code>) sans les géométries ; le contour est servi à la demande par <code>${esc((at && at.geometryUrl) || x.atlas?.geometryUrl || DASH)}</code>.</p>`
  if (ficheState.atlasError) html += `<p class="errline">Audit ATLAS indisponible : ${esc(ficheState.atlasError)}</p>`
  else if (!at) html += `<p class="muted">Lecture du calque et du contour ATLAS…</p>`
  else {
    const layerPending = Boolean(!at.noContour && !at.inLayer && at.layer?.stale)
    if (at.noContour) html += `<p class="okline">Zone sans contour (position seule) : absente du calque dessiné, aucun contour livré · ${esc(numDash(at.layer?.count ?? null))} entrées dans le calque · géométrie embarquée : ${at.layer?.embedsGeometry ? 'oui' : 'non'}</p>`
    else if (layerPending) html += `<p class="muted">Calque ATLAS en cours d'actualisation${at.layer?.readAt ? ' (dernière lecture ' + esc(whenDash(at.layer.readAt)) + ')' : ''} : cette livraison n'y figure pas encore.</p>`
    else html += `<p class="${at.same ? 'okline' : 'errline'}">${at.same ? 'Identique au calque ATLAS' : 'Écart avec le calque ATLAS'} · feature ${esc(at.layer?.feature?.id || DASH)} · ${esc(numDash(at.layer?.count ?? null))} entrées dans le calque · géométrie embarquée : ${at.layer?.embedsGeometry ? 'oui' : 'non'}</p>`
    if (!layerPending) html += `<ul class="checks prodChecks">${(at.checks || []).map(c => `<li class="${c.ok ? 'ok' : 'ko'}"><b>${esc(c.field)}</b> — Idle City : ${esc(c.local ?? DASH)} · ATLAS : ${esc(c.atlas ?? DASH)} ${c.ok ? '✓' : '✗'}</li>`).join('')}</ul>`
    if (at.layer?.feature?.name) html += `<p class="muted">${esc(at.layer.feature.name)}${at.layer.feature.contour ? ' · ' + esc(at.layer.feature.contour) : ''}</p>`
    const g = at.geometry
    if (g) {
      if (g.ok === false) html += `<p class="errline">${esc(g.error || 'Contour indisponible')}</p>`
      else if (!g.available) html += `<p class="muted">${esc(g.message || 'Aucun contour livré pour cette zone (position seule).')}</p>`
      else {
        html += `<p class="${g.same ? 'okline' : 'errline'}">Mesure sur la carte : ${esc(numDash(g.points))} points · Idle City : ${esc(numDash(x.zone?.geometryPoints ?? null))} · ${g.same ? 'identique' : 'écart'}</p>`
        html += `<ul class="checks prodChecks">${(g.checks || []).map(c => `<li class="${c.ok ? 'ok' : 'ko'}"><b>${esc(c.field)}</b> — ${esc(c.local ?? DASH)} / ${esc(c.atlas ?? DASH)} ${c.ok ? '✓' : '✗'}</li>`).join('')}</ul>`
        html += mapSvg(g.geometry)
        html += `<p class="muted">${esc(g.geometryType || DASH)} · zones liées : ${esc((g.ids || []).join(', ') || DASH)} · <code>${esc(g.geometryUrl || DASH)}</code></p>`
      }
    } else if (at.noContour) {
      html += `<p class="muted">Aucun contour à dessiner : la mesure existe en position seule.</p>`
    }
  }
  const layerUrl = at?.layer?.url || x.atlas?.layerUrl || ''
  const geometryUrl = at?.geometryUrl || x.atlas?.geometryUrl || ''
  html += `<div class="bar">${layerUrl ? `<a class="btn small ghost" href="${esc(layerUrl)}" target="_blank" rel="noopener noreferrer">Calque ATLAS ↗</a>` : ''}${geometryUrl ? `<a class="btn small ghost" href="${esc(geometryUrl)}" target="_blank" rel="noopener noreferrer">Contour ATLAS ↗</a>` : ''}</div></article>`
  return html
}

function chainHtml(d) {
  const links = chainLinks(d)
  return `<nav class="chain" aria-label="Chaîne objectif d’ensemble, projet, sous-projet, mission, objectif, tâche, sous-tâche, source, agent, bureau, livraison, zone, mesure">${links.map(l => {
    if (l.kind === 'measure') return `<button type="button" class="chainStep" data-atlas-focus><small>${esc(l.sub)}</small><b>${esc(l.label)}</b></button>`
    if (l.kind === 'delivery') return `<span class="chainStep current" aria-current="step"><small>${esc(l.sub)}</small><b>${esc(l.label)}</b></span>`
    if (!l.id) return `<span class="chainStep miss"><small>${esc(l.sub)}</small><b>${DASH}</b></span>`
    return `<button type="button" class="chainStep" data-fiche="${esc(l.kind + ':' + l.id)}"><small>${esc(l.sub)}</small><b>${esc(l.label)}</b></button>`
  }).join('<span class="chainArrow" aria-hidden="true">→</span>')}</nav>`
}

function hierarchyNav(h, skip = '') {
  if (!h) return ''
  const items = []
  const add = (kind, node, sub, label) => {
    if (kind === skip) return
    const id = node?.id != null ? String(node.id) : ''
    if (!id) { items.push(`<span class="chainStep miss"><small>${esc(sub)}</small><b>${DASH}</b></span>`); return }
    const linkedId = kind === 'task' && node?.tache != null ? String(node.tache) : id
    items.push(`<button type="button" class="chainStep" data-fiche="${esc(kind + ':' + linkedId)}"><small>${esc(sub)}</small><b>${esc(label || node?.label || DASH)}</b></button>`)
  }
  add('goal', h.goal, 'objectif d’ensemble')
  add('project', h.project, 'projet')
  add('subproject', h.subproject, 'sous-projet')
  add('mission', h.mission, 'mission')
  add('objective', h.objective, 'objectif')
  add('task', h.task, 'tâche')
  return items.length ? `<nav class="chain" aria-label="Hiérarchie réelle du travail">${items.join('<span class="chainArrow" aria-hidden="true">→</span>')}</nav>` : ''
}

function ficheHead(title) {
  return `<div class="ficheHead"><button type="button" class="btn small ghost" data-fiche-back>${ficheState.stack.length > 1 ? '← Retour' : '← Ville'}</button><h2>${title}</h2><button type="button" class="btn small ghost" data-fiche-close aria-label="Fermer">Fermer ×</button></div>`
}
function mesureText(m) {
  if (!m || typeof m !== 'object') return DASH
  const parts = []
  if (fin(m.atteint) || fin(m.cible)) parts.push(`${m.atteint != null ? numDash(m.atteint) : DASH} / ${m.cible != null ? numDash(m.cible) : DASH} ${m.unite || ''}`.trim())
  else if (m.valeur != null) parts.push(`${typeof m.valeur === 'number' ? (num(m.valeur) ?? String(m.valeur)) : dash(m.valeur)}${m.unite ? ' ' + m.unite : ''}`)
  else if (m.unite) parts.push(String(m.unite))
  if (m.reste != null) parts.push('reste ' + numDash(m.reste))
  if (m.theme) parts.push(String(m.theme))
  if (m.mesure_le) parts.push('mesurée le ' + whenDash(m.mesure_le))
  return parts.length ? parts.join(' · ') : DASH
}
function agentLink(id) {
  return id ? `<button type="button" class="btn small ghost" data-fiche="agent:${esc(id)}">${esc(id)}</button>` : DASH
}
function zoneLink(z) {
  if (!z) return DASH
  return z.key ? `<button type="button" class="btn small ghost" data-fiche="zone:${esc(z.key)}">${esc(zoneName(z))}</button>` : esc(zoneName(z))
}
function goalLink(h) {
  return h?.id ? `<button type="button" class="btn small ghost" data-fiche="goal:${esc(h.id)}">Objectif d’ensemble</button>` : ''
}
function projectLink(p, label = 'Projet') {
  if (!p?.id) return ''
  const kind = p.kind === 'sous-projet' ? 'subproject' : 'project'
  return `<button type="button" class="btn small ghost" data-fiche="${kind}:${esc(p.id)}">${esc(label)}</button>`
}
function missionLink(m, label = 'Mission') {
  return m?.id ? `<button type="button" class="btn small ghost" data-fiche="mission:${esc(m.id)}">${esc(label)}</button>` : ''
}
function objectiveLink(o, label = 'Objectif') {
  return o?.id ? `<button type="button" class="btn small ghost" data-fiche="objective:${esc(o.id)}">${esc(label)}</button>` : ''
}

function ficheGoal(d) {
  const g = d.goal || {}
  const done = fin(g.atteint) ? g.atteint : null
  const target = fin(g.cible) ? g.cible : null
  const pct = done != null && target != null && target > 0 ? Math.max(0, Math.min(1, done / target)) : null
  const rest = remainingCount(target, done)
  const c = d.counts || {}
  return `${ficheHead('Objectif d’ensemble · ' + esc(dash(g.label)))}
    <article class="fact"><small>Cap de la ville</small><b class="big">${esc(dash(g.label))}</b>
      <span>${done != null ? esc(numDash(done)) : DASH} / ${target != null ? esc(numDash(target)) : DASH} ${esc(dash(g.unite))}${rest != null ? ' · reste ' + esc(numDash(rest)) : ''}</span>
      <progress value="${done ?? 0}" max="${target || 1}" aria-label="Avancement de l’objectif d’ensemble"></progress>
      <span>État : ${esc(g.etat ? hierarchyState(g.etat) : DASH)} · Responsable : ${agentLink(g.agent)} · Zone : ${zoneLink(g.zone)} · Mesure : ${esc(mesureText(g.mesure))}</span>
      <small>${pct != null ? esc(progressPct(pct)) + ' · ' : ''}source ${esc(dash(g.source))}</small></article>
    <div class="cards">
      <div class="card"><small>Projets</small><b>${esc(countDash(c.projets))}</b></div>
      <div class="card"><small>Sous-projets</small><b>${esc(countDash(c.sousProjets))}</b></div>
      <div class="card"><small>Missions</small><b>${esc(countDash(c.missions))}</b></div>
      <div class="card"><small>Objectifs</small><b>${esc(countDash(c.objectifs))}</b></div>
      <div class="card"><small>Tâches</small><b>${esc(countDash(c.taches))}</b></div>
      <div class="card"><small>Sous-tâches</small><b>${esc(countDash(c.sousTaches))}</b></div>
    </div>
    <h3>Projets rattachés · ${esc(countDash((d.projects || []).length))}</h3>
    <div class="prodList">${(d.projects || []).map(p => `<button type="button" class="prodRow" data-fiche="project:${esc(p.id)}"><span class="prodTxt"><b>${esc(dash(p.label))}</b><small>${esc(hierarchyState(p.etat || p.statut))} · resp. ${esc(p.agent || DASH)} · mesure ${esc(mesureText(p.mesure))}${p.nbSousProjets != null ? ' · ' + esc(countDash(p.nbSousProjets)) + ' sous-projet(s)' : ''}</small></span></button>`).join('') || '<p class="muted">Aucun projet réel rattaché.</p>'}</div>`
}

function ficheProject(d) {
  const p = d.project || {}
  const sub = p.kind === 'sous-projet'
  const del = d.deliveries || []
  return `${ficheHead((sub ? 'Sous-projet · ' : 'Projet · ') + esc(dash(p.label)))}
    ${hierarchyNav({ goal: d.goal, project: d.root || (sub ? d.parent : p), subproject: sub ? p : null }, sub ? 'subproject' : 'project')}
    <article class="fact"><small>${sub ? 'Sous-projet réel' : 'Projet réel'} · ${esc(hierarchyState(p.statut))}</small><b>${esc(dash(p.label))}</b>
      <span>Budget ${esc(budgetDash(p.budget))} · avancement ${esc(progressPct(p.progression))} · échéance ${esc(dash(p.echeance))}</span>
      <span>État : ${esc(p.etat ? hierarchyState(p.etat) : DASH)} · Responsable : ${agentLink(p.agent)} · Mesure : ${esc(mesureText(p.mesure))}</span>
      <small>source ${esc(dash(p.source))}</small>
      ${p.zone ? `<span>Zone : ${p.zone.key ? `<button type="button" class="btn small ghost" data-fiche="zone:${esc(p.zone.key)}">${esc(zoneName(p.zone))}</button>` : esc(zoneName(p.zone))} ${esc(zoneMeta(p.zone))}</span>` : `<span>Zone : ${DASH}</span>`}
      ${p.details ? `<small>${esc(flattenDetails(p.details))}</small>` : ''}</article>
    <div class="bar">${goalLink(d.goal)}${d.parent ? projectLink(d.parent, '← ' + (d.parent.label || 'Projet parent')) : ''}</div>
    <h3>Sous-projets · ${esc(countDash((d.children || []).length))}</h3>
    <div class="prodList">${(d.children || []).map(x => `<button type="button" class="prodRow" data-fiche="project:${esc(x.id)}"><span class="prodTxt"><b>${esc(dash(x.label))}</b><small>${esc(hierarchyState(x.etat || x.statut))} · resp. ${esc(x.agent || DASH)} · mesure ${esc(mesureText(x.mesure))}${x.echeance ? ' · ' + esc(x.echeance) : ''}</small></span></button>`).join('') || '<p class="muted">Aucun sous-projet.</p>'}</div>
    <h3>Missions · ${esc(countDash((d.missions || []).length))}</h3>
    <div class="prodList">${(d.missions || []).map(m => `<button type="button" class="prodRow" data-fiche="mission:${esc(m.id)}"><span class="prodTxt"><b>${esc(dash(m.label))}</b><small>${esc(hierarchyState(m.etat || m.statut))} · resp. ${esc(m.agent || DASH)} · mesure ${esc(mesureText(m.mesure))}${m.bureau ? ' · bureau ' + esc(m.bureau) : ''}${m.fin ? ' · fin ' + esc(whenDash(m.fin)) : ''}</small></span></button>`).join('') || '<p class="muted">Aucune mission rattachée.</p>'}</div>
    <h3>Livraisons de ce projet · ${esc(countDash(del.length))}</h3>
    <div class="prodList">${del.length ? del.slice(0, 12).map(deliveryListRow).join('') : '<p class="muted">Aucune livraison rattachée.</p>'}</div>`
}

function ficheMission(d) {
  const m = d.mission || {}
  const del = d.deliveries || []
  const b = m.bureau ? { id: m.bureau, label: d.bureau?.label || m.bureau } : null
  return `${ficheHead('Mission · ' + esc(dash(m.label)))}
    ${hierarchyNav({ goal: d.goal, project: d.root || d.project, subproject: d.project?.kind === 'sous-projet' ? d.project : null, mission: null })}
    <article class="fact"><small>Mission réelle · ${esc(hierarchyState(m.statut))}</small><b>${esc(dash(m.label))}</b>
      <span>Début ${esc(m.debut ? whenDash(m.debut) : DASH)} · fin ${esc(m.fin ? whenDash(m.fin) : DASH)}</span>
      <span>Bureau : ${m.bureau ? `<button type="button" class="btn small ghost" data-fiche="bureau:${esc(m.bureau)}">${esc(b.label)}</button>` : DASH}${m.zone ? ` · Zone : <button type="button" class="btn small ghost" data-fiche="zone:${esc(m.zone.key)}">${esc(zoneName(m.zone))}</button>` : ''}</span>
      <span>État : ${esc(m.etat ? hierarchyState(m.etat) : DASH)} · Responsable : ${agentLink(m.agent)} · Mesure : ${esc(mesureText(m.mesure))}</span>
      <small>source ${esc(dash(m.source))}</small>
      ${m.resultat ? `<p class="rapport">${esc(m.resultat)}</p>` : ''}</article>
    <div class="bar">${goalLink(d.goal)}${projectLink(d.project, 'Projet')}${m.tache ? `<button type="button" class="btn small" data-fiche="task:${esc(m.tache)}">Tâche n°${esc(m.tache)}</button>` : ''}</div>
    <h3>Objectifs mesurables · ${esc(countDash((d.objectives || []).length))}</h3>
    <div class="prodList">${(d.objectives || []).map(o => {
      const rest = remainingCount(o.cible, o.atteint)
      return `<button type="button" class="prodRow" data-fiche="objective:${esc(o.id)}"><span class="prodNum"><b>${esc(numDash(o.atteint))}/${esc(numDash(o.cible))}</b><small>${esc(dash(o.unite))}</small></span><span class="prodTxt"><b>${esc(dash(o.label))}</b><small>reste ${esc(numDash(rest))} · ${esc(dash(o.source))}</small></span></button>`
    }).join('') || '<p class="muted">Aucun objectif mesurable.</p>'}</div>
    <h3>Tâches de la mission · ${esc(countDash((d.tasks || []).length))}</h3>
    <div class="prodList">${(d.tasks || []).map(w => `<button type="button" class="prodRow" data-fiche="task:${esc(w.tache)}"><span class="prodTxt"><b>${esc(dash(w.label))}</b><small>${esc(hierarchyState(w.etat))} · resp. ${esc(w.agent || DASH)}${w.zone ? ' · zone ' + esc(zoneName(w.zone)) : ''} · mesure ${esc(mesureText(w.mesure))}</small></span></button>`).join('') || '<p class="muted">Aucune tâche Édict rattachée à cette mission.</p>'}</div>
    <h3>Livraisons de cette mission · ${esc(countDash(del.length))}</h3>
    <div class="prodList">${del.length ? del.slice(0, 12).map(deliveryListRow).join('') : '<p class="muted">Aucune livraison rattachée.</p>'}</div>`
}

function ficheObjective(d) {
  const o = d.objective || {}
  const rest = remainingCount(o.cible, o.atteint)
  const m = d.mission || null
  return `${ficheHead('Objectif · ' + esc(dash(o.label)))}
    ${hierarchyNav({ goal: d.goal, project: d.root || d.project, subproject: d.project?.kind === 'sous-projet' ? d.project : null, mission: m }, 'objective')}
    <article class="fact"><small>Cible mesurable</small><b class="big">${esc(numDash(o.atteint))} / ${esc(numDash(o.cible))} ${esc(dash(o.unite))}</b>
      <span>Déjà atteint : ${esc(numDash(o.atteint))} · restant : ${esc(numDash(rest))}</span>
      <span>État : ${esc(o.etat ? hierarchyState(o.etat) : DASH)} · Responsable : ${agentLink(o.agent)} · Zone : ${zoneLink(o.zone)}</span>
      <span>Mesure : ${esc(mesureText(o.mesure) !== DASH ? mesureText(o.mesure) : `${numDash(o.atteint)} / ${numDash(o.cible)} ${dash(o.unite)}`)}</span>
      <small>source ${esc(dash(o.source))}</small></article>
    <div class="bar">${goalLink(d.goal)}${projectLink(d.project, 'Projet')}${missionLink(m, 'Mission')}</div>
    <h3>Tâches liées · ${esc(countDash((d.tasks || []).length))}</h3>
    <div class="prodList">${(d.tasks || []).map(w => `<button type="button" class="prodRow" data-fiche="task:${esc(w.tache)}"><span class="prodTxt"><b>${esc(dash(w.label))}</b><small>${esc(hierarchyState(w.etat))} · resp. ${esc(w.agent || DASH)} · mesure ${esc(mesureText(w.mesure))}</small></span></button>`).join('') || '<p class="muted">Aucune tâche Édict liée.</p>'}</div>`
}

function ficheSubtask(d) {
  const w = d.subtask || {}
  const z = d.zone || w.zone || null
  return `${ficheHead('Sous-tâche · ' + esc(dash(w.label)))}
    ${hierarchyNav({ goal: d.goal, project: d.root || d.project, subproject: d.project?.kind === 'sous-projet' ? d.project : null, mission: d.mission, objective: d.objective, task: d.task ? { id: d.task.id, tache: d.task.tache, label: d.task.label } : null }, 'subtask')}
    <article class="fact"><small>Unité de travail réelle · ${esc(hierarchyState(w.etat))}</small><b>${esc(dash(w.label))}</b>
      <span>Agent : ${d.agent?.id ? `<button type="button" class="btn small ghost" data-fiche="agent:${esc(d.agent.id)}">${esc(dash(d.agent.name))}</button>` : DASH} · Bureau : ${d.bureau?.id ? `<button type="button" class="btn small ghost" data-fiche="bureau:${esc(d.bureau.id)}">${esc(dash(d.bureau.label))}</button>` : esc(dash(w.bureau))}</span>
      <span>Début ${esc(w.debut ? whenDash(w.debut) : DASH)} · fin ${esc(w.fin ? whenDash(w.fin) : DASH)}</span>
      <span>${z?.key ? `<button type="button" class="btn small ghost" data-fiche="zone:${esc(z.key)}">${esc(zoneName(z))}</button>` : DASH}${w.source ? ` · <button type="button" class="btn small ghost" data-fiche="source:${esc(w.source)}">Source</button>` : ''}</span>
      <span>Mesure : ${esc(mesureText(w.mesure))}</span>
      ${w.resultat ? `<p class="rapport">${esc(w.resultat)}</p>` : ''}</article>
    <div class="bar">${d.task ? `<button type="button" class="btn small ghost" data-fiche="task:${esc(d.task.tache)}">Tâche n°${esc(d.task.tache)}</button>` : ''}${missionLink(d.mission, 'Mission')}${objectiveLink(d.objective, 'Objectif')}</div>
    <h3>Livraisons produites · ${esc(countDash((d.deliveries || []).length))}</h3>
    <div class="prodList">${(d.deliveries || []).length ? d.deliveries.map(deliveryListRow).join('') : '<p class="muted">Aucune livraison pour cette sous-tâche.</p>'}</div>`
}

function flattenDetails(details) {
  if (!details || typeof details !== 'object') return ''
  return Object.entries(details).filter(([, v]) => v != null && v !== '' && !Array.isArray(v) && typeof v !== 'object')
    .map(([k, v]) => k.replaceAll('_', ' ') + ' : ' + v).join(' · ')
}

function outboxSize(n) {
  if (!fin(n)) return DASH
  if (n < 1024) return n.toLocaleString('fr-FR') + ' o'
  if (n < 1024 * 1024) return (n / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Ko'
  return (n / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo'
}
function outboxFileCard(o, compact = false) {
  if (!o) return ''
  return `<article class="fact outboxCard"><small>Fichier OUTBOX réel${o.bureau_label ? ' · ' + esc(o.bureau_label) : ''}</small><b>${esc(dash(o.nom))}</b><span>${esc(outboxSize(o.taille))} · ${esc(dash(o.type))} · ${esc(whenDash(o.at))}${o.agent_nom ? ' · ' + esc(o.agent_nom) : ''}${o.tache != null ? ' · tâche n°' + esc(o.tache) : ''}</span><small class="mono">SHA-256 ${esc(dash(o.empreinte))}${o.existe === false ? ' · absent du disque' : ''}</small>
    <div class="bar"><button type="button" class="btn small" data-outbox-open="${esc(o.id)}">Ouvrir le fichier OUTBOX</button><a class="btn small ghost" href="${esc(o.download_url || ('/api/ville/outbox/fichier?id=' + o.id + '&download=1'))}" download>Télécharger</a></div></article>`
}
function outboxBlock(outbox, limit = 8) {
  const items = Array.isArray(outbox?.items) ? outbox.items : (Array.isArray(outbox) ? outbox : [])
  if (!items.length) return `<p class="muted">${esc(outbox?.message || 'Aucun fichier OUTBOX pour le moment.')}</p>`
  return `<div class="prodList">${items.slice(0, limit).map(o => outboxFileCard(o)).join('')}</div>`
}
function droitsPiecesBlock(droits) {
  if (!droits) return ''
  const pieces = Array.isArray(droits.pieces) ? droits.pieces : []
  const agents = Array.isArray(droits.agents) ? droits.agents : []
  if (!pieces.length && !agents.length) return ''
  return `<h3>Droits réels, postes et équipements</h3>
    <div class="prodList">${pieces.map(p => `<article class="fact"><small>Pièce · ${esc(dash(p.building))} / ${esc(dash(p.room))}</small><b>${esc(dash(p.label))}</b>
      <span>${(p.capacites || []).length ? p.capacites.map(c => `<span class="tag">${esc(c.label || c.outil)}</span>`).join(' ') : '<span class="muted">Aucun droit accordé</span>'}</span>
      <span>Objets porteurs : ${esc((p.objets || []).map(o => `${o.label || o.type} (${o.outil || DASH})`).join(' · ') || DASH)}</span>
      <span>Postes occupés : ${esc((p.postes || []).map(x => `${x.agent_nom || x.agent} (${x.poste || DASH})`).join(' · ') || DASH)}</span>
      <div class="bar"><button type="button" class="btn small ghost" data-open-pieces="${esc(p.id)}">Ouvrir la pièce, ses objets et son OUTBOX</button></div></article>`).join('')}</div>
    ${agents.length ? `<p class="muted">Agents du bureau : ${esc(agents.map(a => `${a.name} — ${a.poste ? (a.piece_label || a.piece) + ' · ' + ((a.droits || []).join(', ') || 'aucun droit') : 'sans poste (aucune exécution)'}`).join(' · '))}</p>` : ''}`
}

function ficheDelivery(d, atlasData) {
  const x = d.delivery || {}
  const v = deliveryView(x)
  const z = x.zone || {}, s = x.source || {}
  const c = x.contenu && typeof x.contenu === 'object' ? x.contenu : null
  const mission = c?.kind === 'livrable-mission'
  return `<div class="ficheHead"><button type="button" class="btn small ghost" data-fiche-back>${ficheState.stack.length > 1 ? '← Retour' : '← Ville'}</button><h2>Livraison · ${esc(v.zone)}</h2><button type="button" class="btn small ghost" data-fiche-close aria-label="Fermer">Fermer ×</button></div>
    ${chainHtml(x)}
    <article class="fact"><small>Mesure livrée</small><b class="big">${esc(valueDash(x.value, x.unit))}</b><span>Thème ${esc(dash(x.theme))} · mesurée le ${esc(whenDash(x.measuredAt))} · écrite le ${esc(whenDash(x.writtenAt))}</span><small class="mono">${esc(dash(x.id))}</small></article>
    <div class="prodLinks facts">
      ${linkBtn('agent', x.agent?.id, x.agent?.name || x.agent?.id || DASH, 'agent')}
      ${linkBtn('bureau', x.bureau?.id, x.bureau?.label || x.bureau?.id || DASH, 'bureau')}
      ${linkBtn('task', x.task?.id != null ? String(x.task.id) : '', x.task ? 'Tâche n°' + x.task.id + (x.task.titre ? ' · ' + x.task.titre : '') : DASH, 'tâche')}
      ${linkBtn('zone', z.key, zoneName(z), 'zone')}
      ${linkBtn('source', s.key, sourceName(s), 'source')}
      <div><small>Destination</small><b>${esc(v.zone)}</b><span>${esc(zoneMeta(z))} · fichier ${esc(dash(x.fichier))}</span></div>
    </div>
    <article><small>Source · URL</small><p>${sourceLinks(s.url)}</p><small>${esc([s.file, s.licence, s.releve ? 'relevé ' + s.releve : ''].filter(Boolean).join(' · ') || DASH)}</small></article>
    ${mission ? `<article class="fact"><small>Livrable produit par le modèle</small><b>${esc(dash(c.titre))}</b><small>Agent ${esc(dash(c.agent))} · modèle ${esc(dash(c.modele))} · tâche agent n°${esc(dash(c.tache_agent))}</small><small>Coût modèle ${esc(c.cout_modele == null ? DASH : countDash(c.cout_modele))} ₳ · écriture OUTBOX ${esc(c.cout_livraison == null ? DASH : countDash(c.cout_livraison))} ₳ · total ${esc(countDash(c.cout_total))} ₳</small><small>Outils réels : ${esc((Array.isArray(c.outils) ? c.outils : []).map(o => `${o.connector} ${o.ok ? 'ok' : 'échec'}`).join(' · ') || DASH)}</small>${c.extrait ? `<small>Extrait du modèle : ${esc(String(c.extrait).slice(0, 180))}</small>` : ''}</article>` : (x.contenu ? `<article><small>Contenu enregistré</small><p class="mono">${esc(Object.entries(x.contenu).map(([k, val]) => k.replaceAll('_', ' ') + ' : ' + (val && typeof val === 'object' ? JSON.stringify(val) : String(val))).join(' · '))}</p></article>` : '')}
    <div class="bar">
      ${x.task?.id != null ? `<button type="button" class="btn small ghost" data-ordre-open="${esc(x.task.id)}">Ouvrir la mission n°${esc(x.task.id)} · tâches et livrables</button>` : ''}
      ${x.agent?.id ? `<button type="button" class="btn small" data-open-ville-agent="${esc(x.agent.id)}">Ouvrir le fil de ${esc(x.agent.name || x.agent.id)}</button>` : ''}
      ${x.bureau?.id ? `<button type="button" class="btn small ghost" data-visit-bureau="${esc(x.bureau.id)}">Visiter le bureau en ville</button>` : ''}
    </div>
    ${outboxFileCard(x.outbox)}
    ${atlasBlock(x, atlasData || {})}`
}

function ficheAgent(d) {
  const a = d.agent || {}
  const hs = Array.isArray(d.hierarchies) ? d.hierarchies : []
  return `<div class="ficheHead"><button type="button" class="btn small ghost" data-fiche-back>${ficheState.stack.length > 1 ? '← Retour' : '← Ville'}</button><h2>Agent · ${esc(dash(a.name))}</h2><button type="button" class="btn small ghost" data-fiche-close aria-label="Fermer">Fermer ×</button></div>
    ${hierarchyNav(d.hierarchie)}
    <article class="fact"><small>Rôle</small><b>${esc(dash(a.role))}</b><span>${esc(dash(a.bureau?.label))} · ${esc(prodStateLabels[a.status] || dash(a.status))} · ${esc(dash(a.lastAction))}${a.lastAt ? ' · ' + esc(whenDash(a.lastAt)) : ''}</span>${a.lastResult ? `<small>Dernier résultat : ${esc(a.lastResult)}</small>` : ''}</article>
    ${d.droits ? `<article class="fact"><small>Poste et droits réels</small><b>${esc(d.droits.poste ? (d.droits.piece_label || d.droits.piece) + (d.droits.poste.label ? ' · ' + d.droits.poste.label : '') : 'Sans poste')}</b><span>${d.droits.poste ? 'Outils autorisés : ' + esc((d.droits.droits || []).join(', ') || 'aucun') : 'Aucun poste : aucune exécution autorisée'}</span></article>` : ''}
    <div class="bar">
      ${a.bureau?.id ? `<button type="button" class="btn small" data-fiche="bureau:${esc(a.bureau.id)}">Bureau ${esc(a.bureau.label || a.bureau.id)}</button>` : ''}
      ${a.id ? `<button type="button" class="btn small ghost" data-open-ville-agent="${esc(a.id)}">Ouvrir son fil</button>` : ''}
      ${a.id ? `<button type="button" class="btn small ghost" data-focus-agent="${esc(a.id)}">Voir dans la ville</button>` : ''}
    </div>
    ${d.droits ? `<h3>Droits de la pièce</h3>${droitsPiecesBlock({ pieces: d.droits.piece ? [{ label: d.droits.piece_label || d.droits.piece, building: '', room: '', capacites: (d.droits.droits || []).map(o => ({ outil: o, label: o })), objets: [], postes: [] }] : [] })}` : ''}
    ${hs.length > 1 ? `<details class="fact"><summary>Autres missions réelles de l’agent · ${esc(countDash(hs.length - 1))}</summary>${hs.slice(1, 6).map(h => hierarchyNav(h)).join('')}</details>` : ''}
    <h3>Fichiers OUTBOX de l'agent</h3>
    ${outboxBlock(d.outbox, 6)}
    <h3>Livraisons produites · ${esc(countDash(d.count))}</h3>
    <div class="prodList">${(d.deliveries || []).length ? d.deliveries.map(deliveryListRow).join('') : '<p class="muted">Aucune livraison pour cet agent.</p>'}</div>`
}

function ficheBureau(d) {
  const b = d.bureau || {}
  return `<div class="ficheHead"><button type="button" class="btn small ghost" data-fiche-back>${ficheState.stack.length > 1 ? '← Retour' : '← Ville'}</button><h2>Bureau · ${esc(dash(b.label))}</h2><button type="button" class="btn small ghost" data-fiche-close aria-label="Fermer">Fermer ×</button></div>
    <article class="fact"><small>Lieu</small><b>${esc(dash(b.building))}${b.room ? ' · ' + esc(b.room) : ''}</b><span>${esc(dash(b.mission))}</span><small>${esc(dash(b.id))}</small></article>
    <div class="bar">${b.id ? `<button type="button" class="btn small" data-visit-bureau="${esc(b.id)}">Visiter le bureau en ville</button>` : ''}<button type="button" class="btn small ghost" data-open-pieces="">Pièces, postes et OUTBOX</button></div>
    ${droitsPiecesBlock(d.droits)}
    <h3>OUTBOX du bureau</h3>
    ${outboxBlock(d.outbox, 8)}
    <h3>Agents du bureau · ${esc(countDash((d.agents || []).length))}</h3>
    <div class="prodChips">${(d.agents || []).map(a => `<button type="button" class="chip prodCount" data-fiche="agent:${esc(a.id)}"><b>${esc(countDash(a.count))}</b> ${esc(dash(a.name))}<small>${esc(dash(a.role))}</small></button>`).join('') || '<span class="muted">Aucun agent producteur.</span>'}</div>
    <h3>Livraisons produites · ${esc(countDash(d.count))}</h3>
    <div class="prodList">${(d.deliveries || []).length ? d.deliveries.map(deliveryListRow).join('') : '<p class="muted">Aucune livraison ATLAS pour ce bureau.</p>'}</div>`
}

function ficheZone(d) {
  const z = d.zone || {}
  return `<div class="ficheHead"><button type="button" class="btn small ghost" data-fiche-back>${ficheState.stack.length > 1 ? '← Retour' : '← Ville'}</button><h2>Zone · ${esc(zoneName(z))}</h2><button type="button" class="btn small ghost" data-fiche-close aria-label="Fermer">Fermer ×</button></div>
    <article class="fact"><small>Zone</small><b>${esc(zoneName(z))}</b><span>${esc(zoneMeta(z))}</span><small>Contour : ${z.hasContour ? esc(numDash(z.geometryPoints)) + ' points' : 'aucun contour livré'}</small>${z.contourSource?.url ? `<small><a href="${esc(z.contourSource.url)}" target="_blank" rel="noopener noreferrer">source du contour ↗</a> · ${esc(dash(z.contourSource.dataset))} ${esc(dash(z.contourSource.level))}</small>` : ''}</article>
    <h3>Agents de cette zone · ${esc(countDash((d.agents || []).length))}</h3>
    <div class="prodChips">${(d.agents || []).map(a => `<button type="button" class="chip prodCount" data-fiche="agent:${esc(a.id)}"><b>${esc(countDash(a.count))}</b> ${esc(dash(a.name))}<small>${esc(dash(a.role))}${a.bureau?.label ? ' · ' + esc(a.bureau.label) : ''}</small></button>`).join('') || '<span class="muted">Aucun agent lié pour le moment.</span>'}</div>
    <h3>Bureaux de cette zone · ${esc(countDash((d.bureaux || []).length))}</h3>
    <div class="prodChips">${(d.bureaux || []).map(b => `<button type="button" class="chip prodCount" data-fiche="bureau:${esc(b.id)}"><b>${esc(countDash(b.count))}</b> ${esc(dash(b.label))}<small>${esc(countDash((b.agents || []).length))} agent(s)</small></button>`).join('') || '<span class="muted">Aucun bureau lié pour le moment.</span>'}</div>
    <h3>Mesures de cette zone · ${esc(countDash((d.measures || []).length))}</h3>
    <div class="prodList">${(d.deliveries || []).length ? d.deliveries.map(deliveryListRow).join('') : `<p class="muted">${esc(d.message || 'Aucune mesure pour le moment.')}</p>`}</div>`
}

function ficheSource(d) {
  const s = d.source || {}
  return `<div class="ficheHead"><button type="button" class="btn small ghost" data-fiche-back>${ficheState.stack.length > 1 ? '← Retour' : '← Ville'}</button><h2>Source · ${esc(sourceName(s))}</h2><button type="button" class="btn small ghost" data-fiche-close aria-label="Fermer">Fermer ×</button></div>
    <article class="fact"><small>Source réelle</small><b>${esc(sourceName(s))}</b><span>${esc(dash(s.dataset))} · ${esc(dash(s.licence))}${s.releve ? ' · relevé ' + esc(s.releve) : ''}</span><p>${sourceLinks(s.url)}</p><small>${esc(countDash(d.count))} livraison(s) · ${Object.entries(s.themes || {}).map(([k, n]) => esc(k) + ' ' + esc(countDash(n))).join(' · ') || DASH} · ${esc(countDash(s.zones))} zone(s)</small></article>
    <h3>Livraisons produites · ${esc(countDash(d.count))}</h3>
    <div class="prodList">${(d.deliveries || []).length ? d.deliveries.map(deliveryListRow).join('') : '<p class="muted">Aucune livraison pour cette source.</p>'}</div>`
}

function ficheTask(d) {
  const t = d.task || {}
  const h = d.hierarchie || {}
  const w = d.work || {}
  const sub = d.subtasks || []
  return `${ficheHead('Tâche n°' + esc(dash(t.id)) + ' · ' + esc(dash(t.titre)))}
    ${hierarchyNav({ goal: h.goal, project: h.project, subproject: h.subproject, mission: h.mission, objective: h.objective }, 'task')}
    <article class="fact"><small>État réel · ${esc(etatLabels[t.etat] || hierarchyState(t.etat))}</small><b>${esc(dash(t.titre))}</b><span>auteur ${esc(dash(t.auteur))} · créée ${esc(whenDash(t.cree))} · mise à jour ${esc(whenDash(t.maj))}</span>
      <span>Responsable : ${agentLink(w.agent)} · Bureau : ${w.bureau ? `<button type="button" class="btn small ghost" data-fiche="bureau:${esc(w.bureau)}">${esc(w.bureau)}</button>` : DASH} · Zone : ${zoneLink(w.zone)}</span>
      <span>Mesure : ${esc(mesureText(w.mesure))}</span>
      <small>mission ${esc(dash(h.mission?.label))} · objectif ${esc(dash(h.objective?.label))}</small></article>
    <div class="bar">${goalLink(h.goal)}${projectLink(h.project, 'Projet')}${missionLink(h.mission, 'Mission')}${objectiveLink(h.objective, 'Objectif')}</div>
    ${t.rapport ? `<div class="rapport">${esc(t.rapport)}</div>` : ''}
    <h3>Sous-tâches réelles · ${esc(countDash(sub.length))}</h3>
    <div class="prodList">${sub.length ? sub.map(w => `<button type="button" class="prodRow" data-fiche="subtask:${esc(w.id)}"><span class="prodTxt"><b>${esc(dash(w.label))}</b><small>${esc(hierarchyState(w.etat))} · ${esc(dash(w.agent))}${w.bureau ? ' · bureau ' + esc(w.bureau) : ''} · mesure ${esc(mesureText(w.mesure))}${w.fin ? ' · fin ' + esc(whenDash(w.fin)) : ''}</small></span></button>`).join('') : '<p class="muted">Aucune sous-tâche planifiée pour cette tâche.</p>'}</div>
    <h3>Livraisons de cette tâche · ${esc(countDash(d.count))}</h3>
    <div class="prodList">${(d.deliveries || []).length ? d.deliveries.map(deliveryListRow).join('') : `<p class="muted">${esc(d.message || 'Aucune livraison pour cette tâche.')}</p>`}</div>`
}

function ficheHtmlFor(kind, d) {
  if (kind === 'delivery') return ficheDelivery(d, ficheState.atlas)
  if (kind === 'agent') return ficheAgent(d)
  if (kind === 'bureau') return ficheBureau(d)
  if (kind === 'zone') return ficheZone(d)
  if (kind === 'source') return ficheSource(d)
  if (kind === 'task') return ficheTask(d)
  if (kind === 'goal') return ficheGoal(d)
  if (kind === 'project' || kind === 'subproject') return ficheProject(d)
  if (kind === 'mission') return ficheMission(d)
  if (kind === 'objective') return ficheObjective(d)
  if (kind === 'subtask') return ficheSubtask(d)
  return `<p class="muted">Type de fiche inconnu : ${esc(kind)}</p>`
}

// Rendu d'une fiche à l'intérieur de l'écran unique, sans dialogue concurrent.
// depth = position dans le chemin de retour (1 = première fiche de l'onglet).
export function renderEcranFiche(kind, data, atlas, depth = 1, embedded = false) {
  const prevStack = ficheState.stack, prevAtlas = ficheState.atlas, prevData = ficheState.data
  ficheState.stack = Array.from({ length: Math.max(1, depth) }, (_, i) => ({ kind: 'x', id: String(i) }))
  ficheState.atlas = atlas || null
  ficheState.data = data || {}
  let html = ''
  try { html = ficheHtmlFor(kind, data || {}) } finally {
    ficheState.stack = prevStack; ficheState.atlas = prevAtlas; ficheState.data = prevData
  }
  // Dans l'écran unique, le chemin de retour est déjà celui de l'écran : pas de second bouton retour ni de second Fermer.
  if (embedded) html = html.replace(/^<div class="ficheHead">[\s\S]*?<\/div>/, '')
  return html
}

// ── Atelier de production intégré (dialogue dans le jeu, pas une page séparée) ──
const prodState = { dlg: null, body: null, prod: null, error: '', loading: false, lastOk: 0, snaps: [], timer: null, ageTimer: null }
const REFRESH_MS = 5000

function clientRate() {
  const now = Date.now()
  const snaps = prodState.snaps.filter(s => fin(s.total) && now - s.t <= 5 * 60000)
  if (snaps.length < 2) return null
  const first = snaps[0], last = snaps[snaps.length - 1]
  const ms = last.t - first.t
  const diff = last.total - first.total
  if (ms < 15000 || diff <= 0) return null
  return { perMinute: diff / (ms / 60000), deliveries: diff, minutes: ms / 60000 }
}
function stoppedSince(last) {
  const d = asDate(last)
  if (!d) return null
  const ms = Date.now() - d.getTime()
  if (!Number.isFinite(ms)) return null
  const m = Math.floor(ms / 60000)
  if (m < 5) return null
  if (m < 60) return `à l'arrêt depuis ${m} min`
  const h = Math.floor(m / 60), r = m % 60
  if (h < 48) return `à l'arrêt depuis ${h} h${r ? ' ' + r + ' min' : ''}`
  return `à l'arrêt depuis ${Math.floor(h / 24)} j`
}
function statusText() {
  if (prodState.error && prodState.prod) return `Connexion interrompue · dernière lecture à ${clock(prodState.lastOk) || DASH} (${utcClock(prodState.lastOk) || DASH})`
  if (prodState.error) return `Lecture impossible : ${prodState.error}`
  if (!prodState.prod) return 'Lecture de la production…'
  return `Mis à jour à ${clock(Date.now())} · actualisation automatique toutes les 8 s`
}
function cardHtml(label, value, sub) {
  return `<article class="card"><small>${esc(label)}</small><strong>${esc(value)}</strong><span>${sub}</span></article>`
}
function renderCards(p) {
  const total = fin(p.total) ? numDash(p.total) : DASH
  const measured = p.rate && fin(p.rate.perMinute) ? p.rate : clientRate()
  const r = measured && measured.perMinute > 0 ? measured : null
  const stopped = !r ? stoppedSince(p.lastDeliveredAt) : null
  const rateValue = r ? `${numDash(r.perMinute)} livraison/min` : stopped ? '0 livraison/min' : DASH
  const rateSub = r ? `sur ${numDash(r.minutes)} min · ${numDash(r.deliveries)} livraison(s)` : stopped || (fin(p.total) && p.total === 0 ? 'aucune livraison enregistrée' : 'mesure en cours sur les dernières minutes')
  const d = p.discovery
  const pm = fin(d?.pendingMeasures) ? numDash(d.pendingMeasures) : DASH
  const pz = fin(d?.pendingZones) ? numDash(d.pendingZones) : DASH
  const pt = fin(d?.pendingThemes) ? numDash(d.pendingThemes) : DASH
  const lc = p.lastCycle && p.lastCycle.id != null ? p.lastCycle : null
  return cardHtml('Livraisons livrées', total, p.lastDeliveredAt ? `dernière livraison ${ageSpan(p.lastDeliveredAt)}` : 'aucune livraison datée')
    + cardHtml('Débit mesuré', rateValue, esc(rateSub))
    + cardHtml('File restante', pm !== DASH ? `${esc(pm)} mesures` : DASH, d ? `${esc(pz)} zone(s) · ${esc(pt)} thème(s)${d.next?.title ? ' · prochain : ' + esc(d.next.title) : ''}` : 'découverte indisponible')
    + cardHtml('Dernier cycle', lc ? `n°${esc(lc.id)}` : DASH, lc ? [ageSpan(lc.at, 'heure inconnue'), `${numDash(lc.deliveries)} livraison(s)`, `${numDash(lc.incidents)} incident(s)`].join(' · ') : 'aucun cycle enregistré')
}
function lastDeliveryLine(d, { withButton = true } = {}) {
  if (!d) return ''
  const v = deliveryView(d)
  return `<div class="last"><small>Dernière livraison</small><b>${esc(v.zone)} <span class="muted">· ${esc(typeLabel(d.zone?.type))}</span></b><span>${esc(v.theme)} · <b>${esc(v.value)}</b></span><small>${esc(v.source)}${d.writtenAt ? ' · ' + ageSpan(d.writtenAt) : ''}</small>${withButton ? `<button type="button" class="btn small ghost" data-fiche="delivery:${esc(v.id)}">Fiche ATLAS</button>` : ''}</div>`
}
function renderWork(p) {
  const w = p.working || {}
  const tasks = Array.isArray(w.openTasks) ? w.openTasks : []
  const agents = Array.isArray(w.agents) ? w.agents : []
  const lc = p.lastCycle
  const parts = []
  for (const t of tasks) {
    parts.push(`<article class="work">
      <div class="workHead"><button type="button" class="btn small ghost" data-fiche="task:${esc(t.id)}"><b>Tâche n°${esc(dash(t.id))} · ${esc(dash(t.titre))}</b></button><span class="tag">${esc(etatLabels[t.etat] || dash(t.etat))}</span></div>
      <small>mise à jour ${ageSpan(t.maj)}${t.auteur ? ' · auteur ' + esc(t.auteur) : ''}</small>
      <ol class="trace">${(t.roles || []).map(r => `<li class="${r.latest && r.latest.ok === 0 ? 'ko' : 'ok'}">${r.bureau?.id ? `<button type="button" class="chip" data-fiche="bureau:${esc(r.bureau.id)}">${esc(dash(r.bureau.label))}</button>` : `<b>${esc(dash(r.bureau?.label))}</b>`} · ${esc(dash(r.titre))}${r.latest ? ' — ' + esc(String(r.latest.detail || r.latest.action || DASH).slice(0, 180)) : ' — en attente'}</li>`).join('') || (t.latest ? `<li>${esc(dash(t.latest.name))} · ${esc(dash(t.latest.detail))}</li>` : '<li>En attente de la première étape.</li>')}</ol>
    </article>`)
  }
  for (const a of agents) {
    const agent = a.agent || {}
    parts.push(`<article class="work">
      <div class="workHead"><button type="button" class="btn small ghost" data-fiche="agent:${esc(agent.id)}"><b>${esc(dash(agent.name))}</b></button><span class="tag ${esc(a.status || '')}">${esc(prodStateLabels[a.status] || dash(a.status))}${a.live ? ' · en direct' : ''}</span></div>
      <small>${a.bureau?.id ? `<button type="button" class="chip" data-fiche="bureau:${esc(a.bureau.id)}">${esc(dash(a.bureau.label))}</button>` : esc(dash(a.bureau?.label))}${agent.role ? ' · ' + esc(agent.role) : ''}${a.at ? ' · ' + ageSpan(a.at) : ''}</small>
      <p class="action"><b>${esc(dash(a.action))}</b>${a.detail ? ' — ' + esc(String(a.detail).slice(0, 220)) : ''}</p>
      ${(a.task || a.zone) ? `<div class="chips">${a.task ? `<button type="button" class="chip" data-fiche="task:${esc(a.task.id)}">Tâche n°${esc(a.task.id)} · ${esc(dash(a.task.titre))}</button>` : ''}${a.zone ? `<button type="button" class="chip" data-fiche="zone:${esc(a.zone.key)}">${esc(zoneName(a.zone))} · ${esc(typeLabel(a.zone.type))}</button>` : ''}</div>` : ''}
      ${lastDeliveryLine(a.lastDelivery)}
    </article>`)
  }
  return parts.length ? `<div class="grid">${parts.join('')}</div>` : `<p class="muted">${lc && lc.id != null ? `Personne ne travaille en ce moment. Dernier cycle : n°${esc(lc.id)} ${ageSpan(lc.at, '')}.` : 'Aucune activité enregistrée pour le moment.'}</p>`
}
function renderAgents(p) {
  const bureaux = (Array.isArray(p.bureaux) ? p.bureaux : []).filter(b => fin(b.count) && b.count > 0)
  const agents = Array.isArray(p.agents) ? p.agents : []
  if (!bureaux.length) return '<p class="muted">Aucune livraison par bureau pour le moment.</p>'
  return `<div class="grid">${bureaux.map(b => {
    const people = agents.filter(a => a.bureau?.id === b.id && fin(a.count) && a.count > 0)
    return `<article class="bureau">
      <div class="workHead"><button type="button" class="btn small ghost" data-fiche="bureau:${esc(b.id)}"><b>${esc(dash(b.label || b.id))}</b></button><span class="tag">${esc(numDash(b.count))} livraison(s)</span></div>
      <small>${people.length} agent(s) producteur(s)</small>
      ${people.map(a => `<div class="agentRow"><button type="button" class="btn small ghost" data-fiche="agent:${esc(a.id)}"><b>${esc(dash(a.name || a.id))}</b></button><small>${esc(dash(a.role))}${a.lastAt ? ' · dernière action ' + ageSpan(a.lastAt) : ''}</small>${lastDeliveryLine(a.lastDelivery)}</div>`).join('')}
    </article>`
  }).join('')}</div>`
}
function rowHtml(d) {
  const v = deliveryView(d)
  const layerUrl = d.atlas?.layerUrl || ''
  return `<article class="row" data-id="${esc(v.id)}">
    <div class="rowMain">
      <div class="rowZone"><b>${esc(v.zone)}</b><small>${esc(v.zoneMeta)}</small></div>
      <div class="rowMid"><span class="theme">${esc(v.theme)}</span><small>${esc(v.agent)} · ${esc(v.bureau)}</small></div>
    </div>
    <div class="rowMeasure"><b>${esc(numDash(d.value))}</b><small>${esc(dash(d.unit))}</small><small${d.measuredAt ? ` title="UTC : ${esc(utcClock(d.measuredAt) || DASH)}"` : ''}>${d.measuredAt ? 'mesuré le ' + esc(whenDash(d.measuredAt)) : 'date inconnue'}</small><small>écrit ${ageSpan(d.writtenAt)}</small></div>
    <div class="rowActions">
      <button type="button" class="btn small" data-fiche="delivery:${esc(v.id)}">Fiche ATLAS</button>
      ${layerUrl ? `<a class="btn small ghost" href="${esc(layerUrl)}" target="_blank" rel="noopener noreferrer">Calque ATLAS ↗</a>` : ''}
    </div>
  </article>`
}
function renderProductionBody() {
  const p = prodState.prod
  let html = `<header class="top"><div class="topRow"><button type="button" class="btn ghost" data-prod-close>← Ville</button><h1>Production ATLAS <small>en direct</small></h1><button type="button" class="btn" id="prodRefresh">Actualiser</button></div><p class="status${prodState.error ? ' err' : ''}" id="status" role="status">${esc(statusText())}</p></header>`
  if (!p) {
    html += prodState.error ? '<p class="muted">La production ne répond pas pour le moment.</p>' : '<p class="muted">Lecture de la production…</p>'
    return html
  }
  html += `<section class="cards" aria-label="Chiffres du moment">${renderCards(p)}</section>
    <section class="block" aria-label="Travail en cours"><h2>En ce moment</h2>${renderWork(p)}</section>
    <section class="block" aria-label="Agents et bureaux"><h2>Agents et bureaux</h2>${renderAgents(p)}</section>
    <section class="block" aria-label="Dernières livraisons"><div class="blockHead"><h2>Dernières livraisons</h2><span class="muted">${(p.recent || []).length} dernières sur ${esc(numDash(p.total))} livraison(s)</span></div><div class="feed">${(p.recent || []).length ? p.recent.map(rowHtml).join('') : '<p class="muted">Aucune livraison pour le moment.</p>'}</div></section>
    <section class="block" aria-label="OUTBOX des bureaux"><div class="blockHead"><h2>OUTBOX des bureaux</h2><span class="muted">${esc(countDash(p.outbox?.total))} fichier(s) réel(s) sur disque</span></div>${outboxBlock(p.outbox, 8)}<div class="bar"><button type="button" class="btn small ghost" data-open-pieces="">Toutes les pièces et l'OUTBOX</button></div></section>`
  return html
}
async function refreshProductionDialog(force = false) {
  if (prodState.loading && !force) return
  prodState.loading = true
  try {
    const r = await fetch('/api/ville/edict/production', { cache: 'no-store' })
    if (!r.ok) throw Error('HTTP ' + r.status)
    const p = await r.json()
    if (!p || typeof p !== 'object' || p.ok === false) throw Error(p?.error || 'réponse illisible')
    prodState.prod = p
    prodState.error = ''
    prodState.lastOk = Date.now()
    const now = Date.now()
    prodState.snaps.push({ t: now, total: fin(p.total) ? p.total : null })
    prodState.snaps = prodState.snaps.filter(s => now - s.t <= 5 * 60000)
  } catch (e) { prodState.error = String(e?.message || e) }
  prodState.loading = false
  paintProduction()
}
function paintProduction() {
  if (!prodState.body) return
  const keep = prodState.body.scrollTop
  prodState.body.innerHTML = renderProductionBody()
  prodState.body.scrollTop = keep
}
export function openProduction() {
  dispatchEcran({ tab: 'production' })
}

// Résumé compact intégré dans l'onglet « Données » de la ville.
export function productionSummaryHtml(p) {
  if (!p) return '<p class="muted">Lecture de la production en direct…</p>'
  const w = p.working || {}
  const tasks = Array.isArray(w.openTasks) ? w.openTasks : []
  const agents = Array.isArray(w.agents) ? w.agents : []
  const recent = Array.isArray(p.recent) ? p.recent : []
  const cycles = p.lastCycle && p.lastCycle.id != null ? p.lastCycle : null
  return `<div class="cards">
    <div class="card"><small>Livraisons</small><b>${esc(numDash(p.total))}</b></div>
    <div class="card"><small>Agents producteurs</small><b>${esc(numDash(p.counts?.agents ?? null))}</b></div>
    <div class="card"><small>Bureaux</small><b>${esc(numDash(p.counts?.bureaux ?? null))}</b></div>
    <div class="card"><small>Zones livrées</small><b>${esc(numDash(p.counts?.zones ?? null))}</b></div>
    <div class="card"><small>Sources</small><b>${esc(numDash(p.counts?.sources ?? null))}</b></div>
    <div class="card"><small>Tâches</small><b>${esc(numDash(p.counts?.tasks ?? null))}</b></div>
  </div>
  ${cycles ? `<div class="goal"><small>Dernier cycle${cycles.id != null ? ' n°' + esc(cycles.id) : ''} · ${esc(clockDash(cycles.at))}</small><b>${esc(numDash(cycles.deliveries))} livraison(s)${cycles.incidents ? ' · ' + esc(numDash(cycles.incidents)) + ' incident(s)' : ''}</b></div>` : ''}
  <h3>En ce moment · ${tasks.length + agents.length}</h3>
  ${tasks.map(t => `<article class="prodWork"><button type="button" class="chip" data-fiche="task:${esc(t.id)}">Tâche n°${esc(t.id)} · ${esc(dash(t.titre))}</button><small>${esc(etatLabels[t.etat] || dash(t.etat))}${t.zone ? ' · ' + esc(zoneName(t.zone)) : ''}</small>${(t.roles || []).slice(0, 3).map(r => `<small>${r.bureau?.id ? `<button type="button" class="chip" data-fiche="bureau:${esc(r.bureau.id)}">${esc(dash(r.bureau.label))}</button>` : ''} ${esc(dash(r.titre))}${r.latest ? ' — ' + esc(String(r.latest.detail || r.latest.action || DASH).slice(0, 120)) : ' — en attente'}</small>`).join('')}</article>`).join('')}
  ${agents.slice(0, 6).map(a => `<article class="prodWork"><div class="taskHead"><button type="button" class="chip" data-fiche="agent:${esc(a.agent?.id)}">${esc(dash(a.agent?.name))}</button><span class="tag">${esc(prodStateLabels[a.status] || dash(a.status))}</span></div><small>${esc(dash(a.bureau?.label))} · ${esc(dash(a.action))}${a.at ? ' · ' + esc(clockDash(a.at)) : ''}</small><p>${esc(dash(a.detail))}</p><div class="prodInline">${a.task ? `<button type="button" class="chip" data-fiche="task:${esc(a.task.id)}">Tâche n°${esc(a.task.id)} · ${esc(dash(a.task.titre))}</button>` : ''}${a.zone ? `<button type="button" class="chip" data-fiche="zone:${esc(a.zone.key)}">${esc(zoneName(a.zone))}</button>` : ''}${a.lastDelivery ? `<button type="button" class="chip" data-fiche="delivery:${esc(a.lastDelivery.id)}">Dernière : ${esc(valueDash(a.lastDelivery.value, a.lastDelivery.unit))}</button>` : ''}</div></article>`).join('') || (tasks.length ? '' : '<p class="muted">Aucun agent actif sur les 2 dernières minutes.</p>')}
  <h3>Dernières livraisons · ${recent.length}</h3>
  <div class="stack">${recent.slice(0, 8).map(liveDeliveryButton).join('') || '<p class="muted">Aucune livraison pour le moment.</p>'}</div>
  <h3>OUTBOX des bureaux · ${esc(countDash(p.outbox?.total))} fichier(s)</h3>
  ${outboxBlock(p.outbox, 6)}`
}

function tickAges() {
  if (typeof document === 'undefined') return
  document.querySelectorAll('[data-age]').forEach(node => {
    const d = asDate(node.dataset.age)
    const text = d ? age(Date.now() - d.getTime()) : null
    if (text && node.textContent !== text) node.textContent = text
  })
}

// Délégation unique pour toutes les fiches, la fiche ATLAS et les raccords au jeu.
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-fiche]')
    if (open) {
      const raw = open.dataset.fiche || ''
      const i = raw.indexOf(':')
      if (i > 0) {
        if (open.closest('#ecranAir')) return
        openFiche(raw.slice(0, i), raw.slice(i + 1), { push: Boolean(open.closest('#fiche')) })
      }
      return
    }
    if (open?.closest('#ecranAir')) return
    if (e.target.closest('[data-fiche-back]') || e.target.closest('[data-fiche-close]')) { window.dispatchEvent(new CustomEvent('ecran-close')); return }
    if (e.target.closest('[data-atlas-focus]')) {
      ficheState.body?.querySelector('#ficheAtlas')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      return
    }
    const fil = e.target.closest('[data-open-ville-agent]')
    if (fil) { window.dispatchEvent(new CustomEvent('open-ville', { detail: { personnage: fil.dataset.openVilleAgent } })); return }
    const visit = e.target.closest('[data-visit-bureau]')
    if (visit) { window.dispatchEvent(new CustomEvent('visit-office', { detail: { bureauId: visit.dataset.visitBureau } })); return }
    const focus = e.target.closest('[data-focus-agent]')
    if (focus) { window.dispatchEvent(new CustomEvent('focus-agent', { detail: { id: focus.dataset.focusAgent } })); return }
    if (e.target.closest('#prodRefresh')) { refreshProductionDialog(true); return }
  })
}
