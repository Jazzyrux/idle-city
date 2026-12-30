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
    calls.push({ id, question: input.question, context: input.context || '' })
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

test('Mission · un ministère dont le modèle ne produit rien passe bloqué en base, sans livrable inventé', async () => {
  const f = fixture({ surcharger: input => input.personnage.id === 'hubu' ? { text: '', model: 'mock-mission' } : undefined })
  try {
    await f.getJson('/edict')
    const r = await (await f.request('/edict/ordre', { text: ORDRE })).json()
    assert.equal(r.ok, true)
    const t = await waitTask(f.getJson, r.tache)
    assert.equal(t.etat, 'terminee', 'les deux autres ministères ont livré ; la mission se termine avec une tâche bloquée')
    assert.equal(t.resultats.find(x => x.role === 'hubu')?.ok, false)
    const task = rows(f.DB, 'SELECT * FROM ville_taches_agents WHERE ordre=? AND agent=?', r.tache, 'hubu')[0]
    assert.ok(task, 'tâche agent créée pour hubu')
    assert.equal(task.etat, 'bloquee', 'état bloqué lu dans la base')
    assert.match(task.motif, /réponse vide du modèle/i)
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_outbox WHERE tache=? AND agent=? AND livraison_id IS NOT NULL', r.tache, 'hubu')[0].n, 0, 'aucun fichier livrable inventé (seule la distribution réelle existe)')
    assert.equal(rows(f.DB, "SELECT COUNT(*) n FROM ville_outbox WHERE tache=? AND agent=? AND fichier LIKE 'mission-%'", r.tache, 'hubu')[0].n, 0)
    assert.equal(rows(f.DB, 'SELECT COUNT(*) n FROM ville_livraisons WHERE tache_agent=?', task.id)[0].n, 0, 'aucune livraison inventée')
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
