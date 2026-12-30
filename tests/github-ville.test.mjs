import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', timeout: 30000, ...opts }).trim()
}

function preparerDepot() {
  const racine = mkdtempSync(join(tmpdir(), 'idle-github-test-'))
  const origin = join(racine, 'origin.git')
  const seed = join(racine, 'seed')
  git(['init', '--bare', origin])
  git(['init', '-b', 'main', seed])
  git(['config', 'user.name', 'Seed'], { cwd: seed })
  git(['config', 'user.email', 'seed@idle-city.local'], { cwd: seed })
  mkdirSync(join(seed, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(seed, 'README.md'), '# Depot de test\n')
  writeFileSync(join(seed, '.github', 'workflows', 'idle-mission-pr.yml'), 'name: test\n')
  git(['add', '.'], { cwd: seed })
  git(['commit', '-m', 'Initial'], { cwd: seed })
  git(['remote', 'add', 'origin', origin], { cwd: seed })
  git(['push', 'origin', 'main'], { cwd: seed })
  const main = git(['--git-dir', origin, 'rev-parse', 'refs/heads/main'])
  return { racine, origin, main }
}

async function serveurForge({ panne = false } = {}) {
  const appels = []
  const prs = []
  const serveur = http.createServer(async (req, res) => {
    let corps = ''
    for await (const chunk of req) corps += chunk
    let data = {}
    try { data = JSON.parse(corps || '{}') } catch {}
    appels.push({ method: req.method, url: req.url, data })
    if (req.method === 'POST' && req.url === '/repos/Jazzyrux/idle-city/pulls') {
      if (panne) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ message: 'panne simulée de forge' }))
        return
      }
      const numero = prs.length + 1
      const pr = {
        number: numero,
        html_url: `https://github.com/Jazzyrux/idle-city/pull/${numero}`,
        state: 'open', title: data.title || 'PR test', draft: false, merged_at: null,
        head: { ref: data.head, sha: null }, base: { ref: data.base || 'main' },
      }
      prs.push(pr)
      res.writeHead(201, { 'content-type': 'application/json' })
      res.end(JSON.stringify(pr))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ message: 'not found' }))
  })
  await new Promise(resolve => serveur.listen(0, '127.0.0.1', resolve))
  const port = serveur.address().port
  return { url: `http://127.0.0.1:${port}`, appels, prs, close: () => new Promise(resolve => serveur.close(resolve)) }
}

const appelWorker = (DB, env, path, { method = 'GET', body, headers = {} } = {}) => worker.fetch(new Request('https://local' + path, {
  method, headers: { 'x-city': '1', 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
}), { DB, ...env })

test('GitHub réel · runtime attendu : git et ssh présents et installés par le Dockerfile de prod', async () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8')
  const etapes = dockerfile.split(/^FROM /m).map(x => x.trim()).filter(Boolean)
  const prod = etapes.at(-1)
  assert.match(prod, /^node:24-bookworm-slim/m, 'la prod garde la même base node:24-bookworm-slim')
  const installs = prod.split('\n').filter(l => /apt-get install\b/.test(l))
  assert.equal(installs.length, 1, 'une seule commande apt-get install en prod')
  assert.match(installs[0], /--no-install-recommends/)
  assert.ok(/\sgit(\s|$|&&)/.test(installs[0]), 'git installé dans l’image de prod')
  assert.ok(/\sopenssh-client(\s|$|&&)/.test(installs[0]), 'openssh-client installé dans l’image de prod')
  assert.ok(/\schromium(\s|$|&&)/.test(installs[0]), 'chromium reste installé')
  assert.match(prod, /HEALTHCHECK --start-period=5m --interval=60s --timeout=20s --retries=3 CMD curl -fsS http:\/\/127\.0\.0\.1:3000\/healthz/, 'healthcheck inchangé')

  const racine = mkdtempSync(join(tmpdir(), 'idle-github-outils-'))
  const clePath = join(racine, 'git_deploy')
  writeFileSync(clePath, '-----BEGIN OPENSSH PRIVATE KEY-----\n' + 'A'.repeat(160) + '\n-----END OPENSSH PRIVATE KEY-----\n')
  const DB = openDB(':memory:')
  try {
    const env = { ATLAS_DATA_ROOT: racine, IDLE_GIT_SSH_KEY: clePath }
    const vue = await (await appelWorker(DB, env, '/api/ville/github')).json()
    assert.equal(vue.ok, true)
    assert.equal(vue.depot.outils.git, true, 'git est présent dans le runtime')
    assert.equal(vue.depot.outils.ssh, true, 'ssh est présent dans le runtime')
    assert.equal(vue.depot.outils_ok, true)
    assert.match(String(vue.depot.outils_versions.git), /git version/)
    assert.match(String(vue.depot.outils_versions.ssh), /OpenSSH/i)
    assert.equal(vue.depot.pret, true)
    assert.equal(vue.depot.cle_presente, true)
    assert.equal(vue.depot.cle_source, 'environnement')
    assert.equal(vue.depot.cle_erreur, null)
  } finally {
    rmSync(racine, { recursive: true, force: true })
  }
})

test('GitHub réel · git ou ssh absent du runtime : la sonde le dit et la livraison refuse proprement', async () => {
  const { racine, origin, main } = preparerDepot()
  const DB = openDB(':memory:')
  const clePath = join(racine, 'git_deploy')
  writeFileSync(clePath, '-----BEGIN OPENSSH PRIVATE KEY-----\n' + 'A'.repeat(160) + '\n-----END OPENSSH PRIVATE KEY-----\n')
  const binVide = join(racine, 'bin-vide')
  const binSansSsh = join(racine, 'bin-sans-ssh')
  mkdirSync(binVide, { recursive: true })
  mkdirSync(binSansSsh, { recursive: true })
  const vraiGit = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  symlinkSync(vraiGit, join(binSansSsh, 'git'))
  const base = {
    ATLAS_DATA_ROOT: racine, IDLE_GIT_REMOTE: origin, IDLE_GIT_REPO: 'Jazzyrux/idle-city', IDLE_GIT_PR_MODE: 'api',
    IDLE_GITHUB_API_URL: 'http://127.0.0.1:9', IDLE_GIT_SSH_KEY: clePath, IDLE_GIT_PR_TIMEOUT_MS: '2000',
  }
  try {
    const envVide = { ...base, PATH: binVide }
    const vue = await (await appelWorker(DB, envVide, '/api/ville/github')).json()
    assert.equal(vue.ok, true)
    assert.equal(vue.depot.outils_ok, false)
    assert.equal(vue.depot.outils.git, false)
    assert.equal(vue.depot.outils.ssh, false)
    assert.deepEqual([...vue.depot.outils_manquants].sort(), ['git', 'ssh'])
    assert.equal(vue.depot.pret, false)
    assert.equal(vue.depot.cle_presente, false, 'jamais cle_presente true quand git/ssh manquent')
    assert.equal(vue.depot.cle_stockee, true)
    assert.equal(vue.depot.cle_source, 'environnement')
    assert.match(vue.depot.cle_erreur, /git/)
    assert.match(vue.depot.cle_erreur, /ssh/)
    assert.match(vue.depot.outils_erreur, /absent/)

    const r = await appelWorker(DB, envVide, '/api/ville/github/mission', {
      method: 'POST', body: { agent: 'taizi', mission: 'Test outils absents', titre: 'Outils absents', fichier: 'livraisons/absents.md' },
    })
    const json = await r.json()
    assert.equal(r.status, 503, JSON.stringify(json).slice(0, 400))
    assert.equal(json.ok, false)
    assert.match(json.error, /git/)
    assert.match(json.error, /ssh/)
    assert.equal(json.mission.etat, 'echec')
    assert.match(json.mission.erreur, /absent|inutilisable/)
    assert.equal(json.mission.commit_hash, null)
    assert.equal(json.mission.push_ok, false)
    assert.equal(git(['--git-dir', origin, 'rev-parse', 'refs/heads/main']), main)
    const branches = git(['--git-dir', origin, 'for-each-ref', '--format=%(refname)', 'refs/heads']).split('\n')
    assert.equal(branches.filter(b => b.startsWith('refs/heads/idle-mission/')).length, 0)
    const html = piecesOverviewHtml({ github: vue }, { items: [] })
    assert.ok(html.includes('data-git-blocage'))
    assert.ok(html.includes('git absent'))
    assert.ok(!/clé présente/.test(html))

    const envSansSsh = { ...base, PATH: binSansSsh }
    const vueSsh = await (await appelWorker(DB, envSansSsh, '/api/ville/github')).json()
    assert.equal(vueSsh.depot.outils.git, true)
    assert.equal(vueSsh.depot.outils.ssh, false)
    assert.deepEqual(vueSsh.depot.outils_manquants, ['ssh'])
    assert.equal(vueSsh.depot.pret, false)
    assert.equal(vueSsh.depot.cle_presente, false)
    assert.match(vueSsh.depot.cle_erreur, /ssh/)
    const r2 = await appelWorker(DB, envSansSsh, '/api/ville/github/mission', {
      method: 'POST', body: { agent: 'taizi', mission: 'Test ssh absent', titre: 'Ssh absent', fichier: 'livraisons/sans-ssh.md' },
    })
    const json2 = await r2.json()
    assert.equal(r2.status, 503)
    assert.equal(json2.ok, false)
    assert.match(json2.error, /ssh/)
    assert.equal(json2.mission.etat, 'echec')
    assert.equal(git(['--git-dir', origin, 'rev-parse', 'refs/heads/main']), main)
  } finally {
    rmSync(racine, { recursive: true, force: true })
  }
})

test('GitHub réel simulé · un agent décide git_livrer : branche, fichier, commit, push et PR confirmée par l’API', async () => {
  const { racine, origin, main } = preparerDepot()
  const forge = await serveurForge()
  const DB = openDB(':memory:')
  const env = {
    ATLAS_DATA_ROOT: racine,
    IDLE_GIT_REMOTE: origin,
    IDLE_GIT_REPO: 'Jazzyrux/idle-city',
    IDLE_GITHUB_API_URL: forge.url,
    IDLE_GIT_PR_MODE: 'api',
    IDLE_GIT_PR_TIMEOUT_MS: '5000',
  }
  const outilsVus = []
  let decisionPris = false
  const GATEWAY = async (profile, messages, options = {}) => {
    const outils = messages.filter(m => m.role === 'tool')
    if (!outils.length) {
      outilsVus.push(...(options.tools || []).map(t => t.function?.name))
      return reponse({ content: '', tool_calls: [
        appel('g1', 'git_livrer', {
          mission: 'Prouver la livraison réelle de la preuve GitHub par la boucle d’outils.',
          titre: 'Preuve GitHub test local',
          fichier: 'livraisons/preuve-test.md',
          contenu: '# Preuve locale\n\nFichier livré par l’agent décideur dans la boucle d’outils.\n',
        }),
      ] })
    }
    decisionPris = true
    return reponse({ content: 'Publication confirmée : ' + String(outils.at(-1).content || '').replace(/\s+/g, ' ').trim() })
  }
  try {
    const r = await worker.fetch(new Request('https://local/api/ville/chat', {
      method: 'POST', headers: { 'x-city': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'person:taizi', text: 'Livre une preuve réelle sur le dépôt GitHub de la ville.' }),
    }), { DB, GATEWAY, ...env })
    const json = await r.json()
    assert.equal(r.status, 200, JSON.stringify(json).slice(0, 600))
    assert.equal(json.ok, true)
    assert.ok(outilsVus.includes('git_livrer'), 'git_livrer est proposé au modèle')
    assert.ok(decisionPris, 'le modèle a reçu le résultat réel de l’outil git_livrer')
    const outil = (json.message.meta?.tools || []).find(t => t.outil === 'git_livrer')
    assert.ok(outil, 'trace outil git_livrer présente')
    assert.equal(outil.ok, true, outil.resume)
    assert.match(outil.resume, /PR n°1/)

    const row = DB.prepare('SELECT * FROM ville_git_missions ORDER BY id DESC LIMIT 1').first()
    assert.ok(row, 'mission GitHub enregistrée')
    assert.equal(row.etat, 'reussie')
    assert.equal(Number(row.push_ok), 1)
    assert.equal(row.pr_numero, 1)
    assert.equal(row.pr_etat, 'open')
    assert.equal(row.pr_url, 'https://github.com/Jazzyrux/idle-city/pull/1')
    assert.match(row.branche, /^idle-mission\/taizi-/)
    assert.match(row.commit_hash, /^[0-9a-f]{40}$/)
    assert.equal(row.fichier, 'livraisons/preuve-test.md')

    // Effets réels dans le faux remote bare : branche poussée, fichier commité, main intacte.
    assert.equal(git(['--git-dir', origin, 'rev-parse', 'refs/heads/main']), main, 'main ne doit jamais recevoir de push direct')
    const brancheDistante = git(['--git-dir', origin, 'rev-parse', `refs/heads/${row.branche}`])
    assert.equal(brancheDistante, row.commit_hash, 'le hash distant de la branche correspond au commit enregistré')
    assert.notEqual(brancheDistante, main)
    const contenu = git(['--git-dir', origin, 'show', `${row.branche}:livraisons/preuve-test.md`])
    assert.match(contenu, /Fichier livré par l’agent décideur/)
    const branches = git(['--git-dir', origin, 'for-each-ref', '--format=%(refname)', 'refs/heads']).split('\n')
    assert.ok(branches.includes(`refs/heads/${row.branche}`))
    assert.ok(!branches.includes('refs/heads/main') || branches.includes('refs/heads/main'))
    assert.equal(forge.prs.length, 1)
    assert.equal(forge.prs[0].head.ref, row.branche)
    assert.equal(forge.prs[0].base.ref, 'main')

    // État réel exposé par l'API et l'écran.
    const vue = await (await appelWorker(DB, env, '/api/ville/github')).json()
    assert.equal(vue.ok, true)
    assert.equal(vue.depot.repo, 'Jazzyrux/idle-city')
    assert.equal(vue.missions[0].etat, 'reussie')
    assert.equal(vue.missions[0].pr_etat, 'open')
    const droits = await (await appelWorker(DB, env, '/api/ville/droits')).json()
    assert.equal(droits.github.missions[0].pr_url, row.pr_url)
    const html = piecesOverviewHtml(droits, { items: [] })
    assert.match(html, /id="ecranGithub"/)
    assert.ok(html.includes('Jazzyrux/idle-city'))
    assert.ok(html.includes(row.branche))
    assert.ok(html.includes(row.commit_hash))
    assert.ok(html.includes(row.pr_url))
    assert.ok(html.includes('état GitHub open'))
    assert.ok(html.includes(`data-git-etat="reussie"`))
    assert.ok(html.includes('data-git-pr'))

    // Coffre : la clé privée SSH est chiffrée en base, jamais renvoyée en clair.
    const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\n' + 'A'.repeat(180) + '\n-----END OPENSSH PRIVATE KEY-----\n'
    const enr = await appelWorker(DB, env, '/api/ville/coffre/cles', { method: 'POST', body: { fournisseur: 'github-deploy-key', cle: pem } })
    const enrJson = await enr.json()
    assert.equal(enr.status, 200, JSON.stringify(enrJson).slice(0, 400))
    assert.equal(enrJson.ok, true)
    assert.equal(enrJson.cle.secret_stocke, true)
    assert.ok(!JSON.stringify(enrJson).includes('BEGIN OPENSSH PRIVATE KEY'))
    const cleRow = DB.prepare("SELECT * FROM ville_cles_coffre WHERE fournisseur='github-deploy-key'").first()
    assert.ok(cleRow.secret_chiffre?.startsWith('v1.'), 'secret chiffré au coffre')
    assert.ok(!String(cleRow.secret_chiffre).includes('BEGIN OPENSSH PRIVATE KEY'))
    assert.ok(!String(cleRow.empreinte).includes('BEGIN OPENSSH PRIVATE KEY'))
    const coffre = await (await appelWorker(DB, env, '/api/ville/coffre')).json()
    assert.ok(!JSON.stringify(coffre).includes('BEGIN OPENSSH PRIVATE KEY'))
    const vueApresCle = await (await appelWorker(DB, env, '/api/ville/github')).json()
    assert.equal(vueApresCle.depot.cle_presente, true)
    assert.equal(vueApresCle.depot.cle_source, 'coffre')
  } finally {
    await forge.close()
    rmSync(racine, { recursive: true, force: true })
  }
})

test('GitHub réel simulé · si l’API PR échoue, la mission n’est jamais marquée réussie', async () => {
  const { racine, origin, main } = preparerDepot()
  const forge = await serveurForge({ panne: true })
  const DB = openDB(':memory:')
  const env = {
    ATLAS_DATA_ROOT: racine,
    IDLE_GIT_REMOTE: origin,
    IDLE_GIT_REPO: 'Jazzyrux/idle-city',
    IDLE_GITHUB_API_URL: forge.url,
    IDLE_GIT_PR_MODE: 'api',
    IDLE_GIT_PR_TIMEOUT_MS: '2000',
  }
  try {
    const r = await appelWorker(DB, env, '/api/ville/github/mission', {
      method: 'POST', body: { agent: 'taizi', mission: 'Test panne API PR', titre: 'Panne PR', fichier: 'livraisons/panne.md' },
    })
    const json = await r.json()
    assert.equal(r.status, 502, JSON.stringify(json).slice(0, 400))
    assert.equal(json.ok, false)
    assert.match(json.error, /HTTP 500/)
    assert.equal(json.mission.etat, 'branche_poussee', 'branche poussée mais PR non confirmée = pas reussie')
    assert.equal(json.mission.pr_url, null)
    assert.equal(json.mission.pr_etat, null)
    assert.equal(json.mission.push_ok, true)
    assert.equal(git(['--git-dir', origin, 'rev-parse', 'refs/heads/main']), main)
    assert.match(git(['--git-dir', origin, 'rev-parse', `refs/heads/${json.mission.branche}`]), /^[0-9a-f]{40}$/)
    const vue = await (await appelWorker(DB, env, '/api/ville/github')).json()
    assert.equal(vue.missions[0].etat, 'branche_poussee')
    assert.equal(vue.missions[0].pr_url, null)
    const html = piecesOverviewHtml({ github: vue }, { items: [] })
    assert.ok(html.includes('PR non confirmée'))
    assert.ok(!html.includes('data-git-etat="reussie"'))
    assert.equal(forge.appels.filter(a => a.method === 'POST').length, 1)
  } finally {
    await forge.close()
    rmSync(racine, { recursive: true, force: true })
  }
})

test('GitHub réel simulé · mode workflow sans jeton : la PR est confirmée par le sondage de l’API publique', async () => {
  const { racine, origin, main } = preparerDepot()
  let appelsListe = 0
  const serveur = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url.startsWith('/repos/Jazzyrux/idle-city/pulls?')) {
      appelsListe += 1
      const u = new URL(req.url, 'http://127.0.0.1')
      const head = u.searchParams.get('head') || ''
      const branche = head.includes(':') ? head.slice(head.indexOf(':') + 1) : head
      res.writeHead(200, { 'content-type': 'application/json' })
      if (appelsListe < 2) { res.end('[]'); return }
      res.end(JSON.stringify([{
        number: 5, html_url: 'https://github.com/Jazzyrux/idle-city/pull/5', state: 'open', draft: false, merged_at: null,
        title: 'Mission taizi : preuve workflow', head: { ref: branche, sha: 'abc' }, base: { ref: 'main' },
      }]))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{}')
  })
  await new Promise(resolve => serveur.listen(0, '127.0.0.1', resolve))
  const DB = openDB(':memory:')
  const env = {
    ATLAS_DATA_ROOT: racine, IDLE_GIT_REMOTE: origin, IDLE_GIT_REPO: 'Jazzyrux/idle-city',
    IDLE_GITHUB_API_URL: `http://127.0.0.1:${serveur.address().port}`, IDLE_GIT_PR_MODE: 'workflow',
    IDLE_GIT_PR_TIMEOUT_MS: '6000', IDLE_GIT_PR_POLL_MS: '1000',
  }
  try {
    const r = await appelWorker(DB, env, '/api/ville/github/mission', {
      method: 'POST', body: { agent: 'taizi', mission: 'Test mode workflow', titre: 'Preuve workflow', fichier: 'livraisons/workflow.md' },
    })
    const json = await r.json()
    assert.equal(r.status, 200, JSON.stringify(json).slice(0, 500))
    assert.equal(json.ok, true)
    assert.equal(json.mission.etat, 'reussie')
    assert.equal(json.mission.pr_numero, 5)
    assert.equal(json.mission.pr_url, 'https://github.com/Jazzyrux/idle-city/pull/5')
    assert.equal(json.mission.pr_etat, 'open')
    assert.equal(json.mission.pr_source, 'github-actions')
    assert.ok(appelsListe >= 2, 'la PR a été confirmée par un second sondage API')
    assert.equal(git(['--git-dir', origin, 'rev-parse', 'refs/heads/main']), main)
    assert.equal(git(['--git-dir', origin, 'rev-parse', `refs/heads/${json.mission.branche}`]), json.mission.commit_hash)
  } finally {
    await new Promise(resolve => serveur.close(resolve))
    rmSync(racine, { recursive: true, force: true })
  }
})

test('GitHub réel simulé · fichier hors livraisons/ refusé avant tout effet et garde main', async () => {
  const { racine, origin, main } = preparerDepot()
  const DB = openDB(':memory:')
  const env = { ATLAS_DATA_ROOT: racine, IDLE_GIT_REMOTE: origin, IDLE_GIT_PR_MODE: 'api', IDLE_GITHUB_API_URL: 'http://127.0.0.1:9' }
  try {
    const r = await appelWorker(DB, env, '/api/ville/github/mission', {
      method: 'POST', body: { agent: 'taizi', mission: 'Tentative hors zone', fichier: '.github/workflows/evil.yml' },
    })
    const json = await r.json()
    assert.equal(r.status, 400)
    assert.equal(json.ok, false)
    assert.match(json.error, /livraisons\//)
    assert.equal(git(['--git-dir', origin, 'rev-parse', 'refs/heads/main']), main)
    const branches = git(['--git-dir', origin, 'for-each-ref', '--format=%(refname)', 'refs/heads']).split('\n')
    assert.equal(branches.filter(b => b.startsWith('refs/heads/idle-mission/')).length, 0)
    const count = DB.prepare('SELECT COUNT(*) AS n FROM ville_git_missions').first()
    assert.equal(Number(count.n), 0)
  } finally {
    rmSync(racine, { recursive: true, force: true })
  }
})
