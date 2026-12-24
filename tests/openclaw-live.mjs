import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {openDB} from '../scripts/db.mjs'
import {chatService} from '../scripts/desk.mjs'
import worker from '../dist/server/index.js'
import {openClaw} from '../scripts/gateway.mjs'
const root=mkdtempSync(join(tmpdir(),'idle-test-'))
let calls=0,toolNames=[]
const model=http.createServer(async(req,res)=>{
 let data=''
 for await(const chunk of req)data+=chunk
 const body=JSON.parse(data)
 toolNames.push(...(body.tools||[]).map(t=>t.function?.name))
 calls++
 const out={id:'chatcmpl-a',created:Math.floor(Date.now()/1000),model:'local',choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'{"text":"ok"}'}}]}
 if(body.stream){
  res.setHeader('Content-Type','text/event-stream')
  out.object='chat.completion.chunk'
  out.choices[0].delta=out.choices[0].message
  delete out.choices[0].message
  res.end('data: '+JSON.stringify(out)+'\n\ndata: [DONE]\n\n')
 }else res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(out))
})
await new Promise(r=>model.listen(0,'127.0.0.1',r))
const env={PATH:process.env.PATH,HOME:root,OPENCLAW_STATE_DIR:root,ATLAS_INFERENCE_URL:'http://127.0.0.1:'+model.address().port+'/v1',ATLAS_INFERENCE_KEY:'local',OPENCLAW_GATEWAY_TOKEN:crypto.randomUUID(),IDLE_OPENCLAW_URL:'http://127.0.0.1:18977'}
const cli=process.env.OPENCLAW_BIN||'openclaw'
let child
try{
 execFileSync(process.execPath,['scripts/openclaw-profile.mjs',root],{env})
 execFileSync(cli,['config','validate'],{env,stdio:'inherit'})
 child=spawn(cli,['gateway','run','--port','18977'],{env,stdio:'inherit'})
 let ready=false
 for(let i=0;i<140;i++){
  if(child.exitCode!==null)throw Error('Gateway exited')
  if(await fetch(env.IDLE_OPENCLAW_URL+'/readyz').then(r=>r.ok).catch(()=>false)){ready=true;break}
  await delay(500)
 }
 assert.ok(ready,'Gateway not ready')
 const DB=openDB(),GATEWAY=openClaw(env),DESK_CHAT=chatService(env,GATEWAY)
 for(const id of [1,2]){
  const r=await worker.fetch(new Request('http://localhost/api/staff/desk?agent='+id,{method:'POST',headers:{'x-city':'1'},body:JSON.stringify({action:'ask',text:'Test JSON'})}),{DB,GATEWAY,DESK_CHAT})
  assert.equal(r.status,200)
  assert.equal(DB.prepare("SELECT body FROM desk_messages WHERE sender=? AND kind='Réponse'").bind(id).first().body,'ok')
 }
 assert.ok(calls>=2)
 assert.deepEqual(toolNames,[])
 console.log('OpenClaw réel · deux profils · inférence simulée OK')
}finally{
 child?.kill()
 if(child&&child.exitCode===null)await Promise.race([new Promise(r=>child.once('exit',r)),delay(5000)])
 model.close()
 rmSync(root,{recursive:true,force:true})
}
