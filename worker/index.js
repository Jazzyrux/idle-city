const schemaReady=new WeakMap()
function splitSql(text){
 const out=[];let cur='',trigger=false
 for(const line of text.split('\n')){
  const t=line.trim()
  if(!t||t.startsWith('-->'))continue
  cur+=line+'\n'
  if(/^CREATE TRIGGER/i.test(t))trigger=true
  if(trigger){if(/^END;?$/i.test(t)){out.push(cur.trim().replace(/;$/,''));cur='';trigger=false}continue}
  if(t.endsWith(';')){out.push(cur.trim().replace(/;$/,''));cur=''}
 }
 if(cur.trim())out.push(cur.trim().replace(/;$/,''))
 return out
}
async function ensureSchema(db){
 if(!db?.prepare)return
 let ready=schemaReady.get(db)
 if(!ready){
  ready=(async()=>{
   await db.prepare('CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)').run()
   const done=new Set((await db.prepare('SELECT name FROM migrations').all()).results.map(r=>r.name))
   for(const [name,text] of migrations){
    if(done.has(name))continue
    const table=/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/.exec(text)?.[1]
    if(table&&await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").bind(table).first()){
     await db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').bind(name).run()
     continue
    }
    for(const statement of splitSql(text))await db.prepare(statement).run()
    await db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').bind(name).run()
   }
  })().catch(e=>{schemaReady.delete(db);throw e})
  schemaReady.set(db,ready)
 }
 await ready
}
export default {workTick,openclawMcpTools:()=>VILLE_OPENCLAW_MCP_TOOLS.map(t=>({name:t.name,description:t.description})),trumanTick:(db,now,opts)=>villeTrumanTick(db,now,opts),openclawRoutinesTick:(db,env,opts)=>villeOpenClawRoutinesTick(db,env||{},opts),trumanTramEtat:(sec)=>trumanTramEtat(sec),atlasWriteDelivery:(...args)=>villeAtlasWriteDelivery(...args),atlasMigrateTypedIds:(...args)=>villeAtlasMigrateTypedIds(...args),atlasDeliveryId:(...args)=>villeAtlasDeliveryId(...args),atlasRegenZoneContours:(...args)=>villeAtlasRegenZoneContours(...args),atlasPendingZones:(...args)=>villeAtlasPendingZones(...args),atlasProductionOverview:(...args)=>villeAtlasProductionOverview(...args),atlasProductionDetail:(...args)=>villeAtlasProductionDetail(...args),atlasAtlasView:(...args)=>villeAtlasAtlasView(...args),async fetch(req,env,ctx){
 const url=new URL(req.url),p=url.pathname
 await ensureSchema(env.DB)
 if(p==='/healthz'){const h=await villeSanteVue(env.DB);return Response.json(h,{status:h.ok?200:503,headers:{'cache-control':'no-store'}})}
 if(typeof villeOpenAiRoute==='function'&&['/v1/chat/completions','/v1/models','/api/ville/openclaw/v1/chat/completions','/api/ville/openclaw/v1/models','/hooks/agent','/hooks/wake','/api/ville/openclaw/webhook'].includes(p)){const r=await villeOpenAiRoute(req,env,url);if(r)return r}
 if(p==='/api/truman'||p.startsWith('/api/truman/'))return trumanApi(req,env,url)
 if(p==='/api/ville/openclaw/mcp')return villeOpenClawMcp(req,env)
 if(p==='/api/ville/city'&&req.method==='GET')return Response.json(await villeCityFacts(env.DB),{headers:{'cache-control':'no-store'}})
 if(p==='/api/ville/edict'||p.startsWith('/api/ville/edict/'))return edictApi(req,env,url)
 if(p==='/api/ville/agent'||p.startsWith('/api/ville/agent/'))return agentApi(req,env,url)
 if(p==='/api/ville'||p.startsWith('/api/ville/'))return villeApi(req,env,url)
 if(p==='/api/starnet'||p.startsWith('/api/starnet/'))return starnetApi(req,env,url)
 if(p==='/travaux')return new Response('<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Analyses · Idle City</title><link rel=stylesheet href=/src/work.css><body><main></main><script type=module src=/src/work.js></script>',{headers:{'content-type':'text/html; charset=utf-8'}})
 if(p==='/api/work'){
  const service={...env,DB:env.DB,WORK_RUNNER:true}
  if(req.method!=='POST'||env.WORK_RUNNER)return workApi(req,service,url)
  const data=await req.clone().json().catch(()=>null)
  const response=await workApi(req,service,url)
  if(response.ok&&['submit','resume','restart'].includes(data?.action)){
   const processJob=async()=>{
    for(let j=0;j<4;j++)if(!await workTick(service,data.id))break
   }
   if(ctx?.waitUntil)ctx.waitUntil(processJob())
   else await processJob()
  }
  return response
 }
 if(p==='/mcp')return atlasRPC(req,env.DB)
 if(p==='/api/observatory')return observatory(req,env.DB,url)
 if(p==='/productions')return new Response('<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Production en direct · Idle City</title><link rel=stylesheet href=/src/outputs.css><meta http-equiv=refresh content="0;url=/#production"><body><main id="app"><p class="muted">Ouverture de la production dans la ville…</p><p><a href="/#production">Continuer vers Idle City</a></p></main><script>location.replace("/#production")</script><script type=module src=/src/outputs.js></script>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}})
 if(p==='/api/staff/outputs'&&req.method==='GET')return productionFeed(env.DB,url)
 if(p==='/api/staff/relay')return relay(req,env)
 if(['/api/staff/runtime','/api/staff/desk'].includes(p))env=await withRelay(env,url)
 if(p==='/api/staff/runtime'&&req.method==='GET')return supervision(env)
 if(p==='/api/staff/desk')return desk(req,env,url)
 if(p==='/api/staff/modules'&&req.method==='GET')return readExtension(env.DB,url)
 if(p==='/api/staff/documents'&&req.method==='GET')return staffJson((await env.DB.prepare('SELECT id,title,publisher,licence,updated FROM staff_documents ORDER BY updated DESC,id LIMIT 50').all()).results)
 if(p==='/api/staff/inspect'&&req.method==='GET')return inspectStaff(env.DB,url)
 if(p==='/api/staff'&&req.method==='GET')return Response.json(staffView(JSON.parse((await sql(env.DB,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'null')),{headers:{'cache-control':'no-store'}})
 if(p==='/api/staff/pulse'&&req.method==='POST'&&req.headers.get('x-city')==='1'){const out=await runOffices(env.DB,env.DESK_WEB,env.GATEWAY,env);await syncWorkspaceState(env.DB);return Response.json(out)}
 if(p==='/api/mayor')return Response.json(await env.DB.prepare('SELECT m.objective,o.label,o.lead,i.acknowledged_at FROM mayor_orders m JOIN office_inbox i ON i.order_id=m.id JOIN mayor_offices o ON o.id=i.office ORDER BY m.priority,m.issued_at LIMIT 1').first(),{headers:{'cache-control':'no-store'}})
 if(p==='/api/public-check')return publicCheck(url.searchParams.get('id'))
 if(p==='/api/bay'){const slot=url.searchParams.get('slot')==='new'?2:1;const db=env.DB;if(req.method==='GET')return Response.json(await db.prepare('SELECT * FROM bay WHERE id=?').bind(slot).first()??null,{headers:{'cache-control':'no-store'}});if(req.headers.get('x-city')!=='1')return new Response(null,{status:403});const {rev,body}=await req.json();if(typeof body!=='string'||body.length>150000)return new Response(null,{status:400});const w=await db.prepare('INSERT INTO bay VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,rev=excluded.rev WHERE bay.rev=?').bind(slot,rev+1,body,rev).run();return new Response(null,{status:w.meta.changes?200:409})}
 if(p==='/api/radar')return radar(env.DB)
 if(p==='/api/city')return new Response(null,{status:410})
 if(p==='/data/italy-zones.json'){
  // Relevé ISTAT non généralisé (~80 Mo) : lu sur disque à la demande, hors bundle.
  try{const fs=globalThis.process.getBuiltinModule('node:fs'),path=globalThis.process.getBuiltinModule('node:path');const file=path.join(globalThis.process.cwd(),'public','data','italy-zones.json');if(fs.existsSync(file))return new Response(fs.readFileSync(file),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-cache'}})}catch{}
 }
 if(p==='/ancien'||p==='/ancien/')return new Response(files['/ancien']||'<!doctype html><meta charset=utf-8><p>Ancien écran indisponible.</p>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-cache'}})
 if(!Object.hasOwn(files,p))return new Response(null,{status:404})
 const type=p==='/'?'text/html':p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'application/json'
 return new Response(files[p],{headers:{'content-type':type+'; charset=utf-8','cache-control':'no-cache'}})
}}
async function radar(db){
 const slot=Math.floor(Date.now()/300000)
 const last=await db.prepare('SELECT * FROM radar ORDER BY slot DESC LIMIT 1').first()
 const reply=x=>Response.json(x,{headers:{'cache-control':'no-store'}})
 if(last?.slot===slot)return reply(JSON.parse(last.result))
 try{
 const url='https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson'
 const r=await fetch(url,{signal:AbortSignal.timeout(8000)})
 if(!r.ok)throw Error(String(r.status))
 const feed=await r.json()
 const unique=new Map()
 for(const e of feed.features){
 const [x,y]=e.geometry?.coordinates||[],m=e.properties?.mag
 if(e.id&&[x,y,m,e.properties.time].every(Number.isFinite)&&Math.abs(x)<=180&&Math.abs(y)<=90)unique.set(e.id,{id:e.id,m,x,y,time:e.properties.time,place:e.properties.place})
 }
 const events=[...unique.values()].sort((a,b)=>b.m-a.m)
 const out={at:Date.now(),url,raw:feed.features.length,count:events.length,events:events.slice(0,10),generated:feed.metadata.generated}
 await db.prepare('INSERT OR IGNORE INTO radar VALUES (?,?)').bind(slot,JSON.stringify(out)).run()
 await db.prepare('DELETE FROM radar WHERE slot < ?').bind(slot-288).run()
 return reply(out)
 }catch{return reply({...last&&JSON.parse(last.result),failed:true})}
}
async function publicCheck(id){
 const item=JSON.parse(files['/data/starnet-catalog.json']).keyless.find(x=>x.kind==='api'&&x.id===id)
 if(!item||!item.probeUrl.startsWith('https://'))return new Response(null,{status:404})
 let http=0,json=false
 try{
 const r=await fetch(item.probeUrl,{redirect:'manual',signal:AbortSignal.timeout(10000)})
 http=r.status
 if(r.ok){
 const reader=r.body.getReader(),decoder=new TextDecoder()
 let raw='',size=0
 while(true){
 const {value,done}=await reader.read()
 if(done)break
 if((size+=value.length)>2000000){await reader.cancel();throw Error('limit')}
 raw+=decoder.decode(value,{stream:true})
 }
 json=Boolean(JSON.parse(raw+decoder.decode()))
 }
 }catch{}
 return Response.json({at:Date.now(),http,json},{headers:{'cache-control':'no-store'}})
}
