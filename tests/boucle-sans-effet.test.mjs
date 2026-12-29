import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { startEdictCycleLoop } from '../scripts/cycle-loop.mjs'
import { autonomieViewHtml } from '../src/autonomie.js'
import worker from '../dist/server/index.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-sans-effet-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: async input => {
    const id = input.personnage?.id
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel, mesures et sources vérifiables.' }), model: 'mock-boucle' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Mesurer la zone', consigne: 'Lire les sources réelles de la zone.' }] }), model: 'mock-boucle' }
    if (id === 'shangshu') return { text: 'Rapport du cycle compilé à partir des livraisons réelles.', model: 'mock-boucle' }
    return { text: 'Décision réelle de l’agent à partir des besoins mesurés.', model: 'mock-boucle' }
  } }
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
  return { DB, env, getJson, postJson, cycle, cleanup }
}

// Couvre tout le catalogue réel avec des lignes de livraison factuelles de test :
// plus aucune zone sans mesure ni source non intégrée, donc plus aucun besoin actionnable.
async function seedFullCoverage(f, { finishBacklog = true } = {}) {
  const hooks = globalThis.__villeOrchTestHooks
  assert.ok(hooks?.villeAtlasZoneCatalog && hooks?.villeAtlasDeliveryId, 'hooks réels disponibles')
  const catalog = hooks.villeAtlasZoneCatalog()
  const now = Date.now()
  const ins = f.DB.prepare('INSERT OR IGNORE INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  const sourceKeys = new Map()
  const measureIds = []
  const seenIds = new Set()
  const slimZone = z => JSON.stringify({ key: z?.key, country: z?.country, type: z?.type || z?.scope, code: z?.code ?? z?.region, region: z?.region, label: z?.label, title: z?.title })
  for (const entry of catalog) {
    const zoneJson = slimZone(entry.zone)
    for (const m of entry.measures || []) {
      const id = hooks.villeAtlasDeliveryId(m.office, m.unit, entry.zone, m.measuredAt || entry.measuredAt)
      const src = (m.sourceKind && entry.sources?.[m.sourceKind]) || entry.source || {}
      const json = JSON.stringify(src)
      const key = src.file || src.dataset || src.name || src.url || ''
      if (key) sourceKeys.set(key, json)
      if (!seenIds.has(id)) { seenIds.add(id); measureIds.push(id) }
      ins.bind(id, m.theme || entry.theme || 'test', zoneJson, 0, m.unit, m.measuredAt || entry.measuredAt || new Date(now).toISOString(), json, m.office || 'analyses', m.role || 'hubu', null, 'test-seed.json', now).run()
    }
    for (const src of [entry.source, ...Object.values(entry.sources || {})].filter(Boolean)) {
      const key = src.file || src.dataset || src.name || src.url || ''
      if (key) sourceKeys.set(key, JSON.stringify(src))
    }
  }
  let i = 0
  for (const [, json] of sourceKeys) {
    ins.bind('test-seed-source-' + (++i), 'test', JSON.stringify({ country: 'IT', type: 'country', code: 'IT' }), 0, 'source', new Date(now).toISOString(), json, 'source', 'hubu', null, 'test-seed.json', now).run()
  }
  // Le backlog du cahier (lots 2 à 5) est la nouvelle source de besoin réelle : dans ce
  // scénario « plus rien à faire », ses tâches exécutables sont déjà terminées.
  const bg = globalThis.__villeBacklogTestHooks
  assert.ok(bg?.villeBacklogEnsure && bg?.villeBacklogRafraichirEtats, 'hooks réels du backlog disponibles')
  await bg.villeBacklogEnsure(f.DB)
  if (finishBacklog) {
    const seedProof = JSON.stringify({ resultat: { phrase: 'Tâche de couverture déjà terminée.', lignes: [{ id: 1 }], chiffres: { n: 1 }, objet: { table: 'test', id: 1 }, avant: {}, apres: {} }, ligne_ecran: 'Tâche de couverture déjà terminée.' })
    f.DB.prepare("UPDATE ville_backlog SET etat='terminee', fin=?, preuve=? WHERE kind='tache' AND executable=1").bind(now, seedProof).run()
    await bg.villeBacklogRafraichirEtats(f.DB, now)
  }
  return { catalogSize: catalog.length, measureIds }
}

test('Boucle · sans besoin réel, aucune décision de remplissage ni notation ; compteurs, arrêt daté et reprise avec du vrai travail', async () => {
  const f = fixture()
  try {
    const seeded = await seedFullCoverage(f)
    assert.ok(seeded.measureIds.length > 0)
    const before = {
      decisions: f.DB.prepare('SELECT COUNT(*) n FROM ville_autonomie_decisions').first().n,
      cycles: f.DB.prepare('SELECT COUNT(*) n FROM ville_autonomie_cycles').first().n,
      executions: f.DB.prepare('SELECT COUNT(*) n FROM ville_executions').first().n,
      messages: f.DB.prepare('SELECT COUNT(*) n FROM ville_messages').first().n,
      tasks: f.DB.prepare('SELECT COUNT(*) FROM ville_edict_taches').first().n,
    }
    const c1 = await f.cycle()
    assert.equal(c1.nothing, true)
    assert.equal(c1.sansEffet, true)
    assert.equal(c1.passe, 'sans_effet')
    assert.equal(c1.arret, null, 'pas encore d’arrêt après une seule passe sans effet')
    assert.equal(c1.compteurs.passesSansEffet, 1)
    assert.equal(c1.compteurs.passesUtiles, 0)
    const c2 = await f.cycle()
    assert.equal(c2.sansEffet, true)
    assert.equal(c2.compteurs.passesSansEffet, 2)
    assert.equal(c2.arret, null)
    const c3 = await f.cycle()
    assert.equal(c3.sansEffet, true)
    assert.equal(c3.compteurs.passesSansEffet, 3)
    assert.ok(c3.arret && c3.arret.active === true, 'la boucle s’arrête d’elle-même après la série sans effet')
    assert.match(c3.arret.motif, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/, 'motif d’arrêt daté')
    assert.match(c3.arret.motif, /passe\(s\) utile\(s\)/)
    assert.equal(c3.compteurs.serieSansEffet, 3)

    // Aucune décision de remplissage, aucune notation, aucun message, aucune exécution, aucun cycle.
    const count = q => f.DB.prepare(q).first().n
    assert.equal(count('SELECT COUNT(*) n FROM ville_autonomie_cycles'), before.cycles, 'aucun cycle vide écrit')
    assert.equal(count('SELECT COUNT(*) n FROM ville_executions'), before.executions, 'aucune exécution de remplissage')
    assert.equal(count('SELECT COUNT(*) n FROM ville_messages'), before.messages, 'aucun message de remplissage')
    assert.equal(count('SELECT COUNT(*) FROM ville_edict_taches'), before.tasks, 'aucune tâche factice')
    assert.equal(count("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='constater_besoin'"), 0)
    assert.equal(count("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='noter'"), 0)
    assert.equal(count("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='constater'"), 0)
    assert.equal(count('SELECT COUNT(*) n FROM ville_autonomie_decisions') - before.decisions, 1, 'seule la décision datée d’arrêt est ajoutée')
    const halt = f.DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE action='boucle_arretee'").first()
    assert.ok(halt && /Boucle arrêtée le \d{4}-\d{2}-\d{2}T/.test(halt.motif))
    assert.equal(halt.acteur, 'taizi')
    const stored = Object.fromEntries(f.DB.prepare('SELECT cle,valeur FROM ville_autonomie_compteurs').all().results.map(r => [r.cle, r.valeur]))
    assert.equal(stored.passesSansEffet, 3)
    assert.equal(stored.passesUtiles, 0)
    assert.equal(stored.serieSansEffet, 3)

    // Une 4e passe appelée manuellement respecte l'arrêt sans gonfler les compteurs ni réécrire.
    const c4 = await f.cycle()
    assert.equal(c4.dejaArrete, true)
    assert.equal(c4.sansEffet, true)
    assert.equal(c4.compteurs.passesSansEffet, 3)
    assert.equal(count('SELECT COUNT(*) n FROM ville_autonomie_decisions'), before.decisions + 1)

    const vue = await f.getJson('/edict/autonomie')
    assert.equal(vue.counts.passesSansEffet, 3)
    assert.equal(vue.counts.passesUtiles, 0)
    assert.equal(vue.counts.serieSansEffet, 3)
    assert.equal(vue.etat.boucleArret.active, true)
    assert.equal(vue.etat.boucleArret.decision, halt.id)
    const html = autonomieViewHtml(vue, { filtre: 'toutes' })
    assert.match(html, /Passes sans effet/)
    assert.match(html, /Passes utiles/)
    assert.match(html, /Boucle arrêtée automatiquement/)
    assert.match(html, /Boucle arrêtée le \d{4}-\d{2}-\d{2}T/)

    // Du vrai travail réapparaît : une mesure manque -> la passe repart, devient utile et lève l'arrêt.
    f.DB.prepare('DELETE FROM ville_livraisons WHERE id=?').bind(seeded.measureIds[0]).run()
    const c5 = await f.cycle()
    assert.equal(c5.sansEffet, undefined)
    assert.equal(c5.passe, 'utile')
    assert.equal(c5.nothing, false)
    assert.ok(c5.compteurs.passesUtiles >= 1)
    assert.equal(c5.compteurs.serieSansEffet, 0)
    const apres = await f.getJson('/edict/autonomie')
    assert.equal(apres.counts.passesSansEffet, 3, 'les compteurs sans effet restent en base')
    assert.ok(apres.counts.passesUtiles >= 1)
    assert.equal(apres.etat.boucleArret.active, false, 'arrêt levé par un travail réel')
    assert.equal(apres.etat.compteursPasses.serieSansEffet, 0)
  } finally { f.cleanup() }
})

test('Boucle · enchaîne plus de dix passes utiles sur le cahier sans jamais atteindre zéro besoin avant la fin', async () => {
  const f = fixture()
  try {
    await seedFullCoverage(f, { finishBacklog: false })
    const hooks = globalThis.__villeBacklogTestHooks
    let last = null
    for (let i = 1; i <= 12; i++) {
      last = await f.cycle()
      assert.equal(last.passe, 'utile', 'passe ' + i + ' utile')
      assert.ok(last.tache != null, 'une tâche réelle du cahier exécutée à la passe ' + i)
      assert.ok(last.outbox?.id, 'preuve OUTBOX à la passe ' + i)
      assert.equal(last.compteurs.passesUtiles, i, 'compteur de passes utiles')
      assert.equal(last.compteurs.serieSansEffet, 0, 'aucune série sans effet')
      assert.ok(!last.arret || last.arret.active !== true, 'la boucle ne s’arrête pas')
    }
    const stats = await hooks.villeBacklogStats(f.DB)
    assert.equal(stats.fait, 12)
    assert.equal(stats.tachesExecutablesOuvertes, stats.executableTotal - 12)
    assert.ok(stats.tachesExecutablesOuvertes > 0, 'le cahier n’est pas fini : il reste des tâches exécutables réelles')
    assert.equal(stats.tachesNonExecutables, 0, 'toutes les tâches du cahier ont un vérificateur réel')
    assert.ok(stats.tachesOuvertes > 0, 'le cahier n’est pas fini : il reste un besoin réel')
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='executer_tache'").first().n === 12)
    const lastProof = JSON.parse(f.DB.prepare('SELECT preuve FROM ville_backlog WHERE kind=? AND etat=? ORDER BY fin DESC LIMIT 1').bind('tache', 'terminee').first().preuve)
    assert.ok(lastProof.resultat?.phrase && lastProof.ligne_ecran === lastProof.resultat.phrase, 'la passe produit une preuve avec résultat réel')
  } finally { f.cleanup() }
})

test('Boucle · une passe utile compte en base et ne note que les agents avec livraison, exécution réelle ou tâche close', async () => {
  const f = fixture()
  try {
    const c = await f.cycle()
    assert.equal(c.nothing, false)
    assert.equal(c.passe, 'utile')
    assert.equal(c.compteurs.passesUtiles, 1)
    assert.equal(c.compteurs.passesSansEffet, 0)
    const vue = await f.getJson('/edict/autonomie')
    assert.equal(vue.counts.passesUtiles, 1)
    assert.equal(vue.counts.passesSansEffet, 0)
    const besoin = vue.decisions.find(d => d.action === 'constater_besoin')
    assert.ok(besoin)
    assert.ok(besoin.declencheur.zonesEnAttente > 0 || besoin.declencheur.tachesOuvertes > 0 || besoin.declencheur.tachesAReprendre > 0 || besoin.declencheur.rhAffectationsPossibles > 0, 'constat de besoin non vide')
    assert.ok(!vue.decisions.some(d => d.action === 'constater'), 'aucun constat de couverture de remplissage')
    const notes = vue.decisions.filter(d => d.action === 'noter')
    assert.ok(notes.length > 0, 'les agents qui ont réellement livré sont notés')
    const deliveredAgents = new Set(f.DB.prepare('SELECT DISTINCT agent FROM ville_livraisons').all().results.map(r => r.agent))
    const closedAgents = new Set(f.DB.prepare("SELECT DISTINCT agent FROM ville_taches_agents WHERE etat IN ('terminee','bloquee','annulee')").all().results.map(r => r.agent))
    const realExecAgents = new Set(f.DB.prepare("SELECT DISTINCT personnage FROM ville_executions WHERE kind NOT IN ('autonome','cycle') AND tool NOT IN ('file-edict','planification','revue','distribution','rapport','verification','journal')").all().results.map(r => r.personnage))
    for (const n of notes) {
      assert.ok(deliveredAgents.has(n.cible) || closedAgents.has(n.cible) || realExecAgents.has(n.cible), 'notation justifiée par un travail réel : ' + n.cible)
      assert.ok((n.declencheur.livraisons || 0) > 0 || (n.declencheur.executions || 0) > 0 || (n.declencheur.tachesCloses || 0) > 0, 'déclencheur de notation réel : ' + n.cible)
    }
    for (const chef of ['taizi', 'zhongshu', 'menxia', 'shangshu']) {
      assert.ok(!notes.some(n => n.cible === chef), 'aucune note sur les seules écritures de service : ' + chef)
    }
    const etapes = Object.fromEntries(vue.boucle.etapes.map(e => [e.id, e]))
    assert.equal(etapes.livraison.total, f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons').first().n)
    assert.ok(etapes.notation.total >= notes.length)
    const html = autonomieViewHtml(vue, { filtre: 'toutes' })
    assert.match(html, /Passes utiles/)
    assert.match(html, /Passes sans effet/)
  } finally { f.cleanup() }
})

test('Boucle · le minuteur réel passe en veille après un arrêt signalé et reprend seul dès qu’un travail réel réapparaît', async () => {
  const previous = process.env.EDICT_CYCLE_ON
  try {
    process.env.EDICT_CYCLE_ON = '1'
    let calls = 0
    const logs = []
    const stop = startEdictCycleLoop({
      request: async () => {
        calls++
        const body = calls <= 2
          ? { ok: true, nothing: true, sansEffet: true, arret: { active: true, motif: 'Boucle arrêtée le 2026-12-28T10:00:00.000Z après 3 passes sans effet.' }, compteurs: { passesUtiles: 0, passesSansEffet: 3 } }
          : { ok: true, nothing: false, sansEffet: false, livraisons: [{ id: 'reprise' }], compteurs: { passesUtiles: 1, passesSansEffet: 3 } }
        return { ok: true, status: 200, json: async () => body }
      },
      log: m => logs.push(String(m)), logError: m => logs.push(String(m)), initialDelayMs: 1, veilleMs: 5,
    })
    await new Promise(r => setTimeout(r, 120))
    assert.ok(calls >= 3, 'le minuteur ne s’arrête plus pour de bon : il sonde en veille puis reprend dès qu’un travail réel revient (' + calls + ' passes)')
    assert.ok(logs.some(l => /boucle arrêtée automatiquement/.test(l)), 'arrêt journalisé')
    assert.ok(logs.some(l => /veille .* reprise automatique/.test(l)), 'veille et reprise automatique journalisées')
    assert.ok(logs.some(l => /travail réel/.test(l)), 'la passe de reprise est journalisée comme un travail réel')
    stop()
  } finally {
    if (previous == null) delete process.env.EDICT_CYCLE_ON
    else process.env.EDICT_CYCLE_ON = previous
  }
})

test('Boucle · une tâche du cahier bloquée au plafond ne fait plus s’arrêter la boucle : blocage daté, reprise dès budget reconstitué', async () => {
  const f = fixture()
  try {
    await seedFullCoverage(f)
    const now = Date.now()
    f.DB.prepare("INSERT INTO ville_backlog(id,parent,kind,rang,lot,label,bureau,agent,tache,etat,executable,verif,created,updated,raison) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind('cahier:test:plafond', 'cahier:lot:2', 'tache', 1, 2, 'Tâche du cahier bloquée au plafond', 'bases', 'gongbu', 999001, 'bloquee', 1, 'starnet_budget', now, now, 'Bloquée le 2026-12-28T23:49:56.000Z : Exécution arrêtée : plafond de l\'agent atteint (100/100 ₳, exécution à 1 ₳).').run()
    f.DB.prepare("INSERT INTO ville_edict_regles(cle,valeur) VALUES('plafondAgent','0') ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur").run()
    const c1 = await f.cycle()
    assert.equal(c1.passe, 'attente_budget')
    assert.equal(c1.bloque, true)
    assert.equal(c1.arret, null, 'aucun arrêt de la boucle sur un 0 exécutable')
    assert.equal(c1.compteurs.passesSansEffet, 0, 'aucune passe sans effet comptée')
    assert.match(c1.message, /Blocage daté .*plafond/i)
    assert.ok(Array.isArray(c1.tachesBloquees) && c1.tachesBloquees.some(t => /plafond/.test(t.raison || '')), 'blocage daté lisible')
    const c2 = await f.cycle()
    assert.equal(c2.compteurs.passesSansEffet, 0)
    assert.equal(c2.arret, null)
    assert.equal(c2.compteurs.passesUtiles, 0, 'la veille ne gonfle pas les compteurs')
    // Le budget redevient disponible : la tâche bloquée est rouverte, exécutée et close avec sa preuve.
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='100' WHERE cle='plafondAgent'").run()
    const c3 = await f.cycle()
    assert.equal(c3.passe, 'utile')
    assert.equal(c3.tache_id, 'cahier:test:plafond')
    assert.ok(c3.outbox?.id, 'preuve OUTBOX réelle déposée')
    const row = f.DB.prepare("SELECT etat,raison FROM ville_backlog WHERE id='cahier:test:plafond'").first()
    assert.equal(row.etat, 'terminee')
    assert.equal(row.raison, null)
    assert.ok(f.DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='reprise_budget'").first().n >= 1, 'reprise datée journalisée')
  } finally { f.cleanup() }
})

test('Déblocage · dotation quotidienne du siège STARNET reliée au quartier : les agents sont crédités et leur plafond se recharge', async () => {
  const DB = openDB(':memory:')
  const snap = await (await worker.fetch(new Request('https://local/api/truman/etat'), { DB })).json()
  const base = snap.horloge.epoch
  const H = globalThis.__trumanTestHooks
  const B = globalThis.__villeBudgetTestHooks
  assert.ok(H?.trumanDotationAgentsReels && B?.villeBudgetControle, 'hooks réels disponibles')
  DB.prepare("INSERT INTO ville_edict_regles(cle,valeur) VALUES('plafondAgent','0') ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur").run()
  const avant = await B.villeBudgetControle(DB, { agent: 'xingbu', bureau: 'nuit' })
  assert.equal(avant.bloque, true)
  const ecrites = await H.trumanDotationAgentsReels(DB, { economie: {} }, base, { jour: 1, simSecondes: 36000 })
  assert.ok(ecrites > 0, 'dotation écrite pour les agents actifs')
  const lignes = DB.prepare("SELECT compte,montant,categorie,circuit,sim_jour FROM ville_economie WHERE circuit='pont_reel' AND categorie='dotation_reelle'").all().results
  const agents = lignes.filter(l => String(l.compte).startsWith('agent:'))
  const caisse = lignes.find(l => l.compte === 'starnet:production')
  assert.ok(agents.length >= 10, 'tous les agents actifs crédités : ' + agents.length)
  assert.ok(caisse && caisse.montant < 0, 'la caisse de production réelle du quartier paie la dotation')
  assert.equal(Math.round(lignes.reduce((n, l) => n + Number(l.montant), 0) * 100) / 100, 0, 'pont de dotation équilibré')
  assert.ok(lignes.every(l => Number(l.sim_jour) === 1), 'dotation rattachée au jour simulé')
  // Deuxième appel idempotent : aucune ligne en double.
  const encore = await H.trumanDotationAgentsReels(DB, { economie: {} }, base, { jour: 1, simSecondes: 36000 })
  assert.equal(encore, 0)
  const apres = await B.villeBudgetControle(DB, { agent: 'xingbu', bureau: 'nuit' })
  assert.ok(apres.revenuAgent > 0, 'revenu réel de dotation compté pour xingbu : ' + apres.revenuAgent)
  assert.equal(apres.bloque, false, 'le plafond se recharge sur la dotation du siège STARNET')
  const vue = await B.villeBudgetVue(DB)
  assert.ok(vue.pontReel.dotationsVersees > 0 && vue.agents.find(a => a.id === 'xingbu').revenu > 0)
})
