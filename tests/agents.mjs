import assert from 'node:assert/strict'
import worker from '../dist/server/sextant.js'
import {openDB} from '../scripts/db.mjs'
const DB=openDB()
const AGENTS={url:'https://model.invalid/chat/completions',model:'test',key:'secret'}
global.fetch=async(url,o)=>{
 assert.equal(o.redirect,'error')
 assert.equal(o.headers.Authorization,'Bearer secret')
 const context=JSON.parse(JSON.parse(o.body).messages[1].content)
 assert.equal(context.actor.name,'NOVA')
 return Response.json({choices:[{message:{content:JSON.stringify({action:'delegate',to:5,note:'test'})}}]})
}
const r=await worker.fetch(new Request('http://localhost/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}}),{DB,AGENTS})
assert.equal((await r.json()).next,5)
