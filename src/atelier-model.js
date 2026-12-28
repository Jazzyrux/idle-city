// Modèle partagé de l'atelier : une seule version des liens, des unités et des
// valeurs manquantes. Un champ absent s'affiche « — », jamais 0, NaN ou undefined.
export const DASH = '—'
const finite = v => typeof v === 'number' && Number.isFinite(v)
const asDate = t => {
  if (t == null || t === '') return null
  const d = new Date(t)
  return Number.isFinite(d.getTime()) ? d : null
}
export const dash = v => {
  if (v == null) return DASH
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : DASH
  if (typeof v === 'string') return v.trim() ? v : DASH
  if (typeof v === 'boolean') return v ? 'oui' : 'non'
  return DASH
}
export const numDash = v => finite(v) ? v.toLocaleString('fr-FR') : DASH
export const valueDash = (v, unit) => {
  if (!finite(v)) return DASH
  const u = unit == null ? '' : String(unit).trim()
  return v.toLocaleString('fr-FR') + (u ? ' ' + u : '')
}
export const countDash = v => finite(v) ? v.toLocaleString('fr-FR') : DASH

// Heure locale de Jules : UTC+11 fixe (Etc/GMT-11), jamais UTC−5 ni l'heure du serveur.
export const JULES_TZ = 'Etc/GMT-11'
export const JULES_TZ_LABEL = 'UTC+11'
function tzShort(d) {
  try {
    const name = new Intl.DateTimeFormat('fr-FR', { timeZone: JULES_TZ, timeZoneName: 'short' }).formatToParts(d)
      .find(p => p.type === 'timeZoneName')?.value || ''
    return /11/.test(name) ? JULES_TZ_LABEL : (name || JULES_TZ_LABEL)
  } catch { return JULES_TZ_LABEL }
}
export const clockDash = t => {
  const d = asDate(t)
  if (!d) return DASH
  return [d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: JULES_TZ }), tzShort(d)]
    .filter(Boolean).join(' ')
}
export const whenDash = t => {
  const d = asDate(t)
  if (!d) return DASH
  return [d.toLocaleString('fr-FR', { timeZone: JULES_TZ }), tzShort(d)].filter(Boolean).join(' ')
}
export const fullTime = t => {
  const d = asDate(t)
  return d ? whenDash(d) : null
}
export const clock = t => {
  const d = asDate(t)
  return d ? clockDash(d) : null
}
export const utcClock = t => {
  const d = asDate(t)
  return d ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }) + ' UTC' : null
}

export const typeLabels = { region: 'région', province: 'province', departement: 'département', country: 'pays', ville: 'ville', scope: 'ville' }
export const typeLabel = t => t ? (typeLabels[String(t).toLowerCase()] || String(t)) : DASH
export const zoneMeta = z => {
  const parts = [z?.type ? typeLabel(z.type) : null, z?.country || null, z?.code && String(z.code) !== String(z.country) ? z.code : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : DASH
}
export const zoneName = z => z?.title || z?.label || z?.key || DASH
export const sourceName = s => s?.name || s?.dataset || s?.key || DASH

export function deliveryView(d) {
  const x = d || {}
  return {
    id: x.id || '',
    zone: zoneName(x.zone),
    zoneKey: x.zone?.key || '',
    zoneMeta: zoneMeta(x.zone),
    theme: dash(x.theme),
    value: valueDash(x.value, x.unit),
    unit: x.unit == null || x.unit === '' ? DASH : String(x.unit),
    agent: dash(x.agent?.name || x.agent?.id),
    agentId: x.agent?.id || '',
    bureau: dash(x.bureau?.label || x.bureau?.id),
    bureauId: x.bureau?.id || '',
    task: x.task && x.task.id != null ? 'n°' + x.task.id + (x.task.titre ? ' · ' + x.task.titre : '') : DASH,
    taskId: x.task && x.task.id != null ? String(x.task.id) : '',
    source: sourceName(x.source),
    sourceKey: x.source?.key || '',
    at: x.writtenAt || x.at || x.measuredAt || null,
    atText: clockDash(x.writtenAt || x.at || x.measuredAt),
    measuredText: whenDash(x.measuredAt),
  }
}

export const hierarchyStateLabels = {
  planifie: 'planifié', planifiee: 'planifiée', recue: 'reçue', en_revue: 'en revue',
  distribuee: 'distribuée', en_cours: 'en cours', bloque: 'bloqué', bloquee: 'bloquée',
  rejetee: 'rejetée', termine: 'terminé', terminee: 'terminée', ouverte: 'ouverte',
}
export const hierarchyState = v => hierarchyStateLabels[v] || dash(v)
export const progressPct = v => finite(v) ? Math.round(Math.max(0, Math.min(1, v)) * 100) + ' %' : DASH
export const budgetDash = v => finite(v) ? valueDash(v, '₳') : DASH
export const remainingCount = (target, reached) => finite(target) && finite(reached) ? Math.max(0, target - reached) : null

// Chaîne complète : objectif d'ensemble → projet → sous-projet → mission → objectif →
// tâche → sous-tâche → source → agent → bureau → livraison → zone → mesure.
// Sans hiérarchie liée (ancienne livraison), la chaîne historique reste lisible.
export function chainLinks(d) {
  const v = deliveryView(d)
  const h = d?.hierarchie
  if (h && typeof h === 'object') {
    const step = (kind, node, sub, label) => ({
      kind, id: node?.id != null ? String(node.id) : '', label: label || node?.label || DASH, sub,
    })
    const taskId = h.task?.tache != null ? String(h.task.tache)
      : h.task?.id != null ? String(h.task.id).replace(/^tache:/, '') : ''
    return [
      step('goal', h.goal, 'objectif d’ensemble'),
      step('project', h.project, 'projet'),
      step('subproject', h.subproject, 'sous-projet'),
      step('mission', h.mission, 'mission'),
      step('objective', h.objective, 'objectif'),
      { kind: 'task', id: taskId, label: h.task?.label || v.task, sub: 'tâche' },
      step('subtask', h.subtask, 'sous-tâche'),
      { kind: 'source', id: v.sourceKey, label: v.source, sub: 'source' },
      { kind: 'agent', id: v.agentId, label: v.agent, sub: 'agent' },
      { kind: 'bureau', id: v.bureauId, label: v.bureau, sub: 'bureau' },
      { kind: 'delivery', id: v.id, label: v.value, sub: 'livraison' },
      { kind: 'zone', id: v.zoneKey, label: v.zone, sub: 'zone' },
      { kind: 'measure', id: v.id, label: 'Carte ATLAS', sub: 'mesure' },
    ]
  }
  return [
    { kind: 'source', id: v.sourceKey, label: v.source, sub: 'source' },
    { kind: 'task', id: v.taskId, label: v.task, sub: 'tâche' },
    { kind: 'agent', id: v.agentId, label: v.agent, sub: 'agent' },
    { kind: 'bureau', id: v.bureauId, label: v.bureau, sub: 'bureau' },
    { kind: 'delivery', id: v.id, label: v.value, sub: 'livraison' },
    { kind: 'zone', id: v.zoneKey, label: v.zone, sub: 'zone' },
    { kind: 'measure', id: v.id, label: 'Carte ATLAS', sub: 'mesure' },
  ]
}

export function officeAgentView(person, livePerson, working, prodAgent) {
  const p = person || {}
  const l = livePerson || {}
  const w = working || {}
  const a = prodAgent || {}
  const task = w.task && w.task.id != null
    ? 'n°' + w.task.id + (w.task.titre ? ' · ' + w.task.titre : '')
    : DASH
  const zone = w.zone?.title || w.zone?.label || w.zone?.key || DASH
  return {
    id: p.id || l.id || w.agent?.id || a.id || '',
    name: p.name || l.name || w.agent?.name || a.name || DASH,
    role: p.role || l.role || w.agent?.role || a.role || DASH,
    glyph: p.glyph || l.glyph || '●',
    office: p.office || l.office || a.bureau?.id || '',
    bureau: p.bureau || a.bureau?.label || l.bureau || DASH,
    building: p.building || l.building || DASH,
    room: p.room || l.room || DASH,
    status: p.status || l.status || w.status || a.status || DASH,
    action: w.action || l.lastAction || a.lastAction || DASH,
    detail: w.detail || l.lastResult || a.lastResult || DASH,
    task,
    taskId: w.task && w.task.id != null ? String(w.task.id) : '',
    zone,
    zoneKey: w.zone?.key || '',
    at: w.at || l.lastExecutionAt || l.lastAt || a.lastAt || null,
    atText: clockDash(w.at || l.lastExecutionAt || l.lastAt || a.lastAt),
    deliveries: finite(a.count) ? a.count : null,
    deliveriesText: countDash(a.count),
  }
}

export function deliveryHours(d) {
  const t = d?.writtenAt || d?.at || d?.measuredAt
  const date = asDate(t)
  return date ? date.getTime() : null
}
