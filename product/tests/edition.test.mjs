import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {library} from '../store.mjs'
import {createCity,snapshot,action,execute,recover} from '../core.mjs'
import {checkEndpoint,complete} from '../providers.mjs'
import {start} from '../server.mjs'
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'city-'))
 const lib=library(root)
 t.after(()=>{lib.close();rmSync(root,{recursive:true,force:true})})
 const a=lib.city(createCity(lib,{name:'Lagune',goal:'Gérer les locations'}))
 const b=lib.city(createCity(lib,{name:'École',goal:'Suivre les inscriptions'}))
 return {a,b,lib,root}
}
async function serve(t,fn){
 const server=createServer(async(req,res)=>{
  let raw=''
  for await(const x of req)raw+=x
  const reply=fn(req,raw&&JSON.parse(raw))
  if(reply.redirect)return res.writeHead(302,{location:reply.redirect}).end()
  res.setHeader('content-type','application/json');res.end(JSON.stringify(reply))
 }).listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 return 'http://127.0.0.1:'+server.address().port
}
const role={action:'agent',name:'Béa',office:'Accueil',mission:'Réservations'}
const job=(i,model)=>({action:'submit',task:'Combien de places ?',id:randomUUID(),agent:i,model})
test('Two independent cities, keys encrypted, IDs cannot cross',async t=>{
 const {a,b,root}=fixture(t)
 assert.deepEqual(snapshot(a).agents,[])
 const key=randomUUID()
 const {id}=await action(a,{action:'connect',protocol:'openai',endpoint:'https://example.org/chat',model:'local',key,label:'A'})
 const {i}=await action(a,role)
 await action(b,role)
 assert.equal(snapshot(b).links.length,0)
 assert.ok(!JSON.stringify(snapshot(a)).includes(key))
 a.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
 assert.ok(!readFileSync(join(root,a.id+'.sqlite')).includes(key))
 await assert.rejects(action(b,job(i,id)))
 assert.equal(a.unlock(a.get('SELECT * FROM links')).key,key)
})
test('Three model wire formats, no redirects, host restrictions',async t=>{
 const host=await serve(t,(req,data)=>{
  if(req.url==='/redirect')return {redirect:'/bad'}
  if(req.url==='/messages'&&req.headers['x-api-key']==='aaa'&&data.system)return {content:[{text:'anthropic'}]}
  if(req.url==='/models/abc:generateContent'&&req.headers['x-goog-api-key']==='aaa'&&data.contents)return {candidates:[{content:{parts:[{text:'gemini'}]}}]}
  if(req.headers.authorization==='Bearer aaa'&&data.messages)return {choices:[{message:{content:'openai'}}]}
  return {}
 })
 for(const [protocol,route] of [['openai','/chat'],['anthropic','/messages'],['gemini','/models']]){
  assert.equal(await complete({protocol,endpoint:host+route,key:'aaa',model:'abc'},'role','hello',[host]),protocol)
 }
 for(const u of [host,'http://example.org','https://169.254.169.254/path','https://user:pass@example.org','https://example.org/?token=x'])assert.throws(()=>checkEndpoint(u))
 await assert.rejects(complete({protocol:'openai',endpoint:host+'/redirect',model:'a'},'role','hello',[host]))
})
test('Grant, propose, approve once, observe, synthesize and review',async t=>{
 const {a}=fixture(t)
 let calls=0
 const host=await serve(t,(req,data)=>{
  if(req.url==='/stock'){calls++;assert.equal(req.headers.authorization,'Bearer data-key');return {places:7}}
  assert.equal(req.headers.authorization,'Bearer model-key')
  const info=JSON.parse(data.messages[1].content)
  const content=info.tools?JSON.stringify({id:info.tools[0].id,name:'read',args:{}}):info.result?'Relu':JSON.parse(info.observation).places+' places'
  return {choices:[{message:{content}}]}
 })
 const connect=(protocol,path,key)=>action(a,{action:'connect',protocol,endpoint:host+path,label:protocol,model:'x',key},[host])
 const model=await connect('openai','/chat','model-key'),src=await connect('get','/stock','data-key')
 const {i}=await action(a,{...role,permissions:[{id:src.id,name:'read'}]})
 const reviewer=await action(a,{...role,name:'Alex'})
 const j={...job(i,model.id),reviewer:reviewer.i}
 await action(a,j);await action(a,j)
 assert.equal(await execute(a,[host]),false)
 await action(a,{action:"sleep",sleeping:false})
 await execute(a,[host])
 const current=()=>snapshot(a).jobs[0]
 assert.equal(current().status,'approval')
 assert.equal(calls,0)
 const approve={action:'approve',id:j.id,ticket:current().proposal.ticket}
 await action(a,approve)
 await assert.rejects(action(a,approve))
 for(let k=0;k<3;k++)await execute(a,[host])
 assert.equal(current().status,'done')
 assert.equal(current().result,'7 places')
 assert.equal(current().proof.resultSha256.length,64)
 assert.equal(current().review,'Relu')
 assert.equal(calls,1)
 assert.equal(snapshot(a).jobs.length,1)
 const j2=job(i,model.id)
 await action(a,j2);await execute(a,[host])
 await action(a,{...role,i,permissions:[]})
 await assert.rejects(action(a,{action:'approve',id:j2.id,ticket:current().proposal.ticket}))
 assert.equal(calls,1)
})
test('Interrupted tool calls are never replayed automatically',async t=>{
 const {a}=fixture(t)
 a.run("INSERT INTO jobs(id,status) VALUES('x','calling')")
 recover(a)
 assert.equal(snapshot(a).jobs[0].status,'uncertain')
 assert.equal(await execute(a),false)
})
test('Simulation slots and browser guard',async t=>{
 const root=mkdtempSync(join(tmpdir(),'city-http-'))
 const app=start({root,port:0,run:false})
 await once(app,'listening')
 t.after(()=>{app.close();rmSync(root,{recursive:true,force:true})})
 const host='http://127.0.0.1:'+app.address().port
 const api=(path,data,origin=host)=>fetch(host+path,data?{method:'POST',headers:{'x-idle':1,'content-type':'application/json',origin},body:JSON.stringify(data)}:{})
 assert.equal((await api('/cities',{},'https://other')).status,403)
 const make=async name=>(await (await api('/cities',{name,goal:'test'})).json()).id
 const a=await make('A'),b=await make('B')
 const save={body:JSON.stringify({tiles:Array(900).fill(0)}),rev:0}
 assert.equal((await api('/map?id='+a,save)).status,200)
 assert.equal((await api('/map?id='+a,save)).status,409)
 assert.equal(await (await api('/map?id='+b)).json(),null)
 assert.equal((await api('/data/profiles.json')).status,404)
})
test('Portable city configuration copies roles but excludes access and work',async t=>{
 const {lib,a}=fixture(t)
 const {id}=await action(a,{action:'connect',label:'Private',protocol:'get',key:'private-long-key',endpoint:'https://example.org/api'})
 await action(a,{...role,permissions:[{id,name:'read'}]})
 const template=await action(a,{action:'blueprint'})
 assert.equal(JSON.stringify(template).includes('example.org'),false)
 const clone=lib.city(createCity(lib,{...template,name:'Copie'}))
 assert.equal(snapshot(clone).agents[0].office,'Accueil')
 assert.deepEqual(snapshot(clone).agents[0].permissions,[])
 assert.deepEqual(snapshot(clone).links,[])
 assert.deepEqual(snapshot(clone).jobs,[])
})
