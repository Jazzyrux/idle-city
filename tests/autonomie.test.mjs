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

test('Autonomie · la boucle réelle enchaîne les zones par la hiérarchie, sans recrutement ni affectation automatique', async () => {
  const f = fixture()
  try {
    const c1 = await f.cycle()
    assert.equal(c1.nothing, false)
    assert.equal(c1.creations.length, 0, 'aucun robot ni agent créé automatiquement')
    const c2 = await f.cycle()
    assert.equal(c2.nothing, false)
    assert.equal(c2.creations.length, 0)
    assert.notEqual(c2.region.code, c1.region.code, 'zone suivante réellement différente')
    await f.cycle()
    await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const actions = new Set(vue.decisions.map(d => d.action))
    for (const a of ['choisir_zone', 'deleguer', 'mesurer', 'noter', 'creer_mission', 'ouvrir_projet', 'auditer']) {
      assert.ok(actions.has(a), 'décision autonome réelle attendue : ' + a)
    }
    for (const old of ['recruter', 'commander_robot', 'creer_sous_agent', 'affecter', 'muter', 'escalader_jules']) {
      assert.ok(!actions.has(old), 'décision de coquille vide supprimée : ' + old)
    }
    assert.equal(vue.counts.recrutements, 0)
    assert.equal(vue.counts.cycles, 4)
    assert.equal(vue.equipe.actifs.length, 10, 'équipe active inchangée')
    assert.equal(vue.equipe.retires.length, 24)
    assert.ok(vue.decisions.some(d => d.action === 'noter'), 'notation réelle des agents actifs évalués')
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
    const edict = await f.getJson('/edict')
    assert.ok(!edict.agents.some(a => a.nom === 'Veilleur ATLAS'))
    assert.ok(!edict.robots.some(r => r.nom === 'Atlas'))
    const creations = f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations').first().n
    assert.equal(creations, 0, 'aucune création persistée')
    assert.ok(vue.besoins.bureaux.every(b => b.budgetRestant === 300), 'budgets intacts : aucune dépense automatique')
    const hubu = vue.hr.find(x => x.id === 'hubu')
    assert.ok(hubu && hubu.xp > 0 && hubu.evaluations > 0 && hubu.derMouvement, 'notation et dernier mouvement persistants')
    // Aucun agent retiré n'est noté ni n'exécute de tâche.
    const retires = new Set(vue.equipe.retires.map(r => r.agent))
    assert.ok(vue.decisions.filter(d => d.action === 'noter').every(d => !retires.has(d.cible)), 'seuls les actifs sont notés')
  } finally { f.cleanup() }
})

test('Autonomie · notation, sanction, renfort réel et escalade à Jules d’un blocage persistant', async () => {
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
    const escalade = vue.decisions.find(d => d.action === 'escalader_jules' && d.ref_tache === taskId)
    assert.ok(escalade, 'blocage réel escaladé à Jules par une décision datée')
    assert.equal(escalade.statut, 'escaladee')
    assert.equal(escalade.acteur, 'taizi')
    assert.match(escalade.motif, /Blocage réel : tâche n°/)
    assert.ok(escalade.declencheur.tentatives >= 2 && escalade.declencheur.maxTentatives === 2)
    assert.equal(vue.counts.escalades, 1, 'escalade humaine comptée')
    assert.equal(vue.escalades.length, 1)
    assert.equal(res.autonome.escalatees, 1)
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
    assert.ok(feed.messages.some(m => m.kind === 'escalade' && m.meta?.tache === taskId), 'message d’escalade réelle à Jules dans le conseil')
    const etatEsc = vue.etat?.escalade
    assert.ok(etatEsc && etatEsc.tache === taskId && etatEsc.statut === 'ouverte', 'état d’escalade persisté')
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

test('Autonomie · un blocage sans budget est escaladé à Jules et le renfort est refusé avec son motif', async () => {
  const f = fixture()
  try {
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='0' WHERE cle='budgetParBureau'").run()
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
    const escalade = vue.decisions.find(d => d.ref_tache === taskId && d.action === 'escalader_jules')
    assert.ok(escalade, 'blocage escaladé à Jules')
    assert.match(escalade.motif, /Blocage réel : tâche n°/)
    assert.match(escalade.motif, /Source indisponible/)
    assert.equal(escalade.declencheur.bureau, 'analyses')
    const refus = vue.decisions.find(d => d.ref_tache === taskId && d.statut === 'refusee' && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action))
    assert.ok(refus, 'renfort refusé journalisé avec son motif')
    assert.match(refus.motif, /Renfort refusé/)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE tache=?').bind(taskId).first().n, 0)
    assert.ok(vue.besoins.bureaux.every(b => b.budgetRestant === 0), 'budgets réels intacts')
    assert.equal(vue.counts.escalades, 1)
    assert.equal(res.autonome.escalatees, 1)
  } finally { f.cleanup() }
})

test('Autonomie · l’écran des décisions est réellement servi et relié à la ville et aux bureaux', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const arch = await (await get('/src/archipelago.js')).text()
  assert.match(arch, /from '\.\/autonomie\.js'/)
  assert.match(arch, /refreshAutonomie/)
  assert.match(arch, /autonomieSummaryHtml\(\)/)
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
