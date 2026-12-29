import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { panneauReel } from '../src/truman-fiches.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-org-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, IDLE_ATLAS_DIR: dir }
  const get = async (path) => {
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

test('Organisation étendue · équipes, 3 missions autonomes sous budgets et permissions distincts, bilans réels et approbations', async () => {
  const f = fixture()
  try {
    await f.get('/api/ville/droits')
    const org0 = await f.get('/api/ville/organisation/etendue')
    assert.equal(org0.status, 200, JSON.stringify(org0.json).slice(0, 400))
    const o = org0.json
    assert.equal(o.ok, true)
    assert.equal(o.comptes.equipes, 3, 'trois équipes réelles')
    assert.equal(o.comptes.missions, 3, 'trois missions indépendantes')
    assert.equal(o.comptes.actives, 3)
    assert.ok(o.comptes.agents_inventories >= 6, 'inventaire réel des agents actifs')
    const budgets = new Set(o.missions.map(m => m.budget))
    assert.equal(budgets.size, 3, 'budgets distincts par mission')
    const permSets = new Set(o.missions.map(m => JSON.stringify(m.permissions)))
    assert.equal(permSets.size, 3, 'permissions distinctes par mission')
    const invIds = new Set(o.inventaire.map(a => a.id))
    for (const m of o.missions) {
      assert.ok(m.equipe && m.titre && m.type, 'mission décrite par sa source en base')
      assert.equal(m.autonomie, true)
      assert.ok(m.agents.length >= 1)
      for (const a of m.agents) assert.ok(invIds.has(a), 'agent issu de l’inventaire réel : ' + a)
      assert.ok(m.prochaine > 0)
    }
    const inv = o.inventaire.find(a => a.id === o.missions[0].agents[0])
    assert.ok(inv && Array.isArray(inv.acces) && inv.acces.length > 0, 'accès inventoriés depuis les droits réels')
    const outilsDroits = o.inventaire.some(a => a.droits_outils.length > 0)
    assert.ok(outilsDroits, 'droits outils réels lus dans ville_pieces/ville_droits')

    // Sans intervention : une échéance passe, le réveil exécute les trois missions.
    const due1 = Math.max(...o.missions.map(m => m.prochaine)) + 1
    const tick1 = await f.post('/api/ville/organisation/etendue/executer', { at: due1 })
    assert.equal(tick1.status, 200, JSON.stringify(tick1.json).slice(0, 400))
    assert.equal(tick1.json.executees, 3)
    assert.deepEqual(tick1.json.bilans.map(b => b.statut), ['ok', 'ok', 'ok'])
    const rows1 = f.DB.prepare('SELECT * FROM ville_org_missions ORDER BY id').all().results
    for (const m of rows1) {
      assert.equal(m.executions, 1, 'mission exécutée une fois : ' + m.code)
      assert.ok(m.depense > 0, 'coût réel facturé pour : ' + m.code)
      assert.ok(m.dernier_bilan_at === due1)
      assert.ok(m.prochaine > due1, 'échéance suivante planifiée')
    }
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_org_bilans WHERE ok=1").first().n, 3)
    // La mission production a produit un objet réel : tâche du cahier terminée + preuve OUTBOX.
    const prodBilan = f.DB.prepare("SELECT * FROM ville_org_bilans WHERE type='production' ORDER BY id DESC LIMIT 1").first()
    assert.equal(prodBilan.statut, 'ok')
    assert.equal(prodBilan.objet_table, 'ville_outbox')
    assert.match(prodBilan.resume, /vérificateur .* vert/)
    const outbox = f.DB.prepare('SELECT * FROM ville_outbox WHERE id=?').bind(prodBilan.objet_id).first()
    assert.ok(outbox?.id, 'preuve OUTBOX réelle liée au bilan')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_backlog WHERE kind='tache' AND etat='terminee'").first().n, 1)
    // Les missions veille et exploitation sont facturées comme du travail réel (exécution + salaire simulé).
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE kind='mission_org' AND ok=1 AND cout>0").first().n >= 2)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_economie WHERE categorie='salaire_reel'").first().n >= 2)

    // Deuxième échéance sans aucune intervention : les missions retournent un bilan daté.
    const due2 = Math.max(...rows1.map(m => m.prochaine)) + 1
    const tick2 = await f.post('/api/ville/organisation/etendue/executer', { at: due2 })
    assert.equal(tick2.json.executees, 3)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_org_bilans WHERE ok=1").first().n, 6)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_org_bilans WHERE at=?").bind(due2).first().n === 3)
    const vue1 = (await f.get('/api/ville/organisation/etendue')).json
    for (const m of vue1.missions) {
      assert.equal(m.executions, 2)
      assert.equal(m.bilan.executions, 2)
      assert.equal(Math.round(m.reste * 100), Math.round((m.budget - m.depense) * 100))
      assert.ok(m.dernier_bilan?.resume, 'dernier bilan lisible par mission')
    }
    assert.equal(vue1.comptes.bilans, 6)

    // Permission distincte : un agent sans la permission requise ne peut pas exécuter la mission.
    const veille = f.DB.prepare("SELECT * FROM ville_org_missions WHERE type='veille'").first()
    const requis = JSON.parse(veille.permissions)
    const intrus = vue1.inventaire.find(a => !requis.every(p => a.acces.includes(p)))
    assert.ok(intrus, 'un agent actif sans la permission requise existe')
    f.DB.prepare('UPDATE ville_org_missions SET agents=? WHERE id=?').bind(JSON.stringify([intrus.id]), veille.id).run()
    const avantPerm = f.DB.prepare('SELECT depense, executions FROM ville_org_missions WHERE id=?').bind(veille.id).first()
    const tickPerm = await f.post('/api/ville/organisation/etendue/executer', { mission_id: veille.id, at: due2 + 500000 })
    assert.equal(tickPerm.json.bilans[0].statut, 'sans_agent_autorise')
    const apresPerm = f.DB.prepare('SELECT depense, executions, statut FROM ville_org_missions WHERE id=?').bind(veille.id).first()
    assert.equal(apresPerm.depense, avantPerm.depense)
    assert.equal(apresPerm.executions, avantPerm.executions)
    assert.equal(apresPerm.statut, 'active')
    f.DB.prepare('UPDATE ville_org_missions SET agents=? WHERE id=?').bind(veille.agents, veille.id).run()

    // Règle d'approbation : dépassement du budget de la mission = approbation datée, jamais un dépassement muet.
    const eco = f.DB.prepare("SELECT * FROM ville_org_missions WHERE type='economie'").first()
    f.DB.prepare('UPDATE ville_org_missions SET budget=depense WHERE id=?').bind(eco.id).run()
    const tApp = await f.post('/api/ville/organisation/etendue/executer', { mission_id: eco.id, at: due2 + 900000 })
    assert.equal(tApp.json.bilans[0].statut, 'attente_approbation')
    const appRow = f.DB.prepare("SELECT * FROM ville_org_approbations WHERE mission_id=? AND statut='en_attente' ORDER BY id DESC LIMIT 1").bind(eco.id).first()
    assert.ok(appRow?.id)
    assert.equal(appRow.action, 'depassement_budget')
    assert.match(appRow.motif, /Dépassement du budget/)
    assert.match(appRow.motif, new RegExp(new Date(due2 + 900000).toISOString().slice(0, 10)))
    assert.equal(f.DB.prepare('SELECT statut FROM ville_org_missions WHERE id=?').bind(eco.id).first().statut, 'attente_approbation')
    const appOk = await f.post('/api/ville/organisation/etendue/approbations/decider', { id: appRow.id, decision: 'approuver', par: 'jules', at: due2 + 901000 })
    assert.equal(appOk.status, 200, JSON.stringify(appOk.json).slice(0, 300))
    assert.equal(appOk.json.approbation.statut, 'approuvee')
    assert.equal(appOk.json.mission.statut, 'active')
    assert.equal(appOk.json.extension, 5)
    assert.equal(appOk.json.mission.budget, Math.round((eco.depense + 5) * 100) / 100)
    const tApres = await f.post('/api/ville/organisation/etendue/executer', { mission_id: eco.id, at: due2 + 902000 })
    assert.equal(tApres.json.bilans[0].statut, 'ok')
    assert.ok(f.DB.prepare('SELECT depense FROM ville_org_missions WHERE id=?').bind(eco.id).first().depense > eco.depense)

    // Refus d'une seconde demande : la mission est suspendue et aucun coût n'est engagé.
    const dep = f.DB.prepare('SELECT depense, budget FROM ville_org_missions WHERE id=?').bind(eco.id).first()
    f.DB.prepare('UPDATE ville_org_missions SET budget=depense WHERE id=?').bind(eco.id).run()
    const tRef = await f.post('/api/ville/organisation/etendue/executer', { mission_id: eco.id, at: due2 + 910000 })
    assert.equal(tRef.json.bilans[0].statut, 'attente_approbation')
    const app2 = f.DB.prepare("SELECT * FROM ville_org_approbations WHERE mission_id=? AND statut='en_attente' ORDER BY id DESC LIMIT 1").bind(eco.id).first()
    const appNon = await f.post('/api/ville/organisation/etendue/approbations/decider', { id: app2.id, decision: 'refuser', par: 'jules', at: due2 + 911000 })
    assert.equal(appNon.json.approbation.statut, 'refusee')
    assert.equal(appNon.json.mission.statut, 'suspendue')
    assert.equal(appNon.json.mission.depense, dep.depense)
    const tSus = await f.post('/api/ville/organisation/etendue/executer', { mission_id: eco.id, at: due2 + 912000 })
    assert.equal(tSus.json.bilans.length, 0, 'mission suspendue non exécutée')

    // Blocage budget d'agent : daté et lisible, mission maintenue, reprise dès le plafond rétabli.
    f.DB.prepare("UPDATE ville_org_missions SET statut='active', budget=?, prochaine=0 WHERE id=?").bind(eco.budget + 20, eco.id).run()
    f.DB.prepare("DELETE FROM ville_economie WHERE circuit='pont_reel' AND categorie IN ('salaire_reel','dotation_reelle')").run()
    const regles0 = await f.post('/api/ville/budget/regles', { plafondAgent: 0 })
    assert.equal(regles0.status, 200)
    const tBloc = await f.post('/api/ville/organisation/etendue/executer', { mission_id: eco.id, at: due2 + 920000 })
    assert.equal(tBloc.json.bilans[0].statut, 'bloque_budget')
    const bilanBloc = f.DB.prepare('SELECT * FROM ville_org_bilans WHERE id=?').bind(tBloc.json.bilans[0].bilan).first()
    assert.match(bilanBloc.resume, /Blocage daté/)
    assert.match(bilanBloc.resume, /plafond/)
    assert.match(bilanBloc.resume, /reprise automatique/i)
    assert.equal(f.DB.prepare('SELECT statut FROM ville_org_missions WHERE id=?').bind(eco.id).first().statut, 'active')
    await f.post('/api/ville/budget/regles', { plafondAgent: 100 })
    const tReprise = await f.post('/api/ville/organisation/etendue/executer', { mission_id: eco.id, at: due2 + 930000 })
    assert.equal(tReprise.json.bilans[0].statut, 'ok')

    // Réveil réel (villeWake) : les missions dûes tournent aussi par ce hook automatique.
    f.DB.prepare('UPDATE ville_org_missions SET prochaine=0 WHERE id=?').bind(veille.id).run()
    const avantWake = f.DB.prepare('SELECT COUNT(*) n FROM ville_org_bilans').first().n
    const wake = await f.post('/api/ville/wake', {})
    assert.ok(wake.status === 200 || wake.status === 204, 'réveil réel joignable, statut ' + wake.status)
    assert.ok(f.DB.prepare('SELECT COUNT(*) n FROM ville_org_bilans').first().n > avantWake, 'le réveil exécute la mission due')
    assert.ok(f.DB.prepare('SELECT COUNT(*) n FROM ville_org_missions WHERE prochaine > 0').first().n >= 3)

    // Décision d'approbation depuis l'écran (action Truman).
    const dem = await f.post('/api/ville/organisation/etendue/approbations/demander', { mission_id: veille.id, action: 'ouverture_budget', montant: 3, motif: 'Demande de test datée' })
    assert.equal(dem.status, 200, JSON.stringify(dem.json).slice(0, 300))
    const act = await f.post('/api/truman/action', { action: 'org.approuver', id: dem.json.approbation.id })
    assert.equal(act.status, 200, JSON.stringify(act.json).slice(0, 300))
    assert.equal(act.json.resultat.ok, true)
    const appVue = act.json.etat.reel.organisation.approbations.find(a => a.id === dem.json.approbation.id)
    assert.equal(appVue.statut, 'approuvee')
    assert.ok(act.json.etat.reel.organisation.missions.length === 3)

    // Écran : la section Organisation étendue est lisible, sans undefined ni NaN, avec missions et bilans réels.
    const html = panneauReel(act.json.etat)
    for (const attendu of ['data-organisation-etendue', 'Organisation étendue', 'Équipe Veille', 'mission-veille', 'mission-production', 'mission-exploitation', 'budget', 'reste', 'Bilans d’exploitation', 'permissions', 'Approbations']) {
      assert.ok(html.includes(attendu), 'écran contient : ' + attendu)
    }
    assert.ok(!/undefined|NaN/.test(html), 'aucun chiffre inventé ou manquant dans le panneau réel')
  } finally { f.cleanup() }
})
