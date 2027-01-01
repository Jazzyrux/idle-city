// Idle City · serveur MCP local consommé par le vrai moteur OpenClaw (gateway + agent taizi).
// Outils : ordre réel dans la ville, état de la ville, et contrôle réel de la gateway
// (état, redémarrage, fournisseur primaire, remise en essai, clés testées HTTP, profil, droits).
// Chaque appel d'outil de contrôle est journalisé (agent, action, paramètres, résultat, horodatage).
// Jeton obligatoire : en-tête x-idle-mcp-token comparé à IDLE_MCP_TOKEN (jamais dans le dépôt).

const VILLE_OPENCLAW_MCP_TOOLS = [
  {
    name: 'ville_ordre_creer',
    description: "Créer une vraie tâche ordre dans Idle City à partir d'une demande. Renvoie le numéro de la tâche créée.",
    inputSchema: {
      type: 'object',
      properties: { texte: { type: 'string', description: "Demande complète de l'ordre à créer." } },
      required: ['texte'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'ville_etat',
    description: "Lire l'état réel d'Idle City : nombre d'agents, de tâches ordre et derniers ordres enregistrés.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'gateway_etat',
    description: "Lire l'état complet réel de la gateway : fournisseurs, bassins direction/micro, modèles, disponibilité, version OpenClaw et journal récent. Chaque lecture est journalisée.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
  {
    name: 'gateway_redemarrer',
    description: "Redémarrer réellement la gateway via la route existante : recharge depuis la base, redémarre le moteur OpenClaw et renvoie la version et l'état après redémarrage.",
    inputSchema: {
      type: 'object',
      properties: { raison: { type: 'string', description: 'Motif facultatif du redémarrage.' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    name: 'modele_changer',
    description: "Changer le fournisseur ou le modèle d'un bassin (direction payant ou micro gratuit) ; choix enregistré en base et gateway rechargée.",
    inputSchema: {
      type: 'object',
      properties: {
        bassin: { type: 'string', enum: ['direction', 'micro'], description: 'Bassin à modifier.' },
        modele: { type: 'string', description: 'Nom du modèle (facultatif : modèle actuel).' },
        fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur (facultatif : fournisseur actuel du bassin).' },
      },
      required: ['bassin'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'fournisseur_changer',
    description: "Changer de fournisseur primaire pour un agent précis (champ agent) ou pour toute la ville (agent absent ou 'ville'). Enregistré en base, routeur rechargé, journalisé.",
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: "Identifiant de l'agent ; absent ou 'ville' = toute la ville." },
        fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur à utiliser en primaire.' },
        modele: { type: 'string', description: 'Modèle du fournisseur (facultatif : modèle par défaut du fournisseur).' },
        bassin: { type: 'string', enum: ['direction', 'micro'], description: 'Bassin facultatif (contrôlé contre le type du fournisseur).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'fournisseur_essai',
    description: "Remettre un fournisseur (ou un compte) en essai après un repos Retry-After : efface son repos dans la table des comptes/mesures existante, refait une mesure HTTP réelle et renvoie le code obtenu.",
    inputSchema: {
      type: 'object',
      properties: {
        fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur.' },
        compte: { type: 'string', description: 'Compte précis facultatif (défaut : tous les comptes du fournisseur).' },
      },
      required: ['fournisseur'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'cle_ajouter',
    description: "Ajouter un fournisseur et sa clé après un test HTTP réel : si le fournisseur refuse la clé, le code HTTP réel est renvoyé et rien n'est écrit.",
    inputSchema: {
      type: 'object',
      properties: {
        nom: { type: 'string', description: 'Nom du fournisseur.' },
        slug: { type: 'string', description: 'Slug facultatif du fournisseur.' },
        base_url: { type: 'string', description: 'Base URL compatible OpenAI.' },
        modele: { type: 'string', description: 'Modèle par défaut.' },
        cle: { type: 'string', description: 'Clé secrète ; testée puis rangée chiffrée au coffre, jamais réaffichée.' },
        type: { type: 'string', enum: ['payant', 'gratuit'], description: 'payant (direction) ou gratuit (micro).' },
      },
      required: ['nom', 'base_url', 'modele', 'cle'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'cle_remplacer',
    description: "Remplacer la clé d'un fournisseur existant après un test HTTP réel : si la clé est fausse, le code HTTP réel est renvoyé et rien n'est écrit.",
    inputSchema: {
      type: 'object',
      properties: {
        fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur.' },
        cle: { type: 'string', description: 'Nouvelle clé secrète ; testée puis rangée au coffre.' },
        modele: { type: 'string', description: 'Modèle facultatif associé au test.' },
        compte: { type: 'string', description: 'Compte facultatif.' },
      },
      required: ['fournisseur', 'cle'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'cle_tester',
    description: "Tester une clé ou un compte de fournisseur avec un vrai appel HTTP et renvoyer le code réel. N'écrit aucune clé.",
    inputSchema: {
      type: 'object',
      properties: {
        fournisseur: { type: 'string', description: 'Nom, slug ou id du fournisseur existant.' },
        nom: { type: 'string', description: 'Nom du fournisseur (pour tester une clé candidate inconnue).' },
        base_url: { type: 'string', description: 'Base URL facultative (ou pour un nouveau fournisseur).' },
        modele: { type: 'string', description: 'Modèle facultatif.' },
        cle: { type: 'string', description: 'Clé candidate facultative ; sans clé, teste la clé du coffre.' },
        compte: { type: 'string', description: 'Compte facultatif.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'profil_openclaw_lire',
    description: "Lire la configuration réelle du profil OpenClaw (modèle par agent, sessions, outils, canaux) avec secrets masqués et résumé lisible.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
  {
    name: 'profil_openclaw_ecrire',
    description: "Écrire la configuration du profil OpenClaw après validation JSON/structure et sauvegarde horodatée. Accepte un objet/JSON config ou des modifications partielles (modèle par agent, sessions, outils, canaux).",
    inputSchema: {
      type: 'object',
      properties: {
        config: { description: 'Configuration complète (objet JSON ou chaîne JSON).' },
        modifications: { type: 'object', description: 'Modifications partielles fusionnées dans le profil.' },
        json: { type: 'string', description: 'Configuration JSON sous forme de texte.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'agent_droits',
    description: "Élargir ou restreindre les droits d'un agent (outils et permissions) avec effet réel sur son profil : remplacement de liste ou ajout/retrait ciblé.",
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: "Identifiant de l'agent." },
        outils: { type: 'array', items: { type: 'string' }, description: 'Liste complète des outils autorisés (remplacement).' },
        permissions: { type: 'array', items: { type: 'string' }, description: 'Liste complète des permissions (remplacement).' },
        ajouter_outils: { type: 'array', items: { type: 'string' }, description: 'Outils à ajouter.' },
        retirer_outils: { type: 'array', items: { type: 'string' }, description: 'Outils à retirer.' },
        ajouter_permissions: { type: 'array', items: { type: 'string' }, description: 'Permissions à ajouter.' },
        retirer_permissions: { type: 'array', items: { type: 'string' }, description: 'Permissions à retirer.' },
      },
      required: ['agent'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'ville_tache_supprimer',
    description: "Supprimer des tâches de la ville par filtre explicite de début de titre et renvoyer les comptes avant/après et le nombre réel de lignes supprimées. Le préfixe de titre est un argument obligatoire ; aucune valeur de titre n'est figée dans le code.",
    inputSchema: {
      type: 'object',
      properties: {
        titre_prefixe: { type: 'string', description: 'Préfixe exact du titre : seules les lignes dont le titre commence par ce texte sont supprimées (obligatoire, non vide).' },
        table: { type: 'string', enum: ['ville_taches', 'ville_edict_taches'], description: 'Table cible (défaut : ville_taches).' },
      },
      required: ['titre_prefixe'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
]

function villeOpenClawMcpToken(env = null) {
  const proc = (typeof process !== 'undefined' && process.env) ? process.env : {}
  return String(env?.IDLE_MCP_TOKEN || proc.IDLE_MCP_TOKEN || '').trim()
}

function villeMcpSansSecret(valeur, profondeur = 0) {
  if (profondeur > 8 || valeur === null || valeur === undefined) return valeur
  if (Array.isArray(valeur)) return valeur.map(v => villeMcpSansSecret(v, profondeur + 1))
  if (typeof valeur === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(valeur)) {
      if (/(^|[_\-.])(cle|api_?key|token|secret|password|passwd|authorization)([_\-.]|$)/i.test(k) && (typeof v === 'string' || typeof v === 'number')) { out[k] = '•••'; continue }
      out[k] = villeMcpSansSecret(v, profondeur + 1)
    }
    return out
  }
  if (typeof valeur === 'string' && valeur.length > 800) return valeur.slice(0, 800) + '…'
  return valeur
}

async function villeMcpAssurerJournal(db) {
  try {
    await db.prepare(`CREATE TABLE IF NOT EXISTS ville_gateway_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT, ok INTEGER NOT NULL DEFAULT 1, auteur TEXT, parametres TEXT, resultat TEXT)`).run()
    for (const col of ['parametres', 'resultat']) {
      try { await db.prepare(`ALTER TABLE ville_gateway_journal ADD COLUMN ${col} TEXT`).run() } catch {}
    }
  } catch {}
}

function villeMcpResumeResultat(resultat) {
  const r = resultat && typeof resultat === 'object' ? resultat : { message: String(resultat ?? '') }
  const out = {}
  for (const k of ['ok', 'message', 'resume', 'sortie', 'error', 'http', 'http_code', 'generation', 'version', 'agent', 'fournisseur', 'modele', 'bassin', 'portee', 'compte', 'backup', 'config_path', 'prochain_essai_at', 'essai_ok', 'ecriture', 'empreinte', 'table', 'filtre', 'avant', 'apres', 'correspondantes_avant', 'correspondantes_apres', 'supprimees']) {
    if (r[k] !== undefined && r[k] !== null && r[k] !== '') out[k] = r[k]
  }
  if (r.test && typeof r.test === 'object') out.test = { ok: r.test.ok, http: r.test.http ?? null, erreur: r.test.erreur || null, ms: r.test.ms ?? null, modele: r.test.modele || null }
  if (r.etat_apres && typeof r.etat_apres === 'object') out.etat_apres = { actif: r.etat_apres.actif, generation: r.etat_apres.generation, mode: r.etat_apres.mode, version: r.etat_apres.version || null }
  if (r.resume && typeof r.resume === 'object') out.resume = r.resume
  const propre = villeMcpSansSecret(out)
  const txt = JSON.stringify(propre)
  if (txt.length > 2200) return { ok: r.ok !== false, resume: String(r.message || r.resume || r.error || '').slice(0, 700), http: r.http ?? null, generation: r.generation ?? null, version: r.version || null }
  return propre
}

async function villeMcpJournaliser(db, { tool, args, resultat, ok, auteur, detail = null, at = Date.now() }) {
  if (!db) return null
  await villeMcpAssurerJournal(db)
  const action = String(tool || 'outil').slice(0, 80)
  const texte = String(detail || resultat?.message || resultat?.resume || resultat?.error || (ok ? 'Action exécutée.' : 'Échec.')).slice(0, 800)
  let parametres = '{}', res = '{}'
  try { parametres = JSON.stringify(villeMcpSansSecret(args || {})).slice(0, 2400) } catch {}
  try { res = JSON.stringify(villeMcpResumeResultat({ ...(resultat || {}), ok: ok !== false })).slice(0, 2400) } catch {}
  try {
    const ins = await db.prepare('INSERT INTO ville_gateway_journal(at,action,detail,ok,auteur,parametres,resultat) VALUES(?,?,?,?,?,?,?)')
      .bind(at, action, texte, ok === false ? 0 : 1, String(auteur || 'taizi').slice(0, 60), parametres, res).run()
    return ins?.meta?.last_row_id ?? null
  } catch { return null }
}

async function villeTacheSupprimer(db, args = {}) {
  const prefixe = typeof args?.titre_prefixe === 'string' ? args.titre_prefixe : ''
  if (!prefixe.trim()) return { ok: false, code: 'params', error: 'Préfixe de titre requis : titre_prefixe doit être un texte non vide.' }
  if (prefixe.length > 500) return { ok: false, code: 'params', error: 'Préfixe de titre trop long (500 caractères maximum).' }
  const table = args?.table === undefined || args?.table === null || args?.table === '' ? 'ville_taches' : String(args.table)
  const cible = table === 'ville_taches'
    ? { table: 'ville_taches', colonne: 'title' }
    : table === 'ville_edict_taches'
      ? { table: 'ville_edict_taches', colonne: 'titre' }
      : null
  if (!cible) return { ok: false, code: 'params', error: 'Table cible invalide : ville_taches ou ville_edict_taches attendue.' }
  const compter = async () => Number((await sql(db, `SELECT COUNT(*) n FROM ${cible.table}`).first())?.n || 0)
  const compterPrefixe = async () => Number((await sql(db, `SELECT COUNT(*) n FROM ${cible.table} WHERE substr(${cible.colonne},1,length(?))=?`, prefixe, prefixe).first())?.n || 0)
  const avant = await compter()
  const correspondantesAvant = await compterPrefixe()
  const suppression = await sql(db, `DELETE FROM ${cible.table} WHERE substr(${cible.colonne},1,length(?))=?`, prefixe, prefixe).run()
  const supprimees = Number(suppression?.meta?.changes ?? 0)
  const apres = await compter()
  const correspondantesApres = await compterPrefixe()
  const resume = `${supprimees} tâche(s) supprimée(s) dans ${cible.table} (préfixe « ${prefixe.slice(0, 120)} ») : ${avant} → ${apres} ligne(s), ${correspondantesAvant} → ${correspondantesApres} correspondance(s).`
  return {
    ok: true, table: cible.table, filtre: { titre_prefixe: prefixe },
    avant, apres, correspondantes_avant: correspondantesAvant, correspondantes_apres: correspondantesApres,
    supprimees, resume, message: resume, sortie: resume,
  }
}

async function villeMcpAppelerOutil(nom, args, env, auteur) {
  const controle = env?.GATEWAY_CONTROL || null
  if (!controle) return { ok: false, error: 'Contrôle de la gateway indisponible sur ce serveur.' }
  const requis = (methode, libelle) => { if (typeof controle[methode] !== 'function') throw Error(libelle + ' indisponible dans le contrôle de la gateway.') }
  if (nom === 'gateway_etat') {
    requis('etat', 'Lecture de l’état')
    const e = await controle.etat()
    const version = e?.openclaw_reel?.version || e?.version || null
    return { ...(e && typeof e === 'object' ? e : { ok: false, error: 'État vide.' }), ok: e?.ok !== false, version }
  }
  if (nom === 'gateway_redemarrer') {
    requis('restart', 'Redémarrage')
    const avant = await controle.etat().catch(() => null)
    const r = await controle.restart(auteur)
    const apres = await controle.etat().catch(() => null)
    const version = r?.openclaw_reel?.version || apres?.openclaw_reel?.version || r?.version || null
    const etatApres = {
      actif: apres?.actif ?? null, generation: apres?.generation ?? r?.generation ?? null, mode: apres?.mode ?? null,
      version, openclaw_reel: apres?.openclaw_reel ? { ok: apres.openclaw_reel.ok, disponible: apres.openclaw_reel.disponible, version: apres.openclaw_reel.version || null, readyz: apres.openclaw_reel.readyz || null, sonde: apres.openclaw_reel.sonde || null } : null,
    }
    const resume = `${r?.message || 'Gateway redémarrée.'}${version ? ' Version ' + version + '.' : ''}${etatApres.generation != null ? ' Génération ' + etatApres.generation + '.' : ''}`
    return { ...(r && typeof r === 'object' ? r : {}), ok: r?.ok !== false, redemarre: r?.redemarre !== false, version, generation_avant: avant?.generation ?? null, etat_apres: etatApres, resume, message: resume, sortie: resume }
  }
  if (nom === 'modele_changer') {
    requis('modeleChangerOutil', 'Changement de modèle')
    return await controle.modeleChangerOutil(args || {}, auteur)
  }
  if (nom === 'fournisseur_changer') {
    if (typeof controle.fournisseurChanger === 'function') return await controle.fournisseurChanger(args || {}, auteur)
    if (!args?.fournisseur && typeof controle.modeleChangerOutil === 'function') return await controle.modeleChangerOutil(args || {}, auteur)
    return { ok: false, error: 'Changement de fournisseur indisponible dans le contrôle de la gateway.' }
  }
  if (nom === 'fournisseur_essai') {
    requis('fournisseurEssai', 'Remise en essai')
    return await controle.fournisseurEssai(args || {}, auteur)
  }
  if (nom === 'cle_ajouter') {
    requis('cleAjouterOutil', 'Ajout de clé')
    return await controle.cleAjouterOutil(args || {}, auteur)
  }
  if (nom === 'cle_remplacer') {
    requis('cleRemplacerOutil', 'Remplacement de clé')
    return await controle.cleRemplacerOutil(args || {}, auteur)
  }
  if (nom === 'cle_tester') {
    requis('cleTesterOutil', 'Test de clé')
    return await controle.cleTesterOutil(args || {}, auteur)
  }
  if (nom === 'profil_openclaw_lire') {
    requis('profilLire', 'Lecture du profil OpenClaw')
    return await controle.profilLire(auteur)
  }
  if (nom === 'profil_openclaw_ecrire') {
    requis('profilEcrire', 'Écriture du profil OpenClaw')
    return await controle.profilEcrire(args || {}, auteur)
  }
  if (nom === 'agent_droits') {
    if (typeof villeAgentDroitsModifier !== 'function') return { ok: false, error: 'Gestion des droits agent indisponible.' }
    return await villeAgentDroitsModifier(env.DB, env, args || {}, auteur)
  }
  return { ok: false, error: 'Outil inconnu : ' + nom }
}

async function villeOpenClawMcp(req, env) {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } })
  const attendu = villeOpenClawMcpToken(env)
  if (!attendu) return Response.json({ error: 'Serveur MCP Idle City non configuré (IDLE_MCP_TOKEN absent).' }, { status: 503 })
  const fourni = String(req.headers.get('x-idle-mcp-token') || '').trim()
  if (!fourni || fourni !== attendu) return Response.json({ error: 'Jeton MCP invalide ou absent.' }, { status: 401 })
  const body = await req.json().catch(() => null)
  const { id = null, method, params = {} } = body || {}
  const reply = obj => Response.json({ jsonrpc: '2.0', id, ...obj }, { headers: { 'cache-control': 'no-store' } })
  if (body?.jsonrpc !== '2.0') return reply({ error: { code: -32600, message: 'Invalid Request' } })
  // Notifications et réponses JSON-RPC sans méthode : accusé de réception HTTP 202.
  if (typeof method !== 'string') return new Response(null, { status: 202 })
  if (method.startsWith('notifications/')) return new Response(null, { status: 202 })
  const capabilities = { tools: {} }
  const serverInfo = { name: 'idle-ville', version: '1.0.0' }
  if (method === 'initialize') {
    const asked = params?.protocolVersion
    return reply({ result: { protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26'].includes(asked) ? asked : '2025-03-26', capabilities, serverInfo } })
  }
  if (method === 'ping') return reply({ result: {} })
  if (method === 'tools/list') return reply({ result: { tools: VILLE_OPENCLAW_MCP_TOOLS } })
  if (method !== 'tools/call') return reply({ error: { code: -32601, message: 'Method not found' } })
  const tool = VILLE_OPENCLAW_MCP_TOOLS.find(t => t.name === params?.name)
  const args = params?.arguments ?? {}
  if (!tool || typeof args !== 'object' || Array.isArray(args)) return reply({ error: { code: -32602, message: 'Invalid params' } })
  const db = env?.DB
  if (!db) return reply({ result: { isError: true, content: [{ type: 'text', text: 'Base de la ville indisponible.' }] } })
  const auteur = String(req.headers.get('x-openclaw-agent') || 'taizi').trim().slice(0, 60) || 'taizi'
  try {
    if (tool.name === 'ville_etat') {
      const agents = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
      const taches = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_edict_taches').first())?.n || 0)
      const derniers = (await sql(db, 'SELECT id,titre,etat,cree FROM ville_edict_taches ORDER BY id DESC LIMIT 5').all()).results || []
      const data = { ville: 'idle-city', agents, taches, derniers_ordres: derniers }
      return reply({ result: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false } })
    }
    if (tool.name === 'ville_ordre_creer') {
      const texte = String(args.texte ?? '').trim().slice(0, 20000)
      if (!texte) return reply({ error: { code: -32602, message: 'Invalid params : texte requis' } })
      const tacheId = await villeEdictCreateTask(db, texte, 'proprietaire')
      const at = Date.now()
      const message = `Tâche réelle n°${tacheId} enregistrée. Le travail continue derrière : zhongshu planifie, menxia contrôle, shangshu distribue aux ministères, puis rapport final.`
      // Le message entrant Telegram et la confirmation de Taizi sont visibles dans le chat Idle City
      // (person:taizi), en plus de la réponse renvoyée par le bot dans Telegram.
      try {
        await villeAddMessage(db, { channel: 'person:taizi', personnage: 'taizi', sender: 'proprietaire', role: 'user', body: texte, kind: 'chat', meta: { source: 'openclaw-telegram' } })
        await villeAddMessage(db, { channel: 'person:taizi', personnage: 'taizi', sender: 'taizi', role: 'assistant', body: message, kind: 'chat', model: 'openclaw', meta: { source: 'openclaw-telegram', tache: tacheId, tools: ['idle-ville__ville_ordre_creer'] } })
        if (typeof villeMarkActivity === 'function') await villeMarkActivity(db, 'taizi', { status: 'working', action: 'Ordre reçu par Telegram', detail: message, ok: true, kind: 'ordre', extra: { tache: tacheId, source: 'openclaw-telegram' } }).catch(() => {})
      } catch {}
      try {
        await sql(db, 'INSERT INTO ville_executions(personnage,kind,tool,input,output,ok,at,ms) VALUES(?,?,?,?,?,?,?,?)',
          'taizi', 'ordre', 'openclaw-mcp', JSON.stringify({ question: texte.slice(0, 300), tache: tacheId, source: 'openclaw-telegram' }), message, 1, at, 0).run()
      } catch {}
      if (typeof env?.GATEWAY === 'function' || typeof env?.VILLE_MODEL === 'function') {
        setTimeout(() => { try { Promise.resolve(villeEdictRunSafe(db, env, tacheId, texte)).catch(() => {}) } catch {} }, 0)
      }
      const data = { tache: tacheId, message, texte: texte.slice(0, 500), at }
      return reply({ result: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false } })
    }
    let data
    if (tool.name === 'ville_tache_supprimer') {
      data = await villeTacheSupprimer(db, args)
      if (data?.code === 'params') return reply({ error: { code: -32602, message: 'Invalid params : ' + data.error } })
    } else {
      data = await villeMcpAppelerOutil(tool.name, args, env, auteur)
    }
    const ok = data?.ok !== false
    await villeMcpJournaliser(db, { tool: tool.name, args, resultat: data, ok, auteur })
    const texte = JSON.stringify(data)
    return reply({ result: { content: [{ type: 'text', text: texte }], structuredContent: data, isError: !ok } })
  } catch (e) {
    const message = String(e?.message || e).slice(0, 400)
    const data = { ok: false, error: message }
    if (tool.name !== 'ville_etat' && tool.name !== 'ville_ordre_creer') await villeMcpJournaliser(db, { tool: tool.name, args, resultat: data, ok: false, auteur })
    return reply({ result: { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data } })
  }
}
