// STARNET City · quartier 1 : construction de la scène extérieure 3D à partir de l'instantané serveur.
// Décors, bâtiments, tram, chantier : tout est dit par les données du serveur (simulé / réel).
import * as T from './three.js'

export function construireExterieur(outils, snapshot, opts = {}) {
  const { haute, mobile, boite, cylindre, plan, panneau, textureMotif, lambert, bas, geoBox, geoCyl, geoIco, geoSphere, geoPlane } = outils
  const scene = new T.Scene()
  scene.background = new T.Color('#cfe6fb')
  scene.fog = new T.Fog('#dcecff', mobile ? 58 : 74, mobile ? 140 : 185)

  // ── Ciel, soleil, nuages ──────────────────────────────────────────────────
  {
    const c = document.createElement('canvas'); c.width = 16; c.height = 256
    const x = c.getContext('2d')
    const g = x.createLinearGradient(0, 0, 0, 256)
    g.addColorStop(0, '#3b86d8'); g.addColorStop(0.45, '#7dbcf2'); g.addColorStop(0.72, '#cfe9ff'); g.addColorStop(1, '#f3ecd9')
    x.fillStyle = g; x.fillRect(0, 0, 16, 256)
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace
    const ciel = new T.Mesh(new T.SphereGeometry(200, 20, 14), new T.MeshBasicMaterial({ map: tex, side: T.BackSide, fog: false, depthWrite: false, toneMapped: false }))
    scene.add(ciel)
    // Soleil : halo doux
    const cs = document.createElement('canvas'); cs.width = 128; cs.height = 128
    const xs = cs.getContext('2d')
    const gs = xs.createRadialGradient(64, 64, 4, 64, 64, 64)
    gs.addColorStop(0, 'rgba(255,250,225,1)'); gs.addColorStop(0.35, 'rgba(255,238,180,0.85)'); gs.addColorStop(1, 'rgba(255,238,180,0)')
    xs.fillStyle = gs; xs.fillRect(0, 0, 128, 128)
    const ts = new T.CanvasTexture(cs); ts.colorSpace = T.SRGBColorSpace
    const soleil = new T.Sprite(new T.SpriteMaterial({ map: ts, transparent: true, fog: false, depthWrite: false, toneMapped: false }))
    soleil.position.set(85, 105, -90); soleil.scale.set(34, 34, 1); scene.add(soleil)
    // Nuages
    const nbNuages = mobile ? 3 : 6
    const matNuage = new T.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: 0.92 })
    const posNuages = [[-70, 52, -80, 16], [30, 62, -110, 22], [95, 55, -40, 18], [-100, 48, 20, 14], [10, 70, 60, 20], [80, 58, 105, 16]]
    for (let i = 0; i < nbNuages; i++) {
      const [x0, y0, z0, s0] = posNuages[i]
      const g2 = new T.Group()
      for (let k = 0; k < 5; k++) {
        const m = new T.Mesh(geoSphere, matNuage)
        m.scale.set(s0 * (0.9 + (k % 3) * 0.25), s0 * 0.32, s0 * 0.55)
        m.position.set((k - 2) * s0 * 0.42, (k % 2) * 0.6, 0)
        g2.add(m)
      }
      g2.position.set(x0, y0, z0); g2.userData.x0 = x0; scene.add(g2)
      if (!scene.userData.nuages) scene.userData.nuages = []
      scene.userData.nuages.push(g2)
    }
  }

  // ── Lumières ──────────────────────────────────────────────────────────────
  const hemi = new T.HemisphereLight('#eef7ff', '#a89a7c', 1.3)
  scene.add(hemi)
  const soleilLum = new T.DirectionalLight('#fff4e0', 1.55)
  soleilLum.position.set(46, 62, 34)
  if (haute) {
    soleilLum.castShadow = true
    soleilLum.shadow.mapSize.set(2048, 2048)
    soleilLum.shadow.camera.left = -75; soleilLum.shadow.camera.right = 75
    soleilLum.shadow.camera.top = 75; soleilLum.shadow.camera.bottom = -75
    soleilLum.shadow.camera.near = 4; soleilLum.shadow.camera.far = 180
    soleilLum.shadow.bias = -0.0006
  }
  scene.add(soleilLum); scene.add(soleilLum.target)

  // ── Sols : pelouse, chaussées, trottoirs, place, parc ─────────────────────
  {
    const sol = plan(scene, 240, 210, 0, -0.03, -2, '#b4c79f', { rotX: -Math.PI / 2 })
    sol.receiveShadow = haute
    for (const r of snapshot.rues.chaussees) {
      const m = plan(scene, r.x1 - r.x0, r.z1 - r.z0, (r.x0 + r.x1) / 2, 0.0, (r.z0 + r.z1) / 2, '#3e4a57', { rotX: -Math.PI / 2 })
      m.receiveShadow = haute
    }
    for (const s of snapshot.rues.trottoirs) {
      boite(scene, s.x1 - s.x0, 0.14, s.z1 - s.z0, (s.x0 + s.x1) / 2, 0.05, (s.z0 + s.z1) / 2, '#d9d5cb', { cast: false })
    }
    // Passages piétons (zébras) aux deux traversées de l'avenue.
    for (const p of snapshot.rues.passages || []) {
      for (let z = -3.6; z <= 3.6; z += 1.02) boite(scene, 3.0, 0.025, 0.54, p.x, 0.035, z, '#f4f1e8', { bas: true })
    }
    // Lignes discontinues des voies.
    const tirets = []
    for (let x = -50; x <= 58; x += 4.2) { tirets.push([x, -2.7], [x, 2.7]) }
    for (let z = -40; z <= -10; z += 4.2) tirets.push([16, z])
    const inst = new T.InstancedMesh(geoBox, bas('#efeadd'), tirets.length)
    const d = new T.Object3D()
    tirets.forEach(([x, z], i) => { d.position.set(x, 0.035, z); d.rotation.set(0, 0, 0); d.scale.set(1.7, 0.02, 0.11); d.updateMatrix(); inst.setMatrixAt(i, d.matrix) })
    inst.instanceMatrix.needsUpdate = true; scene.add(inst)
    // Rails du tram, traverses et caténaires.
    for (const z of [-0.56, 0.56]) boite(scene, 78, 0.07, 0.1, -7, 0.075, z, '#5c6672', { cast: false })
    const nbT = 49
    const traverses = new T.InstancedMesh(geoBox, lambert('#8b8274'), nbT)
    for (let i = 0; i < nbT; i++) {
      d.position.set(-46 + i * 1.62, 0.045, 0); d.scale.set(0.2, 0.05, 1.72); d.updateMatrix(); traverses.setMatrixAt(i, d.matrix)
    }
    traverses.instanceMatrix.needsUpdate = true; scene.add(traverses)
    for (const x of [-44, -18, 8, 30]) {
      cylindre(scene, 0.09, 5.8, x, 2.95, -5.15, '#4a5666')
      boite(scene, 0.09, 0.09, 5.2, x, 5.86, -2.55, '#4a5666', { cast: false })
    }
    boite(scene, 78, 0.035, 0.035, -7, 5.62, 0, '#566270', { cast: false })
    // Place STARNET : dallage, fontaine, bancs, arbres.
    const pl = snapshot.rues.place
    boite(scene, pl.x1 - pl.x0, 0.14, pl.z1 - pl.z0, (pl.x0 + pl.x1) / 2, 0.05, (pl.z0 + pl.z1) / 2, '#e6ddcc', { cast: false })
    const dalles = new T.Mesh(new T.PlaneGeometry(pl.x1 - pl.x0 - 0.4, pl.z1 - pl.z0 - 0.4), new T.MeshLambertMaterial({ map: textureMotif('dalles') }))
    dalles.material.map.repeat.set(12, 9)
    dalles.rotation.x = -Math.PI / 2; dalles.position.set((pl.x0 + pl.x1) / 2, 0.13, (pl.z0 + pl.z1) / 2); dalles.receiveShadow = haute; scene.add(dalles)
    // Fontaine
    const fx = -9, fz = 22
    cylindre(scene, 2.7, 0.55, fx, 0.42, fz, '#cfd6dc')
    cylindre(scene, 2.35, 0.5, fx, 0.52, fz, '#7fc6e8', { bas: true })
    cylindre(scene, 0.34, 1.5, fx, 1.2, fz, '#cdd5dc')
    cylindre(scene, 1.0, 0.16, fx, 2.0, fz, '#d8dfe4')
    cylindre(scene, 0.75, 0.1, fx, 2.08, fz, '#8fd0ef', { bas: true })
    const jet = cylindre(scene, 0.07, 1.1, fx, 2.65, fz, '#bfe7fa', { bas: true, mat: { transparent: true, opacity: 0.85 } })
    scene.userData.jet = jet
    // Bancs autour de la place
    for (const [bx, bz, ry] of [[-16, 16, 0.3], [-2, 17.5, -0.4], [2, 27, 1.2], [-19, 29, -0.8]]) {
      const g = new T.Group()
      boite(g, 2.1, 0.12, 0.55, 0, 0.52, 0, '#a9743f')
      boite(g, 2.1, 0.55, 0.12, 0, 0.82, -0.25, '#a9743f')
      boite(g, 0.12, 0.5, 0.5, -0.85, 0.27, 0, '#5e6670', { cast: false })
      boite(g, 0.12, 0.5, 0.5, 0.85, 0.27, 0, '#5e6670', { cast: false })
      g.position.set(bx, 0.12, bz); g.rotation.y = ry; scene.add(g)
    }
    // Parc à l'est de la rue commerçante
    const pk = snapshot.rues.parc
    plan(scene, pk.x1 - pk.x0, pk.z1 - pk.z0, (pk.x0 + pk.x1) / 2, 0.03, (pk.z0 + pk.z1) / 2, '#9ec98c', { rotX: -Math.PI / 2 })
    plan(scene, 3.0, pk.z1 - pk.z0 - 4, (pk.x0 + pk.x1) / 2, 0.045, (pk.z0 + pk.z1) / 2, '#e4d8bf', { rotX: -Math.PI / 2 })
  }

  // ── Arbres, lampadaires, mobilier ─────────────────────────────────────────
  {
    const arbres = [
      [-24, 14, 1.0], [-25, 27, 1.15], [-18, 33, 1.0], [-3, 33, 1.1], [3, 29, 0.9], [-31, 18, 1.05], [-33, 30, 0.95],
      [48, 15, 1.0], [55, 14, 1.1], [58, 20, 0.95], [50, 24, 1.05], [56, 29, 1.15], [48, 33, 0.95], [59, 34, 1.0],
      [-55, 12, 1.0], [-57, 25, 1.1], [-50, 34, 0.95], [-40, 13, 1.0], [-42, 27, 1.05], [-48, 38, 0.9],
      [-55, -36, 1.05], [-57, -20, 0.95], [63, -36, 1.0], [62, 14, 1.0], [-30, -40, 1.0], [44, -39, 1.0],
    ].slice(0, mobile ? 18 : 26)
    const d = new T.Object3D()
    const troncs = new T.InstancedMesh(geoCyl, lambert('#7b5a3c'), arbres.length)
    const feuilles = new T.InstancedMesh(geoIco, lambert('#5da34d'), arbres.length)
    const feuilles2 = new T.InstancedMesh(geoIco, lambert('#79bd62'), arbres.length)
    arbres.forEach(([x, z, s], i) => {
      d.position.set(x, 1.15 * s, z); d.rotation.set(0, 0, 0); d.scale.set(0.3 * s, 2.3 * s, 0.3 * s); d.updateMatrix(); troncs.setMatrixAt(i, d.matrix)
      d.position.set(x, 3.35 * s, z); d.scale.set(3.8 * s, 3.3 * s, 3.8 * s); d.updateMatrix(); feuilles.setMatrixAt(i, d.matrix)
      d.position.set(x + 0.55 * s, 4.35 * s, z - 0.3 * s); d.scale.set(2.4 * s, 2.2 * s, 2.4 * s); d.updateMatrix(); feuilles2.setMatrixAt(i, d.matrix)
    })
    for (const m of [troncs, feuilles, feuilles2]) { m.instanceMatrix.needsUpdate = true; if (haute) m.castShadow = true; scene.add(m) }
    // Lampadaires
    const lampes = []
    for (const x of [-48, -30, -12, 6, 24, 42, 58]) lampes.push([x, -7.1])
    for (const x of [-40, -22, -4, 14, 32, 50]) lampes.push([x, 7.1])
    const poles = new T.InstancedMesh(geoCyl, lambert('#3d4a58'), lampes.length)
    const tetes = new T.InstancedMesh(geoSphere, bas('#fff0c2'), lampes.length)
    lampes.forEach(([x, z], i) => {
      d.position.set(x, 2.7, z); d.scale.set(0.12, 5.2, 0.12); d.updateMatrix(); poles.setMatrixAt(i, d.matrix)
      d.position.set(x, 5.35, z); d.scale.set(0.5, 0.32, 0.5); d.updateMatrix(); tetes.setMatrixAt(i, d.matrix)
    })
    poles.instanceMatrix.needsUpdate = true; tetes.instanceMatrix.needsUpdate = true
    if (haute) poles.castShadow = true
    scene.add(poles); scene.add(tetes)
    // Terrasse du café : tables, chaises, parasols
    const terrasse = new T.Group()
    for (const [tx, tz, parasol] of [[14.2, 9.4, true], [17.6, 9.4, false], [21.2, 9.4, true], [24.4, 9.4, false]]) {
      cylindre(terrasse, 0.62, 0.06, tx, 0.98, tz, '#f4ede0')
      cylindre(terrasse, 0.07, 0.95, tx, 0.5, tz, '#5c6672', { cast: false })
      for (const [dx, dz] of [[-0.95, 0], [0.95, 0]]) {
        boite(terrasse, 0.42, 0.08, 0.42, tx + dx, 0.64, tz + dz, '#b9804a')
        boite(terrasse, 0.42, 0.5, 0.08, tx + dx + (dx > 0 ? 0.19 : -0.19), 0.9, tz + dz, '#b9804a')
        boite(terrasse, 0.07, 0.55, 0.07, tx + dx, 0.36, tz + dz, '#4f5964', { cast: false })
      }
      if (parasol) {
        cylindre(terrasse, 0.05, 2.5, tx, 1.45, tz, '#5a4632', { cast: false })
        const c = document.createElement('canvas'); c.width = 64; c.height = 64
        const x = c.getContext('2d'); x.fillStyle = '#c9463e'; x.fillRect(0, 0, 32, 64); x.fillStyle = '#f6ead6'; x.fillRect(32, 0, 32, 64)
        const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace
        const cone = new T.Mesh(new T.ConeGeometry(1.65, 0.7, 10), new T.MeshLambertMaterial({ map: tex }))
        cone.position.set(tx, 2.85, tz); if (haute) cone.castShadow = true; terrasse.add(cone)
      }
    }
    scene.add(terrasse)
  }

  // ── Bâtiments ─────────────────────────────────────────────────────────────
  const obstacles = []
  const ancres = new Map()
  const W = (b, lx) => lx

  function grilleFenetres(parent, { face, largeur, hauteur, colonnes, lignes, y0, marge = 0.16, profZ = 0.07, profX = 0.07, couleurs = ['#8fc4e8', '#6fa9d4', '#a9d6f2'] }) {
    const n = colonnes * lignes
    if (n <= 0) return
    const geo = new T.PlaneGeometry(1, 1)
    const mat = new T.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })
    const mesh = new T.InstancedMesh(geo, mat, n)
    const d = new T.Object3D()
    const col = new T.Color()
    let i = 0
    const fw = largeur * (1 - marge * 2) / colonnes
    const fh = hauteur / lignes
    let rx = 0, ry = 0, px = 0, pz = 0
    if (face === 'sud') { ry = 0; pz = profZ + 0.07 }
    else if (face === 'nord') { ry = Math.PI; pz = -(profZ + 0.07) }
    else if (face === 'est') { ry = Math.PI / 2; px = profX + 0.07 }
    else { ry = -Math.PI / 2; px = -(profX + 0.07) }
    for (let l = 0; l < lignes; l++) {
      for (let c = 0; c < colonnes; c++) {
        const u = -largeur / 2 + largeur * marge + fw * (c + 0.5)
        const y = y0 + fh * (l + 0.5)
        let x = 0, z = 0
        if (face === 'sud') { x = u; z = pz }
        else if (face === 'nord') { x = -u; z = pz }
        else if (face === 'est') { x = px; z = -u }
        else { x = px; z = u }
        d.position.set(x, y, z); d.rotation.set(0, ry, 0); d.scale.set(fw * 0.62, fh * 0.56, 1); d.updateMatrix()
        mesh.setMatrixAt(i, d.matrix)
        col.set(couleurs[(c * 3 + l * 5) % couleurs.length]); mesh.setColorAt(i, col)
        i++
      }
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    parent.add(mesh)
  }

  function batiment(b) {
    const g = new T.Group()
    g.userData.pick = { type: 'batiment', id: b.id }
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2
    const w = b.x1 - b.x0, d = b.z1 - b.z0, h = b.hauteur || 1
    g.position.set(cx, 0, cz)
    const ex = b.entree.x - cx, ez = b.entree.z - cz
    const sud = b.z0 > 0 // bâtiment au sud de l'avenue : façade vers le nord (z-)
    const facadeZ = sud ? -d / 2 : d / 2
    const facadeRot = sud ? Math.PI : 0
    obstacles.push({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 })
    const ancreY = { starnet: 16.5, immeuble: 14.5, cafe: 8.4, commerce: 8.4, depot: 10.6, station: 4.3, terrain: 5.8 }[b.id] ?? (h + 2.6)
    ancres.set('batiment:' + b.id, { x: cx, y: ancreY, z: b.id === 'starnet' || b.id === 'immeuble' || b.id === 'depot' ? cz + d * 0.28 : cz })

    if (b.type === 'siege') {
      // Base vitrée + tour en retrait
      boite(g, w, 4.6, d, 0, 2.3, 0, b.couleurBase || '#34536f')
      boite(g, w + 0.3, 0.35, d + 0.3, 0, 4.75, 0, '#22384d')
      const tw = w * 0.8, td = d * 0.72, th = h - 4.6
      boite(g, tw, th, td, -w * 0.05, 4.9 + th / 2, -0.5, b.couleur || '#dbe7f0')
      boite(g, tw + 0.2, 0.4, td + 0.2, -w * 0.05, 4.9 + th + 0.2, -0.5, '#9fb4c6')
      // Bandes vitrées de la base
      grilleFenetres(g, { face: sud ? 'nord' : 'sud', largeur: w, hauteur: 3.0, colonnes: 12, lignes: 2, y0: 0.9, profZ: d / 2 })
      grilleFenetres(g, { face: 'ouest', largeur: d, hauteur: 3.0, colonnes: 5, lignes: 2, y0: 0.9, profX: w / 2 })
      grilleFenetres(g, { face: 'est', largeur: d, hauteur: 3.0, colonnes: 5, lignes: 2, y0: 0.9, profX: w / 2 })
      // Tour : fenêtres sur quatre faces
      const tz = -0.5, tx = -w * 0.05
      for (const face of ['sud', 'nord', 'est', 'ouest']) {
        const larg = face === 'est' || face === 'ouest' ? td : tw
        const grp = new T.Group(); grp.position.set(tx, 0, tz)
        grilleFenetres(grp, { face, largeur: larg, hauteur: th - 1.2, colonnes: face === 'est' || face === 'ouest' ? 5 : 7, lignes: 5, y0: 5.6, profZ: td / 2, profX: tw / 2 })
        g.add(grp)
      }
      // Entrée : auvent, piliers, porte, marches, enseigne
      boite(g, 6.0, 0.22, 2.8, ex, 3.3, facadeZ + (sud ? -1.3 : 1.3), '#22384d')
      boite(g, 0.22, 3.3, 0.22, ex - 2.8, 1.65, facadeZ + (sud ? -2.5 : 2.5), '#cfdae2')
      boite(g, 0.22, 3.3, 0.22, ex + 2.8, 1.65, facadeZ + (sud ? -2.5 : 2.5), '#cfdae2')
      boite(g, 2.6, 2.8, 0.16, ex, 1.4, facadeZ + (sud ? -0.1 : 0.1), '#7fb6d9', { bas: true })
      boite(g, 3.4, 0.16, 1.2, ex, 0.08, facadeZ + (sud ? -0.7 : 0.7), '#c8cfd4', { cast: false })
      panneau(g, 'STARNET', 5.6, 1.2, ex + 2.1, 4.05, facadeZ + (sud ? -0.12 : 0.12), { rotY: facadeRot, bg: '#0c2f52', fg: '#f2f9ff', sub: 'SIÈGE · QUARTIER 1', size: 64 })
      // Toit : antenne et caisson
      boite(g, 2.4, 1.1, 2.0, tx + 1.5, 4.9 + th + 0.9, tz, '#b9c8d4')
      cylindre(g, 0.08, 4.2, tx - 1.5, 4.9 + th + 2.1, tz, '#c9d4dc', { cast: false })
      boite(g, 0.5, 0.5, 0.5, tx - 1.5, 4.9 + th + 4.3, tz, '#e26d5a', { bas: true })
    } else if (b.type === 'logement') {
      boite(g, w, h, d, 0, h / 2, 0, b.couleur || '#cf9873')
      boite(g, w + 0.4, 0.5, d + 0.4, 0, h + 0.2, 0, b.toit || '#8b5e4a')
      // Bandeau de base plus clair
      boite(g, w + 0.1, 3.0, d + 0.1, 0, 1.5, 0, '#e2b48e')
      grilleFenetres(g, { face: 'sud', largeur: w, hauteur: h - 5.6, colonnes: 5, lignes: 4, y0: 4.4, profZ: d / 2 })
      grilleFenetres(g, { face: 'nord', largeur: w, hauteur: h - 3.4, colonnes: 5, lignes: 5, y0: 2.0, profZ: d / 2 })
      grilleFenetres(g, { face: 'est', largeur: d, hauteur: h - 5.6, colonnes: 4, lignes: 4, y0: 4.4, profX: w / 2 })
      grilleFenetres(g, { face: 'ouest', largeur: d, hauteur: h - 5.6, colonnes: 4, lignes: 4, y0: 4.4, profX: w / 2 })
      // Balcons sur la façade avenue
      for (let etage = 0; etage < 4; etage++) {
        for (const bx of [-w * 0.3, 0, w * 0.3]) {
          const y = 4.2 + etage * 3.65
          boite(g, 3.0, 0.16, 1.05, bx, y, d / 2 + 0.5, '#e9d6c3')
          boite(g, 3.0, 0.6, 0.07, bx, y + 0.38, d / 2 + 1.0, '#6f7d8a', { bas: true, mat: { transparent: true, opacity: 0.75 } })
        }
      }
      boite(g, 2.8, 2.9, 0.16, ex, 1.45, d / 2 + 0.08, '#5e4636')
      boite(g, 4.0, 0.24, 1.6, ex, 3.15, d / 2 + 0.8, '#8b5e4a')
      panneau(g, 'LES VERRIÈRES', 7.6, 1.05, ex, 3.85, d / 2 + 0.12, { bg: '#5c3a2c', fg: '#fff1df', size: 54 })
    } else if (b.type === 'cafe') {
      boite(g, w, h, d, 0, h / 2, 0, b.couleur || '#f0d2ae')
      boite(g, w + 0.3, 0.4, d + 0.3, 0, h + 0.15, 0, b.toit || '#b65a4a')
      // Vitrines côté avenue (nord) et fenêtres sur les autres façades
      boite(g, w * 0.62, 2.2, 0.12, -w * 0.08, 1.45, -d / 2 - 0.08, '#8fc4e8', { bas: true })
      boite(g, w * 0.22, 2.6, 0.16, ex, 1.3, -d / 2 - 0.1, '#6e3f2c')
      grilleFenetres(g, { face: 'ouest', largeur: d, hauteur: 4.6, colonnes: 3, lignes: 2, y0: 1.2, profX: w / 2 })
      grilleFenetres(g, { face: 'est', largeur: d, hauteur: 4.6, colonnes: 3, lignes: 2, y0: 1.2, profX: w / 2 })
      grilleFenetres(g, { face: 'sud', largeur: w, hauteur: 4.6, colonnes: 4, lignes: 2, y0: 1.2, profZ: d / 2 })
      // Auvent rayé
      const c = document.createElement('canvas'); c.width = 64; c.height = 32
      const x = c.getContext('2d'); for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#f6ead6' : '#c9463e'; x.fillRect(i * 8, 0, 8, 32) }
      const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace
      const auvent = new T.Mesh(new T.BoxGeometry(w * 0.86, 0.14, 2.0), new T.MeshLambertMaterial({ map: tex }))
      auvent.position.set(0, 3.25, -d / 2 - 0.95); auvent.rotation.x = 0.22; if (haute) auvent.castShadow = true; g.add(auvent)
      panneau(g, 'CAFÉ LE COMPTOIR', 8.4, 1.15, 0, 4.35, -d / 2 - 0.1, { rotY: Math.PI, bg: '#7a1f1f', fg: '#fff4e2', sub: 'SIMULÉ · 07:00–19:00', size: 52 })
      boite(g, 1.3, 0.9, 1.1, w * 0.28, h + 0.8, d * 0.15, '#b9b2a8')
    } else if (b.type === 'commerce') {
      boite(g, w, h, d, 0, h / 2, 0, b.couleur || '#e6c49a')
      boite(g, w + 0.3, 0.45, d + 0.3, 0, h + 0.18, 0, b.toit || '#7a6350')
      boite(g, w * 0.66, 2.3, 0.12, -w * 0.05, 1.5, -d / 2 - 0.08, '#a9d6f2', { bas: true })
      boite(g, 2.2, 2.7, 0.16, ex, 1.35, -d / 2 - 0.1, '#5b4a3a')
      boite(g, w * 0.8, 0.2, 1.7, 0, 3.2, -d / 2 - 0.8, '#2e7d7a')
      panneau(g, 'MAISON LUMEN', 7.4, 1.1, 0, 4.15, -d / 2 - 0.1, { rotY: Math.PI, bg: '#1f4b4a', fg: '#f4fffd', sub: 'INTÉRIEUR FERMÉ · PHASE 1', size: 50 })
      grilleFenetres(g, { face: 'sud', largeur: w, hauteur: 4.2, colonnes: 4, lignes: 1, y0: 3.8, profZ: d / 2 })
      grilleFenetres(g, { face: 'est', largeur: d, hauteur: 3.0, colonnes: 3, lignes: 1, y0: 4.4, profX: w / 2 })
      grilleFenetres(g, { face: 'ouest', largeur: d, hauteur: 3.0, colonnes: 3, lignes: 1, y0: 4.4, profX: w / 2 })
    } else if (b.type === 'depot') {
      boite(g, w, 6.8, d, 0, 3.4, 0, b.couleur || '#8fa3b8')
      boite(g, w + 0.5, 0.55, d + 0.5, 0, 7.05, 0, b.toit || '#5d6f82')
      boite(g, 6.4, 4.6, 0.14, ex, 2.3, d / 2 + 0.09, '#44566a')
      for (const rx of [-w * 0.36, -w * 0.2, w * 0.2, w * 0.36]) boite(g, 0.16, 6.2, 0.1, rx, 3.2, d / 2 + 0.06, '#71869a', { cast: false })
      cylindre(g, 0.55, 1.6, -w * 0.3, 8.0, -d * 0.2, '#6f8396')
      cylindre(g, 0.55, 1.6, -w * 0.15, 8.0, -d * 0.2, '#6f8396')
      grilleFenetres(g, { face: 'sud', largeur: w, hauteur: 1.5, colonnes: 5, lignes: 1, y0: 5.4, profZ: d / 2 })
      panneau(g, 'DÉPÔT T1', 6.2, 1.15, ex, 7.7, d / 2 + 0.35, { bg: '#0e2a3d', fg: '#dff3ff', sub: 'FERMÉ AU PUBLIC', size: 56 })
    } else if (b.type === 'station') {
      // Abri ouvert : toit, poteaux, panneau, banc
      boite(g, w, 0.24, d, 0, 3.05, 0, '#476b8a')
      for (const px of [-w / 2 + 0.5, w / 2 - 0.5]) for (const pz of [-d / 2 + 0.4, d / 2 - 0.4]) boite(g, 0.16, 3.0, 0.16, px, 1.5, pz, '#d7e1e8')
      boite(g, w - 1.0, 1.5, 0.1, 0, 1.95, -d / 2 + 0.15, '#9ad0f0', { bas: true, mat: { transparent: true, opacity: 0.7 } })
      boite(g, 3.4, 0.12, 0.5, 0, 0.62, -d / 2 + 0.55, '#b9804a')
      boite(g, 0.1, 0.55, 0.45, -1.5, 0.33, -d / 2 + 0.55, '#4f5964', { cast: false })
      boite(g, 0.1, 0.55, 0.45, 1.5, 0.33, -d / 2 + 0.55, '#4f5964', { cast: false })
      panneau(g, 'STATION T1', 4.8, 1.0, 0, 3.65, 0, { bg: '#123d5c', fg: '#eaf7ff', sub: 'DÉPÔT ↔ RUE COMMERÇANTE', size: 54 })
      panneau(g, 'T1 · 4 arrêts · capacité 24', 4.4, 0.7, 0, 1.85, d / 2 - 0.2, { bg: '#f2f6f8', fg: '#0f2a3d', size: 34 })
    } else if (b.type === 'terrain') {
      // Le terrain et le chantier sont construits plus bas (fence + groupes dynamiques).
    }
    scene.add(g)
    return g
  }
  for (const b of snapshot.batiments) batiment(b)

  // ── Chantier : clôture, grue, structure, annexe livrée ────────────────────
  const chantier = { travaux: new T.Group(), annexe: new T.Group(), niveaux: [], grue: null }
  {
    const b = snapshot.batiments.find(x => x.id === 'terrain')
    const x0 = b?.x0 ?? 46, x1 = b?.x1 ?? 60, z0 = b?.z0 ?? -32, z1 = b?.z1 ?? -12
    const sol = plan(scene, x1 - x0 - 0.6, z1 - z0 - 0.6, (x0 + x1) / 2, 0.02, (z0 + z1) / 2, '#c8b18a', { rotX: -Math.PI / 2 })
    sol.receiveShadow = haute
    // Clôture (portail ouvert au milieu de la façade sud)
    const poteaux = []
    for (let x = x0; x <= x1 + 0.01; x += 2.8) { poteaux.push([x, z0]); poteaux.push([x, z1]) }
    for (let z = z0; z <= z1 + 0.01; z += 2.8) { poteaux.push([x0, z]); poteaux.push([x1, z]) }
    for (const [x, z] of poteaux) boite(scene, 0.12, 1.9, 0.12, x, 0.95, z, '#5c6b78', { cast: false })
    for (const z of [z0, z1]) {
      for (const [a, c] of z === z1 ? [[x0, 50.5], [55.5, x1]] : [[x0, x1]]) {
        boite(scene, c - a, 0.09, 0.09, (a + c) / 2, 1.45, z, '#e8b13a', { bas: true })
        boite(scene, c - a, 0.09, 0.09, (a + c) / 2, 0.85, z, '#e8b13a', { bas: true })
      }
    }
    for (const x of [x0, x1]) for (const y of [1.45, 0.85]) boite(scene, 0.09, 0.09, z1 - z0, x, y, (z0 + z1) / 2, '#e8b13a', { bas: true })
    panneau(scene, 'TERRAIN CONSTRUCTIBLE', 6.6, 1.35, 50.5, 2.7, z1 + 0.15, { bg: '#3a2f1f', fg: '#ffe6b0', sub: 'PROJET ANNEXE STARNET · 12 POSTES', size: 44 })
    // Matériaux stockés
    boite(scene, 2.2, 0.5, 1.6, 48.2, 0.3, -14.2, '#b98d5c')
    boite(scene, 1.8, 0.45, 1.3, 48.4, 0.78, -14.0, '#caa274')
    cylindre(scene, 0.3, 3.4, 57.2, 0.45, -13.6, '#7d8b98', { rotX: Math.PI / 2 })
    cylindre(scene, 0.3, 3.4, 57.9, 0.45, -13.6, '#98a6b2', { rotX: Math.PI / 2 })

    // Groupe travaux (grue + structure en cours)
    const tr = chantier.travaux
    const grue = new T.Group(); grue.position.set(58.2, 0, -30.3)
    boite(grue, 0.55, 23, 0.55, 0, 11.5, 0, '#f2b705')
    for (let y = 2; y < 22; y += 2.4) boite(grue, 0.62, 0.12, 0.62, 0, y, 0, '#c8900a', { cast: false })
    boite(grue, 1.5, 1.3, 1.4, 0, 23.2, 0, '#e4a900')
    boite(grue, 15.5, 0.38, 0.5, -6.6, 23.4, 0, '#f2b705')
    boite(grue, 4.2, 0.4, 1.2, 3.0, 23.3, 0, '#e4a900')
    boite(grue, 1.3, 1.1, 1.1, 4.8, 22.6, 0, '#8f979e')
    boite(grue, 0.06, 9.5, 0.06, -13.6, 18.6, 0, '#3c4652', { cast: false })
    boite(grue, 0.5, 0.5, 0.5, -13.6, 13.6, 0, '#3c4652')
    tr.add(grue); chantier.grue = grue
    const base = new T.Group(); base.position.set(52.5, 0, -22)
    boite(base, 10.4, 0.5, 9.2, 0, 0.28, 0, '#b9b4a8')
    for (let i = 0; i < 3; i++) {
      const niveau = new T.Group(); niveau.position.set(0, 0.55 + i * 2.85, 0)
      boite(niveau, 9.8, 2.7, 8.6, 0, 1.35, 0, '#cfd3d0')
      for (const px of [-4.4, 0, 4.4]) for (const pz of [-3.8, 0, 3.8]) boite(niveau, 0.34, 2.7, 0.34, px, 1.35, pz, '#a9ada8', { cast: false })
      boite(niveau, 10.1, 0.16, 8.9, 0, 2.72, 0, '#9da29d', { cast: false })
      niveau.userData.baseY = niveau.position.y
      base.add(niveau); chantier.niveaux.push(niveau)
    }
    // Échafaudage
    for (const px of [-5.6, 5.6]) for (const pz of [-4.8, 0, 4.8]) boite(base, 0.09, 9.2, 0.09, px, 4.6, pz, '#8e9aa5', { cast: false })
    for (let y = 2.2; y <= 9; y += 2.2) { boite(base, 11.4, 0.08, 0.08, 0, y, 4.8, '#8e9aa5', { cast: false }); boite(base, 11.4, 0.08, 0.08, 0, y, -4.8, '#8e9aa5', { cast: false }) }
    tr.add(base); tr.visible = false; scene.add(tr)

    // Groupe annexe livrée
    const an = chantier.annexe
    const ab = new T.Group(); ab.position.set(52.5, 0, -22)
    boite(ab, 10.4, 9, 9.2, 0, 4.5, 0, '#dbe7f0')
    boite(ab, 10.4, 2.6, 9.25, 0, 1.3, 0, '#34536f')
    boite(ab, 10.8, 0.45, 9.6, 0, 9.2, 0, '#9fb4c6')
    grilleFenetres(ab, { face: 'sud', largeur: 10.4, hauteur: 5.2, colonnes: 5, lignes: 2, y0: 3.1, profZ: 4.6 })
    grilleFenetres(ab, { face: 'est', largeur: 9.2, hauteur: 5.2, colonnes: 4, lignes: 2, y0: 3.1, profX: 5.2 })
    grilleFenetres(ab, { face: 'ouest', largeur: 9.2, hauteur: 5.2, colonnes: 4, lignes: 2, y0: 3.1, profX: 5.2 })
    grilleFenetres(ab, { face: 'nord', largeur: 10.4, hauteur: 5.2, colonnes: 5, lignes: 2, y0: 3.1, profZ: 4.6 })
    boite(ab, 2.6, 2.8, 0.16, 0, 1.4, 4.63, '#7fb6d9', { bas: true })
    panneau(ab, 'ANNEXE STARNET', 7.2, 1.15, 0, 7.6, 4.7, { bg: '#0c2f52', fg: '#f2f9ff', sub: '12 POSTES · OUVERTE', size: 48 })
    an.add(ab); an.visible = false; scene.add(an)
    const anc = ancres.get('batiment:terrain'); if (anc) anc.y = 5.2
  }

  // ── Tram T1 (rame animée, cabine de conduite ouverte avec Lina) ───────────
  function creerTram() {
    const g = new T.Group()
    g.userData.pick = { type: 'tram', id: 'T1' }
    const creme = '#f4efe2', teal = '#1c8a8a'
    boite(g, 6.8, 2.15, 2.35, -0.9, 1.55, 0, creme)
    boite(g, 6.84, 0.5, 2.39, -0.9, 0.78, 0, teal)
    boite(g, 6.8, 0.22, 2.45, -0.9, 2.72, 0, '#d8d2c2')
    boite(g, 6.6, 0.16, 1.9, -0.9, 2.92, 0, '#b9b4a8')
    // Fenêtres latérales et pare-brise
    for (const z of [-1.19, 1.19]) {
      for (const wx of [-3.2, -1.7, -0.2, 1.3]) boite(g, 1.25, 0.85, 0.05, wx, 1.95, z, '#315d80', { cast: false })
      panneau(g, 'T1', 0.9, 0.5, -3.65, 2.38, z + (z > 0 ? 0.03 : -0.03), { rotY: z > 0 ? 0 : Math.PI, bg: '#0c3b4a', fg: '#eafcff', size: 70 })
    }
    boite(g, 0.06, 0.95, 1.9, 2.53, 1.95, 0, '#315d80', { bas: true })
    // Cabine de conduite ouverte (côté +X)
    boite(g, 1.9, 0.16, 2.1, 3.4, 0.5, 0, '#3a4a58')
    for (const z of [-1.06, 1.06]) boite(g, 1.9, 0.6, 0.08, 3.4, 0.86, z, creme)
    boite(g, 0.08, 0.8, 2.1, 4.3, 0.95, 0, creme)
    boite(g, 0.05, 0.35, 0.34, 4.35, 1.0, -0.62, '#fff3b0', { bas: true })
    boite(g, 0.05, 0.35, 0.34, 4.35, 1.0, 0.62, '#fff3b0', { bas: true })
    boite(g, 1.95, 0.15, 2.45, 3.4, 2.72, 0, teal)
    for (const px of [2.55, 4.25]) for (const pz of [-1.08, 1.08]) cylindre(g, 0.05, 2.1, px, 1.7, pz, '#d8d2c2', { cast: false })
    // Pantographe et roues
    boite(g, 0.05, 1.1, 0.05, -2.8, 3.35, 0, '#4a5560', { rotZ: 0.5, cast: false })
    boite(g, 0.05, 1.1, 0.05, -2.2, 3.35, 0, '#4a5560', { rotZ: -0.5, cast: false })
    boite(g, 1.1, 0.06, 0.9, -2.5, 3.92, 0, '#4a5560', { cast: false })
    for (const wx of [-3.0, -0.6, 1.8]) for (const wz of [-1.02, 1.02]) cylindre(g, 0.42, 0.26, wx, 0.44, wz, '#2e3742', { rotX: Math.PI / 2 })
    if (haute) for (const c of g.children) if (c.isMesh && c.material && c.material.isMeshLambertMaterial) c.castShadow = true
    const pick = new T.Mesh(geoBox, new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false }))
    pick.scale.set(8.8, 3.1, 2.7); pick.position.set(0.2, 1.6, 0); pick.userData.pick = { type: 'tram', id: 'T1' }
    g.add(pick)
    g.position.set(-20, 0.03, 0)
    scene.add(g)
    return g
  }
  const tramGroupe = creerTram()

  scene.userData.nuages = scene.userData.nuages || []
  return { scene, lumiere: { hemi, soleil: soleilLum }, obstacles, ancres, tramGroupe, linaSlot: { x: 3.45, y: 0.62, z: 0 }, chantier }
}
