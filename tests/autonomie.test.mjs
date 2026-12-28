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
    assert.ok(vue.besoins.profilsInutilises > 0, 'profils de base réellement sans affectation active')
    assert.ok(vue.besoins.agents >= 20, 'effectif réel lu dans les personnages')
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

test('Autonomie · la boucle réelle recrute, affecte, mute et fait progresser les agents selon les besoins constatés', async () => {
  const f = fixture()
  try {
    const c1 = await f.cycle()
    assert.equal(c1.nothing, false)
    assert.ok(c1.creations.some(c => c.type === 'robot'), 'robot réellement commandé quand les règles le permettent')
    const c2 = await f.cycle()
    assert.ok(c2.creations.some(c => c.type === 'agent'), 'agent réellement recruté au cycle suivant')
    await f.cycle()
    await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const actions = new Set(vue.decisions.map(d => d.action))
    for (const a of ['choisir_zone', 'deleguer', 'recruter', 'commander_robot', 'affecter', 'noter']) {
      assert.ok(actions.has(a), 'décision autonome réelle attendue : ' + a)
    }
    assert.ok(vue.decisions.filter(d => d.action === 'affecter').length >= 3, 'profils inutilisés affectés à des missions sans agent')
    assert.ok(actions.has('muter'), 'mutation réelle vers un bureau qui a un besoin supérieur')
    assert.ok(vue.affectations.some(a => a.statut === 'active' && a.agent && a.mission), 'affectation active persistée')
    assert.ok(vue.decisions.some(d => d.action === 'promouvoir'), 'progression réelle d’un agent après notation')
    assert.ok(vue.counts.recrutements >= 2)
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
    const rec = vue.decisions.find(d => d.action === 'recruter')
    assert.ok(rec.declencheur.zonesRestantes > 0 || rec.declencheur.mesuresEnAttente > 0 || rec.declencheur.budgetRestant != null)
    // Les créations réelles consomment le budget du bureau et ajoutent des personnages persistants.
    const edict = await f.getJson('/edict')
    assert.ok(edict.agents.some(a => a.nom === 'Veilleur ATLAS'))
    assert.ok(edict.robots.some(r => r.nom === 'Atlas'))
    const creations = f.DB.prepare('SELECT type,bureau,cout FROM ville_edict_creations').all().results
    assert.ok(creations.length >= 2 && creations.every(c => Number(c.cout) > 0 && c.bureau))
    const needBureaux = vue.besoins.bureaux
    for (const c of creations) {
      const b = needBureaux.find(x => x.id === c.bureau)
      assert.ok(b && b.budgetRestant < 300, 'budget restant réel décrémenté pour ' + c.bureau)
    }
    const mutations = vue.decisions.filter(d => d.action === 'muter')
    assert.ok(mutations.every(d => d.avant.office && d.apres.office && d.avant.office !== d.apres.office))
    const hubu = vue.hr.find(x => x.id === 'hubu')
    assert.ok(hubu && hubu.xp > 0 && hubu.evaluations > 0 && hubu.derMouvement, 'notation et dernier mouvement persistants')
    assert.equal(vue.counts.cycles, 4)
  } finally { f.cleanup() }
})

test('Autonomie · notation, sanction, renfort sur tâche bloquée et escalade réelle à Jules', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const insertTask = f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?)")
    const plan = JSON.stringify([{ role: 'hubu', titre: 'Lire la source', consigne: 'Lire la source réelle' }])
    const resultats = JSON.stringify([{ role: 'hubu', ok: false, texte: 'Source locale illisible : fichier absent' }])
    const id = Number(insertTask.bind('Tâche bloquée de test', 'Mesurer une source réelle', 'bloquee', plan, resultats, 'Blocage réel constaté.', 'test', now - 60000, now - 50000).run().meta?.last_row_id ?? 0)
    const taskId = id || f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
    // Deux reprises déjà tentées : la limite réelle des règles est atteinte, le blocage remonte à Jules.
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
    assert.ok(escalade, 'vrai blocage remonté à Jules')
    assert.equal(escalade.statut, 'escaladee')
    assert.equal(escalade.acteur, 'taizi')
    assert.match(escalade.motif, /Blocage réel/)
    assert.ok(escalade.declencheur.tentatives >= 2 && escalade.declencheur.maxTentatives === 2)
    assert.ok(vue.counts.escalades >= 1)
    assert.ok(vue.escalades.some(d => d.ref_tache === taskId))
    // Le renfort RH est créé dans les cadres existants pour cette tâche bloquée.
    const renfort = vue.decisions.find(d => d.ref_tache === taskId && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action) && d.statut === 'appliquee')
    assert.ok(renfort, 'renfort réellement créé pour la tâche bloquée')
    assert.match(renfort.motif, /tâche n°\d+ bloquée/)
    assert.ok(renfort.declencheur.raison && renfort.declencheur.budgetRestant >= 0)
    const creation = f.DB.prepare('SELECT * FROM ville_edict_creations WHERE tache=?').bind(taskId).first()
    assert.ok(creation && ['sous-agent', 'agent', 'robot'].includes(creation.type))
    assert.ok(Number(creation.cout) > 0)
    const pers = await f.getJson('/personnages')
    assert.ok(pers.personnages.some(p => p.name === 'Renfort ' + taskId), 'renfort persistant dans les personnages')
    const trace = await f.getJson('/edict/taches')
    const task = trace.taches.find(t => t.id === taskId)
    assert.ok(task.trace.some(x => x.role === 'libu_hr' && ['creer_sous_agent', 'creer_agent', 'creer_robot'].includes(x.action)))
    // Sanction et note réelles sur l'agent en échec.
    const sanction = vue.decisions.find(d => d.action === 'sanctionner' && d.cible === 'xingbu')
    assert.ok(sanction, 'sanction RH réelle sur échec constaté')
    assert.equal(sanction.declencheur.echecs, 1)
    assert.equal(sanction.declencheur.succes, 0)
    const xing = vue.hr.find(x => x.id === 'xingbu')
    assert.equal(xing.note, 0)
    assert.ok(xing.sanctions >= 1)
    assert.ok(res.autonome.escalatees >= 1)
    const feed = await f.getJson('/messages?channel=place:conseil')
    assert.ok(feed.messages.some(m => m.kind === 'escalade' && m.meta?.tache === taskId), 'message d’escalade dans le fil réel')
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

test('Autonomie · un renfort refusé par le budget réel est journalisé avec un motif, sans création', async () => {
  const f = fixture()
  try {
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='0' WHERE cle='budgetParBureau'").run()
    const now = Date.now()
    const plan = JSON.stringify([{ role: 'hubu', titre: 'Lire la source', consigne: 'Lire la source réelle' }])
    const resultats = JSON.stringify([{ role: 'hubu', ok: false, texte: 'Source indisponible' }])
    f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind('Tâche bloquée sans budget', 'Mesurer malgré budget nul', 'bloquee', plan, resultats, 'Blocage réel.', 'test', now - 1000, now - 500).run()
    const taskId = f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
    // Les reprises sont épuisées : la tâche reste réellement bloquée et le besoin RH est constaté.
    for (const action of ['relancer', 'redistribuer']) {
      f.DB.prepare('INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,action,ref_tache,motif,statut) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(null, now - 2000, 'taizi', 'Taizi', 'delegation', action, taskId, 'Tentative précédente réelle pour la tâche n°' + taskId + '.', 'appliquee').run()
    }
    await f.cycle()
    const vue = await f.getJson('/edict/autonomie')
    const refus = vue.decisions.find(d => d.ref_tache === taskId && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action) && d.statut === 'refusee')
    assert.ok(refus, 'refus réel journalisé pour la tâche bloquée')
    assert.match(refus.motif, /Renfort refusé/)
    assert.match(refus.motif, /budget restant 0 ₳/)
    assert.equal(vue.decisions.some(d => d.ref_tache === taskId && ['creer_sous_agent', 'recruter', 'commander_robot'].includes(d.action) && d.statut === 'appliquee'), false, 'aucune création hors budget')
    const creations = f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE tache=?').bind(taskId).first().n
    assert.equal(creations, 0)
    assert.ok(vue.besoins.bureaux.every(b => b.budgetRestant === 0))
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
