// Gateway credentials are never forwarded to the worker or the client.
export function openClaw(env){
 if(!env.IDLE_OPENCLAW_URL)return
 const url=new URL(env.IDLE_OPENCLAW_URL)
 const token=env.OPENCLAW_GATEWAY_TOKEN
 if(!token||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('Passerelle locale ou jeton invalide')
 return async (i,messages,options={})=>{
  if(!Number.isInteger(i)||i<0||i>=96)throw Error('Profil invalide')
  // Une session stable par fil (champ OpenAI `user`) garde l'identifiant côté passerelle.
  const body={model:'openclaw/idle-'+i,messages,max_tokens:550}
  if(typeof options?.session==='string'&&/^[a-zA-Z0-9:_-]{1,100}$/.test(options.session))body.user=options.session
  return fetch(new URL('/v1/chat/completions',url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(150000),
   headers:{authorization:'Bearer '+token,'content-type':'application/json'},
   body:JSON.stringify(body)})
 }
}
