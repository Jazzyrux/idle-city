import worker from '../dist/server/index.js'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new DatabaseSync(':memory:')
db.exec(readFileSync('drizzle/0000_city.sql','utf8'))
const DB={prepare(q){let st=db.prepare(q);return {first:()=>st.get(),bind:(...a)=>({first:()=>st.get(...a),run:()=>({meta:st.run(...a)})})}}}
const call=async(cmd={})=>(await worker.fetch(new Request('https://example.org/api/city',{method:'POST',headers:{'X-City':'1'},body:JSON.stringify(cmd)}),{DB})).json()
let s=await call()
assert.equal(s.state.pnj.length,20)
await call({action:'onboarding-start',key:'a'})
assert.ok((await call()).state.missions.flambeau.assigned)
const now=Date.now()
Date.now=()=>now+60000
s=await call()
assert.ok(s.report)
assert.ok(s.state.flags.onboarded)
console.log('OK',s.state.time,JSON.stringify(s).length)
db.exec(readFileSync('drizzle/0001_radar.sql','utf8'))
let item={id:'a',geometry:{coordinates:[1,2]},properties:{mag:3,time:1}}
globalThis.fetch=async()=>Response.json({features:[item,item,{}],metadata:{generated:1}})
const radar=async()=> (await worker.fetch(new Request('https://example.org/api/radar'),{DB})).json()
assert.equal((await radar()).count,1)
assert.equal((await radar()).raw,3)
db.exec(readFileSync('drizzle/0002_bay.sql','utf8'))
const bay=async(post)=>worker.fetch(new Request('https://example.org/api/bay',post?{method:'POST',headers:{'x-city':'1'},body:JSON.stringify({rev:0,body:'{}'})}:{}),{DB})
assert.equal((await bay(true)).status,200)
assert.equal((await bay(true)).status,409)
assert.equal((await (await bay()).json()).rev,1)
const probe=async id=>worker.fetch(new Request('https://example.org/api/public-check?id='+id),{DB})
assert.equal((await probe('arbitrary')).status,404)
assert.equal((await probe('salesforce')).status,404)
globalThis.fetch=async url=>{assert.equal(new URL(url).hostname,'api.gleif.org');return Response.json({data:[1]})}
assert.equal((await (await probe('gleif')).json()).json,true)
