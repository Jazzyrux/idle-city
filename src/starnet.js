// Écrans StarNet intégrés à la ville : chaque onglet lit sa route réelle /api/starnet/*.
export const SCREENS = [
  ['Vue d’ensemble', '/', 'Statut complet du service (bureaux, revenu mesuré, objectif, monde, plan).'],
  ['Monde', '/world', 'Vision monde : macro, source, acquisition, modèle local, revenu mesuré.'],
  ['Objectif', '/goal', 'Cible 10 000 000 USD observés et progression mesurée.'],
  ['Bureaux', '/offices', 'Bureaux StarNet : acquisition, source, nuit, marketing, analytics, commerce.'],
  ['Armées', '/armies', 'Unités pays, équipes d’intégration et annuaire des registres.'],
  ['Factions', '/factions', 'Factions persistées, rôles, JARVIS et blocages.'],
  ['Équipage', '/crew', 'Roster réel du harness : héros, cellules, rôles, unités, équipes.'],
  ['Carte', '/map', 'Points réels des bureaux, armées, entités et villes de référence.'],
  ['Systèmes', '/systems', 'Inventaire des modules, tests, aires et modèles.'],
  ['Chantier', '/chantier', 'Inventaire StarNet et matrice des responsabilités.'],
  ['Production', '/production', 'Tableau de bord de production par bâtiment et étage.'],
  ['Feuille de route', '/roadmap', 'Feuille de route ATLAS / StarNet.'],
  ['Cité', '/city', 'Snapshot de la cité des cellules StarNet.'],
  ['Cockpit ATLAS', '/atlas/cockpit', 'Espaces, sources, capacités, missions et livrables Idle recoupés.'],
  ['Runtime', '/runtime', 'État de la base runtime du planificateur.'],
  ['Intel', '/intel', 'Villes de référence et couche intel.'],
  ['Plateforme', '/platform', 'Registre de plateforme : modules, aires, modèles, registres.'],
  ['Ask monde', '/ask', 'Réponse sourcée sur le monde, sans invention.'],
  ['Ask cité', '/city/ask', 'Réponse sourcée sur la cité.'],
]
const ASK = new Set(['/ask', '/city/ask'])
const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const num = v => typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('fr-FR') : v

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v) }
function scalar(v) { return v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v) }
function value(v) {
  if (scalar(v)) return esc(v === null ? '—' : v === true ? 'oui' : v === false ? 'non' : num(v))
  if (Array.isArray(v)) {
    if (!v.length) return '<small>Liste vide</small>'
    if (v.every(scalar)) return v.map(x => '<span class="tag">' + value(x) + '</span>').join('')
    return v.slice(0, 80).map((x, i) => '<details><summary>#' + (i + 1) + ' · ' + esc(summaryOf(x)) + '</summary><div>' + value(x) + '</div></details>').join('') +
      (v.length > 80 ? '<p><small>' + (v.length - 80) + ' entrées supplémentaires non affichées.</small></p>' : '')
  }
  const entries = Object.entries(v).filter(([, x]) => x !== undefined)
  return '<dl>' + entries.map(([k, x]) => '<dt><small>' + esc(k.replaceAll('_', ' ')) + '</small></dt><dd>' + value(x) + '</dd>').join('') + '</dl>'
}
function summaryOf(x) {
  if (!isObj(x)) return String(x)
  return String(x.label || x.name || x.id || x.title || x.key || x.source || x.country || 'élément')
}
function cards(obj) {
  const scalars = Object.entries(obj).filter(([, v]) => scalar(v))
  if (!scalars.length) return ''
  return '<div class="grid">' + scalars.map(([k, v]) =>
    '<div class="card"><small>' + esc(k.replaceAll('_', ' ')) + '</small><strong>' + value(v) + '</strong></div>'
  ).join('') + '</div>'
}
function rowsFromArray(arr, cols) {
  if (!Array.isArray(arr) || !arr.length) return '<p>Aucune entrée.</p>'
  const keys = cols || [...new Set(arr.slice(0, 40).flatMap(x => isObj(x) ? Object.keys(x).filter(k => scalar(x[k])) : []))].slice(0, 8)
  const list = arr.slice(0, 100)
  if (!keys.length) return value(list)
  return '<div class="scroll"><table><thead><tr>' + keys.map(k => '<th>' + esc(k.replaceAll('_', ' ')) + '</th>').join('') + '</tr></thead><tbody>' +
    list.map(x => '<tr>' + keys.map(k => '<td>' + value(x?.[k]) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>' + (arr.length > 100 ? '<p><small>' + (arr.length - 100) + ' lignes supplémentaires non affichées.</small></p>' : '')
}
function blockers(list) {
  if (!Array.isArray(list) || !list.length) return ''
  return '<article class="blocker"><h3>Blocages mesurés</h3>' + list.map(b =>
    '<p><b>' + esc(b.source || 'source') + '</b> · ' + esc(b.reason || b.message || b) + (b.count ? ' <span class="tag">' + num(b.count) + '</span>' : '') + '</p>'
  ).join('') + '</article>'
}
function mapView(data) {
  const pts = (data.points || []).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon))
  if (!pts.length) return '<p>Aucun point localisé.</p>'
  const dots = pts.slice(0, 600).map(p => {
    const x = (p.lon + 180) / 360 * 600, y = (90 - p.lat) / 180 * 300
    const color = p.category === 'armies' ? '#8ff0d0' : p.category === 'offices' ? '#ffd27d' : p.category === 'intel' ? '#8fb9ff' : '#ff9db5'
    return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.4" fill="' + color + '"><title>' + esc((p.name || p.id) + ' · ' + (p.category || 'point') + ' · ' + p.lat + ', ' + p.lon) + '</title></circle>'
  }).join('')
  return '<article><h2>Carte réelle · ' + num(data.totals?.located) + ' points localisés</h2>' +
    '<svg class="map" viewBox="0 0 600 300" role="img" aria-label="Points StarNet sur le monde">' +
    '<path d="M0 150H600M300 0V300" stroke="#1d3744" stroke-width="1"/>' + dots + '</svg>' +
    '<p><small>Chaque point vient de la réponse /api/starnet/map (lat, lon, base de position). Les coordonnées ne sont pas saisies à la main.</small></p></article>'
}
function askResult(data) {
  return '<article><h2>Question</h2><p>' + esc(data.question || '—') + '</p>' +
    (data.asOf ? '<p><small>À la date ' + esc(data.asOf) + '</small></p>' : '') +
    '<p class="answer">' + esc(data.answer || data.message || 'Aucune réponse.') + '</p>' +
    (Array.isArray(data.sources) && data.sources.length ? '<h3>Sources</h3>' + value(data.sources) : '') +
    (Array.isArray(data.choices) && data.choices.length ? '<h3>Questions possibles</h3>' + value(data.choices) : '') +
    '</article><details><summary>Réponse complète</summary><div><pre>' + esc(JSON.stringify(data, null, 2)) + '</pre></div></details>'
}
function viewData(route, data) {
  if (route === '/map') {
    return mapView(data) + '<article><h2>Catégories</h2>' + value(data.categories || {}) + '</article>' + blockers(data.blockers) +
      '<article><h2>Points</h2>' + rowsFromArray(data.points || [], ['name', 'category', 'country', 'lat', 'lon', 'positionBasis', 'source']) + '</article>' +
      '<details><summary>Réponse complète /api/starnet/map</summary><div><pre>' + esc(JSON.stringify(data, null, 2)) + '</pre></div></details>'
  }
  if (route === '/roadmap') {
    const phases = data.phases || []
    return '<article><h2>' + esc(data.label || 'Feuille de route') + '</h2><p>' + esc(data.source?.warning || '') + '</p>' +
      '<p><small>Version ' + esc(data.version) + ' · ' + esc(data.asOf) + ' · ' + esc(data.status) + '</small></p></article>' +
      (data.principles ? '<article><h2>Principes</h2><ul>' + data.principles.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul></article>' : '') +
      phases.map(p => '<article><h2>' + esc(p.label || p.id) + '</h2><p>' + esc(p.window || '') + ' · ' + esc(p.gate || '') + '</p>' +
        (p.actions || []).map(a => '<details><summary>' + esc(a.label || a.id) + ' · ' + esc(a.status || '') + '</summary><div>' +
          '<p>' + esc(a.owner || '') + ' · ' + esc(a.acceptance || '') + '</p>' + (a.endpoint ? '<p><code>' + esc(a.endpoint) + '</code></p>' : '') + '</div></details>').join('') +
        '</article>').join('') +
      '<details><summary>Réponse complète /api/starnet/roadmap</summary><div><pre>' + esc(JSON.stringify(data, null, 2)) + '</pre></div></details>'
  }
  if (route === '/city/ask' || route === '/ask') return askResult(data)
  const { blockers: _b, ...rest } = data
  let html = ''
  if (isObj(data)) html += cards(rest)
  html += blockers(data.blockers)
  const entries = isObj(rest) ? Object.entries(rest).filter(([k, v]) => !scalar(v) && k !== 'blockers') : [['réponse', rest]]
  for (const [k, v] of entries) {
    if (k === 'source' && isObj(v)) continue
    if (Array.isArray(v)) html += '<article><h2>' + esc(k.replaceAll('_', ' ')) + ' · ' + num(v.length) + '</h2>' + rowsFromArray(v) + '</article>'
    else if (isObj(v)) {
      const nestedScalars = Object.entries(v).filter(([, x]) => scalar(x))
      const nestedComplex = Object.entries(v).filter(([, x]) => !scalar(x))
      html += '<article><h2>' + esc(k.replaceAll('_', ' ')) + '</h2>' +
        (nestedScalars.length ? cards(v) : '') +
        nestedComplex.map(([nk, nv]) => '<details><summary>' + esc(nk.replaceAll('_', ' ')) + (Array.isArray(nv) ? ' · ' + num(nv.length) : '') + '</summary><div>' +
          (Array.isArray(nv) ? rowsFromArray(nv) : value(nv)) + '</div></details>').join('') + '</article>'
    } else html += '<article><h2>' + esc(k) + '</h2><p>' + value(v) + '</p></article>'
  }
  if (!html) html = '<article>' + value(data) + '</article>'
  return html + '<details><summary>Réponse complète ' + esc('/api/starnet' + route) + '</summary><div><pre>' + esc(JSON.stringify(data, null, 2)) + '</pre></div></details>'
}

export function mountStarNet(container) {
  if (!container) return
  let current = 0
  container.innerHTML = '<nav class="stabs" aria-label="Écrans StarNet"></nav><p class="muted" role="status"></p><section class="sview" aria-live="polite"></section>'
  const tabs = container.querySelector('.stabs')
  const view = container.querySelector('.sview')
  const state = container.querySelector('[role=status]')
  tabs.innerHTML = SCREENS.map(([label], i) => '<button type="button" data-i="' + i + '" aria-pressed="false">' + esc(label) + '</button>').join('')

  async function askForm(route) {
    view.innerHTML = '<article><h2>Poser une question</h2><form class="ask"><label>Question<input name="q" maxlength="240" placeholder="' +
      (route === '/city/ask' ? 'Ex. Quelle cellule travaille ?' : 'Ex. Où en est l’objectif ?') + '"></label><button class="primary" type="submit">Demander</button></form>' +
      '<p><small>Réponse construite uniquement depuis les faits de la route ' + esc(route) + '.</small></p></article><div class="answerBox"></div>'
    const form = view.querySelector('form')
    const box = view.querySelector('.answerBox')
    async function ask(q) {
      box.innerHTML = '<p>Lecture…</p>'
      try {
        const r = await fetch('/api/starnet' + route + '?q=' + encodeURIComponent(q), { cache: 'no-store' })
        const data = await r.json()
        if (!r.ok) throw Error(data.error || ('HTTP ' + r.status))
        box.innerHTML = askResult(data)
      } catch (e) { box.innerHTML = '<article><p>Réponse indisponible : ' + esc(e.message) + '</p></article>' }
    }
    form.onsubmit = e => { e.preventDefault(); ask(form.elements.q.value.trim() || 'Où en est l’objectif ?') }
    ask(route === '/city/ask' ? 'Où en est la ville ?' : 'Où en est l’objectif ?')
  }

  async function load() {
    const [label, route, note] = SCREENS[current]
    tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.i === current)))
    state.className = 'muted'
    state.textContent = 'Lecture de ' + label + ' · /api/starnet' + route
    if (ASK.has(route)) { await askForm(route); state.textContent = label + ' · ' + note; return }
    view.innerHTML = '<p>Chargement…</p>'
    try {
      const r = await fetch('/api/starnet' + route, { cache: 'no-store' })
      const data = await r.json()
      if (!r.ok) throw Error(data.error || ('HTTP ' + r.status))
      state.textContent = label + ' · ' + note
      view.innerHTML = viewData(route, data)
    } catch (e) {
      state.className = 'errline'
      state.textContent = label + ' indisponible : ' + e.message
      view.innerHTML = '<article><h2>Lecture impossible</h2><p>' + esc(e.message) + '</p><button type="button" class="mini" data-retry>Réessayer</button></article>'
      const retry = view.querySelector('[data-retry]'); if (retry) retry.onclick = load
    }
  }
  tabs.onclick = e => { const b = e.target.closest('button[data-i]'); if (!b) return; current = +b.dataset.i; load() }
  load()
}
