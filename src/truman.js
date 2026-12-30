// STARNET City · Le Truman Project — contrôleur de l'écran principal (ville 3D jouable).
// L'écran ne calcule aucune règle du monde : il lit /api/truman/etat et envoie /api/truman/action.
import { createTrumanScene } from './truman-scene.js'
import * as F from './truman-fiches.js'
import { openEcran } from './ecran.js'

if (/production/.test(location.hash)) location.replace('/ancien#production')

const $ = id => document.getElementById(id)
const canvas = $('trCanvas'), labelsEl = $('trLabels')
const els = {
  clock: $('trClock'), plans: [...document.querySelectorAll('.trPlan')],
  panel: $('trPanel'), panelCorps: $('trPanelCorps'), panelFond: $('trPanelFond'), panelFermer: $('trPanelFermer'),
  near: $('trNear'), nearBtn: $('trNearBtn'), nearAide: $('trNearAide'),
  toast: $('trToast'), fallback: $('trFallback'), fallbackInfo: $('trFallbackInfo'),
  joy: $('trJoy'), joyKnob: $('trJoyKnob'), journalBtn: $('trJournal'), aideBtn: $('trAide'),
  carteBtn: $('trCarte'), ecoBtn: $('trEco'), ecranBtn: $('trEcran'), parametresBtn: $('trParametres'),
}

const etat = {
  snap: null, reseauOk: true, panneau: null, proche: null, mode: 'exterieur', interieurId: null,
  suivi: null, echecs: 0, dernierToast: 0, premier: false, interaction: 0, renduTimer: null,
}
let scene = null
let toastTimer = null
const NOMS_INTERIEURS = { starnet: 'Siège STARNET · accueil, bureau d’équipe, salle de réunion, café d’étage', cafe: 'Café Le Comptoir · comptoir, salle et terrasse', immeuble: 'Immeuble Les Verrières · hall et appartement témoin' }

function toast(texte, erreur = false, duree = 3600) {
  if (!els.toast) return
  clearTimeout(toastTimer)
  if (!texte) { els.toast.classList.remove('trToastOn'); els.toast.textContent = ''; return }
  els.toast.textContent = texte
  els.toast.classList.toggle('trToastErr', !!erreur)
  els.toast.classList.add('trToastOn')
  toastTimer = setTimeout(() => { els.toast.classList.remove('trToastOn'); els.toast.textContent = '' }, duree)
}

// ── Panneau (fiches, plans, journal, aide) ──────────────────────────────────
function contenuPanneau() {
  const p = etat.panneau, snap = etat.snap
  if (!p) return ''
  if (p.type === 'plan') {
    const croix = '<button type="button" class="trX" data-agir="fermer" aria-label="Fermer le panneau">✕</button>'
    if (p.plan === 'reel') return `<div class="trFiche"><header class="trFicheTete"><div><h2>Plan réel</h2><p class="trFicheSous">Agents, exécutions, missions et livrables lus dans la base</p></div><div class="trFicheBadges">${F.badgeNature('reel')}${croix}</div></header>${snap ? F.panneauReel(snap) : '<p class="trMuted">Chargement…</p>'}</div>`
    if (p.plan === 'simule') return `<div class="trFiche"><header class="trFicheTete"><div><h2>Plan simulé</h2><p class="trFicheSous">Tram, café, chantier, PNJ : code déterministe, zéro IA</p></div><div class="trFicheBadges">${F.badgeNature('simule')}${croix}</div></header>${snap ? F.panneauSimule(snap) : '<p class="trMuted">Chargement…</p>'}</div>`
    return `<div class="trFiche"><header class="trFicheTete"><div><h2>Plan représentation</h2><p class="trFicheSous">Avatars et pièces du siège : mise en scène d’activités réelles</p></div><div class="trFicheBadges">${F.badgeNature('representation')}${croix}</div></header>${snap ? F.panneauRepresentation(snap) : '<p class="trMuted">Chargement…</p>'}</div>`
  }
  if (p.type === 'carte') {
    const croix = '<button type="button" class="trX" data-agir="fermer" aria-label="Fermer le panneau">✕</button>'
    return `<div class="trFiche"><header class="trFicheTete"><div><h2>Carte du quartier</h2><p class="trFicheSous">Où sont les gens et ce qu’ils font · lieux, tram et îlots</p></div><div class="trFicheBadges">${F.badgeNature('simule')}${croix}</div></header>${snap ? F.carteHtml(snap) : '<p class="trMuted">Chargement…</p>'}</div>`
  }
  if (p.type === 'economie') {
    const croix = '<button type="button" class="trX" data-agir="fermer" aria-label="Fermer le panneau">✕</button>'
    return `<div class="trFiche"><header class="trFicheTete"><div><h2>Économie du quartier</h2><p class="trFicheSous">Logement, emploi, transport, commerce, construction : comptes et flux simulés</p></div><div class="trFicheBadges">${F.badgeNature('simule')}${croix}</div></header>${snap ? F.panneauEconomie(snap) : '<p class="trMuted">Chargement…</p>'}</div>`
  }
  if (p.type === 'journal') {
    const filtres = [['tout', 'Tout'], ['reel', 'Réel'], ['simule', 'Simulé'], ['representation', 'Représentation']]
    const acteur = p.acteur ? (snap?.reel?.agents || []).find(a => a.id === p.acteur) : null
    let evs = snap?.journal?.evenements || []
    if (p.acteur) evs = evs.filter(e => e.acteur === p.acteur)
    const snapFiltre = { ...(snap || {}), journal: { evenements: evs } }
    return `<div class="trFiche"><header class="trFicheTete"><div><h2>${p.acteur ? 'Journal · ' + F.esc(acteur?.nom || p.acteur) : 'Journal du quartier'}</h2><p class="trFicheSous">${p.acteur ? 'Événements réels et représentations de cet agent' : 'Ce qui s’est passé pendant votre absence'} · ${evs.length} événement(s) récents</p></div><div class="trFicheBadges"><button type="button" class="trX" data-agir="fermer" aria-label="Fermer le panneau">✕</button></div></header>
      <div class="trOnglets">${filtres.map(([k, l]) => `<button type="button" class="trBtn" data-agir="journal-filtre" data-filtre="${k}" aria-pressed="${p.filtre === k}">${l}</button>`).join('')}${p.acteur ? '<button type="button" class="trBtn" data-agir="journal-filtre" data-filtre="' + F.esc(p.filtre) + '" data-tous="1">Tous les acteurs</button>' : ''}</div>
      ${F.journalHtml(snapFiltre, p.filtre || 'tout')}
      <p class="trMuted">La ville tourne côté serveur quand le navigateur est fermé : les événements manqués sont retrouvés ici au retour.</p></div>`
  }
  if (p.type === 'aide') {
    return `<div class="trFiche"><header class="trFicheTete"><div><h2>Comment jouer</h2><p class="trFicheSous">Quartier 1 · Ville autonome (Phase 2 du Truman Project)</p></div><div class="trFicheBadges"><button type="button" class="trX" data-agir="fermer" aria-label="Fermer le panneau">✕</button></div></header>${F.aideHtml()}</div>`
  }
  if (p.type === 'fiche') {
    const [type, ...reste] = p.id.split(':')
    const id = reste.join(':')
    const snap = etat.snap
    if (!snap) return '<p class="trMuted">Chargement…</p>'
    if (type === 'agent') return F.ficheAgent((snap.reel?.agents || []).find(a => a.id === id), snap)
    if (type === 'batiment') return F.ficheBatiment((snap.batiments || []).find(b => b.id === id), snap)
    if (type === 'npc') return F.ficheNpc((snap.npcs || []).find(n => n.id === id), snap)
    if (type === 'mission') return F.ficheMission((snap.reel?.missions || []).find(m => m.id === id), snap)
    if (type === 'tram') return F.ficheTram(snap.tram, snap)
  }
  return ''
}

function rendrePanneau() {
  if (!etat.panneau) {
    els.panel.hidden = true; els.panelFond.hidden = true
    for (const b of els.plans) b.setAttribute('aria-pressed', 'false')
    els.journalBtn?.setAttribute('aria-pressed', 'false'); els.aideBtn?.setAttribute('aria-pressed', 'false')
    els.carteBtn?.setAttribute('aria-pressed', 'false'); els.ecoBtn?.setAttribute('aria-pressed', 'false')
    return
  }
  const html = contenuPanneau()
  if (els.panelCorps.__html !== html) {
    // Ne jamais remplacer le contenu sous le doigt ou pendant un clic : on reporte la mise à jour.
    if (Date.now() - etat.interaction < 1600) {
      clearTimeout(etat.renduTimer)
      etat.renduTimer = setTimeout(rendrePanneau, 1700)
    } else {
      const haut = els.panelCorps.scrollTop
      els.panelCorps.innerHTML = html
      els.panelCorps.__html = html
      if (haut > 0) els.panelCorps.scrollTop = Math.min(haut, els.panelCorps.scrollHeight)
    }
  }
  els.panel.hidden = false; els.panelFond.hidden = false
  for (const b of els.plans) b.setAttribute('aria-pressed', String(etat.panneau.type === 'plan' && etat.panneau.plan === b.dataset.plan))
  els.journalBtn?.setAttribute('aria-pressed', String(etat.panneau.type === 'journal'))
  els.aideBtn?.setAttribute('aria-pressed', String(etat.panneau.type === 'aide'))
  els.carteBtn?.setAttribute('aria-pressed', String(etat.panneau.type === 'carte'))
  els.ecoBtn?.setAttribute('aria-pressed', String(etat.panneau.type === 'economie'))
}
function ouvrirPanneau(p) { etat.panneau = { ...p }; etat.interaction = 0; clearTimeout(etat.renduTimer); els.panelCorps.__html = null; els.panelCorps.scrollTop = 0; rendrePanneau() }
function fermerPanneau() { if (!etat.panneau) return; etat.panneau = null; etat.interaction = 0; clearTimeout(etat.renduTimer); rendrePanneau() }

function ouvrirFiche(id) {
  const [type, ...reste] = String(id || '').split(':')
  const cible = reste.join(':')
  if (type === 'agent') etat.suivi = etat.suivi?.type === 'npc' ? null : etat.suivi
  ouvrirPanneau({ type: 'fiche', id: type + ':' + cible })
  if (scene && type !== 'agent') scene.selectionner({ type, id: cible })
}

// ── HUD ─────────────────────────────────────────────────────────────────────
function majHud() {
  const s = etat.snap
  if (!s) return
  const txt = String(s.horloge?.simTexte || 'Horloge inconnue').replace(' (simulé)', '')
  const cle = txt + '|' + etat.reseauOk
  if (els.clock.__cle !== cle) {
    els.clock.__cle = cle
    els.clock.innerHTML = `<i>${etat.reseauOk ? 'SIMULÉ' : 'HORS LIGNE · À VÉRIFIER'}</i><span>${F.esc(txt)}</span>`
    els.clock.title = etat.reseauOk ? 'Horloge simulée : 1 seconde réelle = 1 seconde simulée. Le serveur fait tourner la ville en continu.' : 'Serveur injoignable : affichage de la dernière image connue, état à vérifier.'
  }
}

function majProche() {
  const n = etat.proche
  if (!n) { els.near.hidden = true; return }
  els.near.hidden = false
  if (n.type === 'entrer') { els.nearBtn.textContent = 'Entrer · ' + n.nom; els.nearAide.textContent = 'Touchez la scène pour explorer · glissez pour regarder'; els.nearBtn.dataset.agirNear = 'entrer'; els.nearBtn.dataset.batiment = n.batiment }
  else { els.nearBtn.textContent = 'Sortir'; els.nearAide.textContent = 'Touchez la scène pour explorer'; els.nearBtn.dataset.agirNear = 'sortir'; delete els.nearBtn.dataset.batiment }
}

// ── Application d'un instantané serveur ─────────────────────────────────────
function appliquer(snap) {
  if (!snap || !snap.ok) return
  etat.snap = snap
  etat.reseauOk = true
  etat.echecs = 0
  snap.__suivi = etat.suivi
  if (scene) scene.setSnapshot(snap)
  majHud(); rendrePanneau()
  if (els.fallback && !els.fallback.hidden && els.fallbackInfo) majFallback(snap)
  if (etat.premier === false) {
    // Le statut de chargement quitte l'écran ET le DOM dès le premier instantané reçu.
    etat.premier = true
    clearTimeout(toastTimer)
    els.toast.classList.remove('trToastOn')
    els.toast.textContent = ''
  }
}

async function charger() {
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 9000)
    const r = await fetch('/api/truman/etat', { cache: 'no-store', signal: ctrl.signal })
    clearTimeout(t)
    if (!r.ok) throw Error('HTTP ' + r.status)
    const data = await r.json()
    if (!data?.ok) throw Error('réponse invalide')
    appliquer(data)
  } catch (e) {
    etat.echecs++
    if (etat.reseauOk) {
      etat.reseauOk = false
      if (etat.snap) { snapOffline(); toast('Serveur injoignable : dernière image connue affichée, état à vérifier.', true, 5000) }
    }
    majHud()
    if (!etat.snap && !scene) { /* le repli s'affiche déjà */ }
  } finally {
    planifier()
  }
}
function snapOffline() { if (etat.snap) { etat.snap = { ...etat.snap, __reseau: false }; if (scene) scene.setSnapshot(etat.snap) } rendrePanneau() }

let timerPoll = null
function planifier() {
  clearTimeout(timerPoll)
  timerPoll = setTimeout(charger, document.hidden ? 15000 : 3000)
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { clearTimeout(timerPoll); charger() }
})

// ── Actions ─────────────────────────────────────────────────────────────────
async function poster(action, extra = {}) {
  try {
    const r = await fetch('/api/truman/action', { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify({ action, ...extra }) })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) { toast(data.error || ('Action refusée (HTTP ' + r.status + ')'), true); return null }
    if (data.etat) appliquer(data.etat)
    const res = data.resultat || {}
    toast(res.message || (res.ok ? 'Action effectuée (simulée)' : 'Action refusée'), !res.ok, res.ok ? 3200 : 4600)
    return res
  } catch { toast('Serveur injoignable : action non confirmée, à vérifier.', true); return null }
}

async function agir(action, data = {}) {
  if (action === 'fermer') { fermerPanneau(); return }
  if (action === 'parler') {
    window.dispatchEvent(new CustomEvent('open-ville', { detail: { personnage: data.agent || 'taizi' } }))
    return
  }
  if (action === 'entrer') {
    const id = data.batiment || etat.proche?.batiment
    if (!id || !scene) return
    if (etat.mode === 'interieur') scene.sortir()
    const ok = scene.entrer(id)
    if (!ok) { toast('Intérieur non ouvert dans cette phase (visible de l’extérieur).'); return }
    if (etat.suivi) { etat.suivi = null; scene.arreterSuivi() }
    fermerPanneau()
    return
  }
  if (action === 'sortir') { if (scene) scene.sortir(); return }
  if (action === 'suivre') {
    const type = data.type, id = data.id || (type === 'tram' ? 'T1' : null)
    if (!type || !scene) return
    if (etat.mode !== 'exterieur') { toast('Sortez d’abord du bâtiment pour suivre en caméra.'); return }
    if (etat.suivi && etat.suivi.type === type && etat.suivi.id === id) {
      etat.suivi = null; scene.arreterSuivi(); toast('Suivi arrêté.')
    } else {
      etat.suivi = { type, id }
      scene.suivre(etat.suivi)
      toast(type === 'tram' ? 'Caméra calée sur le tram T1 · ⌂ pour recentrer.' : 'Caméra calée sur ' + id + ' · ⌂ pour recentrer.')
    }
    if (etat.snap) { etat.snap.__suivi = etat.suivi; rendrePanneau() }
    return
  }
  if (action === 'journal') { ouvrirPanneau({ type: 'journal', filtre: 'tout', acteur: data.acteur || null }); return }
  if (action === 'panneau') { if (data.panneau) ouvrirPanneau({ type: data.panneau }); return }
  if (action === 'journal-filtre') {
    if (data.tous) etat.panneau = { type: 'journal', filtre: data.filtre || 'tout', acteur: null }
    else etat.panneau = { ...(etat.panneau || { type: 'journal' }), type: 'journal', filtre: data.filtre || 'tout' }
    etat.interaction = 0; clearTimeout(etat.renduTimer); rendrePanneau(); return
  }
  if (action === 'org-approuver' || action === 'org-refuser') { await poster(action === 'org-approuver' ? 'org.approuver' : 'org.refuser', { id: data.id }); return }
  if (['cafe.commander', 'reseau.etendre', 'chantier.lancer'].includes(action)) { await poster(action); return }
}

document.addEventListener('click', e => {
  const a = e.target.closest('[data-agir]')
  if (a) { e.preventDefault(); if (!a.disabled) agir(a.dataset.agir, a.dataset); return }
  const p = e.target.closest('[data-panneau]')
  if (p) { e.preventDefault(); if (p.dataset.panneau) ouvrirPanneau({ type: p.dataset.panneau }); return }
  const f = e.target.closest('[data-fiche]')
  if (f) { e.preventDefault(); ouvrirFiche(f.getAttribute('data-fiche')) }
})

for (const b of els.plans) b.addEventListener('click', () => {
  const plan = b.dataset.plan
  if (etat.panneau?.type === 'plan' && etat.panneau.plan === plan) fermerPanneau()
  else ouvrirPanneau({ type: 'plan', plan })
})
els.journalBtn?.addEventListener('click', () => {
  if (etat.panneau?.type === 'journal' && !etat.panneau.acteur) fermerPanneau()
  else ouvrirPanneau({ type: 'journal', filtre: 'tout', acteur: null })
})
els.aideBtn?.addEventListener('click', () => {
  if (etat.panneau?.type === 'aide') fermerPanneau(); else ouvrirPanneau({ type: 'aide' })
})
els.carteBtn?.addEventListener('click', () => {
  if (etat.panneau?.type === 'carte') fermerPanneau(); else ouvrirPanneau({ type: 'carte' })
})
els.ecoBtn?.addEventListener('click', () => {
  if (etat.panneau?.type === 'economie') fermerPanneau(); else ouvrirPanneau({ type: 'economie' })
})
els.ecranBtn?.addEventListener('click', () => { fermerPanneau(); openEcran() })
els.parametresBtn?.addEventListener('click', () => { fermerPanneau(); openEcran('parametres') })
els.panelFermer?.addEventListener('click', fermerPanneau)
els.panelFond?.addEventListener('click', fermerPanneau)
els.panel?.addEventListener('pointerdown', () => { etat.interaction = Date.now() }, true)
els.panel?.addEventListener('keydown', () => { etat.interaction = Date.now() }, true)
els.nearBtn?.addEventListener('click', () => {
  if (els.nearBtn.dataset.agirNear === 'entrer') agir('entrer', { batiment: els.nearBtn.dataset.batiment })
  else agir('sortir')
})
document.querySelectorAll('#trVue [data-vue]').forEach(b => b.addEventListener('click', () => {
  if (!scene) return
  const v = b.dataset.vue
  if (v === 'recentrer' && etat.suivi) { etat.suivi = null; scene.arreterSuivi(); if (etat.snap) { etat.snap.__suivi = null; rendrePanneau() } }
  scene.vue(v)
}))

// ── Joystick tactile ────────────────────────────────────────────────────────
if (els.joy) {
  let actif = null
  const maj = (cx, cy) => {
    const r = els.joy.getBoundingClientRect()
    let dx = cx - (r.left + r.width / 2), dy = cy - (r.top + r.height / 2)
    const max = r.width * 0.34, d = Math.hypot(dx, dy)
    if (d > max) { dx = dx / d * max; dy = dy / d * max }
    els.joyKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`
    if (scene) scene.setJoystick(dx / max, -dy / max)
  }
  const fin = e => {
    if (actif !== e.pointerId) return
    actif = null
    els.joyKnob.style.transform = 'translate(-50%,-50%)'
    if (scene) scene.setJoystick(0, 0)
  }
  els.joy.addEventListener('pointerdown', e => {
    e.preventDefault(); actif = e.pointerId
    try { els.joy.setPointerCapture(e.pointerId) } catch {}
    maj(e.clientX, e.clientY)
  })
  els.joy.addEventListener('pointermove', e => { if (actif === e.pointerId) { e.preventDefault(); maj(e.clientX, e.clientY) } })
  els.joy.addEventListener('pointerup', fin)
  els.joy.addEventListener('pointercancel', fin)
}

// ── Repli sans WebGL ────────────────────────────────────────────────────────
function majFallback(snap) {
  const k = snap.reel?.kpis || {}
  const e = snap.tram?.etat || {}
  els.fallbackInfo.innerHTML = `<p>${F.esc(snap.horloge?.simTexte || '')} · Tram T1 ${F.esc(e.passagers ?? 'inconnu')}/${F.esc(snap.tram?.capacite ?? 'inconnu')} · Café stock ${F.esc(snap.cafe?.stock ?? 'inconnu')}/${F.esc(snap.cafe?.stockMax ?? 'inconnu')}</p>
    <p>${F.badgeNature('reel')} ${F.fmtNb(k.agents)} agent(s) · ${F.fmtNb(k.executions)} exécution(s) · ${F.fmtNb(k.outbox)} fichier(s) outbox</p>`
}
function afficherRepli(erreur) {
  els.fallback.hidden = false
  const p = els.fallback.querySelector('[data-repli-msg]')
  if (p) p.textContent = 'La scène 3D n’a pas pu démarrer sur ce navigateur (' + String(erreur?.message || erreur || 'WebGL indisponible') + '). La simulation serveur et les fiches restent disponibles via les plans et l’ancienne carte.'
}

// ── Démarrage ───────────────────────────────────────────────────────────────
function demarrerScene() {
  try {
    scene = createTrumanScene(canvas, {
      labelsEl,
      onPick(pick) {
        if (!pick || pick.type === 'joueur') return
        if (pick.type === 'batiment') { ouvrirFiche('batiment:' + pick.id); return }
        if (pick.type === 'npc') { ouvrirFiche('npc:' + pick.id); return }
        if (pick.type === 'tram') { ouvrirFiche('tram:T1'); return }
        if (pick.type === 'agent') { ouvrirFiche('agent:' + pick.id); return }
      },
      onFond() { if (etat.panneau) fermerPanneau(); if (scene) scene.selectionner(null) },
      onEchap() { if (etat.panneau) fermerPanneau(); else if (scene) { scene.selectionner(null); if (etat.suivi) { etat.suivi = null; scene.arreterSuivi() } } },
      onSortie() { if (scene) scene.sortir() },
      onMode(mode, interieurId) {
        etat.mode = mode; etat.interieurId = interieurId
        if (mode === 'interieur') toast(NOMS_INTERIEURS[interieurId] || 'Intérieur', false, 3200)
      },
      onNear(near) { etat.proche = near; majProche() },
      onAction() {
        if (etat.panneau) return
        if (etat.proche?.type === 'entrer') agir('entrer', { batiment: etat.proche.batiment })
        else if (etat.proche?.type === 'sortir') agir('sortir')
      },
    })
  } catch (e) {
    afficherRepli(e)
    scene = null
    return
  }
  let dernier = performance.now()
  const boucle = t => {
    const dt = Math.min(80, t - dernier); dernier = t
    if (!document.hidden && scene) { try { scene.frame(dt) } catch (e) { if (!etat.__errFrame) { etat.__errFrame = true; console.error('truman frame', e) } } }
    requestAnimationFrame(boucle)
  }
  requestAnimationFrame(boucle)
  if (document.hidden === false) canvas.classList.add('trPret')
}

demarrerScene()
charger()
if (etat.snap === null) toast('Chargement du quartier STARNET…', false, 20000)
