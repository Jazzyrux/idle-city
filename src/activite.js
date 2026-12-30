// Idle City · Activité permanente — l'état réel du travail, toujours visible.
// Trois natures : missionné (ordre de Taizi ou de Jules), planifié (routine, quart de
// nuit, cycle), spontané (l'agent décide). Chaque entrée dit qui, quoi, pour qui,
// depuis quand, où ça en est et la production liée. Aucun chiffre inventé : champ
// absent = « — ». Barre live hors dialogue + onglet Activité de l'écran unique.
import { DASH, dash, countDash, clockDash, whenDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)

const ACTION_LABELS = {
  reception: 'réception', lecture: 'lecture de l’ordre', decoupage: 'découpage', planification: 'planification',
  plan: 'plan', approbation: 'approbation', rejet: 'rejet', retour: 'retour au planificateur',
  distribution: 'distribution', attribution: 'attribution du lot', restitution: 'restitution',
  execution: 'exécution', livraison: 'livraison', rapport: 'rapport final', refus: 'refus', erreur: 'erreur',
  blocage: 'blocage',
}
const LOT_ETATS = { attribue: 'Attribué', en_cours: 'En cours', livre: 'Livré', bloque: 'Bloqué' }
const lotEtatLabel = p => LOT_ETATS[p?.etat] || dash(p?.etat)

function fichiersOutboxTexte(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return DASH
  return `${countDash(v)} fichier${v > 1 ? 's' : ''} OUTBOX`
}

function derniereResume(d) {
  if (!d) return DASH
  if (d.fichiers != null && d.mission_total != null) {
    const n = Number(d.fichiers) || 0
    const total = Number(d.mission_total) || 0
    return `${fichiersOutboxTexte(n)} · mission ${countDash(n)}/${countDash(total)}`
  }
  return `${dash(d.value ?? '—')}${d.unit ? ' ' + d.unit : ''}`
}

// Heure locale du lecteur (fuseau du navigateur via whenDash) ; l’horodatage serveur
// (epoch + ISO) reste dans les attributs de la balise et dans les données de l’API.
function timeTag(at, iso) {
  const n = Number(at)
  const valid = Number.isFinite(n) && n > 0
  const serverIso = iso || (valid ? new Date(n).toISOString() : (typeof at === 'string' && at ? at : ''))
  const shown = whenDash(valid ? n : (serverIso || null))
  if (!serverIso && shown === DASH) return `<time>${DASH}</time>`
  return `<time datetime="${esc(serverIso)}" title="Horodatage serveur : ${esc(serverIso)}">${esc(shown)}</time>`
}
const NATURE_DEFS = {
  missionne: { label: 'Missionné', aide: 'Ordre de Taizi ou de Jules' },
  planifie: { label: 'Planifié', aide: 'Routine, quart de nuit, cycle' },
  spontane: { label: 'Spontané', aide: 'L’agent décide' },
}
const NATURE_ORDER = ['missionne', 'planifie', 'spontane']

function productionChips(it) {
  const prod = Array.isArray(it.production) ? it.production : []
  if (!prod.length) return `<span class="actNone">${DASH}</span>`
  return prod.slice(0, 6).map(p => {
    if (p.kind === 'fichier') {
      const raw = p.outbox_id != null ? p.outbox_id : String(p.id || '').replace(/^outbox:/, '')
      return `<button type="button" class="ecranChip" data-outbox-open="${esc(raw)}">${esc(dash(p.label))}</button>`
    }
    if (p.id != null && String(p.id).trim()) return `<button type="button" class="ecranChip" data-fiche="delivery:${esc(p.id)}">${esc(dash(p.label))}</button>`
    return `<span class="ecranTag">${esc(dash(p.label))}</span>`
  }).join('') + (prod.length > 6 ? `<span class="ecranTag">+${esc(prod.length - 6)}</span>` : '')
}

function itemActions(it) {
  const out = []
  if (it.ref?.kind === 'ordre' && it.ref.id != null) out.push(`<button type="button" class="ecranChip" data-ordre-open="${esc(it.ref.id)}">Voir l’ordre</button>`)
  else if (it.ref?.kind === 'tache_agent' && it.ref.ordre != null) out.push(`<button type="button" class="ecranChip" data-ordre-open="${esc(it.ref.ordre)}">Voir l’ordre</button>`)
  const tacheId = it.ref?.kind === 'ordre' ? it.ref.id : (it.ref?.kind === 'tache_agent' ? it.ref.ordre : null)
  if (tacheId != null) out.push(`<button type="button" class="ecranChip" data-fiche="task:${esc(tacheId)}">Hiérarchie</button>`)
  const a = Array.isArray(it.agents) ? it.agents[0] : null
  if (a?.id) out.push(`<button type="button" class="ecranChip" data-fiche="agent:${esc(a.id)}">Agent ${esc(dash(a.name))}</button>`)
  if (it.zone) out.push(`<span class="ecranTag">Zone · ${esc(it.zone)}</span>`)
  return out.join('')
}

function itemCard(it) {
  const nature = NATURE_DEFS[it.nature] ? it.nature : 'missionne'
  return `<article class="ecranItem actItem actItem-${nature}" data-nature="${esc(nature)}">
    <div class="ecranItemTop">
      <span class="actBadge actBadge-${nature}">${esc(dash(it.nature_label || NATURE_DEFS[nature].label))}</span>
      <span class="ecranTag">${esc(dash(it.equipe_label || (it.equipe === 'equipe' ? 'En équipe' : 'Seul')))}</span>
      <span class="ecranTag">${esc(dash(it.etat_label || it.ou))}</span>
      ${timeTag(it.depuis, it.depuis_iso)}
    </div>
    <b>${esc(dash(it.quoi))}</b>
    <dl class="actFacts">
      <div><dt>Qui</dt><dd>${esc(dash(it.qui))}</dd></div>
      <div><dt>Pour qui</dt><dd>${esc(dash(it.pour_qui))}</dd></div>
      <div><dt>Où ça en est</dt><dd>${esc(dash(it.etat_label || it.ou))}${it.zone ? ' · ' + esc(it.zone) : ''}</dd></div>
      <div><dt>Depuis</dt><dd>${timeTag(it.depuis, it.depuis_iso)}</dd></div>
    </dl>
    ${it.detail ? `<p class="actDetail">${esc(String(it.detail).slice(0, 280))}</p>` : ''}
    <div class="actProd"><span class="actProdLabel">Production liée · ${esc(countDash(it.production_count))}</span>${productionChips(it)}</div>
    <div class="ecranTags">${itemActions(it)}</div>
  </article>`
}

function stepTime(at, label, done) {
  return `<li class="actStep${done ? ' actStepDone' : ''}"><span class="actStepDot" aria-hidden="true"></span><div><b>${esc(label)}</b><small>${done ? timeTag(at) : DASH}</small></div></li>`
}

function timelineHtml(cahier, task) {
  const trace = Array.isArray(cahier?.trace) ? cahier.trace : (Array.isArray(task?.trace) ? task.trace : [])
  const cree = cahier?.recu_at ?? task?.cree ?? null
  const decoupe = cahier?.decoupe_at ?? (trace.find(x => x.action === 'decoupage' || x.action === 'plan')?.at ?? null)
  const attribue = cahier?.attribue_at ?? (trace.find(x => x.action === 'distribution' || x.action === 'attribution')?.at ?? null)
  return `<ol class="actSteps" aria-label="Étapes réelles de l’ordre">
    ${stepTime(cree, 'Reçu', Boolean(cree))}
    ${stepTime(decoupe, 'Découpé', Boolean(decoupe))}
    ${stepTime(attribue, 'Attribué', Boolean(attribue))}
  </ol>`
}

function lotTitle(p) {
  return String(p?.titre || ('Lot ' + (p?.lot ?? DASH))).replace(/^Lot\s+\d+\s*·\s*/i, '')
}

function lotInfoHtml(p) {
  const etat = p?.etat || 'attribue'
  const qui = p?.agent_nom || p?.role || DASH
  const role = p?.role ? ` (${p.role})` : ''
  const bureau = p?.bureau_label || p?.bureau || null
  const par = `par ${esc(dash(qui))}${role ? esc(role) : ''}${bureau ? ' · ' + esc(bureau) : ''}`
  if (etat === 'livre') {
    const outboxBtn = p?.outbox_id != null ? `<button type="button" class="ecranChip" data-outbox-open="${esc(p.outbox_id)}">Ouvrir le fichier OUTBOX</button>` : ''
    const ficheBtn = p?.livraison_id ? `<button type="button" class="ecranChip" data-fiche="delivery:${esc(p.livraison_id)}">Fiche de la livraison</button>` : ''
    return `<div class="actPartInfo actPartInfo-livre">
      <span class="actLotEtat actLotEtat-livre">Livré</span>
      <small>Livré le ${timeTag(p.livre_at ?? p.fin ?? p.maj, p.livre_at_iso || p.fin_iso || p.maj_iso)} ${par}</small>
      <small>Produit : ${esc(dash(p.produit || p.resume || 'dossier de lot'))}${p.fichier ? ' · où le lire : OUTBOX ' + esc(p.fichier) : ''}</small>
      ${(outboxBtn || ficheBtn) ? `<div class="actPartActions">${outboxBtn}${ficheBtn}</div>` : ''}
    </div>`
  }
  if (etat === 'bloque') {
    return `<div class="actPartInfo actPartInfo-bloque">
      <span class="actLotEtat actLotEtat-bloque">Bloqué</span>
      <small>Bloqué le ${timeTag(p.bloque_at ?? p.maj, p.bloque_at_iso || p.maj_iso)} ${par}</small>
      <small>Motif : ${esc(dash(p.motif))}</small>
      ${p.bloque_auto ? '<small>Bloqué par immobilité : le lot n’a pas bougé depuis le seuil.</small>' : ''}
    </div>`
  }
  if (etat === 'en_cours') {
    return `<div class="actPartInfo actPartInfo-en_cours">
      <span class="actLotEtat actLotEtat-en_cours">En cours</span>
      <small>En cours ${par} · depuis le ${timeTag(p.debut ?? p.attribue, p.debut_iso || p.attribue_iso)}</small>
      ${p.tache_id ? `<small>Tâche agent n°${esc(p.tache_id)}${p.consigne ? ' · consigne : ' + esc(String(p.consigne).slice(0, 180)) : ''}</small>` : ''}
    </div>`
  }
  return `<div class="actPartInfo actPartInfo-attribue">
    <span class="actLotEtat actLotEtat-attribue">Attribué</span>
    <small>Attribué le ${timeTag(p.attribue ?? p.maj, p.attribue_iso || p.maj_iso)} · confié à ${esc(dash(qui))}${role ? esc(role) : ''}${bureau ? ' · ' + esc(bureau) : ''}</small>
    ${p.tache_id ? `<small>Tâche agent n°${esc(p.tache_id)}</small>` : '<small>Aucune tâche créée pour ce lot pour le moment.</small>'}
  </div>`
}

function missionTaskRow(ordreId, it) {
  const etat = it?.etat || 'inconnue'
  const agents = Array.isArray(it?.agents) ? it.agents : []
  const qui = it?.qui || agents.map(a => a.name).filter(Boolean).join(', ') || DASH
  return `<article class="ecranRow actPart actPart-${esc(etat)}" data-tache-agent="${esc(it?.ref?.id ?? '')}" data-tache-etat="${esc(etat)}">
    <div class="actPartHead">
      <span class="ecranNum"><b>Tâche n°${esc(dash(it?.ref?.id))}</b><small>${esc(dash(it?.etat_label || it?.ou))}</small></span>
      <span class="ecranTxt"><b>${esc(dash(it?.quoi))}</b><small>${esc(dash(qui))}${it?.zone ? ' · ' + esc(dash(it.zone)) : ''}</small><small>${esc(dash(it?.detail))}</small></span>
    </div>
    <div class="actPartInfo">
      <span class="actLotEtat actLotEtat-${esc(etat)}">${esc(dash(it?.etat_label || it?.ou))}</span>
      <small>Source cible : ${esc(dash(it?.source_cible))} · mesures : ${esc((it?.mesures || []).join(', ') || DASH)} · coût réel : ${esc(countDash(it?.cout))} ₳${it?.cout_executions ? ' (' + esc(countDash(it.cout_executions)) + ' exécution(s))' : ''}</small>
      <div class="actPartActions">${agents.map(a => `<button type="button" class="ecranChip" data-fiche="agent:${esc(a.id)}">Agent ${esc(dash(a.name))}</button>`).join('')}${it?.ref?.id != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(ordreId)}">Tâche dans la hiérarchie</button>` : ''}</div>
      <div class="actProd"><span class="actProdLabel">Production liée · ${esc(countDash(it?.production_count))}</span>${productionChips(it)}</div>
    </div>
  </article>`
}

function partRow(id, p) {
  const etat = p?.etat || 'attribue'
  const qui = p?.agent_nom || p?.role || DASH
  const bureau = p?.bureau_label || p?.bureau || null
  return `<article class="ecranRow actPart actPart-${esc(etat)}" data-ordre-part="${esc(p.lot ?? '')}" data-lot-etat="${esc(etat)}">
    <button type="button" class="actPartHead" data-ordre-open="${esc(id)}" data-ordre-part="${esc(p.lot ?? '')}">
      <span class="ecranNum"><b>Lot ${esc(dash(p.lot))}</b><small>${esc(countDash(p.nb_points ?? (Array.isArray(p.points) ? p.points.length : null)))} pt(s)</small></span>
      <span class="ecranTxt"><b>${esc(dash(lotTitle(p)))}</b><small>${esc(dash(qui))}${bureau ? ' · ' + esc(bureau) : ''} · ${esc(lotEtatLabel(p))}</small></span>
      <span class="ecranArrow" aria-hidden="true">›</span>
    </button>
    ${lotInfoHtml(p)}
  </article>`
}

function ordreDetailHtml(d, opts) {
  const act = d || {}
  const id = opts?.ordre?.id
  const selectedPart = opts?.ordre?.part != null && opts.ordre.part !== '' ? String(opts.ordre.part) : null
  const tasks = Array.isArray(opts?.taches?.taches) ? opts.taches.taches : []
  const task = tasks.find(t => String(t.id) === String(id)) || null
  const cahier = act.cahier && String(act.cahier.id) === String(id) ? act.cahier : null
  const work = Array.isArray(act.travail) ? act.travail.find(i => i.ref?.kind === 'ordre' && String(i.ref.id) === String(id)) : null
  const plan = cahier?.parts || (Array.isArray(task?.plan) ? task.plan : [])
  const isCahier = Boolean(cahier || task?.cahier || work?.cahier || plan.some(p => p?.cahier))
  const ministerTasks = Array.isArray(act.travail) ? act.travail.filter(i => i.ref?.kind === 'tache_agent' && String(i.ref.ordre) === String(id)) : []
  const titre = cahier?.titre || task?.titre || work?.quoi || ('Ordre n°' + id)
  const etatLabel = cahier?.etat_label || task?.etat_label || work?.etat_label || DASH
  const texte = cahier?.texte || task?.ordre || ''
  const trace = Array.isArray(cahier?.trace) ? cahier.trace : (Array.isArray(task?.trace) ? task.trace : [])
  const part = isCahier && selectedPart != null ? plan.find(p => String(p.lot ?? p.titre) === selectedPart) : null
  const selected = part || (isCahier && selectedPart != null ? plan[Number(selectedPart)] : null)
  const fullTrace = trace.length ? `<details class="ecranDetails"><summary>Trace réelle · ${esc(countDash(trace.length))} étape(s)</summary>
    <ol class="actTrace">${trace.map(x => `<li class="${x.ok ? '' : 'ko'}"><b>${esc(dash(x.role_nom || x.role))}</b> · ${esc(ACTION_LABELS[x.action] || x.action)} — ${esc(dash(x.detail))} <small>${timeTag(x.at, x.at_iso)}</small></li>`).join('')}</ol>
  </details>` : ''
  return `<nav class="ecranCrumb" aria-label="Chemin de retour">
      <button type="button" class="ecranBack" data-ordre-back>← Retour à Activité</button>
      <span>Activité › Ordre n°${esc(id)}${selected ? ' › Lot ' + esc(selectedPart) : ''}</span>
    </nav>
    <article class="ecranCard actOrder">
      <div class="ecranItemTop"><span class="actBadge actBadge-missionne">Missionné</span><span class="ecranTag">${esc(etatLabel)}</span>${timeTag(cahier?.cree || task?.cree || work?.depuis, cahier?.recu_at_iso || work?.depuis_iso)}</div>
      <h2>${esc(dash(titre))}</h2>
      <small>Remis par ${esc(cahier?.auteur === 'proprietaire' ? 'Jules' : dash(cahier?.auteur || task?.auteur || work?.pour_qui))} · ${esc(countDash(String(texte || '').length))} caractère(s)</small>
      ${timelineHtml(cahier, task)}
      ${cahier?.revue_motif || task?.revue_motif ? `<p class="ecranMeta">Revue menxia : ${esc(dash(cahier?.revue_motif || task?.revue_motif))}</p>` : ''}
      ${selected ? `<section class="actPartDetail">
        <div class="ecranItemTop"><span class="actBadge actBadge-missionne">Part du ministère</span><span class="ecranTag">${esc(lotEtatLabel(selected))}</span></div>
        <h3>${esc(dash(selected.titre || ('Lot ' + selected.lot)))}</h3>
        <p class="ecranMeta">Ministère : ${esc(dash(selected.agent_nom || selected.role))} · Rôle ${esc(dash(selected.role))} · Bureau ${esc(dash(selected.bureau_label || selected.bureau))} · ${esc(countDash(selected.nb_points ?? (Array.isArray(selected.points) ? selected.points.length : null)))} point(s) du cahier</p>
        ${lotInfoHtml(selected)}
        ${Array.isArray(selected.points) && selected.points.length ? `<ul class="actPoints">${selected.points.map(pt => `<li>${esc(pt)}</li>`).join('')}</ul>` : ''}
        ${selected.texte ? `<details class="ecranDetails" open><summary>Texte du lot</summary><pre class="actTexte">${esc(selected.texte)}</pre></details>` : ''}
      </section>` : ''}
      ${isCahier ? `<h3>Part des ministères · ${esc(countDash(plan.length))} lot(s)</h3>
      <div class="ecranList">${plan.length ? plan.map(p => partRow(id, p)).join('') : `<p class="ecranEmpty">Aucun lot attribué pour le moment : ${DASH}</p>`}</div>` : `<h3>Plan des ministères · ${esc(countDash(plan.length))} sous-tâche(s)</h3>
      <div class="ecranList">${plan.length ? plan.map(p => `<article class="ecranRow actPart"><div class="actPartHead"><span class="ecranNum"><b>${esc(dash(p.role))}</b><small>${esc(dash(p.action || 'lecture'))}</small></span><span class="ecranTxt"><b>${esc(dash(p.titre))}</b><small>${esc(dash(p.consigne))}</small>${p.livrable ? `<small>Livrable attendu : ${esc(dash(p.livrable))}</small>` : ''}</span></div></article>`).join('') : `<p class="ecranEmpty">Aucun plan de ministère pour le moment : ${DASH}</p>`}</div>
      <h3>Tâches des ministères · ${esc(countDash(ministerTasks.length))}</h3>
      <div class="ecranList">${ministerTasks.length ? ministerTasks.map(it => missionTaskRow(id, it)).join('') : `<p class="ecranEmpty">Aucune tâche d’agent créée pour le moment : ${DASH}</p>`}</div>
      ${work && Array.isArray(work.production) && work.production.length ? `<h3>Livrables et fichiers de la mission · ${esc(countDash(work.production_count))}</h3><div class="ecranTags">${productionChips(work)}</div>` : ''}`}
      ${texte ? `<details class="ecranDetails"><summary>Lire l’ordre entier · ${esc(countDash(String(texte).length))} caractères</summary><pre class="actTexte">${esc(texte)}</pre></details>` : ''}
      ${fullTrace}
      <div class="ecranTags">
        ${id != null ? `<button type="button" class="ecranChip" data-fiche="task:${esc(id)}">Tâche dans la hiérarchie</button>` : ''}
        <button type="button" class="ecranChip" data-ecran-tab="objectifs">Objectifs et hiérarchie</button>
        <button type="button" class="ecranChip" data-ecran-tab="bureaux">Bureaux et agents</button>
        <button type="button" class="ecranChip" data-ordre-ouvrir>Ordonner à Taizi</button>
      </div>
    </article>`
}

export function activiteViewHtml(act, opts = {}) {
  const a = act || {}
  const ordre = opts?.ordre || null
  if (ordre) return ordreDetailHtml(a, opts)
  const counts = a.counts || {}
  const parNature = counts.parNature || {}
  const travail = Array.isArray(a.travail) ? a.travail : []
  const enCours = Array.isArray(a.enCours) ? a.enCours : []
  const enAttente = Array.isArray(a.enAttente) ? a.enAttente : []
  const bloques = Array.isArray(a.bloques) ? a.bloques : []
  const escalades = Array.isArray(a.escalades) ? a.escalades : []
  const cahier = a.cahier || null
  const nature = ['missionne', 'planifie', 'spontane'].includes(opts?.nature) ? opts.nature : 'tous'
  const filtres = travail.filter(it => nature === 'tous' || it.nature === nature)
  const derniere = a.derniereLivraison || null
  const derniereTxt = derniereResume(derniere)
  const derniereMission = derniere?.mission && Array.isArray(derniere.mission.livrables) ? derniere.mission : null
  const derniereFichiers = derniereMission ? fichiersOutboxTexte(derniereMission.fichiers) : ''
  const derniereFilesHtml = derniereMission ? `<ul class="actLastFiles">${derniereMission.livrables.map(l => `<li class="actLastFile" data-agent="${esc(dash(l.agent))}">
        <b>${esc(dash(l.agent_nom || l.agent))}</b>
        <small>${esc(dash(l.bureau_label || l.bureau))} · ${esc(dash(l.fichier))}</small>
        <span class="ecranTags">
          ${l.livraison_id ? `<button type="button" class="ecranChip" data-fiche="delivery:${esc(l.livraison_id)}">Fiche ${esc(dash(l.agent_nom || l.agent))}</button>` : ''}
          ${l.outbox_id != null ? `<button type="button" class="ecranChip" data-outbox-open="${esc(l.outbox_id)}">Ouvrir le fichier OUTBOX</button>` : ''}
        </span>
      </li>`).join('')}</ul>` : ''
  const tasks = Array.isArray(opts?.taches?.taches) ? opts.taches.taches : []
  const hier = opts?.hierarchie
  const hg = hier?.goal
  const hc = hier?.counts || {}
  const ordres = travail.filter(it => it.ref?.kind === 'ordre').slice(0, 6)

  const natureBtn = (id, label, n) => `<button type="button" data-activite-nature="${esc(id)}" aria-pressed="${nature === id}">${esc(label)} <b>${esc(countDash(n))}</b></button>`
  const caviard = !act ? `<p class="ecranEmpty">Lecture de l’activité réelle en cours…</p>` : ''

  const cahierParts = Array.isArray(cahier?.parts) ? cahier.parts : []
  const cahierLivres = cahierParts.filter(p => p.etat === 'livre').length
  const cahierEnCours = cahierParts.filter(p => p.etat === 'en_cours').length
  const cahierBloques = cahierParts.filter(p => p.etat === 'bloque').length
  const cahierCard = cahier ? `<article class="ecranCard actOrder actCahier">
      <div class="ecranItemTop"><span class="actBadge actBadge-missionne">Ordre remis à Taizi</span><span class="ecranTag">${esc(dash(cahier.etat_label || cahier.etat))}</span>${timeTag(cahier.cree, cahier.recu_at_iso)}</div>
      <h2>${esc(dash(cahier.titre))}</h2>
      <small>Texte entier conservé · ${esc(countDash(cahier.longueur ?? String(cahier.texte || '').length))} caractère(s) · ${esc(countDash(cahierParts.length))} lot(s) : ${esc(countDash(cahierLivres))} livré(s)${cahierEnCours ? ` · ${esc(countDash(cahierEnCours))} en cours` : ''}${cahierBloques ? ` · ${esc(countDash(cahierBloques))} bloqué(s)` : ''}</small>
      ${timelineHtml(cahier, null)}
      <div class="ecranList">${cahierParts.map(p => partRow(cahier.id, p)).join('') || `<p class="ecranEmpty">Aucun lot attribué pour le moment : ${DASH}</p>`}</div>
      <div class="ecranTags">
        <button type="button" class="ecranChip" data-ordre-open="${esc(cahier.id)}">Lire l’ordre entier et ses parts</button>
        <button type="button" class="ecranChip" data-fiche="task:${esc(cahier.id)}">Hiérarchie de l’ordre</button>
        <button type="button" class="ecranChip" data-ecran-tab="objectifs">Suivi dans Objectifs</button>
      </div>
    </article>` : `${caviard || `<article class="ecranCard"><div class="ecranItemTop"><span class="actBadge actBadge-missionne">Ordre remis à Taizi</span><span class="ecranTag">${DASH}</span></div><p class="ecranEmpty">Aucun cahier remis pour le moment. Le prochain ordre long apparaîtra ici avec ses étapes reçu → découpé → attribué.</p><div class="ecranTags"><button type="button" class="ecranChip" data-ordre-ouvrir>Ordonner à Taizi</button></div></article>`}`

  const blockedHtml = bloques.length || escalades.length ? `${bloques.map(itemCard).join('')}${escalades.map(e => `<article class="ecranItem actItem actItem-block">
      <div class="ecranItemTop"><span class="actBadge actBadge-block">Escalade à Jules</span><span class="ecranTag">${esc(dash(e.statut || 'escaladee'))}</span>${timeTag(e.at, e.depuis_iso)}</div>
      <b>${esc(dash(e.cible_label || ('Tâche n°' + (e.tache ?? '—'))))}</b>
      <p>${esc(dash(e.motif))}</p>
      <small>Par ${esc(dash(e.acteur_nom || e.acteur))}${e.tache != null ? ' · tâche n°' + esc(e.tache) : ''}</small>
      <div class="ecranTags">${e.tache != null ? `<button type="button" class="ecranChip" data-ordre-open="${esc(e.tache)}">Voir l’ordre</button>` : ''}</div>
    </article>`).join('')}` : `<p class="ecranEmpty">Rien de bloqué pour le moment : ${DASH}</p>`

  const listHtml = filtres.slice(0, 30).map(itemCard).join('') || `<p class="ecranEmpty">${act ? 'Aucun travail pour ce filtre pour le moment : ' + DASH : 'Lecture de l’activité réelle en cours…'}</p>`

  return `
  <section class="ecranCards" aria-label="Résumé de l’activité">
    ${gotoCard('#actEnCours', 'En cours', countDash(counts.enCours))}
    ${gotoCard('#actAttente', 'Ce qui attend', countDash(counts.enAttente))}
    ${gotoCard('#actBloque', 'Bloqué', countDash(counts.bloques))}
    ${gotoCard('#actDerniere', 'Dernière livraison', derniere ? derniereTxt : DASH)}
  </section>
  <p class="ecranMeta">Activité réelle lue ${esc(clockDash(a.at))} · ${esc(countDash(counts.total))} travail(aux) suivi(s) · ${esc(countDash(counts.equipe))} en équipe · ${esc(countDash(counts.solo))} seul(s).</p>
  ${hg?.id ? `<article class="ecranCard" id="actHierarchie"><small>Hiérarchie réelle du travail</small><h3>${esc(dash(hg.label))}</h3><p class="ecranMeta">${esc(countDash(hc.projets))} projet(s) · ${esc(countDash(hc.sousProjets))} sous-projet(s) · ${esc(countDash(hc.missions))} mission(s) · ${esc(countDash(hc.objectifs))} objectif(s) · ${esc(countDash(hc.taches))} tâche(s) · ${esc(countDash(hc.sousTaches))} sous-tâche(s)</p><div class="ecranTags"><button type="button" class="ecranChip" data-fiche="goal:${esc(hg.id)}">Objectif d’ensemble et chaîne complète</button><button type="button" class="ecranChip" data-ecran-tab="objectifs">Vue Objectifs</button></div></article>` : ''}
  <div class="actNatureGrid" role="group" aria-label="Natures du travail">
    <button type="button" class="actNatureBtn" data-activite-nature="tous" aria-pressed="${nature === 'tous'}"><b>Tous</b><small>${esc(countDash(counts.total))} travail(aux)</small></button>
    ${NATURE_ORDER.map(id => `<button type="button" class="actNatureBtn actNature-${id}" data-activite-nature="${id}" aria-pressed="${nature === id}"><b>${esc(NATURE_DEFS[id].label)}</b><small>${esc(countDash(parNature[id]))} · ${esc(NATURE_DEFS[id].aide)}</small></button>`).join('')}
  </div>
  <h3 id="actOrdre">Ordre remis à Taizi</h3>
  ${cahierCard}
  <h3 id="actDerniere">Dernière livraison</h3>
  ${derniere ? `<article class="ecranCard actLast">
      <div class="ecranItemTop"><span class="actBadge actBadge-missionne">Production liée</span><span class="ecranTag">${esc(dash(derniere.theme || '—'))}</span>${timeTag(derniere.at, derniere.depuis_iso)}</div>
      <h2>${esc(dash(derniereMission ? derniereFichiers : derniere.label))}</h2>
      ${derniereMission
        ? `<small>Mission n°${esc(countDash(derniereMission.id))} · ${esc(countDash(derniereMission.fichiers))}/${esc(countDash(derniereMission.total))} · ${esc(derniereFichiers)} sur ${esc(countDash(derniereMission.total))} sous-tâche(s) de la mission</small>${derniereFilesHtml}`
        : `<small>${esc(dash(derniere.zone))} · ${esc(dash(derniere.agent))} · ${esc(derniere.fichier || DASH)}</small>`}
      <div class="ecranTags">${derniere.id ? `<button type="button" class="ecranChip" data-fiche="delivery:${esc(derniere.id)}">Fiche de la livraison</button>` : ''}<button type="button" class="ecranChip" data-ecran-tab="production">Toutes les productions</button></div>
    </article>` : `<p class="ecranEmpty">Aucune livraison réelle enregistrée pour le moment : ${DASH}</p>`}
  <h3 id="actEnCours">En cours · ${esc(countDash(counts.enCours))}</h3>
  <div class="ecranList">${enCours.length ? enCours.map(itemCard).join('') : `<p class="ecranEmpty">Aucun travail en cours pour le moment : ${DASH}</p>`}</div>
  <h3 id="actAttente">Ce qui attend · ${esc(countDash(counts.enAttente))}</h3>
  <div class="ecranList">${enAttente.length ? enAttente.map(itemCard).join('') : `<p class="ecranEmpty">Rien en attente pour le moment : ${DASH}</p>`}</div>
  <h3 id="actBloque">Ce qui est bloqué · ${esc(countDash(counts.bloques))}</h3>
  <div class="ecranList">${blockedHtml}</div>
  <h3>Tout le travail · ${esc(nature === 'tous' ? countDash(travail.length) : countDash(filtres.length))}</h3>
  <div class="ecranList" id="actTravail">${listHtml}</div>
  <h3>Atteindre le reste de la to-do en clics</h3>
  <div class="actLinks">
    ${cahier ? cahierParts.map(p => `<button type="button" class="ecranChip" data-ordre-open="${esc(cahier.id)}" data-ordre-part="${esc(p.lot ?? '')}">Lot ${esc(dash(p.lot))} · ${esc(dash(lotTitle(p)))} · ${esc(lotEtatLabel(p))}</button>`).join('') : ''}
    <button type="button" class="ecranChip" data-ecran-tab="objectifs">Objectifs, projets, missions et tâches</button>
    <button type="button" class="ecranChip" data-ecran-tab="bureaux">Bureaux, postes et agents</button>
    <button type="button" class="ecranChip" data-ecran-tab="production">Production, OUTBOX et droits</button>
    <button type="button" class="ecranChip" data-ecran-tab="decisions">Décisions autonomes et escalades</button>
    <button type="button" class="ecranChip" data-ecran-tab="globe">Globe ATLAS</button>
    <button type="button" class="ecranChip" data-ordre-ouvrir>Ordonner à Taizi</button>
  </div>
  ${ordres.length ? `<h3>Derniers ordres</h3><div class="ecranList">${ordres.slice(0, 5).map(it => `<button type="button" class="ecranRow" data-ordre-open="${esc(it.ref.id)}"><span class="ecranTxt"><b>Ordre n°${esc(it.ref.id)} · ${esc(dash(it.quoi))}</b><small>${esc(dash(it.etat_label || it.ou))} · ${esc(whenDash(it.depuis))} · ${esc(dash(it.pour_qui))}</small></span><span class="ecranArrow" aria-hidden="true">›</span></button>`).join('')}</div>` : ''}`
}

function gotoCard(sel, label, value) {
  return `<button type="button" class="card" data-ecran-goto="${esc(sel)}"><small>${esc(label)}</small><b>${esc(value)}</b></button>`
}

function compactBarHtml(a, error) {
  if (!a) return `<button type="button" class="actLiveBtn" data-activite-open><span class="actLiveDot" aria-hidden="true">●</span><b>Activité</b><span class="actLiveText">${error ? 'indisponible —' : 'lecture…'}</span></button>`
  const c = a.counts || {}
  const n = c.parNature || {}
  const last = a.derniereLivraison
  const lastTxt = last
    ? (last.fichiers != null && last.mission_total != null
      ? `${fichiersOutboxTexte(last.fichiers)} · mission ${countDash(Number(last.fichiers) || 0)}/${countDash(Number(last.mission_total) || 0)}`
      : `${dash(last.value ?? '—')} ${last.unit || ''} · ${dash(last.zone)}`)
    : DASH
  return `<button type="button" class="actLiveBtn" data-activite-open aria-label="Ouvrir l’activité réelle de la ville">
    <span class="actLiveTop"><span class="actLiveDot" aria-hidden="true">●</span><b>Activité</b><span class="actLivePill">${esc(countDash(c.enCours))} en cours</span><span class="actLivePill">${esc(countDash(c.enAttente))} attend</span><span class="actLivePill${fin(c.bloques) && c.bloques > 0 ? ' actLiveWarn' : ''}">${esc(countDash(c.bloques))} bloqué</span><span class="actLiveArrow" aria-hidden="true">›</span></span>
    <span class="actLiveSub">Missionné ${esc(countDash(n.missionne))} · Planifié ${esc(countDash(n.planifie))} · Spontané ${esc(countDash(n.spontane))} · Dernière : ${esc(lastTxt)}</span>
  </button>`
}

let liveTimer = null
let liveBusy = false

async function refreshActiviteLive() {
  if (typeof document === 'undefined' || liveBusy) return
  const host = document.getElementById('activiteLive')
  if (!host) return
  liveBusy = true
  try {
    const r = await fetch('/api/ville/edict/activite', { cache: 'no-store' })
    if (!r.ok) throw Error('HTTP ' + r.status)
    const a = await r.json()
    if (!a || a.ok === false) throw Error('activité illisible')
    host.hidden = false
    host.innerHTML = compactBarHtml(a, false)
  } catch {
    host.hidden = false
    host.innerHTML = compactBarHtml(null, true)
  } finally { liveBusy = false }
}

export function initActiviteLive() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  let host = document.getElementById('activiteLive')
  if (!host) {
    host = document.createElement('div')
    host.id = 'activiteLive'
    document.body.append(host)
  }
  host.hidden = false
  host.innerHTML = compactBarHtml(null, false)
  host.addEventListener('click', e => {
    if (!e.target.closest('[data-activite-open]')) return
    e.preventDefault()
    window.dispatchEvent(new CustomEvent('ecran-open', { detail: { tab: 'activite' } }))
  })
  refreshActiviteLive()
  if (!liveTimer) liveTimer = setInterval(() => { if (!document.hidden) refreshActiviteLive() }, 6000)
  window.addEventListener('focus', refreshActiviteLive)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshActiviteLive() })
  window.addEventListener('city-production', refreshActiviteLive)
  window.addEventListener('ville-refresh', refreshActiviteLive)
  window.addEventListener('activite-refresh', refreshActiviteLive)
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') initActiviteLive()
