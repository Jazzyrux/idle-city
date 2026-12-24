import {publicDecision} from '../scripts/public-model.mjs'
import assert from 'node:assert/strict'
import worker from '../dist/server/sextant.js'
import {openDB} from '../scripts/db.mjs'
let n=0
const responses=[{region:'18',activity:0,measure:'towns',note:'private-note'},{action:'submit',note:'private-note'},{action:'approve',note:'private-note'}]
global.fetch=async(url,init)=>{
 if(String(url).startsWith('https://api.github.com/')){
  assert.equal(init.headers.Authorization,undefined)
  return new Response(null,{status:404})
 }
 assert.equal(url,'https://api.free.ai/v1/chat/completions')
 assert.equal(init.redirect,'error')
 assert.equal(init.headers.Authorization,undefined)
 assert.doesNotMatch(init.body,/private-note|JARVIS|NOVA|atlas-it|Sextant|STARNET/)
 return Response.json({model:'fixture',choices:[{message:{content:JSON.stringify(responses[n++])}}]})
}
const r=await worker.fetch(new Request('http://localhost/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}}),{DB:openDB(),AGENTS:{publicDecision,turns:3}})
const s=await r.json()
assert.equal(n,3)
assert.equal(s.pending.output.value,386)
assert.equal(s.pending.output.rows,772)
assert.equal(s.completed,0)
assert.deepEqual(s.pending.engines,['fixture','fixture'])
