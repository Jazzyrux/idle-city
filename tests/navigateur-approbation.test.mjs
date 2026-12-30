import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

function chromiumDisponible() {
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']) if (existsSync(p)) return true
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || (existsSync('/tmp/pw-browsers') ? '/tmp/pw-browsers' : join(homedir(), '.cache', 'ms-playwright'))
  try { return existsSync(cache) && readdirSync(cache).some(x => x.startsWith('chromium')) } catch { return false }
}

test('Navigateur headless réel · Playwright ouvre une page, exécute son script et en extrait un fait via la boucle d’outils', { skip: chromiumDisponible() ? false : 'Chromium absent de cette machine' }, async () => {
  if (existsSync('/tmp/pw-browsers')) process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/tmp/pw-browsers'
  const ancienLocal = process.env.IDLE_BROWSER_LOCAL
  process.env.IDLE_BROWSER_LOCAL = '1'
  const serveur = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><title>Page preuve navigateur</title></head><body>
      <h1>Idle City</h1><p>Texte statique</p>
      <div id="fait"></div>
      <script>document.getElementById('fait').textContent = 'Fait réel : ' + (6 * 7) + ' districts actifs';</script>
    </body></html>`)
  })
  await new Promise(resolve => serveur.listen(0, '127.0.0.1', resolve))
  const port = serveur.address().port
  const DB = openDB(':memory:')
  const appels = []
  let navigateurExecute = false
  const GATEWAY = async (profile, messages, options = {}) => {
    appels.push({ profile, messages, options })
    const outils = messages.filter(m => m.role === 'tool')
    if (!outils.length) return reponse({ content: '', tool_calls: [
      appel('n1', 'navigateur_ouvrir', { url: `http://127.0.0.1:${port}/`, selecteur: '#fait' }),
    ] })
    navigateurExecute = true
    return reponse({ content: 'Fait extrait par le navigateur : ' + String(outils.at(-1).content || '').replace(/\s+/g, ' ').trim() })
  }
  try {
    const r = await worker.fetch(new Request('https://local/api/ville/chat', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'person:taizi', text: 'Ouvre la page de preuve et extrais le fait affiché.' }),
    }), { DB, GATEWAY })
    const json = await r.json()
    assert.equal(r.status, 200, JSON.stringify(json).slice(0, 500))
    assert.equal(json.ok, true)
    assert.ok(navigateurExecute, 'le modèle a reçu le résultat réel de l’outil navigateur')
    assert.match(json.message.body, /Fait réel : 42 districts actifs/)
    assert.ok(appels[0].options.tools.some(t => t.function.name === 'navigateur_ouvrir'), 'l’outil navigateur est proposé au modèle')
    const outil = json.message.meta.tools.find(t => t.outil === 'navigateur_ouvrir')
    assert.ok(outil, 'trace outil navigateur présente')
    assert.equal(outil.ok, true, outil.resume)
    assert.match(outil.resume, /Page preuve navigateur/)
    const etape = DB.prepare("SELECT * FROM ville_openclaw_etapes WHERE outil='navigateur_ouvrir'").first()
    assert.ok(etape && Number(etape.ok) === 1 && etape.execution_id && etape.agent === 'taizi')
    assert.match(etape.sortie, /Fait réel : 42 districts actifs/)
  } finally {
    serveur.close()
    if (ancienLocal === undefined) delete process.env.IDLE_BROWSER_LOCAL
    else process.env.IDLE_BROWSER_LOCAL = ancienLocal
  }
})

test('Approbation · via le gateway HTTP, une commande sensible est refusée sans approbation, puis acceptée après décision', async () => {
  const DB = openDB(':memory:')
  let approbationId = 0
  const commande = `rm -f preuve-approbation-${process.pid}.txt`
  const fichier = join(process.cwd(), '.starnet-workspace', 'agents', 'taizi', `preuve-approbation-${process.pid}.txt`)
  mkdirSync(join(process.cwd(), '.starnet-workspace', 'agents', 'taizi'), { recursive: true })
  writeFileSync(fichier, 'preuve approbation')
  const appels = []
  const GATEWAY = async (profile, messages, options = {}) => {
    appels.push({ profile, messages, options })
    const outils = messages.filter(m => m.role === 'tool')
    if (!outils.length) {
      const args = approbationId ? { commande, approbation_id: approbationId } : { commande }
      return reponse({ content: '', tool_calls: [appel('a1', 'executer_commande', args)] })
    }
    return reponse({ content: 'Résultat commande : ' + String(outils.at(-1).content || '').split('\n').slice(0, 2).join(' ') })
  }
  const env = { DB, GATEWAY }
  const fetchPath = (path, { method = 'GET', body, headers = {} } = {}) => worker.fetch(new Request('https://local' + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), env)
  try {
    const creation = await fetchPath('/api/ville/openclaw/api/cles', { method: 'POST', headers: { 'x-city': '1' }, body: { label: 'Preuve approbation' } })
    const cleJson = await creation.json()
    assert.equal(creation.status, 200, JSON.stringify(cleJson).slice(0, 300))
    const cle = cleJson.cle
    const demander = async () => {
      const r = await fetchPath('/v1/chat/completions', {
        method: 'POST', headers: { authorization: 'Bearer ' + cle },
        body: { model: 'idle-city/taizi', messages: [{ role: 'user', content: 'Lance la commande sensible.' }] },
      })
      return { status: r.status, json: await r.json() }
    }

    // 1) Sans approbation : refus réel, demande en attente, fichier intact.
    const premier = await demander()
    assert.equal(premier.status, 200, JSON.stringify(premier.json).slice(0, 500))
    const outil1 = premier.json.idle_city.tools[0]
    assert.equal(outil1.outil, 'executer_commande')
    assert.equal(outil1.ok, false, 'la commande sensible est refusée sans approbation')
    assert.match(outil1.resume, /refusée sans approbation/i)
    assert.match(outil1.resume, /suppression/i)
    assert.ok(existsSync(fichier), 'la commande refusée n’a pas supprimé le fichier')
    const attente = DB.prepare("SELECT * FROM ville_approbations_sensibles WHERE action='commande_sensible' AND statut='en_attente' ORDER BY id DESC LIMIT 1").first()
    assert.ok(attente, 'une demande d’approbation en attente est créée')
    assert.equal(attente.agent, 'taizi')
    assert.equal(attente.danger, 'commande')
    assert.match(attente.motif, /Commande sensible/)
    assert.equal(JSON.parse(attente.payload).commande, commande)
    assert.match(outil1.resume, new RegExp('n°' + attente.id))

    // 2) Décision d'approbation par la baie réelle (route HTTP).
    const decision = await fetchPath('/api/ville/approbations/decider', {
      method: 'POST', headers: { 'x-city': '1' },
      body: { id: attente.id, decision: 'approuver', par: 'jules' },
    })
    const decisionJson = await decision.json()
    assert.equal(decision.status, 200, JSON.stringify(decisionJson).slice(0, 400))
    assert.equal(decisionJson.ok, true)
    assert.equal(decisionJson.annulee, false)
    assert.equal(decisionJson.approbation.statut, 'executee')
    assert.equal(decisionJson.resultat.type, 'commande_sensible')
    assert.equal(decisionJson.resultat.autorisee, true)
    approbationId = attente.id

    // 3) Avec l'approbation accordée : la même commande par le gateway s'exécute réellement.
    const second = await demander()
    assert.equal(second.status, 200, JSON.stringify(second.json).slice(0, 500))
    const outil2 = second.json.idle_city.tools[0]
    assert.equal(outil2.outil, 'executer_commande')
    assert.equal(outil2.ok, true, outil2.resume)
    assert.match(outil2.resume, /code 0/)
    assert.equal(existsSync(fichier), false, 'la commande approuvée a réellement supprimé le fichier')
    const etape2 = DB.prepare("SELECT * FROM ville_openclaw_etapes WHERE outil='executer_commande' AND ok=1 ORDER BY id DESC LIMIT 1").first()
    assert.ok(etape2 && etape2.execution_id && etape2.agent === 'taizi')
    const journal = DB.prepare("SELECT * FROM ville_autonomie_decisions WHERE categorie='approbation' AND cible=?").bind('approbation:' + attente.id).first()
    assert.ok(journal, 'la décision est tracée au journal autonome')
    assert.equal(appels.length, 4, 'deux tours de modèle par appel gateway (outil puis réponse finale)')
  } finally {
    rmSync(fichier, { force: true })
  }
})

test('Écran de preuve · lignes de convoyage et préférences d’agent réelles, sans bouton mort', async () => {
  const DB = openDB(':memory:')
  const env = { DB }
  await worker.fetch(new Request('https://local/api/ville/droits'), env)
  const hooks = globalThis.__villeBacklogTestHooks
  assert.ok(hooks?.villeBacklogActionnables && hooks?.villeBacklogExecuterTache)
  const taches = await hooks.villeBacklogActionnables(DB)
  for (const verif of ['t4_convoyages', 't4_espace_travail']) {
    const t = taches.find(x => x.verif === verif)
    assert.ok(t, 'tâche réelle du cahier : ' + verif)
    const r = await hooks.villeBacklogExecuterTache(DB, env, t, { at: Date.now() })
    assert.equal(r.ok, true, verif + ' : ' + (r.motif || '') + ' ' + JSON.stringify(r.preuve || {}).slice(0, 300))
    assert.ok(r.outbox?.id, 'preuve OUTBOX réelle pour ' + verif)
  }
  const droits = await (await worker.fetch(new Request('https://local/api/ville/droits'), env)).json()
  assert.equal(droits.convoyages.length, 1, 'une ligne de convoyage réelle en base')
  const ligne = droits.convoyages[0]
  assert.equal(ligne.code, 'convoyage:cahier')
  assert.equal(ligne.essai.ok, true, 'essai réel réussi')
  assert.ok(ligne.essai.essai.taches > 0 && ligne.essai.essai.agents > 0, 'mesures réelles de l’essai')
  assert.ok(ligne.etapes.length > 0, 'étapes réelles de la ligne')
  assert.ok(droits.preferencesAgents.length >= 1, 'préférences d’agent réelles en base')
  const pref = droits.preferencesAgents[0]
  assert.ok(pref.agent && pref.consignes && pref.fuseau && pref.heure_locale, 'champs réels de préférences')
  const outbox = await (await worker.fetch(new Request('https://local/api/ville/outbox?limit=80'), env)).json()
  const html = piecesOverviewHtml(droits, outbox)
  assert.match(html, /id="ecranConvoyages"/)
  assert.match(html, new RegExp('data-convoyage="' + ligne.id + '" data-essai="reussi"'))
  assert.match(html, /essai réussi/)
  assert.match(html, new RegExp('data-preference-agent="' + pref.agent + '"'))
  assert.ok(html.includes('fuseau ' + pref.fuseau))
  assert.ok(html.includes(pref.heure_locale))
  // Les deux écrans de preuve sont purement lisibles : aucun bouton sans action.
  const debut = html.indexOf('id="ecranConvoyages"')
  const fin = html.indexOf('</section>', html.indexOf('id="ecranPreferencesAgent"'))
  assert.ok(debut > 0 && fin > debut, 'sections présentes dans l’onglet Production')
  const bloc = html.slice(debut, fin)
  assert.ok(bloc.includes('data-convoyage=') && bloc.includes('data-preference-agent='))
  assert.equal(/<button\b/.test(bloc), false, 'aucun bouton mort dans les écrans de preuve')
  // 390 px : les sections vivent dans le panneau unique, styles mobiles déjà en place.
  const css = readFileSync('src/neighborhood.css', 'utf8')
  assert.ok(css.includes('@media(max-width:600px)') && css.includes('#piecesBody'), 'styles mobiles du panneau Production présents')
})
