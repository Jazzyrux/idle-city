import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
const DB=openDB()
const AGENTS={url:'https://model.invalid/chat/completions',model:'test',key:'fixture'}
let region,rows,invalid=false
global.fetch=async(url,options)=>{
 if(String(url)===AGENTS.url){
  assert.equal(options.redirect,'error')
  assert.equal(options.headers.Authorization,'Bearer fixture')
  const {messages}=JSON.parse(options.body)
  const {choices,previous}=JSON.parse(messages[1].content)
  const jarvis=messages[0].content.startsWith('JARVIS')
  if(invalid&&jarvis)assert.equal(previous,5)
  const choice=invalid?999:jarvis?5:(region=choices.at(-1))
  return Response.json({choices:[{message:{content:JSON.stringify({choice})}}]})
 }
 assert.equal(new URL(url).hostname,'www.dati.gov.it')
 rows=Number(new URL(url).searchParams.get('rows'))
 return Response.json({success:true,result:{count:0,results:[]}})
}
const pulse=async()=> (await worker.fetch(new Request('http://localhost/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}}),{DB,AGENTS})).json()
const first=await pulse()
assert.equal(rows,5)
assert.equal(first.slice,Number(region))
assert.ok(!first.queue.regions.includes(region))
assert.equal(first.agents[24].decision.mode,'modèle')
assert.equal(first.agents[25].decision.choice,5)
assert.ok(!JSON.stringify(first).includes('fixture'))
invalid=true
DB.prepare('UPDATE staff_state SET until_ms=0').run()
const second=await pulse()
assert.equal(second.agents[25].decision.mode,'repli local')
assert.equal(rows,20)
assert.equal(second.slice,Number(first.queue.regions[0]))
