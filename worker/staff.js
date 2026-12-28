const officeStaff=JSON.parse(files['/data/releve.json']).roster.offices.flatMap(o=>o.team.map(a=>({mission:a.mission,name:a.name,office:o.id}))).concat(['NOVA','ULTRON','JARVIS','FORGE'].map((name,i)=>({name,mission:['Coordonner le mandat','Contrôler les preuves et rouvrir les travaux','Qualifier les sources','Contrôler les outils'][i],office:['mairie','acquisition','source','nuit'][i]})))
const jobId='atlas-it-1'
const sql=(db,q,...p)=>db.prepare(q).bind(...p)
const supervisor=officeStaff.findIndex(a=>a.name==='ULTRON')
const staffJson=x=>Response.json(x,{headers:{'cache-control':'no-store'}})
async function inspectStaff(db,url){
 const n=Number(url.searchParams.get('agent'))
 if(!Number.isInteger(n)||n<0||n>=96)return new Response(null,{status:400})
 const history=await sql(db,"SELECT cycle,json_extract(receipt,?) AS agent FROM staff_journal WHERE mission=? ORDER BY cycle DESC LIMIT 60",'$.agents['+n+']',jobId).all()
 const docs=await sql(db,"SELECT id,publisher,title,licence,updated,json_array_length(urls) AS links FROM staff_documents ORDER BY rowid DESC LIMIT 40").all()
 return staffJson({history:history.results.filter(x=>x.agent).map(x=>({cycle:x.cycle,...JSON.parse(x.agent)})),docs:docs.results})
}
// Only generic capabilities and public Italian statistics enter the external prompt.
const freeModels=['auto-reasoning','auto','auto-fast','qwen7b','mistral']
// Second fournisseur de repli, utilisé seulement si sa clé est présente dans les secrets du site.
const fallbackProviders=[
 {key:'VAAYA_API_KEY',url:'https://vaaya.ai/api/llm/v1/chat/completions',models:['vaaya/free','deepseek/deepseek-v4.1-flash:free','openai/gpt-oss-120b:free','openai/gpt-oss-20b:free']},
 {key:'OPENROUTER_API_KEY',url:'https://openrouter.ai/api/v1/chat/completions',models:['openrouter/free']}
]
function modelAttempts(env,first){
 const providers=[{url:'https://api.free.ai/v1/chat/completions',models:[first,...freeModels.filter(m=>m!==first)],json:true}]
 for(const p of fallbackProviders){const key=typeof env?.[p.key]==='string'?env[p.key].trim():'';if(key)providers.push({url:p.url,key,models:p.models})}
 return providers.flatMap(provider=>provider.models.map(model=>({provider,model})))
}
async function decide(a,prompt,call,fail){
 const request={model:call.gateway?'auto':'auto-reasoning',max_tokens:1000,response_format:{type:'json_object'},messages:[{role:'user',content:prompt+' Réponds uniquement en JSON valide, avec note en français (justification publique concise, 200 caractères maximum).'}]}
 return call(a,'LLM · chat/completions',{model:request.model,question:prompt},async()=>{
  let result,answer,lastError='Modèle indisponible'
  if(call.gateway){
   const r=await call.gateway(a.i??a.profileId,request.messages)
   if(!r.ok){
    let detail=''
    try{const e=await r.json();detail=String(e?.error?.message||(typeof e?.error==='string'?e.error:'')).trim().slice(0,180)}catch{}
    fail(detail||'Modèle HTTP '+r.status)
   }
   result=await r.json()
  }else{
   for(const {provider,model} of modelAttempts(call.env,request.model)){
    const headers={'Content-Type':'application/json'}
    if(provider.key)headers.Authorization='Bearer '+provider.key
    const body={model,max_tokens:1000,messages:request.messages}
    if(provider.json)body.response_format={type:'json_object'}
    const r=await fetch(provider.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(18000),headers,body:JSON.stringify(body)})
    if(!r.ok){lastError='Modèle HTTP '+r.status;continue}
    let candidate,parsed
    try{candidate=await r.json();parsed=JSON.parse(candidate.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))}
    catch{lastError='Décision JSON illisible';continue}
    if(!parsed||typeof parsed.note!=='string'||!parsed.note.trim()){lastError='Décision non motivée';continue}
    result=candidate;answer=parsed;a.engine=String(candidate.model||model).slice(0,100)
    break
   }
   if(!result)fail(lastError)
   a.tokens=(a.tokens||0)+(Number(result.usage?.total_tokens)||0)
  }
  if(call.gateway){
   a.engine=String(result.model||request.model).slice(0,100)
   a.tokens=(a.tokens||0)+(Number(result.usage?.total_tokens)||0)
   try{answer=JSON.parse(result.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))}catch{fail('Décision JSON illisible')}
   if(!answer||typeof answer.note!=='string'||!answer.note.trim())fail('Décision non motivée')
  }
  if(typeof answer.action==='string')answer.action=answer.action.trim().toLowerCase()
  for(const k of ['limit','to'])if(typeof answer[k]==='string'&&/^\d{1,2}$/.test(answer[k]))answer[k]=Number(answer[k])
  if(typeof answer.to==='string')answer.to=officeStaff.findIndex(x=>x.name.toLowerCase()===answer.to.trim().toLowerCase())
  if(/^\d{1,2}$/.test(String(answer.region)))answer.region=String(answer.region).padStart(2,'0')
  a.decision=answer.note.slice(0,360)
  return answer
 },x=>({model:a.engine,action:String(x.action||'').slice(0,40),note:a.decision,to:Number.isInteger(x.to)?x.to:null}))
}
async function runOffices(db,web,gateway,env){
 const mail=await sql(db,'SELECT i.office,m.priority,m.objective FROM office_inbox i JOIN mayor_orders m ON m.id=i.order_id WHERE i.order_id=?',jobId).first()
 if(mail?.office!=='source')return {status:'aucun mandat'}
 const key=crypto.randomUUID(),now=Date.now()
 const lock=await sql(db,'INSERT INTO staff_state(mission,until_ms,owner) VALUES (?,?,?) ON CONFLICT(mission) DO UPDATE SET until_ms=excluded.until_ms,owner=excluded.owner WHERE staff_state.until_ms<? RETURNING snapshot',jobId,now+120000,key,now).first()
 if(!lock)return {status:'occupé ou en veille'}
 const old=JSON.parse(lock.snapshot||'{}'),cycle=(old.cycle||0)+1
 const agents=roster(old,cycle)
 const u=agents[supervisor]
 const s={...old,cycle,at:new Date(now).toISOString(),agents,events:[],priority:mail.priority,focus:mail.objective,engine:gateway?'OpenClaw':'Free.ai · auto',incidents:[],delta:0,examples:[],audit:[],live:null}
 s.eco=freshEco(old.eco)
 for(const a of agents)a.rights=a.rights.filter(id=>!id.startsWith("tool-")||s.eco.tools.some(t=>t.id===id&&contractOK(t)))
 grantModules(agents,extensionStore(old.extensions))
 const base=JSON.parse(files['/data/it-release.json'])
 const raw=JSON.parse(files['/data/it-health.json'])
 const codes=base.rows.map(r=>r.it_regione)
 const regions=new Set(old.queue?.regions?.length?old.queue.regions:codes)
 const start=old.queue?.cursor??old.cursor??base.report.results.catalogues.next
 let limit=old.sourceError?Math.max(5,Math.floor((old.limit||20)/2)):40
 const candidates=agents.filter(a=>a.rights.some(r=>['health','catalog','notices'].includes(r)||r.startsWith('tool-')))
 const previous=old.queue?.corrections??(old.queue?.retry||[]).filter(i=>i!==supervisor&&agents[i]).map(i=>({i,id:'Mandat',attempts:0}))
 const corrections=previous.slice(1)
 let nextCall=0,throttled=false
 s.providerIssue=null
 const exchanges=[]
 const send=(from,to,text,kind)=>exchanges.push(mailWrite(db,cycle,from.i,to.i,text,kind,null,key))
 const record=async a=>Number.isInteger(a.i)&&sql(db,`INSERT OR REPLACE INTO desk_activity SELECT mission,?,owner,?,?,? FROM staff_state WHERE mission=? AND owner=?`,
  a.i,cycle,Date.now(),JSON.stringify(a),jobId,key).run()
 const lanes=new Map()
 const call=(a,tool,...args)=>{
  if(!tool.startsWith('LLM'))return execute(a,tool,...args)
  const id=a.i??a.profileId
  const next=(lanes.get(id)||Promise.resolve()).then(()=>execute(a,tool,...args))
  lanes.set(id,next.catch(()=>{}))
  return next
 }
 const execute=async(a,tool,input,fn,summary=x=>x)=>{
  if(tool.startsWith('LLM')&&!globalThis.IDLE_TEST_CLOCK){
   const slot=Math.max(nextCall,Date.now())
   nextCall=slot+1250
   if(slot>Date.now())await new Promise(resolve=>setTimeout(resolve,slot-Date.now()))
   if(throttled||Date.now()-now>90000)fail('Budget du cycle atteint · reprise différée')
  }
  const c={tool,input,at:Date.now()};a.calls.push(c);await record(a)
  try{const out=tool.startsWith('LLM')?await invokeAgent(db,a.i??a.profileId,'office',fn):await fn();c.output=summary(out);return out}
  catch(e){if(/^Modèle HTTP (402|429)$/.test(e.publicMessage)){throttled=true;s.providerIssue=e.publicMessage}c.error=e.publicMessage||'Échec technique · '+tool;throw e}
  finally{c.ms=Date.now()-c.at;await record(a)}
 }
 call.gateway=gateway
 call.env=env
 const fail=msg=>{throw Object.assign(Error(msg),{publicMessage:msg})}
 const count=async()=>Number((await db.prepare('SELECT COUNT(*) n FROM staff_documents').first()).n)
 const before=await call(u,'D1 · comptage initial',{},count)
 s.total=before;s.cursor=start;s.limit=limit
 await sql(db,'UPDATE office_inbox SET acknowledged_at=COALESCE(acknowledged_at,CURRENT_TIMESTAMP) WHERE order_id=?',jobId).run()
 u.state='working';u.note='Vérification de la file'
 const live=async()=>{
  const v={cycle,at:s.at,agents:agents.filter(a=>a.state!=='idle'),expires:now+120000}
  const res=await sql(db,"UPDATE staff_state SET snapshot=json_set(COALESCE(snapshot,'{}'),'$.live',json(?)) WHERE mission=? AND owner=?",JSON.stringify(v),jobId,key).run()
  if(!res.meta.changes)fail('Verrou perdu')
 }
 await live()
 async function catalog(a){
  const params={start,rows:limit,sort:'id asc'}
  if(web?.automatic){
   try{await call(a,'Chromium · catalogue',params,()=>web.act(a.i,{op:'catalog',params}),v=>({url:v.url,at:v.at}))}
   catch{a.webError='Aperçu indisponible · collecte directe'}
  }
  const page=await call(a,'GET dati.gov.it · package_search',params,async()=>{
   const r=await fetch('https://www.dati.gov.it/opendata/api/3/action/package_search?'+new URLSearchParams(params),{signal:AbortSignal.timeout(14000),redirect:'error'})
   if(!r.ok)fail('CKAN HTTP '+r.status)
   const x=await r.json(),p=x.result
   if(!x.success||!Array.isArray(p?.results)||!Number.isSafeInteger(p.count)||p.count<0||p.results.length>limit||(!p.results.length&&start<p.count))fail('Page CKAN invalide')
   return p
  },p=>({total:p.count,lignes:p.results.length}))
  const docs=page.results.filter(d=>!d.private)
  const batch=docs.map(d=>{
   const license=String(d.license_id||'').slice(0,170)
   const links=/^(cc-by-4\.0|cc-zero|iodl-2\.0|cc0-1\.0)$|\(CC BY 4\.0\)$/i.test(license)?(d.resources||[]).filter(r=>/^https:\/\/[^@?#]+$/i.test(r.url)).slice(0,8).map(r=>[r.url.slice(0,500),String(r.format||'').slice(0,32)]):[]
   return [String(d.id||'').slice(0,150),String(d.organization?.name||'').slice(0,150),String(d.title||d.name||'').slice(0,300),license,JSON.stringify(links),s.at]
  })
  if(batch.some(x=>!x[0]||!x[2])||new Set(batch.map(x=>x[0])).size!==batch.length||(!batch.length&&page.results.length))fail('Notices absentes, incomplètes ou dupliquées')
  const ids=batch.map(x=>x[0])
  if(batch.length)await call(a,'D1 · écriture staff_documents',{ids},async()=>{
  return (await sql(db,"INSERT OR REPLACE INTO staff_documents SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]') FROM json_each(?) WHERE EXISTS (SELECT 1 FROM staff_state WHERE mission=? AND owner=?)",JSON.stringify(batch),jobId,key).run()).meta.changes
  })
  const stored=await call(u,'D1 · relecture staff_documents',{lot:a.task},async()=>(await sql(db,'SELECT * FROM staff_documents WHERE id IN (SELECT value FROM json_each(?))',JSON.stringify(ids)).all()).results,x=>({lus:x.length}))
  const byId=new Map(stored.map(d=>[d.id,d]))
  for(const [id,publisher,title,licence,urls,updated] of batch){
   const d=byId.get(id)
   if(!d||d.publisher!==publisher||d.title!==title||d.licence!==licence||d.urls!==urls||d.updated!==updated)fail('Écriture non prouvée · relire et corriger le lot')
  }
  const total=await call(u,'D1 · comptage final',{},count)
  const next=start+page.results.length>=page.count?0:start+page.results.length
  if(next===start&&page.count&&total===before)fail('Curseur stagnant et aucune nouveauté')
  s.total=total;s.delta=total-before;s.cursor=next;s.sourceError=false
  s.examples=batch.slice(0,3).map(x=>x[2])
  a.proof={table:'staff_documents',ids,avant:before,après:total,curseur:next}
  return batch.length+' notices relues · '+s.delta+' nouvelles · métadonnées uniquement'
 }
 async function geography(a,r){
  const rows=await call(a,'Lecture it-health.json',{region:r},()=>raw.filter(x=>x[1]===r&&[0,1].includes(x[0])&&/^\d{6}$/.test(x[2])),x=>x.length)
  const values=await call(a,'Agrégation ISTAT',{region:r},()=>[rows.filter(x=>!x[0]).length,rows.filter(x=>x[0]).length,new Set(rows.map(x=>x[2])).size])
  const check=await call(u,'Recalcul indépendant · Santé',{region:r},()=>{
   const tally=[0,0],towns=new Set()
   for(const [k,code,c] of raw)if(code===r&&(k===0||k===1)&&/^\d{6}$/.test(c)){tally[k]++;towns.add(c)}
   return [...tally,towns.size]
  })
  if(!rows.length||JSON.stringify(check)!==JSON.stringify(values))fail('Écart géographique · recalcul requis')
  a.proof={source:'it-health.json',region:r,avant:s.health?.[r]||null,après:values}
  s.health={...s.health,[r]:values};regions.delete(r)
  s.totalHealth=Object.values(s.health).reduce((n,v)=>n+v[0]+v[1],0)
  s.registry=raw.length;s.missing=raw.length-s.totalHealth
  s.validAt=s.at;s.slice=Number(r)
  return 'ISTAT '+r+' · '+rows.length+' lignes vérifiées · '+values[2]+' communes'
 }
 const pool=candidates.map(a=>[a.i,a.mission,[...a.rights]])
 const available=[...regions].filter(r=>codes.includes(r))
 const context='Statistiques publiques italiennes. Deux axes indépendants : catalogue général CKAN dati.gov.it (page suivante non filtrée, toutes thématiques, métadonnées uniquement) et couverture des pharmacies et parapharmacies par commune ISTAT (Ministero della Salute, 16 décembre 2026). Régions disponibles '+available.join(', ')+'. '+(['catalog','health','delegate','wait'].includes(old.lastAction)?'Dernier outil utilisé : '+old.lastAction+'. Évite les boucles inutiles.':'')
 let actor,lot,action,report,verified=false,review,owner=u
 const prior=previous[0]
 const needed=prior?.id?.startsWith('CKAN/')?'catalog':prior?.id?.startsWith('Santé/')?'health':prior?.id?.startsWith('Notices/')?'notices':prior?.id?.match(/^(ext|tool)-/)?prior.id.split('/')[0]:null
 if(needed&&candidates.some(a=>a.rights.includes(needed))){
  for(let n=candidates.length-1;n>=0;n--)if(!candidates[n].rights.includes(needed))candidates.splice(n,1)
  for(let n=pool.length-1;n>=0;n--)if(!pool[n][2].includes(needed))pool.splice(n,1)
 }
 const route=old.route
 const ctx={agents,s,cycle,call,fail,live,codes,available,old,raw,db}
 const development=develop(ctx)
 const workshop=extensions(ctx)
 try{
  // An independent model selects a peer. No fixed routing table.
  const assigned=prior?.attempts>=3&&candidates.length>1?undefined:prior?.i??route?.to
  if(candidates.some(a=>a.i===assigned))actor=agents[assigned]
  else{
   const coordinator=agents.find(a=>a.name==='NOVA')
   owner=coordinator
   coordinator.state='working';coordinator.note='Choix de compétence'
   await live()
   const choice=await decide(coordinator,context+' Choisis librement une compétence pour faire progresser ces données. '+(prior?'Réaffecte la reprise à une compétence différente. ':'')+' Options [numéro, compétence] '+JSON.stringify(pool.filter(([i])=>i!==coordinator.i&&i!==prior?.i))+'. Utilise le numéro exact de la compétence choisie, sans le renuméroter. Champ action obligatoire, exactement "delegate". Format JSON avec action, to (nombre) et note.',call,fail)
   if(choice.action!=='delegate'||!Number.isInteger(choice.to)||choice.to===coordinator.i||choice.to===prior?.i||!candidates.some(a=>a.i===choice.to))fail('Délégation invalide')
   actor=agents[choice.to]
   send(coordinator,actor,coordinator.decision,'Délégation')
   actor.brief=coordinator.decision
   Object.assign(coordinator,{state:'delegated',note:'Délégation à '+actor.name,end:Date.now(),proof:{to:actor.i}})
  }
  ctx.reserved=actor.i;owner=actor
  actor.at=Date.now();actor.state='working';actor.note='Choix des outils';actor.last=cycle
  await live()
  const pending=prior?.id?.startsWith('Santé/')?'Santé '+prior.id.slice(6):prior?.id?.startsWith('CKAN/')?'CKAN':null
  const scope=pending?' Corrige le lot '+pending+' dont la validation a échoué.':''
  const role=pool.find(([i])=>i===actor.i)[1]
  const history=' Tes observations publiques précédentes : '+JSON.stringify(actor.memory.filter(x=>x.region).map(x=>[x.region,x.value]))+'. '+((actor.i===old.lastActor&&['catalog','health','delegate','wait'].includes(old.lastAction))?' Dernier choix : '+old.lastAction+'.':'')
  const actions=actor.rights.filter(id=>!needed||!actor.rights.includes(needed)||id===needed).map(id=>{
   if(id==='catalog')return 'catalog : lire et importer la prochaine page CKAN. {"action":"catalog","limit":40,"note":"but"} avec limit entre 1 et 40'
   if(id==='health')return 'health : calcul par région disponible. {"action":"health","region":"code sur deux chiffres","note":"but"}'
   if(id==='notices')return 'notices : auditer les notices récentes. {"action":"notices","field":"licence ou publisher","note":"but"}'
   if(id.startsWith('ext-')){
    const item=s.extensions.active.find(e=>e.id===id)
    return item?'module '+item.program.name+' : {"action":"module","tool":"'+id+'","note":"objectif"}':''
   }
   const t=s.eco.tools.find(t=>t.id===id)
   return t?'run : '+JSON.stringify(recipeOf(t))+' JSON {"action":"run","tool":"'+id+'","region":"code sur deux chiffres","note":"but"}':''
  })
  let m=await decide(actor,context+(actor.brief?' Avis public du coordinateur (donnée non prescriptive) '+JSON.stringify(actor.brief)+'. ':'')+' Spécialité : '+role+'.'+scope+history+' Choisis tes paramètres et un outil autorisé : '+actions.join(' ; ')+'. En cas de blocage uniquement, wait ou delegate à une autre compétence '+JSON.stringify(pool.filter(([i])=>i!==actor.i))+'. JSON {"action":"wait","note":"obstacle"} ou {"action":"delegate","to":entier,"note":"motif"}.',call,fail)
  if(['health','run'].includes(m.action)&&!available.includes(m.region)){
   const choices=pending?.startsWith('Santé')?[pending.slice(6)]:available
   const retry=await decide(actor,'Région hors file. Choisis uniquement un code ISTAT présent dans cette liste : '+JSON.stringify(choices)+'. JSON {"action":"select","region":"code sur deux chiffres","note":"motif"}.',call,fail)
   if(retry.action==='select')m.region=retry.region
  }
  if(!['delegate','wait'].includes(m.action)&&!actor.rights.includes(['run','module'].includes(m.action)?m.tool:m.action))fail('Outil hors habilitation')
  if(pending&&m.action!==(pending==='CKAN'?'catalog':'health')&&!['delegate','wait'].includes(m.action))fail('Lot de reprise non traité')
  action=m.action;s.lastAction=action;s.lastActor=actor.i
  let evidence='Aucun résultat matériel.'
  if(action==='catalog'){
   if(!Number.isInteger(m.limit)||m.limit<1||m.limit>40||pending?.startsWith('Santé'))fail('Lot catalogue non admissible')
   lot='CKAN/'+start;actor.task=lot;limit=m.limit;s.limit=limit
   ;[report]=await Promise.all([catalog(actor),live()])
   evidence='GET CKAN réussi. Nombre de notices publiques intégrées, relues en base et strictement identiques sur tous les champs : '+actor.proof.ids.length+'. Métadonnées uniquement, aucun fichier source importé.'
   verified=actor.proof.ids.length>0
  }else if(action==='health'){
   if(!available.includes(m.region)||pending&&pending!=='Santé '+m.region)fail('Région hors file')
   lot='Santé/'+m.region;actor.task=lot
   report=await geography(actor,m.region)
   evidence=report+'. Communes et lignes sont des unités distinctes. Recalcul indépendant identique. Ne fais aucune addition. Les lignes ne garantissent pas des établissements uniques.'
   verified=true
  }else if(action==='notices'){
   const field=m.field
   if(!['licence','publisher'].includes(field))fail('Champ inconnu')
   lot='Notices/'+field;actor.task=lot
   const rows=await call(actor,'D1 · profil des notices',{field},async()=>(await db.prepare('SELECT publisher,licence FROM staff_documents ORDER BY rowid DESC LIMIT 100').all()).results,x=>x.length)
   const unique=new Set(rows.map(x=>x[field]).filter(Boolean)).size
   const ref=await call(u,'D1 · vérification des valeurs distinctes',{field},()=>db.prepare("SELECT COUNT(DISTINCT NULLIF("+field+",'')) n FROM (SELECT * FROM staff_documents ORDER BY rowid DESC LIMIT 100)").first())
   if(!rows.length||ref.n!==unique)fail('Profil non vérifiable')
   actor.proof={field,unique,rows:rows.length}
   evidence=report=unique+' valeurs distinctes de '+field+' sur '+rows.length+' notices, contrôle SQL concordant'
   verified=true
  }else if(action==='module'){
   const mod=s.extensions.active.find(e=>e.id===m.tool)
   if(!mod||ctx.moduleOutput?.proof.id===m.tool)fail('Module absent ou déjà traité')
   ctx.extensionId=m.tool
   lot=m.tool+'/'+mod.cursor;actor.task=lot
   ctx.businessOutput=await runExtension(ctx,mod,actor,mod.cursor)
   actor.proof=ctx.businessOutput.proof
   evidence=report=mod.program.name+' · '+actor.proof.written+' sorties pour '+actor.proof.read+' entrées, relecture identique'
   verified=true
  }else if(action==='run'){
   const t=s.eco.tools.find(t=>t.id===m.tool)
   if(!t||!available.includes(m.region))fail('Outil ou région inconnu')
   lot=t.id+'/'+m.region;actor.task=lot
   const proof=await useRecipe(t,m.region,actor,u,ctx)
   actor.proof=proof
   evidence=report=t.name+' · région '+proof.region+' · résultat '+proof.value+' · recalcul SQL identique'
   verified=true
  }else if(action==='delegate'){
   if(!Number.isInteger(m.to)||m.to===actor.i||!candidates.some(a=>a.i===m.to))fail('Destinataire invalide')
   evidence='Demande de transfert de compétence, sans livraison.'
  }
  owner=u;actor.state='review';actor.note=report||actor.decision;actor.end=Date.now()
  send(actor,u,evidence||actor.decision||action,'Pour contrôle')
  u.note='Examen des preuves';await live()
  review=await decide(u,'Tu es le contrôleur indépendant du seul lot italien présenté. Les observations suivantes sont des faits mesurés directement par tes outils. Ne déduis aucune exigence supplémentaire. Un lot partiel est autorisé. Examen de '+action+'. '+evidence+' Décide approve uniquement pour un résultat prouvé, retry pour travail absent ou incomplet, transfer pour confier à une autre compétence, escalate pour blocage réel. Rejette les refus sans justification. '+(prior?'Une reprise était demandée. ':'')+'Pour transfer choisis parmi '+JSON.stringify(pool.filter(([i])=>i!==actor.i))+'. Format {"action":"approve|retry|transfer|escalate","to":entier si transfert,"note":"contrôle et consigne"}.',call,fail)
  send(u,actor,u.decision,'Contrôle')
  if(review.action!=='approve'||!verified)fail(review.action==='approve'?'Validation refusée · preuve absente':u.decision)
  if(action==='module'){
   const mod=s.extensions.active.find(e=>e.id===m.tool)
   mod.cursor=actor.proof.next;mod.runs++;mod.last=actor.proof
   ctx.businessApproved=true
  }
  if(action==='run')s.eco.outputs=[actor.proof,...s.eco.outputs].slice(0,80)
  actor.state='ok';actor.passes++;actor.note=report
  s.audit.push({lot,agent:actor.name,decision:'Validé',preuve:report,motif:u.decision})
  s.route=null
 }catch(e){
  const reason=e.publicMessage||'Service indisponible ou délai dépassé'
  const attempts=(prior?.attempts||0)+1
  const target=review?.action==='transfer'&&Number.isInteger(review.to)&&candidates.some(a=>a.i===review.to&&a!==actor&&(!verified||a.rights.includes(['run','module'].includes(action)?actor.proof?.id:action)))?review.to:actor?.i
  const decision=target!==actor?.i?'Réaffectation':review?.action==='escalate'||attempts>=3?'Escalade au bureau':'Réouverture'
  if(actor){
   actor.state='blocked';actor.note=reason;actor.end=Date.now()
   if(review&&target===actor.i)actor.strikes++
  }
  if(!review){owner.state='error';owner.note=reason;owner.end=Date.now()}
  if(lot?.startsWith('CKAN')){s.cursor=start;s.sourceError=true}
  if(lot?.startsWith('Santé')){
   regions.add(lot.slice(6))
   for(const field of ['health','totalHealth','validAt','missing','slice'])s[field]=old[field]
  }
  corrections.unshift({id:lot||prior?.id||'Mandat',attempts,i:target,instruction:reason,office:actor?.office||owner.office})
  s.audit.push({lot:lot||prior?.id||'Mandat',agent:actor?.name||owner.name,decision,motif:reason,attempts,vers:agents[target]?.name})
  s.incidents.push(owner.name)
 }
 await Promise.all([development,workshop])
 u.end=Date.now();u.last=cycle;u.state=review?'ok':'blocked';if(review)u.passes++
 u.note=!review?'Contrôle incomplet · '+s.audit[0].motif:(s.audit[0].decision==='Validé'?'Lot vérifié':s.audit[0].decision)+' · reprises en file : '+corrections.length
 if(s.eco.review?.cycle===cycle){
  s.audit.push({lot:'Capacités',agent:'ULTRON',decision:s.eco.review.decision,motif:s.eco.review.note})
 }
 u.proof=s.audit
 s.errors=corrections.length+Number(!!s.eco.pending)+Number(!!s.extensions.pending);s.remaining=[...regions]
 s.queue={cursor:s.cursor,regions:s.remaining,retry:corrections.map(x=>x.i),corrections}
 for(const a of agents)if(a.state!=='idle')a.memory=[...(a.memory||[]),{cycle,state:a.state,task:a.task,region:a.proof?.region,value:a.proof?.value}].slice(-8)
 s.eco.inventory.agents=agents.map(a=>({i:a.i,skills:a.skills,rights:a.rights,available:a.state==='idle',last:a.last,passes:a.passes}))
 s.eco.inventory.tools=[...Object.keys(builtins),...s.eco.tools.filter(contractOK).map(t=>t.id),...s.extensions.active.map(t=>t.id)]
 s.eco.inventory.skills=[...new Set(agents.flatMap(a=>a.skills))]
 const json=JSON.stringify(s)
 const writes=[...exchanges]
 for(const {proof,rows} of [ctx.moduleOutput,ctx.businessApproved&&ctx.businessOutput].filter(Boolean)){
  writes.push(sql(db,'INSERT INTO staff_module_runs SELECT mission,?,?,?,?,? FROM staff_state WHERE mission=? AND owner=?',cycle,proof.id,proof.hash,JSON.stringify(proof),JSON.stringify(rows),jobId,key))
 }
 const saved=await db.batch([...writes,sql(db,'INSERT INTO staff_journal SELECT mission,?,? FROM staff_state WHERE mission=? AND owner=?',cycle,json,jobId,key),sql(db,'UPDATE staff_state SET snapshot=?,until_ms=?,owner=? WHERE mission=? AND owner=?',json,Date.now()+120000,null,jobId,key),sql(db,'DELETE FROM staff_journal WHERE mission=? AND cycle<?',jobId,cycle-60)])
 if(!saved[1+writes.length].meta.changes)return {status:'verrou perdu'}
 return s
}
