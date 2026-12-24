import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import assert from 'node:assert/strict'
import test from 'node:test'
test('authenticated desk relay, one claim, return and expiry',async()=>{
 const DB=openDB(),env={DB,IDLE_RELAY_KEY:crypto.randomUUID()}
 const ask=(path,body,key)=>worker.fetch(new Request('https://local/api/staff/'+path,body?{method:'POST',headers:{'x-city':'1','x-idle-key':key||''},body:JSON.stringify(body)}:{}),env)
 const send=async body=>(await ask('relay',body,env.IDLE_RELAY_KEY)).json()
 assert.equal((await ask('relay',{})).status,403)
 assert.equal((await (await ask('runtime')).json()).chat,false)
 await send({})
 const state=await (await ask('runtime')).json()
 assert.equal(state.chat,true)
 const result=ask('desk?agent=1',{action:'ask',text:'test'})
 await new Promise(r=>setTimeout(r,100))
 const {tasks}=await send({})
 assert.equal(tasks.length,1)
 assert.equal(tasks[0].kind,'chat')
 assert.equal((await send({})).tasks.length,0)
 await send({id:tasks[0].id,result:{ok:true,value:{text:'ok'}}})
 assert.equal((await result).status,200)
 DB.prepare('UPDATE idle_relay SET until_ms=0').run()
 assert.equal((await (await ask('runtime')).json()).browser,false)
 assert.equal(DB.prepare('SELECT count(*) n FROM staff_state').first().n,0)
})
