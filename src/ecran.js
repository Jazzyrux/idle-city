// Idle City · Écran unique de la ville (panneau non modal ouvert à la demande) : point d'entrée unique
// de tout le travail de la ville (production, globe, objectifs, bureaux, décisions,
// pièces et OUTBOX). Chaque onglet lit sa route réelle par l'API ; un champ absent
// s'affiche « — ». Aucune liste de chiffres ni de libellés de données n'est écrite en dur.
import {
  DASH, dash, numDash, countDash, valueDash, whenDash, clockDash,
  zoneName, zoneMeta, sourceName, deliveryView, hierarchyState, progressPct, budgetDash, remainingCount,
} from './atelier-model.js'
import { renderEcranFiche, ficheAtlasUrl } from './outputs.js'
import { autonomieViewHtml } from './autonomie.js'
import { piecesOverviewHtml, pieceDetailHtml, outboxFileHtml, setPiecesFocus } from './pieces.js'
import { activiteViewHtml } from './activite.js'
import { consoleViewHtml, handleConsoleClick, handleConsoleChange, handleConsoleForm } from './console.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)

// Lien réel vers ATLAS, vérifié le 27/12/2026 en lisant https://37.27.83.112.sslip.io/atlas/coordination.js :
// ATLAS n'a pas d'écran « ajouts » distinct ; sa vue Starnet (onglet #Starnet de la coordination)
// suit les mandats, reçus et livraisons de production. Aucun autre écran n'est adressable par URL.
export const ECRAN_ATLAS_URL = 'https://37.27.83.112.sslip.io/#Starnet'
export const ECRAN_ATLAS_LABEL = 'Ouvrir dans ATLAS · production et ajouts'

// Barre d'onglets : identifiants et libellés, jamais de chiffres figés.
export const ECRAN_TABS = [
  ['activite', 'Activité'],
  ['production', 'Production'],
  ['globe', 'Globe ATLAS'],
  ['objectifs', 'Objectifs'],
  ['bureaux', 'Bureaux et agents'],
  ['decisions', 'Décisions autonomes'],
  ['parametres', 'Paramètres'],
]

// Routes réelles lues par l'écran (aucune donnée inventée, aucune route dupliquée).
export const ECRAN_ROUTES = {
  activite: '/api/ville/edict/activite',
  city: '/api/ville/city',
  production: '/api/ville/edict/production',
  hierarchie: '/api/ville/edict/hierarchie',
  taches: '/api/ville/edict/taches',
  autonomie: '/api/ville/edict/autonomie',
  organisation: '/api/ville/organisation',
  personnages: '/api/ville/personnages',
  droits: '/api/ville/droits',
  outbox: '/api/ville/outbox',
  map: '/api/starnet/map',
  goal: '/api/starnet/goal',
  world: '/api/starnet/world',
  roadmap: '/api/starnet/roadmap',
  consoleFournisseurs: '/api/ville/console/fournisseurs',
  consoleModeles: '/api/ville/console/modeles',
  consoleAgents: '/api/ville/console/agents',
  consoleGateway: '/api/ville/console/gateway',
  consoleProfil: '/api/ville/console/profil',
}

const FICHE_LABELS = {
  delivery: 'Livraison', measure: 'Livraison', agent: 'Agent', bureau: 'Bureau', zone: 'Zone', source: 'Source',
  task: 'Tâche', goal: 'Objectif d’ensemble', project: 'Projet', subproject: 'Sous-projet', mission: 'Mission',
  objective: 'Objectif', subtask: 'Sous-tâche', piece: 'Pièce', outbox: 'Fichier OUTBOX',
}
const detail = { stack: [], data: null, atlas: null, file: null, error: '', loading: false, seq: 0 }
const ecranState = { dlg: null, body: null, data: null, loading: false, error: '', tab: 'activite', filtre: 'toutes', nature: 'tous', ordre: null, timer: null, spin: null, globeLon: 10, seq: 0, agrandi: false }

async function getJson(url) {
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) throw Error('HTTP ' + r.status)
  return r.json()
}

// Rafraîchissement réel : toutes les routes sont relues, une lecture en échec reste absente (« — »).
export async function refreshEcran(force = false) {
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
  const actif = typeof document !== 'undefined' ? document.activeElement : null
  let saisie = Boolean(actif && typeof actif.closest === 'function' && actif.closest('[data-console-form]'))
  // Ne jamais réinitialiser un formulaire des Paramètres en cours de saisie ou déjà rempli (rafraîchissement auto).
  if (!force && !saisie && ecranState.dlg?.open && typeof document !== 'undefined') {
    for (const f of document.querySelectorAll('[data-console-form]')) {
      for (const el of f.querySelectorAll('input, select, textarea')) {
        if (el.type === 'hidden') continue
        if (el.type === 'checkbox' ? el.checked : String(el.value ?? '') !== '') { saisie = true; break }
      }
      if (saisie) break
    }
  }
  if (ecranState.dlg?.open && (force || !saisie)) renderEcran()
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
    <span class="ecranArrow" aria-hidden="true">›</span>
  </button>`
}
function linkRow(kind, id, label, sub = '') {
  return `<button type="button" class="ecranRow" data-fiche="${esc(kind + ':' + id)}">
    <span class="ecranTxt"><b>${esc(label || DASH)}</b><small>${esc(sub || DASH)}</small></span>
    <span class="ecranArrow" aria-hidden="true">›</span>
  </button>`
}
function gotoCard(target, label, value) {
  return `<button type="button" class="card" data-ecran-goto="${esc(target)}"><small>${esc(label)}</small><b>${esc(value)}</b></button>`
}
function mesureShort(m) {
  if (!m || typeof m !== 'object') return DASH
  if (fin(m.atteint) || fin(m.cible)) return `${m.atteint != null ? numDash(m.atteint) : DASH}/${m.cible != null ? numDash(m.cible) : DASH} ${m.unite || ''}`.trim()
  if (m.valeur != null) return `${m.valeur}${m.unite ? ' ' + m.unite : ''}`
  return m.unite ? String(m.unite) : DASH
}
// Accès partagé vers la même hiérarchie réelle : objectif d'ensemble -> projets -> missions -> tâches.
function hierarchyJump(d) {
  const h = d?.hierarchie, g = h?.goal
  if (!g?.id) return ''
  const c = h.counts || {}
  return `<article class="ecranCard" id="ecranHierarchie">
    <small>Hiérarchie réelle du travail</small>
    <h3>${esc(dash(g.label))}</h3>
    <p class="ecranMeta">${esc(countDash(c.projets))} projet(s) · ${esc(countDash(c.sousProjets))} sous-projet(s) · ${esc(countDash(c.missions))} mission(s) · ${esc(countDash(c.objectifs))} objectif(s) · ${esc(countDash(c.taches))} tâche(s) · ${esc(countDash(c.sousTaches))} sous-tâche(s) · ${esc(mesureShort(g.mesure))}</p>
    <div class="ecranTags"><button type="button" class="ecranChip" data-fiche="goal:${esc(g.id)}">Objectif d’ensemble et chaîne complète</button><button type="button" class="ecranChip" data-ecran-tab="objectifs">Vue Objectifs</button></div>
  </article>`
}

// ── Onglet Production : livraisons, zones, agents, pièces et OUTBOX ──
function productionView(d) {
  const city = d.city, prod = d.production
  const deliveries = fin(city?.deliveries) ? city.deliveries : (fin(prod?.total) ? prod.total : null)
  const zonesCount = fin(city?.counts?.zones) ? city.counts.zones : prod?.counts?.zones
  const sourcesCount = fin(city?.counts?.sources) ? city.counts.sources : prod?.counts?.sources
  const agentsCount = fin(city?.counts?.agents) ? city.counts.agents : (prod?.counts?.agents ?? (workingAgents(d).length || null))
  const bureauxCount = fin(city?.counts?.bureaux) ? city.counts.bureaux : prod?.counts?.bureaux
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
  <h3 id="ecranDeliveries">Dernières livraisons utiles</h3>
  <div class="ecranList">${deliveryList.slice(0, 12).map(deliveryRow).join('') || empty('Aucune livraison récente lue pour le moment.')}</div>
  <p class="ecranMeta">Dernière livraison : ${esc(lastDeliveredAt ? whenDash(lastDeliveredAt) : DASH)}${cycle ? ` · dernier cycle ${esc(dash(cycle.titre || (cycle.id != null ? 'n°' + cycle.id : null)))} · ${esc(clockDash(cycle.at))}` : ''}</p>
  ${hierarchyJump(d)}
  <section class="ecranCards">
    ${gotoCard('#ecranDeliveries', 'Livraisons', countDash(deliveries))}
    ${gotoCard('#ecranZones', 'Zones livrées', countDash(zonesCount))}
    <div class="card"><small>Sources</small><b>${esc(countDash(sourcesCount))}</b></div>
    ${gotoCard('#ecranBureauxLink', 'Agents', countDash(agentsCount)).replace('data-ecran-goto="#ecranBureauxLink"', 'data-ecran-tab="bureaux"')}
    ${gotoCard('#ecranBureauxLink', 'Bureaux', countDash(bureauxCount)).replace('data-ecran-goto="#ecranBureauxLink"', 'data-ecran-tab="bureaux"')}
    ${gotoCard('#ecranObjectifsLink', 'Tâches', countDash(tasksCount)).replace('data-ecran-goto="#ecranObjectifsLink"', 'data-ecran-tab="objectifs"')}
  </section>
  <h3 id="ecranZones">Zones livrées</h3>
  <div class="ecranList">${deliveredZones.slice(0, 20).map(z => linkRow('zone', z.key, zoneName(z), `${zoneMeta(z)} · ${countDash(z.count)} mesure(s)${z.lastAt ? ' · ' + whenDash(z.lastAt) : ''}`)).join('') || empty('Aucune zone livrée pour le moment.')}</div>
  <h3>Thèmes livrés · ${esc(countDash(themes.length))}</h3>
  <div class="ecranTags">${themes.length ? themes.map(t => `<span class="ecranTag">${esc(dash(t.key))} · ${esc(countDash(t.count))}</span>`).join('') : `<span class="ecranEmpty">Aucun thème livré : ${DASH}</span>`}</div>
  <h3>En ce moment</h3>
  <div class="ecranList">${working.slice(0, 8).map(a => `<article class="ecranItem">
      <div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="agent:${esc(dash(a.agent?.id))}">${esc(dash(a.agent?.name || a.agent?.id))}</button><span class="ecranTag">${esc(dash(a.status))}</span></div>
      <small>${esc(dash(a.bureau?.label))} · ${esc(dash(a.action))}${a.at ? ' · ' + esc(clockDash(a.at)) : ''}</small>
      <p>${esc(dash(a.detail))}</p>
      <div class="ecranTags">${a.task?.id != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(a.task.id)}">Tâche n°${esc(a.task.id)} · ${esc(dash(a.task.titre))}</button>` : ''}${a.zone?.key ? `<button type="button" class="ecranChip" data-fiche="zone:${esc(a.zone.key)}">${esc(zoneName(a.zone))}</button>` : ''}${a.lastDelivery?.id ? `<button type="button" class="ecranChip" data-fiche="delivery:${esc(a.lastDelivery.id)}">Dernière : ${esc(valueDash(a.lastDelivery.value, a.lastDelivery.unit))}</button>` : ''}</div>
    </article>`).join('') || (openTasks.length ? '' : empty('Aucun agent en action pour le moment.'))}
    ${openTasks.slice(0, 6).map(t => `<article class="ecranItem"><div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="task:${esc(dash(t.id))}">Tâche n°${esc(dash(t.id))} · ${esc(dash(t.titre))}</button><span class="ecranTag">${esc(dash(t.etat))}</span></div>${t.zone?.key ? `<div class="ecranTags"><button type="button" class="ecranChip" data-fiche="zone:${esc(t.zone.key)}">${esc(zoneName(t.zone))}</button></div>` : ''}</article>`).join('')}
  </div>
  <h3>Droits, postes et OUTBOX</h3>
  ${piecesOverviewHtml(d.droits, d.outbox)}
  <h3>Réglages de la ville</h3>
  <div class="ecranTags" data-ecran-settings>
    <button type="button" class="ecranChip" data-hud-act="pause">Pause</button>
    <button type="button" class="ecranChip" data-hud-act="normal">×1</button>
    <button type="button" class="ecranChip" data-hud-act="fast">×2</button>
    <button type="button" class="ecranChip" data-hud-act="overview">Vue d’ensemble</button>
    <button type="button" class="ecranChip" data-hud-act="islandview">Voir l’île active</button>
    <button type="button" class="ecranChip" data-hud-act="closeup">Rue</button>
  </div>
  <p class="ecranMeta">Un jour de ville dure 12 minutes réelles. La nuit, les habitants se reposent. La ville se tourne, zoome et se clique au geste.</p>`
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
    ${gotoCard('#ecranGlobeList', 'Points sur le globe', countDash(d.map?.totals?.located))}
    ${gotoCard('#ecranGlobeList', 'Pays livrés', countDash(counts.size))}
    <div class="card"><small>Monde WDI · pays</small><b>${esc(world.available ? numDash(world.countries) : DASH)}</b></div>
    <div class="card"><small>Objectif StarNet · observé</small><b>${esc(valueDash(goal.observedUsd, goal.currency || 'USD'))}</b></div>
  </section>
  ${world.available ? '' : `<p class="ecranMeta">Monde WDI : ${DASH} (${esc(dash(world.path))}) — source absente, aucun pays inventé.</p>`}
  <h3 id="ecranGlobeList">Production posée par pays</h3>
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
  const missionByObjective = new Map(missions.map(m => [m.id, m]))
  const missionsShown = [...missions].sort((a, b) => (a.tache != null ? 0 : 1) - (b.tache != null ? 0 : 1))
  const objectivesShown = [...objectives].sort((a, b) => (missionByObjective.get(a.mission)?.tache != null ? 0 : 1) - (missionByObjective.get(b.mission)?.tache != null ? 0 : 1))
  const allTasks = Array.isArray(h?.tasks) ? h.tasks : []
  const backlogTasks = allTasks.filter(t => t.kind === 'tache' && String(t.source || '').startsWith('cahier'))
  const backlogOrdered = [...backlogTasks].sort((a, b) => (a.etat === 'terminee' ? 1 : 0) - (b.etat === 'terminee' ? 1 : 0) || Number(a.lot || 0) - Number(b.lot || 0) || String(a.id).localeCompare(String(b.id)))
  const cahier = h?.cahier || null
  const phases = Array.isArray(roadmap?.phases) ? roadmap.phases : []
  return `
  <article class="ecranCard">
    <small>Objectif d’ensemble · STARNET</small>
    <h2>${esc(dash(g?.label))}</h2>
    <p class="ecranBig">${esc(numDash(g?.atteint))} / ${esc(numDash(g?.cible))} ${esc(dash(g?.unite))}</p>
    <progress value="${fin(g?.atteint) ? g.atteint : 0}" max="${fin(g?.cible) && g.cible > 0 ? g.cible : 1}" aria-label="Avancement de l’objectif d’ensemble"></progress>
    <p class="ecranMeta">${pct != null ? esc(progressPct(pct)) + ' · ' : ''}restant ${esc(numDash(rest))} · ${esc(dash(g?.source))}</p>
    <p class="ecranMeta">État ${esc(g?.etat ? hierarchyState(g.etat) : DASH)} · responsable ${esc(dash(g?.agent))} · zone ${esc(g?.zone ? zoneName(g.zone) : DASH)} · mesure ${esc(mesureShort(g?.mesure))}</p>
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
    ${gotoCard('#ecranProjects', 'Projets', countDash(c.projets))}
    ${gotoCard('#ecranProjects', 'Sous-projets', countDash(c.sousProjets)).replace('data-ecran-goto="#ecranProjects"', 'data-ecran-goto="#ecranSubprojects"')}
    ${gotoCard('#ecranMissions', 'Missions', countDash(c.missions))}
    ${gotoCard('#ecranObjectives', 'Objectifs', countDash(c.objectifs))}
    ${gotoCard('#ecranTaches', 'Tâches', countDash(c.taches))}
    ${gotoCard('#ecranTaches', 'Sous-tâches', countDash(c.sousTaches))}
  </section>
  <h3 id="ecranProjects">Projets</h3>
  <div class="ecranList">${roots.slice(0, 20).map(p => linkRow('project', p.id, p.label, `${hierarchyState(p.etat || p.statut)} · resp. ${dash(p.agent)} · mesure ${mesureShort(p.mesure)} · ${progressPct(p.progression)} · budget ${budgetDash(p.budget)}${p.zone?.key ? ' · ' + zoneName(p.zone) : ''}`)).join('') || empty('Aucun projet réel.')}</div>
  ${subs.length ? `<details class="ecranDetails" id="ecranSubprojects"><summary>Sous-projets · ${esc(countDash(subs.length))}</summary><div class="ecranList">${subs.slice(0, 60).map(p => linkRow('subproject', p.id, p.label, `${hierarchyState(p.etat || p.statut)} · resp. ${dash(p.agent)} · mesure ${mesureShort(p.mesure)}`)).join('')}</div></details>` : ''}
  <h3 id="ecranMissions">Missions</h3>
  <div class="ecranList">${missionsShown.slice(0, 30).map(m => linkRow('mission', m.id, m.label, `${hierarchyState(m.etat || m.statut)} · resp. ${dash(m.agent)} · mesure ${mesureShort(m.mesure)}${m.bureau ? ' · bureau ' + dash(m.bureau) : ''}${m.resultat ? ' · ' + String(m.resultat).slice(0, 90) : ''}`)).join('') || empty('Aucune mission réelle.')}</div>
  <h3 id="ecranObjectives">Objectifs mesurés</h3>
  <div class="ecranList">${objectivesShown.slice(0, 24).map(o => linkRow('objective', o.id, o.label, `${numDash(o.atteint)} / ${numDash(o.cible)} ${dash(o.unite)} · resp. ${dash(o.agent)}${o.zone?.key ? ' · ' + zoneName(o.zone) : ''} · ${dash(o.source)}`)).join('') || empty('Aucun objectif mesuré.')}</div>
  <h3 id="ecranTaches">Tâches et sous-tâches du cahier · lots 2 à 5</h3>
  <p class="ecranMeta">Tâches ouvertes ${esc(countDash(cahier?.tachesOuvertes ?? null))} · terminées ${esc(countDash(cahier?.fait ?? null))} / ${esc(countDash(cahier?.taches ?? null))} · exécutables en attente ${esc(countDash(cahier?.tachesExecutablesOuvertes ?? null))} · bloquées ${esc(countDash(cahier?.tachesBloquees ?? null))}.</p>
  <div class="ecranList">${backlogOrdered.slice(0, 72).map(t => {
    const subs = allTasks.filter(w => w.kind === 'sous-tache' && w.parent === t.id)
    const out = t.mesure?.outbox || null
    const raison = t.mesure?.raison || null
    return `<article class="ecranItem">
      <div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="task:${esc(t.tache ?? '')}">Lot ${esc(dash(t.lot))} · ${esc(dash(t.label))}</button><span class="ecranTag">${esc(hierarchyState(t.etat))}</span></div>
      <small>${esc(dash(t.agent))}${t.bureau ? ' · bureau ' + esc(t.bureau) : ''} · ${esc(dash(t.resultat))}</small>
      ${t.mesure?.ligne_ecran ? `<small data-resultat-tache="${esc(t.tache ?? '')}">Résultat mesuré : ${esc(t.mesure.ligne_ecran)}</small>` : ''}
      ${t.mesure?.resultat?.objet ? `<small>Objet produit : ${esc(dash(t.mesure.resultat.objet.table))} n°${esc(dash(t.mesure.resultat.objet.id))} · ${esc(countDash((t.mesure.resultat.lignes || []).length))} ligne(s) · ${esc(Object.entries(t.mesure.resultat.chiffres || {}).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ') || DASH)}</small>` : ''}
      ${raison ? `<small>Raison : ${esc(raison)}</small>` : ''}
      ${out?.id ? `<div class="ecranItemActions"><button type="button" class="ecranChip" data-outbox-open="${esc(out.id)}">Ouvrir la preuve OUTBOX${out.nom ? ' · ' + esc(out.nom) : ''}</button></div>` : ''}
      ${subs.length ? `<ul class="ecranSubs">${subs.map(st => `<li><b>${esc(dash(st.label))}</b> · ${esc(hierarchyState(st.etat))}</li>`).join('')}</ul>` : `<small>Sous-tâches : ${DASH}</small>`}
    </article>`
  }).join('') || empty('Aucune tâche du cahier enregistrée.')}</div>
  <h3 id="ecranTachesEdict">Tâches et sous-tâches Édict</h3>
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
  const budget = d.droits?.budget || null
  const bureauBudget = new Map((Array.isArray(budget?.bureaux) ? budget.bureaux : []).map(x => [x.bureau, x]))
  const agentBudget = new Map((Array.isArray(budget?.agents) ? budget.agents : []).map(x => [x.id, x]))
  const buildings = []
  for (const b of bureaux) if (b.building && !buildings.some(x => x.name === b.building)) buildings.push({ name: b.building, bureaux: bureaux.filter(x => x.building === b.building) })
  return `
  ${hierarchyJump(d)}
  <h3 id="ecranBureaux">Bureaux · ${esc(countDash(hasBureaux ? bureaux.length : null))}</h3>
  <div class="ecranList">${bureaux.map(b => {
    const pb = prodBureaux.get(b.id)
    const n = fin(pb?.count) ? pb.count : people.filter(p => p.office === b.id).length
    const bb = bureauBudget.get(b.id)
    return linkRow('bureau', b.id, b.label, `${[b.building, b.room].filter(Boolean).join(' · ') || DASH} · ${countDash(n)} agent(s)${b.mission ? ' · ' + String(b.mission).slice(0, 90) : ''}${bb ? ` · dépense ${budgetDash(bb.depense)} / ${budgetDash(bb.budget)} · reste ${budgetDash(bb.restant)}${bb.agentsBloques ? ' · ' + countDash(bb.agentsBloques) + ' plafonné(s)' : ''}` : ''}`)
  }).join('') || empty('Aucun bureau enregistré.')}</div>
  <h3>Bâtiments de la ville · ${esc(countDash(buildings.length || null))}</h3>
  <div class="ecranList">${buildings.map(bt => {
    const first = bt.bureaux[0]
    const agentsN = people.filter(p => bt.bureaux.some(b => b.id === p.office)).length
    const rooms = [...new Set(bt.bureaux.map(b => b.room).filter(Boolean))]
    return `<button type="button" class="ecranRow" data-visit-bureau="${esc(first.id)}">
      <span class="ecranTxt"><b>${esc(bt.name)}</b><small>${esc(countDash(bt.bureaux.length))} bureau(x) · ${esc(countDash(rooms.length))} pièce(s) · ${esc(countDash(agentsN))} agent(s)${rooms.length ? ' · ' + esc(rooms.slice(0, 3).join(', ')) : ''}</small></span>
      <span class="ecranArrow" aria-hidden="true">Visiter ›</span>
    </button>`
  }).join('') || empty('Aucun bâtiment enregistré.')}</div>
  <h3 id="ecranAgents">Agents · ${esc(countDash(hasPeople ? people.length : null))}</h3>
  <div class="ecranList">${people.map(p => {
    const pa = prodAgents.get(p.id), w = workingByAgent.get(p.id)
    const ab = agentBudget.get(p.id)
    const task = w?.task?.id != null ? `tâche n°${w.task.id}${w.task.titre ? ' · ' + w.task.titre : ''}` : DASH
    const zone = w?.zone?.key ? zoneName(w.zone) : DASH
    return linkRow('agent', p.id, `${p.glyph || '●'} ${p.name}`, `${dash(p.role)} · ${dash(labels.get(p.office) || p.bureau)} · ${dash(p.room)} · ${dash(pa?.status || p.status)} · ${task} · ${zone}${ab ? ` · dépense ${budgetDash(ab.depense)} / ${budgetDash(ab.plafond)}${ab.depasse ? ' · dépassement (information)' : ''}` : ''}`)
  }).join('') || empty('Aucun agent enregistré.')}</div>
  <h3>Qui travaille sur quoi</h3>
  <div class="ecranList">${working.slice(0, 12).map(a => `<article class="ecranItem">
    <div class="ecranItemTop"><button type="button" class="ecranChip" data-fiche="agent:${esc(dash(a.agent?.id))}">${esc(dash(a.agent?.name || a.agent?.id))}</button>${a.bureau?.id ? `<button type="button" class="ecranChip" data-fiche="bureau:${esc(a.bureau.id)}">${esc(dash(a.bureau.label))}</button>` : ''}</div>
    <small>${esc(dash(a.action))}${a.at ? ' · ' + esc(clockDash(a.at)) : ''}</small>
    <p>${esc(dash(a.detail))}</p>
    <div class="ecranTags">${a.task?.id != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(a.task.id)}">Tâche n°${esc(a.task.id)} · ${esc(dash(a.task.titre))}</button>` : ''}${a.zone?.key ? `<button type="button" class="ecranChip" data-fiche="zone:${esc(a.zone.key)}">${esc(zoneName(a.zone))}</button>` : ''}</div>
  </article>`).join('') || empty('Aucun agent en action pour le moment.')}</div>`
}

// ── Onglet Décisions autonomes : vue réelle partagée (autonomie.js) ──
function decisionsView(d) {
  return autonomieViewHtml(d.autonomie, { filtre: ecranState.filtre, error: ecranState.error, loading: ecranState.loading, hierarchie: d.hierarchie })
}

// Rendu pur d'un onglet à partir des données d'API : testable sans navigateur.
export function ecranView(tab, data, ui = {}) {
  const d = data || {}
  if (tab === 'activite') return activiteViewHtml(d.activite, { nature: ui?.nature || 'tous', ordre: ui?.ordre || null, taches: d.taches, hierarchie: d.hierarchie })
  if (tab === 'globe') return globeView(d)
  if (tab === 'objectifs') return objectifsView(d)
  if (tab === 'bureaux') return bureauxView(d)
  if (tab === 'decisions') return decisionsView(d)
  if (tab === 'parametres') return consoleViewHtml(d)
  return productionView(d)
}

// ── Fiche dans le même écran : chemin de retour lisible, jamais de JSON brut ──
function resetDetail() {
  detail.stack = []; detail.data = null; detail.atlas = null; detail.file = null; detail.error = ''; detail.loading = false; detail.seq++
}
async function openDetail(kind, id, push = true) {
  if (!kind || id == null || id === '') return
  if (!push) detail.stack = []
  const top = detail.stack.at(-1)
  if (!top || top.kind !== kind || String(top.id) !== String(id)) detail.stack.push({ kind, id: String(id) })
  detail.data = null; detail.atlas = null; detail.file = null; detail.error = ''; detail.loading = true
  if (kind === 'piece') setPiecesFocus(id); else setPiecesFocus('')
  renderEcran()
  loadDetail()
}
async function loadDetail() {
  const top = detail.stack.at(-1)
  if (!top) { renderEcran(); return }
  const seq = ++detail.seq
  detail.loading = true; detail.error = ''
  renderEcran()
  try {
    if (top.kind === 'piece') {
      const p = (ecranState.data?.droits?.pieces || []).find(x => String(x.id) === String(top.id))
      if (!p) throw Error('Pièce introuvable')
      detail.loading = false; renderEcran(); return
    }
    if (top.kind === 'outbox') {
      const r = await fetch('/api/ville/outbox/fichier?id=' + encodeURIComponent(top.id), { cache: 'no-store' })
      if (!r.ok) {
        const ct = String(r.headers.get('content-type') || '').toLowerCase()
        const j = ct.includes('json') ? await r.json().catch(() => ({})) : {}
        throw Error(j.error || ('HTTP ' + r.status))
      }
      const content = await r.text()
      if (seq !== detail.seq) return
      const item = ((ecranState.data?.outbox?.items) || []).find(x => String(x.id) === String(top.id)) || null
      detail.file = { id: top.id, content, item, contentType: r.headers.get('content-type') || '', sha: r.headers.get('x-outbox-sha256') || item?.empreinte || '' }
      detail.loading = false; renderEcran(); return
    }
    const r = await fetch('/api/ville/edict/production?kind=' + encodeURIComponent(top.kind) + '&id=' + encodeURIComponent(top.id), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (seq !== detail.seq) return
    if (!r.ok || j.ok === false) throw Error(j.error || ('HTTP ' + r.status))
    detail.data = j
    if (top.kind === 'delivery') {
      const hasContour = Boolean(j.delivery?.zone?.hasContour)
      try {
        const ar = await fetch(ficheAtlasUrl(top.id, hasContour), { cache: 'no-store' })
        const atlas = await ar.json().catch(() => ({}))
        if (seq !== detail.seq) return
        if (ar.ok && atlas.ok !== false) detail.atlas = atlas
      } catch {}
    }
    detail.loading = false; renderEcran()
  } catch (e) {
    if (seq !== detail.seq) return
    detail.loading = false; detail.error = String(e?.message || e)
    renderEcran()
  }
}
function detailView() {
  const top = detail.stack.at(-1)
  if (!top) return ''
  const tabLabel = (ECRAN_TABS.find(([id]) => id === ecranState.tab) || ECRAN_TABS[0])[1]
  const kindLabel = FICHE_LABELS[top.kind] || top.kind
  const back = `<nav class="ecranCrumb" aria-label="Chemin de retour"><button type="button" class="ecranBack" data-fiche-back>← ${detail.stack.length > 1 ? 'Retour' : 'Retour à ' + esc(tabLabel)}</button><span>Écran de la ville › ${esc(tabLabel)} › ${esc(kindLabel)}</span></nav>`
  if (detail.loading) return `${back}<p class="ecranEmpty">Lecture de la fiche réelle…</p>`
  if (detail.error) return `${back}<p class="errline">${esc(detail.error)}</p>`
  if (top.kind === 'piece') {
    const dro = ecranState.data?.droits
    const p = (dro?.pieces || []).find(x => String(x.id) === String(top.id))
    if (!p) return `${back}<p class="errline">Pièce introuvable.</p>`
    return `${back}${pieceDetailHtml(p, dro, ecranState.data?.outbox)}`
  }
  if (top.kind === 'outbox') return `${back}${outboxFileHtml(detail.file, detail.file?.item || ((ecranState.data?.outbox?.items) || []).find(x => String(x.id) === String(top.id)) || {}, detail.error)}`
  return `${back}${renderEcranFiche(top.kind, detail.data, detail.atlas, detail.stack.length, true)}`
}

// ── Dialogue plein écran unique : confortable sur téléphone, fermeture claire, zones 44 px ──
function ensureEcran() {
  if (ecranState.dlg || typeof document === 'undefined') return
  const dlg = document.createElement('dialog')
  dlg.id = 'ecranAir'
  dlg.setAttribute('aria-label', 'Écran de la ville')
  dlg.innerHTML = '<div class="ecranGrip" data-ecran-grip role="button" aria-label="Glisser vers le bas pour fermer l’écran"></div><div id="ecranWrap"></div>'
  document.body.append(dlg)
  // Panneau non modal : la ville reste visible et cliquable au-dessus. Fermeture d'un geste
  // (glisser la poignée vers le bas), par le bouton Fermer ou par Échap.
  const grip = dlg.querySelector('[data-ecran-grip]')
  if (grip) {
    let startY = null
    grip.addEventListener('pointerdown', e => { startY = e.clientY; try { grip.setPointerCapture(e.pointerId) } catch {} })
    grip.addEventListener('pointermove', e => { if (startY != null && e.clientY - startY > 56) { startY = null; dlg.close() } })
    const stop = () => { startY = null }
    grip.addEventListener('pointerup', stop); grip.addEventListener('pointercancel', stop)
  }
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); dlg.close() } })
  dlg.addEventListener('submit', e => {
    const form = e.target?.closest?.('[data-console-form]')
    if (form) { e.preventDefault(); handleConsoleForm(form) }
  })
  dlg.addEventListener('change', e => { handleConsoleChange(e.target) })
  dlg.addEventListener('click', e => {
    const t = e.target
    if (typeof t.closest === 'function' && t.closest('[data-console-section],[data-console-editer-fournisseur],[data-console-annuler-edition],[data-console-supprimer-fournisseur],[data-console-tester-fournisseur],[data-console-enregistrer-fournisseur],[data-console-tester-modele],[data-console-enregistrer-modele],[data-console-creer-agent],[data-console-configurer-agent],[data-console-annuler-edition-agent],[data-console-annuler-sous-agent],[data-console-enregistrer-agent-edition],[data-console-arreter-agent],[data-console-relancer-agent],[data-console-promouvoir-agent],[data-console-sous-agent],[data-console-redemarrer-gateway],[data-console-enregistrer-profil]')) {
      e.stopPropagation(); void handleConsoleClick(t); return
    }
    const hudAct = t.closest('[data-hud-act]')
    if (hudAct) { e.stopPropagation(); window.dispatchEvent(new CustomEvent('hud-action', { detail: { act: hudAct.dataset.hudAct } })); return }
    const tab = t.closest('[data-ecran-tab]')
    if (tab) { ecranState.tab = tab.dataset.ecranTab; ecranState.ordre = null; resetDetail(); renderEcran(); return }
    const natureBtn = t.closest('[data-activite-nature]')
    if (natureBtn) { e.stopPropagation(); ecranState.nature = natureBtn.dataset.activiteNature || 'tous'; ecranState.ordre = null; resetDetail(); renderEcran(); return }
    const ordreOuvrir = t.closest('[data-ordre-ouvrir]')
    if (ordreOuvrir) { e.stopPropagation(); dlg.close(); window.dispatchEvent(new CustomEvent('open-ville', { detail: { tab: 'ordonner' } })); return }
    if (t.closest('[data-parler-agents]')) { e.stopPropagation(); dlg.close(); window.dispatchEvent(new CustomEvent('open-ville')); return }
    const ordreBack = t.closest('[data-ordre-back]')
    if (ordreBack) { e.stopPropagation(); ecranState.ordre = null; renderEcran(); return }
    const ordreOpen = t.closest('[data-ordre-open]')
    if (ordreOpen) {
      e.stopPropagation()
      const id = ordreOpen.dataset.ordreOpen
      const part = ordreOpen.dataset.ordrePart
      ecranState.tab = 'activite'; ecranState.nature = 'tous'; resetDetail()
      ecranState.ordre = { id, part: part != null && part !== '' ? part : null }
      renderEcran(); return
    }
    if (t.closest('[data-ecran-toggle-size]')) {
      ecranState.agrandi = !ecranState.agrandi
      dlg.classList.toggle('ecranAgrandi', ecranState.agrandi)
      renderEcran()
      return
    }
    if (t.closest('[data-ecran-close]')) { dlg.close(); window.dispatchEvent(new CustomEvent('activite-refresh')); return }
    if (t.closest('[data-ecran-refresh]')) { refreshEcran(); if (detail.stack.length) loadDetail(); return }
    const back = t.closest('[data-fiche-back]') || t.closest('[data-pieces-back]')
    if (back) {
      e.stopPropagation()
      detail.stack.pop(); detail.data = null; detail.atlas = null; detail.file = null; detail.error = ''
      if (detail.stack.length) loadDetail(); else { setPiecesFocus(''); renderEcran() }
      return
    }
    if (t.closest('[data-fiche-close]')) { e.stopPropagation(); resetDetail(); setPiecesFocus(''); renderEcran(); return }
    const fiche = t.closest('[data-fiche]')
    if (fiche) {
      e.stopPropagation()
      const raw = fiche.dataset.fiche || ''
      const i = raw.indexOf(':')
      if (i > 0) openDetail(raw.slice(0, i), raw.slice(i + 1), true)
      return
    }
    const autoF = t.closest('[data-auto-filter]')
    if (autoF) { e.stopPropagation(); ecranState.filtre = autoF.dataset.autoFilter || 'toutes'; renderEcran(); return }
    const auto = t.closest('[data-open-autonomie]')
    if (auto) {
      e.stopPropagation()
      ecranState.filtre = auto.dataset.openAutonomie || 'toutes'; ecranState.tab = 'decisions'
      resetDetail(); renderEcran(); return
    }
    const org = t.closest('[data-open-organisation]')
    if (org) {
      e.stopPropagation()
      const raw = org.dataset.openOrganisation || ''
      const i = raw.indexOf(':')
      ecranState.tab = 'objectifs'; resetDetail()
      if (i > 0) openDetail(raw.slice(0, i), raw.slice(i + 1), true); else renderEcran()
      return
    }
    const piece = t.closest('[data-open-pieces]')
    if (piece) {
      e.stopPropagation()
      const id = piece.dataset.openPieces || ''
      ecranState.tab = 'production'; resetDetail()
      if (id) openDetail('piece', id, true); else renderEcran()
      return
    }
    const outbox = t.closest('[data-outbox-open]')
    if (outbox) { e.stopPropagation(); ecranState.tab = 'production'; resetDetail(); openDetail('outbox', outbox.dataset.outboxOpen, true); return }
    const goto = t.closest('[data-ecran-goto]')
    if (goto) {
      e.preventDefault()
      const sel = goto.dataset.ecranGoto
      const host = sel === '#ecranBureauxLink' ? null : ecranState.body?.querySelector(sel)
      if (host) host.scrollIntoView({ block: 'start' }); else if (sel === '#ecranBureauxLink') { ecranState.tab = 'bureaux'; resetDetail(); renderEcran() } else if (sel === '#ecranObjectifsLink') { ecranState.tab = 'objectifs'; resetDetail(); renderEcran() }
      return
    }
    const visit = t.closest('[data-visit-bureau]')
    if (visit) { e.stopPropagation(); dlg.close(); window.dispatchEvent(new CustomEvent('visit-office', { detail: { bureauId: visit.dataset.visitBureau } })); return }
    const fil = t.closest('[data-open-ville-agent]')
    if (fil) { e.stopPropagation(); dlg.close(); window.dispatchEvent(new CustomEvent('open-ville', { detail: { personnage: fil.dataset.openVilleAgent } })); return }
    const focusAgent = t.closest('[data-focus-agent]')
    if (focusAgent) { e.stopPropagation(); dlg.close(); window.dispatchEvent(new CustomEvent('focus-agent', { detail: { id: focusAgent.dataset.focusAgent } })); return }
  })
  dlg.addEventListener('close', () => {
    ecranState.agrandi = false; dlg.classList.remove('ecranAgrandi')
    clearInterval(ecranState.timer); ecranState.timer = null
    clearInterval(ecranState.spin); ecranState.spin = null
    resetDetail(); setPiecesFocus('')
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
        <button type="button" class="ecranClose" data-parler-agents aria-label="Parler à un agent">Parler</button>
        <button type="button" class="ecranIconBtn" data-ecran-refresh aria-label="Actualiser l’écran">⟳</button>
        <button type="button" class="ecranIconBtn ecranSizeBtn" data-ecran-toggle-size aria-label="${ecranState.agrandi ? 'Réduire le panneau' : 'Agrandir le panneau'}" aria-expanded="${ecranState.agrandi}">${ecranState.agrandi ? '▾' : '▴'}</button>
        <button type="button" class="ecranClose" data-ecran-close aria-label="Fermer l’écran">Fermer ×</button>
      </div>
    </header>
    <nav class="ecranTabs" role="tablist" aria-label="Onglets de l’écran de la ville">
      ${ECRAN_TABS.map(([id, label]) => `<button type="button" role="tab" data-ecran-tab="${esc(id)}" aria-selected="${known === id}" aria-pressed="${known === id}">${esc(label)}</button>`).join('')}
    </nav>
    <p class="ecranStatus ${ecranState.error ? 'errline' : ''}" role="status">${esc(status)}</p>
    <main class="ecranBody" id="ecranBody" aria-live="polite">${detail.stack.length ? detailView() : ecranView(known, d, { nature: ecranState.nature, ordre: ecranState.ordre })}</main>`
  const nb = ecranState.body.querySelector('#ecranBody')
  if (nb) nb.scrollTop = keepTop
  startSpin()
}

function startSpin() {
  clearInterval(ecranState.spin); ecranState.spin = null
  if (ecranState.tab !== 'globe' || detail.stack.length || !ecranState.dlg?.open || typeof window === 'undefined') return
  ecranState.spin = setInterval(() => {
    if (!ecranState.dlg?.open || ecranState.tab !== 'globe' || detail.stack.length || document.hidden) return
    ecranState.globeLon = (ecranState.globeLon + 4) % 360
    const host = ecranState.body?.querySelector('#ecranGlobe')
    if (host) host.innerHTML = globeSvg(ecranState.data || {}, ecranState.globeLon).svg
  }, 400)
}

export function openEcran(tab = null, opts = {}) {
  ensureEcran()
  if (!ecranState.dlg) return
  if (opts.filtre) ecranState.filtre = opts.filtre
  if (tab && ECRAN_TABS.some(([id]) => id === tab)) ecranState.tab = tab
  ecranState.ordre = null
  // show() non modal : pas de ::backdrop, la ville reste visible et cliquable derrière.
  if (!ecranState.dlg.open) { ecranState.agrandi = false; ecranState.dlg.classList.remove('ecranAgrandi'); ecranState.dlg.show() }
  resetDetail()
  if (opts.fiche) {
    const i = String(opts.fiche).indexOf(':')
    if (i > 0) openDetail(String(opts.fiche).slice(0, i), String(opts.fiche).slice(i + 1), true)
  } else if (opts.piece) openDetail('piece', String(opts.piece), true)
  else renderEcran()
  refreshEcran()
  if (!ecranState.timer) ecranState.timer = setInterval(() => { if (ecranState.dlg?.open && !document.hidden) refreshEcran() }, 8000)
}

if (typeof window !== 'undefined') {
  window.addEventListener('city-production', () => { if (!ecranState.loading) refreshEcran() })
  window.addEventListener('autonomie-updated', () => { if (!ecranState.loading) refreshEcran() })
  window.addEventListener('droits-updated', () => { if (!ecranState.loading) refreshEcran() })
  window.addEventListener('ecran-open', e => { const o = e.detail || {}; openEcran(o.tab || null, o) })
  window.addEventListener('ecran-fiche', e => {
    const o = e.detail || {}
    if (!o.kind || o.id == null || o.id === '') return
    if (ecranState.dlg?.open) openDetail(String(o.kind), String(o.id), true)
    else openEcran('production', { fiche: String(o.kind) + ':' + String(o.id) })
  })
  window.addEventListener('ecran-close', () => { ecranState.dlg?.close() })
  window.addEventListener('ecran-console-refresh', e => {
    if (!ecranState.dlg?.open) return
    if (e.detail?.recharger) { void refreshEcran(Boolean(e.detail?.force)); return }
    renderEcran()
  })
  setInterval(() => { if (!document.hidden && !ecranState.loading) refreshEcran() }, 12000)
}
