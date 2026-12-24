import {resolve,join} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'
const root=resolve(process.argv[2]||'.idle-openclaw')
mkdirSync(root,{recursive:true,mode:0o700})
const config={update:{checkOnStart:false},telemetry:{enabled:false},
 gateway:{mode:'local',bind:'loopback',auth:{mode:'token'},http:{endpoints:{chatCompletions:{enabled:true}}},controlUi:{enabled:false}},
 discovery:{mdns:{mode:'off'}},cron:{enabled:false},browser:{enabled:false},
 tools:{deny:['*'],elevated:{enabled:false}},
 agents:{ownership:'explicit',defaults:{skipBootstrap:true,maxConcurrent:4,model:{primary:'atlas/'+(process.env.ATLAS_MODEL||'local')}},
 entries:Object.fromEntries(Array.from({length:96},(_,i)=>['idle-'+i,{workspace:join(root,'workspaces',String(i))}]))},
 models:{providers:{atlas:{baseUrl:process.env.ATLAS_INFERENCE_URL||'http://127.0.0.1:11434/v1',api:'openai-completions',apiKey:'${ATLAS_INFERENCE_KEY}',models:[{id:process.env.ATLAS_MODEL||'local',name:'Atlas',compat:{supportsTools:false},contextWindow:32768,maxTokens:2048}]}}}
}
const u=new URL(config.models.providers.atlas.baseUrl)
if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))throw Error('Adresse de modèle refusée')
writeFileSync(join(root,'openclaw.json'),JSON.stringify(config,null,2),{flag:'wx',mode:0o600})
