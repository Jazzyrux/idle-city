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
  for (let i = 0; i < 200; i++) {
    const data = await getJson('/edict/taches?id=' + id)
    const t = data.taches.find(x => x.id === id)
    if (t && ['terminee', 'bloquee'].includes(t.etat)) return t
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
    assert.equal(t.etat, 'terminee', 'le cahier attribué est exécuté par les ministères puis terminé')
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
      assert.equal(p.etat, 'livre', 'lot livré par son ministère : ' + p.lot)
      assert.equal(p.cahier, true)
      assert.ok(p.bureau, 'bureau réel du lot ' + p.lot)
      assert.ok(p.titre.startsWith('Lot ' + p.lot + ' · '), p.titre)
      assert.ok(p.points.length > 0, 'points du cahier lot ' + p.lot)
      assert.ok(p.points.every(x => !/^\[\s*\]/.test(x)), 'cases à cocher retirées des points')
      assert.ok(p.objectif && p.livrable, 'objectif et livrable du lot ' + p.lot)
      assert.ok(p.texte.includes(extrait), 'texte réel du cahier dans le lot ' + p.lot)
      assert.ok(p.attribue > 0 && p.debut >= p.attribue && p.livre_at >= p.debut, 'états datés attribue → en_cours → livre lot ' + p.lot)
      assert.ok(p.tache_id > 0, 'tâche réelle créée pour le lot ' + p.lot)
      assert.equal(p.livraison_id, `cahier-${res.tache}-lot-${p.lot}`)
      assert.ok(p.fichier && p.outbox_id > 0, 'fichier OUTBOX du lot ' + p.lot)
      assert.ok(p.produit.includes('Dossier de mise en œuvre'), 'ce qui a été produit est nommé')
      assert.deepEqual((p.historique || []).map(h => h.etat), ['attribue', 'en_cours', 'livre'], 'historique réel des états du lot ' + p.lot)
    }
    const actions = t.trace.map(x => x.action)
    for (const a of ['reception', 'lecture', 'planification', 'decoupage', 'approbation', 'distribution', 'restitution', 'execution', 'livraison', 'rapport']) {
      assert.ok(actions.includes(a), 'trace : ' + a)
    }
    assert.equal(t.trace.filter(x => x.action === 'attribution').length, 6, 'une attribution tracée par ministère')
    assert.equal(t.trace.filter(x => x.action === 'execution').length, 6, 'une prise en charge réelle par lot')
    assert.equal(t.trace.filter(x => x.action === 'livraison').length, 6, 'une livraison tracée par lot')
    assert.ok(actions.indexOf('reception') < actions.indexOf('decoupage'))
    assert.ok(actions.indexOf('decoupage') < actions.indexOf('distribution'))
    assert.ok(actions.indexOf('attribution') < actions.indexOf('execution'))
    assert.ok(actions.indexOf('execution') < actions.indexOf('livraison'))
    assert.ok(actions.indexOf('livraison') < actions.indexOf('rapport'))

    // Une tâche réelle par lot, avec la consigne et le texte du cahier issus du plan.
    const taches = f.DB.prepare('SELECT * FROM ville_taches_agents WHERE ordre=? ORDER BY id').bind(res.tache).all().results
    assert.equal(taches.length, 6, 'six tâches réelles, une par lot')
    for (const task of taches) {
      const lot = t.plan.find(p => p.role === task.agent)
      assert.ok(lot && lot.cahier, 'tâche rattachée à un lot : ' + task.id)
      assert.equal(task.titre, lot.titre)
      assert.equal(task.bureau, lot.bureau)
      assert.equal(task.etat, 'terminee')
      assert.equal(Number(task.id), lot.tache_id)
      assert.ok(task.objectif.includes(lot.consigne), 'consigne du plan dans la tâche ' + task.id)
      assert.ok(task.objectif.includes(lot.texte.slice(0, 300)), 'texte du cahier dans la tâche ' + task.id)
      assert.deepEqual(JSON.parse(task.livraison || '[]'), [lot.livraison_id])
    }

    // Une livraison réelle par lot dans ville_livraisons, liée à l'agent, au bureau et au lot.
    const livs = f.DB.prepare('SELECT * FROM ville_livraisons WHERE tache=? ORDER BY id').bind(res.tache).all().results
    assert.equal(livs.length, 6, 'six livraisons réelles')
    for (const liv of livs) {
      const lot = t.plan.find(p => p.lot === Number(String(liv.id).split('-').pop()))
      assert.ok(lot, 'livraison liée à un lot : ' + liv.id)
      assert.equal(liv.agent, lot.role)
      assert.equal(liv.bureau, lot.bureau)
      assert.equal(Number(liv.tache_agent), lot.tache_id)
      assert.equal(liv.theme, 'cahier')
      assert.equal(liv.valeur, 1)
      assert.equal(liv.unite, 'dossier de lot (OUTBOX)')
      assert.doesNotMatch(liv.unite, /exécutions|agents|robots|tâches/i, 'aucun compteur recyclé')
      assert.equal(liv.fichier, lot.fichier)
      const zone = JSON.parse(liv.zone)
      assert.ok(zone.label.includes('Lot ' + lot.lot), 'zone = lot réel')
      assert.ok(!zone.country, 'la livraison ne prétend pas mesurer un pays')
      const src = JSON.parse(liv.source)
      assert.equal(src.dataset, 'cahier des charges')
      assert.equal(src.file, liv.fichier)
      const cont = JSON.parse(liv.contenu)
      assert.equal(cont.kind, 'dossier-lot')
      assert.equal(cont.lot, lot.lot)
      assert.equal(cont.outbox_id, lot.outbox_id)
      assert.equal(cont.fichier, liv.fichier)
      assert.equal(cont.ou_lire.fichier_outbox, liv.fichier)
      assert.ok(cont.ou_lire.ecran.includes('Activité'))
      assert.ok(cont.produit.includes('Dossier de mise en œuvre'))
    }
    // Le fichier OUTBOX est réellement lisible et dit ce qui a été produit et où le lire.
    const rFile = await f.request('/outbox/fichier?id=' + t.plan[0].outbox_id)
    assert.equal(rFile.status, 200)
    const doc = await rFile.text()
    assert.ok(doc.includes('Ce qui a été produit') && doc.includes('Dossier de mise en œuvre'))
    assert.ok(doc.includes('Les agents se gèrent seuls'), 'texte du cahier conservé dans le fichier')
    assert.ok(doc.includes('Où lire ce dossier') && doc.includes(t.plan[0].fichier))

    const apres = f.DB.prepare('SELECT distribution,resultats,etat FROM ville_edict_taches WHERE id=?').bind(res.tache).first()
    assert.deepEqual(JSON.parse(apres.distribution || '[]'), roles)
    const resFin = JSON.parse(apres.resultats || '[]')
    assert.equal(resFin.length, 6, 'un résultat par ministère')
    assert.ok(resFin.every(r => r.etat === 'livre' && r.ok === true && r.livraisons.length === 1 && r.fichier), 'résultats réels des six lots')
    assert.match(t.rapport, /Cahier découpé en 6 lot\(s\) et attribué aux ministères/)
    assert.match(t.rapport, /6\/6 lot\(s\) livré\(s\)/)
    assert.match(t.revue_motif, /Découpage conforme : 6 lot\(s\)/)

    // Anti-doublon : le même cahier n'est pas recréé ni réexécuté une seconde fois.
    const again = await (await f.request('/edict/ordre', { text: CAHIER })).json()
    assert.equal(again.ok, true)
    assert.equal(again.deja, true)
    assert.equal(again.tache, res.tache)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_edict_taches').first().n, 1)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_taches_agents').first().n, 6, 'aucune tâche rejouée')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons').first().n, 6, 'aucune livraison rejouée')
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
    assert.equal(act.cahier.etat, 'terminee')
    assert.equal(act.cahier.texte, CAHIER.trim(), 'texte entier lisible depuis l’API')
    assert.equal(act.cahier.parts.length, 6)
    assert.ok(act.cahier.recu_at && act.cahier.decoupe_at && act.cahier.attribue_at, 'les trois étapes sont datées')
    assert.ok(act.cahier.recu_at <= act.cahier.decoupe_at && act.cahier.decoupe_at <= act.cahier.attribue_at, 'reçu → découpé → attribué')
    for (const p of act.cahier.parts) {
      assert.ok(p.role && p.agent_nom && p.bureau && p.bureau_label && p.titre && p.texte && p.points.length > 0)
      assert.equal(p.etat, 'livre')
      assert.equal(p.etat_brut, 'livre')
      assert.equal(p.etat_label, 'Livré')
      assert.equal(p.bloque, false)
      assert.ok(p.tache_id > 0 && p.livraison_id && p.outbox_id > 0 && p.fichier)
      assert.ok(p.produit && p.livre_at > 0 && p.livre_at_iso && p.depuis_iso, 'date serveur du lot ' + p.lot)
      assert.ok(p.qui && p.historique.length === 3)
    }
    assert.equal(act.cahier.lots.livre, 6)
    assert.equal(act.cahier.lots.bloque, 0)
    assert.ok(act.cahier.seuil_immobilite_ms > 0)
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
    assert.ok(html.includes('data-lot-etat="livre"') && html.includes('Livré le') && html.includes('Ouvrir le fichier OUTBOX'), 'état réel du lot et accès OUTBOX sans clic')
    assert.ok(html.includes('Dossier de mise en œuvre') && html.includes('cahier-'), 'ce qui est livré et où le lire')
    assert.ok(html.includes('datetime="') && html.includes('title="Horodatage serveur : '), 'horodatage serveur conservé dans les données/attributs')
    assert.ok(html.includes('Missionné') && html.includes('Planifié') && html.includes('Spontané'), 'trois natures reconnaissables')
    assert.ok(html.includes('Routine de veille ATLAS'), 'routine visible')
    assert.ok(html.includes('772'), 'production liée visible')
    assert.doesNotMatch(html, /undefined|NaN|\[object Object\]|\{\s*"/, 'pas de JSON brut ni de valeur inventée')
    const part = ecranView('activite', data, { ordre: { id: res.tache, part: '0' }, nature: 'tous' })
    assert.ok(part.includes('Lot 0') && part.includes('libu_hr') && part.includes('Les agents se gèrent seuls'), 'détail de la part 0 avec son texte')
    assert.ok(part.includes('Livré le') && part.includes('Ouvrir le fichier OUTBOX') && part.includes('Fiche de la livraison'), 'détail de la part avec livraison réelle')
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

test('Cahier · un ministère déjà occupé bloque son lot avec un motif daté, les autres lots sont livrés', async () => {
  const f = fixture()
  try {
    const now = Date.now()
    // Un autre travail tient déjà libu_hr : une seule tâche active par agent.
    f.DB.prepare("INSERT INTO ville_taches_agents(ordre,agent,bureau,titre,objectif,etat,zone,source,mesures,livrable,cree,maj) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(null, 'libu_hr', 'mairie', 'Tâche en cours ailleurs', 'Travail déjà en cours.', 'en_cours',
        JSON.stringify({ key: 'ZZ:autre:1', type: 'lot', scope: 'lot', code: 'autre-1', label: 'Autre' }), 'source-existante', JSON.stringify(['mesure existante']), 'Travail existant', now, now).run()
    const res = await (await f.request('/edict/ordre', { text: CAHIER })).json()
    const t = await waitTask(f.getJson, res.tache)
    assert.equal(t.etat, 'terminee', 'les autres lots livrés terminent le cahier')
    const p0 = t.plan.find(p => p.lot === 0)
    assert.equal(p0.etat, 'bloque', 'lot 0 bloqué par la tâche active de libu_hr')
    assert.ok(p0.bloque_at > 0, 'date de blocage conservée')
    assert.match(p0.motif, /déjà occupé/, 'motif lisible : ' + p0.motif)
    assert.ok(!p0.tache_id, 'aucune tâche créée pour le lot bloqué')
    assert.ok(t.plan.filter(p => p.lot !== 0).every(p => p.etat === 'livre'), 'les cinq autres lots sont livrés')
    const traceB = t.trace.find(x => x.role === 'libu_hr' && x.action === 'blocage')
    assert.ok(traceB && traceB.ok === 0 && /bloqué le/.test(traceB.detail), 'trace de blocage datée')
    const tasks = f.DB.prepare('SELECT * FROM ville_taches_agents WHERE ordre=?').bind(res.tache).all().results
    assert.equal(tasks.length, 5, 'une tâche par lot livré, aucune pour le lot bloqué')
    const livs = f.DB.prepare('SELECT * FROM ville_livraisons WHERE tache=?').bind(res.tache).all().results
    assert.equal(livs.length, 5)
    assert.ok(!livs.some(l => l.agent === 'libu_hr'), 'aucune livraison inventée pour le lot bloqué')
    assert.match(t.rapport, /5\/6 lot\(s\) livré\(s\), 1 bloqué\(s\)/)
    assert.match(t.rapport, new RegExp(p0.motif.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

    const act = await f.getJson('/edict/activite')
    const part = act.cahier.parts.find(p => p.lot === 0)
    assert.equal(part.etat, 'bloque')
    assert.equal(part.bloque_auto, false, 'blocage réel, pas seulement par immobilité')
    assert.ok(part.bloque_at > 0 && part.bloque_at_iso && part.motif.includes('déjà occupé'))
    assert.equal(act.cahier.lots.bloque, 1)
    assert.equal(act.cahier.lots.livre, 5)
    assert.ok(act.bloques.some(it => it.id === 'ordre:' + res.tache), 'le cahier bloqué apparaît dans ce qui est bloqué')
    const html = ecranView('activite', { activite: act, taches: { ok: true, taches: [t] } })
    assert.ok(html.includes('data-lot-etat="bloque"') && html.includes('Bloqué le') && html.includes('déjà occupé'))
    assert.ok(html.includes('datetime="' + part.bloque_at_iso + '"'), 'date serveur du blocage dans la balise')
  } finally { f.cleanup() }
})

test('Activité · un lot sans mouvement au-delà du seuil apparaît bloqué avec sa date, sans écriture en base', async () => {
  const f = fixture()
  try {
    const res = await (await f.request('/edict/ordre', { text: CAHIER })).json()
    const t = await waitTask(f.getJson, res.tache)
    const old = Date.now() - 60 * 60 * 1000
    const plan = t.plan.map((p, i) => i === 0 ? {
      ...p, etat: 'attribue', attribue: old, maj: old, debut: null, fin: null, livre_at: null,
      tache_id: null, tache_agent: null, livraison_id: null, fichier: null, outbox_id: null, produit: null, resume: null,
      motif: null, historique: [{ etat: 'attribue', at: old }],
    } : p)
    f.DB.prepare('UPDATE ville_edict_taches SET plan=?,etat=?,maj=? WHERE id=?').bind(JSON.stringify(plan), 'attribuee', old, res.tache).run()
    const H = globalThis.__villeOrchTestHooks
    const now = Date.now()
    const vue = await H.villeActiviteVue(f.DB, { now })
    const p0 = vue.cahier.parts.find(p => p.lot === 0)
    assert.equal(p0.etat_brut, 'attribue', 'état brut conservé dans les données')
    assert.equal(p0.etat, 'bloque', 'lot immobile présenté comme bloqué')
    assert.equal(p0.etat_label, 'Bloqué')
    assert.equal(p0.bloque, true)
    assert.equal(p0.bloque_auto, true)
    assert.equal(p0.bloque_at, old + 15 * 60 * 1000, 'date du blocage = dernier mouvement + seuil')
    assert.ok(p0.bloque_at_iso && /Aucun mouvement depuis/.test(p0.motif))
    assert.ok(p0.immobile_ms >= 59 * 60 * 1000)
    assert.ok(vue.bloques.some(it => it.id === 'ordre:' + res.tache), 'cahier listé dans ce qui est bloqué')
    assert.equal(vue.cahier.lots.bloque, 1)
    const html = ecranView('activite', { activite: vue, taches: { ok: true, taches: [{ ...t, plan }] } })
    assert.ok(html.includes('data-lot-etat="bloque"') && html.includes('Bloqué le'))
    assert.ok(html.includes('datetime="' + p0.bloque_at_iso + '"'), 'date serveur du blocage dans les données et la balise')
    assert.ok(html.includes('Aucun mouvement depuis'), 'motif de blocage affiché')
    // La vue ne modifie pas le plan : l’état brut reste attribue en base.
    const raw = JSON.parse(f.DB.prepare('SELECT plan FROM ville_edict_taches WHERE id=?').bind(res.tache).first().plan)
    assert.equal(raw[0].etat, 'attribue')
  } finally { f.cleanup() }
})

test('Cahier · un cahier déjà attribué avant la version est repris une seule fois au chargement de l’écran, sans cycle', async () => {
  const f = fixture()
  try {
    const res = await (await f.request('/edict/ordre', { text: CAHIER })).json()
    const t = await waitTask(f.getJson, res.tache)
    assert.equal(t.plan.every(p => p.etat === 'livre'), true)
    const old = Date.now() - 30 * 60 * 1000
    const plan = t.plan.map(p => ({
      ...p, etat: 'attribue', attribue: old, maj: old, debut: null, fin: null, livre_at: null, bloque_at: null, motif: null,
      tache_id: null, tache_agent: null, livraison_id: null, fichier: null, outbox_id: null, produit: null, resume: null,
      historique: [{ etat: 'attribue', at: old }],
    }))
    // Simule l'état de production d'avant ce changement : lots attribués, aucune tâche ni livraison.
    f.DB.prepare('DELETE FROM ville_taches_agents WHERE ordre=?').bind(res.tache).run()
    f.DB.prepare('DELETE FROM ville_livraisons WHERE tache=?').bind(res.tache).run()
    f.DB.prepare('DELETE FROM ville_outbox WHERE tache=?').bind(res.tache).run()
    f.DB.prepare("UPDATE ville_edict_taches SET plan=?,etat='attribuee',rapport=?,resultats=?,maj=? WHERE id=?")
      .bind(JSON.stringify(plan), 'Cahier découpé en 6 lot(s) et attribué aux ministères.', JSON.stringify(plan.map(p => ({ role: p.role, titre: p.titre, etat: 'attribue', ok: null }))), old, res.tache).run()
    // Le chargement de l'écran montre d'abord le lot immobile comme bloqué (date) et déclenche la reprise unique.
    const vue = await f.getJson('/edict/activite')
    assert.equal(vue.cahier.parts[0].etat_brut, 'attribue')
    assert.equal(vue.cahier.parts[0].etat, 'bloque')
    assert.equal(vue.cahier.parts[0].bloque_auto, true)
    let fin = null
    for (let i = 0; i < 200; i++) {
      const data = await f.getJson('/edict/taches?id=' + res.tache)
      fin = data.taches.find(x => x.id === res.tache)
      if (fin && fin.etat === 'terminee' && fin.plan.every(p => p.etat === 'livre')) break
      await new Promise(r => setTimeout(r, 30))
    }
    assert.ok(fin && fin.etat === 'terminee' && fin.plan.every(p => p.etat === 'livre'), 'reprise terminée, six lots livrés')
    const tasks = f.DB.prepare('SELECT * FROM ville_taches_agents WHERE ordre=? ORDER BY id').bind(res.tache).all().results
    assert.equal(tasks.length, 6, 'six tâches réelles recréées, une par lot')
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons WHERE tache=?').bind(res.tache).first().n, 6)
    // Plus rien à reprendre : une nouvelle lecture de l'écran ne crée ni tâche ni livraison.
    await f.getJson('/edict/activite')
    await new Promise(r => setTimeout(r, 120))
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_taches_agents WHERE ordre=?').bind(res.tache).first().n, 6)
    assert.equal(f.DB.prepare('SELECT COUNT(*) n FROM ville_livraisons WHERE tache=?').bind(res.tache).first().n, 6)
  } finally { f.cleanup() }
})
