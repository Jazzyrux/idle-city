// Idle City · Pièces, droits réels, objets posés, postes et OUTBOX des bureaux.
// Tout vient des API réelles : /api/ville/droits, /api/ville/outbox, /api/ville/outbox/fichier.
import { DASH, dash, numDash, countDash, whenDash, clockDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)
const piecesState = { dlg: null, body: null, data: null, outbox: null, error: '', loading: false, focus: '', busy: false, fileDlg: null, fileBody: null, file: null, fileError: '', fileLoading: false }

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
  return `<div class="pieceHeadLine"><h2>${esc(dash(p.label))}</h2></div>
    <article class="pieceCard">
      <small>Pièce réelle · ${esc(dash(p.building))} / ${esc(dash(p.room))}</small>
      <b>Bureaux : ${esc(pieceBureauLabels(p))}</b>
      <small>Postes occupés : ${esc(countDash((p.postes || []).length))} · objets actifs : ${esc(countDash(objects.length))}</small>
    </article>
    <section class="pieceSection"><h3>Droits de la pièce</h3>${droitsOfPiece(p)}</section>
    <section class="pieceSection"><h3>Objets qui portent ces droits</h3>
      ${objects.length ? `<div class="pieceList">${objects.map(o => `<div class="pieceObjet"><div><b>${esc(o.icone || '▣')} ${esc(dash(o.label))}</b><small>accorde « ${esc(OUTIL_FALLBACK(o))} » · posé ${esc(whenDash(o.at))}${o.par ? ' par ' + esc(o.par) : ''}${o.motif ? ' · ' + esc(o.motif) : ''}</small></div><button type="button" class="btn small ghost" data-droits-retirer="${esc(o.id)}">Retirer l’objet</button></div>`).join('')}</div>` : '<p class="muted">Aucun objet posé : la pièce n’accorde aucun droit.</p>'}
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

function budgetHtml(b) {
  if (!b) return '<p class="muted">Budget indisponible pour le moment.</p>'
  const r = b.regles || {}, c = b.counts || {}
  const bureaux = Array.isArray(b.bureaux) ? b.bureaux : []
  const agents = Array.isArray(b.agents) ? b.agents : []
  const executions = Array.isArray(b.executions) ? b.executions : []
  const depenses = Array.isArray(b.depenses) ? b.depenses : []
  return `<section class="pieceSection" id="ecranBudget">
    <h3>Budget réel · plafond qui arrête l'agent</h3>
    <p class="muted">Coût par exécution ${esc(coutDash(r.coutExecution))} · plafond par agent ${esc(coutDash(r.plafondAgent))} · budget par bureau ${esc(coutDash(r.budgetParBureau))} · dépense totale ${esc(coutDash(c.depenseTotale))}.</p>
    <div class="pieceList">${bureaux.map(x => `<article class="pieceCard">
      <b>${esc(dash(x.label || x.bureau))}</b>
      <small>Dépense ${esc(coutDash(x.depense))} / ${esc(coutDash(x.budget))} · reste ${esc(coutDash(x.restant))} · ${esc(countDash(x.agents))} agent(s)${x.agentsBloques ? ' · ' + esc(countDash(x.agentsBloques)) + ' bloqué(s)' : ''}</small>
    </article>`).join('') || '<p class="muted">Aucun bureau réel.</p>'}</div>
    <h4>Dépenses par agent</h4>
    <div class="pieceList">${agents.map(a => `<article class="pieceJournal">
      <b>${esc(dash(a.name))}${a.bloque ? ' · <span class="pieceTag">plafond atteint</span>' : ''}</b>
      <small>${esc(dash(a.bureau_label))} · dépense ${esc(coutDash(a.depense))} / plafond ${esc(coutDash(a.plafond))} · reste ${esc(coutDash(a.reste))} · bureau ${esc(coutDash(a.depense_bureau))} / ${esc(coutDash(a.budget_bureau))} · ${esc(countDash(a.executions))} exécution(s)</small>
    </article>`).join('') || '<p class="muted">Aucun agent réel.</p>'}</div>
    <h4>Dernières dépenses</h4>
    <div class="pieceList">${depenses.slice(0, 8).map(x => `<article class="pieceJournal"><b>${esc(dash(x.agent_nom || x.agent))} · ${esc(coutDash(x.cout))}</b><small>${esc(whenDash(x.at))} · ${esc(dash(x.bureau_label || x.bureau))} · ${esc(dash(x.type))}${x.detail ? ' · ' + esc(x.detail) : ''}</small></article>`).join('') || '<p class="muted">Aucune dépense enregistrée.</p>'}</div>
    <h4>Journal des exécutions · ${esc(countDash(executions.length))}</h4>
    <div class="pieceList">${executions.slice(0, 20).map(e => `<article class="pieceJournal" data-execution="${esc(e.id)}">
      <b>${esc(dash(e.agent_nom || e.personnage))} · ${esc(dash(e.kind))}${e.tool ? ' / ' + esc(e.tool) : ''} · ${e.ok ? 'réussie' : (e.budget_bloque ? 'arrêtée par le plafond' : 'en échec')}</b>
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

function starnetSectionsHtml(d) {
  return budgetHtml(d.budget) + recrutementsHtml(d)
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
    ${budgets.length ? `<article class="pieceOfficeCard"><b>Budget réel du bureau</b>${budgets.map(b => `<small>${esc(dash(b.label))} · dépense ${esc(coutDash(b.depense))} / ${esc(coutDash(b.budget))} · reste ${esc(coutDash(b.restant))}${b.agentsBloques ? ' · ' + esc(countDash(b.agentsBloques)) + ' agent(s) arrêté(s) par le plafond' : ''}</small>`).join('')}${budgetAgents.map(a => `<small>${esc(dash(a.name))} : ${esc(coutDash(a.depense))} / ${esc(coutDash(a.plafond))}${a.bloque ? ' · plafond atteint' : ''}</small>`).join('')}</article>` : ''}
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
  })
}
