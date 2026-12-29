import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function makeModel() {
  return async input => ({ text: `${input.personnage?.name || 'Agent'} répond depuis son poste réel.`, model: 'mock-droits' })
}

function fixture({ fileDB = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idle-droits-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const dbPath = fileDB ? join(dir, 'city.sqlite') : ':memory:'
  const DB = openDB(dbPath)
  const env = { DB, VILLE_MODEL: makeModel() }
  const fetchPath = (path, init = {}, targetEnv = env) => worker.fetch(new Request('https://local/api/ville' + path, init), targetEnv)
  const getJson = async (path, targetEnv = env) => {
    const r = await fetchPath(path, {}, targetEnv)
    assert.equal(r.status, 200, path + ' → ' + r.status)
    return r.json()
  }
  const postJson = async (path, body = {}) => {
    const r = await fetchPath(path, { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: r.status, json: await r.json() }
  }
  const mission = (personnage, connector, query, targetEnv = env) => worker.fetch(new Request('https://local/api/ville/mission', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ personnage, connector, query }),
  }), targetEnv).then(async r => ({ status: r.status, json: await r.json() }))
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, DB2: () => openDB(dbPath), env, dir, dbPath, fetchPath, getJson, postJson, mission, cleanup }
}

test('Droits · chaque pièce réelle expose les droits déduits de ses objets actifs et les postes réels', async () => {
  const f = fixture()
  try {
    const vue = await f.getJson('/droits')
    assert.equal(vue.ok, true)
    assert.ok(vue.pieces.length >= 10, 'pièces réelles créées depuis les salles')
    assert.ok(vue.types.length >= 15, 'catalogue des types d’objets copié depuis equipements.json')
    assert.ok(vue.types.some(t => t.type === 'poste_mesure' && t.outil === 'istat'))
    assert.ok(vue.counts.postes >= 20)
    assert.equal(vue.counts.sansPoste, 0, 'chaque agent réel a son poste initial')
    for (const p of vue.pieces) {
      assert.ok(p.label && p.building && p.room, 'pièce nommée')
      const outilsObjets = [...new Set(p.objets.map(o => o.outil).filter(Boolean))].sort()
      assert.deepEqual([...p.outils].sort(), outilsObjets, 'outils de la pièce = outils des objets actifs : ' + p.id)
      for (const c of p.capacites) {
        assert.ok(c.objets.length > 0, 'chaque capacité est portée par un objet : ' + c.outil)
        assert.ok(outilsObjets.includes(c.outil))
      }
    }
    const macro = vue.agents.find(a => a.id === 'macro')
    assert.ok(macro && macro.poste && macro.piece, 'Macro a un poste réel')
    assert.deepEqual(macro.droits, macro.outils_piece)
    const piece = vue.pieces.find(p => p.id === macro.piece)
    assert.ok(piece, 'la pièce de Macro existe')
    assert.ok(piece.postes.some(x => x.agent === 'macro'), 'le poste de Macro est dans sa pièce')
    assert.ok(piece.objets.length > 0 && piece.objets.some(o => o.type === 'poste_mesure' && o.outil === 'istat'))
    assert.ok(piece.capacites.some(c => c.outil === 'istat'))
    assert.equal((await f.getJson('/pieces')).ok, true, 'alias /pieces')
    assert.equal((await f.getJson('/edict/droits')).ok, true, 'alias Édict /droits')
  } finally { f.cleanup() }
})

test('Droits · un objet posé accorde un outil réel, son retrait le retire immédiatement, chaque refus est motivé et journalisé', async () => {
  const f = fixture()
  try {
    const vue = await f.getJson('/droits')
    const macro = vue.agents.find(a => a.id === 'macro')
    const piece = vue.pieces.find(p => p.id === macro.piece)
    const istatObjects = piece.objets.filter(o => o.outil === 'istat')
    assert.ok(istatObjects.length > 0, 'la pièce possède au départ un objet qui accorde istat')
    for (const o of istatObjects) {
      const r = await f.postJson('/droits/retirer', { id: o.id, par: 'test' })
      assert.equal(r.status, 200, 'retrait de l’objet ' + o.id)
      assert.equal(r.json.ok, true)
      assert.equal(r.json.outils.includes('istat'), false, 'l’outil istat est retiré avec l’objet')
    }
    const afterRemove = await f.getJson('/droits')
    const pieceAfter = afterRemove.pieces.find(p => p.id === piece.id)
    assert.equal(pieceAfter.outils.includes('istat'), false)
    assert.equal(pieceAfter.objets.some(o => o.outil === 'istat'), false)
    const refusAvant = (await f.getJson('/droits')).refus.length
    const execAvant = f.DB.prepare('SELECT COUNT(*) n FROM ville_executions WHERE personnage=?').bind('macro').first().n

    const blocked = await f.mission('macro', 'istat', '18')
    assert.equal(blocked.status, 403, 'mission sans objet porteur refusée')
    assert.match(blocked.json.error, /Droit « istat » refusé/)
    assert.match(blocked.json.error, /aucun objet actif/)
    assert.match(blocked.json.error, /pièce/)

    const journal = await f.getJson('/droits')
    assert.equal(journal.refus.length, refusAvant + 1)
    assert.equal(journal.refus[0].action, 'refus')
    assert.equal(journal.refus[0].agent, 'macro')
    assert.equal(journal.refus[0].outil, 'istat')
    assert.equal(journal.refus[0].piece, piece.id)
    assert.match(journal.refus[0].motif, /aucun objet actif/)
    const latest = f.DB.prepare('SELECT ok,output,tool FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 1').bind('macro').first()
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_executions WHERE personnage=?').bind('macro').first().n, execAvant + 1)
    assert.equal(latest.ok, 0, 'exécution refusée journalisée en échec')
    assert.equal(latest.tool, 'istat')
    assert.match(latest.output, /aucun objet actif/)

    // Poser l'objet réel redonne le droit tout de suite.
    const placed = await f.postJson('/droits/objet', { piece: piece.id, type: 'poste_mesure', par: 'test' })
    assert.equal(placed.status, 200)
    assert.equal(placed.json.ok, true)
    assert.ok(placed.json.objet.id > 0)
    assert.ok(placed.json.outils.includes('istat'))
    assert.ok(placed.json.capacites.some(c => c.outil === 'istat' && c.objets.some(o => o.id === placed.json.objet.id)))
    const badPiece = await f.postJson('/droits/objet', { piece: 'piece-inconnue', type: 'poste_mesure' })
    assert.equal(badPiece.status, 404)
    assert.match(badPiece.json.error, /Pièce inconnue/)

    const allowed = await f.mission('macro', 'istat', '18')
    assert.equal(allowed.status, 200, 'mission autorisée après pose de l’objet : ' + JSON.stringify(allowed.json).slice(0, 200))
    assert.equal(allowed.json.ok, true)
    assert.ok(allowed.json.output.outbox?.id > 0, 'la mission dépose un vrai fichier OUTBOX')
    assert.equal(allowed.json.output.outbox.bureau, macro.office)
    assert.match(allowed.json.output.outbox.nom, /\.md$/)

    // Retirer l'objet retire le droit immédiatement : la même mission repasse en refus motivé.
    const removed = await f.postJson('/droits/retirer', { id: placed.json.objet.id, par: 'test' })
    assert.equal(removed.status, 200)
    assert.equal(removed.json.outils.includes('istat'), false)
    const blockedAgain = await f.mission('macro', 'istat', '18')
    assert.equal(blockedAgain.status, 403)
    assert.match(blockedAgain.json.error, /Droit « istat » refusé/)
    const finalVue = await f.getJson('/droits')
    assert.equal(finalVue.refus.length, refusAvant + 2, 'chaque refus est journalisé')
    assert.match(finalVue.refus[0].motif, /aucun objet actif/)
    assert.equal(f.DB.prepare('SELECT ok FROM ville_executions WHERE personnage=? ORDER BY id DESC LIMIT 1').bind('macro').first().ok, 0)
    const actions = f.DB.prepare('SELECT action,objet FROM ville_droits_journal WHERE piece=? ORDER BY id').bind(piece.id).all().results
    assert.ok(actions.some(x => x.action === 'retirer' && x.objet === 'poste_mesure'))
    assert.ok(actions.some(x => x.action === 'poser' && x.objet === 'poste_mesure'))
  } finally { f.cleanup() }
})

test('Droits · sans poste la mission connecteur est refusée, le chat exécute quand même, un poste déplace l’agent et une pièce peut être partagée', async () => {
  const f = fixture()
  try {
    const vue = await f.getJson('/droits')
    const macro = vue.agents.find(a => a.id === 'macro')
    const pieceId = macro.piece
    const removed = await f.postJson('/droits/poste', { action: 'retirer', agent: 'macro', par: 'test' })
    assert.equal(removed.status, 200)
    assert.equal(removed.json.ok, true)
    assert.equal(removed.json.poste, null)
    const sans = await f.getJson('/droits')
    assert.ok(sans.sansPoste.some(a => a.id === 'macro'))
    assert.equal(sans.agents.find(a => a.id === 'macro').poste, null)

    const blocked = await f.mission('macro', 'istat', '18')
    assert.equal(blocked.status, 403)
    assert.match(blocked.json.error, /n'a pas de poste/)
    assert.match(blocked.json.error, /aucune exécution autorisée/)
    const refus = (await f.getJson('/droits')).refus[0]
    assert.equal(refus.agent, 'macro')
    assert.match(refus.motif, /n'a pas de poste/)
    // Nouvelle direction OpenClaw : aucune permission ne bloque une demande de chat.
    const chat = await f.postJson('/chat', { channel: 'person:macro', text: 'Peux-tu mesurer ?' })
    assert.equal(chat.status, 200, 'le chat exécute sans poste')
    assert.equal(chat.json.ok, true)
    assert.match(chat.json.message?.body || '', /Macro répond depuis son poste réel/, 'réponse réelle du modèle rendue dans le fil')
    const refusChat = f.DB.prepare("SELECT COUNT(*) n FROM ville_executions WHERE personnage='macro' AND kind='chat' AND ok=0").first().n
    assert.equal(refusChat, 0, 'aucune exécution de chat refusée faute de poste')

    // Reposer le poste rend l'exécution possible.
    const pos = await f.postJson('/droits/poste', { action: 'poser', agent: 'macro', piece: pieceId, par: 'test' })
    assert.equal(pos.status, 200)
    assert.equal(pos.json.poste.piece, pieceId)
    const allowed = await f.mission('macro', 'istat', '18')
    assert.equal(allowed.status, 200)

    // Plusieurs agents peuvent partager la même pièce et ses équipements, avec un seul poste chacun.
    const jarvis = (await f.getJson('/droits')).agents.find(a => a.id === 'jarvis')
    assert.ok(jarvis && jarvis.piece && jarvis.piece !== pieceId)
    const moved = await f.postJson('/droits/poste', { action: 'poser', agent: 'jarvis', piece: pieceId, par: 'test' })
    assert.equal(moved.status, 200)
    assert.equal(moved.json.poste.piece, pieceId)
    assert.ok(moved.json.outils.includes('istat'), 'Jarvis hérite des droits réels de la pièce partagée')
    const shared = (await f.getJson('/droits')).pieces.find(p => p.id === pieceId)
    assert.ok(shared.postes.some(x => x.agent === 'macro'))
    assert.ok(shared.postes.some(x => x.agent === 'jarvis'))
    assert.equal(shared.postes.filter(x => x.agent === 'jarvis').length, 1, 'un seul poste par agent')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_postes WHERE agent='jarvis'").first().n, 1)
    const oldPiece = (await f.getJson('/droits')).pieces.find(p => p.id === jarvis.piece)
    assert.equal(oldPiece.postes.some(x => x.agent === 'jarvis'), false, 'le poste a quitté l’ancienne pièce')
  } finally { f.cleanup() }
})

test('OUTBOX · dépôt réel, liste, contenu et téléchargement identiques au disque, reprise après redémarrage', async () => {
  const f = fixture({ fileDB: true })
  try {
    const before = await f.getJson('/droits')
    const macro = before.agents.find(a => a.id === 'macro')
    const res = await f.mission('macro', 'istat', '18')
    assert.equal(res.status, 200)
    const out = res.json.output
    assert.ok(out.outbox?.id > 0, 'fichier OUTBOX déposé par la mission')
    const list = await f.getJson('/outbox?bureau=' + encodeURIComponent(macro.office))
    assert.equal(list.ok, true)
    assert.ok(list.total >= 1)
    const item = list.items.find(x => x.id === out.outbox.id)
    assert.ok(item, 'fichier listé dans l’OUTBOX du bureau')
    assert.equal(item.bureau, macro.office)
    assert.ok(item.bureau_label, 'libellé lisible du bureau')
    assert.equal(item.agent, 'macro')
    assert.ok(item.taille > 0)
    assert.match(item.type, /^text\/markdown/)
    assert.match(item.empreinte, /^[0-9a-f]{64}$/)
    assert.ok(Number.isFinite(item.at) && item.at > 0)
    assert.equal(item.existe, true)
    assert.equal(item.zone, null)
    assert.equal(item.mesure.connecteur, 'istat')
    assert.equal(item.mesure.requete, '18')
    assert.ok(item.mesure.resume, 'mesure source présente')
    assert.match(item.url, /\/api\/ville\/outbox\/fichier\?id=/)
    assert.match(item.download_url, /download=1/)

    const disk = join(f.dir, 'outbox', item.fichier)
    assert.equal(existsSync(disk), true, 'le fichier existe réellement sur le disque : ' + disk)
    const diskContent = readFileSync(disk, 'utf8')
    assert.equal(createHash('sha256').update(diskContent, 'utf8').digest('hex'), item.empreinte, 'empreinte = SHA-256 du fichier')
    const read = await f.fetchPath('/outbox/fichier?id=' + item.id)
    assert.equal(read.status, 200)
    assert.match(read.headers.get('content-type'), /text\/markdown/)
    assert.match(read.headers.get('content-disposition'), /^inline/)
    assert.equal(read.headers.get('x-outbox-sha256'), item.empreinte)
    assert.equal(await read.text(), diskContent, 'contenu lu par l’API identique au fichier sur disque')
    const dl = await f.fetchPath('/outbox/fichier?id=' + item.id + '&download=1')
    assert.equal(dl.status, 200)
    assert.match(dl.headers.get('content-disposition'), /^attachment/)
    assert.equal(await dl.text(), diskContent)
    const missing = await f.fetchPath('/outbox/fichier?id=99999999')
    assert.equal(missing.status, 404)
    const alias = await f.getJson('/edict/outbox?bureau=' + encodeURIComponent(macro.office))
    assert.ok(alias.items.some(x => x.id === item.id), 'alias /api/ville/edict/outbox')
    const prod = await f.getJson('/edict/production')
    assert.equal(prod.ok, true)
    assert.ok(prod.outbox?.items?.some(x => x.id === item.id), 'la production pointe vers le vrai fichier OUTBOX')
    assert.ok(prod.outbox.total >= 1)

    // Reprise après redémarrage : nouvelle connexion SQLite sur le même fichier, aucun cache mémoire conservé.
    const DB2 = f.DB2()
    const env2 = { DB: DB2, VILLE_MODEL: makeModel() }
    globalThis.__villeEdictEnCours = new Set()
    const vueApres = await f.getJson('/droits', env2)
    assert.ok(vueApres.pieces.some(p => p.id === macro.piece), 'pièces toujours lues en base')
    assert.ok(vueApres.agents.find(a => a.id === 'macro').poste, 'poste toujours lu en base')
    assert.ok(vueApres.pieces.find(p => p.id === macro.piece).objets.some(o => o.outil === 'istat'), 'objets toujours lus en base')
    const list2 = await f.getJson('/outbox?bureau=' + encodeURIComponent(macro.office), env2)
    const item2 = list2.items.find(x => x.id === item.id)
    assert.ok(item2 && item2.existe === true, 'index OUTBOX toujours lisible après redémarrage')
    const read2 = await f.fetchPath('/outbox/fichier?id=' + item.id, {}, env2)
    assert.equal(read2.status, 200)
    assert.equal(await read2.text(), diskContent, 'fichier toujours lisible depuis le disque après redémarrage')
    const resume = await f.mission('macro', 'istat', '18', env2)
    assert.equal(resume.status, 200, 'mission réelle toujours possible après redémarrage')
    assert.ok(resume.json.output.outbox?.id > 0, 'nouveau fichier OUTBOX après redémarrage')
    assert.notEqual(resume.json.output.outbox.id, item.id)
    const list3 = await f.getJson('/outbox?bureau=' + encodeURIComponent(macro.office), env2)
    assert.ok(list3.total >= 2)
  } finally { f.cleanup() }
})

test('Droits et OUTBOX · l’écran est servi, relié à la ville et aux bureaux, et les zones tactiles ont 44 px', async () => {
  const DB = openDB()
  const get = p => worker.fetch(new Request('https://local' + p), { DB })
  const mod = await get('/src/pieces.js')
  assert.equal(mod.status, 200)
  const js = await mod.text()
  assert.match(js, /export function openPieces/)
  assert.match(js, /export function piecesSummaryHtml/)
  assert.match(js, /export function officeDroitsHtml/)
  assert.match(js, /export async function refreshDroits/)
  assert.match(js, /\/api\/ville\/droits/)
  assert.match(js, /\/api\/ville\/outbox/)
  assert.match(js, /\/api\/ville\/outbox\/fichier\?id=/)
  assert.match(js, /data-droits-poser/)
  assert.match(js, /data-droits-retirer/)
  assert.match(js, /data-droits-poste-retirer/)
  assert.match(js, /data-droits-poste-poser/)
  assert.match(js, /data-outbox-open/)
  assert.match(js, /Droits de la pièce/)
  assert.match(js, /Postes occupés/)
  assert.match(js, /OUTBOX des bureaux/)

  const arch = await (await get('/src/archipelago.js')).text()
  assert.match(arch, /from '\.\/pieces\.js'/)
  assert.match(arch, /refreshDroits\(\)/)
  assert.match(arch, /officeDroitsHtml\(bureaux\)/)
  assert.match(arch, /data-act="ecran"/)

  const outputs = await (await get('/src/outputs.js')).text()
  assert.match(outputs, /outboxFileCard/)
  assert.match(outputs, /data-outbox-open=/)
  assert.match(outputs, /data-open-pieces=/)
  assert.match(outputs, /droitsPiecesBlock/)

  const css = await (await get('/src/neighborhood.css')).text()
  assert.match(css, /dialog#pieces/)
  assert.match(css, /dialog#piecesFichier/)
  assert.match(css, /#piecesBody \.btn[^{]*\{[^}]*min-height:44px/)
  assert.match(css, /\.officeDroits \.btn[^{]*\{[^}]*min-height:44px/)
  assert.match(css, /@media\(max-width:600px\)[\s\S]*#piecesBody/)

  // Les routes de l'écran répondent sans JSON brut : ce sont des vues structurées prêtes à rendre.
  const vue = await (await get('/api/ville/droits')).json()
  assert.equal(vue.ok, true)
  assert.ok(Array.isArray(vue.pieces) && vue.pieces.length > 0)
  assert.ok(vue.pieces.every(p => Array.isArray(p.capacites) && Array.isArray(p.objets) && Array.isArray(p.postes)))
  const outbox = await (await get('/api/ville/outbox')).json()
  assert.equal(outbox.ok, true)
  assert.ok(Array.isArray(outbox.items) && Array.isArray(outbox.bureaux))
  assert.equal(typeof outbox.total, 'number')
})
