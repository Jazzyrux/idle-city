import {spawn,execFileSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {randomBytes} from 'node:crypto'

const root=resolve('.idle-openclaw')
const bin=process.env.OPENCLAW_BIN||'openclaw'
const port=18789
const url='http://127.0.0.1:'+port
const env={OPENCLAW_NO_AUTO_UPDATE:'1',DO_NOT_TRACK:'1',PATH:process.env.PATH,HOME:root,OPENCLAW_STATE_DIR:root,
 OPENCLAW_GATEWAY_TOKEN:randomBytes(32).toString('hex'),
 ATLAS_INFERENCE_KEY:process.env.ATLAS_INFERENCE_KEY||'local',
 ATLAS_MODEL:process.env.ATLAS_MODEL,ATLAS_INFERENCE_URL:process.env.ATLAS_INFERENCE_URL}
if(!process.env.ATLAS_MODEL)throw Error('Définir ATLAS_MODEL')
execFileSync(process.execPath,[fileURLToPath(new URL('./openclaw-profile.mjs',import.meta.url)),root],{env})
const config=JSON.parse(readFileSync(join(root,'openclaw.json'),'utf8'))
const expected=String(env.ATLAS_MODEL).trim().replace(/^atlas\//,'')||'local'
if(config.models.providers.atlas.baseUrl!==(env.ATLAS_INFERENCE_URL||'http://127.0.0.1:11434/v1')||config.agents.defaults.model.primary!=='atlas/'+expected)throw Error('Profil différent du modèle demandé')
execFileSync(bin,['config','validate'],{env,stdio:'inherit'})
const gateway=spawn(bin,['gateway','run','--port',String(port)],{env,stdio:'inherit'})
let server,stopping=false
function stop(code){
 if(stopping)return
 stopping=true
 process.exitCode=code
 server?.kill()
 gateway.kill()
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop(0))
gateway.once('exit',()=>stop(1))
for(let i=0;i<120&&!stopping;i++){
 await delay(500)
 if(!await fetch(url+'/readyz',{redirect:'error',signal:AbortSignal.timeout(1000)}).then(r=>r.ok).catch(()=>false))continue
 if(stopping)break
 const app={PATH:process.env.PATH,HOME:process.env.HOME,PORT:process.env.PORT,IDLE_OPENCLAW_URL:url,OPENCLAW_GATEWAY_TOKEN:env.OPENCLAW_GATEWAY_TOKEN,ATLAS_MODEL:env.ATLAS_MODEL}
 for(const key of ['IDLE_WEB_HOSTS','IDLE_CHROMIUM','IDLE_CDP_URL','IDLE_AUTO_WEB'])if(process.env[key])app[key]=process.env[key]
 server=spawn(process.execPath,['scripts/serve.mjs'],{env:app,stdio:'inherit'})
 server.once('exit',code=>stop(code??1))
 break
}
if(!server&&!stopping)stop(1)
