import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chmodSync,createReadStream,existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {openClaw} from './gateway.mjs'
import {createGatewayRuntime,providersFromEnv,infCompterFournisseurs,infMigrerCleEnvVault,infSynchroniserFournisseursGratuits,loadInferenceConfig,bassinPourAgent} from './inference.mjs'
import {writeOpenClawProfile,openclawTelegramFromEnv,openclawVilleMcpUrl} from './openclaw-profile.mjs'
import {createOpenClawProbe} from './openclaw-probe.mjs'
import {createOpenClawSupervisor} from './openclaw-supervisor.mjs'
import {chatService,sessionPool} from './desk.mjs'
import {openDB} from './db.mjs'
import http from 'node:http'
import worker from '../dist/server/index.js'
import {startEdictCycleLoop} from './cycle-loop.mjs'

// Agents réels lus en base à chaque génération de profil : modèle par agent (personnage.model)
// et fournisseur primaire par agent (ville_inference_agents_primaires) sont ainsi répercutés.
export async function agentsProfil(DB,infCfg){
 const agentRows=(await DB.prepare('SELECT id,data FROM ville_personnages ORDER BY id').all()).results||[]
 let primaires=new Map(),typesFournisseurs=new Map()
 try{
  const rows=(await DB.prepare('SELECT agent,fournisseur,modele FROM ville_inference_agents_primaires').all()).results||[]
  primaires=new Map(rows.map(r=>[r.agent,r]))
 }catch{}
 try{
  const rows=(await DB.prepare('SELECT slug,type FROM ville_inference_fournisseurs').all()).results||[]
  typesFournisseurs=new Map(rows.map(r=>[String(r.slug||'').toLowerCase(),String(r.type||'')]))
 }catch{}
 const liste=agentRows.map(row=>{
  let data={}
  try{data=JSON.parse(row.data||'{}')}catch{}
  const bassin=bassinPourAgent({id:row.id,role:data.role||'',chef:data.chef===true,kind:data.kind||'',bassin:data.bassin},infCfg)
  const primBrut=primaires.get(row.id)||null
  const typePrim=primBrut?typesFournisseurs.get(String(primBrut.fournisseur||'').toLowerCase())||null:null
  // Un primaire d'un autre bassin (ex. payant resté sur un agent micro) est ignoré :
  // le micro reste sur les gratuits, la direction sur le payant.
  const incompatible=(bassin==='micro'&&typePrim==='payant')||(bassin==='direction'&&typePrim==='gratuit')
  const prim=incompatible?null:primBrut
  const modele=String(prim?.modele||data.model||'').trim()
  const outils=Array.isArray(data.outils)?data.outils.filter(x=>typeof x==='string'&&x):[]
  return {id:row.id,bassin,fournisseur:prim?.fournisseur||null,...(modele&&modele!=='auto'?{modele}:{}),...(outils.length?{outils}:{})}
 }).filter(a=>/^[a-zA-Z0-9_-]{1,80}$/.test(a.id))
 if(!liste.some(a=>a.id==='taizi'))liste.push({id:'taizi',bassin:'direction'})
 return liste
}

async function demarrer(){
const root=resolve(process.env.ATLAS_DATA||'/data')
// Home par défaut du conteneur (utilisateur node) avant de le remplacer pour OpenClaw :
// le CLI `openclaw channels status --json` lancé sans variables lit ce chemin.
const cliHome=process.env.HOME||'/home/node'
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
mkdirSync(home,{recursive:true,mode:0o700})
const openclawPort=18789
const openclawUrl='http://127.0.0.1:'+openclawPort
// Le serveur HTTP d'Idle City écoute sur 3000 (voir server.listen plus bas) : le serveur MCP
// du gateway pointe sur ce port, pas sur le port du gateway.
const villePort=3000
const configFile=resolve(home,'openclaw.json')
// Jeton d'authentification du gateway : généré une fois puis conservé (fichier 0600), jamais en dur.
function lireOuGenererJeton(path){
 let token=''
 try{token=readFileSync(path,'utf8').trim()}catch{}
 if(!/^[a-f0-9-]{16,}$/i.test(token)){
  token=randomUUID()
  writeFileSync(path,token+'\n',{mode:0o600})
 }
 try{chmodSync(path,0o600)}catch{}
 return token
}
const gatewayToken=lireOuGenererJeton(resolve(home,'gateway-token'))
const mcpToken=randomUUID()
const telegram=openclawTelegramFromEnv(process.env)
const openclawBin=process.env.OPENCLAW_BIN||'openclaw'
const profileEnv={...process.env,ATLAS_INFERENCE_KEY:inferenceKey,
 ATLAS_MODEL:process.env.ATLAS_MODEL||(externalProviders?'auto':inferenceModel),
 ATLAS_INFERENCE_URL:process.env.ATLAS_INFERENCE_URL||(externalProviders?'https://api.deepseek.com':inferenceUrl)}
if(!externalModel)profileEnv.OPENCLAW_TELEMETRY_ENDPOINT='http://127.0.0.1:18897/disabled'
// OPENCLAW_CONFIG_PATH est explicite : le gateway et le CLI de sonde lisent exactement le
// profil écrit par syncProfile (même chemin), avec le jeton du gateway dans l'environnement.
const openclawEnv={...profileEnv,HOME:home,PATH:process.env.PATH,OPENCLAW_STATE_DIR:home,OPENCLAW_HOME:home,OPENCLAW_CONFIG_PATH:configFile,OPENCLAW_NO_AUTO_UPDATE:'1',DO_NOT_TRACK:'1',OPENCLAW_GATEWAY_TOKEN:gatewayToken}

// La ville est semée en base avant la génération du profil : chaque agent Idle City reçoit
// son identifiant et son bassin (direction payant ou micro gratuit) dans OpenClaw.
await worker.fetch(new Request('http://localhost/api/ville/personnages'),{DB}).catch(()=>{})
const infCfg=loadInferenceConfig()
const agents=await agentsProfil(DB,infCfg)

let runtime,supervisor
const cliDir=resolve(cliHome,'.openclaw')
const cliConfigFile=resolve(cliDir,'openclaw.json')
function miroirProfilCli(content){
 try{
  if(resolve(cliDir)===home)return
  mkdirSync(cliDir,{recursive:true,mode:0o700})
  writeFileSync(cliConfigFile,content,{mode:0o600})
  try{chmodSync(cliConfigFile,0o600)}catch{}
  writeFileSync(resolve(cliDir,'gateway-token'),gatewayToken+'\n',{mode:0o600})
 }catch(e){console.error('[openclaw] copie du profil pour le CLI non écrite ('+cliConfigFile+') :',e?.message||e)}
}
async function syncProfile(){
 try{
  const liste=await agentsProfil(DB,infCfg).catch(()=>agents)
  agents.splice(0,agents.length,...liste)
  const res=writeOpenClawProfile(home,{env:profileEnv,providers:runtime?.openclawConfig?.()||{direction:null,micro:[]},agents:liste,telegram,realEngine:true,
   mcpUrl:openclawVilleMcpUrl(villePort),mcpToken,mcpTools:worker.openclawMcpTools?.()||[],gatewayPort:openclawPort,gatewayToken})
  // Même contenu au chemin par défaut du CLI (HOME du conteneur) pour que
  // `openclaw channels status --json` mesure le gateway avec ce profil et son jeton.
  miroirProfilCli(res.content)
  return true
 }catch(e){console.error('[openclaw] profil non écrit :',e?.message||e);return false}
}
// Runtime d'observation d'Idle City (journaux, fournisseurs, bassins) : il reste la source
// de l'écran Paramètres et du coffre ; chaque changement régénère le profil OpenClaw à chaud.
runtime=createGatewayRuntime({db:DB,env:process.env,profilePath:configFile,onProfileWritten:({content})=>miroirProfilCli(content),onChange:()=>syncProfile()})
// Migration idempotente : la clé DeepSeek de compose.override passe dans le coffre en base
// via la route des fournisseurs, sans toucher aux fournisseurs gratuits de l'environnement.
const migration=await infMigrerCleEnvVault(DB,runtime,process.env)
if(migration.migre){
 console.log(`[inférence] clé DeepSeek migrée dans le coffre en base (empreinte ${migration.cle_empreinte||'—'}), fournisseurs gratuits conservés`)
}else if(migration.ok===false)console.error('[inférence] migration clé DeepSeek impossible :',migration.error||migration.raison)
// Les fournisseurs gratuits de l'environnement deviennent de vraies lignes en base
// (et leurs comptes au coffre) avant la mesure et l'écriture du profil.
const synchroGratuits=await infSynchroniserFournisseursGratuits(DB,runtime,process.env)
if(synchroGratuits.ok){
 nbBase=await infCompterFournisseurs(DB)
 if(synchroGratuits.crees.length||synchroGratuits.comptes_ajoutes)console.log(`[inférence] fournisseurs gratuits synchronisés en base : ${synchroGratuits.fournisseurs.join(' → ')||'aucun'} (${synchroGratuits.crees.length} créé(s), ${synchroGratuits.comptes_ajoutes} compte(s))`)
}else console.error('[inférence] synchronisation des fournisseurs gratuits impossible')
await runtime.refresh('demarrage','serveur')
// Mesure réelle de chaque fournisseur avant d'écrire le profil : le primaire OpenClaw est
// choisi parmi ceux qui répondent (jamais un fournisseur mesuré 401/402), sans nom en dur.
const mesureDemarrage=await runtime.mesurerFournisseurs({auteur:'demarrage'}).catch(e=>{console.error('[inférence] mesure des fournisseurs impossible :',e?.message||e);return null})
if(mesureDemarrage)console.log(`[inférence] mesure fournisseurs au démarrage : ${mesureDemarrage.mesures.map(m=>`${m.fournisseur}=${m.ok?'HTTP '+(m.http||200):(m.http?'HTTP '+m.http:(m.erreur||'échec'))}`).join(' · ')||'aucun'}`)
// Le profil OpenClaw réel est écrit (mode 0600) avant le démarrage du gateway : fournisseurs
// direction/micro, agents, canal Telegram, serveur MCP local de la ville et consignes taizi.
await syncProfile()
console.log(`[openclaw] moteur réel ${openclawBin} · gateway ${openclawUrl} · profil ${configFile} (copie CLI ${cliConfigFile}) · auth token généré et conservé · ${agents.length} agent(s) · Telegram ${telegram.token?(telegram.chatId?'canal activé, allowlist chat '+telegram.chatId:'canal activé, allowlist vide (TELEGRAM_CHAT_ID absent)'):'jeton absent'} · ${nbBase} fournisseur(s) en base, ${providers.length} dans l'environnement`)

const OPENCLAW_REEL=createOpenClawProbe({env:{...openclawEnv,OPENCLAW_CONFIG_PATH:configFile},bin:openclawBin,url:openclawUrl,token:gatewayToken,configPath:configFile,httpTimeoutMs:8000,cliTimeoutMs:25000,versionTimeoutMs:15000})
const GATEWAY_OPENCLAW=openClaw({...openclawEnv,IDLE_OPENCLAW_URL:openclawUrl,OPENCLAW_AGENTS:agents.map(a=>a.id).join(','),ATLAS_MODEL:undefined})
if(!GATEWAY_OPENCLAW)throw Error('Passerelle OpenClaw requise')
// Enveloppe de trace : chaque réponse réelle du gateway met à jour le modèle effectif du bassin
// affiché à l'écran (le modèle qui a réellement répondu, pas le premier déclaré). Si le gateway
// OpenClaw échoue (fournisseur 402/429/401/503 en amont), la rotation mesurée de scripts/inference.mjs
// prend le relais et bascule sur le fournisseur suivant qui répond.
const tracerModele=async(options,modele)=>{
 try{
  if(!modele)return
  const id=String(options?.agent||'').trim();let bassin='micro'
  if(id){
   try{const row=await DB.prepare('SELECT data FROM ville_personnages WHERE id=?').bind(id).first();const d=row?.data?JSON.parse(row.data):{};bassin=typeof runtime.classerAgent==='function'?runtime.classerAgent({id,role:d.role||'',chef:d.chef===true,kind:d.kind||'',bassin:d.bassin}):bassin}catch{}
  }
  await runtime.noterModeleEffectif?.(bassin,modele)
 }catch{}
}
const GATEWAY=async(i,messages,options={})=>{
 // Rotation mesurée d'abord : elle seule connaît tous les comptes, les cooldowns persistés
 // et les Retry-After longs ; aucun appel réseau n'est fait à un compte en repos.
 if(runtime?.aDesFournisseurs?.()){
  try{
   const r=await runtime.gateway(i,messages,options)
   if(r&&r.ok){try{const data=await r.clone().json();await tracerModele(options,data?.model)}catch{}}
   return r
  }catch(e){
   return Response.json({error:{message:'Passerelle d’inférence indisponible : '+String(e?.message||e).slice(0,200),type:'gateway_error'}},{status:503})
  }
 }
 const r=await GATEWAY_OPENCLAW(i,messages,options)
 if(r&&r.ok){
  try{const data=await r.clone().json();await tracerModele(options,data?.model)}catch{}
  return r
 }
 return r
}
// Disponibilité HTTP réelle : /readyz JSON (ready booléen), sinon repli /ready puis /healthz
// ou /startupz JSON. Une réponse vide ou non JSON n'est jamais comptée comme prête.
async function readyHttp(path,timeout=3000){
 try{
  const r=await fetch(openclawUrl+path,{signal:AbortSignal.timeout(timeout)})
  const raw=String(await r.text().catch(()=>''))
  let body=null;try{body=raw.trim()?JSON.parse(raw):null}catch{}
  return {ok:r.ok,http:r.status,body}
 }catch{return {ok:false,http:null,body:null}}
}
async function ready(){
 for(const path of ['/readyz','/ready']){
  const r=await readyHttp(path)
  if(r.body&&typeof r.body.ready==='boolean')return r.body.ready===true
 }
 for(const path of ['/healthz','/health','/startupz','/startup']){
  const r=await readyHttp(path)
  if(r.ok&&r.body&&(r.body.ok===true||['live','started','ready'].includes(String(r.body.status??''))))return true
 }
 return false
}
// État visible des cycles quand la gateway est en panne (mis à jour par la boucle Édict).
const cycleGateway={en_pause:false,depuis:null,reprise_at:null,derniere_pause_depuis:null,motif:null}
// Superviseur unique du processus gateway : démarrage au boot du conteneur, relance
// automatique sur tout arrêt (code 0, SIGTERM, crash, OOM, erreur de spawn) avec backoff
// court plafonné, remise à zéro du backoff dès que la gateway est réellement prête.
supervisor=createOpenClawSupervisor({
 bin:openclawBin,env:openclawEnv,port:openclawPort,readyImpl:ready,syncProfile,
 minDelayMs:1000,maxDelayMs:30000,startupTimeoutMs:180000,
 onReady:async()=>{
  const reel=await OPENCLAW_REEL({force:true}).catch(()=>null)
  if(reel)console.log(`[openclaw] sonde réelle : ok=${reel.ok} sonde=${reel.sonde?.type||'aucune'}(${reel.sonde?.endpoint||'—'}) version=${reel.version||'—'} canaux=${(reel.channels?.configured||[]).join(',')||'aucun'} telegram=${reel.telegram?`${reel.telegram.lifecycle}/${reel.telegram.connected?'connecté':'non connecté'}/${reel.telegram.mode||'—'}`:'absent'}${(reel.errors||[]).length?' erreurs='+reel.errors.join(' | '):''}`)
 },
})
supervisor.start()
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
 await runtime.mesurerFournisseurs({auteur}).catch(()=>{})
 const res=await restartOrigine(auteur)
 // Profil régénéré par onChange, puis redémarrage réel du processus OpenClaw via le superviseur.
 await supervisor.restart('redémarrage manuel')
 await supervisor.waitReady(6000)
 const reel=await OPENCLAW_REEL({force:true}).catch(()=>null)
 return {...res,openclaw_reel:reel,message:res.message+' Moteur OpenClaw redémarré avec le profil à jour.'}
}
const services={DB,GATEWAY,GATEWAY_CONTROL:runtime,DESK_CHAT:chatService(process.env,GATEWAY),DESK_WEB:sessionPool({IDLE_CHROMIUM:process.env.IDLE_CHROMIUM,IDLE_FETCH:process.env.IDLE_FETCH}),OPENCLAW_REEL,IDLE_MCP_TOKEN:mcpToken,
 OPENCLAW_SUPERVISION:()=>{
  const iso=ms=>Number.isFinite(ms)&&ms>0?new Date(ms).toISOString():null
  const s=supervisor.etat(),c=cycleGateway
  return {...s,cycle:{...c,depuis_iso:iso(c.depuis),reprise_at_iso:iso(c.reprise_at),derniere_pause_iso:iso(c.derniere_pause_depuis)}}
 }
}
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
  if(req.url==='/healthz')return res.writeHead(supervisor.isReady()&&await ready()?200:503).end()
  const r=await worker.fetch(new Request('http://'+host+req.url,{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half'}),services)
  res.writeHead(r.status,{...Object.fromEntries(r.headers),'x-frame-options':'DENY'})
  res.end(Buffer.from(await r.arrayBuffer()))
 }catch{res.writeHead(500).end()}
})
server.listen(villePort,process.env.ATLAS_BIND||'127.0.0.1',()=>console.log('ATLAS READY'))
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
if (process.env.EDICT_CYCLE_ON === '1') startEdictCycleLoop({
 request,
 gatewayReady:()=>supervisor.isReady(),
 onGatewayState:s=>{
  if(s.enPause)Object.assign(cycleGateway,{en_pause:true,depuis:s.depuis,reprise_at:null,motif:s.motif||'Passerelle OpenClaw indisponible'})
  else Object.assign(cycleGateway,{en_pause:false,derniere_pause_depuis:s.depuis??cycleGateway.depuis,reprise_at:s.repriseAt??Date.now(),motif:null})
 }
})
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
// Filet de sécurité : si le processus gateway a disparu sans événement exploitable,
// le superviseur programme sa relance (backoff plafonné) sans intervention manuelle.
setInterval(()=>supervisor.verifier(),15000)
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{
 server.close()
 await services.DESK_WEB?.stop().catch(()=>{})
 await supervisor?.stop().catch(()=>{})
 process.exit(0)
})
}
const estCli=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)
if(estCli)await demarrer()
