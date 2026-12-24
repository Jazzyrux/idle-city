import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {library} from './store.mjs'
import {action,snapshot,execute,recover,createCity} from './core.mjs'
import {ensure,Invalid} from './providers.mjs'
export function start({root=resolve('.idle-private'),port=3030,allowed=[],run=true}={}){
 const lib=library(root)
 for(const id of lib.ids())recover(lib.city(id))
 const server=createServer(async(req,res)=>{
  const json=(o,status=200)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(o))}
  res.setHeader('cache-control','no-store')
  res.setHeader('referrer-policy','no-referrer')
  res.setHeader('x-content-type-options','nosniff')
  res.setHeader('content-security-policy',"default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'")
  try{
   const host=req.headers.host
   if(!['localhost','127.0.0.1'].some(n=>host===n+':'+server.address().port)||req.headers.origin&&req.headers.origin!=='http://'+host||req.headers['sec-fetch-site']==='cross-site')return json({},403)
   const url=new URL(req.url,'http://'+host),p=url.pathname
   let data
   if(req.method==='POST'){
    if(req.headers['x-idle']!=='1'||req.headers['content-type']!=='application/json')return json({},403)
    let size=0;const chunks=[]
    for await(const x of req){size+=x.length;ensure(size<160000,'Requête trop volumineuse');chunks.push(x)}
    data=JSON.parse(Buffer.concat(chunks).toString())
    ensure(data&&typeof data==='object','Objet attendu')
   }else if(req.method!=='GET')return json({},405)
   if(p==='/cities'){
    if(data)return json({id:createCity(lib,data)})
    return json(lib.ids().map(id=>({id,...lib.city(id).get('SELECT name FROM settings')})))
   }
   if(p==='/city'||p==='/map'){
    const c=lib.city(url.searchParams.get('id'))
    if(p==='/city')return json(data?await action(c,data,allowed):snapshot(c))
    const slot=url.searchParams.get('slot')==='new'?2:1
    if(!data)return json(c.get('SELECT rev,body FROM map WHERE slot=?',slot)||null)
    ensure(Number.isSafeInteger(data.rev)&&data.rev>=0&&typeof data.body==='string'&&data.body.length<120000,'Sauvegarde invalide')
    const obj=JSON.parse(data.body)
    ensure(obj.tiles?.length===900,'Carte invalide')
    const saved=c.run('INSERT INTO map VALUES(?,?,?) ON CONFLICT(slot) DO UPDATE SET rev=excluded.rev,body=excluded.body WHERE map.rev=?',slot,data.rev+1,data.body,data.rev)
    return json({},saved.changes?200:409)
   }
   const file=p==='/'?'index.html':p==='/play'?'play.html':p.slice(1)
   if(data||!['index.html','blueprint.js','app.js','app.css','play.html','bay.js','urban.js','life.js','quays.js','three.js','neighborhood.css'].includes(file))return json({},404)
   const type=file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':'text/css'
   const bytes=readFileSync(new URL('./web/'+file,import.meta.url))
   res.writeHead(200,{'content-type':type+'; charset=utf-8'});res.end(bytes)
  }catch(e){json({error:e instanceof Invalid?e.message:'Opération impossible. Vérifier la configuration et la disponibilité du service.'},400)}
 })
 const active=new Set()
 const timer=run&&setInterval(()=>{
  for(const id of lib.ids()){
   if(active.has(id)||active.size>=4)continue
   active.add(id)
   execute(lib.city(id),allowed).catch(()=>console.error('Exécution interrompue')).finally(()=>active.delete(id))
  }
 },800)
 server.on('close',()=>{clearInterval(timer);lib.close()})
 return server.listen(port,process.env.IDLE_CONTAINER==='1'?'0.0.0.0':'127.0.0.1')
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 process.umask(0o077)
 const server=start({root:process.env.IDLE_DATA||resolve('.idle-private'),port:Number(process.env.PORT||3030),allowed:(process.env.IDLE_LOCAL_ORIGINS||'').split(',').map(s=>s.trim())})
 server.on('listening',()=>console.log('Idle City • http://127.0.0.1:'+server.address().port))
}
