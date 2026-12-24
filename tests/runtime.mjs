import assert from 'node:assert/strict'
import worker from '../dist/server/sextant.js'
import {openDB} from '../scripts/db.mjs'
const DB=openDB()
const AGENTS={}
const call=async(post=true)=>{
 const r=await worker.fetch(new Request('https://localhost/api/staff'+(post?'/pulse':''),{method:post?'POST':'GET',headers:{'x-city':'1'}}),{DB,AGENTS})
 return r.json()
}
const next=()=>{DB.prepare('UPDATE staff_state SET until_ms=0').run();return call()}
const first=await call()
assert.equal(first.completed,0)
assert.equal(first.agents[23].state,'blocked')
assert.equal((await call()).status,'occupé ou en veille')
assert.deepEqual(await call(false),first)
let action
AGENTS.local=async prompt=>{
 assert.ok(!prompt.includes('private-token'))
 return JSON.stringify({note:'fixture',...action})
}
for(let i=0;i<27;i++){
 const to=(23+i+1)%27
 action={action:'delegate',to}
 assert.equal((await next()).next,to)
}
action={action:'approve'}
assert.equal((await next()).agents[23].state,'blocked')
action={action:'create',name:'couverture',activity:'all',region:'01',measure:'towns'}
assert.ok((await next()).result.output.value>0)
action={action:'run',name:'couverture',region:'03'}
assert.equal((await next()).result.output.region,'03')
action={action:'submit',to:23}
assert.equal((await next()).agents[23].state,'blocked')
action={action:'submit',to:8}
assert.equal((await next()).next,8)
global.fetch=async()=>new Response(null,{status:404})
action={action:'approve'}
assert.equal((await next()).completed,0)
AGENTS.writer='private-token'
let stored,writes=0,corrupt=true
global.fetch=async(url,o)=>{
 assert.equal(o.redirect,'error')
 assert.equal(o.headers.Authorization,'Bearer private-token')
 const path='data/atlas/idle-it/it-03-all-towns-20261216.json'
 assert.ok(url.startsWith('https://api.github.com/repos/Jazzyrux/sextant/contents/'+path))
 if(o.method==='PUT'){
  writes++;stored=JSON.parse(o.body).content
  return Response.json({})
 }
 return stored?Response.json({sha:'a'.repeat(40),path,content:corrupt?'bad':stored}):new Response(null,{status:404})
}
assert.equal((await next()).completed,0)
corrupt=false
assert.equal((await next()).completed,1)
assert.equal(writes,1)
assert.equal((await call(false)).proofs.length,1)
console.log('27 rôles, verrou, revue, écriture et relecture vérifiés sur fixtures')
action={action:'catalog',limit:1}
global.fetch=async url=>{
 assert.equal(new URL(url).hostname,'www.dati.gov.it')
 return Response.json({success:true,result:{count:1,results:[{id:'fixture',title:'test'}]}})
}
const catalog=await next()
assert.equal(catalog.catalog[0].id,'fixture')
assert.equal(catalog.completed,1)
