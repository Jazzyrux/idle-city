// Idle City · Pièces, droits réels, objets posés, postes et OUTBOX des bureaux.
// Tout vient des API réelles : /api/ville/droits, /api/ville/outbox, /api/ville/outbox/fichier.
import { DASH, dash, numDash, countDash, whenDash, clockDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const piecesState = { dlg: null, body: null, data: null, outbox: null, error: '', loading: false, focus: '', busy: false, fileDlg: null, fileBody: null, file: null, fileError: '', fileLoading: false, cleAffichee: null }

const ACTION_DROITS = { refus: 'Refus', poser: 'Objet posé', retirer: 'Objet retiré', poste_pose: 'Poste occupé', poste_retire: 'Poste retiré', poste_deplace: 'Poste déplacé' }
const OUTIL_FALLBACK = o => o?.outil_label || o?.outil || DASH

function bytesDash(n) {
  if (!fin(n)) return DASH
  if (n < 1024) return n.toLocaleString('fr-FR') + ' o'
  if (n < 1024 * 1024) return (n / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Ko'
  return (n / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo'
}
function pieceBureauLabels(p) {
  return (p.bureaux || []).map(b => b.label || b.id).filter(Boolean).join(' · ') || DASH
}
function outboxRowsForBureaux(ids, outbox = piecesState.outbox) {
  const set = new Set((ids || []).map(String))
  const items = Array.isArray(outbox?.items) ? outbox.items : []
  return items.filter(x => !set.size || set.has(String(x.bureau)))
}
function outboxRowHtml(x, { compact = false } = {}) {
  const mesure = x.mesure || {}
  const zone = x.zone || {}
  const size = bytesDash(x.taille)
  const sub = [x.agent_nom || x.agent || DASH, x.tache != null ? 'tâche n°' + x.tache : null, zone.label || zone.title || zone.code || null, mesure.unite ? `${mesure.valeur ?? DASH} ${mesure.unite}` : (mesure.resume ? String(mesure.resume).slice(0, 80) : null), whenDash(x.at)].filter(Boolean).join(' · ')
  return `<article class="pieceFile ${compact ? 'compact' : ''}">
    <div class="pieceFileTop"><b>${esc(dash(x.nom))}</b><span class="pieceTag">${esc(dash(x.type))}</span></div>
    <small>${esc(size)} · ${esc(x.bureau_label || x.bureau || DASH)} · ${esc(sub)}</small>
    <small class="mono">SHA-256 ${esc(dash(x.empreinte))}${x.existe === false ? ' · absent du disque' : ''}</small>
    <div class="pieceFileActions">
      <button type="button" class="btn small" data-outbox-open="${esc(x.id)}">Ouvrir le fichier</button>
      <a class="btn small ghost" href="${esc(x.download_url || ('/api/ville/outbox/fichier?id=' + x.id + '&download=1'))}" download> Télécharger</a>
    </div></article>`
}
function droitsOfPiece(p) {
  const caps = Array.isArray(p.capacites) ? p.capacites : []
  if (!caps.length) return `<p class="muted">Aucun droit accordé : aucun objet actif dans cette pièce.</p>`
  return `<div class="pieceRights">${caps.map(c => `<div class="pieceRight"><b>${esc(dash(c.label || c.outil))}</b><small>${esc(c.outil)} · porté par ${esc((c.objets || []).map(o => o.label || o.type).join(', ') || DASH)}</small></div>`).join('')}</div>`
}
function postesHtml(p) {
  const posts = Array.isArray(p.postes) ? p.postes : []
  return posts.length ? posts.map(x => `<div class="piecePoste"><b>${esc(dash(x.agent_nom || x.agent))}</b><small>${esc(dash(x.role))} · ${esc(dash(x.poste))} · depuis ${esc(whenDash(x.depuis))}</small><button type="button" class="btn small ghost" data-droits-poste-retirer="${esc(x.agent)}">Retirer le poste</button></div>`).join('') : `<p class="muted">Aucun poste occupé dans cette pièce.</p>`
}
export function pieceDetailHtml(p, data = piecesState.data, outbox = piecesState.outbox) {
  const objects = Array.isArray(p.objets) ? p.objets : []
  const activeTypes = new Set(objects.map(o => o.type))
  const types = Array.isArray(data?.types) ? data.types : []
  const sansPoste = (data?.sansPoste || [])
  const out = outboxRowsForBureaux((p.bureaux || []).map(b => b.id), outbox)
  const prov = types.filter(t => t.outil && (p.outils || []).includes(t.outil))
  return `<div class="pieceHeadLine"><h2>${esc(dash(p.label))}</h2></div>
    <article class="pieceCard">
      <small>Pièce réelle · ${esc(dash(p.building))} / ${esc(dash(p.room))}</small>
      <b>Bureaux : ${esc(pieceBureauLabels(p))}</b>
      <small>Postes occupés : ${esc(countDash((p.postes || []).length))} · objets actifs : ${esc(countDash(objects.length))}</small>
    </article>
    <section class="pieceSection"><h3>Droits de la pièce</h3>${droitsOfPiece(p)}</section>
    <section class="pieceSection"><h3>Provenance des outils de la pièce</h3>
      <div class="pieceList">${prov.map(t => `<article class="pieceCard"><b>${esc(dash(t.label || t.outil))} <span class="pieceTag">${esc(t.outil)}</span></b><small>Fourni par ${esc(dash(t.fournisseur))} · version ${esc(dash(t.version))}</small><small>Touche : ${esc(dash(t.touches))}</small></article>`).join('') || '<p class="muted">Aucun outil accordé par cette pièce.</p>'}</div>
    </section>
    <section class="pieceSection"><h3>Objets qui portent ces droits</h3>
      ${objects.length ? `<div class="pieceList">${objects.map(o => `<div class="pieceObjet"><div><b>${esc(o.icone || '▣')} ${esc(dash(o.label))}</b><small>accorde « ${esc(OUTIL_FALLBACK(o))} » · posé ${esc(whenDash(o.at))}${o.par ? ' par ' + esc(o.par) : ''}${o.motif ? ' · ' + esc(o.motif) : ''}</small><small>Provenance : ${esc(dash(o.fournisseur))} · version ${esc(dash(o.version))} · touche ${esc(dash(o.touches))}</small></div><button type="button" class="btn small ghost" data-droits-retirer="${esc(o.id)}">Retirer l’objet</button></div>`).join('')}</div>` : '<p class="muted">Aucun objet posé : la pièce n’accorde aucun droit.</p>'}
    </section>
    <section class="pieceSection"><h3>Poser un objet dans cette pièce</h3>
      <div class="pieceTypes">${types.filter(t => !activeTypes.has(t.type)).map(t => `<button type="button" class="btn small ghost pieceTypeBtn" data-droits-poser="${esc(t.type)}" title="${esc(t.description || '')}"><b>${esc(t.icone || '▣')} ${esc(t.label)}</b><small>${esc(t.outil ? 'accorde ' + t.outil : 'aucun droit (décor)')}</small></button>`).join('') || '<p class="muted">Tous les types d’objets connus sont déjà posés dans cette pièce.</p>'}</div>
    </section>
    <section class="pieceSection"><h3>Postes occupés · qui travaille ici</h3>${postesHtml(p)}
      ${sansPoste.length ? `<h4>Agents sans poste</h4><div class="pieceList">${sansPoste.slice(0, 12).map(a => `<div class="piecePoste"><b>${esc(dash(a.name))}</b><small>${esc(dash(a.role))} · aucun poste, aucune exécution autorisée</small><button type="button" class="btn small" data-droits-poste-poser="${esc(a.id)}">Affecter ici</button></div>`).join('')}</div>` : ''}
    </section>
    <section class="pieceSection"><h3>OUTBOX des bureaux de cette pièce · ${out.length}</h3>
      <div class="pieceList">${out.slice(0, 24).map(x => outboxRowHtml(x)).join('') || '<p class="muted">Aucun fichier OUTBOX pour ces bureaux.</p>'}</div>
    </section>`
}
function piecesListHtml() {
  const d = piecesState.data || {}
  const c = d.counts || {}
  const pieces = Array.isArray(d.pieces) ? d.pieces : []
  const outbox = piecesState.outbox || { items: [], itemsTotal: 0 }
  const items = Array.isArray(outbox.items) ? outbox.items : []
  const refus = Array.isArray(d.refus) ? d.refus : []
  const journal = Array.isArray(d.journal) ? d.journal : []
  return `<section class="pieceCards">
      <div class="card"><small>Pièces</small><b>${esc(countDash(c.pieces))}</b></div>
      <div class="card"><small>Postes</small><b>${esc(countDash(c.postes))}</b></div>
      <div class="card"><small>Sans poste</small><b>${esc(countDash(c.sansPoste))}</b></div>
      <div class="card"><small>Objets actifs</small><b>${esc(countDash(c.objetsActifs))}</b></div>
      <div class="card"><small>Fichiers OUTBOX</small><b>${esc(countDash(outbox.total))}</b></div>
      <div class="card"><small>Refus journalisés</small><b>${esc(countDash(c.refus))}</b></div>
    </section>
    <section class="pieceSection"><h3>Pièces · équipes aux droits bornés</h3>
      <div class="pieceList">${pieces.map(p => `<article class="pieceCard">
        <button type="button" class="pieceOpen" data-open-pieces="${esc(p.id)}">
          <span class="pieceTxt"><b>${esc(dash(p.label))}</b><small>${esc(pieceBureauLabels(p))} · ${esc(countDash((p.postes || []).length))} poste(s) · ${esc(countDash((p.outils || []).length))} droit(s)</small>
          <small>Qui travaille ici : ${esc((p.postes || []).map(x => x.agent_nom || x.agent).join(', ') || '—')}</small>
          <small>Équipements : ${esc((p.objets || []).map(o => o.label || o.type).join(' · ') || '—')}</small></span>
          <span class="pieceArrow" aria-hidden="true">›</span>
        </button>
        <div class="pieceMiniRights">${(p.capacites || []).slice(0, 6).map(x => `<span class="pieceTag">${esc(x.label || x.outil)}</span>`).join('') || '<span class="muted">Aucun droit</span>'}</div>
      </article>`).join('') || '<p class="muted">Aucune pièce réelle enregistrée.</p>'}</div>
    </section>
    <section class="pieceSection"><h3>OUTBOX des bureaux · ${esc(countDash(outbox.total))} fichier(s)</h3>
      <div class="pieceList">${items.slice(0, 24).map(x => outboxRowHtml(x)).join('') || '<p class="muted">Aucun fichier livré pour le moment. Les prochaines livraisons arriveront ici.</p>'}</div>
    </section>
    <section class="pieceSection"><h3>Refus de droits journalisés · ${refus.length}</h3>
      <div class="pieceList">${refus.slice(0, 12).map(r => `<article class="pieceRefus"><b>${esc(dash(r.agent_nom || r.agent))} · ${esc(dash(r.outil))}</b><small>${esc(whenDash(r.at))} · ${esc(dash(r.motif))}</small></article>`).join('') || '<p class="muted">Aucun refus de droit enregistré.</p>'}</div>
    </section>
    <section class="pieceSection"><h3>Journal des mouvements</h3>
      <div class="pieceList">${journal.slice(0, 18).map(r => `<article class="pieceJournal"><b>${esc(ACTION_DROITS[r.action] || r.action)}${r.objet ? ' · ' + esc(r.objet) : ''}</b><small>${esc(whenDash(r.at))}${r.agent_nom ? ' · ' + esc(r.agent_nom) : ''}${r.par_nom ? ' · par ' + esc(r.par_nom) : ''} · ${esc(dash(r.motif))}</small></article>`).join('') || '<p class="muted">Aucun mouvement enregistré.</p>'}</div>
    </section>`
}

export function setPiecesFocus(pieceId = '') { piecesState.focus = String(pieceId || '') }

export async function refreshDroits() {
  try {
    const [rd, ro] = await Promise.all([
      fetch('/api/ville/droits', { cache: 'no-store' }),
      fetch('/api/ville/outbox?limit=80', { cache: 'no-store' }),
    ])
    if (!rd.ok) throw Error('Droits HTTP ' + rd.status)
    const d = await rd.json()
    if (d?.ok === false) throw Error(d.error || 'Droits illisibles')
    piecesState.data = d
    if (ro.ok) {
      const o = await ro.json().catch(() => null)
      if (o?.ok) piecesState.outbox = o
    }
    piecesState.error = ''
  } catch (e) { piecesState.error = String(e?.message || e) }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('droits-updated'))
  return piecesState.data
}


const RECR_STATUT = { dossier: 'dossier ouvert', entrevue: 'entrevue faite', accepte: 'accepté', refuse: 'refusé' }
const RECR_AVIS = { favorable: 'favorable', defavorable: 'défavorable', reserve: 'réservé' }
const coutDash = v => fin(v) ? v.toLocaleString('fr-FR') + ' ₳' : DASH
const coutUsdDash = v => fin(v) ? '$' + Number(v).toFixed(6) : DASH

function budgetHtml(b) {
  if (!b) return '<p class="muted">Budget indisponible pour le moment.</p>'
  const r = b.regles || {}, c = b.counts || {}
  const bureaux = Array.isArray(b.bureaux) ? b.bureaux : []
  const agents = Array.isArray(b.agents) ? b.agents : []
  const executions = Array.isArray(b.executions) ? b.executions : []
  const depenses = Array.isArray(b.depenses) ? b.depenses : []
  return `<section class="pieceSection" id="ecranBudget">
    <h3>Budget réel · compteur de dépense</h3>
    <p class="muted">Coût par exécution ${esc(coutDash(r.coutExecution))} · plafond par agent ${esc(coutDash(r.plafondAgent))} · budget par bureau ${esc(coutDash(r.budgetParBureau))} · dépense totale ${esc(coutDash(c.depenseTotale))}.</p>
    <div class="pieceList">${bureaux.map(x => `<article class="pieceCard">
      <b>${esc(dash(x.label || x.bureau))}</b>
      <small>Dépense ${esc(coutDash(x.depense))} / ${esc(coutDash(x.budget))} · reste ${esc(coutDash(x.restant))} · ${esc(countDash(x.agents))} agent(s)${x.agentsDepasses ? ' · ' + esc(countDash(x.agentsDepasses)) + ' au-dessus du plafond (information)' : ''}</small>
    </article>`).join('') || '<p class="muted">Aucun bureau réel.</p>'}</div>
    <h4>Dépenses par agent</h4>
    <div class="pieceList">${agents.map(a => `<article class="pieceJournal">
      <b>${esc(dash(a.name))}${a.depasse ? ' · <span class="pieceTag">dépassement (information)</span>' : ''}</b>
      <small>${esc(dash(a.bureau_label))} · dépense ${esc(coutDash(a.depense))} / plafond ${esc(coutDash(a.plafond))} · reste ${esc(coutDash(a.reste))} · bureau ${esc(coutDash(a.depense_bureau))} / ${esc(coutDash(a.budget_bureau))} · ${esc(countDash(a.executions))} exécution(s)</small>
    </article>`).join('') || '<p class="muted">Aucun agent réel.</p>'}</div>
    <h4>Dernières dépenses</h4>
    <div class="pieceList">${depenses.slice(0, 8).map(x => `<article class="pieceJournal"><b>${esc(dash(x.agent_nom || x.agent))} · ${esc(coutDash(x.cout))}</b><small>${esc(whenDash(x.at))} · ${esc(dash(x.bureau_label || x.bureau))} · ${esc(dash(x.type))}${x.detail ? ' · ' + esc(x.detail) : ''}</small></article>`).join('') || '<p class="muted">Aucune dépense enregistrée.</p>'}</div>
    <h4>Journal des exécutions · ${esc(countDash(executions.length))}</h4>
    <div class="pieceList">${executions.slice(0, 20).map(e => `<article class="pieceJournal" data-execution="${esc(e.id)}">
      <b>${esc(dash(e.agent_nom || e.personnage))} · ${esc(dash(e.kind))}${e.tool ? ' / ' + esc(e.tool) : ''} · ${e.ok ? 'réussie' : (e.budget_bloque ? 'plafond dépassé (information)' : 'en échec')}</b>
      <small>${esc(whenDash(e.at))} · ${esc(dash(e.bureau_label || e.bureau))} · coût ${esc(e.cout == null ? DASH : coutDash(e.cout))}${e.tentative ? ' · tentative ' + esc(e.tentative) : ''}${e.retry_de ? ' · réessai de n°' + esc(e.retry_de) : ''}${e.output ? ' · ' + esc(String(e.output).slice(0, 140)) : ''}</small>
      ${e.reessayable ? `<div class="pieceFileActions"><button type="button" class="btn small ghost" data-exec-reessayer="${esc(e.id)}">Réessayer proprement</button></div>` : ''}
    </article>`).join('') || '<p class="muted">Aucune exécution journalisée.</p>'}</div>
  </section>`
}

function recrutementsHtml(d) {
  const rv = d.recrutements || []
  const counts = d.recrutementCounts || {}
  const org = d.org || {}
  const bureaux = Array.isArray(org.bureaux) ? org.bureaux : []
  return `<section class="pieceSection" id="ecranRecrutements">
    <h3>Recrutements · dossier, entrevue, décision</h3>
    <p class="muted">Dossiers ${esc(countDash(counts.dossier || 0))} · entrevues ${esc(countDash(counts.entrevue || 0))} · acceptés ${esc(countDash(counts.accepte || 0))} · refusés ${esc(countDash(counts.refuse || 0))}.</p>
    <form class="pieceForm" data-recr-form>
      <label>Nom du candidat<input class="pieceInput" name="candidat" type="text" maxlength="60" placeholder="Nom réel" required></label>
      <label>Rôle<input class="pieceInput" name="role" type="text" maxlength="120" placeholder="Rôle confié" required></label>
      <label>Bureau<select class="pieceInput" name="bureau">${bureaux.map(b => `<option value="${esc(b.id)}">${esc(b.label || b.id)}</option>`).join('') || '<option value="">—</option>'}</select></label>
      <label>Motif du recrutement<input class="pieceInput" name="motif" type="text" maxlength="300" placeholder="Pourquoi ce recrutement" required></label>
      <button type="submit" class="btn small" data-recr-dossier>Ouvrir le dossier</button>
    </form>
    <div class="pieceList">${rv.slice(0, 16).map(r => {
      const e = r.entrevue || {}
      const qs = Array.isArray(e.questions) ? e.questions : []
      return `<article class="pieceCard">
        <b>${esc(dash(r.candidat))} · ${esc(dash(r.role))}</b>
        <small>Bureau ${esc(dash(r.bureau))} · ${esc(RECR_STATUT[r.statut] || dash(r.statut))} · dossier ${esc(whenDash(r.dossier_at))}${r.entrevue_at ? ' · entrevue ' + esc(whenDash(r.entrevue_at)) : ''}${e.avis ? ' · avis ' + esc(RECR_AVIS[e.avis] || e.avis) : ''}${e.budget_restant != null ? ' · budget restant ' + esc(coutDash(e.budget_restant)) : ''}</small>
        ${r.dossier?.motif ? `<small>Motif : ${esc(r.dossier.motif)} · droits de la pièce : ${esc((r.dossier.outils_piece || []).join(', ') || DASH)}</small>` : ''}
        ${qs.length ? `<div class="pieceRecrQuestions">${qs.map(q => `<small><b>${esc(q.q)}</b> → ${esc(q.r)}</small>`).join('')}</div>` : ''}
        ${r.statut === 'dossier' ? `<div class="pieceFileActions"><button type="button" class="btn small" data-recr-entrevue="${esc(r.id)}">Faire l'entrevue</button></div>` : ''}
        ${r.statut === 'entrevue' ? `<div class="pieceFileActions"><button type="button" class="btn small" data-recr-decision="${esc(r.id)}" data-decision="accepter">Accepter</button><button type="button" class="btn small ghost" data-recr-decision="${esc(r.id)}" data-decision="refuser">Refuser</button></div>` : ''}
        ${r.agent ? `<small>Agent créé : ${esc(r.agent)}</small>` : ''}${r.motif ? `<small>Décision : ${esc(r.motif)}</small>` : ''}
      </article>`
    }).join('') || '<p class="muted">Aucun recrutement enregistré.</p>'}</div>
  </section>`
}

const ETAT_CONNEXION = { branche: 'branché', debranche: 'débranché', erreur: 'en erreur' }
const STATUT_APPROB = { en_attente: 'en attente', executee: 'exécutée', refusee: 'refusée', echouee: 'échouée' }
const ACTION_APPROB = [['depense', 'Dépense au-delà du seuil'], ['ecriture_hors_piece', 'Écriture hors de la pièce'], ['supprimer_poste', 'Suppression d’un poste'], ['supprimer_objet', 'Suppression d’un objet']]

function outilsProvenanceHtml(d) {
  const outils = Array.isArray(d.outils) ? d.outils : []
  return `<section class="pieceSection" id="ecranOutilsProvenance">
    <h3>Outils et provenance</h3>
    <p class="muted">Qui fournit l’outil, sa version et ce qu’il touche. ${esc(countDash(outils.filter(o => o.provenance_complete).length))} / ${esc(countDash(outils.length))} outil(s) avec provenance complète.</p>
    <div class="pieceList">${outils.map(o => `<article class="pieceCard" data-outil="${esc(o.outil)}">
      <b>${esc(dash(o.label || o.outil))} <span class="pieceTag">${esc(dash(o.outil))}</span></b>
      <small>Fourni par ${esc(dash(o.fournisseur))} · version ${esc(dash(o.version))}</small>
      <small>Touche : ${esc(dash(o.touches))}</small>
    </article>`).join('') || '<p class="muted">Aucun outil avec provenance.</p>'}</div>
  </section>`
}

function connexionsHtml(d) {
  const c = d.connexions || {}
  const outils = Array.isArray(c.outils) ? c.outils : []
  return `<section class="pieceSection" id="ecranConnexions">
    <h3>Connexions des outils</h3>
    <p class="muted">Branchés ${esc(countDash(c.counts?.branche))} · débranchés ${esc(countDash(c.counts?.debranche))} · en erreur ${esc(countDash(c.counts?.erreur))} · jamais utilisés ${esc(countDash(c.counts?.jamaisUtilise))}.</p>
    <div class="pieceList">${outils.map(o => {
      const etat = ETAT_CONNEXION[o.etat] || dash(o.etat)
      const dernier = o.derniere_utilisation ? whenDash(o.derniere_utilisation) : DASH
      return `<article class="pieceJournal" data-connexion="${esc(o.outil)}">
        <b>${esc(dash(o.label || o.outil))} · <span class="pieceTag">${esc(etat)}</span></b>
        <small>Dernière utilisation réelle : ${esc(dernier)}${o.dernier_agent ? ' · ' + esc(o.dernier_agent) : ''}${o.derniere_execution ? ' · exécution n°' + esc(o.derniere_execution) : ''}</small>
        <small>${esc(dash(o.motif))}</small>
        <div class="pieceFileActions">
          ${o.etat === 'erreur'
            ? `<button type="button" class="btn small" data-connexion-outil="${esc(o.outil)}" data-connexion-etat="branche">Rétablir le branchement</button>`
            : `<button type="button" class="btn small ghost" data-connexion-outil="${esc(o.outil)}" data-connexion-etat="erreur">Signaler en erreur</button>`}
        </div>
      </article>`
    }).join('') || '<p class="muted">Aucune connexion d’outil mesurée.</p>'}</div>
  </section>`
}

function approbationsHtml(d) {
  const a = d.approbations || {}
  const liste = Array.isArray(a.approbations) ? a.approbations : []
  const journal = Array.isArray(a.journal) ? a.journal : []
  const pieces = Array.isArray(d.pieces) ? d.pieces : []
  const agents = Array.isArray(d.agents) ? d.agents : []
  const objets = pieces.flatMap(p => (p.objets || []).map(o => ({ ...o, piece_label: p.label })))
  return `<section class="pieceSection" id="ecranBaieApprobation">
    <h3>Baie d’approbation</h3>
    <p class="muted">Seuil de dépense ${esc(coutDash(a.seuil))} · en attente ${esc(countDash(a.counts?.en_attente))} · exécutées ${esc(countDash(a.counts?.executee))} · refusées ${esc(countDash(a.counts?.refusee))} · échouées ${esc(countDash(a.counts?.echouee))}.</p>
    <form class="pieceForm" data-approb-form>
      <label>Action sensible<select class="pieceInput" name="action">${ACTION_APPROB.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>
      <label>Agent demandeur<select class="pieceInput" name="agent">${agents.map(x => `<option value="${esc(x.id)}">${esc(x.name || x.id)}</option>`).join('') || '<option value="">—</option>'}</select></label>
      <label>Agent cible (suppression de poste)<select class="pieceInput" name="agentCible"><option value="">—</option>${agents.map(x => `<option value="${esc(x.id)}">${esc(x.name || x.id)}</option>`).join('')}</select></label>
      <label>Objet cible (suppression d’objet)<select class="pieceInput" name="objetId"><option value="">—</option>${objets.map(o => `<option value="${esc(o.id)}">${esc(o.label || o.type)} · ${esc(o.piece_label || o.piece)}</option>`).join('')}</select></label>
      <label>Pièce d’écriture<select class="pieceInput" name="piece"><option value="">—</option>${pieces.map(p => `<option value="${esc(p.id)}">${esc(p.label || p.id)}</option>`).join('')}</select></label>
      <label>Montant de la dépense (₳)<input class="pieceInput" name="montant" type="number" min="0" step="1" inputmode="decimal" placeholder="Montant au-delà du seuil"></label>
      <label>Motif<input class="pieceInput" name="motif" type="text" maxlength="300" placeholder="Pourquoi cette action sensible"></label>
      <button type="submit" class="btn small" data-approb-demander>Demander l’approbation</button>
    </form>
    <div class="pieceList">${liste.map(x => `<article class="pieceCard" data-approb="${esc(x.id)}">
      <b>#${esc(x.id)} · ${esc(dash(x.action))} · <span class="pieceTag">${esc(STATUT_APPROB[x.statut] || dash(x.statut))}</span></b>
      <small>${esc(whenDash(x.at))} · agent ${esc(dash(x.agent))}${x.montant != null ? ' · montant ' + esc(coutDash(x.montant)) : ''}${x.danger ? ' · danger ' + esc(x.danger) : ''}${x.decide_par ? ' · décidé par ' + esc(x.decide_par) : ''}</small>
      <small>${esc(dash(x.motif))}</small>
      ${x.resultat && typeof x.resultat === 'object' ? `<small>Résultat : ${esc(dash(x.resultat.erreur || x.resultat.type || x.resultat.message || JSON.stringify(x.resultat)))}${x.resultat.outbox_id ? ' · OUTBOX n°' + esc(x.resultat.outbox_id) : ''}</small>` : ''}
      ${x.statut === 'en_attente' ? `<div class="pieceFileActions"><button type="button" class="btn small" data-approb-decider="${esc(x.id)}" data-decision="approuver">Approuver et exécuter</button><button type="button" class="btn small ghost" data-approb-decider="${esc(x.id)}" data-decision="refuser">Refuser et annuler</button></div>` : ''}
    </article>`).join('') || '<p class="muted">Aucune action sensible en attente ni traitée.</p>'}</div>
    <h4>Journal des approbations</h4>
    <div class="pieceList">${journal.slice(0, 8).map(j => `<article class="pieceJournal"><b>${esc(dash(j.action))}</b><small>${esc(whenDash(j.at))} · ${esc(dash(j.agent))} · ${esc(dash(j.motif))}</small></article>`).join('') || '<p class="muted">Aucune trace d’approbation au journal.</p>'}</div>
  </section>`
}

function briefsHtml(d) {
  const b = d.briefs || {}
  const liste = Array.isArray(b.briefs) ? b.briefs : []
  return `<section class="pieceSection" id="ecranBriefs">
    <h3>Briefs de tâche</h3>
    <p class="muted">Questions ${esc(countDash(b.counts?.total))} · réponses enregistrées ${esc(countDash(b.counts?.repondus))} · utilisées dans une exécution ${esc(countDash(b.counts?.utilises))} · en attente ${esc(countDash(b.counts?.en_attente))}.</p>
    <div class="pieceList">${liste.slice(0, 16).map(x => `<article class="pieceCard" data-brief="${esc(x.id)}">
      <b>${esc(dash(x.question))}</b>
      <small>Agent ${esc(dash(x.agent))} · ${esc(whenDash(x.at))} · tâche ${esc(dash(x.tache))} · ${x.utilise ? 'réponse utilisée' : (x.reponse ? 'réponse enregistrée' : 'sans réponse')}</small>
      <small>Options : ${esc((x.options || []).map(o => o.label || o.id).join(' · ') || DASH)}</small>
      <small>Réponse : ${esc(dash(x.reponse_label || x.reponse))}${x.reponse_par ? ' · par ' + esc(x.reponse_par) : ''}${x.reponse_at ? ' · ' + esc(whenDash(x.reponse_at)) : ''}${x.execution_id ? ' · exécution n°' + esc(x.execution_id) : ''}</small>
      ${!x.utilise ? `<div class="pieceFileActions">${(x.options || []).map(o => `<button type="button" class="btn small ${x.reponse === o.id ? '' : 'ghost'}" data-brief-repondre="${esc(x.id)}" data-reponse="${esc(o.id)}">${esc(o.label || o.id)}</button>`).join('')}</div>` : ''}
    </article>`).join('') || '<p class="muted">Aucun brief de tâche ouvert.</p>'}</div>
  </section>`
}

function coffreHtml(d) {
  const c = d.coffre || {}
  const cles = Array.isArray(c.cles) ? c.cles : []
  return `<section class="pieceSection" id="ecranCoffre">
    <h3>Coffre à clés</h3>
    <p class="muted">Fournisseurs ${esc(countDash(c.total))} · clés fournisseurs en empreinte seule ; la clé de déploiement Git est chiffrée au coffre, jamais relue ni affichée.</p>
    <form class="pieceForm" data-coffre-form>
      <label>Fournisseur<select class="pieceInput" name="fournisseur">${cles.map(x => `<option value="${esc(x.fournisseur)}">${esc(x.libelle || x.fournisseur)}</option>`).join('') || '<option value="">—</option>'}</select></label>
      <label>Clé (jamais relue ni affichée)<input class="pieceInput" name="cle" type="password" autocomplete="off" minlength="6" placeholder="Clé réelle ou clé privée SSH complète" required></label>
      <button type="submit" class="btn small" data-coffre-enregistrer>Enregistrer au coffre</button>
    </form>
    <div class="pieceList">${cles.map(x => `<article class="pieceJournal"><b>${esc(dash(x.libelle || x.fournisseur))} · <span class="pieceTag">${esc(dash(x.statut))}</span></b><small>Portée ${esc(dash(x.portee))} · empreinte ${esc(dash(x.empreinte))}${x.secret_stocke ? ' · secret chiffré au coffre' : ''}</small></article>`).join('') || '<p class="muted">Aucun fournisseur au coffre.</p>'}</div>
  </section>`
}

function profilsHtml(d) {
  const p = d.profils || {}
  const liste = Array.isArray(p.profils) ? p.profils : []
  const travail = d.travail || {}
  const agents = Array.isArray(travail.agents) ? travail.agents : []
  return `<section class="pieceSection" id="ecranProfils">
    <h3>Profils d’exécution et qui travaille maintenant</h3>
    <p class="muted">Profils ${esc(countDash(p.total))} · accès complets ${esc(countDash(p.accesComplets))} · agents en travail ${esc(countDash(travail.en_travail))} / ${esc(countDash(travail.total))}.</p>
    <div class="pieceList">${liste.slice(0, 16).map(x => `<article class="pieceJournal"><b>${esc(dash(x.nom || x.agent))} · ${esc(dash(x.bureau))}${x.acces_complet ? ' · <span class="pieceTag">accès complet</span>' : ''}</b><small>Permissions ${esc((x.permissions || []).join(', ') || DASH)} · outils de la pièce ${esc((x.outils_piece || []).join(', ') || DASH)} · modèle ${esc(dash(x.modele))}</small></article>`).join('') || '<p class="muted">Aucun profil d’exécution.</p>'}</div>
    <h4>Qui travaille</h4>
    <div class="pieceList">${agents.slice(0, 12).map(x => `<article class="pieceJournal"><b>${esc(dash(x.name))} · ${x.en_travail ? 'en travail' : 'au repos'}</b><small>${esc(dash(x.bureau))} · ${esc(countDash(x.taches_ouvertes))} tâche(s) ouverte(s) · ${esc(countDash(x.executions))} exécution(s) · dernière ${esc(x.dernier_execution ? whenDash(x.dernier_execution) : DASH)}</small></article>`).join('') || '<p class="muted">Aucun agent réel.</p>'}</div>
  </section>`
}

function starReseauHtml(d) {
  const del = d.delegations || { delegations: [] }
  const imp = d.imports || { imports: [] }
  const app = d.applications || {}
  const qn = d.quartNuit || {}
  const cap = d.capacites || {}
  const couloirs = d.couloirs || { couloirs: [] }
  const caps = Array.isArray(cap.capacites) ? cap.capacites : []
  const apps = Array.isArray(app.applications) ? app.applications : []
  return `<section class="pieceSection" id="ecranStarReseau">
    <h3>Capacités StarNet</h3>
    <p class="muted">${esc(countDash(cap.total))} capacité(s) réelles en base, classées par domaine.</p>
    <div class="pieceList">${caps.slice(0, 80).map(c => `<article class="pieceJournal" data-capacite="${esc(c.code)}"><b>${esc(dash(c.label))} · <span class="pieceTag">${esc(dash(c.categorie))}</span></b><small>${esc(dash(c.detail))} · état ${esc(dash(c.etat))}</small></article>`).join('') || '<p class="muted">Aucune capacité materialisée.</p>'}</div>
    <h4>Contrôle d’applications</h4>
    <p class="muted">${esc(countDash(app.counts?.total))} application(s) · ${esc(countDash(app.counts?.autorisees))} autorisée(s) · ${esc(countDash(app.counts?.decor))} décor(s).</p>
    <div class="pieceList">${apps.slice(0, 16).map(a => `<article class="pieceJournal"><b>${esc(dash(a.label || a.type))} · <span class="pieceTag">${esc(dash(a.controle))}</span></b><small>Outil ${esc(dash(a.outil))} · fournisseur ${esc(dash(a.fournisseur))} · version ${esc(dash(a.version))} · ${esc(countDash(a.actifs))} objet(s) actif(s)</small></article>`).join('') || '<p class="muted">Aucune application contrôlée.</p>'}</div>
    <h4>Quart de nuit</h4>
    <p class="muted">Laisse de nuit réglable : ${esc(qn.laisse_reglable == null ? DASH : countDash(qn.laisse_reglable))} · ${esc(countDash((qn.agents_nuit || []).length))} agent(s) de nuit · ${esc(countDash((qn.actions_recentes || []).length))} action(s) récente(s).</p>
    <div class="pieceList">${(qn.agents_nuit || []).map(x => `<article class="pieceJournal"><b>${esc(dash(x.name || x.id))}</b><small>${esc(dash(x.role))} · ${esc(dash(x.bureau))}</small></article>`).join('') || '<p class="muted">Aucun agent de nuit.</p>'}</div>
    <h4>Couloirs et pièces</h4>
    <p class="muted">${esc(countDash(couloirs.total))} couloir(s) réel(s) entre pièces d’un même bâtiment.</p>
    <div class="pieceList">${(couloirs.couloirs || []).slice(0, 10).map(c => `<article class="pieceJournal"><b>${esc(dash(c.label_a || c.piece_a))} ↔ ${esc(dash(c.label_b || c.piece_b))}</b><small>${esc(dash(c.batiment))} · passage ${c.autorise ? 'autorisé' : 'refusé'}</small></article>`).join('') || '<p class="muted">Aucun couloir.</p>'}</div>
    <h4>Délégations et agents importés</h4>
    <div class="pieceList">${(del.delegations || []).slice(0, 8).map(x => `<article class="pieceJournal"><b>Délégation ${esc(dash(x.cadre))} → ${esc(dash(x.agent))} · ${esc(dash(x.statut))}</b><small>${esc(whenDash(x.at))} · ${esc(dash(x.motif))}</small></article>`).join('')}${(imp.imports || []).slice(0, 8).map(x => `<article class="pieceJournal"><b>Import ${esc(dash(x.source))} · ${esc(dash(x.nom))}</b><small>${esc(whenDash(x.at))} · ${esc(dash(x.role))} · ${esc(dash(x.statut))}</small></article>`).join('') || ''}</div>
  </section>`
}

function openclawHtml(d) {
  const oc = d.openclaw
  if (!oc) return `<section class="pieceSection" id="ecranOpenClaw"><h3>OpenClaw · canaux et moteur</h3><p class="muted">OpenClaw indisponible pour le moment.</p></section>`
  const agents = Array.isArray(d.agents) ? d.agents : []
  const canaux = Array.isArray(oc.canaux) ? oc.canaux : []
  const coeur = canaux.filter(c => c.coeur)
  const plugins = canaux.filter(c => !c.coeur)
  const pluginCanaux = canaux.filter(c => c.plugin)
  const c = oc.counts || {}
  const options = agents.map(a => `<option value="${esc(a.id)}">${esc(a.name || a.id)}${a.role ? ' · ' + esc(a.role) : ''}</option>`).join('')
  const defAgent = agents[0]?.id || ''
  const defVers = agents.find(a => a.id !== defAgent)?.id || defAgent
  const testLabel = t => !t ? DASH : (t.envoye || t.ok ? `réussi${t.message_id ? ' · message n°' + t.message_id : ''}` : `échec${t.erreur ? ' · ' + t.erreur : ''}`)
  const webchatMessages = Array.isArray(oc.webchat?.messages) ? oc.webchat.messages : []
  const a2a = Array.isArray(oc.a2a?.echanges) ? oc.a2a.echanges : []
  const sessions = Array.isArray(oc.sessions) ? oc.sessions : []
  const file = Array.isArray(oc.file) ? oc.file : []
  const memoire = Array.isArray(oc.memoire) ? oc.memoire : []
  const delegations = Array.isArray(oc.delegations) ? oc.delegations : []
  const presence = Array.isArray(oc.presence) ? oc.presence : []
  const api = oc.api || { cles: [], actives: 0, configuree: false }
  const blocages = Array.isArray(oc.blocages) ? oc.blocages : []
  const webhook = oc.webhook || { jeton_configure: false }
  const hooksOc = Array.isArray(oc.hooks) ? oc.hooks : []
  const hooksRuns = Array.isArray(oc.hooks_runs) ? oc.hooks_runs : []
  const workflowsOc = Array.isArray(oc.workflows) ? oc.workflows : []
  const competencesOc = Array.isArray(oc.competences) ? oc.competences : []
  const bassinDir = oc.bassins?.direction || null
  const bassinMicro = oc.bassins?.micro || null
  const etatInf = oc.bassins?.etat_inference || null
  const consoInf = oc.bassins?.consommation || null
  const codesInf = Array.isArray(etatInf?.codes) ? etatInf.codes : []
  const fmtJetonsInf = n => Number.isFinite(Number(n)) ? Number(n).toLocaleString('fr-FR') : DASH
  const etatInfHtml = etatInf || consoInf ? `<div data-inference-etat="${etatInf?.aucun_disponible ? 'bloque' : 'ok'}">
    ${etatInf ? `<p class="muted" data-inference-message><b>${etatInf.aucun_disponible ? 'Aucun fournisseur disponible' : 'Inférence'}</b> · ${esc(dash(etatInf.message))}${etatInf.prochain_essai_iso ? ` · prochain essai <time datetime="${esc(etatInf.prochain_essai_iso)}">${esc(etatInf.prochain_essai_heure || etatInf.prochain_essai_iso.slice(11, 16) + ' UTC')} (${esc(etatInf.prochain_essai_iso)})</time>` : ''}</p>` : ''}
    ${consoInf ? `<p class="muted" data-inference-consommation>Jetons mesurés : ${esc(fmtJetonsInf(consoInf.jetons_fenetre ?? consoInf.jetons_utilises ?? 0))} / ${esc(fmtJetonsInf(consoInf.budget_jetons ?? 0))} sur ${esc(countDash(consoInf.fenetre_heures ?? 24))} h (${esc(Math.round((Number(consoInf.ratio) || 0) * 100))} %) · ${esc(countDash(consoInf.appels ?? 0))} appel(s) réel(s) mesuré(s)${consoInf.serre ? ' · quota serré : 1 seul appel modèle par cycle' : ''}${consoInf.intervalle_ms || oc.bassins?.intervalle_ms ? ' · intervalle ' + Math.round((oc.bassins?.intervalle_ms || consoInf.intervalle_ms) / 1000) + ' s' : ''}.</p>` : ''}
    ${codesInf.map(g => `<p class="muted" data-inference-code="${esc(g.fournisseur)}">${esc(g.fournisseur)} : ${(g.codes || []).map(c => `${esc(c.compte || 'principal')} ${esc(c.http != null ? 'HTTP ' + c.http : (c.erreur || 'non mesuré'))}${c.erreur && c.http != null ? ' (' + esc(c.erreur) + ')' : ''}${c.prochain_essai_iso ? ' prochain essai ' + esc(c.prochain_essai_iso) : ''}`).join(' · ') || 'non mesuré'}.</p>`).join('')}
  </div>` : ''
  const reel = oc.reel || null
  const supervision = oc.supervision || null
  const reelDispo = Boolean(reel && reel.disponible === true && reel.at)
  const tgReel = reel?.telegram || null
  const tsDash = ms => Number(ms) > 0 ? whenDash(Number(ms)) : DASH
  const sondeReel = reel?.sonde || null
  const readyzCorps = !reel?.readyz ? 'non interrogé' : `${reel.readyz.body_kind || (reel.readyz.raw ? 'corps' : 'inconnu')} (HTTP ${reel.readyz.http ?? '—'})`
  const configReel = reel?.channels?.config_path || reel?.config_cli || reel?.config_path || DASH
  const configAttendu = reel?.config_path || null
  const canauxConfigures = Array.isArray(reel?.channels?.configured) ? reel.channels.configured : []
  const erreursReel = Array.isArray(reel?.errors) ? reel.errors : []
  const reelHtml = `<article class="pieceCard" data-openclaw-reel="${reelDispo ? (reel.ok ? 'verifie' : 'non_pret') : 'non_verifie'}" data-openclaw-reel-sonde="${esc(sondeReel?.type || 'aucune')}">
    <b>Moteur OpenClaw réel · ${reelDispo ? (reel.ok ? 'vérifié en direct' : 'sonde en échec') : 'non vérifié'}</b>
    ${reelDispo ? `<small>Version <span data-openclaw-reel-version>${esc(reel.version ? dash(reel.version) : 'indisponible — ' + (reel.version_erreur || 'CLI --version muet'))}</span> · gateway ${esc(dash(reel.gateway_url))} · ${esc(countDash(reel.models?.ids?.length ?? 0))} modèle(s)</small>
      <small data-openclaw-reel-readyz>/readyz : ${esc(readyzCorps)}${reel.readyz?.ready === true ? ' · prêt' : reel.readyz?.ready === false ? ' · non prêt' : ''}${reel.readyz?.raw && reel.readyz.body_kind === 'vide' ? ' · corps vide' : ''} · sonde retenue : ${esc(sondeReel ? `${dash(sondeReel.type)} ${dash(sondeReel.endpoint)} HTTP ${sondeReel.http ?? '—'} (${sondeReel.ok ? 'OK' : 'échec'})` : 'aucune')}${sondeReel?.note ? ' — ' + esc(sondeReel.note) : ''}</small>
      <small data-openclaw-reel-config>Config gateway : ${esc(dash(reel.config_path))} · config lue par le CLI : ${esc(dash(configReel))}${configAttendu && configReel !== DASH && configReel !== configAttendu ? ' (écart !)' : ''} · canaux configurés : ${esc(canauxConfigures.join(', ') || 'aucun')}</small>
      <small data-openclaw-reel-telegram>Telegram par le gateway : ${tgReel ? `${esc(dash(tgReel.lifecycle))} · ${tgReel.connected ? 'connecté' : 'non connecté'} · ${esc(dash(tgReel.mode))} · jeton ${esc(dash(tgReel.tokenSource))} · allowlist ${esc((tgReel.allowFrom || []).join(', ') || 'vide')} · entrant ${esc(tsDash(tgReel.lastInboundAt))} · sortant ${esc(tsDash(tgReel.lastOutboundAt))}${tgReel.lastError ? ' · erreur ' + esc(tgReel.lastError) : ''}` : 'canal absent du gateway (jeton ou allowlist manquant)'}</small>
      <small>Diagnostic : ${esc(erreursReel.length ? erreursReel.join(' · ') : (reel.ok ? 'aucune erreur de sonde' : 'aucune erreur détaillée'))}</small>
      <small>Sonde réelle du ${esc(whenDash(reel.at))} · source ${esc(dash(reel.source))} · ${esc(countDash(reel.duree_ms))} ms</small>`
      : `<small>${esc(reel?.raison || 'Sonde du gateway OpenClaw absente : aucun état vérifié affiché.')}</small>`}
  </article>`
  const outilsControle = Array.isArray(oc.outils_controle) ? oc.outils_controle : []
  const journalGateway = Array.isArray(oc.journal_gateway) ? oc.journal_gateway : []
  const fmtOc = v => {
    if (v === null || v === undefined) return ''
    if (typeof v !== 'object') return String(v)
    if (Array.isArray(v)) return v.map(fmtOc).filter(Boolean).join(', ')
    return Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => k + ' : ' + fmtOc(x)).join(' · ')
  }
  const outilsControleHtml = `<article class="pieceCard" data-controle-outils>
    <b>Outils MCP Idle City exposés aux agents (${esc(countDash(outilsControle.length))})</b>
    ${outilsControle.map(o => `<small data-controle-outil="${esc(o.nom || o.name || '')}"><b>${esc(dash(o.nom || o.name))}</b> — ${esc(dash(o.description))}</small>`).join('') || `<small>${esc(DASH)}</small>`}
  </article>`
  const journalControleHtml = `<article class="pieceCard" data-controle-journal>
    <b>Journal des actions des agents · ${esc(countDash(journalGateway.length))} événement(s)</b>
    ${journalGateway.slice(0, 20).map(j => `<small data-controle-journal-entree="${esc(j.id)}">${j.ok ? '✓' : '✗'} ${esc(whenDash(j.at))} · agent ${esc(dash(j.agent || j.auteur))} · <b>${esc(dash(j.action))}</b>${j.parametres ? ' · paramètres ' + esc(fmtOc(j.parametres) || DASH) : ''}${j.resultat ? ' · résultat ' + esc(fmtOc(j.resultat) || DASH) : ''}${j.detail ? ' · ' + esc(j.detail) : ''}</small>`).join('') || `<small>${esc(DASH)}</small>`}
  </article>`
  const supervisionHtml = supervision ? `<article class="pieceCard" data-openclaw-supervision="${esc(supervision.statut || '—')}" data-openclaw-supervision-pret="${supervision.pret ? 'oui' : 'non'}">
    <b>Supervision gateway · ${supervision.pret ? 'prête' : (supervision.statut === 'relance_attente' ? 'arrêtée, relance automatique programmée' : 'non prête')}${supervision.cycle?.en_pause ? ' · cycles en pause' : ''}</b>
    <small>${esc(countDash(supervision.redemarrages))} redémarrage(s) automatique(s) · ${supervision.actif ? 'processus actif' : 'processus absent'}${supervision.arret_depuis ? ' · arrêt depuis ' + esc(whenDash(supervision.arret_depuis)) : ''}${supervision.dernier_arret ? ' · dernier arrêt ' + esc(whenDash(supervision.dernier_arret.at)) + ' (' + esc(dash(supervision.dernier_arret.motif)) + ')' : ''}${supervision.prochaine_relance_at ? ' · prochaine relance ' + esc(whenDash(supervision.prochaine_relance_at)) : ''}${supervision.derniere_pret_at ? ' · dernière gateway prête ' + esc(whenDash(supervision.derniere_pret_at)) : ''}.</small>
    ${supervision.cycle?.en_pause ? `<small data-openclaw-cycle-pause>Cycles en pause depuis ${esc(whenDash(supervision.cycle.depuis))} : ${esc(dash(supervision.cycle.motif || 'passerelle indisponible'))} — reprise automatique dès que la gateway revient, aucun échec daté en boucle.</small>` : `<small data-openclaw-cycle-pause>Cycles actifs${supervision.cycle?.derniere_pause_depuis ? ' · dernière pause depuis ' + esc(whenDash(supervision.cycle.derniere_pause_depuis)) + (supervision.cycle.reprise_at ? ', reprise ' + esc(whenDash(supervision.cycle.reprise_at)) : '') : ''}.</small>`}
  </article>` : ''
  const sessionHtml = s => `<article class="pieceCard" data-openclaw-session="${esc(s.id)}" data-openclaw-session-agent="${esc(s.agent || '')}" data-openclaw-session-modele="${esc(s.modele || '')}" data-openclaw-session-cout="${esc(s.cout ?? '')}">
    <b>Session ${esc(dash(s.id))} · ${esc(dash(s.agent_nom || s.agent))} · <span class="pieceTag">${esc(dash(s.statut))}</span></b>
    <small data-openclaw-session-conversation>Conversation : ${esc(dash(s.conversation || '—'))} · canal ${esc(dash(s.canal))} · modèle ${esc(dash(s.modele))} · coût ${esc(coutDash(s.cout))}</small>
    <small data-openclaw-session-dernier-message>Dernier message : ${esc(dash(s.dernier_message || s.resultat?.texte || s.question))}</small>
    <small>${esc(dash(s.question))}</small>
    <small>${esc(countDash(s.ms))} ms · ${esc(coutDash(s.cout))} · ${esc(countDash(s.etapes?.length || 0))} étape(s) · ${esc(whenDash(s.at))} · tentative ${esc(countDash(s.tentative))}${s.retry_de ? ' · retry_de ' + esc(s.retry_de) : ''}</small>
    ${(s.etapes || []).slice(0, 8).map(e => `<small data-openclaw-step="${esc(e.id)}">${e.ok ? '✓' : '✗'} ${esc(dash(e.outil))} · ${esc(countDash(e.ms))} ms · ${esc(coutDash(e.cout))} · exécution n°${esc(dash(e.execution_id))} · ${esc(String(e.sortie || '').slice(0, 120))}</small>`).join('') || '<small>Étapes : ' + DASH + '</small>'}
  </article>`
  return `<section class="pieceSection" id="ecranOpenClaw">
    <h3>OpenClaw · canaux et moteur</h3>
    ${supervisionHtml}
    ${reelHtml}
    ${outilsControleHtml}
    ${journalControleHtml}
    <p class="muted">Canaux ${esc(countDash(c.canaux))} · branchés ${esc(countDash(c.canaux_branches))} · vérifiés en direct ${esc(countDash(c.canaux_verifies ?? 0))} · sessions ${esc(countDash(c.sessions))} · étapes ${esc(countDash(c.etapes))} · file ${esc(countDash(c.file))} (échecs ${esc(countDash(c.file_echecs))}) · souvenirs ${esc(countDash(c.memoire))} · délégations ${esc(countDash(c.delegations))} · présence ${esc(countDash(c.presence))}.</p>
    <h4>Canaux cœur (état réel)</h4>
    <div class="pieceList">${coeur.map(ch => `<article class="pieceJournal" data-openclaw-canal="${esc(ch.code)}" data-openclaw-canal-verifie="${ch.verifie ? '1' : '0'}">
      <b>${esc(dash(ch.label))} · <span class="pieceTag">${esc(dash(ch.etat))}</span>${ch.verifie ? ' · vérifié en direct' : (ch.code === 'telegram' ? ' · non sondé' : '')}</b>
      <small>${esc(dash(ch.detail))}</small>
      ${ch.code === 'telegram' && ch.preuve ? `<small data-openclaw-telegram-preuve>Preuve : source ${esc(dash(ch.preuve.source))} · cycle ${esc(dash(ch.preuve.lifecycle))} · connecté ${ch.preuve.connected ? 'oui' : 'non'} · mode ${esc(dash(ch.preuve.mode))} · jeton ${esc(dash(ch.preuve.tokenSource))} · entrant ${esc(tsDash(ch.preuve.lastInboundAt))} · sortant ${esc(tsDash(ch.preuve.lastOutboundAt))} · sondé ${esc(whenDash(ch.preuve.at))}</small>` : ''}
      ${ch.code === 'telegram' ? `<small>Envoi test : ${esc(testLabel(ch.dernier_test))}${ch.dernier_at ? ' · ' + esc(whenDash(ch.dernier_at)) : ''}</small>` : ''}
      ${ch.dernier_message != null ? `<small>Dernier message n°${esc(ch.dernier_message)}${ch.dernier_at ? ' · ' + esc(whenDash(ch.dernier_at)) : ''}</small>` : ''}
    </article>`).join('') || '<p class="muted">Aucun canal cœur enregistré.</p>'}</div>
    <h4>Canaux par plugins OpenClaw · état sondé en direct</h4>
    <p class="muted">Chaque canal est déclaré dans le profil OpenClaw. Un canal n'est marqué branché que si le gateway sondé le renvoie connecté et prêt ; sinon il reste déclaré non branché et non vérifié.</p>
    <div class="pieceList">${pluginCanaux.map(ch => `<article class="pieceJournal" data-openclaw-plugin-canal="${esc(ch.code)}" data-openclaw-plugin-verifie="${ch.verifie ? '1' : '0'}" data-openclaw-plugin-etat="${esc(ch.etat)}">
      <b>${esc(dash(ch.label))} · <span class="pieceTag">${esc(dash(ch.etat))}</span>${ch.verifie ? ' · vérifié en direct' : ' · non vérifié en direct'}</b>
      <small>${esc(dash(ch.detail))}</small>
      <small>Variables d'environnement : ${esc((ch.env_requis || []).join(', ') || DASH)} · aucun secret affiché.</small>
      ${ch.preuve ? `<small data-openclaw-plugin-preuve="${esc(ch.code)}">Preuve : source ${esc(dash(ch.preuve.source))} · cycle ${esc(dash(ch.preuve.lifecycle))} · connecté ${ch.preuve.connected ? 'oui' : 'non'} · actif ${ch.preuve.enabled ? 'oui' : 'non'} · configuré ${ch.preuve.configured ? 'oui' : 'non'} · mode ${esc(dash(ch.preuve.mode))} · entrant ${esc(tsDash(ch.preuve.lastInboundAt))} · sortant ${esc(tsDash(ch.preuve.lastOutboundAt))}${ch.preuve.erreur ? ' · erreur ' + esc(ch.preuve.erreur) : ''} · sondé ${esc(whenDash(ch.preuve.at))}</small>` : ''}
    </article>`).join('') || '<p class="muted">Aucun canal plugin déclaré.</p>'}</div>
    <p class="muted">Autres canaux déclarés : ${esc(countDash(plugins.filter(x => !x.plugin).length))} · ${esc(plugins.filter(x => !x.plugin).map(x => `${x.label} ${x.etat}`).join(' · ') || DASH)}</p>
    ${blocages.map(b => `<p class="muted" data-openclaw-blocage="${esc(b.code)}">Blocage daté ${esc(whenDash(b.at))} · ${esc(dash(b.code))} : ${esc(dash(b.motif))}</p>`).join('')}
    <div class="row"><button type="button" class="btn small" data-openclaw-telegram>Tester l’envoi Telegram</button></div>

    <h4>Bassins de modèles · direction payant et micro gratuit</h4>
    ${etatInfHtml}
    ${bassinDir ? `<p class="muted" data-openclaw-bassin="direction">Bassin ${esc(bassinDir.label || 'direction')} : ${bassinDir.disponible ? 'disponible' : 'indisponible — ' + esc(bassinDir.cle_env || 'DEEPSEEK_API_KEY') + ' absente'} · ${esc(dash(bassinDir.fournisseur))}${bassinDir.modele ? ' · ' + esc(bassinDir.modele) : ''}${bassinDir.modele_servi ? ' (' + esc(bassinDir.modele_servi) + ')' : ''} · ${esc(countDash(bassinDir.appels))} appel(s) · coût payant ${esc(coutUsdDash(bassinDir.cout_usd))} · ${esc(countDash(bassinDir.tokens_entree))} tokens entrée dont ${esc(countDash(bassinDir.tokens_cache))} cache · ${esc(countDash(bassinDir.tokens_sortie))} sortie${bassinDir.prix_usd_par_million_tokens ? ' · prix ' + esc(dash(bassinDir.prix_usd_par_million_tokens.entree)) + ' $/M entrée, ' + esc(dash(bassinDir.prix_usd_par_million_tokens.sortie)) + ' $/M sortie, ' + esc(dash(bassinDir.prix_usd_par_million_tokens.cache_hit)) + ' $/M cache' : ''}${bassinDir.en_repos ? ` · en repos — prochain essai à ${esc(bassinDir.prochain_essai_iso || '—')}` : ''}${bassinDir.http != null ? ` · dernier code HTTP ${esc(bassinDir.http)}` : ''}${(bassinDir.codes || []).length ? ' · codes réels : ' + (bassinDir.codes || []).map(c => `${esc(c.compte || 'principal')} ${esc(c.http != null ? 'HTTP ' + c.http : (c.erreur || 'non mesuré'))}`).join(', ') : ''}.</p>` : `<p class="muted" data-openclaw-bassin="direction">Bassin direction : ${DASH}.</p>`}
    ${bassinMicro ? `<p class="muted" data-openclaw-bassin="micro">Bassin ${esc(bassinMicro.label || 'micro')} : rotation gratuite ${esc((bassinMicro.rotation || []).join(' → ') || DASH)} · cooldown ${esc(countDash(bassinMicro.cooldown_seconds))} s · ${esc(countDash(bassinMicro.appels_gratuits))} appel(s) gratuit(s) · ${esc(countDash(bassinMicro.echecs))} échec(s) · ${esc(countDash(bassinMicro.attentes))} attente(s) sans repli payant${bassinMicro.en_repos?.length ? ' · en repos : ' + esc(bassinMicro.en_repos.join(', ')) : ''}${bassinMicro.prochain_essai_iso ? ' · prochain essai à ' + esc(bassinMicro.prochain_essai_iso) : ''}${(bassinMicro.codes || []).length ? ' · codes réels : ' + (bassinMicro.codes || []).map(c => `${esc(c.fournisseur || c.nom || '')}${c.compte && c.compte !== 'principal' ? ' (' + esc(c.compte) + ')' : ''} ${esc(c.http != null ? 'HTTP ' + c.http : (c.erreur || 'non mesuré'))}`).join(', ') : ''}.</p>` : `<p class="muted" data-openclaw-bassin="micro">Bassin micro-workers : ${DASH}.</p>`}

    <h4>Compétences, workflows et hooks</h4>
    <p class="muted">Compétences du catalogue invocables comme outil réel : ${competencesOc.map(c => `<span data-openclaw-competence="${esc(c.code)}">${esc(c.code)}</span>`).join(', ') || DASH}. Workflows réels : ${workflowsOc.map(w => `${esc(w.code)} (${esc((w.etapes || []).length)} étape(s))`).join(' · ') || DASH}.</p>
    <div class="pieceList">${workflowsOc.map(w => `<article class="pieceJournal" data-openclaw-workflow="${esc(w.code)}"><b>Workflow ${esc(w.code)} · ${esc(dash(w.label))}</b><small>${esc((w.etapes || []).map(e => e.outil).join(' → ') || DASH)} · ${esc(dash(w.description))}</small></article>`).join('')}</div>
    <div class="pieceList">${hooksOc.map(h => { const runs = hooksRuns.filter(r => r.hook_id === h.id); return `<article class="pieceJournal" data-openclaw-hook="${esc(h.id)}"><b>Hook n°${esc(h.id)} · ${esc(dash(h.evenement))} → ${esc(dash(h.action))} · ${h.actif ? 'actif' : 'en pause'}</b><small>${esc(countDash(runs.length))} passage(s) tracé(s)${runs[0] ? ' · dernier ' + (runs[0].ok ? 'ok' : 'échec') + ' · ' + esc(dash(runs[0].detail)) : ''}</small></article>` }).join('') || '<p class="muted">Aucun hook. Un hook par défaut apres_outil → journal est créé automatiquement.</p>'}</div>

    <h4>Hors app · API OpenAI-compatible et webhook</h4>
    <p class="muted">API : ${api.configuree ? 'clé au coffre' : 'aucune clé'} · ${esc(countDash(api.actives))} clé(s) active(s) · POST /v1/chat/completions (model = agent, ex. idle-city/taizi, user = fil) · GET /v1/models. Webhook : ${webhook.jeton_configure ? 'jeton configuré' : 'jeton absent'} · POST /hooks/agent et /hooks/wake (Authorization: Bearer ou x-openclaw-token).</p>
    <div class="row"><button type="button" class="btn small" data-openclaw-apikey>Créer une clé API au coffre</button><button type="button" class="btn small ghost" data-openclaw-webhook-token>Créer un jeton webhook</button></div>
    ${piecesState.cleAffichee ? `<p class="okline" data-openclaw-cle="${esc(piecesState.cleAffichee.type)}">${esc(piecesState.cleAffichee.label)} : <code>${esc(piecesState.cleAffichee.cle)}</code> — copiez-la maintenant, elle n’est plus jamais montrée.</p>` : ''}
    <div class="pieceList" id="openclawApiKeys">${(api.cles || []).map(k => `<article class="pieceJournal" data-openclaw-api-key="${esc(k.id)}"><b>Clé n°${esc(k.id)} · ${esc(dash(k.label))} · <span class="pieceTag">${esc(dash(k.statut))}</span></b><small>préfixe ${esc(dash(k.prefix))} · ${esc(countDash(k.nb_appels))} appel(s)${k.dernier_at ? ' · dernier ' + esc(whenDash(k.dernier_at)) + ' par ' + esc(dash(k.dernier_agent)) : ''} · créée ${esc(whenDash(k.at))}</small></article>`).join('') || '<p class="muted">Aucune clé API au coffre.</p>'}</div>

    <h4>WebChat · conversation réelle</h4>
    <form class="pieceForm" id="openclawWebchatForm">
      <label>Agent<select class="pieceInput" name="agent">${options || '<option value="">—</option>'}</select></label>
      <label>Fil isolé (facultatif)<input class="pieceInput" name="thread" type="text" maxlength="60" placeholder="ex. chat-a ou chat-b : deux fils, deux sessions"></label>
      <label>Message<input class="pieceInput" name="text" type="text" maxlength="1500" placeholder="Question réelle à l’agent" value="Quel est l’état réel de la ville ?" required></label>
      <button type="button" class="btn small" data-openclaw-webchat>Envoyer le message WebChat</button>
    </form>
    <div class="pieceList" id="openclawWebchatThread">${webchatMessages.slice(-6).map(m => `<article class="pieceJournal" data-webchat-message="${esc(m.id)}"><b>${m.role === 'user' ? 'Vous' : esc(m.agent_nom || m.sender || 'Agent')} · message n°${esc(m.id)}</b><small>${esc(whenDash(m.at))}${m.model ? ' · ' + esc(m.model) : ''}</small><small>${esc(String(m.body || '').slice(0, 500))}</small></article>`).join('') || '<p class="muted">Aucun échange WebChat pour le moment.</p>'}</div>

    <h4>A2A · agent → agent → réponse</h4>
    <form class="pieceForm" id="openclawA2AForm">
      <label>Agent appelant<select class="pieceInput" name="de">${agents.map(a => `<option value="${esc(a.id)}"${a.id === defAgent ? ' selected' : ''}>${esc(a.name || a.id)}</option>`).join('') || '<option value="">—</option>'}</select></label>
      <label>Agent appelé<select class="pieceInput" name="vers">${agents.map(a => `<option value="${esc(a.id)}"${a.id === defVers ? ' selected' : ''}>${esc(a.name || a.id)}</option>`).join('') || '<option value="">—</option>'}</select></label>
      <label>Question A2A<input class="pieceInput" name="question" type="text" maxlength="1000" placeholder="Demande à l’agent appelé" value="Transmets ton état réel le plus récent." required></label>
      <button type="button" class="btn small" data-openclaw-a2a>Appeler l’agent par A2A</button>
    </form>
    <div class="pieceList" id="openclawA2AList">${a2a.slice(-4).map(x => `<article class="pieceJournal" data-a2a-message="${esc(x.id)}"><b>${esc(dash(x.de_nom || x.de))} → ${esc(dash(x.vers_nom || x.vers))} · message n°${esc(x.id)}${x.reponse ? ' · réponse à n°' + esc(x.reponse) : ''}</b><small>${esc(whenDash(x.at))} · ${esc(dash(x.sujet))}</small><small>${esc(String(x.contenu || '').slice(0, 260))}</small></article>`).join('') || '<p class="muted">Aucun échange A2A pour le moment.</p>'}</div>

    <h4>Moteur d’agent · outils enchaînés</h4>
    <form class="pieceForm" id="openclawEngineForm">
      <label>Agent<select class="pieceInput" name="agent">${options || '<option value="">—</option>'}</select></label>
      <label>Question exécutée<input class="pieceInput" name="question" type="text" maxlength="1000" placeholder="Chaîne d’outils réels à exécuter" value="Enchaînement réel des outils de la ville." required></label>
      <label>Outils (vide = outils par défaut)<input class="pieceInput" name="outils" type="text" placeholder="observations, documents, connecteurs, istat"></label>
      <button type="button" class="btn small" data-openclaw-executer>Exécuter la chaîne d’outils</button>
    </form>
    <h4>Sessions isolées par agent · dernier message, modèle et coût</h4>
    <p class="muted">Une ligne par session réelle (agent, conversation, dernier message, modèle appelé, coût mesuré). Deux conversations du même agent ont deux sessions distinctes.</p>
    <div class="pieceList" id="openclawSessionsList">${sessions.slice(0, 16).map(sessionHtml).join('') || '<p class="muted">Aucune session du moteur pour le moment.</p>'}</div>

    <h4>Sous-agents · journal réel des délégations</h4>
    <p class="muted">Chaque délégation réelle : parent, sous-agent (contexte séparé), tâche, résultat rendu, coût mesuré et dates.</p>
    <div class="pieceList" id="openclawDelegationsList">${delegations.slice(0, 16).map(x => `<article class="pieceJournal" data-openclaw-delegation="${esc(x.id)}">
      <b>Délégation n°${esc(x.id)} · ${esc(dash(x.parent_nom || x.parent))} → ${esc(dash(x.enfant_nom || x.enfant))} · <span class="pieceTag">${esc(dash(x.statut))}</span></b>
      <small>Parent ${esc(dash(x.parent))} (session ${esc(dash(x.session_parent))}) → enfant ${esc(dash(x.enfant))} (session ${esc(dash(x.session_enfant))}) · tâche ${esc(dash(x.tache))} · coût ${esc(coutDash(x.cout))} · ${esc(countDash(x.ms))} ms · ${esc(whenDash(x.at))}</small>
      <small>Mission : ${esc(dash(x.mission))}</small>
      <small>Résultat rendu au parent : ${esc(dash(x.resultat))}</small>
    </article>`).join('') || '<p class="muted">Aucune délégation réelle enregistrée.</p>'}</div>

    <h4>Compaction et élagage · preuve en base</h4>
    <p class="muted" data-openclaw-compactions>${esc(countDash((oc.compactions || []).length))} compaction(s) enregistrée(s) · ${esc(countDash((oc.etapes || []).filter(e => e.compacte).length))} étape(s) marquée(s) compactée(s).</p>
    <div class="pieceList">${(oc.compactions || []).slice(0, 4).map(x => `<article class="pieceJournal" data-openclaw-compaction="${esc(x.id)}"><b>Compaction n°${esc(x.id)} · ${esc(dash(x.agent))} · session ${esc(dash(x.session))}</b><small>${esc(countDash(x.nb_etapes))} étape(s) · ${esc(whenDash(x.at))} · provenance ${esc(dash(x.provenance))}</small><small>${esc(String(x.resume || '').slice(0, 220))}</small></article>`).join('') || '<p class="muted">Aucune compaction enregistrée pour le moment.</p>'}</div>

    <h4>Routines, cron et heartbeat · preuve en base</h4>
    <div class="pieceList">${(oc.routines || []).slice(0, 5).map(r => `<article class="pieceJournal" data-openclaw-routine="${esc(r.id)}"><b>Routine n°${esc(r.id)} · ${esc(dash(r.titre || r.label || r.genre))} · ${esc(dash(r.genre))}</b><small>${esc(r.statut === 'pause' ? 'en pause' : 'active')} · ${esc(dash(r.every_minutes))} min · prochaine ${esc(whenDash(r.prochain_at))} · ${esc(dash(r.dernier_statut || DASH))}</small></article>`).join('') || '<p class="muted">Aucune routine enregistrée pour le moment.</p>'}</div>

    <h4>File d’attente et réessai</h4>
    <form class="pieceForm" id="openclawFileForm">
      <label>Agent<select class="pieceInput" name="agent">${options || '<option value="">—</option>'}</select></label>
      <label>Question en file<input class="pieceInput" name="question" type="text" maxlength="1000" placeholder="Exécution à mettre en file" value="Exécution en file avec outils réels." required></label>
      <label>Outils<input class="pieceInput" name="outils" type="text" placeholder="observations, documents"></label>
      <div class="row"><button type="button" class="btn small" data-openclaw-file>Mettre en file et exécuter</button><button type="button" class="btn small ghost" data-openclaw-file-essai>Tester échec puis réessai</button></div>
    </form>
    <div class="pieceList" id="openclawFileList">${file.slice(0, 5).map(x => `<article class="pieceJournal" data-openclaw-file="${esc(x.id)}"><b>File n°${esc(x.id)} · ${esc(dash(x.agent))} · <span class="pieceTag">${esc(dash(x.statut))}</span> · tentative ${esc(countDash(x.tentative))}</b><small>${esc(dash(x.question))} · outils ${esc((x.outils || []).join(', ') || DASH)} · ${esc(whenDash(x.at))}</small><small>Première trace : exécution n°${esc(dash(x.premiere_execution_id))}${x.premiere_erreur ? ' · ' + esc(x.premiere_erreur) : ''} · dernière exécution n°${esc(dash(x.execution_id))}${x.erreur ? ' · erreur : ' + esc(x.erreur) : ''}</small>${x.statut === 'echec' ? `<div class="row"><button type="button" class="btn small" data-openclaw-reprendre="${esc(x.id)}">Reprendre avec les outils par défaut</button></div>` : ''}</article>`).join('') || '<p class="muted">Aucun élément dans la file.</p>'}</div>

    <h4>Mémoire active · provenance et suppression</h4>
    <p class="muted">Souvenirs réels écrits par le moteur (session, tâche, livraison), relus par le sens ; suppression définitive possible.</p>
    <div class="pieceList" id="openclawMemoireList">${memoire.slice(0, 16).map(m => `<article class="pieceJournal" data-openclaw-memoire="${esc(m.id)}" data-openclaw-memoire-session="${esc(m.session || '')}" data-openclaw-memoire-tache="${esc(m.tache || '')}" data-openclaw-memoire-livraison="${esc(m.livraison || '')}">
      <b>Souvenir n°${esc(m.id)} · ${esc(dash(m.agent))} · session ${esc(dash(m.session))}</b>
      <small>${esc(whenDash(m.at))} · provenance ${esc(dash(m.provenance))}</small>
      <small data-openclaw-memoire-provenance>Session ${esc(dash(m.session))} · tâche ${esc(dash(m.tache))} · livraison ${esc(dash(m.livraison))}</small>
      <small>${esc(String(m.contenu || '').slice(0, 400))}</small>
      <div class="row"><button type="button" class="btn small ghost" data-openclaw-memoire-supprimer="${esc(m.id)}">Supprimer ce souvenir</button></div>
    </article>`).join('') || '<p class="muted">Aucun souvenir actif enregistré.</p>'}</div>

    <h4>Présence des agents</h4>
    <div class="pieceList">${presence.slice(0, 6).map(p => `<article class="pieceJournal" data-openclaw-presence="${esc(p.agent)}"><b>${esc(dash(p.agent_nom || p.agent))} · ${esc(dash(p.statut))}</b><small>session ${esc(dash(p.session))} · ${esc(whenDash(p.at))}</small></article>`).join('') || '<p class="muted">Aucune présence enregistrée.</p>'}</div>
  </section>`
}

function convoyagesHtml(d) {
  const lignes = Array.isArray(d.convoyages) ? d.convoyages : []
  const reussis = lignes.filter(c => c.essai?.ok === true).length
  return `<section class="pieceSection" id="ecranConvoyages">
    <h3>Lignes de convoyage · aperçu et essai réel</h3>
    <p class="muted">Lignes ${esc(countDash(lignes.length))} · essais réels réussis ${esc(countDash(reussis))}.</p>
    <div class="pieceList">${lignes.map(c => {
      const essai = c.essai && typeof c.essai === 'object' ? c.essai : {}
      const mesure = essai.essai && typeof essai.essai === 'object' ? essai.essai : {}
      const ok = essai.ok === true
      const etapes = Array.isArray(c.etapes) ? c.etapes : []
      return `<article class="pieceCard" data-convoyage="${esc(c.id)}" data-essai="${ok ? 'reussi' : 'echoue'}">
        <b>Ligne n°${esc(c.id)} · ${esc(dash(c.label || c.code))} · <span class="pieceTag">${ok ? 'essai réussi' : 'essai échoué'}</span></b>
        <small>Étapes : ${esc(etapes.map(e => dash(e.outil || e)).join(' → ') || DASH)} · ${esc(c.code || DASH)}</small>
        <small>Essai réel : ${esc(countDash(mesure.taches))} tâche(s) du cahier lue(s) · ${esc(countDash(mesure.agents))} agent(s) au budget réel · budget ${mesure.budget_ok === true ? 'vérifié' : 'non vérifié'} · ${esc(whenDash(c.at))}</small>
      </article>`
    }).join('') || '<p class="muted">Aucune ligne de convoyage essayée pour le moment.</p>'}</div>
  </section>`
}

function preferencesAgentsHtml(d) {
  const lignes = Array.isArray(d.preferencesAgents) ? d.preferencesAgents : []
  const noms = new Map((Array.isArray(d.agents) ? d.agents : []).map(a => [a.id, a.name || a.id]))
  return `<section class="pieceSection" id="ecranPreferencesAgent">
    <h3>Préférences d’agent · consignes, âme et fuseau</h3>
    <p class="muted">Préférences enregistrées ${esc(countDash(lignes.length))} · chaque ligne vient de l’espace de travail réel de l’agent.</p>
    <div class="pieceList">${lignes.slice(0, 16).map(x => `<article class="pieceCard" data-preference-agent="${esc(x.agent)}">
      <b>${esc(dash(noms.get(x.agent) || x.agent))} · fuseau ${esc(dash(x.fuseau))}</b>
      <small>Consignes : ${esc(dash(x.consignes))}</small>
      <small>Âme : ${esc(dash(x.ame))}</small>
      <small>Heure locale calculée : ${esc(dash(x.heure_locale))} · enregistré ${esc(whenDash(x.at))}</small>
    </article>`).join('') || '<p class="muted">Aucune préférence d’agent enregistrée.</p>'}</div>
  </section>`
}

function githubHtml(d) {
  const g = d.github || null
  if (!g) return '<section class="pieceSection" id="ecranGithub"><h3>GitHub · missions réelles des agents</h3><p class="muted">État GitHub indisponible pour le moment.</p></section>'
  const depot = g.depot || {}
  const missions = Array.isArray(g.missions) ? g.missions : []
  const reussies = missions.filter(x => x.etat === 'reussie' && x.pr_url).length
  const outilsOk = depot.outils_ok !== false && depot.outils?.git !== false && depot.outils?.ssh !== false
  const pret = depot.pret === true || (depot.cle_presente === true && outilsOk)
  const etatCle = pret ? 'prête (' + esc(dash(depot.cle_source)) + ')' : (!outilsOk ? 'bloquée : ' + esc((depot.outils_manquants || []).join(', ') || 'outils git/ssh') + ' manquant(s)' : 'absente')
  const blocage = depot.erreur || depot.outils_erreur || (depot.cle_presente ? null : depot.cle_erreur)
  return `<section class="pieceSection" id="ecranGithub" data-git-outils="${outilsOk ? 'ok' : 'bloque'}">
    <h3>GitHub · missions réelles des agents</h3>
    <p class="muted">Dépôt ${esc(dash(depot.repo))} · branche protégée ${esc(dash(depot.branche_protegee))} (jamais de push direct) · outils git ${depot.outils?.git === false ? 'absent' : 'ok'} · ssh ${depot.outils?.ssh === false ? 'absent' : 'ok'} · clé ${etatCle} · missions vérifiées par l’API ${esc(countDash(reussies))} / ${esc(countDash(g.total))}.</p>
    ${blocage ? `<p class="muted" data-git-blocage>${esc(dash(blocage))}</p>` : ''}
    <div class="pieceList">${missions.map(m => {
      const etat = String(m.etat || '—')
      const lienCommit = m.commit_url && m.commit_hash ? `<a href="${esc(m.commit_url)}" target="_blank" rel="noopener noreferrer">Voir le commit</a>` : ''
      const lienPR = m.pr_url ? `<a href="${esc(m.pr_url)}" target="_blank" rel="noopener noreferrer" data-git-pr>PR n°${esc(m.pr_numero ?? '—')} · état GitHub ${esc(dash(m.pr_etat))}</a>` : `PR non confirmée${m.pr_etat ? ' · état GitHub ' + esc(m.pr_etat) : ''}`
      return `<article class="pieceCard" data-git-mission="${esc(m.id)}" data-git-etat="${esc(etat)}">
        <b>Mission n°${esc(m.id)} · ${esc(dash(m.titre))} · <span class="pieceTag">${esc(etat)}</span></b>
        <small>Agent ${esc(dash(m.agent_nom || m.agent))} · dépôt ${esc(dash(m.repo))} · branche <code data-git-branche>${esc(dash(m.branche))}</code></small>
        <small>Commit <code data-git-commit>${esc(dash(m.commit_hash))}</code> ${lienCommit}</small>
        <small>${lienPR}${m.pr_source ? ' · source ' + esc(m.pr_source) : ''}</small>
        ${m.erreur ? `<small>Erreur : ${esc(m.erreur)}</small>` : ''}
      </article>`
    }).join('') || '<p class="muted">Aucune mission GitHub publiée pour le moment.</p>'}</div>
  </section>`
}

function starnetSectionsHtml(d) {
  return budgetHtml(d.budget) + recrutementsHtml(d) + outilsProvenanceHtml(d) + connexionsHtml(d) + approbationsHtml(d) + briefsHtml(d) + coffreHtml(d) + profilsHtml(d) + convoyagesHtml(d) + preferencesAgentsHtml(d) + githubHtml(d) + openclawHtml(d) + starReseauHtml(d)
}

// Vue compacte de l'onglet Production : pièces, postes et OUTBOX réels, sans menu séparé.
export function piecesOverviewHtml(d, outbox) {
  if (!d) return '<p class="ecranEmpty">Lecture des pièces et des droits réels…</p>'
  const c = d.counts || {}
  const pieces = Array.isArray(d.pieces) ? d.pieces : []
  const o = outbox || { items: [] }
  const items = Array.isArray(o.items) ? o.items : []
  const refus = Array.isArray(d.refus) ? d.refus : []
  return `<section class="ecranCards">
    <button type="button" class="card" data-ecran-goto="#ecranPiecesList"><small>Pièces</small><b>${esc(countDash(c.pieces))}</b></button>
    <button type="button" class="card" data-ecran-goto="#ecranPiecesList"><small>Postes</small><b>${esc(countDash(c.postes))}</b></button>
    <button type="button" class="card" data-ecran-goto="#ecranPiecesList"><small>Objets actifs</small><b>${esc(countDash(c.objetsActifs))}</b></button>
    <button type="button" class="card" data-ecran-goto="#ecranOutboxList"><small>Fichiers OUTBOX</small><b>${esc(countDash(o.total))}</b></button>
  </section>
  <h3 id="ecranPiecesList">Pièces et postes</h3>
  <div class="ecranList">${pieces.map(p => `<button type="button" class="ecranRow" data-open-pieces="${esc(p.id)}">
    <span class="ecranTxt"><b>${esc(dash(p.label))}</b><small>${esc(pieceBureauLabels(p))} · ${esc(countDash((p.postes || []).length))} poste(s) · ${esc(countDash((p.objets || []).length))} objet(s)</small><small>${esc((p.postes || []).map(x => x.agent_nom || x.agent).join(', ') || 'aucun poste occupé')}</small></span>
    <span class="ecranArrow" aria-hidden="true">›</span></button>`).join('') || '<p class="ecranEmpty">Aucune pièce réelle enregistrée.</p>'}</div>
  <h3 id="ecranOutboxList">OUTBOX des bureaux</h3>
  <div class="ecranList">${items.slice(0, 16).map(x => `<button type="button" class="ecranRow" data-outbox-open="${esc(x.id)}">
    <span class="ecranTxt"><b>${esc(dash(x.nom))}</b><small>${esc(bytesDash(x.taille))} · ${esc(dash(x.bureau_label || x.bureau))} · ${esc(whenDash(x.at))}</small></span>
    <span class="ecranArrow" aria-hidden="true">›</span></button>`).join('') || '<p class="ecranEmpty">Aucun fichier OUTBOX pour le moment.</p>'}</div>
  ${refus.length ? `<p class="ecranMeta">Refus de droits journalisés : ${esc(countDash(c.refus))}</p>` : ''}
  ${starnetSectionsHtml(d)}`
}

export function openPieces(pieceId = '') {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-open', { detail: { tab: 'production', piece: String(pieceId || '') } }))
}

async function postDroits(path, body) {
  if (piecesState.busy) return null
  piecesState.busy = true
  try {
    const r = await fetch('/api/ville' + path, { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || j.ok === false) throw Error(j.error || ('HTTP ' + r.status))
    await refreshDroits()
    return j
  } catch (e) {
    piecesState.error = String(e?.message || e)
    return null
  } finally { piecesState.busy = false }
}

export async function openOutboxFile(id) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-fiche', { detail: { kind: 'outbox', id: String(id) } }))
}

// Aperçu lisible d'un fichier OUTBOX réel dans l'écran unique (jamais de JSON brut).
export function outboxFileHtml(file, item, error = '') {
  if (error) return `<p class="errline">Fichier OUTBOX indisponible : ${esc(error)}</p>`
  if (!file) return '<p class="ecranEmpty">Ouverture du fichier OUTBOX…</p>'
  const x = item || {}
  const limit = 14000
  const content = String(file.content || '')
  const shown = content.length > limit ? content.slice(0, limit) + '\n… (aperçu tronqué ; télécharger pour le fichier complet)' : content
  return `<article class="pieceCard"><small>Fichier OUTBOX réel${x.bureau_label ? ' · ' + esc(x.bureau_label) : ''}</small><b>${esc(dash(x.nom || file.name || 'Fichier OUTBOX'))}</b><span>${esc(bytesDash(x.taille ?? content.length))} · ${esc(dash(x.type || file.contentType))}</span><small>${esc(whenDash(x.at))}${x.agent_nom ? ' · ' + esc(x.agent_nom) : ''}${x.tache != null ? ' · tâche n°' + esc(x.tache) : ''}</small><small class="mono">SHA-256 ${esc(dash(file.sha || x.empreinte))}</small>
    <div class="pieceFileActions"><a class="btn small ghost" href="${esc(x.download_url || ('/api/ville/outbox/fichier?id=' + encodeURIComponent(file.id) + '&download=1'))}" download>Télécharger le fichier</a></div></article>
    <pre class="pieceFileContent">${esc(shown)}</pre>`
}

export function piecesSummaryHtml() {
  const d = piecesState.data
  const o = piecesState.outbox
  const c = d?.counts || {}
  return `<button type="button" class="hudLink" data-open-pieces="">
    <b>Pièces, postes et OUTBOX</b>
    <small>${d ? esc(countDash(c.pieces)) + ' pièce(s) · ' + esc(countDash(c.postes)) + ' poste(s) · ' + esc(countDash(o?.total)) + ' fichier(s) OUTBOX' : (piecesState.error ? 'Lecture indisponible' : 'Lecture des pièces réelles…')}</small>
  </button>`
}

export function officeDroitsHtml(bureaux) {
  const ids = (bureaux || []).map(b => b.id)
  const d = piecesState.data
  const o = piecesState.outbox
  if (!d) return ''
  const pieces = (d.pieces || []).filter(p => (p.bureaux || []).some(b => ids.includes(b.id)))
  const out = outboxRowsForBureaux(ids)
  const sansPoste = (d.sansPoste || []).filter(a => ids.includes(a.office))
  const refus = (d.refus || []).filter(r => pieces.some(p => p.id === r.piece)).slice(0, 4)
  if (!pieces.length && !out.length && !sansPoste.length) return ''
  const budgets = Array.isArray(d.budget?.bureaux) ? d.budget.bureaux.filter(b => ids.includes(b.bureau)) : []
  const budgetAgents = Array.isArray(d.budget?.agents) ? d.budget.agents.filter(a => ids.includes(a.office)) : []
  return `<section class="officeDroits">
    ${budgets.length ? `<article class="pieceOfficeCard"><b>Budget réel du bureau</b>${budgets.map(b => `<small>${esc(dash(b.label))} · dépense ${esc(coutDash(b.depense))} / ${esc(coutDash(b.budget))} · reste ${esc(coutDash(b.restant))}${b.agentsDepasses ? ' · ' + esc(countDash(b.agentsDepasses)) + ' agent(s) au-dessus du plafond (information)' : ''}</small>`).join('')}${budgetAgents.map(a => `<small>${esc(dash(a.name))} : ${esc(coutDash(a.depense))} / ${esc(coutDash(a.plafond))}${a.depasse ? ' · dépassement (information)' : ''}</small>`).join('')}</article>` : ''}
    <h3>Baie d’approbation</h3>
    <article class="pieceOfficeCard"><b>Actions sensibles</b><small>En attente ${esc(countDash(d.approbations?.counts?.en_attente))} · exécutées ${esc(countDash(d.approbations?.counts?.executee))} · refusées ${esc(countDash(d.approbations?.counts?.refusee))} · seuil ${esc(coutDash(d.approbations?.seuil))}</small><small>Connexions des outils : ${(d.connexions?.outils || []).map(o => `${o.label || o.outil} ${ETAT_CONNEXION[o.etat] || o.etat}`).join(' · ') || DASH}</small></article>
    <h3>Droits de la pièce</h3>
    ${pieces.length ? pieces.map(p => `<article class="pieceOfficeCard">
      <div class="pieceOfficeHead"><b>${esc(dash(p.label))}</b><button type="button" class="btn small ghost" data-open-pieces="${esc(p.id)}">Ouvrir la pièce</button></div>
      ${droitsOfPiece(p)}
      <small>Objets qui portent ces droits : ${esc((p.objets || []).map(o => `${o.label || o.type} (${o.outil || DASH})`).join(' · ') || DASH)}</small>
      <small>Postes occupés : ${esc((p.postes || []).map(x => `${x.agent_nom || x.agent} — ${x.poste || DASH}`).join(' · ') || DASH)}</small>
    </article>`).join('') : '<p class="muted">Aucune pièce rattachée à ce bureau.</p>'}
    ${sansPoste.length ? `<p class="errline">Sans poste, ne peuvent pas exécuter : ${esc(sansPoste.map(a => a.name).join(', '))}</p>` : ''}
    <h3>OUTBOX du bureau · ${out.length} fichier(s)</h3>
    <div class="pieceList">${out.slice(0, 12).map(x => outboxRowHtml(x, { compact: true })).join('') || '<p class="muted">Aucun fichier OUTBOX dans ce bureau pour le moment.</p>'}</div>
    ${refus.length ? `<h3>Refus de droits journalisés</h3><div class="pieceList">${refus.map(r => `<article class="pieceRefus"><b>${esc(dash(r.agent_nom || r.agent))} · ${esc(dash(r.outil))}</b><small>${esc(whenDash(r.at))} · ${esc(dash(r.motif))}</small></article>`).join('')}</div>` : ''}
    <div class="row"><button type="button" class="btn small" data-open-pieces="">Toutes les pièces et l’OUTBOX</button></div>
  </section>`
}

export { outboxRowHtml, droitsOfPiece }

if (typeof document !== 'undefined') {
  document.addEventListener('click', async e => {
    const open = e.target.closest('[data-open-pieces]')
    if (open) {
      e.preventDefault()
      openPieces(open.dataset.openPieces || '')
      return
    }
    if (e.target.closest('[data-pieces-refresh]')) { refreshDroits(); return }
    const fileOpen = e.target.closest('[data-outbox-open]')
    if (fileOpen) { e.preventDefault(); openOutboxFile(fileOpen.dataset.outboxOpen); return }
    const poser = e.target.closest('[data-droits-poser]')
    if (poser) { e.preventDefault(); await postDroits('/droits/objet', { piece: piecesState.focus, type: poser.dataset.droitsPoser }); return }
    const retirer = e.target.closest('[data-droits-retirer]')
    if (retirer) { e.preventDefault(); await postDroits('/droits/retirer', { id: Number(retirer.dataset.droitsRetirer) }); return }
    const posteRetirer = e.target.closest('[data-droits-poste-retirer]')
    if (posteRetirer) { e.preventDefault(); await postDroits('/droits/poste', { action: 'retirer', agent: posteRetirer.dataset.droitsPosteRetirer }); return }
    const postePoser = e.target.closest('[data-droits-poste-poser]')
    if (postePoser) { e.preventDefault(); await postDroits('/droits/poste', { action: 'poser', agent: postePoser.dataset.droitsPostePoser, piece: piecesState.focus }); return }
    const reessayer = e.target.closest('[data-exec-reessayer]')
    if (reessayer) { e.preventDefault(); await postDroits('/executions/reessayer', { id: Number(reessayer.dataset.execReessayer) }); return }
    const entrevue = e.target.closest('[data-recr-entrevue]')
    if (entrevue) { e.preventDefault(); await postDroits('/recrutements/entrevue', { id: Number(entrevue.dataset.recrEntrevue) }); return }
    const decision = e.target.closest('[data-recr-decision]')
    if (decision) { e.preventDefault(); await postDroits('/recrutements/decision', { id: Number(decision.dataset.recrDecision), decision: decision.dataset.decision }); return }
    const dossier = e.target.closest('[data-recr-dossier]')
    if (dossier) {
      e.preventDefault()
      const form = dossier.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      await postDroits('/recrutements/dossier', { candidat: value('candidat'), role: value('role'), bureau: value('bureau'), motif: value('motif') })
      if (form) form.reset()
      return
    }
    const approbDecider = e.target.closest('[data-approb-decider]')
    if (approbDecider) { e.preventDefault(); await postDroits('/approbations/decider', { id: Number(approbDecider.dataset.approbDecider), decision: approbDecider.dataset.decision }); return }
    const approbDemander = e.target.closest('[data-approb-demander]')
    if (approbDemander) {
      e.preventDefault()
      const form = approbDemander.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      const body = { action: value('action'), agent: value('agent') || 'gongbu', motif: value('motif') }
      if (value('piece')) body.piece = value('piece')
      if (value('agentCible')) body.agentCible = value('agentCible')
      if (value('objetId')) body.objetId = Number(value('objetId'))
      if (value('montant')) body.montant = Number(value('montant'))
      await postDroits('/approbations/demander', body)
      if (form) form.reset()
      return
    }
    const briefRepondre = e.target.closest('[data-brief-repondre]')
    if (briefRepondre) { e.preventDefault(); await postDroits('/briefs/repondre', { id: Number(briefRepondre.dataset.briefRepondre), reponse: briefRepondre.dataset.reponse }); return }
    const connexion = e.target.closest('[data-connexion-outil]')
    if (connexion) { e.preventDefault(); await postDroits('/connexions/etat', { outil: connexion.dataset.connexionOutil, etat: connexion.dataset.connexionEtat }); return }
    const coffre = e.target.closest('[data-coffre-enregistrer]')
    if (coffre) {
      e.preventDefault()
      const form = coffre.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      await postDroits('/coffre/cles', { fournisseur: value('fournisseur'), cle: value('cle') })
      if (form) form.reset()
      return
    }
    const ocTelegram = e.target.closest('[data-openclaw-telegram]')
    if (ocTelegram) { e.preventDefault(); await postDroits('/openclaw/telegram/test', {}); return }
    const ocApiKey = e.target.closest('[data-openclaw-apikey]')
    if (ocApiKey) {
      e.preventDefault()
      const j = await postDroits('/openclaw/api/cles', { label: 'Clé API OpenAI-compatible' })
      if (j?.cle) { piecesState.cleAffichee = { type: 'api', label: 'Clé API créée (au coffre)', cle: j.cle }; await refreshDroits() }
      return
    }
    const ocHookTok = e.target.closest('[data-openclaw-webhook-token]')
    if (ocHookTok) {
      e.preventDefault()
      const j = await postDroits('/openclaw/webhook/token', {})
      if (j?.jeton) { piecesState.cleAffichee = { type: 'webhook', label: 'Jeton webhook créé (au coffre)', cle: j.jeton }; await refreshDroits() }
      return
    }
    const ocWebchat = e.target.closest('[data-openclaw-webchat]')
    if (ocWebchat) {
      e.preventDefault()
      const form = ocWebchat.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      const thread = value('thread')
      await postDroits('/openclaw/webchat', { agent: value('agent'), text: value('text'), ...(thread ? { thread } : {}) })
      return
    }
    const ocMemoireSuppr = e.target.closest('[data-openclaw-memoire-supprimer]')
    if (ocMemoireSuppr) { e.preventDefault(); await postDroits('/openclaw/memoire/supprimer', { id: Number(ocMemoireSuppr.dataset.openclawMemoireSupprimer) }); return }
    const ocA2A = e.target.closest('[data-openclaw-a2a]')
    if (ocA2A) {
      e.preventDefault()
      const form = ocA2A.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      await postDroits('/openclaw/a2a', { de: value('de'), vers: value('vers'), question: value('question') })
      return
    }
    const ocExec = e.target.closest('[data-openclaw-executer]')
    if (ocExec) {
      e.preventDefault()
      const form = ocExec.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      await postDroits('/openclaw/executer', { agent: value('agent'), question: value('question'), outils: value('outils'), canal: 'webchat-ui' })
      return
    }
    const ocFile = e.target.closest('[data-openclaw-file]')
    if (ocFile) {
      e.preventDefault()
      const form = ocFile.closest('form')
      const value = name => String(form?.querySelector(`[name="${name}"]`)?.value || '').trim()
      await postDroits('/openclaw/file', { agent: value('agent'), question: value('question'), outils: value('outils') })
      return
    }
    const ocFileEssai = e.target.closest('[data-openclaw-file-essai]')
    if (ocFileEssai) {
      e.preventDefault()
      const form = ocFileEssai.closest('form')
      const agent = String(form?.querySelector('[name="agent"]')?.value || '').trim()
      await postDroits('/openclaw/file/essai', { agent })
      return
    }
    const ocReprendre = e.target.closest('[data-openclaw-reprendre]')
    if (ocReprendre) { e.preventDefault(); await postDroits('/openclaw/file/reprendre', { id: Number(ocReprendre.dataset.openclawReprendre) }); return }
  })
}
