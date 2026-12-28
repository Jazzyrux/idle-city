import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { whenDash } from '../src/atelier-model.js'
import { piecesOverviewHtml } from '../src/pieces.js'
import { ecranView } from '../src/ecran.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-tranche2-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB }
  const get = async path => {
    const r = await worker.fetch(new Request('https://local' + path), env)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const post = async (path, body = {}) => {
    const r = await worker.fetch(new Request('https://local' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), env)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, get, post, cleanup }
}

test('Cahier · les tâches exécutables produisent un résultat réel dans l’OUTBOX, les tâches sans effet restent ouvertes avec leur raison', async () => {
  const f = fixture()
  try {
    await f.get('/api/ville/droits')
    const hooks = globalThis.__villeBacklogTestHooks
    assert.ok(hooks?.villeBacklogActionnables && hooks?.villeBacklogExecuterTache)
    const seed = JSON.parse(readFileSync('public/data/ville/backlog.json', 'utf8'))
    let expected = 0, nonExec = 0
    for (const lot of seed.lots) for (const point of lot.points) {
      const items = String(point.label || '').split(/\s*;\s*/).filter(Boolean)
      for (let i = 0; i < items.length; i++) {
        if (point.verifs?.[String(i)]) expected++
        else { nonExec++; assert.ok(point.raisons?.[String(i)], 'raison explicite présente : ' + items[i]) }
      }
    }
    assert.ok(expected >= 45 && nonExec >= 20, 'tâches exécutables et non exécutables séparées : ' + expected + '/' + nonExec)
    const list = await hooks.villeBacklogActionnables(f.DB)
    assert.equal(list.length, expected)
    assert.ok(list.every(t => t.verif && t.executable === 1))
    let done = 0
    for (;;) {
      const open = await hooks.villeBacklogActionnables(f.DB)
      if (!open.length) break
      const t = open[0]
      const r = await hooks.villeBacklogExecuterTache(f.DB, f.env, t, { at: Date.now() })
      assert.equal(r.ok, true, 'tâche réelle exécutée : ' + t.lot + ' ' + t.verif + ' ' + (r.motif || '') + ' ' + JSON.stringify(r.preuve || {}).slice(0, 300))
      assert.ok(r.outbox?.id, 'preuve OUTBOX réelle')
      const file = join(f.dir, 'outbox', r.outbox.fichier)
      assert.ok(existsSync(file), 'fichier OUTBOX sur disque')
      const proof = JSON.parse(readFileSync(file, 'utf8'))
      assert.equal(proof.ok, true)
      assert.equal(proof.verif, t.verif)
      assert.ok(proof.preuve && Object.keys(proof.preuve).length > 0, 'preuve du vérificateur non vide')
      assert.ok(proof.resultat && proof.ligne_ecran, 'la preuve porte un résultat réel et une ligne écran')
      assert.equal(proof.ligne_ecran, proof.resultat.phrase)
      assert.ok(proof.resultat.phrase.length > 20, 'phrase de résultat lisible')
      assert.ok(Array.isArray(proof.resultat.lignes) && proof.resultat.lignes.length > 0, 'lignes réellement créées ou mesurées')
      assert.ok(proof.resultat.chiffres && Object.values(proof.resultat.chiffres).some(v => typeof v === 'number' && Number.isFinite(v)), 'chiffres réellement mesurés')
      assert.ok(proof.resultat.objet && proof.resultat.objet.id != null, 'identifiant réel de l’objet produit')
      assert.ok(proof.resultat.avant != null && proof.resultat.apres != null, 'valeurs avant/après en base')
      assert.ok(proof.brief?.id && proof.brief?.reponse === 'executer_preuve', 'brief enregistré et utilisé dans l’exécution')
      done++
      assert.ok(done <= expected, 'pas plus de tâches exécutables')
    }
    assert.equal(done, expected)
    const stats = await hooks.villeBacklogStats(f.DB)
    assert.equal(stats.fait, expected)
    assert.equal(stats.tachesExecutablesOuvertes, 0)
    assert.equal(stats.tachesNonExecutables, nonExec)
    assert.equal(stats.tachesAvecRaison, nonExec)
    const restantes = f.DB.prepare("SELECT executable,verif,raison FROM ville_backlog WHERE kind='tache' AND etat='ouverte'").all().results
    assert.equal(restantes.length, nonExec)
    assert.ok(restantes.every(r => Number(r.executable) === 0 && !r.verif && r.raison && r.raison.length > 10), 'tâches sans effet réel non exécutables avec raison')
    // Les tables créées par la tranche 2 et la tranche 3 sont réellement remplies par les vérificateurs.
    const count = q => f.DB.prepare(q).first().n

    assert.ok(count('SELECT COUNT(*) n FROM ville_starnet_capacites') >= 30, 'capacités réelles en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_couloirs') > 0, 'couloirs réels en base')
    assert.ok(count("SELECT COUNT(*) n FROM ville_approbations_sensibles WHERE statut='refusee'") > 0)
    assert.ok(count("SELECT COUNT(*) n FROM ville_approbations_sensibles WHERE statut='executee'") > 0)
    assert.ok(count('SELECT COUNT(*) n FROM ville_connexions_outils WHERE derniere_utilisation IS NOT NULL') > 0, 'dernière utilisation réelle en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_briefs WHERE utilise=1') >= expected, 'réponses de brief enregistrées et utilisées')
    assert.ok(count('SELECT COUNT(*) n FROM ville_delegations') > 0)
    assert.ok(count('SELECT COUNT(*) n FROM ville_imports_agents') > 0)
    assert.ok(count('SELECT COUNT(*) n FROM ville_cles_coffre') >= 5)
    assert.ok(count("SELECT COUNT(*) n FROM ville_droits_journal WHERE action LIKE 'approbation%'") >= 3, 'journal des approbations réel')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_canaux') >= 26, 'canaux OpenClaw réels en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_sessions') >= 6, 'sessions réelles en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_etapes') >= 12, 'étapes réelles en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_file') >= 1, 'file réelle en base')
    assert.ok(count("SELECT COUNT(*) n FROM ville_openclaw_file WHERE statut='termine' AND premiere_execution_id IS NOT NULL") >= 1, 'réessai avec première trace gardée')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_memoire') >= 1, 'mémoire active en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_presence') >= 1, 'présence réelle en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_compactions') >= 1, 'compaction réelle en base')
    assert.ok(count('SELECT COUNT(*) n FROM ville_openclaw_elagues') >= 1, 'élagage réel en base')
    const hier = (await f.get('/api/ville/edict/hierarchie')).json
    const doneTask = hier.tasks.find(t => t.kind === 'tache' && t.etat === 'terminee' && t.mesure?.resultat?.phrase)
    assert.ok(doneTask, 'résultat réel exposé dans la hiérarchie')
    assert.ok(doneTask.mesure.resultat.objet?.id != null)
    assert.ok(doneTask.mesure.resultat.avant != null && doneTask.mesure.resultat.apres != null)
    const html = ecranView('objectifs', { hierarchie: hier, goal: null, taches: { taches: [] }, roadmap: null, production: null })
    assert.doesNotMatch(html, /réalisation manuelle/i)
    assert.match(html, /Ouvrir la preuve OUTBOX/)
    assert.match(html, /Résultat mesuré :/)
    assert.match(html, new RegExp('data-resultat-tache="' + doneTask.tache + '"'))
  } finally { f.cleanup() }
})

test('Tranche 2 · provenance, retrait réel, approbation, connexions, brief et OUTBOX ouvrable à l’écran', async () => {
  const f = fixture()
  try {
    const droits0 = (await f.get('/api/ville/droits')).json
    assert.ok(droits0.types.every(t => t.fournisseur && t.version && t.touches), 'provenance complète pour chaque type')
    assert.ok(droits0.outils.length >= 15 && droits0.outils.every(o => o.provenance_complete))
    // Un objet posé donne l'outil, un objet retiré l'enlève vraiment et le contrôle réel le refuse.
    const piece = droits0.pieces.find(p => (p.postes || []).length > 0)
    const type = droits0.types.find(t => t.outil && !(piece.outils || []).includes(t.outil) && !(piece.objets || []).some(o => o.type === t.type))
    assert.ok(piece && type, 'pièce avec poste et type d’outil absent disponibles')
    const hooksD = globalThis.__villeDroitsTestHooks
    const agent = piece.postes[0].agent
    const pose = await f.post('/api/ville/droits/objet', { piece: piece.id, type: type.type })
    assert.equal(pose.status, 200, JSON.stringify(pose.json))
    assert.ok(pose.json.outils.includes(type.outil), 'outil accordé par l’objet posé')
    const avantRetrait = await hooksD.villeDroitsVerifier(f.DB, agent, type.outil, { contexte: 'preuve tranche2', journaliser: false })
    assert.equal(avantRetrait.ok, true, 'agent autorisé tant que l’objet est posé : ' + (avantRetrait.motif || ''))
    const retrait = await f.post('/api/ville/droits/retirer', { id: pose.json.objet.id })
    assert.equal(retrait.status, 200, JSON.stringify(retrait.json))
    assert.ok(!retrait.json.outils.includes(type.outil), 'outil retiré de la pièce')
    const apresRetrait = await hooksD.villeDroitsVerifier(f.DB, agent, type.outil, { contexte: 'preuve tranche2', journaliser: false })
    assert.equal(apresRetrait.ok, false, 'exécution refusée après retrait réel')
    assert.match(apresRetrait.motif, /ne possède aucun objet actif/)
    const journalObjet = f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='retirer' AND piece=?").bind(piece.id).first().n
    assert.ok(journalObjet >= 1)

    // Approbation : dépense au-delà du seuil en attente, refus l'annule, approbation exécute et journalise.
    const seuil = droits0.approbations.seuil
    assert.equal(seuil, 50)
    const dep0 = f.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(cout),0) c FROM ville_depenses').first()
    const bas = await f.post('/api/ville/approbations/demander', { agent: 'gongbu', action: 'depense', montant: seuil - 10, motif: 'Dépense courante sous seuil' })
    assert.equal(bas.status, 200)
    assert.equal(bas.json.direct, true)
    assert.equal(bas.json.approbation, null)
    const haute = await f.post('/api/ville/approbations/demander', { agent: 'gongbu', action: 'depense', montant: seuil + 1, motif: 'Dépense au-dessus du seuil' })
    assert.equal(haute.status, 200)
    assert.equal(haute.json.direct, false)
    assert.equal(haute.json.approbation.statut, 'en_attente')
    const idHaute = haute.json.approbation.id
    const vueApp = await f.get('/api/ville/approbations')
    assert.ok(vueApp.json.counts.en_attente >= 1)
    assert.ok(vueApp.json.approbations.some(a => a.id === idHaute && a.statut === 'en_attente'))
    const refus = await f.post('/api/ville/approbations/decider', { id: idHaute, decision: 'refuser', motif: 'Refus réel de test' })
    assert.equal(refus.status, 200)
    assert.equal(refus.json.annulee, true)
    assert.equal(refus.json.approbation.statut, 'refusee')
    const dep1 = f.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(cout),0) c FROM ville_depenses').first()
    assert.equal(dep1.n, dep0.n, 'refus : aucune dépense')
    assert.equal(dep1.c, dep0.c)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='approbation_refusee'").first().n >= 1)
    const pieceAgent = droits0.agents.find(a => a.id === 'gongbu')?.piece
    const cible = droits0.pieces.find(p => p.id !== pieceAgent) || droits0.pieces[0]
    const hors = await f.post('/api/ville/approbations/demander', { agent: 'gongbu', action: 'ecriture_hors_piece', cible: cible.id, piece: cible.id, motif: 'Écriture hors pièce de test' })
    assert.equal(hors.status, 200)
    assert.equal(hors.json.direct, false)
    assert.equal(hors.json.approbation.statut, 'en_attente')
    const okHors = await f.post('/api/ville/approbations/decider', { id: hors.json.approbation.id, decision: 'approuver' })
    assert.equal(okHors.status, 200, JSON.stringify(okHors.json))
    assert.equal(okHors.json.ok, true)
    assert.equal(okHors.json.approbation.statut, 'executee')
    assert.ok(okHors.json.resultat?.outbox_id, 'approbation écrit un vrai fichier OUTBOX')
    const rFichier = await worker.fetch(new Request('https://local/api/ville/outbox/fichier?id=' + okHors.json.resultat.outbox_id), f.env)
    assert.equal(rFichier.status, 200)
    const contenuHors = await rFichier.text()
    assert.match(contenuHors, /ecriture_hors_piece|Écriture hors pièce/i)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='approbation_executee'").first().n >= 1)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='approbation_demandee'").first().n >= 2)
    // Suppression d'objet : demande, approbation, l'objet est vraiment retiré.
    const type2 = droits0.types.find(t => t.outil && !(cible.outils || []).includes(t.outil) && !(cible.objets || []).some(o => o.type === t.type))
    assert.ok(type2, 'second type d’outil disponible')
    const pose2 = await f.post('/api/ville/droits/objet', { piece: cible.id, type: type2.type })
    assert.equal(pose2.status, 200)
    const supp = await f.post('/api/ville/approbations/demander', { agent: 'gongbu', action: 'supprimer_objet', objetId: pose2.json.objet.id, motif: 'Suppression d’objet de test' })
    assert.equal(supp.status, 200)
    assert.equal(supp.json.approbation.statut, 'en_attente')
    const okSupp = await f.post('/api/ville/approbations/decider', { id: supp.json.approbation.id, decision: 'approuver' })
    assert.equal(okSupp.status, 200, JSON.stringify(okSupp.json))
    assert.equal(okSupp.json.approbation.statut, 'executee')
    assert.equal(f.DB.prepare('SELECT actif FROM ville_objets WHERE id=?').bind(pose2.json.objet.id).first().actif, 0, 'objet supprimé pour de vrai')
    assert.ok(!okSupp.json.resultat.outils.includes(type2.outil))
    // Suppression de poste : approbation, exécution réelle, poste retiré et journal conservé.
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_postes WHERE agent='libu'").first().n === 1)
    const suppPoste = await f.post('/api/ville/approbations/demander', { agent: 'gongbu', action: 'supprimer_poste', cible: 'libu', motif: 'Suppression de poste de test' })
    assert.equal(suppPoste.status, 200)
    assert.equal(suppPoste.json.approbation.statut, 'en_attente')
    const okPoste = await f.post('/api/ville/approbations/decider', { id: suppPoste.json.approbation.id, decision: 'approuver' })
    assert.equal(okPoste.status, 200, JSON.stringify(okPoste.json))
    assert.equal(okPoste.json.approbation.statut, 'executee')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_postes WHERE agent='libu'").first().n, 0, 'poste supprimé pour de vrai après approbation')
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='poste_retire' AND agent='libu'").first().n >= 1)
    // Une demande laissée en attente pour prouver la baie visible à l'écran.
    const attente = await f.post('/api/ville/approbations/demander', { agent: 'gongbu', action: 'depense', montant: seuil + 5, motif: 'En attente visible dans la baie' })
    assert.equal(attente.json.approbation.statut, 'en_attente')

    // Connexions : état réel, dernière utilisation « — » avant usage puis réelle après exécution.
    const con0 = (await f.get('/api/ville/connexions')).json
    assert.ok(con0.total >= 15)
    assert.ok(con0.outils.every(o => ['branche', 'debranche', 'erreur'].includes(o.etat)))
    const jamais = con0.outils.find(o => o.derniere_utilisation == null)
    assert.ok(jamais, 'au moins un outil jamais utilisé')
    assert.equal(whenDash(jamais.derniere_utilisation), '—')
    const etatErr = await f.post('/api/ville/connexions/etat', { outil: 'scanner_ckan', etat: 'erreur', motif: 'Coupure réelle de test' })
    assert.equal(etatErr.status, 200)
    assert.equal(etatErr.json.connexion.etat, 'erreur')
    const conErr = (await f.get('/api/ville/connexions')).json
    const scanner = conErr.outils.find(o => o.outil === 'scanner_ckan')
    assert.equal(scanner.etat, 'erreur')
    assert.match(scanner.motif, /Coupure réelle/)
    const etatOk = await f.post('/api/ville/connexions/etat', { outil: 'scanner_ckan', etat: 'branche', motif: 'Rétabli après test' })
    assert.equal(etatOk.status, 200)
    assert.equal(etatOk.json.connexion.etat, 'branche')
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='connexion:erreur'").first().n >= 1)

    // Brief : l'agent reçoit une question, sa réponse est enregistrée et utilisée dans l'exécution.
    const hooks = globalThis.__villeBacklogTestHooks
    const open1 = await hooks.villeBacklogActionnables(f.DB)
    const t1 = open1[0]
    const r1 = await hooks.villeBacklogExecuterTache(f.DB, f.env, t1, { at: Date.now() })
    assert.equal(r1.ok, true, r1.motif)
    const briefRow = f.DB.prepare('SELECT * FROM ville_briefs WHERE execution_id=? ORDER BY id DESC LIMIT 1').bind(r1.execution.id).first()
    assert.ok(briefRow && briefRow.question && briefRow.reponse === 'executer_preuve' && briefRow.utilise === 1, 'brief enregistré, répondu et utilisé')
    const opts = JSON.parse(briefRow.options)
    assert.ok(opts.length >= 2 && opts.some(o => o.id === briefRow.reponse))
    const proofFile = JSON.parse(readFileSync(join(f.dir, 'outbox', r1.outbox.fichier), 'utf8'))
    assert.equal(proofFile.brief.id, briefRow.id)
    assert.equal(proofFile.brief.reponse, 'executer_preuve')
    const vueBriefs = (await f.get('/api/ville/briefs')).json
    assert.ok(vueBriefs.counts.utilises >= 1 && vueBriefs.briefs.some(b => b.id === briefRow.id && b.utilise === true))
    const con1 = (await f.get('/api/ville/connexions')).json
    const edict = con1.outils.find(o => o.outil === 'edict')
    assert.ok(edict && edict.derniere_utilisation === r1.execution.at || edict.derniere_execution === r1.execution.id, 'dernière utilisation réelle mise à jour')
    const lastExec = f.DB.prepare("SELECT at,id FROM ville_executions WHERE tool='edict' AND ok=1 ORDER BY id DESC LIMIT 1").first()
    assert.equal(edict.derniere_utilisation, lastExec.at)
    assert.equal(edict.derniere_execution, lastExec.id)
    // Un brief répondu « reporter » garde la tâche ouverte avec sa raison, puis « exécuter » la termine.
    const t2 = open1[1]
    const b2 = await globalThis.__villeTranche2TestHooks.villeBriefOuvrir(f.DB, { task: t2, agent: t2.agent, bureau: t2.bureau, at: Date.now() })
    const bad = await f.post('/api/ville/briefs/repondre', { id: b2.id, reponse: 'option-inconnue' })
    assert.equal(bad.status, 400)
    const reporter = await f.post('/api/ville/briefs/repondre', { id: b2.id, reponse: 'reporter', par: t2.agent })
    assert.equal(reporter.status, 200)
    assert.equal(reporter.json.brief.reponse, 'reporter')
    const r2a = await hooks.villeBacklogExecuterTache(f.DB, f.env, t2, { at: Date.now() })
    assert.equal(r2a.ok, false)
    assert.match(r2a.motif, /report/i)
    const rowT2 = f.DB.prepare('SELECT etat,raison FROM ville_backlog WHERE id=?').bind(t2.id).first()
    assert.equal(rowT2.etat, 'ouverte', 'une tâche reportée reste ouverte')
    assert.match(rowT2.raison, /Report demandé/)
    const exec = await f.post('/api/ville/briefs/repondre', { id: b2.id, reponse: 'executer_preuve', par: t2.agent })
    assert.equal(exec.status, 200)
    const r2b = await hooks.villeBacklogExecuterTache(f.DB, f.env, t2, { at: Date.now() })
    assert.equal(r2b.ok, true, r2b.motif)
    assert.equal(f.DB.prepare('SELECT utilise FROM ville_briefs WHERE id=?').bind(b2.id).first().utilise, 1)

    // Écran : baie, provenance, connexions, briefs, coffre et capacités visibles dans les onglets existants.
    const t3 = open1[2]
    if (t3) await globalThis.__villeTranche2TestHooks.villeBriefOuvrir(f.DB, { task: t3, agent: t3.agent, bureau: t3.bureau, at: Date.now() })
    const droits = (await f.get('/api/ville/droits')).json
    const outbox = (await f.get('/api/ville/outbox?limit=80')).json
    const prod = piecesOverviewHtml(droits, outbox)
    for (const marker of ['Outils et provenance', 'Connexions des outils', 'Baie d’approbation', 'Briefs de tâche', 'Coffre à clés', 'Capacités StarNet', 'OpenClaw · canaux et moteur', 'WebChat · conversation réelle', 'A2A · agent → agent → réponse', 'File d’attente et réessai', 'Mémoire active · provenance', 'data-approb-decider', 'data-approb-demander', 'data-brief-repondre', 'data-connexion-outil', 'data-coffre-enregistrer', 'data-openclaw-webchat', 'data-openclaw-a2a', 'data-openclaw-executer', 'data-openclaw-telegram']) {
      assert.ok(prod.includes(marker), 'écran Production contient : ' + marker)
    }
    assert.match(prod, /Dernière utilisation réelle : —/)
    assert.match(prod, /Fourni par /)
    // OUTBOX ouvrable depuis l'onglet Objectifs : bouton réel et contenu lisible par l'API.
    const hier = (await f.get('/api/ville/edict/hierarchie')).json
    const workDone = hier.tasks.find(t => t.kind === 'tache' && String(t.source || '').startsWith('cahier') && t.etat === 'terminee' && t.mesure?.outbox?.id)
    assert.ok(workDone, 'une tâche terminée porte sa preuve OUTBOX dans la hiérarchie')
    const objectifs = ecranView('objectifs', { hierarchie: hier, goal: null, taches: { taches: [] }, roadmap: null, production: null })
    assert.ok(objectifs.includes(`data-outbox-open="${workDone.mesure.outbox.id}"`), 'bouton OUTBOX présent dans Objectifs')
    assert.match(objectifs, /Ouvrir la preuve OUTBOX/)
    const raw = await worker.fetch(new Request('https://local/api/ville/outbox/fichier?id=' + workDone.mesure.outbox.id), f.env)
    assert.equal(raw.status, 200)
    const text = await raw.text()
    const parsed = JSON.parse(text)
    assert.equal(parsed.ok, true)
    assert.match(String(parsed.tache), /^cahier:lot:/)
    assert.ok(parsed.preuve && Object.keys(parsed.preuve).length > 0)
    assert.ok(parsed.resultat && parsed.resultat.phrase && parsed.ligne_ecran === parsed.resultat.phrase, 'preuve OUTBOX avec résultat réel')
    assert.ok(parsed.resultat.lignes.length > 0 && parsed.resultat.objet?.id != null)
    assert.equal(droits.briefs.briefs.find(b => b.id === briefRow.id).reponse, 'executer_preuve')
  } finally { f.cleanup() }
})
