const citySources=JSON.parse(files['/data/starnet-catalog.json']).keyless.filter(x=>x.kind==='api'&&x.probeUrl?.startsWith('https://'))
function cityFields(obj){
 const result=new Map()
 function walk(node,path,depth){
  if(result.size>=12000||depth>30)throw Error('Structure trop complexe')
  const entries=node&&typeof node==='object'?Object.entries(node):[]
  if(!entries.length)result.set(path,JSON.stringify(node))
  else for(const [key,v] of entries)walk(v,path+'/'+key.replaceAll('~','~0').replaceAll('/','~1'),depth+1)
 }
 walk(obj,'',0)
 return result
}
// StarNet references are only derived from the bundled catalogue. Serialize
// object fields deterministically while preserving the order of arrays.
function starPayload(value){
 return JSON.stringify(value,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)
  ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)
}
async function starVerified(row){
 return !!row && await workHash(row.payload)===row.digest
}
async function starDesk(db){
 const rows=(await db.prepare('SELECT source,at,id,licence,digest,payload FROM observations WHERE id IN (SELECT max(id) FROM observations GROUP BY source) ORDER BY id DESC LIMIT 5').all()).results
 const result=[]
 for(const {payload,...r} of rows)if(await starVerified({...r,payload}))result.push({...r,extrait:payload.slice(0,440)})
 return result
}
async function collectCity(db,item){
 const r=await fetch(item.probeUrl,{redirect:'error',signal:AbortSignal.timeout(10000),headers:{accept:'application/json'}})
 if(!r.ok)throw Error()
 const reader=r.body.getReader(),decode=new TextDecoder()
 let raw='',bytes=0
 for(;;){
  const {done,value}=await reader.read()
  if(done)break
  if((bytes+=value.byteLength)>512000){await reader.cancel();throw Error()}
  raw+=decode.decode(value,{stream:true})
 }
 const value=JSON.parse(raw+decode.decode())
 if(!value||typeof value!=='object'||value.error||value.success===false)throw Error()
 cityFields(value)
 const payload=starPayload(value),digest=await workHash(payload)
 // One SQL statement decides whether the previous version matches. A -> B -> A
 // is a real change. Returning to A must be preserved even when it appeared before.
 const [write]=await db.batch([
  sql(db,`INSERT INTO observations(source,at,digest,endpoint,licence,payload)
   SELECT ?,?,?,?,?,? WHERE NOT EXISTS (
     SELECT 1 FROM (SELECT digest,endpoint,licence,payload FROM observations WHERE source=? ORDER BY id DESC LIMIT 1)
     WHERE digest=? AND endpoint=? AND licence IS ? AND payload=?
   )`,item.id,Date.now(),digest,item.probeUrl,item.licence||null,payload,item.id,digest,item.probeUrl,item.licence||null,payload),
  sql(db,'DELETE FROM observations WHERE source=? AND id NOT IN (SELECT id FROM observations WHERE source=? ORDER BY id DESC LIMIT 20)',item.id,item.id)
 ])
 return {reused:write.meta.changes===0,digest}

}
async function cityHistory(db,source){
 return (await sql(db,'SELECT id,source,at,digest,endpoint,licence FROM observations WHERE source=? ORDER BY id DESC',source).all()).results
}
async function observatory(req,db,url){
 const param=k=>url.searchParams.get(k)
 if(req.method==='GET'&&param('directory')==='1')return staffJson(await cityDirectory(db,(param('q')||'').slice(0,100)))
 const base=citySources.find(x=>x.id===param('source'))
 const item=base&&cityQuery(base,(param('term')||'').trim())
 if(!item)return new Response(null,{status:404})
 let collection
 if(req.method==='POST'){
  if(req.headers.get('x-city')!=='1'||(req.headers.has('origin')&&req.headers.get('origin')!==url.origin))return new Response(null,{status:403})
  try{collection=await collectCity(db,item)}catch{return Response.json({message:'Collecte impossible ou réponse JSON inexploitable. Historique conservé.'},{status:502})}
 }else if(req.method!=='GET')return new Response(null,{status:405})
 const history=await cityHistory(db,item.id)
 const read=async ({id,digest})=>{
  const row=await sql(db,'SELECT payload FROM observations WHERE source=? AND id=?',item.id,id).first()
  return row&&await starVerified({...row,digest})?JSON.parse(row.payload):null
 }
 const index=param('version')?history.findIndex(v=>String(v.id)===param('version')):0
 if(index<0)return new Response(null,{status:404})
 const version=history[index],previous=history[index+1]
 if(!version)return staffJson({history})
 const data=await read(version)
 if(!data)return new Response(null,{status:409})
 const before=previous?await read(previous):null
 if(previous&&!before)return new Response(null,{status:409})
 const a=cityFields(data),b=before?cityFields(before):new Map()
 const changes=[]
 if(before)for(const field of new Set([...a.keys(),...b.keys()])){
  if(a.get(field)!==b.get(field))changes.push({field,from:b.get(field),to:a.get(field)})
 }
 return staffJson({collection,history,version,previous:before?previous:null,changes,data})
}

const nameSearch=new Map([['gleif','filter[entity.legalName]'],['annuaire','q'],['brreg','navn'],['prh','name']])
function cityQuery(item,term){
 if(!term)return item
 if(!nameSearch.has(item.id)||term.length>80||/[\x00-\x1f]/.test(term))return null
 const url=new URL(item.probeUrl)
 url.searchParams.set(nameSearch.get(item.id),term)
 url.searchParams.set(({gleif:'page[size]',annuaire:'per_page',brreg:'size',prh:'maxResults'})[item.id],'10')
 return {...item,id:item.id+':'+term,probeUrl:url.href}
}
function companyRows(source,data){
 const base=source.split(':')[0]
 let rows=[]
 if(base==='gleif')rows=(data.data||[]).map(r=>['LEI',r.id,r.attributes?.entity?.legalName?.name,r.attributes?.entity?.jurisdiction])
 if(base==='annuaire')rows=(data.results||[]).map(r=>['SIREN',r.siren,r.nom_complet,'FR'])
 if(base==='brreg'||base==='brreg-detail')rows=(base==='brreg'?(data._embedded?.enheter||[]):[data]).map(r=>['ORGNR',r.organisasjonsnummer,r.navn,'NO'])
 if(base==='prh')rows=(data.companies||[]).map(r=>['Y-TUNNUS',r.businessId?.value,r.names?.[0]?.name,'FI'])
 if(base==='ares')rows=[['ICO',data.ico,data.obchodniJmeno,'CZ']]
 if(base==='brasilapi')rows=[['CNPJ',data.cnpj,data.razao_social,'BR']]
 if(base==='sec')rows=[['CIK',data.cik,data.name,'US']]
 return rows.filter(([,id,name])=>id&&typeof name==='string'&&name.trim()).map(([register,id,name,country])=>({key:register+' '+id,name,country}))
}
async function cityDirectory(db,query){
 const latest=(await db.prepare('SELECT id,source,at,licence,endpoint,digest,payload FROM observations WHERE id IN (SELECT MAX(id) FROM observations GROUP BY source) ORDER BY id DESC LIMIT 80').all()).results
 const entries=new Map()
 for(const {payload,...origin} of latest){
  if(!await starVerified({...origin,payload}))continue
  let rows
  try{rows=companyRows(origin.source,JSON.parse(payload))}catch{continue}
  for(const row of rows){
   const entry=entries.get(row.key)||{...row,evidence:[]}
   if(!entry.evidence.some(e=>e.id===origin.id&&e.name===row.name))entry.evidence.push({...origin,name:row.name})
   entries.set(row.key,entry)
  }
 }
 const terms=query.toLowerCase().split(/\s+/).filter(Boolean)
 return [...entries.values()].filter(e=>terms.every(t=>[e.key,e.country,...e.evidence.map(r=>r.name)].join(' ').toLowerCase().includes(t)))
}
async function workHash(text){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
