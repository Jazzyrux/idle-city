import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
globalThis.IDLE_TEST_CLOCK=true
const DB=openDB()
const get=(path='',method='GET')=>worker.fetch(new Request('https://localhost/api/staff'+path,{method,headers:{'x-city':'1'}}),{DB})
const input={title:'Salute',id:'1',resources:[]}
let use=false,command,review='approve',fail=false
global.fetch=async(url,o)=>{
 assert.equal(o.redirect,'error')
 if(url.startsWith('https://www.dati.gov.it/')){
  if(fail)return new Response(null,{status:503})
  return Response.json({success:true,result:{results:[input],count:1}})
 }
 assert.equal(url,'https://api.free.ai/v1/chat/completions')
 assert.ok(['auto-reasoning','auto','auto-fast','qwen7b','mistral'].includes(JSON.parse(o.body).model))
 const p=JSON.parse(o.body).messages[0].content
 const answer=p.startsWith('Tu es développeur')?command:p.startsWith('Tu es responsable indépendant')?{action:review}:p.startsWith('Responsable des effectifs')?{action:'reuse'}:p.includes('Choisis librement une compétence')?{action:'delegate',to:use?2:3}:p.includes('Spécialité :')?(use?{action:'module',tool:'ext-1'}:{action:'health',region:'01'}):{action:'approve'}
 return Response.json({model:'mock',choices:[{message:{content:JSON.stringify({...answer,note:'essai'})}}]})
}
async function run(action){
 DB.prepare('UPDATE staff_state SET until_ms=0').run()
 command=action
 const v=await (await get('/pulse','POST')).json()
 assert.equal(v.cycle,(await (await get()).json()).cycle)
 return v.extensions
}
const create={action:'create',source:'ckan',name:'Titres',map:{title:['upper',['field','title']]},test:{input:{title:'Bonjour'},expected:{title:'BONJOUR'}}}
const reg=await run(create)
assert.equal(reg.active.length,1)
const {id,hash}=reg.active[0]
const read=()=>get('/modules?id='+id)
assert.equal((await (await read()).json()).runs[0].rows[0].title,'SALUTE')
const js=await (await get('/modules?id='+id+'&format=js')).text()
const {default:transform}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
assert.deepEqual(transform(input),{title:'SALUTE'})
use=true;assert.equal((await run({action:'wait'})).active[0].last.by,2);use=false
assert.equal((await run({action:'run',id})).active[0].runs,3)
const update={...create,id,action:'update',map:{title:['lower',['field','title']]},test:{input:{title:'Bonjour'},expected:{title:'bonjour'}}}
review='reject'
assert.equal((await run(update)).active[0].hash,hash)
review='approve'
assert.notEqual((await run(update)).active[0].hash,hash)
assert.equal((await run({action:'rollback',id})).active[0].hash,hash)
for(const bad of [{source:'https://example.com'},{source:'constructor'},{map:{key:['eval','bad']}},{map:{key:['field','__proto__']}},{test:{input:{title:'bad'},expected:{title:'wrong'}}}]){
 const r=await run({...update,...bad})
 assert.ok(r.pending)
 assert.equal(r.active[0].hash,hash)
}
fail=true
assert.ok((await run({action:'run',id})).pending)
assert.equal((await run({action:'retire',id})).active.length,0)
assert.equal((await read()).status,404)
console.log('Modules · création, exécution, export, contrôle, mise à jour, retour arrière, isolation, retrait OK')
fail=false
const binding={action:'package_search',params:{sort:'id asc'},fields:{title:'title'}}
const connector=await run({...create,source:'connector',binding})
assert.equal(connector.active[0].program.binding.action,'package_search')
const invalid=await run({...create,source:'connector',binding:{...binding,action:'package_delete'}})
assert.ok(invalid.pending)
assert.equal(invalid.active.length,1)
console.log('Connecteur JSON et restrictions de source OK')
