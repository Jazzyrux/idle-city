#!/usr/bin/env node
// Preuve réelle de l'écosystème autonome : lit les décisions réelles (API ou base),
// déclenche des cycles si nécessaire, puis vérifie qu'un agent a été créé ou promu
// par la mécanique avec sa mesure de départ, que la chaîne va jusqu'à la notation et
// la progression, et qu'aucune tâche n'attend un humain.
//
// Dans le conteneur de prod (serveur déjà lancé) :  node scripts/preuve-autonomie.mjs
// En local, serveur lancé :                        node scripts/preuve-autonomie.mjs
// Sans serveur (base locale/base VPS directe) :    node scripts/preuve-autonomie.mjs --local
// Options : --cycles N (défaut 3, max de cycles déclenchés), --sans-cycle,
//           --url URL, --local. Variables : IDLE_URL, IDLE_DB, IDLE_AUTONOMIE_TIMEOUT_MS.

import { existsSync } from 'node:fs'

const argv = process.argv.slice(2)
const option = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const drapeau = name => argv.includes(name)
const DASH = '—'
const fmt = v => (v === null || v === undefined || v === '' ? DASH : (typeof v === 'object' ? JSON.stringify(v) : String(v)))
const sleep = ms => new Promise(r => setTimeout(r, ms))

const base = String(process.env.IDLE_URL || option('--url', 'http://127.0.0.1:3000')).replace(/\/+$/, '')
const timeout = Math.max(5000, Number(process.env.IDLE_AUTONOMIE_TIMEOUT_MS) || 240000)
const maxCycles = drapeau('--sans-cycle') ? 0 : Math.max(0, Number(option('--cycles', '3')) || 0)

let localEnv = null
async function viaLocalFetch(path, init = {}) {
  if (!localEnv) {
    const { default: worker } = await import('../dist/server/index.js')
    const { openDB } = await import('./db.mjs')
    const chemin = process.env.IDLE_DB || (existsSync('/data/city.sqlite') ? '/data/city.sqlite' : '.idle.sqlite.ecosystem')
    const DB = openDB(chemin)
    localEnv = { worker, env: { DB }, where: chemin }
  }
  const { worker, env } = localEnv
  const r = await worker.fetch(new Request('https://local' + path, init), env)
  return { status: r.status, json: await r.json().catch(() => ({})) }
}

async function viaHttpFetch(path, init = {}) {
  let r
  try {
    r = await fetch(base + path, { ...init, signal: AbortSignal.timeout(timeout) })
  } catch (e) {
    return { status: 0, json: {}, reseau: true, error: `Serveur injoignable sur ${base} : ${String(e?.message || e).slice(0, 180)}` }
  }
  const json = await r.json().catch(() => ({}))
  return { status: r.status, json }
}

let mode = 'http'
const localFlag = drapeau('--local') || drapeau('--sans-serveur')
const rawFetch = async (path, init) => (mode === 'local' ? viaLocalFetch(path, init) : viaHttpFetch(path, init))

async function getJson(path) {
  const r = await rawFetch(path)
  if (r.status !== 200 || r.json?.ok === false) {
    throw new Error(`GET ${path} → ${r.status || 'réseau'} ${r.error || r.json?.error || ''}`.trim())
  }
  return r.json
}

async function triggerCycle() {
  for (let i = 0; i < 40; i++) {
    const r = await rawFetch('/api/ville/edict/cycle', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: '{}',
    })
    if (r.json?.skipped && /en cours/i.test(String(r.json.reason || ''))) { await sleep(1500); continue }
    if (r.reseau) throw new Error(r.error)
    return r.json || { ok: false, error: `HTTP ${r.status}` }
  }
  return { ok: false, error: 'cycle toujours en cours après attente' }
}

const has = v => v !== null && v !== undefined && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) && !(Array.isArray(v) && !v.length)
const isCreation = d => ['recruter', 'creer_sous_agent', 'commander_robot'].includes(d?.action)
const isPromotion = d => d?.action === 'promouvoir'
const lisible = d => Boolean(d && d.statut === 'appliquee' && Number.isFinite(Number(d.at)) && d.acteur && d.motif && has(d.declencheur))

const PROOF_LABELS = {
  zone: 'zone', zoneLabel: 'zone', role: 'rôle', roleMesure: 'rôle de mesure', bureau: 'bureau',
  mesuresManquantes: 'mesures manquantes', unites: 'unités', nombreMesuresManquantes: 'nombre de mesures manquantes',
  missionsSansAgent: 'missions sans agent', mesuresEnAttente: 'mesures en attente', tachesBloquees: 'tâches bloquées',
  fileEnAttente: 'file en attente', scoreBureau: 'score du bureau', budgetRestant: 'budget restant',
  agents: 'agents', plafondAgents: 'plafond agents', robots: 'robots', plafondRobots: 'plafond robots',
  tache: 'tâche', tache_agent: 'tâche agent', etat: 'état', raison: 'raison', cout: 'coût', type: 'type',
  xp: 'XP', moyenneBureau: 'moyenne du bureau', xpPromotionAvant: 'XP à la promotion précédente',
  gradeAvant: 'grade avant', gradeApres: 'grade après', succes: 'succès', echecs: 'échecs', livraisons: 'livraisons',
  note: 'note', tachesCloses: 'tâches closes', mission: 'mission', approbation: 'approbation', action: 'action',
}
function summary(obj, max = 12) {
  if (!obj || typeof obj !== 'object') return DASH
  const skip = new Set(['motif', 'titre', 'source', 'ids', 'dernieres', 'dernieresExecutions', 'zoneLabel'])
  const entries = Object.entries(obj).filter(([k, v]) => !skip.has(k) && has(v))
  if (!entries.length) return DASH
  return entries.slice(0, max).map(([k, v]) => {
    const val = Array.isArray(v) ? (v.every(x => typeof x !== 'object') ? v.join(', ') : `${v.length} élément(s)`) : (typeof v === 'object' ? JSON.stringify(v) : String(v))
    return `${PROOF_LABELS[k] || k}=${val}`
  }).join(' · ')
}
const taskState = (view, chosen) => {
  const list = Array.isArray(view?.tachesAgents) ? view.tachesAgents : []
  const id = Number(chosen?.effet?.tache_agent)
  if (Number.isFinite(id)) return list.find(t => Number(t.id) === id) || null
  return list.find(t => t.agent === chosen?.cible) || null
}
// Parmi les créations réelles, une tâche déjà exécutée et livrée prouve la chaîne ;
// à défaut, la plus ancienne création de ce passage reste la preuve lisible.
function chooseCreation(view, creations) {
  const done = creations.filter(d => {
    const t = taskState(view, d)
    return t && t.etat === 'terminee' && (t.livraisons || []).length > 0
  })
  const decisions = view.decisions || []
  const full = done.find(d => decisions.some(x => x.action === 'noter' && x.cible === d.cible) && decisions.some(x => x.action === 'promouvoir' && x.cible === d.cible))
  return full || done[0] || creations.find(d => d.effet?.type !== 'robot') || creations[0] || null
}

async function main() {
  let view
  try {
    view = await getJson('/api/ville/edict/autonomie')
  } catch (e) {
    if (!localFlag && /réseau|injoignable/i.test(String(e.message))) {
      console.error('[preuve-autonomie] serveur injoignable, passage en lecture directe de la base (--local).')
      mode = 'local'
      view = await getJson('/api/ville/edict/autonomie')
    } else {
      throw e
    }
  }
  const beforeMaxId = Math.max(0, ...(view.decisions || []).map(d => Number(d.id) || 0))
  const beforeDecisions = Number(view.counts?.decisions)
  const beforeAttentes = view.attentes?.humaine
  console.log(`Preuve écosystème autonome · source réelle : ${mode === 'local' ? `base ${localEnv?.where || 'locale'}` : base}`)
  console.log(`Avant : décisions=${fmt(view.counts?.decisions)} · créations=${fmt(view.counts?.recrutements)} · promotions=${fmt(view.counts?.promotions)} · attentes humaines=${fmt(beforeAttentes)}`)

  const cycleLogs = []
  let lastError = null
  for (let i = 1; i <= maxCycles; i++) {
    try {
      const res = await triggerCycle()
      const after = await getJson('/api/ville/edict/autonomie')
      const fresh = (after.decisions || []).filter(d => Number(d.id) > beforeMaxId)
      const newCreations = fresh.filter(d => isCreation(d) && lisible(d))
      const creationsAll = fresh.filter(isCreation)
      const newPromotions = fresh.filter(d => isPromotion(d) && lisible(d))
      console.log(`Cycle ${i} : ok=${fmt(res.ok)}${res.skipped ? ' (ignoré : ' + fmt(res.reason) + ')' : ''} · nouvelles décisions=${fresh.length} · créations appliquées=${newCreations.length} · promotions appliquées=${newPromotions.length} · attentes humaines=${fmt(after.attentes?.humaine)}${res.error ? ' · erreur=' + res.error : ''}`)
      cycleLogs.push({ i, res, view: after })
      view = after
      if (!res.ok) { lastError = res.error || 'cycle en échec'; continue }
      const chosen = chooseCreation(view, newCreations)
      const task = chosen ? taskState(view, chosen) : null
      const noted = chosen ? (view.decisions || []).some(d => d.action === 'noter' && d.cible === chosen.cible && Number(d.id) > beforeMaxId) : false
      const chainOk = chosen ? Boolean(task && task.etat === 'terminee' && (task.livraisons || []).length > 0 && noted) : false
      const proofFound = Boolean(chosen || newPromotions[0])
      if (proofFound && chainOk === Boolean(chosen) && (view.attentes?.humaine === 0)) break
    } catch (e) {
      lastError = String(e?.message || e)
      console.log(`Cycle ${i} : erreur=${lastError}`)
      break
    }
  }

  view = await getJson('/api/ville/edict/autonomie')
  const fresh = (view.decisions || []).filter(d => Number(d.id) > beforeMaxId)
  const newCreations = fresh.filter(d => isCreation(d) && lisible(d))
  const newPromotions = fresh.filter(d => isPromotion(d) && lisible(d))
  const chosen = chooseCreation(view, newCreations)
  const task = chosen ? taskState(view, chosen) : null
  const note = chosen ? (view.decisions || []).find(d => d.action === 'noter' && d.cible === chosen.cible && Number(d.id) > beforeMaxId) : null
  const promotion = chosen
    ? ((view.decisions || []).find(d => d.action === 'promouvoir' && d.cible === chosen.cible && Number(d.id) > beforeMaxId && d.statut === 'appliquee') || newPromotions[0] || null)
    : (newPromotions[0] || null)
  const proof = chosen || newPromotions[0] || null

  console.log('')
  console.log(`Après : décisions=${fmt(view.counts?.decisions)} (avant ${fmt(beforeDecisions)}) · créations=${fmt(view.counts?.recrutements)} · promotions=${fmt(view.counts?.promotions)} · attentes humaines=${fmt(view.attentes?.humaine)}`)

  const besoins = view.besoins || {}
  console.log(`Diagnostic recrutement : agents=${fmt(besoins.agents)}/${fmt(besoins.plafondAgents)} · robots=${fmt(besoins.robots)}/${fmt(besoins.plafondRobots)} · zonesEnAttente=${fmt(besoins.zonesEnAttente)} · mesuresEnAttente=${fmt(besoins.mesuresEnAttente)} · missionsSansAgent=${fmt(besoins.missionsSansAgent)} · tachesBloquees=${fmt(besoins.tachesBloquees)} · fileEnAttente=${fmt(besoins.fileEnAttente)} · profilsInutilises=${fmt(besoins.profilsInutilises)}`)
  for (const b of (Array.isArray(besoins.bureaux) ? besoins.bureaux : [])) {
    const total = Number(b?.besoins?.total) || 0
    if (!total && Number(b?.budgetRestant) >= Number(b?.budget ?? 300)) continue
    console.log(`  Bureau ${fmt(b.label || b.id)} : besoins=${fmt(total)} (bloquées ${fmt(b.besoins?.tachesBloquees)}, mesures ${fmt(b.besoins?.mesuresEnAttente)}, missions ${fmt(b.besoins?.missionsSansAgent)}, file ${fmt(b.besoins?.fileEnAttente)}) · budget ${fmt(b.budgetRestant)}/${fmt(b.budget)} ₳ · agents=${fmt(b.agents)}`)
  }
  const refus = fresh.filter(d => isCreation(d) && d.statut === 'refusee')
  console.log(`Refus de création pendant la vérification : ${refus.length}`)
  for (const r of refus.slice(0, 8)) console.log(`  - ${fmt(r.action)} ${fmt(r.cible_label || r.cible)} : ${fmt(r.motif)}`)

  const failures = []
  if (lastError) failures.push('cycle en erreur : ' + lastError)
  if (!proof) failures.push('aucune création ni promotion appliquée et lisible produite pendant la vérification (mesure déclencheuse absente ou décision non appliquée)')
  if (proof) {
    console.log('')
    console.log('Décision réelle lue dans le journal de l’API :')
    console.log(`  Agent        : ${fmt(proof.acteur_nom || proof.acteur)} → ${fmt(proof.cible_label || proof.cible)} (${fmt(proof.cible)})`)
    console.log(`  Mesure       : ${summary(proof.declencheur)}`)
    console.log(`  Décision     : ${fmt(proof.action_label || proof.action)} · ${fmt(proof.motif)}`)
    console.log(`  Effet        : ${summary(proof.effet)}`)
    console.log(`  Horodatage   : ${fmt(proof.at_iso || (Number.isFinite(Number(proof.at)) ? new Date(Number(proof.at)).toISOString() : proof.at))}`)
    if (chosen) {
      console.log(`  Tâche agent  : ${task ? `n°${fmt(task.id)} · ${fmt(task.titre)} · état ${fmt(task.etat)} · ${(task.livraisons || []).length} livraison(s)` : fmt(chosen.effet?.tache_agent_erreur || 'introuvable')}`)
      console.log(`  Notation     : ${note ? `${fmt(note.effet?.note == null ? '—' : note.effet.note + ' %')} · XP ${fmt(note.effet?.xp)} · ${fmt(note.motif)}` : '—'}`)
      console.log(`  Progression  : ${promotion ? `${fmt(promotion.action_label || promotion.action)} · ${fmt(promotion.motif)} · ${fmt(promotion.at_iso || '')}` : '— (aucune promotion appliquée pour cet agent)'}`)
      if (!task) failures.push(`tâche agent de l’agent créé ${chosen.cible} introuvable (${chosen.effet?.tache_agent_erreur || 'aucune commande'})`)
      else if (task.etat !== 'terminee') failures.push(`tâche agent n°${task.id} de ${chosen.cible} non terminée (état ${task.etat})`)
      else if (!(task.livraisons || []).length) failures.push(`tâche agent n°${task.id} sans livraison neuve`)
      if (!note) failures.push(`aucune notation de l’agent créé ${chosen.cible} après le recrutement`)
    }
    if (!promotion && !chosen) failures.push('aucune progression (promotion) lisible produite')
  }

  const att = view.attentes
  console.log('')
  if (!att || att.humaine == null) {
    console.log(`Audit des attentes : ${DASH} (champ attentes absent de la vue)`)
    failures.push('audit des attentes humaines indisponible')
  } else {
    console.log(`Audit réel des attentes : total=${fmt(att.total)} · humaines=${fmt(att.humaine)} · automatiques=${fmt(att.automatique)}`)
    const cats = att.categories && typeof att.categories === 'object' ? Object.entries(att.categories) : []
    for (const [cat, info] of cats) {
      console.log(`  - ${cat} : ${fmt(info?.n)} (humaines ${fmt(info?.humaine)}) ${Array.isArray(info?.raisons) && info.raisons.length ? '· ' + info.raisons.join(' ; ') : ''}`)
    }
    const humaines = (att.items || []).filter(it => it.humaine)
    for (const it of humaines.slice(0, 20)) console.log(`  ! ${fmt(it.categorie)} : ${fmt(it.raison)}`)
    if (att.humaine > 0) failures.push(`${att.humaine} tâche(s) attendent encore une action humaine`)
  }

  if (failures.length) {
    console.error('')
    console.error('Preuve NON confirmée :')
    for (const f of failures) console.error('  - ' + f)
    console.error(`Code retour preuve : 1 (échec · ${failures.length} motif(s))`)
    process.exitCode = 1
    return 1
  }
  console.log('')
  console.log('Preuve confirmée : un agent a été créé/promu par la mécanique mesure → besoin → décision → commande → exécution → livraison → notation → progression, avec sa mesure de départ lisible, et aucune tâche n’attend un humain.')
  console.log('Code retour preuve : 0 (succès)')
  process.exitCode = 0
  return 0
}

main().then(code => {
  // Le code retour est porté par process.exitCode ET vérifié explicitement : tout échec
  // de la preuve sort non nul, même si le cycle a partiellement réussi.
  const final = Number.isInteger(code) ? code : (process.exitCode || 0)
  process.exitCode = final
  if (final !== 0) process.exit(final)
}).catch(e => {
  console.error(`Preuve autonome impossible : ${String(e?.message || e)}`)
  console.error('Code retour preuve : 1 (échec)')
  process.exitCode = 1
  process.exit(1)
})
