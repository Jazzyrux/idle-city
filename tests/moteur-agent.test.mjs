// Moteur d'agent OpenClaw : sessions isolées par conversation, mémoire active avec
// provenance/tâche/livraison + recherche par sens + suppression, délégation réelle
// journalisée avec coût et rendue visible à l'écran.
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const reponse = (message, model = 'mock-openclaw') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

function fixture(GATEWAY) {
  const DB = openDB(':memory:')
  const env = { DB, ...(GATEWAY ? { GATEWAY } : {}) }
  const post = async (path, body = {}) => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), env)
    return { status: r.status, json: await r.json().catch(() => ({})) }
  }
  const get = async path => {
    const r = await worker.fetch(new Request('https://local/api/ville' + path), env)
    return { status: r.status, json: await r.json().catch(() => ({})) }
  }
  return { DB, env, post, get }
}

test('Moteur OpenClaw · deux conversations du même agent ont deux sessions, deux contextes et deux mémoires isolés', async () => {
  const prompts = []
  const GATEWAY = async (profile, messages, options = {}) => {
    const prompt = String(messages[0]?.content || '')
    prompts.push({ session: options.session, prompt })
    const outil = messages.find(m => m.role === 'tool')
    const actuel = (/Message du propriétaire : ([\s\S]*)$/.exec(prompt) || [])[1] || prompt
    if (/RappelAlpha/.test(actuel)) {
      const souvenir = /\[souvenir (oc-\d+)\] ([^|\n]+)/.exec(prompt)
      return reponse({ content: souvenir ? `D’après le souvenir ${souvenir[1]} : ${souvenir[2].trim()}` : 'Réponse réelle du fil.' })
    }
    if (/ActionAlpha/.test(actuel) && !outil) return reponse({ content: '', tool_calls: [appel('ma1', 'memoire_ecrire', { texte: 'Le code du projet Alpha est ALPHA-777.' })] })
    if (/ActionAlpha/.test(actuel) && outil) return reponse({ content: 'Souvenir du fil Alpha enregistré.' })
    return reponse({ content: 'Réponse réelle du fil.' })
  }
  const f = fixture(GATEWAY)
  try {
    const a1 = await f.post('/openclaw/webchat', { agent: 'taizi', thread: 'fil-alpha', text: 'ActionAlpha : retiens le code ALPHA-777 pour ce fil.' })
    assert.equal(a1.status, 200, JSON.stringify(a1.json).slice(0, 400))
    assert.equal(a1.json.ok, true)
    assert.equal(a1.json.session, 'ville-taizi-fil-alpha')
    assert.equal(a1.json.conversation, 'fil-alpha')
    assert.equal(a1.json.channel, 'person:taizi:fil-alpha')

    const b1 = await f.post('/openclaw/webchat', { agent: 'taizi', thread: 'fil-beta', text: 'RappelAlpha : quel est le code du projet Alpha ?' })
    assert.equal(b1.status, 200, JSON.stringify(b1.json).slice(0, 400))
    assert.equal(b1.json.ok, true)
    assert.equal(b1.json.session, 'ville-taizi-fil-beta')
    assert.equal(b1.json.channel, 'person:taizi:fil-beta')

    const promptBeta = prompts.find(p => p.session === 'ville-taizi-fil-beta')?.prompt || ''
    assert.ok(promptBeta, 'prompt du fil bêta tracé')
    assert.doesNotMatch(promptBeta, /ALPHA-777|ActionAlpha/, 'aucun contexte du fil Alpha dans le fil bêta')
    assert.doesNotMatch(promptBeta, /\[souvenir /, 'aucun souvenir du fil Alpha rappelé dans le fil bêta')
    assert.equal(b1.json.message.meta.memoire_lue.length, 0, 'mémoire du fil Alpha non relue dans le fil bêta')

    // Retour dans le fil Alpha : la mémoire de CE fil est relue et citée parce qu'elle répond à la question.
    const a2 = await f.post('/openclaw/webchat', { agent: 'taizi', thread: 'fil-alpha', text: 'RappelAlpha : quel est le code du projet Alpha ?' })
    assert.equal(a2.status, 200, JSON.stringify(a2.json).slice(0, 400))
    assert.equal(a2.json.ok, true)
    const refsLus = a2.json.message.meta.memoire_lue.filter(r => /^oc-\d+$/.test(r))
    assert.ok(refsLus.length >= 1, 'souvenir du fil Alpha relu dans le fil Alpha')
    const cites = a2.json.message.meta.memoire_citee
    assert.ok(cites.length >= 1 && cites.every(c => refsLus.includes(c)), 'souvenir cité car utile à la réponse')
    assert.match(a2.json.message.body, new RegExp(cites[0]))
    assert.match(a2.json.message.body, /ALPHA-777/)
    const promptAlpha2 = prompts.filter(p => p.session === 'ville-taizi-fil-alpha').at(-1)?.prompt || ''
    for (const ref of refsLus) assert.match(promptAlpha2, new RegExp('\\[souvenir ' + ref + '\\]'))
    assert.match(promptAlpha2, /ALPHA-777/)

    // Les fils sont séparés en base : aucun message de l'un n'apparaît dans l'autre.
    const msgAlpha = (await f.get('/messages?channel=person:taizi:fil-alpha')).json.messages
    const msgBeta = (await f.get('/messages?channel=person:taizi:fil-beta')).json.messages
    assert.ok(msgAlpha.every(m => !/fil-beta/.test(String(m.body))), 'fil Alpha sans message bêta')
    assert.ok(msgBeta.every(m => !/ALPHA-777|ActionAlpha/.test(String(m.body))), 'fil bêta sans message Alpha')
    assert.equal((await f.get('/messages?channel=person:taizi')).json.messages.length, 0, 'aucun mélange dans le canal par défaut')

    // Écran : les deux sessions sont listées avec agent, dernier message, modèle et coût.
    const sessions = f.DB.prepare('SELECT * FROM ville_openclaw_sessions WHERE agent=? ORDER BY id').bind('taizi').all().results
    const sAlpha = sessions.find(s => s.id === 'ville-taizi-fil-alpha')
    const sBeta = sessions.find(s => s.id === 'ville-taizi-fil-beta')
    assert.ok(sAlpha && sBeta, 'deux lignes de session distinctes')
    assert.equal(sAlpha.conversation, 'fil-alpha')
    assert.equal(sBeta.conversation, 'fil-beta')
    assert.equal(sAlpha.modele, 'mock-openclaw')
    assert.equal(sBeta.modele, 'mock-openclaw')
    assert.ok(Number.isFinite(Number(sAlpha.cout)) && Number.isFinite(Number(sBeta.cout)), 'coût numérique mesuré pour chaque session')
    assert.match(String(sAlpha.dernier_message), /D’après le souvenir oc-\d+ : Le code du projet Alpha est ALPHA-777/)
    assert.match(String(sAlpha.dernier_message), /ALPHA-777/)
    assert.match(String(sBeta.dernier_message), /Réponse réelle du fil/)
    const prod = piecesOverviewHtml((await f.get('/droits')).json, { items: [], total: 0 })
    for (const s of [sAlpha, sBeta]) {
      assert.match(prod, new RegExp('data-openclaw-session="' + s.id + '"'))
      assert.match(prod, new RegExp('data-openclaw-session-conversation[^>]*>[^<]*Conversation : ' + s.conversation))
      assert.match(prod, new RegExp('data-openclaw-session-modele="' + s.modele + '"'))
      assert.match(prod, /Dernier message :/)
      assert.match(prod, /coût /)
    }
    const memAlpha = f.DB.prepare("SELECT * FROM ville_openclaw_memoire WHERE agent='taizi' AND session='ville-taizi-fil-alpha'").all().results
    assert.ok(memAlpha.length >= 1, 'au moins un souvenir réel écrit dans le fil Alpha')
    const memOutil = memAlpha.find(m => /memoire_ecrire/.test(String(m.provenance)))
    assert.ok(memOutil, 'souvenir écrit par l’outil memoire_ecrire')
    assert.match(memOutil.provenance, /^session:ville-taizi-fil-alpha · tâche:— · livraison:—/)
    assert.match(memOutil.contenu, /ALPHA-777/)
    assert.ok(memAlpha.every(m => m.session === 'ville-taizi-fil-alpha'), 'tous les souvenirs du fil restent scopés au fil Alpha')
    assert.equal(f.DB.prepare("SELECT COUNT(*) n FROM ville_openclaw_memoire WHERE agent='taizi' AND session='ville-taizi-fil-beta'").first().n, 0, 'aucun souvenir dans le fil bêta')
  } finally { f.GATEWAY = null }
})

test('Moteur OpenClaw · mémoire active : provenance réelle session/tâche/livraison, recherche par sens, écran et suppression', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    f.DB.prepare('INSERT INTO ville_edict_taches(id,titre,ordre,etat,auteur,cree,maj) VALUES(?,?,?,?,?,?,?)')
      .bind(5001, 'Tâche preuve mémoire', 'Mesurer le budget réel', 'terminee', 'test', now - 1000, now).run()
    f.DB.prepare('INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(6001, 'budget', 'analyses', 300, '₳', now, 'test-preuve', 'analyses', 'libu', 5001, 'preuve.txt', now).run()

    const run = await f.post('/openclaw/executer', {
      agent: 'taizi', question: 'Retiens que le budget restant du bureau des analyses est de 300 ₳.',
      outils: ['observations'], memoire: true, canal: 'preuve', session: 'sess-preuve-mem', tache: 5001, livraison: 6001,
    })
    assert.equal(run.status, 200, JSON.stringify(run.json).slice(0, 400))
    assert.equal(run.json.ok, true)
    assert.ok(run.json.memoire_ecrite?.id, 'souvenir réel écrit')
    const ecrit = f.DB.prepare('SELECT * FROM ville_openclaw_memoire WHERE id=?').bind(run.json.memoire_ecrite.id).first()
    assert.equal(ecrit.session, 'sess-preuve-mem')
    assert.equal(Number(ecrit.tache), 5001, 'tâche réelle conservée comme provenance')
    assert.equal(Number(ecrit.livraison), 6001, 'livraison réelle conservée comme provenance')
    assert.match(ecrit.provenance, /^session:sess-preuve-mem · tâche:5001 · livraison:6001/)
    assert.match(ecrit.contenu, /budget restant du bureau des analyses est de 300/)

    // Une provenance inventée n'est jamais retenue : la base réelle fait foi.
    const faux = await f.post('/openclaw/executer', {
      agent: 'taizi', question: 'Retiens un fait avec provenance inventée.', outils: ['observations'], memoire: true, canal: 'preuve', session: 'sess-preuve-faux', tache: 999999, livraison: 888888,
    })
    assert.equal(faux.status, 200)
    const ecritFaux = f.DB.prepare('SELECT * FROM ville_openclaw_memoire WHERE id=?').bind(faux.json.memoire_ecrite.id).first()
    assert.equal(ecritFaux.tache, null)
    assert.equal(ecritFaux.livraison, null)
    assert.match(ecritFaux.provenance, /^session:sess-preuve-faux · tâche:— · livraison:—/)

    // Un autre souvenir sans rapport réel.
    const autre = await f.post('/openclaw/executer', {
      agent: 'taizi', question: 'Retiens que le serveur réel est MARS-5.', outils: ['observations'], memoire: true, canal: 'preuve', session: 'sess-autre-mem',
    })
    assert.equal(autre.status, 200)
    assert.equal(autre.json.ok, true)

    // Recherche par le sens : « combien d'argent reste dans les caisses » retrouve le budget.
    const recherche = (await f.get('/openclaw/memoire?agent=taizi&q=' + encodeURIComponent('combien d’argent reste dans les caisses ?'))).json
    assert.equal(recherche.ok, true)
    assert.equal(recherche.recherche, 'sens')
    assert.ok(recherche.memoire.some(m => m.id === ecrit.id), 'recherche par sens retrouve le souvenir budget')
    assert.ok(!recherche.memoire.some(m => m.id === autre.json.memoire_ecrite.id), 'le souvenir hors sujet n’est pas retourné')
    assert.ok(recherche.memoire.every(m => typeof m.pertinence === 'number' && m.pertinence >= 1), 'pertinence calculée réelle')

    // Écran : souvenir réel listé avec provenance session/tâche/livraison et bouton de suppression.
    const prod = piecesOverviewHtml((await f.get('/droits')).json, { items: [], total: 0 })
    assert.match(prod, /Mémoire active · provenance et suppression/)
    assert.match(prod, new RegExp('data-openclaw-memoire="' + ecrit.id + '"'))
    assert.match(prod, new RegExp('data-openclaw-memoire-tache="5001"'))
    assert.match(prod, new RegExp('data-openclaw-memoire-livraison="6001"'))
    assert.match(prod, new RegExp('data-openclaw-memoire-supprimer="' + ecrit.id + '"'))
    assert.match(prod, /Session sess-preuve-mem · tâche 5001 · livraison 6001/)

    // Suppression réelle : le souvenir disparaît de la base, de l'API et de l'écran.
    const suppr = await f.post('/openclaw/memoire/supprimer', { id: ecrit.id })
    assert.equal(suppr.status, 200, JSON.stringify(suppr.json))
    assert.equal(suppr.json.ok, true)
    assert.equal(suppr.json.supprime, true)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_openclaw_memoire WHERE id=?').bind(ecrit.id).first().n, 0)
    const apresVue = (await f.get('/openclaw/memoire?agent=taizi')).json
    assert.ok(!apresVue.memoire.some(m => m.id === ecrit.id), 'souvenir supprimé absent de la liste')
    const prodApres = piecesOverviewHtml((await f.get('/droits')).json, { items: [], total: 0 })
    assert.doesNotMatch(prodApres, new RegExp('data-openclaw-memoire="' + ecrit.id + '"'))
    const inconnu = await f.post('/openclaw/memoire/supprimer', { id: ecrit.id })
    assert.equal(inconnu.status, 404, 'suppression répétée refusée proprement')
  } finally {}
})

test('Moteur OpenClaw · sous-agent : contexte séparé, résultat rendu au parent, journal réel avec tâche et coût à l’écran', async () => {
  const vus = []
  const GATEWAY = async (profile, messages, options = {}) => {
    const prompt = String(messages[0]?.content || '')
    vus.push({ session: options.session, prompt })
    if (prompt.startsWith('Tu es Taizi')) {
      const outil = messages.find(m => m.role === 'tool')
      if (!outil) return reponse({ content: '', tool_calls: [appel('d1', 'sous_agent', { mission: 'Vérifie la version réelle du projet.', agent: 'gongbu' })] })
      return reponse({ content: 'Rapport du sous-agent utilisé : ' + String(outil.content).slice(0, 200) })
    }
    if (!messages.some(m => m.role === 'tool')) return reponse({ content: '', tool_calls: [appel('s1', 'lire_fichier', { chemin: 'package.json' })] })
    const lu = messages.find(m => m.role === 'tool')?.content || ''
    return reponse({ content: 'Version vérifiée : ' + (JSON.parse(lu).version || 'inconnue') })
  }
  const f = fixture(GATEWAY)
  try {
    const now = Date.now()
    f.DB.prepare('INSERT INTO ville_edict_taches(id,titre,ordre,etat,auteur,cree,maj) VALUES(?,?,?,?,?,?,?)')
      .bind(7001, 'Tâche délégation', 'Vérifier la version réelle', 'en_cours', 'test', now - 1000, now).run()
    const r = await f.post('/chat', { channel: 'person:taizi', text: 'Demande à Gongbu de vérifier la version réelle du projet.', tache: 7001 })
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 500))
    assert.equal(r.json.ok, true)
    assert.match(r.json.message.body, /Version vérifiée : 0\.1\.0/, 'le parent utilise le résultat rendu par le sous-agent')
    const row = f.DB.prepare('SELECT * FROM ville_openclaw_delegations ORDER BY id DESC LIMIT 1').first()
    assert.ok(row, 'délégation réelle journalisée')
    assert.equal(row.parent, 'taizi')
    assert.equal(row.enfant, 'gongbu')
    assert.equal(row.session_parent, 'ville-taizi')
    assert.match(row.session_enfant, /^sous-taizi-gongbu-\d+$/)
    assert.equal(Number(row.tache), 7001)
    assert.match(row.mission, /Vérifie la version réelle/)
    assert.match(row.resultat, /Version vérifiée : 0\.1\.0/)
    assert.equal(row.statut, 'termine')
    assert.ok(row.cout !== null && Number.isFinite(Number(row.cout)) && Number(row.cout) >= 0, 'coût réel numérique')
    assert.ok(row.execution_enfant_id, 'exécution modèle enfant enregistrée pour le coût')
    const exEnfant = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(row.execution_enfant_id).first()
    assert.equal(exEnfant.kind, 'modele')
    assert.equal(exEnfant.personnage, 'gongbu')
    assert.equal(JSON.parse(exEnfant.input).parent, 'taizi')
    const enfantPrompt = vus.find(v => /^sous-taizi-gongbu-/.test(String(v.session)))?.prompt || ''
    assert.ok(enfantPrompt.startsWith('Tu es Gongbu'), 'contexte système propre au sous-agent')
    assert.doesNotMatch(enfantPrompt, /Demande à Gongbu/, 'historique du parent non transmis au sous-agent')
    assert.doesNotMatch(enfantPrompt, /Rapport du sous-agent/, 'aucun mélange parent/enfant')
    const sEnfant = f.DB.prepare('SELECT * FROM ville_openclaw_sessions WHERE id=?').bind(row.session_enfant).first()
    assert.ok(sEnfant, 'session propre du sous-agent persistée')
    assert.equal(sEnfant.agent, 'gongbu')

    const prod = piecesOverviewHtml((await f.get('/droits')).json, { items: [], total: 0 })
    assert.match(prod, /Sous-agents · journal réel des délégations/)
    assert.match(prod, new RegExp('data-openclaw-delegation="' + row.id + '"'))
    assert.match(prod, /Délégation n°\d+ · Taizi → Gongbu/)
    assert.match(prod, /Parent taizi \(session ville-taizi\) → enfant gongbu \(session sous-taizi-gongbu-\d+\) · tâche 7001 · coût /)
    assert.match(prod, /Résultat rendu au parent : Version vérifiée : 0\.1\.0/)
  } finally {}
})
