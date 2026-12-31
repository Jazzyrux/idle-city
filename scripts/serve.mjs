import {publicDecision} from './public-model.mjs'
import {localModel} from './brain.mjs'
import http from 'node:http'
import {startEdictCycleLoop} from './cycle-loop.mjs'
const sextant=process.argv.includes('--sextant')||Boolean(process.env.SEXTANT_TOKEN||process.env.IDLE_BRAIN||process.env.IDLE_CHAT_URL||process.env.IDLE_MODEL)
const {default:worker}=await import(sextant?'../dist/server/sextant.js':'../dist/server/index.js')
import {openDB} from './db.mjs'
const AGENTS={local:process.env.IDLE_BRAIN==="codex"?localModel:null,writer:process.env.SEXTANT_TOKEN,url:process.env.IDLE_CHAT_URL,model:process.env.IDLE_MODEL,key:process.env.IDLE_CHAT_KEY}
if(!AGENTS.url && !AGENTS.local && !process.env.IDLE_MODEL){
 AGENTS.publicDecision=publicDecision
 AGENTS.turns=3
}
import {openClaw} from './gateway.mjs'
import {createGatewayRuntime,infMigrerCleEnvVault,infSynchroniserFournisseursGratuits} from './inference.mjs'
import {sessionPool,chatService} from './desk.mjs'
const DB=openDB(sextant?'.idle.sqlite':'.idle.sqlite.ecosystem')
const RUNTIME=sextant?null:createGatewayRuntime({db:DB,env:process.env})
if(RUNTIME){
 const migration=await infMigrerCleEnvVault(DB,RUNTIME,process.env)
 if(migration.migre)console.log(`[inférence] clé DeepSeek migrée dans le coffre en base (empreinte ${migration.cle_empreinte||'—'})`)
 const synchroGratuits=await infSynchroniserFournisseursGratuits(DB,RUNTIME,process.env)
 if(synchroGratuits.ok&&(synchroGratuits.crees.length||synchroGratuits.comptes_ajoutes))console.log(`[inférence] fournisseurs gratuits synchronisés en base : ${synchroGratuits.fournisseurs.join(' → ')||'aucun'} (${synchroGratuits.crees.length} créé(s), ${synchroGratuits.comptes_ajoutes} compte(s))`)
 await RUNTIME.refresh('demarrage','serveur');RUNTIME.setLegacy(openClaw(process.env))
}
const GATEWAY=RUNTIME?RUNTIME.gateway:openClaw(process.env)
if(GATEWAY&&sextant)throw Error('OpenClaw exige le mode écosystème')
const DESK_WEB=sextant?null:sessionPool(process.env),DESK_CHAT=sextant?null:chatService(process.env,GATEWAY)
const services={DB,AGENTS,GATEWAY,GATEWAY_CONTROL:RUNTIME,DESK_CHAT,DESK_WEB}
http.createServer(async(req,res)=>{
 try{
  if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host))return res.writeHead(403).end()
  const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half'})
  const result=await worker.fetch(request,services)
  res.writeHead(result.status,Object.fromEntries(result.headers))
  res.end(Buffer.from(await result.arrayBuffer()))
 }catch{res.writeHead(500);res.end()}
}).listen(Number(process.env.PORT)||3000,'127.0.0.1')
// Le cycle autonome ne tourne que si EDICT_CYCLE_ON=1 est posé dans l'environnement.
// Sans cette variable, le serveur démarre normalement et ne planifie aucune passe.
if(process.env.EDICT_CYCLE_ON==='1')startEdictCycleLoop({request:(path,options)=>worker.fetch(new Request('http://localhost'+path,options),services)})
else console.log('[cycle] désactivé : EDICT_CYCLE_ON=1 requis, aucune passe planifiée')
// La ville STARNET avance côté serveur même sans navigateur ouvert (simulation déterministe, aucun appel d'IA).
if(typeof worker.trumanTick==='function')setInterval(()=>{worker.trumanTick(DB).catch(()=>{})},15000)
// Réveils programmés OpenClaw : toutes les 10 s, les routines dues lancent la vraie boucle d'outils.
if(typeof worker.openclawRoutinesTick==='function'){const tick=()=>worker.openclawRoutinesTick(DB,services).catch(()=>{});setTimeout(tick,4000);setInterval(tick,10000)}
