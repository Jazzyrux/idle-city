// Messages stay in the team database. Only explicit model requests use the configured chat service.
function mailWrite(db,cycle,from,to,body,kind,reply=null,owner=null){
 return sql(db,`INSERT INTO desk_messages(mission,cycle,sender,recipient,body,kind,at,reply)
 SELECT ?,?,?,?,?,?,?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM staff_state WHERE mission=? AND owner=?)`,
 jobId,cycle,from,to,body.slice(0,2000),kind,Date.now(),reply,owner,jobId,owner)
}
async function desk(req,env,url){
 const db=env.DB
 const state=JSON.parse((await sql(db,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'{}')
 const people=state.agents?.length?state.agents:roster(state,0)
 const i=Number(url.searchParams.get('agent')??-1)
 const error=(status,message)=>Response.json({message},{status})
 if(!Number.isInteger(i)||!people[i])return error(400,'Agent inconnu')
 const thread=async()=> (await sql(db,'SELECT * FROM desk_messages WHERE mission=? AND (sender=? OR recipient=?) ORDER BY id DESC LIMIT 60',jobId,i,i).all()).results.reverse()
 const row=await sql(db,`SELECT a.* FROM desk_activity a JOIN staff_state s ON a.mission=s.mission AND a.owner=s.owner WHERE a.mission=? AND a.agent=? AND s.until_ms>?`,jobId,i,Date.now()).first()
 const current=row?JSON.parse(row.body):state.live?.expires>Date.now()?state.live.agents.find(a=>a.i===i)||people[i]:people[i]
 const web=env.DESK_WEB
 const modules=(state.extensions?.active||[]).filter(m=>current.rights?.includes(m.id)||m.by===i||m.approvedBy===i)
 const docs=async()=> (await sql(db,"SELECT id,title,publisher,licence FROM staff_documents WHERE id IN (SELECT value FROM json_each(?)) LIMIT 40",JSON.stringify(current.proof?.ids||[])).all()).results
 const tools=modules.map(m=>({id:m.id,name:m.program.name,version:m.version}))
 const canBrowse=web&&current.rights?.some(r=>['catalog','notices'].includes(r))
 const canRead=current.rights?.some(r=>['catalog','notices'].includes(r))
 const available=[...(canRead?['observatoire','entreprises']:[]),...(current.rights?.includes('health')?['atlas_pharmacies']:[]),...tools.map(m=>m.id),...(current.proof?.ids?['documents']:[]),...(canBrowse?['browser']:[])]
 if(req.method==='GET')return staffJson({
  tools,documents:await docs(),available,people:people.map(({name,i})=>({name,i})),messages:await thread(),current,
  active:!!row,cycle:row?.cycle??state.cycle,updated:row?.updated??state.at,
  runtime:await runtimeView(db,i),gateway:!!(env.GATEWAY||env.DESK_GATEWAY),browser:canBrowse?web.view(i):null,chat:!!env.DESK_CHAT
 })
 if(req.method!=='POST'||req.headers.get('x-city')!=='1'||(req.headers.has('origin')&&req.headers.get('origin')!==url.origin))return error(403,'Origine refusée')
 const input=await req.json().catch(()=>null)
 if(input?.action==='web'){
  if(!web)return error(503,'Navigateur non connecté')
  if(!canBrowse)return error(403,'Navigation non attribuée')
  try{return staffJson(await web.act(i,input))}catch{return error(422,'Action indisponible ou navigation refusée')}
 }
 const body=typeof input?.text==='string'?input.text.trim():''
 if(!body||body.length>1500||!['note','ask','status'].includes(input.action))return error(400,'Message invalide')
 if(input.action==='ask'&&!env.DESK_CHAT)return error(503,'Modèle de discussion non configuré')
 let turn,completed=false
 if(input.action==='ask'){
  const key=input.requestId??crypto.randomUUID()
  if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{12,80}$/.test(key))return error(400,'Identifiant invalide')
  turn=await admit(db,i,'turn',key)
  if(turn.prior==='ok')return staffJson({duplicate:true})
  if(turn.prior)return error(409,'Demande déjà reçue ou poste occupé')
 }
 try{
 const save=async(from,to,text,kind,reply)=>Number((await mailWrite(db,row?.cycle??state.cycle??0,from,to,text,kind,reply).run()).meta.last_row_id)
 const id=await save(-1,i,body,input.action)
 if(input.action==='status'){
  const last=current.calls?.at(-1)
  await save(i,-1,[current.state,current.note,last?.tool,last?.error||JSON.stringify(last?.output)].filter(Boolean).join(' · '),'État automatique',id)
 }
 if(input.action==='ask'){
  // Only the current question, previous model exchanges and public work summaries. Never private notes.
  const history=(await thread()).filter(m=>m.id<id&&['ask','Réponse'].includes(m.kind)&&[m.sender,m.recipient].includes(-1)).slice(-8).map(m=>[m.sender,m.body])
  const run=async(agent,question,extra={})=>{
   const a=agent===i?current:people[agent]
   const info={role:a.mission,task:a.task,state:a.state,note:a.note,proof:a.proof,tools:a.rights}
   const answer=await invokeAgent(db,agent,agent===i?'desk':'peer',async()=>{
    const result=await env.DESK_CHAT({agent,question,work:JSON.stringify(info).slice(0,3500),...extra})
    if(typeof result?.text!=='string'||!result.text.trim()||result.text.length>4000)throw Error()
    if(result.tool&&(!extra.available?.includes(result.tool)||result.peer!=null))throw Error()
    if(result.peer!=null&&!extra.peers?.some(([n])=>n===result.peer))throw Error()
    return result
   })
   return answer
  }
  try{
   let first=await run(i,body,{history,available,hosts:canBrowse?web.view(i).hosts:[],peers:people.filter(a=>a.i!==i).map(a=>[a.i,a.mission])})
   if(first.tool){
    if(!available.includes(first.tool))throw Error()
    let result
    if(first.tool==='documents')result=await docs()
    else if(first.tool==='observatoire')result=await starDesk(db)
    else if(first.tool==='entreprises')result=(await cityDirectory(db,String(first.search||'').slice(0,100))).slice(0,8)
    else if(first.tool==='atlas_pharmacies')result=atlasPharmacies({region:first.region,commune:first.commune})
    else if(first.tool==='browser'){
     const frame=await web.act(i,{op:'open',url:first.url})
     result={url:frame.url,title:frame.title,excerpt:frame.excerpt}
    }else{
     const m=modules.find(m=>m.id===first.tool)
     const run=await sql(db,'SELECT cycle,proof,payload FROM staff_module_runs WHERE mission=? AND module_id=? AND version_hash=? ORDER BY cycle DESC LIMIT 1',jobId,m.id,m.hash).first()
     result=run?{cycle:run.cycle,proof:JSON.parse(run.proof),sample:JSON.parse(run.payload).slice(0,5)}:null
    }
    const observation=JSON.stringify(result).slice(0,3500)
    await save(i,-1,first.tool+' · '+observation,'Lecture outil',id)
    first=await run(i,body,{history,observation})
   }
   const peer=first.peer
   if(!first.tool&&Number.isInteger(peer)&&peer!==i&&people[peer]){
    const sent=await save(i,peer,first.text,'Consultation',id)
    const other=await run(peer,first.text.slice(0,2000))
    const response=await save(peer,i,other.text,'Avis',sent)
    const final=await run(i,body,{history,opinion:other.text.slice(0,2000)})
    await save(i,-1,final.text,'Réponse',response)
   }else await save(i,-1,first.text,'Réponse',id)
  }catch(e){
   if(e.expired)return error(502,'Réponse hors délai ignorée')
   if(e.publicMessage==='Agent occupé ou capacité atteinte'){
    await save(i,-1,e.publicMessage,'Capacité',id)
    return error(429,e.publicMessage)
   }
   await save(i,-1,'Modèle indisponible ou réponse invalide.','Erreur technique',id)
   return error(502,'Question enregistrée, réponse incomplète')
  }
 }
 completed=true
 return staffJson({id})
 }finally{
  if(turn)await turn.end(completed?'ok':'failed')
 }
}
