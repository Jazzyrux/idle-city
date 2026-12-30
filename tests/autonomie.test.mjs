import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function makeModel() {
  return async input => {
    const id = input.personnage?.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi enregistre la demande et suit son exécution réelle.', model: 'mock-auto' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Relever les mesures réelles', consigne: 'Relève les mesures réelles de la zone demandée.' }] }), model: 'mock-auto' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel, rôle autorisé et consigne concrète.' }), model: 'mock-auto' }
    if (id === 'shangshu') return { text: 'Rapport compilé à partir des résultats réels.', model: 'mock-auto' }
    return { text: `${input.personnage?.name || id || 'Agent'} a exécuté la sous-tâche réelle.`, model: 'mock-auto' }
  }
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-autonomie-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: makeModel() }
  const getJson = async path => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path), env)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const postJson = async (path, body = {}) => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), env)
    return { status: r.status, json: await r.json() }
  }
  const cycle = async () => {
    const { status, json } = await postJson('/edict/cycle')
    assert.equal(status, 200, 'cycle HTTP 200')
    assert.equal(json.ok, true, 'cycle ok : ' + JSON.stringify(json).slice(0, 300))
    return json
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, getJson, postJson, cycle, cleanup }
}

test('Autonomie · la vue expose des besoins réels déduits des données, sans chiffre inventé', async () => {
  const f = fixture()
  try {
    const org = await f.getJson('/organisation')
    const vue = await f.getJson('/edict/autonomie')
    assert.equal(vue.ok, true)
    assert.equal(vue.counts.decisions, 0)
    assert.equal(vue.counts.cycles, 0)
    assert.ok(vue.besoins, 'besoins réels présents')
    assert.equal(vue.besoins.profilsInutilises, 0, 'chaque actif porte déjà sa mission unique')
    assert.equal(vue.besoins.agents, 10, 'équipe active réduite lue dans les personnages')
    assert.equal(vue.equipe.actifs.length, 10)
    assert.equal(vue.equipe.retires.length, 24)
    assert.equal(vue.equipe.counts.missionsUniques, true)
    assert.equal(vue.besoins.bureaux.length, org.bureaux.length)
    for (const b of vue.besoins.bureaux) {
      assert.ok(org.bureaux.some(x => x.id === b.id), 'bureau réel ' + b.id)
      assert.equal(b.budgetRestant, 300, 'budget réel du bureau ' + b.id)
      assert.ok(b.besoins && typeof b.besoins.mesuresEnAttente === 'number')
    }
    assert.ok(Array.isArray(vue.hr) && vue.hr.length >= 20)
    const tr = vue.hr.find(x => x.id === 'hubu')
    assert.ok(tr)
    assert.equal(typeof tr.grade, 'number')
    assert.equal(typeof tr.xp, 'number')
    assert.ok(Array.isArray(vue.decisions))
    assert.ok(Array.isArray(vue.affectations))
    assert.ok(Array.isArray(vue.cycles))
    // Les personnages réels exposent leur état RH ; un champ jamais renseigné reste null, pas inventé.
    const pers = await f.getJson('/personnages')
    assert.ok(pers.personnages.some(p => p.id === 'hubu' && 'hr' in p))
    const fresh = pers.personnages.find(p => p.id === 'jarvis')
    assert.ok(fresh && fresh.hr === null)
  } finally { f.cleanup() }
})

test('Autonomie · la boucle réelle recrute sur besoin mesuré, exécute, livre, note et promeut', async () => {
  const f = fixture()
  try {
    const c1 = await f.cycle()
    assert.equal(c1.nothing, false)
    assert.ok(c1.creations.length >= 1, 'un agent neuf est créé parce qu’un besoin mesuré le justifie')
    const recrue = c1.creations.find(x => x.type !== 'robot') || c1.creations[0]
    assert.ok(recrue.cible && recrue.zone && recrue.roleMesure, 'recrutement rattaché à une zone et un rôle de mesure réels')
    assert.ok(recrue.tache_agent != null, 'commande réelle créée pour l’agent recruté')
    const c2 = await f.cycle()
    assert.equal(c2.nothing, false)
    assert.ok(c2.livraisons.length > 0, 'le cycle suivant exécute et livre')
    const vue = await f.getJson('/edict/autonomie')
    const actions = new Set(vue.decisions.map(d => d.action))
    for (const a of ['choisir_zone', 'deleguer', 'mesurer', 'noter', 'creer_mission', 'ouvrir_projet', 'auditer', 'recruter', 'promouvoir']) {
      assert.ok(actions.has(a), 'décision autonome réelle attendue : ' + a)
    }
    assert.ok(!actions.has('escalader_jules'), 'aucune escalade humaine dans la boucle')
    assert.ok(vue.counts.recrutements >= 1)
    assert.ok(vue.counts.escalades === 0)
    assert.ok(vue.equipe.actifs.length > 10, 'équipe active agrandie par le recrutement réel')
    assert.ok(vue.decisions.some(d => d.action === 'noter' && d.cible === recrue.cible), 'notation de l’agent recruté')
    const tacheRecrue = f.DB.prepare('SELECT * FROM ville_taches_agents WHERE agent=? ORDER BY id DESC LIMIT 1').bind(recrue.cible).first()
    assert.ok(tacheRecrue && tacheRecrue.etat === 'terminee', 'tâche de l’agent recruté exécutée et terminée')
    assert.ok(JSON.parse(tacheRecrue.livraison || '[]').length >= 1, 'livraison neuve rattachée à l’agent recruté')
    const noteRecrue = vue.decisions.find(d => d.action === 'noter' && d.cible === recrue.cible)
    assert.ok(noteRecrue && noteRecrue.declencheur.succes >= 1 && noteRecrue.effet.xp > 0, 'XP et note mesurés pour l’agent recruté')
    const promotion = vue.decisions.find(d => d.action === 'promouvoir' && d.statut === 'appliquee')
    assert.ok(promotion && promotion.declencheur.xp > 0 && promotion.effet.grade > promotion.effet.gradeAvant, 'progression réelle avec mesure de départ')
    // Chaque décision est datée, motivée, attribuée à un agent et porte la donnée déclencheuse.
    for (const d of vue.decisions) {
      assert.ok(Number.isFinite(d.at), 'décision datée')
      assert.ok(d.acteur && d.acteur_nom, 'décision attribuée : ' + d.id)
      assert.ok(d.action && d.motif && d.motif.length > 20, 'décision motivée : ' + d.action)
      assert.ok(d.declencheur && typeof d.declencheur === 'object', 'donnée déclencheuse présente : ' + d.action)
    }
    const zone = vue.decisions.find(d => d.action === 'choisir_zone')
    assert.ok(zone.declencheur.zone && Number.isFinite(zone.declencheur.mesuresManquantes))
    const del = vue.decisions.find(d => d.action === 'deleguer')
    assert.ok(Array.isArray(del.declencheur.bureaux) && del.declencheur.bureaux.length)
    const mission = vue.decisions.find(d => d.action === 'creer_mission')
    assert.ok(mission.declencheur.tache && mission.declencheur.livraisons > 0, 'mission réelle issue des livraisons')
    const creations = f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations').first().n
    assert.ok(creations >= 1, 'créations persistées')
    assert.ok(vue.besoins.bureaux.some(b => b.budgetRestant < 300), 'dépense réelle engagée pour le recrutement')
    const hubu = vue.hr.find(x => x.id === 'hubu')
    assert.ok(hubu && hubu.xp > 0 && hubu.evaluations > 0 && hubu.derMouvement, 'notation et dernier mouvement persistants')
    assert.equal(vue.attentes.humaine, 0, 'aucune tâche en attente d’un humain')
    // Aucun agent retiré n'est noté ni n'exécute de tâche.
    const retires = new Set(vue.equipe.retires.map(r => r.agent))
    assert.ok(vue.decisions.filter(d => d.action === 'noter').every(d => !retires.has(d.cible)), 'seuls les actifs sont notés')
  } finally { f.cleanup() }
})

test('Autonomie · notation, sanction, renfort réel et clôture sans humain d’un blocage persistant', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const insertTask = f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?)")
    const plan = JSON.stringify([{ role: 'hubu', titre: 'Lire la source', consigne: 'Lire la source réelle' }])
    const resultats = JSON.stringify([{ role: 'hubu', ok: false, texte: 'Source locale illisible : fichier absent' }])
    const id = Number(insertTask.bind('Tâche bloquée de test', 'Mesurer une source réelle', 'bloquee', plan, resultats, 'Blocage réel constaté.', 'test', now - 60000, now - 50000).run().meta?.last_row_id ?? 0)
    const taskId = id || f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
    // Deux reprises déjà tentées : la limite réelle des règles est atteinte.
    for (const action of ['relancer', 'redistribuer']) {
      f.DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(null, now - 2000, 'taizi', 'Taizi', 'delegation', action, taskId, 'Tentative précédente réelle pour la tâche n°' + taskId + '.', 'appliquee').run()
    }
    // Une exécution réelle en échec pour Xingbu : la note tombe à 0 et la sanction est motivée.
    f.DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)')
      .bind('xingbu', 'outil', 'audit-test', '{}', 'Échec réel de contrôle', 0, now, 5).run()
    const res = await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const clore = vue.decisions.find(d => d.action === 'clore_bloquee' && d.ref_tache === taskId)
    assert.ok(clore, 'blocage réel clos par une décision datée, sans attente humaine')
    assert.equal(clore.statut, 'appliquee')
    assert.equal(clore.acteur, 'taizi')
    assert.match(clore.motif, /Blocage clos sans attente/)
    assert.ok(clore.declencheur.tentatives >= 2 && clore.declencheur.maxTentatives === 2)
    assert.ok(!vue.decisions.some(d => d.action === 'escalader_jules'), 'aucune escalade humaine')
    assert.equal(vue.counts.escalades, 0, 'aucune escalade humaine comptée')
    assert.equal(res.autonome.escalatees, 0)
    assert.equal(vue.attentes.humaine, 0, 'aucune attente humaine dans l’audit réel')
    assert.equal(f.DB.prepare('SELECT etat FROM ville_edict_taches WHERE id=?').bind(taskId).first().etat, 'rejetee', 'tâche bloquée close sans humain')
    // RH autonome remise : un renfort réel est créé pour la tâche bloquée (sous-agent ici).
    const renfort = vue.decisions.find(d => d.ref_tache === taskId && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action) && d.statut === 'appliquee')
    assert.ok(renfort, 'renfort RH réel créé pour la tâche bloquée')
    assert.equal(renfort.bureau, 'analyses')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE tache=?').bind(taskId).first().n, 1)
    assert.ok(vue.counts.recrutements >= 1)
    const pers = await f.getJson('/personnages')
    const agentRenfort = pers.personnages.find(p => p.name === 'Renfort ' + taskId)
    assert.ok(agentRenfort && agentRenfort.actif, 'agent de renfort enregistré et actif')
    assert.ok(Array.isArray(vue.equipe.actifs) && vue.equipe.actifs.some(a => a.agent === agentRenfort.id), 'renfort intégré à l’équipe active')
    assert.ok(res.creations.length >= 1, 'création RH remontée par le cycle')
    const trace = await f.getJson('/edict/taches')
    const task = trace.taches.find(t => t.id === taskId)
    assert.ok(task.trace.some(x => x.role === 'libu_hr' && ['creer_sous_agent', 'creer_agent', 'creer_robot'].includes(x.action)), 'renfort tracé par libu_hr')
    // Sanction et note réelles sur l'agent en échec.
    const sanction = vue.decisions.find(d => d.action === 'sanctionner' && d.cible === 'xingbu')
    assert.ok(sanction, 'sanction RH réelle sur échec constaté')
    assert.equal(sanction.declencheur.echecs, 1)
    assert.equal(sanction.declencheur.succes, 0)
    const xing = vue.hr.find(x => x.id === 'xingbu')
    assert.equal(xing.note, 0)
    assert.ok(xing.sanctions >= 1)
    const feed = await f.getJson('/messages?channel=place:conseil')
    assert.ok(!feed.messages.some(m => m.kind === 'escalade' && m.meta?.tache === taskId), 'aucun message d’escalade humaine')
  } finally { f.cleanup() }
})

test('Autonomie · RH autonome : un profil inutilisé est muté et affecté à une mission réelle sans agent', async () => {
  const f = fixture()
  try {
    const created = await f.postJson('/edict/creer', { type: 'agent', nom: 'Profil Terrain', role: 'Analyse terrain', directive: 'Analyse les sources réelles du bureau des analyses.', bureau: 'mairie', par: 'libu_hr' })
    assert.equal(created.status, 200, JSON.stringify(created.json))
    const agentId = created.json.cible
    const vue0 = await f.getJson('/edict/autonomie')
    assert.equal(vue0.besoins.profilsInutilises, 1, 'profil réellement sans mission')
    assert.ok(vue0.besoins.bureaux.some(b => b.besoins.missionsSansAgent > 0), 'missions réelles de la hiérarchie sans agent')
    const res = await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const row = f.DB.prepare("SELECT * FROM ville_autonomie_affectations WHERE agent=? AND statut='active'").bind(agentId).first()
    assert.ok(row, 'affectation active persistée en base')
    assert.notEqual(row.bureau, 'mairie', 'affecté hors de son bureau d’origine')
    const mutation = vue.decisions.find(d => d.action === 'muter' && d.cible === agentId && d.ref_mission === row.mission)
    assert.ok(mutation, 'mutation réelle vers le bureau demandeur')
    assert.equal(mutation.declencheur.de, 'mairie')
    assert.equal(mutation.declencheur.vers, row.bureau)
    const affectation = vue.decisions.find(d => d.action === 'affecter' && d.cible === agentId && d.ref_mission === row.mission)
    assert.ok(affectation, 'affectation réelle du profil à la mission sans agent')
    assert.equal(affectation.bureau, row.bureau)
    const pers = await f.getJson('/personnages?id=' + agentId)
    assert.equal(pers.personnage.office, row.bureau, 'bureau réel de l’agent mis à jour')
    assert.equal(pers.personnage.hr.affectation.mission, row.mission)
    assert.ok(pers.personnage.hr.mouvements.some(m => m.action === 'mutation'))
    assert.ok(pers.personnage.hr.mouvements.some(m => m.action === 'affectation'))
    assert.ok(res.autonome.affectations >= 1 && res.autonome.mutations >= 1, 'bilan du cycle avec affectation et mutation')
  } finally { f.cleanup() }
})

test('Autonomie · reprise après redémarrage : tâche sans suite relancée seule puis menée à son terme', async () => {
  const f = fixture()
  try {
    await f.cycle()
    const old = Date.now() - 120000
    const plan = JSON.stringify([{ role: 'hubu', titre: 'Lire les mesures', consigne: 'Lire les mesures réelles de la zone.' }])
    f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,auteur,cree,maj) VALUES(?,?,?,?,?,?,?)")
      .bind('Tâche sans suite avant redémarrage', 'Mesurer une zone après redémarrage', 'en_cours', plan, 'test', old, old).run()
    const taskId = f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
    // Nouveau cycle autonome, comme après un redémarrage du serveur : aucune mémoire en cours, tout vient de la base.
    globalThis.__villeEdictEnCours = new Set()
    const res = await f.cycle()
    assert.ok(res.resumed.includes(taskId), 'tâche reprise par le cycle après redémarrage')
    const vue = await f.getJson('/edict/autonomie')
    const relance = vue.decisions.find(d => d.ref_tache === taskId && d.action === 'relancer')
    assert.ok(relance, 'tâche sans suite relancée avec décision datée')
    assert.ok(relance.declencheur.ageMs >= 30000)
    assert.match(relance.motif, /sans suite/)
    let task = null
    for (let i = 0; i < 120; i++) {
      const edict = await f.getJson('/edict/taches')
      task = edict.taches.find(t => t.id === taskId)
      if (task && ['terminee', 'bloquee', 'rejetee'].includes(task.etat) && Number(task.maj) > old) break
      await new Promise(r => setTimeout(r, 25))
    }
    assert.ok(task, 'tâche toujours lisible après reprise')
    assert.ok(Number(task.maj) > old, 'la relance a réellement repris la tâche')
    assert.notEqual(task.etat, 'en_cours', 'la tâche n’est plus sans suite')
    assert.ok(task.trace.some(x => x.role === 'taizi' && ['relance', 'retour'].includes(x.action)), 'trace réelle de la relance')
  } finally { f.cleanup() }
})

test('Autonomie · un blocage est clos sans humain et le renfort est refusé au plafond (budget compteur)', async () => {
  const f = fixture()
  try {
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='0' WHERE cle='budgetParBureau'").run()
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='0' WHERE cle='plafondAgents'").run()
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='0' WHERE cle='plafondRobots'").run()
    const now = Date.now()
    const plan = JSON.stringify([{ role: 'hubu', titre: 'Lire la source', consigne: 'Lire la source réelle' }])
    const resultats = JSON.stringify([{ role: 'hubu', ok: false, texte: 'Source indisponible' }])
    f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind('Tâche bloquée sans budget', 'Mesurer malgré budget nul', 'bloquee', plan, resultats, 'Blocage réel.', 'test', now - 1000, now - 500).run()
    const taskId = f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
    // Les reprises sont épuisées : le blocage est clos et journalisé.
    for (const action of ['relancer', 'redistribuer']) {
      f.DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(null, now - 2000, 'taizi', 'Taizi', 'delegation', action, taskId, 'Tentative précédente réelle pour la tâche n°' + taskId + '.', 'appliquee').run()
    }
        const res = await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const clore = vue.decisions.find(d => d.ref_tache === taskId && d.action === 'clore_bloquee')
    assert.ok(clore, 'blocage clos sans humain')
    assert.match(clore.motif, /Blocage clos sans attente/)
    assert.match(clore.motif, /Source indisponible/)
    assert.equal(clore.declencheur.bureau, 'analyses')
    assert.ok(!vue.decisions.some(d => d.action === 'escalader_jules'), 'aucune escalade humaine')
    assert.equal(f.DB.prepare('SELECT etat FROM ville_edict_taches WHERE id=?').bind(taskId).first().etat, 'rejetee', 'tâche bloquée close sans humain')
    const refus = vue.decisions.find(d => d.ref_tache === taskId && d.statut === 'refusee' && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action))
    assert.ok(refus, 'renfort refusé journalisé avec son motif')
    assert.match(refus.motif, /Renfort refusé/)
    assert.match(refus.motif, /plafonds agents/)
    assert.match(refus.motif, /budget compteur/)
    assert.match(refus.motif, /plafonds agents/)
    assert.match(refus.motif, /budget compteur/)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE tache=?').bind(taskId).first().n, 0)
    assert.ok(vue.besoins.bureaux.every(b => b.budgetRestant === 0), 'budgets réels intacts')
    assert.equal(vue.counts.escalades, 0)
    assert.equal(res.autonome.escalatees, 0)
    assert.equal(vue.attentes.humaine, 0, 'aucune attente humaine dans l’audit réel')
  } finally { f.cleanup() }
})

test('Autonomie · deux cycles successifs ne créent qu’une seule sanction pour la même faute', async () => {
  const f = fixture()
  try {
    const calls = []
    const modele = f.env.VILLE_MODEL
    f.env.VILLE_MODEL = async input => {
      calls.push(input)
      if (input.personnage?.id === 'libu_hr') return { text: 'Libu HR constate l’état réel du personnel.', model: 'mock-auto' }
      return modele(input)
    }
    const now = Date.now()
    const plaider = output => f.DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,bureau) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind('xingbu', 'cahier', 'edict', JSON.stringify({ tache: 'cahier:lot:5:point:1:tache:1' }), output, 0, now, 5, 'nuit').run()
    const sortie = "Exécution arrêtée : plafond de l'agent atteint (100/100 ₳, exécution à 1 ₳). (tâche du cahier · Économie réelle.)"
    const sanctions = () => f.DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='sanctionner' AND cible='xingbu'").first().n
    plaider(sortie)
    const c1 = await f.cycle()
    assert.equal(sanctions(), 1, 'première sanction journalisée une fois')
    const hr1 = JSON.parse(f.DB.prepare("SELECT data FROM ville_personnages WHERE id='xingbu'").first().data).hr
    assert.equal(hr1.sanctions.length, 1, 'une seule sanction enregistrée dans l’état RH')
    assert.equal(hr1.sanctions[0].faute, 'edict')
    assert.ok(c1.autonome.sanctions >= 1, 'sanction comptée au premier cycle')

    plaider(sortie)
    const c2 = await f.cycle()
    assert.equal(sanctions(), 1, 'la même faute ne crée pas une seconde sanction au cycle suivant')
    const hr2 = JSON.parse(f.DB.prepare("SELECT data FROM ville_personnages WHERE id='xingbu'").first().data).hr
    assert.equal(hr2.sanctions.length, 1, 'compteur de sanctions inchangé')
    assert.equal(hr2.sanctionsAppliquees.filter(s => s.faute === 'edict').length, 1)
    assert.ok(hr2.lastSanctionExecId > hr1.lastSanctionExecId, 'nouvelle exécution prise en compte sans nouvelle sanction')
    assert.equal(c2.autonome.sanctions, 0, 'aucune nouvelle sanction comptée au cycle 2')

    // Libu HR constate la sanction déjà appliquée : le modèle reçoit le fait et sa réponse reste celle du modèle.
    const appelsLibu = calls.filter(c => c.personnage?.id === 'libu_hr')
    assert.ok(appelsLibu.length >= 2, 'le modèle est appelé à chaque campagne RH')
    assert.match(appelsLibu.at(-1).question, /Sanctions déjà appliquées/i)
    assert.match(appelsLibu.at(-1).question, /Xingbu/)
    const decision = f.DB.prepare("SELECT motif FROM ville_autonomie_decisions WHERE action='decider' AND acteur='libu_hr' ORDER BY id DESC LIMIT 1").first()
    assert.equal(decision.motif, 'Libu HR constate l’état réel du personnel.', 'la consigne reste produite par le modèle')
  } finally { f.cleanup() }
})

test('Autonomie · une sanction déjà journalisée avant le correctif n’est pas rejouée', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const motif = "Écart de travail : 1 échec(s) pour 0 succès sur les dernières exécutions (edict)."
    const row = f.DB.prepare("SELECT data FROM ville_personnages WHERE id='xingbu'").first()
    const data = JSON.parse(row.data)
    data.hr = {
      grade: 2, xp: 10, note: 0, evaluations: 5,
      sanctions: [{ at: now - 60000, motif, par: 'libu_hr', echecs: 1, succes: 0 }],
      mouvements: [], affectation: null, office: null,
      lastEvalExecId: 0, lastEvalAt: now - 60000, lastSanctionExecId: 0, lastSanctionAt: now - 60000,
    }
    f.DB.prepare("UPDATE ville_personnages SET data=? WHERE id='xingbu'").bind(JSON.stringify(data)).run()
    f.DB.prepare("INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,cible,cible_label,motif,declencheur,avant,apres,effet,statut,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(null, now - 60000, 'libu_hr', 'Libu HR', 'rh', 'sanctionner', 'xingbu', 'Xingbu', motif,
        JSON.stringify({ executions: 1, succes: 0, echecs: 1, dernieres: [{ outil: 'edict', ok: false }] }), '{}', '{}', '{}', 'appliquee', now - 60000).run()
    f.DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,bureau) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind('xingbu', 'cahier', 'edict', JSON.stringify({ tache: 'cahier:lot:5:point:1:tache:1' }), "Exécution arrêtée : plafond de l'agent atteint (100/100 ₳, exécution à 1 ₳).", 0, now, 5, 'nuit').run()
    const res = await f.cycle()
    const count = f.DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='sanctionner' AND cible='xingbu'").first().n
    assert.equal(count, 1, 'aucune nouvelle sanction pour une faute déjà sanctionnée')
    const hr = JSON.parse(f.DB.prepare("SELECT data FROM ville_personnages WHERE id='xingbu'").first().data).hr
    assert.equal(hr.sanctions.length, 1)
    assert.ok(hr.sanctionsAppliquees.some(s => s.faute === 'edict' && s.par === 'libu_hr'), 'marque persistante de la sanction déjà appliquée')
    assert.equal(res.autonome.sanctions, 0)
  } finally { f.cleanup() }
})

test('Autonomie · une escalade ouverte ne bloque plus la reprise 0/1 ; les escalades restantes sont closes et le renfort refusé est réexaminé', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const plan = JSON.stringify([{ role: 'libu', titre: 'Livrable de mission', consigne: 'Produire le livrable réel de la mission.' }])
    const resultats = JSON.stringify([{ role: 'libu', ok: false, texte: 'clôture impossible — livraison mission-1667-2-libu déjà utilisée' }])
    const insertTask = f.DB.prepare('INSERT INTO ville_edict_taches(id,titre,ordre,etat,plan,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?)')
    insertTask.bind(1667, 'Mission bloquée 1667', 'Mesurer une source réelle', 'bloquee', plan, resultats, 'Blocage réel constaté.', 'test', now - 60000, now - 50000).run()
    insertTask.bind(1669, 'Mission bloquée 1669', 'Produire un livrable réel', 'bloquee', plan, resultats, 'Blocage réel constaté.', 'test', now - 50000, now - 40000).run()
    // Tâche 1670 : reprises réellement épuisées (2/2), elle prouve la clôture et le renfort réexaminé.
    insertTask.bind(1670, 'Mission bloquée 1670', 'Livrable épuisé', 'bloquee', plan, resultats, 'Blocage persistant.', 'test', now - 40000, now - 30000).run()
    const insertDec = f.DB.prepare("INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,cible,cible_label,motif,declencheur,avant,apres,effet,ref_tache,statut,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    const escIds = {}
    for (const id of [1667, 1669]) {
      const r = insertDec.bind(null, now - 10000, 'taizi', 'Taizi', 'delegation', 'escalader_jules', 'tache:' + id, 'Tâche n°' + id,
        'Escalade à Jules restée ouverte pour la tâche n°' + id, '{}', '{}', '{}', '{}', id, 'escaladee', now - 10000).run()
      escIds[id] = Number(r.meta?.last_row_id ?? f.DB.prepare("SELECT MAX(id) id FROM ville_autonomie_decisions WHERE ref_tache=? AND action='escalader_jules'").bind(id).first().id)
    }
    for (const action of ['relancer', 'redistribuer']) {
      f.DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(null, now - 20000, 'taizi', 'Taizi', 'delegation', action, 1670, 'Tentative précédente réelle pour la tâche n°1670.', 'appliquee').run()
    }
    f.DB.prepare('INSERT INTO ville_autonomie_etat(cle,valeur,maj) VALUES(?,?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj')
      .bind('escalade', JSON.stringify({ statut: 'ouverte', tache: 1669, motif: 'Escalade à Jules sur 1669' }), now).run()
    // Ancien refus de renfort sans instantané des plafonds : il ne doit plus bloquer un besoin réel.
    for (const [id, maj] of [[1667, now - 50000], [1669, now - 40000], [1670, now - 30000]]) {
      f.DB.prepare('INSERT INTO ville_autonomie_etat(cle,valeur,maj) VALUES(?,?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj')
        .bind(`renfort:${id}:${maj}`, JSON.stringify({ at: now - 9000, type: null, ok: false, raison: 'ancien refus sans instantané' }), now - 9000).run()
    }

    const res = await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    assert.equal(vue.attentes.humaine, 0, 'plus aucune attente humaine ouverte après le cycle')
    assert.equal(vue.attentes.categories?.escalades_ouvertes?.n || 0, 0, 'aucune escalade ouverte comptée')
    for (const id of [1667, 1669]) {
      const task = f.DB.prepare('SELECT etat FROM ville_edict_taches WHERE id=?').bind(id).first()
      assert.notEqual(task.etat, 'bloquee', 'tâche bloquée avec reprise 0/1 encore possible réellement relancée n°' + id)
      const relance = vue.decisions.find(d => d.ref_tache === id && ['relancer', 'redistribuer'].includes(d.action) && d.statut === 'appliquee')
      assert.ok(relance, 'décision réelle de reprise au journal pour la tâche n°' + id)
      assert.ok(!vue.decisions.some(d => d.action === 'clore_bloquee' && d.ref_tache === id), 'aucune clôture avant épuisement des reprises pour la tâche n°' + id)
      const old = f.DB.prepare('SELECT statut FROM ville_autonomie_decisions WHERE id=?').bind(escIds[id]).first()
      assert.equal(old.statut, 'close_sans_humain', 'ancienne décision escalader_jules passée en close_sans_humain pour la tâche n°' + id)
    }
    const task1670 = f.DB.prepare('SELECT etat FROM ville_edict_taches WHERE id=1670').first()
    assert.equal(task1670.etat, 'rejetee', 'tâche bloquée aux reprises épuisées close sans humain')
    const clore = vue.decisions.find(d => d.action === 'clore_bloquee' && d.ref_tache === 1670 && d.acteur === 'taizi')
    assert.ok(clore, 'décision Taizi clore_bloquee au journal pour la tâche n°1670')
    const etatEsc = JSON.parse(f.DB.prepare("SELECT valeur FROM ville_autonomie_etat WHERE cle='escalade'").first().valeur)
    assert.equal(etatEsc.statut, 'close_sans_humain', 'état escalade ouvert clos par Taizi')
    assert.equal(vue.escalades.filter(d => d.action === 'escalader_jules' && d.statut === 'escaladee').length, 0, 'aucune décision escaladee restante')
    const renfort = vue.decisions.find(d => d.ref_tache === 1670 && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action) && d.statut === 'appliquee')
    assert.ok(renfort, 'besoin réel de renfort réexaminé et satisfait malgré l’ancien refus')
    assert.ok(Number(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE tache=1670').first().n) >= 1, 'agent neuf réellement créé pour le besoin mesuré')
    assert.ok((res.creations || []).length >= 1, 'création remontée par le cycle')
  } finally { f.cleanup() }
})

test('Autonomie · un besoin mesuré hors ATLAS crée un agent avec sa tâche, son livrable et sa décision', async () => {
  const f = fixture()
  try {
    const vue0 = await f.getJson('/edict/autonomie')
    assert.ok(vue0.besoins.fileEnAttente >= 1, 'file ouverte mesurée sans mesure ATLAS pour le bureau de nuit')
    const res = await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const creation = (res.creations || []).find(x => x.bureau === 'nuit' && x.cible)
    assert.ok(creation, 'création réelle pour le besoin mesuré du bureau nuit')
    assert.equal(creation.mesure, 'mission')
    const dec = vue.decisions.find(d => ['recruter', 'creer_sous_agent'].includes(d.action) && d.cible === creation.cible && d.statut === 'appliquee')
    assert.ok(dec, 'décision de recrutement appliquée au journal')
    assert.equal(dec.effet.cree, true)
    assert.equal(dec.effet.mesure, 'mission')
    assert.equal(dec.declencheur.bureau, 'nuit')
    assert.ok(dec.declencheur.fileEnAttente >= 1, 'mesure de départ : file en attente du bureau')
    const task = f.DB.prepare('SELECT * FROM ville_taches_agents WHERE agent=? ORDER BY id DESC LIMIT 1').bind(creation.cible).first()
    assert.ok(task && task.etat === 'terminee', 'tâche agent de la recrue exécutée et terminée')
    assert.ok(JSON.parse(task.livraison || '[]').length >= 1, 'livraison neuve rattachée à la tâche')
    assert.equal(Number(dec.effet.tache_agent), Number(task.id))
    const liv = f.DB.prepare('SELECT * FROM ville_livraisons WHERE agent=? LIMIT 1').bind(creation.cible).first()
    assert.ok(liv && Number(liv.tache_agent) === Number(task.id), 'livraison réelle liée à la tâche')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE cible=?').bind(creation.cible).first().n, 1)
    // Le cycle suivant note le travail livré : la chaîne mesure → décision → tâche → livraison → notation est réelle.
    await f.cycle()
    const vue2 = await f.getJson('/edict/autonomie')
    const note = vue2.decisions.find(d => d.action === 'noter' && d.cible === creation.cible)
    assert.ok(note && note.effet.xpGagne >= 1 && note.declencheur.livraisons >= 1, 'notation XP sur livraison réelle de la recrue')
  } finally { f.cleanup() }
})

test('Autonomie · sans livraison réelle, les succès répétés ne donnent ni XP ni promotion en boucle', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const row = f.DB.prepare("SELECT data FROM ville_personnages WHERE id='zhongshu'").first()
    const data = JSON.parse(row.data)
    data.hr = { grade: 60, xp: 3094, note: 100, evaluations: 5, lastEvalExecId: 0, lastEvalAt: 0, lastPromotionAt: 0, xpApresPromotion: 3094, sanctions: [], mouvements: [], affectation: null }
    f.DB.prepare("UPDATE ville_personnages SET data=? WHERE id='zhongshu'").bind(JSON.stringify(data)).run()
    const addExecs = at => {
      for (let i = 0; i < 11; i++) {
        f.DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms,bureau) VALUES(?,?,?,?,?,?,?,?,?)')
          .bind('zhongshu', 'outil', 'controle-interne', '{}', 'Succès sans livraison', 1, at + i, 5, 'mairie').run()
      }
    }
    addExecs(now)
    await f.cycle()
    let hr = JSON.parse(f.DB.prepare("SELECT data FROM ville_personnages WHERE id='zhongshu'").first().data).hr
    assert.equal(hr.grade, 60, 'aucune promotion sur 11 succès sans livraison')
    assert.equal(hr.xp, 3094, 'aucun XP gagné sans livraison réelle')
    const note = f.DB.prepare("SELECT declencheur,effet FROM ville_autonomie_decisions WHERE action='noter' AND cible='zhongshu' ORDER BY id DESC LIMIT 1").first()
    assert.ok(note, 'notation réelle du travail constaté')
    assert.equal(JSON.parse(note.effet).xpGagne, 0)
    addExecs(now + 3600000)
    await f.cycle()
    hr = JSON.parse(f.DB.prepare("SELECT data FROM ville_personnages WHERE id='zhongshu'").first().data).hr
    assert.equal(hr.grade, 60, 'toujours aucune promotion au cycle suivant sans livraison')
    assert.equal(hr.xp, 3094, 'XP toujours borné par les livraisons')
    const promotions = f.DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='promouvoir'").all().results || []
    for (const p of promotions) {
      const d = JSON.parse(p.declencheur)
      assert.ok(d.livraisons >= 1, 'toute promotion exige une livraison réelle')
      assert.ok(d.livraisonsCumulees >= 1 && d.gradeApres <= d.plafondGrade, 'grade borné par les livraisons cumulées')
    }
    assert.ok(!promotions.some(p => p.cible === 'zhongshu'), 'aucune promotion en boucle pour Zhongshu')
  } finally { f.cleanup() }
})

test('Autonomie · le plafond d’agents compte les actifs, pas les personnages retirés', async () => {
  const f = fixture()
  try {
    // 10 actifs et 24 retirés : plafond 11 laisse une place réelle malgré un total de 34 lignes.
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='11' WHERE cle='plafondAgents'").run()
    const r = await f.postJson('/edict/creer', { type: 'agent', nom: 'Agent place active', role: 'Mesure active', directive: 'Mesure une source réelle.', bureau: 'bases', par: 'libu_hr' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.ok, true)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE nom=?').bind('Agent place active').first().n, 1)
  } finally { f.cleanup() }
})

test('Autonomie · l’écran des décisions est réellement servi et relié à la ville et aux bureaux', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const arch = await (await get('/src/archipelago.js')).text()
  assert.match(arch, /from '\.\/autonomie\.js'/)
  assert.match(arch, /refreshAutonomie/)
  assert.match(arch, /officeAutonomieHtml\(bureaux\)/)
  assert.match(arch, /officeAutonomieHtml\(bureaux\)/)
  assert.match(arch, /data-act="ecran"/)
  const mod = await get('/src/autonomie.js')
  assert.equal(mod.status, 200)
  const js = await mod.text()
  assert.match(js, /export function openAutonomie/)
  assert.match(js, /export function autonomieSummaryHtml/)
  assert.match(js, /\/api\/ville\/edict\/autonomie/)
  assert.match(js, /Donnée déclencheuse|autoProof/)
  assert.match(js, /Qui a décidé|qui a décidé/i)
  assert.match(js, /data-fiche="mission:/)
  assert.match(js, /data-open-autonomie/)
  assert.match(js, /dash\(/)
  const css = await (await get('/src/neighborhood.css')).text()
  assert.match(css, /dialog#autonomie/)
  assert.match(css, /#autonomieBody \.autoRow/)
  assert.match(css, /#autonomieBody \.autoProof/)
  assert.match(css, /@media\(max-width:600px\)[\s\S]*#autonomieBody/)
  // L'API de l'écran existe et répond sans erreur.
  const vue = await (await get('/api/ville/edict/autonomie')).json()
  assert.equal(vue.ok, true)
  assert.ok(vue.actions && vue.actions.recruter && vue.actions.escalader_jules)
})

test('Autonomie · le budget restant affiché n’est jamais négatif après un recrutement ou un robot', async () => {
  const f = fixture()
  try {
    // Budget compteur à 1 ₳ pour un coût de création réel supérieur : le reste est borné à 0, jamais négatif.
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='1' WHERE cle='budgetParBureau'").run()
    const agent = await f.postJson('/edict/creer', { type: 'agent', nom: 'Budget Compteur', role: 'Mesure compteur', directive: 'Mesure le budget compteur sans blocage.', bureau: 'mairie', par: 'libu_hr' })
    assert.equal(agent.status, 200, JSON.stringify(agent.json))
    assert.equal(agent.json.ok, true)
    assert.equal(agent.json.budgetRestant, 0, 'budgetRestant borné à zéro')
    assert.doesNotMatch(agent.json.message, /-\d/)
    const robot = await f.postJson('/edict/creer', { type: 'robot', nom: 'Robot Compteur', role: 'Mesure robot compteur', bureau: 'mairie', par: 'gongbu' })
    assert.equal(robot.status, 200, JSON.stringify(robot.json))
    assert.equal(robot.json.ok, true)
    assert.equal(robot.json.budgetRestant, 0, 'budgetRestant robot borné à zéro')
    assert.doesNotMatch(robot.json.message, /-\d/)
    const vue = await f.getJson('/edict/autonomie')
    assert.ok(vue.besoins.bureaux.every(b => b.budgetRestant >= 0), 'aucun budget restant négatif dans la vue')
  } finally { f.cleanup() }
})

test('Autonomie · un profil inutilisé est affecté à une tâche de file en attente avant toute création neuve', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict/autonomie')
    const created = await f.postJson('/edict/creer', { type: 'agent', nom: 'Profil File Nuit', role: 'Analyse file nuit', directive: 'Analyse la file réelle du bureau de nuit.', bureau: 'nuit', par: 'libu_hr' })
    assert.equal(created.status, 200, JSON.stringify(created.json))
    const agentId = created.json.cible
    await f.getJson('/edict/autonomie')
    // Chaque mission existante est couverte par une affectation active : seul le besoin de file du bureau de nuit reste mesuré.
    const missions = f.DB.prepare("SELECT id FROM ville_hierarchie_missions WHERE statut IN ('planifiee','en_cours','bloquee')").all().results
    const insAff = f.DB.prepare('INSERT INTO ville_autonomie_affectations(mission,agent,role,bureau,projet,motif,cycle,at,statut) VALUES(?,?,?,?,?,?,?,?,?)')
    for (const m of missions) insAff.bind(m.id, 'porteur-' + m.id, 'mission', 'source', null, 'scénario test file seule', null, Date.now(), 'active').run()
    const vue0 = await f.getJson('/edict/autonomie')
    assert.equal(vue0.besoins.missionsSansAgent, 0, 'aucune mission sans agent dans ce scénario')
    assert.ok(vue0.besoins.bureaux.find(b => b.id === 'nuit').besoins.fileEnAttente >= 1, 'file réelle en attente au bureau de nuit')
    assert.equal(vue0.besoins.profilsInutilises, 1, 'un profil neuf sans exécution ni livraison')
    await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const row = f.DB.prepare("SELECT * FROM ville_autonomie_affectations WHERE agent=? AND statut='active'").bind(agentId).first()
    assert.ok(row, 'affectation active persistée en base')
    assert.match(row.mission, /^file:/, 'affecté à une tâche réelle de la file')
    const affectation = vue.decisions.find(d => d.action === 'affecter' && d.cible === agentId && d.ref_mission === row.mission)
    assert.ok(affectation, 'décision d’affectation au journal')
    assert.equal(affectation.bureau, 'nuit')
    assert.equal(affectation.declencheur.fileEnAttente >= 1, true)
    assert.equal(vue.besoins.bureaux.find(b => b.id === 'nuit').besoins.profilsInutilises, 0, 'le profil du bureau de nuit n’est plus compté inutilisé')
    assert.ok(!vue.decisions.some(d => d.bureau === 'nuit' && ['recruter', 'creer_sous_agent', 'commander_robot'].includes(d.action)), 'aucune création neuve au bureau de nuit : le profil existant a servi')
  } finally { f.cleanup() }
})
