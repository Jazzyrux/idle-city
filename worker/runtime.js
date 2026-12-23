// Execution only. The caller owns the queue, tool closures and storage.
export async function executeGraph({jobs,needs,roster,previous,snapshot,allowFailed=[]}){
 const s=snapshot, old=previous, officeStaff=roster
 if(jobs.size!==roster.length)throw Error('Registre incomplet')
 for(const id of jobs.keys()){
  if(!roster[id]||!needs[id]?.every(dep=>jobs.has(dep)))throw Error('Dépendance inconnue')
 }
 const execute=async(i,fn)=>{
  const a={...officeStaff[i],i,runId:s.mission+'/'+s.cycle+'/'+i,at:Date.now(),state:'ok'}
  const failed=needs[i].filter(d=>s.agents.find(x=>x.i===d)?.state!=='ok')
  a.after=needs[i]
  if(failed.length&&!allowFailed.includes(i)){
   a.state='blocked';a.note='Attente · '+failed.map(d=>officeStaff[d].name).join(', ')
  }else try{a.note=await fn()}catch(e){a.state='error';a.note=String(e.message).slice(0,120)}
  if(s.decisions?.[a.name])a.decision=s.decisions[a.name]
  a.end=Date.now()
  a.passes=(old.agents?.find(x=>x.i===i)?.passes||0)+Number(a.state==='ok')
  s.agents.push(a)
 }
 const done=new Set()
 const retry=new Set(old.queue?.retry||[])
 while(jobs.size){
  const ready=[...jobs].filter(([i])=>needs[i].every(d=>done.has(d))).sort(([a],[b])=>Number(retry.has(b))-Number(retry.has(a)))
  if(!ready.length)throw Error('Dépendance circulaire')
  s.events.push(ready.map(([i])=>i))
  await Promise.all(ready.map(([i,fn])=>execute(i,fn)))
  for(const [i] of ready){done.add(i);jobs.delete(i)}
 }
 if(done.size!==officeStaff.length)throw Error('Registre incomplet')
}

// A decision can select only one argument for the office's own tool.
export async function decide(config,agent,goal,choices,metrics,previous){
 const fallback={mode:'règles',choice:choices[0]}
 if(!config?.url)return fallback
 try{
  const url=new URL(config.url)
  if(url.protocol!=='https:' && !(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw Error()
  if(!config.model)throw Error()
  const headers={'Content-Type':'application/json'}
  if(config.key)headers.Authorization='Bearer '+config.key
  const response=await fetch(url,{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(6000),
   body:JSON.stringify({model:config.model,messages:[
    {role:'system',content:agent+' — '+goal+' Réponds uniquement en JSON {"choice":valeur}, en respectant le type et la liste des choix.'},
    {role:'user',content:JSON.stringify({choices,metrics,previous:previous?.choice})}
   ]})})
  if(!response.ok)throw Error()
  const {choice}=JSON.parse((await response.json()).choices[0].message.content)
  if(!choices.includes(choice))throw Error()
  return {mode:'modèle',choice}
 }catch{return {...fallback,mode:'repli local'}}
}
