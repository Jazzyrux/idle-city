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
function outboxRowsForBureaux(ids) {
  const set = new Set((ids || []).map(String))
  const items = Array.isArray(piecesState.outbox?.items) ? piecesState.outbox.items : []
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
function pieceDetailHtml(p) {
  const objects = Array.isArray(p.objets) ? p.objets : []
  const activeTypes = new Set(objects.map(o => o.type))
  const types = Array.isArray(piecesState.data?.types) ? piecesState.data.types : []
  const sansPoste = (piecesState.data?.sansPoste || [])
  const out = outboxRowsForBureaux((p.bureaux || []).map(b => b.id))
  return `<div class="pieceHeadLine"><button type="button" class="btn small ghost" data-pieces-back>← Toutes les pièces</button><h2>${esc(dash(p.label))}</h2></div>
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
      <div class="pieceTypes">${types.filter(t => !activeTypes.has(t.type)).map(t => `<button type="button" class="btn small ghost pieceTypeBtn" data-droits-poser="${esc(t.type)}" title="${esc(t.description || '')}"><b>${esc(t.icone || '▣')} ${esc(t.label)}</b><small>accorde ${esc(t.outil)}</small></button>`).join('') || '<p class="muted">Tous les types d’objets connus sont déjà posés dans cette pièce.</p>'}</div>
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

function ensurePieces() {
  if (piecesState.dlg) return
  const dlg = document.createElement('dialog')
  dlg.id = 'pieces'
  dlg.setAttribute('aria-label', 'Droits des pièces, postes et OUTBOX')
  dlg.innerHTML = '<main id="piecesBody"></main>'
  document.body.append(dlg)
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
  dlg.addEventListener('close', () => { if (piecesState.body) piecesState.body.innerHTML = '' })
  piecesState.dlg = dlg
  piecesState.body = dlg.querySelector('#piecesBody')
}
function ensureFileDlg() {
  if (piecesState.fileDlg) return
  const dlg = document.createElement('dialog')
  dlg.id = 'piecesFichier'
  dlg.setAttribute('aria-label', 'Fichier OUTBOX')
  dlg.innerHTML = '<main id="piecesFichierBody"></main>'
  document.body.append(dlg)
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
  piecesState.fileDlg = dlg
  piecesState.fileBody = dlg.querySelector('#piecesFichierBody')
}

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
  if (piecesState.dlg?.open) renderPieces()
  return piecesState.data
}

function renderPieces() {
  if (!piecesState.body) return
  let html = `<header class="pieceHead"><div class="pieceTopBar"><button type="button" class="btn ghost" data-pieces-close>← Ville</button><h1>Droits, postes et OUTBOX</h1><button type="button" class="btn" data-pieces-refresh>Actualiser</button></div><p class="muted">Chaque pièce est une équipe aux droits bornés : un objet posé accorde un outil réel, un poste autorise l’agent, et chaque livraison sort dans un vrai fichier OUTBOX.</p></header>`
  if (piecesState.error) html += `<p class="errline">Lecture des droits impossible : ${esc(piecesState.error)}</p>`
  if (!piecesState.data) {
    html += '<p class="muted">Lecture des pièces et des droits réels…</p>'
    piecesState.body.innerHTML = html
    return
  }
  const data = piecesState.data
  const focus = piecesState.focus ? (data.pieces || []).find(p => p.id === piecesState.focus) : null
  html += focus ? pieceDetailHtml(focus) : piecesListHtml()
  piecesState.body.innerHTML = html
}

export function openPieces(pieceId = '') {
  ensurePieces()
  piecesState.focus = String(pieceId || '')
  if (!piecesState.dlg.open) piecesState.dlg.showModal()
  renderPieces()
  refreshDroits()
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
    renderPieces()
    return null
  } finally { piecesState.busy = false }
}

export async function openOutboxFile(id) {
  ensureFileDlg()
  piecesState.file = null; piecesState.fileError = ''; piecesState.fileLoading = true
  if (!piecesState.fileDlg.open) piecesState.fileDlg.showModal()
  if (piecesState.fileBody) piecesState.fileBody.innerHTML = '<p class="muted">Ouverture du fichier OUTBOX…</p>'
  try {
    const r = await fetch('/api/ville/outbox/fichier?id=' + encodeURIComponent(id), { cache: 'no-store' })
    const ct = String(r.headers.get('content-type') || '').toLowerCase()
    if (!r.ok) {
      const j = ct.includes('json') ? await r.json().catch(() => ({})) : {}
      throw Error(j.error || ('HTTP ' + r.status))
    }
    const content = await r.text()
    const item = ((piecesState.outbox?.items) || []).find(x => String(x.id) === String(id)) || null
    piecesState.file = { id, content, item, contentType: r.headers.get('content-type') || '', sha: r.headers.get('x-outbox-sha256') || item?.empreinte || '' }
  } catch (e) { piecesState.fileError = String(e?.message || e) }
  piecesState.fileLoading = false
  renderFile()
}

function renderFile() {
  if (!piecesState.fileBody) return
  if (piecesState.fileLoading) return
  if (piecesState.fileError) {
    piecesState.fileBody.innerHTML = `<div class="pieceHeadLine"><button type="button" class="btn small ghost" data-pieces-file-close>← Fermer</button><h2>Fichier OUTBOX indisponible</h2></div><p class="errline">${esc(piecesState.fileError)}</p>`
    return
  }
  const f = piecesState.file || {}
  const x = f.item || {}
  const limit = 14000
  const content = String(f.content || '')
  const shown = content.length > limit ? content.slice(0, limit) + '\n… (aperçu tronqué ; télécharger pour le fichier complet)' : content
  piecesState.fileBody.innerHTML = `<div class="pieceHeadLine"><button type="button" class="btn small ghost" data-pieces-file-close>← Fermer</button><h2>${esc(dash(x.nom || 'Fichier OUTBOX'))}</h2></div>
    <article class="pieceCard"><small>Fichier OUTBOX réel${x.bureau_label ? ' · ' + esc(x.bureau_label) : ''}</small><b>${esc(bytesDash(x.taille ?? content.length))} · ${esc(dash(x.type || f.contentType))}</b><small>${esc(whenDash(x.at))}${x.agent_nom ? ' · ' + esc(x.agent_nom) : ''}${x.tache != null ? ' · tâche n°' + esc(x.tache) : ''}</small><small class="mono">SHA-256 ${esc(dash(f.sha || x.empreinte))}</small>
      <div class="pieceFileActions"><a class="btn small" href="${esc(x.download_url || ('/api/ville/outbox/fichier?id=' + f.id + '&download=1'))}" download>Télécharger le fichier</a></div></article>
    <pre class="pieceFileContent">${esc(shown)}</pre>`
}

export function piecesSummaryHtml() {
  const d = piecesState.data
  const o = piecesState.outbox
  if (!d) return `<div class="goal pieceSummary"><small>Droits, postes et OUTBOX</small><b>${piecesState.error ? 'Lecture indisponible : ' + esc(piecesState.error) : 'Lecture des pièces réelles…'}</b><div class="row"><button type="button" class="btn small" data-open-pieces="">Ouvrir les pièces et l’OUTBOX</button></div></div>`
  const c = d.counts || {}
  const items = (o?.items || []).slice(0, 3)
  return `<div class="goal pieceSummary">
    <small>Droits, postes et OUTBOX</small>
    <b>${esc(countDash(c.pieces))} pièce(s) · ${esc(countDash(c.postes))} poste(s) · ${esc(countDash(c.objetsActifs))} objet(s) actif(s) · ${esc(countDash(o?.total))} fichier(s) OUTBOX${c.sansPoste ? ' · ' + esc(countDash(c.sansPoste)) + ' agent(s) sans poste' : ''}</b>
    ${items.map(x => `<small>OUTBOX · ${esc(dash(x.nom))} · ${esc(dash(x.bureau_label || x.bureau))} · ${esc(bytesDash(x.taille))} · ${esc(whenDash(x.at))}</small>`).join('') || `<small>Aucun fichier OUTBOX pour le moment.</small>`}
    <div class="row"><button type="button" class="btn small" data-open-pieces="">Ouvrir les pièces et l’OUTBOX</button>${items[0] ? `<button type="button" class="btn small ghost" data-outbox-open="${esc(items[0].id)}">Ouvrir le dernier fichier</button>` : ''}</div>
  </div>`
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
  return `<section class="officeDroits">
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
      const fiche = document.getElementById('fiche')
      if (fiche?.open) fiche.close()
      openPieces(open.dataset.openPieces || '')
      return
    }
    if (e.target.closest('[data-pieces-close]')) { piecesState.dlg?.close(); return }
    if (e.target.closest('[data-pieces-back]')) { piecesState.focus = ''; renderPieces(); return }
    if (e.target.closest('[data-pieces-refresh]')) { refreshDroits(); return }
    if (e.target.closest('[data-pieces-file-close]')) { piecesState.fileDlg?.close(); return }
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
  })
}
