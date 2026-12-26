import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
test('Only the archipelago is shipped and stale clients cannot restart the retired simulation',async()=>{
 const DB=openDB()
 const get=path=>worker.fetch(new Request('https://local'+path),{DB})
 for(const path of ['/src/bay.js','/src/main.js','/src/game/sim.js','/src/urban.js','/src/isle.js'])assert.equal((await get(path)).status,404)
  assert.equal((await get('/api/city')).status, 410)
 for(const path of ['/starnet','/openclaw'])assert.equal((await get(path)).status,404)
 const html=await (await get('/')).text()
 assert.match(html,/archipelago.js/)
 assert.match(html,/ville\.js/)
 assert.doesNotMatch(html,/href="\/(starnet|openclaw)"/)
 assert.doesNotMatch(html,/id="(slot|hub|living)"/)
 const code=await (await get('/src/archipelago.js')).text()
 assert.doesNotMatch(code,/staff\/pulse|slot=new|\/api\/city/)
 assert.equal(DB.prepare('select count(*) n from staff_journal').first().n,0)
})
test('Recent receipts are read-only and limited to the last 12 cycles',async()=>{
 const DB=openDB()
 for(let i=1;i<=15;i++)DB.prepare('INSERT INTO staff_journal VALUES(?,?,?)').bind('atlas-it-1',i,JSON.stringify({delta:i,errors:0,agents:[{name:'private'}]})).run()
 const res=await worker.fetch(new Request('https://local/api/staff/outputs?trend=1'),{DB})
 const rows=await res.json()
 assert.equal(rows.length,12)
 assert.deepEqual(rows[0],{cycle:15,at:null,delta:15,errors:0})
 assert.equal(rows.at(-1).cycle,4)
 assert.equal(DB.prepare('select count(*) n from staff_journal').first().n,15)
})
test('Le compteur de la carte vient des personnages réels de ville_personnages',async()=>{
 const DB=openDB()
 const get=p=>worker.fetch(new Request('https://local'+p),{DB})
 const list=await (await get('/api/ville/personnages')).json()
 const count=DB.prepare('SELECT COUNT(*) n FROM ville_personnages').first().n
 assert.equal(list.personnages.length,count)
 const feed=await (await get('/src/feed.js')).text()
 assert.match(feed,/\/api\/ville\/personnages/)
 assert.match(feed,/staff\.personnages=real/)
 assert.match(feed,/staff\.agents=\[\]/)
 const arch=await (await get('/src/archipelago.js')).text()
 assert.match(arch,/\$\{citizens\.length-robots\} agents/)
 assert.match(arch,/Life\.population\(feed\.staff,rosterCache\)/)
})
