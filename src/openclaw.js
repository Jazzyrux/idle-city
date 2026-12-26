// Écran OpenClaw · passerelle, profils, mémoire, outils et supervision.
// Lit uniquement les routes réelles /api/staff/runtime et /api/staff/desk.
const $ = id => document.getElementById(id)
const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const when = t => t ? new Date(t).toLocaleString('fr-FR') : '—'
const stateEl = $('state')
let selected = null
let people = []
const lockLabels = { active: 'cycle actif', sleep: 'veille', free: 'libre' }
const laneLabels = { office: 'Bureau', desk: 'Dialogue', peer: 'Avis', turn: 'Discussion complète' }
const runStates = { running: 'en cours', failed: 'échec', expired: 'interrompu', ok: 'terminé' }
const agentStates = { working: 'En cours', review: 'En revue', idle: 'Disponible', blocked: 'Bloqué', ok: 'Vérifié', error: 'Échec', delegated: 'Délégué' }

async function json(path, options) {
  const r = await fetch(path, options || { cache: 'no-store' })
  const data = await r.json()
  if (!r.ok) throw Error(data.message || data.error || ('HTTP ' + r.status))
  return data
}

async function loadRuntime() {
  const r = await json('/api/staff/runtime')
  $('status').innerHTML = [
    ['Passerelle OpenClaw', r.relayOnline ? 'en ligne' : 'hors ligne'],
    ['Moteur', r.engine || '—'],
    ['Discussion', r.chat ? 'configurée' : 'désactivée'],
    ['Navigateur', r.browser ? 'configuré' : 'désactivé'],
    ['Capacité', (r.slots ?? '—') + ' / ' + (r.limit ?? '—') + ' appels'],
    ['Verrou', lockLabels[r.lock] || r.lock || '—'],
  ].map(([label, value]) => '<div class="card"><small>' + esc(label) + '</small><strong>' + esc(value) + '</strong></div>').join('')
  const metrics = Array.isArray(r.metrics) ? r.metrics : []
  $('supervision').innerHTML = '<h2>Supervision · dernières 24 h</h2>' +
    '<p><small>' + esc(r.people?.length || 0) + ' profils · ' + esc(metrics.length) + ' lignes de mesure' +
    (r.lock === 'free' ? '' : ' · verrou jusqu’au ' + esc(when(r.until))) + '</small></p>' +
    (metrics.length ? '<div class="scroll"><table><thead><tr><th>Agent</th><th>Voie</th><th>En cours</th><th>Réussites</th><th>Échecs</th><th>Expirations</th><th>Dernier</th></tr></thead><tbody>' +
      metrics.map(m => '<tr><td>' + esc(people.find(p => p.i === m.agent)?.name || ('#' + m.agent)) + '</td><td>' + esc(laneLabels[m.lane] || m.lane) +
        '</td><td>' + (m.active ?? '—') + '</td><td>' + (m.succeeded ?? '—') + '</td><td>' + (m.failed ?? '—') + '</td><td>' + (m.expired ?? '—') +
        '</td><td>' + esc(when(m.latest)) + '</td></tr>').join('') + '</tbody></table></div>' : '<p>Aucune exécution enregistrée sur 24 h.</p>')
  people = Array.isArray(r.people) ? r.people : []
  if (!people.length) {
    $('profiles').innerHTML = '<h2>Profils</h2><p>Aucun profil dans l’état des bureaux. Le premier cycle /api/staff/pulse crée le roster.</p>'
    return
  }
  if (selected === null || !people.some(p => p.i === selected)) selected = people[0].i
  renderProfiles()
  await loadDesk(selected)
}

function renderProfiles() {
  $('profiles').innerHTML = '<h2>Profils · ' + people.length + '</h2>' +
    '<p><small>Chaque profil correspond à un espace de travail OpenClaw. Sélectionne un poste pour lire sa mémoire, ses outils et ses échanges réels.</small></p>' +
    '<div class="profiles">' + people.map(p => '<button type="button" data-agent="' + p.i + '" aria-pressed="' + (p.i === selected) + '">' +
      esc(p.name) + '<br><small>' + esc(p.office || '') + ' · #' + p.i + '</small></button>').join('') + '</div>'
}

async function loadDesk(i) {
  $('desk').innerHTML = '<h2>Poste</h2><p>Lecture du profil…</p>'
  try {
    const d = await json('/api/staff/desk?agent=' + i)
    const p = d.current || {}
    const name = id => id === -1 ? 'Vous' : (d.people || []).find(x => x.i === id)?.name || ('#' + id)
    $('desk').innerHTML =
      '<h2>' + esc(name(i)) + ' · poste de travail</h2>' +
      '<div class="grid">' +
        '<div class="card"><small>État</small><strong>' + esc(agentStates[p.state] || p.state || '—') + '</strong></div>' +
        '<div class="card"><small>Cycle</small><strong>' + esc(d.cycle ?? '—') + '</strong></div>' +
        '<div class="card"><small>Mis à jour</small><strong>' + esc(when(d.updated)) + '</strong></div>' +
        '<div class="card"><small>Modèle passerelle</small><strong>' + esc(d.gateway ? 'OpenClaw' : 'Standard') + '</strong></div>' +
      '</div>' +
      '<p><b>' + esc(p.mission || p.task || 'Mission non renseignée') + '</b></p>' +
      (p.note ? '<p>' + esc(p.note) + '</p>' : '') +
      '<h3>Droits du profil</h3><p>' + ((p.rights || []).map(x => '<span class="tag">' + esc(x) + '</span>').join('') || 'Aucun droit attribué') + '</p>' +
      '<h3>Lectures autorisées</h3><p>' + ((d.available || []).map(x => '<span class="tag">' + esc(x) + '</span>').join('') || 'Aucune lecture attribuée') + '</p>' +
      '<h3>Outils</h3>' + ((d.tools || []).length ? '<ul>' + d.tools.map(t => '<li>' + esc(t.name) + ' · ' + esc(t.id) + ' · v' + esc(t.version) + '</li>').join('') + '</ul>' : '<p>Aucun outil attaché à ce profil.</p>') +
      '<h3>Mémoire du poste · ' + ((d.memory || []).length) + '</h3>' +
      ((d.memory || []).length ? '<ul>' + d.memory.map(m => '<li><small>' + esc(when(m.at)) + ' · #' + m.id + '</small><br>' + esc(m.body) + '</li>').join('') + '</ul>' : '<p>Aucun repère mémorisé.</p>') +
      '<h3>Notices du lot · ' + ((d.documents || []).length) + '</h3>' +
      ((d.documents || []).length ? '<ul>' + d.documents.map(x => '<li>' + esc(x.title) + '<br><small>' + esc(x.publisher) + ' · ' + esc(x.licence) + '</small></li>').join('') + '</ul>' : '<p>Aucune notice rattachée.</p>') +
      '<h3>Exécutions du poste</h3>' +
      ((d.runtime || []).length ? '<ul>' + d.runtime.map(x => '<li>' + esc(laneLabels[x.lane] || x.lane) + ' · ' + esc(runStates[x.state] || x.state) + ' · ' + esc(when(x.started)) +
        (x.finished ? ' · ' + (x.finished - x.started) + ' ms' : '') + '</li>').join('') + '</ul>' : '<p>Aucune exécution récente.</p>') +
      '<h3>Échanges du poste · ' + ((d.messages || []).length) + '</h3>' +
      ((d.messages || []).length ? '<div class="thread">' + d.messages.slice().reverse().map(m =>
        '<div class="msg' + (m.sender === -1 ? ' mine' : '') + '"><small>' + esc(name(m.sender)) + ' → ' + esc(name(m.recipient)) + ' · ' + esc(m.kind) + ' · ' + esc(when(m.at)) + '</small><br>' + esc(m.body) + '</div>').join('') + '</div>'
        : '<p>Aucun échange récent sur ce poste.</p>')
  } catch (e) {
    $('desk').innerHTML = '<h2>Poste</h2><p>Lecture impossible : ' + esc(e.message) + '</p>'
  }
}

$('profiles').onclick = e => {
  const b = e.target.closest('button[data-agent]')
  if (!b) return
  selected = +b.dataset.agent
  renderProfiles()
  loadDesk(selected)
}
;(async () => {
  try {
    await loadRuntime()
    stateEl.textContent = 'Passerelle, profils, mémoire, outils et supervision · actualisation automatique toutes les 12 s'
  } catch (e) {
    stateEl.className = 'error'
    stateEl.textContent = 'OpenClaw indisponible : ' + e.message
  }
})()
setInterval(() => { if (!document.hidden) loadRuntime().catch(() => {}) }, 12000)
