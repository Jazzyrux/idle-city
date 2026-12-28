import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { ecranView } from '../src/ecran.js'
import { activiteViewHtml } from '../src/activite.js'

const CAHIER = readFileSync(new URL('../docs/ordre-taizi-cahier-2026-12-28.md', import.meta.url), 'utf8')
const ROOT = new URL('..', import.meta.url)

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'idle-cahier-'))
  const previous = process.env.IDLE_ATLAS_DIR
  process.env.IDLE_ATLAS_DIR = dir
  const DB = openDB()
  const env = { DB }
  const request = (path, body, method = body === undefined ? 'GET' : 'POST') => worker.fetch(new Request('https://local/api/ville' + path, {
    method, headers: { 'x-city': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }), env)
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
  return { DB, env, request, getJson, cleanup }
}

async function waitTask(getJson, id) {
  for (let i = 0; i < 100; i++) {
    const data = await getJson('/edict/taches?id=' + id)
    const t = data.taches.find(x => x.id === id)
    if (t && ['attribuee', 'bloquee', 'terminee'].includes(t.etat)) return t
    await new Promise(r => setTimeout(r, 30))
  }
  throw new Error('tâche ' + id + ' non traitée')
}

test('Cahier · l’ordre réel est reçu en entier, découpé en 6 lots et attribué aux ministères', async () => {
  const f = fixture()
  try {
    assert.ok(CAHIER.length > 6000, 'cahier complet (titre, consignes, to-do 0..5, exigence de Jules)')
    for (const needle of ['### 0. Écosystème autonome', '### 1. Hiérarchie du travail', '### 2. StarNet', '### 3. OpenClaw', '### 4. Ce que ça devient dans la ville', '### 5. Jeu, mobile, preuves', 'NOUVELLE EXIGENCE DE JULES']) {
      assert.ok(CAHIER.includes(needle), 'texte remis à Taizi : ' + needle)
    }
    const r = await f.request('/edict/ordre', { text: CAHIER })
    assert.equal(r.status, 200)
    const res = await r.json()
    assert.equal(res.ok, true)
    assert.equal(res.cahier, true)
    assert.equal(res.etat, 'recue')
    assert.ok(res.tache > 0)
    assert.match(res.message.body, /Cahier des charges reçu en entier/)
    const raw = f.DB.prepare('SELECT * FROM ville_edict_taches WHERE id=?').bind(res.tache).first()
    assert.equal(raw.etat, 'recue')
    assert.equal(raw.ordre, CAHIER.trim(), 'texte intégral conservé en base, sans troncature')
    assert.equal(raw.auteur, 'proprietaire')
    assert.ok(raw.titre.includes('cahier des charges'), 'titre lu dans le heading : ' + raw.titre)

    const t = await waitTask(f.getJson, res.tache)
    assert.equal(t.etat, 'attribuee')
    assert.equal(t.revue, 'approuve')
    assert.equal(t.plan.length, 6, 'six lots, un par ministère actif')
    const roles = t.plan.map(p => p.role)
    assert.deepEqual([...roles].sort(), ['bingbu', 'gongbu', 'hubu', 'libu', 'libu_hr', 'xingbu'])
    assert.equal(new Set(roles).size, 6)
    assert.deepEqual(t.plan.map(p => p.lot), [0, 1, 2, 3, 4, 5])
    const equipe = await f.getJson('/organisation')
    assert.ok(equipe.bureaux.length >= 5)
    const attendus = {
      0: ['libu_hr', 'Les agents se gèrent seuls'],
      1: ['hubu', "Objectif d'ensemble"],
      2: ['gongbu', 'Pièce = équipe aux droits bornés'],
      3: ['bingbu', 'Canaux cœur'],
      4: ['libu', 'Bureau = room'],
      5: ['xingbu', 'Économie réelle'],
    }
    for (const p of t.plan) {
      const [role, extrait] = attendus[p.lot]
      assert.equal(p.role, role, 'métier du lot ' + p.lot)
      assert.equal(p.etat, 'attribue')
      assert.equal(p.cahier, true)
      assert.ok(p.bureau, 'bureau réel du lot ' + p.lot)
      assert.ok(p.titre.startsWith('Lot ' + p.lot + ' · '), p.titre)
      assert.ok(p.points.length > 0, 'points du cahier lot ' + p.lot)
      assert.ok(p.points.every(x => !/^\[\s*\]/.test(x)), 'cases à cocher retirées des points')
      assert.ok(p.objectif && p.livrable, 'objectif et livrable du lot ' + p.lot)
      assert.ok(p.texte.includes(extrait), 'texte réel du cahier dans le lot ' + p.lot)
      assert.ok(p.attribue > 0, 'date d’attribution du lot ' + p.lot)
    }
    const actions = t.trace.map(x => x.action)
    for (const a of ['reception', 'lecture', 'planification', 'decoupage', 'approbation', 'distribution', 'restitution']) {
      assert.ok(actions.includes(a), 'trace : ' + a)
    }
    assert.ok(t.trace.filter(x => x.action === 'attribution').length === 6, 'une attribution tracée par ministère')
    assert.ok(actions.indexOf('reception') < actions.indexOf('decoupage'))
    assert.ok(actions.indexOf('decoupage') < actions.indexOf('distribution'))
    assert.ok(actions.indexOf('distribution') < actions.indexOf('restitution'))
    const apres = f.DB.prepare('SELECT distribution,resultats,etat FROM ville_edict_taches WHERE id=?').bind(res.tache).first()
    assert.deepEqual(JSON.parse(apres.distribution || '[]'), roles)
    assert.equal(JSON.parse(apres.resultats || '[]').length, 6, 'un résultat attribué par ministère')
    assert.match(t.rapport, /Cahier découpé en 6 lot\(s\) et attribué aux ministères/)
    assert.match(t.revue_motif, /Découpage conforme : 6 lot\(s\)/)

    // Anti-doublon : le même cahier n'est pas recréé une seconde fois.
    const again = await (await f.request('/edict/ordre', { text: CAHIER })).json()
    assert.equal(again.ok, true)
    assert.equal(again.deja, true)
    assert.equal(again.tache, res.tache)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_taches').first().n, 1)
  } finally { f.cleanup() }
})

test('Activité · le cahier, les trois natures, les productions et l’écran sont exposés sans champ inventé', async () => {
  const f = fixture()
  try {
    const res = await (await f.request('/edict/ordre', { text: CAHIER })).json()
    const t = await waitTask(f.getJson, res.tache)
    const equipe = await f.getJson('/organisation')
    const bureauAnalyses = equipe.bureaux.find(b => b.id === 'analyses')
    assert.ok(bureauAnalyses)

    // Travail planifié réel : une routine de la ville (ville_taches) sur un agent actif.
    const now = Date.now()
    f.DB.prepare('INSERT INTO ville_taches(personnage,title,every_minutes,status,due,created) VALUES(?,?,?,?,?,?)')
      .bind('cartographe', 'Routine de veille ATLAS', 60, 'pending', now + 60000, now).run()
    // Travail missionné réel issu du cahier : une tâche d'agent rattachée à l'ordre.
    f.DB.prepare('INSERT INTO ville_taches_agents(ordre,agent,bureau,titre,objectif,etat,zone,source,mesures,livrable,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(res.tache, 'cartographe', 'analyses', 'Lot 0 · Écosystème autonome (exécution)', 'Mettre en place les RH autonomes.', 'en_cours', JSON.stringify({ code: 'IT', label: 'Italie' }), 'istat', JSON.stringify([{ unite: 'pharmacies', valeur: 772 }]), 'Note publiée dans l’OUTBOX', now, now).run()
    // Travail spontané réel : un échange direct d'un agent hors ordre (exécution chat).
    f.DB.prepare('INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)')
      .bind('jarvis', 'chat', 'chat', JSON.stringify({ question: 'Peux-tu vérifier les sources disponibles ?' }), 'Oui, les sources publiques sont accessibles.', 1, now + 1000, 120).run()
    // Quart de nuit réel : décision d'audit de xingbu.
    f.DB.prepare("INSERT INTO ville_autonomie_decisions(cycle,at,acteur,acteur_nom,categorie,bureau,action,cible,cible_label,motif,statut) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(null, now + 2000, 'xingbu', 'Xingbu', 'mesure', 'nuit', 'auditer', 'tache:' + res.tache, 'Tâche n°' + res.tache, 'Journal de nuit : contrôle des livraisons closes.', 'appliquee').run()
    // Production liée réelle : une livraison sourcée sur une zone du catalogue.
    const liv = f.DB.prepare("INSERT INTO ville_livraisons(id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,tache_agent,fichier,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    liv.bind('cahier-liv-1', 'sante', JSON.stringify({ code: 'IT', label: 'Italie', country: 'IT', type: 'country' }), 772, 'pharmacies', new Date(now).toISOString(),
      JSON.stringify({ key: 'istat', name: 'ISTAT', url: 'https://www.istat.it/' }), 'analyses', 'cartographe', res.tache, 1, 'data/atlas/idle-it/sante.json', now + 3000).run()

    const act = await f.getJson('/edict/activite')
    assert.equal(act.ok, true)
    assert.ok(act.cahier, 'cahier exposé dans la vue activité')
    assert.equal(act.cahier.id, res.tache)
    assert.equal(act.cahier.etat, 'attribuee')
    assert.equal(act.cahier.texte, CAHIER.trim(), 'texte entier lisible depuis l’API')
    assert.equal(act.cahier.parts.length, 6)
    assert.ok(act.cahier.recu_at && act.cahier.decoupe_at && act.cahier.attribue_at, 'les trois étapes sont datées')
    assert.ok(act.cahier.recu_at <= act.cahier.decoupe_at && act.cahier.decoupe_at <= act.cahier.attribue_at, 'reçu → découpé → attribué')
    for (const p of act.cahier.parts) {
      assert.ok(p.role && p.agent_nom && p.bureau && p.bureau_label && p.titre && p.texte && p.points.length > 0 && p.etat === 'attribue')
    }
    // Les trois natures sont présentes à partir de données réelles, pas de tableau écrit en dur.
    for (const nature of ['missionne', 'planifie', 'spontane']) {
      assert.ok(act.counts.parNature[nature] >= 1, 'nature réelle présente : ' + nature)
      assert.ok(act.travail.some(i => i.nature === nature), 'item de nature ' + nature)
      assert.ok(act.natures[nature].label && act.natures[nature].aide)
    }
    assert.ok(act.travail.some(i => i.nature === 'planifie' && i.source === 'routine' && i.quoi === 'Routine de veille ATLAS'), 'routine planifiée réelle')
    assert.ok(act.travail.some(i => i.nature === 'planifie' && i.source === 'quart_nuit'), 'quart de nuit réel')
    assert.ok(act.travail.some(i => i.nature === 'spontane' && i.quoi.includes('vérifier les sources')), 'travail spontané réel')
    const ordre = act.travail.find(i => i.id === 'ordre:' + res.tache)
    assert.ok(ordre && ordre.cahier && ordre.equipe === 'equipe', 'cahier missionné en équipe')
    assert.equal(ordre.pour_qui, 'Jules')
    assert.deepEqual(ordre.distribution.sort(), ['bingbu', 'gongbu', 'hubu', 'libu', 'libu_hr', 'xingbu'])
    assert.ok(ordre.agents.length >= 4, 'agents réels du cahier listés')
    const prod = act.travail.filter(i => i.production_count > 0)
    assert.ok(prod.some(i => i.id === 'ordre:' + res.tache), 'production liée à l’ordre')
    assert.ok(act.derniereLivraison && act.derniereLivraison.id === 'cahier-liv-1', 'dernière livraison réelle')
    assert.equal(act.derniereLivraison.value, 772)
    assert.ok(act.equipe && Array.isArray(act.equipe.actifs) && act.equipe.actifs.length >= 10, 'équipe réelle exposée')

    // Chaque item dit qui, quoi, pour qui, depuis quand, où ça en est, production liée (ou « — »).
    for (const it of act.travail) {
      assert.ok(it.qui && it.quoi && it.pour_qui && it.etat_label && it.equipe_label && Array.isArray(it.production))
      assert.ok(Number.isFinite(it.depuis), 'date réelle pour ' + it.id)
      assert.ok(it.nature_label && it.nature_aide)
    }

    // Rendu de l'onglet Activité et de la barre live, sans JSON brut ni champ inventé.
    const data = { activite: act, taches: { ok: true, taches: [t] } }
    const html = ecranView('activite', data)
    assert.ok(html.length > 1000)
    assert.ok(html.includes('cahier des charges et to-do'), 'titre du cahier affiché')
    assert.ok(html.includes('Reçu') && html.includes('Découpé') && html.includes('Attribué'), 'timeline affichée')
    assert.ok(html.includes('data-ordre-part="0"') && html.includes('data-ordre-part="5"'), 'parts des ministères cliquables')
    assert.ok(html.includes('Missionné') && html.includes('Planifié') && html.includes('Spontané'), 'trois natures reconnaissables')
    assert.ok(html.includes('Routine de veille ATLAS'), 'routine visible')
    assert.ok(html.includes('772'), 'production liée visible')
    assert.doesNotMatch(html, /undefined|NaN|\[object Object\]|\{\s*"/, 'pas de JSON brut ni de valeur inventée')
    const part = ecranView('activite', data, { ordre: { id: res.tache, part: '0' }, nature: 'tous' })
    assert.ok(part.includes('Lot 0') && part.includes('libu_hr') && part.includes('Les agents se gèrent seuls'), 'détail de la part 0 avec son texte')
    assert.ok(part.includes('data-ordre-back'), 'retour depuis la part')
    const full = ecranView('activite', data, { ordre: { id: res.tache, part: null }, nature: 'tous' })
    assert.ok(full.includes('Lire l’ordre entier') && full.includes('Part des ministères'), 'texte entier et parts consultables')
    const empty = ecranView('activite', null)
    assert.ok(empty.length > 100 && empty.includes('—'))
    assert.doesNotMatch(empty, /undefined|NaN|\[object Object\]/)
    // Filtre par nature : seuls les items de la nature demandée restent.
    const plan = ecranView('activite', data, { nature: 'planifie' })
    assert.ok(plan.includes('Routine de veille ATLAS'))
    assert.ok(!plan.includes('Oui, les sources publiques sont accessibles.'), 'le travail spontané est hors du filtre planifié')
    assert.ok(plan.includes('Routine de veille ATLAS'), 'la routine reste dans le filtre planifié')
    // Barre live : rendu dédié sans spoiler de valeurs inventées.
    const live = activiteViewHtml(act, { live: true })
    assert.ok(live.includes('Missionné') || live.includes('activité'))
    assert.doesNotMatch(live, /undefined|NaN|\[object Object\]/)

    // La barre live et le script sont réellement câblés dans la page et les styles.
    const index = readFileSync(new URL('index.html', ROOT), 'utf8')
    assert.ok(index.includes('id="activiteLive"'), 'barre live présente dans la page')
    assert.ok(index.includes('/src/activite.js'), 'script activité chargé')
    const css = readFileSync(new URL('src/neighborhood.css', ROOT), 'utf8')
    assert.ok(css.includes('#activiteLive') && css.includes('@media(max-width:600px)'), 'barre live stylée et responsive 390 px')
    const ecranJs = readFileSync(new URL('src/ecran.js', ROOT), 'utf8')
    for (const tab of ['activite', 'Activité']) assert.ok(ecranJs.includes(tab))
    for (const handler of ['dataset.ordrePart', 'data-ordre-back', 'data-ordre-open', 'data-activite-nature', 'activite-refresh']) {
      assert.ok(ecranJs.includes(handler), 'interaction câblée : ' + handler)
    }
    const activiteJs = readFileSync(new URL('src/activite.js', ROOT), 'utf8')
    assert.ok(activiteJs.includes('initActiviteLive') && activiteJs.includes('/api/ville/edict/activite'), 'barre live alimentée par la vraie route')
    assert.ok(activiteJs.includes('6000') || activiteJs.includes('setInterval'), 'rafraîchissement périodique')
  } finally { f.cleanup() }
})
