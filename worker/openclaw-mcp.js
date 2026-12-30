// Idle City · serveur MCP local consommé par le vrai moteur OpenClaw (gateway + agent taizi).
// Outils : création d'un ordre réel dans la ville (tâche Édict + numéro) et lecture de l'état.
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
]

function villeOpenClawMcpToken(env = null) {
  const proc = (typeof process !== 'undefined' && process.env) ? process.env : {}
  return String(env?.IDLE_MCP_TOKEN || proc.IDLE_MCP_TOKEN || '').trim()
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
  try {
    if (tool.name === 'ville_etat') {
      const agents = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_personnages').first())?.n || 0)
      const taches = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_edict_taches').first())?.n || 0)
      const derniers = (await sql(db, 'SELECT id,titre,etat,cree FROM ville_edict_taches ORDER BY id DESC LIMIT 5').all()).results || []
      const data = { ville: 'idle-city', agents, taches, derniers_ordres: derniers }
      return reply({ result: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false } })
    }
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
  } catch (e) {
    return reply({ result: { isError: true, content: [{ type: 'text', text: 'Création impossible : ' + String(e?.message || e).slice(0, 200) }] } })
  }
}
