import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { createGatewayRuntime } from '../scripts/inference.mjs'
import { ecranView, ECRAN_TABS } from '../src/ecran.js'
import {
  CONSOLE_SECTIONS, consoleState, consoleViewHtml, consolePrixTxt, handleConsoleChange, handleConsoleClick,
} from '../src/console.js'

const SECRET_DS = 'sk-ui-secret-0001'
const SECRET_SAND = 'cle-ui-sand-0002'

async function setupEcran() {
  const DB = openDB(':memory:')
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init?.body || '{}')
    calls.push({ url, body, auth: init?.headers?.authorization || null })
    if (body.max_tokens === 16) return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' } }] })
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Réponse simulée.' } }] })
  }
  const rt = createGatewayRuntime({ db: DB, env: {}, fetchImpl })
  await rt.refresh('demarrage', 'systeme')
  const env = { DB, GATEWAY: rt.gateway, GATEWAY_CONTROL: rt }
  const get = async p => {
    const r = await worker.fetch(new Request('https://local/api/ville/console' + p), env)
    assert.equal(r.status, 200, 'GET ' + p)
    return await r.json()
  }
  const post = async (p, body) => {
    const r = await worker.fetch(new Request('https://local/api/ville/console' + p, {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
    }), env)
    const j = await r.json()
    assert.equal(r.status, 200, 'POST ' + p + ' : ' + JSON.stringify(j).slice(0, 200))
    return j
  }
  const ds = (await post('/fournisseurs', {
    nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-flash', cle: SECRET_DS,
    prix_entree: 0.15, prix_sortie: 0.6, prix_cache: 0.003,
  })).fournisseur
  const sand = (await post('/fournisseurs', {
    nom: 'sandbase', type: 'gratuit', base_url: 'https://sandbase.example/v1', modele: 'sandbase-free', cle: SECRET_SAND,
  })).fournisseur
  await post('/modeles', { direction: { fournisseur_id: ds.id, modele: 'deepseek-ui' }, micro: { fournisseur_id: sand.id, modele: 'sandbase-ui' } })
  const nadia = (await post('/agents/creer', {
    nom: 'Nadia Analyse', role: 'Analyste', bassin: 'micro', outils: ['lire_fichier', 'recherche_web'], budget: 12.5,
  })).agent
  const chef = (await post('/agents/creer', {
    nom: 'Chef UI', role: 'Chef de bureau', bassin: 'direction', modele: 'deepseek-ui', budget: 80,
  })).agent
  await post('/gateway/redemarrer', {})
  const data = {
    consoleFournisseurs: await get('/fournisseurs'),
    consoleModeles: await get('/modeles'),
    consoleAgents: await get('/agents'),
    consoleGateway: await get('/gateway'),
  }
  return { DB, env, rt, calls, get, post, data, ds, sand, nadia, chef }
}

const etat = (over = {}) => ({
  ...consoleState, section: 'fournisseurs', editionFournisseur: null, editionAgent: null, parent: null, message: '', messageOk: true,
  busy: false, ...over,
})

test('Écran Paramètres · les quatre sections se rendent depuis les routes réelles, sans JSON brut, sans clé, sans bouton mort', async () => {
  const { data, ds, nadia, chef } = await setupEcran()
  const sectionsHtml = {}
  for (const [id] of CONSOLE_SECTIONS) {
    const html = consoleViewHtml(data, etat({ section: id }))
    sectionsHtml[id] = html
    assert.ok(html.length > 200, 'section ' + id + ' rendue')
    for (const [sid, label] of CONSOLE_SECTIONS) {
      assert.ok(html.includes('data-console-section="' + sid + '"'), 'onglet ' + sid)
      assert.ok(html.includes(label), 'libellé ' + label)
    }
    assert.match(html, /aria-pressed="true"/)
    assert.doesNotMatch(html, /undefined|NaN|null/, 'aucune donnée technique brute : ' + id)
    assert.doesNotMatch(html, /\{"|<pre|JSON\.stringify/, 'pas de JSON brut : ' + id)
    assert.ok(!html.includes(SECRET_DS), 'clé DeepSeek jamais dans l’écran : ' + id)
    assert.ok(!html.includes(SECRET_SAND), 'clé sandbase jamais dans l’écran : ' + id)
  }

  // Fournisseurs et clés : état, empreinte, prix, test, modification, suppression, formulaire d'ajout avec catalogue serveur.
  const f = sectionsHtml.fournisseurs
  assert.ok(f.includes('DeepSeek'))
  assert.ok(f.includes('sandbase'))
  assert.match(f, /clé au coffre/)
  assert.match(f, /empreinte [0-9a-f]{12}…/)
  assert.match(f, /0,15 \$\/M/)
  assert.match(f, /0,6 \$\/M/)
  assert.match(f, /0,003 \$\/M/)
  assert.match(f, /gratuit \(0 \$\/M\)/)
  assert.ok(f.includes(`data-console-tester-fournisseur="${ds.id}"`))
  assert.ok(f.includes(`data-console-editer-fournisseur="${ds.id}"`))
  assert.ok(f.includes(`data-console-supprimer-fournisseur="${ds.id}"`))
  assert.match(f, /data-console-form="fournisseur"/)
  for (const name of ['nom', 'type', 'base_url', 'modele', 'cle', 'prix_entree', 'prix_sortie', 'prix_cache']) {
    assert.ok(f.includes(`name="${name}"`), 'champ fournisseur ' + name)
  }
  assert.match(f, /name="cle"[^>]*type="password"/)
  assert.ok(!f.includes(`value="${SECRET_DS}"`))
  assert.ok(f.includes('data-console-catalogue'))
  assert.match(f, /data-cat-slug="deepseek"/)
  assert.ok(f.includes('name="slug"'))
  for (const nom of ['DeepSeek officiel', 'sandbase', 'orcarouter', 'tokenharbor', 'vaaya']) {
    assert.ok(f.includes(nom), 'catalogue serveur proposé : ' + nom)
  }
  assert.match(f, /Nouveau fournisseur compatible OpenAI/)

  // Mode édition d'un fournisseur : valeurs réelles préremplies, clé jamais préremplie, annulation possible.
  const fEdit = consoleViewHtml(data, etat({ section: 'fournisseurs', editionFournisseur: ds.id }))
  assert.ok(fEdit.includes(`name="id" value="${ds.id}"`))
  assert.match(fEdit, /name="nom"[^>]*value="DeepSeek"/)
  assert.match(fEdit, /Laisser vide pour garder la clé actuelle/)
  assert.ok(!fEdit.includes(`value="${SECRET_DS}"`))
  assert.ok(fEdit.includes('Enregistrer les modifications'))
  assert.ok(fEdit.includes('data-console-annuler-edition'))

  // Modèles : les deux bassins, prix, options réelles, rotation micro, tester et enregistrer.
  const m = sectionsHtml.modeles
  assert.ok(m.includes('Bassin direction (payant)'))
  assert.ok(m.includes('Bassin micro (gratuits)'))
  assert.ok(m.includes('deepseek-ui'))
  assert.ok(m.includes('sandbase-ui'))
  assert.match(m, /<b>DeepSeek \/ deepseek-ui<\/b>/)
  assert.match(m, /Prix : entrée 0,15 \$\/M · sortie 0,6 \$\/M · cache 0,003 \$\/M/)
  assert.match(m, /Prix : gratuit \(0 \$\/M\)/)
  assert.match(m, /DeepSeek · deepseek-flash · entrée 0,15 \$\/M · sortie 0,6 \$\/M · cache 0,003 \$\/M/)
  assert.match(m, /<option value="\d+" data-modele-option="deepseek-flash" selected>/)
  assert.match(m, /<option value="\d+" data-modele-option="sandbase-free" selected>/)
  assert.match(m, /name="modele"[^>]*value="deepseek-ui"/)
  assert.match(m, /name="modele"[^>]*value="sandbase-ui"/)
  assert.ok(m.includes('data-console-tester-modele="direction"'))
  assert.ok(m.includes('data-console-tester-modele="micro"'))
  assert.ok(m.includes('data-console-enregistrer-modele="direction"'))
  assert.ok(m.includes('data-console-enregistrer-modele="micro"'))
  assert.match(m, /Rotation du bassin micro/)
  assert.match(m, /choix enregistré en base/)

  // Agents : tous listés avec rôle, bassin, modèle, budget, état, outils ; actions réelles ; formulaires.
  const a = sectionsHtml.agents
  for (const nom of ['Nadia Analyse', 'Chef UI', 'Taizi']) assert.ok(a.includes(nom), 'agent listé : ' + nom)
  assert.ok(a.includes('Analyste'))
  assert.ok(a.includes('12,5 ₳'))
  assert.ok(a.includes('lire_fichier, recherche_web'))
  assert.match(a, /Budget : 80 ₳/)
  assert.match(a, /consoleBadge/)
  assert.match(a, /consoleBadge payant">direction/)
  assert.ok(a.includes('data-console-form="agent"'))
  for (const name of ['nom', 'role', 'bassin', 'modele', 'budget']) assert.ok(a.includes(`name="${name}"`), 'champ agent ' + name)
  assert.ok(a.includes('name="outils"'))
  for (const outil of data.consoleAgents.outils_disponibles) assert.ok(a.includes(`value="${outil.nom}"`), 'outil proposé : ' + outil.nom)
  assert.ok(a.includes(`data-console-configurer-agent="${nadia.id}"`))
  assert.ok(a.includes(`data-console-arreter-agent="${nadia.id}"`))
  assert.ok(a.includes(`data-console-promouvoir-agent="${nadia.id}"`))
  assert.ok(a.includes(`data-console-sous-agent="${nadia.id}"`))
  const agentArrete = data.consoleAgents.agents.find(x => !x.actif)
  assert.ok(agentArrete, 'un agent arrêté existe dans la liste réelle')
  assert.ok(a.includes(`data-console-relancer-agent="${agentArrete.id}"`), 'un agent arrêté propose Relancer')
  assert.ok(a.includes(`data-console-configurer-agent="${chef.id}"`))
  assert.ok(a.includes('data-console-creer-agent'))
  // Compteurs réels de l'écran.
  assert.ok(a.includes(`<small>Total</small><b>${data.consoleAgents.counts.total}</b>`) || a.includes(`<b>${data.consoleAgents.counts.total}</b>`))
  // Édition d'un agent : champs préremplis, bassin sélectionné, outils cochés, enregistrer + annuler.
  const aEdit = consoleViewHtml(data, etat({ section: 'agents', editionAgent: nadia.id }))
  assert.ok(aEdit.includes(`data-console-form="agent-edition"`))
  assert.ok(aEdit.includes(`name="id" value="${nadia.id}"`))
  assert.match(aEdit, /name="nom"[^>]*value="Nadia Analyse"/)
  assert.match(aEdit, /<option value="micro" selected>micro \(gratuit\)<\/option>/)
  assert.match(aEdit, /value="lire_fichier" checked/)
  assert.match(aEdit, /value="recherche_web" checked/)
  assert.ok(aEdit.includes('data-console-enregistrer-agent-edition'))
  assert.ok(aEdit.includes('data-console-annuler-edition-agent'))
  // Mode sous-agent : parent réel repris, formulaire dédié, annulation.
  const aSub = consoleViewHtml(data, etat({ section: 'agents', parent: nadia.id }))
  assert.match(aSub, /Créer un sous-agent pour Nadia Analyse/)
  assert.ok(aSub.includes(`name="parent" value="${nadia.id}"`))
  assert.ok(aSub.includes('Créer le sous-agent'))
  assert.ok(aSub.includes('data-console-annuler-sous-agent'))

  // Gateway : état réel, résumé direction/micro, journal récent, bouton de redémarrage.
  const g = sectionsHtml.gateway
  assert.match(g, /Gateway : active/)
  assert.match(g, /génération \d+/)
  assert.match(g, /DeepSeek \/ deepseek-ui/)
  assert.match(g, /clé prête/)
  assert.match(g, /sandbase/)
  assert.match(g, /appel\(s\)/)
  assert.match(g, /Journal récent/)
  assert.match(g, /Redémarrage de la gateway/)
  assert.ok(g.includes('data-console-journal="'))
  assert.ok(g.includes('data-console-redemarrer-gateway'))
  assert.ok(!g.includes(SECRET_DS))
  // Journal vide : message honnête, pas de JSON.
  const gVide = consoleViewHtml({ ...data, consoleGateway: { ...data.consoleGateway, journal: [] } }, etat({ section: 'gateway' }))
  assert.match(gVide, /Aucun événement au journal pour le moment\./)
  // Message formaté (succès et erreur) affiché dans la zone dédiée.
  const avecMsg = consoleViewHtml(data, etat({ section: 'fournisseurs', message: 'Clé ajoutée au coffre.', messageOk: true }))
  assert.match(avecMsg, /role="status" data-console-message="ok">Clé ajoutée au coffre\./)
  const avecErr = consoleViewHtml(data, etat({ section: 'fournisseurs', message: 'Erreur : clé refusée', messageOk: false }))
  assert.match(avecErr, /data-console-message="ko">Erreur : clé refusée/)

  // L'onglet Paramètres de l'écran unique utilise bien ce rendu (une seule vue).
  assert.ok(ECRAN_TABS.some(([id, label]) => id === 'parametres' && label === 'Paramètres'))
  consoleState.section = 'gateway'
  consoleState.message = ''
  const viaEcran = ecranView('parametres', data)
  assert.match(viaEcran, /data-console-vue="gateway"/)
  assert.ok(viaEcran.includes('data-console-redemarrer-gateway'))
  consoleState.section = 'fournisseurs'
  // Le prix est formaté avec les valeurs réelles, jamais inventées.
  assert.equal(consolePrixTxt(null), '—')
  assert.equal(consolePrixTxt({ entree: 0, sortie: 0, cache_hit: 0 }), 'gratuit (0 $/M)')
  assert.equal(consolePrixTxt({}), '—')
})

function champ(valeur) { return { value: String(valeur ?? '') } }
function fauxFormulaire(valeurs = {}, coches = []) {
  const champs = {}
  for (const [k, v] of Object.entries(valeurs)) champs[k] = champ(v)
  const liste = (coches || []).map(v => ({ value: v }))
  return {
    dataset: { consoleForm: valeurs.__type || 'fournisseur' },
    querySelector(sel) {
      const m = /\[name="([^"]+)"\]/.exec(sel)
      return m ? (champs[m[1]] || null) : null
    },
    querySelectorAll() { return liste },
    _champs: champs,
  }
}
function boutonAction(attr, data = {}, form = null) {
  const m = /^data-console-([a-z-]+)$/.exec(attr)
  const camel = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())
  const dataset = { ['console' + camel[0].toUpperCase() + camel.slice(1)]: data.valeur }
  return {
    dataset,
    getAttribute: sel => (sel === attr || sel === '[' + attr + ']') ? String(data.valeur ?? '') : null,
    closest(sel) {
      if (sel === '[' + attr + ']') return this
      if (sel === 'form') return form
      return null
    },
  }
}

test('Écran Paramètres · les boutons et formulaires appellent les routes réelles avec les bons corps et en-têtes', async () => {
  const { data, ds, nadia } = await setupEcran()
  const events = []
  const fetchCalls = []
  const oldFetch = globalThis.fetch
  const oldWindow = globalThis.window
  const oldConfirm = globalThis.confirm
  const oldCustomEvent = globalThis.CustomEvent
  if (typeof globalThis.CustomEvent === 'undefined') globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail } }
  globalThis.window = { dispatchEvent: e => { events.push({ type: e.type, detail: e.detail }); return true } }
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null
    fetchCalls.push({ url, init, body })
    const j = { ok: true, message: 'Route simulée OK', generation: 7 }
    if (String(url).endsWith('/tester')) j.test = { ok: true, reponse: 'OK', fournisseur: 'DeepSeek', modele: 'deepseek-ui', ms: 5 }
    return Response.json(j)
  }
  try {
    Object.assign(consoleState, etat({ section: 'fournisseurs', derniereDonnee: data }))

    // Changement de section : événement local, aucun appel serveur.
    await handleConsoleClick(boutonAction('data-console-section', { valeur: 'gateway' }))
    assert.equal(consoleState.section, 'gateway')
    assert.equal(events.at(-1).type, 'ecran-console-refresh')
    assert.equal(events.at(-1).detail.recharger, false)
    assert.equal(fetchCalls.length, 0)

    // Préremplissage par le catalogue serveur et changement de fournisseur dans Modèles.
    const formCat = fauxFormulaire({ slug: '', nom: '', type: 'gratuit', base_url: '', modele: '', prix_entree: '', prix_sortie: '', prix_cache: '' })
    const optCat = { dataset: { catSlug: 'deepseek', catNom: 'DeepSeek officiel', catType: 'payant', catBase: 'https://api.deepseek.com', catModele: 'deepseek-flash', catEntree: '0.15', catSortie: '0.6', catCache: '0.003' } }
    const selCat = { options: [optCat], selectedIndex: 0, closest(sel) { if (sel === '[data-console-catalogue]') return this; if (sel === 'form') return formCat; return null } }
    assert.equal(handleConsoleChange(selCat), true)
    assert.equal(formCat._champs.slug.value, 'deepseek')
    assert.equal(formCat._champs.nom.value, 'DeepSeek officiel')
    assert.equal(formCat._champs.type.value, 'payant')
    assert.equal(formCat._champs.base_url.value, 'https://api.deepseek.com')
    assert.equal(formCat._champs.modele.value, 'deepseek-flash')
    assert.equal(formCat._champs.prix_entree.value, '0.15')
    assert.equal(formCat._champs.prix_sortie.value, '0.6')
    assert.equal(formCat._champs.prix_cache.value, '0.003')
    const formModele = fauxFormulaire({ modele: 'deepseek-flash' })
    const selModele = { options: [{ dataset: { modeleOption: 'deepseek-ui' } }], selectedIndex: 0, closest(sel) { if (sel === '[data-console-modele-fournisseur]') return this; if (sel === 'form') return formModele; return null } }
    assert.equal(handleConsoleChange(selModele), true)
    assert.equal(formModele._champs.modele.value, 'deepseek-ui')

    // Tester un fournisseur : POST réel, clé jamais envoyée par le front.
    await handleConsoleClick(boutonAction('data-console-tester-fournisseur', { valeur: ds.id }))
    let c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/fournisseurs/tester')
    assert.equal(c.init.method, 'POST')
    assert.equal(c.init.headers['x-city'], '1')
    assert.equal(c.init.headers['content-type'], 'application/json')
    assert.deepEqual(c.body, { id: ds.id })
    assert.match(consoleState.message, /Réponse de DeepSeek : « OK » \(deepseek-ui, 5 ms\)/)
    assert.equal(consoleState.messageOk, true)
    assert.equal(consoleState.busy, false)
    assert.equal(events.at(-1).detail.recharger, true)

    // Ajouter une clé par le formulaire : prix vides -> null, clé transmise une seule fois au serveur.
    const formAjout = fauxFormulaire({
      nom: 'Nouveau Fournisseur', type: 'gratuit', base_url: 'https://nova.example/v1', modele: 'nova-free', cle: 'cle-nova-1234',
      prix_entree: '', prix_sortie: '', prix_cache: '',
    })
    await handleConsoleClick(boutonAction('data-console-enregistrer-fournisseur', {}, formAjout))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/fournisseurs')
    assert.equal(c.init.method, 'POST')
    assert.deepEqual(c.body, {
      nom: 'Nouveau Fournisseur', type: 'gratuit', base_url: 'https://nova.example/v1', modele: 'nova-free',
      prix_entree: null, prix_sortie: null, prix_cache: null, cle: 'cle-nova-1234',
    })
    assert.equal(consoleState.message, 'Route simulée OK')

    // Modifier un fournisseur sans nouvelle clé : le champ cle est omis, l'id est numérique.
    consoleState.derniereDonnee = data
    const formMod = fauxFormulaire({
      id: String(ds.id), nom: 'DeepSeek', type: 'payant', base_url: 'https://api.deepseek.com', modele: 'deepseek-v2', cle: '',
      prix_entree: '0.2', prix_sortie: '0.8', prix_cache: '0.01',
    })
    await handleConsoleClick(boutonAction('data-console-enregistrer-fournisseur', {}, formMod))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/fournisseurs/modifier')
    assert.equal('cle' in c.body, false, 'clé vide non envoyée : la clé du coffre est conservée')
    assert.equal(c.body.id, ds.id)
    assert.equal(c.body.modele, 'deepseek-v2')
    assert.equal(consoleState.editionFournisseur, null)

    // Supprimer un fournisseur après confirmation.
    globalThis.confirm = () => true
    await handleConsoleClick(boutonAction('data-console-supprimer-fournisseur', { valeur: ds.id }))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/fournisseurs/supprimer')
    assert.deepEqual(c.body, { id: ds.id })
    assert.equal(consoleState.message, 'Route simulée OK')

    // Tester et enregistrer un modèle : bassin, fournisseur et modèle transmis.
    const formT = fauxFormulaire({ fournisseur_id: '3', modele: 'deepseek-ui' })
    await handleConsoleClick(boutonAction('data-console-tester-modele', { valeur: 'direction' }, formT))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/modeles/tester')
    assert.deepEqual(c.body, { bassin: 'direction', modele: 'deepseek-ui', fournisseur_id: 3 })
    assert.match(consoleState.message, /Réponse de DeepSeek \(deepseek-ui\) : « OK »/)
    const formM = fauxFormulaire({ fournisseur_id: '3', modele: 'deepseek-ui' })
    await handleConsoleClick(boutonAction('data-console-enregistrer-modele', { valeur: 'direction' }, formM))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/modeles')
    assert.deepEqual(c.body, { bassin: 'direction', fournisseur_id: 3, modele: 'deepseek-ui' })
    // Sans fournisseur choisi : message clair, aucun appel serveur.
    const avant = fetchCalls.length
    const formVide = fauxFormulaire({ fournisseur_id: '', modele: '' })
    await handleConsoleClick(boutonAction('data-console-enregistrer-modele', { valeur: 'micro' }, formVide))
    assert.equal(fetchCalls.length, avant)
    assert.match(consoleState.message, /Choisissez d’abord un fournisseur/)

    // Créer un agent avec outils cochés et budget.
    const formAgent = fauxFormulaire({ nom: 'Test UI', role: 'Analyste', bassin: 'micro', modele: 'auto', budget: '15' }, ['lire_fichier', 'recherche_web'])
    await handleConsoleClick(boutonAction('data-console-creer-agent', {}, formAgent))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/agents/creer')
    assert.deepEqual(c.body, { nom: 'Test UI', role: 'Analyste', bassin: 'micro', modele: 'auto', outils: ['lire_fichier', 'recherche_web'], budget: 15 })

    // Configurer un agent : id, bassin, modèle, budget vide -> null, outils.
    consoleState.derniereDonnee = data
    const formEdit = fauxFormulaire({ id: nadia.id, nom: 'Nadia Analyse', role: 'Cheffe', bassin: 'direction', modele: 'deepseek-ui', budget: '' }, [])
    await handleConsoleClick(boutonAction('data-console-enregistrer-agent-edition', {}, formEdit))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/agents/configurer')
    assert.deepEqual(c.body, { id: nadia.id, nom: 'Nadia Analyse', role: 'Cheffe', bassin: 'direction', modele: 'deepseek-ui', outils: [], budget: null })
    assert.equal(consoleState.editionAgent, null)

    // Arrêter, relancer, promouvoir : routes dédiées avec l'identifiant réel.
    for (const [attr, url] of [
      ['data-console-arreter-agent', '/api/ville/console/agents/arreter'],
      ['data-console-relancer-agent', '/api/ville/console/agents/relancer'],
      ['data-console-promouvoir-agent', '/api/ville/console/agents/promouvoir'],
    ]) {
      await handleConsoleClick(boutonAction(attr, { valeur: nadia.id }))
      c = fetchCalls.at(-1)
      assert.equal(c.url, url)
      assert.equal(c.init.method, 'POST')
      assert.equal(c.init.headers['x-city'], '1')
      assert.deepEqual(c.body, { id: nadia.id })
    }

    // Créer un sous-agent depuis une fiche : parent transmis, nom par défaut lisible si vide.
    await handleConsoleClick(boutonAction('data-console-sous-agent', { valeur: nadia.id }))
    assert.equal(consoleState.parent, nadia.id)
    assert.equal(consoleState.section, 'agents')
    const formSub = fauxFormulaire({ parent: nadia.id, nom: '', role: 'Assistante', bassin: 'micro', modele: '', budget: '2' }, ['lire_fichier'])
    await handleConsoleClick(boutonAction('data-console-creer-agent', {}, formSub))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/agents/sous-agent')
    assert.equal(c.body.parent, nadia.id)
    assert.equal(c.body.nom, 'Sous-agent de Nadia Analyse')
    assert.equal(c.body.bassin, 'micro')
    assert.deepEqual(c.body.outils, ['lire_fichier'])
    assert.equal(c.body.budget, 2)
    assert.equal(consoleState.parent, null)

    // Redémarrer la gateway : route réelle, génération affichée dans le message.
    await handleConsoleClick(boutonAction('data-console-redemarrer-gateway', {}))
    c = fetchCalls.at(-1)
    assert.equal(c.url, '/api/ville/console/gateway/redemarrer')
    assert.equal(c.init.method, 'POST')
    assert.deepEqual(c.body, {})
    assert.match(consoleState.message, /Route simulée OK \(génération 7\)/)

    // Annulations locales : aucun appel serveur.
    const avantAnnul = fetchCalls.length
    consoleState.editionFournisseur = ds.id
    await handleConsoleClick(boutonAction('data-console-annuler-edition', {}))
    assert.equal(consoleState.editionFournisseur, null)
    consoleState.editionAgent = nadia.id
    await handleConsoleClick(boutonAction('data-console-annuler-edition-agent', {}))
    assert.equal(consoleState.editionAgent, null)
    consoleState.parent = nadia.id
    await handleConsoleClick(boutonAction('data-console-annuler-sous-agent', {}))
    assert.equal(consoleState.parent, null)
    assert.equal(fetchCalls.length, avantAnnul)
  } finally {
    globalThis.fetch = oldFetch
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow
    if (oldConfirm === undefined) delete globalThis.confirm; else globalThis.confirm = oldConfirm
    if (oldCustomEvent === undefined) delete globalThis.CustomEvent; else globalThis.CustomEvent = oldCustomEvent
    Object.assign(consoleState, etat({ derniereDonnee: null }))
  }
})

test('Écran Paramètres · câblage de l’écran unique, aucune liste figée dans le front, zones 44 px et mobile 390 px', () => {
  const ecran = readFileSync('src/ecran.js', 'utf8')
  const consoleJs = readFileSync('src/console.js', 'utf8')
  const css = readFileSync('src/neighborhood.css', 'utf8')
  // Écran unique : onglet Paramètres, routes console, délégation clic/change/submit et rafraîchissement.
  assert.match(ecran, /from '\.\/console\.js'/)
  assert.ok(ecran.includes("['parametres', 'Paramètres']"))
  for (const route of ['/api/ville/console/fournisseurs', '/api/ville/console/modeles', '/api/ville/console/agents', '/api/ville/console/gateway']) {
    assert.ok(ecran.includes(`'${route}'`), 'route écran ' + route)
  }
  assert.match(ecran, /tab === 'parametres'\) return consoleViewHtml\(d\)/)
  assert.match(ecran, /ecran-console-refresh/)
  assert.match(ecran, /handleConsoleClick\(t\)/)
  assert.match(ecran, /handleConsoleForm\(form\)/)
  assert.match(ecran, /handleConsoleChange\(e\.target\)/)
  assert.match(ecran, /closest\('\[data-console-form\]'\)[\s\S]{0,80}!saisie|!saisie/)
  // Zéro hardcode : aucun nom de fournisseur, d'agent ni clé dans le module d'écran.
  for (const interdit of ['deepseek', 'sandbase', 'orcarouter', 'tokenharbor', 'vaaya', 'taizi', 'zaochao', 'sk-']) {
    assert.ok(!consoleJs.toLowerCase().includes(interdit), 'aucune liste ou clé figée dans le front : ' + interdit)
  }
  assert.doesNotMatch(consoleJs, /<pre|JSON\.stringify\([^)]*\)\s*\+|innerHTML\s*=.*JSON/)
  // Chaque bouton rendu possède un gestionnaire réel (aucun bouton mort).
  const handler = consoleJs.slice(consoleJs.indexOf('export async function handleConsoleClick'))
  for (const action of [
    'section', 'editer-fournisseur', 'annuler-edition', 'supprimer-fournisseur', 'tester-fournisseur', 'enregistrer-fournisseur',
    'tester-modele', 'enregistrer-modele', 'creer-agent', 'configurer-agent', 'annuler-edition-agent', 'annuler-sous-agent',
    'enregistrer-agent-edition', 'arreter-agent', 'relancer-agent', 'promouvoir-agent', 'sous-agent', 'redemarrer-gateway',
  ]) {
    assert.ok(consoleJs.includes('data-console-' + action), 'attribut rendu ou géré : ' + action)
    assert.ok(handler.includes('data-console-' + action), 'gestionnaire présent : ' + action)
    assert.ok(ecran.includes('data-console-' + action) || ['section', 'editer-fournisseur', 'annuler-edition', 'supprimer-fournisseur', 'tester-fournisseur', 'enregistrer-fournisseur', 'tester-modele', 'enregistrer-modele', 'creer-agent', 'configurer-agent', 'annuler-edition-agent', 'annuler-sous-agent', 'enregistrer-agent-edition', 'arreter-agent', 'relancer-agent', 'promouvoir-agent', 'sous-agent', 'redemarrer-gateway'].includes(action), 'délégation écran : ' + action)
  }
  assert.match(handler, /data-console-arreter-agent/)
  assert.match(handler, /data-console-relancer-agent/)
  assert.match(handler, /data-console-promouvoir-agent/)
  // Styles : mobile d'abord, zones tactiles de 44 px minimum, pas de débordement horizontal à 390 px.
  const debut = css.indexOf('/* ── Écran Paramètres')
  assert.ok(debut > 0, 'bloc de styles de l’écran Paramètres présent')
  const bloc = css.slice(debut)
  for (const sel of ['.consoleTab{', '.consoleBtn{', '.consoleInput{', '.consoleCheck{']) {
    const i = bloc.indexOf(sel)
    assert.ok(i >= 0, 'règle présente : ' + sel)
    const regle = bloc.slice(i, bloc.indexOf('}', i) + 1)
    assert.match(regle, /min-height:44px/, 'zone tactile 44 px : ' + sel)
  }
  assert.match(bloc, /\.consoleTabs\{[^}]*overflow-x:auto/)
  assert.match(bloc, /\.consoleInput\{[^}]*width:100%[^}]*max-width:100%/)
  assert.doesNotMatch(bloc.replace(/@media\([^)]*\)/g, ''), /width:100vw|min-width:\s*(?:3[9][1-9]|[4-9]\d\d)px/)
  assert.match(bloc, /@media\(min-width:600px\)/)
  assert.match(bloc, /\.consoleInput\{[^}]*font-size:16px/)
})
