import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
const DB=openDB()
let calls=0
global.fetch=async url=>{
 assert.ok(url.startsWith('https://www.dati.gov.it/'))
 calls++
 return Response.json({success:true,result:{count:1,results:[{id:'fixture',title:'Test',license_id:'cc-zero'}]}})
}
const call=async(path='',method='GET')=>{
 const r=await worker.fetch(new Request('http://localhost/api/staff'+path,{method,headers:{'x-city':'1'}}),{DB})
 assert.equal(r.status,200)
 return r.json()
}
assert.equal(await call(),null)
const receipt=await call('/pulse','POST')
assert.deepEqual(await call(),receipt)
assert.equal(receipt.agents.length,27)
assert.equal(receipt.errors,0)
assert.equal((await call('/documents'))[0].id,'fixture')
const count=calls
assert.equal((await call('/pulse','POST')).status,'occupé ou en veille')
assert.equal(calls,count)
DB.prepare('UPDATE staff_state SET until_ms=0').run()
global.fetch=async()=>new Response(null,{status:503})
const failed=await call('/pulse','POST')
assert.equal(failed.agents[9].state,'error')
assert.equal(failed.agents[12].state,'blocked')
assert.equal(failed.cursor,receipt.cursor)
assert.equal((await call('/documents')).length,1)
console.log('OK',receipt.cycle,receipt.agents.length)
