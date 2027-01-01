// Idle City · moteur d'agent réel (OpenClaw) : la demande entre, l'agent raisonne avec
// le modèle réel et appelle de vrais outils (fichiers, commandes, web, pages, mémoire,
// sous-agents). Chaque appel et son résultat sont tracés en base et visibles dans le fil.
// Aucun budget, plafond, approbation ni permission n'arrête une demande.

function villeOcBuiltin(name) {
  try { return globalThis.process?.getBuiltinModule?.(name) || null } catch { return null }
}
function villeOcRacine() {
  const p = villeOcBuiltin('node:path')
  const root = p ? p.resolve(String(globalThis.process?.env?.ATLAS_DATA_ROOT || globalThis.process?.cwd?.() || '.')) : '.'
  return root
}
function villeOcDossierAgent(ch) {
  const p = villeOcBuiltin('node:path'), fs = villeOcBuiltin('node:fs')
  const root = p ? p.join(villeOcRacine(), '.starnet-workspace', 'agents', String(ch?.id || 'agent').replace(/[^a-zA-Z0-9_-]/g, '_')) : '.'
  try { fs?.mkdirSync?.(root, { recursive: true }) } catch {}
  return root
}
const VILLE_OC_SECRETS = /(^|\/)(\.env(\.|$)|\.git(\/|$)|node_modules(\/|$)|backups(\/|$)|\.idle[^/]*|data\/atlas\/)/i
function villeOcChemin(ch, chemin, { ecriture = false } = {}) {
  const p = villeOcBuiltin('node:path')
  if (!p) throw Error('Système de fichiers indisponible dans ce runtime.')
  const brut = String(chemin || '').trim()
  if (!brut) throw Error('Chemin manquant.')
  if (brut.includes('\0')) throw Error('Chemin invalide.')
  const base = villeOcRacine()
  const cible = p.resolve(base, brut)
  const rel = p.relative(base, cible).replace(/\\/g, '/')
  if (rel.startsWith('..') || p.isAbsolute(rel)) throw Error('Chemin hors du projet refusé : ' + brut)
  if (VILLE_OC_SECRETS.test(rel)) throw Error('Chemin protégé refusé : ' + rel)
  if (ecriture && rel === '') throw Error('Écriture sur la racine refusée.')
  return { cible, rel, base }
}

function villeOcHtmlTexte(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#x27;|&#39;|&apos;/gi, "'").replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)) } catch { return ' ' } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)) } catch { return ' ' } })
    .replace(/\s+/g, ' ').trim()
}
function villeOcUrlPublique(raw, { local = false } = {}) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch { throw Error('URL invalide : ' + String(raw || '').slice(0, 120)) }
  if (!/^https?:$/.test(u.protocol)) throw Error('Seules les URL http(s) sont autorisées.')
  const h = u.hostname.toLowerCase()
  if (u.username || u.password) throw Error('URL avec identifiants refusée.')
  const privee = h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '::1' || h === '[::1]' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^0\./.test(h)
  if (privee && !local) throw Error('Adresse locale ou privée refusée : ' + h)
  return u
}
// Commande shell sensible : une approbation réelle est exigée avant exécution.
// Les commandes courantes (echo, ls, cat, node -e, tests) restent directes.
function villeOcCommandeSensible(commande) {
  const c = String(commande || '')
  if (/(^|[;&|]\s*|\s)(rm|rmdir)\s+/.test(c) || /\brm\s+-[a-z]*[rf]/i.test(c)) return { type: 'suppression', motif: 'suppression de fichiers' }
  if (/(^|\s)(sudo|su|chown|chmod|mkfs|mount|umount|shutdown|reboot|poweroff|halt|kill|pkill|killall)\b/.test(c)) return { type: 'systeme', motif: 'action système' }
  if (/\bdd\s+if=/.test(c)) return { type: 'disque', motif: 'écriture disque brute' }
  if (/\bgit\s+(push|reset|clean|rebase|checkout|merge)\b/.test(c)) return { type: 'git', motif: 'opération git sensible' }
  if (/\b(npm|yarn|pnpm)\s+(publish|install|add|remove|uninstall)\b/.test(c) || /\b(pip|apt|apt-get)\s+(install|remove|uninstall)\b/.test(c)) return { type: 'paquets', motif: 'installation ou suppression de paquets' }
  if (/\b(curl|wget)\b[^|]*\|\s*(sh|bash|zsh)\b/.test(c)) return { type: 'reseau', motif: 'script distant pipé vers un shell' }
  if (/\b(mv|cp)\s+/.test(c) && /\s(\/(etc|usr|var|app|data|home|root)\b|~\/)/.test(c)) return { type: 'ecriture', motif: 'écriture hors espace de travail' }
  if (/>\s*\/(?!dev\/null\b)/.test(c)) return { type: 'ecriture', motif: 'redirection vers un chemin absolu' }
  return null
}
function villeOcChromiumExecutable() {
  const fs = villeOcBuiltin('node:fs')
  const proc = villeOcBuiltin('node:process')
  const env = proc?.env || globalThis.process?.env || {}
  const candidats = [env.IDLE_CHROMIUM, env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, env.CHROMIUM_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']
  for (const p of candidats) { if (p && fs?.existsSync?.(p)) return p }
  return null
}
async function villeOcFetch(url, { timeout = 15000, headers = {} } = {}) {
  const fetchImpl = globalThis.fetch
  let cible = String(url)
  for (let i = 0; i < 4; i++) {
    const u = villeOcUrlPublique(cible)
    const r = await fetchImpl(u.href, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'accept-language': 'fr-FR,fr;q=0.9', ...headers }, signal: AbortSignal.timeout(timeout) })
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location')
      if (!loc) throw Error('Redirection sans adresse.')
      cible = new URL(loc, u.href).href
      continue
    }
    if (!r.ok) throw Error('HTTP ' + r.status + ' sur ' + u.hostname)
    const type = String(r.headers.get('content-type') || '')
    const texte = await r.text()
    return { url: u.href, type, texte }
  }
  throw Error('Trop de redirections.')
}

// Schémas d'outils au format OpenAI function-calling (envoyés au modèle réel).
function villeOcAgentSchemas() {
  return [
    { type: 'function', function: { name: 'lire_fichier', description: 'Lire un fichier texte réel du projet ou du dossier de travail de l’agent.', parameters: { type: 'object', properties: { chemin: { type: 'string', description: 'Chemin relatif du fichier, ex. package.json ou notes.txt' }, limite: { type: 'integer', description: 'Nombre maximum de caractères renvoyés (défaut 6000).' } }, required: ['chemin'] } } },
    { type: 'function', function: { name: 'ecrire_fichier', description: 'Écrire un fichier réel dans le projet (le contenu est relu après écriture).', parameters: { type: 'object', properties: { chemin: { type: 'string', description: 'Chemin relatif, ex. notes/resultat.txt' }, contenu: { type: 'string', description: 'Contenu texte complet du fichier.' } }, required: ['chemin', 'contenu'] } } },
    { type: 'function', function: { name: 'lister_fichiers', description: 'Lister les fichiers et dossiers réels d’un dossier du projet.', parameters: { type: 'object', properties: { dossier: { type: 'string', description: 'Dossier relatif (défaut .).' } } } } },
    { type: 'function', function: { name: 'executer_commande', description: 'Exécuter une vraie commande shell dans le conteneur du projet et renvoyer sortie et code de sortie. Une commande sensible (rm, sudo, chmod, git push, installation de paquets…) est refusée sans approbation : la première tentative crée une demande en attente et renvoie son numéro ; après approbation, rappeler la commande avec approbation_id.', parameters: { type: 'object', properties: { commande: { type: 'string', description: 'Commande shell, ex. node -v ou npm test' }, delai_ms: { type: 'integer', description: 'Délai maximum en millisecondes (défaut 15000, max 60000).' }, approbation_id: { type: 'integer', description: 'Numéro de l’approbation accordée pour une commande sensible.' } }, required: ['commande'] } } },
    { type: 'function', function: { name: 'recherche_web', description: 'Chercher réellement sur le web et renvoyer les titres, adresses et extraits trouvés.', parameters: { type: 'object', properties: { requete: { type: 'string', description: 'Mots-clés de recherche.' } }, required: ['requete'] } } },
    { type: 'function', function: { name: 'lire_page', description: 'Ouvrir une page web réelle (http/https public) et en extraire le titre et le texte lisible.', parameters: { type: 'object', properties: { url: { type: 'string', description: 'Adresse http(s) publique.' }, limite: { type: 'integer', description: 'Nombre maximum de caractères (défaut 4000).' } }, required: ['url'] } } },
    { type: 'function', function: { name: 'navigateur_ouvrir', description: 'Ouvrir une page dans un vrai navigateur headless Chromium (Playwright), attendre son rendu, puis extraire le titre et le texte visible ou le contenu d’un sélecteur CSS.', parameters: { type: 'object', properties: { url: { type: 'string', description: 'Adresse http(s) publique à ouvrir.' }, selecteur: { type: 'string', description: 'Sélecteur CSS facultatif, ex. #resultat ou main' }, limite: { type: 'integer', description: 'Nombre maximum de caractères renvoyés (défaut 4000).' } }, required: ['url'] } } },
    { type: 'function', function: { name: 'memoire_ecrire', description: 'Enregistrer un souvenir durable pour cet agent avec sa provenance réelle (session courante, tâche et livraison si connues).', parameters: { type: 'object', properties: { texte: { type: 'string', description: 'Information à retenir.' }, tache: { type: 'string', description: 'Numéro de tâche réelle liée (facultatif).' }, livraison: { type: 'string', description: 'Numéro de livraison réelle liée (facultatif).' } }, required: ['texte'] } } },
    { type: 'function', function: { name: 'memoire_lire', description: 'Relire les souvenirs de l’agent par le sens (même conversation et souvenirs durables), avec leur provenance.', parameters: { type: 'object', properties: { requete: { type: 'string', description: 'Question ou mots-clés facultatifs.' } } } } },
    { type: 'function', function: { name: 'sous_agent', description: 'Confier une mission à un autre agent (sous-agent réel) et recevoir sa réponse.', parameters: { type: 'object', properties: { agent: { type: 'string', description: 'Identifiant d’un agent de la ville (facultatif).' }, mission: { type: 'string', description: 'Demande précise confiée au sous-agent.' } }, required: ['mission'] } } },
    { type: 'function', function: { name: 'competence', description: 'Invoquer une compétence réelle du catalogue OpenClaw et recevoir son instruction réelle avant d’agir.', parameters: { type: 'object', properties: { code: { type: 'string', description: 'Code de la compétence : ' + (typeof villeOcCompetencesCatalogue === 'function' ? villeOcCompetencesCatalogue().map(c => c.code).join(', ') : 'fichiers, code, web, memoire') } }, required: ['code'] } } },
    { type: 'function', function: { name: 'workflow', description: 'Exécuter un workflow réel de plusieurs outils tracés (ex. etat_projet : lit package.json et liste la racine).', parameters: { type: 'object', properties: { code: { type: 'string', description: 'Code du workflow : ' + (typeof villeOcWorkflowsDef === 'function' ? villeOcWorkflowsDef().map(w => w.code).join(', ') : 'etat_projet') } }, required: ['code'] } } },
    { type: 'function', function: { name: 'git_livrer', description: 'Publier une livraison réelle sur le dépôt GitHub de la ville avec une deploy key SSH : créer une branche dédiée, écrire un fichier de livraison, commiter, pousser la branche sur origin et ouvrir une PR réelle. Jamais de push direct sur main. À utiliser pour livrer un document ou une amélioration réelle dans le dépôt.', parameters: { type: 'object', properties: { mission: { type: 'string', description: 'Mission réelle à livrer, précise et vérifiable.' }, titre: { type: 'string', description: 'Titre court de la livraison (facultatif).' }, contenu: { type: 'string', description: 'Contenu Markdown du fichier de livraison (facultatif).' }, fichier: { type: 'string', description: 'Chemin sous livraisons/ (facultatif, ex. livraisons/mission.md).' } }, required: ['mission'] } } },
    { type: 'function', function: { name: 'mission_router', description: 'Créer une vraie tâche de mission dans la ville et la router aux ministères (zhongshu planifie, menxia contrôle, shangshu distribue). À utiliser pour toute demande d’organisation ou de projet, par exemple « organise une fête de quartier demain ».', parameters: { type: 'object', properties: { mission: { type: 'string', description: 'Demande complète et précise du propriétaire.' }, titre: { type: 'string', description: 'Titre court facultatif de la tâche.' } }, required: ['mission'] } } },
    { type: 'function', function: { name: 'gateway_etat', description: 'Consulter l’état réel de la gateway : fournisseurs, bassins direction et micro, modèle actif et journal récent.', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'gateway_redemarrer', description: 'Redémarrer réellement la gateway : elle est reconstruite depuis la base et le redémarrage est inscrit au journal.', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'modele_changer', description: 'Changer le fournisseur ou le modèle d’un bassin (direction payant ou micro gratuit) ; le choix est enregistré en base et la gateway rechargée.', parameters: { type: 'object', properties: { bassin: { type: 'string', enum: ['direction', 'micro'], description: 'Bassin à modifier.' }, modele: { type: 'string', description: 'Nom du modèle (facultatif : modèle actuel du fournisseur).' }, fournisseur: { type: 'string', description: 'Nom ou slug du fournisseur (facultatif : fournisseur actuel du bassin).' } }, required: ['bassin'] } } },
    { type: 'function', function: { name: 'cle_ajouter', description: 'Ajouter un fournisseur et sa clé après un test HTTP réel : si la clé est fausse, le code HTTP réel est renvoyé et rien n’est écrit ; si elle est valide, elle est rangée au coffre (jamais réaffichée) et la gateway rechargée.', parameters: { type: 'object', properties: { nom: { type: 'string', description: 'Nom du fournisseur.' }, slug: { type: 'string', description: 'Slug facultatif du fournisseur.' }, base_url: { type: 'string', description: 'Base URL compatible OpenAI.' }, modele: { type: 'string', description: 'Modèle par défaut du fournisseur.' }, cle: { type: 'string', description: 'Clé secrète ; testée puis rangée chiffrée au coffre, jamais réaffichée.' }, type: { type: 'string', enum: ['payant', 'gratuit'], description: 'payant pour la direction, gratuit pour le micro (déduit du nom si absent).' } }, required: ['nom', 'base_url', 'modele', 'cle'] } } },
    { type: 'function', function: { name: 'fournisseur_changer', description: 'Changer de fournisseur primaire pour un agent précis (champ agent) ou pour toute la ville (agent absent ou ville). Enregistré en base, routeur rechargé et journalisé.', parameters: { type: 'object', properties: { agent: { type: 'string', description: 'Identifiant de l’agent ; absent ou ville = toute la ville.' }, fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur à utiliser en primaire.' }, modele: { type: 'string', description: 'Modèle du fournisseur (facultatif).' }, bassin: { type: 'string', enum: ['direction', 'micro'], description: 'Bassin facultatif.' } } } } },
    { type: 'function', function: { name: 'fournisseur_essai', description: 'Remettre un fournisseur ou un compte en essai après un repos Retry-After : efface son repos dans la table des comptes, refait une mesure HTTP réelle et renvoie le code obtenu.', parameters: { type: 'object', properties: { fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur.' }, compte: { type: 'string', description: 'Compte précis facultatif.' } }, required: ['fournisseur'] } } },
    { type: 'function', function: { name: 'cle_remplacer', description: 'Remplacer la clé d’un fournisseur existant après un test HTTP réel : si la clé est fausse, le code HTTP réel est renvoyé et rien n’est écrit.', parameters: { type: 'object', properties: { fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur.' }, cle: { type: 'string', description: 'Nouvelle clé secrète ; testée puis rangée au coffre.' }, modele: { type: 'string', description: 'Modèle facultatif associé au test.' }, compte: { type: 'string', description: 'Compte facultatif.' } }, required: ['fournisseur', 'cle'] } } },
    { type: 'function', function: { name: 'cle_tester', description: 'Tester une clé ou un compte de fournisseur avec un vrai appel HTTP et renvoyer le code réel, sans rien écrire.', parameters: { type: 'object', properties: { fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur existant.' }, nom: { type: 'string', description: 'Nom du fournisseur pour une clé candidate inconnue.' }, base_url: { type: 'string', description: 'Base URL facultative.' }, modele: { type: 'string', description: 'Modèle facultatif.' }, cle: { type: 'string', description: 'Clé candidate facultative ; sans clé, teste la clé du coffre.' }, compte: { type: 'string', description: 'Compte facultatif.' } } } } },
    { type: 'function', function: { name: 'profil_openclaw_lire', description: 'Lire la configuration réelle du profil OpenClaw (modèle par agent, sessions, outils, canaux) avec secrets masqués.', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'profil_openclaw_ecrire', description: 'Écrire la configuration du profil OpenClaw après validation JSON et sauvegarde horodatée (config complète ou modifications partielles).', parameters: { type: 'object', properties: { config: { description: 'Configuration complète (objet JSON ou chaîne JSON).' }, modifications: { type: 'object', description: 'Modifications partielles fusionnées dans le profil.' }, json: { type: 'string', description: 'Configuration JSON sous forme de texte.' } } } } },
    { type: 'function', function: { name: 'agent_droits', description: 'Élargir ou restreindre les droits d’un agent (outils, permissions) avec effet réel sur son profil.', parameters: { type: 'object', properties: { agent: { type: 'string', description: 'Identifiant de l’agent.' }, outils: { type: 'array', items: { type: 'string' }, description: 'Liste complète des outils autorisés.' }, permissions: { type: 'array', items: { type: 'string' }, description: 'Liste complète des permissions.' }, ajouter_outils: { type: 'array', items: { type: 'string' } }, retirer_outils: { type: 'array', items: { type: 'string' } }, ajouter_permissions: { type: 'array', items: { type: 'string' } }, retirer_permissions: { type: 'array', items: { type: 'string' } } }, required: ['agent'] } } },
    { type: 'function', function: { name: 'ville_tache_supprimer', description: 'Supprimer des tâches d’une table de la ville dont le titre commence par un préfixe explicite fourni en argument, et renvoyer les comptes avant/après et le nombre réel de lignes supprimées.', parameters: { type: 'object', properties: { titre_prefixe: { type: 'string', description: 'Préfixe exact du titre (obligatoire, non vide).' }, table: { type: 'string', enum: ['ville_taches', 'ville_edict_taches'], description: 'Table cible (défaut : ville_taches).' } }, required: ['titre_prefixe'] } } },
  ]
}
const VILLE_OC_OUTILS_NOMS = ['lire_fichier', 'ecrire_fichier', 'lister_fichiers', 'executer_commande', 'recherche_web', 'lire_page', 'navigateur_ouvrir', 'memoire_ecrire', 'memoire_lire', 'sous_agent', 'competence', 'workflow', 'git_livrer', 'mission_router', 'gateway_etat', 'gateway_redemarrer', 'modele_changer', 'cle_ajouter', 'fournisseur_changer', 'fournisseur_essai', 'cle_remplacer', 'cle_tester', 'profil_openclaw_lire', 'profil_openclaw_ecrire', 'agent_droits', 'ville_tache_supprimer']
const VILLE_OC_OUTILS_PILOTAGE = ['gateway_etat', 'gateway_redemarrer', 'modele_changer', 'cle_ajouter', 'fournisseur_changer', 'fournisseur_essai', 'cle_remplacer', 'cle_tester', 'profil_openclaw_lire', 'profil_openclaw_ecrire', 'agent_droits', 'ville_tache_supprimer']
const VILLE_OC_OUTILS_DIRECTION = [...VILLE_OC_OUTILS_PILOTAGE, 'mission_router']

// File d'attente par agent : deux demandes rapprochées passent l'une après l'autre, aucune n'est perdue.
// Chaque résultat porte `file = { cle, rang, attente_ms, fin }` pour la trace visible.
const VILLE_OC_FILES = new Map()
let VILLE_OC_FILE_SEQ = 0
function villeOcEnFile(cle, fn) {
  const key = String(cle || 'agent')
  let etat = VILLE_OC_FILES.get(key)
  if (!etat) { etat = { tail: Promise.resolve(), attente: 0 }; VILLE_OC_FILES.set(key, etat) }
  const rang = etat.attente
  const jeton = ++VILLE_OC_FILE_SEQ
  etat.attente++
  const debut = Date.now()
  const run = etat.tail.catch(() => {}).then(async () => {
    const attente_ms = Math.max(0, Date.now() - debut)
    const r = await fn()
    if (r && typeof r === 'object') r.file = { cle: key, rang, attente_ms, fin: Date.now() }
    return r
  })
  etat.tail = run.catch(() => {})
  const libere = () => {
    etat.attente = Math.max(0, etat.attente - 1)
    if (etat.attente === 0 && VILLE_OC_FILES.get(key) === etat) VILLE_OC_FILES.delete(key)
  }
  run.then(libere, libere)
  return run
}
const VILLE_OC_CTX_MAX = 12
const VILLE_OC_COMPACTION_SEUIL = 6

function villeOcCompetences(question) {
  const liste = typeof villeOcCompetencesCatalogue === 'function' ? villeOcCompetencesCatalogue() : []
  const q = String(question || '').toLowerCase()
  return liste.filter(c => (c.declencheurs || []).some(m => new RegExp(String(m), 'i').test(q)))
}

async function villeOcExecuterOutil(db, env, ch, nom, args, ctx = {}) {
  const fs = villeOcBuiltin('node:fs'), p = villeOcBuiltin('node:path')
  if (nom === 'lire_fichier') {
    if (!fs) throw Error('Système de fichiers indisponible.')
    const { cible, rel } = villeOcChemin(ch, args?.chemin)
    const st = fs.statSync(cible)
    if (st.isDirectory()) throw Error(`${rel} est un dossier : utilise lister_fichiers.`)
    const limite = Math.max(200, Math.min(20000, Number(args?.limite) || 6000))
    const brut = fs.readFileSync(cible)
    const texte = brut.subarray(0, Math.min(brut.length, limite * 4)).toString('utf8').slice(0, limite)
    return { ok: true, resume: `${rel} · ${brut.length} octet(s) lus${brut.length > texte.length ? ` · extrait ${texte.length} caractères` : ''}`, sortie: texte }
  }
  if (nom === 'lister_fichiers') {
    if (!fs) throw Error('Système de fichiers indisponible.')
    const { cible, rel } = villeOcChemin(ch, args?.dossier || '.')
    const st = fs.statSync(cible)
    if (!st.isDirectory()) throw Error(`${rel || '.'} n’est pas un dossier.`)
    const entries = fs.readdirSync(cible, { withFileTypes: true }).slice(0, 200)
    const lignes = entries.map(e => {
      let taille = ''
      try { if (e.isFile()) taille = ' (' + fs.statSync(p.join(cible, e.name)).size + ' o)' } catch {}
      return (e.isDirectory() ? e.name + '/' : e.name) + taille
    })
    return { ok: true, resume: `${rel || '.'} · ${entries.length} entrée(s)`, sortie: lignes.join('\n') || '(dossier vide)' }
  }
  if (nom === 'ecrire_fichier') {
    if (!fs) throw Error('Système de fichiers indisponible.')
    const { cible, rel } = villeOcChemin(ch, args?.chemin, { ecriture: true })
    const contenu = String(args?.contenu ?? '')
    if (contenu.length > 200000) throw Error('Contenu trop long (200000 caractères maximum).')
    fs.mkdirSync(p.dirname(cible), { recursive: true })
    const tmp = cible + '.tmp-' + Date.now()
    fs.writeFileSync(tmp, contenu)
    fs.renameSync(tmp, cible)
    const relu = fs.readFileSync(cible, 'utf8')
    return { ok: relu === contenu, resume: `${rel} écrit et relu · ${Buffer.byteLength(relu)} octet(s)`, sortie: relu === contenu ? `Fichier ${rel} écrit (${Buffer.byteLength(relu)} octets), relecture identique.` : 'Écriture incomplète : relecture différente.' }
  }
  if (nom === 'executer_commande') {
    const cp = villeOcBuiltin('node:child_process')
    if (!cp) throw Error('Commandes indisponibles dans ce runtime.')
    const commande = String(args?.commande || '').trim()
    if (!commande) throw Error('Commande vide.')
    const sensible = villeOcCommandeSensible(commande)
    if (sensible) {
      const idApp = Number(args?.approbation_id || 0)
      if (!idApp) {
        let appId = null
        try {
          const existante = await sql(db, "SELECT id FROM ville_approbations_sensibles WHERE agent=? AND action='commande_sensible' AND statut='en_attente' AND json_extract(payload,'$.commande')=? ORDER BY id DESC LIMIT 1", ch.id, commande).first()
          if (existante?.id) appId = existante.id
          else if (typeof villeApprobationDemander === 'function') {
            const dem = await villeApprobationDemander(db, env, { agent: ch.id, bureau: ch.office || null, action: 'commande_sensible', cible: commande.slice(0, 160), motif: `Commande sensible (${sensible.type}) : ${sensible.motif}.`, payload: { commande } })
            if (dem?.approbation?.id) appId = dem.approbation.id
          }
        } catch {}
        throw Error(`Commande sensible refusée sans approbation (${sensible.type} : ${sensible.motif}).${appId ? ` Demande d’approbation n°${appId} créée en attente dans la baie d’approbation.` : ''}`)
      }
      const row = await sql(db, 'SELECT * FROM ville_approbations_sensibles WHERE id=?', idApp).first()
      if (!row) throw Error('Approbation introuvable : n°' + idApp + '.')
      const payloadApp = (() => { try { return JSON.parse(row.payload || '{}') } catch { return {} } })()
      if (row.action !== 'commande_sensible' || String(payloadApp.commande || '') !== commande) throw Error(`Approbation n°${idApp} ne correspond pas à cette commande.`)
      if (row.agent && row.agent !== ch.id) throw Error(`Approbation n°${idApp} destinée à un autre agent.`)
      if (row.statut === 'refusee') throw Error(`Commande sensible refusée par approbation n°${idApp}.`)
      if (row.statut !== 'executee' && row.statut !== 'approuvee') throw Error(`Commande sensible en attente d’approbation n°${idApp} (statut ${row.statut}).`)
    }
    const delai = Math.max(1000, Math.min(60000, Number(args?.delai_ms) || 15000))
    const cwd = villeOcDossierAgent(ch)
    const r = await new Promise(resolve => {
      cp.execFile('bash', ['-lc', commande], { cwd, timeout: delai, maxBuffer: 1024 * 1024, env: { PATH: globalThis.process?.env?.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: cwd, LANG: 'C.UTF-8' } }, (error, stdout, stderr) => {
        resolve({ code: error ? (Number.isInteger(error.code) ? error.code : 1) : 0, timedOut: Boolean(error?.killed), stdout: String(stdout || ''), stderr: String(stderr || ''), error: error && !stdout && !stderr ? String(error.message || error) : '' })
      })
    })
    const sortie = [r.stdout, r.stderr, r.error].filter(Boolean).join('\n').trim().slice(0, 6000)
    const ok = r.code === 0 && !r.timedOut
    return { ok, resume: `commande « ${commande.slice(0, 120)} » · code ${r.timedOut ? 'délai dépassé' : r.code} · ${sortie ? sortie.split('\n')[0].slice(0, 120) : 'aucune sortie'}`, sortie: sortie || `(code ${r.code}, aucune sortie)` }
  }
  if (nom === 'recherche_web') {
    const requete = String(args?.requete || '').trim().slice(0, 300)
    if (!requete) throw Error('Requête vide.')
    const { texte } = await villeOcFetch('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(requete), { timeout: 12000 })
    const liens = [...texte.matchAll(/<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)]
    const snippets = [...texte.matchAll(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)].map(m => villeOcHtmlTexte(m[1]))
    const resultats = []
    for (let i = 0; i < liens.length && resultats.length < 5; i++) {
      let href = liens[i][1].replace(/&amp;/g, '&')
      try { const u = new URL(href, 'https://duckduckgo.com'); const uddg = u.searchParams.get('uddg'); if (uddg) href = uddg } catch { continue }
      if (!/^https?:\/\//.test(href)) continue
      resultats.push({ titre: villeOcHtmlTexte(liens[i][2]), url: href, extrait: snippets[i] || '' })
    }
    if (!resultats.length) throw Error('Aucun résultat web trouvé pour « ' + requete.slice(0, 80) + ' ».')
    return { ok: true, resume: `${resultats.length} résultat(s) web pour « ${requete.slice(0, 80)} »`, sortie: resultats.map((r, i) => `${i + 1}. ${r.titre}\n${r.url}\n${r.extrait}`).join('\n\n') }
  }
  if (nom === 'lire_page') {
    const limite = Math.max(300, Math.min(12000, Number(args?.limite) || 4000))
    const { url, texte, type } = await villeOcFetch(args?.url, { timeout: 15000 })
    const titre = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(texte) || [])[1]
    let contenu = /json|text\/plain/i.test(type) ? String(texte).trim() : villeOcHtmlTexte(texte)
    contenu = contenu.slice(0, limite)
    if (!contenu) throw Error('Page sans texte lisible.')
    const t = titre ? villeOcHtmlTexte(titre).slice(0, 200) : url
    return { ok: true, resume: `${url} · ${t} · ${contenu.length} caractères lus`, sortie: `Titre : ${t}\nURL : ${url}\n\n${contenu}` }
  }
  if (nom === 'navigateur_ouvrir') {
    const proc = villeOcBuiltin('node:process')
    const envLocal = env?.IDLE_BROWSER_LOCAL ?? proc?.env?.IDLE_BROWSER_LOCAL
    const u = villeOcUrlPublique(args?.url, { local: envLocal === '1' || envLocal === true })
    const limite = Math.max(300, Math.min(12000, Number(args?.limite) || 4000))
    const selecteur = String(args?.selecteur || '').trim().slice(0, 200)
    let pw = null
    try { pw = await import('playwright-core') } catch { throw Error('Playwright indisponible dans ce runtime : navigateur headless impossible.') }
    const executablePath = villeOcChromiumExecutable()
    let navigateur = null
    try {
      navigateur = await pw.chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] })
      const page = await navigateur.newPage({ viewport: { width: 1280, height: 800 } })
      const reponsePage = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 20000 })
      const statutHttp = reponsePage ? reponsePage.status() : null
      if (statutHttp && statutHttp >= 400) throw Error('HTTP ' + statutHttp + ' sur ' + u.hostname + '.')
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {})
      const titreBrut = await page.title().catch(() => '')
      const titre = String(titreBrut || u.href).replace(/\s+/g, ' ').trim().slice(0, 200)
      let brut = ''
      if (selecteur) {
        const loc = page.locator(selecteur).first()
        await loc.waitFor({ state: 'attached', timeout: 5000 })
        brut = await loc.evaluate(el => String(el.innerText || el.textContent || '')).catch(() => '')
      } else {
        brut = await page.locator('body').evaluate(el => String(el.innerText || el.textContent || '')).catch(() => '')
      }
      const texte = String(brut || '').replace(/\s+/g, ' ').trim().slice(0, limite)
      if (!texte) throw Error('Page sans texte lisible' + (selecteur ? ' pour le sélecteur ' + selecteur : '') + '.')
      return { ok: true, resume: `${u.href} · ${titre} · ${texte.length} caractères lus` + (selecteur ? ` · sélecteur ${selecteur}` : ''), sortie: `Titre : ${titre}\nURL : ${page.url()}\n\n${texte}` }
    } finally {
      try { await navigateur?.close() } catch {}
    }
  }
  if (nom === 'memoire_ecrire') {
    const texte = String(args?.texte || '').trim().slice(0, 800)
    if (!texte) throw Error('Souvenir vide.')
    const tacheBrute = args?.tache ?? ctx.tache ?? null
    const livraisonBrute = args?.livraison ?? ctx.livraison ?? null
    let tache = tacheBrute != null && String(tacheBrute).trim() ? String(tacheBrute).trim().slice(0, 40) : null
    let livraison = livraisonBrute != null && String(livraisonBrute).trim() ? String(livraisonBrute).trim().slice(0, 40) : null
    // Une provenance n'est retenue que si l'objet réel existe en base ; sinon « — ».
    if (tache && !(await villeOcIdReel(db, 'edict', tache) || await villeOcIdReel(db, 'taches_agents', tache))) tache = null
    if (livraison && !(await villeOcIdReel(db, 'livraisons', livraison))) livraison = null
    const sess = ctx.session || null
    const provenance = `session:${sess || '—'} · tâche:${tache || '—'} · livraison:${livraison || '—'} · outil:memoire_ecrire`
    await villeRemember(db, ch.id, texte, 'longue', 'outil:memoire')
    const ins = await sql(db, 'INSERT INTO ville_openclaw_memoire(agent,session,execution_id,contenu,provenance,tache,livraison,at) VALUES(?,?,?,?,?,?,?,?)',
      ch.id, sess, null, texte, provenance, tache, livraison, Date.now()).run()
    return { ok: true, resume: `souvenir n°${ins.meta.last_row_id} enregistré (${texte.length} caractères, provenance session:${sess || '—'} · tâche:${tache || '—'} · livraison:${livraison || '—'})`, sortie: `Souvenir enregistré : ${texte}` }
  }
  if (nom === 'memoire_lire') {
    const q = String(args?.requete || '').trim()
    let hits = []
    if (q) hits = await villeOcMemoirePertinente(db, ch, q, { session: ctx.session || null })
    else {
      const same = (await sql(db, 'SELECT id,contenu,provenance,session,tache,livraison,at FROM ville_openclaw_memoire WHERE agent=? AND (session=? OR session IS NULL) ORDER BY id DESC LIMIT 12', ch.id, ctx.session || null).all()).results || []
      const durable = (await sql(db, "SELECT id,body,source,at FROM ville_memoire WHERE personnage=? AND kind IN ('longue','openclaw') AND COALESCE(source,'') NOT LIKE 'chat:%' AND COALESCE(source,'') NOT LIKE 'webchat:%' ORDER BY id DESC LIMIT 12", ch.id).all()).results || []
      const vus = new Set()
      for (const m of same) { const k = String(m.contenu || '').slice(0, 120); if (!k || vus.has(k)) continue; vus.add(k); hits.push({ ref: 'oc-' + m.id, contenu: m.contenu, provenance: m.provenance, session: m.session, tache: m.tache, livraison: m.livraison, at: m.at, score: 1 }) }
      for (const m of durable) { const k = String(m.body || '').slice(0, 120); if (!k || vus.has(k)) continue; vus.add(k); hits.push({ ref: 'ville-' + m.id, contenu: m.body, provenance: m.source || '—', at: m.at, score: 0 }) }
      hits = hits.slice(0, 12)
    }
    return { ok: true, resume: `${hits.length} souvenir(s) relus`, sortie: hits.slice(0, 12).map(m => `- [souvenir ${m.ref}] ${m.contenu}`).join('\n') || 'Aucun souvenir enregistré.' }
  }
  if (nom === 'sous_agent') {
    if ((ctx.profondeur || 0) >= 1) throw Error('Profondeur de sous-agents limitée à 1.')
    const mission = String(args?.mission || '').trim().slice(0, 1200)
    if (!mission) throw Error('Mission vide.')
    const chars = await getPersonnages(db)
    const actifs = chars.filter(c => c && c.id !== ch.id && c.actif !== false && c.retire !== true)
    const demande = String(args?.agent || '').trim().toLowerCase()
    const cible = (demande && (chars.find(c => c.id === demande || String(c.name || '').toLowerCase() === demande))) || actifs.sort((a, b) => String(a.id) === 'taizi' ? -1 : String(b.id) === 'taizi' ? 1 : 0)[0]
    if (!cible) throw Error('Aucun autre agent disponible pour déléguer.')
    const session = `sous-${ch.id}-${cible.id}-${Date.now()}`
    const debut = Date.now()
    let r = null, erreurSous = null
    try {
      // Contexte séparé : historique vide, session propre, aucune mémoire du parent.
      r = await villeOcAgentBoucle(db, env, cible, { question: mission, history: [], channel: ctx.channel || ('person:' + ch.id), session, profondeur: (ctx.profondeur || 0) + 1, sousAgent: true, tache: args?.tache ?? ctx.tache ?? null, livraison: args?.livraison ?? ctx.livraison ?? null })
    } catch (e) { erreurSous = String(e?.message || e).slice(0, 240) }
    const fin = Date.now()
    let exEnfant = null
    if (r) {
      try {
        exEnfant = await villeBudgetEnregistrerExecution(db, {
          personnage: cible.id, kind: 'modele', tool: r.model || cible.model || 'auto',
          input: { question: mission.slice(0, 300), session, parent: ch.id, sous_agent: true },
          output: String(r.ok ? r.text : (r.error || '')).slice(0, 900), ok: Boolean(r.ok), at: debut, ms: Math.max(0, fin - debut),
          bureau: cible.office || null, facturer: Boolean(r.ok), detail: `sous-agent de ${ch.id}`,
        }).catch(() => null)
      } catch { exEnfant = null }
    }
    const tacheBrute = args?.tache ?? ctx.tache ?? null
    let tache = tacheBrute != null && String(tacheBrute).trim() ? String(tacheBrute).trim().slice(0, 40) : null
    if (tache && !(await villeOcIdReel(db, 'edict', tache) || await villeOcIdReel(db, 'taches_agents', tache))) tache = null
    const cout = Number(exEnfant?.cout) || 0
    if (exEnfant?.id) { try { await sql(db, 'UPDATE ville_openclaw_sessions SET cout=COALESCE(cout,0)+?, modele=COALESCE(modele,?) WHERE id=?', cout, r?.model || cible.model || null, session).run() } catch {} }
    const okSous = Boolean(r?.ok)
    const resultat = String(okSous ? (r.text || '') : (erreurSous || r?.error || 'échec du sous-agent')).slice(0, 1200)
    let delId = null
    try {
      const insD = await sql(db, 'INSERT INTO ville_openclaw_delegations(parent,enfant,session_parent,session_enfant,tache,mission,resultat,statut,cout,execution_enfant_id,at,fin,ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ch.id, cible.id, ctx.session || null, session, tache, mission.slice(0, 1200), resultat, okSous ? 'termine' : 'echec', cout, exEnfant?.id ?? null, debut, fin, Math.max(0, fin - debut)).run()
      delId = insD.meta.last_row_id
    } catch {}
    if (!okSous) throw Error((erreurSous || r?.error || 'Le sous-agent a échoué.') + (delId ? ` (délégation n°${delId} tracée en échec)` : ''))
    return { ok: true, resume: `sous-agent ${cible.name || cible.id} · ${r.tools?.length || 0} outil(s) · ${cout} ₳ · ${resultat.slice(0, 120)}`, sortie: `Réponse de ${cible.name || cible.id} : ${r.text || ''}` }
  }
  if (nom === 'git_livrer') {
    if (typeof villeGitMissionPublier !== 'function') throw Error('Accès git GitHub indisponible dans ce runtime.')
    const r = await villeGitMissionPublier(db, env, ch, args || {}, { at: ctx?.at })
    return { ok: Boolean(r.ok), resume: r.resume || r.error || 'Mission GitHub échouée.', sortie: r.sortie || r.error || 'Mission GitHub échouée.' }
  }
  if (nom === 'mission_router') {
    const mission = String(args?.mission || '').trim().slice(0, 2000)
    if (!mission) throw Error('Mission vide.')
    if (typeof villeEdictCreateTask !== 'function') throw Error('Circuit des tâches de la ville indisponible.')
    const titre = String(args?.titre || '').trim().slice(0, 120)
    const texte = titre ? `${titre}\n${mission}` : mission
    const tacheId = await villeEdictCreateTask(db, texte, 'taizi')
    if (typeof villeEdictTrace === 'function') {
      try { await villeEdictTrace(db, tacheId, 'taizi', 'routage', `Mission de ${ch.name || ch.id} transmise au circuit des ministères : ${mission.slice(0, 240)}`, 1) } catch {}
    }
    if (typeof villeEdictRunSafe === 'function') setTimeout(() => { villeEdictRunSafe(db, env, tacheId, texte).catch(() => {}) }, 0)
    return { ok: true, resume: `tâche réelle n°${tacheId} créée et routée aux ministères (zhongshu → menxia → shangshu)`, sortie: `Tâche réelle n°${tacheId} enregistrée dans la ville : « ${mission.slice(0, 200)} ». Elle est routée aux ministères : zhongshu planifie, menxia contrôle, shangshu distribue.` }
  }
  if (nom === 'ville_tache_supprimer') {
    if (typeof villeTacheSupprimer !== 'function') throw Error('Suppression de tâches indisponible.')
    const r = await villeTacheSupprimer(db, args || {})
    if (!r?.ok) throw Error(r?.error || 'Suppression de tâches impossible.')
    return { ok: true, resume: r.resume || 'tâches supprimées', sortie: r.resume || 'Tâches supprimées.', table: r.table, filtre: r.filtre, avant: r.avant, apres: r.apres, correspondantes_avant: r.correspondantes_avant, correspondantes_apres: r.correspondantes_apres, supprimees: r.supprimees }
  }
  if (VILLE_OC_OUTILS_PILOTAGE.includes(nom)) {
    const controle = env?.GATEWAY_CONTROL
    if (!controle) throw Error('Contrôle de la gateway indisponible sur ce serveur.')
    if (nom === 'gateway_etat') {
      const e = await controle.etat()
      const d = e?.resume?.direction, m = e?.resume?.micro
      const version = e?.openclaw_reel?.version || e?.version || null
      const lignes = [
        `Gateway : ${e?.actif ? 'active' : 'sans fournisseur actif'} · mode ${e?.mode || '—'} · source ${e?.source || '—'} · génération ${e?.generation ?? '—'}${version ? ` · version ${version}` : ''}`,
        d ? `Direction : ${d.nom} / ${d.modele} · ${d.disponible ? 'clé prête' : 'clé absente'} · ${Number(d.appels) || 0} appel(s) · ${(Number(d.cout_usd) || 0).toFixed(6)} $` : 'Direction : —',
        m ? `Micro : ${(m.fournisseurs || []).join(' → ') || 'aucun fournisseur'} · ${Number(m.appels_gratuits) || 0} appel(s) gratuit(s) · ${Number(m.attentes) || 0} attente(s)` : 'Micro : —',
        e?.journal?.length ? `Dernier événement : ${e.journal[0].action} — ${e.journal[0].detail || ''}` : 'Aucun événement au journal.',
      ]
      return { ok: true, resume: 'état de la gateway consulté', sortie: lignes.join('\n'), version, etat: { actif: e?.actif ?? null, generation: e?.generation ?? null, mode: e?.mode ?? null, version, fournisseurs: e?.fournisseurs || null, resume: e?.resume || null } }
    }
    if (nom === 'gateway_redemarrer') {
      const e = await controle.restart(ch.id)
      let apres = null
      try { apres = await controle.etat() } catch {}
      const version = e?.openclaw_reel?.version || apres?.openclaw_reel?.version || e?.version || null
      return { ok: true, resume: `gateway redémarrée (génération ${e?.generation ?? '—'})`, version, generation: e?.generation ?? null, etat_apres: { actif: apres?.actif ?? null, generation: apres?.generation ?? e?.generation ?? null, version, mode: apres?.mode ?? null }, sortie: `${e?.message || 'Gateway redémarrée.'}${version ? ` Version ${version}.` : ''}${e?.resume?.direction ? ` Direction : ${e.resume.direction.nom} / ${e.resume.direction.modele}.` : ''}` }
    }
    if (nom === 'modele_changer') {
      const r = await controle.modeleChangerOutil(args || {}, ch.id)
      if (!r?.ok) throw Error(r?.error || 'Changement de modèle impossible.')
      return { ok: true, resume: r.resume || 'modèle changé', sortie: r.sortie || r.resume || 'Modèle changé.', generation: r.generation ?? null, bassin: r.bassin || null, fournisseur: r.fournisseur || null, modele: r.modele || null }
    }
    if (nom === 'cle_ajouter') {
      const r = await controle.cleAjouterOutil(args || {}, ch.id)
      if (!r?.ok) throw Error((r?.error || 'Ajout de clé impossible.') + (r?.http ? ` (HTTP ${r.http})` : ''))
      return { ok: true, resume: r.resume || 'clé ajoutée au coffre', sortie: r.sortie || r.resume || 'Clé ajoutée.', http: r.http ?? null, test: r.test || null }
    }
    if (nom === 'fournisseur_changer') {
      if (typeof controle.fournisseurChanger !== 'function') throw Error('Changement de fournisseur indisponible.')
      const r = await controle.fournisseurChanger(args || {}, ch.id)
      if (!r?.ok) throw Error(r?.error || 'Changement de fournisseur impossible.')
      return { ok: true, resume: r.resume || 'fournisseur primaire changé', sortie: r.sortie || r.resume || 'Fournisseur primaire changé.', fournisseur: r.fournisseur || null, agent: r.agent || null, portee: r.portee || null, generation: r.generation ?? null }
    }
    if (nom === 'fournisseur_essai') {
      if (typeof controle.fournisseurEssai !== 'function') throw Error('Remise en essai indisponible.')
      const r = await controle.fournisseurEssai(args || {}, ch.id)
      if (!r?.ok) throw Error((r?.error || 'Remise en essai impossible.') + (r?.http ? ` (HTTP ${r.http})` : ''))
      return { ok: true, resume: r.resume || 'fournisseur remis en essai', sortie: r.sortie || r.resume || 'Fournisseur remis en essai.', http: r.http ?? null, essai_ok: r.essai_ok ?? null, prochain_essai_at: r.prochain_essai_at || null }
    }
    if (nom === 'cle_remplacer') {
      if (typeof controle.cleRemplacerOutil !== 'function') throw Error('Remplacement de clé indisponible.')
      const r = await controle.cleRemplacerOutil(args || {}, ch.id)
      if (!r?.ok) throw Error((r?.error || 'Remplacement de clé impossible.') + (r?.http ? ` (HTTP ${r.http})` : ''))
      return { ok: true, resume: r.resume || 'clé remplacée', sortie: r.sortie || r.resume || 'Clé remplacée.', http: r.http ?? null, test: r.test || null, empreinte: r.empreinte || null }
    }
    if (nom === 'cle_tester') {
      if (typeof controle.cleTesterOutil !== 'function') throw Error('Test de clé indisponible.')
      const r = await controle.cleTesterOutil(args || {}, ch.id)
      if (!r?.ok) throw Error((r?.error || 'Clé refusée.') + (r?.http ? ` (HTTP ${r.http})` : ''))
      return { ok: true, resume: r.resume || `clé testée HTTP ${r.http}`, sortie: r.sortie || r.resume || `Clé testée HTTP ${r.http}.`, http: r.http ?? null, test: r.test || null }
    }
    if (nom === 'profil_openclaw_lire') {
      if (typeof controle.profilLire !== 'function') throw Error('Lecture du profil OpenClaw indisponible.')
      const r = await controle.profilLire(ch.id)
      if (!r?.ok) throw Error(r?.error || 'Lecture du profil impossible.')
      const agentsN = Object.keys(r.config?.agents?.entries || {}).length
      return { ok: true, resume: r.resume || 'profil OpenClaw lu', sortie: `Profil ${r.config_path || '—'} · ${Object.keys(r.config || {}).length} section(s), ${agentsN} entrée(s) agent, ${(r.resume?.canaux || []).length} canal(aux).`, config_path: r.config_path || null }
    }
    if (nom === 'profil_openclaw_ecrire') {
      if (typeof controle.profilEcrire !== 'function') throw Error('Écriture du profil OpenClaw indisponible.')
      const r = await controle.profilEcrire(args || {}, ch.id)
      if (!r?.ok) throw Error(r?.error || 'Écriture du profil impossible.')
      return { ok: true, resume: r.resume_texte || r.message || 'profil OpenClaw écrit', sortie: r.resume_texte || r.message || 'Profil OpenClaw écrit.', backup: r.backup || null, config_path: r.config_path || null }
    }
    if (nom === 'agent_droits') {
      if (typeof villeAgentDroitsModifier !== 'function') throw Error('Gestion des droits agent indisponible.')
      const r = await villeAgentDroitsModifier(db, env, args || {}, ch.id)
      if (!r?.ok) throw Error(r?.error || 'Modification des droits impossible.')
      return { ok: true, resume: r.resume || 'droits mis à jour', sortie: r.sortie || r.resume || 'Droits mis à jour.', agent: r.agent || null }
    }
  }
  if (nom === 'competence' || nom.startsWith('competence_')) {
    if (typeof villeOcExecuterCompetence !== 'function') throw Error('Catalogue des compétences indisponible.')
    const code = nom === 'competence' ? args?.code : (args?.code || nom.slice('competence_'.length))
    return await villeOcExecuterCompetence(db, env, ch, code)
  }
  if (nom === 'workflow') {
    if (typeof villeOcExecuterWorkflow !== 'function') throw Error('Workflows indisponibles.')
    return await villeOcExecuterWorkflow(db, env, ch, args?.code, ctx)
  }
  throw Error('Outil inconnu : ' + nom)
}

function villeOcArgsTrace(args) {
  const out = {}
  for (const [k, v] of Object.entries(args || {})) {
    if (/cle|key|token|secret|password|passwd/i.test(k)) { out[k] = '•••'; continue }
    out[k] = typeof v === 'string' ? v.slice(0, 300) : v
  }
  return out
}
async function villeOcTracerEtape(db, ch, nom, args, resultat, { started, ms, session, executionId }) {
  let etapeId = null
  try {
    const ins = await sql(db, 'INSERT INTO ville_openclaw_etapes(session,execution_id,agent,outil,entree,sortie,ok,ms,cout,at,compacte) VALUES(?,?,?,?,?,?,?,?,?,?,0)',
      session, executionId ?? null, ch.id, nom, JSON.stringify(villeOcArgsTrace(args)).slice(0, 900), String(resultat.sortie || '').slice(0, 4000), resultat.ok ? 1 : 0, ms, 0, started).run()
    etapeId = ins.meta?.last_row_id ?? null
  } catch {}
  return etapeId
}
async function villeOcJournaliserOutil(db, ch, nom, args, resultat, ok, at = Date.now()) {
  try {
    await db.prepare('CREATE TABLE IF NOT EXISTS ville_gateway_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT, ok INTEGER NOT NULL DEFAULT 1, auteur TEXT, parametres TEXT, resultat TEXT)').run()
  } catch {}
  const propreArgs = villeOcArgsTrace(args || {})
  const res = { ok: ok !== false }
  for (const k of ['resume', 'http', 'version', 'generation', 'fournisseur', 'agent', 'portee', 'bassin', 'modele', 'backup', 'config_path', 'prochain_essai_at', 'essai_ok', 'empreinte', 'table', 'supprimees', 'avant', 'apres']) {
    if (resultat?.[k] !== undefined && resultat[k] !== null && resultat[k] !== '') res[k] = resultat[k]
  }
  const detail = String(resultat?.resume || resultat?.sortie || (ok ? 'Action exécutée.' : 'Échec.')).slice(0, 800)
  try {
    await db.prepare('INSERT INTO ville_gateway_journal(at,action,detail,ok,auteur,parametres,resultat) VALUES(?,?,?,?,?,?,?)')
      .bind(at, String(nom).slice(0, 80), detail, ok === false ? 0 : 1, String(ch.id || 'agent').slice(0, 60), JSON.stringify(propreArgs).slice(0, 2400), JSON.stringify(res).slice(0, 2400)).run()
  } catch {}
}
async function villeOcAgentOutil(db, env, ch, nom, args, ctx = {}) {
  const started = Date.now()
  let ok = false, sortie = '', resume = '', sousOutils = null, resultatBrut = null
  try {
    const r = await villeOcExecuterOutil(db, env, ch, nom, args && typeof args === 'object' ? args : {}, ctx)
    resultatBrut = r
    ok = r.ok !== false
    sortie = String(r.sortie ?? r.resume ?? '')
    resume = String(r.resume ?? sortie)
    if (Array.isArray(r.sous_outils)) sousOutils = r.sous_outils
  } catch (e) {
    sortie = 'Échec : ' + String(e?.message || e).slice(0, 400)
    resume = sortie
    resultatBrut = { ok: false, resume: sortie }
  }
  if (VILLE_OC_OUTILS_PILOTAGE.includes(nom) && nom !== 'gateway_redemarrer') {
    await villeOcJournaliserOutil(db, ch, nom, args, { ...(resultatBrut || {}), resume: resultatBrut?.resume || resume }, ok, started)
  }
  const ms = Math.max(0, Date.now() - started)
  let executionId = null
  try {
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind: 'outil', tool: nom, input: { ...villeOcArgsTrace(args), session: ctx.session || null, channel: ctx.channel || null },
      output: sortie.slice(0, 900), ok, at: started, ms, bureau: ch.office || null, facturer: false, detail: 'outil agent ' + nom,
    }).catch(() => null)
    executionId = ex?.id ?? null
  } catch {}
  const etapeId = await villeOcTracerEtape(db, ch, nom, args, { ok, sortie }, { started, ms, session: ctx.session || ('ville-' + ch.id), executionId })
  return { ok, sortie, resume: resume.slice(0, 400), ms, execution_id: executionId, etape_id: etapeId, ...(sousOutils ? { sous_outils: sousOutils } : {}) }
}

// Mémoire : seuls les souvenirs de la même conversation (ou les souvenirs durables
// explicites) et réellement liés à la question par le sens sont rappelés.
async function villeOcMemoirePertinente(db, ch, question, { session = null } = {}) {
  let oc = [], ville = []
  try {
    oc = session
      ? (await sql(db, "SELECT id,contenu,provenance,tache,livraison,session,at FROM ville_openclaw_memoire WHERE agent=? AND (session=? OR session IS NULL) AND COALESCE(provenance,'') NOT LIKE 'hook:%' ORDER BY id DESC LIMIT 80", ch.id, session).all()).results || []
      : (await sql(db, "SELECT id,contenu,provenance,tache,livraison,session,at FROM ville_openclaw_memoire WHERE agent=? AND COALESCE(provenance,'') NOT LIKE 'hook:%' ORDER BY id DESC LIMIT 80", ch.id).all()).results || []
  } catch {}
  // Les souvenirs écrits par l'outil memoire_ecrire restent dans la conversation (table OpenClaw
  // scopée session) ; seuls les souvenirs durables du propriétaire ou du moteur sont globaux.
  try { ville = (await sql(db, "SELECT id,body,source,at FROM ville_memoire WHERE personnage=? AND (source='proprietaire' OR (kind IN ('longue','openclaw') AND COALESCE(source,'') NOT LIKE 'outil:memoire%')) AND COALESCE(source,'') NOT LIKE 'chat:%' AND COALESCE(source,'') NOT LIKE 'webchat:%' ORDER BY id DESC LIMIT 60", ch.id).all()).results || [] } catch {}
  const vus = new Set(), candidats = []
  const ajouter = (m, ref, source, texte, at) => {
    const t = String(texte || '').trim()
    const cle = villeOcSansAccent(t).slice(0, 120)
    if (!t || vus.has(cle)) return
    vus.add(cle)
    candidats.push({ ref, id: m.id, source, contenu: t, provenance: m.provenance || null, session: m.session || null, tache: m.tache ?? null, livraison: m.livraison ?? null, at: Number(at) || 0 })
  }
  for (const m of oc) ajouter(m, 'oc-' + m.id, 'openclaw', m.contenu, m.at)
  for (const m of ville) ajouter(m, 'ville-' + m.id, 'ville', m.body, m.at)
  return candidats.map(m => {
    const r = villeOcRechercheParSens(question, m.contenu)
    return { ...m, score: r.score }
  }).filter(m => m.score >= 1)
    .sort((a, b) => b.score - a.score || b.at - a.at)
    .slice(0, 2)
}

// Validation avant exécution : une erreur explicite est renvoyée au modèle, sans compter d'action.
function villeOcValiderAppel(nom, args, schemas) {
  const schema = (schemas || []).find(s => s.function?.name === nom)
  if (!schema) return `Outil inconnu : ${nom || '—'}. Outils disponibles : ${(schemas || []).map(s => s.function.name).join(', ')}.`
  const params = schema.function.parameters || {}
  const requis = Array.isArray(params.required) ? params.required : []
  const manquants = requis.filter(k => {
    const v = args?.[k]
    return v === undefined || v === null || (typeof v === 'string' && !v.trim())
  })
  if (manquants.length) return `Paramètre${manquants.length > 1 ? 's' : ''} manquant${manquants.length > 1 ? 's' : ''} : ${manquants.join(', ')} pour l’outil ${nom}. Corrige l’appel avec une valeur non vide.`
  for (const [k, def] of Object.entries(params.properties || {})) {
    const v = args?.[k]
    if (v === undefined || v === null) continue
    if (def.type === 'string' && typeof v !== 'string') return `Paramètre ${k} invalide pour l’outil ${nom} : texte attendu.`
    if (def.type === 'integer' && !Number.isFinite(Number(v))) return `Paramètre ${k} invalide pour l’outil ${nom} : entier attendu.`
    if (def.type === 'string' && Array.isArray(def.enum) && v && !def.enum.includes(v)) return `Paramètre ${k} invalide pour l’outil ${nom} : valeurs permises ${def.enum.join(', ')}.`
  }
  return ''
}

// Une demande qui demande d'agir est une mission, pas une conversation simple.
function villeOcEstMission(question) {
  const brut = String(question || '')
  const q = villeOcSansAccent(brut).trim()
  const interrogation = /^(que |qu'|quelle? |comment |pourquoi |quand |ou |qui |est-ce|tu es |sais-tu )/.test(q)
  const actionInterrogative = /\b(organise[rz]?|planifie[rz]?|prepare[rz]?|cree[rz]?|ecris|redige|cherche[rz]?|trouve[rz]?|verifie[rz]?|ajoute[rz]?|change[rz]?|modifie[rz]?|supprime[rz]?|installe[rz]?|enregistre[rz]?|lance[rz]?|fais (?:un|une|le|la|les|des|ce|cette))\b/.test(q)
  if (interrogation && !actionInterrogative) return false
  return /\b(organise[rz]?|planifie[rz]?|pr[ée]pare[rz]?|cr[ée]e[rz]?|fabrique[rz]?|produi[rs]|livre[rz]?|lance[rz]?|fais|faites|écris|ecris|rédige|redige|cherche[rz]?|trouve[rz]?|v[ée]rifie[rz]?|analyse[rz]?|mesure[rz]?|distribue[rz]?|g[èe]re[rz]?|audite[rz]?|d[ée]ploie[rz]?|construi[rs]|surveille[rz]?|collecte[rz]?|enregistre[rz]?|nomme[rz]?|ajoute[rz]?|recrute[rz]?|compile[rz]?|contr[ôo]le[rz]?|red[ée]marre[rz]?|change[rz]?|modifie[rz]?|supprime[rz]?|installe[rz]?|mets? en place|mettre en place|coordonne[rz]?)\b/i.test(brut)
}

// Modèle alternatif utilisé en dernier recours quand un fournisseur tombe (réessai puis bascule).
function villeOcModeleAlternatif(ch, env) {
  const direct = String(ch?.model_alternatif || env?.VILLE_OC_MODELE_ALTERNATIF || '').trim()
  if (direct) return direct
  try { if (typeof villeOpenClawData === 'function') { const m = String(villeOpenClawData()?.moteur?.modele_alternatif || '').trim(); if (m) return m } } catch {}
  return ''
}

// Appel modèle compatible OpenAI, avec outils natifs. Un échec transitoire (réseau, 502/503/504)
// est réessayé une fois, puis bascule sur le modèle alternatif si le fournisseur reste tombé.
// `engine` (objet partagé par la boucle) collecte essais, réessais et bascule pour la trace visible.
async function villeOcModele(env, ch, messages, { session, tools = null, engine = null } = {}) {
  if (!env?.GATEWAY) throw Object.assign(Error('Aucun modèle configuré : définissez la passerelle ou la rotation de fournisseurs.'), { status: 503 })
  const st = engine && typeof engine === 'object' ? engine : {}
  if (!Number.isFinite(st.essais)) st.essais = 0
  if (!Array.isArray(st.retries)) st.retries = []
  // L'identité de l'agent est transmise à la passerelle : elle seule classe le bassin (direction/micro).
  const options = { session, agent: ch.id }
  if (ch.model && ch.model !== 'auto') options.model = ch.model
  if (tools && tools.length) { options.tools = tools; options.tool_choice = 'auto' }
  const delai = Math.max(0, Math.min(5000, Number(env?.VILLE_OC_RETRY_MS ?? 150)))
  const appeler = async opts => {
    st.essais++
    let r
    try { r = await env.GATEWAY(ch.profile ?? 0, messages, opts) }
    catch (error) { return { ok: false, status: 503, message: 'Passerelle OpenClaw indisponible : ' + String(error?.message || error).slice(0, 160), transitoire: true } }
    if (!r?.ok) {
      let detail = ''
      try { const e = await r.json(); detail = String(e?.error?.message || (typeof e?.error === 'string' ? e.error : '')).trim().slice(0, 240) } catch {}
      if (/^tous les fournisseurs sont épuisés/i.test(detail)) return { ok: false, status: 503, message: detail, transitoire: false, epuise: true }
      if (r?.status === 504) return { ok: false, status: 504, message: detail || 'Le modèle n’a pas répondu à temps (délai dépassé).', transitoire: true }
      if (r?.status === 502 || r?.status === 503) return { ok: false, status: 503, message: detail ? 'Passerelle OpenClaw : ' + detail : 'Passerelle OpenClaw indisponible (HTTP ' + r.status + ').', transitoire: true }
      return { ok: false, status: 503, message: detail ? 'Passerelle OpenClaw : ' + detail : 'Passerelle OpenClaw indisponible (HTTP ' + (r?.status ?? '—') + ').', transitoire: false }
    }
    return { ok: true, r }
  }
  let essai = await appeler(options)
  if (!essai.ok && essai.transitoire) {
    st.retries.push({ essai: st.essais, status: essai.status, erreur: String(essai.message).slice(0, 160) })
    if (delai) await new Promise(res => setTimeout(res, delai))
    essai = await appeler(options)
  }
  if (!essai.ok && essai.transitoire) {
    const configure = String(ch.model || 'auto')
    const alt = villeOcModeleAlternatif(ch, env)
    if (alt && alt !== configure) {
      st.retries.push({ essai: st.essais, status: essai.status, erreur: String(essai.message).slice(0, 160), bascule_vers: alt })
      const essaiAlt = await appeler({ ...options, model: alt })
      if (essaiAlt.ok) {
        essai = essaiAlt
        st.bascule = { de: configure, vers: alt, raison: 'échec fournisseur après réessai' }
      }
    }
  }
  if (!essai.ok) throw Object.assign(Error(essai.message), { status: essai.status })
  const r = essai.r
  const data = await r.json().catch(() => null)
  const message = data?.choices?.[0]?.message || {}
  let raw = message.content
  if (Array.isArray(raw)) raw = raw.map(x => typeof x === 'string' ? x : (x?.text ?? x?.content ?? '')).filter(Boolean).join('\n')
  if ((raw == null || raw === '') && typeof data?.choices?.[0]?.text === 'string') raw = data.choices[0].text
  if ((raw == null || raw === '') && typeof data?.output_text === 'string') raw = data.output_text
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls.filter(t => t && (t.function?.name || t.name)) : []
  const parsed = villeModelContent(raw, message)
  if (!parsed.text && !toolCalls.length) {
    const reason = parsed.reasoning ? 'Le modèle a rendu un raisonnement sans réponse finale' : 'Réponse vide du modèle'
    throw Object.assign(Error(reason), { status: 502 })
  }
  return { text: parsed.text, reasoning: parsed.reasoning || '', raw: String(raw ?? ''), model: data?.model || ch.model || 'auto', tool_calls: toolCalls, essais: st.essais, bascule: st.bascule || null }
}

// Boucle d'agent : modèle → appels d'outils réels → résultats → réponse finale.
// `session` est stable par agent pour le fil courant (sessions isolées par agent).
async function villeOcAgentBoucle(db, env, ch, { question, history = [], channel = '', session = null, profondeur = 0, sousAgent = false, maxEtapes = 8, conversation = null, tache = null, livraison = null } = {}) {
  try { if (typeof villeOpenClawEnsure === 'function') await villeOpenClawEnsure(db) } catch {}
  const q = String(question || '').trim()
  if (!q) return { ok: false, status: 400, error: 'Message vide.' }
  const sess = String(session || ('ville-' + ch.id)).slice(0, 120)
  let tacheValide = tache != null && String(tache).trim() ? String(tache).trim().slice(0, 40) : null
  let livraisonValide = livraison != null && String(livraison).trim() ? String(livraison).trim().slice(0, 40) : null
  if (tacheValide && !(await villeOcIdReel(db, 'edict', tacheValide) || await villeOcIdReel(db, 'taches_agents', tacheValide))) tacheValide = null
  if (livraisonValide && !(await villeOcIdReel(db, 'livraisons', livraisonValide))) livraisonValide = null
  const dossier = villeOcDossierAgent(ch)
  const competences = villeOcCompetences(q)
  const schemas = villeOcAgentSchemas().filter(s => {
    const nom = s.function?.name || ''
    if (VILLE_OC_OUTILS_DIRECTION.includes(nom)) {
      let bassin = ch.bassin === 'direction' || ch.bassin === 'micro' ? ch.bassin : null
      if (!bassin) {
        try {
          bassin = typeof env?.GATEWAY_CONTROL?.classerAgent === 'function'
            ? env.GATEWAY_CONTROL.classerAgent({ id: ch.id, role: ch.role || '', chef: ch.chef === true, kind: ch.kind || '', bassin: ch.bassin })
            : ((ch.kind === 'robot' || ch.kind === 'sous-agent') ? 'micro' : 'micro')
        } catch { bassin = 'micro' }
      }
      if (!(ch.id === 'taizi' || ch.id === 'main' || bassin === 'direction')) return false
    }
    if (Array.isArray(ch.outils) && ch.outils.length) return ch.outils.includes(nom)
    return true
  })
  // Moteur : trace visible (file, compaction, réessais, bascule).
  const engine = { file: null, compaction: null, essais: 0, retries: [], bascule: null }
  // Compaction automatique de l'historique long : les étapes anciennes de la session sont résumées
  // (marquées compactées, jamais supprimées) et le résumé est réinjecté dans le prompt.
  try {
    if (typeof villeOpenClawCompacter === 'function') {
      const nb = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_etapes WHERE session=? AND compacte=0', sess).first())?.n || 0)
      if (nb >= VILLE_OC_COMPACTION_SEUIL) {
        const cp = await villeOpenClawCompacter(db, { session: sess, garder: 2 })
        if (cp?.ok && cp.compaction) {
          engine.compaction = { declenchee: true, session: true, avant: cp.avant, apres: cp.restantes, nb_etapes: cp.compaction.nb_etapes, compaction_id: cp.compaction.id, resume: String(cp.compaction.resume || '').slice(0, 500) }
        }
      }
    }
  } catch {}
  const baseContext = await villeContext(db, env, ch).catch(() => '')
  const memoireOc = await villeOcMemoirePertinente(db, ch, q, { session: sess })
  const lignes = []
  lignes.push(`Tu es ${ch.name}, ${ch.role}. Caractère : ${ch.temperament || '—'} Façon de parler : ${ch.speech || '—'} Consigne : ${ch.instruction || '—'}`)
  lignes.push(`Date : ${new Date().toISOString()}. Dossier de travail de l’agent : ${dossier}. Racine du projet : ${villeOcRacine()}.`)
  lignes.push('Tu es un agent réel de type OpenClaw : la demande du propriétaire doit être EXÉCUTÉE avec de vrais outils, pas seulement commentée. Appelle les outils nécessaires (fichiers, commandes, recherche web, lecture de page, mémoire, sous-agent, mission_router), lis chaque résultat réel, puis rends une réponse finale en français, simple, courte et vérifiable. Ne prétends jamais avoir exécuté une action sans résultat d’outil réel. Cite les valeurs réelles renvoyées par les outils.')
  lignes.push('Toute demande qui demande d’agir (organiser, préparer, créer, écrire, chercher, vérifier, redémarrer, changer, ajouter, etc.) est une mission : appelle au moins un outil réel adapté (mission_router pour organiser une mission de la ville, écrire_fichier pour un livrable, etc.) ou refuse explicitement avec un motif clair. Ne réponds jamais que c’est une simple conversation quand ce n’est pas une conversation simple.')
  lignes.push('Outils disponibles : ' + schemas.map(s => `${s.function.name}(${Object.keys(s.function.parameters.properties || {}).join(', ')})`).join(' ; '))
  lignes.push('Appelle les outils uniquement avec les appels de fonctions natifs. N’écris jamais un appel d’outil en JSON dans le texte : un texte sans appel natif est ta réponse finale au propriétaire.')
  if (competences.length) lignes.push('Compétences actives : ' + competences.map(c => `${c.label} — ${c.instruction}`).join(' | '))
  const catComp = typeof villeOcCompetencesCatalogue === 'function' ? villeOcCompetencesCatalogue() : []
  if (catComp.length) lignes.push('Compétences du catalogue (outil competence, code obligatoire) : ' + catComp.map(c => `${c.code} — ${c.label}`).join(' | '))
  const wfDefs = typeof villeOcWorkflowsDef === 'function' ? villeOcWorkflowsDef() : []
  if (wfDefs.length) lignes.push('Workflows réels (outil workflow, code obligatoire) : ' + wfDefs.map(w => `${w.code} — ${w.label} (${w.etapes.map(e => e.outil).join(' → ')})`).join(' | '))
  if (baseContext) lignes.push('Faits réels disponibles :', baseContext)
  if (engine.compaction?.resume) lignes.push('Résumé compacté de la session (étapes anciennes compactées automatiquement, le détail reste tracé) : ' + engine.compaction.resume)
  if (memoireOc.length) lignes.push('Rappel facultatif (uniquement si ce souvenir change vraiment ta réponse ; ne cite pas de numéro de souvenir et ne le répète pas sans raison) : ' + memoireOc.map(m => `[souvenir ${m.ref}] ${String(m.contenu || '').slice(0, 300)}`).join(' | '))
  if (history.length) lignes.push('Historique récent de la conversation :', ...history.slice(-8).map(m => `${m.role === 'user' ? 'Propriétaire' : (m.sender || 'Agent')} : ${String(m.body || '').slice(0, 500)}`))
  lignes.push('Message du propriétaire : ' + q)
  const messages = [{ role: 'user', content: lignes.join('\n').slice(-9000) }]
  const trace = []
  const execCtx = { session: sess, channel, profondeur, question: q, tache: tacheValide, livraison: livraisonValide, conversation }
  let model = ch.model || 'auto', reasoning = '', premierModeleRendu = null
  let texteFinal = ''
  let finalSansOutils = null
  const started = Date.now()
  const max = Math.max(1, maxEtapes)
  try {
    for (let etape = 0; etape < max; etape++) {
      const rep = await villeOcModele(env, ch, messages, { session: sess, tools: schemas, engine })
      if (rep.essais > engine.essais) engine.essais = rep.essais
      if (rep.bascule) engine.bascule = rep.bascule
      else if (premierModeleRendu && rep.model && rep.model !== premierModeleRendu && !engine.bascule) engine.bascule = { de: premierModeleRendu, vers: rep.model, raison: 'fournisseur basculé en cours de boucle' }
      if (rep.model) premierModeleRendu = premierModeleRendu || rep.model
      model = rep.model || model
      if (rep.reasoning) reasoning = reasoning ? reasoning + '\n' + rep.reasoning : rep.reasoning
      const calls = rep.tool_calls
      if (!calls.length) {
        // Une mission ne doit jamais se terminer par « conversation simple » sans action ni refus motivé.
        if (!trace.length && !engine.appels_invalides && !engine.relance_mission && villeOcEstMission(q)) {
          engine.relance_mission = true
          messages.push({ role: 'assistant', content: rep.text || '' })
          messages.push({ role: 'user', content: 'Cette demande est une mission réelle, pas une conversation simple. Appelle maintenant un outil réel adapté (mission_router pour organiser une mission de la ville, écrire_fichier pour un livrable, etc.). Si tu refuses, donne un motif précis en une phrase.' })
          continue
        }
        if (!trace.length && villeOcEstMission(q) && /conversation simple|aucune t[âa]che/i.test(String(rep.text || ''))) {
          texteFinal = "Je n’ai pas pu exécuter cette mission : aucun outil réel n’a été appelé. Le modèle n’a pas rendu de plan d’action."
          engine.mission_sans_action = true
          break
        }
        texteFinal = rep.text
        break
      }
      messages.push({ role: 'assistant', content: rep.text || '', tool_calls: calls })
      for (const call of calls) {
        const nom = String(call.function?.name || call.name || '').trim()
        const brut = call.function?.arguments ?? call.arguments
        let args = {}, erreurArgs = ''
        if (typeof brut === 'string' && brut.trim()) {
          try { args = JSON.parse(brut) } catch (e) { erreurArgs = `Arguments JSON invalides pour ${nom || 'outil'} : ${String(e?.message || e).slice(0, 120)}` }
        } else if (brut && typeof brut === 'object') args = brut
        if (!erreurArgs && (!args || typeof args !== 'object' || Array.isArray(args))) { args = {}; erreurArgs = `Arguments invalides pour ${nom || 'outil'} : un objet JSON est attendu.` }
        if (!erreurArgs) erreurArgs = villeOcValiderAppel(nom, args, schemas)
        if (erreurArgs) {
          engine.appels_invalides = (Number(engine.appels_invalides) || 0) + 1
          if (!Array.isArray(engine.invalides)) engine.invalides = []
          if (engine.invalides.length < 8) engine.invalides.push({ outil: nom || '—', erreur: String(erreurArgs).slice(0, 180) })
          messages.push({ role: 'tool', tool_call_id: String(call.id || ('appel-invalide-' + etape)), name: nom || 'outil', content: 'Erreur de validation (aucune action exécutée) : ' + erreurArgs })
          continue
        }
        const res = await villeOcAgentOutil(db, env, ch, nom, args, execCtx)
        if (nom === 'mission_router' && res.ok) {
          const mt = String(res.resume || '').match(/t[aâ]che r[eé]elle n[°\s]*(\d+)/i)
          if (mt && !tacheValide) { tacheValide = mt[1]; execCtx.tache = mt[1] }
        }
        trace.push({ outil: nom, args: villeOcArgsTrace(args), ok: res.ok, resume: res.resume, ms: res.ms, execution_id: res.execution_id, etape_id: res.etape_id })
        if (Array.isArray(res.sous_outils)) {
          for (const so of res.sous_outils) trace.push({ outil: so.outil, args: so.args || {}, ok: so.ok, resume: so.resume, ms: so.ms, execution_id: so.execution_id, etape_id: so.etape_id, via: nom })
        }
        messages.push({ role: 'tool', tool_call_id: String(call.id || ('appel-' + trace.length)), name: nom, content: String(res.sortie || res.resume || '').slice(0, 6000) })
        if (typeof villeOpenClawHooksExecuter === 'function') {
          const hr = await villeOpenClawHooksExecuter(db, ch, { evenement: 'apres_outil', outil: nom, resume: res.resume, session: sess }).catch(() => [])
          if (hr.length) {
            engine.hooks = engine.hooks || { apres_outil: 0, apres_reponse: 0, runs: [] }
            engine.hooks.apres_outil += hr.length
            for (const x of hr) engine.hooks.runs.push({ id: x.id, hook_id: x.hook_id, action: x.action, ok: x.ok, evenement: x.evenement, outil: nom })
            if (engine.hooks.runs.length > 12) engine.hooks.runs = engine.hooks.runs.slice(-12)
          }
        }
      }
      // Élagage automatique du contexte en cours de boucle : garde le prompt, un résumé réel
      // des outils compactés et les derniers échanges (le détail complet reste en base).
      if (messages.length > VILLE_OC_CTX_MAX) {
        const avant = messages.length
        let cut = messages.length - 6
        while (cut < messages.length && messages[cut].role !== 'assistant') cut++
        if (cut > 1 && cut < messages.length) {
          const anciens = messages.slice(1, cut)
          const compactes = anciens.filter(m => m.role === 'tool')
          const resumeCtx = compactes.map(m => `${m.name}: ${String(m.content || '').slice(0, 100)}`).join(' | ').slice(0, 700)
          messages.splice(1, cut - 1, { role: 'user', content: 'Contexte compacté automatiquement (élagage) : ' + resumeCtx })
          engine.compaction = { ...(engine.compaction || {}), declenchee: true, en_vol: true, avant_vol: avant, apres_vol: messages.length, outils_compactes: compactes.length, resume: resumeCtx }
        }
      }
    }
    // Dernière étape sans outils : le modèle conclut en une ou deux phrases, jamais par un dump d'outils.
    if (!texteFinal && (trace.length || engine.appels_invalides)) {
      const messagesFinal = messages.concat([{ role: 'user', content: 'Tu as fini. Réponds maintenant au propriétaire en une ou deux phrases, sans appeler d’outil.' }])
      try {
        const repFinal = await villeOcModele(env, ch, messagesFinal, { session: sess, tools: null, engine })
        if (repFinal.essais > engine.essais) engine.essais = repFinal.essais
        if (repFinal.bascule) engine.bascule = repFinal.bascule
        if (repFinal.model) model = repFinal.model || model
        if (repFinal.reasoning) reasoning = reasoning ? reasoning + '\n' + repFinal.reasoning : repFinal.reasoning
        finalSansOutils = { ok: Boolean(repFinal.text), texte: String(repFinal.text || '').slice(0, 800) }
        if (repFinal.text) texteFinal = repFinal.text
      } catch (e) {
        finalSansOutils = { ok: false, erreur: villeMessageText(e?.message || e, 200) }
      }
      engine.final_sans_outils = finalSansOutils
      if (!texteFinal) texteFinal = "Je n’ai pas réussi à terminer cette demande : le modèle n’a pas produit de réponse finale après les outils."
    }
  } catch (error) {
    const message = villeMessageText(error?.message || error, 240)
    // Si des outils réels ont déjà tourné, on garde leur trace dans le message d'échec.
    return { ok: false, status: error?.status || 502, error: message, tools: trace, model, session: sess, ms: Date.now() - started, engine }
  }
  if (!texteFinal && !trace.length) {
    return { ok: false, status: 502, error: 'Réponse vide du modèle', tools: trace, model, session: sess, ms: Date.now() - started, engine }
  }
  const memoireCitee = memoireOc.filter(m => {
    const txt = String(texteFinal || '')
    if (new RegExp('(^|[^a-z0-9-])' + m.ref.replace(/[^a-z0-9-]/gi, '') + '([^a-z0-9-]|$)', 'i').test(txt)) return true
    const uniques = [...new Set(String(m.contenu || '').toLowerCase().match(/[a-z0-9àâäéèêëîïôöùûüç_-]{5,}/g) || [])]
    if (!uniques.length) return false
    const bas = txt.toLowerCase()
    return uniques.filter(t => bas.includes(t)).length >= Math.min(2, uniques.length)
  }).map(m => m.ref)
  if (typeof villeOpenClawHooksExecuter === 'function' && texteFinal) {
    const hr = await villeOpenClawHooksExecuter(db, ch, { evenement: 'apres_reponse', resume: texteFinal, session: sess }).catch(() => [])
    if (hr.length) {
      engine.hooks = engine.hooks || { apres_outil: 0, apres_reponse: 0, runs: [] }
      engine.hooks.apres_reponse += hr.length
      for (const x of hr) engine.hooks.runs.push({ id: x.id, hook_id: x.hook_id, action: x.action, ok: x.ok, evenement: x.evenement, outil: null })
    }
  }
  const duree = Math.max(0, Date.now() - started)
  const finBoucle = Date.now()
  try {
    await sql(db, `INSERT INTO ville_openclaw_sessions(id,agent,canal,question,contexte,resultat,statut,at,fin,ms,cout,retry_de,tentative,modele,dernier_message,conversation)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)
      ON CONFLICT(id) DO UPDATE SET agent=excluded.agent,canal=excluded.canal,question=excluded.question,contexte=excluded.contexte,resultat=excluded.resultat,
        statut=excluded.statut,at=excluded.at,fin=excluded.fin,ms=excluded.ms,cout=excluded.cout,modele=excluded.modele,dernier_message=excluded.dernier_message,conversation=excluded.conversation`,
      sess, ch.id, String(channel || 'chat').slice(0, 60), q.slice(0, 600),
      JSON.stringify({ session: sess, conversation: conversation || null, tache: tacheValide || null, livraison: livraisonValide || null, memoire_lue: memoireOc.length, competences: competences.map(c => c.code), etapes: trace.length, sous_agent: Boolean(sousAgent), engine: { essais: engine.essais, retries: engine.retries.length, compaction: engine.compaction ? { session: Boolean(engine.compaction.session), en_vol: Boolean(engine.compaction.en_vol), avant_vol: engine.compaction.avant_vol ?? null, apres_vol: engine.compaction.apres_vol ?? null } : null, bascule: engine.bascule || null } }).slice(0, 2000),
      JSON.stringify({ ok: true, texte: String(texteFinal).slice(0, 1200), outils: trace.map(t => ({ outil: t.outil, ok: t.ok, ms: t.ms, etape_id: t.etape_id })) }).slice(0, 4000),
      'termine', started, finBoucle, duree, 0, null, model || null, String(texteFinal || '').slice(0, 600), conversation || null).run()
    await sql(db, 'UPDATE ville_openclaw_presence SET session=?,statut=?,at=?,maj=? WHERE agent=?', sess, 'actif', finBoucle, finBoucle, ch.id).run()
  } catch {}
  if (trace.length) {
    try {
      const contenu = `Demande « ${q.slice(0, 150)} » → ${trace.map(t => `${t.outil}: ${String(t.resume || '').slice(0, 120)}`).join(' | ').slice(0, 600)}`
      const provenance = `session:${sess} · tâche:${tacheValide || '—'} · livraison:${livraisonValide || '—'} · étapes ${trace.map(t => t.etape_id).filter(Boolean).join(',')}`
      await sql(db, 'INSERT INTO ville_openclaw_memoire(agent,session,execution_id,contenu,provenance,tache,livraison,at) VALUES(?,?,?,?,?,?,?,?)',
        ch.id, sess, trace.at(-1)?.execution_id ?? null, contenu, provenance, tacheValide || null, livraisonValide || null, finBoucle).run()
    } catch {}
  }
  return { ok: true, text: String(texteFinal || ''), tools: trace, model, reasoning, session: sess, ms: duree, competences: competences.map(c => c.code), memoire_lue: memoireOc.map(m => m.ref), memoire_citee: memoireCitee, engine, tache: tacheValide || null, livraison: livraisonValide || null }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeMoteurTestHooks = { villeOcEnFile, villeOcModele, villeOcModeleAlternatif, VILLE_OC_FILES, VILLE_OC_CTX_MAX, VILLE_OC_COMPACTION_SEUIL }
}
