// Idle City · Écosystème autonome : décisions réelles, RH, besoins et reprises.
// Une seule vue lisible sur iPhone : qui a décidé, quoi, pourquoi et avec quelle donnée réelle.
import { DASH, dash, numDash, countDash, clockDash, whenDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const autoState = { dlg: null, body: null, data: null, loading: false, error: '', seq: 0, timer: null, filtre: 'toutes' }

const AUTO_FILTRES = [
  ['toutes', 'Toutes'], ['rh', 'RH'], ['delegation', 'Délégation'], ['evolution', 'Évolution'], ['mesure', 'Mesures'], ['notation', 'Notation'], ['escalade', 'Escalades'],
]
const PROOF_LABELS = {
  tache: 'Tâche', zone: 'Zone', mesuresManquantes: 'Mesures manquantes', zonesEnAttente: 'Zones en attente',
  mesuresEnAttente: 'Mesures en attente', source: 'Source', releve: 'Relevé', sousTaches: 'Sous-tâches',
  livraisons: 'Livraisons', ids: 'Identifiants livrés', role: 'Rôle', roles: 'Rôles', bureaux: 'Bureaux',
  bureau: 'Bureau', budgetRestant: 'Budget restant', cout: 'Coût', agents: 'Agents', plafondAgents: 'Plafond agents',
  robots: 'Robots', plafondRobots: 'Plafond robots', zonesRestantes: 'Zones restantes', projet: 'Projet',
  statutAvant: 'Statut avant', statutApres: 'Statut après', mission: 'Mission', missionsSansAgent: 'Missions sans agent',
  tachesBloquees: 'Tâches bloquées', profilsInutilises: 'Profils inutilisés', executionsAgent: 'Exécutions de l’agent',
  livraisonsAgent: 'Livraisons de l’agent', executions: 'Exécutions', succes: 'Succès', echecs: 'Échecs',
  note: 'Note', xp: 'XP', xpAvant: 'XP avant', xpApres: 'XP après', moyenneBureau: 'Moyenne du bureau',
  gradeAvant: 'Grade avant', gradeApres: 'Grade après', de: 'De', vers: 'Vers', besoinOrigine: 'Besoin d’origine',
  besoinDestination: 'Besoin de destination', scoreOrigine: 'Score d’origine', scoreDestination: 'Score de destination',
  tentatives: 'Tentatives', maxTentatives: 'Tentatives max', raison: 'Raison', etat: 'État', ageMs: 'Âge (ms)',
  cree: 'Créée', roleEchoue: 'Rôle en échec', roleRedistribue: 'Rôle redistribué', derniersResultats: 'Derniers résultats',
  rapport: 'Rapport', dernieres: 'Dernières exécutions', executePar: 'Exécuté par', cible: 'Cible', decision: 'Décision',
  zones: 'Zones', pays: 'Pays', mesures: 'Mesures', livrees: 'Livrées', restantes: 'Restantes',
}
const PROOF_INTERDITS = new Set(['ids'])

function proofValue(v) {
  if (v == null || v === '') return DASH
  if (Array.isArray(v)) return v.length ? v.map(x => typeof x === 'object' ? proofValue(x) : String(x)).join(' · ') : DASH
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${PROOF_LABELS[k] || k} : ${proofValue(x)}`).join(' · ') || DASH
  if (typeof v === 'boolean') return v ? 'oui' : 'non'
  return String(v)
}
function proofHtml(obj) {
  if (!obj || typeof obj !== 'object') return `<span class="muted">Donnée déclencheuse : ${DASH}</span>`
  const entries = Object.entries(obj).filter(([k, v]) => !PROOF_INTERDITS.has(k) && v != null && v !== '' && !(Array.isArray(v) && !v.length))
  if (!entries.length) return `<span class="muted">Donnée déclencheuse : ${DASH}</span>`
  return entries.slice(0, 12).map(([k, v]) => `<span class="autoProofItem"><b>${esc(PROOF_LABELS[k] || k)}</b> ${esc(proofValue(v))}</span>`).join('')
}

function ensureAuto() {
  if (autoState.dlg) return
  const dlg = document.createElement('dialog')
  dlg.id = 'autonomie'
  dlg.setAttribute('aria-label', 'Écosystème autonome')
  dlg.innerHTML = '<main id="autonomieBody"></main>'
  document.body.append(dlg)
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
  dlg.addEventListener('close', () => {
    clearInterval(autoState.timer); autoState.timer = null
    if (autoState.body) autoState.body.innerHTML = ''
  })
  autoState.dlg = dlg
  autoState.body = dlg.querySelector('#autonomieBody')
}

export async function refreshAutonomie() {
  try {
    const r = await fetch('/api/ville/edict/autonomie', { cache: 'no-store' })
    if (!r.ok) throw Error('HTTP ' + r.status)
    const j = await r.json().catch(() => ({}))
    if (!j.ok) throw Error(j.error || 'Réponse illisible')
    autoState.data = j
    autoState.error = ''
  } catch (e) { autoState.error = String(e?.message || e) }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('autonomie-updated'))
  if (autoState.dlg?.open) renderAuto()
  return autoState.data
}

function actionLabel(d, data) {
  return (data?.actions && data.actions[d.action]) || d.action_label || d.action || DASH
}
function mouvementLabel(action, data) {
  const code = action === 'notation' ? 'noter' : action === 'promotion' ? 'promouvoir' : action === 'sanction' ? 'sanctionner' : action
  return (data?.actions && data.actions[code]) || code || DASH
}
function actorHtml(d) {
  return `<b>${esc(dash(d.acteur_nom || d.acteur))}</b>${d.categorie_label ? ` · ${esc(dash(d.categorie_label))}` : ''}${d.bureau_label ? ` · ${esc(d.bureau_label)}` : ''}`
}
function targetHtml(d) {
  const label = esc(dash(d.cible_label || d.cible))
  if (d.ref_mission) return `<button type="button" class="inlineLink" data-fiche="mission:${esc(d.ref_mission)}">${label}</button>`
  if (d.ref_projet) return `<button type="button" class="inlineLink" data-fiche="project:${esc(d.ref_projet)}">${label}</button>`
  if (d.ref_tache != null) return `<button type="button" class="inlineLink" data-fiche="task:${esc(d.ref_tache)}">${label}</button>`
  return label
}
function decisionRow(d, data) {
  const statut = d.statut && d.statut !== 'appliquee' ? `<span class="autoStatut ${esc(d.statut)}">${esc(d.statut === 'refusee' ? 'refusée' : d.statut === 'escaladee' ? 'escaladée' : d.statut)}</span>` : ''
  return `<article class="autoRow">
    <div class="autoTop"><span class="autoAction cat-${esc(d.categorie || 'autre')}">${esc(actionLabel(d, data))}</span>${statut}<time>${esc(whenDash(d.at))}</time></div>
    <div class="autoWho">${actorHtml(d)}</div>
    <div class="autoTarget">Cible : ${targetHtml(d)}</div>
    <p class="autoMotif">${esc(dash(d.motif))}</p>
    <div class="autoProof">${proofHtml(d.declencheur)}</div>
  </article>`
}
function filteredDecisions(data) {
  const list = Array.isArray(data?.decisions) ? data.decisions : []
  if (autoState.filtre === 'toutes') return list
  if (autoState.filtre === 'escalade') return list.filter(d => d.categorie === 'escalade' || d.action === 'escalader_jules' || d.statut === 'escaladee')
  return list.filter(d => d.categorie === autoState.filtre)
}

function renderAuto() {
  if (!autoState.body) return
  const data = autoState.data
  let html = `<header class="autoHead"><div class="autoTopBar"><button type="button" class="btn ghost" data-auto-close>← Ville</button><h1>Écosystème autonome</h1><button type="button" class="btn" data-auto-refresh>Actualiser</button></div><p class="muted">Qui a décidé, quoi, pourquoi, avec la donnée réelle qui a déclenché la décision. La boucle tourne seule côté serveur.</p></header>`
  if (autoState.error) html += `<p class="errline">Lecture des décisions autonomes impossible : ${esc(autoState.error)}</p>`
  if (autoState.loading && !data) { html += '<p class="muted">Lecture des décisions réelles…</p>'; autoState.body.innerHTML = html; return }
  if (!data) { html += '<p class="muted">Aucune donnée autonome lue pour le moment.</p><button type="button" class="btn" data-auto-refresh>Réessayer</button>'; autoState.body.innerHTML = html; return }
  const c = data.counts || {}, b = data.besoins || {}
  const boucle = data.etat?.derniereBoucle
  html += `<section class="autoCards">
    <div class="card"><small>Décisions</small><b>${esc(countDash(c.decisions))}</b></div>
    <div class="card"><small>Cycles</small><b>${esc(countDash(c.cycles))}</b></div>
    <div class="card"><small>Recrutements</small><b>${esc(countDash(c.recrutements))}</b></div>
    <div class="card"><small>Promotions</small><b>${esc(countDash(c.promotions))}</b></div>
    <div class="card"><small>Sanctions</small><b>${esc(countDash(c.sanctions))}</b></div>
    <div class="card"><small>Affectations actives</small><b>${esc(countDash(c.affectationsActives))}</b></div>
    <div class="card"><small>Escalades à Jules</small><b>${esc(countDash(c.escalades))}</b></div>
    <div class="card"><small>Dernière boucle</small><b>${esc(boucle?.at ? whenDash(boucle.at) : DASH)}</b></div>
  </section>`
  if (b.error) html += `<p class="errline">Besoins réels illisibles : ${esc(b.error)}</p>`
  else {
    html += `<section class="autoSection"><h2>Besoins réels constatés</h2><div class="autoNeedGrid">
      <span><b>${esc(countDash(b.mesuresEnAttente))}</b> mesure(s) en attente</span>
      <span><b>${esc(countDash(b.zonesEnAttente))}</b> zone(s) non couverte(s)</span>
      <span><b>${esc(countDash(b.missionsSansAgent))}</b> mission(s) sans agent</span>
      <span><b>${esc(countDash(b.tachesBloquees))}</b> tâche(s) bloquée(s)</span>
      <span><b>${esc(countDash(b.fileEnAttente))}</b> tâche(s) en file</span>
      <span><b>${esc(countDash(b.profilsInutilises))}</b> profil(s) inutilisé(s)</span>
      <span><b>${esc(numDash(b.agents))} / ${esc(numDash(b.plafondAgents))}</b> agents</span>
      <span><b>${esc(numDash(b.robots))} / ${esc(numDash(b.plafondRobots))}</b> robots</span>
      <span><b>${esc(numDash(b.approbationsEnAttente))}</b> approbation(s) en attente</span>
    </div><div class="autoList">${(b.bureaux || []).map(x => `<div class="autoBureauRow"><b>${esc(dash(x.label))}</b><small>${esc(numDash(x.budgetRestant))} ₳ restants · ${esc(countDash(x.agents))} agent(s) · ${esc(countDash(x.profilsInutilises))} profil(s) inutilisé(s) · ${esc(countDash(x.besoins?.missionsSansAgent))} mission(s) sans agent · ${esc(countDash(x.besoins?.tachesBloquees))} tâche(s) bloquée(s) · ${esc(countDash(x.besoins?.mesuresEnAttente))} mesure(s) en attente</small></div>`).join('') || `<p class="muted">Bureaux : ${DASH}</p>`}</div></section>`
  }
  if ((data.escalades || []).length) {
    html += `<section class="autoSection"><h2>Vrais blocages remontés à Jules</h2><div class="autoList">${data.escalades.slice(0, 6).map(d => `<div class="autoEscalade"><b>${esc(dash(d.cible_label || d.cible))}</b><small>${esc(whenDash(d.at))} · ${esc(dash(d.motif))}</small></div>`).join('')}</div></section>`
  }
  html += `<section class="autoSection"><h2>Décisions autonomes</h2><div class="autoFilters">${AUTO_FILTRES.map(([k, label]) => `<button type="button" class="btn small ${autoState.filtre === k ? 'actif' : 'ghost'}" data-auto-filter="${k}" aria-pressed="${autoState.filtre === k}">${label}</button>`).join('')}</div>`
  const list = filteredDecisions(data)
  html += `<div class="autoList">${list.map(d => decisionRow(d, data)).join('') || '<p class="muted">Aucune décision pour ce filtre.</p>'}</div></section>`
  const affect = (data.affectations || []).slice(0, 12)
  html += `<section class="autoSection"><h2>Affectations des profils</h2><div class="autoList">${affect.map(a => `<div class="autoBureauRow"><b>${esc(dash(a.agent_nom || a.agent))} → ${esc(dash(a.mission))}</b><small>${esc(dash(a.bureau_label || a.bureau))} · ${esc(a.statut === 'active' ? 'active' : dash(a.statut))} · ${esc(whenDash(a.at))}${a.motif ? ' · ' + esc(a.motif) : ''}</small></div>`).join('') || `<p class="muted">Aucune affectation enregistrée : ${DASH}</p>`}</div></section>`
  const hr = (data.hr || []).filter(x => (x.xp || 0) > 0 || x.grade > 1 || x.sanctions > 0).slice(0, 12)
  if (hr.length) {
    html += `<section class="autoSection"><h2>Notation et progression des agents</h2><div class="autoList">${hr.map(x => `<div class="autoBureauRow"><b>${esc(dash(x.name))} · grade ${esc(numDash(x.grade))} · ${esc(numDash(x.xp))} XP</b><small>${esc(dash(x.bureau_label || x.office))} · note ${x.note == null ? DASH : esc(x.note + ' %')} · ${esc(numDash(x.evaluations))} évaluation(s) · ${esc(numDash(x.sanctions))} sanction(s)${x.derMouvement?.action ? ' · dernier : ' + esc(mouvementLabel(x.derMouvement.action, data)) : ''}</small></div>`).join('')}</div></section>`
  }
  const cycles = (data.cycles || []).slice(0, 6)
  if (cycles.length) {
    html += `<section class="autoSection"><h2>Boucles récentes</h2><div class="autoList">${cycles.map(x => `<div class="autoBureauRow"><b>Cycle n°${esc(x.id)} · ${esc(x.statut || DASH)}</b><small>${esc(clockDash(x.at))} · ${esc(x.duree_ms != null ? numDash(x.duree_ms) + ' ms' : DASH)} · ${esc(dash(x.resume).slice(0, 220))}</small></div>`).join('')}</div></section>`
  }
  autoState.body.innerHTML = html
}

export function openAutonomie(target = 'toutes') {
  ensureAuto()
  if (AUTO_FILTRES.some(([k]) => k === target)) autoState.filtre = target
  if (!autoState.dlg.open) autoState.dlg.showModal()
  autoState.loading = true
  renderAuto()
  refreshAutonomie().finally(() => { autoState.loading = false; if (autoState.dlg?.open) renderAuto() })
  clearInterval(autoState.timer)
  autoState.timer = setInterval(() => { if (autoState.dlg?.open && !document.hidden) refreshAutonomie() }, 5000)
}

export function autonomieSummaryHtml() {
  const data = autoState.data
  const c = data?.counts || {}
  const last = (data?.decisions || []).slice(0, 3)
  return `<div class="goal autoSummary">
    <small>Écosystème autonome</small>
    <b>${esc(countDash(c.decisions))} décision(s) · ${esc(countDash(c.promotions))} promotion(s) · ${esc(countDash(c.affectationsActives))} affectation(s) active(s) · ${esc(countDash(c.escalades))} escalade(s)</b>
    ${last.length ? last.map(d => `<small>${esc(whenDash(d.at))} · ${esc(dash(d.acteur_nom || d.acteur))} · ${esc((data.actions && data.actions[d.action]) || d.action || DASH)} · ${esc(dash(d.cible_label || d.cible))} — ${esc(dash(d.motif).slice(0, 120))}</small>`).join('') : `<small>${autoState.error ? 'Lecture indisponible : ' + esc(autoState.error) : 'Les décisions réelles apparaîtront après la première boucle.'}</small>`}
    <div class="row"><button type="button" class="btn small" data-open-autonomie="toutes">Voir les décisions autonomes</button></div>
  </div>`
}

export function officeAutonomieHtml(bureaux) {
  const data = autoState.data
  if (!data) return ''
  const ids = new Set((bureaux || []).map(b => b.id))
  const list = (data.decisions || []).filter(d => ids.has(d.bureau)).slice(0, 4)
  if (!list.length) return ''
  return `<h3>Décisions autonomes du bureau</h3><div class="officeDeliveries">${list.map(d => `<button type="button" class="liveRow" data-open-autonomie="${esc(d.categorie || 'toutes')}"><span class="liveTxt"><b>${esc(dash((data.actions && data.actions[d.action]) || d.action))} · ${esc(dash(d.acteur_nom || d.acteur))}</b><small>${esc(whenDash(d.at))} · ${esc(dash(d.cible_label || d.cible))} — ${esc(dash(d.motif).slice(0, 110))}</small></span></button>`).join('')}</div>`
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-open-autonomie]')
    if (open) {
      e.preventDefault()
      const fiche = document.getElementById('fiche')
      if (fiche?.open) fiche.close()
      openAutonomie(open.dataset.openAutonomie || 'toutes')
      return
    }
    if (e.target.closest('[data-auto-close]')) { autoState.dlg?.close(); return }
    if (e.target.closest('[data-auto-refresh]')) { autoState.loading = true; renderAuto(); refreshAutonomie().finally(() => { autoState.loading = false; if (autoState.dlg?.open) renderAuto() }); return }
    const filtre = e.target.closest('[data-auto-filter]')
    if (filtre) { autoState.filtre = filtre.dataset.autoFilter || 'toutes'; renderAuto(); return }
  })
}
