// Production ATLAS en direct : lit uniquement /api/ville/edict/production et /atlas.
// Aucun chiffre inventé : un champ absent s'affiche « — », jamais 0, NaN ou undefined.
const app = document.getElementById('app')
const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const num = v => fin(v) ? v.toLocaleString('fr-FR') : null
const asDate = t => { if (t == null) return null; const d = new Date(t); return Number.isFinite(d.getTime()) ? d : null }
// Heure locale du visiteur avec son fuseau ; l'UTC reste lisible en infobulle ou à côté.
const tzShort = d => {
  try { return new Intl.DateTimeFormat('fr-FR', { timeZoneName: 'short' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value || '' } catch { return '' }
}
const clock = t => { const d = asDate(t); return d ? [d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }), tzShort(d)].filter(Boolean).join(' ') : null }
const utcClock = t => { const d = asDate(t); return d ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }) + ' UTC' : null }
const fullTime = t => { const d = asDate(t); return d ? [d.toLocaleString('fr-FR'), tzShort(d)].filter(Boolean).join(' ') : null }
function age(ms) {
  if (!Number.isFinite(ms)) return null
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 5) return "à l'instant"
  if (s < 60) return `il y a ${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `il y a ${m} min`
  const h = Math.round(m / 60)
  if (h < 48) return `il y a ${h} h`
  return `il y a ${Math.round(h / 24)} j`
}
const ageOf = t => { const d = asDate(t); return d ? age(Date.now() - d.getTime()) : null }
const ageSpan = (t, text) => {
  const d = asDate(t)
  if (!d) return esc(text || '—')
  return `<span data-age="${esc(d.toISOString())}">${esc(ageOf(d) || '—')}</span>`
}
const typeLabels = { region: 'région', province: 'province', departement: 'département', country: 'pays', ville: 'ville', scope: 'ville' }
const typeLabel = t => typeLabels[String(t || '').toLowerCase()] || String(t || 'zone')
const zoneMeta = z => [typeLabel(z?.type), z?.country || null, z?.code && String(z.code) !== String(z.country) ? z.code : null].filter(Boolean).join(' · ')
const etatLabels = { recue: 'reçue', planifiee: 'planifiée', en_revue: 'en revue', rejetee: 'rejetée', distribuee: 'distribuée', en_cours: 'en cours', bloquee: 'bloquée', terminee: 'terminée' }
const stateLabels = { ready: 'disponible', working: 'en cours', done: 'a fini', blocked: 'bloqué' }
const sourceName = s => s?.name || s?.dataset || s?.key || 'source inconnue'
const zoneName = z => z?.title || z?.label || z?.key || 'zone inconnue'

const state = { prod: null, error: '', loading: false, lastOk: 0, snaps: [], detailId: null, detail: null, sections: {} }

app.innerHTML = `
<header class="top">
  <div class="topRow">
    <a class="btn ghost" href="/">← Ville</a>
    <h1>Production ATLAS <small>en direct</small></h1>
    <button type="button" class="btn" id="refresh">Actualiser</button>
  </div>
  <p class="status" id="status" role="status">Lecture de la production…</p>
</header>
<section class="cards" aria-label="Chiffres du moment">
  <article class="card" id="cardTotal"><small>Livraisons livrées</small><strong>—</strong><span></span></article>
  <article class="card" id="cardRate"><small>Débit mesuré</small><strong>—</strong><span></span></article>
  <article class="card" id="cardQueue"><small>File restante</small><strong>—</strong><span></span></article>
  <article class="card" id="cardCycle"><small>Dernier cycle</small><strong>—</strong><span></span></article>
</section>
<section class="block" aria-label="Travail en cours">
  <h2>En ce moment</h2>
  <div id="work"></div>
</section>
<section class="block" aria-label="Agents et bureaux">
  <h2>Agents et bureaux</h2>
  <div id="agents"></div>
</section>
<section class="block" aria-label="Dernières livraisons">
  <div class="blockHead"><h2>Dernières livraisons</h2><span class="muted" id="feedNote"></span></div>
  <div id="feed" class="feed"></div>
</section>
<dialog id="fiche" aria-label="Fiche de livraison ATLAS"><div id="ficheBody"></div></dialog>`

const el = id => document.getElementById(id)

function setSection(id, sig, html) {
  if (state.sections[id] === sig) return
  state.sections[id] = sig
  el(id).innerHTML = html
}
function setCard(id, value, subHtml, label) {
  const sig = JSON.stringify([value, subHtml, label])
  const c = el(id)
  if (c.dataset.sig === sig) return
  c.dataset.sig = sig
  c.innerHTML = `<small>${esc(label)}</small><strong>${esc(value)}</strong><span>${subHtml}</span>`
}

function clientRate() {
  const now = Date.now()
  const snaps = state.snaps.filter(s => fin(s.total) && now - s.t <= 5 * 60000)
  if (snaps.length < 2) return null
  const first = snaps[0], last = snaps[snaps.length - 1]
  const ms = last.t - first.t
  const diff = last.total - first.total
  if (ms < 15000 || diff <= 0) return null
  return { perMinute: diff / (ms / 60000), deliveries: diff, minutes: ms / 60000 }
}

function statusText() {
  if (state.error && state.prod) return `Connexion interrompue · dernière lecture à ${clock(state.lastOk) || '—'} (${utcClock(state.lastOk) || '—'})`
  if (state.error) return `Lecture impossible : ${state.error}`
  if (!state.prod) return 'Lecture de la production…'
  return `Mis à jour à ${clock(Date.now())} · actualisation automatique toutes les 8 s`
}

// Durée réelle d'arrêt depuis la dernière livraison ; null tant qu'on n'a pas dépassé
// la fenêtre de mesure du débit (5 min) ou sans date connue.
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

function renderCards(p) {
  const total = fin(p.total) ? num(p.total) : null
  setCard('cardTotal', total || '—',
    p.lastDeliveredAt ? `dernière livraison ${ageSpan(p.lastDeliveredAt)}` : 'aucune livraison datée',
    'Livraisons livrées')
  const measured = p.rate && fin(p.rate.perMinute) ? p.rate : clientRate()
  const r = measured && measured.perMinute > 0 ? measured : null
  const stopped = !r ? stoppedSince(p.lastDeliveredAt) : null
  const rateValue = r ? `${num(r.perMinute)} livraison/min` : stopped ? '0 livraison/min' : '—'
  const rateSub = r
    ? `sur ${num(r.minutes) ?? '—'} min · ${num(r.deliveries) ?? '—'} livraison(s)`
    : stopped || (fin(p.total) && p.total === 0 ? 'aucune livraison enregistrée' : 'mesure en cours sur les dernières minutes')
  setCard('cardRate', rateValue, rateSub, 'Débit mesuré')
  const d = p.discovery
  const pm = fin(d?.pendingMeasures) ? num(d.pendingMeasures) : null
  const pz = fin(d?.pendingZones) ? num(d.pendingZones) : null
  const pt = fin(d?.pendingThemes) ? num(d.pendingThemes) : null
  setCard('cardQueue', pm != null ? `${pm} mesures` : '—',
    d ? `${pz ?? '—'} zone(s) · ${pt ?? '—'} thème(s)${d.next?.title ? ' · prochain : ' + esc(d.next.title) : ''}` : 'découverte indisponible',
    'File restante')
  const lc = p.lastCycle && p.lastCycle.id != null ? p.lastCycle : null
  setCard('cardCycle', lc ? `n°${esc(lc.id)}` : '—',
    lc ? [ageSpan(lc.at, 'heure inconnue'), `${num(lc.deliveries) ?? '—'} livraison(s)`, `${num(lc.incidents) ?? '—'} incident(s)`].join(' · ') : 'aucun cycle enregistré',
    'Dernier cycle')
  el('cardCycle').title = lc ? 'Dernier cycle en UTC : ' + (utcClock(lc.at) || 'heure inconnue') : ''
  el('cardTotal').title = p.lastDeliveredAt ? 'Dernière livraison en UTC : ' + (utcClock(p.lastDeliveredAt) || 'heure inconnue') : ''
}

function lastDeliveryLine(d, { withButton = true } = {}) {
  if (!d) return ''
  const z = d.zone || {}
  return `<div class="last">
    <small>Dernière livraison</small>
    <b>${esc(zoneName(z))} <span class="muted">· ${esc(typeLabel(z.type))}</span></b>
    <span>${esc(d.theme || 'thème inconnu')} · <b>${esc(num(d.value) ?? '—')} ${esc(d.unit || '')}</b></span>
    <small>${esc(sourceName(d.source))}${d.writtenAt ? ' · ' + ageSpan(d.writtenAt) : ''}</small>
    ${withButton ? `<button type="button" class="btn small ghost" data-open="${esc(d.id)}">Fiche ATLAS</button>` : ''}
  </div>`
}

function renderWork(p) {
  const w = p.working || {}
  const tasks = Array.isArray(w.openTasks) ? w.openTasks : []
  const agents = Array.isArray(w.agents) ? w.agents : []
  const lc = p.lastCycle
  const parts = []
  for (const t of tasks) {
    parts.push(`<article class="work">
      <div class="workHead"><b>Tâche n°${esc(t.id)} · ${esc(t.titre || 'sans titre')}</b><span class="tag">${esc(etatLabels[t.etat] || t.etat || 'état inconnu')}</span></div>
      <small>mise à jour ${ageSpan(t.maj)}${t.auteur ? ' · auteur ' + esc(t.auteur) : ''}${t.zone ? ' · ' + esc(zoneName(t.zone)) + ' (' + esc(typeLabel(t.zone.type)) + ')' : ''}</small>
      <ol class="trace">${(t.roles || []).map(r => `<li class="${r.latest && r.latest.ok === 0 ? 'ko' : 'ok'}"><b>${esc(r.name)}</b>${r.bureau?.label ? ' · ' + esc(r.bureau.label) : ''} · ${esc(r.titre || '')}${r.latest ? ' — ' + esc(String(r.latest.detail || r.latest.action || '').slice(0, 220)) : ' — en attente'}</li>`).join('') || (t.latest ? `<li>${esc(t.latest.name)} · ${esc(String(t.latest.detail || '').slice(0, 220))}</li>` : '<li>En attente de la première étape.</li>')}</ol>
    </article>`)
  }
  for (const a of agents) {
    const agent = a.agent || {}
    parts.push(`<article class="work">
      <div class="workHead"><b>${esc(agent.name || 'agent inconnu')}</b><span class="tag ${esc(a.status || '')}">${esc(stateLabels[a.status] || a.status || 'état inconnu')}${a.live ? ' · en direct' : ''}</span></div>
      <small>${esc(a.bureau?.label || 'bureau inconnu')}${agent.role ? ' · ' + esc(agent.role) : ''}${a.at ? ' · ' + ageSpan(a.at) : ''}</small>
      <p class="action"><b>${esc(a.action || 'action inconnue')}</b>${a.detail ? ' — ' + esc(String(a.detail).slice(0, 260)) : ''}</p>
      ${(a.task || a.zone) ? `<div class="chips">${a.task ? `<span class="chip">Tâche n°${esc(a.task.id)} · ${esc(a.task.titre || '')}</span>` : ''}${a.zone ? `<span class="chip">${esc(zoneName(a.zone))} · ${esc(typeLabel(a.zone.type))}</span>` : ''}</div>` : ''}
      ${lastDeliveryLine(a.lastDelivery)}
    </article>`)
  }
  const html = parts.length
    ? `<div class="grid">${parts.join('')}</div>`
    : `<p class="muted">${lc && lc.id != null ? `Personne ne travaille en ce moment. Dernier cycle : n°${esc(lc.id)} ${ageSpan(lc.at, '')}.` : 'Aucune activité enregistrée pour le moment.'}</p>`
  setSection('work', JSON.stringify([tasks, agents, lc?.id ?? null]), html)
}

function renderAgents(p) {
  const bureaux = (Array.isArray(p.bureaux) ? p.bureaux : []).filter(b => fin(b.count) && b.count > 0)
  const agents = Array.isArray(p.agents) ? p.agents : []
  if (!bureaux.length) {
    setSection('agents', 'empty', '<p class="muted">Aucune livraison par bureau pour le moment.</p>')
    return
  }
  const cards = bureaux.map(b => {
    const people = agents.filter(a => a.bureau?.id === b.id && fin(a.count) && a.count > 0)
    return `<article class="bureau">
      <div class="workHead"><b>${esc(b.label || b.id)}</b><span class="tag">${num(b.count)} livraison(s)</span></div>
      <small>${people.length} agent(s) producteur(s)</small>
      ${people.map(a => `<div class="agentRow">
        <div class="agentName"><b>${esc(a.name || a.id)}</b><small>${esc(a.role || '')}${a.lastAt ? ' · dernière action ' + ageSpan(a.lastAt) : ''}</small></div>
        ${lastDeliveryLine(a.lastDelivery)}
      </div>`).join('')}
    </article>`
  }).join('')
  setSection('agents', JSON.stringify(bureaux.map(b => [b.id, b.count, agents.filter(a => a.bureau?.id === b.id).map(a => [a.id, a.count, a.lastDelivery?.id || null])])), `<div class="grid">${cards}</div>`)
}

function rowHtml(d, layerUrl) {
  const z = d.zone || {}
  const agent = d.agent || {}, bureau = d.bureau || {}
  return `<article class="row" data-id="${esc(d.id)}">
    <div class="rowMain">
      <div class="rowZone"><b>${esc(zoneName(z))}</b><small>${esc(zoneMeta(z))}</small></div>
      <div class="rowMid"><span class="theme">${esc(d.theme || 'thème inconnu')}</span><small>${esc(agent.name || 'agent inconnu')} · ${esc(bureau.label || 'bureau inconnu')}</small></div>
    </div>
    <div class="rowMeasure"><b>${esc(num(d.value) ?? '—')}</b><small>${esc(d.unit || '')}</small><small${d.measuredAt ? ` title="UTC : ${esc(utcClock(d.measuredAt) || '—')}"` : ''}>${d.measuredAt ? 'mesuré le ' + esc(fullTime(d.measuredAt) || '—') : 'date inconnue'}</small><small>écrit ${ageSpan(d.writtenAt)}</small></div>
    <div class="rowActions">
      <button type="button" class="btn small" data-open="${esc(d.id)}">Fiche ATLAS</button>
      ${layerUrl ? `<a class="btn small ghost" href="${esc(layerUrl)}" target="_blank" rel="noopener noreferrer">Calque ATLAS ↗</a>` : ''}
    </div>
  </article>`
}

function renderFeed(p) {
  const recent = Array.isArray(p.recent) ? p.recent : []
  const feed = el('feed')
  const note = el('feedNote')
  const noteText = recent.length ? `${recent.length} dernières sur ${num(p.total) ?? '—'} livraison(s)` : ''
  if (note.textContent !== noteText) note.textContent = noteText
  if (!recent.length) {
    if (state.sections.feed !== 'empty') { state.sections.feed = 'empty'; feed.innerHTML = '<p class="muted">Aucune livraison pour le moment.</p>' }
    return
  }
  const sig = JSON.stringify(recent.map(d => [d.id, d.value, d.unit, d.theme, d.zone?.title, d.zone?.type, d.zone?.country, d.agent?.name, d.bureau?.label, d.writtenAt, d.atlas?.layerUrl]))
  if (state.sections.feed === sig) return
  state.sections.feed = sig
  const beforeH = feed.scrollHeight
  const feedAbove = feed.getBoundingClientRect().top < 0
  // Le flux garde un nombre fixe de lignes : sa hauteur ne change pas quand de nouvelles
  // livraisons s'ajoutent en tête. On ancre la première ligne visible par son identifiant
  // et on la remet à la même hauteur à l'écran après le rendu.
  const anchor = feedAbove ? [...feed.children].find(r => r.getBoundingClientRect().bottom > 0) : null
  const anchorId = anchor?.dataset.id || ''
  const anchorTop = anchor ? anchor.getBoundingClientRect().top : null
  feed.innerHTML = recent.map(d => rowHtml(d, d.atlas?.layerUrl || '')).join('')
  const delta = feed.scrollHeight - beforeH
  const same = anchorId ? [...feed.children].find(r => r.dataset.id === anchorId) : null
  if (same && anchorTop != null) {
    const drift = same.getBoundingClientRect().top - anchorTop
    if (Math.abs(drift) > 0.5) window.scrollBy(0, drift)
  } else if (delta && feedAbove) window.scrollBy(0, delta)
}

function render() {
  const p = state.prod
  el('status').textContent = statusText()
  el('status').title = state.lastOk ? 'Heure UTC : ' + (utcClock(state.lastOk) || '—') : ''
  el('status').classList.toggle('err', Boolean(state.error))
  if (!p) {
    if (state.error) {
      setSection('work', 'err', '<p class="muted">La production ne répond pas pour le moment.</p>')
      setSection('agents', 'err', '')
      setSection('feed', 'err', '')
      el('feedNote').textContent = ''
    }
    return
  }
  renderCards(p)
  renderWork(p)
  renderAgents(p)
  renderFeed(p)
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
  if (!rings.length || !Number.isFinite(minX)) return ''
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
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contour ATLAS de la zone"><path d="${path}" fill="#2f7f86" fill-opacity="0.72" stroke="#a8f2db" stroke-width="0.9" fill-rule="evenodd"/></svg><small>Aperçu ${num(drawn)} points dessinés sur ${num(total)} reçus.</small>`
}

function sourceLinks(url) {
  if (!url) return '<p class="muted">Aucune URL de source enregistrée.</p>'
  return String(url).split(/\s*;\s*/).filter(Boolean).map(u => {
    const href = /^https?:\/\//.test(u) ? u : u
    return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(u)} ↗</a>`
  }).join(' ')
}

function renderFiche() {
  const box = el('ficheBody')
  const d = state.detail
  const close = '<div class="ficheHead"><h2>Fiche de livraison ATLAS</h2><button type="button" class="btn ghost" data-close>Fermer ×</button></div>'
  if (!d || d.loading) { box.innerHTML = close + '<p class="muted">Lecture de la fiche…</p>'; return }
  if (d.error) { box.innerHTML = close + `<p class="errline">Fiche indisponible : ${esc(d.error)}</p>`; return }
  const x = d.delivery, z = x.zone || {}, s = x.source || {}, at = d.atlas
  const hasContour = Boolean(z.hasContour)
  let atlasHtml = ''
  // Calque en cache mais pipeline momentanément indisponible : la livraison peut manquer
  // dans cette dernière lecture sans que ce soit un écart. On le dit sans alerter à tort.
  const layerPending = Boolean(at && !at.noContour && !at.inLayer && at.layer?.stale)
  if (d.atlasError) atlasHtml = `<p class="errline">Audit ATLAS indisponible : ${esc(d.atlasError)}</p>`
  else if (at) {
    if (at.noContour) atlasHtml += `<p class="okline">Zone sans contour (position seule) : absente du calque dessiné ; audit noContour, aucun contour livré.</p>`
    else if (layerPending) atlasHtml += `<p class="muted">Calque ATLAS en cours d'actualisation${at.layer?.readAt ? ' (dernière lecture ' + esc(fullTime(at.layer.readAt) || clock(at.layer.readAt) || '—') + ')' : ''} : cette livraison n'y figure pas encore. L'audit ATLAS sera complet à la prochaine lecture.</p>`
    else atlasHtml += `<p class="${at.same ? 'okline' : 'errline'}">${at.same ? 'Identique au calque ATLAS' : 'Écart avec le calque ATLAS'} · ${num(at.layer?.count ?? null) ?? '—'} entrées dans le calque · géométrie embarquée : ${at.layer?.embedsGeometry ? 'oui' : 'non'}</p>`
    if (!layerPending) atlasHtml += `<ul class="checks">${(at.checks || []).map(c => `<li class="${c.ok ? 'ok' : 'ko'}"><b>${esc(c.field)}</b> — Idle City : ${esc(c.local ?? '—')} · ATLAS : ${esc(c.atlas ?? '—')} ${c.ok ? '✓' : '✗'}</li>`).join('')}</ul>`
    const g = at.geometry
    if (g) {
      if (g.ok === false) atlasHtml += `<p class="errline">${esc(g.error || 'Contour indisponible')}</p>`
      else if (!g.available) atlasHtml += `<p class="muted">${esc(g.message || 'Aucun contour livré pour cette zone.')}</p>`
      else {
        atlasHtml += `<p class="${g.same ? 'okline' : 'errline'}">Contour reçu : ${num(g.points) ?? '—'} points · Idle City : ${num(z.geometryPoints) ?? '—'} · ${g.same ? 'identique' : 'écart'}</p>`
        atlasHtml += `<ul class="checks">${(g.checks || []).map(c => `<li class="${c.ok ? 'ok' : 'ko'}"><b>${esc(c.field)}</b> — ${esc(c.local ?? '—')} / ${esc(c.atlas ?? '—')} ${c.ok ? '✓' : '✗'}</li>`).join('')}</ul>`
        atlasHtml += mapSvg(g.geometry)
      }
    }
  }
  const layerUrl = at?.layer?.url || x.atlas?.layerUrl || ''
  const geometryUrl = hasContour ? (at?.geometryUrl || x.atlas?.geometryUrl || '') : ''
  box.innerHTML = `${close}
    <article class="fact">
      <small>Mesure</small><b class="big">${esc(num(x.value) ?? '—')} ${esc(x.unit || '')}</b>
      <span>Thème ${esc(x.theme || 'inconnu')} · mesurée le ${esc(fullTime(x.measuredAt) || '—')} · écrite le ${esc(fullTime(x.writtenAt) || '—')}</span>
      <small class="mono">${esc(x.id)}</small>
    </article>
    <div class="facts">
      <div><small>Zone</small><b>${esc(zoneName(z))}</b><span>${esc(zoneMeta(z))}</span></div>
      <div><small>Agent</small><b>${esc(x.agent?.name || x.agent?.id || '—')}</b><span>${esc(x.agent?.role || '')}</span></div>
      <div><small>Bureau</small><b>${esc(x.bureau?.label || x.bureau?.id || '—')}</b></div>
      <div><small>Tâche</small><b>${x.task ? 'n°' + esc(x.task.id) : 'non liée'}</b><span>${esc(x.task?.titre || '')}</span></div>
    </div>
    <article>
      <small>Source</small>
      <p>${sourceLinks(s.url)}</p>
      <small>${esc([s.name, s.dataset, s.file, s.licence].filter(Boolean).join(' · '))}</small>
    </article>
    <article class="atlas">
      <h3>Calque et contour ATLAS</h3>
      ${atlasHtml || '<p class="muted">Audit non demandé.</p>'}
      <div class="bar">
        ${layerUrl ? `<a class="btn small ghost" href="${esc(layerUrl)}" target="_blank" rel="noopener noreferrer">Calque ATLAS ↗</a>` : ''}
        ${geometryUrl ? `<a class="btn small ghost" href="${esc(geometryUrl)}" target="_blank" rel="noopener noreferrer">Contour ATLAS ↗</a>` : ''}
      </div>
    </article>`
}

async function openFiche(id) {
  const dlg = el('fiche')
  state.detailId = id
  state.detail = { loading: true }
  renderFiche()
  if (!dlg.open) dlg.showModal()
  try {
    const r = await fetch('/api/ville/edict/production?kind=delivery&id=' + encodeURIComponent(id), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || j.ok === false) throw Error(j.error || ('HTTP ' + r.status))
    const delivery = j.delivery
    const hasContour = Boolean(delivery.zone?.hasContour)
    let atlas = null, atlasError = ''
    try {
      const ar = await fetch('/api/ville/edict/atlas?id=' + encodeURIComponent(id) + (hasContour ? '&geometry=1' : ''), { cache: 'no-store' })
      atlas = await ar.json().catch(() => ({}))
      if (!ar.ok || atlas.ok === false) atlasError = atlas.error || ('HTTP ' + ar.status)
    } catch (e) { atlasError = String(e?.message || e) }
    if (state.detailId !== id) return
    state.detail = { loading: false, delivery, atlas, atlasError }
    renderFiche()
  } catch (e) {
    if (state.detailId !== id) return
    state.detail = { loading: false, error: String(e?.message || e) }
    renderFiche()
  }
}

async function refresh(force = false) {
  if (state.loading && !force) return
  state.loading = true
  try {
    const r = await fetch('/api/ville/edict/production', { cache: 'no-store' })
    if (!r.ok) throw Error('HTTP ' + r.status)
    const p = await r.json()
    if (!p || typeof p !== 'object' || p.ok === false) throw Error(p?.error || 'réponse illisible')
    state.prod = p
    state.error = ''
    state.lastOk = Date.now()
    const now = Date.now()
    state.snaps.push({ t: now, total: fin(p.total) ? p.total : null })
    state.snaps = state.snaps.filter(s => now - s.t <= 5 * 60000)
  } catch (e) { state.error = String(e?.message || e) }
  state.loading = false
  render()
}

function tickAges() {
  document.querySelectorAll('[data-age]').forEach(node => {
    const d = asDate(node.dataset.age)
    const text = d ? age(Date.now() - d.getTime()) : null
    if (text && node.textContent !== text) node.textContent = text
  })
}

document.addEventListener('click', e => {
  const open = e.target.closest('[data-open]')
  if (open) { openFiche(open.dataset.open); return }
  if (e.target.closest('[data-close]')) { el('fiche').close(); return }
  if (e.target.closest('#refresh')) { refresh(true) }
})
const dlg = el('fiche')
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
dlg.addEventListener('close', () => { state.detailId = null; state.detail = null; el('ficheBody').innerHTML = '' })

setInterval(tickAges, 1000)
setInterval(() => { if (!document.hidden) refresh() }, 8000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
refresh(true)
