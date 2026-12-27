import {spawn,execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {createReadStream,existsSync,mkdirSync,renameSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {openClaw} from './gateway.mjs'
import {chatService,sessionPool} from './desk.mjs'
import {openDB} from './db.mjs'
import http from 'node:http'
import worker from '../dist/server/index.js'

const root=resolve(process.env.ATLAS_DATA||'/data')
mkdirSync(root,{recursive:true})
const file=process.env.IDLE_GGUF||resolve(root,'ministral-8b.gguf')
async function verify(path){
 const hash=createHash('sha256')
 for await(const bytes of createReadStream(path))hash.update(bytes)
 if(hash.digest('hex')!=='5dbc3647eb563b9f8d3c70ec3d906cce84b86bb35c5e0b8a36e7df3937ab7174')throw Error('Model checksum mismatch')
}
if(!process.env.IDLE_GGUF){
 if(!existsSync(file)){
  console.log('Downloading Ministral 8B once into persistent storage')
  execFileSync('curl',['--fail','--location','--proto','=https','--retry','4','--output',file+'.part','https://huggingface.co/unsloth/Ministral-3-8B-Instruct-2512-GGUF/resolve/3731507ec3e867db16d620f73e14d689125758f4/Ministral-3-8B-Instruct-2512-Q4_K_M.gguf'],{stdio:'inherit'})
  await verify(file+'.part')
  renameSync(file+'.part',file)
 }else await verify(file)
}
process.env.IDLE_GGUF=file
await import('./idle-inference.mjs')
const home=resolve(root,'profiles')
const env={HOME:home,PATH:process.env.PATH,OPENCLAW_STATE_DIR:home,OPENCLAW_NO_AUTO_UPDATE:'1',DO_NOT_TRACK:'1',OPENCLAW_TELEMETRY_ENDPOINT:'http://127.0.0.1:18897/disabled',OPENCLAW_GATEWAY_TOKEN:randomUUID(),ATLAS_INFERENCE_KEY:'local',ATLAS_MODEL:'auto',ATLAS_INFERENCE_URL:'http://127.0.0.1:18897/v1',IDLE_OPENCLAW_URL:'http://127.0.0.1:18789'}
if(!existsSync(resolve(home,'openclaw.json')))execFileSync(process.execPath,['scripts/openclaw-profile.mjs',home],{env,stdio:'inherit'})
const proc=spawn(process.env.OPENCLAW_BIN||'openclaw',['gateway','run','--port','18789'],{env,stdio:'inherit'})
proc.on('exit',()=>process.exit(1))
const ready=()=>fetch(env.IDLE_OPENCLAW_URL+'/readyz',{signal:AbortSignal.timeout(3000)}).then(r=>r.ok).catch(()=>false)
const deadline=Date.now()+180000
while(!await ready()){
 if(Date.now()>deadline){proc.kill();throw Error('Startup timeout')}
 await wait(1000)
}
const GATEWAY=openClaw(env)
if(!GATEWAY)throw Error('Local gateway required')
mkdirSync(resolve(root,'.gev'),{recursive:true})
mkdirSync(resolve(root,'.starnet-workspace'),{recursive:true})
process.env.ATLAS_DATA_ROOT=root
const DB=openDB(resolve(root,'city.sqlite'))
const services={DB,GATEWAY,DESK_CHAT:chatService({},GATEWAY),DESK_WEB:sessionPool({IDLE_CHROMIUM:process.env.IDLE_CHROMIUM,IDLE_FETCH:process.env.IDLE_FETCH})}
const request=(path,options)=>worker.fetch(new Request('http://localhost'+path,options),services)
// Le proxy local réécrit Host en boucle locale ; son origine est acceptée soit
// telle quelle (http://<host>), soit l'origine publique qu'il annonce dans
// X-Forwarded-Host. Toute autre origine est refusée.
function origineAutorisee(req,host){
 if(!req.headers.origin)return true
 if(req.headers.origin==='http://'+host)return true
 if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))return false
 try{
  const u=new URL(req.headers.origin)
  if(u.protocol!=='http:'&&u.protocol!=='https:')return false
  const fwd=String(req.headers['x-forwarded-host']||'').split(',')[0].trim()
  return Boolean(fwd)&&u.host===fwd
 }catch{return false}
}
await request('/api/ville/personnages').catch(()=>{})
await request('/api/starnet/status').catch(()=>{})
const server=http.createServer(async(req,res)=>{
 try{
  const host=req.headers.host
  if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)||!req.url.startsWith('/')||req.url.startsWith('//'))return res.writeHead(403).end()
  if(!origineAutorisee(req,host))return res.writeHead(403).end()
  if(req.headers['sec-fetch-site']==='cross-site')return res.writeHead(403).end()
  if(req.url==='/healthz')return res.writeHead(await ready()?200:503).end()
  const r=await worker.fetch(new Request('http://'+host+req.url,{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half'}),services)
  res.writeHead(r.status,{...Object.fromEntries(r.headers),'x-frame-options':'DENY'})
  res.end(Buffer.from(await r.arrayBuffer()))
 }catch{res.writeHead(500).end()}
})
server.listen(3000,process.env.ATLAS_BIND||'127.0.0.1',()=>console.log('ATLAS READY'))
let waking=false
setInterval(async()=>{
 if(waking)return
 waking=true
 try{await request('/api/ville/wake',{method:'POST',headers:{'x-city':'1'}})}catch{}finally{waking=false}
},60000)
// Cycle autonome Édict dans le processus de la ville : les agents travaillent seuls, en continu.
// Après un cycle qui a livré du travail neuf (zone/thème découvert), le suivant part plus tôt
// (15 s au plus vite) pour que le flux reste lisible sans attendre une minute par livraison ;
// un cycle sans rien de neuf garde le rythme normal.
let cycling=false,cycleTimer=null
const cycleMs=Math.max(15000,Number(process.env.EDICT_CYCLE_MS)||60000)
async function edictCycle(){
 if(cycling)return
 cycling=true
 let nextMs=cycleMs
 try{
  const r=await request('/api/ville/edict/cycle',{method:'POST',headers:{'x-city':'1','content-type':'application/json'},body:'{}'})
  const out=await r.json().catch(()=>null)
  if(out&&out.nothing===false&&(out.livraisons?.length||0)>0)nextMs=Math.min(cycleMs,15000)
 }catch{}finally{cycling=false;clearTimeout(cycleTimer);cycleTimer=setTimeout(edictCycle,nextMs)}
}
cycleTimer=setTimeout(edictCycle,Math.min(8000,cycleMs))
let running=false
if(process.env.ATLAS_AUTO==='1')setInterval(async()=>{
 if(running)return
 running=true
 try{
  const r=await request('/api/staff/pulse',{method:'POST',headers:{'x-city':'1'}})
  const s=await r.json()
  console.log('Cycle',s.cycle??s.status)
 }catch{console.error('Cycle interrupted')}finally{running=false}
},3600000)
let failures=0
setInterval(async()=>{failures=await ready()?0:failures+1;if(failures>=3)proc.kill()},30000)
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{
 server.close()
 await services.DESK_WEB?.stop().catch(()=>{})
 proc.kill()
 process.exit(0)
})
