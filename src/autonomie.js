// Idle City · Écosystème autonome : décisions réelles, RH, besoins et reprises.
// Une seule vue lisible sur iPhone : qui a décidé, quoi, pourquoi et avec quelle donnée réelle.
import { DASH, dash, numDash, countDash, clockDash, whenDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const autoState = { dlg: null, body: null, data: null, loading: false, error: '', seq: 0, timer: null, filtre: 'toutes' }

// Horodatage lisible : heure locale + date ISO serveur en attribut (title + datetime).
function timeTag(at, iso = null, label = '') {
  if (!fin(at) || at <= 0) return `<time>${esc(DASH)}</time>`
  let isoValue = iso
  if (!isoValue) { try { isoValue = new Date(at).toISOString() } catch { isoValue = null } }
  const txt = whenDash(at)
  const title = label || isoValue || txt
  return `<time datetime="${esc(isoValue || '')}" title="${esc(title)}">${esc(txt)}</time>`
}
const AUTO_BOUCLE = [
  ['mesure', 'Mesure'], ['besoin', 'Besoin'], ['decision', 'Décision'],
  ['recrutement', 'Recrutement ou commande'], ['execution', 'Exécution'], ['livraison', 'Livraison'],
  ['notation', 'Notation'], ['progression', 'Progression'],
]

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
  effet: 'Effet', action: 'Action', cree: 'Créé', type: 'Type', cout: 'Coût', agent: 'Agent',
  etatAvant: 'État avant', etat: 'État', clos_le: 'Clos le', motif: 'Motif', tentative: 'Tentative', bureauAvant: 'Bureau avant',
  noteAvant: 'Note avant', xpGagne: 'XP gagnés', evaluations: 'Évaluations', sanctions: 'Sanctions',
  grade: 'Grade', affectation: 'Affectation', plan: 'Plan', valeur: 'Valeur', unite: 'Unité',
  zoneChoisie: 'Zone choisie', mesuresAttendues: 'Mesures attendues', zoneReprise: 'Zone reprise',
  sourceSignalee: 'Source signalée', aIntegrer: 'À intégrer', revue: 'Revue', planValide: 'Plan valide',
  audite: 'Audité', auditeLe: 'Audité le', signale: 'Signalé', notifie: 'Notifié', relance: 'Relance',
  couverture: 'Couverture', pays: 'Pays', themes: 'Thèmes', taches: 'Tâches', reprise: 'Reprise',
  nuit: 'Nuit', tache_agent: 'Tâche agent', source: 'Source', projet: 'Projet', mission: 'Mission',
  statut: 'Statut', avant: 'Avant', apres: 'Après', par: 'Par',
  serieSansEffet: 'Série sans effet', passesSansEffet: 'Passes sans effet', passesUtiles: 'Passes utiles', seuil: 'Seuil',
  zoneLabel: 'Zone', nombreMesuresManquantes: 'Mesures manquantes', fileEnAttente: 'File en attente',
  scoreBureau: 'Score du bureau', besoins: 'Besoins', unites: 'Unités', roleMesure: 'Rôle de mesure',
  tache_agent_erreur: 'Erreur de commande', grade: 'Grade', agentsActifs: 'Agents actifs',
}
const PROOF_INTERDITS = new Set(['ids', 'besoins', 'unites'])
const PROOF_VALUES = {
  rejetee: 'rejetée', annulee: 'annulée', bloquee: 'bloquée', terminee: 'terminée', recue: 'reçue',
  en_cours: 'en cours', planifiee: 'planifiée', distribuee: 'distribuée', attribuee: 'attribuée',
  appliquee: 'appliquée', refusee: 'refusée', escaladee: 'escaladée', approuve: 'approuvé', rejete: 'rejeté',
}

function proofValue(v) {
  if (v == null || v === '') return DASH
  if (Array.isArray(v)) return v.length ? v.map(x => typeof x === 'object' ? proofValue(x) : String(x)).join(' · ') : DASH
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${PROOF_LABELS[k] || k} : ${proofValue(x)}`).join(' · ') || DASH
  if (typeof v === 'boolean') return v ? 'oui' : 'non'
  const s = String(v)
  return PROOF_VALUES[s] || s
}
function proofHtml(obj) {
  const label = `<span class="autoLabel">Mesure déclencheuse</span>`
  if (!obj || typeof obj !== 'object') return `${label}<span class="muted">${DASH}</span>`
  const entries = Object.entries(obj).filter(([k, v]) => !PROOF_INTERDITS.has(k) && v != null && v !== '' && !(Array.isArray(v) && !v.length))
  if (!entries.length) return `${label}<span class="muted">${DASH}</span>`
  return label + entries.slice(0, 12).map(([k, v]) => `<span class="autoProofItem"><b>${esc(PROOF_LABELS[k] || k)}</b> ${esc(proofValue(v))}</span>`).join('')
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
function effetHtml(d) {
  const e = d.effet
  if (!e || typeof e !== 'object' || !Object.keys(e).length) return `<div class="autoEffect"><b>Effet · Ce que ça a changé</b> ${esc(DASH)}</div>`
  return `<div class="autoEffect"><b>Effet · Ce que ça a changé</b> ${esc(proofValue(e))}</div>`
}
function decisionRow(d, data) {
  const statut = d.statut && d.statut !== 'appliquee' ? `<span class="autoStatut ${esc(d.statut)}">${esc(d.statut === 'refusee' ? 'refusée' : d.statut === 'escaladee' ? 'escaladée' : d.statut)}</span>` : ''
  return `<article class="autoRow">
    <div class="autoTop"><span class="autoAction cat-${esc(d.categorie || 'autre')}">${esc(actionLabel(d, data))}</span>${statut}<span class="autoWhen"><span class="autoLabel">Horodatage</span> ${timeTag(d.at, d.at_iso)}</span></div>
    <div class="autoWho"><span class="autoLabel">Agent</span> ${actorHtml(d)}</div>
    <div class="autoTarget"><span class="autoLabel">Cible</span> ${targetHtml(d)}</div>
    <p class="autoMotif"><span class="autoLabel">Décision</span> ${esc(dash(d.motif))}</p>
    <div class="autoProof">${proofHtml(d.declencheur)}</div>
    ${effetHtml(d)}
    <div class="ecranTags"><button type="button" class="ecranChip" data-open-autonomie="${esc(d.categorie || 'toutes')}">Filtrer : ${esc(dash(d.categorie_label || d.categorie || 'toutes'))}</button>${d.ref_mission ? `<button type="button" class="ecranChip" data-fiche="mission:${esc(d.ref_mission)}">Mission</button>` : ''}${d.ref_projet ? `<button type="button" class="ecranChip" data-fiche="project:${esc(d.ref_projet)}">Projet</button>` : ''}${d.ref_tache != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(d.ref_tache)}">Tâche n°${esc(d.ref_tache)}</button>` : ''}${d.ref_livraison ? `<button type="button" class="ecranChip" data-fiche="delivery:${esc(d.ref_livraison)}">Livraison</button>` : ''}${d.ref_zone ? `<button type="button" class="ecranChip" data-fiche="zone:${esc(d.ref_zone)}">Zone</button>` : ''}</div>
  </article>`
}
export function filteredDecisions(data, filtre = 'toutes') {
  const list = Array.isArray(data?.decisions) ? data.decisions : []
  if (filtre === 'toutes') return list
  if (filtre === 'escalade') return list.filter(d => d.categorie === 'escalade' || d.action === 'escalader_jules' || d.statut === 'escaladee')
  return list.filter(d => d.categorie === filtre)
}

// Vue pure de l'onglet « Décisions autonomes » de l'écran unique : qui a décidé, quoi,
// pourquoi, avec la donnée réelle déclencheuse. Aucun chiffre ni libellé en dur.
export function autonomieViewHtml(data, { filtre = 'toutes', error = '', loading = false, hierarchie = null } = {}) {
  let html = ''
  if (error) html += `<p class="errline">Lecture des décisions autonomes impossible : ${esc(error)}</p>`
  if (loading && !data) return html + '<p class="ecranEmpty">Lecture des décisions réelles…</p>'
  if (!data) return html + `<p class="ecranEmpty">Décisions autonomes indisponibles : ${DASH}</p>`
  const c = data.counts || {}, b = data.besoins || {}
  const boucle = data.etat?.derniereBoucle
  const adapt = data.etat?.cycleAdaptatif || null
  const arret = data.etat?.boucleArret || null
  const compteurs = data.etat?.compteursPasses || {}
  const passesUtiles = c.passesUtiles ?? compteurs.passesUtiles
  const passesSansEffet = c.passesSansEffet ?? compteurs.passesSansEffet
  html += `<section class="ecranCards">
    <div class="card"><small>Décisions</small><b>${esc(countDash(c.decisions))}</b></div>
    <div class="card"><small>Cycles</small><b>${esc(countDash(c.cycles))}</b></div>
    <div class="card"><small>Passes utiles</small><b>${esc(countDash(passesUtiles))}</b></div>
    <div class="card"><small>Passes sans effet</small><b>${esc(countDash(passesSansEffet))}</b></div>
    <div class="card"><small>Série sans effet</small><b>${esc(countDash(c.serieSansEffet ?? compteurs.serieSansEffet))}</b></div>
    <div class="card"><small>Recrutements</small><b>${esc(countDash(c.recrutements))}</b></div>
    <div class="card"><small>Promotions</small><b>${esc(countDash(c.promotions))}</b></div>
    <div class="card"><small>Sanctions</small><b>${esc(countDash(c.sanctions))}</b></div>
    <div class="card"><small>Affectations actives</small><b>${esc(countDash(c.affectationsActives))}</b></div>
    <div class="card"><small>Blocages clos sans attente</small><b>${esc(countDash(c.clotures))}</b></div>
    <div class="card"><small>Escalades à Jules</small><b>${esc(countDash(c.escalades))}</b></div>
    <div class="card"><small>Attentes humaines</small><b>${esc(countDash(c.attentesHumaines ?? data.attentes?.humaine))}</b></div>
    <div class="card"><small>Dernière boucle</small><b>${esc(boucle?.at ? whenDash(boucle.at) : DASH)}</b></div>
    <div class="card"><small>Jetons mesurés</small><b>${esc(adapt ? countDash(adapt.jetons_utilises) + ' / ' + countDash(adapt.budget_jetons) : DASH)}</b></div>
  </section>
  ${adapt ? `<section class="autoSection" data-auto-cycle-adaptatif="${adapt.serre ? 'serre' : 'normal'}">
    <h3>Consommation mesurée et fréquence du cycle</h3>
    <p class="ecranMeta"><b>${esc(countDash(adapt.jetons_utilises))} / ${esc(countDash(adapt.budget_jetons))} jetons</b> sur ${esc(countDash(adapt.fenetre_heures ?? 24))} h (${esc(Math.round((Number(adapt.ratio) || 0) * 100))} %) · ${esc(countDash(adapt.appels_cycle ?? 0))} appel(s) modèle ce cycle · ${esc(countDash(adapt.decisions_utiles ?? 0))} décision(s) utile(s) · intervalle ${esc(Math.round((Number(adapt.intervalle_ms) || 0) / 1000))} s · ${adapt.serre ? 'quota serré : 1 seul appel modèle par cycle' : 'quota normal'}.</p>
    <p>${adapt.aucun_disponible ? '<b>Aucun fournisseur disponible</b>' : '<b>Inférence</b>'} · ${esc(dash(adapt.message))}${adapt.prochain_essai_at ? ` · prochain essai à <time datetime="${esc(adapt.prochain_essai_at)}">${esc(adapt.prochain_essai_heure || adapt.prochain_essai_at.slice(11, 16) + ' UTC')}</time> (${esc(adapt.prochain_essai_at)})` : ''}.</p>
    ${(adapt.codes || []).length ? `<div class="autoList">${adapt.codes.map(g => `<div class="autoBureauRow"><b>${esc(g.fournisseur)}</b><small>${(g.codes || []).map(c => `${esc(c.compte || 'principal')} : ${esc(c.http != null ? 'HTTP ' + c.http : (c.erreur || 'non mesuré'))}${c.prochain_essai_iso ? ' · prochain essai ' + esc(c.prochain_essai_iso) : ''}`).join(' · ')}</small></div>`).join('')}</div>` : ''}
  </section>` : ''}`
  const hg = hierarchie?.goal
  const hc = hierarchie?.counts || {}
  if (hg?.id) html += `<section class="autoSection"><h3>Hiérarchie réelle du travail</h3>
    <p class="ecranMeta">${esc(dash(hg.label))} · ${esc(countDash(hc.projets))} projet(s) · ${esc(countDash(hc.sousProjets))} sous-projet(s) · ${esc(countDash(hc.missions))} mission(s) · ${esc(countDash(hc.objectifs))} objectif(s) · ${esc(countDash(hc.taches))} tâche(s) · ${esc(countDash(hc.sousTaches))} sous-tâche(s)</p>
    <div class="ecranTags"><button type="button" class="ecranChip" data-fiche="goal:${esc(hg.id)}">Objectif d’ensemble et chaîne complète</button><button type="button" class="ecranChip" data-ecran-tab="objectifs">Vue Objectifs</button></div>
  </section>`
  if (arret) html += `<section class="autoSection autoHalt">
    <h3>${arret.active ? 'Boucle arrêtée automatiquement' : 'Dernière boucle arrêtée'}</h3>
    <p><b>${timeTag(arret.at, arret.at_iso)}</b> · ${arret.active ? 'arrêt actif : aucune passe sans effet ne s’écrit' : 'arrêt levé par un travail réel'}</p>
    <p class="autoMotif">${esc(dash(arret.motif))}</p>
    <small>${esc(countDash(arret.passesSansEffet ?? passesSansEffet))} passe(s) sans effet · ${esc(countDash(arret.passesUtiles ?? passesUtiles))} passe(s) utile(s) · seuil ${esc(numDash(arret.seuil ?? data.etat?.seuilSansEffet))}</small>
  </section>`
  // Boucle d'évolution réelle : 8 étapes, uniquement les traces écrites en base.
  // Un chiffre ou une dernière trace absente s'affiche « — », jamais inventé.
  const apiEtapes = Array.isArray(data.boucle?.etapes) ? data.boucle.etapes : []
  const etapeParId = new Map(apiEtapes.map(e => [e?.id, e]))
  const etapes = AUTO_BOUCLE.map(([id, label]) => {
    const e = etapeParId.get(id) || {}
    return { id, label: e.label || label, total: e.total ?? null, dernier: e.dernier || null }
  })
  const boucleHtml = `<section class="autoSection autoLoop"><h3>Boucle d’évolution réelle</h3>
    <p class="muted">Mesure → besoin → décision → recrutement ou commande → exécution → livraison → notation → progression. Chaque étape n’affiche que ses traces réelles en base ; sans donnée : ${DASH}.</p>
    <ol class="autoSteps">${etapes.map((s, i) => {
      const d = s.dernier && typeof s.dernier === 'object' ? s.dernier : null
      const trace = d
        ? `${esc(dash(d.cible_label || d.cible))} · ${esc(dash(d.acteur_nom || d.acteur))} · ${timeTag(d.at, d.at_iso)}`
        : `Dernière trace : ${DASH}`
      return `<li class="autoStep" data-etape="${esc(s.id)}">
        <span class="autoStepNum">${esc(String(i + 1).padStart(2, '0'))}</span>
        <div class="autoStepBody">
          <b>${esc(dash(s.label))} <em>${esc(countDash(s.total))}</em></b>
          <small>${trace}</small>
          ${d?.motif ? `<p class="autoStepMotif">${esc(d.motif)}</p>` : ''}
        </div>
      </li>`
    }).join('')}</ol></section>`
  if (data.attentes) {
    const at = data.attentes
    const items = Array.isArray(at.items) ? at.items : []
    html += `<section class="autoSection"><h3>Attentes réelles</h3><p class="muted">Tâches en attente d'action humaine : ${esc(countDash(at.humaine))} · reprise ou clôture automatique : ${esc(countDash(at.automatique))} · total : ${esc(countDash(at.total))}</p><div class="autoList">${items.slice(0, 8).map(it => `<div class="autoBureauRow"><b>${esc(it.humaine ? 'Attente humaine' : 'Automatique')} · ${esc(dash(it.categorie))}</b><small>${esc(dash(it.raison))}</small></div>`).join('') || `<p class="muted">Aucune tâche en attente : ${DASH}</p>`}</div></section>`
  }
  if (b.error) html += `<p class="errline">Besoins réels illisibles : ${esc(b.error)}</p>`
  else {
    html += `<section class="autoSection"><h3>Besoins réels constatés</h3><div class="autoNeedGrid">
      <span><b>${esc(countDash(b.mesuresEnAttente))}</b> mesure(s) en attente</span>
      <span><b>${esc(countDash(b.zonesEnAttente))}</b> zone(s) non couverte(s)</span>
      <span><b>${esc(countDash(b.missionsSansAgent))}</b> mission(s) sans agent</span>
      <span><b>${esc(countDash(b.tachesBloquees))}</b> tâche(s) bloquée(s)</span>
      <span><b>${esc(countDash(b.fileEnAttente))}</b> tâche(s) en file</span>
      <span><b>${esc(countDash(b.profilsInutilises))}</b> profil(s) inutilisé(s)</span>
      <span><b>${esc(numDash(b.agents))} / ${esc(numDash(b.plafondAgents))}</b> agents</span>
      <span><b>${esc(numDash(b.robots))} / ${esc(numDash(b.plafondRobots))}</b> robots</span>
      <span><b>${esc(numDash(b.approbationsEnAttente))}</b> approbation(s) en attente</span>
    </div><div class="autoList">${(b.bureaux || []).map(x => `<div class="autoBureauRow"><b>${esc(dash(x.label))}</b><small>${esc(numDash(x.budgetRestant))} ₳ restants · ${esc(countDash(x.agents))} agent(s) · ${esc(countDash(x.profilsInutilises))} profil(s) inutilisé(s) · ${esc(countDash(x.besoins?.fileEnAttente))} tâche(s) en file · ${esc(countDash(x.besoins?.missionsSansAgent))} mission(s) sans agent · ${esc(countDash(x.besoins?.tachesBloquees))} tâche(s) bloquée(s) · ${esc(countDash(x.besoins?.mesuresEnAttente))} mesure(s) en attente</small></div>`).join('') || `<p class="muted">Bureaux : ${DASH}</p>`}</div></section>`
  }
  if ((data.escalades || []).length) {
    html += `<section class="autoSection"><h3>Vrais blocages remontés à Jules</h3><div class="autoList">${data.escalades.slice(0, 6).map(d => `<div class="autoEscalade"><b>${esc(dash(d.cible_label || d.cible))}</b><small>${timeTag(d.at, d.at_iso)} · ${esc(dash(d.motif))}</small></div>`).join('')}</div></section>`
  }
  html += `<section class="autoSection"><h3>Décisions autonomes</h3><div class="autoFilters">${AUTO_FILTRES.map(([k, label]) => `<button type="button" class="ecranChip ${filtre === k ? 'actif' : ''}" data-auto-filter="${esc(k)}" data-open-autonomie="${esc(k)}" aria-pressed="${filtre === k}">${esc(label)}</button>`).join('')}</div>`
  const list = filteredDecisions(data, filtre)
  html += `<div class="autoList">${list.map(d => decisionRow(d, data)).join('') || '<p class="ecranEmpty">Aucune décision autonome enregistrée pour le moment.</p>'}</div></section>`
  html += boucleHtml
  const affect = (data.affectations || []).slice(0, 12)
  html += `<section class="autoSection"><h3>Affectations des profils</h3><div class="autoList">${affect.map(a => `<div class="autoBureauRow"><b>${esc(dash(a.agent_nom || a.agent))} → ${esc(dash(a.mission))}</b><small>${esc(dash(a.bureau_label || a.bureau))} · ${esc(a.statut === 'active' ? 'active' : dash(a.statut))} · ${timeTag(a.at, a.at_iso)}${a.motif ? ' · ' + esc(a.motif) : ''}</small></div>`).join('') || `<p class="muted">Aucune affectation enregistrée : ${DASH}</p>`}</div></section>`
  const hr = (data.hr || []).filter(x => (x.xp || 0) > 0 || x.grade > 1 || x.sanctions > 0).slice(0, 12)
  if (hr.length) {
    html += `<section class="autoSection"><h3>Notation et progression des agents</h3><div class="autoList">${hr.map(x => `<div class="autoBureauRow"><b>${esc(dash(x.name))} · grade ${esc(numDash(x.grade))} · ${esc(numDash(x.xp))} XP</b><small>${esc(dash(x.bureau_label || x.office))} · note ${x.note == null ? DASH : esc(x.note + ' %')} · ${esc(numDash(x.evaluations))} évaluation(s) · ${esc(numDash(x.sanctions))} sanction(s)${x.derMouvement?.action ? ' · dernier : ' + esc(mouvementLabel(x.derMouvement.action, data)) : ''}</small></div>`).join('')}</div></section>`
  }
  const cycles = (data.cycles || []).slice(0, 6)
  if (cycles.length) {
    html += `<section class="autoSection"><h3>Boucles récentes</h3><div class="autoList">${cycles.map(x => `<div class="autoBureauRow"><b>Cycle n°${esc(x.id)} · ${esc(x.statut || DASH)}</b><small>${esc(clockDash(x.at))} · ${esc(x.duree_ms != null ? numDash(x.duree_ms) + ' ms' : DASH)} · ${esc(dash(x.resume).slice(0, 220))}</small></div>`).join('')}</div></section>`
  }
  return `<div id="autonomieBody">${html}</div>`
}

export function openAutonomie(target = 'toutes') {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-open', { detail: { tab: 'decisions', filtre: AUTO_FILTRES.some(([k]) => k === target) ? target : 'toutes' } }))
}

export function autonomieSummaryHtml() {
  const data = autoState.data
  const c = data?.counts || {}
  return `<button type="button" class="hudLink" data-open-autonomie="toutes">
    <b>Décisions autonomes</b>
    <small>${esc(countDash(c.decisions))} décision(s) · ${esc(countDash(c.affectationsActives))} affectation(s) active(s) · ${esc(countDash(c.escalades))} escalade(s)${autoState.error ? ' · lecture indisponible' : ''}</small>
  </button>`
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
      openAutonomie(open.dataset.openAutonomie || 'toutes')
    }
  })
}
