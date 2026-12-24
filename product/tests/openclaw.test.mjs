import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {profile,verify} from '../openclaw.mjs'
const key=randomUUID()
const c={key,id:randomUUID(),protocol:'mcp',endpoint:'http://127.0.0.1:3111/mcp',tools:[{name:'count'}]}
test('OpenClaw • profil sans jeton et origines contrôlées',()=>{
 assert.throws(()=>profile(c,[]))
 for(const auth of ['bearer','api-key']){
  const p=profile({...c,auth},['http://127.0.0.1:3111'])
  assert.ok(!JSON.stringify(p).includes(key))
  assert.ok(JSON.stringify(p.config).includes('$'+'{'+p.variable+'}'))
 }
})
async function fixture(t){
 const s=createServer(async(req,res)=>{
  if(req.headers.authorization!=='Bearer '+key||req.method!=='POST')return res.writeHead(403).end()
  let raw=''
  for await(const x of req)raw+=x
  const {id,method}=JSON.parse(raw)
  if(method==='notifications/initialized')return res.writeHead(202).end()
  assert.ok(['initialize','tools/list'].includes(method))
  const result=method==='initialize'?{protocolVersion:'2025-06-18',serverInfo:{name:'test',version:'1'},capabilities:{tools:{}}}:{tools:[{name:'count',inputSchema:{type:'object',properties:{}}}]}
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id,result}))
 }).listen(0,'127.0.0.1')
 await once(s,'listening')
 t.after(()=>s.close())
 const origin='http://127.0.0.1:'+s.address().port
 return [{...c,endpoint:origin+'/mcp'},[origin]]
}
test('MCP sans CLI • pas de faux positif',async t=>{
 const args=await fixture(t)
 assert.deepEqual(await verify(...args,''),{names:['count'],verified:false,changed:false})
 await assert.rejects(verify({...args[0],key:'wrong'},args[1],''),/Vérification impossible/)
})
test('OpenClaw CLI • découverte réelle sans exécution',{skip:!process.env.IDLE_OPENCLAW_CLI},async t=>{
 assert.deepEqual(await verify(...await fixture(t)),{names:['count'],verified:true,changed:false})
})
