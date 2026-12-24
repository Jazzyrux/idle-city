const data=JSON.parse(files['/data/releve.json'])
function apply(s,{action:a,id,option,enabled}){
 if(!a)return
 if(a==='onboarding-start'||a==='onboarding-skip'){
  s.flags.onboarded=s.flags.tutorialSeen=true
  if(a==='onboarding-start')return sim.assignMission(s,data,'flambeau')
 }
 if(a==='toggle-night')s.nightBoost=!!enabled
 if(a==='conflict')return sim.applyConflict(s,data,id,option)
 if(a==='coup')return sim.coupDeMain(s,data,id)
 if(/^assign-(hopital|flambeau)$/.test(a))return sim.assignMission(s,data,a.split('-')[1])
 if(/^retire-(hopital|flambeau)$/.test(a))return sim.retireMission(s,a.split('-')[1])
 if(/^decree-(logement|primeNuit)$/.test(a))return sim.useDecree(s,data,a.split('-')[1])
}
async function sync(db,cmd){
 for(let i=0;i<4;i++){
  const row=await db.prepare('SELECT * FROM city WHERE id=1').first()
  const s=row?JSON.parse(row.body):world.createWorld(data,'idle-city-2026')
  if(!row)sim.computeServices(s,s.time)
  const now=Date.now()
  let report
  if(now-s.lastTick>=1000)report=sim.advance(s,data,now).report
  const result=cmd.key&&cmd.key!==row?.command?apply(s,cmd):null
  const body=JSON.stringify(s)
  const write=row?db.prepare('UPDATE city SET rev=rev+1,body=?,command=? WHERE id=1 AND rev=?').bind(body,cmd.key||row.command,row.rev):db.prepare('INSERT OR IGNORE INTO city VALUES (1,1,?,?)').bind(body,cmd.key||null)
  if((await write.run()).meta.changes)return Response.json({state:s,report:!!report,error:result?.ok===false?result.reason:null},{headers:{'cache-control':'no-store'}})
 }
 return new Response('Busy',{status:409})
}
export default {workTick,async fetch(req,env,ctx){
 const url=new URL(req.url),p=url.pathname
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
 if(p==='/productions')return new Response('<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Productions · ATLAS</title><link rel=stylesheet href=/src/outputs.css><body><main>Lecture des productions…</main><script type=module src=/src/outputs.js></script>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}})
 if(p==='/api/staff/outputs'&&req.method==='GET')return productionFeed(env.DB,url)
 if(p==='/api/staff/relay')return relay(req,env)
 if(['/api/staff/runtime','/api/staff/desk'].includes(p))env=await withRelay(env,url)
 if(p==='/api/staff/runtime'&&req.method==='GET')return supervision(env)
 if(p==='/api/staff/desk')return desk(req,env,url)
 if(p==='/api/staff/modules'&&req.method==='GET')return readExtension(env.DB,url)
 if(p==='/api/staff/documents'&&req.method==='GET')return staffJson((await env.DB.prepare('SELECT id,title,publisher,licence,updated FROM staff_documents ORDER BY updated DESC,id LIMIT 50').all()).results)
 if(p==='/api/staff/inspect'&&req.method==='GET')return inspectStaff(env.DB,url)
 if(p==='/api/staff'&&req.method==='GET')return Response.json(staffView(JSON.parse((await sql(env.DB,'SELECT snapshot FROM staff_state WHERE mission=?',jobId).first())?.snapshot||'null')),{headers:{'cache-control':'no-store'}})
 if(p==='/api/staff/pulse'&&req.method==='POST'&&req.headers.get('x-city')==='1')return Response.json(await runOffices(env.DB,env.DESK_WEB,env.GATEWAY))
 if(p==='/api/mayor')return Response.json(await env.DB.prepare('SELECT m.objective,o.label,o.lead,i.acknowledged_at FROM mayor_orders m JOIN office_inbox i ON i.order_id=m.id JOIN mayor_offices o ON o.id=i.office ORDER BY m.priority,m.issued_at LIMIT 1').first(),{headers:{'cache-control':'no-store'}})
 if(p==='/api/public-check')return publicCheck(url.searchParams.get('id'))
 if(p==='/api/bay'){const slot=url.searchParams.get('slot')==='new'?2:1;const db=env.DB;if(req.method==='GET')return Response.json(await db.prepare('SELECT * FROM bay WHERE id=?').bind(slot).first()??null,{headers:{'cache-control':'no-store'}});if(req.headers.get('x-city')!=='1')return new Response(null,{status:403});const {rev,body}=await req.json();if(typeof body!=='string'||body.length>150000)return new Response(null,{status:400});const w=await db.prepare('INSERT INTO bay VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,rev=excluded.rev WHERE bay.rev=?').bind(slot,rev+1,body,rev).run();return new Response(null,{status:w.meta.changes?200:409})}
 if(p==='/api/radar')return radar(env.DB)
 if(p==='/api/city'){
 if(req.method!=='POST'||req.headers.get('x-city')!=='1')return new Response(null,{status:403})
 return sync(env.DB,await req.json())
 }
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
