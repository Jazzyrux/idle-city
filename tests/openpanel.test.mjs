import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import assert from 'node:assert/strict'
import test from 'node:test'
test('OpenClaw • présence du relais, veille et envoi unique',async()=>{
 const DB=openDB(),env={DB,IDLE_RELAY_KEY:crypto.randomUUID(),DESK_CHAT:()=>{throw Error('Aucun repli')}}
 const call=(path,payload)=>worker.fetch(new Request('https://local/api/staff/'+path,payload?{method:'POST',headers:{'x-city':'1',...(path==='relay'?{'x-idle-key':env.IDLE_RELAY_KEY}:{})},body:JSON.stringify(payload)}:{}),env)
 const data={requireOpenClaw:true,action:'ask',text:'Question test',requestId:crypto.randomUUID()}
 const desk=()=>call('desk?agent=1',data)
 assert.equal((await (await call('runtime')).json()).relayOnline,false)
 assert.equal((await desk()).status,503)
 await call('relay',{})
 assert.equal((await (await call('runtime')).json()).relayOnline,true)
 DB.prepare("INSERT INTO staff_state(mission,until_ms) VALUES('atlas-it-1',?)").bind(Date.now()+60000).run()
 assert.equal((await desk()).status,423)
 assert.equal(DB.prepare('SELECT count(*) n FROM desk_messages').first().n,0)
 DB.prepare('UPDATE staff_state SET until_ms=0').run()
 const first=desk()
 await new Promise(r=>setTimeout(r,100))
 const {tasks}=await (await call('relay',{})).json()
 assert.deepEqual(tasks.map(t=>[t.i,t.kind]),[[1,'chat']])
 await call('relay',{id:tasks[0].id,result:{ok:true,value:{text:'Réponse test'}}})
 assert.equal((await first).status,200)
 assert.deepEqual(await (await desk()).json(),{duplicate:true})
 assert.deepEqual((await (await call('desk?agent=1')).json()).messages.map(m=>m.kind),['ask','Réponse'])
 assert.equal(DB.prepare('SELECT count(*) n FROM idle_relay WHERE request IS NOT NULL').first().n,0)
})
