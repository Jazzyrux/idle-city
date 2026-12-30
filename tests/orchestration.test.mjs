import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const H = globalThis.__villeOrchTestHooks

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-orch-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB, VILLE_MODEL: async input => {
    const id = input.personnage?.id
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel, mesures et sources vérifiables.' }), model: 'mock-orch' }
    if (id === 'zhongshu') return { text: JSON.stringify({ taches: [{ role: 'hubu', titre: 'Mesurer la zone', consigne: 'Lire les sources réelles de la zone.' }] }), model: 'mock-orch' }
    if (id === 'shangshu') return { text: 'Rapport du cycle compilé à partir des livraisons réelles.', model: 'mock-orch' }
    return { text: 'ok', model: 'mock-orch' }
  } }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body !== undefined
    ? { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : {}), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const postJson = async (path, body = {}) => {
    const r = await request(path, body)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const cleanup = () => {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, getJson, postJson, cleanup }
}

function zone01() {
  const entry = H.villeAtlasZoneCatalog().find(e => e.key === 'IT:region:01')
  assert.ok(entry, 'zone réelle Piemonte au catalogue')
  return entry
}

const IT_HEALTH = { name: 'Idle City', dataset: 'Ministero della Salute · ISTAT', file: 'public/data/it-health.json', licence: 'IODL 2.0', releve: '2026-12-16' }

test('Orchestration · aucune livraison compteur interne n’est produite ni comptée comme neuve', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    for (const unit of ['exécutions', 'exécutions · Gardienne des observations', 'agents', 'robots', 'tâches', 'zones au catalogue', 'mesures de la zone', 'décisions autonomes', 'exécutions autonomes']) {
      assert.equal(H.villeAtlasEstCompteurInterne({ unit }).compteur, true, 'compteur interne détecté : ' + unit)
    }
    assert.equal(H.villeAtlasEstCompteurInterne({ id: 'idle-nuit-executions-x-it-01-20261228', unit: 'inconnu' }).compteur, true, 'identifiant compteur détecté')
    for (const unit of ['pharmacies', 'communes avec pharmacie', 'habitants par pharmacie', 'équipements']) {
      assert.equal(H.villeAtlasEstCompteurInterne({ unit }).compteur, false, 'fait réel accepté : ' + unit)
    }
    const zone = zone01().zone
    const measuredAt = '2026-12-16T15:06:34.863Z'
    const base = { theme: 'sante', zone, value: 42, measuredAt, source: IT_HEALTH, agentId: 'hubu', slim: true }
    for (const unit of ['exécutions · hubu', 'agents', 'robots actifs', 'zones au catalogue']) {
      await assert.rejects(() => H.villeAtlasWriteDelivery(f.DB, { ...base, unit }), /compteur interne/, 'écriture refusée pour ' + unit)
    }
    await assert.rejects(() => H.villeAtlasWriteDelivery(f.DB, { ...base, unit: 'pharmacies', source: { name: 'Idle City' } }), /provenance/, 'provenance obligatoire')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons').first().n, 0, 'aucune ligne écrite par les refus')
    // Ancien compteur historique laissé en base : il reste visible à part, jamais compté comme livraison neuve.
    const now = Date.now()
    const legacyId = 'idle-nuit-executions-hubu-fr-11-20261228'
    f.DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(legacyId, 'sante', JSON.stringify(zone), 4473, 'exécutions · Gardienne des observations', new Date(now).toISOString(), JSON.stringify(IT_HEALTH), 'analyses', 'hubu', null, '', now).run()
    const views = {
      city: await f.getJson('/city'),
      production: await f.getJson('/edict/production'),
      autonomie: await f.getJson('/edict/autonomie'),
    }
    for (const [name, v] of Object.entries(views)) {
      assert.ok(v.compteursInternes && v.compteursInternes.total >= 1, name + ' expose les compteurs internes à part')
      assert.ok(Array.isArray(v.livraisonsNeufs24h), name + ' expose les livraisons neuves')
      assert.ok(v.livraisonsNeufs24h.every(l => l.id !== legacyId), name + ' exclut le compteur des livraisons neuves')
      assert.ok(v.livraisonsNeufs24h.every(l => !/exécutions/i.test(l.unit)), name + ' aucune unité exécution dans les neuves')
    }
    assert.ok(views.production.recent.every(l => l.id !== legacyId), 'compteur exclu des livraisons récentes')
    assert.ok(views.production.tasks.every(t => t.id !== legacyId), 'compteur jamais compté comme livraison')
  } finally { f.cleanup() }
})

test('Orchestration · un agent n’a qu’une tâche active et deux agents ne tiennent jamais le même couple zone/source/mesure', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    const source = 'public/data/it-health.json'
    const t1 = await H.villeTacheAgentCreer(f.DB, { titre: 'Piemonte · pharmacies', agent: 'hubu', zoneKey: 'IT:region:01', sourceKeys: [source], mesures: ['pharmacies'] })
    assert.equal(t1.ok, true, t1.raison)
    assert.equal(t1.tache.agent, 'hubu')
    assert.equal(t1.tache.bureau, 'analyses')
    assert.equal(t1.tache.etat, 'planifiee')
    assert.equal(t1.tache.zone.key, 'IT:region:01')
    // Même agent, autre zone : refusé, une seule tâche active à la fois.
    const sameAgent = await H.villeTacheAgentCreer(f.DB, { titre: 'Aoste · pharmacies', agent: 'hubu', zoneKey: 'IT:region:02', sourceKeys: [source], mesures: ['pharmacies'] })
    assert.equal(sameAgent.ok, false)
    assert.match(sameAgent.raison, /déjà occupé|une seule tâche active/)
    assert.equal(sameAgent.tacheActive, t1.tache.id)
    // Autre agent, même couple zone/source/mesure : refusé.
    const sameCouple = await H.villeTacheAgentCreer(f.DB, { titre: 'Piemonte · pharmacies bis', agent: 'bingbu', zoneKey: 'IT:region:01', sourceKeys: [source], mesures: ['pharmacies'] })
    assert.equal(sameCouple.ok, false)
    assert.match(sameCouple.raison, /couple \(zone, source, mesure\) déjà tenu/)
    assert.equal(sameCouple.tacheActive, t1.tache.id)
    // Autre agent, autre mesure sur la même zone : autorisé (couple distinct).
    const otherMeasure = await H.villeTacheAgentCreer(f.DB, { titre: 'Piemonte · habitants par pharmacie', agent: 'libu', zoneKey: 'IT:region:01', sourceKeys: [source], mesures: ['habitants par pharmacie'] })
    assert.equal(otherMeasure.ok, true, otherMeasure.raison)
    // Contraintes de base : index uniques partiels, une tâche ne porte qu'un seul agent.
    const cols = f.DB.prepare('PRAGMA table_info(ville_taches_agents)').all().results.map(c => c.name)
    assert.ok(cols.includes('agent'))
    assert.ok(!cols.some(n => /agents|agent2|co_agent|assigne_a/.test(n)), 'une tâche n’a qu’un seul titulaire')
    const row = f.DB.prepare('SELECT zone,source,mesure FROM ville_taches_agents WHERE id=?').bind(t1.tache.id).first()
    assert.throws(() => f.DB.prepare("INSERT INTO ville_taches_agents(titre,bureau,agent,zone,source,mesure,mesures,etat,cree,maj) VALUES(?,?,?,?,?,?,?,'en_cours',?,?)")
      .bind('Doublon agent', 'sources', 'libu', JSON.stringify({country: 'IT', type: 'region', code: '09', label: 'Lombardia'}), source, 'pharmacies', '["pharmacies"]', Date.now(), Date.now()).run(), /UNIQUE|constraint/i, 'index unique agent actif')
    assert.throws(() => f.DB.prepare("INSERT INTO ville_taches_agents(titre,bureau,agent,zone,source,mesure,mesures,etat,cree,maj) VALUES(?,?,?,?,?,?,?,'planifiee',?,?)")
      .bind('Doublon couple', 'bases', 'gongbu', row.zone, row.source, row.mesure, '["pharmacies"]', Date.now(), Date.now()).run(), /UNIQUE|constraint/i, 'index unique couple actif')
    const views = await f.getJson('/edict/production')
    const active = views.travail.enCours.map(t => t.agent)
    assert.equal(new Set(active).size, active.length, 'une seule tâche active par agent')
    assert.equal(views.tachesAgents.filter(t => t.actif).length, 2)
  } finally { f.cleanup() }
})

test('Orchestration · une tâche finie exige une livraison neuve liée à elle, jamais un compteur ni une livraison réutilisée', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    const source = 'public/data/it-health.json'
    const created = await H.villeTacheAgentCreer(f.DB, { titre: 'Piemonte · pharmacies', agent: 'hubu', zoneKey: 'IT:region:01', sourceKeys: [source], mesures: ['pharmacies'] })
    assert.equal(created.ok, true, created.raison)
    const t = created.tache
    // Sans livraison : la tâche ne peut pas être marquée finie.
    const empty = await H.villeTacheAgentTerminer(f.DB, t.id, [])
    assert.equal(empty.ok, false)
    assert.match(empty.raison, /aucune livraison neuve/)
    const nul = await H.villeTacheAgentTerminer(f.DB, t.id, null)
    assert.equal(nul.ok, false)
    assert.equal(f.DB.prepare('SELECT etat FROM ville_taches_agents WHERE id=?').bind(t.id).first().etat, 'planifiee')
    // Exécution réelle : la tâche se termine avec une livraison neuve rattachée à tout le contexte.
    const res = await H.villeTacheAgentExecuter(f.DB, f.env, t.id)
    assert.equal(res.ok, true, res.raison)
    assert.equal(res.tache.etat, 'terminee')
    assert.equal(res.livraisons.length, 1)
    const lid = res.livraisons[0].id
    const row = f.DB.prepare('SELECT * FROM ville_livraisons WHERE id=?').bind(lid).first()
    assert.ok(row, 'livraison persistée')
    assert.equal(row.agent, 'hubu')
    assert.equal(row.bureau, 'analyses')
    assert.equal(Number(row.tache_agent), t.id)
    assert.equal(row.unite, 'pharmacies')
    assert.equal(row.valeur, 1680)
    assert.equal(row.mesure_le, '2026-12-16T15:06:34.863Z')
    assert.equal(JSON.parse(row.zone).country, 'IT')
    assert.equal(JSON.parse(row.zone).region, '01')
    assert.equal(JSON.parse(row.source).file, source)
    assert.ok(Number(row.at) >= Number(t.cree), 'livraison postérieure à la création de la tâche')
    assert.ok(existsSync(join(f.dir, lid + '.json')), 'fichier produit')
    const rec = JSON.parse(readFileSync(join(f.dir, lid + '.json'), 'utf8'))
    assert.equal(rec.task.agentTask, t.id)
    assert.equal(rec.agent.id, 'hubu')
    const stored = f.DB.prepare('SELECT etat,livraison FROM ville_taches_agents WHERE id=?').bind(t.id).first()
    assert.equal(stored.etat, 'terminee')
    assert.deepEqual(JSON.parse(stored.livraison), [lid])
    const fiche = await f.getJson('/edict/production?kind=delivery&id=' + encodeURIComponent(lid))
    assert.equal(fiche.delivery.agent.id, 'hubu')
    assert.equal(fiche.delivery.bureau.id, 'analyses')
    assert.equal(fiche.delivery.zone.key, 'IT:region:01')
    assert.equal(fiche.delivery.source.file, source)
    assert.equal(fiche.delivery.task.agentTask, t.id)
    const prod = await f.getJson('/edict/production')
    assert.ok(prod.livraisonsNeufs24h.some(l => l.id === lid), 'livraison neuve visible dans les 24 h')
    // Livraison déjà utilisée : impossible de la rattacher à une autre tâche.
    const t2 = await H.villeTacheAgentCreer(f.DB, { titre: 'Aoste · pharmacies', agent: 'hubu', zoneKey: 'IT:region:02', sourceKeys: [source], mesures: ['pharmacies'] })
    assert.equal(t2.ok, true, t2.raison)
    const reuse = await H.villeTacheAgentTerminer(f.DB, t2.tache.id, [lid])
    assert.equal(reuse.ok, false)
    assert.match(reuse.raison, /déjà utilisée/)
    // Livraison compteur : refusée même si elle prétend être rattachée à la tâche.
    const now = Date.now()
    const counterId = 'idle-nuit-executions-hubu-fr-11-20261228'
    const z2 = zone01().zone
    f.DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(counterId, 'sante', JSON.stringify({ ...z2, code: '02', region: '02', label: 'Aosta' }), 3834, 'exécutions · hubu', new Date(now).toISOString(), JSON.stringify(IT_HEALTH), 'analyses', 'hubu', null, t2.tache.id, '', now).run()
    const counter = await H.villeTacheAgentTerminer(f.DB, t2.tache.id, [counterId])
    assert.equal(counter.ok, false)
    assert.match(counter.raison, /compteur interne/)
    assert.equal(f.DB.prepare('SELECT etat FROM ville_taches_agents WHERE id=?').bind(t2.tache.id).first().etat, 'planifiee', 'tâche non close par une livraison compteur')
  } finally { f.cleanup() }
})

test('Orchestration · anti-doublon : même zone, même source, même mesure, même jour ne crée pas une nouvelle livraison', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    const zone = zone01().zone
    const measuredAt = '2026-12-16T15:06:34.863Z'
    const write = over => H.villeAtlasWriteDelivery(f.DB, { theme: 'sante', zone, value: 1680, unit: 'pharmacies', measuredAt, source: IT_HEALTH, agentId: 'hubu', slim: true, ...over })
    const r1 = await write()
    assert.equal(r1.neuve, true)
    assert.equal(r1.doublon, false)
    const firstFile = readFileSync(join(f.dir, r1.id + '.json'), 'utf8')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons WHERE id=?').bind(r1.id).first().n, 1)
    // Deuxième écriture identique le même jour : doublon, rien de réécrit.
    const r2 = await write({ value: 9999 })
    assert.equal(r2.neuve, false)
    assert.equal(r2.doublon, true)
    assert.equal(r2.id, r1.id)
    assert.equal(r2.record.value, 1680)
    assert.equal(f.DB.prepare('SELECT valeur FROM ville_livraisons WHERE id=?').bind(r1.id).first().valeur, 1680)
    assert.equal(readFileSync(join(f.dir, r1.id + '.json'), 'utf8'), firstFile, 'fichier existant intact')
    // Même identifiant avec une autre source : pas de nouvelle livraison ni d’écrasement de source.
    const r3 = await write({ source: { name: 'Autre source', file: 'public/data/autre.json' } })
    assert.equal(r3.neuve, false)
    assert.equal(r3.doublon, true)
    assert.equal(r3.record.source.file, IT_HEALTH.file, 'source d’origine conservée')
    // Même zone, même source, même mesure, jour suivant : nouvelle livraison.
    const nextDay = await write({ measuredAt: '2026-12-17T08:00:00.000Z' })
    assert.equal(nextDay.neuve, true)
    assert.notEqual(nextDay.id, r1.id)
    assert.match(nextDay.id, /20261217$/)
    // Même zone, même source, même jour, autre mesure : nouvelle livraison.
    const otherUnit = await write({ unit: 'parapharmacies', value: 379 })
    assert.equal(otherUnit.neuve, true)
    assert.notEqual(otherUnit.id, r1.id)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_livraisons WHERE unite='pharmacies'").first().n, 2)
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_livraisons WHERE unite='parapharmacies'").first().n, 1)
    // Provenance absente : refus avant écriture.
    await assert.rejects(() => write({ measuredAt: '2026-12-18T08:00:00.000Z', source: { name: 'Sans fichier' } }), /provenance/)
    // Compteur historique séparé : les livraisons neuves 24 h ne le comptent pas et restent distinctes.
    const now = Date.now()
    const legacyId = 'idle-nuit-executions-hubu-fr-11-20261228'
    f.DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(legacyId, 'sante', JSON.stringify(zone), 4473, 'exécutions · Gardienne des observations', new Date(now).toISOString(), JSON.stringify(IT_HEALTH), 'analyses', 'hubu', null, '', now).run()
    const prod = await f.getJson('/edict/production')
    assert.ok(prod.livraisonsNeufs24h.some(l => l.id === r1.id), 'livraison réelle neuve listée')
    assert.ok(prod.livraisonsNeufs24h.every(l => l.id !== legacyId), 'compteur exclu des neuves')
    assert.equal(prod.livraisonsNeufs24h.filter(l => l.id === r1.id).length, 1, 'pas de doublon dans les neuves')
    assert.ok(prod.compteursInternes.total >= 1)
    assert.ok(prod.compteursInternes.unites.some(u => /exécutions/.test(u)))
    assert.ok(prod.total >= 3)
    assert.ok(prod.recent.every(l => l.id !== legacyId))
  } finally { f.cleanup() }
})

test('Orchestration · city, production et autonomie exposent équipe, tâches, travail, hiérarchie et livraisons neuves sans casser les clés existantes', async () => {
  const f = fixture()
  try {
    const c = await f.postJson('/edict/cycle')
    assert.equal(c.ok, true, c.error)
    assert.equal(c.nothing, false)
    assert.ok(c.livraisons.length >= 5)
    const views = {
      city: await f.getJson('/city'),
      production: await f.getJson('/edict/production'),
      autonomie: await f.getJson('/edict/autonomie'),
    }
    const existing = {
      city: ['ok', 'at', 'deliveries', 'lastDeliveredAt', 'lastDeliveryAgeMs', 'counts', 'themes', 'recent', 'cycle'],
      production: ['ok', 'at', 'pipeline', 'discovery', 'outbox', 'total', 'counts', 'linked', 'themes', 'working', 'lastCycle', 'rate', 'hierarchie', 'recent', 'agents', 'bureaux', 'zones', 'sources', 'tasks'],
      autonomie: ['ok', 'at', 'actions', 'categories', 'counts', 'decisions', 'cycles', 'affectations', 'hr', 'besoins', 'escalades', 'etat'],
    }
    for (const [name, v] of Object.entries(views)) {
      for (const key of existing[name]) assert.ok(key in v, `${name} garde la clé existante ${key}`)
      for (const key of ['equipe', 'tachesAgents', 'travail', 'hierarchieTravail', 'livraisonsNeufs24h', 'compteursInternes']) {
        assert.ok(key in v, `${name} expose ${key}`)
      }
      const actifs = v.equipe.counts.actifs
      assert.ok(actifs >= 10, name + ' : au moins les 10 actifs de départ, recrutements mesurés compris')
      assert.equal(v.equipe.counts.retires, 24, name + ' : 24 retirés')
      assert.equal(v.equipe.counts.missionsUniques, true, name + ' : une mission unique par actif')
      assert.equal(new Set(v.equipe.actifs.map(e => e.mission)).size, v.equipe.actifs.length)
      assert.equal(v.travail.parAgent.length, actifs, name + ' : un poste par actif')
      const enCours = v.travail.enCours.map(t => t.agent)
      assert.equal(new Set(enCours).size, enCours.length, name + ' : une tâche active par agent')
      for (const p of v.travail.parAgent) {
        assert.ok(p.agent && p.mission && p.bureau)
        if (p.tache) assert.ok(p.tache.id && p.tache.objectif && p.tache.zone, 'qui travaille sur quoi, objectif et zone')
      }
      assert.ok(v.tachesAgents.length >= 3, name + ' : tâches d’agent visibles')
      for (const t of v.tachesAgents) {
        assert.ok(t.id && t.agent && t.bureau && t.objectif && t.zone?.key && Array.isArray(t.mesures) && t.mesures.length && t.livrable, 'tâche complète : ' + t.id)
        if (t.etat === 'terminee') assert.ok(t.livraisons.length >= 1 && t.livraison, 'tâche finie avec livraison neuve : ' + t.id)
      }
      assert.ok(v.livraisonsNeufs24h.length >= 5, name + ' : livraisons neuves des 24 h')
      const agentsActifs = new Set(v.equipe.actifs.map(e => e.agent))
      for (const l of v.livraisonsNeufs24h) {
        assert.equal(l.neuve, true)
        // Un agent neuf recruté sur un besoin mesuré peut livrer lui-même ; il doit alors être actif dans l’équipe.
        assert.ok(['hubu', 'bingbu', 'libu'].includes(l.agent.id) || agentsActifs.has(l.agent.id), 'agent de mesure actif : ' + l.agent.id)
        assert.ok(!/exécutions|agents|robots|tâches|zones au catalogue/i.test(l.unit), 'pas un compteur : ' + l.unit)
        assert.ok(l.provenance && (l.provenance.source || l.provenance.file || l.provenance.url), 'provenance présente')
        assert.ok(l.zone.key && l.zone.label, 'zone réelle')
        assert.ok(l.task && l.task.agentTask != null, 'rattachée à sa tâche d’agent')
      }
      assert.ok(Array.isArray(v.hierarchieTravail) && v.hierarchieTravail.length >= 1, name + ' : hiérarchie ordre → plan → tâches → livraisons')
      // Un ordre de renfort RH peut être plus récent que l’ordre du cycle : on vérifie la chaîne complète du cycle.
      const h = v.hierarchieTravail.find(x => Array.isArray(x.plan) && x.plan.length >= 3 && x.taches.length >= 3 && x.livraisons.length >= 5)
      assert.ok(h, 'hiérarchie complète ordre → plan → tâches → livraisons')
      assert.ok(h.ordre.id && h.ordre.etat === 'terminee')
      assert.ok(Array.isArray(h.plan) && h.plan.length >= 3, 'plan réel')
      assert.ok(h.taches.length >= 3, 'tâches du plan')
      assert.ok(h.livraisons.length >= 5, 'livraisons dans la chaîne')
      const taskIds = new Set(h.taches.map(t => t.id))
      assert.ok(h.livraisons.every(l => l.task && l.task.agentTask != null && taskIds.has(l.task.agentTask)), 'chaque livraison reliée à une tâche du plan')
      assert.equal(h.progression.tachesTotal, h.taches.length)
      assert.ok(h.progression.tachesTerminees >= 3)
      assert.equal(h.progression.livraisonsNeufs, h.livraisons.length)
      assert.ok(v.compteursInternes && typeof v.compteursInternes.total === 'number' && Array.isArray(v.compteursInternes.unites))
      assert.equal(v.compteursInternes.total, 0, name + ' : aucun compteur interne neuf')
    }
    assert.ok(views.production.discovery && views.production.discovery.pendingMeasures > 0)
    assert.ok(views.autonomie.decisions.some(d => d.action === 'mesurer'))
  } finally { f.cleanup() }
})
