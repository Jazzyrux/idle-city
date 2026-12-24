import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
globalThis.IDLE_TEST_CLOCK=true
const DB=openDB()
const invoke=async(path,method='GET')=>(await worker.fetch(new Request('https://local/api/staff'+path,{method,headers:{'x-city':'1'}}),{DB})).json()
const reset=()=>DB.prepare('UPDATE staff_state SET until_ms=0').run()
let actions=[],bad=false,grow=false,refuse=false,rate=false,created=0
global.fetch=async(url,options)=>{
 assert.equal(options.redirect,'error')
 if(url.startsWith('https://www.dati.gov.it/'))return Response.json({success:true,result:{count:1,results:[{id:'dataset',title:'Example'}]}})
 assert.equal(url,'https://api.free.ai/v1/chat/completions')
 assert.ok(['auto-reasoning','auto','auto-fast','qwen7b','mistral'].includes(JSON.parse(options.body).model))
 assert.doesNotMatch(options.body,/atlas-it|ULTRON|NOVA|JARVIS|secret/)
 if(bad)return new Response(null,{status:503})
 const p=JSON.parse(options.body).messages[0].content
 let a
 if(p.startsWith('Tu es développeur'))a={action:'wait'}
 else if(p.includes('Rétablis le contrat'))a={action:'build',skill:'Pharmacies',activity:'0',group:'town',measure:'mean',threshold:1}
 else if(p.startsWith('Responsable des effectifs'))a=grow?{action:'both',skill:'Concentration',activity:'all',group:'town',measure:'max',threshold:1}:{action:'reuse'}
 else if(p.includes('Conçois un nouvel outil')){created++;a=p.includes('Besoin sur des données sanitaires italiennes publiques : Pharmacies')&&created>1?{name:'Moyenne',activity:'0',group:'town',measure:'mean',threshold:1}:{name:'Pic',activity:'all',group:'town',measure:'max',threshold:1}}
 else if(p.includes('Définis un spécialiste')){if(rate)return new Response(null,{status:rate});a={name:'Géostatistique',skills:['Concentration urbaine']}}
 else if(p.includes('essai pertinent'))a={action:'run',region:'18'}
 else if(p.startsWith('Contrôle indépendant d’une extension'))a={action:refuse?'retry':'approve'}
 else a=actions.shift()
 assert.ok(a)
 return Response.json({model:'fixture',usage:{total_tokens:42},choices:[{message:{content:JSON.stringify({...a,note:'motif'})}}]})
}
const delegate={action:'delegate',to:3},approve={action:'approve'}
actions=[delegate,{action:'health',region:'06'},approve]
const pulse=()=>invoke('/pulse','POST')
let s=await pulse()
assert.equal(s.agents[3].state,'ok')
assert.equal(s.agents[24].task,undefined)
assert.equal(s.agents[24].engine,'fixture')
assert.equal(s.health['06'][2],194)
assert.equal((await pulse()).status,'occupé ou en veille')
assert.equal((await invoke('')).cycle,1)
reset()
actions=[delegate,{action:'wait'},approve]
s=await pulse()
assert.equal(s.agents[3].state,'blocked')
assert.equal(s.queue.corrections.length,1)
reset()
actions=[{action:'health',region:'02'},approve]
s=await pulse()
assert.equal(s.queue.corrections.length,0)
reset()
actions=[{action:'delegate',to:2},{action:'catalog',limit:1},approve]
s=await pulse()
assert.equal(s.delta,1)
assert.equal(s.queue.corrections.length,0)
const report=await invoke('/inspect?agent=3')
assert.equal(report.docs[0].id,'dataset')
assert.equal(report.history.length,4)
reset()
actions=[delegate,{action:'health',region:'01'},{action:'transfer',to:19}]
s=await pulse()
assert.equal(s.health['01'],undefined)
assert.equal(s.queue.corrections[0].i,19)
assert.ok(s.queue.regions.includes('01'))
reset()
bad=true
s=await pulse()
assert.equal(s.agents[19].state,'error')
assert.equal(s.agents[19].calls[0].error,'Modèle HTTP 503')
assert.equal(s.queue.corrections[0].id,'Santé/01')
assert.equal(s.agents[24].state,'blocked')
reset()
bad=false;grow=true
actions=[{action:'health',region:'01'},approve]
s=await pulse()
assert.equal(s.eco.people.length,1)
assert.equal(s.eco.tools.length,1)
const id=s.eco.tools[0].id
assert.equal(s.agents[31].proof.id,id)
assert.equal(s.eco.outputs[0].author,31)
assert.notEqual(s.eco.outputs[0].tester,31)
assert.equal(s.eco.review.decision,'approve')
reset()
grow=false
actions=[{action:'delegate',to:31},{action:'run',tool:id,region:'03'},approve]
s=await pulse()
assert.equal(s.agents[31].state,'ok')
assert.equal(s.eco.outputs[0].region,'03')
assert.equal((await invoke('/inspect?agent=31')).history.length,2)
reset()
actions=[{action:'delegate',to:31},{action:'catalog',limit:40}]
s=await pulse()
assert.equal(s.agents[31].state,'error')
assert.equal(s.agents[31].note,'Outil hors habilitation')
assert.equal(s.eco.people.length,1)
console.log('Contrôles OK')
for(const scenario of ['rejet','quota','paiement']){
 const base=openDB()
 const step=async()=>{
  actions=[{action:'delegate',to:3},{action:'health',region:'06'},approve]
  base.prepare('UPDATE staff_state SET until_ms=0').run()
  return (await worker.fetch(new Request('https://local/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}}),{DB:base})).json()
 }
 grow=true;refuse=scenario==='rejet';rate=scenario==='quota'?429:scenario==='paiement'?402:false;created=0
 const first=await step()
 assert.equal(first.eco.tools.length,0)
 assert.equal(first.eco.people.length,0)
 assert.ok(first.eco.pending)
 rate=refuse=false
 const second=await step()
 assert.equal(second.eco.people.length,1)
 assert.equal(created,scenario==='rejet'?2:1)
}
console.log('Rejet, reprise et quota OK')
const legacy=await invoke('')
delete legacy.eco.tools[0].contract
legacy.eco.tools[0].threshold=5
legacy.eco.people[0].mission='Pharmacies'
legacy.queue.corrections=[]
DB.prepare('UPDATE staff_state SET snapshot=?,until_ms=0').bind(JSON.stringify(legacy)).run()
assert.equal((await invoke('')).eco.tools[0].suspended,true)
created=0
actions=[delegate,{action:'health',region:'04'},approve]
s=await pulse()
assert.match(s.eco.pending.reason,/différente/)
assert.equal(s.eco.tools.length,1)
reset()
actions=[delegate,{action:'health',region:'05'},approve]
s=await pulse()
assert.equal(s.eco.tools.length,2)
assert.equal(s.eco.tools[0].replacedBy,s.eco.tools[1].id)
assert.deepEqual(s.agents[31].rights,[s.eco.tools[1].id])
console.log('Suspension et remplacement OK')
const isolated=openDB()
actions=[delegate,{action:'health',region:'99'},{action:'select',region:'19'},approve]
const corrected=await (await worker.fetch(new Request('https://local/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}}),{DB:isolated})).json()
assert.equal(corrected.agents[3].proof.region,'19')
assert.equal(corrected.agents[3].state,'ok')
console.log('Choix de région corrigé par le modèle OK')
const thread=await (await worker.fetch(new Request('https://local/api/staff/desk?agent=3'),{DB:isolated})).json()
assert.deepEqual(thread.messages.map(x=>x.kind),['Délégation','Pour contrôle','Contrôle'])
assert.equal(thread.active,false)
assert.equal(thread.current.proof.region,'19')
console.log('Fil et production du poste vérifiés')
// Repli sur le second fournisseur quand Free.ai répond 429.
const fallbackDB=openDB()
const normal=global.fetch
global.fetch=async(url,options)=>{
 assert.equal(options.redirect,'error')
 if(String(url).startsWith('https://www.dati.gov.it/'))return normal(url,options)
 if(url==='https://api.free.ai/v1/chat/completions')return new Response(null,{status:429})
 assert.equal(url,'https://vaaya.ai/api/llm/v1/chat/completions')
 assert.equal(options.headers.Authorization,'Bearer test-key')
 const p=JSON.parse(options.body).messages[0].content
 const a=p.startsWith('Tu es développeur')?{action:'wait'}
  :p.startsWith('Responsable des effectifs')?{action:'reuse'}
  :p.startsWith('Contrôle indépendant d’une extension')?{action:'approve'}
  :p.includes('Choisis librement une compétence')?{action:'delegate',to:3}
  :p.includes('Spécialité :')?{action:'health',region:'06'}
  :{action:'approve'}
 return Response.json({model:'vaaya/free',choices:[{message:{content:JSON.stringify({...a,note:'motif'})}}]})
}
actions=[]
const fallback=await (await worker.fetch(new Request('https://local/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}}),{DB:fallbackDB,VAAYA_API_KEY:'test-key'})).json()
global.fetch=normal
assert.equal(fallback.agents[3].state,'ok')
assert.equal(fallback.agents[3].engine,'vaaya/free')
console.log('Repli fournisseur externe OK')
