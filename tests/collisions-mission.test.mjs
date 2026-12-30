import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const ORDRE = 'organise une fête de quartier demain'
const PLAN = {
  taches: [
    { role: 'hubu', titre: 'Recenser les besoins du quartier', consigne: 'Recenser les besoins réels des habitants.', livrable: 'Note des besoins' },
    { role: 'libu', titre: 'Rédiger le programme de la fête', consigne: 'Rédiger le programme réel de la fête.', livrable: 'Programme de la fête' },
  ],
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-collisions-'))
  const previousAtlas = process.env.IDLE_ATLAS_DIR
  const previousRetry = process.env.EDICT_ATTENTE_RETRY_MS
  process.env.IDLE_ATLAS_DIR = dir
  process.env.EDICT_ATTENTE_RETRY_MS = '25'
  const DB = openDB()
  const model = async input => {
    const id = input.personnage?.id
    if (id === 'taizi' || id === 'main') return { text: 'Taizi enregistre la mission.', model: 'mock-collisions' }
    if (id === 'zhongshu') return { text: JSON.stringify(PLAN), model: 'mock-collisions' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan réel et concret.' }), model: 'mock-collisions' }
    if (id === 'shangshu') return { text: 'Rapport final compilé : les 2 sous-tâches sont livrées.', model: 'mock-collisions' }
    return { text: `# Livrable ${id}\n\nContenu réel produit par ${input.personnage?.name || id}.`, model: 'mock-collisions' }
  }
  const env = { DB, VILLE_MODEL: model }
  const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
  } : {}), env)
  const getJson = async path => {
    const r = await request(path)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const cleanup = () => {
    if (previousAtlas == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previousAtlas
    if (previousRetry == null) delete process.env.EDICT_ATTENTE_RETRY_MS
    else process.env.EDICT_ATTENTE_RETRY_MS = previousRetry
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, request, getJson, cleanup }
}

async function waitTask(getJson, id, attempts = 400) {
  for (let i = 0; i < attempts; i++) {
    const data = await getJson('/edict/taches?id=' + id)
    const t = data.taches.find(x => x.id === id)
    if (t && ['terminee', 'bloquee', 'rejetee'].includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 25))
  }
  throw Error('tâche non terminée : ' + id)
}

test('Mission · un agent occupé fait attendre la mission puis elle reprend sans blocage ni escalade', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const bureauHubu = f.DB.prepare("SELECT bureau FROM ville_equipe WHERE agent='hubu'").first().bureau
    const zone = JSON.stringify({ key: 'ZZ:mission:occupant', type: 'mission', scope: 'mission', code: 'occupant', label: 'Tâche occupante', title: 'Tâche occupante' })
    const occupant = f.DB.prepare("INSERT INTO ville_taches_agents(titre,objectif,bureau,agent,zone,source,mesure,mesures,livrable,outil,etat,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,'en_cours',?,?)")
      .bind('Tâche occupante', 'Occuper hubu pour le test réel', bureauHubu, 'hubu', zone, 'occupant-source', 'occupant-mesure', JSON.stringify(['occupant-mesure']), 'Occupation', 'edict', now, now).run()
    const occupantId = Number(occupant.meta.last_row_id)

    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const ordreId = r.tache
    let attente = false
    for (let i = 0; i < 400; i++) {
      const trace = f.DB.prepare("SELECT detail FROM ville_edict_trace WHERE tache=? AND action='attente' ORDER BY id LIMIT 1").bind(ordreId).first()
      if (trace) { attente = true; break }
      await new Promise(res => setTimeout(res, 25))
    }
    assert.ok(attente, 'la collision d’agent est tracée comme attente, sans échec')
    const avant = f.DB.prepare('SELECT etat FROM ville_edict_taches WHERE id=?').bind(ordreId).first()
    assert.equal(avant.etat, 'en_cours', 'la mission reste ouverte en attente de son tour, pas bloquée')

    f.DB.prepare("UPDATE ville_taches_agents SET etat='terminee',fin=?,maj=? WHERE id=?").bind(Date.now(), Date.now(), occupantId).run()
    const t = await waitTask(f.getJson, ordreId, 600)
    assert.equal(t.etat, 'terminee', 'la mission reprend et se termine dès que l’agent est libre')
    assert.ok(t.resultats.every(x => x.ok === true && (x.livraisons || []).length === 1), 'les deux sous-tâches livrent réellement')
    assert.ok(!t.trace.some(x => x.action === 'blocage'), 'aucune trace de blocage de mission')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_autonomie_decisions WHERE action='escalader_jules'").first().n, 0, 'aucune escalade humaine')
  } finally { f.cleanup() }
})

test('Mission · une livraison déjà consommée par une autre tâche n’empêche plus la clôture réelle', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    const nextOrdre = Number(f.DB.prepare('SELECT COALESCE(MAX(id),0)+1 n FROM ville_edict_taches').first().n)
    const baseId = `mission-${nextOrdre}-2-libu`
    const bureau = f.DB.prepare("SELECT bureau FROM ville_equipe WHERE agent='libu'").first().bureau
    const oldTask = f.DB.prepare("INSERT INTO ville_taches_agents(titre,objectif,bureau,agent,zone,source,mesure,mesures,livrable,outil,etat,livraison,cree,maj,fin) VALUES(?,?,?,?,?,?,?,?,?,?,'terminee',?,?,?,?)")
      .bind('Ancienne tâche', 'A déjà consommé cette livraison', bureau, 'libu', '{}', 'ancienne-source', 'livrable (OUTBOX)', JSON.stringify(['livrable (OUTBOX)']), 'Ancien livrable', 'edict', JSON.stringify([baseId]), now - 5000, now - 5000, now - 5000).run()
    assert.ok(Number(oldTask.meta?.last_row_id) > 0)
    f.DB.prepare("INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(baseId, 'mission', '{}', 1, 'livrable (OUTBOX)', new Date(now - 5000).toISOString(), '{}', bureau, 'libu', null, 999, 'ancien/fichier.md', now - 5000).run()

    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee', 'la mission se termine malgré la livraison déjà consommée')
    assert.ok(t.resultats.every(x => x.ok === true), 'les sous-tâches livrent réellement')
    const libuRes = t.resultats.find(x => x.role === 'libu')
    const taskRow = f.DB.prepare("SELECT * FROM ville_taches_agents WHERE ordre=? AND agent='libu'").bind(r.tache).first()
    assert.equal(taskRow.etat, 'terminee')
    const liv = f.DB.prepare('SELECT * FROM ville_livraisons WHERE tache_agent=?').bind(taskRow.id).first()
    assert.ok(liv, 'nouvelle livraison rattachée à la tâche libu')
    assert.notEqual(liv.id, baseId, 'la livraison de l’autre tâche n’est jamais réécrite')
    assert.ok(liv.id.startsWith(baseId + '-'), 'identifiant unique par tentative : ' + liv.id)
    const ancienne = f.DB.prepare('SELECT * FROM ville_livraisons WHERE id=?').bind(baseId).first()
    assert.ok(ancienne && Number(ancienne.tache_agent) === 999, 'ancienne livraison intacte')
    assert.ok(t.trace.every(x => x.action !== 'blocage'), 'aucun blocage de mission')
  } finally { f.cleanup() }
})
