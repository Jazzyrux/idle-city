// Idle City · GitHub réel : les agents publient une livraison sur une branche du dépôt
// avec une deploy key SSH (coffre ou environnement), sans jamais pousser sur main.
// L'ouverture de la PR réelle est faite par GitHub Actions sur la branche poussée
// (aucun jeton stocké) ou par l'API configurée pour un faux remote local de test.
// Rien n'est marqué réussi sans la réponse réelle de l'API GitHub.

function villeGitBuiltin(name) {
  try { return globalThis.process?.getBuiltinModule?.(name) || null } catch { return null }
}

async function villeGitEnsure(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_git_missions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, maj INTEGER NOT NULL,
    agent TEXT, agent_nom TEXT, mission TEXT, titre TEXT,
    repo TEXT, remote TEXT, branche TEXT, fichier TEXT, commit_hash TEXT,
    commit_url TEXT, branche_url TEXT, push_ok INTEGER NOT NULL DEFAULT 0,
    pr_numero INTEGER, pr_url TEXT, pr_etat TEXT, pr_titre TEXT, pr_source TEXT,
    forge TEXT, etat TEXT NOT NULL DEFAULT 'en_cours', erreur TEXT, preuve TEXT)`).run()
  try { await sql(db, 'CREATE TABLE IF NOT EXISTS ville_cles_coffre (id INTEGER PRIMARY KEY AUTOINCREMENT, fournisseur TEXT NOT NULL, portee TEXT, libelle TEXT, empreinte TEXT, statut TEXT NOT NULL DEFAULT \'non_configure\', at INTEGER NOT NULL, maj INTEGER NOT NULL)').run() } catch {}
  try { await sql(db, 'ALTER TABLE ville_cles_coffre ADD COLUMN secret_chiffre TEXT').run() } catch {}
  try { await sql(db, 'CREATE TABLE IF NOT EXISTS ville_coffre_meta (cle TEXT PRIMARY KEY, valeur TEXT)').run() } catch {}
}

async function villeGitCleMaitre(db) {
  const crypto = villeGitBuiltin('node:crypto')
  if (!crypto) throw Error('Chiffrement indisponible dans ce runtime.')
  await sql(db, 'CREATE TABLE IF NOT EXISTS ville_coffre_meta (cle TEXT PRIMARY KEY, valeur TEXT)').run()
  let row = await sql(db, "SELECT valeur FROM ville_coffre_meta WHERE cle='maitre'").first()
  if (!row?.valeur) {
    await sql(db, "INSERT OR IGNORE INTO ville_coffre_meta(cle,valeur) VALUES('maitre',?)", crypto.randomBytes(32).toString('hex')).run()
    row = await sql(db, "SELECT valeur FROM ville_coffre_meta WHERE cle='maitre'").first()
  }
  return Buffer.from(String(row?.valeur || ''), 'hex')
}

async function villeGitChiffrer(db, texte) {
  const crypto = villeGitBuiltin('node:crypto')
  if (!crypto) throw Error('Chiffrement indisponible dans ce runtime.')
  const key = await villeGitCleMaitre(db)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const chiffre = Buffer.concat([cipher.update(String(texte), 'utf8'), cipher.final()])
  return 'v1.' + iv.toString('base64url') + '.' + cipher.getAuthTag().toString('base64url') + '.' + chiffre.toString('base64url')
}

async function villeGitDechiffrer(db, stocke) {
  try {
    const m = /^v1\.([^.]+)\.([^.]+)\.([^.]+)$/.exec(String(stocke || ''))
    if (!m) return ''
    const crypto = villeGitBuiltin('node:crypto')
    if (!crypto) return ''
    const key = await villeGitCleMaitre(db)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(m[1], 'base64url'))
    decipher.setAuthTag(Buffer.from(m[2], 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(m[3], 'base64url')), decipher.final()]).toString('utf8')
  } catch { return '' }
}

const VILLE_GIT_REPO_DEFAUT = 'Jazzyrux/idle-city'
const VILLE_GIT_REMOTE_DEFAUT = 'ssh://git@ssh.github.com:443/Jazzyrux/idle-city.git'

function villeGitConfig(env = {}) {
  const e = { ...(globalThis.process?.env || {}), ...(env || {}) }
  const repo = String(e.IDLE_GIT_REPO || VILLE_GIT_REPO_DEFAUT).trim().replace(/\.git$/, '')
  const remote = String(e.IDLE_GIT_REMOTE || VILLE_GIT_REMOTE_DEFAUT).trim()
  const apiBase = String(e.IDLE_GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '')
  const local = !/^(ssh:\/\/|git@|https?:\/\/)/i.test(remote)
  const prMode = String(e.IDLE_GIT_PR_MODE || (local ? 'api' : 'workflow')).toLowerCase()
  const timeout = Math.max(1000, Math.min(180000, Number(e.IDLE_GIT_PR_TIMEOUT_MS) || 60000))
  return { repo, remote, apiBase, local, prMode, timeout, owner: repo.split('/')[0] || '', nom: repo.split('/')[1] || repo }
}

async function villeGitLireCle(db, env = {}) {
  await villeGitEnsure(db)
  const fs = villeGitBuiltin('node:fs')
  const path = villeGitBuiltin('node:path')
  const os = villeGitBuiltin('node:os')
  const e = { ...(globalThis.process?.env || {}), ...(env || {}) }
  try {
    const row = await sql(db, "SELECT secret_chiffre, empreinte FROM ville_cles_coffre WHERE fournisseur='github-deploy-key' AND portee='git' ORDER BY id DESC LIMIT 1").first()
    if (row?.secret_chiffre) {
      const cle = await villeGitDechiffrer(db, row.secret_chiffre)
      if (cle) return { ok: true, cle, source: 'coffre' }
    }
  } catch {}
  const direct = [e.IDLE_GIT_SSH_KEY_PEM, e.GITHUB_DEPLOY_KEY, e.IDLE_DEPLOY_KEY].find(v => v && /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(String(v)))
  if (direct) return { ok: true, cle: String(direct).replace(/\\n/g, '\n'), source: 'environnement' }
  const noms = [e.IDLE_GIT_SSH_KEY, e.GIT_SSH_KEY, e.IDLE_GIT_KEY_PATH, e.GITHUB_DEPLOY_KEY_PATH].filter(Boolean).map(String)
  for (const v of noms) {
    if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(v)) return { ok: true, cle: v.replace(/\\n/g, '\n'), source: 'environnement' }
    try { if (fs?.existsSync?.(v)) { const cle = fs.readFileSync(v, 'utf8'); if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(cle)) return { ok: true, cle, source: 'environnement' } } } catch {}
  }
  const homes = []
  if (os?.homedir) { try { homes.push(os.homedir()) } catch {} }
  homes.push('/home/node', '/root')
  const dossiers = ['/data/.ssh', ...homes.map(h => path?.join ? path.join(h, '.ssh') : h + '/.ssh')]
  for (const dir of dossiers) for (const nom of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
    const p = path?.join ? path.join(dir, nom) : dir + '/' + nom
    try { if (fs?.existsSync?.(p)) { const cle = fs.readFileSync(p, 'utf8'); if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(cle)) return { ok: true, cle, source: 'environnement:' + p } } } catch {}
  }
  return { ok: false, source: null, error: 'Aucune clé de déploiement SSH trouvée : enregistrez-la au coffre (GitHub · clé de déploiement) ou définissez IDLE_GIT_SSH_KEY (chemin ou contenu).' }
}

async function villeGitOutilVersion(nom, env = {}) {
  const cp = villeGitBuiltin('node:child_process')
  if (!cp) return { dispo: false, version: null, erreur: `${nom} absent du runtime (child_process indisponible).` }
  const e = { ...(globalThis.process?.env || {}), ...(env || {}) }
  const bin = nom === 'git' ? (e.IDLE_GIT_BIN || 'git') : (e.IDLE_SSH_BIN || 'ssh')
  const args = nom === 'git' ? ['--version'] : ['-V']
  const PATH = e.PATH !== undefined ? String(e.PATH) : '/usr/local/bin:/usr/bin:/bin'
  return await new Promise(resolve => {
    try {
      cp.execFile(bin, args, { timeout: 5000, maxBuffer: 64 * 1024, env: { PATH, HOME: e.HOME || '/tmp', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } }, (error, stdout, stderr) => {
        const sortie = String(stdout || stderr || '').trim().split('\n')[0].trim()
        if (!error) resolve({ dispo: true, version: sortie.slice(0, 100), erreur: null })
        else if (error.code === 'ENOENT') resolve({ dispo: false, version: null, erreur: `${nom} absent du runtime (binaire introuvable dans PATH).` })
        else resolve({ dispo: false, version: null, erreur: `${nom} inutilisable : ${String(sortie || error.message || error).slice(0, 160)}` })
      })
    } catch (err) {
      resolve({ dispo: false, version: null, erreur: `${nom} absent du runtime : ${String(err?.message || err).slice(0, 120)}` })
    }
  })
}

async function villeGitOutilsRuntime(env = {}) {
  const [git, ssh] = await Promise.all([villeGitOutilVersion('git', env), villeGitOutilVersion('ssh', env)])
  const manquants = [git.dispo ? null : 'git', ssh.dispo ? null : 'ssh'].filter(Boolean)
  const details = [git, ssh].filter(x => !x.dispo).map(x => x.erreur).filter(Boolean)
  return {
    ok: manquants.length === 0, git: git.dispo, ssh: ssh.dispo,
    versions: { git: git.version, ssh: ssh.version }, manquants, erreurs: details,
    erreur: manquants.length ? `Accès git impossible : ${manquants.join(' et ')} absent(s) ou inutilisable(s) au runtime${details.length ? ' (' + details.join(' ; ') + ')' : ''}.` : null,
  }
}

async function villeGitExec(args, { cwd, env = {}, timeout = 30000, maxBuffer = 2 * 1024 * 1024 } = {}) {
  const cp = villeGitBuiltin('node:child_process')
  if (!cp) return { ok: false, code: 1, stdout: '', stderr: '', error: 'git indisponible dans ce runtime.' }
  const base = { PATH: globalThis.process?.env?.PATH || '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', ...env }
  return await new Promise(resolve => {
    try {
      cp.execFile('git', args, { cwd, env: base, timeout, maxBuffer }, (error, stdout, stderr) => {
        const code = error ? (Number.isInteger(error.code) ? error.code : 1) : 0
        resolve({ ok: code === 0 && !error?.killed, code, stdout: String(stdout || ''), stderr: String(stderr || ''), error: error && !stdout && !stderr ? String(error.message || error) : '' })
      })
    } catch (e) { resolve({ ok: false, code: 1, stdout: '', stderr: '', error: String(e?.message || e) }) }
  })
}

function villeGitSlug(v, max = 40) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'mission'
}

function villeGitCheminLivraison(brut, defaut) {
  let rel = String(brut || '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel) rel = defaut
  if (rel.length > 140 || rel.includes('..') || rel.includes('\0')) throw Error('Chemin de livraison invalide (pas de .. ni chemin long).')
  if (!/^livraisons\/[A-Za-z0-9._/-]+\.(md|txt|json)$/.test(rel)) throw Error('Le fichier de livraison doit être sous livraisons/ avec une extension .md, .txt ou .json.')
  return rel
}

function villeGitBranche(agent, titre, at) {
  const base = `idle-mission/${villeGitSlug(agent, 18)}-${villeGitSlug(titre, 36)}-${Number(at).toString(36)}`
  const branche = base.slice(0, 120)
  if (!branche.startsWith('idle-mission/') || branche === 'idle-mission/main' || /(^|\/)(main|master)($|\/)/.test(branche)) throw Error('Branche refusée : jamais de push sur main.')
  return branche
}

async function villeGitPR(db, env, cfg, { branche, titre, corps, commit }) {
  const entetes = { accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'idle-city-github' }
  if (cfg.prMode === 'api') {
    const url = `${cfg.apiBase}/repos/${cfg.repo}/pulls`
    const r = await fetch(url, {
      method: 'POST', headers: entetes, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ title: titre, body: corps, head: branche, base: 'main' }),
    })
    let data = null
    try { data = await r.json() } catch {}
    if (!r.ok) throw Error(`API GitHub PR HTTP ${r.status} : ${String(data?.message || data?.error || 'refus').slice(0, 200)}`)
    if (!data || data.number == null || !data.html_url) throw Error('Réponse de l’API GitHub sans numéro ni URL de PR.')
    return {
      numero: Number(data.number), url: String(data.html_url), etat: String(data.state || 'open'), titre: String(data.title || titre),
      brouillon: data.draft ? 1 : 0, fusionnee: data.merged_at ? 1 : 0, source: 'api',
      reponse: { number: data.number, html_url: data.html_url, state: data.state || null, draft: Boolean(data.draft), merged_at: data.merged_at || null, title: data.title || null, head: data.head?.ref || branche, base: data.base?.ref || 'main', commit },
    }
  }
  // Mode réel sans jeton : la PR est ouverte par le workflow GitHub Actions du dépôt au push de la branche.
  // Sondage espacé (5 s par défaut) pour rester loin de la limite de l'API publique non authentifiée (60 requêtes/h).
  const intervalle = Math.max(1000, Math.min(15000, Number(env?.IDLE_GIT_PR_POLL_MS) || 5000))
  const fin = Date.now() + cfg.timeout
  const urlListe = `${cfg.apiBase}/repos/${cfg.repo}/pulls?head=${encodeURIComponent(cfg.owner + ':' + branche)}&state=all&per_page=5`
  let derniereErreur = ''
  await new Promise(res => setTimeout(res, Math.min(2000, intervalle)))
  while (Date.now() < fin) {
    try {
      const r = await fetch(urlListe, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'idle-city-github' }, signal: AbortSignal.timeout(10000) })
      if (!r.ok) {
        derniereErreur = r.status === 403 ? 'HTTP 403 (limite de l’API GitHub publique ou accès refusé)' : 'HTTP ' + r.status
      } else {
        const liste = await r.json().catch(() => [])
        const pr = Array.isArray(liste) ? liste.find(x => x?.head?.ref === branche && x?.html_url) : null
        if (pr) {
          return {
            numero: Number(pr.number), url: String(pr.html_url), etat: String(pr.state || 'open'), titre: String(pr.title || titre),
            brouillon: pr.draft ? 1 : 0, fusionnee: pr.merged_at ? 1 : 0, source: 'github-actions',
            reponse: { number: pr.number, html_url: pr.html_url, state: pr.state || null, draft: Boolean(pr.draft), merged_at: pr.merged_at || null, title: pr.title || null, head: pr.head?.ref || branche, base: pr.base?.ref || 'main', commit: pr.head?.sha || commit },
          }
        }
      }
    } catch (e) { derniereErreur = String(e?.message || e).slice(0, 120) }
    await new Promise(res => setTimeout(res, intervalle))
  }
  throw Error(`PR non confirmée par l’API GitHub après ${Math.round(cfg.timeout / 1000)} s (branche poussée, workflow d’ouverture de PR en attente ou en échec${derniereErreur ? ' : ' + derniereErreur : ''}).`)
}

async function villeGitMissionPublier(db, env, chOrId, args = {}, ctx = {}) {
  await villeGitEnsure(db)
  const fs = villeGitBuiltin('node:fs')
  const path = villeGitBuiltin('node:path')
  const os = villeGitBuiltin('node:os')
  const at = Number.isFinite(ctx.at) ? ctx.at : Date.now()
  const ch = chOrId && typeof chOrId === 'object' && chOrId.id ? chOrId : ((await getPersonnage(db, String(chOrId || args.agent || 'taizi')).catch(() => null)) || { id: String(chOrId || args.agent || 'taizi'), name: String(args.agent || 'Taizi') })
  const agent = String(ch.id || 'taizi')
  const titreBrut = String(args.titre || '').trim().slice(0, 120)
  const mission = String(args.mission || '').trim().slice(0, 2000) || titreBrut
  if (!mission) return { ok: false, status: 400, error: 'Mission vide : décrivez la livraison à publier.' }
  const titre = titreBrut || mission.split('\n')[0].slice(0, 80)
  const cfg = villeGitConfig(env)
  const stamp = at.toString(36)
  const branche = villeGitBranche(agent, titre, at)
  const defautFichier = `livraisons/github/${villeGitSlug(agent, 18)}-${villeGitSlug(titre, 36)}-${stamp}.md`
  let fichier
  try { fichier = villeGitCheminLivraison(args.fichier || args.chemin, defautFichier) } catch (e) { return { ok: false, status: 400, error: String(e?.message || e) } }
  const dateIso = new Date(at).toISOString()
  const contenu = String(args.contenu || '').trim().slice(0, 20000) || `# ${titre}\n\nMission réelle Idle City publiée par l’agent ${ch.name || agent} (\`${agent}\`) le ${dateIso}.\n\n## Demande\n\n${mission}\n\n## Livraison\n\n- Dépôt : \`${cfg.repo}\`\n- Branche : \`${branche}\`\n- Fichier : \`${fichier}\`\n- Aucun push direct sur \`main\` : la PR est ouverte depuis cette branche.\n`
  const messageSujet = `Mission ${agent} : ${titre}`.slice(0, 110)
  const messageCorps = `Livraison réelle de la mission Idle City.\n\nAgent : ${ch.name || agent} (${agent})\nMission : ${mission}\nFichier : ${fichier}\nBranche : ${branche}`.slice(0, 3000)
  const commitUrlBase = `https://github.com/${cfg.repo}`
  const outils = await villeGitOutilsRuntime(env)
  const ins = await sql(db, `INSERT INTO ville_git_missions(at,maj,agent,agent_nom,mission,titre,repo,remote,branche,fichier,forge,etat,preuve)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, at, at, agent, ch.name || agent, mission, titre, cfg.repo, cfg.remote, branche, fichier, cfg.prMode === 'api' ? 'api' : 'github-actions', 'en_cours', JSON.stringify({ cle_source: null, outils: { git: outils.git, ssh: outils.ssh } })).run()
  const id = ins.meta.last_row_id
  const maj = async (champs, params) => { try { await sql(db, `UPDATE ville_git_missions SET ${champs}, maj=? WHERE id=?`, ...params, Date.now(), id).run() } catch {} }
  let tmp = null, keyTmp = null
  let commit = null
  try {
    if (!outils.ok) {
      const err = Error(outils.erreur || 'Outils git/ssh absents du runtime.')
      err.status = 503
      throw err
    }
    let cle = { ok: true, cle: null, source: 'remote-local' }
    if (!cfg.local) {
      cle = await villeGitLireCle(db, env)
      if (!cle.ok) throw Error(cle.error || 'Clé de déploiement SSH absente.')
    }
    const racine = String(env?.ATLAS_DATA_ROOT || globalThis.process?.env?.ATLAS_DATA_ROOT || globalThis.process?.cwd?.() || '.').replace(/\/+$/, '')
    const baseTravail = path.join(racine, '.starnet-workspace', 'git')
    fs.mkdirSync(baseTravail, { recursive: true })
    tmp = fs.mkdtempSync(path.join(baseTravail, 'mission-'))
    const repoDir = path.join(tmp, 'repo')
    const homeTmp = path.join(tmp, 'home')
    fs.mkdirSync(homeTmp, { recursive: true })
    const gitEnv = {
      HOME: homeTmp, GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: ch.name || agent, GIT_AUTHOR_EMAIL: `${agent}@idle-city.local`,
      GIT_COMMITTER_NAME: ch.name || agent, GIT_COMMITTER_EMAIL: `${agent}@idle-city.local`,
    }
    if (!cfg.local) {
      keyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idle-git-key-'))
      const keyPath = path.join(keyTmp, 'id_deploy')
      fs.writeFileSync(keyPath, String(cle.cle).endsWith('\n') ? cle.cle : cle.cle + '\n', { mode: 0o600 })
      try { fs.chmodSync(keyPath, 0o600) } catch {}
      const knownHosts = path.join(keyTmp, 'known_hosts')
      const q = s => "'" + String(s).replace(/'/g, "'\\''") + "'"
      gitEnv.GIT_SSH_COMMAND = `ssh -i ${q(keyPath)} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${q(knownHosts)} -o BatchMode=yes`
      await maj('preuve=?', [JSON.stringify({ cle_source: cle.source })])
    }
    const clone = await villeGitExec(['clone', '--depth', '1', '--branch', 'main', '--single-branch', cfg.remote, repoDir], { cwd: tmp, env: gitEnv, timeout: 60000 })
    if (!clone.ok) throw Error('Clone du dépôt impossible : ' + (clone.stderr || clone.error || clone.stdout).trim().slice(0, 300))
    const creer = await villeGitExec(['checkout', '-b', branche], { cwd: repoDir, env: gitEnv })
    if (!creer.ok) throw Error('Création de branche impossible : ' + (creer.stderr || creer.error).trim().slice(0, 200))
    const cible = path.resolve(repoDir, fichier)
    const relatif = path.relative(repoDir, cible).replace(/\\/g, '/')
    if (relatif !== fichier || relatif.startsWith('..')) throw Error('Chemin de livraison hors du dépôt refusé.')
    fs.mkdirSync(path.dirname(cible), { recursive: true })
    fs.writeFileSync(cible, contenu, 'utf8')
    const add = await villeGitExec(['add', '--', fichier], { cwd: repoDir, env: gitEnv })
    if (!add.ok) throw Error('Ajout git impossible : ' + (add.stderr || add.error).trim().slice(0, 200))
    const commitRes = await villeGitExec(['commit', '-m', messageSujet, '-m', messageCorps], { cwd: repoDir, env: gitEnv })
    if (!commitRes.ok) throw Error('Commit impossible : ' + (commitRes.stderr || commitRes.stdout || commitRes.error).trim().slice(0, 300))
    const rev = await villeGitExec(['rev-parse', 'HEAD'], { cwd: repoDir, env: gitEnv })
    commit = rev.stdout.trim()
    if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Hash de commit invalide : ' + commit.slice(0, 80))
    const commitUrl = `${commitUrlBase}/commit/${commit}`
    const brancheUrl = `${commitUrlBase}/tree/${encodeURIComponent(branche)}`
    await maj('commit_hash=?,commit_url=?,branche_url=?,etat=?', [commit, commitUrl, brancheUrl, 'commit_local'])
    if (branche === 'main' || branche === 'master' || branche.endsWith('/main')) throw Error('Push direct sur main interdit.')
    const push = await villeGitExec(['push', 'origin', `refs/heads/${branche}:refs/heads/${branche}`], { cwd: repoDir, env: gitEnv, timeout: 60000 })
    if (!push.ok) throw Error('Push de la branche impossible : ' + (push.stderr || push.error || push.stdout).trim().slice(0, 300))
    const verif = await villeGitExec(['ls-remote', '--heads', 'origin', branche], { cwd: repoDir, env: gitEnv, timeout: 30000 })
    const refDistante = verif.stdout.trim().split(/\s+/)[0] || ''
    if (!verif.ok || refDistante !== commit) throw Error('La branche poussée n’est pas confirmée par origin (hash distant ' + (refDistante || '—') + ').')
    await maj('push_ok=1,etat=?,preuve=?', ['branche_poussee', JSON.stringify({ cle_source: cle.source, push: push.stdout.trim().slice(0, 400), ref_distante: refDistante, commit_url: commitUrl, branche_url: brancheUrl })])
    const pr = await villeGitPR(db, env, cfg, { branche, titre: messageSujet, corps: messageCorps, commit })
    const preuve = { cle_source: cle.source, outils: { git: outils.versions.git, ssh: outils.versions.ssh }, branche, commit_hash: commit, commit_url: commitUrl, branche_url: brancheUrl, push_ok: true, ref_distante: refDistante, api_pr: pr.reponse, forge: pr.source, fichier }
    await maj('pr_numero=?,pr_url=?,pr_etat=?,pr_titre=?,pr_source=?,forge=?,etat=?,erreur=NULL,preuve=?', [pr.numero, pr.url, pr.etat, pr.titre, pr.source, pr.source, 'reussie', JSON.stringify(preuve)])
    const row = await sql(db, 'SELECT * FROM ville_git_missions WHERE id=?', id).first()
    return { ok: true, mission: villeGitMissionView(row), resume: `branche ${branche} poussée · commit ${commit.slice(0, 10)} · PR n°${pr.numero} (${pr.etat}) ${pr.url}`, sortie: `Mission publiée sur ${cfg.repo}.\nBranche : ${branche}\nCommit : ${commit}\nPR n°${pr.numero} · état GitHub : ${pr.etat}\nURL : ${pr.url}` }
  } catch (e) {
    const erreur = String(e?.message || e).slice(0, 500)
    await maj('etat=?,erreur=?', [commit ? 'branche_poussee' : 'echec', erreur])
    const row = await sql(db, 'SELECT * FROM ville_git_missions WHERE id=?', id).first()
    return { ok: false, status: Number(e?.status) || 502, error: erreur, message: erreur, mission: villeGitMissionView(row), resume: `échec mission GitHub n°${id} : ${erreur}`, sortie: `Échec de la mission GitHub n°${id} : ${erreur}` }
  } finally {
    try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
    try { if (keyTmp) fs.rmSync(keyTmp, { recursive: true, force: true }) } catch {}
  }
}

function villeGitMissionView(r) {
  if (!r) return null
  let preuve = null
  try { preuve = r.preuve ? JSON.parse(r.preuve) : null } catch {}
  return {
    id: r.id, at: r.at, maj: r.maj, agent: r.agent, agent_nom: r.agent_nom, mission: r.mission, titre: r.titre,
    repo: r.repo, remote: r.remote, branche: r.branche, fichier: r.fichier,
    commit_hash: r.commit_hash || null, commit_url: r.commit_url || null, branche_url: r.branche_url || null,
    push_ok: Number(r.push_ok) === 1, pr_numero: r.pr_numero ?? null, pr_url: r.pr_url || null, pr_etat: r.pr_etat || null,
    pr_titre: r.pr_titre || null, pr_source: r.pr_source || null, forge: r.forge || null,
    etat: r.etat, erreur: r.erreur || null, preuve,
  }
}

async function villeGitVue(db, env = {}) {
  await villeGitEnsure(db)
  const cfg = villeGitConfig(env)
  let rows = []
  try { rows = (await sql(db, 'SELECT * FROM ville_git_missions ORDER BY id DESC LIMIT 30').all()).results || [] } catch {}
  const [cle, outils] = await Promise.all([
    villeGitLireCle(db, env).catch(() => ({ ok: false, error: 'Lecture de la clé impossible.' })),
    villeGitOutilsRuntime(env).catch(e => ({ ok: false, git: false, ssh: false, versions: { git: null, ssh: null }, manquants: ['git', 'ssh'], erreurs: [String(e?.message || e)], erreur: 'Sonde des outils git/ssh impossible : ' + String(e?.message || e) })),
  ])
  const cleOk = Boolean(cle.ok)
  const outilsOk = Boolean(outils.ok)
  const pret = cleOk && outilsOk
  const erreur = !outilsOk ? (outils.erreur || 'Outils git/ssh absents du runtime.') : (cleOk ? null : (cle.error || 'Aucune clé de déploiement SSH trouvée.'))
  return {
    ok: true, at: Date.now(), total: rows.length,
    depot: {
      repo: cfg.repo, remote: cfg.remote, branche_protegee: 'main', forge: cfg.prMode === 'api' ? 'api' : 'github-actions',
      outils: { git: Boolean(outils.git), ssh: Boolean(outils.ssh) },
      outils_versions: outils.versions || { git: null, ssh: null },
      outils_ok: outilsOk, outils_manquants: outils.manquants || [], outils_erreur: outils.erreur || null,
      cle_stockee: cleOk, cle_source: cleOk ? cle.source : null,
      cle_presente: pret, cle_erreur: erreur, pret, erreur,
    },
    missions: rows.map(villeGitMissionView),
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeGitTestHooks = { villeGitEnsure, villeGitConfig, villeGitLireCle, villeGitOutilsRuntime, villeGitMissionPublier, villeGitVue, villeGitChiffrer, villeGitDechiffrer, villeGitBranche }
}
