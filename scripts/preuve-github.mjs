#!/usr/bin/env node
// Preuve réelle GitHub : déclenche une mission courte d'un agent de la ville et affiche
// la branche, le commit et la PR créés sur le dépôt. La clé SSH vient de l'environnement
// ou du coffre (jamais dans le dépôt, jamais affichée).
//
// Depuis le VPS ou en local, serveur démarré :  node scripts/preuve-github.mjs
// Sans serveur (base locale/base VPS directe) :  node scripts/preuve-github.mjs --local
// Variables utiles : IDLE_URL, IDLE_DB, IDLE_GIT_SSH_KEY (chemin ou PEM), IDLE_GIT_REMOTE,
// IDLE_GIT_REPO, IDLE_GIT_PR_MODE, IDLE_GITHUB_API_URL, IDLE_GIT_PR_TIMEOUT_MS.

import { existsSync } from 'node:fs'

const argv = process.argv.slice(2)
const option = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const aOption = name => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null
}
const drapeau = name => argv.includes(name)

const agent = aOption('--agent') || process.env.IDLE_GIT_AGENT || 'taizi'
const date = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
const mission = aOption('--mission') || process.env.IDLE_GIT_MISSION ||
  "Publier une livraison courte et vérifiable depuis la ville Idle City : un fichier de preuve qui atteste l'accès git réel de l'agent au dépôt, avec branche dédiée et PR réelle, sans jamais toucher main."
const titre = aOption('--titre') || process.env.IDLE_GIT_TITRE || `Preuve GitHub agents Idle City · ${date}`
const body = {
  agent, mission, titre,
  contenu: `# Preuve GitHub réelle · Idle City\n\nMission courte déclenchée par la commande de preuve le ${date}.\n\n- Agent : \`${agent}\`\n- Dépôt cible : \`${process.env.IDLE_GIT_REPO || 'Jazzyrux/idle-city'}\`\n- Branche dédiée : créée par l'agent, jamais de push direct sur \`main\`.\n- Effet attendu : branche poussée sur origin, fichier de livraison commité, PR réelle ouverte et état relu depuis l'API GitHub.\n`,
}

async function viaHttp() {
  const base = String(process.env.IDLE_URL || option('--url', 'http://127.0.0.1:3000')).replace(/\/+$/, '')
  const timeout = Math.max(1000, Number(process.env.IDLE_GIT_PR_TIMEOUT_MS) || 60000)
  let r
  try {
    r = await fetch(base + '/api/ville/github/mission', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeout + 120000),
    })
  } catch (e) {
    return { ok: false, reseau: true, error: `Serveur local injoignable sur ${base} : ${String(e?.message || e).slice(0, 180)}` }
  }
  const data = await r.json().catch(() => ({}))
  return { ...data, http_status: r.status }
}

async function viaLocal() {
  const { default: worker } = await import('../dist/server/index.js')
  const { openDB } = await import('./db.mjs')
  const chemin = process.env.IDLE_DB || (existsSync('/data/city.sqlite') ? '/data/city.sqlite' : '.idle.sqlite.ecosystem')
  const DB = openDB(chemin)
  const r = await worker.fetch(new Request('https://local/api/ville/github/mission', {
    method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { DB })
  const data = await r.json().catch(() => ({}))
  return { ...data, http_status: r.status }
}

let out
if (drapeau('--local') || drapeau('--sans-serveur')) {
  out = await viaLocal()
} else {
  out = await viaHttp()
  if (!out.ok && out.reseau && process.env.IDLE_URL === undefined) {
    console.error('[preuve-github] serveur local injoignable, passage en mode direct (--local).')
    out = await viaLocal()
  }
}

const m = out.mission || null
if (out.ok && m && m.pr_url) {
  console.log('Mission GitHub réelle confirmée par l’API.')
  console.log(`Agent        : ${m.agent_nom || m.agent} (${m.agent})`)
  console.log(`Dépôt        : ${m.repo}`)
  console.log(`Branche      : ${m.branche}`)
  console.log(`Commit       : ${m.commit_hash}`)
  console.log(`PR           : n°${m.pr_numero} · état GitHub ${m.pr_etat} · ${m.pr_url}`)
  console.log(`Fichier      : ${m.fichier}`)
  if (m.commit_url) console.log(`Commit URL   : ${m.commit_url}`)
  console.log(`Vérifier en ligne : ${m.pr_url}`)
  process.exit(0)
}

console.error('Mission GitHub NON confirmée par l’API (rien n’est marqué fait sans la réponse réelle de GitHub).')
if (m) {
  console.error(`Mission      : n°${m.id} · état ${m.etat}`)
  console.error(`Dépôt        : ${m.repo}`)
  if (m.branche) console.error(`Branche      : ${m.branche}`)
  if (m.commit_hash) console.error(`Commit       : ${m.commit_hash}`)
  if (m.pr_url) console.error(`PR           : n°${m.pr_numero} · état GitHub ${m.pr_etat} · ${m.pr_url}`)
}
console.error(`Erreur       : ${out.error || out.message || 'inconnue'}`)
process.exit(1)
