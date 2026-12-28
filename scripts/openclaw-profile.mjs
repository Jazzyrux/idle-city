import {resolve,join} from 'node:path'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
const root=resolve(process.argv[2]||'.idle-openclaw')
mkdirSync(root,{recursive:true,mode:0o700})
const baseUrl=process.env.ATLAS_INFERENCE_URL||'http://127.0.0.1:11434/v1'
const requested=String(process.env.ATLAS_MODEL||'local').trim()
// Un identifiant nu (ex. deepseek-v4.1-flash:free) est accepté ; le préfixe fournisseur
// atlas/ reste facultatif côté environnement et n'est jamais doublé.
const model=requested.replace(/^atlas\//,'')||'local'
if(!model||/\s/.test(model))throw Error('Modèle refusé')
const config={update:{checkOnStart:false},telemetry:{enabled:false},
 gateway:{mode:'local',bind:'loopback',auth:{mode:'token'},http:{endpoints:{chatCompletions:{enabled:true}}},controlUi:{enabled:false}},
 discovery:{mdns:{mode:'off'}},cron:{enabled:false},browser:{enabled:false},
 tools:{deny:['*'],elevated:{enabled:false}},
 agents:{ownership:'explicit',defaults:{skipBootstrap:true,maxConcurrent:4,model:{primary:'atlas/'+model}},
 entries:Object.fromEntries(Array.from({length:96},(_,i)=>['idle-'+i,{workspace:join(root,'workspaces',String(i))}]))},
 models:{providers:{atlas:{baseUrl,api:'openai-completions',apiKey:'${ATLAS_INFERENCE_KEY}',models:[{id:model,name:'Atlas',compat:{supportsTools:false},contextWindow:32768,maxTokens:2048}]}}}
}
const u=new URL(baseUrl)
const localHttp=u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)
if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||localHttp))throw Error('Adresse de modèle refusée')
const target=join(root,'openclaw.json')
const content=JSON.stringify(config,null,2)
let same=false
try{same=readFileSync(target,'utf8')===content}catch{}
if(!same){
 const tmp=target+'.tmp-'+process.pid
 writeFileSync(tmp,content,{mode:0o600})
 renameSync(tmp,target)
}
