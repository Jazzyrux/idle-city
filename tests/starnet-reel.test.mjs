// Idle City · StarNet réel (androoAGI/starnet @ 100e68a) :
// capacité par pièce et objets posés, toolset désactivé, plafonds réels, runs immuables,
// livrables OUTBOX et atténuation des délégations.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-starnet-reel-'))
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
  const exec = (agent = 'macro', outil = 'istat', query = '18', extra = {}) =>
    post('/api/ville/starnet/executer', { agent, outil, query, ...extra })
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, get, post, exec, cleanup }
}

test('StarNet réel · registre upstream, station par pièce/poste, gate compute et atténuation', async () => {
  const f = fixture()
  try {
    const reg = (await f.get('/api/ville/starnet/registre')).json
    assert.equal(reg.ok, true)
    assert.equal(reg.source.repo, 'androoAGI/starnet')
    assert.equal(reg.source.commit, '100e68a10801dc7a373ef09869462e92e1a0f291')
    assert.ok(reg.familles.length >= 7)
    assert.equal(reg.objets.poste_mesure[0].tool, 'istat')
    assert.equal(reg.objets.poste_mesure[0].capId, 'web')
    assert.equal(reg.objets.poste_mesure[0].scope, 'read')
    assert.equal(reg.objets.poste_mesure[0].requiresConsent, false)
    assert.equal(reg.objets.poste_mesure[0].network, true)
    assert.equal(reg.objets.plante_bureau, undefined, 'un décor ne figure pas au registre des droits')
    assert.equal(reg._poste.some(g => g.capId === 'compute'), true, 'le poste porte compute (adaptation documentée)')

    const st = (await f.get('/api/ville/starnet/station')).json
    assert.equal(st.ok, true)
    const macro = st.agents.find(a => a.id === 'macro')
    assert.ok(macro?.star?.room)
    assert.equal(macro.star.hasCompute, true)
    assert.ok(macro.star.tools.includes('istat'))
    assert.ok(macro.star.tools.includes('deliverable_note'))
    assert.equal(macro.star.approvalRules.istat.scope, 'read')
    assert.equal(macro.star.networkCaps.istat, true)
    const piece = st.pieces.find(p => p.id === macro.star.room)
    assert.ok(piece.objets.some(o => o.type === 'poste_mesure' && o.grants.some(g => g.tool === 'istat' && g.network === true)))
    assert.ok(piece.outils.includes('istat'))

    // Moteur pur : un objet peut accorder plusieurs outils avec des règles distinctes,
    // compute n'est pas un outil appelable, un décor n'accorde rien, attenuation et
    // désactivation de famille sont appliquées avant la porte.
    const H = globalThis.__villeStarReelTestHooks
    assert.ok(H?.villeStarResoudre && H?.villeStarAttenuer && H?.villeStarBudgetEval)
    const station = {
      rooms: { r1: { id: 'r1', objects: [{ objectType: 'computer' }, { objectType: 'multi' }, { objectType: 'decor' }] } },
      agents: { a: { id: 'a', room: 'r1' } },
    }
    const registry = {
      computer: [{ capId: 'compute', tool: 'model.chat', scope: 'execute' }, { capId: 'deliverable', tool: 'deliverable_note', scope: 'write' }],
      multi: [
        { capId: 'web', tool: 'search', scope: 'read', network: true },
        { capId: 'web', tool: 'fetch', scope: 'read', network: true },
        { capId: 'cabinet', tool: 'write', scope: 'write', requiresConsent: true },
      ],
      decor: [],
    }
    const res = H.villeStarResoudre({ agentId: 'a', station, capRegistry: registry })
    assert.equal(res.hasCompute, true)
    assert.equal(res.room, 'r1')
    assert.deepEqual(res.tools, ['deliverable_note', 'search', 'fetch', 'write'])
    assert.equal(res.approvalRules.write.requiresConsent, true)
    assert.equal(res.approvalRules.search.requiresConsent, false)
    assert.equal(res.networkCaps.search, true)
    assert.equal(res.networkCaps.write, false)
    assert.equal(H.villeStarPeutUtiliser(res, 'search').ok, true)
    assert.equal(H.villeStarPeutUtiliser(res, 'inconnu').ok, false)
    const att = H.villeStarAttenuer(res, ['search', 'deliverable_note'])
    assert.deepEqual(att.tools, ['deliverable_note', 'search'])
    assert.deepEqual(H.villeStarAttenuer(res, new Set(['write'])).tools, ['write'])
    const sansWeb = H.villeStarResoudre({ agentId: 'a', station, capRegistry: registry, disabledCaps: new Set(['web']) })
    assert.deepEqual(sansWeb.tools, ['deliverable_note', 'write'])
    assert.equal(sansWeb.hasCompute, true, 'compute n’est jamais filtré par un toolset')
    const inexistant = H.villeStarResoudre({ agentId: 'absent', station, capRegistry: registry })
    assert.equal(inexistant.hasCompute, false)
    assert.deepEqual(inexistant.tools, [])

    // Retirer le poste retire compute et tous les droits : la station le montre réellement.
    const retire = await f.post('/api/ville/droits/poste', { action: 'retirer', agent: 'macro' })
    assert.equal(retire.status, 200)
    const stSans = (await f.get('/api/ville/starnet/station')).json
    const macroSans = stSans.agents.find(a => a.id === 'macro')
    assert.equal(macroSans.star.hasCompute, false)
    assert.equal(macroSans.star.room, null)
    assert.deepEqual(macroSans.star.tools, [])
    const pose = await f.post('/api/ville/droits/poste', { action: 'poser', agent: 'macro', piece: macro.piece })
    assert.equal(pose.status, 200)
    const stApres = (await f.get('/api/ville/starnet/station')).json
    assert.equal(stApres.agents.find(a => a.id === 'macro').star.hasCompute, true)
  } finally { f.cleanup() }
})

test('StarNet réel · toolset désactivé retire le droit de la pièce, la mission est refusée puis réacceptée', async () => {
  const f = fixture()
  try {
    // Un premier passage confirme que la pièce réelle de macro accorde istat par poste_mesure.
    const ok0 = await f.exec()
    assert.equal(ok0.status, 200, JSON.stringify(ok0.json).slice(0, 400))
    const station0 = (await f.get('/api/ville/starnet/station')).json
    const macro0 = station0.agents.find(a => a.id === 'macro')
    assert.ok(macro0.star.tools.includes('istat'))
    assert.ok(macro0.star.tools.includes('documents'))

    const off = await f.post('/api/ville/starnet/toolsets', { capId: 'web', actif: false })
    assert.equal(off.status, 200, JSON.stringify(off.json))
    assert.ok(off.json.desactivees.includes('web'))
    assert.ok(off.json.familles.find(x => x.id === 'web' && x.actif === false))
    const droits = (await f.get('/api/ville/droits')).json
    const piece = droits.pieces.find(p => p.id === macro0.star.room)
    assert.equal(piece.outils.includes('istat'), false, 'le grant web est retiré de la pièce')
    assert.equal(piece.outils.includes('documents'), true, 'la famille cabinet reste active')
    const stationOff = (await f.get('/api/ville/starnet/station')).json
    const macroOff = stationOff.agents.find(a => a.id === 'macro')
    assert.equal(macroOff.star.tools.includes('istat'), false)
    assert.equal(macroOff.star.tools.includes('documents'), true)

    const dep0 = f.DB.prepare('SELECT COUNT(*) n FROM ville_depenses').first().n
    const refus = await f.exec()
    assert.equal(refus.status, 403, JSON.stringify(refus.json).slice(0, 300))
    assert.match(refus.json.error, /famille de capacités StarNet « web » désactivée/)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_depenses').first().n, dep0, 'aucune dépense sur refus')
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_droits_journal WHERE action='refus' AND outil='istat'").first().n >= 1)
    const refuEx = f.DB.prepare("SELECT ok,budget_bloque FROM ville_executions WHERE personnage='macro' ORDER BY id DESC LIMIT 1").first()
    assert.equal(Number(refuEx.ok), 0)

    const on = await f.post('/api/ville/starnet/toolsets', { capId: 'web', actif: true })
    assert.equal(on.status, 200)
    assert.equal(on.json.desactivees.includes('web'), false)
    const ok = await f.exec()
    assert.equal(ok.status, 200, JSON.stringify(ok.json).slice(0, 400))
    assert.equal(ok.json.ok, true)
    assert.ok(ok.json.output?.outbox?.id > 0)
  } finally { f.cleanup() }
})

test('StarNet réel · plafonds run/agent/jour/global arrêtent l’exécution, reprise, runs immuables et livrables OUTBOX', async () => {
  const f = fixture()
  try {
    const H = globalThis.__villeStarReelTestHooks
    // Évaluation pure (sidecar/budget.js) : bande d'avertissement 80 %, blocage à 100 %, priorité run.
    const evWarn = H.villeStarBudgetEval({ day: 10, global: 100 }, { day: 8, global: 500 }, {})
    assert.equal(evWarn.blocked, 'global')
    assert.deepEqual(evWarn.warn, ['day'])
    const evOk = H.villeStarBudgetEval({ day: 10 }, { day: 8 }, {})
    assert.equal(evOk.blocked, null)
    assert.deepEqual(evOk.warn, ['day'])
    const evPrior = H.villeStarBudgetEval({ run: 5, agent: 10, day: 10, global: 10 }, { run: 5, agent: 10, day: 10, global: 10 }, {})
    assert.equal(evPrior.blocked, 'run')
    const evOver = H.villeStarBudgetEval({ day: 10 }, { day: 10 }, { day: 5 })
    assert.equal(evOver.blocked, null, 'une reprise ajoute de la marge réelle au plafond')

    const rules = await f.post('/api/ville/budget/regles', { coutExecution: 1, salaireExecution: 0 })
    assert.equal(rules.status, 200)
    const cap = await f.post('/api/ville/starnet/budget/plafonds', { day: 1 })
    assert.equal(cap.status, 200, JSON.stringify(cap.json))
    assert.equal(cap.json.caps.day, 1)

    const first = await f.exec('macro', 'istat', '18')
    assert.equal(first.status, 200, JSON.stringify(first.json).slice(0, 500))
    assert.equal(first.json.ok, true)
    assert.ok(first.json.output?.outbox?.id > 0)
    assert.equal(first.json.output?.cout, 1)
    assert.ok(first.json.run_id)
    assert.ok(first.json.livrable_id)

    const runs1 = (await f.get('/api/ville/starnet/runs')).json
    assert.equal(runs1.ok, true)
    const run1 = runs1.runs.find(r => r.runId === first.json.run_id)
    assert.ok(run1, 'le run réel est dans le journal immuable')
    assert.equal(run1.agent, 'macro')
    assert.equal(run1.outcome, 'done')
    assert.equal(run1.raison, 'done')
    assert.equal(run1.cout, 1)
    assert.ok(run1.artefacts.some(a => /\.md$/.test(String(a.path))))
    assert.equal(run1.livrable_id, first.json.livrable_id)
    const immuable = f.DB.prepare('SELECT * FROM ville_starnet_runs WHERE run_id=?').bind(first.json.run_id).first()
    assert.equal(Number(immuable.immuable), 1)
    const inchangé = await H.villeStarRunEnregistrer(f.DB, { runId: first.json.run_id, agent: 'macro', outcome: 'error', raison: 'error' })
    assert.equal(inchangé.outcome, 'done', 'une ligne de run terminée ne se réécrit jamais')

    const livs = (await f.get('/api/ville/starnet/livrables')).json
    assert.equal(livs.ok, true)
    const liv = livs.livrables.find(l => l.livrable_id === first.json.livrable_id)
    assert.ok(liv)
    assert.equal(liv.statut, 'kept')
    assert.equal(liv.existe, true)
    assert.equal(liv.outbox_id, first.json.output.outbox.id)
    assert.equal(liv.fichiers.length, 1)
    assert.equal(liv.fichiers[0].outbox_id, first.json.output.outbox.id)
    assert.equal(liv.fichiers[0].sha256, first.json.output.outbox.empreinte)
    assert.equal(liv.fichiers[0].bytes, first.json.output.outbox.taille)
    const fichier = await worker.fetch(new Request('https://local' + liv.ouvrir_url), f.env)
    assert.equal(fichier.status, 200)
    const contenu = await fichier.text()
    assert.match(contenu, /Résultat mesuré/)
    assert.match(contenu, /ISTAT 18/)

    // Statut de bibliothèque : discarded ne supprime jamais le fichier réel.
    const discard = await f.post('/api/ville/starnet/livrables/statut', { id: liv.id, statut: 'discarded' })
    assert.equal(discard.status, 200)
    assert.equal(discard.json.livrable.statut, 'discarded')
    const encore = await worker.fetch(new Request('https://local' + liv.ouvrir_url), f.env)
    assert.equal(encore.status, 200, 'le fichier reste ouvrable après discarded')
    const restore = await f.post('/api/ville/starnet/livrables/statut', { id: liv.id, statut: 'kept' })
    assert.equal(restore.json.livrable.statut, 'kept')

    // Deuxième exécution : plafond jour 1 ₳ atteint -> arrêt avant dépense, run 'budget', aucun livrable.
    const depAvant = f.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(cout),0) c FROM ville_depenses').first()
    const livAvant = (await f.get('/api/ville/starnet/livrables')).json.total
    const second = await f.exec('macro', 'istat', '18')
    assert.equal(second.status, 402, JSON.stringify(second.json).slice(0, 300))
    assert.equal(second.json.ok, false)
    assert.equal(second.json.budget_bloque, true)
    assert.match(second.json.error, /plafond StarNet « day » atteint/)
    assert.ok(second.json.run_id)
    const depApres = f.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(cout),0) c FROM ville_depenses').first()
    assert.equal(depApres.n, depAvant.n, 'aucune dépense quand le plafond arrête')
    assert.equal(depApres.c, depAvant.c)
    const runBudget = (await f.get('/api/ville/starnet/runs')).json.runs.find(r => r.runId === second.json.run_id)
    assert.ok(runBudget)
    assert.equal(runBudget.outcome, 'budget')
    assert.equal(runBudget.raison, 'budget')
    assert.equal(runBudget.cout, 0)
    assert.match(runBudget.erreur, /plafond StarNet/)
    assert.equal((await f.get('/api/ville/starnet/livrables')).json.total, livAvant, 'aucun livrable pour un run arrêté')

    // Reprise : +1 ₳ de marge réelle, l'exécution repart puis s'arrête de nouveau.
    const rep = await f.post('/api/ville/starnet/budget/reprendre', { scope: 'day', montant: 1 })
    assert.equal(rep.status, 200, JSON.stringify(rep.json))
    assert.equal(rep.json.scope, 'day')
    assert.equal(rep.json.override, 1)
    assert.equal(rep.json.nouveau_plafond, 2)
    const third = await f.exec('macro', 'istat', '18')
    assert.equal(third.status, 200, JSON.stringify(third.json).slice(0, 300))
    assert.equal(third.json.output.cout, 1)
    const fourth = await f.exec('macro', 'istat', '18')
    assert.equal(fourth.status, 402)
    const budget = (await f.get('/api/ville/starnet/budget')).json
    assert.equal(budget.caps.day, 1)
    assert.equal(budget.overrides.day, 1)
    assert.equal(budget.totals.day, 2)
    assert.equal(budget.ledger, 'ville_depenses')
    assert.ok(budget.eval.scopes.day.frac >= 1)
    // Les plafonds historiques de la ville restent des compteurs (aucun mur caché).
    assert.equal(f.DB.prepare("SELECT valeur FROM ville_edict_regles WHERE cle='plafondAgent'").first()?.valeur, '100')

    // Plafond par run : une exécution à 1 ₳ dépasse 0,5 ₳ -> bloquée avant dépense.
    await f.post('/api/ville/starnet/budget/plafonds', { day: 0, run: 0.5 })
    const runBlock = await f.exec('macro', 'istat', '18')
    assert.equal(runBlock.status, 402)
    assert.match(runBlock.json.error, /plafond StarNet « run »/)
    const sansPlafond = await f.post('/api/ville/starnet/budget/plafonds', { run: 0, day: 0 })
    assert.equal(sansPlafond.status, 200)
    assert.equal(sansPlafond.json.caps.run, null)
    assert.equal((await f.exec('macro', 'istat', '18')).status, 200, 'plafond 0 = non gouverné')
  } finally { f.cleanup() }
})

test('StarNet réel · délégation atténuée : le cadre ne délègue que ce que sa pièce accorde réellement', async () => {
  const f = fixture()
  try {
    const st = (await f.get('/api/ville/starnet/station')).json
    const nova = st.agents.find(a => a.id === 'nova')
    assert.ok(nova?.star?.room, 'Nova a un poste et une pièce')
    assert.ok(nova.star.tools.includes('istat'), 'la pièce de Nova accorde istat')
    const objetsIstat = f.DB.prepare("SELECT id FROM ville_objets WHERE piece=? AND type='poste_mesure' AND actif=1").bind(nova.star.room).all().results
    assert.ok(objetsIstat.length > 0)
    for (const o of objetsIstat) {
      const r = await f.post('/api/ville/droits/retirer', { id: o.id, par: 'test' })
      assert.equal(r.status, 200)
    }
    const stationSans = (await f.get('/api/ville/starnet/station')).json
    assert.equal(stationSans.agents.find(a => a.id === 'nova').star.tools.includes('istat'), false)
    const avant = f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE personnage='cartographe' AND kind='sous-agent'").first().n
    const refus = await f.post('/api/ville/deleguer', { from: 'nova', to: 'cartographe', connector: 'istat', mission: 'Mesurer la Calabre', query: '18' })
    assert.equal(refus.status, 403, JSON.stringify(refus.json).slice(0, 300))
    assert.match(refus.json.error, /Délégation refusée/)
    assert.match(refus.json.error, /istat/)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE personnage='cartographe' AND kind='sous-agent'").first().n, avant, 'aucune exécution du sous-agent si le cadre n’a pas le droit')
    const pose = await f.post('/api/ville/droits/objet', { piece: nova.star.room, type: 'poste_mesure', par: 'test' })
    assert.equal(pose.status, 200, JSON.stringify(pose.json))
    assert.ok(pose.json.outils.includes('istat'))
    const ok = await f.post('/api/ville/deleguer', { from: 'nova', to: 'cartographe', connector: 'istat', mission: 'Mesurer la Calabre', query: '18' })
    assert.equal(ok.status, 200, JSON.stringify(ok.json).slice(0, 300))
    assert.match(ok.json.output.summary, /ISTAT 18/)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE personnage='cartographe' AND kind='sous-agent'").first().n, avant + 1)
  } finally { f.cleanup() }
})
