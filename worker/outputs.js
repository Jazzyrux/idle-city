async function productionFeed(db,url){
 const params=url.searchParams,query=params.get('q')||'',page=Number(params.get('page')||0)
 if(!Number.isSafeInteger(page)||page<0||page>100000||query.length>120)return new Response(null,{status:400})
 if(params.has('trend')){
  const history=await sql(db,`SELECT cycle,json_extract(receipt,'$.at') at,json_extract(receipt,'$.delta') delta,json_extract(receipt,'$.errors') errors FROM staff_journal WHERE mission=? ORDER BY cycle DESC LIMIT 12`,jobId).all()
  return staffJson(history.results)
 }
 const jsonFile=(name,body)=>Response.json(body,{headers:{'content-disposition':'attachment; filename="'+name+'.json"','cache-control':'no-store'}})
 if(params.has('run')){
  const run=await sql(db,'SELECT cycle,module_id,version_hash,proof,payload FROM staff_module_runs WHERE mission=? AND cycle=? AND module_id=?',jobId,Number(params.get('run')),params.get('module')).first()
  if(!run)return new Response(null,{status:404})
  const {payload,proof,...meta}=run
  return jsonFile('module-'+run.cycle,{...meta,proof:JSON.parse(proof),rows:JSON.parse(payload)})
 }
 if(params.has('cycle')){
  const item=await sql(db,'SELECT cycle,receipt FROM staff_journal WHERE mission=? AND cycle=?',jobId,Number(params.get('cycle'))).first()
  if(!item)return new Response(null,{status:404})
  const {cycle,at,audit,lastActor,agents}=JSON.parse(item.receipt)
  return jsonFile('cycle-'+cycle,{cycle,at,audit,agent:agents?.[lastActor]?.name,proof:agents?.[lastActor]?.proof})
 }
 if(params.has('docs')){
  const where=" WHERE instr(lower(id||' '||coalesce(title,'')||' '||coalesce(publisher,'')),lower(?))>0"
  const count=(await sql(db,'SELECT count(*) n FROM staff_documents'+where,query).first()).n
  const items=(await sql(db,'SELECT * FROM staff_documents'+where+' ORDER BY rowid DESC LIMIT 50 OFFSET ?',query,page*50).all()).results.map(({urls,...d})=>({...d,links:JSON.parse(urls||'[]')}))
  return staffJson({count,page,items})
 }
 const state=JSON.parse((await sql(db,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'{}')
 const history=(await sql(db,`SELECT cycle,json_extract(receipt,'$.at') at,json_extract(receipt,'$.audit') audit FROM staff_journal WHERE mission=? ORDER BY cycle DESC LIMIT 60`,jobId).all()).results.map(r=>({...r,audit:JSON.parse(r.audit||'[]')}))
 const runs=(await sql(db,'SELECT cycle,module_id,version_hash,json_array_length(payload) n,proof FROM staff_module_runs WHERE mission=? ORDER BY cycle DESC LIMIT 60',jobId).all()).results.map(r=>({...r,proof:JSON.parse(r.proof)}))
 const {cycle=0,at,total,totalHealth,health,errors}=state
 const coverage=pharmacyCoverage(JSON.parse(files['/data/it-health.json']))
 const outputs=(state.eco?.outputs||[]).map(x=>{
  const region=coverage.regions[x.region]
  if(x.id!=='tool-389'||!region||x.measure==='zero')return x
  return {...x,...region,previousValue:x.value,correction:'Recalcul sur les communes présentes dans le registre. La preuve historique reste inchangée.'}
 })
 return staffJson({cycle,at,total,totalHealth,health,errors,history,runs,outputs,coverage,modules:(state.extensions?.active||[]).map(m=>({id:m.id,name:m.program.name,hash:m.hash,author:state.agents?.[m.by]?.name}))})
}
