// STARNET City · intérieurs visitables : siège STARNET (accueil, bureau d'équipe, réunion, café d'étage),
// café Le Comptoir et immeuble Les Verrières (hall + appartement). Décors simulés, données réelles ailleurs.
import * as T from './three.js'

export function construireInterieur(outils, id) {
  const { haute, boite, cylindre, plan, panneau, textureMotif, lambert, bas, geoSphere, geoIco, geoPlane } = outils
  const scene = new T.Scene()
  scene.background = new T.Color('#0c1928')
  scene.fog = new T.Fog('#0c1928', 34, 70)
  const hemi = new T.HemisphereLight('#ffffff', '#4c5a6a', 1.15)
  const dir = new T.DirectionalLight('#fff4e2', 1.25); dir.position.set(6, 14, 10)
  scene.add(hemi, dir)

  function sol(w, d, z, matKind, couleur) {
    const base = boite(scene, w, 0.4, d, 0, -0.2, z, couleur || '#d7d2c8', { cast: false })
    base.receiveShadow = haute
    if (matKind) {
      const m = new T.Mesh(new T.PlaneGeometry(w - 0.3, d - 0.3), new T.MeshLambertMaterial({ map: textureMotif(matKind) }))
      m.material.map.repeat.set(Math.max(2, Math.round(w / 2.6)), Math.max(2, Math.round(d / 2.6)))
      m.rotation.x = -Math.PI / 2; m.position.set(0, 0.012, z); m.receiveShadow = haute; scene.add(m)
    }
  }
  function murs(x0, x1, z0, z1, h, couleur) {
    boite(scene, x1 - x0 + 0.5, h, 0.3, (x0 + x1) / 2, h / 2, z0 - 0.15, couleur || '#e9eef4', { cast: false })
    boite(scene, 0.3, h, z1 - z0 + 0.3, x0 - 0.15, h / 2, (z0 + z1) / 2, couleur || '#e9eef4', { cast: false })
    boite(scene, 0.3, h, z1 - z0 + 0.3, x1 + 0.15, h / 2, (z0 + z1) / 2, couleur || '#e9eef4', { cast: false })
    boite(scene, x1 - x0, 0.18, 0.34, (x0 + x1) / 2, 0.1, z0 - 0.15, '#c3ccd4', { cast: false })
  }
  function plante(x, z, s = 1) {
    cylindre(scene, 0.28 * s, 0.55 * s, x, 0.28 * s, z, '#b8734a')
    const f = new T.Mesh(geoIco, lambert('#5da34d')); f.scale.setScalar(1.15 * s); f.position.set(x, 1.05 * s, z); scene.add(f)
    const f2 = new T.Mesh(geoIco, lambert('#79bd62')); f2.scale.setScalar(0.8 * s); f2.position.set(x + 0.2 * s, 1.55 * s, z - 0.1 * s); scene.add(f2)
    if (haute) f.castShadow = true
  }
  function chaise(x, z, rotY = 0, couleur = '#3f4d5e') {
    const g = new T.Group()
    boite(g, 0.46, 0.08, 0.46, 0, 0.46, 0, couleur)
    boite(g, 0.46, 0.55, 0.08, 0, 0.76, -0.2, couleur)
    for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) boite(g, 0.05, 0.46, 0.05, dx, 0.23, dz, '#2a3542', { cast: false })
    g.position.set(x, 0, z); g.rotation.y = rotY; scene.add(g)
  }
  function tableRonde(x, z) {
    cylindre(scene, 0.66, 0.06, x, 0.78, z, '#efe4d2')
    cylindre(scene, 0.07, 0.76, x, 0.39, z, '#4a5560', { cast: false })
    cylindre(scene, 0.32, 0.05, x, 0.03, z, '#4a5560', { cast: false })
  }

  if (id === 'starnet') {
    const x0 = -13, x1 = 13, z0 = -8, z1 = 8, h = 3.7
    sol(x1 - x0, z1 - z0, 0, 'parquet')
    murs(x0, x1, z0, z1, h, '#e9eef4')
    // Bandeau mural et plafonniers flottants
    boite(scene, 26, 0.5, 0.06, 0, 3.1, z0 + 0.06, '#1f4b6b', { bas: true })
    for (const lx of [-9, -3.5, 3.5, 9]) boite(scene, 4.2, 0.07, 0.5, lx, 3.62, -3.5, '#fff6dc', { bas: true })
    // Cloisons vitrées : salle de réunion (arrière gauche) et café d'étage (arrière droite)
    const verre = new T.MeshLambertMaterial({ color: '#8ec9ef', transparent: true, opacity: 0.26 })
    const cadre = '#3e566c'
    for (const [gx, gw] of [[-12.9, 8.6], [-2.1, 0.7]]) boite(scene, gw, 3.1, 0.08, gx + gw / 2, 1.55, -1.3, verre, { mat: {}, bas: false, cast: false })
    boite(scene, 0.08, 3.1, 6.7, -1.75, 1.55, -4.65, verre, { cast: false })
    boite(scene, 0.08, 3.1, 6.7, 1.7, 1.55, -4.65, verre, { cast: false })
    for (const px of [-12.9, -4.3, -2.1, -1.4, -1.75, 1.7, 4.35, 8.4]) boite(scene, 0.12, 3.15, 0.14, px, 1.58, px === -1.75 || px === 1.7 ? -4.65 : -1.3, cadre, { cast: false })
    boite(scene, 11.2, 0.12, 0.14, -7.2, 3.12, -1.3, cadre, { cast: false })
    boite(scene, 10.4, 0.12, 0.14, 5.05, 3.12, -1.3, cadre, { cast: false })
    boite(scene, 0.14, 0.14, 6.7, -1.75, 3.12, -4.65, cadre, { cast: false })
    // Accueil : banque, mur de marque, chaises
    boite(scene, 4.0, 1.06, 1.05, -8.5, 0.53, 2.6, '#1f4b6b')
    boite(scene, 4.2, 0.1, 1.2, -8.5, 1.1, 2.6, '#efe4d2')
    boite(scene, 0.7, 0.42, 0.08, -9.2, 1.38, 2.5, '#16222e', { cast: false })
    boite(scene, 0.55, 0.34, 0.03, -9.2, 1.38, 2.45, '#7fd0ff', { bas: true })
    boite(scene, 5.4, 3.0, 0.26, -8.5, 1.55, 0.6, '#0f2f4f')
    panneau(scene, 'STARNET', 4.4, 1.15, -8.5, 2.25, 0.75, { bg: '#0f2f4f', fg: '#f2f9ff', sub: 'ACCUEIL · AGENTS RÉELS DU SIÈGE', size: 64 })
    for (const cx of [-11.6, -5.2]) chaise(cx, 2.6, Math.PI / 2, '#56708a')
    plante(-12.2, 4.4, 1.1); plante(-4.9, 4.6, 0.9)
    // Bureau d'équipe : six postes, écrans, chaises
    const bureaux = [[3.2, 2.3], [6.6, 2.3], [10.0, 2.3], [3.2, 4.9], [6.6, 4.9], [10.0, 4.9]]
    for (const [bx, bz] of bureaux) {
      boite(scene, 2.7, 0.08, 1.15, bx, 0.84, bz, '#e6dccb')
      for (const lx of [-1.2, 1.2]) boite(scene, 0.08, 0.82, 1.0, bx + lx, 0.42, bz, '#5c6672', { cast: false })
      boite(scene, 0.82, 0.5, 0.05, bx, 1.22, bz - 0.28, '#16222e')
      boite(scene, 0.72, 0.4, 0.02, bx, 1.22, bz - 0.245, '#8fd0ff', { bas: true })
      boite(scene, 0.5, 0.04, 0.18, bx, 0.9, bz + 0.25, '#2e3a46', { cast: false })
      chaise(bx, bz + 0.95, Math.PI)
    }
    // Salle de réunion : table, chaises, écran
    boite(scene, 4.8, 0.12, 1.75, -7.4, 0.82, -4.7, '#d8c6aa')
    for (const lx of [-2.1, 2.1]) boite(scene, 0.16, 0.8, 1.3, -7.4 + lx, 0.4, -4.7, '#5c6672', { cast: false })
    for (const cx of [-9.4, -8.1, -6.8, -5.5]) { chaise(cx, -3.55, 0, '#56667a'); chaise(cx, -5.85, Math.PI, '#56667a') }
    boite(scene, 2.9, 1.65, 0.08, -7.4, 2.0, -7.86, '#12293d')
    panneau(scene, 'SALLE DE RÉUNION', 3.0, 0.5, -7.4, 3.02, -7.88, { bg: '#12293d', fg: '#dff3ff', size: 44 })
    panneau(scene, 'ÉCHANGES RÉELS · SCÈNE REPRÉSENTÉE', 2.5, 0.34, -7.4, 1.62, -7.8, { bg: '#12293d', fg: '#9fd3f5', size: 32 })
    // Café d'étage : comptoir, machine, tables hautes
    boite(scene, 6.6, 1.06, 1.1, 8.0, 0.53, -2.9, '#6b4a36')
    boite(scene, 6.8, 0.1, 1.25, 8.0, 1.1, -2.9, '#efe4d2')
    boite(scene, 0.75, 0.62, 0.55, 6.6, 1.46, -3.0, '#3a3f45')
    boite(scene, 0.5, 0.12, 0.36, 6.6, 1.82, -3.0, '#c9d2da', { cast: false })
    for (const sx of [8.4, 9.5, 10.6]) boite(scene, 0.9, 0.4, 0.5, sx, 1.38, -3.0, '#d9c8ae', { cast: false })
    for (const tz of [-5.6]) for (const tx of [3.4, 11.4]) { cylindre(scene, 0.55, 0.06, tx, 1.06, tz, '#efe4d2'); cylindre(scene, 0.07, 1.02, tx, 0.52, tz, '#4a5560', { cast: false }) }
    panneau(scene, 'CAFÉ D’ÉTAGE', 3.4, 0.62, 8.0, 2.75, z0 + 0.24, { bg: '#4a2c1d', fg: '#ffe9cf', size: 50 })
    // Tapis de sortie
    boite(scene, 3.2, 0.05, 1.0, 0, 0.03, 7.35, '#2e7d7a', { bas: true })
    plan(scene, 0.5, 0.05, 12.6, 1.7, 7.0, '#7fb6d9', { rotX: -Math.PI / 2 })
    scene.add(new T.PointLight('#ffe9c4', 26, 26, 1.7).translateY(3.2))
    const obstacles = [
      { x0: -10.6, x1: -6.4, z0: 2.0, z1: 3.3 }, // banque d'accueil
      { x0: -11.3, x1: -5.7, z0: 0.4, z1: 0.85 }, // mur de marque
      { x0: -9.9, x1: -4.9, z0: -5.65, z1: -3.9 }, // table réunion
      { x0: -12.9, x1: -4.2, z0: -1.45, z1: -1.2 }, // cloison réunion
      { x0: 4.6, x1: 11.4, z0: -3.55, z1: -2.25 }, // comptoir café d'étage
      ...bureaux.map(([bx, bz]) => ({ x0: bx - 1.4, x1: bx + 1.4, z0: bz - 0.62, z1: bz + 1.5 })),
    ]
    scene.userData.pieces = {
      accueil: [[-9.75, 3.55, 0], [-8.5, 3.55, 0], [-7.25, 3.55, 0]],
      equipe: [[2.5, 1.45, 0], [3.9, 1.45, 0], [5.9, 1.45, 0], [7.3, 1.45, 0], [9.3, 1.45, 0], [10.7, 1.45, 0], [3.2, 4.05, 0], [6.6, 4.05, 0], [10.0, 4.05, 0], [11.25, 4.05, 0]],
      reunion: [[-8.9, -5.95, 0], [-7.4, -5.95, 0], [-5.9, -5.95, 0]],
      cafe_etage: [[8.3, -3.95, 0]],
    }
    scene.userData.npcSlots = { accueil: [[-5.9, 3.4, 0]], equipe: [[11.8, 5.6, 0]], reunion: [[-11.4, -5.9, 0]], cafe_etage: [[10.9, -3.95, 0]] }
    return { scene, bornes: { x0: -12.3, x1: 12.3, z0: -7.3, z1: 7.3 }, obstacles, spawn: { x: 0.6, z: 6.0 }, sortie: { x: 0, z: 7.1 }, etage: 0 }
  }

  if (id === 'cafe') {
    const x0 = -8, x1 = 8, z0 = -6, z1 = 6, h = 3.5
    sol(x1 - x0, z1 - z0, 0, 'carrelage', '#d9c7ad')
    murs(x0, x1, z0, z1, h, '#f0dfc6')
    for (const lx of [-4.5, 0, 4.5]) boite(scene, 3.6, 0.07, 0.42, lx, 3.42, -2.2, '#fff3d6', { bas: true })
    boite(scene, 10.2, 1.08, 1.15, 0, 0.54, -3.15, '#5d3c2a')
    boite(scene, 10.4, 0.1, 1.3, 0, 1.12, -3.15, '#efe4d2')
    boite(scene, 0.85, 0.66, 0.6, -2.6, 1.5, -3.2, '#3a3f45')
    boite(scene, 0.55, 0.14, 0.4, -2.6, 1.88, -3.2, '#c9d2da', { cast: false })
    boite(scene, 1.7, 0.5, 0.55, 1.2, 1.42, -3.2, '#bfe3f5', { bas: true, mat: { transparent: true, opacity: 0.72 } })
    for (const sx of [-5.0, -4.0, 4.0, 5.0]) boite(scene, 0.8, 0.36, 0.45, sx, 1.36, -3.15, '#d9c8ae', { cast: false })
    for (const [sx, sy] of [[-5.2, 2.15], [-4.4, 2.15], [-3.6, 2.15], [3.6, 2.15], [4.4, 2.15], [5.2, 2.15]]) cylindre(scene, 0.14, 0.3, sx, sy, -5.78, '#f6efe2', { cast: false })
    boite(scene, 11.6, 0.09, 0.5, 0, 2.0, -5.72, '#7a4c32')
    boite(scene, 11.6, 0.09, 0.5, 0, 2.62, -5.72, '#7a4c32')
    panneau(scene, 'CAFÉ LE COMPTOIR', 5.4, 0.85, 0, 3.05, z0 + 0.08, { bg: '#5d2420', fg: '#fff1df', sub: 'MENU DU JOUR · 4,50 ₳ VIRTUEL (SIMULÉ)', size: 58 })
    for (const [tx, tz] of [[-4.7, 0.3], [-4.9, 3.1], [4.7, 0.3], [4.9, 3.1]]) {
      tableRonde(tx, tz)
      chaise(tx - 0.95, tz, Math.PI / 2, '#8a5a3a'); chaise(tx + 0.95, tz, -Math.PI / 2, '#8a5a3a')
    }
    plante(6.9, -4.9, 1.0); plante(-6.9, 4.6, 0.95)
    boite(scene, 3.0, 0.05, 0.95, 0, 0.03, 5.35, '#2e7d7a', { bas: true })
    scene.add(new T.PointLight('#ffe3b8', 26, 24, 1.7).translateY(3.0))
    const obstacles = [
      { x0: -5.3, x1: 5.3, z0: -3.8, z1: -2.5 },
      ...[[-4.7, 0.3], [-4.9, 3.1], [4.7, 0.3], [4.9, 3.1]].map(([tx, tz]) => ({ x0: tx - 1.35, x1: tx + 1.35, z0: tz - 0.75, z1: tz + 0.75 })),
    ]
    scene.userData.npcSlots = { comptoir: [[-1.6, -4.05, 0]], file: [[2.0, -1.65, 0], [2.85, -1.65, 0], [3.7, -1.65, 0], [4.55, -1.65, 0], [5.4, -1.65, 0]] }
    return { scene, bornes: { x0: -7.3, x1: 7.3, z0: -5.3, z1: 5.3 }, obstacles, spawn: { x: 0, z: 4.4 }, sortie: { x: 0, z: 5.0 }, etage: 0 }
  }

  // Immeuble Les Verrières : hall et appartement visitable
  const x0 = -6.6, x1 = 6.6, z0 = -5.3, z1 = 5.3, h = 3.4
  sol(6.2, 4.6, 2.85, 'paves', '#d9d2c6')
  sol(12.6, 5.6, -2.5, 'parquet')
  boite(scene, 13.4, h, 0.3, 0, h / 2, z0 - 0.15, '#efe6d8', { cast: false })
  boite(scene, 0.3, h, 10.8, x0 - 0.15, h / 2, 0, '#efe6d8', { cast: false })
  boite(scene, 0.3, h, 10.8, x1 + 0.15, h / 2, 0, '#efe6d8', { cast: false })
  boite(scene, 4.4, h, 0.24, -4.2, h / 2, 0.35, '#e2d6c4', { cast: false })
  boite(scene, 4.4, h, 0.24, 4.2, h / 2, 0.35, '#e2d6c4', { cast: false })
  boite(scene, 4.0, 0.3, 0.28, 0, 2.95, 0.35, '#c9bba6', { cast: false })
  // Hall : boîtes aux lettres, ascenseur, plantes
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) boite(scene, 0.34, 0.3, 0.16, -5.4 + i * 0.4, 1.2 + j * 0.36, 2.2, '#b7c0c8', { cast: false })
  boite(scene, 1.5, 2.3, 0.16, 4.6, 1.15, 4.95, '#8b98a5')
  boite(scene, 0.5, 0.08, 0.05, 4.35, 1.15, 4.86, '#dfe7ee', { bas: true })
  panneau(scene, 'LES VERRIÈRES · HALL', 3.2, 0.55, 0, 2.72, 0.52, { bg: '#5c3a2c', fg: '#fff1df', size: 40 })
  plante(-5.8, 4.7, 0.9)
  // Appartement : séjour, coin cuisine, table
  boite(scene, 5.6, 0.05, 3.9, 0.2, 0.025, 2.75, '#c9beaa', { bas: true })
  boite(scene, 2.5, 0.72, 0.95, -2.9, 0.46, -2.35, '#4f7cac')
  boite(scene, 2.5, 0.55, 0.22, -2.9, 0.95, -2.78, '#5f8ec0')
  for (const cx of [-3.75, -2.1]) boite(scene, 0.5, 0.4, 0.14, cx, 0.82, -2.66, '#e9e2d4', { cast: false })
  boite(scene, 1.5, 0.08, 0.8, -2.9, 0.44, -1.0, '#8a6a4a')
  for (const lx of [-0.6, 0.6]) boite(scene, 0.08, 0.42, 0.65, -2.9 + lx, 0.22, -1.0, '#5c4632', { cast: false })
  plan(scene, 3.2, 2.2, -2.9, 0.05, -1.5, '#b96a55', { rotX: -Math.PI / 2 })
  boite(scene, 2.6, 0.55, 0.5, -2.9, 0.32, -4.75, '#5c4632')
  boite(scene, 2.4, 1.35, 0.1, -2.9, 1.42, -4.85, '#121a22')
  boite(scene, 2.15, 1.1, 0.03, -2.9, 1.42, -4.79, '#7fc6e8', { bas: true })
  boite(scene, 0.34, 2.05, 2.1, 6.0, 1.02, -4.1, '#c9d2d9')
  boite(scene, 0.36, 0.55, 2.12, 6.0, 1.05, -4.1, '#8b98a5', { bas: true })
  boite(scene, 3.0, 0.9, 0.62, 2.9, 0.46, -4.85, '#6b8e6f')
  boite(scene, 3.1, 0.1, 0.72, 2.9, 0.95, -4.85, '#e9e2d4')
  boite(scene, 0.7, 0.5, 0.5, 4.1, 1.25, -4.85, '#3a3f45', { cast: false })
  boite(scene, 1.7, 0.08, 0.95, 2.9, 0.76, -2.25, '#a9743f')
  for (const lx of [-0.65, 0.65]) boite(scene, 0.09, 0.72, 0.8, 2.9 + lx, 0.38, -2.25, '#5c4632', { cast: false })
  chaise(1.6, -2.25, Math.PI / 2, '#8a5a3a'); chaise(4.2, -2.25, -Math.PI / 2, '#8a5a3a')
  boite(scene, 1.5, 1.9, 0.35, -0.2, 1.05, -4.95, '#8a6a4a')
  for (let i = 0; i < 3; i++) boite(scene, 1.3, 0.06, 0.25, -0.2, 0.6 + i * 0.45, -4.9, '#d9c8ae', { cast: false })
  // Fenêtre lumineuse sur le mur gauche
  plan(scene, 2.3, 1.6, x0 + 0.02, 1.9, -2.2, '#bfe3ff', { rotY: Math.PI / 2 })
  boite(scene, 0.08, 1.8, 2.5, x0 + 0.05, 1.9, -2.2, '#d8cdbb', { cast: false })
  plan(scene, 1.9, 1.2, x0 + 0.09, 1.9, -2.2, '#8fd0ff', { rotY: Math.PI / 2 })
  plante(0.6, -0.6, 0.9); plante(5.6, 4.6, 0.95)
  boite(scene, 3.0, 0.05, 0.95, 0, 0.03, 4.75, '#2e7d7a', { bas: true })
  scene.add(new T.PointLight('#ffe9c4', 24, 24, 1.7).translateY(3.0))
  const obstacles = [
    { x0: -4.2, x1: -1.6, z0: -2.85, z1: -1.8 }, // canapé
    { x0: -3.7, x1: -2.1, z0: -1.42, z1: -0.58 }, // table basse
    { x0: 1.3, x1: 4.5, z0: -3.4, z1: -1.8 }, // table à manger
    { x0: 4.4, x1: 6.3, z0: -5.0, z1: -3.1 }, // cuisine
    { x0: -4.3, x1: -1.5, z0: -5.1, z1: -4.35 }, // meuble TV
    { x0: -5.9, x1: -4.2, z0: 1.95, z1: 2.45 }, // boîtes aux lettres
    { x0: 3.7, x1: 5.5, z0: 4.6, z1: 5.2 }, // ascenseur
  ]
  scene.userData.npcSlots = { repos: [[-2.6, -1.2, 0.4], [3.2, -1.15, -0.5], [-4.9, 1.4, 0.5]] }
  return { scene, bornes: { x0: -6.0, x1: 6.0, z0: -4.6, z1: 4.6 }, obstacles, spawn: { x: 0, z: 3.9 }, sortie: { x: 0, z: 4.65 }, etage: 1 }
}
