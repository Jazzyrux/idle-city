import {createHash} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
function setup(path=':memory:'){
 const env={DB:openDB(path),WORK_RUNNER:true}
 const api=(d,origin='http://local')=>worker.fetch(new Request('http://local/api/work',d?{method:'POST',headers:{'x-city':'1',origin},body:JSON.stringify(d)}:{}),env)
 const read=async()=>(await (await api()).json()).items[0]
 const submit={action:'submit',kind:'health',query:'',id:crypto.randomUUID()}
 const tick=()=>worker.workTick(env)
 return {env,api,read,submit,tick}
}
test('Single admission, bounded choices and independent health totals',async()=>{
 const {env,api,read,submit,tick}=setup()
 assert.equal((await api(submit,'https://other')).status,403)
 assert.equal((await api({...submit,query:'21'})).status,400)
 await api(submit)
 assert.equal((await (await api(submit)).json()).duplicate,true)
 assert.equal((await api({...submit,query:'01'})).status,409)
 await Promise.all([tick(),tick()])
 assert.equal((await read()).step,1)
 await tick();await tick();await tick()
 const w=await read()
 assert.equal(w.status,'done')
 assert.equal(new Set(w.history.map(x=>x.agent)).size,4)
 assert.equal(w.history[0].proof.excluded,11)
 assert.equal(w.history[1].table.length,20)
 assert.deepEqual([1,2,3].map(i=>w.history[1].table.reduce((sum,r)=>sum+r[i],0)),[18933,7116,6938])
 assert.equal(env.DB.prepare('SELECT count(*) n FROM staff_state').first().n,0)
 assert.equal((await api({...submit,action:'cancel'})).status,409)
})
test('Restart after a lost lease preserves complete stages',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'idle-test-')),path=join(dir,'db')
 try{
  let {api,submit,tick,env}=setup(path)
  await api(submit);await tick()
  env.DB.prepare("UPDATE city_work SET status='running',token='stale',expires=1").run()
  const fresh=setup(path)
  await fresh.tick()
  assert.equal((await fresh.read()).step,2)
  assert.equal((await fresh.read()).history.length,2)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('Corrupt analytical table is blocked and can restart from evidence',async()=>{
 const {env,api,submit,tick,read}=setup()
 await api(submit);await tick();await tick()
 env.DB.prepare("UPDATE city_work SET history=json_set(history,'$[1].table[0][1]',-100)").run()
 await tick()
 assert.equal((await read()).status,'blocked')
 await api({...submit,action:'restart'})
 assert.equal((await read()).step,0)
})
test('Local directory change blocks delivery, resume with restored input',async()=>{
 const {env,api,submit,tick,read}=setup()
 const db=env.DB
 const input=JSON.stringify({results:[{siren:'123',nom_complet:'Exemple'}]})
 db.prepare("INSERT INTO observations(source,at,digest,endpoint,payload) VALUES('annuaire',1,?,'https://example.com',?)").bind(createHash('sha256').update(input).digest('hex'),input).run()
 await api({...submit,kind:'companies'})
 await tick()
 db.prepare("UPDATE observations SET payload=replace(payload,'Exemple','Autre')").run()
 await tick()
 assert.equal((await read()).status,'blocked')
 db.prepare("UPDATE observations SET payload=?").bind(input).run()
 await api({...submit,action:'resume'})
 await tick();await tick();await tick()
 assert.equal((await read()).status,'done')
})
test('Cancellation during inference prevents late publication',async()=>{
 const {env,api,submit,tick,read}=setup()
 const gate=Promise.withResolvers(),started=Promise.withResolvers()
 env.GATEWAY=async()=>{started.resolve();await gate.promise;return Response.json({choices:[{message:{content:'{"axis":2}'}}]})}
 await api({...submit,ai:true})
 const running=tick()
 await started.promise
 await api({...submit,action:'cancel'});gate.resolve();await running
 assert.equal((await read()).status,'cancelled')
 assert.equal((await read()).history.length,0)
})
test('AI selects an allowed metric and cannot edit the table',async()=>{
 const {env,api,submit,tick,read}=setup()
 env.GATEWAY=async()=>Response.json({choices:[{message:{content:'{"axis":2}'}}]})
 env.DESK_CHAT=async()=>({text:'Commentaire séparé'})
 await api({...submit,ai:true});for(let i=0;i<4;i++)await tick()
 const w=await read()
 assert.equal(w.history[0].metric,'Communes')
 assert.equal(w.history[3].note,null)
 assert.ok(w.history[2].verified)
})
