import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import { createGatewayRuntime } from '../scripts/inference.mjs'
import worker from '../dist/server/index.js'
import { activiteViewHtml } from '../src/activite.js'
import { renderEcranFiche } from '../src/outputs.js'

const ORDRE = 'organise une fête de quartier demain'
const PLAN = {
  taches: [
    { role: 'hubu', titre: 'Recenser les besoins du quartier', consigne: 'Recenser les besoins réels des habitants pour la fête de quartier.', livrable: 'Note des besoins' },
    { role: 'libu', titre: 'Rédiger le programme de la fête', consigne: 'Rédiger le programme et le déroulé de la fête de quartier.', livrable: 'Programme de la fête' },
    { role: 'bingbu', titre: 'Vérifier la sécurité et les ressources', consigne: 'Vérifier les moyens et la sécurité de la fête de quartier.', livrable: 'Contrôle sécurité' },
  ],
}
const ROLES = ['hubu', 'libu', 'bingbu']
const OUTIL_LOCAL = { hubu: 'observations', libu: 'documents', bingbu: 'istat' }
const rows = (DB, sql, ...args) => DB.prepare(sql).bind(...args).all().results || []

function fixture({ surcharger } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idle-mission-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const sorties = new Map()
  const calls = []
  const model = async input => {
    const id = input.personnage.id
    calls.push({ id, question: input.question, context: input.context || '', maxTokens: input.maxTokens })
    const force = surcharger ? surcharger(input) : undefined
    if (force !== undefined) return force
    if (id === 'taizi' || id === 'main') return { text: 'Taizi enregistre la mission.', model: 'mock-mission' }
    if (id === 'zhongshu') return { text: JSON.stringify(PLAN), model: 'mock-mission' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan concret et complet.' }), model: 'mock-mission' }
    if (id === 'shangshu') return { text: 'Rapport final compilé : les 3 sous-tâches sont livrées.', model: 'mock-mission' }
    const texte = `# Livrable ${id}\n\nDécision issue du modèle ${id} pour la fête de quartier.\n\n- Contenu produit par ${input.personnage.name}.`
    sorties.set(id, texte)
    return { text: texte, model: 'mock-mission' }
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
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, calls, sorties, request, getJson, cleanup }
}

async function waitTask(getJson, id) {
  for (let i = 0; i < 300; i++) {
    const data = await getJson('/edict/taches?id=' + id)
    const t = data.taches.find(x => x.id === id)
    if (t && ['terminee', 'bloquee', 'rejetee'].includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 20))
  }
  throw Error('tâche non terminée : ' + id)
}

test('Mission · « organise une fête de quartier demain » déclenche les ministères, leurs outils, leur modèle et un livrable OUTBOX ouvrable', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    // Budgets : compteurs réels à zéro, jamais des bloqueurs.
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='0' WHERE cle IN ('plafondAgent','budgetParBureau')").run()
    f.DB.prepare("UPDATE ville_edict_regles SET valeur='2' WHERE cle='coutExecution'").run()
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true, 'ordre accepté')
    assert.ok(r.tache > 0)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, ROLES.length)
    assert.ok(t.resultats.every(x => x.ok === true && x.livraisons.length === 1 && x.tacheId > 0))

    // Chaque ministère a réellement pris sa tâche, appelé son modèle, utilisé un outil réel.
    for (const role of ROLES) {
      const calls = f.calls.filter(c => c.id === role)
      assert.equal(calls.length, 1, 'modèle appelé une fois pour ' + role)
      assert.match(calls[0].question, /livrable complet/i)
      assert.match(calls[0].context, new RegExp('Outils réellement appelés : ' + OUTIL_LOCAL[role] + ' \\(ok\\)'))
      const task = rows(f.DB, 'SELECT * FROM ville_taches_agents WHERE ordre=? AND agent=?', r.tache, role)[0]
      assert.ok(task, 'tâche agent réelle pour ' + role)
      assert.equal(task.etat, 'terminee', 'état lu dans la base pour ' + role)
      assert.ok(task.debut && task.fin, 'début et fin réels pour ' + role)
      assert.equal(task.livrable, PLAN.taches.find(p => p.role === role).livrable, 'livrable attendu issu du plan modèle')
      const outil = rows(f.DB, "SELECT * FROM ville_executions WHERE personnage=? AND kind='outil' AND ok=1 AND cout>0 ORDER BY id DESC LIMIT 1", role)[0]
      assert.ok(outil, 'outil réel exécuté et facturé pour ' + role)
      assert.equal(outil.tool, OUTIL_LOCAL[role], 'outil propre au ministère pour ' + role)
      assert.equal(JSON.parse(outil.input).tache_agent, task.id, 'outil rattaché à la tâche agent')
      const exModele = rows(f.DB, "SELECT * FROM ville_executions WHERE personnage=? AND kind='execution' AND ok=1 AND cout>0", role)[0]
      assert.ok(exModele, 'exécution modèle facturée pour ' + role)
      assert.equal(JSON.parse(exModele.input).tache_agent, task.id)
      const exMission = rows(f.DB, "SELECT * FROM ville_executions WHERE personnage=? AND kind='mission' AND tool='edict' AND ok=1 AND cout>0", role)[0]
      assert.ok(exMission, 'écriture du livrable facturée pour ' + role)
      assert.equal(JSON.parse(exMission.input).tache_agent, task.id)
      const liv = rows(f.DB, 'SELECT * FROM ville_livraisons WHERE tache_agent=?', task.id)[0]
      assert.ok(liv, 'livraison liée pour ' + role)
      assert.equal(liv.tache, r.tache)
      assert.equal(liv.agent, role)
      assert.equal(liv.theme, 'mission')
      assert.equal(liv.unite, 'livrable (OUTBOX)')
      assert.equal(liv.fichier.endsWith('.md'), true)
      const zone = JSON.parse(liv.zone)
      assert.equal(zone.type, 'mission')
      assert.equal(zone.key, `ZZ:mission:${r.tache}-${PLAN.taches.findIndex(p => p.role === role) + 1}`)
      const outbox = rows(f.DB, 'SELECT * FROM ville_outbox WHERE livraison_id=?', liv.id)[0]
      assert.ok(outbox, 'fichier OUTBOX déposé pour ' + role)
      assert.equal(outbox.fichier, liv.fichier)
      assert.equal(outbox.tache, r.tache)
      assert.equal(outbox.agent, role)
      // Le fichier est ouvrable depuis l'écran et contient exactement la réponse du modèle.
      const fichierRes = await f.request('/outbox/fichier?id=' + outbox.id)
      assert.equal(fichierRes.status, 200)
      const contenuFichier = await fichierRes.text()
      assert.equal(contenuFichier, f.sorties.get(role).trim() + '\n')
      assert.match(contenuFichier, new RegExp('Décision issue du modèle ' + role))
      const contenu = JSON.parse(liv.contenu)
      assert.equal(contenu.kind, 'livrable-mission')
      assert.equal(contenu.modele, 'mock-mission')
      assert.equal(contenu.cout_modele, 2)
      assert.equal(contenu.cout_livraison, 2)
      assert.equal(contenu.cout_total, 4)
      assert.equal(contenu.execution_modele, exModele.id)
      assert.equal(contenu.execution_livraison, exMission.id)
      assert.equal(contenu.outils.some(o => o.connector === OUTIL_LOCAL[role] && o.ok), true)
    }

    // Budgets compteurs : les dépenses réelles sont enregistrées malgré plafonds à zéro.
    const depenses = rows(f.DB, 'SELECT bureau,SUM(cout) c FROM ville_depenses GROUP BY bureau')
    assert.ok(depenses.length > 0 && depenses.every(d => d.c > 0), 'dépenses réelles par bureau')
    const totalDepense = depenses.reduce((n, d) => n + Number(d.c), 0)
    assert.ok(totalDepense >= 3 * ROLES.length * 2, 'chaque exécution mission est comptée en dépense')
    const budget = await f.getJson('/budget')
    assert.ok(budget.agents.some(a => a.depasse === true) && budget.agents.every(a => a.bloque === false) && budget.counts.agentsBloques === 0, 'budget dépassé mais jamais bloquant')
    assert.ok(budget.executions.some(e => e.kind === 'mission' && e.cout === 2 && e.ok === true), 'coût de chaque exécution visible au journal')
    assert.ok(budget.executions.some(e => e.kind === 'outil' && e.cout === 2 && e.ok === true), 'coût des outils visible au journal')

    // Chaîne mission → tâches → agents → livrables → OUTBOX, exposée par l'API.
    const act = await f.getJson('/edict/activite')
    const ordre = act.travail.find(i => i.ref?.kind === 'ordre' && i.ref.id === r.tache)
    assert.ok(ordre && ordre.etat === 'terminee', 'ordre et son état réel exposés')
    const taches = act.travail.filter(i => i.ref?.kind === 'tache_agent' && i.ref.ordre === r.tache)
    assert.equal(taches.length, ROLES.length)
    for (const it of taches) {
      assert.equal(it.etat, 'terminee')
      assert.equal(it.etat_label, 'Terminé')
      assert.equal(it.cout, 6, 'coût visible de la tâche : outil + modèle + livraison à 2 ₳')
      assert.equal(it.cout_executions, 3)
      assert.ok(ROLES.includes(it.agents[0].id))
      const livraison = it.production.find(p => p.kind === 'livraison')
      const fichier = it.production.find(p => p.kind === 'fichier')
      assert.ok(livraison && livraison.id.startsWith('mission-'), 'livraison liée à la tâche')
      assert.ok(fichier && fichier.outbox_id > 0 && fichier.livraison_id === livraison.id, 'fichier OUTBOX lié à la tâche')
      assert.ok(ordre.production.some(p => p.kind === 'livraison' && p.id === livraison.id))
      assert.ok(ordre.production.some(p => p.kind === 'fichier' && p.outbox_id === fichier.outbox_id))
    }

    // Fiches liées : livraison → mission, agent, OUTBOX, coût ; mission → tâches et livrables.
    const livId = taches[0].production.find(p => p.kind === 'livraison').id
    const detail = await f.getJson('/edict/production?kind=delivery&id=' + livId)
    assert.equal(detail.ok, true)
    assert.ok(detail.delivery.outbox && detail.delivery.outbox.id > 0, 'OUTBOX attaché à la livraison')
    assert.equal(detail.delivery.task.id, r.tache)
    assert.equal(detail.delivery.task.etat, 'terminee')
    assert.ok(ROLES.includes(detail.delivery.agent.id))
    const ficheLiv = renderEcranFiche('delivery', detail, null, 1, false)
    assert.match(ficheLiv, /Livrable produit par le modèle/)
    assert.match(ficheLiv, /Ouvrir le fichier OUTBOX/)
    assert.match(ficheLiv, new RegExp('data-outbox-open="' + detail.delivery.outbox.id + '"'))
    assert.match(ficheLiv, new RegExp('data-ordre-open="' + r.tache + '"'))
    assert.match(ficheLiv, new RegExp('data-fiche="agent:' + detail.delivery.agent.id + '"'))
    assert.match(ficheLiv, /coût/i)

    const edict = await f.getJson('/edict/taches?id=' + r.tache)
    const html = activiteViewHtml(act, { ordre: { id: r.tache }, nature: 'tous', taches: edict })
    assert.match(html, /Tâches des ministères/)
    for (const it of taches) {
      assert.match(html, new RegExp('data-tache-agent="' + it.ref.id + '"'))
      assert.match(html, new RegExp('data-tache-etat="terminee"'))
    }
    assert.match(html, /data-outbox-open="/)
    assert.match(html, /data-fiche="agent:/)
    assert.doesNotMatch(html, /undefined|NaN|\[object Object\]/)
  } finally {
    f.cleanup()
  }
})

test('Mission · un ministère dont le modèle ne produit rien passe bloqué en base avec un fichier OUTBOX daté, sans texte inventé', async () => {
  const f = fixture({ surcharger: input => input.personnage.id === 'hubu' ? { text: '', model: 'mock-mission' } : undefined })
  try {
    await f.getJson('/edict')
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee', 'les deux autres ministères ont livré ; la mission se termine avec une tâche bloquée')
    const resHubu = t.resultats.find(x => x.role === 'hubu')
    assert.equal(resHubu?.ok, false)
    assert.equal(resHubu?.livraisons?.length, 1, 'un fichier OUTBOX de traçabilité est livré même quand le modèle échoue')
    const task = rows(f.DB, 'SELECT * FROM ville_taches_agents WHERE ordre=? AND agent=?', r.tache, 'hubu')[0]
    assert.ok(task, 'tâche agent créée pour hubu')
    assert.equal(task.etat, 'bloquee', 'état bloqué lu dans la base')
    assert.match(task.motif, /réponse vide du modèle/i)
    const outboxRows = rows(f.DB, "SELECT * FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE '%mission-%'", r.tache, 'hubu')
    assert.equal(outboxRows.length, 1, 'un vrai fichier OUTBOX existe pour hubu')
    const outbox = outboxRows[0]
    assert.ok(outbox.livraison_id, 'fichier relié à une livraison')
    const livRows = rows(f.DB, 'SELECT * FROM ville_livraisons WHERE tache_agent=?', task.id)
    assert.equal(livRows.length, 1, 'livraison de traçabilité liée à la tâche bloquée')
    assert.equal(livRows[0].id, outbox.livraison_id)
    assert.equal(livRows[0].fichier, outbox.fichier)
    const contenu = JSON.parse(livRows[0].contenu)
    assert.equal(contenu.kind, 'livrable-mission-blocage')
    assert.equal(contenu.modele, null, 'aucun modèle ne signe ce fichier de blocage')
    const fichierRes = await f.request('/outbox/fichier?id=' + outbox.id)
    assert.equal(fichierRes.status, 200)
    const contenuFichier = await fichierRes.text()
    assert.match(contenuFichier, /## Ce qui manque/)
    assert.match(contenuFichier, /## Ce qui a été vérifié/)
    assert.match(contenuFichier, /Échec daté/)
    assert.match(contenuFichier, /réponse vide du modèle/i)
    assert.match(contenuFichier, /aucun texte du modèle inventé/i)
    assert.doesNotMatch(contenuFichier, /Décision issue du modèle/, 'aucun texte du modèle inventé')
    // L'outil réel et le modèle ont bien été exécutés et facturés, même en échec.
    assert.ok(rows(f.DB, "SELECT 1 FROM ville_executions WHERE personnage='hubu' AND kind='outil' AND tool='observations' AND ok=1 AND cout>0")[0])
    assert.ok(rows(f.DB, "SELECT 1 FROM ville_executions WHERE personnage='hubu' AND kind='execution' AND cout>0")[0])
    // L'écran lit l'état bloqué dans la base et l'affiche.
    const act = await f.getJson('/edict/activite')
    const it = act.travail.find(i => i.ref?.kind === 'tache_agent' && i.ref.id === task.id)
    assert.ok(it)
    assert.equal(it.etat, 'bloquee')
    assert.equal(it.etat_label, 'Bloqué')
    const html = activiteViewHtml(act, { ordre: { id: r.tache }, nature: 'tous', taches: await f.getJson('/edict/taches?id=' + r.tache) })
    assert.match(html, new RegExp('data-tache-agent="' + task.id + '" data-tache-etat="bloquee"'))
    assert.match(html, /Bloqué/)
  } finally {
    f.cleanup()
  }
})

test('Mission · un zhongshu à raisonnement tronqué est relancé avec un budget plus grand et livre ses fichiers OUTBOX', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-mission-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const calls = []
    let tirsZhongshu = 0
    const rt = createGatewayRuntime({
      db: DB,
      env: { DEEPSEEK_API_KEY: 'sk-test-mission-raisonnement' },
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init?.body || '{}')
        const prompt = String(body.messages?.[body.messages.length - 1]?.content || '')
        const role = (/^Tu es ([^,]+),/.exec(prompt) || [])[1] || ''
        calls.push({ role, max_tokens: body.max_tokens, model: body.model })
        if (role === 'Zhongshu') {
          tirsZhongshu++
          if (tirsZhongshu === 1) {
            return Response.json({ model: body.model, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: 'Je pèse les besoins réels du quartier avant de rédiger le plan.' } }] })
          }
          return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(PLAN) } }] })
        }
        if (role === 'Menxia') {
          return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ approuve: true, motif: 'Plan concret et complet.' }) } }] })
        }
        if (role === 'Shangshu') {
          return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Rapport final compilé : les 3 sous-tâches sont livrées.' } }] })
        }
        const texte = `# Livrable ${role}\n\nContenu réel produit par le modèle à raisonnement pour ${role}.`
        return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: texte } }] })
      },
    })
    await rt.refresh('test', 'test')
    const env = { DB, GATEWAY: rt.gateway }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    } : {}), env)
    const getJson = async path => {
      const r = await request(path)
      assert.equal(r.status, 200, path + ' → ' + r.status)
      return r.json()
    }
    const r = await (await request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, ROLES.length)
    assert.ok(t.resultats.every(x => x.ok === true && x.livraisons.length === 1))
    const zh = calls.filter(c => c.role === 'Zhongshu')
    assert.equal(zh.length, 2, 'zhongshu : un seul nouveau tir après raisonnement tronqué')
    assert.ok(zh[0].max_tokens >= 4096, 'budget de plan demandé d’emblée : ' + zh[0].max_tokens)
    assert.ok(zh[1].max_tokens > zh[0].max_tokens && zh[1].max_tokens >= 8000, 'relance avec max_tokens plus grand : ' + zh[1].max_tokens)
    const mx = calls.filter(c => c.role === 'Menxia')
    assert.ok(mx.length >= 1 && mx.every(c => c.max_tokens >= 4096), 'menxia demande aussi le budget de plan')
    for (const role of ROLES) {
      const capital = role.charAt(0).toUpperCase() + role.slice(1)
      assert.equal(calls.filter(c => c.role === capital).length, 1, 'modèle appelé une fois pour ' + role)
      const outbox = rows(DB, "SELECT * FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE '%mission-%'", r.tache, role)
      assert.equal(outbox.length, 1, 'fichier OUTBOX pour ' + role)
      const res = await request('/outbox/fichier?id=' + outbox[0].id)
      assert.equal(res.status, 200)
      assert.match(await res.text(), new RegExp('raisonnement pour ' + capital))
    }
    assert.equal(rows(DB, 'SELECT COUNT(*) n FROM ville_taches_agents WHERE ordre=?', r.tache)[0].n, ROLES.length)
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Mission · une tâche rejetée car plan vide est reprise au même numéro quand le même ordre est relancé', async () => {
  let panne = true
  const f = fixture({ surcharger: input => {
    if (panne && input.personnage.id === 'zhongshu') throw Error('modèle temporairement indisponible pour le plan')
    return undefined
  } })
  try {
    await f.getJson('/edict')
    const r1 = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r1.ok, true)
    const t1 = await waitTask(f.getJson, r1.tache)
    assert.equal(t1.etat, 'rejetee')
    assert.ok(t1.trace.some(x => x.role === 'zhongshu' && x.action === 'echec' && /plan non produit/.test(x.detail || '')), 'échec daté conservé')
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_outbox WHERE tache=?', r1.tache)[0].n, 0)
    const nbTaches = rows(f.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n
    panne = false
    const r2 = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r2.ok, true)
    assert.equal(r2.reprise, true, 'la réponse dit que la tâche est reprise')
    assert.equal(r2.tache, r1.tache, 'même identifiant de tâche, aucun doublon')
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n, nbTaches)
    const t2 = await waitTask(f.getJson, r1.tache)
    assert.equal(t2.id, r1.tache)
    assert.equal(t2.etat, 'terminee')
    assert.equal(t2.resultats.length, ROLES.length)
    assert.ok(t2.trace.some(x => x.role === 'taizi' && x.action === 'reprise'), 'reprise tracée')
    assert.ok(t2.trace.some(x => x.role === 'zhongshu' && x.action === 'echec'), 'ancien échec daté conservé dans l’historique')
    for (const role of ROLES) {
      assert.equal(rows(f.DB, "SELECT COUNT(*) n FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE '%mission-%'", r1.tache, role)[0].n, 1, 'fichier OUTBOX livré pour ' + role)
    }
  } finally {
    f.cleanup()
  }
})

test('Mission · un JSON coupé de zhongshu est relancé avec un budget plus grand puis la mission livre', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'idle-mission-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  try {
    const DB = openDB()
    const calls = []
    const rt = createGatewayRuntime({
      db: DB,
      env: { DEEPSEEK_API_KEY: 'sk-test-mission-json-coupe' },
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init?.body || '{}')
        const prompt = String(body.messages?.[body.messages.length - 1]?.content || '')
        const role = (/^Tu es ([^,]+),/.exec(prompt) || [])[1] || ''
        calls.push({ role, max_tokens: body.max_tokens, model: body.model })
        if (role === 'Zhongshu') {
          const tirs = calls.filter(c => c.role === 'Zhongshu').length
          if (tirs === 1) {
            return Response.json({ model: body.model, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '{"taches":[{"role":"hubu","titre":"Préparer la fête","consigne":"Organiser la fête de quartier demain."' } }] })
          }
          return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(PLAN) } }] })
        }
        if (role === 'Menxia') return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ approuve: true, motif: 'Plan concret et complet.' }) } }] })
        if (role === 'Shangshu') return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Rapport final compilé.' } }] })
        const texte = `# Livrable ${role}\n\nContenu réel produit après relance JSON pour ${role}.`
        return Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: texte } }] })
      },
    })
    await rt.refresh('test', 'test')
    const env = { DB, GATEWAY: rt.gateway }
    const request = (path, body) => worker.fetch(new Request('https://local/api/ville' + path, body ? {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    } : {}), env)
    const getJson = async path => {
      const r = await request(path)
      assert.equal(r.status, 200, path + ' → ' + r.status)
      return r.json()
    }
    const r = await (await request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, ROLES.length)
    assert.ok(t.resultats.every(x => x.ok === true && x.livraisons.length === 1))
    const zh = calls.filter(c => c.role === 'Zhongshu')
    assert.equal(zh.length, 2, 'JSON coupé : un seul nouveau tir de zhongshu')
    assert.ok(zh[0].max_tokens >= 4096)
    assert.ok(zh[1].max_tokens > zh[0].max_tokens && zh[1].max_tokens >= 8000, 'relance JSON avec budget plus grand : ' + zh[1].max_tokens)
    for (const role of ROLES) {
      assert.equal(rows(DB, 'SELECT COUNT(*) n FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE ?', r.tache, role, '%mission-%')[0].n, 1, 'fichier OUTBOX pour ' + role)
    }
  } finally {
    if (previous === undefined) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Mission · un JSON coupé deux fois est réparé après relance sans perdre les tâches complètes', async () => {
  const complet = JSON.stringify({ taches: [PLAN.taches[0], PLAN.taches[1]] })
  const coupe = complet.slice(0, -25)
  const f = fixture({ surcharger: input => input.personnage.id === 'zhongshu' ? { text: coupe, model: 'mock-mission' } : undefined })
  try {
    await f.getJson('/edict')
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, 1, 'la sous-tâche complète est conservée, le fragment coupé est écarté')
    assert.equal(t.resultats[0].role, 'hubu')
    const zh = f.calls.filter(c => c.id === 'zhongshu')
    assert.equal(zh.length, 2, 'zhongshu relancé une fois avant réparation')
    assert.ok(zh[1].maxTokens > zh[0].maxTokens && zh[1].maxTokens >= 8000)
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE ?', r.tache, 'hubu', '%mission-%')[0].n, 1)
  } finally {
    f.cleanup()
  }
})

test('Mission · un ministère sans zone ATLAS qui parle de mesures livre quand même un fichier OUTBOX', async () => {
  const plan = { taches: [{ role: 'bingbu', titre: 'Vérification logistique', consigne: 'Vérifier les mesures, les données et les relevés logistiques de la fête de quartier.', livrable: 'Note logistique' }] }
  const f = fixture({ surcharger: input => {
    if (input.personnage.id === 'zhongshu') return { text: JSON.stringify(plan), model: 'mock-mission' }
    if (input.personnage.id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan concret.' }), model: 'mock-mission' }
    if (input.personnage.id === 'shangshu') return { text: 'Rapport final compilé.', model: 'mock-mission' }
    return undefined
  } })
  try {
    await f.getJson('/edict')
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, 1)
    const res = t.resultats[0]
    assert.equal(res.role, 'bingbu')
    assert.equal(res.ok, true, 'la sous-tâche bingbu sans zone produit un livrable réel')
    assert.equal(res.livraisons.length, 1)
    assert.ok(res.tacheId > 0)
    assert.ok(!t.trace.some(x => /zone cible absente du catalogue/i.test(x.detail || '')), 'aucun refus de zone sans livrable')
    const outbox = rows(f.DB, 'SELECT * FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE ?', r.tache, 'bingbu', '%mission-%')
    assert.equal(outbox.length, 1)
    const file = await f.request('/outbox/fichier?id=' + outbox[0].id)
    assert.equal(file.status, 200)
    assert.equal(await file.text(), f.sorties.get('bingbu').trim() + '\n')
  } finally {
    f.cleanup()
  }
})

test('Mission · le bilan de shangshu compte les 6 sous-tâches et chaque ministère livré a son fichier OUTBOX', async () => {
  const plan = { taches: [
    { role: 'hubu', titre: 'Recenser les besoins', consigne: 'Recenser les besoins réels des habitants.', livrable: 'Note des besoins' },
    { role: 'libu', titre: 'Rédiger le programme', consigne: 'Rédiger le programme de la fête.', livrable: 'Programme' },
    { role: 'bingbu', titre: 'Vérification logistique', consigne: 'Vérifier les mesures et les données logistiques sans zone ATLAS.', livrable: 'Note logistique' },
    { role: 'xingbu', titre: 'Audit sécurité', consigne: 'Auditer la sécurité de la fête.', livrable: 'Rapport sécurité' },
    { role: 'libu_hr', action: 'creer_sous_agent', titre: 'Créer le sous-agent renfort-1580', nom: 'renfort-1580', parent: 'taizi', consigne: 'Créer le sous-agent renfort-1580 pour la fête.', directive: 'Renfort pour la fête de quartier.' },
    { role: 'libu_hr', action: 'creer_sous_agent', titre: 'Créer le sous-agent renfort-1580', nom: 'renfort-1580', parent: 'taizi', consigne: 'Créer un second renfort identique pour la fête.', directive: 'Second renfort pour la fête de quartier.' },
  ] }
  let f
  f = fixture({ surcharger: input => {
    const id = input.personnage.id
    if (id === 'zhongshu') return { text: JSON.stringify(plan), model: 'mock-mission' }
    if (id === 'menxia') return { text: JSON.stringify({ approuve: true, motif: 'Plan concret et complet.' }), model: 'mock-mission' }
    if (id === 'shangshu') return { text: 'Rapport final compilé à partir des résultats réels.', model: 'mock-mission' }
    if (id === 'xingbu') return { text: '', model: 'mock-mission' }
    if (id === 'libu') {
      // Simule une reprise concurrente qui bloque la tâche d'agent pendant l'appel modèle.
      const row = f.DB.prepare("SELECT id FROM ville_taches_agents WHERE agent='libu' AND etat IN ('planifiee','distribuee','en_cours') ORDER BY id DESC LIMIT 1").first()
      if (row) f.DB.prepare("UPDATE ville_taches_agents SET etat='bloquee',motif=?,fin=?,maj=? WHERE id=?").bind('Échec daté 2026-12-30T03:26:00.000Z : tâche n°' + row.id + ' déjà bloquee', Date.now(), Date.now(), row.id).run()
    }
    return undefined
  } })
  try {
    await f.getJson('/edict')
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, 6, 'bilan sur les 6 sous-tâches du plan')
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_taches_agents WHERE ordre=?', r.tache)[0].n, 4)
    const parRole = role => t.resultats.filter(x => x.role === role)
    const hubu = t.resultats[0], libu = t.resultats[1], bingbu = t.resultats[2], xingbu = t.resultats[3]
    const hr1 = t.resultats[4], hr2 = t.resultats[5]
    assert.equal(hubu.ok, true)
    assert.equal(libu.ok, true)
    const taskLibu = rows(f.DB, 'SELECT * FROM ville_taches_agents WHERE ordre=? AND agent=?', r.tache, 'libu')[0]
    assert.equal(taskLibu.etat, 'terminee', 'tâche bloquée par une reprise concurrente rouverte et clôturée avec la vraie livraison')
    assert.equal(bingbu.ok, true, 'bingbu sans zone livre quand même')
    assert.equal(xingbu.ok, false)
    assert.match(xingbu.texte, /Échec daté/)
    assert.match(xingbu.texte, /Réponse vide du modèle/i)
    const taskXingbu = rows(f.DB, 'SELECT * FROM ville_taches_agents WHERE ordre=? AND agent=?', r.tache, 'xingbu')[0]
    assert.equal(taskXingbu.etat, 'bloquee')
    assert.match(taskXingbu.motif, /Échec daté/)
    assert.equal(hr1.ok, true, 'première création de sous-agent réussie')
    assert.equal(hr2.ok, false, 'seconde création identique refusée (un seul agent par mission)')
    assert.equal(t.resultats.every(x => x.livraisons.length === 1), true, 'un livrable pour chacune des 6 sous-tâches')
    assert.ok(parRole('libu_hr').every(x => x.livraisons.length === 1))
    const outboxRows = rows(f.DB, "SELECT * FROM ville_outbox WHERE tache=? AND livraison_id IS NOT NULL AND fichier LIKE '%mission-%' ORDER BY id", r.tache)
    assert.equal(outboxRows.length, 6)
    for (const o of outboxRows) {
      const file = await f.request('/outbox/fichier?id=' + o.id)
      assert.equal(file.status, 200)
      assert.ok((await file.text()).length > 20)
    }
    const outboxParAgent = role => rows(f.DB, "SELECT * FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE '%mission-%'", r.tache, role)
    assert.equal(outboxParAgent('bingbu').length, 1)
    assert.equal(outboxParAgent('xingbu').length, 1)
    assert.equal(outboxParAgent('libu_hr').length, 2)
    const docXingbu = await (await f.request('/outbox/fichier?id=' + outboxParAgent('xingbu')[0].id)).text()
    assert.match(docXingbu, /## Ce qui manque/)
    assert.match(docXingbu, /## Ce qui a été vérifié/)
    assert.match(docXingbu, /Échec daté/)
    const docHr2 = await (await f.request('/outbox/fichier?id=' + outboxParAgent('libu_hr')[1].id)).text()
    assert.match(docHr2, /un seul agent par mission/i)
    assert.match(docHr2, /Ce qui manque/)
    const docHr1 = await (await f.request('/outbox/fichier?id=' + outboxParAgent('libu_hr')[0].id)).text()
    assert.match(docHr1, /renfort-1580/)
    assert.ok(t.rapport.startsWith('Bilan shangshu : 4/6 sous-tâche(s) réussie(s), 2 bloquée(s), 6/6 fichier(s) OUTBOX livré(s).'), 'bilan réel : ' + t.rapport.slice(0, 120))
    assert.doesNotMatch(t.rapport, /Bilan autonome \(reprise\) : 0\/1/)
    assert.ok(t.trace.some(x => x.role === 'shangshu' && x.action === 'rapport' && /4\/6 sous-tâche\(s\) réussie\(s\)/.test(x.detail || '')))

    // Compteur du panneau Activité : nombre réel de fichiers OUTBOX de la dernière mission, total 6.
    const act = await f.getJson('/edict/activite')
    const d = act.derniereLivraison
    assert.ok(d && d.id)
    assert.equal(d.mission_id, r.tache)
    assert.equal(d.fichiers, 6, 'compteur réel des fichiers OUTBOX de la dernière mission')
    assert.equal(d.fichiers_outbox, 6)
    assert.equal(d.mission_total, 6, 'total de la mission')
    assert.equal(d.total, 6)
    assert.ok(d.mission && d.mission.id === r.tache)
    assert.equal(d.mission.fichiers, 6)
    assert.equal(d.mission.total, 6)
    assert.equal(d.mission.livrables.length, 6)
    assert.equal(new Set(d.mission.livrables.map(x => x.outbox_id)).size, 6)
    assert.ok(d.mission.livrables.every(x => x.outbox_id && x.livraison_id && x.fichier && x.agent))
    for (const role of ['hubu', 'libu', 'bingbu', 'xingbu', 'libu_hr']) assert.ok(d.mission.livrables.some(x => x.agent === role), 'détail par ministère : ' + role)
    const htmlAct = activiteViewHtml(act)
    assert.match(htmlAct, /6 fichiers OUTBOX · mission 6\/6/)
    const zoneLast = htmlAct.slice(htmlAct.indexOf('id="actDerniere"'), htmlAct.indexOf('id="actEnCours"'))
    assert.match(zoneLast, /6 fichiers OUTBOX/)
    assert.match(zoneLast, /6\/6/)
    assert.doesNotMatch(zoneLast, /1 livrable \(OUTBOX\)/)
    for (const l of d.mission.livrables) {
      assert.ok(zoneLast.includes(`data-outbox-open="${l.outbox_id}"`), 'fichier OUTBOX ouvrable pour ' + l.agent)
      assert.ok(zoneLast.includes(`data-fiche="delivery:${l.livraison_id}"`), 'fiche livraison ouvrable pour ' + l.agent)
    }
  } finally {
    f.cleanup()
  }
})

test('Mission · la reprise par texte d’ordre reprend une tâche rejetée existante (type 1579) sans nouveau numéro', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    const now = Date.now()
    const ins = f.DB.prepare('INSERT INTO ville_edict_taches(titre,ordre,etat,plan,revue,revue_motif,distribution,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(ORDRE, '/ordre Organise une fête de quartier demain.', 'rejetee', '[]', 'rejete', 'Plan vide : aucune sous-tâche concrète à exécuter.', '[]', '[]', 'Plan rejeté par menxia : Plan vide.', 'proprietaire', now, now).run()
    const id = Number(ins.meta.last_row_id)
    f.DB.prepare('INSERT INTO ville_edict_trace(tache,role,action,detail,ok,at) VALUES(?,?,?,?,?,?)').bind(id, 'zhongshu', 'echec', 'Échec daté 2026-12-30T03:20:00.000Z : réponse illisible', 0, now).run()
    f.DB.prepare('INSERT INTO ville_edict_trace(tache,role,action,detail,ok,at) VALUES(?,?,?,?,?,?)').bind(id, 'menxia', 'rejet', 'Plan vide : aucune sous-tâche concrète à exécuter.', 0, now).run()
    const nbTaches = rows(f.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    assert.equal(r.reprise, true, 'la tâche rejetée est reprise')
    assert.equal(r.tache, id, 'même identifiant que la tâche rejetée')
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n, nbTaches, 'aucun nouveau numéro créé')
    const t = await waitTask(f.getJson, id)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, ROLES.length)
    assert.ok(t.trace.some(x => x.role === 'taizi' && x.action === 'reprise'))
    assert.ok(t.trace.some(x => x.role === 'zhongshu' && x.action === 'echec'), 'ancien échec conservé')
  } finally {
    f.cleanup()
  }
})

test('Mission · le cycle autonome n’exécute pas une tâche de mission et n’écrase pas son bilan', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    const now = Date.now()
    const ins = f.DB.prepare('INSERT INTO ville_edict_taches(titre,ordre,etat,plan,distribution,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind('Fête de quartier', ORDRE, 'en_cours', JSON.stringify(PLAN.taches), JSON.stringify(ROLES), '[]', null, 'proprietaire', now, now).run()
    const id = Number(ins.meta.last_row_id)
    const zone = JSON.stringify({ key: `ZZ:mission:${id}-1`, type: 'mission', scope: 'mission', code: `${id}-1`, label: PLAN.taches[0].titre, title: PLAN.taches[0].titre })
    f.DB.prepare('INSERT INTO ville_taches_agents(ordre,titre,objectif,bureau,agent,zone,source,mesure,mesures,livrable,outil,etat,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, PLAN.taches[0].titre, 'Objectif', 'analyses', 'hubu', zone, '[]', 'livrable (OUTBOX)', JSON.stringify(['livrable (OUTBOX)']), PLAN.taches[0].livrable, 'edict', 'en_cours', now, now).run()
    const r = await f.request('/edict/cycle', {})
    assert.equal(r.status, 200)
    const row = rows(f.DB, 'SELECT etat,rapport FROM ville_edict_taches WHERE id=?', id)[0]
    assert.equal(row.etat, 'en_cours', 'le cycle ne remplace pas l’état de la mission par bloquee')
    assert.ok(!/Bilan autonome/.test(row.rapport || ''), 'le cycle n’écrit pas un bilan partiel sur la mission')
    const task = rows(f.DB, 'SELECT etat,motif FROM ville_taches_agents WHERE ordre=?', id)[0]
    assert.equal(task.etat, 'en_cours', 'la tâche d’agent de mission reste intacte')
    assert.equal(task.motif, null)
  } finally {
    f.cleanup()
  }
})

test('Mission · la reprise par ordre court de l’API reprend la tâche rejetée dont Taizi a enrichi le texte (type 1579)', async () => {
  const f = fixture()
  try {
    await f.getJson('/edict')
    const enrichi = ('Fête de quartier le 31 décembre 2026\nOrganiser une fête de quartier demain…\n' + 'Contexte enrichi par Taizi : ' + 'détails de la mission de quartier avec les habitants, le budget et la sécurité. '.repeat(12)).slice(0, 701)
    assert.equal(enrichi.length, 701, 'texte enrichi de Taizi sur 701 caractères')
    assert.ok(enrichi.includes('Organiser une fête de quartier demain'))
    assert.equal(ORDRE.length, 36, 'ordre direct de l’API sur 36 caractères')
    const now = Date.now()
    const ins = f.DB.prepare('INSERT INTO ville_edict_taches(titre,ordre,etat,plan,revue,revue_motif,distribution,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(enrichi.slice(0, 160), enrichi, 'rejetee', '[]', 'rejete', 'Plan vide : aucune sous-tâche concrète à exécuter.', '[]', '[]', 'Plan rejeté par menxia : Plan vide.', 'taizi', now, now).run()
    const id = Number(ins.meta.last_row_id)
    f.DB.prepare('INSERT INTO ville_edict_trace(tache,role,action,detail,ok,at) VALUES(?,?,?,?,?,?)').bind(id, 'zhongshu', 'echec', 'Échec daté 2026-12-30T03:20:00.000Z : réponse vide du modèle', 0, now).run()
    // Une autre tâche rejetée plus récente, avec un ordre différent, ne doit pas être reprise à la place.
    f.DB.prepare('INSERT INTO ville_edict_taches(titre,ordre,etat,plan,revue,revue_motif,distribution,resultats,rapport,auteur,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind('Autre fête', 'organise une fête de quartier la semaine prochaine', 'rejetee', '[]', 'rejete', 'Plan vide.', '[]', '[]', 'Plan rejeté.', 'proprietaire', now + 1, now + 1).run()
    const nbTaches = rows(f.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    assert.equal(r.reprise, true, 'la tâche rejetée existante est reprise')
    assert.equal(r.tache, id, 'même numéro que la tâche rejetée enrichie par Taizi')
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_edict_taches')[0].n, nbTaches, 'aucun nouveau numéro créé')
    const t = await waitTask(f.getJson, id)
    assert.equal(t.etat, 'terminee')
    assert.equal(t.resultats.length, ROLES.length)
    assert.ok(t.trace.some(x => x.role === 'taizi' && x.action === 'reprise'))
  } finally {
    f.cleanup()
  }
})
