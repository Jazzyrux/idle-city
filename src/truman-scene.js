// STARNET City · orchestrateur de la scène 3D : rendu, caméra libre, avatar joueur, PNJ, agents réels, tram.
import * as T from './three.js'
import { estMobile, borner, creerOutils, tramPosition, pointSurPoints, resoudreDeplacement } from './truman-3d.js'
import { construireExterieur } from './truman-exterieur.js'
import { construireInterieur } from './truman-interieurs.js'

const COULEURS_PIECE = { accueil: '#2a9d8f', equipe: '#3b82f6', reunion: '#8b5cf6', cafe_etage: '#d97706' }
const COULEURS_STATUT = { disponible: '#4ade80', en_cours: '#38bdf8', en_attente: '#f59e0b', erreur: '#ef4444', hors_service: '#94a3b8' }
const CHEVEUX = ['#3a2a20', '#5b3b24', '#1f2933', '#7a4a2a', '#c9a15a', '#2e2a3a']

export function createTrumanScene(canvas, opts = {}) {
  const mobile = estMobile()
  const haute = opts.qualite ? opts.qualite === 'haute' : (!mobile && (navigator.hardwareConcurrency || 4) >= 4)
  const outils = creerOutils(T, { haute, mobile })
  const { boite, cylindre, plan, panneau, lambert, bas, creerAvatar, animerAvatar, creerPick, geoBox, geoSphere, geoPlane } = outils

  let renderer
  try {
    renderer = new T.WebGLRenderer({ canvas, antialias: haute, powerPreference: 'high-performance', alpha: false })
  } catch (e) {
    throw new Error('WebGL indisponible sur ce navigateur')
  }
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.NoToneMapping
  renderer.shadowMap.enabled = haute
  if (haute) renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.6 : 2))

  const camera = new T.PerspectiveCamera(mobile ? 58 : 50, 1, 0.1, 420)
  const raycaster = new T.Raycaster()
  const labelHost = opts.labelsEl || null
  const labels = new Map()
  let largeur = 1, hauteur = 1

  let snapshot = null
  let monde = null
  let mode = 'exterieur'
  let interieurId = null
  let interieurs = new Map()
  let activeScene = null
  let simBase = { simSecondes: 36000, recu: Date.now() }
  let suivi = null
  let selection = null
  let proche = null
  let procheCle = ''
  let joystick = { x: 0, y: 0 }
  const touches = new Set()

  const cam = { yaw: 0, pitch: mobile ? 0.62 : 0.58, dist: mobile ? 42 : 46, facteur: mobile ? 1.08 : 1, yawMin: -Math.PI, yawMax: Math.PI }
  const camCible = new T.Vector3(0.5, 2.2, 15)
  const vec = new T.Vector3()

  const joueur = {
    x: 0.5, z: 15, cap: Math.PI, vue: { x: 0.5, z: 15 }, interieurs: {},
    groupe: creerAvatar({ couleur: '#2563eb', cheveux: '#3a2a20', pantalon: '#1e293b' }),
    vitesse: 0, phase: 0,
  }
  joueur.groupe.userData.pick = { type: 'joueur', id: 'jules' }
  const anneauJoueur = new T.Mesh(new T.TorusGeometry(0.62, 0.05, 6, 24), bas('#ffd166'))
  anneauJoueur.rotation.x = -Math.PI / 2; anneauJoueur.position.y = 0.06
  joueur.groupe.add(anneauJoueur)

  const anneauSelection = new T.Mesh(new T.TorusGeometry(0.95, 0.07, 8, 30), bas('#ffd166'))
  anneauSelection.rotation.x = -Math.PI / 2
  const npcExt = new Map()
  const npcInt = new Map()
  const agentsInt = new Map()
  const filesCafe = []
  let tramLina = null
  let tramEtiquetteCle = ''

  const BORNES_EXT = { x0: -57, x1: 62, z0: -41, z1: 38.5 }
  const CERCLES_EXT = [{ x: -9, z: 22, r: 2.85 }]

  // ── Étiquettes HTML projetées ─────────────────────────────────────────────
  function labelPour(cle, texte, classe, pick) {
    if (!labelHost) return null
    let el = labels.get(cle)
    if (!el) {
      el = document.createElement('button')
      el.type = 'button'
      el.className = 'trLabel ' + classe
      el.innerHTML = '<span class="trLabelDot" aria-hidden="true"></span><span class="trLabelTxt"></span>'
      el.addEventListener('click', ev => {
        ev.stopPropagation()
        if (el.dataset.sortie) { if (opts.onSortie) opts.onSortie(); return }
        if (opts.onPick && pick) opts.onPick({ type: pick.type, id: pick.id })
      })
      labelHost.append(el)
      labels.set(cle, el)
      el._txt = el.querySelector('.trLabelTxt')
      el._dot = el.querySelector('.trLabelDot')
    }
    if (el._txt.textContent !== texte) el._txt.textContent = texte
    if (pick) { el.dataset.pick = pick.type + ':' + pick.id; delete el.dataset.sortie } else if (classe.includes('sortie')) el.dataset.sortie = '1'
    return el
  }
  function placerLabel(el, x, y, z, visible, maxDist = 160) {
    if (!el) return
    if (!visible) { if (el.style.display !== 'none') el.style.display = 'none'; return }
    vec.set(x, y, z)
    if (vec.distanceTo(camera.position) > maxDist) { el.style.display = 'none'; return }
    vec.project(camera)
    if (vec.z > 1 || vec.z < -1 || vec.x < -1.06 || vec.x > 1.06 || vec.y < -1.06 || vec.y > 1.06) { el.style.display = 'none'; return }
    const px = (vec.x * 0.5 + 0.5) * largeur, py = (-vec.y * 0.5 + 0.5) * hauteur
    el.style.display = ''
    el.style.transform = `translate3d(${px.toFixed(1)}px,${py.toFixed(1)}px,0) translate(-50%,-100%)`
  }

  function simNow() { return simBase.simSecondes + (Date.now() - simBase.recu) / 1000 }

  // ── Construction du monde extérieur ───────────────────────────────────────
  function construireMonde() {
    monde = construireExterieur(outils, snapshot, { haute, mobile })
    activeScene = monde.scene
    addToScene(monde.scene, joueur.groupe)
    // Lina enfants de la rame (cabine ouverte)
    tramLina = creerAvatar({ couleur: '#e26d5a', cheveux: '#5b3b24', peau: '#f1c7a2', pantalon: '#26344a' })
    tramLina.scale.setScalar(0.92)
    tramLina.position.set(monde.linaSlot.x, monde.linaSlot.y, monde.linaSlot.z)
    tramLina.rotation.y = Math.PI / 2
    monde.tramGroupe.add(tramLina)
    for (const b of snapshot.batiments) {
      labelPour('b:' + b.id, b.nom, 'trLabelBat trLabel-' + b.type, { type: 'batiment', id: b.id })
    }
    labelPour('tram', 'Tram T1', 'trLabelTram', { type: 'tram', id: 'T1' })
    // Avatars des PNJ (extérieur)
    for (const n of snapshot.npcs) {
      const g = creerAvatar({ couleur: n.couleur, cheveux: CHEVEUX[(n.nom.length + n.id.charCodeAt(0)) % CHEVEUX.length], peau: n.genre === 'f' ? '#f3cba8' : '#e9bd93', pantalon: '#26344a' })
      g.position.set(n.x, 0.03, n.z)
      creerPick(g, 'npc', n.id)
      g.userData.pick = { type: 'npc', id: n.id }
      monde.scene.add(g)
      npcExt.set(n.id, { groupe: g, x: n.x, z: n.z, cap: 0, vitesse: 0 })
      labelPour('n:' + n.id, n.nom, 'trLabelNpc', { type: 'npc', id: n.id })
    }
  }

  function addToScene(scene, objet) {
    if (objet.parent) objet.parent.remove(objet)
    scene.add(objet)
  }

  // ── Intérieurs ────────────────────────────────────────────────────────────
  function obtenirInterieur(id) {
    if (interieurs.has(id)) return interieurs.get(id)
    const it = construireInterieur(outils, id)
    interieurs.set(id, it)
    // PNJ présents dans cet intérieur
    for (const n of snapshot?.npcs || []) {
      if (n.interieur !== id) continue
      const slots = it.scene.userData.npcSlots || {}
      const liste = slots[n.piece] || slots.repos || slots.comptoir || [[0, 2, 0]]
      const idx = [...npcInt.keys()].filter(k => k.startsWith(id + ':')).length % liste.length
      const [sx, sz, cap] = liste[idx] || [0, 2, 0]
      const g = creerAvatar({ couleur: n.couleur, cheveux: CHEVEUX[(n.nom.length + n.id.charCodeAt(0)) % CHEVEUX.length], peau: n.genre === 'f' ? '#f3cba8' : '#e9bd93', pantalon: '#26344a' })
      g.position.set(sx, 0.03, sz); g.rotation.y = cap || 0
      g.userData.pick = { type: 'npc', id: n.id }
      creerPick(g, 'npc', n.id)
      it.scene.add(g)
      npcInt.set(id + ':' + n.id, { groupe: g, npc: n })
      labelPour('ni:' + id + ':' + n.id, n.nom, 'trLabelNpc', { type: 'npc', id: n.id })
    }
    labelPour('sortie:' + id, 'Sortir', 'trLabelSortie', null)
    // File d'attente du café (simulée)
    if (id === 'cafe') {
      const slots = it.scene.userData.npcSlots?.file || []
      const couleurs = ['#64748b', '#0ea5e9', '#14b8a6', '#f97316', '#a855f7']
      slots.forEach(([sx, sz, cap], i) => {
        const g = creerAvatar({ couleur: couleurs[i % couleurs.length], cheveux: CHEVEUX[i % CHEVEUX.length], pantalon: '#334155' })
        g.position.set(sx, 0.03, sz); g.rotation.y = cap || 0; g.visible = false
        it.scene.add(g); filesCafe.push(g)
      })
    }
    // Agents réels représentés dans le siège
    if (id === 'starnet') majAgentsInterieur(it)
    return it
  }

  function majAgentsInterieur(it) {
    if (!snapshot?.reel?.agents) return
    const pieces = it.scene.userData.pieces || {}
    for (const a of snapshot.reel.agents) {
      if (!a.represente) continue
      let ent = agentsInt.get(a.id)
      if (!ent) {
        const g = creerAvatar({ couleur: COULEURS_PIECE[a.piece] || '#3b82f6', cheveux: CHEVEUX[(a.nom.length + a.id.length) % CHEVEUX.length], pantalon: '#1f2d42' })
        const anneau = new T.Mesh(new T.TorusGeometry(0.6, 0.055, 6, 24), bas(COULEURS_STATUT[a.statut] || '#4ade80'))
        anneau.rotation.x = -Math.PI / 2; anneau.position.y = 0.06; g.add(anneau)
        g.userData.pick = { type: 'agent', id: a.id }
        creerPick(g, 'agent', a.id, { r: 0.72, h: 2.3 })
        it.scene.add(g)
        ent = { groupe: g, anneau, piece: null, place: null, statut: null }
        agentsInt.set(a.id, ent)
      }
      const slots = pieces[a.piece] || pieces.equipe || [[0, 2, 0]]
      const slot = slots[(a.place ?? 0) % slots.length]
      if (ent.piece !== a.piece || ent.place !== a.place) {
        ent.piece = a.piece; ent.place = a.place
        ent.groupe.position.set(slot[0], 0.03, slot[1]); ent.groupe.rotation.y = slot[2] || 0
      }
      ent.groupe.visible = true
      if (ent.statut !== a.statut) {
        ent.statut = a.statut
        ent.anneau.material = bas(COULEURS_STATUT[a.statut] || '#4ade80')
        ent.groupe.userData.statut = a.statut
      }
      const el = labelPour('a:' + a.id, a.nom, 'trLabelAgent trStatut-' + a.statut, { type: 'agent', id: a.id })
      if (el) el.dataset.statut = a.statut
    }
  }

  // ── Application d'un instantané serveur ───────────────────────────────────
  function setSnapshot(snap) {
    if (!snap || !snap.ok) return
    snapshot = snap
    simBase = { simSecondes: snap.horloge.simSecondes, recu: snap.horloge.now }
    if (!monde) construireMonde()
    // Tram : étiquette de capacité lue sur l'état serveur
    const tr = snap.tram.etat
    const texteTram = `Tram T1 · ${tr.passagers}/${tr.capacite}${tr.enArret ? ' · à quai' : ''}`
    if (texteTram !== tramEtiquetteCle) { tramEtiquetteCle = texteTram; labelPour('tram', texteTram, 'trLabelTram', { type: 'tram', id: 'T1' }) }
    // Chantier
    const ch = snap.chantier
    if (monde.chantier) {
      monde.chantier.travaux.visible = ch.statut === 'en_cours'
      monde.chantier.annexe.visible = ch.statut === 'livre'
      if (ch.statut === 'en_cours') {
        monde.chantier.niveaux.forEach((n, i) => {
          const k = borner(ch.progression * 3 - i, 0, 1)
          n.visible = k > 0.02
          n.scale.y = Math.max(0.04, k)
        })
      }
    }
    // PNJ présents dans les intérieurs déjà construits
    for (const [id, it] of interieurs) {
      if (id === 'starnet') majAgentsInterieur(it)
      for (const n of snap.npcs) {
        const key = id + ':' + n.id
        const ent = npcInt.get(key)
        if (!ent) continue
        const el = labels.get('ni:' + key)
        if (el) el.style.display = ''
        ent.present = n.interieur === id
      }
      if (id === 'cafe') {
        const nb = Math.min(filesCafe.length, snap.cafe.ouvert ? Number(snap.cafe.file || 0) : 0)
        filesCafe.forEach((g, i) => { g.visible = i < nb })
      }
    }
    // Agents : masquer ceux qui ne sont plus représentés
    for (const [id, ent] of agentsInt) {
      const a = snap.reel.agents.find(x => x.id === id)
      if (!a || !a.represente) { ent.groupe.visible = false; const el = labels.get('a:' + id); if (el) el.style.display = 'none' }
    }
  }

  // ── Entrer / sortir ───────────────────────────────────────────────────────
  function entrer(id) {
    if (mode !== 'exterieur' || !snapshot) return false
    const b = snapshot.batiments.find(x => x.id === id)
    const interieur = b?.interieur || id
    if (!b || !b.interieur) return false
    joueur.vue.x = joueur.x; joueur.vue.z = joueur.z
    const it = obtenirInterieur(interieur)
    const memo = joueur.interieurs[interieur]
    const spawn = memo || it.spawn
    mode = 'interieur'; interieurId = interieur
    joueur.x = spawn.x; joueur.z = spawn.z; joueur.cap = Math.PI
    addToScene(it.scene, joueur.groupe)
    joueur.groupe.position.set(joueur.x, 0.03, joueur.z)
    activeScene = it.scene
    suivi = null
    cam.yaw = 0; cam.pitch = 0.74; cam.dist = mobile ? 22 : 17; cam.facteur = 1; cam.yawMin = -1.05; cam.yawMax = 1.05
    camCible.set(joueur.x, 1.4, joueur.z); camSnap()
    if (selection) placerAnneauSelection()
    if (opts.onMode) opts.onMode('interieur', interieur)
    return true
  }

  function sortir() {
    if (mode !== 'interieur' || !monde) return false
    joueur.interieurs[interieurId] = { x: joueur.x, z: joueur.z }
    const b = snapshot?.batiments?.find(x => x.interieur === interieurId)
    if (b) {
      const nord = b.z1 < 0
      joueur.x = b.entree.x + 1.4
      joueur.z = nord ? b.z1 + 1.5 : b.z0 - 1.5
    } else { joueur.x = joueur.vue.x; joueur.z = joueur.vue.z }
    joueur.cap = 0
    mode = 'exterieur'; interieurId = null
    addToScene(monde.scene, joueur.groupe)
    joueur.groupe.position.set(joueur.x, 0.03, joueur.z)
    activeScene = monde.scene
    cam.yaw = 0; cam.pitch = 0.58; cam.dist = mobile ? 42 : 46; cam.facteur = mobile ? 1.08 : 1; cam.yawMin = -Math.PI; cam.yawMax = Math.PI
    camCible.set(joueur.x, 2.2, joueur.z); camSnap()
    if (selection) placerAnneauSelection()
    if (opts.onMode) opts.onMode('exterieur', null)
    return true
  }

  function placerCamera() {
    const d = cam.dist * cam.facteur
    camera.position.set(camCible.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * d, camCible.y + Math.sin(cam.pitch) * d, camCible.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * d)
    camera.lookAt(camCible.x, camCible.y + (mode === 'exterieur' ? 1.1 : 0.45), camCible.z)
  }
  function camSnap() { placerCamera() }

  // ── Sélection, suivi, vues ────────────────────────────────────────────────
  function placerAnneauSelection() {
    if (anneauSelection.parent) anneauSelection.parent.remove(anneauSelection)
    if (selection && activeScene) activeScene.add(anneauSelection)
  }
  function selectionner(pick) {
    selection = pick || null
    placerAnneauSelection()
  }
  function suivre(pick) {
    if (!pick) { suivi = null; return }
    if (pick.type === 'tram' || pick.type === 'npc') { suivi = pick; if (mode === 'exterieur') { cam.pitch = Math.min(cam.pitch, 0.6) } }
  }
  function arreterSuivi() { suivi = null }
  function vue(nom) {
    if (nom === 'plan') { cam.pitch = 1.36; cam.dist = mobile ? 56 : 64 }
    else if (nom === 'recentrer') {
      suivi = null
      cam.yaw = 0; cam.pitch = mode === 'exterieur' ? 0.58 : 0.74
      cam.dist = mode === 'exterieur' ? (mobile ? 42 : 46) : (mobile ? 22 : 17)
      cam.facteur = mode === 'exterieur' && mobile ? 1.08 : 1
    }
    else if (nom === 'zoom+') cam.dist = Math.max(mode === 'exterieur' ? 7 : 8, cam.dist * 0.82)
    else if (nom === 'zoom-') cam.dist = Math.min(mode === 'exterieur' ? 90 : 34, cam.dist * 1.22)
  }

  // ── Entrées : pointeur, tactile, clavier ──────────────────────────────────
  const pointeurs = new Map()
  let depart = null, pinchDepart = null
  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture?.(e.pointerId)
    pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointeurs.size === 1) depart = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch, t: Date.now(), bouge: false }
    else if (pointeurs.size === 2) {
      const [a, b] = [...pointeurs.values()]
      pinchDepart = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: cam.dist }
      depart = null
    }
  })
  canvas.addEventListener('pointermove', e => {
    if (!pointeurs.has(e.pointerId)) return
    pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointeurs.size === 2 && pinchDepart) {
      const [a, b] = [...pointeurs.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      if (d > 10 && pinchDepart.d > 10) {
        cam.dist = borner(pinchDepart.dist * pinchDepart.d / d, mode === 'exterieur' ? 7 : 8, mode === 'exterieur' ? 85 : 34)
      }
      return
    }
    if (!depart) return
    const dx = e.clientX - depart.x, dy = e.clientY - depart.y
    if (Math.hypot(dx, dy) > 7) depart.bouge = true
    if (depart.bouge) {
      cam.yaw = borner(depart.yaw - dx * 0.0062, cam.yawMin, cam.yawMax)
      cam.pitch = borner(depart.pitch + dy * 0.0042, 0.14, 1.42)
    }
  })
  const finPointeur = e => {
    pointeurs.delete(e.pointerId)
    if (pointeurs.size < 2) pinchDepart = null
    if (depart && !depart.bouge && Date.now() - depart.t < 550) {
      const p = picker(e.clientX, e.clientY)
      if (p && opts.onPick) opts.onPick(p)
      else if (!p && opts.onFond) opts.onFond()
    }
    if (pointeurs.size === 0) depart = null
  }
  canvas.addEventListener('pointerup', finPointeur)
  canvas.addEventListener('pointercancel', e => { pointeurs.delete(e.pointerId); pinchDepart = null; depart = null })
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    cam.dist = borner(cam.dist * Math.exp(e.deltaY * 0.0011), mode === 'exterieur' ? 7 : 8, mode === 'exterieur' ? 85 : 34)
  }, { passive: false })
  window.addEventListener('keydown', e => {
    const a = document.activeElement
    if (a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName)) return
    if (document.querySelector('dialog[open]')) return
    if (['KeyW', 'KeyZ', 'KeyA', 'KeyQ', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      touches.add(e.code)
      if (e.code.startsWith('Arrow')) e.preventDefault()
    }
    if ((e.code === 'KeyE' || e.code === 'Enter') && !e.repeat && opts.onAction) opts.onAction()
    if (e.code === 'Escape' && opts.onEchap) opts.onEchap()
  })
  window.addEventListener('keyup', e => touches.delete(e.code))
  window.addEventListener('blur', () => touches.clear())

  function picker(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    raycaster.setFromCamera({ x: ((clientX - rect.left) / rect.width) * 2 - 1, y: -((clientY - rect.top) / rect.height) * 2 + 1 }, camera)
    const hits = raycaster.intersectObjects(activeScene.children, true)
    for (const h of hits) {
      let o = h.object
      while (o) { if (o.userData?.pick) return o.userData.pick; o = o.parent }
    }
    return null
  }

  function setJoystick(x, y) { joystick.x = borner(x, -1, 1); joystick.y = borner(y, -1, 1) }
  function resize() {
    largeur = canvas.clientWidth || window.innerWidth
    hauteur = canvas.clientHeight || window.innerHeight
    renderer.setSize(largeur, hauteur, false)
    camera.aspect = largeur / Math.max(1, hauteur)
    camera.updateProjectionMatrix()
  }

  // ── Boucle : déplacement, personnages, caméra, étiquettes ─────────────────
  function positionsNpcExterieur(n, sim) {
    if (n.piece === 'tram' && n.lieu?.id === 'tram') {
      const tp = tramPosition(sim)
      return { x: tp.x + tp.dir * monde.linaSlot.x, z: 0, cap: tp.dir > 0 ? Math.PI / 2 : -Math.PI / 2, surTram: true, dir: tp.dir }
    }
    if (n.trajet) {
      const p = (sim - n.trajet.debut) / Math.max(1, n.trajet.fin - n.trajet.debut)
      const pt = pointSurPoints(n.trajet.points, p)
      return { x: pt.x, z: pt.z, cap: pt.cap, surTram: false }
    }
    return { x: n.x, z: n.z, cap: n.cap || 0, surTram: false }
  }

  function frame(dtMs) {
    const dt = Math.min(0.05, Math.max(0.001, dtMs / 1000))
    if (!activeScene) { renderer.render(activeScene || new T.Scene(), camera); return }
    const sim = simNow()
    const tp = tramPosition(sim)

    // Tram
    if (monde?.tramGroupe) {
      monde.tramGroupe.position.x = tp.x
      monde.tramGroupe.rotation.y = tp.dir > 0 ? 0 : Math.PI
      if (tramLina) tramLina.visible = !!snapshot?.npcs?.find(n => n.id === 'lina' && n.piece === 'tram')
    }

    // PNJ extérieur
    if (mode === 'exterieur' && snapshot) {
      for (const n of snapshot.npcs) {
        const ent = npcExt.get(n.id)
        if (!ent) continue
        const vis = n.visible && n.interieur === null
        let surTram = false
        if (vis) {
          const cible = positionsNpcExterieur(n, sim)
          surTram = cible.surTram
          if (surTram) { ent.groupe.visible = false; ent.x = cible.x; ent.z = cible.z; ent.cap = cible.cap; ent.vitesse = 0 }
          else {
            const k = 1 - Math.exp(-dt * 7)
            const nx = ent.x + (cible.x - ent.x) * k, nz = ent.z + (cible.z - ent.z) * k
            ent.vitesse = Math.hypot(nx - ent.x, nz - ent.z) / dt
            ent.x = nx; ent.z = nz
            if (Math.hypot(cible.x - ent.x, cible.z - ent.z) > 0.5) ent.cap = Math.atan2(cible.x - ent.x, cible.z - ent.z)
            else ent.cap = cible.cap
            ent.groupe.visible = true
            ent.groupe.position.set(ent.x, 0.03, ent.z)
            ent.groupe.rotation.y = ent.cap
            animerAvatar(ent.groupe, Math.min(6, ent.vitesse), dt)
          }
        } else { ent.groupe.visible = false; ent.vitesse = 0 }
      }
    }
    // PNJ intérieurs
    if (mode === 'interieur' && interieurId) {
      for (const [key, ent] of npcInt) {
        if (!key.startsWith(interieurId + ':')) continue
        const actif = ent.present !== false
        ent.groupe.visible = actif
        if (actif) animerAvatar(ent.groupe, 0, dt)
      }
      for (const ent of agentsInt.values()) {
        if (mode === 'interieur' && interieurId === 'starnet' && ent.groupe.parent === activeScene) animerAvatar(ent.groupe, 0, dt)
      }
    }

    // Joueur : déplacement clavier + joystick
    let ix = 0, iz = 0
    if (touches.has('KeyD') || touches.has('ArrowRight')) ix += 1
    if (touches.has('KeyA') || touches.has('KeyQ') || touches.has('ArrowLeft')) ix -= 1
    if (touches.has('KeyW') || touches.has('KeyZ') || touches.has('ArrowUp')) iz += 1
    if (touches.has('KeyS') || touches.has('ArrowDown')) iz -= 1
    ix += joystick.x; iz += joystick.y
    const longueur = Math.hypot(ix, iz)
    let vitesse = 0
    if (longueur > 0.08) {
      const norm = Math.min(1, longueur)
      const ux = ix / longueur, uz = iz / longueur
      const avantX = -Math.sin(cam.yaw), avantZ = -Math.cos(cam.yaw)
      const droiteX = Math.cos(cam.yaw), droiteZ = -Math.sin(cam.yaw)
      const dx = (droiteX * ux + avantX * uz) * norm
      const dz = (droiteZ * ux + avantZ * uz) * norm
      const v = (mode === 'exterieur' ? 4.4 : 3.3) * dt
      let obstacles = mode === 'exterieur' ? monde.obstacles : interieurs.get(interieurId)?.obstacles
      let bornes = mode === 'exterieur' ? BORNES_EXT : interieurs.get(interieurId)?.bornes
      let cercles = mode === 'exterieur' ? CERCLES_EXT : null
      const [nx, nz] = resoudreDeplacement(joueur.x, joueur.z, joueur.x + dx * v, joueur.z + dz * v, obstacles, bornes, cercles)
      vitesse = Math.hypot(nx - joueur.x, nz - joueur.z) / dt
      joueur.x = nx; joueur.z = nz
      joueur.cap = Math.atan2(dx, dz)
    }
    joueur.vitesse = vitesse
    joueur.groupe.position.set(joueur.x, 0.03, joueur.z)
    joueur.groupe.rotation.y = joueur.cap
    animerAvatar(joueur.groupe, Math.min(6, vitesse), dt)
    anneauJoueur.visible = mode === 'exterieur' || interieurId === 'starnet'

    // Proche : entrer / sortir
    let near = null
    if (mode === 'exterieur' && snapshot) {
      for (const b of snapshot.batiments) {
        if (!b.interieur) continue
        if (Math.hypot(joueur.x - b.entree.x, joueur.z - b.entree.z) < 3.6) { near = { type: 'entrer', batiment: b.interieur, id: b.id, nom: b.nom }; break }
      }
    } else if (mode === 'interieur' && interieurId) {
      const it = interieurs.get(interieurId)
      if (it && Math.hypot(joueur.x - it.sortie.x, joueur.z - it.sortie.z) < 2.6) near = { type: 'sortir' }
    }
    const cleNear = near ? near.type + ':' + (near.id || '') : ''
    if (cleNear !== procheCle) { procheCle = cleNear; proche = near; if (opts.onNear) opts.onNear(near) }

    // Caméra
    let cx = joueur.x, cz = joueur.z, cy = mode === 'exterieur' ? 2.2 : 1.5
    if (suivi && mode === 'exterieur' && snapshot) {
      if (suivi.type === 'tram') { cx = tp.x; cz = 0; cy = 2.0 }
      else if (suivi.type === 'npc') {
        const ent = npcExt.get(suivi.id)
        if (ent) { cx = ent.x; cz = ent.z; cy = 1.6 }
      }
    }
    const k = 1 - Math.exp(-dt * 6.5)
    camCible.x += (cx - camCible.x) * k
    camCible.y += (cy - camCible.y) * k
    camCible.z += (cz - camCible.z) * k
    const d = cam.dist * cam.facteur
    const px = camCible.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * d
    const pz = camCible.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * d
    const py = Math.max(mode === 'exterieur' ? 1.5 : 2.3, camCible.y + Math.sin(cam.pitch) * d)
    camera.position.set(px, py, pz)
    camera.lookAt(camCible.x, camCible.y + (mode === 'exterieur' ? 1.1 : 0.45), camCible.z)

    // Anneau de sélection
    if (selection && anneauSelection.parent === activeScene) {
      let pos = null
      if (selection.type === 'batiment') { const a = monde?.ancres?.get('batiment:' + selection.id); const b = snapshot?.batiments?.find(x => x.id === selection.id); if (b) pos = { x: b.entree.x, z: b.entree.z, y: 0.09 } }
      else if (selection.type === 'npc' && mode === 'exterieur') { const e = npcExt.get(selection.id); if (e) pos = { x: e.x, z: e.z, y: 0.09 } }
      else if (selection.type === 'tram') pos = { x: tp.x, z: 0, y: 0.09 }
      else if (selection.type === 'agent' && mode === 'interieur' && interieurId === 'starnet') { const a = agentsInt.get(selection.id); if (a?.groupe?.visible) pos = { x: a.groupe.position.x, z: a.groupe.position.z, y: 0.09 } }
      else if (selection.type === 'npc' && mode === 'interieur') { const a = npcInt.get(interieurId + ':' + selection.id); if (a?.groupe?.visible) pos = { x: a.groupe.position.x, z: a.groupe.position.z, y: 0.09 } }
      if (pos) { anneauSelection.visible = true; anneauSelection.position.set(pos.x, pos.y, pos.z) } else anneauSelection.visible = false
    }

    // Eau de la fontaine et nuages
    if (monde?.scene?.userData?.jet) { const j = monde.scene.userData.jet; j.scale.y = 1 + Math.sin(sim * 3.1) * 0.14; j.position.y = 2.65 + Math.sin(sim * 3.1) * 0.06 }
    if (monde?.scene?.userData?.nuages) for (const n of monde.scene.userData.nuages) n.position.x = n.userData.x0 + Math.sin(sim * 0.018 + n.position.z * 0.05) * 6

    majLabels(sim, tp)
    renderer.render(activeScene, camera)
  }

  function majLabels(sim, tp) {
    if (!snapshot) return
    for (const b of snapshot.batiments) {
      const a = monde?.ancres?.get('batiment:' + b.id)
      placerLabel(labels.get('b:' + b.id), a?.x ?? 0, a?.y ?? 5, a?.z ?? 0, mode === 'exterieur', 190)
    }
    placerLabel(labels.get('tram'), tp.x, 3.55, 0, mode === 'exterieur', mobile ? 62 : 85)
    if (mode === 'exterieur') {
      for (const n of snapshot.npcs) {
        const el = labels.get('n:' + n.id)
        if (!el) continue
        const ent = npcExt.get(n.id)
        if (!ent || n.interieur !== null || !n.visible) { el.style.display = 'none'; continue }
        if (n.piece === 'tram' && n.lieu?.id === 'tram' && snapshot.npcs.find(x => x.id === 'lina' && x.piece === 'tram')) {
          placerLabel(el, tp.x + tp.dir * 3.45, 3.1, 0, true, mobile ? 55 : 75)
        } else placerLabel(el, ent.x, 2.12, ent.z, true, mobile ? 46 : 68)
      }
      for (const [cle, el] of labels) {
        if (cle.startsWith('a:') || cle.startsWith('ni:') || cle.startsWith('sortie:')) el.style.display = 'none'
      }
    } else if (interieurId) {
      const it = interieurs.get(interieurId)
      for (const [cle, el] of labels) {
        if (cle.startsWith('b:') || cle === 'tram' || cle.startsWith('n:')) el.style.display = 'none'
      }
      if (it) placerLabel(labels.get('sortie:' + interieurId), it.sortie.x, 1.5, it.sortie.z, true, 45)
      if (interieurId === 'starnet') {
        for (const [id, ent] of agentsInt) {
          const el = labels.get('a:' + id)
          if (!el) continue
          placerLabel(el, ent.groupe.position.x, 2.15, ent.groupe.position.z, ent.groupe.visible, 40)
        }
      }
      for (const [key, ent] of npcInt) {
        if (!key.startsWith(interieurId + ':')) continue
        const el = labels.get('ni:' + key)
        placerLabel(el, ent.groupe.position.x, 2.12, ent.groupe.position.z, ent.present !== false, 40)
      }
    }
  }

  resize()
  window.addEventListener('resize', resize)
  if (typeof ResizeObserver !== 'undefined') { try { new ResizeObserver(resize).observe(canvas) } catch {} }

  return {
    setSnapshot, entrer, sortir, suivre, arreterSuivi, selectionner, vue, setJoystick, frame, resize,
    getMode: () => ({ mode, interieurId, x: joueur.x, z: joueur.z, suivi }),
    getProche: () => proche,
  }
}
