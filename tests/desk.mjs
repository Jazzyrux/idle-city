import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import {sessionPool} from '../scripts/desk.mjs'
import worker from '../dist/server/index.js'
const DB=openDB(),env={DB}
const request=(i,p,origin='https://local')=>worker.fetch(new Request('https://local/api/staff/desk?agent='+i,p?{headers:{'x-city':'1',origin},method:'POST',body:JSON.stringify(p)}:{}),env)
const read=async i=>(await request(i)).json()
assert.equal((await request(-1)).status,400)
assert.equal((await request(1,{action:'note',text:'x'},'https://other')).status,403)
assert.equal((await request(1,{action:'ask',text:'x'})).status,503)
assert.equal((await request(1,{action:'web',op:'open'})).status,503)
await request(1,{action:'note',text:'private',sender:24})
assert.equal((await read(1)).messages[0].sender,-1)
assert.equal((await read(2)).messages.length,0)
await request(1,{action:'status',text:'/état'})
assert.equal((await read(1)).messages.at(-1).kind,'État automatique')
const seen=[]
env.DESK_CHAT=async input=>{
 assert.ok(!JSON.stringify(input).includes('private'))
 seen.push(input.agent)
 return input.peers?{text:'test',peer:2}:{text:input.opinion?'synthèse':'avis'}
}
assert.equal((await request(1,{action:'ask',text:'question'})).status,200)
assert.deepEqual(seen,[1,2,1])
assert.deepEqual((await read(2)).messages.map(x=>x.kind),['Consultation','Avis'])
assert.equal((await read(1)).messages.at(-1).body,'synthèse')
assert.equal(DB.prepare('SELECT count(*) n FROM staff_state').first().n,0)
const pool=sessionPool({IDLE_CHROMIUM:'unused'})
for(const url of ['https://localhost','http://www.dati.gov.it','https://www.dati.gov.it@attacker.test','file:///etc/hosts','https://www.dati.gov.it:9999']){
 await assert.rejects(pool.act(1,{op:'open',url}),e=>!e.message)
}
await pool.stop()
console.log('Postes · notes, contexte, avis entre agents, isolation, navigation et lecture sans cycle OK')
env.DESK_CHAT=async()=>({tool:'admin',text:'x'})
assert.equal((await request(1,{action:'ask',text:'x'})).status,502)
const people=(await read(1)).people
let agent
env.DESK_WEB={view:()=>({hosts:['www.dati.gov.it']}),act:async(i,op)=>{
 assert.equal(i,agent)
 assert.equal(op.op,'open')
 return {url:op.url,title:'Dati',excerpt:'page test'}
}}
for(const p of people)if((await read(p.i)).available.includes('browser')){agent=p.i;break}
assert.ok(Number.isInteger(agent))
env.DESK_CHAT=async d=>d.observation?{text:JSON.parse(d.observation).excerpt}:{tool:'browser',url:'https://www.dati.gov.it/',text:'source'}
assert.equal((await request(agent,{action:'ask',text:'page ?'})).status,200)
assert.equal((await read(agent)).messages.at(-1).body,'page test')
console.log('Lecture web simulée et refus des outils non attribués OK')
const saved=await (await request(1,{action:'status',text:'/état'})).json()
assert.ok(Number.isSafeInteger(saved.id)&&saved.id>0)
assert.equal((await read(1)).messages.at(-1).reply,saved.id)
