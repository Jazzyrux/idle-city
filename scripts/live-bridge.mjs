import './idle-inference.mjs'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {existsSync} from 'node:fs'
import {openClaw} from './gateway.mjs'
import {chatService,sessionPool} from './desk.mjs'
const root=resolve('.idle-openclaw-local')
const env={HOME:root,PATH:process.env.PATH,OPENCLAW_STATE_DIR:root,OPENCLAW_NO_AUTO_UPDATE:'1',DO_NOT_TRACK:'1',OPENCLAW_TELEMETRY_ENDPOINT:'http://127.0.0.1:18897/disabled',OPENCLAW_GATEWAY_TOKEN:crypto.randomUUID(),ATLAS_INFERENCE_KEY:'local',ATLAS_MODEL:'auto',ATLAS_INFERENCE_URL:'http://127.0.0.1:18897/v1',IDLE_OPENCLAW_URL:'http://127.0.0.1:18789'}
if(!existsSync(root))await new Promise((ok,fail)=>spawn(process.execPath,['scripts/openclaw-profile.mjs',root],{env,stdio:'inherit'}).on('exit',c=>c?fail():ok()))
const proc=spawn(process.env.OPENCLAW_BIN||'openclaw',['gateway','run','--port','18789'],{env,stdio:'inherit'})
proc.on('exit',()=>process.exit(1))
const gateway=openClaw(env),chat=chatService(env,gateway)
const web=sessionPool({IDLE_CHROMIUM:process.env.IDLE_CHROMIUM,IDLE_FETCH:'1'})
while(!await fetch(env.IDLE_OPENCLAW_URL+'/readyz').then(r=>r.ok).catch(()=>false))await wait(1000)
console.log('OC READY')
try{const answer=await chat({agent:1,question:'Réponds en JSON avec text égal à disponible.'}); console.log('REPLY',answer.text?.slice(0,60))}catch(e){console.log('REPLY FAIL',e.name)}
while(!existsSync('scripts/relay.mjs'))await wait(1500)
await (await import('./relay.mjs')).run({web,chat,gateway})
