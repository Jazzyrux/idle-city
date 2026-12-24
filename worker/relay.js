// An outbound-only client claims requests once. Never send Site credentials to the browser.
async function relay(req,env){
 const db=env.DB,now=Date.now()
 if(req.method!=='POST'||!env.IDLE_RELAY_KEY||req.headers.get('x-idle-key')!==env.IDLE_RELAY_KEY)return new Response(null,{status:403})
 const input=await req.json()
 if(input.id){
  if(typeof input.id!=='string'||!/^[-a-f0-9]{36}$/.test(input.id))return new Response(null,{status:400})
  await sql(db,'UPDATE idle_relay SET result=? WHERE id=? AND until_ms>? AND request IS NULL AND result IS NULL',JSON.stringify(input.result),input.id,now).run()
  return staffJson({ok:true})
 }
 await db.batch([
  sql(db,'DELETE FROM idle_relay WHERE until_ms<?',now),
  sql(db,"INSERT OR REPLACE INTO idle_relay(id,until_ms) VALUES('online',?)",now+18000)
 ])
 const tasks=(await sql(db,'SELECT id,request FROM idle_relay WHERE request IS NOT NULL AND until_ms>? ORDER BY until_ms LIMIT 4',now).all()).results
 const claimed=[]
 for(const t of tasks){
  const claim=await sql(db,'UPDATE idle_relay SET request=NULL WHERE id=? AND request IS NOT NULL',t.id).run()
  if(claim.meta.changes)claimed.push({id:t.id,...JSON.parse(t.request)})
 }
 return staffJson({tasks:claimed})
}
async function withRelay(env,url){
 if(!env.IDLE_RELAY_KEY)return env
 const db=env.DB
 if(!await sql(db,"SELECT 1 FROM idle_relay WHERE id='online' AND until_ms>?",Date.now()).first())return env
 const dispatch=async(kind,i,data)=>{
  const id=crypto.randomUUID(),deadline=Date.now()+26000
  await sql(db,'INSERT INTO idle_relay(id,until_ms,request) VALUES(?,?,?)',id,deadline,JSON.stringify({kind,i,data})).run()
  try{
   while(Date.now()<deadline){
    await new Promise(r=>setTimeout(r,850))
    const row=await sql(db,'SELECT result FROM idle_relay WHERE id=?',id).first()
    if(!row)break
    if(row.result){
     const result=JSON.parse(row.result)
     if(!result.ok)throw Error('Relay failed')
     return result.value
    }
   }
   throw Error('Relay timeout')
  }finally{await sql(db,'DELETE FROM idle_relay WHERE id=?',id).run()}
 }
 const i=Number(url.searchParams.get('agent'))
 const frame=url.pathname.endsWith('/desk')?(await sql(db,'SELECT result FROM idle_relay WHERE id=? AND until_ms>?','screen-'+i,Date.now()).first())?.result:null
 const browser={view:()=>({mode:'Chromium',hosts:['www.dati.gov.it','dati.gov.it','www.istat.it','data.europa.eu'],...JSON.parse(frame||'{}')}),
  act:async(agent,input)=>{
   const value=await dispatch('web',agent,input)
   await sql(db,'INSERT OR REPLACE INTO idle_relay(id,until_ms,result) VALUES(?,?,?)','screen-'+agent,Date.now()+570000,JSON.stringify(value)).run()
   return value
  }}
 return {...env,DESK_CHAT:data=>dispatch('chat',data.agent,data),DESK_WEB:browser,
 DESK_GATEWAY:true}
}
