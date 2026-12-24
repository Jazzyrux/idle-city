import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,isAbsolute} from 'node:path'
import {promisify} from 'node:util'
import {catalog,checkEndpoint,ensure,Invalid,discoveryRequest} from './providers.mjs'

export function profile(link,allowed){
 ensure(link.protocol==='mcp','Connexion MCP requise')
 const {u}=checkEndpoint(link.endpoint,allowed)
 ensure(!u.href.includes('$'),'Adresse incompatible avec les variables OpenClaw')
 const name='idle'+link.id.replaceAll('-','').slice(0,22)
 const variable=link.key?'IDLE_TOKEN_'+name.toUpperCase():null
 const entry={transport:'streamable-http',url:u.href,codex:{defaultToolsApprovalMode:'prompt'}}
 if(variable){
  const token='$'+'{'+variable+'}'
  entry.headers=link.auth==='api-key'?{'X-API-Key':token}:{Authorization:'Bearer '+token}
 }
 return {name,variable,config:{mcp:{servers:{[name]:entry}}}}
}

let busy=false
export async function verify(link,allowed,cli=process.env.IDLE_OPENCLAW_CLI){
 const spec=profile(link,allowed)
 ensure(!busy,'Une vérification est déjà en cours.')
 busy=true
 let relay,root
 try{
  const names=(await catalog(link,allowed)).map(t=>t.name).sort()
  const changed=JSON.stringify(names)!==JSON.stringify(link.tools.map(t=>t.name).sort())
  if(!cli)return {names,changed,verified:false}
  ensure(isAbsolute(cli)&&cli.endsWith('.mjs'),'IDLE_OPENCLAW_CLI doit pointer vers openclaw.mjs.')
  // Relay only discovery. The original credential never enters the CLI profile or process.
  const path='/'+randomUUID()
  relay=createServer(async(req,res)=>{
   try{
    if(req.method!=='POST'||req.url!==path||req.headers.origin||req.headers.host!=='127.0.0.1:'+relay.address().port)return res.writeHead(405).end()
    let bytes=0;const chunks=[]
    for await(const x of req){bytes+=x.length;if(bytes>65536)throw Error();chunks.push(x)}
    const body=Buffer.concat(chunks)
    if(!['initialize','notifications/initialized','tools/list'].includes(JSON.parse(body).method))return res.writeHead(400).end()
    const r=await discoveryRequest(link,allowed,req.headers,body)
    if(r.status>=300)return res.writeHead(502).end()
    for(const k of ['content-type','mcp-session-id','mcp-protocol-version'])if(r.headers.has(k))res.setHeader(k,r.headers.get(k))
    res.writeHead(r.status)
    if(r.body)for await(const chunk of r.body){if(res.destroyed)break;res.write(chunk)}
    res.end()
   }catch{if(!res.headersSent)res.writeHead(502);res.end()}
  }).listen(0,'127.0.0.1')
  await once(relay,'listening')
  root=await mkdtemp(join(tmpdir(),'idle-oc-'))
  const file=join(root,'openclaw.json')
  const entry=spec.config.mcp.servers[spec.name]
  delete entry.headers
  entry.url='http://127.0.0.1:'+relay.address().port+path
  await writeFile(file,JSON.stringify(spec.config),{mode:0o600})
  const {stdout}=await promisify(execFile)(process.execPath,[cli,'mcp','probe',spec.name,'--json'],{
   cwd:root,env:{HOME:root,TMPDIR:root,PATH:process.env.PATH,OPENCLAW_CONFIG_PATH:file,OPENCLAW_STATE_DIR:join(root,'state')},
   timeout:45000,killSignal:'SIGKILL',maxBuffer:1e6
  })
  const result=JSON.parse(stdout)
  ensure(names.length>0&&result.servers?.[spec.name]?.tools===names.length&&
   JSON.stringify(result.tools?.sort())===JSON.stringify(names.map(n=>spec.name+'__'+n)),
   'Les outils détectés par OpenClaw diffèrent du catalogue MCP ou le catalogue est vide.')
  return {names,changed,verified:true}
 }catch(e){
  if(e instanceof Invalid)throw e
  throw new Invalid('Vérification impossible. Vérifie le service MCP, le jeton et le chemin du CLI OpenClaw.')
 }finally{
  relay?.close();relay?.closeAllConnections()
  busy=false
  if(root)await rm(root,{recursive:true,force:true,maxRetries:3})
 }
}
