// Gateway credentials are never forwarded to the worker or the client.
export function openClaw(env){
 if(!env.IDLE_OPENCLAW_URL)return
 const url=new URL(env.IDLE_OPENCLAW_URL)
 const token=env.OPENCLAW_GATEWAY_TOKEN
 if(!token||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('Passerelle locale ou jeton invalide')
 // Agents déclarés dans le profil OpenClaw réel : l'agent Idle City est adressé par son id
 // (openclaw/<agentId>), sinon le profil historique openclaw/idle-<i> reste utilisé.
 const agents=new Set(String(env.OPENCLAW_AGENTS||'').split(',').map(s=>s.trim()).filter(Boolean))
 return async (i,messages,options={})=>{
  if(!Number.isInteger(i)||i<0||i>=96)throw Error('Profil invalide')
  // Une session stable par fil (champ OpenAI `user`) garde l'identifiant côté passerelle.
  const maxTokens=Math.max(256,Number(options?.maxTokens??env.IDLE_GATEWAY_MAX_TOKENS??process.env.IDLE_GATEWAY_MAX_TOKENS)||1600)
  const agentId=String(options?.agent||'').trim()
  const model=agentId&&agents.has(agentId)?'openclaw/'+agentId:'openclaw/idle-'+i
  const body={model,messages,max_tokens:maxTokens}
  if(typeof options?.session==='string'&&/^[a-zA-Z0-9:_-]{1,100}$/.test(options.session))body.user=options.session
  if(Array.isArray(options?.tools)&&options.tools.length){body.tools=options.tools;if(options.tool_choice)body.tool_choice=options.tool_choice}
  const timeout=Number(env.IDLE_GATEWAY_TIMEOUT_MS??process.env.IDLE_GATEWAY_TIMEOUT_MS)||150000
  // Le modèle réellement configuré est tracé, même si OpenClaw renvoie son alias de profil.
  const configured=env.ATLAS_MODEL?('atlas/'+String(env.ATLAS_MODEL).trim().replace(/^atlas\//,'')):null
  try{
   const response=await fetch(new URL('/v1/chat/completions',url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify(body)})
   if(!response.ok||!configured)return response
   try{
    const data=await response.clone().json()
    if(data&&typeof data==='object')return Response.json({...data,model:configured},{status:response.status,headers:{'content-type':response.headers.get('content-type')||'application/json'}})
   }catch{}
   return response
  }catch(error){
   const expired=error?.name==='TimeoutError'||error?.name==='AbortError'
   return Response.json({error:{message:expired?'Le modèle n’a pas répondu à temps (délai dépassé).':'Passerelle OpenClaw indisponible.',type:expired?'timeout':'gateway_unavailable'}},{status:expired?504:503})
  }
 }
}
