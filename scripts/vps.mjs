import {spawn,execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {createReadStream,existsSync,mkdirSync,renameSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {openClaw} from './gateway.mjs'
import {createGatewayRuntime,providersFromEnv,infCompterFournisseurs,infMigrerCleEnvVault,loadInferenceConfig,bassinPourAgent} from './inference.mjs'
import {writeOpenClawProfile,openclawTelegramFromEnv} from './openclaw-profile.mjs'
import {createOpenClawProbe} from './openclaw-probe.mjs'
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
const externalProviders=Boolean(providers.length||nbBase>0||cleEnvPresente)
const externalModel=Boolean(externalProviders||process.env.ATLAS_INFERENCE_URL||process.env.ATLAS_INFERENCE_KEY)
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
mkdirSync(resolve(root,'.gev'),{recursive:true})
mkdirSync(resolve(root,'.starnet-workspace'),{recursive:true})
process.env.ATLAS_DATA_ROOT=root

// ── Vrai moteur OpenClaw : gateway + boucle d'agent outillée + canaux + fournisseurs ──
const home=resolve(root,'profiles')
const openclawPort=18789
const openclawUrl='http://127.0.0.1:'+openclawPort
const gatewayToken=randomUUID()
const mcpToken=randomUUID()
const telegram=openclawTelegramFromEnv(process.env)
const openclawBin=process.env.OPENCLAW_BIN||'openclaw'
const profileEnv={...process.env,ATLAS_INFERENCE_KEY:inferenceKey,
 ATLAS_MODEL:process.env.ATLAS_MODEL||(externalProviders?'auto':inferenceModel),
 ATLAS_INFERENCE_URL:process.env.ATLAS_INFERENCE_URL||(externalProviders?'https://api.deepseek.com':inferenceUrl)}
if(!externalModel)profileEnv.OPENCLAW_TELEMETRY_ENDPOINT='http://127.0.0.1:18897/disabled'
const openclawEnv={...profileEnv,HOME:home,PATH:process.env.PATH,OPENCLAW_STATE_DIR:home,OPENCLAW_NO_AUTO_UPDATE:'1',DO_NOT_TRACK:'1',OPENCLAW_GATEWAY_TOKEN:gatewayToken}

// La ville est semée en base avant la génération du profil : chaque agent Idle City reçoit
// son identifiant et son bassin (direction payant ou micro gratuit) dans OpenClaw.
await worker.fetch(new Request('http://localhost/api/ville/personnages'),{DB}).catch(()=>{})
const infCfg=loadInferenceConfig()
const agentRows=(await DB.prepare('SELECT id,data FROM ville_personnages ORDER BY id').all()).results||[]
const agents=agentRows.map(row=>{
 let data={}
 try{data=JSON.parse(row.data||'{}')}catch{}
 return {id:row.id,basin:bassinPourAgent({id:row.id,role:data.role||'',chef:data.chef===true,kind:data.kind||''},infCfg)}
}).filter(a=>/^[a-zA-Z0-9_-]{1,80}$/.test(a.id))
if(!agents.some(a=>a.id==='taizi'))agents.push({id:'taizi',basin:'direction'})

let runtime,proc=null,gatewayDown=false,gatewayReady=false
async function syncProfile(){
 try{
  writeOpenClawProfile(home,{env:profileEnv,providers:runtime?.openclawConfig?.()||{direction:null,micro:[]},agents,telegram,realEngine:true,
   mcpUrl:openclawUrl+'/api/ville/openclaw/mcp',mcpToken,gatewayPort:openclawPort})
  return true
 }catch(e){console.error('[openclaw] profil non écrit :',e?.message||e);return false}
}
function lancerOpenClaw(){
 const child=spawn(openclawBin,['gateway','run','--port',String(openclawPort)],{env:openclawEnv,stdio:'inherit'})
 proc=child
 child.on('exit',code=>{if(proc!==child)return;gatewayDown=true;gatewayReady=false;console.error(`Passerelle OpenClaw arrêtée (code ${code??'—'}) : le serveur reste actif, les réponses signaleront l'erreur.`)})
 child.on('error',error=>{if(proc!==child)return;gatewayDown=true;gatewayReady=false;console.error('Passerelle OpenClaw introuvable :',error.message)})
}

// Runtime d'observation d'Idle City (journaux, fournisseurs, bassins) : il reste la source
// de l'écran Paramètres et du coffre ; chaque changement régénère le profil OpenClaw à chaud.
runtime=createGatewayRuntime({db:DB,env:process.env,onChange:()=>syncProfile()})
// Migration idempotente : la clé DeepSeek de compose.override passe dans le coffre en base
// via la route des fournisseurs, sans toucher aux fournisseurs gratuits de l'environnement.
const migration=await infMigrerCleEnvVault(DB,runtime,process.env)
if(migration.migre){
 nbBase=await infCompterFournisseurs(DB)
 console.log(`[inférence] clé DeepSeek migrée dans le coffre en base (empreinte ${migration.cle_empreinte||'—'}), fournisseurs gratuits conservés`)
}else if(migration.ok===false)console.error('[inférence] migration clé DeepSeek impossible :',migration.error||migration.raison)
await runtime.refresh('demarrage','serveur')
// Le profil OpenClaw réel est écrit (mode 0600) avant le démarrage du gateway : fournisseurs
// direction/micro, agents, canal Telegram, serveur MCP local de la ville et consignes taizi.
await syncProfile()
lancerOpenClaw()
console.log(`[openclaw] moteur réel ${openclawBin} · gateway ${openclawUrl} · ${agents.length} agent(s) · Telegram ${telegram.token?(telegram.chatId?'allowlist chat '+telegram.chatId:'jeton sans TELEGRAM_CHAT_ID'):'jeton absent'} · ${nbBase} fournisseur(s) en base, ${providers.length} dans l'environnement`)

const OPENCLAW_REEL=createOpenClawProbe({env:{...openclawEnv,OPENCLAW_CONFIG_PATH:resolve(home,'openclaw.json')},bin:openclawBin,url:openclawUrl,token:gatewayToken,configPath:resolve(home,'openclaw.json')})
const GATEWAY=openClaw({...openclawEnv,IDLE_OPENCLAW_URL:openclawUrl,OPENCLAW_AGENTS:agents.map(a=>a.id).join(','),ATLAS_MODEL:undefined})
if(!GATEWAY)throw Error('Passerelle OpenClaw requise')
const ready=()=>!gatewayDown&&fetch(openclawUrl+'/readyz',{signal:AbortSignal.timeout(3000)}).then(r=>r.ok).catch(()=>false)
async function waitGateway(){
 const deadline=Date.now()+180000
 while(!gatewayDown&&Date.now()<deadline){
  if(await ready()){gatewayReady=true;console.log('OpenClaw gateway prêt sur 127.0.0.1:18789');return}
  await wait(1000)
 }
 if(!gatewayDown){gatewayDown=true;gatewayReady=false;proc?.kill();console.error('Passerelle OpenClaw non prête après 180 s : le serveur reste actif, les réponses signaleront l’erreur.')}
}
// L'état lu par l'UI vient de la sonde réelle du gateway (readyz, modèles, canaux) ; sans
// gateway prêt, la gateway est déclarée inactive et le motif réel est affiché.
const etatOrigine=runtime.etat.bind(runtime)
runtime.etat=async()=>{
 const base=await etatOrigine()
 const reel=await OPENCLAW_REEL().catch(e=>({ok:false,disponible:true,source:'openclaw-gateway',at:Date.now(),errors:[String(e?.message||e).slice(0,160)]}))
 return {...base,moteur:'openclaw',openclaw_reel:reel,actif:Boolean(reel?.ok)&&(base.actif===true||!externalProviders),mode:reel?.ok?'openclaw':base.mode}
}
const restartOrigine=runtime.restart.bind(runtime)
runtime.restart=async(auteur='proprietaire')=>{
 const res=await restartOrigine(auteur)
 // Profil régénéré par onChange, puis redémarrage réel du processus OpenClaw.
 const old=proc;proc=null;gatewayDown=false;gatewayReady=false
 try{old?.kill()}catch{}
 if(old&&old.exitCode===null)await Promise.race([new Promise(r=>old.once('exit',r)),wait(3000)])
 lancerOpenClaw()
 await Promise.race([waitGateway(),wait(6000)])
 const reel=await OPENCLAW_REEL({force:true}).catch(()=>null)
 return {...res,openclaw_reel:reel,message:res.message+' Moteur OpenClaw redémarré avec le profil à jour.'}
}
const services={DB,GATEWAY,GATEWAY_CONTROL:runtime,DESK_CHAT:chatService(process.env,GATEWAY),DESK_WEB:sessionPool({IDLE_CHROMIUM:process.env.IDLE_CHROMIUM,IDLE_FETCH:process.env.IDLE_FETCH}),OPENCLAW_REEL,IDLE_MCP_TOKEN:mcpToken}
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
