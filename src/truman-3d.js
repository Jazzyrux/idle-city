// STARNET City · boîte à outils 3D partagée (rendu extérieur et intérieurs).
// Aucune donnée réelle n'est inventée ici : uniquement des primitives et des règles de présentation.
import * as T from './three.js'

export const estMobile = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px), (pointer: coarse)').matches
export const borner = (v, a, b) => Math.max(a, Math.min(b, v))

// ── Cinématique publique du tram T1 (miroir du serveur, pour un mouvement fluide) ──
let segmentsTram = null
export function tramSegments() {
  if (segmentsTram) return segmentsTram
  const VITESSE = 6, DWELL = 3, segs = []
  const move = (fromS, toS, dir) => segs.push({ type: 'move', fromS, toS, dir, dur: Math.abs(toS - fromS) / VITESSE })
  const dwell = (stop, dir) => segs.push({ type: 'dwell', stop, dir, dur: DWELL })
  move(0, 26, 1); dwell(1, 1)
  move(26, 44, 1); dwell(2, 1)
  move(44, 78, 1); dwell(3, 1)
  move(78, 44, -1); dwell(2, -1)
  move(44, 26, -1); dwell(1, -1)
  move(26, 0, -1); dwell(0, -1)
  let acc = 0
  for (const s of segs) { s.debut = acc; acc += s.dur }
  segmentsTram = { segs, total: acc }
  return segmentsTram
}

const ARRETS = ['Dépôt T1', 'Station STARNET', 'Place STARNET', 'Rue commerçante']

export function tramPosition(simSecondes) {
  const { segs, total } = tramSegments()
  const t = ((simSecondes % total) + total) % total
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    if (t >= seg.debut + seg.dur) continue
    const suivant = segs.slice(i + 1).find(x => x.type === 'dwell')
    const prochainArret = suivant ? ARRETS[suivant.stop] : ARRETS[1]
    if (seg.type === 'dwell') return { s: [0, 26, 44, 78][seg.stop], x: -46 + [0, 26, 44, 78][seg.stop], dir: seg.dir, enArret: true, arretCourant: ARRETS[seg.stop], prochainArret }
    const k = (t - seg.debut) / seg.dur
    const s = seg.fromS + (seg.toS - seg.fromS) * k
    return { s, x: -46 + s, dir: seg.dir, enArret: false, arretCourant: null, prochainArret }
  }
  return { s: 0, x: -46, dir: -1, enArret: true, arretCourant: ARRETS[0], prochainArret: ARRETS[1] }
}

// Position sur une polyligne de trajet PNJ (même calcul que le serveur).
export function pointSurPoints(points, p) {
  if (!points || !points.length) return { x: 0, z: 0, cap: 0 }
  const k = borner(p, 0, 1)
  const longueurs = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    longueurs.push(d); total += d
  }
  if (total <= 0) return { x: points[0][0], z: points[0][1], cap: 0 }
  let cible = k * total
  for (let i = 1; i < points.length; i++) {
    const d = longueurs[i - 1]
    if (cible <= d || i === points.length - 1) {
      const r = d > 0 ? Math.min(1, cible / d) : 0
      const dx = points[i][0] - points[i - 1][0], dz = points[i][1] - points[i - 1][1]
      return { x: points[i - 1][0] + dx * r, z: points[i - 1][1] + dz * r, cap: Math.atan2(dx, dz) }
    }
    cible -= d
  }
  const last = points.at(-1)
  return { x: last[0], z: last[1], cap: 0 }
}

export function collisionLibre(x, z, obstacles, bornes, cercles) {
  if (x < bornes.x0 || x > bornes.x1 || z < bornes.z0 || z > bornes.z1) return false
  for (const o of obstacles || []) {
    if (x > o.x0 - 0.45 && x < o.x1 + 0.45 && z > o.z0 - 0.45 && z < o.z1 + 0.45) return false
  }
  for (const c of cercles || []) {
    if ((x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + 0.35) ** 2) return false
  }
  return true
}

export function resoudreDeplacement(x, z, nx, nz, obstacles, bornes, cercles) {
  if (collisionLibre(nx, nz, obstacles, bornes, cercles)) return [nx, nz]
  if (collisionLibre(nx, z, obstacles, bornes, cercles)) return [nx, z]
  if (collisionLibre(x, nz, obstacles, bornes, cercles)) return [x, nz]
  return [x, z]
}

export function creerOutils(T, { haute, mobile }) {
  const cache = new Map()
  const geoBox = new T.BoxGeometry(1, 1, 1)
  const geoSphere = new T.SphereGeometry(0.5, 14, 10)
  const geoCyl = new T.CylinderGeometry(0.5, 0.5, 1, 14)
  const geoPlane = new T.PlaneGeometry(1, 1)
  const geoCapsule = new T.CapsuleGeometry(0.27, 0.46, 4, 8)
  const geoIco = new T.IcosahedronGeometry(0.5, 1)
  const geoPick = new T.CylinderGeometry(0.68, 0.68, 2.2, 8)
  const matPick = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false })

  function lambert(couleur, extra) {
    const k = 'L|' + couleur + (extra ? JSON.stringify(extra) : '')
    if (!cache.has(k)) cache.set(k, new T.MeshLambertMaterial({ color: couleur, ...extra }))
    return cache.get(k)
  }
  function bas(couleur, extra) {
    const k = 'B|' + couleur + (extra ? JSON.stringify(extra) : '')
    if (!cache.has(k)) cache.set(k, new T.MeshBasicMaterial({ color: couleur, toneMapped: false, ...extra }))
    return cache.get(k)
  }
  function boite(parent, w, h, d, x, y, z, couleur, o = {}) {
    const materiau = typeof couleur === 'string' ? (o.bas ? bas(couleur, o.mat) : lambert(couleur, o.mat)) : couleur
    const m = new T.Mesh(geoBox, materiau)
    m.scale.set(w, h, d); m.position.set(x, y, z)
    if (o.rotY) m.rotation.y = o.rotY
    if (o.rotX) m.rotation.x = o.rotX
    if (o.rotZ) m.rotation.z = o.rotZ
    if (haute && !o.bas) { m.castShadow = o.cast !== false; m.receiveShadow = o.recoit !== false }
    parent.add(m); return m
  }
  function cylindre(parent, r, h, x, y, z, couleur, o = {}) {
    const m = new T.Mesh(geoCyl, typeof couleur === 'string' ? (o.bas ? bas(couleur, o.mat) : lambert(couleur, o.mat)) : couleur)
    m.scale.set(r * 2, h, r * 2); m.position.set(x, y, z)
    if (o.rotX) m.rotation.x = o.rotX
    if (o.rotZ) m.rotation.z = o.rotZ
    if (haute && !o.bas) { m.castShadow = o.cast !== false; m.receiveShadow = true }
    parent.add(m); return m
  }
  function plan(parent, w, h, x, y, z, couleur, o = {}) {
    const materiau = typeof couleur === 'string' ? bas(couleur, { side: T.DoubleSide, transparent: !!o.transparent, opacity: o.opacity ?? 1 }) : couleur
    const m = new T.Mesh(geoPlane, materiau)
    m.scale.set(w, h, 1); m.position.set(x, y, z)
    if (o.rotY) m.rotation.y = o.rotY
    if (o.rotX) m.rotation.x = o.rotX
    if (o.rotZ) m.rotation.z = o.rotZ
    parent.add(m); return m
  }
  function textureTexte(texte, o = {}) {
    const w = o.w || 512, h = o.h || 128
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const x = c.getContext('2d')
    x.fillStyle = o.bg || '#0f2235'; x.fillRect(0, 0, w, h)
    if (o.bord) { x.strokeStyle = o.bord; x.lineWidth = 10; x.strokeRect(5, 5, w - 10, h - 10) }
    x.fillStyle = o.fg || '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'middle'
    const size = o.size || Math.floor(h * (o.sub ? 0.4 : 0.5))
    x.font = `800 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`
    x.fillText(texte, w / 2, h / 2 + (o.sub ? -size * 0.32 : 0), w - 28)
    if (o.sub) {
      x.font = `600 ${Math.floor(size * 0.52)}px system-ui, -apple-system, "Segoe UI", sans-serif`
      x.fillStyle = o.fg2 || '#cfe3ff'; x.fillText(o.sub, w / 2, h / 2 + size * 0.55, w - 28)
    }
    const tex = new T.CanvasTexture(c)
    tex.colorSpace = T.SRGBColorSpace
    return tex
  }
  function panneau(parent, texte, w, h, x, y, z, o = {}) {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: textureTexte(texte, o), toneMapped: false, transparent: true, side: o.face === 'avant' ? T.FrontSide : T.DoubleSide }))
    m.position.set(x, y, z)
    if (o.rotY) m.rotation.y = o.rotY
    if (o.rotX) m.rotation.x = o.rotX
    parent.add(m); return m
  }
  function textureMotif(kind) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64
    const x = c.getContext('2d')
    if (kind === 'dalles') {
      x.fillStyle = '#e8e0d2'; x.fillRect(0, 0, 64, 64)
      x.strokeStyle = '#d2c8b6'; x.lineWidth = 2; x.strokeRect(1, 1, 62, 62)
      x.fillStyle = '#efe8dc'; x.fillRect(6, 6, 20, 20); x.fillRect(36, 36, 20, 20)
    } else if (kind === 'paves') {
      x.fillStyle = '#d7d3c9'; x.fillRect(0, 0, 64, 64)
      x.strokeStyle = '#c2bdb1'; x.lineWidth = 2
      x.beginPath(); x.moveTo(0, 32); x.lineTo(64, 32); x.moveTo(32, 0); x.lineTo(32, 32); x.moveTo(16, 32); x.lineTo(16, 64); x.moveTo(48, 32); x.lineTo(48, 64); x.stroke()
    } else if (kind === 'parquet') {
      x.fillStyle = '#c69a68'; x.fillRect(0, 0, 64, 64)
      x.strokeStyle = '#b18554'; x.lineWidth = 2; x.strokeRect(0, 0, 64, 32); x.strokeRect(-32, 32, 64, 32); x.strokeRect(32, 32, 64, 32)
    } else if (kind === 'carrelage') {
      x.fillStyle = '#e7d9c6'; x.fillRect(0, 0, 64, 64)
      x.strokeStyle = '#cbb9a1'; x.lineWidth = 2; x.strokeRect(1, 1, 62, 62)
      x.fillStyle = '#f1e7d8'; x.fillRect(8, 8, 22, 22); x.fillRect(40, 40, 16, 16)
    }
    const tex = new T.CanvasTexture(c)
    tex.colorSpace = T.SRGBColorSpace
    tex.wrapS = tex.wrapT = T.RepeatWrapping
    return tex
  }
  function creerAvatar(o = {}) {
    const g = new T.Group()
    const peau = o.peau || '#f0c8a0'
    const cheveux = o.cheveux || '#3a2a20'
    const couleur = o.couleur || '#3b82f6'
    const corps = new T.Mesh(geoCapsule, lambert(couleur)); corps.position.y = 1.0; corps.scale.set(1.04, 1.04, 0.84)
    const tete = new T.Mesh(geoSphere, lambert(peau)); tete.scale.setScalar(0.46); tete.position.y = 1.68
    const chev = new T.Mesh(geoSphere, lambert(cheveux)); chev.scale.set(0.5, 0.32, 0.5); chev.position.set(0, 1.85, -0.03)
    const jambeG = new T.Group(); jambeG.position.set(-0.13, 0.62, 0)
    const jambeD = new T.Group(); jambeD.position.set(0.13, 0.62, 0)
    const pantalon = o.pantalon || '#22314a'
    for (const j of [jambeG, jambeD]) {
      const m = new T.Mesh(geoBox, lambert(pantalon)); m.scale.set(0.17, 0.62, 0.2); m.position.y = -0.31
      if (haute) m.castShadow = true
      j.add(m)
    }
    const brasG = new T.Group(); brasG.position.set(-0.36, 1.3, 0)
    const brasD = new T.Group(); brasD.position.set(0.36, 1.3, 0)
    for (const b of [brasG, brasD]) {
      const m = new T.Mesh(geoBox, lambert(couleur)); m.scale.set(0.13, 0.52, 0.15); m.position.y = -0.26
      if (haute) m.castShadow = true
      b.add(m)
    }
    const ombre = new T.Mesh(new T.PlaneGeometry(1.15, 1.15), bas('#0b1c2c', { transparent: true, opacity: 0.22, depthWrite: false }))
    ombre.rotation.x = -Math.PI / 2; ombre.position.y = 0.04
    g.add(corps, tete, chev, jambeG, jambeD, brasG, brasD, ombre)
    if (haute) { corps.castShadow = true; tete.castShadow = true; chev.castShadow = true }
    g.userData.parts = { jambeG, jambeD, brasG, brasD, corps, tete, chev }
    g.userData.phase = Math.random() * 6
    g.userData.amp = 0
    return g
  }
  function animerAvatar(g, vitesse, dt) {
    const p = g.userData.parts; if (!p) return
    const cible = vitesse > 0.25 ? 1 : 0
    g.userData.amp += (cible - g.userData.amp) * Math.min(1, dt * 9)
    g.userData.phase += dt * (4.6 + vitesse * 1.15)
    const a = Math.sin(g.userData.phase) * 0.62 * g.userData.amp
    p.jambeG.rotation.x = a; p.jambeD.rotation.x = -a
    p.brasG.rotation.x = -a * 0.8; p.brasD.rotation.x = a * 0.8
    p.corps.position.y = 1.0 + Math.abs(Math.sin(g.userData.phase)) * 0.035 * g.userData.amp
    p.tete.position.y = 1.68 + Math.abs(Math.sin(g.userData.phase)) * 0.03 * g.userData.amp
  }
  function creerPick(parent, type, id, o = {}) {
    const m = new T.Mesh(geoPick, matPick)
    m.scale.set(o.r ?? 1, (o.h ?? 2.2) / 2.2, o.r ?? 1)
    m.position.set(o.x ?? 0, o.y ?? 1.05, o.z ?? 0)
    m.userData.pick = { type, id }
    parent.add(m)
    return m
  }
  function etiquette(parent, x, y, z, type, id) {
    const m = new T.Mesh(geoBox, matPick); m.scale.set(1.4, 1.4, 1.4); m.position.set(x, y, z); m.userData.pick = { type, id }; parent.add(m); return m
  }
  return { T, haute, mobile, geoBox, geoSphere, geoCyl, geoPlane, geoCapsule, geoIco, lambert, bas, boite, cylindre, plan, panneau, textureTexte, textureMotif, creerAvatar, animerAvatar, creerPick, etiquette }
}
