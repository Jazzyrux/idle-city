// Gateway credentials are never forwarded to the worker or the client.
export function openClaw(env){
 if(!env.IDLE_OPENCLAW_URL)return
 const url=new URL(env.IDLE_OPENCLAW_URL)
 const token=env.OPENCLAW_GATEWAY_TOKEN
 if(!token||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('Passerelle locale ou jeton invalide')
 return async (i,messages)=>{
  if(!Number.isInteger(i)||i<0||i>=96)throw Error('Profil invalide')
  // Ephemeral sessions. The only history sent is selected by the office.
  return fetch(new URL('/v1/chat/completions',url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(150000),
   headers:{authorization:'Bearer '+token,'content-type':'application/json'},
   body:JSON.stringify({model:'openclaw/idle-'+i,messages,max_tokens:550})})
 }
}
