// The source of a module is a pure expression tree. It is interpreted in the
// Worker and can also be exported as a standalone, credential-free ES module.
// A connector describes how to page and extract a public JSON collection.
// Only read-only catalogue actions can be bound. No arbitrary network capability.
const catalogActions={
 package_search:{path:'result.results',params:['q','sort'],limit:'rows',offset:'start'},
 organization_list:{path:'result',params:['all_fields','sort'],limit:'limit',offset:'offset'},
 group_list:{path:'result',params:['all_fields','sort'],limit:'limit',offset:'offset'},
 tag_list:{path:'result',params:['query','all_fields'],limit:'limit',offset:'offset'}
}
function connectorSpec(spec){
 const reject=()=>{throw Object.assign(Error('connector'),{publicMessage:'Contrat de source invalide'})}
 if(!spec||typeof spec.action!=='string'||!Object.hasOwn(catalogActions,spec.action))reject()
 const config=catalogActions[spec.action]
 const fields=Object.entries(spec.fields||{}),params=Object.entries(spec.params||{})
 if(!fields.length||fields.length>10||params.some(([k,v])=>!config.params.includes(k)||!/^[-\p{L}0-9_ .:]{1,60}$/u.test(String(v))))reject()
 for(const [name,path] of fields){
  if(!/^[a-z][a-z_0-9]{0,30}$/.test(name)||Object.hasOwn(Object.prototype,name)||typeof path!=='string'||! /^(id|name|title|license_id|package_count|metadata_modified|organization\.(name|title)|resources\.length|display_name|tags\.length)$/.test(path))reject()
 }
 return {action:spec.action,params:Object.fromEntries(params.map(([k,v])=>[k,String(v)])),fields:Object.fromEntries(fields)}
}
function connectorRow(spec,row){
 return Object.fromEntries(Object.entries(spec.fields).map(([key,path])=>{
  const value=path.split('.').reduce((v,k)=>v!=null&&Object.hasOwn(v,k)?v[k]:null,row)
  return [key,typeof value==='number'||typeof value==='string'?value:null]
 }))
}

const inputs={
 connector:{fields:[]},
 ckan:{fields:['id','title','publisher','licence','resources'],url:'https://www.dati.gov.it/opendata/api/3/action/package_search',rows:'result.results'},
 publishers:{fields:['id','name','title','package_count'],url:'https://www.dati.gov.it/opendata/api/3/action/organization_list',rows:'result'},
 registry:{fields:['id','title','publisher','licence','resources']},
 health:{fields:['region','town','activity']}
}
const operators={lower:1,upper:1,trim:1,length:1,number:1,concat:2,coalesce:2,eq:2,gt:2,add:2,sub:2,mul:2,div:2,and:2,or:2,contains:2,choose:3}
function transformRow(program,row){
 function run(x){
  if(!Array.isArray(x))return x
  const [op,...args]=x
  if(op==='field')return row[args[0]]??null
  if(op==='choose')return run(args[0])?run(args[1]):run(args[2])
  const [a,b]=args.map(run)
  const str=String(a??'')
  switch(op){
   case 'lower':return str.toLowerCase()
   case 'upper':return str.toUpperCase()
   case 'trim':return str.trim()
   case 'length':return str.length
   case 'number':return Number(a)
   case 'concat':return str+String(b??'')
   case 'coalesce':return a===null||a===''?b:a
   case 'eq':return a===b
   case 'gt':return Number(a)>Number(b)
   case 'contains':return str.includes(String(b))
   case 'and':return Boolean(a&&b)
   case 'or':return Boolean(a||b)
   case 'add':return Number(a)+Number(b)
   case 'sub':return Number(a)-Number(b)
   case 'mul':return Number(a)*Number(b)
   case 'div':return Number(b)===0?null:Number(a)/Number(b)
   default:throw Error('op')
  }
 }
 if(!run(program.where))return null
 const out=Object.fromEntries(Object.entries(program.map).map(([k,x])=>[k,run(x)]))
 if(Object.values(out).some(v=>typeof v==='number'&&!Number.isFinite(v)||typeof v==='string'&&v.length>512))throw Error('value')
 return out
}
function compileExtension(x){
 const reject=()=>{throw Object.assign(Error('schema'),{publicMessage:'Programme invalide · source, champs ou opérations'})}
 if(!x||!Object.hasOwn(inputs,x.source)||!label(x.name)||!x.map||Object.getPrototypeOf(x.map)!==Object.prototype)reject()
 const binding=x.source==='connector'?connectorSpec(x.binding):null
 const allowed=binding?Object.keys(binding.fields):inputs[x.source].fields
 let cost=0
 function check(v,level=0){
  if(++cost>80||level>7)reject()
  if(!Array.isArray(v)){
   if(!['boolean','number','string'].includes(typeof v)||String(v).length>90||typeof v==='number'&&!Number.isFinite(v))reject()
   return
  }
  if(v[0]==='field'){
   if(v.length!==2||!allowed.includes(v[1]))reject()
   return
  }
  if(typeof v[0]!=='string'||!Object.hasOwn(operators,v[0])||v.length!==operators[v[0]]+1)reject()
  v.slice(1).forEach(z=>check(z,level+1))
 }
 const keys=Object.keys(x.map)
 if(!keys.length||keys.length>8)reject()
 for(const k of keys){
  if(!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k)||Object.hasOwn(Object.prototype,k))reject()
  check(x.map[k])
 }
 if(!JSON.stringify(x.map).includes('["field",'))reject()
 check(x.where??true)
 const query=String(x.query||'').trim()
 if(query&&(x.source!=='ckan'||!/^[-\p{L}\d ]{1,50}$/u.test(query)))reject()
 return {source:x.source,name:label(x.name),query,where:x.where??true,map:x.map,...binding?{binding}:{}}
}
async function moduleHash(value){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
 return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}
function exportModule(m){
 const program=compileExtension(m.program)
 return 'export const program = '+JSON.stringify(program,null,2)+';\n'+connectorRow.toString()+'\n'+transformRow.toString()+'\nexport default function transform(row){return transformRow(program,program.binding?connectorRow(program.binding,row):row)}\n'
}
async function moduleInput(ctx,p,offset){
 const {db,raw,fail}=ctx
 if(p.source==='registry'){
  const rows=(await sql(db,'SELECT id,title,publisher,licence,json_array_length(urls) AS resources FROM staff_documents ORDER BY id LIMIT 24 OFFSET ?',offset).all()).results
  return {rows,next:rows.length===24?offset+24:0}
 }
 if(p.source==='health'){
  const rows=raw.slice(offset,offset+24).map(([activity,region,town])=>({activity,region,town}))
  return {rows,next:offset+rows.length>=raw.length?0:offset+rows.length}
 }
 const binding=p.binding,config=binding&&catalogActions[binding.action]
 const spec=inputs[p.source],url=new URL(binding?'https://www.dati.gov.it/opendata/api/3/action/'+binding.action:spec.url)
 url.search=new URLSearchParams(binding?{...binding.params,[config.limit]:12,[config.offset]:offset}:p.source==='ckan'?{rows:12,start:offset,sort:'id asc',q:p.query||'*:*'}:{all_fields:'true',limit:12,offset})
 const response=await fetch(url.href,{redirect:'error',signal:AbortSignal.timeout(8500)})
 if(!response.ok)fail('Source HTTP '+response.status)
 const reader=response.body.getReader(),decoder=new TextDecoder()
 let body='',size=0
 for(;;){
  const {done,value}=await reader.read()
  if(done)break
  if((size+=value.length)>1500000){await reader.cancel();fail('Réponse trop volumineuse')}
  body+=decoder.decode(value,{stream:true})
 }
 const j=JSON.parse(body+decoder.decode())
 const data=binding?config.path.split('.').reduce((v,k)=>v?.[k],j):p.source==='ckan'?j.result?.results:j.result
 if(!j.success||!Array.isArray(data)||data.length>12)fail('Schéma source modifié')
 if(binding){
  const rows=data.filter(r=>r&&typeof r==='object'&&!r.private).map(r=>connectorRow(binding,r))
  if(rows.some(r=>Object.values(r).every(v=>v===null)))fail('Colonnes attendues absentes')
  return {rows,next:data.length===12?offset+12:0}
 }
 const rows=data.filter(x=>x&&!x.private&&x.id).map(x=>p.source==='ckan'?{id:x.id,title:x.title,publisher:x.organization?.name||'',licence:x.license_id||'',resources:x.resources?.length||0}:{id:x.id,name:x.name,title:x.title,package_count:x.package_count??0})
 return {rows,next:data.length===12?offset+12:0}
}
async function runExtension(ctx,module,agent,offset){
 const {call,fail,cycle}=ctx
 const p=compileExtension(module.program)
 if(await moduleHash(p)!==module.hash)fail('Empreinte du module divergente')
 const batch=await call(agent,'Entrée · '+p.source,{offset,query:p.query},()=>moduleInput(ctx,p,offset),b=>({rows:b.rows.length,next:b.next}))
 if(!batch.rows.length)fail('Source vide ou curseur périmé')
 const rows=await call(agent,'Exécution · '+module.id,{hash:module.hash},()=>batch.rows.map(r=>transformRow(p,r)).filter(Boolean),r=>({count:r.length}))
 if(!rows.length||rows.some(r=>Object.values(r).every(v=>v===null||v==='')))fail('Résultat vide')
 const check=batch.rows.slice().reverse().map(r=>transformRow(p,r)).filter(Boolean).reverse()
 if(JSON.stringify(check)!==JSON.stringify(rows))fail('Résultat non reproductible')
 const proof={cycle,source:p.source,offset,next:batch.next,read:batch.rows.length,written:rows.length,hash:module.hash,inputHash:await moduleHash(batch.rows),outputHash:await moduleHash(rows),id:module.id,by:agent.i}
 return {proof,rows}
}
function extensionStore(old){
 return {active:old?.active||[],archive:old?.archive||[],events:old?.events||[],pending:old?.pending||null}
}
async function extensions(ctx){
 const {agents,s,old,cycle,call,fail,live}=ctx
 const reg=s.extensions=extensionStore(old.extensions)
 const architect=agents.find(a=>a.rights.includes('modules'))
 const auditor=agents.find(a=>a.rights.includes('certify'))
 const ledger=(action,detail)=>reg.events=[{cycle,action,detail},...reg.events].slice(0,30)
 const start=a=>{a.state='working';a.at=Date.now();a.last=cycle;a.task='Modules'}
 const finish=(a,n,p)=>{a.note=n;a.proof=p;a.state='ok';a.passes++;a.end=Date.now()}
 const drafts=reg.pending
 const inUse=m=>ctx.extensionId===m?.id
 let candidate,current
 const compact=reg.active.map(m=>[m.id,m.program.name,m.program.source,m.version,m.runs])
 try{
  start(architect)
  await live()
  const prompt='Tu es développeur de connecteurs et de modules indépendants pour les données publiques italiennes. Choisis librement une extension utile qui manque, réutilise, améliore ou retire un module existant. Registre [id,nom,source,version,exécutions] '+JSON.stringify(compact)+'. Sources et colonnes autorisées '+JSON.stringify(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.fields])))+'. Pour une nouvelle liaison API utilise source connector et binding avec action, params et fields. Actions et paramètres permis '+JSON.stringify(catalogActions)+'. Exemple binding : {"action":"package_search","params":{"sort":"id asc"},"fields":{"titre":"title","editeur":"organization.name"}}. Dans map et test utilise les alias des champs. Pour obtenir des objets sur les autres actions précise all_fields=true. registry contient des métadonnées CKAN en base, health des lignes sanitaires (activité 0 pharmacie ou 1 parapharmacie), ckan et publishers sont des API publiques italiennes. Pas de population ni de coordonnées. Tu écris un programme de transformation ligne par ligne. where vaut true ou une expression. map associe des noms de colonnes ASCII à des expressions. Une expression est un littéral ou ["field","colonne"] ou [op,arguments...] imbriqué. Opérations et nombres exacts d’arguments '+JSON.stringify(operators)+'. Les tests sont des exemples synthétiques, jamais de données privées. Pour créer ou modifier réponds {"action":"create","name":"nom","source":"source","where":true,"map":{"sortie":["upper",["field","title"]]},"test":{"input":{"title":"abc"},"expected":{"sortie":"ABC"}},"note":"objectif"}. Adapte la source, le programme et le test à ton objectif. update exige aussi id. Autres actions {"action":"run ou retire ou rollback","id":"id existant","note":"motif"} ou wait. '+(drafts?'Dernier obstacle : '+label(drafts.reason)+'. Corrige la proposition.':'')
  const recovery='Tu es développeur. Proposition précédente refusée. Nouvelle proposition autonome sur le même mandat. Choisis une transformation utile et testable sur UNE source parmi registry (colonnes id,title,publisher,licence,resources) ou health (colonnes region,town,activity). Écris uniquement un objet JSON avec action create, name, source, where true, map, test contenant input et expected, note. Une expression est ["field","colonne"] ou ["upper",["field","colonne"]] ou ["length",["field","colonne"]] ou ["trim",["field","colonne"]]. Aucun code JavaScript. Le test doit vérifier exactement les noms et valeurs de map. Si inutile action wait et note.'
  const x=await decide(architect,drafts?.reason?.includes('invalide')?recovery:prompt,call,fail)
  current=reg.active.find(m=>m.id===x.id)
  if(x.action==='wait'){architect.note=architect.decision;architect.state='idle';architect.end=Date.now();ledger('Attente',architect.note);reg.pending=null;return}
  if(current&&inUse(current))fail('Utilisation en cours')
  if(x.action!=='create'&&!current)fail('Module introuvable')
  if(x.action==='run'){
   candidate=current
  }else if(x.action==='rollback'){
   candidate=reg.archive.find(m=>m.id===current.id&&m.hash!==current.hash)
   if(!candidate)fail('Version précédente indisponible')
  }else if(x.action==='retire')candidate=current
  else if(x.action==='create'||x.action==='update'){
   if(x.action==='create'){current=null;if(reg.active.length>=12)fail('Capacité atteinte')}
   const program=compileExtension(x),hash=await moduleHash(program)
   if(reg.active.some(m=>m.hash===hash||JSON.stringify({...m.program,name:''})===JSON.stringify({...program,name:''})))fail('Module déjà actif')
   if(!x.test?.input||!x.test.expected||JSON.stringify(x.test).length>2400)fail('Test de conformité obligatoire')
   candidate={id:current?.id||'ext-'+cycle,version:cycle,hash,program,test:x.test,by:architect.i,runs:0,cursor:0,created:cycle}
  }else fail('Action non reconnue')
  let result
  if(x.action!=='retire'){
   const actual=transformRow(candidate.program,candidate.test.input),expected=candidate.test.expected
   if(!actual||Object.keys(actual).length!==Object.keys(expected).length||!Object.keys(actual).every(k=>actual[k]===expected[k]))fail('Exemple de référence en échec')
   result=await runExtension(ctx,candidate,architect,candidate.cursor)
  }
  start(auditor);await live()
  const review=await decide(auditor,'Tu es responsable indépendant de la mise en service des modules italiens. Vérifie la pertinence des opérations, le nom, les unités, les risques de confusion et les champs. Programme : '+JSON.stringify(candidate.program)+'. Opération '+x.action+'. '+(result?'Test synthétique réussi et relecture reproductible sur '+result.proof.read+' lignes, '+result.proof.written+' sorties.':'Retrait du module.')+' Réponds en JSON action approve ou reject et note.',call,fail)
  if(review.action!=='approve')fail('Revue refusée · '+auditor.decision)
  if(current&&inUse(current))fail('Utilisation en cours')
  if(current&&x.action!=='run'){
   reg.archive=[current,...reg.archive.filter(m=>m.hash!==candidate.hash&&m.hash!==current.hash)].slice(0,12)
   reg.active=reg.active.filter(m=>m.id!==current.id)
  }
  if(result){
   candidate={...candidate,cursor:result.proof.next,approvedBy:auditor.i,runs:candidate.runs+1,last:result.proof}
   reg.active=[candidate,...reg.active.filter(m=>m.id!==candidate.id)]
   ctx.moduleOutput=result
  }
  grantModules(agents,reg)
  const record={id:candidate.id,version:candidate.version,hash:candidate.hash,author:architect.i,reviewer:auditor.i,proof:result?.proof}
  ledger(x.action,record)
  finish(architect,candidate.program.name+' · '+x.action,record)
  finish(auditor,auditor.decision,record)
  reg.pending=null
 }catch(e){
  const reason=e.publicMessage||'Erreur de module ou de service'
  for(const a of [architect,auditor])if(a.state==='working'){a.state='blocked';a.note=reason;a.end=Date.now()}
  reg.pending={reason,at:cycle,attempts:(drafts?.attempts||0)+1}
  ledger('Reprise',reason)
 }
}
async function readExtension(db,url){
 const id=url.searchParams.get('id')
 if(!/^ext-\d+$/.test(id||''))return new Response(null,{status:400})
 const state=JSON.parse((await sql(db,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'{}')
 const m=state.extensions?.active.find(x=>x.id===id)
 if(!m)return new Response(null,{status:404})
 if(url.searchParams.get('format')==='js'){
  if(await moduleHash(compileExtension(m.program))!==m.hash)return new Response(null,{status:409})
  return new Response(exportModule(m),{headers:{'content-type':'text/plain;charset=utf-8','content-disposition':'attachment; filename="'+id+'.mjs"','cache-control':'no-store','x-content-type-options':'nosniff'}})
 }
 const rows=(await sql(db,'SELECT proof,payload FROM staff_module_runs WHERE mission=? AND module_id=? AND version_hash=? ORDER BY cycle DESC LIMIT 5',jobId,id,m.hash).all()).results
 return staffJson({module:m,runs:rows.map(r=>({proof:JSON.parse(r.proof),rows:JSON.parse(r.payload)}))})
}

function grantModules(agents,reg){
 for(const a of agents){
  a.rights=a.rights.filter(k=>!k.startsWith('ext-'))
  for(const m of reg.active){
   const permission={connector:'catalog',ckan:'catalog',publishers:'catalog',registry:'notices',health:'health'}[m.program.source]
   if(a.rights.includes(permission))a.rights.push(m.id)
  }
 }
}
