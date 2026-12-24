import {lookup} from 'node:dns'
import {isIP,BlockList} from 'node:net'
import {Agent} from 'undici'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'

export class Invalid extends Error{}
export function ensure(value,message){if(!value)throw new Invalid(message)}
const reserved=new BlockList()
for(const cidr of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.168.0.0/16','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3']){
 const [ip,bits]=cidr.split('/')
 reserved.addSubnet(ip,Number(bits))
}
// Resolve at socket creation. Public profiles deliberately use IPv4 only.
const network=new Agent({connect:{lookup(host,options,cb){
 lookup(host,{family:4},(error,ip)=>{
  if(error||reserved.check(ip))return cb(Error('address'))
  if(options.all)return cb(null,[{address:ip,family:4}])
  cb(null,ip,4)
 })
}}})
export function checkEndpoint(raw,allowed=[]){
 let u
 try{u=new URL(raw)}catch{throw new Invalid('Adresse invalide')}
 ensure(!u.username&&!u.password&&!u.hash&&!u.search,'Indiquer une adresse sans identifiants, paramètres ou fragment.')
 const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname)
 if(local)ensure(allowed.includes(u.origin)&&['http:','https:'].includes(u.protocol),'Origine locale à autoriser dans IDLE_LOCAL_ORIGINS.')
 else ensure(u.protocol==='https:'&&!isIP(u.hostname)&&!u.hostname.includes(':')&&u.hostname.includes('.'),'Un nom DNS public en HTTPS est requis.')
 return {u,local}
}
export function safeText(value,key){
 const text=String(value)
 return key?text.replaceAll(key,'[masqué]'):text
}
async function request(c,headers,body,allowed,url=c.endpoint){
 const {u,local}=checkEndpoint(url,allowed)
 const r=await fetch(u,{headers,body:body?JSON.stringify(body):undefined,method:body?'POST':'GET',redirect:'error',
  signal:AbortSignal.timeout(75000),...(local?{}:{dispatcher:network})})
 ensure(r.ok,'Réponse HTTP '+r.status)
 const parts=[];let size=0
 for await(const data of r.body){
  size+=data.length
  ensure(size<=2000000,'Réponse supérieure à 2 Mo')
  parts.push(data)
 }
 return safeText(Buffer.concat(parts).toString('utf8'),c.key)
}
export async function complete(c,system,prompt,allowed=[]){
 const headers={'content-type':'application/json'}
 let body,url=c.endpoint
 if(c.protocol==='anthropic'){
  headers['anthropic-version']='2023-06-01'
  if(c.key)headers['x-api-key']=c.key
  body={model:c.model,max_tokens:1600,system,messages:[{role:'user',content:prompt}]}
 }else if(c.protocol==='gemini'){
  if(c.key)headers['x-goog-api-key']=c.key
  url=url.replace(/\/$/,'')+'/'+encodeURIComponent(c.model)+':generateContent'
  body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:prompt}]}]}
 }else{
  if(c.key)headers.authorization='Bearer '+c.key
  body={model:c.model,messages:[{role:'system',content:system},{role:'user',content:prompt}]}
 }
 const obj=JSON.parse(await request(c,headers,body,allowed,url))
 const result=c.protocol==='anthropic'?obj.content?.map(x=>x.text).join(''):c.protocol==='gemini'?obj.candidates?.[0]?.content?.parts?.map(x=>x.text).join(''):obj.choices?.[0]?.message?.content
 ensure(typeof result==='string'&&result.trim(),'Le modèle ne renvoie aucun texte utilisable.')
 return result.slice(0,20000)
}
function credentials(c){
 return !c.key?{}:c.auth==='api-key'?{'x-api-key':c.key}:{authorization:'Bearer '+c.key}
}
async function mcp(c,allowed,fn){
 const {u,local}=checkEndpoint(c.endpoint,allowed)
 const client=new Client({name:'idle-city',version:'0.2.0'})
 const transport=new StreamableHTTPClientTransport(u,{requestInit:{headers:credentials(c),redirect:'error'},fetch:async (target,init)=>{
  ensure(String(target)===u.href,'Adresse MCP différente de celle autorisée')
  return fetch(target,{...init,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(45000),...(init?.signal?[init.signal]:[])]),...(local?{}:{dispatcher:network})})
 }})
 try{await client.connect(transport);return await fn(client)}
 finally{await client.close().catch(()=>{})}
}
export async function catalog(c,allowed=[]){
 if(c.protocol==='get')return [{name:'read',description:'Lire la ressource JSON configurée',inputSchema:{type:'object',additionalProperties:false}}]
 const tools=await mcp(c,allowed,async client=>{
  const items=[]
  let cursor
  do{
   const page=await client.listTools({cursor})
   items.push(...page.tools);cursor=page.nextCursor
   ensure(items.length<=150&&(!cursor||page.tools.length>0),'Catalogue MCP trop volumineux')
  }while(cursor)
  return items.map(({name,description,inputSchema})=>({name,description:description?.slice(0,500),inputSchema}))
 })
 const raw=JSON.stringify(tools)
 ensure(raw.length<250000,'Schémas MCP trop volumineux')
 return JSON.parse(safeText(raw,c.key))
}
export async function callTool(c,tool,args,allowed=[]){
 ensure(c.tools.some(t=>t.name===tool),'Outil indisponible')
 ensure(args&&typeof args==='object'&&!Array.isArray(args)&&JSON.stringify(args).length<=8000,'Paramètres invalides')
 if(c.protocol==='get'){
  ensure(!Object.keys(args).length,'Cette lecture ne prend pas de paramètres')
  const content=await request(c,credentials(c),null,allowed)
  return JSON.stringify(JSON.parse(content)).slice(0,16000)
 }
 return mcp(c,allowed,async client=>{
  const out=await client.callTool({name:tool,arguments:args})
  ensure(!out.isError,'Le serveur MCP signale une erreur')
  const text=JSON.stringify(out.structuredContent??out.content.filter(x=>x.type==='text').map(x=>x.text))
  return safeText(text,c.key).slice(0,16000)
 })
}

export function discoveryRequest(c,allowed,headers,body){
 const {u,local}=checkEndpoint(c.endpoint,allowed)
 const forward={'content-type':'application/json',accept:'application/json, text/event-stream',...credentials(c)}
 for(const h of ['mcp-session-id','mcp-protocol-version'])if(headers[h])forward[h]=headers[h]
 return fetch(u,{method:'POST',headers:forward,body,redirect:'error',signal:AbortSignal.timeout(40000),...(local?{}:{dispatcher:network})})
}
