import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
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
  const dir = mkdtempSync(join(tmpdir(), 'idle-travail-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: makeModel() }
  const get = async path => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path), env)
    return { status: r.status, headers: r.headers, json: await r.json() }
  }
  const getJson = async path => {
    const r = await get(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json
  }
  const cycle = async () => {
    const r = await worker.fetch(new Request('https://local/api/ville/edict/cycle', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}',
    }), env)
    const json = await r.json()
    assert.equal(r.status, 200, 'cycle HTTP 200')
    assert.equal(json.ok, true, 'cycle ok : ' + JSON.stringify(json).slice(0, 300))
    return json
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, get, getJson, cycle, cleanup }
}

test('Fraîcheur · l’âge de la dernière livraison est recalculé depuis la date réelle en base, jamais figé', async () => {
  const f = fixture()
  try {
    await f.getJson('/personnages')
    const c = await f.cycle()
    const id = c.travaux[0].id
    const oldAt = Date.now() - 10 * 60 * 1000
    f.DB.prepare('UPDATE ville_livraisons SET at=? WHERE id=?').bind(oldAt, id).run()
    // Seule cette livraison porte la date la plus récente : l'âge doit valoir ~10 min.
    f.DB.prepare('UPDATE ville_livraisons SET at=? WHERE id<>? AND at>?').bind(oldAt - 1000, id, oldAt).run()
    const city = await f.get('/city')
    assert.equal(city.status, 200)
    assert.equal(city.headers.get('cache-control'), 'no-store')
    assert.equal(city.json.lastDeliveredAt, oldAt)
    assert.ok(city.json.lastDeliveryAgeMs >= 9 * 60 * 1000 && city.json.lastDeliveryAgeMs < 11 * 60 * 1000, 'âge réel ~10 min : ' + city.json.lastDeliveryAgeMs)
    const prod = await f.getJson('/edict/production')
    assert.ok(prod.lastDeliveryAgeMs >= 9 * 60 * 1000 && prod.lastDeliveryAgeMs < 11 * 60 * 1000, 'âge production ~10 min : ' + prod.lastDeliveryAgeMs)
    // La date avance en base : l'âge recalculé à la réponse suivante tombe à quelques secondes.
    const now = Date.now()
    f.DB.prepare('UPDATE ville_livraisons SET at=? WHERE id=?').bind(now, id).run()
    const city2 = await f.getJson('/city')
    assert.ok(city2.lastDeliveryAgeMs >= 0 && city2.lastDeliveryAgeMs < 5000, 'âge réel recalculé : ' + city2.lastDeliveryAgeMs)
    const prod2 = await f.getJson('/edict/production')
    assert.ok(prod2.lastDeliveryAgeMs >= 0 && prod2.lastDeliveryAgeMs < 5000, 'âge production recalculé : ' + prod2.lastDeliveryAgeMs)
  } finally { f.cleanup() }
})

test('Statique · aucun texte d’âge « il y a N … » en dur, âge calculé au rendu et rafraîchi', () => {
  const files = ['src/archipelago.js', 'src/outputs.js', 'src/city.js', 'src/autonomie.js']
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    assert.ok(!/il y a\s+\d+\s*(s|min|h|j)\b/i.test(text), file + ' ne contient aucun âge écrit en dur')
    assert.ok(!/il y a\s+10\s*h/i.test(text), file + ' ne contient pas « il y a 10 h »')
  }
  const arch = readFileSync('src/archipelago.js', 'utf8')
  assert.match(arch, /ageText\(Date\.now\(\)\s*-/, 'archipelago calcule l’âge depuis Date.now() et la date réelle')
  assert.match(arch, /tickAges\(document\)/, 'archipelago rafraîchit les âges à chaque tick')
  assert.match(arch, /refreshFacts\(\)\},\s*5000\)/, 'les faits de la ville sont relus toutes les 5 s')
  const outs = readFileSync('src/outputs.js', 'utf8')
  assert.match(outs, /age\(Date\.now\(\)\s*-/, 'outputs calcule l’âge depuis Date.now()')
  assert.match(outs, /data-age=/, 'outputs pose la date réelle en data-age')
  assert.match(outs, /const REFRESH_MS = 5000/, 'la production se rafraîchit toutes les 5 s')
  const city = readFileSync('src/city.js', 'utf8')
  assert.match(city, /setInterval\(\(\)=>refreshProduction\(true\),5000\)/, 'la ville relit la production toutes les 5 s')
  assert.match(city, /cache:'no-store'/, 'la lecture de production n’est jamais mise en cache')
  const workerCity = readFileSync('worker/ville.js', 'utf8')
  assert.match(workerCity, /lastDeliveryAgeMs/, 'l’API ville expose l’âge réel calculé')
  const workerProd = readFileSync('worker/atlas-deliver.js', 'utf8')
  assert.match(workerProd, /lastDeliveryAgeMs/, 'l’API production expose l’âge réel calculé')
  assert.match(workerProd, /writtenAt:/, 'la date de la livraison vient du fichier et de la base')
  assert.match(workerCity, /ville_livraisons/, 'la date vient de la base')
  // Boucle de cycle unique, courte, journalisée, partagée par le serveur local et le VPS.
  const loop = readFileSync('scripts/cycle-loop.mjs', 'utf8')
  assert.match(loop, /EDICT_CYCLE_MS/, 'intervalle réglable')
  assert.match(loop, /Math\.max\(15000/, 'intervalle court, 15 s par défaut')
  assert.match(loop, /\[cycle \$\{at\}\]/, 'chaque tour est journalisé avec l’heure réelle')
  for (const file of ['scripts/serve.mjs', 'scripts/vps.mjs']) {
    const text = readFileSync(file, 'utf8')
    assert.match(text, /startEdictCycleLoop/, file + ' utilise la boucle unique')
    assert.ok(!/async function edictCycle\(/.test(text), file + ' ne duplique pas la boucle')
  }
})

test('Travail · chaque tâche d’agent produit une livraison neuve par bureau réel, avec liens réciproques', async () => {
  const f = fixture()
  try {
    const org = await f.getJson('/organisation')
    const before = Date.now()
    const c = await f.cycle()
    assert.equal(c.nothing, false)
    assert.ok(Array.isArray(c.travaux) && c.travaux.length >= 5, 'livraisons neuves du cycle : ' + c.travaux?.length)
    const bureauxLivres = [...new Set(c.travaux.map(t => t.bureau))]
    for (const bureauId of bureauxLivres) {
      const t = c.travaux.find(x => x.bureau === bureauId)
      const row = f.DB.prepare('SELECT * FROM ville_livraisons WHERE id=?').bind(t.id).first()
      assert.ok(row, 'livraison persistée en base : ' + t.id)
      assert.ok(row.agent && row.zone && row.unite && row.tache != null && row.source && row.tache_agent != null, 'agent, bureau, zone, mesure, source et tâche d’agent enregistrés')
      assert.ok(Number.isFinite(Number(row.valeur)), 'valeur mesurée réelle')
      assert.ok(Number(row.at) >= before, 'livraison datée du cycle en cours')
      assert.ok(row.contenu && JSON.parse(row.contenu).agent && JSON.parse(row.contenu).bureau === bureauId, 'contenu enregistré avec agent et bureau')
      assert.ok(existsSync(join(f.dir, t.id + '.json')), 'fichier de livraison écrit : ' + t.id)
      // Livraison → agent, bureau, zone, tâche, mesure.
      const d = await f.getJson('/edict/production?kind=delivery&id=' + encodeURIComponent(t.id))
      const x = d.delivery
      assert.equal(x.agent.id, t.agent.id)
      assert.equal(x.bureau.id, bureauId)
      assert.equal(x.zone.key, t.zone.key)
      assert.equal(x.task.id, c.tache)
      assert.equal(x.task.agentTask, row.tache_agent, 'fiche reliée à la tâche d’agent')
      assert.ok(x.contenu && typeof x.contenu === 'object', 'contenu lisible dans la fiche')
      assert.ok(Number.isFinite(x.value) && x.unit === t.unit, 'mesure source liée')
      // Liens réciproques : agent, bureau, zone exposent tous cette même livraison.
      const agent = await f.getJson('/edict/production?kind=agent&id=' + encodeURIComponent(t.agent.id))
      assert.ok(agent.deliveries.some(y => y.id === t.id), 'l’agent retrouve sa livraison')
      const bureau = await f.getJson('/edict/production?kind=bureau&id=' + encodeURIComponent(bureauId))
      assert.ok(bureau.deliveries.some(y => y.id === t.id), 'le bureau retrouve sa livraison')
      const zone = await f.getJson('/edict/production?kind=zone&id=' + encodeURIComponent(t.zone.key))
      assert.ok(zone.deliveries.some(y => y.id === t.id), 'la zone retrouve la livraison')
      const za = zone.agents.find(a => a.id === t.agent.id)
      assert.ok(za && za.count >= 1 && za.bureau?.id === bureauId, 'la zone liste l’agent et son bureau')
      const zb = zone.bureaux.find(v => v.id === bureauId)
      assert.ok(zb && zb.agents.includes(t.agent.id), 'la zone liste le bureau et ses agents')
      const zm = zone.measures.find(m => m.id === t.id)
      assert.ok(zm && zm.agent.id === t.agent.id && zm.bureau.id === bureauId && zm.unit === t.unit && zm.value === x.value, 'la zone liste la mesure, son agent et son bureau')
    }
    // Seuls les ministères qui mesurent livrent des faits ; jamais de compteurs internes.
    for (const t of c.travaux) {
      assert.ok(['hubu', 'bingbu', 'libu'].includes(t.agent.id), 'agent réel de mesure : ' + t.agent.id)
      assert.ok(!/exécutions|agents|robots|tâches|zones au catalogue/i.test(t.unit), 'unité de fait réel : ' + t.unit)
    }
    // Chaque tâche d'agent terminée porte au moins une livraison neuve rattachée.
    const tachesAgents = f.DB.prepare('SELECT * FROM ville_taches_agents WHERE ordre=?').bind(c.tache).all().results
    assert.ok(tachesAgents.length >= 3, 'tâches d’agent du cycle : ' + tachesAgents.length)
    for (const t of tachesAgents) {
      assert.ok(t.etat === 'terminee' || t.etat === 'distribuee' || t.etat === 'en_cours' || t.etat === 'planifiee')
      if (t.etat !== 'terminee') continue
      const ids = JSON.parse(t.livraison || '[]')
      assert.ok(ids.length >= 1, 'tâche terminée avec livraisons neuves : ' + t.id)
      for (const id of ids) {
        const row = f.DB.prepare('SELECT * FROM ville_livraisons WHERE id=? AND tache_agent=?').bind(id, t.id).first()
        assert.ok(row && row.agent === t.agent && row.bureau === t.bureau, 'livraison rattachée à la tâche, l’agent et le bureau')
      }
    }
    // Les agents retirés ne travaillent plus ni ne livrent.
    const chars = (await f.getJson('/personnages')).personnages
    const retires = chars.filter(ch => ch.retire)
    assert.equal(retires.length, 24)
    for (const ch of retires) assert.ok(!c.travaux.some(t => t.agent.id === ch.id), 'agent retiré sans livraison : ' + ch.id)
    const workers = new Set(c.travaux.map(t => t.agent.id))
    for (const ch of chars.filter(ch => workers.has(ch.id))) assert.ok(Number(ch.lastAt) >= before && ch.lastAction, 'activité datée pour ' + ch.id)
    assert.ok(bureauxLivres.includes('analyses') && bureauxLivres.includes('bases') && bureauxLivres.includes('source'), 'les ministères mesurent : ' + bureauxLivres.join(', '))
    assert.equal(org.bureaux.length, 5)
  } finally { f.cleanup() }
})

test('Journal · les décisions autonomes couvrent tous les rôles et bureaux avec acteur, cible, motif et donnée déclencheuse', async () => {
  const f = fixture()
  try {
    const org = await f.getJson('/organisation')
    let c = null
    const travauxCycles = []
    const tachesCycles = new Set()
    for (let i = 0; i < 4; i++) {
      c = await f.cycle()
      if (c?.tache != null) tachesCycles.add(c.tache)
      if (Array.isArray(c.travaux)) travauxCycles.push(...c.travaux)
    }
    const vue = await f.getJson('/edict/autonomie')
    const actions = new Set(vue.decisions.map(d => d.action))
    for (const a of ['choisir_zone', 'deleguer', 'mesurer', 'noter', 'auditer']) {
      assert.ok(actions.has(a), 'décision autonome attendue : ' + a)
    }
    for (const expected of ['recruter', 'commander_robot', 'creer_sous_agent', 'affecter', 'muter', 'escalader_jules']) {
      assert.ok(vue.actions[expected], 'action RH autonome restaurée et exposée : ' + expected)
    }
    // Le besoin mesuré (mesures ATLAS manquantes) déclenche de vrais recrutements, sans attente humaine.
    assert.ok(vue.counts.recrutements >= 1, 'recrutement autonome sur besoin mesuré')
    assert.equal(vue.counts.escalades, 0)
    const recrutementsMesures = vue.decisions.filter(d => ['recruter', 'creer_sous_agent'].includes(d.action) && d.statut === 'appliquee')
    assert.ok(recrutementsMesures.length >= 1)
    for (const r of recrutementsMesures) {
      assert.ok(r.declencheur.zone && r.declencheur.role && r.declencheur.nombreMesuresManquantes > 0, 'recrutement motivé par une zone, un rôle et des mesures manquantes réelles')
    }
    const measure = vue.decisions.filter(d => d.action === 'mesurer' && d.ref_livraison)
    const travauxCible = travauxCycles
    for (const b of ['analyses', 'bases', 'source']) {
      const d = measure.find(x => x.bureau === b && travauxCible.some(t => t.id === x.ref_livraison))
      assert.ok(d, 'le journal montre le travail réel du bureau ' + b)
      assert.ok(d.acteur && d.acteur_nom && d.cible && d.motif && d.declencheur, 'décision complète du bureau ' + b)
      assert.equal(d.ref_zone, d.declencheur.zone)
      assert.ok(Number.isFinite(d.declencheur.valeur), 'donnée déclencheuse mesurée pour ' + b)
      assert.ok(Number.isFinite(d.declencheur.mesuresManquantes) || d.declencheur.mesuresManquantes === null, 'mesures manquantes réelles')
    }
    const acteurs = new Set(vue.decisions.map(d => d.acteur))
    for (const a of ['taizi', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'bingbu', 'libu', 'libu_hr', 'xingbu']) assert.ok(acteurs.has(a), 'acteur réel dans le journal : ' + a)
    assert.ok(acteurs.size >= org.bureaux.length, 'plusieurs acteurs réels dans le journal : ' + acteurs.size)
    const bureauxJournal = new Set(vue.decisions.map(d => d.bureau).filter(Boolean))
    for (const b of org.bureaux) assert.ok(bureauxJournal.has(b.id), 'bureau engagé dans le journal : ' + b.id)
    const del = vue.decisions.find(d => d.action === 'deleguer' && tachesCycles.has(d.ref_tache))
    assert.ok(del && del.acteur === 'taizi', 'délégation Taizi tracée pour une tâche réelle des cycles')
    assert.ok(del.cible && Array.isArray(del.declencheur.bureaux) && del.declencheur.bureaux.length > 0, 'délégation avec cible et bureaux réels')
    const z = vue.decisions.find(d => d.action === 'choisir_zone' && d.declencheur.zone)
    assert.ok(z && z.acteur === 'zhongshu' && Number.isFinite(z.declencheur.mesuresManquantes), 'choix de zone par zhongshu motivé par la donnée réelle')
    const audit = vue.decisions.find(d => d.action === 'auditer' && d.acteur === 'xingbu' && d.bureau === 'nuit' && tachesCycles.has(d.ref_tache))
    assert.ok(audit && audit.declencheur.provenance === true, 'journal de nuit tenu par xingbu')
    for (const d of vue.decisions) {
      assert.ok(Number.isFinite(d.at) && d.acteur && d.acteur_nom, 'décision datée et attribuée : ' + d.action)
      assert.ok(d.cible != null && d.motif && d.declencheur && typeof d.declencheur === 'object', 'cible, motif et déclencheur présents : ' + d.action)
    }
  } finally { f.cleanup() }
})

test('Reprise · un cycle resté en cours est clos au redémarrage et le travail repart seul', async () => {
  const f = fixture()
  try {
    await f.cycle()
    const old = Date.now() - 120000
    f.DB.prepare("INSERT INTO ville_autonomie_cycles(at,declencheur,acteur,statut) VALUES(?,?,?,?)").bind(old, 'cycle interrompu par redémarrage', 'taizi', 'en_cours').run()
    const staleId = f.DB.prepare('SELECT id FROM ville_autonomie_cycles ORDER BY id DESC LIMIT 1').first().id
    const plan = JSON.stringify([{ role: 'hubu', titre: 'Lire les mesures', consigne: 'Lire les mesures réelles de la zone.' }])
    f.DB.prepare("INSERT INTO ville_edict_taches(titre,ordre,etat,plan,auteur,cree,maj) VALUES(?,?,?,?,?,?,?)")
      .bind('Tâche ouverte avant redémarrage', 'Mesurer une zone', 'en_cours', plan, 'test', old, old).run()
    const taskId = f.DB.prepare('SELECT id FROM ville_edict_taches ORDER BY id DESC LIMIT 1').first().id
    // Redémarrage simulé : aucune mémoire de cycle en cours, tout est relu en base.
    globalThis.__villeEdictEnCours = new Set()
    const before = Date.now()
    const c = await f.cycle()
    const stale = f.DB.prepare('SELECT * FROM ville_autonomie_cycles WHERE id=?').bind(staleId).first()
    assert.equal(stale.statut, 'interrompu', 'cycle orphelin clos au redémarrage')
    assert.ok(Number(stale.fin) >= before, 'fin réelle du cycle clos')
    assert.match(stale.resume, /redémarrage/i)
    assert.ok(c.resumed.includes(taskId), 'tâche ouverte reprise par le cycle')
    assert.ok(Array.isArray(c.travaux) && c.travaux.length >= 5, 'le travail des bureaux reprend après redémarrage')
    const latest = f.DB.prepare('SELECT * FROM ville_autonomie_cycles ORDER BY id DESC LIMIT 1').first()
    assert.notEqual(latest.id, staleId)
    assert.equal(latest.statut, 'termine')
    assert.ok(Number(latest.fin) >= before && Number.isFinite(Number(latest.duree_ms)), 'nouveau cycle daté et terminé')
    const vue = await f.getJson('/edict/autonomie')
    assert.ok(vue.cycles.some(x => x.id === staleId && x.statut === 'interrompu'), 'cycle interrompu visible dans la vue')
    assert.ok(vue.decisions.some(d => d.action === 'relancer' && d.ref_tache === taskId), 'relance réelle tracée')
  } finally { f.cleanup() }
})
