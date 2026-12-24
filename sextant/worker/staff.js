const officeStaff=JSON.parse(files['/data/releve.json']).roster.offices.flatMap(o=>o.team.map(a=>({mission:a.mission,name:a.name,office:o.id}))).concat(['NOVA','ULTRON','JARVIS','FORGE'].map((name,i)=>({name,office:['mairie','acquisition','source','nuit'][i]})))
const jobId='atlas-it-1'
const sql=(db,q,...p)=>db.prepare(q).bind(...p)
async function runOffices(db,continuation,config){
 const order=await sql(db,'SELECT m.objective,m.priority,i.office FROM mayor_orders m JOIN office_inbox i ON i.order_id=m.id WHERE m.id=?',jobId).first()
 if(!order)return {status:'aucun mandat'}
 const key=crypto.randomUUID(),now=Date.now()
 const lock=await sql(db,'INSERT INTO staff_state(mission,until_ms,owner) VALUES (?,?,?) ON CONFLICT(mission) DO UPDATE SET until_ms=excluded.until_ms,owner=excluded.owner WHERE staff_state.until_ms<? RETURNING snapshot',jobId,now+120000,key,now).first()
 if(!lock)return {status:'occupé ou en veille'}
 const old=JSON.parse(lock.snapshot||'{}'),cycle=(old.cycle||0)+1
 const team=officeStaff.map((a,i)=>({...a,i}))
 const s={mission:jobId,cycle,at:new Date(now).toISOString(),runtime:2,
  agents:team.map(a=>({...a,state:'idle',note:'En attente',at:now})),cursor:old.queue?.cursor??old.cursor??0,tools:[],history:[],proofs:[],next:23}
 if(old.runtime===2)Object.assign(s,old,{cycle,at:s.at})
 const regions=JSON.parse(files['/data/it-release.json']).rows.map(r=>r.it_regione)
 const rows=JSON.parse(files['/data/it-health.json'])
 const turn=async()=>{
 const i=s.next,a=s.agents[i]
 const record=(state,note,action)=>{
  Object.assign(a,{state,note,at:now,runId:jobId+'/'+cycle+'/'+i,action})
  s.history=[...s.history,{i,cycle,action,note,state}].slice(-24)
 }
 const deliver=async()=>{
  const proof=await publish(config?.writer,s.pending)
  s.proofs.push(proof)
  record('ok','Sextant · '+proof.path,'verified')
  Object.assign(s.agents[s.pending.author],{state:'ok',note:'Sextant · '+proof.path})
  s.pending=s.review=s.result=null
  s.next=23
 }
 try{
  if(s.pending)await deliver()
  else{
   let reference=null
   if(s.review&&s.result){
    const {region,activity,measure:op}=s.result.output
    const towns=rows.filter(([k,r,c])=>r===region&&[0,1].includes(k)&&(activity==='all'||activity===k)&&/^\d{6}$/.test(c)).map(r=>r[2])
    const groups=Object.values(Object.groupBy(towns,t=>t))
    reference={region,activity,measure:op,rows:towns.length,value:op==='towns'?groups.length:op==='rows'?towns.length:Math.max(...groups.map(g=>g.length))}
    if(JSON.stringify(reference)!==JSON.stringify(s.result.output))throw Error('recipe')
   }
   const m=await think(config,{order,reference,actor:team[i],team:team.map(t=>t.name),regions,tools:s.tools,
    catalog:s.catalog,history:s.history,memory:a.memory,result:s.result,review:s.review,published:s.proofs.map(p=>p.id)})
   if(config?.publicDecision&&m.action==='create'&&s.proofs.some(p=>p.id===['it',m.region,m.activity,m.measure,'20261216'].join('-')))throw Error('duplicate')
   a.engine=m.engine
   const target=Number.isInteger(m.to)&&team[m.to]&&m.to!==i
   let note=m.note
   switch(m.action){
    case 'catalog':{
     if(!Number.isInteger(m.limit)||m.limit<1||m.limit>40)throw Error('action')
     const params=new URLSearchParams({start:s.cursor,rows:m.limit,sort:'id asc'})
     const response=await fetch('https://www.dati.gov.it/opendata/api/3/action/package_search?'+params,{redirect:'error',signal:AbortSignal.timeout(14000)})
     if(!response.ok)throw Error('catalog')
     const page=await response.json()
     const docs=page.result?.results
     if(!page.success||!Array.isArray(docs)||docs.length>m.limit||!Number.isInteger(page.result.count)||docs.some(d=>!d.id))throw Error('catalog')
     const batch=docs.map(d=>[String(d.id).slice(0,150),String(d.organization?.name||'').slice(0,150),String(d.title||d.name||'').slice(0,300),String(d.license_id||'').slice(0,170),'[]',s.at])
     await db.batch(batch.map(row=>sql(db,'INSERT OR IGNORE INTO staff_documents VALUES (?,?,?,?,?,?)',...row)))
     s.catalog=batch.slice(0,5).map(([id,publisher,title,licence])=>({id,publisher,title,licence}))
     s.cursor=s.cursor+docs.length>=page.result.count?0:s.cursor+docs.length
     note+=' · '+docs.length+' notices consultées'
     break
    }
    case 'create':
    case 'run':{
     let tool=s.tools.find(t=>t.name===m.name)
     const create=m.action==='create'
     if(create){
      if(tool||s.tools.length>=64||typeof m.name!=='string'||!/^[-\p{L}\d_ ]{1,48}$/u.test(m.name))throw Error('recipe')
      tool={name:m.name,activity:m.activity,measure:m.measure,creator:i}
     }
     if(!tool)throw Error('recipe')
     const output=measure(rows,regions,tool,m.region)
     if(create)s.tools.push(tool)
     s.result={author:i,tool,output}
     s.review=null
     note+=' · '+JSON.stringify(output)
     break
    }
    case 'delegate':
     if(!target)throw Error('action')
     s.next=m.to;s.review=null
     break
    case 'submit':
     if(!target||s.result?.author!==i)throw Error('action')
     s.review={to:m.to,summary:m.note};s.next=m.to
     break
    case 'approve':{
     if(s.review?.to!==i||s.result.author===i)throw Error('action')
     const {author,tool,output}=s.result
     const check=measure(rows,regions,tool,output.region)
     if(JSON.stringify(check)!==JSON.stringify(output))throw Error('recipe')
     const id=['it',output.region,output.activity,output.measure,'20261216'].join('-')
     if(s.proofs.some(p=>p.id===id))throw Error('duplicate')
     s.pending={id,mission:jobId,cycle,author,reviewer:i,engines:[s.agents[author].engine,m.engine],tool,output,summary:s.review.summary,review:m.note,
      source:'Jazzyrux/idle-city@08f3f559322bccfd3f3ec6f6ccffce273dbe9a4e/public/data/it-health.json',licence:'IODL 2.0'}
     break
    }
    case 'wait':break
    default:throw Error('action')
   }
   a.memory=[...(a.memory||[]),{action:m.action,note}].slice(-4)
   record(m.action==='wait'?'blocked':'working',note,m.action)
   if(s.pending)await deliver()
  }
 }catch(e){
  record('blocked',e.message==='catalog'?'Catalogue indisponible':s.pending?'Écriture Sextant non vérifiée':(['action','recipe','empty','duplicate'].includes(e.message)?'Action refusée · '+e.message:'Modèle indisponible ou réponse invalide'),'blocked')
 }
 }
 for(let step=0;step<Math.min(6,config?.turns||1);step++){
  await turn()
  if(['blocked','verified','catalog','wait'].includes(s.history.at(-1)?.action)||Date.now()-now>45000)break
 }
 s.completed=s.proofs.length
 const json=JSON.stringify(s)
 await db.batch([sql(db,'INSERT INTO staff_journal SELECT mission,?,? FROM staff_state WHERE mission=? AND owner=?',cycle,json,jobId,key),sql(db,'UPDATE staff_state SET snapshot=?,until_ms=?,owner=NULL WHERE mission=? AND owner=?',json,Date.now()+120000,jobId,key),sql(db,'DELETE FROM staff_journal WHERE mission=? AND cycle<?',jobId,cycle-60)])
 return s
}
