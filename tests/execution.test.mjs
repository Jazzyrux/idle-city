import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
import {openClaw} from '../scripts/gateway.mjs'

function fixture(){
 const DB=openDB(),env={DB}
 const request=(path,body)=>worker.fetch(new Request('https://local/api/staff/'+path,body?{method:'POST',headers:{'x-city':'1'},body:JSON.stringify(body)}:{}),env)
 const ask=(i,key=crypto.randomUUID())=>request('desk?agent='+i,{action:'ask',text:'test',requestId:key})
 const read=async()=> (await request('runtime')).json()
 return {env,DB,request,ask,read}
}

test('Shared admission, duplicates, parallel profiles, no production cycle',async()=>{
 const {DB,env,ask,read}=fixture()
 const hold=Promise.withResolvers(),entered=Promise.withResolvers()
 let calls=0
 env.DESK_CHAT=async()=>{if(++calls===4)entered.resolve();await hold.promise;return {text:'ok'}}
 const id=crypto.randomUUID()
 const pending=[ask(1,id),ask(2),ask(3),ask(4)]
 await entered.promise
 assert.equal((await read()).slots,4)
 assert.equal((await ask(1,id)).status,409)
 assert.equal((await ask(1)).status,409)
 assert.equal((await ask(5)).status,429)
 hold.resolve()
 for(const res of await Promise.all(pending))assert.equal(res.status,200)
 assert.equal((await (await ask(1,id)).json()).duplicate,true)
 assert.equal(calls,4)
 assert.equal((await read()).slots,0)
 assert.equal(DB.prepare('SELECT count(*) n FROM staff_state').first().n,0)
})
test('An expired lease frees the profile and is reported without rerunning anything',async()=>{
 const {DB,env,ask,read}=fixture()
 const at=Date.now()-120000
 DB.prepare("INSERT INTO agent_runs VALUES('atlas-it-1',1,'turn','old',?,?,NULL,'running')").bind(at,at+10000).run()
 assert.equal((await read()).metrics[0].expired,1)
 env.DESK_CHAT=async()=>({text:'ok'})
 assert.equal((await ask(1)).status,200)
 assert.equal(DB.prepare("SELECT state FROM agent_runs WHERE id='old'").first().state,'expired')
})
test('Unauthorized web calls and recursive delegation are denied',async()=>{
 const {env,ask,read,request}=fixture()
 let calls=0
 env.DESK_WEB={act:()=>calls++,view:()=>({hosts:[]})}
 const i=(await read()).people.find(a=>!a.rights.some(r=>['catalog','notices'].includes(r))).i
 assert.equal((await request('desk?agent='+i,{action:'web',op:'open'})).status,403)
 assert.equal(calls,0)
 env.DESK_CHAT=async d=>({text:'question',peer:d.agent===1?2:3})
 assert.equal((await ask(1)).status,502)
 assert.ok((await read()).metrics.some(r=>r.agent===2&&r.failed===1))
})
test('Gateway credentials stay on loopback and profiles stay bounded',async()=>{
 assert.throws(()=>openClaw({IDLE_OPENCLAW_URL:'https://example.com',OPENCLAW_GATEWAY_TOKEN:'x'}))
 const call=openClaw({IDLE_OPENCLAW_URL:'http://127.0.0.1:18789',OPENCLAW_GATEWAY_TOKEN:'x'})
 await assert.rejects(call(96,[]))
})
test('Configured gateway gets all office calls without public fallback, even on failure',async()=>{
 const {env,request,read}=fixture()
 const seen=[]
 env.GATEWAY=async(i,messages)=>{
  seen.push([i,messages.length])
  return new Response(null,{status:503})
 }
 const result=await (await request('pulse',{})).json()
 assert.equal(result.engine,'OpenClaw')
 assert.ok(seen.length>0)
 assert.ok(seen.every(([i,n])=>Number.isInteger(i)&&n===1))
 const stats=await read()
 assert.equal(stats.lock,'sleep')
 assert.equal(stats.slots,0)
 assert.equal(stats.metrics.reduce((s,r)=>s+r.failed,0),seen.length)
 const count=seen.length
 assert.match((await (await request('pulse',{})).json()).status,/veille/)
 assert.equal(seen.length,count)
})
test('Expired model responses cannot overwrite a later discussion',async()=>{
 const {DB,env,ask,request}=fixture()
 const entered=Promise.withResolvers(),hold=Promise.withResolvers()
 env.DESK_CHAT=async()=>{entered.resolve();await hold.promise;return {text:'stale'}}
 const delayed=ask(1)
 await entered.promise
 DB.prepare("UPDATE agent_runs SET expires=0 WHERE agent=1").run()
 env.DESK_CHAT=async()=>({text:'current'})
 assert.equal((await ask(1)).status,200)
 hold.resolve()
 assert.equal((await delayed).status,502)
 const history=await (await request('desk?agent=1')).json()
 assert.deepEqual(history.messages.filter(m=>m.kind==='Réponse').map(m=>m.body),['current'])
})
