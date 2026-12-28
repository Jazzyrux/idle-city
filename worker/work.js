// Separate, explicitly submitted, local read-only analyses. No call to the mayor or staff pulse.
const workPhases=['Cadrage','Analyse','Contre-calcul','Livraison']
const workKinds=['health','companies']
const workRoles=(kind)=>['delegate',kind==='health'?'health':'notices','test','review']
const workError=(message,status=400)=>Response.json({message},{status})
function workFail(reason){throw Object.assign(Error(reason),{reason})}
async function workHash(text){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
async function workInput(db,w){
 if(w.kind==='health'){
  const raw=files['/data/it-health.json'],rows=JSON.parse(raw)
  const regions=JSON.parse(files['/data/it-release.json']).rows
  const valid=rows.filter(([t,r,c])=>[0,1].includes(t)&&/^\d{6}$/.test(c)&&regions.some(x=>x.it_regione===r))
  return {source:'/data/it-health.json',digest:await workHash(raw),excluded:rows.length-valid.length,
   vocabulary:['Pharmacies','Parapharmacies','Communes'],rows:valid.filter(x=>!w.query||x[1]===w.query)}
 }
 const companies=await cityDirectory(db,w.query)
 // Preserve the proof format of company runs already framed before this update.
 const oldProof=w.step>0&&JSON.parse(w.history)[0]?.proof?.references?.[0]?.[3]?.[0]?.length===3
 const refs=companies.map(x=>[x.key,x.name,x.country||'—',x.evidence.map(v=>oldProof?[v.id,v.source,v.at]:[v.id,v.source,v.at,v.digest])])
 if(!refs.length)workFail('Aucune entreprise dans le répertoire local pour cette recherche.')
 return {source:'Répertoire local · 80 requêtes récentes',digest:await workHash(JSON.stringify(refs)),excluded:null,
  vocabulary:['Entités','Relevés associés','Registres'],rows:refs.map(([k,,country,e])=>[e.length,country,k.split(' ')[0]]),
  references:refs.slice(0,12)}
}
function workCompute(kind,rows){
 const by=new Map()
 for(const [v,area,key] of rows){
  if(!by.has(area))by.set(area,{a:0,b:0,keys:new Set()})
  const r=by.get(area)
  r.a+=kind==='health'?Number(v===0):1
  r.b+=kind==='health'?Number(v===1):v
  r.keys.add(key)
 }
 return [...by].map(([area,r])=>[area,r.a,r.b,r.keys.size]).sort((a,b)=>a[0]<b[0]?-1:1)
}
async function workCheck(db,kind,rows){
 const a=kind==='health'?'SUM(v=0)':'COUNT(*)',b=kind==='health'?'SUM(v=1)':'SUM(v)'
 const result=await sql(db,`WITH base AS (SELECT json_extract(value,'$[0]') v,json_extract(value,'$[1]') zone,json_extract(value,'$[2]') ref FROM json_each(?))
 SELECT zone,${a} a,${b} b,COUNT(DISTINCT ref) c FROM base GROUP BY zone ORDER BY zone`,JSON.stringify(rows)).all()
 return result.results.map(x=>[x.zone,x.a,x.b,x.c])
}
async function workStage(env,w){
 const db=env.DB,history=JSON.parse(w.history),step=w.step
 const snapshot=JSON.parse((await sql(db,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'{}')
 const registered=snapshot.agents?.length?snapshot.agents:roster(snapshot,0)
 const right=workRoles(w.kind)[step]
 const candidate=registered.filter(a=>a.rights?.includes(right)&&!history.some(h=>h.agent===a.i))
 if(!candidate.length)workFail('Aucun agent distinct habilité pour '+right)
 const busy=(await sql(db,"SELECT DISTINCT agent FROM agent_runs WHERE mission=? AND state='running' AND expires>?",jobId,Date.now()).all()).results
 const agent=candidate.find(a=>!busy.some(b=>b.agent===a.i))||candidate[0]
 return invokeAgent(db,agent.i,'work',async()=>{
  const entry={agent:agent.i,name:agent.name,role:right,phase:workPhases[step],at:Date.now()}
  const {rows,...proof}=await workInput(db,w)
  if(!rows.length)workFail('Échantillon vide')
  if(step&&proof.digest!==history[0].proof.digest)workFail('Les données ont changé. Relancer depuis le cadrage.')
  if(step===0){
   let axis=0
   if(w.ai){
    if(!env.GATEWAY)workFail('Modèle local absent')
    const messages=[{role:'user',content:JSON.stringify({
     instruction:'Choisis la mesure à privilégier pour le classement selon la demande. Renvoie uniquement un objet JSON avec axis entier entre 0 et 2.',
     mesures:proof.vocabulary.map((name,axis)=>({axis,name})),demande:w.goal
    })}]
    const resp=await env.GATEWAY(agent.i,messages,{session:'work-'+agent.i})
    if(!resp.ok)throw Error('model')
    const choice=JSON.parse((await resp.json()).choices[0].message.content)
    if(!Number.isInteger(choice.axis)||choice.axis<0||choice.axis>2)throw Error('axis')
    axis=choice.axis
   }
   return {...entry,proof,size:rows.length,axis,metric:proof.vocabulary[axis]}
  }
  if(step===1){
   const table=workCompute(w.kind,rows)
   return {...entry,table,checksum:await workHash(JSON.stringify(table))}
  }
  const check=await workCheck(db,w.kind,rows)
  if(JSON.stringify(check)!==JSON.stringify(history[1].table)||await workHash(JSON.stringify(check))!==history[1].checksum)workFail('Écart entre le calcul par agent et le contrôle SQL.')
  if(step===2)return {...entry,verified:true,groups:check.length,checksum:history[1].checksum}
  if(!history[2].verified||history[2].checksum!==history[1].checksum)workFail('Validation absente')
  const column=history[0].axis+1
  const top=[...check].sort((a,b)=>b[column]-a[column])[0]
  const region=w.kind==='health'?JSON.parse(files['/data/it-release.json']).rows.find(x=>x.it_regione===top[0])?.name:null
  const summary=(region?region+' ('+top[0]+')':top[0])+' · '+proof.vocabulary.map((v,i)=>v+' '+top[i+1]).join(' · ')
  let note=null
  if(w.ai){
   if(!env.GATEWAY||!env.DESK_CHAT)workFail('Modèle local absent')
   const answer=await env.DESK_CHAT({agent:agent.i,question:'Écris une phrase française qui donne le nom de la zone en tête, la mesure et sa valeur chiffrée exacte. Ne donne aucun autre chiffre.',work:{zone:region||top[0],mesure:history[0].metric,valeur:top[column]}})
   if(!answer?.text?.trim()||answer.tool||answer.peer!=null)workFail('Synthèse locale invalide')
   const nums=answer.text.match(/[0-9]+/g)||[]
   if(nums.length===1&&nums[0]===String(top[column])&&answer.text.toLowerCase().includes(String(region||top[0]).toLowerCase())&&answer.text.toLowerCase().includes(history[0].metric.toLowerCase()))note=answer.text.slice(0,750)
  }
  return {...entry,summary,note,proofDigest:proof.digest}
 })
}
async function workTick(env,only=null){
 const db=env.DB,now=Date.now(),token=crypto.randomUUID()
 const w=await sql(db,`UPDATE city_work SET status='running',token=?,expires=?,updated=?,tries=tries+1
 WHERE id=(SELECT id FROM city_work WHERE (? IS NULL OR id=?) AND ((status='queued' AND due<=?) OR (status='running' AND expires<=?))
 ORDER BY due,created,id LIMIT 1) RETURNING *`,token,now+45000,now,only,only,now,now).first()
 if(!w)return false
 try{
  if(w.tries>3)workFail('Trop de reprises après interruption')
  const receipt=await workStage(env,w),at=Date.now()
  const state=w.step===3?'done':'queued'
  const h=JSON.stringify([...JSON.parse(w.history),receipt])
  await sql(db,`UPDATE city_work SET history=?,status=?,step=step+1,tries=0,issue=NULL,updated=?,due=?,token=NULL,expires=0
   WHERE id=? AND token=? AND status='running' AND expires>?`,h,state,at,at,w.id,token,at).run()
 }catch(e){
  const issue=e.reason||e.publicMessage||'Étape interrompue ou modèle indisponible'
  const status=only||e.reason||w.tries>=3?'blocked':'queued'
  await sql(db,"UPDATE city_work SET status=?,issue=?,updated=?,due=?,token=NULL,expires=0 WHERE id=? AND token=? AND status='running'",status,issue,Date.now(),Date.now()+2000*w.tries,w.id,token).run()
 }
 return true
}
async function workApi(req,env,url){
 const db=env.DB
 if(req.method==='GET'){
  const id=url.searchParams.get('id')
  const decode=({token,expires,history,...row})=>({...row,history:JSON.parse(history)})
  if(id){
   const w=await sql(db,'SELECT * FROM city_work WHERE id=?',id).first()
   if(!w)return workError('Analyse introuvable',404)
   return Response.json(decode(w),{headers:{'cache-control':'no-store','content-disposition':'attachment; filename="analyse-'+w.id+'.json"'}})
  }
  const result=await db.prepare('SELECT * FROM city_work ORDER BY created DESC LIMIT 50').all()
  return staffJson({items:result.results.map(decode),phases:workPhases,ai:!!env.GATEWAY,runner:!!env.WORK_RUNNER})
 }
 if(req.method!=='POST'||req.headers.get('x-city')!=='1'||(req.headers.has('origin')&&req.headers.get('origin')!==url.origin))return workError('Origine refusée',403)
 if(!env.WORK_RUNNER)return workError('Exécuteur local indisponible',503)
 const d=await req.json().catch(()=>null)
 if(typeof d?.id!=='string'||!/^[-a-zA-Z0-9_]{12,72}$/.test(d.id))return workError('Identifiant invalide')
 const now=Date.now()
 if(d.action==='submit'){
  const q=typeof d.query==='string'?d.query.trim():null
  if(!workKinds.includes(d.kind)||q===null||q.length>90||d.kind==='health'&&q&&!/^(0[1-9]|1\d|20)$/.test(q))return workError('Périmètre invalide')
  if(d.ai&&!env.GATEWAY)return workError('Modèle local indisponible',503)
  const goal=d.ai?String(d.goal||'Privilégier la première mesure.').trim():''
  if(goal.length>240)return workError('Objectif trop long')
  const created=await sql(db,"INSERT OR IGNORE INTO city_work(id,kind,query,ai,created,updated,status,due,goal) VALUES(?,?,?,?,?,?,'queued',?,?)",d.id,d.kind,q,+!!d.ai,now,now,now,goal).run()
  if(!created.meta.changes){
   const old=await sql(db,'SELECT * FROM city_work WHERE id=?',d.id).first()
   if(old.goal!==goal||old.kind!==d.kind||old.query!==q||old.ai!==+!!d.ai)return workError('Identifiant déjà utilisé',409)
   return staffJson({id:d.id,duplicate:true})
  }
  return staffJson({id:d.id})
 }
 const transitions={cancel:"status='cancelled',token=NULL,expires=0",resume:"status='queued',tries=0,issue=NULL",restart:"status='queued',step=0,history='[]',tries=0,issue=NULL"}
 if(!Object.hasOwn(transitions,d.action))return workError('Action inconnue')
 const guard=d.action==='cancel'?"status IN ('running','queued','blocked')":"status='blocked'"
 const r=await sql(db,'UPDATE city_work SET '+transitions[d.action]+',updated=?,due=? WHERE id=? AND '+guard,now,now,d.id).run()
 return r.meta.changes?staffJson({ok:true}):workError('Transition impossible',409)
}
