// Idle City · Grand écran flottant dans l'air de la ville et ses onglets.
// Chaque onglet lit sa route réelle par l'API ; un champ absent s'affiche « — ».
// Aucune liste de chiffres ni de libellés de données n'est écrite en dur ici.
import {
  DASH, dash, numDash, countDash, valueDash, whenDash, clockDash,
  zoneName, zoneMeta, sourceName, deliveryView, hierarchyState, progressPct, budgetDash, remainingCount,
} from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)

// Lien réel vers ATLAS, vérifié le 27/12/2026 en lisant https://37.27.83.112.sslip.io/atlas/coordination.js :
// ATLAS n'a pas d'écran « ajouts » distinct ; sa vue Starnet (onglet #Starnet de la coordination)
// suit les mandats, reçus et livraisons de production. Aucun autre écran n'est adressable par URL.
export const ECRAN_ATLAS_URL = 'https://37.27.83.112.sslip.io/#Starnet'
export const ECRAN_ATLAS_LABEL = 'Ouvrir dans ATLAS · production et ajouts'

// Barre d'onglets : identifiants et libellés, jamais de chiffres figés.
export const ECRAN_TABS = [
  ['production', 'Production'],
  ['globe', 'Globe ATLAS'],
  ['objectifs', 'Objectifs'],
  ['bureaux', 'Bureaux et agents'],
  ['decisions', 'Décisions autonomes'],
]

// Routes réelles lues par l'écran (aucune donnée inventée, aucune route dupliquée).
export const ECRAN_ROUTES = {
  city: '/api/ville/city',
  production: '/api/ville/edict/production',
  hierarchie: '/api/ville/edict/hierarchie',
  taches: '/api/ville/edict/taches',
  autonomie: '/api/ville/edict/autonomie',
  organisation: '/api/ville/organisation',
  personnages: '/api/ville/personnages',
  map: '/api/starnet/map',
  goal: '/api/starnet/goal',
  world: '/api/starnet/world',
  roadmap: '/api/starnet/roadmap',
}

const ecranState = { dlg: null, body: null, data: null, loading: false, error: '', tab: 'production', timer: null, spin: null, globeLon: 10, seq: 0 }

async function getJson(url) {
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) throw Error('HTTP ' + r.status)
  return r.json()
}

// Rafraîchissement réel : toutes les routes sont relues, une lecture en échec reste absente (« — »).
export async function refreshEcran() {
  if (typeof fetch !== 'function') return ecranState.data
  const seq = ++ecranState.seq
  ecranState.loading = true
  const keys = Object.keys(ECRAN_ROUTES)
  const results = await Promise.all(keys.map(k => getJson(ECRAN_ROUTES[k]).catch(() => null)))
  if (seq !== ecranState.seq) return ecranState.data
  const data = { at: Date.now() }
  keys.forEach((k, i) => { data[k] = results[i] })
  const failed = keys.filter(k => !data[k])
  ecranState.data = data
  ecranState.error = failed.length === keys.length ? 'Lecture des données de la ville impossible.' : ''
  ecranState.loading = false
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-updated'))
  if (ecranState.dlg?.open) renderEcran()
  return data
}

// ── Données dérivées, sans invention : un champ absent reste null/« — » ──
function mergedDeliveries(d) {
  const list = []
  for (const x of [...(Array.isArray(d?.city?.recent) ? d.city.recent : []), ...(Array.isArray(d?.production?.recent) ? d.production.recent : [])]) {
    if (x && x.id != null && !list.some(y => String(y.id) === String(x.id))) list.push(x)
  }
  const when = x => { const t = Date.parse(x.writtenAt || x.at || x.measuredAt || ''); return Number.isFinite(t) ? t : 0 }
  return list.sort((a, b) => when(b) - when(a))
}
function allZones(d) {
  const zones = Array.isArray(d?.production?.zones) ? d.production.zones : []
  const seen = new Set(), out = []
  for (const z of zones) { if (z && z.key && !seen.has(z.key)) { seen.add(z.key); out.push(z) } }
  for (const x of mergedDeliveries(d)) {
    const z = x.zone
    if (z && z.key && !seen.has(z.key)) { seen.add(z.key); out.push({ key: z.key, title: z.title || z.label, label: z.label, country: z.country, type: z.type, code: z.code, count: null }) }
  }
  return out
}
function workingAgents(d) { return Array.isArray(d?.production?.working?.agents) ? d.production.working.agents : [] }
function personStatus(d) {
  const agents = Array.isArray(d?.production?.agents) ? d.production.agents : []
  const map = new Map(agents.map(a => [a.id, a]))
  const working = new Map(workingAgents(d).map(w => [w.agent?.id, w]))
  return { map, working }
}

function empty(text) { return `<p class="ecranEmpty">${esc(text)}</p>` }
function deliveryRow(x) {
  const v = deliveryView(x)
  if (!v.id) return ''
  return `<button type="button" class="ecranRow" data-fiche="delivery:${esc(v.id)}">
    <span class="ecranNum"><b>${esc(v.value)}</b><small>${esc(v.theme)}</small></span>
    <span class="ecranTxt"><b>${esc(v.zone)}</b><small>${esc(v.agent)} · ${esc(v.bureau)} · ${esc(v.atText)}</small></span>
  </button>`
}
function linkRow(kind, id, label, sub = '') {
  return `<button type="button" class="ecranRow" data-fiche="${esc(kind + ':' + id)}">
    <span class="ecranTxt"><b>${esc(label || DASH)}</b><small>${esc(sub || DASH)}</small></span>
    <span class="ecranArrow" aria-hidden="true">›</span>
  </button>`
}

// ── Onglet Production : livraisons, zones, agents, dernières mesures ──
function productionView(d) {
  const city = d.city, prod = d.production
  const deliveries = fin(city?.deliveries) ? city.deliveries : (fin(prod?.total) ? prod.total : null)
  const zonesCount = fin(city?.counts?.zones) ? city.counts.zones : prod?.counts?.zones
  const agentsCount = fin(city?.counts?.agents) ? city.counts.agents : (prod?.counts?.agents ?? (workingAgents(d).length || null))
  const bureauxCount = fin(city?.counts?.bureaux) ? city.counts.bureaux : prod?.counts?.bureaux
  const sourcesCount = fin(city?.counts?.sources) ? city.counts.sources : prod?.counts?.sources
  const tasksCount = fin(city?.counts?.tasks) ? city.counts.tasks : prod?.counts?.tasks
  const lastDeliveredAt = city?.lastDeliveredAt ?? prod?.lastDeliveredAt ?? null
  const deliveryList = mergedDeliveries(d)
  const cycle = city?.cycle || (prod?.lastCycle && prod.lastCycle.id != null ? prod.lastCycle : null)
  const themes = Array.isArray(city?.themes) ? city.themes : []
  const zones = allZones(d)
  const deliveredZones = zones.filter(z => fin(z.count) && z.count > 0).sort((a, b) => b.count - a.count)
  const working = workingAgents(d)
  const openTasks = Array.isArray(prod?.working?.openTasks) ? prod.working.openTasks : []
  return `
  <section class="ecranCards">
    <div class="card"><small>Livraisons</small><b>${esc(countDash(deliveries))}</b></div>
    <div class="card"><small>Zones livrées</small><b>${esc(countDash(zonesCount))}</b></div>
    <div class="card"><small>Agents</small><b>${esc(countDash(agentsCount))}</b></div>
    <div class="card"><small>Bureaux</small><b>${esc(countDash(bureauxCount))}</b></div>
    <div class="card"><small>Sources</small><b>${esc(countDash(sourcesCount))}</b></div>
    <div class="card"><small>Tâches</small><b>${esc(countDash(tasksCount))}</b></div>
  </section>
  <p class="ecranMeta">Dernière livraison : ${esc(lastDeliveredAt ? whenDash(lastDeliveredAt) : DASH)}${cycle ? ` · dernier cycle ${esc(dash(cycle.titre || (cycle.id != null ? 'n°' + cycle.id : null)))} · ${esc(clockDash(cycle.at))}` : ''}</p>
  <h3>Dernières mesures · ${esc(countDash(deliveryList.length))}</h3>
  <div class="ecranList">${deliveryList.slice(0, 12).map(deliveryRow).join('') || empty('Aucune livraison récente lue pour le moment.')}</div>
  <h3>Zones livrées · ${esc(countDash(deliveredZones.length))}</h3>
  <div class="ecranList">${deliveredZones.slice(0, 20).map(z => linkRow('zone', z.key, zoneName(z), `${zoneMeta(z)} · ${countDash(z.count)} mesure(s)${z.lastAt ? ' · ' + whenDash(z.lastAt) : ''}`)).join('') || empty('Aucune zone livrée pour le moment.')}</div>
  <h3>Thèmes livrés · ${esc(countDash(themes.length))}</h3>
  <div class="ecranTags">${themes.length ? themes.map(t => `<span class="ecranTag">${esc(dash(t.key))} · ${esc(countDash(t.count))}</span>`).join('') : `<span class="ecranEmpty">Aucun thème livré : ${DASH}</span>`}</div>
  <h3>En ce moment · ${esc(countDash(working.length + openTasks.length))}</h3>
  <div class="ecranList">${working.slice(0, 8).map(a => `<article class="ecranItem">
      <div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="agent:${esc(dash(a.agent?.id))}">${esc(dash(a.agent?.name || a.agent?.id))}</button><span class="ecranTag">${esc(dash(a.status))}</span></div>
      <small>${esc(dash(a.bureau?.label))} · ${esc(dash(a.action))}${a.at ? ' · ' + esc(clockDash(a.at)) : ''}</small>
      <p>${esc(dash(a.detail))}</p>
      <div class="ecranTags">${a.task?.id != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(a.task.id)}">Tâche n°${esc(a.task.id)} · ${esc(dash(a.task.titre))}</button>` : ''}${a.zone?.key ? `<button type="button" class="ecranChip" data-fiche="zone:${esc(a.zone.key)}">${esc(zoneName(a.zone))}</button>` : ''}${a.lastDelivery?.id ? `<button type="button" class="ecranChip" data-fiche="delivery:${esc(a.lastDelivery.id)}">Dernière : ${esc(valueDash(a.lastDelivery.value, a.lastDelivery.unit))}</button>` : ''}</div>
    </article>`).join('') || (openTasks.length ? '' : empty('Aucun agent en action pour le moment.'))}
    ${openTasks.slice(0, 6).map(t => `<article class="ecranItem"><div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="task:${esc(dash(t.id))}">Tâche n°${esc(dash(t.id))} · ${esc(dash(t.titre))}</button><span class="ecranTag">${esc(dash(t.etat))}</span></div>${t.zone?.key ? `<div class="ecranTags"><button type="button" class="ecranChip" data-fiche="zone:${esc(t.zone.key)}">${esc(zoneName(t.zone))}</button></div>` : ''}</article>`).join('')}
  </div>`
}

// ── Onglet Globe ATLAS : production réelle posée sur le globe (points réels /api/starnet/map) ──
function countryCounts(d) {
  const counts = new Map()
  for (const z of allZones(d)) {
    if (!fin(z.count) || z.count <= 0) continue
    const cc = String(z.country || z.key?.split(':')[0] || '').toUpperCase()
    if (cc) counts.set(cc, (counts.get(cc) || 0) + z.count)
  }
  return counts
}
function projectGlobe(lat, lon, lon0) {
  const phi = lat * Math.PI / 180, lam = (lon - lon0) * Math.PI / 180, phi0 = 18 * Math.PI / 180
  return {
    x: Math.cos(phi) * Math.sin(lam),
    y: Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(lam),
    z: Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(lam),
  }
}
function globeCurve(samples, lon0, R, cx, cy) {
  let path = '', pen = false
  for (const [lat, lon] of samples) {
    const p = projectGlobe(lat, lon, lon0)
    if (p.z < 0) { pen = false; continue }
    path += (pen ? 'L' : 'M') + (cx + p.x * R).toFixed(1) + ' ' + (cy - p.y * R).toFixed(1)
    pen = true
  }
  return path
}
function globeSvg(d, lon0) {
  const R = 158, cx = 180, cy = 180
  let grid = ''
  for (let lon = -180; lon < 180; lon += 30) {
    const s = []; for (let lat = -80; lat <= 80; lat += 8) s.push([lat, lon])
    const p = globeCurve(s, lon0, R, cx, cy); if (p) grid += `<path d="${p}"/>`
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const s = []; for (let lon = -180; lon <= 180; lon += 8) s.push([lat, lon])
    const p = globeCurve(s, lon0, R, cx, cy); if (p) grid += `<path d="${p}"/>`
  }
  const counts = countryCounts(d)
  const zones = allZones(d)
  const zoneByCountry = new Map()
  for (const z of zones) { const cc = String(z.country || z.key?.split(':')[0] || '').toUpperCase(); if (cc && !zoneByCountry.has(cc)) zoneByCountry.set(cc, z) }
  const points = (Array.isArray(d?.map?.points) ? d.map.points : []).filter(p => fin(p.lat) && fin(p.lon))
  let dots = ''
  let shown = 0
  for (const p of points) {
    const pr = projectGlobe(p.lat, p.lon, lon0)
    if (pr.z < 0) continue
    shown++
    const x = (cx + pr.x * R).toFixed(1), y = (cy - pr.y * R).toFixed(1)
    const cc = String(p.country || '').toUpperCase()
    const production = cc ? (counts.get(cc) || 0) : 0
    const zone = cc ? zoneByCountry.get(cc) : null
    const r = production > 0 ? Math.min(7, 2.6 + Math.sqrt(production) * 1.1) : 2.2
    const color = production > 0 ? '#ffd27d' : p.category === 'office' ? '#ff8f6b' : p.category === 'intel' ? '#8fb9ff' : '#8ff0d0'
    const title = `${p.name || p.id || DASH} · ${p.category || DASH}${cc ? ' · ' + cc : ''}${production > 0 ? ' · ' + production + ' mesure(s) livrée(s)' : ''}`
    const attrs = zone ? ` class="ecranDot" data-fiche="zone:${esc(zone.key)}"` : ' class="ecranDot"'
    dots += `<circle${attrs} cx="${x}" cy="${y}" r="${r.toFixed(1)}" fill="${color}"><title>${esc(title)}</title></circle>`
  }
  return { svg: `<svg class="ecranGlobeSvg" viewBox="0 0 360 360" role="img" aria-label="Globe ATLAS des points et livraisons réels"><circle cx="${cx}" cy="${cy}" r="${R}" class="ecranGlobeSea"/><g class="ecranGlobeGrid">${grid}</g><g>${dots}</g></svg>`, shown, total: points.length }
}
function globeView(d) {
  const g = globeSvg(d, ecranState.globeLon)
  const counts = countryCounts(d)
  const zones = allZones(d).filter(z => fin(z.count) && z.count > 0).sort((a, b) => b.count - a.count)
  const world = d.world?.globe || {}
  const goal = d.goal || {}
  return `
  <div class="ecranGlobeWrap" id="ecranGlobe">${g.svg}</div>
  <p class="ecranMeta">Projection orthographique des points réels lus par <code>${esc(ECRAN_ROUTES.map)}</code> : ${esc(countDash(g.shown))} point(s) visible(s) sur ${esc(countDash(g.total))}. Les points dorés portent les livraisons réelles par pays.</p>
  <section class="ecranCards">
    <div class="card"><small>Points sur le globe</small><b>${esc(countDash(d.map?.totals?.located))}</b></div>
    <div class="card"><small>Pays livrés</small><b>${esc(countDash(counts.size))}</b></div>
    <div class="card"><small>Monde WDI · pays</small><b>${esc(world.available ? numDash(world.countries) : DASH)}</b></div>
    <div class="card"><small>Objectif StarNet · observé</small><b>${esc(valueDash(goal.observedUsd, goal.currency || 'USD'))}</b></div>
  </section>
  ${world.available ? '' : `<p class="ecranMeta">Monde WDI : ${DASH} (${esc(dash(world.path))}) — source absente, aucun pays inventé.</p>`}
  <h3>Production posée par pays · ${esc(countDash(zones.length))}</h3>
  <div class="ecranList">${zones.slice(0, 24).map(z => linkRow('zone', z.key, zoneName(z), `${zoneMeta(z)} · ${countDash(z.count)} mesure(s)${z.lastAt ? ' · ' + whenDash(z.lastAt) : ''}`)).join('') || empty('Aucune livraison à poser sur le globe pour le moment.')}</div>
  <h3>Bureaux et points StarNet</h3>
  <div class="ecranList">${(Array.isArray(d.map?.points) ? d.map.points : []).filter(p => p.category === 'office').slice(0, 8).map(p => `<article class="ecranItem"><b>${esc(dash(p.name))}</b><small>${esc(dash(p.category))} · ${esc(dash(p.positionBasis))}</small><p>${esc(dash(p.description).slice(0, 180))}</p></article>`).join('') || empty('Aucun point StarNet localisé.')}</div>`
}

// ── Onglet Objectifs : objectif d'ensemble, projets, missions, tâches et sous-tâches ──
function objectifsView(d) {
  const h = d.hierarchie, goal = d.goal, taches = Array.isArray(d.taches?.taches) ? d.taches.taches : [], roadmap = d.roadmap
  const g = h?.goal
  const rest = g ? remainingCount(g.cible, g.atteint) : null
  const pct = g && fin(g.cible) && g.cible > 0 && fin(g.atteint) ? Math.max(0, Math.min(1, g.atteint / g.cible)) : null
  const c = h?.counts || {}
  const projects = Array.isArray(h?.projects) ? h.projects : []
  const roots = projects.filter(p => p.parent == null)
  const subs = projects.filter(p => p.parent != null)
  const missions = Array.isArray(h?.missions) ? h.missions : []
  const objectives = Array.isArray(h?.objectives) ? h.objectives : []
  const phases = Array.isArray(roadmap?.phases) ? roadmap.phases : []
  return `
  <article class="ecranCard">
    <small>Objectif d’ensemble · STARNET</small>
    <h2>${esc(dash(g?.label))}</h2>
    <p class="ecranBig">${esc(numDash(g?.atteint))} / ${esc(numDash(g?.cible))} ${esc(dash(g?.unite))}</p>
    <progress value="${fin(g?.atteint) ? g.atteint : 0}" max="${fin(g?.cible) && g.cible > 0 ? g.cible : 1}" aria-label="Avancement de l’objectif d’ensemble"></progress>
    <p class="ecranMeta">${pct != null ? esc(progressPct(pct)) + ' · ' : ''}restant ${esc(numDash(rest))} · ${esc(dash(g?.source))}</p>
    <div class="ecranTags">${g?.id ? `<button type="button" class="ecranChip" data-fiche="goal:${esc(g.id)}">Fiche de l’objectif</button><button type="button" class="ecranChip" data-open-organisation="goal:${esc(g.id)}">Explorer l’organisation</button>` : ''}</div>
  </article>
  <article class="ecranCard">
    <small>Objectif StarNet · ${esc(dash(goal?.status))}</small>
    <h2>${esc(dash(goal?.label))}</h2>
    <p class="ecranMeta">Cible ${esc(valueDash(goal?.targetUsd, goal?.currency || 'USD'))} · observé ${esc(valueDash(goal?.observedUsd, goal?.currency || 'USD'))} · restant ${esc(valueDash(goal?.remainingUsd, goal?.currency || 'USD'))}</p>
    ${fin(goal?.progress) ? `<progress value="${goal.progress}" max="1" aria-label="Avancement de l’objectif StarNet"></progress>` : ''}
    <p class="ecranMeta">${esc(dash(goal?.reason))}</p>
  </article>
  <section class="ecranCards">
    <div class="card"><small>Projets</small><b>${esc(countDash(c.projets))}</b></div>
    <div class="card"><small>Sous-projets</small><b>${esc(countDash(c.sousProjets))}</b></div>
    <div class="card"><small>Missions</small><b>${esc(countDash(c.missions))}</b></div>
    <div class="card"><small>Objectifs</small><b>${esc(countDash(c.objectifs))}</b></div>
    <div class="card"><small>Tâches</small><b>${esc(countDash(c.taches))}</b></div>
    <div class="card"><small>Sous-tâches</small><b>${esc(countDash(c.sousTaches))}</b></div>
  </section>
  <h3>Projets · ${esc(countDash(roots.length))}</h3>
  <div class="ecranList">${roots.slice(0, 20).map(p => linkRow('project', p.id, p.label, `${hierarchyState(p.statut)} · ${progressPct(p.progression)} · budget ${budgetDash(p.budget)}${p.zone?.key ? ' · ' + zoneName(p.zone) : ''}`)).join('') || empty('Aucun projet réel.')}</div>
  ${subs.length ? `<details class="ecranDetails"><summary>Sous-projets · ${esc(countDash(subs.length))}</summary><div class="ecranList">${subs.slice(0, 60).map(p => linkRow('subproject', p.id, p.label, `${hierarchyState(p.statut)} · ${progressPct(p.progression)}`)).join('')}</div></details>` : ''}
  <h3>Missions · ${esc(countDash(missions.length))}</h3>
  <div class="ecranList">${missions.slice(0, 30).map(m => linkRow('mission', m.id, m.label, `${hierarchyState(m.statut)}${m.bureau ? ' · bureau ' + dash(m.bureau) : ''}${m.resultat ? ' · ' + String(m.resultat).slice(0, 90) : ''}`)).join('') || empty('Aucune mission réelle.')}</div>
  <h3>Objectifs mesurés · ${esc(countDash(objectives.length))}</h3>
  <div class="ecranList">${objectives.slice(0, 24).map(o => linkRow('objective', o.id, o.label, `${numDash(o.atteint)} / ${numDash(o.cible)} ${dash(o.unite)} · ${dash(o.source)}`)).join('') || empty('Aucun objectif mesuré.')}</div>
  <h3>Tâches et sous-tâches · ${esc(countDash(taches.length))}</h3>
  <div class="ecranList">${taches.slice(0, 20).map(t => {
    const plan = Array.isArray(t.plan) ? t.plan : []
    return `<article class="ecranItem">
      <div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="task:${esc(t.id)}">Tâche n°${esc(t.id)} · ${esc(dash(t.titre))}</button><span class="ecranTag">${esc(hierarchyState(t.etat))}</span></div>
      <small>créée ${esc(whenDash(t.cree))} · mise à jour ${esc(whenDash(t.maj))}</small>
      ${plan.length ? `<ul class="ecranSubs">${plan.slice(0, 12).map(st => `<li><b>${esc(dash(st.titre || st.role))}</b> · ${esc(dash(st.role))}${st.consigne ? ' — ' + esc(String(st.consigne).slice(0, 120)) : ''}</li>`).join('')}</ul>` : `<small>Sous-tâches : ${DASH}</small>`}
    </article>`
  }).join('') || empty('Aucune tâche Taizi enregistrée pour le moment.')}</div>
  <h3>Feuille de route ATLAS / StarNet · ${esc(countDash(phases.length))}</h3>
  ${phases.length ? phases.map(p => `<details class="ecranDetails"><summary>${esc(dash(p.label || p.id))} · ${esc(dash(p.window))}</summary><p class="ecranMeta">${esc(dash(p.gate))}</p><ul class="ecranSubs">${(p.actions || []).map(a => `<li><b>${esc(dash(a.label || a.id))}</b> · ${esc(dash(a.status))} · ${esc(dash(a.owner))}</li>`).join('')}</ul></details>`).join('') : empty('Feuille de route indisponible : ' + DASH)}`
}

// ── Onglet Bureaux et agents : qui travaille sur quoi ──
function bureauxView(d) {
  const org = d.organisation, prod = d.production
  const hasBureaux = Array.isArray(org?.bureaux) || Array.isArray(prod?.bureaux)
  const bureaux = Array.isArray(org?.bureaux) ? org.bureaux : (Array.isArray(prod?.bureaux) ? prod.bureaux : [])
  const hasPeople = Array.isArray(d.personnages?.personnages) || Array.isArray(org?.personnages)
  const people = Array.isArray(d.personnages?.personnages) ? d.personnages.personnages : (Array.isArray(org?.personnages) ? org.personnages : [])
  const labels = new Map(bureaux.map(b => [b.id, b.label]))
  const prodBureaux = new Map((Array.isArray(prod?.bureaux) ? prod.bureaux : []).map(b => [b.id, b]))
  const { map: prodAgents } = personStatus(d)
  const working = workingAgents(d)
  const workingByAgent = new Map(working.map(w => [w.agent?.id, w]))
  return `
  <h3>Bureaux · ${esc(countDash(hasBureaux ? bureaux.length : null))}</h3>
  <div class="ecranList">${bureaux.map(b => {
    const pb = prodBureaux.get(b.id)
    const n = fin(pb?.count) ? pb.count : people.filter(p => p.office === b.id).length
    return linkRow('bureau', b.id, b.label, `${[b.building, b.room].filter(Boolean).join(' · ') || DASH} · ${countDash(n)} agent(s)${b.mission ? ' · ' + String(b.mission).slice(0, 90) : ''}`)
  }).join('') || empty('Aucun bureau enregistré.')}</div>
  <h3>Agents · ${esc(countDash(hasPeople ? people.length : null))}</h3>
  <div class="ecranList">${people.map(p => {
    const pa = prodAgents.get(p.id), w = workingByAgent.get(p.id)
    const task = w?.task?.id != null ? `tâche n°${w.task.id}${w.task.titre ? ' · ' + w.task.titre : ''}` : DASH
    const zone = w?.zone?.key ? zoneName(w.zone) : DASH
    return linkRow('agent', p.id, `${p.glyph || '●'} ${p.name}`, `${dash(p.role)} · ${dash(labels.get(p.office) || p.bureau)} · ${dash(p.room)} · ${dash(pa?.status || p.status)} · ${task} · ${zone}`)
  }).join('') || empty('Aucun agent enregistré.')}</div>
  <h3>Qui travaille sur quoi · ${esc(countDash(d.production ? working.length : null))}</h3>
  <div class="ecranList">${working.slice(0, 12).map(a => `<article class="ecranItem">
    <div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="agent:${esc(dash(a.agent?.id))}">${esc(dash(a.agent?.name || a.agent?.id))}</button>${a.bureau?.id ? `<button type="button" class="ecranChip" data-fiche="bureau:${esc(a.bureau.id)}">${esc(dash(a.bureau.label))}</button>` : ''}</div>
    <small>${esc(dash(a.action))}${a.at ? ' · ' + esc(clockDash(a.at)) : ''}</small>
    <p>${esc(dash(a.detail))}</p>
    <div class="ecranTags">${a.task?.id != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(a.task.id)}">Tâche n°${esc(a.task.id)} · ${esc(dash(a.task.titre))}</button>` : ''}${a.zone?.key ? `<button type="button" class="ecranChip" data-fiche="zone:${esc(a.zone.key)}">${esc(zoneName(a.zone))}</button>` : ''}</div>
  </article>`).join('') || empty('Aucun agent en action pour le moment.')}</div>`
}

// ── Onglet Décisions autonomes ──
function decisionsView(d) {
  const auto = d.autonomie
  const c = auto?.counts || {}
  const actions = auto?.actions || {}
  const decisions = Array.isArray(auto?.decisions) ? auto.decisions : []
  const besoins = auto?.besoins || {}
  const boucle = auto?.etat?.derniereBoucle
  return `
  <section class="ecranCards">
    <div class="card"><small>Décisions</small><b>${esc(countDash(c.decisions))}</b></div>
    <div class="card"><small>Cycles</small><b>${esc(countDash(c.cycles))}</b></div>
    <div class="card"><small>Recrutements</small><b>${esc(countDash(c.recrutements))}</b></div>
    <div class="card"><small>Promotions</small><b>${esc(countDash(c.promotions))}</b></div>
    <div class="card"><small>Sanctions</small><b>${esc(countDash(c.sanctions))}</b></div>
    <div class="card"><small>Affectations actives</small><b>${esc(countDash(c.affectationsActives))}</b></div>
    <div class="card"><small>Escalades à Jules</small><b>${esc(countDash(c.escalades))}</b></div>
    <div class="card"><small>Dernière boucle</small><b>${esc(boucle?.at ? whenDash(boucle.at) : DASH)}</b></div>
  </section>
  <p class="ecranMeta">Besoins réels : ${esc(countDash(besoins.mesuresEnAttente))} mesure(s) en attente · ${esc(countDash(besoins.zonesEnAttente))} zone(s) non couverte(s) · ${esc(countDash(besoins.missionsSansAgent))} mission(s) sans agent · ${esc(countDash(besoins.tachesBloquees))} tâche(s) bloquée(s) · ${esc(numDash(besoins.agents))} agent(s).</p>
  <div class="ecranTags"><button type="button" class="ecranChip" data-open-autonomie="toutes">Ouvrir toutes les décisions autonomes</button></div>
  <h3>Décisions · ${esc(countDash(decisions.length))}</h3>
  <div class="ecranList">${decisions.slice(0, 20).map(x => `<article class="ecranItem">
    <div class="ecranItemTop"><span class="ecranTag">${esc(dash(actions[x.action] || x.action))}</span><time>${esc(whenDash(x.at))}</time></div>
    <b>${esc(dash(x.acteur_nom || x.acteur))}${x.bureau_label ? ' · ' + esc(x.bureau_label) : ''}</b>
    <small>Cible : ${esc(dash(x.cible_label || x.cible))} · ${esc(dash(x.statut || 'appliquee'))}</small>
    <p>${esc(dash(x.motif))}</p>
    <div class="ecranTags">
      <button type="button" class="ecranChip" data-open-autonomie="${esc(x.categorie || 'toutes')}">Voir la décision</button>
      ${x.ref_mission ? `<button type="button" class="ecranChip" data-fiche="mission:${esc(x.ref_mission)}">Mission</button>` : ''}
      ${x.ref_projet ? `<button type="button" class="ecranChip" data-fiche="project:${esc(x.ref_projet)}">Projet</button>` : ''}
      ${x.ref_tache != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(x.ref_tache)}">Tâche n°${esc(x.ref_tache)}</button>` : ''}
    </div>
  </article>`).join('') || empty(auto ? 'Aucune décision autonome enregistrée pour le moment.' : 'Décisions autonomes indisponibles : ' + DASH)}</div>`
}

// Rendu pur d'un onglet à partir des données d'API : testable sans navigateur.
export function ecranView(tab, data) {
  const d = data || {}
  if (tab === 'globe') return globeView(d)
  if (tab === 'objectifs') return objectifsView(d)
  if (tab === 'bureaux') return bureauxView(d)
  if (tab === 'decisions') return decisionsView(d)
  return productionView(d)
}

// ── Panneau 3D flottant : texte réel dessiné sur la texture de l'écran ──
export function ecranPanelLines(data) {
  const d = data || ecranState.data || {}
  const city = d.city, prod = d.production
  const total = fin(city?.deliveries) ? city.deliveries : (fin(prod?.total) ? prod.total : null)
  const zones = fin(city?.counts?.zones) ? city.counts.zones : prod?.counts?.zones
  const agents = fin(city?.counts?.agents) ? city.counts.agents : (prod?.counts?.agents ?? null)
  const recent = mergedDeliveries(d)
  const last = recent[0] ? deliveryView(recent[0]) : null
  const goal = d.goal || {}
  const located = d.map?.totals?.located
  return [
    { kind: 'title', text: 'Écran de la ville · Idle City' },
    { kind: 'line', text: `Livraisons ${countDash(total)} · Zones ${countDash(zones)} · Agents ${countDash(agents)}` },
    { kind: 'line', text: last ? `Dernière mesure · ${last.agent} · ${last.value} → ${last.zone} · ${last.atText}` : `Dernière mesure · ${DASH}` },
    { kind: 'line', text: `Globe ATLAS · ${countDash(located)} point(s) · Objectif observé ${valueDash(goal.observedUsd, goal.currency || 'USD')}` },
    { kind: 'cta', text: 'Toucher ou cliquer pour ouvrir en grand →' },
  ]
}
export function drawEcranPanel(ctx, w, h) {
  if (!ctx) return
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#0c2a3a'); g.addColorStop(1, '#071a26')
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#7be6c6'; ctx.lineWidth = Math.max(2, w / 180); ctx.strokeRect(4, 4, w - 8, h - 8)
  const lines = ecranPanelLines()
  let y = 26
  for (const l of lines) {
    ctx.font = l.kind === 'title' ? `700 ${Math.round(h * .135)}px system-ui,sans-serif`
      : l.kind === 'cta' ? `600 ${Math.round(h * .082)}px system-ui,sans-serif`
        : `${Math.round(h * .092)}px ui-monospace,monospace`
    ctx.fillStyle = l.kind === 'title' ? '#9ef4ce' : l.kind === 'cta' ? '#ffd995' : '#e6f6f6'
    ctx.fillText(l.text, 26, y, w - 52)
    y += l.kind === 'title' ? h * .21 : l.kind === 'cta' ? h * .15 : h * .155
  }
}

// ── Dialogue plein écran : confortable sur téléphone, fermeture claire, zones 44 px ──
function ensureEcran() {
  if (ecranState.dlg || typeof document === 'undefined') return
  const dlg = document.createElement('dialog')
  dlg.id = 'ecranAir'
  dlg.setAttribute('aria-label', 'Écran de la ville')
  dlg.innerHTML = '<div id="ecranWrap"></div>'
  document.body.append(dlg)
  dlg.addEventListener('click', e => {
    if (e.target === dlg) { dlg.close(); return }
    const tab = e.target.closest('[data-ecran-tab]')
    if (tab) { ecranState.tab = tab.dataset.ecranTab; renderEcran(); return }
    if (e.target.closest('[data-ecran-close]')) { dlg.close(); return }
    if (e.target.closest('[data-ecran-refresh]')) { refreshEcran(); return }
  })
  dlg.addEventListener('close', () => {
    clearInterval(ecranState.timer); ecranState.timer = null
    clearInterval(ecranState.spin); ecranState.spin = null
  })
  ecranState.dlg = dlg
  ecranState.body = dlg.querySelector('#ecranWrap')
}

function renderEcran() {
  if (!ecranState.body) return
  const d = ecranState.data
  const known = ECRAN_TABS.some(([id]) => id === ecranState.tab) ? ecranState.tab : ECRAN_TABS[0][0]
  const status = ecranState.error ? ecranState.error
    : d?.at ? 'Données réelles lues à ' + clockDash(d.at) + (ecranState.loading ? ' · actualisation…' : '')
      : ecranState.loading ? 'Lecture des données réelles…' : 'Aucune donnée lue pour le moment.'
  const bodyEl = ecranState.body.querySelector('#ecranBody')
  const keepTop = bodyEl ? bodyEl.scrollTop : 0
  ecranState.body.innerHTML = `
    <header class="ecranHead">
      <div class="ecranTitle"><small>Idle City</small><h2>Écran de la ville</h2></div>
      <div class="ecranHeadActions">
        <a class="ecranAtlas" href="${esc(ECRAN_ATLAS_URL)}" target="_blank" rel="noopener noreferrer" data-ecran-atlas>${esc(ECRAN_ATLAS_LABEL)} ↗</a>
        <button type="button" class="ecranIconBtn" data-ecran-refresh aria-label="Actualiser l’écran">⟳</button>
        <button type="button" class="ecranClose" data-ecran-close aria-label="Fermer l’écran">Fermer ×</button>
      </div>
    </header>
    <nav class="ecranTabs" role="tablist" aria-label="Onglets de l’écran de la ville">
      ${ECRAN_TABS.map(([id, label]) => `<button type="button" role="tab" data-ecran-tab="${esc(id)}" aria-selected="${known === id}" aria-pressed="${known === id}">${esc(label)}</button>`).join('')}
    </nav>
    <p class="ecranStatus ${ecranState.error ? 'errline' : ''}" role="status">${esc(status)}</p>
    <main class="ecranBody" id="ecranBody" aria-live="polite">${ecranView(known, d)}</main>`
  const nb = ecranState.body.querySelector('#ecranBody')
  if (nb) nb.scrollTop = keepTop
  startSpin()
}

function startSpin() {
  clearInterval(ecranState.spin); ecranState.spin = null
  if (ecranState.tab !== 'globe' || !ecranState.dlg?.open || typeof window === 'undefined') return
  ecranState.spin = setInterval(() => {
    if (!ecranState.dlg?.open || ecranState.tab !== 'globe' || document.hidden) return
    ecranState.globeLon = (ecranState.globeLon + 4) % 360
    const host = ecranState.body?.querySelector('#ecranGlobe')
    if (host) host.innerHTML = globeSvg(ecranState.data || {}, ecranState.globeLon).svg
  }, 400)
}

export function openEcran(tab = null) {
  ensureEcran()
  if (!ecranState.dlg) return
  if (tab && ECRAN_TABS.some(([id]) => id === tab)) ecranState.tab = tab
  if (!ecranState.dlg.open) ecranState.dlg.showModal()
  renderEcran()
  refreshEcran()
  if (!ecranState.timer) ecranState.timer = setInterval(() => { if (ecranState.dlg?.open && !document.hidden) refreshEcran() }, 8000)
}

if (typeof window !== 'undefined') {
  window.addEventListener('city-production', () => { if (!ecranState.loading) refreshEcran() })
  window.addEventListener('autonomie-updated', () => { if (!ecranState.loading) refreshEcran() })
  setInterval(() => { if (!document.hidden && !ecranState.loading) refreshEcran() }, 12000)
}
