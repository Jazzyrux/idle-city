import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

async function getEtat(db) {
  const r = await worker.fetch(new Request('https://local/api/truman/etat'), { DB: db })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'no-store')
  return r.json()
}
async function action(db, body) {
  const r = await worker.fetch(new Request('https://local/api/truman/action', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { DB: db })
  assert.equal(r.status, 200)
  return r.json()
}

test('Quartier 1 · instantané complet : bâtiments, PNJ déterministes, tram, café, agents réels', async () => {
  const DB = openDB(':memory:')
  const snap = await getEtat(DB)
  assert.equal(snap.ok, true)
  assert.match(snap.horloge.simTexte, /^Jour 1 · 10:00 \(simulé\)$/)
  assert.equal(snap.horloge.ouvertCafe, true)
  // Les sept lieux de la démonstration fondatrice.
  for (const id of ['depot', 'starnet', 'immeuble', 'terrain', 'station', 'cafe', 'boutique']) {
    assert.ok(snap.batiments.some(b => b.id === id), 'bâtiment ' + id)
  }
  assert.equal(snap.batiments.find(b => b.id === 'starnet').interieur, 'starnet')
  assert.equal(snap.batiments.find(b => b.id === 'boutique').interieur, null)
  // PNJ déterministes : mêmes données à deux lectures.
  const snap2 = await getEtat(DB)
  assert.deepEqual(snap.npcs.map(n => [n.id, n.metier, n.activite]), snap2.npcs.map(n => [n.id, n.metier, n.activite]))
  assert.equal(snap.npcs.length, 6)
  for (const metier of ['Conductrice du tram T1', 'Cuisinière du café', 'Agent d’accueil du siège STARNET', 'Ouvrier du chantier']) {
    assert.ok(snap.npcs.some(n => n.metier === metier), metier)
  }
  assert.ok(snap.npcs.every(n => n.nature === 'simule' && n.horaire.length >= 1))
  // Café : stock initial de cinq repas virtuels (spec §32.2).
  assert.equal(snap.cafe.stock, 5)
  assert.equal(snap.cafe.revenus, 0)
  assert.equal(snap.cafe.prix, 4.5)
  assert.equal(snap.chantier.statut, 'disponible')
  assert.equal(snap.chantier.budget, 5000)
  assert.equal(snap.chantier.reseau, 55)
})

test('Café §32.2 · cinq repas servis, le sixième attend, le réapprovisionnement sert la file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-truman-'))
  try {
    const DB = openDB(join(dir, 'ville.sqlite'))
    for (let i = 1; i <= 5; i++) {
      const out = await action(DB, { action: 'cafe.commander' })
      assert.equal(out.ok, true)
      assert.equal(out.resultat.servi, true, 'commande ' + i + ' servie')
      assert.equal(out.resultat.stock, 5 - i)
    }
    const six = await action(DB, { action: 'cafe.commander' })
    assert.equal(six.resultat.servi, false, 'la sixième commande n’est pas servie')
    assert.equal(six.resultat.attente, true)
    assert.equal(six.resultat.file, 1)
    const cafe = six.etat.cafe
    assert.equal(cafe.stock, 0)
    assert.equal(cafe.servis, 5)
    assert.equal(cafe.revenus, 22.5, 'revenus virtuels de 5 × 4,50 ₳')
    assert.equal(cafe.file, 1)
    // Aucun paiement réel : seuls des compteurs simulés changent.
    const etat = await getEtat(DB)
    assert.equal(etat.cafe.monnaie, '₳ virtuel')
    assert.equal(etat.cafe.nature, 'simule')
    // Le prochain réapprovisionnement virtuel sert d'abord la file d'attente.
    const base = etat.at
    await worker.trumanTick(DB, base + 13 * 60000)
    await new Promise(r => setTimeout(r, 20))
    const apres = await getEtat(DB)
    assert.ok(apres.cafe.servis >= 6, 'la commande en attente a été servie après réapprovisionnement')
    assert.ok(apres.cafe.revenus >= 27, 'six repas servis au total')
    const livraison = apres.journal.evenements.find(e => e.type === 'cafe.livraison' && e.nature === 'simule')
    assert.ok(livraison, 'livraison virtuelle journalisée')
    assert.ok(livraison.meta.servisFile >= 1, 'le réapprovisionnement sert d’abord la file d’attente')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Tram T1 §32.3 · la rame roule, dessert les quatre arrêts et ne dépasse jamais la capacité', async () => {
  const DB = openDB(':memory:')
  const snap = await getEtat(DB)
  assert.equal(snap.tram.ligne, 'T1')
  assert.equal(snap.tram.capacite, 24)
  assert.equal(snap.tram.arrets.length, 4)
  assert.equal(snap.tram.arrets[0].nom, 'Dépôt T1')
  assert.ok(snap.tram.arrets.some(a => a.nom === 'Station STARNET'))
  const total = 44
  let maxPassagers = 0, maxRefuses = 0, arretsVus = new Set(), xMin = Infinity, xMax = -Infinity
  // Deux tours complets à partir de 10:00 simulées (service de jour).
  for (let ms = 0; ms < total * 2000; ms += 250) {
    const e = worker.trumanTramEtat((36000 + ms / 1000) % 86400)
    assert.ok(e.passagers >= 0 && e.passagers <= e.capacite, 'capacité respectée : ' + e.passagers)
    assert.ok(e.x >= snap.tram.xMin - 0.01 && e.x <= snap.tram.xMax + 0.01)
    maxPassagers = Math.max(maxPassagers, e.passagers)
    maxRefuses = Math.max(maxRefuses, e.refuses)
    if (e.arretCourant) arretsVus.add(e.arretCourant)
    xMin = Math.min(xMin, e.x); xMax = Math.max(xMax, e.x)
  }
  assert.ok(arretsVus.size === 4, 'les quatre arrêts sont desservis : ' + [...arretsVus].join(', '))
  assert.ok(maxPassagers > 0, 'des voyageurs montent à bord')
  assert.ok(maxRefuses > 0, 'la capacité de 24 provoque des refus quand la rame est pleine')
  assert.ok(xMax - xMin > 70, 'la rame parcourt toute la ligne')
})

test('Chantier §32.4 · réseau insuffisant bloque avec cause, extension puis phases, capacité ajoutée une seule fois', async () => {
  const DB = openDB(':memory:')
  const bloque = await action(DB, { action: 'chantier.lancer' })
  assert.equal(bloque.resultat.ok, false)
  assert.match(bloque.resultat.raison, /Réseau d’énergie insuffisant : 55 % < 60 %/)
  assert.equal(bloque.etat.chantier.statut, 'disponible')
  const extension = await action(DB, { action: 'reseau.etendre' })
  assert.equal(extension.resultat.ok, true)
  assert.equal(extension.etat.chantier.reseau, 70)
  assert.equal(extension.etat.chantier.budget, 4200)
  const lance = await action(DB, { action: 'chantier.lancer' })
  assert.equal(lance.resultat.ok, true)
  assert.equal(lance.etat.chantier.statut, 'en_cours')
  assert.equal(lance.etat.chantier.budget, 200)
  const base = lance.etat.chantier.debut
  const milieu = await worker.trumanTick(DB, base + 65000)
  assert.equal(milieu.chantier.statut, 'en_cours')
  assert.equal(milieu.chantier.phasesEmises, 2, 'deux phases terminées sur quatre à 65 s')
  assert.equal(milieu.chantier.capaciteAjoutee, false, 'capacité pas encore ajoutée avant livraison')
  const finMonde = await worker.trumanTick(DB, base + 125000)
  assert.equal(finMonde.chantier.statut, 'livre')
  assert.equal(finMonde.chantier.capaciteAjoutee, true)
  await new Promise(r => setTimeout(r, 20))
  const fin = await getEtat(DB)
  assert.equal(fin.chantier.statut, 'livre')
  assert.equal(fin.chantier.progression, 1)
  assert.equal(fin.chantier.capaciteAjoutee, true)
  const evts = fin.journal.evenements.filter(e => e.type.startsWith('chantier.'))
  assert.equal(evts.length, 5, 'début + 4 phases jusqu’à la livraison')
  assert.ok(evts.some(e => e.type === 'chantier.livre'))
  // Un second tick ne rejoue ni les phases ni l'ajout de capacité.
  const avant = fin.journal.curseur
  const nbPhases = evts.length
  await worker.trumanTick(DB, base + 400000)
  await new Promise(r => setTimeout(r, 20))
  const apres = await getEtat(DB)
  assert.equal(apres.journal.evenements.filter(e => e.type.startsWith('chantier.')).length, nbPhases)
  assert.equal(apres.chantier.capaciteAjoutee, true)
  assert.ok(apres.journal.curseur >= avant)
})

test('Continuité §14 · la ville avance sans navigateur, l’état et le journal persistent après réouverture', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-truman-'))
  try {
    const file = join(dir, 'ville.sqlite')
    const DB = openDB(file)
    const first = await getEtat(DB)
    const base = first.at
    // Aucun client pendant 20 minutes simulées : tick serveur seulement.
    await worker.trumanTick(DB, base + 20 * 60000)
    const DB2 = openDB(file)
    const apres = await getEtat(DB2)
    assert.equal(apres.horloge.epoch, first.horloge.epoch, 'la même horloge simulée reprend')
    assert.ok(apres.horloge.simSecondes > first.horloge.simSecondes)
    assert.ok(apres.cafe.servis > 0, 'des clients simulés ont été servis hors ligne')
    assert.ok(apres.cafe.revenus > 0)
    const types = new Set(apres.journal.evenements.map(e => e.type))
    assert.ok(types.has('cafe.vente') || types.has('cafe.livraison'), 'journal simulé présent')
    assert.ok(apres.journal.evenements.some(e => e.nature === 'simule'))
    // Le journal ne contient que les trois natures autorisées.
    for (const e of apres.journal.evenements) assert.ok(['reel', 'simule', 'representation'].includes(e.nature), e.nature)
    assert.ok(apres.journal.curseur > 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Réel ↔ représentation · les agents, exécutions et missions viennent de la base avec leur preuve', async () => {
  const DB = openDB(':memory:')
  const now = Date.now()
  DB.prepare('UPDATE ville_personnages SET data=?, status=? WHERE id=?')
    .bind(JSON.stringify({ name: 'Taizi', role: 'Point d’entrée', office: 'mairie', retire: false, actif: true }), 'working', 'taizi').run()
  DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,cout,bureau) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind('taizi', 'ordre', 'edict', '{}', 'Ordre enregistré et distribué aux ministères.', 1, now, 1200, 1, 'mairie').run()
  DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,cout,bureau,budget_bloque) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .bind('xingbu', 'lot', 'edict', '{}', 'Exécution arrêtée : plafond de l’agent atteint (100/100 ₳).', 0, now + 5, 300, 0, 'nuit', 1).run()
  DB.prepare('INSERT INTO ville_outbox(bureau,nom,fichier,source_id,taille,type,empreinte,at,agent,agent_nom,tache) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .bind('mairie', 'ordre-1.md', 'mairie/ordre-1.md', 'src-1', 42, 'text/markdown', 'abc', now, 'taizi', 'Taizi', 1).run()
  DB.prepare('INSERT INTO ville_edict_taches(titre,ordre,etat,plan,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?)')
    .bind('Pilote quartier', 'Cahier', 'terminee', JSON.stringify([{ role: 'taizi', titre: 'Accueil', etat: 'livre' }, { role: 'hubu', titre: 'Mesure', etat: 'livre' }]), 'Rapport final réel.', 'proprietaire', now, now + 10).run()
  DB.prepare('INSERT INTO ville_hierarchie_missions(id,projet,label,bureau,statut,debut,fin,resultat,maj) VALUES(?,?,?,?,?,?,?,?,?)')
    .bind('mission:test', 'atlas:test', 'Mission de test', 'analyses', 'en_cours', now, null, null, now + 20).run()
  const snap = await getEtat(DB)
  const taizi = snap.reel.agents.find(a => a.id === 'taizi')
  assert.ok(taizi, 'agent réel présent')
  assert.equal(taizi.nature, 'reel')
  assert.equal(taizi.represente, true)
  assert.equal(taizi.statut, 'en_cours', 'statut dérivé de la base')
  assert.equal(taizi.executions.total, 1)
  assert.equal(taizi.executions.ok, 1)
  assert.equal(taizi.derniereExecution.sortie, 'Ordre enregistré et distribué aux ministères.')
  assert.equal(taizi.outbox.total, 1)
  const xingbu = snap.reel.agents.find(a => a.id === 'xingbu')
  assert.equal(xingbu.statut, 'erreur')
  assert.equal(xingbu.derniereExecution.budgetBloque, true)
  assert.equal(snap.reel.kpis.executions, 2)
  assert.equal(snap.reel.kpis.executionsEchec, 1)
  assert.equal(snap.reel.kpis.coutObserve, 1)
  assert.equal(snap.reel.outbox.total, 1)
  // Journal : une ligne réelle et une ligne de représentation par exécution, jamais inventées.
  const reel = snap.journal.evenements.filter(e => e.nature === 'reel' && e.type === 'execution')
  assert.equal(reel.length, 2)
  const rep = snap.journal.evenements.filter(e => e.nature === 'representation')
  assert.equal(rep.length, 2)
  assert.ok(rep.some(e => /représenté au siège/.test(e.texte)))
  assert.ok(reel.some(e => /en échec/.test(e.texte) && /plafond atteint/.test(e.texte)))
  // Missions réelles : Édict et hiérarchie, avec progression et preuves.
  const edict = snap.reel.missions.find(m => m.id.startsWith('edict:'))
  assert.equal(edict.statutReel, 'réussie (confirmée)')
  assert.equal(edict.progression.fait, 2)
  assert.equal(edict.progression.total, 2)
  const hier = snap.reel.missions.find(m => m.id === 'mission:test')
  assert.equal(hier.statutReel, 'en cours')
  assert.ok(hier.etatLabel.length > 0)
  // Un nouvel événement réel est miroité au tick suivant, sans doublon.
  DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,cout,bureau) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind('taizi', 'chat', 'edict', '{}', 'Nouvelle réponse réelle.', 1, now + 50, 800, null, 'mairie').run()
  const avant = snap.journal.curseur
  await worker.trumanTick(DB, now + 100)
  await new Promise(r => setTimeout(r, 20))
  const r = await worker.fetch(new Request('https://local/api/truman/etat'), { DB })
  const apres = await r.json()
  const nouveaux = apres.journal.evenements.filter(e => e.id > avant)
  assert.ok(nouveaux.some(e => e.nature === 'reel' && /Nouvelle réponse|exécution edict réussie/.test(e.texte)))
  assert.equal(nouveaux.filter(e => e.nature === 'reel' && e.type === 'execution').length, 1)
})

test('API Truman · origine exigée pour agir, route inconnue refusée', async () => {
  const DB = openDB(':memory:')
  const refus = await worker.fetch(new Request('https://local/api/truman/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"cafe.commander"}',
  }), { DB })
  assert.equal(refus.status, 403)
  const inconnue = await worker.fetch(new Request('https://local/api/truman/inconnu'), { DB })
  assert.equal(inconnue.status, 404)
})

test('Écran principal · la ville 3D est servie sur /, l’ancien écran reste accessible sur /ancien', async () => {
  const DB = openDB(':memory:')
  const get = path => worker.fetch(new Request('https://local' + path), { DB })
  const home = await (await get('/')).text()
  for (const attendu of ['trCanvas', 'trLabels', '/src/truman.js', '/src/truman.css', '/src/ville.js', '/src/activite.js', 'id="activiteLive"', 'data-parler', 'aria-label="Plans de la ville"']) {
    assert.ok(home.includes(attendu), 'accueil : ' + attendu)
  }
  assert.doesNotMatch(home, /href="\/(starnet|openclaw)"/)
  for (const f of ['/src/truman.js', '/src/truman-scene.js', '/src/truman-3d.js', '/src/truman-exterieur.js', '/src/truman-interieurs.js', '/src/truman-fiches.js', '/src/truman.css']) {
    assert.equal((await get(f)).status, 200, f)
  }
  const ancien = await get('/ancien')
  assert.equal(ancien.status, 200)
  assert.match(ancien.headers.get('content-type'), /text\/html/)
  const ancienHtml = await ancien.text()
  for (const attendu of ['archipelago.js', 'activiteLive', 'data-parler', '/src/ville.js']) assert.ok(ancienHtml.includes(attendu), 'ancien : ' + attendu)
  // L’ancien écran garde ses propres scripts, sans charger la scène Truman.
  assert.ok(!ancienHtml.includes('/src/truman.js'))
  const prod = await get('/productions')
  assert.equal(prod.status, 200)
  assert.match(await prod.text(), /\/#production/)
  const js = await (await get('/src/truman.js')).text()
  assert.ok(js.includes('/api/truman/etat') && js.includes('/api/truman/action') && js.includes("'x-city'"))
  assert.ok(js.includes("location.replace('/ancien#production')"), 'la production historique renvoie vers l’ancien écran')
  const scene = await (await get('/src/truman-scene.js')).text()
  for (const attendu of ['entrer', 'sortir', 'suivre', 'setSnapshot', 'trLabel']) assert.ok(scene.includes(attendu), 'scène : ' + attendu)
})

test('Cinématique du tram · le client et le serveur placent la rame au même endroit', async () => {
  const { tramPosition } = await import('../src/truman-3d.js')
  for (const sec of [36000, 36005, 36012.5, 36020, 36030, 36044, 36100, 40000, 86390]) {
    const client = tramPosition(sec)
    const serveur = worker.trumanTramEtat(sec)
    assert.ok(Math.abs(client.x - serveur.x) < 1e-6, 'x à ' + sec + ' s : ' + client.x + ' vs ' + serveur.x)
    assert.equal(client.enArret, serveur.enArret, 'arrêt à ' + sec + ' s')
    assert.equal(client.dir, serveur.direction, 'direction à ' + sec + ' s')
  }
})

test('Journal du tram · l’heure simulée d’un tour correspond à sa date réelle (pas de décalage)', async () => {
  const DB = openDB(':memory:')
  const snap = await getEtat(DB)
  const base = snap.horloge.epoch
  await worker.trumanTick(DB, base + 95 * 1000)
  const apres = await getEtat(DB)
  const tours = apres.journal.evenements.filter(e => e.type === 'tram.tour')
  assert.ok(tours.length >= 2, 'deux tours terminés après 95 s')
  for (const e of tours) {
    const attendu = ((36000 + (e.at - apres.horloge.epoch) / 1000) % 86400 + 86400) % 86400
    const d = ((e.simSecondes - attendu) % 86400 + 86400) % 86400
    const ecart = Math.min(d, 86400 - d)
    assert.ok(ecart < 2, `tour ${e.meta?.tour} : sim ${e.simSecondes} s vs attendu ${attendu.toFixed(1)} s`)
    assert.ok(e.simSecondes >= 36000 && e.simSecondes < 36000 + 120, 'heure simulée du tour dans les deux premières minutes')
  }
  assert.ok(tours.some(e => e.meta?.tour === 1), 'premier tour numéroté 1')
})

test('Fiches · aucun chiffre inventé, états inconnus explicites, trois plans étiquetés', async () => {
  const F = await import('../src/truman-fiches.js')
  const DB = openDB(':memory:')
  const snap = await getEtat(DB)
  const textes = [
    F.ficheAgent(snap.reel.agents[0], snap),
    F.ficheBatiment(snap.batiments.find(b => b.id === 'cafe'), snap),
    F.ficheBatiment(snap.batiments.find(b => b.id === 'terrain'), snap),
    F.ficheBatiment(snap.batiments.find(b => b.id === 'starnet'), snap),
    F.ficheNpc(snap.npcs[0], snap),
    F.ficheTram(snap.tram, snap),
    F.panneauReel(snap), F.panneauSimule(snap), F.panneauRepresentation(snap),
    F.journalHtml(snap, 'tout'), F.aideHtml(),
  ]
  for (const html of textes) {
    assert.ok(!/undefined|NaN|\[object Object\]/.test(html), 'texte propre sans undefined/NaN : ' + html.slice(0, 80))
  }
  assert.match(F.ficheAgent(snap.reel.agents[0], snap), /Statut réel/)
  assert.match(F.ficheAgent(snap.reel.agents[0], snap), /inconnu/, 'coût ou preuve inconnue affichée comme inconnue')
  assert.match(F.ficheAgent(null, snap), /inconnu/i)
  const terrain = F.ficheBatiment(snap.batiments.find(b => b.id === 'terrain'), snap)
  assert.match(terrain, /Budget virtuel/)
  assert.match(terrain, /Réseau d’énergie/)
  assert.match(terrain, /55 % · 60 % requis/)
  assert.match(F.ficheBatiment(snap.batiments.find(b => b.id === 'cafe'), snap), /4,50 ₳/)
  assert.match(F.ficheNpc(snap.npcs[0], snap), /SIMULÉ/)
  assert.match(F.ficheTram(snap.tram, snap), /24/)
  assert.match(F.panneauReel(snap), /RÉEL/)
  assert.match(F.panneauSimule(snap), /SIMULÉ/)
  assert.match(F.panneauRepresentation(snap), /REPRÉSENTATION/)
  assert.match(F.ficheMission({ id: 'x', titre: 'Test', etat: 'en_cours', etatLabel: 'en cours', statutReel: 'en cours', progression: { fait: 0, total: 0, pct: 0 } }, snap), /à vérifier|en cours/)
})
