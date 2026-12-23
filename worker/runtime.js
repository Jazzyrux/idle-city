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
