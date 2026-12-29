import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { whenDash, clockDash, hierarchyState } from '../src/atelier-model.js'
import { piecesOverviewHtml } from '../src/pieces.js'
import { ecranView } from '../src/ecran.js'

function backlogCounts() {
  const seed = JSON.parse(readFileSync('public/data/ville/backlog.json', 'utf8'))
  let executable = 0, nonExec = 0
  for (const lot of seed.lots) for (const point of lot.points) {
    const items = String(point.label || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean)
    items.forEach((_, i) => { if (point.verifs?.[String(i)]) executable++; else nonExec++ })
  }
  return { executable, nonExec, total: executable + nonExec }
}

function makeModel() {
  return async input => ({ text: `${input.personnage?.name || 'Agent'} répond depuis son poste réel.`, model: 'mock-starnet' })
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-starnet-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: makeModel() }
  const get = async (path, targetEnv = env) => {
    const r = await worker.fetch(new Request('https://local' + path), targetEnv)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const post = async (path, body = {}, targetEnv = env) => {
    const r = await worker.fetch(new Request('https://local' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), targetEnv)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, get, post, cleanup }
}

test('Cahier · les lots 2 à 5 et leurs points existent ouverts dans la hiérarchie, lus en base avec avancement réel', async () => {
  const f = fixture()
  try {
    const h = await f.get('/api/ville/edict/hierarchie')
    assert.equal(h.status, 200)
    const data = h.json
    assert.equal(data.ok, true)
    const seed = JSON.parse(readFileSync('public/data/ville/backlog.json', 'utf8'))
    const points = seed.lots.flatMap(l => l.points)
    assert.ok(points.length >= 30, 'tous les points des lots 2 à 5 sont dans les données')
    const root = data.projects.find(p => p.id === 'cahier:lots')
    assert.ok(root && root.kind === 'projet' && root.etat === 'ouverte', 'projet racine du reste à faire ouvert')
    for (const lot of seed.lots) {
      const p = data.projects.find(x => x.id === `cahier:lot:${lot.lot}`)
      assert.ok(p && p.kind === 'sous-projet' && p.parent === 'cahier:lots' && p.etat === 'ouverte', 'lot ouvert : ' + lot.lot)
    }
    const missions = data.missions.filter(m => String(m.id).startsWith('cahier:lot:'))
    assert.equal(missions.length, points.length, 'un point = une mission ouverte')
    assert.ok(missions.every(m => m.etat === 'ouverte'), 'points ouverts')
    const objectives = data.objectives.filter(o => String(o.id).startsWith('cahier:lot:'))
    assert.equal(objectives.length, points.length, 'un objectif par point')
    const tasks = data.tasks.filter(t => t.kind === 'tache' && String(t.source || '').startsWith('cahier'))
    const subs = data.tasks.filter(t => t.kind === 'sous-tache' && String(t.source || '').startsWith('cahier'))
    assert.ok(tasks.length >= 60, 'les points sont découpés en tâches réelles : ' + tasks.length)
    assert.ok(tasks.every(t => Number(t.lot) >= 2 && Number(t.lot) <= 5), 'chaque tâche porte son lot réel')
    assert.ok(subs.length === tasks.length * 2, 'chaque tâche a ses sous-tâches')
    const bc = backlogCounts()
    assert.ok(bc.executable >= 70 && bc.nonExec === 0, 'toutes les tâches du cahier ont un vérificateur réel')
    assert.equal(data.cahier.tachesExecutablesOuvertes, bc.executable, 'seules les tâches avec effet réel sont exécutables')
    assert.equal(data.cahier.tachesNonExecutables, 0, 'aucune tâche sans vérificateur réel : les 23 dernières sont branchées')
    assert.equal(data.cahier.fait, 0)
    // Les lignes existent bien en base, dans la table lue par la hiérarchie.
    const dbRows = f.DB.prepare("SELECT kind, COUNT(*) n FROM ville_backlog GROUP BY kind").all().results
    const byKind = Object.fromEntries(dbRows.map(r => [r.kind, r.n]))
    assert.ok(byKind.projet === 1 && byKind['sous-projet'] === 4 && byKind.mission === points.length)
    assert.equal(byKind.tache, tasks.length)
    assert.equal(byKind['sous-tache'], subs.length)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_backlog WHERE kind='tache' AND etat='ouverte' AND executable=1").first().n === bc.executable)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_backlog WHERE kind='tache' AND etat='ouverte' AND executable=0 AND raison IS NOT NULL").first().n === bc.nonExec)
    // La hiérarchie est la source du besoin de la boucle : seules les tâches exécutables sont comptées.
    const auto = await f.get('/api/ville/edict/autonomie')
    assert.equal(auto.json.cahier.tachesExecutablesOuvertes, bc.executable)
    // Une tâche du cahier a sa fiche réelle sans ligne Édict.
    const detail = await f.get('/api/ville/edict/production?kind=task&id=920101')
    assert.equal(detail.status, 200)
    assert.equal(detail.json.ok, true)
    assert.match(detail.json.task.titre, /Pièce = équipe/)
    assert.ok(detail.json.subtasks.length === 2)
    // Un décor est marqué sans outil : il n'accorde aucun droit.
    const droits = await f.get('/api/ville/droits')
    assert.ok(droits.json.types.some(t => !t.outil && t.type === 'plante_bureau'))
  } finally { f.cleanup() }
})

test('Cahier · une tâche ouverte exécutée produit une preuve OUTBOX réelle, un coût et l’avancement en base', async () => {
  const f = fixture()
  try {
    const hooks = globalThis.__villeBacklogTestHooks
    assert.ok(hooks?.villeBacklogActionnables && hooks?.villeBacklogExecuterTache)
    const bc = backlogCounts()
    const list = await hooks.villeBacklogActionnables(f.DB)
    assert.equal(list.length, bc.executable)
    for (const t of list.slice(0, 3)) {
      const r = await hooks.villeBacklogExecuterTache(f.DB, f.env, t, { at: Date.now() })
      assert.equal(r.ok, true, 'tâche exécutée : ' + t.id + ' ' + (r.motif || ''))
      assert.equal(r.execution.cout, 1, 'coût par exécution réel')
      assert.ok(r.outbox?.id && r.outbox.nom.endsWith('.json'), 'preuve OUTBOX JSON déposée')
      const file = join(f.dir, 'outbox', r.outbox.fichier)
      assert.ok(existsSync(file), 'fichier OUTBOX réellement écrit sur disque : ' + file)
      const proof = JSON.parse(readFileSync(file, 'utf8'))
      assert.equal(proof.ok, true)
      assert.equal(proof.tache, t.id)
      assert.equal(proof.verif, t.verif)
      assert.ok(proof.preuve && Object.keys(proof.preuve).length > 0, 'preuve réelle du vérificateur')
      const row = f.DB.prepare('SELECT etat,preuve,fin FROM ville_backlog WHERE id=?').bind(t.id).first()
      assert.equal(row.etat, 'terminee')
      assert.ok(row.fin > 0)
      const parsed = JSON.parse(row.preuve)
      assert.equal(parsed.outbox.id, r.outbox.id)
      assert.equal(parsed.execution, r.execution.id)
      assert.ok(parsed.resultat && parsed.resultat.phrase && parsed.ligne_ecran === parsed.resultat.phrase, 'la preuve en base porte le résultat réel')
      assert.ok(parsed.resultat.lignes.length > 0 && parsed.resultat.chiffres && Object.keys(parsed.resultat.chiffres).length > 0, 'lignes et chiffres réellement mesurés')
      assert.ok(parsed.resultat.objet?.id != null && parsed.resultat.avant != null && parsed.resultat.apres != null, 'objet réel et avant/après en base')
      assert.ok(proof.resultat && proof.resultat.phrase === proof.ligne_ecran, 'fichier OUTBOX avec résultat réel')
      const subs = f.DB.prepare("SELECT etat FROM ville_backlog WHERE parent=? AND kind='sous-tache'").bind(t.id).all().results
      assert.ok(subs.length === 2 && subs.every(s => s.etat === 'terminee'), 'sous-tâches closes avec la tâche')
    }
    const h = await f.get('/api/ville/edict/hierarchie')
    assert.equal(h.json.cahier.fait, 3)
    assert.equal(h.json.cahier.tachesExecutablesOuvertes, bc.executable - 3)
    const doneWork = h.json.tasks.find(t => t.kind === 'tache' && t.id === 'tache:' + list[0].tache)
    assert.ok(doneWork?.mesure?.ligne_ecran && doneWork.mesure.resultat?.objet?.id != null, 'résultat réel exposé dans la hiérarchie')
    assert.equal(h.json.projects.find(p => p.id === 'cahier:lot:2').etat, 'en_cours')
    assert.equal(h.json.projects.find(p => p.id === 'cahier:lot:3').etat, 'ouverte')
    // Le journal et le budget reflètent les trois exécutions facturées.
    const budget = await f.get('/api/ville/budget')
    assert.equal(budget.json.counts.executions, 3)
    assert.equal(budget.json.counts.depenseTotale, 3)
    const gongbu = budget.json.agents.find(a => a.id === 'gongbu')
    assert.equal(gongbu.depense, 3)
    assert.equal(gongbu.executions, 3)
    const bureau = budget.json.bureaux.find(b => b.bureau === 'bases')
    assert.equal(bureau.depense, 3)
    assert.equal(bureau.restant, 297)
    // La décision autonome porte la tâche, la mission, le projet et la preuve.
    const dec = f.DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='executer_tache' ORDER BY id DESC LIMIT 1").first()
    assert.ok(dec && dec.ref_mission && dec.ref_projet === 'cahier:lot:2' && dec.ref_livraison)
    assert.match(dec.motif, /vérificateur .* vert/)
  } finally { f.cleanup() }
})

test('Budget · plafond agent et budget bureau restent des compteurs : chat exécuté, dépassement lisible, réessai propre', async () => {
  const f = fixture()
  try {
    // salaireExecution: 0 isole le plafond : 1 ₳ de plafond est vite dépassé, sans jamais bloquer.
    const prefs = await f.post('/api/ville/budget/regles', { coutExecution: 1, plafondAgent: 1, budgetParBureau: 300, salaireExecution: 0 })
    assert.equal(prefs.status, 200)
    const chat1 = await f.post('/api/ville/chat', { personnage: 'libu', text: 'Bonjour, état réel du bureau ?' })
    assert.equal(chat1.status, 200, JSON.stringify(chat1.json).slice(0, 200))
    assert.equal(chat1.json.cout, 1)
    const b1 = await f.get('/api/ville/budget')
    const libu1 = b1.json.agents.find(a => a.id === 'libu')
    assert.equal(libu1.depense, 1)
    assert.equal(libu1.bloque, false, 'le budget est un compteur, jamais un mur')
    assert.equal(libu1.depasse, true, 'le dépassement est signalé comme information')
    assert.equal(libu1.executions, 1)
    assert.equal(b1.json.counts.agentsBloques, 0)
    assert.ok(b1.json.counts.agentsDepasses >= 1)
    // Deuxième chat : le plafond est dépassé, le chat s'exécute quand même et reste facturé.
    const chat2 = await f.post('/api/ville/chat', { personnage: 'libu', text: 'Deuxième demande' })
    assert.equal(chat2.status, 200, JSON.stringify(chat2.json).slice(0, 200))
    assert.equal(chat2.json.ok, true)
    const libu2 = (await f.get('/api/ville/budget')).json.agents.find(a => a.id === 'libu')
    assert.equal(libu2.depense, 2)
    assert.equal(libu2.bloque, false)
    assert.equal(libu2.executions, 2)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_depenses WHERE agent='libu'").first().n, 2)
    // Budget du bureau à zéro : un autre agent du même bureau s'exécute aussi.
    await f.post('/api/ville/budget/regles', { plafondAgent: 100, budgetParBureau: 0 })
    const chat3 = await f.post('/api/ville/chat', { personnage: 'main', text: 'Test bureau mairie' })
    assert.equal(chat3.status, 200, JSON.stringify(chat3.json).slice(0, 200))
    assert.equal(chat3.json.ok, true)
    const b3 = (await f.get('/api/ville/budget')).json
    const mairie3 = b3.bureaux.find(b => b.bureau === 'mairie')
    assert.equal(mairie3.agentsBloques, 0)
    assert.ok(mairie3.depense >= 1, 'la dépense du bureau est comptée même avec un budget de 0 ₳')
    assert.equal(mairie3.restantEffectif, 0)
    assert.ok(b3.agents.find(a => a.id === 'libu').depasse, 'libu reste signalé au-dessus de son plafond de 1 ₳')
    assert.equal(b3.counts.agentsBloques, 0)
    assert.ok(b3.counts.agentsDepasses >= 1)
    // Réessai propre : un échec réel du modèle reste immuable, le réessai crée une nouvelle ligne.
    await f.post('/api/ville/budget/regles', { plafondAgent: 100, budgetParBureau: 300 })
    const modele = f.env.VILLE_MODEL
    f.env.VILLE_MODEL = async () => { throw Error('modèle temporairement indisponible') }
    const fail = await f.post('/api/ville/chat', { personnage: 'libu', text: 'Demande qui échoue vraiment' })
    assert.equal(fail.status, 502)
    f.env.VILLE_MODEL = modele
    const blocked = f.DB.prepare("SELECT * FROM ville_executions WHERE personnage='libu' AND ok=0 ORDER BY id DESC LIMIT 1").first()
    assert.ok(blocked)
    const beforeOld = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(blocked.id).first()
    const retry = await f.post('/api/ville/executions/reessayer', { id: blocked.id })
    assert.equal(retry.status, 200, JSON.stringify(retry.json).slice(0, 300))
    assert.equal(retry.json.ok, true)
    assert.equal(retry.json.retry_de, blocked.id)
    assert.equal(retry.json.tentative, 2)
    assert.equal(retry.json.execution.personnage, 'libu')
    assert.equal(retry.json.execution.tool, 'mock-starnet', 'le modèle réel du réessai est tracé')
    assert.equal(retry.json.execution.ok, true)
    assert.equal(retry.json.execution.cout, 1)
    const afterOld = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(blocked.id).first()
    assert.deepEqual(afterOld, beforeOld, 'ancienne ligne du journal strictement immuable')
    const newRow = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(retry.json.execution.id).first()
    assert.equal(newRow.retry_de, blocked.id)
    assert.equal(newRow.tentative, 2)
    assert.equal(newRow.bureau, 'source')
    // Un réessai d'exécution réussie est refusé.
    const retryOk = await f.post('/api/ville/executions/reessayer', { id: retry.json.execution.id })
    assert.equal(retryOk.status, 409)
    // Le journal expose coût, tentative, retry_de et bureau.
    const journal = await f.get('/api/ville/budget')
    const row = journal.json.executions.find(e => e.id === retry.json.execution.id)
    assert.ok(row && row.cout === 1 && row.retry_de === blocked.id && row.tentative === 2 && row.bureau === 'source')
  } finally { f.cleanup() }
})

test('Recrutement · dossier réel, entrevue construite sur les données de la pièce, décision qui crée l’agent et débite le budget', async () => {
  const f = fixture()
  try {
    // Dossier incomplet refusé.
    const bad = await f.post('/api/ville/recrutements/dossier', { candidat: 'Sans Motif', role: 'Rien', bureau: 'bases' })
    assert.equal(bad.status, 400)
    const dossier = await f.post('/api/ville/recrutements/dossier', {
      candidat: 'Camille Réel', role: 'Auditrice des droits', bureau: 'bases', motif: 'Renforcer le contrôle des pièces et des budgets',
    })
    assert.equal(dossier.status, 200)
    const id = dossier.json.recrutement.id
    assert.equal(dossier.json.recrutement.statut, 'dossier')
    assert.equal(dossier.json.dossier.bureau_label, 'Bureau des bases et des accès')
    assert.ok(dossier.json.dossier.outils_piece.length > 0, 'droits réels de la pièce dans le dossier')
    assert.equal(dossier.json.dossier.budget_restant, 300)
    // Pas de décision avant l'entrevue.
    const tropTot = await f.post('/api/ville/recrutements/decision', { id, decision: 'accepter' })
    assert.equal(tropTot.status, 409)
    assert.match(tropTot.json.error, /entrevue est requise/i)
    const ent = await f.post('/api/ville/recrutements/entrevue', { id })
    assert.equal(ent.status, 200)
    assert.equal(ent.json.recrutement.statut, 'entrevue')
    assert.equal(ent.json.entrevue.avis, 'favorable')
    assert.equal(ent.json.entrevue.questions.length, 3)
    assert.match(ent.json.entrevue.questions[1].r, /edict/)
    assert.match(ent.json.entrevue.questions[2].r, /300 ₳/)
    const before = f.DB.prepare("SELECT COUNT(*) n FROM ville_personnages").first().n
    const dep = f.DB.prepare("SELECT COUNT(*) n FROM ville_depenses WHERE bureau='bases'").first().n
    const dec = await f.post('/api/ville/recrutements/decision', { id, decision: 'accepter' })
    assert.equal(dec.status, 200, JSON.stringify(dec.json).slice(0, 300))
    assert.equal(dec.json.ok, true)
    assert.equal(dec.json.recrutement.statut, 'accepte')
    assert.equal(dec.json.agent.id, 'camille-reel')
    assert.equal(dec.json.cout, 40)
    assert.equal(dec.json.budgetRestant, 260)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_personnages").first().n, before + 1)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_depenses WHERE bureau='bases'").first().n, dep + 1)
    const poste = f.DB.prepare("SELECT * FROM ville_postes WHERE agent='camille-reel'").first()
    assert.ok(poste && poste.piece, 'le nouvel agent reçoit un poste réel dans sa pièce')
    const droits = await f.get('/api/ville/droits')
    const cam = droits.json.agents.find(a => a.id === 'camille-reel')
    assert.ok(cam && cam.poste && cam.outils_piece.includes('edict'))
    assert.equal(droits.json.recrutements[0].statut, 'accepte')
    assert.equal(droits.json.recrutements[0].agent, 'camille-reel')
    // Un refus après entrevue ne crée aucun agent et reste journalisé.
    const d2 = await f.post('/api/ville/recrutements/dossier', { candidat: 'Refusé Net', role: 'Doublon', bureau: 'source', motif: 'Test refus' })
    const id2 = d2.json.recrutement.id
    await f.post('/api/ville/recrutements/entrevue', { id: id2 })
    const refus = await f.post('/api/ville/recrutements/decision', { id: id2, decision: 'refuser', directive: 'Profil non retenu' })
    assert.equal(refus.status, 200)
    assert.equal(refus.json.recrutement.statut, 'refuse')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_personnages WHERE id='refuse-net'").first().n, 0)
  } finally { f.cleanup() }
})

test('Écran · budget, recrutements, tâches du cahier et heures UTC+11 sont visibles dans les onglets existants', async () => {
  const f = fixture()
  try {
    const droits = (await f.get('/api/ville/droits')).json
    const prod = piecesOverviewHtml(droits, { items: [], total: 0 })
    assert.match(prod, /Budget réel · compteur de dépense/)
    assert.match(prod, /Dépenses par agent/)
    assert.match(prod, /Journal des exécutions/)
    assert.match(prod, /Recrutements · dossier, entrevue, décision/)
    assert.match(prod, /data-recr-dossier/)
    const hier = (await f.get('/api/ville/edict/hierarchie')).json
    const objectifs = ecranView('objectifs', { hierarchie: hier, goal: null, taches: { taches: [] }, roadmap: null, production: null })
    assert.match(objectifs, /Tâches et sous-tâches du cahier · lots 2 à 5/)
    assert.match(objectifs, /Pièce = équipe aux droits bornés/)
    assert.match(objectifs, /Lot 2 · Pièce = équipe aux droits bornés/)
    assert.match(objectifs, /Implémenter — Pièce = équipe aux droits bornés<\/b> · ouverte/)
    assert.match(objectifs, /ouverte/)
    // Heure locale de Jules : UTC+11 fixe, jamais UTC−5.
    const at = Date.UTC(2026, 11, 28, 10, 0, 0)
    assert.match(whenDash(at), /21:00:00/)
    assert.match(whenDash(at), /UTC\+11/)
    assert.match(clockDash(at), /21:00:00 UTC\+11$/)
    assert.equal(hierarchyState('ouverte'), 'ouverte')
  } finally { f.cleanup() }
})
