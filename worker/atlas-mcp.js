const atlasTools=[
 {name:'atlas_pharmacies',description:'Lignes pharmacie des communes observées en Italie. Les codes ISTAT conservent les zéros initiaux.',inputSchema:{type:'object',properties:{region:{type:'string',pattern:'^[0-9]{2}$'},commune:{type:'string',pattern:'^[0-9]{6}$'}},additionalProperties:false}},
 {name:'atlas_cycle',description:'Lire le dernier cycle enregistré et le volume de notices, sans déclencher la file.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
].map(x=>({...x,annotations:{readOnlyHint:true,openWorldHint:false}}))
function atlasPharmacies({region,commune}){
 const counts=new Map()
 for(const [kind,r,c] of JSON.parse(files['/data/it-health.json'])){
  if(!r||!c||(region!==undefined&&region!==r)||(commune!==undefined&&commune!==c))continue
  counts.set(c,(counts.get(c)||0)+Number(kind===0))
 }
 if(!counts.size)throw Error()
 const maximum=Math.max(...counts.values())
 const matching=n=>[...counts.keys()].filter(k=>counts.get(k)===n).sort()
 return {source:'it-health.json',region,commune,observed:counts.size,pharmacies:[...counts.values()].reduce((a,b)=>a+b,0),zeros:matching(0),maximum,leaders:matching(maximum)}
}
async function atlasRPC(req,db){
 if(req.method!=='POST')return new Response(null,{status:405})
 if(req.headers.has('origin')&&req.headers.get('origin')!==new URL(req.url).origin)return new Response(null,{status:403})
 const body=await req.json().catch(()=>null)
 const {id=null,method,params={}}=body||{}
 const reply=obj=>Response.json({jsonrpc:'2.0',id,...obj},{headers:{'cache-control':'no-store'}})
 if(body?.jsonrpc!=='2.0'||typeof method!=='string')return reply({error:{code:-32600,message:'Invalid Request'}})
 if(method.startsWith('notifications/'))return new Response(null,{status:202})
 const capabilities={tools:{}},serverInfo={name:'idle-atlas',version:'1.0.0'}
 if(method==='server/discover')return reply({result:{supportedVersions:['2026-07-28'],capabilities,serverInfo}})
 if(method==='initialize')return reply({result:{protocolVersion:['2026-07-28','2025-11-25','2025-06-18','2025-03-26'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',capabilities,serverInfo}})
 if(method==='ping')return reply({result:{}})
 if(method==='tools/list')return reply({result:{tools:atlasTools}})
 if(method!=='tools/call')return reply({error:{code:-32601,message:'Method not found'}})
 const tool=atlasTools.find(t=>t.name===params?.name),args=params?.arguments??{}
 if(!tool||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)||typeof args[k]!=='string'||!new RegExp(tool.inputSchema.properties[k].pattern).test(args[k])))return reply({error:{code:-32602,message:'Invalid params'}})
 try{
  let data
  if(tool.name==='atlas_cycle'){
   const {cycle,at,total}=JSON.parse((await sql(db,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'{}')
   data={cycle:cycle??null,at,total}
  }else data=atlasPharmacies(args)
  return reply({result:{content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data}})
 }catch{return reply({result:{isError:true,content:[{type:'text',text:'Données indisponibles ou hors couverture'}]}})}
}
