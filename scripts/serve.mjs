import {publicDecision} from './public-model.mjs'
import {localModel} from './brain.mjs'
import http from 'node:http'
import worker from '../dist/server/index.js'
import {openDB} from './db.mjs'
const AGENTS={local:process.env.IDLE_BRAIN==="codex"?localModel:null,writer:process.env.SEXTANT_TOKEN,url:process.env.IDLE_CHAT_URL,model:process.env.IDLE_MODEL,key:process.env.IDLE_CHAT_KEY}
if(!AGENTS.url && !AGENTS.local && !process.env.IDLE_MODEL){
 AGENTS.publicDecision=publicDecision
 AGENTS.turns=3
}
const DB=openDB('.idle.sqlite')
http.createServer(async(req,res)=>{
 try{
  const request=new Request('http://localhost'+req.url,{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half'})
  const result=await worker.fetch(request,{DB,AGENTS})
  res.writeHead(result.status,Object.fromEntries(result.headers))
  res.end(Buffer.from(await result.arrayBuffer()))
 }catch{res.writeHead(500);res.end()}
}).listen(Number(process.env.PORT)||3000,'127.0.0.1')
