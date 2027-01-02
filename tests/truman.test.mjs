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
  // Base mémoire : ce scénario vérifie le service du café, pas la persistance disque ;
  // les clients automatiques du quartier dépendent de l'horloge simulée (lenteur disque = ventes en plus).
  const DB = openDB(':memory:')
  {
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
  }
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
  assert.ok(reel.some(e => /en échec/.test(e.texte) && /plafond dépassé \(information\)/.test(e.texte)))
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

test('Mur xingbu · journée simulée, salaires du travail réel, trace datée avec modèle, reprise des tâches bloquées', async () => {
  const DB = openDB(':memory:')
  const B = globalThis.__villeBudgetTestHooks
  assert.ok(B && globalThis.__trumanTestHooks, 'hooks de test du budget et du quartier exposés')
  const snap = await getEtat(DB)
  const base = snap.horloge.epoch
  assert.equal(snap.horloge.hhmm, '10:00')
  // État de production typique : 500 ₳ dépensés la veille par le bureau nuit, xingbu bloqué et tâche mise en bloquée.
  DB.prepare('INSERT INTO ville_depenses(at,bureau,agent,type,ref,tache,cout,detail) VALUES(?,?,?,?,?,?,?,?)')
    .bind(base - 3600 * 1000, 'nuit', 'xingbu', 'execution', 'lot:edict', null, 500, 'dépenses de la veille').run()
  DB.prepare("INSERT INTO ville_backlog(id,parent,kind,rang,lot,label,bureau,agent,tache,etat,executable,verif,created,updated,raison) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind('cahier:test:bloque', 'cahier:lot:5', 'tache', 1, 5, 'Tâche bloquée au plafond', 'nuit', 'xingbu', '5', 'bloquee', 1, 'starnet_budget', base, base, 'Bloquée le 2026-01-01 : Exécution arrêtée : budget du bureau épuisé (500/300 ₳).').run()
  await worker.trumanTick(DB, base + 1000)
  const ctrl = await B.villeBudgetControle(DB, { agent: 'xingbu', bureau: 'nuit' })
  assert.equal(ctrl.bloque, false, 'la dépense de la veille ne compte plus dans la journée simulée en cours')
  assert.equal(ctrl.depenseBureau, 0)
  assert.equal(ctrl.periode.jour, 1)
  assert.equal(ctrl.periode.simule, true)
  const tache = DB.prepare("SELECT etat,raison FROM ville_backlog WHERE id='cahier:test:bloque'").first()
  assert.equal(tache.etat, 'ouverte', 'la tâche bloquée au plafond est rouverte quand le budget redevient disponible')
  assert.equal(tache.raison, null)
  assert.ok(DB.prepare("SELECT COUNT(*) n FROM truman_evenements WHERE type='economie.reprise'").first().n >= 1, 'reprise datée dans le journal')
  // Exécution réelle réussie avec modèle tracé : salaire simulé + production facturée, caisse équilibrée.
  const ex = await B.villeBudgetEnregistrerExecution(DB, {
    personnage: 'xingbu', kind: 'lot', tool: 'edict', input: { modele: 'token-harbor/deepseek-v4' },
    output: 'Lot 5 livré · OUTBOX nuit/preuve.md', ok: true, at: base + 2000, ms: 120, bureau: 'nuit', facturer: true, cout: 1,
  })
  const lignes = DB.prepare('SELECT * FROM ville_economie WHERE execution_id=? ORDER BY id').bind(ex.id).all().results
  assert.equal(lignes.length, 4, 'valeur produite, caisse, salaire agent et débit caisse')
  assert.equal(lignes.filter(r => r.compte === 'starnet:production').reduce((n, r) => n + Number(r.montant), 0), 0, 'caisse de production équilibrée')
  assert.equal(lignes.reduce((n, r) => n + Number(r.montant), 0), 0, 'circuit du pont équilibré')
  assert.equal(lignes.find(r => r.compte === 'agent:xingbu').montant, 2)
  assert.ok(lignes.every(r => r.modele === 'token-harbor/deepseek-v4'), 'modèle utilisé tracé sur chaque ligne')
  assert.ok(lignes.some(r => /modèle token-harbor\/deepseek-v4/.test(r.libelle)))
  const ctrl2 = await B.villeBudgetControle(DB, { agent: 'xingbu', bureau: 'nuit' })
  assert.equal(ctrl2.depenseAgent, 1)
  assert.equal(ctrl2.revenuAgent, 2)
  assert.equal(ctrl2.plafondEffectifAgent, 102)
  assert.equal(ctrl2.bloque, false)
  const vue = await B.villeBudgetVue(DB)
  assert.equal(vue.pontReel.executionsPayees, 1)
  assert.equal(vue.pontReel.salairesVerses, 2)
  assert.equal(vue.pontReel.derniers[0].modele, 'token-harbor/deepseek-v4')
  assert.equal(vue.agents.find(a => a.id === 'xingbu').revenu, 2)
  assert.equal(vue.bureaux.find(b => b.bureau === 'nuit').revenu, 2)
  // Une exécution enregistrée directement en SQL (hors budget.js) est payée une seule fois par le tick.
  const now = base + 3000
  DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)')
    .bind('xingbu', 'lot', 'edict', JSON.stringify({ modele: 'local/ministral-8b' }), 'Livraison directe.', 1, now, 50).run()
  const idDirect = DB.prepare('SELECT MAX(id) m FROM ville_executions').first().m
  await worker.trumanTick(DB, now + 500)
  await worker.trumanTick(DB, now + 1000)
  const direct = DB.prepare('SELECT * FROM ville_economie WHERE execution_id=?').bind(idDirect).all().results
  assert.equal(direct.length, 4, 'payé exactement une fois, sans doublon au tick suivant')
  assert.ok(direct.every(r => r.modele === 'local/ministral-8b'))
  const etat = await getEtat(DB)
  assert.equal(etat.reel.pont.executionsPayees, 2)
  assert.equal(etat.reel.pont.salairesVerses, 4)
  assert.equal(etat.reel.agents.find(a => a.id === 'xingbu').salaireSimule.total, 4)
  assert.ok(etat.reel.pont.derniers.some(p => p.execution_id === idDirect && p.modele === 'local/ministral-8b'))
  // Une exécution en échec ou bloquée au budget ne rapporte rien.
  const ko = await B.villeBudgetEnregistrerExecution(DB, { personnage: 'xingbu', kind: 'lot', tool: 'edict', input: {}, output: 'échec', ok: false, at: now + 2000, bureau: 'nuit', facturer: true, budget_bloque: true, cout: 0 })
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_economie WHERE execution_id=?').bind(ko.id).first().n, 0)
})

test('Budget · plafond et bureau restent des compteurs ; les revenus du travail réel sont suivis', async () => {
  const B = globalThis.__villeBudgetTestHooks
  const mur = B.villeBudgetControleEtat({ depenseAgent: 100, plafondAgent: 100, depenseBureau: 50, budgetBureau: 300, cout: 1 })
  assert.equal(mur.bloque, false, 'un plafond atteint ne bloque plus jamais')
  assert.equal(mur.ok, true)
  assert.equal(mur.depasse, true)
  assert.match(mur.raison, /plafond de l'agent dépassé \(100\/100 ₳/)
  const rouvre = B.villeBudgetControleEtat({ depenseAgent: 100, plafondAgent: 100, revenuAgent: 2, depenseBureau: 50, budgetBureau: 300, cout: 1 })
  assert.equal(rouvre.ok, true, '2 ₳ de revenus de travail réel portent le plafond effectif à 102 ₳')
  assert.equal(rouvre.bloque, false)
  assert.equal(rouvre.depasse, false)
  assert.equal(rouvre.plafondEffectifAgent, 102)
  assert.equal(rouvre.resteAgent, 2)
  const encoreBloque = B.villeBudgetControleEtat({ depenseAgent: 110, plafondAgent: 100, revenuAgent: 10, depenseBureau: 0, budgetBureau: 300, cout: 1 })
  assert.equal(encoreBloque.bloque, false)
  assert.equal(encoreBloque.depasse, true)
  assert.match(encoreBloque.raison, /dont 10 ₳ de revenus de travail réel/)
  const bureau = B.villeBudgetControleEtat({ depenseAgent: 0, plafondAgent: 100, depenseBureau: 300, budgetBureau: 300, revenuBureau: 6, cout: 1 })
  assert.equal(bureau.ok, true, '6 ₳ de revenus de travail réel portent le budget effectif du bureau')
  assert.equal(bureau.bloque, false)
  assert.equal(bureau.depasse, false)
  assert.equal(bureau.budgetEffectifBureau, 306)
  // Preuve en base : plafond 0 ₳, puis une exécution réussie crédite 2 ₳ et débloque l'agent.
  const DB = openDB(':memory:')
  await getEtat(DB)
  DB.prepare("INSERT INTO ville_edict_regles(cle,valeur) VALUES('plafondAgent','0') ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur").run()
  const avant = await B.villeBudgetControle(DB, { agent: 'xingbu', bureau: 'nuit' })
  assert.equal(avant.bloque, false, 'plafond 0 ₳ : compteur, pas un mur')
  assert.equal(avant.depasse, true)
  assert.match(avant.raison, /plafond de l'agent dépassé \(0\/0 ₳/)
  await B.villeBudgetEnregistrerExecution(DB, { personnage: 'xingbu', kind: 'lot', tool: 'edict', input: { modele: 'fournisseur/modele-test' }, output: 'Travail réel livré', ok: true, at: Date.now() + 100, bureau: 'nuit', facturer: true, cout: 1 })
  const apres = await B.villeBudgetControle(DB, { agent: 'xingbu', bureau: 'nuit' })
  assert.equal(apres.revenuAgent, 2)
  assert.equal(apres.plafondEffectifAgent, 2)
  assert.equal(apres.bloque, false, 'le salaire simulé du travail réel est crédité')
  assert.equal(apres.depasse, false)
  const regles = await B.villeBudgetRegles(DB)
  assert.equal(regles.salaireExecution, 2, 'règle par défaut du salaire par exécution réelle réussie')
})

test('Garde-fou anti-double · un verrou daté empêche un second conteneur de simuler, puis expire', async () => {
  const DB = openDB(':memory:')
  const snap = await getEtat(DB)
  const base = snap.horloge.epoch
  const count = () => Number(DB.prepare('SELECT COUNT(*) n FROM truman_evenements').first().n)
  const avant = count()
  // Un autre conteneur détient le verrou (bail 60 s) : le tick ne doit produire aucun événement.
  DB.prepare("INSERT INTO truman_state(cle,valeur,maj) VALUES('verrou',?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj")
    .bind(`${base + 200000}#autre-conteneur`, base + 80000).run()
  const bloque = await worker.trumanTick(DB, base + 100000)
  assert.equal(bloque.reel.dernierExec, 0)
  assert.equal(count(), avant, 'aucune simulation en double quand le verrou est détenu')
  // Verrou expiré (bail dépassé) : le tick reprend la main, simule, puis libère le verrou.
  DB.prepare("UPDATE truman_state SET maj=? WHERE cle='verrou'").bind(base + 10000).run()
  await worker.trumanTick(DB, base + 100000)
  assert.ok(count() > avant, 'le tick reprend après expiration du bail')
  const verrou = DB.prepare("SELECT valeur,maj FROM truman_state WHERE cle='verrou'").first()
  assert.equal(verrou.maj, 0, 'verrou libéré en fin de tick')
  assert.equal(verrou.valeur, '')
  const apres = await getEtat(DB)
  assert.ok(apres.journal.curseur > 0)
})
test('Ville autonome · 10 minutes simulées sans intervention : cycles bouclés, comptes équilibrés, carte et infocards liés', async () => {
  const F = await import('../src/truman-fiches.js')
  const DB = openDB(':memory:')
  const premier = await getEtat(DB)
  const base = premier.horloge.epoch
  for (let i = 1; i <= 5; i++) await worker.trumanTick(DB, base + i * 120000)
  await new Promise(r => setTimeout(r, 20))
  const snap = await getEtat(DB)
  const e = snap.economie
  assert.ok(e.cycles >= 5, 'un cycle économique toutes les 2 min simulées : ' + e.cycles)
  assert.equal(e.masseMonetaire, e.dotations, 'la masse monétaire reste égale aux dotations')
  assert.equal(e.ecartMasse, 0)
  for (const c of e.comptes) assert.ok(c.solde >= 0, 'aucun solde négatif : ' + c.id + ' = ' + c.solde)
  const menages = e.comptes.filter(c => c.type === 'menage')
  assert.equal(menages.length, 6)
  for (const m of menages) {
    assert.ok(m.revenus > 0, 'revenu du ménage ' + m.id)
    assert.ok(m.depenses > 0, 'dépenses du ménage ' + m.id)
  }
  for (const id of ['cafe', 'boutique', 'bailleur', 'starnet', 'ville']) {
    const c = e.comptes.find(x => x.id === id)
    assert.ok(c.revenus > 0 && c.depenses > 0, id + ' : des flux entrants et sortants')
  }
  assert.ok(e.fluxRecents.length > 0)
  for (const f of e.fluxRecents) assert.ok(f.de && f.vers && f.montant > 0 && f.categorie, 'flux lisible avec destinataire et catégorie')
  assert.equal(e.postesCounts.total, 5)
  assert.equal(e.postesCounts.pourvus, 5)
  const evs = snap.journal.evenements
  assert.ok(evs.filter(x => x.type === 'eco.cycle').length >= 5, 'bilan daté à chaque cycle')
  assert.ok(evs.some(x => x.type === 'cafe.vente'), 'un repas est vendu et payé par un ménage')
  assert.ok(evs.some(x => x.type === 'cafe.livraison'), 'le café se réapprovisionne en payant la régie')
  assert.ok(snap.cafe.servis > 0 && snap.cafe.revenus > 0)
  assert.equal(snap.etatsService.cafe.ouvert, true, 'café ouvert en journée')
  assert.equal(snap.etatsService.boutique.ouvert, true, 'Maison Lumen ouverte en journée')
  assert.equal(snap.tram.etat.enService, true, 'tram en service en journée')
  // Carte du quartier + infocards liés à l'état réel de la base.
  const carte = F.carteHtml(snap)
  assert.match(carte, /<svg/)
  assert.match(carte, /data-fiche="npc:lina"/)
  assert.match(carte, /data-fiche="batiment:cafe"/)
  assert.match(carte, /Où sont les gens/)
  const eco = F.panneauEconomie(snap)
  assert.match(eco, /masse en circulation/)
  assert.match(eco, /Comptes simulés/)
  assert.match(eco, /Derniers flux simulés/)
  const ficheImmeuble = F.ficheBatiment(snap.batiments.find(b => b.id === 'immeuble'), snap)
  assert.match(ficheImmeuble, /logements occupés/)
  const ficheCafe = F.ficheBatiment(snap.batiments.find(b => b.id === 'cafe'), snap)
  assert.match(ficheCafe, /Nora présente à son poste/)
  for (const html of [carte, eco, F.panneauSimule(snap), ficheCafe, ficheImmeuble, F.ficheBatiment(snap.batiments.find(b => b.id === 'boutique'), snap), F.ficheNpc(snap.npcs[0], snap), F.ficheTram(snap.tram, snap), F.aideHtml()]) {
    assert.ok(!/undefined|NaN|\[object Object\]/.test(html), 'html propre sans undefined/NaN : ' + html.slice(0, 80))
  }
  assert.ok(snap.reel.budget && snap.reel.budget.agents.length > 0, 'budget réel exposé aux fiches')
  if (snap.reel.agents[0]) {
    const budgetAgent = snap.reel.agents[0].budget || snap.reel.budget.agents.find(a => a.id === snap.reel.agents[0].id)
    if (budgetAgent) assert.match(F.ficheAgent(snap.reel.agents[0], snap), /Budget simulé de l’agent/)
  }
})

test('Ville autonome · l’Annexe livrée crée 12 postes, 6 nouveaux ménages les remplissent, les 6 restants affichent leur cause', async () => {
  const DB = openDB(':memory:')
  const avant = await getEtat(DB)
  const base = avant.horloge.epoch
  await action(DB, { action: 'reseau.etendre' })
  const lance = await action(DB, { action: 'chantier.lancer' })
  const debut = lance.etat.chantier.debut
  await worker.trumanTick(DB, debut + 125000)
  await new Promise(r => setTimeout(r, 20))
  let snap = await getEtat(DB)
  assert.equal(snap.chantier.statut, 'livre')
  assert.equal(snap.postes.length, 17, '5 postes initiaux + 12 postes de l’Annexe')
  assert.ok(snap.journal.evenements.some(e => e.type === 'emploi.postes'), 'création des postes journalisée')
  const annexe = snap.postes.filter(p => p.source === 'annexe')
  assert.equal(annexe.length, 12)
  assert.ok(annexe.every(p => p.statut === 'vacant'))
  assert.match(annexe[0].cause, /nouveau ménage s’installe/)
  assert.equal(snap.batiments.find(b => b.id === 'terrain').nom, 'Annexe STARNET')
  // 8 cycles économiques de 2 min : un nouveau ménage par cycle, plafonné par les 6 candidats et 12 logements.
  const t0 = debut + 125000
  for (let i = 1; i <= 10; i++) await worker.trumanTick(DB, t0 + i * 120000)
  await new Promise(r => setTimeout(r, 20))
  snap = await getEtat(DB)
  assert.equal(snap.economie.residents, 6)
  assert.equal(snap.economie.logements.occupes, 12)
  assert.equal(snap.npcs.length, 12, '6 PNJ d’origine + 6 nouveaux résidents simulés')
  const pourvus = snap.postes.filter(p => p.source === 'annexe' && p.statut === 'pourvu')
  const vacants = snap.postes.filter(p => p.source === 'annexe' && p.statut === 'vacant')
  assert.equal(pourvus.length, 6)
  assert.equal(vacants.length, 6)
  assert.ok(vacants.every(p => /aucun candidat : 12 logements simulés occupés/.test(p.cause)), 'cause de vacance explicite')
  const evR = await DB.prepare("SELECT type, texte FROM truman_evenements WHERE type IN ('emploi.embauche','emploi.postes') ORDER BY id").all()
  const evRows = evR.results || evR
  assert.equal(evRows.filter(e => e.type === 'emploi.embauche').length, 6, '6 embauches journalisées en base')
  assert.ok(evRows.some(e => e.type === 'emploi.postes'), 'création des postes journalisée en base')
  assert.match(evRows.find(e => e.type === 'emploi.embauche').texte, /s'installe dans l'immeuble/)
  const nouveau = snap.npcs.find(n => n.id === 'r1')
  assert.ok(nouveau && nouveau.nouveau === true, 'nouveau résident présent dans la simulation')
  assert.ok(/Annexe STARNET/.test(nouveau.activite + ' ' + (nouveau.lieu?.label || '')), 'il travaille à l’Annexe STARNET')
  assert.ok(nouveau.horaire.length >= 6, 'journée lisible : travail, pause, retour')
  const compte = snap.economie.comptes.find(c => c.id === 'menage:r1')
  assert.ok(compte && compte.revenus > 0, 'le nouveau ménage est payé par STARNET')
  assert.equal(snap.economie.masseMonetaire, snap.economie.dotations, 'les dotations d’installation gardent la masse = dotations')
  assert.match(snap.batiments.find(b => b.id === 'terrain').activite, /postes créés/)
  const F = await import('../src/truman-fiches.js')
  const terrain = F.ficheBatiment(snap.batiments.find(b => b.id === 'terrain'), snap)
  assert.match(terrain, /Postes du quartier \(11\/17 pourvus · Annexe STARNET : 6\/12\)/)
  assert.match(terrain, /aucun candidat : 12 logements simulés occupés/)
  assert.ok(!/undefined|NaN|\[object Object\]/.test(terrain))
  assert.match(F.ficheNpc(nouveau, snap), /Annexe STARNET|Logement et emploi/)
})

test('Ville autonome · pénurie, employé absent et budget insuffisant sont expliqués par une cause, jamais un chiffre figé', async () => {
  const F = await import('../src/truman-fiches.js')
  const DB = openDB(':memory:')
  const prem = await getEtat(DB)
  const base = prem.horloge.epoch
  // 1) Stock épuisé : cinq commandes servies, la sixième attend, le stock à zéro est journalisé.
  for (let i = 1; i <= 5; i++) await action(DB, { action: 'cafe.commander' })
  const six = await action(DB, { action: 'cafe.commander' })
  assert.equal(six.etat.cafe.stock, 0)
  assert.equal(six.resultat.attente, true)
  assert.equal(six.resultat.file, 1)
  await worker.trumanTick(DB, base + 42000)
  await new Promise(r => setTimeout(r, 20))
  const apresRupture = await getEtat(DB)
  assert.ok(apresRupture.journal.evenements.some(e => e.type === 'cafe.rupture' || e.type === 'cafe.vente'), 'vente ou rupture datée')
  // 2) Budget insuffisant : on vide la trésorerie du café ; le salaire de Nora échoue, elle devient absente, le café ferme avec sa cause.
  const H = globalThis.__trumanTestHooks
  assert.ok(H, 'hooks de test exposés')
  const T = await import('../src/truman-fiches.js')
  const soldeCafe = await H.trumanEcoSolde(DB, 'cafe')
  DB.prepare("INSERT INTO ville_economie(at,sim_jour,sim_secondes,circuit,compte,categorie,libelle,montant,cle) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(base + 43000, 1, 36043, 'quartier', 'cafe', 'test', 'Vidange de test', -(soldeCafe - 0.05), 'test:vidange:cafe').run()
  await worker.trumanTick(DB, base + 120000)
  await new Promise(r => setTimeout(r, 20))
  const snap = await getEtat(DB)
  assert.ok(snap.economie.absents.some(a => a.id === 'nora'), 'Nora absente après salaire impayé')
  const abs = snap.economie.absents.find(a => a.id === 'nora')
  assert.match(abs.cause, /salaire impayé \(budget insuffisant : Café Le Comptoir a 0\.05 ₳ < 2\.70 ₳\)/)
  assert.equal(snap.etatsService.cafe.ouvert, false)
  assert.match(snap.etatsService.cafe.cause, /Employée absente : salaire impayé \(budget insuffisant/)
  assert.ok(snap.journal.evenements.some(e => e.type === 'service.absence' && /Nora absente de son poste/.test(e.texte)))
  const ficheCafe = F.ficheBatiment(snap.batiments.find(b => b.id === 'cafe'), snap)
  assert.match(ficheCafe, /Employée absente : salaire impayé/)
  assert.match(ficheCafe, /Nora absente \(salaire impayé\)/)
  const cmd = await action(DB, { action: 'cafe.commander' })
  assert.equal(cmd.resultat.ok, false)
  assert.match(cmd.resultat.message, /Café fermé · Employée absente/)
  assert.ok(!/undefined|NaN/.test(ficheCafe))
  // 3) Impayé visible avec sa cause dans la vue économie et la fiche.
  assert.ok(snap.economie.impayesRecents.some(i => i.type === 'Salaire impayé'), 'salaire impayé tracé avec sa cause')
  assert.match(F.panneauEconomie(snap), /Salaire impayé/)
  // 4) Le tram s'arrête avec sa cause quand la conductrice n'est pas payée (ville vide).
  const DB2 = openDB(':memory:')
  const s2 = await getEtat(DB2)
  const soldeVille = await H.trumanEcoSolde(DB2, 'ville')
  DB2.prepare("INSERT INTO ville_economie(at,sim_jour,sim_secondes,circuit,compte,categorie,libelle,montant,cle) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(s2.horloge.epoch + 43000, 1, 36043, 'quartier', 'ville', 'test', 'Vidange de test', -(soldeVille - 0.05), 'test:vidange:ville').run()
  await worker.trumanTick(DB2, s2.horloge.epoch + 120000)
  await new Promise(r => setTimeout(r, 20))
  const s3 = await getEtat(DB2)
  assert.ok(s3.economie.absents.some(a => a.id === 'lina'), 'Lina absente après salaire impayé')
  assert.equal(s3.tram.etat.enService, false, 'tram arrêté')
  assert.match(s3.tram.arretCause || '', /Conductrice absente : salaire impayé/)
  assert.equal(s3.etatsService.tram.arrete, true)
  assert.match(s3.etatsService.tram.cause, /Conductrice absente/)
  const ficheTram = F.ficheTram(s3.tram, s3)
  assert.match(ficheTram, /arrêté · Conductrice absente/)
  assert.ok(!/undefined|NaN/.test(ficheTram))
})

test('Ville autonome · un retard accumulé ne bloque pas la boucle et garde sa progression', async () => {
  const DB = openDB(':memory:')
  const snap = await getEtat(DB)
  const base = snap.horloge.epoch
  const monde = JSON.parse(DB.prepare("SELECT valeur FROM truman_state WHERE cle='monde'").first().valeur)
  const depart = base - 400 * 120000
  monde.economie.dernierCycle = depart
  DB.prepare("UPDATE truman_state SET valeur=? WHERE cle='monde'").bind(JSON.stringify(monde)).run()
  const plan = DB.prepare("EXPLAIN QUERY PLAN SELECT COALESCE(SUM(montant),0) s FROM ville_economie WHERE circuit='quartier' AND compte=?").all().results
    .map(r => r.detail).join(' ')
  assert.match(plan, /idx_ville_economie_circuit_compte/, 'le solde par compte utilise l’index composite')
  const t0 = performance.now()
  await worker.trumanTick(DB, base, { budgetMs: 20 })
  const ecoule = performance.now() - t0
  assert.ok(ecoule < 1500, 'tick borné par le budget réel : ' + Math.round(ecoule) + ' ms')
  const apres = JSON.parse(DB.prepare("SELECT valeur FROM truman_state WHERE cle='monde'").first().valeur)
  assert.ok(apres.economie.dernierCycle > depart, 'la progression du rattrapage est enregistrée')
  assert.ok(apres.economie.dernierCycle < base, 'le rattrapage rend la main sans rejouer tout le retard')
  assert.equal(DB.prepare("SELECT COUNT(*) n FROM truman_state WHERE cle='verrou' AND maj=0").first().n, 1, 'verrou libéré en fin de tick')
})
