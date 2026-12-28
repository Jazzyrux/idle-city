import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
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

function fixture({ file = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idle-agent-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const dbPath = file ? join(dir, 'city.sqlite') : ':memory:'
  const DB = openDB(dbPath)
  const env = { DB, VILLE_MODEL: makeModel() }
  const getJson = async (path, targetEnv = env) => {
    const r = await worker.fetch(new Request('https://local' + path), targetEnv)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const postJson = async (path, body = {}, targetEnv = env, headers = {}) => {
    const r = await worker.fetch(new Request('https://local' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    }), targetEnv)
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  const cycle = async (targetEnv = env) => {
    const { status, json } = await postJson('/api/ville/edict/cycle', {}, targetEnv)
    assert.equal(status, 200, 'cycle HTTP 200')
    assert.equal(json.ok, true, 'cycle ok : ' + JSON.stringify(json).slice(0, 300))
    return json
  }
  const cleanup = () => {
    if (previous == null) delete process.env.IDLE_ATLAS_DIR
    else process.env.IDLE_ATLAS_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
  return { DB, env, dir, dbPath, getJson, postJson, cycle, cleanup }
}

test('Écran agent · la session réelle expose l’agent, son bureau, ses tâches, ses outils et un champ absent reste nul', async () => {
  const f = fixture()
  try {
    const fresh = await f.getJson('/api/ville/agent?session=hubu')
    assert.equal(fresh.status, 200)
    const s = fresh.json
    assert.equal(s.ok, true)
    assert.equal(s.agent.id, 'hubu')
    assert.ok(s.agent.name && s.agent.role)
    assert.ok(s.bureau && s.bureau.id === s.agent.office)
    assert.ok(Array.isArray(s.tasks) && Array.isArray(s.timeline) && Array.isArray(s.messages))
    assert.ok(Array.isArray(s.deliveries))
    assert.equal(s.deliveryCount, 0)
    assert.equal(s.navigation.active, false)
    assert.equal(s.navigation.dernier, null)
    assert.equal(s.navigation.navigateur, 'non connecté')
    assert.ok(s.agent.lastAction === null, 'champ jamais renseigné : nul, pas inventé')
    assert.equal(s.agent.lastResult, null)
    // Session inconnue ou absente : réponse réelle, pas de session fabriquée.
    assert.equal((await f.getJson('/api/ville/agent?session=inconnu')).status, 404)
    assert.equal((await f.getJson('/api/ville/agent')).status, 400)
    // Les tâches du bureau sont réelles après le cycle autonome.
    await f.cycle()
    const after = (await f.getJson('/api/ville/agent?session=hubu')).json
    assert.ok(after.tasks.length > 0, 'tâches en cours lues dans la hiérarchie réelle')
    for (const t of after.tasks) assert.ok(t.label && t.statut && t.kind)
    assert.ok(after.timeline.some(x => x.type === 'outil'), 'appels d’outils réels dans la session')
  } finally { f.cleanup() }
})

test('Écran agent · la navigation cloud réelle est enregistrée en base, relue par l’API et marquée inactive à l’arrêt', async () => {
  const DB = openDB()
  let frameAt = Date.now()
  const frame = () => ({ url: 'https://www.dati.gov.it/opendata', title: 'Dati.gov.it · Open Data', excerpt: 'Contenu réel extrait de la page consultée par l’agent.', image: 'data:image/jpeg;base64,AAAA', at: frameAt })
  const env = { DB, DESK_WEB: { view: () => ({ hosts: ['www.dati.gov.it'] }), act: async () => frame() } }
  const get = async path => (await worker.fetch(new Request('https://local' + path), env)).json()
  const read = i => get('/api/staff/desk?agent=' + i)
  const post = async (i, body) => (await worker.fetch(new Request('https://local/api/staff/desk?agent=' + i, { method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }), env)).json()
  const people = (await read(1)).people
  let staff
  for (const p of people) if ((await read(p.i)).available.includes('browser')) { staff = p; break }
  assert.ok(staff, 'un poste réel autorisé au navigateur existe')
  const org = await get('/api/ville/personnages')
  const match = org.personnages.find(p => String(p.name).toLowerCase() === String(staff.name).toLowerCase())
  assert.ok(match, 'le poste staff rejoint un personnage réel de la ville : ' + staff.name)
  const other = org.personnages.find(p => p.id !== match.id)
  const before = await get('/api/ville/agent?session=' + other.id)
  assert.equal(before.navigation.active, false)
  assert.equal(before.navigation.dernier, null)

  const result = await post(staff.i, { action: 'web', op: 'open', url: 'https://www.dati.gov.it/opendata' })
  assert.equal(result.url, frame().url)
  assert.equal(result.title, frame().title)
  const rows = DB.prepare('SELECT * FROM agent_navigations ORDER BY id DESC LIMIT 1').first()
  assert.ok(rows, 'visite enregistrée dans la table dédiée')
  for (const col of ['agent', 'tache', 'url', 'titre', 'extrait', 'empreinte', 'at']) assert.ok(col in rows, 'colonne réelle : ' + col)
  assert.match(rows.empreinte, /^[0-9a-f]{64}$/)
  assert.equal(rows.agent, match.id)
  assert.ok(rows.capture && rows.capture.startsWith('data:image/jpeg;base64,'), 'rendu réel de la page conservé')

  const live = await get('/api/ville/agent?session=' + match.id)
  assert.equal(live.navigation.active, true)
  assert.equal(live.navigation.dernier.url, frame().url)
  assert.equal(live.navigation.dernier.titre, frame().title)
  assert.ok(live.navigation.dernier.extrait.includes('Contenu réel'))
  assert.equal(live.navigation.dernier.empreinte, rows.empreinte)
  assert.ok(live.navigation.dernier.capture.startsWith('data:image/'))
  assert.ok(live.navigation.historique.some(h => h.url === frame().url))
  assert.equal(live.navigation.dernier.capture in live.navigation.historique[0], false, 'historique léger sans capture')
  const full = await get('/api/ville/agent/navigation?id=' + live.navigation.dernier.id)
  assert.equal(full.ok, true)
  assert.equal(full.navigation.capture, live.navigation.dernier.capture)
  assert.equal((await get('/api/ville/agent/navigation?id=999999')).ok, false)

  // La session ne montre jamais de fausse page : un autre agent reste en navigation inactive.
  const stillIdle = await get('/api/ville/agent?session=' + other.id)
  assert.equal(stillIdle.navigation.active, false)
  assert.equal(stillIdle.navigation.dernier, null)

  // Une visite ancienne n'est plus « active » mais reste lisible comme dernière page.
  DB.prepare('UPDATE agent_navigations SET at=?').bind(Date.now() - 10 * 60 * 1000).run()
  const stopped = await get('/api/ville/agent?session=' + match.id)
  assert.equal(stopped.navigation.active, false)
  assert.equal(stopped.navigation.dernier.url, frame().url)
})

test('Échanges entre agents · le cycle autonome écrit de vrais messages des deux côtés, persistants après redémarrage', async () => {
  const f = fixture({ file: true })
  try {
    await f.cycle()
    const rows = f.DB.prepare('SELECT * FROM agent_messages ORDER BY id').all().results
    assert.ok(rows.length >= 2, 'au moins une demande et sa réponse générées par le cycle')
    for (const m of rows) {
      assert.ok(m.de && m.vers && m.de !== m.vers, 'expéditeur et destinataire réels')
      assert.ok(m.sujet && m.sujet.length > 3, 'sujet présent')
      assert.ok(m.contenu && m.contenu.length > 30, 'contenu construit à partir des données réelles')
      assert.ok(Number.isFinite(m.at), 'date réelle')
    }
    assert.ok(rows.some(m => m.tache), 'tâche liée')
    assert.ok(rows.some(m => m.zone), 'zone liée')
    assert.ok(rows.some(m => m.mesure), 'mesure liée')
    assert.ok(rows.some(m => m.reponse != null), 'réponse rattachée à la demande')
    const first = rows[0]
    const reply = rows.find(m => m.reponse === first.id)
    assert.ok(reply, 'réponse réelle à la première demande')
    assert.equal(reply.de, first.vers)
    assert.equal(reply.vers, first.de)
    // Le contenu cite les vrais acteurs et des chiffres réels lus en base, pas une phrase figée.
    const chars = (await f.getJson('/api/ville/personnages')).json.personnages
    const nameOf = id => chars.find(c => c.id === id)?.name
    assert.ok(first.contenu.includes(nameOf(first.de)) || first.contenu.includes(nameOf(first.vers)), 'noms réels dans le message')
    assert.match(first.contenu, /\d+/, 'compteurs réels dans le message')
    const s1 = (await f.getJson('/api/ville/agent?session=' + first.de)).json
    const s2 = (await f.getJson('/api/ville/agent?session=' + first.vers)).json
    const in1 = s1.timeline.find(x => x.type === 'collegue' && x.id === first.id)
    const in2 = s2.timeline.find(x => x.type === 'collegue' && x.id === first.id)
    assert.ok(in1 && in2, 'même échange visible dans les deux sessions')
    assert.equal(in1.body, first.contenu)
    assert.equal(in2.body, first.contenu)
    assert.ok(s1.timeline.some(x => x.type === 'collegue' && x.id === reply.id))
    assert.ok(s2.timeline.some(x => x.type === 'collegue' && x.id === reply.id))
    assert.equal(in1.side, 'agent')
    assert.equal(in2.side, 'peer')
    // Le bureau affiche la conversation en direct via l'API dédiée.
    const bureaux = (await f.getJson('/api/ville/organisation')).json.bureaux
    const bureau = bureaux.find(b => chars.find(c => c.id === first.de)?.office === b.id)
    assert.ok(bureau, 'bureau réel de l’expéditeur')
    const ex = (await f.getJson('/api/ville/agent/exchanges?bureau=' + encodeURIComponent(bureau.id))).json
    assert.ok(ex.ok)
    assert.ok(ex.echanges.some(x => x.id === first.id || x.id === reply.id), 'échange visible dans le bureau')
    // Un second cycle crée de nouveaux échanges réels, sans doublon du verrou précédent.
    const before = rows.length
    await f.cycle()
    const after = f.DB.prepare('SELECT COUNT(*) n FROM agent_messages').first().n
    assert.ok(after > before, 'le cycle suivant produit de nouveaux échanges')
    // Redémarrage : nouvelle connexion au même fichier, mêmes échanges des deux côtés.
    const DB2 = openDB(f.dbPath)
    const env2 = { DB: DB2, VILLE_MODEL: makeModel() }
    const r1 = (await f.getJson('/api/ville/agent?session=' + first.de, env2)).json
    const r2 = (await f.getJson('/api/ville/agent?session=' + first.vers, env2)).json
    assert.ok(r1.timeline.some(x => x.type === 'collegue' && x.id === first.id && x.body === first.contenu))
    assert.ok(r2.timeline.some(x => x.type === 'collegue' && x.id === first.id && x.body === first.contenu))
    assert.ok(r1.timeline.some(x => x.type === 'collegue' && x.id === reply.id))
  } finally { f.cleanup() }
})

test('Échanges entre agents · message réel, note du propriétaire, contrôle d’origine et reprise après redémarrage', async () => {
  const f = fixture({ file: true })
  try {
    const message = {
      action: 'message', de: 'taizi', vers: 'hubu', sujet: 'Demande de mesure réelle',
      contenu: 'Peux-tu confirmer la mesure de la zone IT:country ?', tache: 'mission:atlas:IT', zone: 'IT:country', mesure: '42 livraisons',
    }
    const bad = await f.postJson('/api/ville/agent', message, f.env, { 'x-city': '' })
    assert.equal(bad.status, 403)
    const self = await f.postJson('/api/ville/agent', { ...message, vers: 'taizi' })
    assert.equal(self.status, 400)
    const unknown = await f.postJson('/api/ville/agent', { ...message, vers: 'inconnu' })
    assert.equal(unknown.status, 404)
    const sent = await f.postJson('/api/ville/agent', message)
    assert.equal(sent.status, 200)
    assert.equal(sent.json.ok, true)
    const id = sent.json.message.id
    assert.ok(id > 0)
    const note = await f.postJson('/api/ville/agent', { action: 'note', session: 'hubu', text: 'Note réelle du propriétaire' })
    assert.equal(note.status, 200)
    const hubu = (await f.getJson('/api/ville/agent?session=hubu')).json
    const taizi = (await f.getJson('/api/ville/agent?session=taizi')).json
    for (const s of [hubu, taizi]) {
      const found = s.timeline.find(x => x.type === 'collegue' && x.id === id)
      assert.ok(found, 'message visible des deux côtés')
      assert.equal(found.sujet, message.sujet)
      assert.equal(found.body, message.contenu)
      assert.equal(found.tache, message.tache)
      assert.equal(found.zone, message.zone)
      assert.equal(found.mesure, message.mesure)
      assert.ok(Number.isFinite(found.at))
    }
    assert.equal(hubu.timeline.find(x => x.type === 'collegue' && x.id === id).side, 'peer')
    assert.equal(taizi.timeline.find(x => x.type === 'collegue' && x.id === id).side, 'agent')
    const noteItem = hubu.timeline.find(x => x.type === 'message' && x.kind === 'note' && x.body === 'Note réelle du propriétaire')
    assert.ok(noteItem && noteItem.side === 'owner', 'note du propriétaire dans la session')
    // Redémarrage : le message et la note restent lisibles.
    const DB2 = openDB(f.dbPath)
    const env2 = { DB: DB2, VILLE_MODEL: makeModel() }
    const again = (await f.getJson('/api/ville/agent?session=hubu', env2)).json
    assert.ok(again.timeline.some(x => x.type === 'collegue' && x.id === id && x.body === message.contenu))
    assert.ok(again.timeline.some(x => x.type === 'message' && x.kind === 'note'))
  } finally { f.cleanup() }
})

test('Écran agent · l’ordinateur plein écran est servi, branché sur la ville et les bureaux, avec zones tactiles 44 px', async () => {
  const DB = openDB()
  const get = async p => { const r = await worker.fetch(new Request('https://local' + p), { DB }); return { status: r.status, text: await r.text() } }
  const arch = await get('/src/archipelago.js')
  assert.equal(arch.status, 200)
  assert.match(arch.text, /from '\.\/computer\.js'/)
  assert.match(arch.text, /openAgentComputer\(String\(a\.charId\)\)/)
  assert.match(arch.text, /openAgentComputer\(String\(user\.agentId\)\)/)
  assert.match(arch.text, /data-computer="\$\{esc\(a\.id\)\}"/)
  assert.match(arch.text, /data-act="computer"/)
  assert.match(arch.text, /\/api\/ville\/agent\/exchanges/)
  assert.match(arch.text, /officeExchanges/)
  const mod = await get('/src/computer.js')
  assert.equal(mod.status, 200)
  const js = mod.text
  for (const pattern of [
    /export async function openAgentComputer/, /\/api\/ville\/agent\?session=/, /\/api\/ville\/agent\/navigation\?id=/,
    /Navigation inactive — cet agent n’a consulté aucune page/, /Navigation active/, /data-nav-full/, /Ouvrir en grand/,
    /data-visit-bureau/, /data-fiche="mission:/, /data-fiche="delivery:/, /data-fiche="zone:/,
    /Déposer une note/, /Demander à l’agent/, /\/api\/ville\/chat/, /setInterval\(/, /toLocaleTimeString\(/,
    /Empreinte SHA-256/, /Aucun rendu enregistré pour cette page/,
  ]) assert.match(js, pattern, 'ordinateur : ' + pattern)
  const css = (await get('/src/neighborhood.css')).text
  assert.match(css, /dialog#computer\{/)
  assert.match(css, /\.cmpBack,\.cmpComposeRow button,\.cmpTabs button,\.cmpFullBar button\{min-height:44px/)
  assert.match(css, /\.cmpChip\{[^}]*min-height:44px/)
  assert.match(css, /\.cmpHistory button\{[^}]*min-height:48px/)
  assert.match(css, /\.cmpBadge\.off/)
  assert.match(css, /@media\(max-width:800px\)\{[\s\S]*\.cmpGrid/)
  const html = (await get('/')).text
  assert.match(html, /archipelago\.js/)
})

test('Bureaux · navigation fiable avec historique et retour, pièces accessibles, rendu intérieur avec données réelles', async () => {
  const DB = openDB()
  const get = async p => { const r = await worker.fetch(new Request('https://local' + p), { DB }); return { status: r.status, text: await r.text() } }
  const arch = await get('/src/archipelago.js')
  assert.equal(arch.status, 200)
  const js = arch.text
  for (const pattern of [
    /function interiorHash\(name,j\)/, /function parseInteriorHash\(h\)/,
    /history\.pushState\(\{interior:name,room:j\},'',interiorHash\(name,j\)\)/,
    /history\.state\?\.interior\)\{history\.back\(\);return\}/, /function leaveInternal\(\)/,
    /addEventListener\('popstate',syncFromLocation\)/, /history\.replaceState\(null,'',location\.pathname\+location\.search\)/,
    /const roomsHtml=`<div class="roomGrid roomTabs">/, /data-room="\$\{j\}"/, /aria-pressed="\$\{j===room\}"/,
    /aria-label="Retour à la ville">← Ville</, /leaveInternal\(\)/,
    /function addRoomLabel\(x,z,title,sub,hue\)/, /const roomLabels=new T\.Group\(\)/, /roomLabels\.add\(mesh\)/,
    /for\(const group of \[screens,roomLabels\]\)/, /Poste libre/,
    /roomAgents\.slice\(0,4\)/, /Tâche '\+a\.task/, /a\.atText/, /light\.intensity=2\.8;sky\.intensity=2\.2/,
    /if\(location\.hash==='#production'\)\{history\.replaceState/, /else if\(parseInteriorHash\(location\.hash\)\)syncFromLocation\(\)/,
    /if\(t\.dataset\.door\)\{enter\(t\.dataset\.door\)/, /enter\(building,\+b\.dataset\.room\)/,
  ]) assert.match(js, pattern, 'bureaux : ' + pattern)
  const css = (await get('/src/neighborhood.css')).text
  assert.match(css, /#rooms \.roomGrid\{display:grid/)
  assert.match(css, /#rooms \.roomGrid button\{[^}]*min-height:48px/)
  assert.match(css, /#rooms #out\{min-height:44px/)
  assert.match(css, /@media\(max-width:800px\)\{[\s\S]*#rooms\{width:96%/)
})
