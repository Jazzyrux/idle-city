import {spawn,execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createReadStream,existsSync,mkdirSync,renameSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {openClaw} from './gateway.mjs'
import {createGatewayRuntime,providersFromEnv,infCompterFournisseurs,infMigrerCleEnvVault} from './inference.mjs'
import {chatService,sessionPool} from './desk.mjs'
import {openDB} from './db.mjs'
import http from 'node:http'
import worker from '../dist/server/index.js'
import {startEdictCycleLoop} from './cycle-loop.mjs'

const root=resolve(process.env.ATLAS_DATA||'/data')
mkdirSync(root,{recursive:true})
const DB=openDB(resolve(root,'city.sqlite'))
// Les fournisseurs et clés peuvent vivre en base (écran Paramètres → Fournisseurs et clés).
// Le modèle distant est lu d'abord en base et dans l'environnement. Le llama local de 18897
// reste le repli quand aucun fournisseur n'est configuré.
const providers=providersFromEnv(process.env)
let nbBase=await infCompterFournisseurs(DB)
const cleEnvPresente=Boolean(String(process.env.DEEPSEEK_API_KEY||'').trim())
const externalModel=Boolean(providers.length||nbBase>0||cleEnvPresente||process.env.ATLAS_INFERENCE_URL||process.env.ATLAS_INFERENCE_KEY)
const inferenceUrl=process.env.ATLAS_INFERENCE_URL||'http://127.0.0.1:18897/v1'
const inferenceModel=process.env.ATLAS_MODEL||'auto'
const inferenceKey=process.env.ATLAS_INFERENCE_KEY||'local'
if(!externalModel){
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
}
const home=resolve(root,'profiles')
const env={HOME:home,PATH:process.env.PATH,OPENCLAW_STATE_DIR:home,OPENCLAW_NO_AUTO_UPDATE:'1',DO_NOT_TRACK:'1',OPENCLAW_GATEWAY_TOKEN:randomUUID(),ATLAS_INFERENCE_KEY:inferenceKey,ATLAS_MODEL:inferenceModel,ATLAS_INFERENCE_URL:inferenceUrl,IDLE_OPENCLAW_URL:'http://127.0.0.1:18789'}
if(!externalModel)env.OPENCLAW_TELEMETRY_ENDPOINT='http://127.0.0.1:18897/disabled'
mkdirSync(resolve(root,'.gev'),{recursive:true})
mkdirSync(resolve(root,'.starnet-workspace'),{recursive:true})
process.env.ATLAS_DATA_ROOT=root
let proc=null,gatewayDown=false,gatewayReady=false
let runtime
if(providers.length||nbBase>0||cleEnvPresente){
 // Rotation automatique entre fournisseurs compatibles OpenAI : fournisseurs en base et/ou
 // dans l'environnement, direction payante et micro gratuit séparés (bassins).
 runtime=createGatewayRuntime({db:DB,env:process.env})
 // Migration idempotente : la clé DeepSeek de compose.override passe dans le coffre en base
 // via la route des fournisseurs, sans toucher aux fournisseurs gratuits de l'environnement.
 const migration=await infMigrerCleEnvVault(DB,runtime,process.env)
 if(migration.migre){
  nbBase=await infCompterFournisseurs(DB)
  console.log(`[inférence] clé DeepSeek migrée dans le coffre en base (empreinte ${migration.cle_empreinte||'—'}), fournisseurs gratuits conservés`)
 }else if(migration.ok===false)console.error('[inférence] migration clé DeepSeek impossible :',migration.error||migration.raison)
 await runtime.refresh('demarrage','serveur')
 gatewayReady=true
 console.log(`[inférence] ${nbBase} fournisseur(s) en base, ${providers.length} dans l'environnement · bassins direction et micro`)
}else{
 // Le profil est régénéré (ou conservé s'il est identique) pour qu'un redéploiement prenne
 // le fournisseur et le modèle de l'environnement, même si un ancien openclaw.json existe.
 execFileSync(process.execPath,[fileURLToPath(new URL('./openclaw-profile.mjs',import.meta.url)),home],{env,stdio:'inherit'})
 proc=spawn(process.env.OPENCLAW_BIN||'openclaw',['gateway','run','--port','18789'],{env,stdio:'inherit'})
 proc.on('exit',code=>{gatewayDown=true;console.error(`Passerelle OpenClaw arrêtée (code ${code ?? '—'}) : le serveur reste actif, les réponses signaleront l'erreur.`)})
 proc.on('error',error=>{gatewayDown=true;console.error('Passerelle OpenClaw introuvable :',error.message)})
 const legacy=openClaw(env)
 if(!legacy)throw Error('Local gateway required')
 runtime=createGatewayRuntime({db:DB,env:process.env,legacy})
 await runtime.refresh('demarrage','serveur')
}
const GATEWAY=runtime.gateway
const ready=()=>(providers.length||nbBase>0||runtime.aDesFournisseurs())?Promise.resolve(true):!gatewayDown&&fetch(env.IDLE_OPENCLAW_URL+'/readyz',{signal:AbortSignal.timeout(3000)}).then(r=>r.ok).catch(()=>false)
async function waitGateway(){
 if(providers.length||nbBase>0||runtime.aDesFournisseurs())return
 const deadline=Date.now()+180000
 while(!gatewayDown&&Date.now()<deadline){
  if(await ready()){gatewayReady=true;console.log('OpenClaw gateway prêt sur 127.0.0.1:18789');return}
  await wait(1000)
 }
 if(!gatewayDown){gatewayDown=true;proc?.kill();console.error('Passerelle OpenClaw non prête après 180 s : le serveur reste actif, les réponses signaleront l’erreur.')}
}
const services={DB,GATEWAY,GATEWAY_CONTROL:runtime,DESK_CHAT:chatService(process.env,GATEWAY),DESK_WEB:sessionPool({IDLE_CHROMIUM:process.env.IDLE_CHROMIUM,IDLE_FETCH:process.env.IDLE_FETCH})}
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
  if(req.url==='/healthz')return res.writeHead(gatewayReady&&await ready()?200:503).end()
  const r=await worker.fetch(new Request('http://'+host+req.url,{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half'}),services)
  res.writeHead(r.status,{...Object.fromEntries(r.headers),'x-frame-options':'DENY'})
  res.end(Buffer.from(await r.arrayBuffer()))
 }catch{res.writeHead(500).end()}
})
server.listen(3000,process.env.ATLAS_BIND||'127.0.0.1',()=>console.log('ATLAS READY'))
void waitGateway()
let waking=false
setInterval(async()=>{
 if(waking)return
 waking=true
 try{await request('/api/ville/wake',{method:'POST',headers:{'x-city':'1'}})}catch{}finally{waking=false}
},60000)
// Cycle autonome Édict dans le processus de la ville : boucle unique et journalisée
// (scripts/cycle-loop.mjs), intervalle court et reprise automatique après redémarrage.
// Le cycle autonome est coupé par défaut : aucun travail ne part tant que le
// propriétaire ne l'a pas demandé explicitement (EDICT_CYCLE_ON=1).
if (process.env.EDICT_CYCLE_ON === '1') startEdictCycleLoop({request})
// La ville STARNET avance côté serveur même sans navigateur ouvert (simulation déterministe, aucun appel d'IA).
if (typeof worker.trumanTick === 'function') setInterval(() => { worker.trumanTick(DB).catch(() => {}) }, 15000)
// Réveils programmés OpenClaw : toutes les 10 s, les routines dues lancent la vraie boucle d'outils et tracent leur passage.
if (typeof worker.openclawRoutinesTick === 'function') { const tick = () => worker.openclawRoutinesTick(DB, services).catch(() => {}); setTimeout(tick, 5000); setInterval(tick, 10000) }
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
setInterval(async()=>{
 if(gatewayDown)return
 failures=await ready()?0:failures+1
 if(failures>=3){gatewayDown=true;gatewayReady=false;proc?.kill();console.error('Passerelle OpenClaw injoignable : le serveur reste actif, les réponses signaleront l’erreur.')}
},30000)
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{
 server.close()
 await services.DESK_WEB?.stop().catch(()=>{})
 proc?.kill()
 process.exit(0)
})
