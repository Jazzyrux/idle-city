import test from 'node:test'
import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function makeModel(plan) {
  const calls = []
  const model = async input => {
    calls.push(input)
    const id = input.personnage.id
    if (id === 'taizi' || id === 'main') return { text: `${input.personnage.name} enregistre l'ordre et crée la tâche.`, model: 'mock-edict' }
    if (id === 'zhongshu') {
      const text = plan === undefined
        ? JSON.stringify({ taches: [
          { role: 'hubu', titre: 'Lire ISTAT', consigne: 'Pharmacies ISTAT de la région 18' },
          { role: 'bingbu', titre: 'Vérifier', consigne: 'Vérifie les pharmacies ISTAT de la région 18' },
        ] })
        : typeof plan === 'function' ? plan(input) : plan
      return { text, model: 'mock-edict' }
    }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan complet et concret.' }), model: 'mock-edict' }
    if (id === 'shangshu') return { text: 'Rapport final compilé à partir des résultats réels.', model: 'mock-edict' }
    return { text: `${input.personnage.name} a exécuté la sous-tâche.`, model: 'mock-edict' }
  }
  return { model, calls }
}

async function waitTask(getJson, id, done = ['terminee', 'rejetee', 'bloquee']) {
  for (let i = 0; i < 200; i++) {
    const edict = await getJson('/edict')
    const t = edict.taches.find(x => x.id === id)
    if (t && done.includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 20))
  }
  throw Error('tâche non terminée : ' + id)
}

function fixture({ plan, extra = {}, withModel = true } = {}) {
  const DB = openDB()
  const { model, calls } = makeModel(plan)
  const env = { DB, ...(withModel ? { VILLE_MODEL: model } : {}), ...extra }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  return { DB, env, calls, request, getJson }
}

test('Edict · les 12 rôles du pack sont des personnages réels en base, rattachés aux bureaux existants', async () => {
  const { DB, getJson } = fixture()
  const edict = await getJson('/edict')
  assert.equal(edict.roles.length, 12)
  const ids = edict.roles.map(r => r.id)
  for (const id of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'libu', 'bingbu', 'xingbu', 'gongbu', 'libu_hr', 'zaochao', 'main']) assert.ok(ids.includes(id), id)
  const org = await getJson('/organisation')
  const list = await getJson('/personnages')
  for (const role of edict.roles) {
    assert.ok(role.directive && role.directive.length > 30, 'directive écrite pour ' + role.id)
    assert.ok(Array.isArray(role.peutParlerA), 'matrice de permissions pour ' + role.id)
    assert.ok(org.bureaux.some(b => b.id === role.office), 'bureau existant pour ' + role.id)
    const ch = list.personnages.find(p => p.id === role.id)
    assert.ok(ch, 'personnage en base : ' + role.id)
    assert.equal(ch.instruction, role.directive)
  }
  const taizi = await getJson('/personnages?id=taizi')
  assert.equal(taizi.personnage.directive, edict.roles.find(r => r.id === 'taizi').directive)
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_personnages').first().n, list.personnages.length)
  // Compatibilité : l'ancien rôle main existe et parle comme taizi.
  assert.ok(edict.roles.some(r => r.id === 'main' && r.directive.includes('taizi')))
  // Les règles de la ville autonome sont en base et affichées par l'API.
  assert.equal(edict.compteurs.plafondAgents, 48)
  assert.equal(edict.compteurs.plafondRobots, 8)
  assert.ok(edict.budgets.length === org.bureaux.length && edict.budgets.every(b => b.budget > 0))
})

test('Edict · une conversation simple avec Taizi reçoit une réponse sans créer de tâche', async () => {
  const { DB, calls, request, getJson } = fixture()
  const r = await (await request('/edict/ordre', { text: 'Salut, comment va la ville ?' })).json()
  assert.equal(r.ok, true)
  assert.equal(r.tache, undefined)
  assert.match(r.messages.at(-1).body, /Taizi/)
  assert.equal(calls.at(-1).personnage.id, 'taizi')
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_edict_taches').first().n, 0)
  const edict = await getJson('/edict')
  assert.equal(edict.taches.length, 0)
})

test('Edict · un ordre réel à Taizi traverse tout le flux et laisse une trace en base', async () => {
  const { DB, calls, request, getJson } = fixture()
  const r = await (await request('/edict/ordre', { text: 'Fais un rapport sur les pharmacies ISTAT de la région 18.' })).json()
  assert.equal(r.ok, true)
  assert.ok(r.tache, 'une tâche réelle est créée')
  const t = await waitTask(getJson, r.tache)
  assert.equal(t.etat, 'terminee')
  assert.equal(t.plan.length, 2)
  assert.equal(t.revue, 'approuve')
  assert.match(t.rapport, /Bilan shangshu : 2\/2 sous-tâche\(s\) réussie\(s\)/)
  const roles = t.trace.map(x => x.role)
  for (const role of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu']) assert.ok(roles.includes(role), 'trace de ' + role)
  assert.ok(t.trace.some(x => x.role === 'menxia' && x.action === 'approbation' && x.detail.includes('Plan complet')))
  // Les rôles ont réellement été appelés au modèle.
  const called = calls.map(c => c.personnage.id)
  // Taizi répond tout de suite sans bloquer sur le modèle ; les autres rôles passent par lui.
  for (const role of ['zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu']) assert.ok(called.includes(role), 'modèle appelé pour ' + role)
  assert.ok(r.message?.body?.includes('Tâche réelle n°' + r.tache))
  // Un outil réel a été appelé par un ministère et tracé dans le journal des exécutions.
  const journal = await getJson('/executions')
  assert.ok(journal.executions.some(e => e.kind === 'outil' && e.tool === 'istat' && e.personnage === 'hubu' && e.ok === 1))
  assert.ok(DB.prepare('SELECT COUNT(*) n FROM ville_edict_trace WHERE tache=?').bind(r.tache).first().n >= 8)
  assert.ok(DB.prepare("SELECT COUNT(*) n FROM ville_edict_taches WHERE etat='terminee'").first().n === 1)
  // Le rapport final arrive dans le fil de Taizi.
  const taizi = await getJson('/personnages?id=taizi')
  assert.ok(taizi.messages.some(m => m.kind === 'rapport' && m.body.includes('Tâche n°' + r.tache)))
})

test('Edict · menxia refuse vraiment un plan vide et le renvoie à zhongshu', async () => {
  const { request, getJson } = fixture({ plan: JSON.stringify({ taches: [] }) })
  const r = await (await request('/edict/ordre', { text: 'Prépare un rapport sur les pharmacies de la région 18.' })).json()
  assert.ok(r.tache)
  const t = await waitTask(getJson, r.tache)
  assert.equal(t.etat, 'rejetee')
  assert.equal(t.plan.length, 0)
  assert.equal(t.revue, 'rejete')
  assert.match(t.revue_motif, /Plan vide/)
  assert.ok(t.trace.some(x => x.role === 'menxia' && x.action === 'rejet' && x.ok === 0 && /Plan vide/.test(x.detail)))
  assert.ok(t.trace.some(x => x.role === 'menxia' && x.action === 'retour'), 'le rejet retourne en planification')
  // Aucune sous-tâche n'a été exécutée après un plan vide.
  assert.ok(!t.trace.some(x => x.role === 'hubu' || x.role === 'shangshu'))
})

test('Edict · la matrice de permissions bloque shangshu vers un rôle hors ministères', async () => {
  const { request, getJson } = fixture({ plan: JSON.stringify({ taches: [{ role: 'inconnu', titre: 'Sous-tâche hors matrice', consigne: 'Faire quelque chose.' }] }) })
  const r = await (await request('/edict/ordre', { text: 'Organise une mission de contrôle.' })).json()
  const t = await waitTask(getJson, r.tache)
  assert.equal(t.etat, 'bloquee')
  assert.equal(t.rapport.startsWith('Bilan shangshu : 0/1'), true)
  assert.ok(t.trace.some(x => x.role === 'shangshu' && x.action === 'refus' && /matrice de permissions/.test(x.detail)))
})

test('Edict · la ville crée seule agents, sous-agents et robots, avec coût, plafonds et budget par bureau', async () => {
  const { DB, request, getJson } = fixture()
  // Agent créé et enregistré par libu_hr.
  const agent = await (await request('/edict/creer', { type: 'agent', nom: 'Veilleur Nord', role: 'Veilleur des sources', directive: 'Surveille les sources réelles du nord.', bureau: 'source', par: 'libu_hr' })).json()
  assert.equal(agent.ok, true)
  assert.equal(agent.cout, 40)
  const list = await getJson('/personnages')
  const created = list.personnages.find(p => p.id === agent.cible)
  assert.ok(created, 'le nouvel agent sort de ville_personnages')
  assert.equal(created.bureau, 'Bureau des sources')
  assert.equal(created.instruction, 'Surveille les sources réelles du nord.')
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_edict_creations WHERE cible=?').bind(agent.cible).first().n, 1)
  // Sous-agent rattaché à taizi, visible dans son fil.
  const sub = await (await request('/edict/creer', { type: 'sous-agent', nom: 'Auxiliaire Orion', parent: 'taizi', directive: 'Assiste Taizi dans le tri des ordres.', par: 'libu_hr' })).json()
  assert.equal(sub.ok, true)
  const taizi = await getJson('/personnages?id=taizi')
  assert.ok(taizi.messages.some(m => m.kind === 'sous-agent' && m.body.includes('Auxiliaire Orion')))
  const subChar = (await getJson('/personnages?id=' + sub.cible)).personnage
  assert.equal(subChar.parent, 'taizi')
  // Robot produit par un agent, avec fonction, coût et statut ; il remonte dans la liste de la carte.
  const robot = await (await request('/edict/creer', { type: 'robot', nom: 'Rivet', role: 'Surveiller les sources', par: 'gongbu' })).json()
  assert.equal(robot.ok, true)
  assert.equal(robot.cout, 60)
  const edict = await getJson('/edict')
  assert.equal(edict.robots.length, 1)
  assert.equal(edict.robots[0].nom, 'Rivet')
  assert.equal(edict.robots[0].statut, 'actif')
  assert.match(edict.robots[0].fonction, /Surveiller les sources/)
  assert.equal(edict.compteurs.robots, 1)
  assert.ok(edict.agents.some(a => a.id === agent.cible && a.type === 'agent'))
  assert.ok(edict.agents.some(a => a.id === sub.cible && a.type === 'sous-agent' && a.parent === 'taizi'))
  // La carte lit les robots réels de la base.
  const feed = await (await worker.fetch(new Request('https://local/src/feed.js'), { DB })).text()
  assert.match(feed, /\/api\/ville\/edict/)
  assert.match(feed, /base\.robots=/)
  const life = await (await worker.fetch(new Request('https://local/src/life.js'), { DB })).text()
  assert.match(life, /staff\?\.robots/)
  // Plafond de robots : un second robot est refusé.
  DB.prepare("UPDATE ville_edict_regles SET valeur='1' WHERE cle='plafondRobots'").bind().run()
  const cap = await request('/edict/creer', { type: 'robot', nom: 'Rivet 2', role: 'Trop de robots', par: 'gongbu' })
  assert.equal(cap.status, 409)
  assert.match((await cap.json()).error, /Plafond de robots/)
  // Budget compteur : le bureau des sources a déjà dépensé plus que 50 ₳ ; la création passe quand même,
  // le dépassement reste un compteur lisible (coût et reste négatif), jamais un refus.
  DB.prepare("UPDATE ville_edict_regles SET valeur='50' WHERE cle='budgetParBureau'").bind().run()
  const avantBudget = DB.prepare('SELECT COUNT(*) n FROM ville_personnages').first().n
  const over = await request('/edict/creer', { type: 'agent', nom: 'Agent au-dessus du plafond', directive: 'Créé malgré le plafond, budget compteur.', bureau: 'source', par: 'libu_hr' })
  assert.equal(over.status, 200, 'le budget ne bloque plus une création')
  const overJson = await over.json()
  assert.equal(overJson.ok, true)
  assert.match(overJson.message, /reste .* ₳ sur le bureau/)
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ville_personnages').first().n, avantBudget + 1)
  assert.ok(DB.prepare("SELECT COUNT(*) n FROM ville_edict_creations WHERE nom='Agent au-dessus du plafond'").first().n === 1)
})

test('Edict · un ordre de création fait fabriquer un robot par gongbu pendant la tâche', async () => {
  const { request, getJson } = fixture({ plan: JSON.stringify({ taches: [{ role: 'libu', titre: 'Documenter le robot', consigne: 'Rédige la fiche du robot Boussole.' }] }) })
  const r = await (await request('/edict/ordre', { text: 'Crée un robot nommé Boussole pour surveiller les sources.' })).json()
  assert.ok(r.tache)
  const t = await waitTask(getJson, r.tache)
  const edict = await getJson('/edict')
  assert.equal(t.etat, 'terminee')
  assert.match(t.rapport, /Bilan shangshu : 2\/2/)
  assert.ok(t.trace.some(x => x.role === 'gongbu' && x.action === 'creer_robot' && x.ok === 1 && /Boussole/.test(x.detail)))
  assert.ok(edict.robots.some(x => x.nom === 'Boussole' && x.cree_par === 'gongbu'))
  const agent = await (await request('/edict/creer', { type: 'agent', nom: 'Sentinelle Sud', directive: 'Garde les sources du sud.', parent: 'hubu', par: 'libu_hr' })).json()
  assert.equal(agent.ok, true)
  assert.equal(agent.agent.parent, 'hubu')
})

test('Edict · données du pack dans un seul fichier et migration dédiée', async () => {
  const pack = JSON.parse(await (await worker.fetch(new Request('https://local/data/ville/edict.json'), { DB: openDB() })).text())
  assert.equal(pack.roles.length, 12)
  assert.ok(pack.roles.every(r => r.directive && r.peutParlerA))
  const sql = await (await worker.fetch(new Request('https://local/src/ville.js'), { DB: openDB() })).text()
  assert.match(sql, /data-ordonner/)
  assert.match(sql, /composeOrdonner/)
})

test('Edict · un ordre rend son identifiant tout de suite et GET /edict/taches expose statut, étape et mise à jour', async () => {
  const DB = openDB()
  const slow = async input => {
    await new Promise(r => setTimeout(r, 250))
    const id = input.personnage.id
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Lire ISTAT', consigne: 'Pharmacies ISTAT de la région 18' }] }), model: 'slow' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel.' }), model: 'slow' }
    return { text: `${input.personnage.name} a travaillé.`, model: 'slow' }
  }
  const env = { DB, VILLE_MODEL: slow }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), env)
  const started = Date.now()
  const r = await (await request('/edict/ordre', { text: 'Fais un rapport sur les pharmacies ISTAT de la région 18.' })).json()
  const elapsed = Date.now() - started
  assert.equal(r.ok, true)
  assert.ok(r.tache, 'identifiant rendu')
  assert.ok(elapsed < 2000, 'réponse immédiate : ' + elapsed + ' ms')
  const list = await request('/edict/taches')
  assert.equal(list.status, 200)
  const body = await list.json()
  const t = body.taches.find(x => x.id === r.tache)
  assert.ok(t)
  assert.ok(t.etat && t.statut === t.etat)
  assert.equal(typeof t.etape, 'string')
  assert.ok(t.etape.length > 0)
  assert.ok(Number.isFinite(t.maj))
  const done = await waitTask(async path => (await request(path)).json(), r.tache)
  assert.equal(done.etat, 'terminee')
})

test('Edict · le cycle autonome mesure de nouvelles zones et thèmes, crée quand le budget le permet et remplit le fil', async () => {
  const { mkdtempSync, readdirSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'idle-cycle-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const { DB, getJson } = fixture()
    const cycleModel = async input => {
      const id = input.personnage?.id
      if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel et daté, mesures et sources vérifiables.' }), model: 'mock' }
      if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Mesurer la zone', consigne: 'Lire les sources réelles de la zone.' }] }), model: 'mock' }
      if (id === 'shangshu') return { text: 'Rapport du cycle compilé par shangshu à partir des livraisons réelles.', model: 'mock' }
      return { text: 'ok', model: 'mock' }
    }
    const post = path => worker.fetch(new Request('https://local/api/ville' + path, { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}' }), { DB, VILLE_MODEL: cycleModel })
    // Ancienne livraison fautive (unité avec nom de région) : le cycle la retire.
    const { writeFileSync } = await import('node:fs')
    const legacy = 'idle-source-equipements-lombardie-it-01-20261216.json'
    writeFileSync(join(dir, legacy), '{}')
    const c1 = await (await post('/edict/cycle')).json()
    assert.equal(readdirSync(dir).includes(legacy), false, 'ancienne livraison fautive retirée')
    assert.equal(c1.ok, true)
    assert.equal(c1.nothing, false)
    assert.equal(c1.region.code, '01', 'première région réelle hors Calabre')
    assert.ok(c1.livraisons.length >= 5, 'livraisons santé et territoire : ' + c1.livraisons.length)
    assert.ok(c1.livraisons.some(l => l.theme === 'sante' && l.zone.region === '01'))
    assert.ok(c1.livraisons.some(l => l.theme === 'territoire' && l.zone.region === '01'), 'nouveau thème territoire')
    assert.ok(c1.livraisons.every(l => l.agent && l.source?.name && l.measuredAt && l.fichier))
    // L'unité suit la zone réelle : aucun nom de région dans l'unité, thème territoire réel.
    const equip = c1.livraisons.find(l => l.unit === 'équipements')
    assert.ok(equip, 'livraison équipements')
    assert.equal(equip.theme, 'territoire')
    assert.equal(equip.zone.label, 'Piemonte')
    assert.ok(c1.livraisons.every(l => !/lombard/i.test(String(l.unit || ''))), 'unité sans nom de région')
    assert.ok(c1.livraisons.every(l => !/lombard/i.test(String(l.id || ''))), 'identifiant sans nom de région dans l’unité')
    assert.ok(c1.creations.length >= 1, 'recrutement sur besoin mesuré (mesures ATLAS manquantes)')
    assert.ok(c1.creations.every(x => x.type === 'agent' && x.zone && x.roleMesure), 'chaque recrue est rattachée à une zone et un rôle de mesure réels')
    assert.ok(c1.tachesAgents.length >= 3, 'tâches d’agent distribuées pendant le cycle')
    assert.ok(c1.livraisons.every(l => l.task?.agentTask != null), 'chaque livraison rattachée à sa tâche d’agent')
    const c2 = await (await post('/edict/cycle')).json()
    assert.equal(c2.ok, true)
    assert.equal(c2.reprise, true, 'le cycle suivant exécute d’abord les tâches ouvertes des recrues')
    assert.ok(Array.isArray(c2.livraisons) && c2.livraisons.length >= 1, 'livraisons des recrues exécutées au cycle suivant')
    assert.ok((c2.creations || []).every(x => x.type === 'agent' && x.zone && x.roleMesure), 'recrutements du 2e cycle rattachés à un besoin mesuré')
    const edict = await getJson('/edict')
    assert.ok(!edict.robots.some(r => r.nom === 'Atlas'), 'pas de robot compteur créé')
    assert.ok(!edict.agents.some(a => a.nom === 'Veilleur ATLAS'), 'pas d’agent compteur créé')
    const equipe = edict.equipe || (await getJson('/personnages')).equipe
    assert.ok(equipe.counts.actifs > 10, 'équipe active agrandie par les recrutements mesurés')
    assert.equal(equipe.counts.retires, 24, '24 agents retirés sans casser l’historique')
    assert.equal(equipe.counts.missionsUniques, true, 'une mission unique par actif')
    assert.equal(edict.compteurs.agentsActifs, equipe.counts.actifs)
    assert.equal(edict.compteurs.agentsRetires, 24)
    const files = readdirSync(dir).filter(n => n.endsWith('.json'))
    assert.ok(files.length >= 10)
    for (const name of files) {
      const d = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      assert.equal(d.schema, 'atlas-delivery/1')
      assert.ok(d.agent?.id && d.agent?.name && d.source?.name && d.measuredAt)
      assert.ok(Number.isFinite(Number(d.task?.id)), 'tâche d’origine pour le pipeline ATLAS')
    }
    const journal = await getJson('/executions')
    assert.ok(journal.executions.some(e => e.kind === 'autonome' && e.personnage === 'taizi'))
    assert.ok(journal.executions.some(e => e.kind === 'autonome' && e.personnage === 'hubu' && /pharmacies/.test(e.output || '')))
    const taches = await getJson('/edict/taches')
    const auto = taches.taches.find(t => t.auteur === 'autonome' && t.id === c1.tache)
    assert.ok(auto)
    assert.equal(auto.etat, 'terminee')
    assert.ok(auto.etape && Number.isFinite(auto.maj))
    assert.ok(auto.trace.some(x => x.role === 'hubu' && x.action === 'livraison'))
    const pers = await getJson('/personnages')
    const taizi = pers.personnages.find(p => p.id === 'taizi')
    const hubu = pers.personnages.find(p => p.id === 'hubu')
    assert.ok(taizi.lastAt && taizi.lastAction)
    assert.ok(hubu.lastAt && hubu.lastAction)
    const feed = await getJson('/messages?channel=place:conseil')
    assert.ok(feed.messages.every(m => m.kind !== 'cycle'), 'les cycles ne noient plus le fil de discussion')
    const taiziData = JSON.parse(DB.prepare("SELECT data FROM ville_personnages WHERE id='taizi'").first().data)
    assert.ok((taiziData.history || []).some(h => h.kind === 'cycle' && /cycle autonome/i.test(h.detail || '')), 'le cycle reste dans l’activité de Taizi')
    // Après les 20 régions italiennes (et les reprises des recrues tant que le budget le permet),
    // le cycle découvre seul une zone hors Italie : la France d'abord.
    let cFr = null
    for (let i = 0; i < 60 && !cFr; i++) {
      const c = await (await post('/edict/cycle')).json()
      if (c.region?.country === 'FR') cFr = c
    }
    assert.ok(cFr, 'zone hors Italie découverte dans la source française')
    assert.equal(cFr.ok, true)
    assert.equal(cFr.nothing, false)
    assert.equal(cFr.region.country, 'FR', 'zone hors Italie découverte dans la source française')
    assert.equal(cFr.region.code, '11', 'code officiel de la première région française')
    assert.ok(cFr.livraisons.some(l => l.theme === 'population' && l.zone.country === 'FR' && l.zone.code === '11'), 'nouveau thème population')
    assert.ok(cFr.livraisons.some(l => l.theme === 'territoire' && l.zone.country === 'FR' && l.source?.file === 'public/data/france-zones.json'))
    assert.ok(cFr.livraisons.every(l => l.zone.country !== 'IT' && !/Calabr/i.test(l.zone.label || '')), 'le cycle ne répète pas la Calabre')
    // Le cycle balaie toutes les zones et tous les thèmes découverts (France, autres pays, nouveaux thèmes).
    // « Rien de neuf » n'apparaît qu'une fois tout réellement livré, avec sources et dates.
    let nothing = null
    const seen = new Set(cFr.livraisons.map(l => l.id))
    for (let i = 0; i < 500 && !nothing; i++) {
      const c = await (await post('/edict/cycle')).json()
      for (const l of c.livraisons || []) {
        assert.ok(!seen.has(l.id), 'aucune livraison rejouée : ' + l.id)
        seen.add(l.id)
      }
      if (c.nothing) nothing = c
    }
    assert.ok(nothing, 'cycle sans rien de neuf après balayage complet')
    assert.match(nothing.message, /Rien de neuf/i)
    assert.match(nothing.message, /relevé/i)
    assert.match(nothing.message, /2026-12-16/)
    assert.match(nothing.message, /2026-12-27/)
    assert.match(nothing.message, /france-zones\.json/)
    assert.match(nothing.message, /starnet-catalog\.json/)
    assert.match(nothing.message, /thèmes/)
    assert.ok(nothing.source?.file?.includes('it-health.json'))
    assert.ok(seen.size > 20, 'toutes les nouvelles zones et thèmes ont été livrés : ' + seen.size)
    assert.ok([...seen].some(id => id.includes('-fr-11-')), 'livraison France vérifiée')
    // Le cycle autonome a livré seul les 20 régions italiennes et les 110 provinces,
    // chacune avec son contour ISTAT complet (MultiPolygon) et son contourSource en clair.
    const italy = JSON.parse(readFileSync('public/data/italy-zones.json', 'utf8'))
    const zones = DB.prepare('SELECT zone FROM ville_livraisons').all().results.map(r => JSON.parse(r.zone || '{}'))
    for (const z of italy.regions) {
      const d = zones.find(x => x.country === 'IT' && x.type === 'region' && String(x.code) === String(z.code))
      assert.ok(d, 'région livrée par le cycle autonome sans ordre : ' + z.code + ' ' + z.nom)
      assert.equal(d.contourSource?.dataset, z.contourSource.dataset)
      assert.equal(d.geometryPoints, z.contourSource.points, 'région complète : ' + z.nom)
    }
    for (const z of italy.provinces) {
      const d = zones.find(x => x.country === 'IT' && x.type === 'province' && String(x.code) === String(z.code))
      assert.ok(d, 'province livrée par le cycle autonome sans ordre : ' + z.code + ' ' + z.nom)
      assert.equal(d.contourSource?.dataset, z.contourSource.dataset)
      assert.equal(d.geometryPoints, z.contourSource.points, 'province complète : ' + z.nom)
    }
    const feed2 = await getJson('/messages?channel=place:conseil')
    assert.ok(feed2.messages.every(m => m.kind !== 'cycle'), 'aucun cycle dans le fil après couverture complète')
    const taiziData2 = JSON.parse(DB.prepare("SELECT data FROM ville_personnages WHERE id='taizi'").first().data)
    assert.ok((taiziData2.history || []).some(h => h.kind === 'cycle'), 'les cycles restent dans l’activité de Taizi')
    assert.ok(DB.prepare('SELECT COUNT(*) n FROM ville_autonomie_cycles').first().n > 0, 'les cycles restent journalisés en base')
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Edict · le proxy local qui garde l’origine publique est accepté, une origine étrangère refusée', async () => {
  const { env } = fixture()
  const call = (origin, extra = {}) => worker.fetch(new Request('http://127.0.0.1/api/ville/edict/inconnu', {
    method: 'POST',
    headers: { 'x-city': '1', 'content-type': 'application/json', origin, ...extra },
    body: '{}',
  }), env)
  // Origine étrangère : refusée, comme avant.
  const foreign = await call('https://exemple.invalid')
  assert.equal(foreign.status, 403)
  assert.match((await foreign.json()).error, /Origine refusée/)
  // Proxy local (Host 127.0.0.1) qui annonce l'hôte public : accepté, la route est atteinte.
  const proxied = await call('https://bureaux.37.27.83.112.sslip.io', { 'x-forwarded-host': 'bureaux.37.27.83.112.sslip.io', 'x-forwarded-proto': 'https' })
  assert.equal(proxied.status, 404)
  // Origine réécrite en boucle locale par le proxy : acceptée.
  const local = await call('http://127.0.0.1')
  assert.equal(local.status, 404)
  // Origine publique sur un hôte local sans annonce du proxy : refusée.
  const noForward = await call('https://bureaux.37.27.83.112.sslip.io')
  assert.equal(noForward.status, 403)
})
