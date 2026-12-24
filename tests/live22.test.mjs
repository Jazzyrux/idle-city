import test from 'node:test'
import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
test('Hosted manual analysis completes with four receipts and no staff pulse',async()=>{
 const DB=openDB(),env={DB}
 const call=(path,data)=>worker.fetch(new Request('https://local'+path,data?{method:'POST',headers:{'x-city':'1'},body:JSON.stringify(data)}:{}),env)
 const id=crypto.randomUUID()
 assert.equal((await call('/api/work',{id,action:'submit',kind:'health',query:'15'})).status,200)
 const job=await (await call('/api/work?id='+id)).json()
 assert.equal(job.status,'done')
 assert.equal(new Set(job.history.map(x=>x.agent)).size,4)
 assert.equal(job.history[2].verified,true)
 const roster=(await (await call('/api/staff/runtime')).json()).people
 const path='/api/staff/desk?agent='+roster.find(x=>x.rights.includes('health')).i
 const res=await call(path,{action:'readTool',tool:'atlas_pharmacies',query:'15'})
 assert.equal(res.status,200)
 assert.equal((await res.json()).data.zeros.length,6)
 assert.equal((await call(path,{action:'readTool',tool:'shell'})).status,403)
 await call(path,{action:'remember',text:'Test mémoire'})
 assert.equal((await (await call(path)).json()).memory[0].body,'Test mémoire')
 assert.equal(DB.prepare('select count(*) n from staff_journal').first().n,0)
})
test('External model restricted to explicit question and approved reads',async t=>{
 const DB=openDB(),env={DB}
 const path='https://local/api/staff/desk?agent=0'
 const call=d=>worker.fetch(new Request(path,d?{method:'POST',headers:{'x-city':'1'},body:JSON.stringify(d)}:{}),env)
 const key=crypto.randomUUID()
 await call({action:'remember',text:'memory-private'})
 let requestCount=0
 t.mock.method(globalThis,'fetch',async (url,{headers,body,redirect})=>{
  assert.equal(url,'https://api.mistral.ai/v1/chat/completions')
  assert.equal(redirect,'error');assert.equal(headers.authorization,'Bearer '+key)
  assert.ok(!body.includes(key)&&!body.includes('memory-private'))
  requestCount++
  return Response.json({choices:[{message:{content:'{"text":"OK"}'}}]})
 })
 const r=await call({action:'ask',text:'Question',external:{provider:'mistral',model:'example',key}})
 assert.equal(r.status,200);assert.equal(requestCount,1)
 assert.ok(!(await (await call()).text()).includes(key))
 assert.equal((await call({action:'ask',text:'Test',external:{provider:'unknown',model:'example',key}})).status,400)
 const bay=await worker.fetch(new Request('https://local/api/bay'),env)
 assert.equal(await bay.json(),null)
})
