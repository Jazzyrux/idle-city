import * as T from './three.js'
import * as Life from './life.js'
import {quays} from './quays.js'
import {getProduction,refreshProduction,productionDown,cycleSummary,ageText} from './city.js'
import {openFiche,openProduction,productionSummaryHtml,liveDeliveryButton} from './outputs.js'
import {openOrganisation,hierarchieSummaryHtml} from './organisation.js'
import {refreshAutonomie,autonomieSummaryHtml,officeAutonomieHtml} from './autonomie.js'
import {refreshDroits,piecesSummaryHtml,officeDroitsHtml} from './pieces.js'
import {openAgentComputer} from './computer.js'
import {DASH,dash,numDash,countDash,valueDash,clockDash,deliveryView,officeAgentView,zoneName,hierarchyState} from './atelier-model.js'
import {openEcran,refreshEcran,drawEcranPanel} from './ecran.js'
const $=id=>document.getElementById(id),C=document.querySelector('canvas'),rand=i=>Math.abs(Math.sin(i*736.11+2)*15467)%1
const endpoint='/api/bay'
let s={cash:18000,day:1},rev=0,ready=false,dirty=false,saving=false,night=false,err=''
let msgTimer
function message(msg){const n=$('note');if(!n)return;n.textContent=msg||'';clearTimeout(msgTimer);if(msg)msgTimer=setTimeout(()=>{if(n.textContent===msg)n.textContent=''},6000)}
function logCity(text){
 s.events??=[];s.events.unshift({day:s.day,text});s.events.length=Math.min(60,s.events.length)
}
// ── Production réelle visible dans la ville : journal, compteur, trajets et primes ──
function themeIsland(key){
 const c=s.life,g=c?.growth||{},land=Math.max(1,g.land||c?.land||1)
 const k=(g.themes||[]).findIndex(t=>t.key===key)
 return k>=0?k%land:district
}
function agentIsland(d){
 const id=d?.agent?.id,name=d?.agent?.name
 const a=citizens.find(c=>c.charId===id||c.name===name)
 return a?a.zone:district
}
function spawnFlight(d){
 const v=deliveryView(d)
 if(!v.id)return
 const oi=agentIsland(d),di=themeIsland(d.theme)
 const [ox,oz]=Life.origin(oi),[tx,tz]=Life.origin(di)
 const palette=[0xffd166,0x8ff0d0,0xff9f6e,0xb79cff,0x7be0ff]
 const color=palette[[...String(v.theme)].reduce((n,c)=>n+c.charCodeAt(0),0)%palette.length]
 flights.push({id:v.id,start:clock,dur:5200,from:{x:ox+2.45,z:oz-2.35},to:{x:tx+4.7,z:tz-2.25},color})
}
function handleProduction(p){
 if(!p||typeof p!=='object')return false
 if(typeof p.total==='number'&&Number.isFinite(p.total))liveTotal=p.total
 const recent=Array.isArray(p.recent)?p.recent:[]
   if(!deliveriesReady){
  deliveriesReady=true
  for(const d of recent)if(d?.id)seenDeliveries.add(d.id)
  liveFeed=recent.slice(0,12).map(d=>({id:d.id,at:d.writtenAt||d.at||d.measuredAt,delivery:d})).filter(x=>x.id)
  trackHierarchy(p.hierarchie)
  return false
 }
 const fresh=recent.filter(d=>d&&d.id&&!seenDeliveries.has(d.id))
 if(!fresh.length){trackHierarchy(p.hierarchie);return false}
 for(const d of fresh.slice().reverse()){
  seenDeliveries.add(d.id)
  const v=deliveryView(d)
  liveFeed.unshift({id:d.id,at:d.writtenAt||d.at||d.measuredAt||Date.now(),delivery:d})
  liveFeed=liveFeed.slice(0,30)
  if(s.life&&typeof s.cash==='number')s.cash+=DELIVERY_BOUNTY
  const isl=themeIsland(d.theme)
  for(const a of citizens.filter(x=>x.zone===isl)){
   const r=s.life?.records?.[a.key]
   if(r){r[0]=Math.min(100,r[0]+4);r[1]=Math.min(100,r[1]+2)}
  }
  logCity(`${v.agent} · ${v.value} → ${v.zone} · +${DELIVERY_BOUNTY} ₳`)
  spawnFlight(d)
  message(`${v.agent} a livré ${v.value} → ${v.zone}`)
 }
 dirty=true;stamp=''
 checkObjectives()
 if(typeof refreshFacts==='function')refreshFacts()
 trackHierarchy(p.hierarchie)
 return true
}
async function save(){
 if(!ready||saving||!dirty||s.life?.count&&!citizens.length)return
 saving=true;dirty=false
 const el=$('saveState');if(el)el.textContent='Enregistrement…'
 try{let r=await fetch(endpoint,{method:'POST',headers:{'x-city':'1'},body:JSON.stringify({rev,body:JSON.stringify(s)}),keepalive:JSON.stringify(s).length<45000})
 if(r.status===409){
  // Le journal serveur (mission, ordre) a avancé la version : on reprend son numéro et on réenregistre l'état du joueur.
  const g=await fetch(endpoint,{cache:'no-store'}),row=g.ok?await g.json():null
  if(row){rev=row.rev;dirty=true;err=''}
 }else if(!r.ok)throw Error();else{rev++;err=''}}
 catch{dirty=true;err='Hors ligne'}finally{saving=false;const el2=$('saveState');if(el2)el2.textContent=saveLabel()}}
const V=T.Vector3,scene=new T.Scene(),cam=new T.PerspectiveCamera(42,1,.08,160)
function software(){
 const ctx=C.getContext('2d')
 let image,depth,W,H,old=''
 return {shadowMap:{},setPixelRatio(){},setSize(w,h){
 const k=Math.min(1,1350/w);W=C.width=w*k;H=C.height=h*k;image=ctx.createImageData(W,H);depth=new Float32Array(W*H);old=''
 },render(scene,cam){
 const hash=[stamp,angle,pitch,radius,target.x,target.z,Math.floor(clock/100)].join(',')
 if(hash===old)return;old=hash
 cam.updateMatrixWorld();depth.fill(0)
 const buf=new Uint32Array(image.data.buffer)
 buf.fill(building?0xff302115:night?0xff452313:0xffb69744)
 const pv=new T.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
 const local=new T.Matrix4(),matrix=new T.Matrix4(),color=new T.Color(),v=new T.Vector3()
 function triangle(a,b,c,rgb){
 let ax=a[0],ay=a[1],bx=b[0],by=b[1],cx=c[0],cy=c[1]
 let dx=bx-ax,dy=by-ay,ex=cx-ax,ey=cy-ay,det=dx*ey-dy*ex
 if(det>=-.04||a[2]<=0||b[2]<=0||c[2]<=0)return
 let x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(W-1,Math.floor(Math.max(ax,bx,cx))),y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(H-1,Math.floor(Math.max(ay,by,cy)))
 let k=1/det
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
 let u=((x-ax)*ey-(y-ay)*ex)*k,w=(dx*(y-ay)-dy*(x-ax))*k
 if(u<-.00001||w<-.00001||u+w>1.00001)continue
 let d=a[2]+(b[2]-a[2])*u+(c[2]-a[2])*w,idx=y*W+x
 if(d>depth[idx]){depth[idx]=d;buf[idx]=rgb}
 }}
 for(let mesh of [...city.children,traffic,peopleMesh]){
 const g=mesh.geometry,p=g.attributes.position,n=g.attributes.normal,idx=g.index?.array
 const pts=Array.from({length:p.count},()=>[0,0,0])
 for(let i=0;i<mesh.count;i++){
 mesh.getMatrixAt(i,local);matrix.multiplyMatrices(pv,local)
 const e=matrix.elements
 if(e[15]<.01||Math.abs(e[12])>e[15]+3||Math.abs(e[13])>e[15]+6)continue
 mesh.getColorAt(i,color);color.convertLinearToSRGB()
 for(let j=0;j<p.count;j++){
 v.fromBufferAttribute(p,j)
 let k=1/(e[3]*v.x+e[7]*v.y+e[11]*v.z+e[15])
 v.applyMatrix4(matrix);pts[j][0]=(v.x+1)*W/2;pts[j][1]=(1-v.y)*H/2;pts[j][2]=k}
 for(let j=0;j<(idx?.length??p.count);j+=3){
 let a=idx?idx[j]:j,b=idx?idx[j+1]:j+1,d=idx?idx[j+2]:j+2
 let f=mesh.material===glow?1:(night?.44:1)*(.78+.28*n.getY(a)-.16*n.getX(a)+.12*n.getZ(a))
 let rgb=0xff000000|(Math.min(255,255*color.r*f)|0)|(Math.min(255,255*color.g*f)<<8)|(Math.min(255,255*color.b*f)<<16)
 triangle(pts[a],pts[b],pts[d],rgb)
 }
 }}
 ctx.putImageData(image,0,0)
 }}
}
const renderer=(C.getContext('webgl2',{antialias:true,powerPreference:'high-performance'})||C.getContext('webgl',{antialias:true}))?new T.WebGLRenderer({canvas:C,antialias:true,powerPreference:'high-performance'}):software()
renderer.setPixelRatio(Math.min(devicePixelRatio,1.65))
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
renderer.shadowMap.autoUpdate=false
const light=new T.DirectionalLight(0xffeed3,2.3),sky=new T.HemisphereLight(0xdff5ff,0xbfc2a2,1.8)
light.position.set(-7,29,24);light.target.position.set(14,0,14)
light.castShadow=true;light.shadow.mapSize.set(2048,2048)
Object.assign(light.shadow.camera,{left:-23,right:23,top:23,bottom:-23,near:.1,far:85})
light.shadow.camera.updateProjectionMatrix();light.shadow.normalBias=.013;light.shadow.bias=-.00018
scene.add(light,sky,light.target)
scene.background=new T.Color('#bfe5f3');scene.fog=new T.FogExp2(0xc3e6ee,.018)
let city=new T.Group();scene.add(city)
const sea=new T.Mesh(new T.PlaneGeometry(220,220,160,160),new T.MeshPhongMaterial({color:0x379bb1,shininess:32,specular:0x679ba2,flatShading:true}))
sea.rotation.x=-Math.PI/2;sea.position.set(14,-.115,14);sea.receiveShadow=true;scene.add(sea)
const seaPos=sea.geometry.attributes.position
for(let i=0;i<seaPos.count;i++)seaPos.setZ(i,rand(i)*.065)
sea.geometry.computeVertexNormals()
const cube=new T.BoxGeometry(),pine=new T.ConeGeometry(.5,1,8),ball=new T.IcosahedronGeometry(.5,0),round=new T.CylinderGeometry(.5,.5,1,14),roof=new T.ConeGeometry(.7,1,4).rotateY(Math.PI/4)
const mat=new T.MeshStandardMaterial({roughness:.86}),glass=new T.MeshStandardMaterial({roughness:.29,metalness:.24}),glow=new T.MeshBasicMaterial(),tmp=new T.Object3D()
let groups,lot,lights=[],vehicles,stamp='',angle=.74,pitch=.61,radius=16,target=new V(13,1,13)
function add(g,x,y,z,w,h,d,col,m=mat,rot=0){
 let key=g.id+'-'+m.id
 let batch=groups[key]??={g,m,list:[]}
 tmp.position.set(x,y+h/2,z);tmp.scale.set(w,h,d);tmp.rotation.set(0,rot,0);tmp.updateMatrix()
 batch.list.push([tmp.matrix.clone(),new T.Color(col),lot])
}
function box(...v){add(cube,...v)}
function tree(x,z,h,k){
 box(x,0,z,.048,h*.52,.048,0x74543e)
 add(k>.5?pine:ball,x,h*.23,z,h*.57,h*.84,h*.57,[0x488556,0x36785b,0x70a452,0x286651][Math.floor(k*4)])
}
function tower(x,z,h,w,k,res){
 const facade=res?0xe9dcc5:[0x33708b,0x426b83,0x598f9f,0x294964][k%4]
 if(!res&&k%5===0){
 for(let j=0;j<3;j++){
 let ww=w*(1-j*.17),base=h*j/3
 add(round,x,base,z,ww,h/3,ww,j===1?0x377e89:0x4d97a0,glass)
 for(let f=0;f<4;f++)add(round,x,base+f*h/12,z,ww+.02,.03,ww+.02,night&&f===2?0xffdd83:0xd6e9df,night&&f===2?glow:mat)
 }
 add(round,x,h,z,w*.67,.05,w*.67,0xe5f6fc);return
}
let step=res?.22:.205,floors=Math.ceil(h/step)
 h=floors*step
 box(x,.02,z,w,h,w,facade,res?mat:glass)
 for(let j=0;j<floors;j++){
 let y=.05+j*step
 let on=night&&rand(k+j)>.53
 box(x,y,z,w+.012,.12,w+.012,on?0xffdc8f:res?0x527589:[0x467586,0x62969a,0x708698,0x506b87][k%4],on?glow:glass)
 if(j%3===0||res)box(x,y+.122,z,w+.044,.026,w+.044,0xece7d9)
 }
 for(let side of [-1,1])for(let f of [-.465,-.15,.15,.465]){
 const color=res?0xf3e2cb:[0xdbc9af,0xc1d3d5,0x264356,0x375568][k%4]
 box(x+w*f,0,z+w*.5*side,.029,h,.04,color)
 box(x+w*.5*side,0,z+w*f,.04,h,.029,color)}
 box(x,h+.02,z,w+.04,.055,w+.04,0xf4f1e5)
 box(x,h+.075,z,w*.88,.023,w*.88,0x929e9e)
 box(x-.07,h+.1,z,.21,.125,.23,0xc7d2ce)
 for(let j=0;j<3;j++)box(x+.14,h+.1,z-.12+j*.105,.09,.075,.073,0xe4e4d8)
 if(!res&&k%3===1){box(x,h+.19,z,.02,.63,.02,0x81969d);box(x,h+.81,z,.037,.04,.037,0xff5443,glow)}
}
const offices=['Territoires','Adresses','Entreprises','Mobilité','Environnement','Catalogues']
const slugs=['territoires','adresses','entreprises','mobilite','environnement','catalogues']
const colors=[0x26d6be,0xfab852,0x7489ff,0xe88276,0x8dc959,0xb48ded]
const floors={
 'Siège ATLAS':['Direction','Conseil','Stratégie','Supervision','Cartographie','Archives'],
 'Centre Data':offices,
 'StarNet':['Recherche','Modèles','Entraînement','Tests','Qualité','Évaluation'],
 'Informatique':['Calcul','Stockage','Réseau','Serveurs','Sauvegarde','Maintenance'],
 'Université':['Accueil','Formation','Bibliothèque','Atelier','Examens','Recherche'],
 'Mairie':['Urbanisme','Finances','Cadastre','Population','Transports','Conseil'],
 'Entreprise':['Accueil','Bureaux','Réunions','Production','Ventes','Comptabilité'],
 'Habitation':['Entrée','Cuisine','Séjour','Chambre','Bureau','Terrasse'],
 'Hôpital':['Urgences','Accueil','Consultation','Laboratoire','Soins','Pharmacie'],
 'Réseaux':['Énergie','Eau','Transport','Port','Atelier','Régulation'],
 'Bureau de quartier':['Accueil','Bureau des sources','Analyses','Mairie','Bases','Nuit']
}
// ── Bureaux visitables : données réelles de l'organisation et de la production ──
const OFFICE_BUILDINGS=new Set(['Centre Data','Mairie','Informatique','Siège ATLAS','StarNet','Bureau de quartier'])
let org=null,villePeople=[]
let officeState={building:'',loading:false,error:'',at:0,bureaux:[],agents:[],deliveries:[],exchanges:[]}
const officeStatusLabels={ready:'disponible',working:'en cours',done:'a livré',blocked:'bloqué'}
function officesForBuilding(name){
 const list=Array.isArray(org?.bureaux)?org.bureaux:[]
 if(name==='Bureau de quartier'){
  const ids=new Set()
  for(const a of citizens.filter(c=>c.zone===district)){
   const raw=a.office||''
   const b=list.find(x=>x.id===raw||x.label===raw||x.channel===raw||x.building===raw)
   if(b)ids.add(b.id)
  }
  return ids.size?list.filter(b=>ids.has(b.id)):list.slice()
 }
 return list.filter(b=>b.building===name)
}
function buildOfficeAgents(bureaux){
 const prod=getProduction()
 const workingMap=new Map((prod?.working?.agents||[]).map(w=>[w.agent?.id,w]))
 const prodMap=new Map((prod?.agents||[]).map(a=>[a.id,a]))
 const liveMap=new Map((villePeople||[]).map(p=>[p.id,p]))
 const ids=new Set((bureaux||[]).map(b=>b.id))
 const labels=new Map((org?.bureaux||[]).map(b=>[b.id,b.label]))
 return (org?.personnages||[]).filter(p=>ids.has(p.office)).map(p=>{
  const v=officeAgentView(p,liveMap.get(p.id),workingMap.get(p.id),prodMap.get(p.id))
  v.bureauId=p.office||''
  v.bureauLabel=labels.get(p.office)||v.bureau||DASH
  return v
 })
}
function monitorAgentsForRoom(name,roomName){
 if(!OFFICE_BUILDINGS.has(name))return []
 return buildOfficeAgents(officesForBuilding(name)).filter(a=>a.room===roomName)
}
function officeDeliveries(bureaux){
 const ids=new Set((bureaux||[]).map(b=>b.id))
 const prod=getProduction()
 const seen=new Set(),out=[]
 for(const d of (officeState.deliveries||[]).concat(prod?.recent||[])){
  if(!d||!d.id||seen.has(d.id))continue
  const bureauId=d.bureau?.id||''
  const agentId=d.agent?.id||''
  if((bureauId&&ids.has(bureauId))||(agentId&&officeState.agents.some(a=>a.id===agentId))){
   seen.add(d.id);out.push(d)
  }
 }
 return out.sort((a,b)=>String(b.writtenAt||b.at||'').localeCompare(String(a.writtenAt||a.at||''))).slice(0,12)
}
async function refreshOffice(force=false){
 const name=building
 if(!OFFICE_BUILDINGS.has(name))return
 if(!force&&((officeState.building===name&&Date.now()-officeState.at<6000)||officeState.loading))return
 if(officeState.building!==name)officeState={building:name,loading:true,error:'',at:0,bureaux:[],agents:[],deliveries:[],exchanges:[]}
 else officeState.loading=true
 try{
  const [p,people]=await Promise.all([
   refreshProduction(),
   fetch('/api/ville/personnages',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null)
  ])
  if(!org){try{const r=await fetch('/api/ville/organisation',{cache:'no-store'});if(r.ok)org=await r.json()}catch{}}
  if(people?.personnages)villePeople=people.personnages
  if(building!==name)return
  const bureaux=officesForBuilding(name)
  const [details,exchanges]=await Promise.all([
   Promise.all(bureaux.map(b=>fetch('/api/ville/edict/production?kind=bureau&id='+encodeURIComponent(b.id),{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null))),
   fetch('/api/ville/agent/exchanges?bureau='+encodeURIComponent(bureaux.map(b=>b.id).join(','))+'&limit=20',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null)
  ])
  if(building!==name)return
  officeState.bureaux=bureaux
  officeState.agents=buildOfficeAgents(bureaux)
  officeState.deliveries=details.flatMap(d=>d?.deliveries||[])
  officeState.exchanges=exchanges?.echanges||[]
  officeState.error=p?'':(productionDown()?'Production indisponible':'Lecture de la production…')
  officeState.at=Date.now()
 }catch(e){officeState.error=String(e?.message||e)}
 finally{
  officeState.loading=false
  if(building===name){stamp='';panel()}
 }
}
let building='',room=0,previous
const safe=str=>String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const seats=[[4,17,19,23],[0,1,15,24],[2,3,5,8,16,18],[7,12,20],[13,14,21,22,26],[6,9,10,11,25]]
const screens=new T.Group()
scene.add(screens)
// ── Grand écran flottant dans l'air de la ville : panneau 3D lisible en tournant, clic → plein écran ──
const airCanvas=document.createElement('canvas');airCanvas.width=1024;airCanvas.height=480
const airTexture=new T.CanvasTexture(airCanvas)
const airScreen=new T.Mesh(new T.PlaneGeometry(8.6,4.03),new T.MeshBasicMaterial({map:airTexture,transparent:true,side:T.DoubleSide}))
airScreen.position.set(13,6.6,13);airScreen.name='ecranAir';airScreen.visible=false
scene.add(airScreen)
function paintAirScreen(){drawEcranPanel(airCanvas.getContext('2d'),airCanvas.width,airCanvas.height);airTexture.needsUpdate=true;stamp=''}
paintAirScreen()
window.addEventListener('ecran-updated',paintAirScreen)
const roomLabels=new T.Group()
scene.add(roomLabels)
function membersAt(j){
 const s=feed.staff,live=s?.live?.expires>Date.now()?s.live.agents:[]
 return (s?.agents||[]).filter(a=>seats[j].includes(a.i)||(a.i>=27&&a.i%6===j))
  .map(a=>live.find(b=>b.i===a.i)||a)
  .sort((a,b)=>Number(a.state==='idle')-Number(b.state==='idle')||(b.last||0)-(a.last||0))
}
function addMonitor(x,z,a){
 const c=document.createElement('canvas')
 c.width=512;c.height=320
 const ctx=c.getContext('2d')
 ctx.fillStyle=a?'#06202b':'#0b1a22';ctx.fillRect(0,0,512,320)
 if(a){
  const call=a.calls?.at(-1)
  const lines=[
   [a.name+' · '+(officeStatusLabels[a.status]||a.state||DASH),'bold 34px system-ui','#74f5ce'],
   [a.role||a.bureauLabel||DASH,'22px system-ui','#ffd995'],
   [a.taskId?'Tâche '+a.task:(a.action||call?.tool||DASH),'24px monospace','#ecfaff'],
   [a.zone?'→ '+a.zone:(a.detail||DASH),'22px system-ui','#bfe6f0'],
   [(a.deliveriesText!=null&&a.deliveriesText!==DASH?a.deliveriesText+' livr. · ':'')+(a.atText||DASH),'20px monospace','#9dc3c3'],
  ]
  for(const [n,[line,font,color]] of lines.entries()){
   ctx.font=font;ctx.fillStyle=color;ctx.fillText(String(line||DASH).slice(0,44),16,46+n*58,480)
  }
  ctx.fillStyle='#74f5ce';ctx.fillRect(16,310,480,4)
 }else{
  ctx.font='bold 30px system-ui';ctx.fillStyle='#6f8fa0';ctx.fillText('Poste libre',16,64,480)
  ctx.font='21px system-ui';ctx.fillStyle='#547383';ctx.fillText('Aucun agent affecté à ce poste',16,108,480)
 }
 const map=new T.CanvasTexture(c)
 const mesh=new T.Mesh(new T.PlaneGeometry(.84,.44),new T.MeshBasicMaterial({map}))
 mesh.position.set(x,1.2,z-.108);mesh.userData.agentId=a?.id||null;mesh.userData.agent=a?.i??null;mesh.userData.monitor=true;screens.add(mesh)
}
function addRoomLabel(x,z,title,sub,hue){
 const c=document.createElement('canvas');c.width=512;c.height=176
 const ctx=c.getContext('2d')
 ctx.fillStyle='#0a1f2d';ctx.fillRect(0,0,512,176)
 ctx.fillStyle='#'+hue.toString(16).padStart(6,'0');ctx.fillRect(0,0,14,176)
 ctx.font='bold 54px system-ui';ctx.fillStyle='#eafaf7';ctx.fillText(String(title||DASH).slice(0,20),30,74,466)
 ctx.font='26px system-ui';ctx.fillStyle='#ffd995';ctx.fillText(String(sub||DASH).slice(0,40),30,128,466)
 const mesh=new T.Mesh(new T.PlaneGeometry(2.9,.72),new T.MeshBasicMaterial({map:new T.CanvasTexture(c)}))
 mesh.position.set(x,1.95,z-1.83);roomLabels.add(mesh)
}
function interior(){
 const ink=0x2b4a5e,oak=0xd9b486,wall=0x34566b,sideWall=0x6f8f9d
 lot=-1;box(13,-.38,13,12.5,.34,8.2,0x1e3a4d)
 for(let j=0;j<6;j++){
 lot=1000+j
 const x=9+4*(j%3),z=11+4*(j>=3),hue=colors[j]
 const roomName=floors[building][j]
 const roomAgents=OFFICE_BUILDINGS.has(building)?monitorAgentsForRoom(building,roomName):[]
 const roomBureaux=OFFICE_BUILDINGS.has(building)?officesForBuilding(building).filter(b=>b.room===roomName):[]
 const roomDeliveries=roomBureaux.reduce((n,b)=>n+(officeState.building===building?(officeState.deliveries||[]):[]).filter(d=>d.bureau?.id===b.id).length,0)
 const sub=OFFICE_BUILDINGS.has(building)?`${roomAgents.length} agent(s) · ${roomDeliveries} livraison(s)`:`${building} · poste ${j+1}`
 box(x,-.04,z,3.98,.08,3.98,room===j?0xe4f3ec:0xa9c2cc)
 box(x,.04,z-1.91,4,1.48,.12,wall)
 box(x-1.94,.04,z,.1,.8,3.9,sideWall)
 box(x,1.52,z-1.91,4,.07,.14,hue,glow)
 addRoomLabel(x,z,roomName,sub,hue)
 if(building!=='Habitation'){box(x,.48,z-1.82,2.58,.87,.04,0x0a2232)
 if(building==='Centre Data'){
 const series=feed.staff?.agents?[feed.staff.agents.filter(a=>a.state==="ok"&&[[4,17,19,23],[0,1,15,24],[2,3,5,8,16,18],[7,12,20],[13,14,21,22,26],[6,9,10,11,25]][j].includes(a.i)).length]:(feed.history?.length?feed.history:feed.release?[feed.release]:[]).slice(-6).map(p=>{
 const v=p.report.results[slugs[j]]
 return [()=>p.report.results.integration.located,()=>v.length,()=>Object.values(v).reduce((a,b)=>a+b,0),()=>v.prices_joined,()=>v,()=>v.added][j]()
 })
 const top=Math.max(1,...series)
 series.forEach((n,i)=>box(x-1+i*.4,.54,z-1.78,.25,.02+n/top*.69,.04,hue,glow))
 }else for(let u=0;u<10;u++)box(x-1.06+u*.23,.54,z-1.78,.13,.12+rand(u+45*j)*.6,.04,hue,glow)}
 box(x,0,z+.05,3.2,.05,2.2,room===j?hue:0x81969e)
 const hospital=building==='Hôpital'
 if(building==='Habitation'||hospital){
 const white=0xf6f2df
 if(hospital||j===3){
 for(let side of hospital?[-1,1]:[0]){
 let X=x+side*.8
 box(X,.09,z,.99,.32,1.96,ink);box(X,.41,z,1,.16,1.96,white)
 box(X,.57,z+.29,1,.09,1.23,hospital?0x65bfda:hue);box(X,.57,z-.65,.81,.14,.42,white)
 box(X,.08,z-.98,1,.85,.09,oak)
 if(hospital){box(X+.54,.06,z-.64,.045,1.3,.045,ink);box(X+.54,1.2,z-.64,.3,.13,.14,white)}
 }
 }else if(j===1){
 box(x,0,z-.92,3,.85,.7,white);box(x,.85,z-.92,3.1,.08,.75,oak)
 for(let side of [-1,1])add(round,x+side*.25,.94,z-.9,.32,.025,.32,ink)
 box(x,.07,z+.6,1.65,.64,.65,oak);box(x,.71,z+.6,1.8,.08,.8,white)
 }else{
 box(x,.07,z+.78,2.38,.4,.72,hue);box(x,.47,z+1.04,2.38,.51,.22,hue)
 for(let k of [-1,1])box(x+k,.47,z+.7,.2,.21,.65,hue)
 add(round,x,.06,z-.2,.19,.35,.19,ink);add(round,x,.41,z-.2,1.04,.065,1.04,oak)
 tree(x+1.3,z-1,1.6,.45)
 }
 }else if(building==='Informatique'||building==='Réseaux'||(building==='StarNet'&&j%2===0)){
 for(let k of [-1,0,1]){
 box(x+k,.05,z,.76,1.55,.94,ink)
 for(let q=0;q<9;q++){box(x+k,.16+q*.15,z+.48,.68,.115,.04,0x4e6372);box(x+k+.2,.2+q*.15,z+.51,.18,.04,.04,hue,glow)}
 }
 }else if((building==='Siège ATLAS'||building==='Mairie'||building==='Université')&&j%2===1){
 add(round,x,.05,z,.35,.66,.35,ink);add(round,x,.71,z,1.94,.09,1.94,oak)
 for(let k=0;k<6;k++){let X=x+Math.cos(k*1.047)*1.29,Z=z+Math.sin(k*1.047)*1.29;box(X,.08,Z,.17,.36,.17,ink);box(X,.44,Z,.52,.14,.52,hue)}
 }else
 for(let side of [-1,1]){
 let X=x+side*.76
 for(let e of [-.53,.53])box(X+e,.06,z,.07,.64,.65,ink)
 box(X,.7,z,1.46,.09,.82,oak)
 box(X,.79,z-.16,.08,.23,.1,ink); box(X,.93,z-.18,.84,.48,.07,ink)
 if(OFFICE_BUILDINGS.has(building))addMonitor(X,z,roomAgents[side<0?0:1])
 else{box(X,.98,z-.13,.75,.39,.02,0x244759);for(let r=0;r<4;r++)box(X-.09,1+r*.085,z-.11,.25+.28*rand(j+r),.025,.02,hue,glow)}
 box(X,.79,z+.19,.55,.025,.18,ink)
 box(X,.05,z+.8,.1,.4,.1,ink);box(X,.45,z+.8,.54,.12,.52,ink)
 box(X,.51,z+1.02,.55,.48,.09,ink)
 }
 add(round,x+1.52,.04,z-1.23,.41,.39,.41,0xe5dec7)
 add(ball,x+1.52,.42,z-1.23,.68,.89,.68,0x418962)
 if(j===room)box(x,.055,z+1.85,3.89,.045,.09,hue,glow)
 // Les agents réellement présents dans chaque pièce travaillent à leur poste, visibles depuis tout le bâtiment.
 for(const [idx,a] of roomAgents.slice(0,4).entries()){
  const side=idx%2?1:-1,row=Math.floor(idx/2)
  const X=x+side*.76,Z=z+.55+row*.32
  const col=[0xf15842,0x16758c,0xffbd44,0x7745aa,0x2f976b,0xff737f][String(a.id||idx).length%6]
  add(round,X,.08,Z,.25,.46,.22,col)
  add(ball,X,.59,Z,.27,.28,.27,[0xecaa72,0x955638,0xffc69b][String(a.id||'').length%3])
  add(round,X,.84,Z,.16,.05,.16,0x3a2c31)
 }
 }
}
function interiorHash(name,j){return '#interieur/'+encodeURIComponent(name)+'/'+j}
function parseInteriorHash(h){
 const m=/^#interieur\/([^/]+)\/(\d+)$/.exec(h||location.hash)
 if(!m)return null
 let name;try{name=decodeURIComponent(m[1])}catch{return null}
 const j=+m[2]
 if(!floors[name]||!(j>=0&&j<floors[name].length))return null
 return {name,j}
}
function enter(name,j,opts={}){
 if(!floors[name])return
 const push=opts.push!==false
 if(j==null||!Number.isInteger(j)||j<0||j>=floors[name].length){
  if(name==='Bureau de quartier')j=0
  else{const b=officesForBuilding(name)[0],k=b?floors[name].indexOf(b.room):-1;j=k>=0?k:0}
 }
 if(!building)previous=[angle,pitch,radius,target.clone(),night]
 night=false;building=name;room=j;document.body.classList.add('inside');$('note').replaceChildren()
 angle=.23;pitch=.75;radius=innerWidth<650?10:13;target.set(innerWidth<650?9+4*(j%3):13,.32,innerWidth<650?11+4*(j>=3)+.6:14)
 stamp='';panel()
 if(push&&location.hash!==interiorHash(name,j))history.pushState({interior:name,room:j},'',interiorHash(name,j))
 if(OFFICE_BUILDINGS.has(name))refreshOffice(true)
}
function leaveInternal(){
 if(!building)return
 if(location.hash.startsWith('#interieur/'))history.replaceState(null,'',location.pathname+location.search)
 building=''
 if(previous)[angle,pitch,radius,target,night]=previous
 else{angle=.74;pitch=.61;radius=16;target.set(13,1,13);night=false}
 document.body.classList.remove('inside');stamp='';renderHud()
}
function leave(){
 if(!building)return
 if(history.state?.interior){history.back();return}
 leaveInternal()
}
function syncFromLocation(){
 const t=parseInteriorHash(location.hash)
 if(t){if(t.name!==building||t.j!==room)enter(t.name,t.j,{push:false});return}
 if(location.hash==='#italie'){enter('Centre Data',null,{push:false});return}
 if(building)leaveInternal()
}
addEventListener('popstate',syncFromLocation)
function officeHierarchyHtml(bureaux){
 const h=getProduction()?.hierarchie
 if(!h)return ''
 const ids=new Set((bureaux||[]).map(b=>b.id))
 const missions=(h.missions||[]).filter(m=>ids.has(m.bureau)).slice(0,6)
 const projectIds=new Set(missions.map(m=>m.projet))
 const projects=(h.projects||[]).filter(p=>projectIds.has(p.id)||projectIds.has(p.parent)).slice(0,4)
 const rows=missions.map(m=>`<button type="button" class="liveRow" data-open-organisation="mission:${esc(m.id)}"><span class="liveTxt"><b>${esc(dash(m.label))}</b><small>${esc(hierarchyState(m.statut))}${m.resultat?' · '+esc(String(m.resultat).slice(0,90)):''}</small></span></button>`).join('')
 const blocked=projects.filter(p=>p.statut==='bloque').map(p=>`<button type="button" class="liveRow" data-open-organisation="project:${esc(p.id)}"><span class="liveTxt"><b>${esc(dash(p.label))}</b><small>projet bloqué · ${esc(String(p.details?.restantes ?? '—'))} mesure(s) restante(s)</small></span></button>`).join('')
 if(!rows&&!blocked)return ''
 return `<h3>Missions et projets du bureau</h3><div class="officeDeliveries">${blocked}${rows}</div>`
}
function officePanelHtml(name){
 const bureaux=officeState.building===name?officeState.bureaux:officesForBuilding(name)
 const agents=officeState.building===name?officeState.agents:buildOfficeAgents(bureaux)
 const deliveries=officeDeliveries(bureaux)
 const label=floors[name][room]
 const bureauBtns=bureaux.map(b=>`<button type="button" class="officeChip" data-fiche="bureau:${esc(b.id)}"><small>Bureau</small><b>${esc(dash(b.label))}</b></button>`).join('')
 const agentHtml=agents.map(a=>{
  const ri=floors[name].indexOf(a.room)
  return `<article class="officeAgent${a.room===label?' here':''}">
   <button type="button" class="officeAgentMain" data-computer="${esc(a.id)}" aria-label="Ouvrir l’ordinateur de ${esc(a.name)}">
    <span class="glyph">${esc(a.glyph)}</span>
    <span class="who"><b>${esc(a.name)}</b><small>${esc(a.role)} · ${esc(a.bureauLabel)}</small></span>
    <span class="st ${esc(a.status)}">${esc(officeStatusLabels[a.status]||dash(a.status))}</span>
   </button>
   <dl class="officeFacts">
    <div><dt>Poste</dt><dd>${esc(dash(a.room))}${a.room===label?' · ici':''}</dd></div>
    <div><dt>Tâche en cours</dt><dd>${a.taskId?`<button type="button" class="inlineLink" data-fiche="task:${esc(a.taskId)}">${esc(a.task)}</button>`:esc(a.task)}</dd></div>
    <div><dt>Ce qu’il fait</dt><dd>${esc(a.action)}</dd></div>
    <div><dt>Détail</dt><dd>${esc(a.detail)}</dd></div>
    <div><dt>Zone</dt><dd>${a.zoneKey?`<button type="button" class="inlineLink" data-fiche="zone:${esc(a.zoneKey)}">${esc(a.zone)}</button>`:esc(a.zone)}</dd></div>
    <div><dt>Dernière action</dt><dd>${esc(a.atText)}</dd></div>
   </dl>
   <div class="officeAgentActions"><button type="button" class="mini" data-fiche="agent:${esc(a.id)}">Fiche complète</button>${ri>=0&&a.room!==label?`<button type="button" class="mini" data-room="${ri}">Voir le poste · ${esc(a.room)}</button>`:''}</div>
  </article>`
 }).join('')
 const exchangeHtml=(officeState.building===name?officeState.exchanges:[]).map(x=>`<article class="officeExchange">
   <div class="exchangeTop"><button type="button" class="inlineLink" data-computer="${esc(x.de)}">${esc(x.deNom||x.de)}</button><span>→</span><button type="button" class="inlineLink" data-computer="${esc(x.vers)}">${esc(x.versNom||x.vers)}</button><time>${esc(whenDash(x.at))}</time></div>
   <b>${esc(dash(x.sujet))}</b>
   <p>${esc(dash(x.contenu))}</p>
   <div class="officeExchangeLinks">${x.tache?`<span>Tâche · ${esc(x.tache)}</span>`:''}${x.zone?`<span>Zone · ${esc(x.zone)}</span>`:''}${x.mesure?`<span>Mesure · ${esc(x.mesure)}</span>`:''}</div>
  </article>`).join('')
 const delHtml=deliveries.map(liveDeliveryButton).join('')||'<p class="muted">Aucune livraison récente pour ce bureau.</p>'
 const state=officeState.building===name?officeState:null
 const note=state?.loading?'Actualisation en cours…':state?.error?esc(state.error):state?.at?'Dernière lecture '+esc(clockDash(state.at)):'Lecture des données réelles…'
 const roomsHtml=`<div class="roomGrid roomTabs">${floors[name].map((n,j)=>`<button type="button" data-room="${j}" class="${j===room?'active':''}" aria-pressed="${j===room}"><small>Pièce ${j+1}</small><b>${esc(n)}</b></button>`).join('')}</div>`
 return `<div class="roomHead"><div><small>${esc(name)} / ${esc(label)}</small><b>${esc(bureaux.map(b=>b.label).join(' · ')||name)}</b></div><button id="out" aria-label="Retour à la ville">← Ville</button></div>
  ${roomsHtml}
  <div class="officeActions">${bureauBtns}<button type="button" class="officeChip" data-open-production><small>Jeu</small><b>Atelier de production</b></button><button type="button" class="officeChip" data-open-organisation="goal:atlas-sources"><small>STARNET</small><b>Organisation</b></button><button type="button" class="officeChip" data-open-autonomie="toutes"><small>Autonomie</small><b>Décisions autonomes</b></button><button type="button" class="officeChip" data-open-pieces=""><small>Droits</small><b>Pièces, postes et OUTBOX</b></button></div>
  <p class="muted">${note}</p>
  <p class="muted">${esc(bureaux.map(b=>b.mission).filter(Boolean).join(' · ')||'—')}</p>
  ${officeHierarchyHtml(bureaux)}
  ${officeAutonomieHtml(bureaux)}
  ${officeDroitsHtml(bureaux)}
  <h3>Agents présents · ${esc(numDash(agents.length))}</h3>
  <div class="officeAgents">${agentHtml||'<p class="muted">Aucun agent enregistré dans ce bureau.</p>'}</div>
  <h3>Échanges entre agents du bureau</h3>
  <div class="officeExchanges">${exchangeHtml||'<p class="muted">Aucun échange récent entre agents de ce bureau.</p>'}</div>
  <h3>Livraisons récentes · destination et heure</h3>
  <div class="officeDeliveries">${delHtml}</div>`
}
function panel(){
 const dest=$('rooms')
 if(!building||!floors[building])return
 const label=floors[building][room]
 const office=OFFICE_BUILDINGS.has(building)
 let html=`<div class="roomHead"><div><small>${esc(building)} / ${esc(label)}</small><b>${esc(building)}</b></div><button id="out" aria-label="Retour à la ville">← Ville</button></div>`
 if(office)html=officePanelHtml(building)
 else{
  const people=(org?.personnages||[]).filter(p=>p.building===building)
  const legacy=(feed.personnages||[]).filter(p=>p.building===building)
  html+=`<p>Jour ${s.day} · ${citizens.length} habitants · ${Math.round(s.cash).toLocaleString('fr-FR')} ₳ · Réseaux ${Math.round(Life.services(s,citizens).supply*100)} %</p>
   <h3>Pièces · ${floors[building].length}</h3>
   <div class="roomGrid">${floors[building].map((n,j)=>`<button type="button" data-room="${j}" class="${j===room?'active':''}" aria-pressed="${j===room}"><small>Pièce ${j+1}</small><b>${esc(n)}</b></button>`).join('')}</div>`
  const list=people.length?people.map(p=>`<p class="muted"><button type="button" data-fiche="agent:${esc(p.id)}">${esc(p.glyph||'●')} ${esc(p.name)} · fiche</button> <small>${esc(dash(p.role))} · ${esc(dash(p.room))}</small></p>`).join(''):legacy.map(p=>`<p class="muted"><button type="button" data-parler="${esc(p.characterId)}">${esc(p.glyph||'●')} ${esc(p.name)} · Parler</button> <small>${esc(dash(p.role))}</small></p>`).join('')
  html+=list||'<p class="muted">Aucun personnage rattaché à ce bâtiment dans l’organisation.</p>'
 }
 dest.innerHTML=html
 $('out').onclick=leave
 dest.querySelectorAll('[data-room]').forEach(b=>b.onclick=()=>enter(building,+b.dataset.room))
 dest.querySelectorAll('[data-open-production]').forEach(b=>b.onclick=()=>openProduction())
}
let orderText='Mairie · lecture des mandats…'
fetch('/api/mayor').then(r=>r.json()).then(m=>{
 orderText=m?'P0 · Mairie → '+m.label+' / '+m.lead+' · Italie · '+(m.acknowledged_at?'accepté':'mandat en attente de prise en charge'):'Aucun mandat'
 if(building==='Centre Data')panel()
}).catch(()=>{orderText='Mairie indisponible'})
const feed=window.Italia
feed.visible=()=>true
function refreshOffices(){feed.refresh()}
window.addEventListener('italia',()=>{if(building==='Centre Data'){stamp='';panel()}})
$('italy').onclick=()=>enter('Centre Data')

function rebuild(){
 for(const group of [screens,roomLabels])for(const m of [...group.children]){
  group.remove(m);m.geometry.dispose();m.material.map.dispose();m.material.dispose()
 }
 for(const child of [...city.children]){city.remove(child);child.dispose()}
 groups={};lot=-1;sea.visible=!building;traffic.visible=!building;peopleMesh.visible=!building;peopleMesh.count=0;traffic.count=0; if(building)interior();
 if(!building&&s.life?.land)quays({city:s.life,people:citizens,box,add,tree,tower,round,ball,roof,glow,night,rand,setLot:i=>lot=i})
 for(let {g,m,list} of Object.values(groups)){
 let mesh=new T.InstancedMesh(g,m,list.length);mesh.userData.lots=[]
 list.forEach(([transform,col,id],j)=>{mesh.setMatrixAt(j,transform);mesh.setColorAt(j,col);mesh.userData.lots.push(id)})
 mesh.castShadow=m!==glow;mesh.receiveShadow=true;city.add(mesh)}
 renderer.shadowMap.needsUpdate=true
}
let citizens=[],rosterCache,selected='',following=false,district=0,elapsed=0,facts=null,lastTick=0,lastDay=0
let liveFeed=[],liveTotal=null,seenDeliveries=new Set(),deliveriesReady=false,flights=[]
let seenMissions=new Set(),seenProjects=new Set(),hierarchyReady=false
const DELIVERY_BOUNTY=15,MISSION_BOUNTY=40,PROJECT_BOUNTY=120
// Une mission ou un projet réellement terminé se voit et se paie en ₳ dans la ville.
function trackHierarchy(h){
 if(!h?.goal)return false
 const missions=Array.isArray(h.missions)?h.missions:[]
 const projects=Array.isArray(h.projects)?h.projects:[]
 if(!hierarchyReady){
  hierarchyReady=true
  for(const m of missions)if(m.statut==='terminee')seenMissions.add(m.id)
  for(const p of projects)if(p.statut==='termine')seenProjects.add(p.id)
  return false
 }
 let changed=false
 for(const m of missions){
  if(m.statut==='terminee'&&!seenMissions.has(m.id)){
   seenMissions.add(m.id)
   if(s.life&&typeof s.cash==='number')s.cash+=MISSION_BOUNTY
   logCity(`Mission terminée · ${m.label||m.id} · +${MISSION_BOUNTY} ₳`)
   message(`Mission terminée · ${m.label||m.id} · +${MISSION_BOUNTY} ₳`)
   changed=true
  }
 }
 for(const p of projects){
  if(p.statut==='termine'&&!seenProjects.has(p.id)){
   seenProjects.add(p.id)
   if(s.life&&typeof s.cash==='number')s.cash+=PROJECT_BOUNTY
   logCity(`Projet terminé · ${p.label||p.id} · +${PROJECT_BOUNTY} ₳`)
   message(`Projet terminé · ${p.label||p.id} · +${PROJECT_BOUNTY} ₳`)
   changed=true
  }
 }
 if(changed){
  dirty=true;stamp=''
  checkObjectives()
  if(typeof refreshFacts==='function')refreshFacts()
 }
 return changed
}
let tab='city',residentOpen=false,busy=false,hydrated=false
const hour=()=>elapsed/Life.HOUR
const peopleMesh=new T.InstancedMesh(cube,mat,4096)
peopleMesh.frustumCulled=false;peopleMesh.count=0;scene.add(peopleMesh)
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmt=n=>typeof n==='number'&&Number.isFinite(n)?Math.round(n).toLocaleString('fr-FR'):'—'
const signed=n=>(n>0?'+':'')+fmt(n||0)
const clockH=()=>{const h=hour();return String(Math.floor(h)%24).padStart(2,'0')+':'+String(Math.floor(h*60)%60).padStart(2,'0')}
const asDate=t=>{if(t==null)return null;const d=new Date(t);return Number.isFinite(d.getTime())?d:null}
const logDate=t=>{const d=asDate(t);return d?d.toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—'}
const logDay=t=>{const d=asDate(t);return d?d.toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit'}):'—'}
function whenAgo(t){const d=asDate(t);return d?ageText(Date.now()-d.getTime())||'—':'—'}
// Âge calculé à l'instant du rendu depuis la date réelle (at/writtenAt) et rafraîchi chaque seconde.
function ageSpan(t){const d=asDate(t);if(!d)return esc('—');return `<span data-age="${esc(d.toISOString())}">${esc(ageText(Date.now()-d.getTime())||'—')}</span>`}
function tickAges(root){if(typeof document==='undefined'||!root)return;root.querySelectorAll('[data-age]').forEach(node=>{const d=asDate(node.dataset.age);const text=d?ageText(Date.now()-d.getTime()):null;if(text&&node.textContent!==text)node.textContent=text})}
const LOG_TAGS={city:'Ville',theme:'Quartier',building:'Bâtiment',floor:'Étage',island:'Île',resident:'Habitant'}
const saveLabel=()=>saving?'Enregistrement…':err?'Hors ligne · '+err:dirty?'Modifications en attente':'Sauvegardé en base'

function syncPeople(){
 if(!s.life)return
 const roster=Life.population(feed.staff,rosterCache)
 if(!roster.length)return
 const list=roster.concat(Life.companions(s.life))
 const identity=a=>[a.key,a.name,a.office,a.creator]
 const changed=JSON.stringify(list.map(identity))!==JSON.stringify(citizens.map(identity))
 if(!changed)return
 Life.settle(s,list);citizens=list
 s.life.count=list.length;s.life.load=Math.ceil(list.reduce((n,a)=>n+(a.robot?2:1),0)/6)
 if(facts)Life.grow(s,facts,citizens)
 if(!list.some(a=>a.key===selected))selected=list[0].key
 dirty=true;stamp=''
 if(ready){district=citizens.find(a=>a.key===selected)?.zone??district;checkObjectives();renderHud()}
}
function advanceTown(){
 const stats=Life.services(s,citizens)
 Life.finishDay(s,citizens,stats)
 const maker=Life.manufacture(s,citizens,stats)
 if(maker){logCity(maker.name+' a assemblé Rivet '+s.life.machines.length+' · robot simulé · −220 ₳');syncPeople()}
 s.day++;dirty=true;stamp=''
}
function portrait(a){
 const live=feed.staff?.live
 const h=hour()
 const onShift=a.shift==='night'?(h>=21||h<6):(h>=8&&h<18)
 const active=a.charId?onShift:Number.isInteger(a.i)&&!a.robot&&live?.expires>Date.now()&&live.agents?.some(x=>x.i===a.i)
 return Life.position(a,h,s.day,s.life,active)
}
function animatePeople(){
 let n=0
 const ids=[]
 for(const a of citizens){
  if(n+10>=4096)break
  const p=portrait(a),chosen=!building&&selected===a.key
  if(Math.hypot(p.x-target.x,p.z-target.z)>radius*1.3+8)continue
  const yaw=p.walking?p.heading:a.unit*2,si=Math.sin(yaw),co=Math.cos(yaw)
  const walk=p.walking||p.to===4?Math.sin(clock*.014+a.slot)*.05:0
  const y=.062+Math.abs(walk)*.2+(p.to===5&&!p.walking?.08+.08*Math.abs(Math.sin(clock*.008+a.unit)):0)
  function part(dx,h,dz,w,b,d,color){
   tmp.position.set(p.x+dx*co+dz*si,y+h,p.z+dz*co-dx*si)
   tmp.rotation.set(0,yaw,0);tmp.scale.set(w,b,d);tmp.updateMatrix()
   peopleMesh.setMatrixAt(n,tmp.matrix);peopleMesh.setColorAt(n,new T.Color(color));ids[n++]=a
  }
  if(chosen)part(0,.53+Math.sin(clock*.005)*.03,0,.09,.09,.09,0xffd84e)
  if(p.inside&&!chosen&&p.activity!=='En service')continue
  if(p.to===4&&!p.walking&&a.unit%3===0)part(.15,.07+.28*Math.abs(Math.sin(clock*.008)),.08,.084,.084,.084,0xff8a17)
  const col=[0xf15842,0x16758c,0xffbd44,0x7745aa,0x2f976b,0xff737f][a.slot%6]
  if(a.robot){
   part(0,.12,0,.21,.19,.21,0xe1eaea);part(0,.16,.11,.16,.054,.02,0x076379)
   part(0,.03,0,.16,.05,.18,0x314054);part(0,.24,0,.062,.05,.062,col)
  }else{
   part(0,.19,0,.126,.15,.09,col);part(0,.315,0,.113,.111,.103,[0xecaa72,0x955638,0xffc69b][a.unit%3])
   part(0,.37,-.01,.125,.048,.115,0x563829)
   for(let sign of [-1,1]){
    part(sign*.035,.066,walk*sign,.054,.126,.063,0x253850)
    part(sign*.083,.18,-walk*sign,.041,.137,.054,col)
   }
  }
 }
 peopleMesh.count=n;peopleMesh.userData.people=ids;peopleMesh.instanceMatrix.needsUpdate=true
 if(peopleMesh.instanceColor)peopleMesh.instanceColor.needsUpdate=true
 peopleMesh.boundingSphere=null
}
function faceDistrict(){
 const [x,z]=Life.origin(district)
 target.set(x,.35,z);pitch=.83;angle=.42;radius=innerWidth<700?35:17
}
function faceRegion(){
 const c=s.life,land=c?.land||1
 following=false
 target.set(-8-Math.min(land-1,3)*7-(innerWidth>=700?6:0),0,6+7*Math.floor((land-1)/4))
 radius=Math.min(142,Math.max(30,Math.min(4,land)*16,Math.ceil(land/4)*19)*(innerWidth<700?1.9:1));angle=.06;pitch=1.36
}
function faceStreet(){following=false;faceDistrict();radius=7;pitch=.31}
function selectIsland(i,face=true){
 const c=s.life
 if(!Number.isInteger(i)||i<0||i>=c.land)return
 district=i;following=false
 const local=citizens.filter(a=>a.zone===i)
 if(local.length&&!local.some(a=>a.key===selected))selected=local[0].key
 if(face)faceDistrict()
 stamp='';renderHud(0)
}
function checkObjectives(){
 if(!ready)return false
 const won=Life.claimObjectives(s,facts||{})
 if(!won.length)return false
 for(const w of won)logCity('Objectif atteint · '+w.label+' · +'+w.reward+' ₳')
 const last=won[won.length-1]
 message('Objectif atteint : '+last.label+' · +'+last.reward+' ₳')
 dirty=true;stamp=''
 return true
}
async function refreshFacts(){
 try{const r=await fetch('/api/ville/city',{cache:'no-store'});if(r.ok){facts=await r.json();if(citizens.length)Life.grow(s,facts,citizens);dirty=true;stamp=''}}catch{}
 checkObjectives()
 if(ready)renderHud()
}

// ── Panneau unique : 5 onglets, chacun mène à une action ou une lecture réelle ──
const TABS=[['city','Ville','⌂'],['people','Habitants','☺'],['buildings','Bâtiments','▦'],['data','Données','▤'],['settings','Réglages','⚙']]
const titleOf=id=>(TABS.find(t=>t[0]===id)||TABS[0])[1]
function cityTab(c,happy){
 const g=c.growth||{},net=Life.dailyIncome(s,citizens)
 const objs=Life.objectives(s,facts||{}),current=objs.find(o=>!o.done),done=objs.filter(o=>o.done).length
 const goal=Life.partyGoal(s.day),goalName=Life.projects[goal][0]
 const zones=[...new Set(citizens.map(x=>x.zone))]
 const hasGoalZone=zones.some(z=>Life.venue(c,z)===goal)
 const partyDone=c.partyDay===s.day
 const partyNote=partyDone?'Fête faite aujourd’hui.':hasGoalZone?`Coût ${Life.PARTY_COST} ₳ · gain 180 ₳.`:`Il manque un espace « ${goalName} » sur une île habitée.`
 return `
 <div class="cards">
  <div class="card"><small>Habitants</small><b>${citizens.length}</b></div>
  <div class="card"><small>Bonheur</small><b>${happy} %</b></div>
  <div class="card"><small>Revenu / jour</small><b>${signed(net)} ₳</b></div>
 </div>
 <p><b>${g.land||c.land||1} île${(g.land||c.land||1)>1?'s':''} · ${fmt(g.buildings||0)} bâtiments · Centre de données ${g.floors||1} étage${(g.floors||1)>1?'s':''}</b><br><span class="muted">Dernière livraison réelle : ${ageSpan(facts?.lastDeliveredAt)} · ${fmt(facts?.deliveries)} livraisons</span></p>
 ${current?`<div class="goal"><small>Objectif ${done+1} sur ${objs.length}</small><b>${esc(current.label)}</b><progress value="${current.value}" max="${current.target}" aria-label="Progression de l’objectif"></progress><small>${fmt(current.value)} / ${fmt(current.target)} · récompense ${current.reward} ₳</small></div>`:`<div class="goal"><b>Tous les objectifs sont atteints</b><small>La ville continue de grandir avec chaque livraison réelle.</small></div>`}
 <div class="event"><b>${esc(Life.event(s.day))}</b><small>Aujourd'hui : réunir les habitants autour d'un espace « ${esc(goalName)} ». ${partyNote}</small><div class="row"><button class="warm" data-act="party" ${partyDone||!hasGoalZone||s.cash<Life.PARTY_COST?'disabled':''}>${partyDone?'Fête faite':'Organiser la fête · +180 ₳'}</button></div></div>
 <h3>Îles · ${g.land||c.land||1}</h3>
 <div class="chips">${Array.from({length:c.land||1},(_,i)=>`<button data-island="${i}" aria-pressed="${district===i}">${esc(Life.islandName(i))} · ${citizens.filter(x=>x.zone===i).length} hab.</button>`).join('')}</div>
 <h3>Production en direct · ${esc(liveTotal!=null?fmt(liveTotal):fmt(facts?.deliveries??null))}</h3>
 <p class="muted">Dernière livraison réelle ${ageSpan(facts?.lastDeliveredAt)} · ${esc(liveErrorText())}</p>
 <div class="stack">${liveRows(5).map(liveDeliveryButton).join('')||'<p class="empty">Aucune livraison récente lue pour le moment.</p>'}</div>
 ${hierarchieSummaryHtml(getProduction()?.hierarchie)}
 ${autonomieSummaryHtml()}
 ${piecesSummaryHtml()}
 <div class="row wide"><button data-act="production">Atelier de production</button><button data-act="officeMap">Bureaux de la ville</button><button data-open-autonomie="toutes">Décisions autonomes</button><button data-open-pieces="">Pièces et OUTBOX</button></div>
 <h3>La ville grandit</h3>
 <ol class="log">${(c.log||[]).slice(0,8).map(e=>`<li><time>${esc(logDate(e.at))}</time><span>${esc(e.text)}</span><span class="tag">${LOG_TAGS[e.kind]||'Ville'}</span></li>`).join('')||'<li><span>La croissance apparaîtra dès la première livraison lue.</span></li>'}</ol>`
}
function peopleTab(c,robots){
 const sorted=citizens.slice().sort((a,b)=>(a.zone-b.zone)||a.slot-b.slot)
 return `
 <p class="muted">${citizens.length-robots} agents · ${robots} robots${c.machines?.length?' dont '+c.machines.length+' simulés':''} · ${c.land} îles · ${fmt(s.cash)} ₳</p>
 <p>Choisis un habitant pour le suivre, lui parler ou l’envoyer en mission réelle.</p>
 <div class="list">${sorted.map(x=>`<button data-resident="${esc(x.key)}"><span>${x.robot?'🤖':'●'} ${esc(x.name)}</span><small>${esc(x.role||x.office||'')} · ${esc(Life.islandName(x.zone))}</small></button>`).join('')||'<p class="empty">Aucun habitant enregistré.</p>'}</div>`
}
function residentSheet(a,c){
 const r=c.records?.[a.key]||[70,80,0,'',0]
 const p=portrait(a),w=Life.wish(a,s)
 const person=(feed.personnages||[]).find(x=>x.id===a.charId)
 const connectors=(person?.connectors||a.connectors||[]).filter(Boolean)
 const canMission=!a.robot&&connectors.length&&((person?.permissions||a.permissions||[]).includes('mission'))
 const missionBtns=canMission?connectors.map(k=>`<button data-mission="${esc(k)}" data-who="${esc(a.key)}" ${busy||s.cash<Life.MISSION_COST?'disabled':''}>Mission ${esc(k)} · ${Life.MISSION_COST} ₳</button>`).join(''):`<small>${a.robot?'Un robot ne part pas en mission.':'Ce rôle n’a pas de mission réelle configurée.'}</small>`
 const on=following&&selected===a.key
 return `
 <button class="small" data-act="backPeople">← Tous les habitants</button>
 <div class="cards two">
  <div class="card"><small>${esc(a.name)} · ${a.robot?'robot':'agent'}</small><b>${esc(a.role||a.office||'')}</b><small id="hudActivity">${esc(Life.islandName(a.zone))} · ${esc(p.activity)}</small></div>
  <div class="card"><small>État</small><b>${r[0]} % moral</b><small>${r[1]} % énergie · ${r[2]} rencontre${r[2]>1?'s':''}</small></div>
 </div>
 <p><b>Envie :</b> ${esc(w.label)}${w.hint?' · '+esc(w.hint):''}</p>
 <div class="row wide">
  <button data-act="follow" class="${on?'primary':''}">${on?'Détacher la caméra':'Suivre'}</button>
  ${a.charId?`<button data-act="computer" class="primary">Ouvrir son ordinateur</button>`:''}
  ${a.charId?`<button data-act="talk">Parler</button>`:''}
  ${Number.isInteger(a.i)&&!a.robot&&a.charId?`<button data-act="post">Poste et journal</button>`:''}
 </div>
 <div class="row wide"><button data-act="gift" ${s.cash<Life.GIFT_COST?'disabled':''}>Offrir une pause · ${Life.GIFT_COST} ₳</button></div>
 <h3>Mission réelle · ${Life.MISSION_COST} ₳</h3>
 <p>L'agent lit une vraie source, livre une mesure et fait grandir la ville.</p>
 <div class="row wide">${missionBtns}</div>`
}
function buildingsTab(c){
 const i=district,local=citizens.filter(a=>a.zone===i),v=Life.venue(c,i),lvl=c.levels?.[i]||0
 const up=Life.upgradeCost(s,i),supply=Math.round((Life.services(s,citizens).supply||0)*100)
 const plans=Object.entries(Life.projects).map(([k,[name,price,rent]])=>{
  const cur=k===v
  return `<button data-build="${k}" ${cur||s.cash<price?'disabled':''}><span>${esc(name)}${cur?' · actuel':''}</span><small>${price?price+' ₳ · ':''}+${Math.round(rent*(1+lvl*.5))} ₳/j</small></button>`
 }).join('')
 return `
 <div class="row between"><button data-act="prevIsland" aria-label="Île précédente">‹</button><b>Île ${i+1} · ${esc(Life.islandName(i))}</b><button data-act="nextIsland" aria-label="Île suivante">›</button></div>
 <small>${local.length} habitant${local.length>1?'s':''} · équipement : ${esc(Life.projects[v][0])}${lvl?' · niveau '+(lvl+1):''}</small>
 <h3>Aménager cette île</h3>
 <div class="stack">${plans}</div>
 ${up?`<div class="row wide"><button class="primary" data-act="upgrade" ${s.cash<up.cost?'disabled':''}>Améliorer l’équipement · ${up.cost} ₳</button><small>Niveau ${up.next+1} · +50 % de recette et de moral</small></div>`:`<p class="muted">Équipement au niveau maximum.</p>`}
 <h3>Réseaux · ${supply} %</h3>
 <p>${c.extensions||0} extension${(c.extensions||0)>1?'s':''} payée${(c.extensions||0)>1?'s':''} · ${citizens.reduce((n,a)=>n+(a.robot?2:1),0)} / ${fmt(c.capacity||0)} parts utilisées.</p>
 <div class="row wide"><button data-act="network" ${s.cash<300?'disabled':''}>Étendre les réseaux · 300 ₳</button></div>
 <h3>Bâtiments de la ville</h3>
 <p>Entre dans un bâtiment réel pour voir ses pièces et les personnages.</p>
 <div class="stack">${Object.keys(floors).map(name=>`<button data-door="${esc(name)}"><span>${esc(name)}</span><small>Visiter →</small></button>`).join('')}</div>`
}
function liveErrorText(){
 const p=getProduction()
 if(productionDown())return 'production momentanément indisponible'
 const n=p?.working?.agents?.length
 return n!=null?`${n} agent(s) en action`:'lecture de la production…'
}
function liveRows(limit){
 const p=getProduction()
 const list=liveFeed.length?liveFeed.map(x=>x.delivery):(p?.recent||[])
 return (list||[]).slice(0,limit)
}
function dataTab(c){
 const p=getProduction(),cyc=cycleSummary(p),g=c.growth||{},f=facts
 const themes=g.themes||[],land=Math.max(1,g.land||c.land||1)
 return `
 <div class="cards">
  <div class="card"><small>Livraisons réelles</small><b>${fmt(f?.deliveries??p?.total)}</b></div>
  <div class="card"><small>Zones</small><b>${fmt(f?.counts?.zones??p?.counts?.zones)}</b></div>
  <div class="card"><small>Sources</small><b>${fmt(f?.counts?.sources??p?.counts?.sources)}</b></div>
 </div>
 <div class="cards">
  <div class="card"><small>Îles</small><b>${g.land||c.land||1}</b></div>
  <div class="card"><small>Bâtiments</small><b>${fmt(g.buildings||0)}</b></div>
  <div class="card"><small>Étages de données</small><b>${g.floors||1}</b></div>
 </div>
 <p><span class="muted">Dernière livraison : ${ageSpan(f?.lastDeliveredAt)} · ${fmt(f?.counts?.tasks??p?.counts?.tasks)} tâches</span></p>
 ${cyc?`<div class="goal"><small>ATLAS · ${cyc.id!=null?'Cycle n°'+cyc.id:'Production'}${cyc.time?' · '+esc(cyc.time):''}${cyc.incidents?' · '+cyc.incidents+' incident'+(cyc.incidents>1?'s':'')+' réel'+(cyc.incidents>1?'s':''):''}</small><b title="${esc(cyc.utcTitle)}">${esc(cyc.metric)}</b>${cyc.at?`<small>Heure locale ${esc(cyc.full)} · UTC ${esc(cyc.utc)}</small>`:''}</div>`:productionDown()?'<p class="bad">Production momentanément indisponible.</p>':'<p class="muted">Lecture du dernier cycle…</p>'}
 <h3>Quartiers de données · ${themes.length} thèmes</h3>
 <div class="stack">${themes.map((t,k)=>`<button data-theme="${esc(t.key)}"><span>${esc(t.label)} · ${fmt(t.count)} mesure${t.count>1?'s':''}</span><small>${esc(Life.islandName(k%land))}${t.firstAt?' · depuis le '+esc(logDay(t.firstAt)):''}</small></button>`).join('')||'<p class="empty">Aucun thème livré pour le moment.</p>'}</div>
 ${hierarchieSummaryHtml(p?.hierarchie)}
 ${productionSummaryHtml(p)}
 <div class="footlinks"><button class="btn" data-act="production">Atelier de production</button><button class="btn" data-open-organisation="goal:atlas-sources">Organisation STARNET</button><a class="btn" href="/travaux">Analyses ↗</a></div>`
}
function settingsTab(){
 return `
 <h3>Vitesse du temps</h3>
 <div class="row wide">
  <button data-act="pause" class="${s.life.paused?'primary':''}">Pause</button>
  <button data-act="normal" class="${!s.life.paused&&!s.life.fast?'primary':''}">×1</button>
  <button data-act="fast" class="${s.life.fast?'primary':''}">×2</button>
 </div>
 <small>Un jour de ville dure 12 minutes réelles. La nuit, les habitants se reposent.</small>
 <h3>Caméra</h3>
 <div class="row wide">
  <button data-act="overview">Vue d’ensemble</button>
  <button data-act="islandview">Voir l’île ${district+1}</button>
  <button data-act="closeup">Rue</button>
 </div>
 <h3>Sauvegarde</h3>
 <p id="saveState">${esc(saveLabel())}</p>
 <h3>Outils</h3>
 <div class="row wide">
  <button data-act="observatory">Observatoire</button>
  <button data-act="talkAll">Discuter avec les personnages</button>
  <button data-act="offices">Postes et outils</button>
 </div>
 <h3>Comment jouer</h3>
 <p>Les livraisons réelles d'ATLAS font monter les étages et pousser les bâtiments. Aménage tes îles avec des ₳, organise la fête du jour, envoie tes agents en mission et étends les réseaux : chaque action change la ville tout de suite.</p>`
}
function sheetHtml(a,c,robots,happy){
 const head=`<div class="sheethead"><b>${titleOf(tab)}</b><button class="small" data-act="toggleSheet" aria-label="Réduire le panneau">Réduire ▽</button></div>`
 return head+(tab==='city'?cityTab(c,happy):tab==='people'?(residentOpen&&a?residentSheet(a,c):peopleTab(c,robots)):tab==='buildings'?buildingsTab(c):tab==='data'?dataTab(c):settingsTab())
}
function renderHud(scrollTop){
 if(!hydrated)return
 const root=$('hud'),c=s.life,a=citizens.find(x=>x.key===selected)
 const h=hour(),rate=s.life.paused?0:(s.life.fast?2:1)
 const robots=citizens.filter(x=>x.robot).length
 const happy=Math.round(Life.services(s,citizens).happy||0)
 const old=root.querySelector('.sheet'),keep=typeof scrollTop==='number'?scrollTop:(old?old.scrollTop:0)
 root.innerHTML=`
 <header class="hudtop">
  <div class="brand"><small>Idle City · <span id="hudProd">${fmt(liveTotal!=null?liveTotal:facts?.deliveries??getProduction()?.total??null)} livr.</span></small><b id="hudDay">Jour ${s.day}</b></div>
  <div class="clock"><b id="hudClock">${clockH()}</b><small id="hudPhase">${Life.phase(h)}</small></div>
  <div class="purse"><small>Budget</small><b id="hudCash">${fmt(s.cash)} ₳</b></div>
  <button class="speed ${rate?'':'paused'}" data-act="speed" aria-label="Vitesse du temps">${s.life.paused?'▶':s.life.fast?'×2':'×1'}</button>
 </header>
 <section class="sheet">${sheetHtml(a,c,robots,happy)}</section>
 <button class="peek" data-act="toggleSheet">${titleOf(tab)} · Ouvrir △</button>
 <nav class="tabs" role="tablist" aria-label="Sections de la ville">${TABS.map(([id,label,icon])=>`<button role="tab" data-tab="${id}" aria-selected="${tab===id}"><i>${icon}</i>${label}</button>`).join('')}</nav>`
 const sheet=root.querySelector('.sheet');if(sheet)sheet.scrollTop=keep
}
function paintTop(){
 if(!ready)return
 const set=(id,v)=>{const el=$(id);if(el&&el.textContent!==v)el.textContent=v}
 const h=hour()
 set('hudDay','Jour '+s.day);set('hudClock',clockH());set('hudPhase',Life.phase(h));set('hudCash',fmt(s.cash)+' ₳')
 set('hudProd',fmt(liveTotal!=null?liveTotal:facts?.deliveries??getProduction()?.total??null)+' livr.')
 const live=$('hudActivity')
 if(live){const a=citizens.find(x=>x.key===selected);if(a)live.textContent=Life.islandName(a.zone)+' · '+portrait(a).activity}
 const sp=document.querySelector('.hudtop .speed')
 if(sp){const rate=s.life.paused?0:(s.life.fast?2:1);const txt=s.life.paused?'▶':s.life.fast?'×2':'×1';if(sp.textContent!==txt)sp.textContent=txt;sp.classList.toggle('paused',!rate)}
}
function markChanged(text){
 dirty=true;stamp=''
 if(text)message(text)
 checkObjectives()
 renderHud()
}
async function buildVenue(key){
 if(!ready||busy)return
 const c=s.life,p=Life.projects[key]
 if(!p)return
 if(Life.build(s,district,key)){
  logCity(Life.islandName(district)+' · '+p[0]+' · −'+p[1]+' ₳')
  markChanged(p[0]+' construit sur '+Life.islandName(district)+' · −'+p[1]+' ₳')
  save()
 }else message(s.cash<p[1]?`Budget insuffisant : ${p[1]} ₳ nécessaires.`:'Impossible sur cette île.')
}
async function sendMission(key,connector){
 const a=citizens.find(x=>x.key===key)
 if(!a||!a.charId||busy)return
 const who=a.charId
 if(s.cash<Life.MISSION_COST)return message('Budget insuffisant pour la mission.')
 busy=true
 s.cash-=Life.MISSION_COST;dirty=true;renderHud()
 const paid=s.cash
 try{
  const r=await fetch('/api/ville/mission',{method:'POST',headers:{'x-city':'1','content-type':'application/json'},body:JSON.stringify({personnage:who,connector,query:connector==='istat'?'18':''})})
  const data=await r.json().catch(()=>({}))
  if(!r.ok||!data.ok){s.cash=paid+Life.MISSION_COST;dirty=true;message(data.error||'Mission impossible. Budget remboursé.')}
  else{
   const bonus=60
   s.cash+=bonus;s.missions??={count:0};s.missions.count++
   logCity(`${a.name} · mission ${connector} accomplie · ${data.output?.rows||0} ligne(s) · +${bonus} ₳`)
   dirty=true
   message(`${a.name} revient de mission ${connector} · +${bonus} ₳`)
   refreshFacts()
   refreshProduction(true)
  }
 }catch{s.cash=paid+Life.MISSION_COST;dirty=true;message('Mission impossible : serveur injoignable. Budget remboursé.')}
 finally{busy=false;dirty=true;stamp='';checkObjectives();renderHud();save()}
}
$('hud').addEventListener('click',e=>{
 const t=e.target.closest('button');if(!t)return
 if(t.dataset.tab){tab=t.dataset.tab;residentOpen=false;document.body.classList.remove('collapsed');renderHud(0);return}
 const c=s.life
 if(t.dataset.island!=null){selectIsland(+t.dataset.island,true);return}
 if(t.dataset.resident){selected=t.dataset.resident;residentOpen=true;const a=citizens.find(x=>x.key===selected);if(a){district=a.zone;if(!following)faceDistrict()}renderHud(0);return}
 if(t.dataset.build){buildVenue(t.dataset.build);return}
 if(t.dataset.mission){sendMission(t.dataset.who,t.dataset.mission);return}
 if(t.dataset.door){enter(t.dataset.door);return}
 if(t.dataset.theme){
  const g=c.growth||{},k=(g.themes||[]).findIndex(x=>x.key===t.dataset.theme)
  if(k>=0){district=k%Math.max(1,g.land||c.land||1);tab='buildings';residentOpen=false;faceDistrict();renderHud(0)}
  return
 }
 const act=t.dataset.act,a=citizens.find(x=>x.key===selected)
 if(act==='toggleSheet'){document.body.classList.toggle('collapsed');stamp='';renderHud(0)}
 else if(act==='speed'){
  if(c.paused){c.paused=false;c.fast=false}else if(!c.fast)c.fast=true;else{c.fast=false;c.paused=true}
  dirty=true;renderHud()
 }
 else if(act==='pause'||act==='normal'||act==='fast'){c.paused=act==='pause';c.fast=act==='fast';dirty=true;renderHud()}
 else if(act==='party'){
  const r=Life.party(s,citizens,Life.services(s,citizens))
  if(r.ok){logCity(`Fête réussie sur ${Life.islandName(r.zone)} · ${r.participants} habitants · +${r.reward} ₳`);markChanged('Fête réussie : '+r.participants+' habitants réunis · +180 ₳');save()}
  else message(r.reason)
 }
 else if(act==='prevIsland')selectIsland((district-1+c.land)%c.land,true)
 else if(act==='nextIsland')selectIsland((district+1)%c.land,true)
 else if(act==='upgrade'){
  const up=Life.upgradeCost(s,district)
  if(up&&Life.upgrade(s,district)){logCity(`${Life.islandName(district)} · ${Life.projects[Life.venue(c,district)][0]} niveau ${up.next+1} · −${up.cost} ₳`);markChanged('Équipement amélioré · −'+up.cost+' ₳');save()}
  else message('Budget insuffisant ou niveau maximum.')
 }
 else if(act==='network'){
  if(s.cash>=300){s.cash-=300;c.extensions=(c.extensions||0)+1;logCity('Réseaux étendus · +24 parts · −300 ₳');markChanged('Réseaux étendus · +24 parts');save()}
  else message('Budget insuffisant : 300 ₳ nécessaires.')
 }
 else if(act==='follow'){
  if(!a)return
  following=!(following&&selected===a.key);selected=a.key
  if(following){radius=5;pitch=.5}
  stamp='';renderHud()
 }
 else if(act==='computer'){if(a?.charId)openAgentComputer(String(a.charId))}
 else if(act==='talk'){if(a?.charId)window.dispatchEvent(new CustomEvent('open-ville',{detail:{personnage:a.charId}}))}
 else if(act==='post'){if(a&&Number.isInteger(a.i))window.dispatchEvent(new CustomEvent('open-desk',{detail:a.i}))}
 else if(act==='gift'){
  if(a&&Life.gift(s,a.key)){markChanged(a.name+' profite d’une pause · −'+Life.GIFT_COST+' ₳');save()}
  else message('Budget insuffisant.')
 }
 else if(act==='backPeople'){residentOpen=false;renderHud(0)}
 else if(act==='overview'){faceRegion();stamp='';renderHud()}
 else if(act==='islandview'){faceDistrict();stamp='';renderHud()}
 else if(act==='closeup'){faceStreet();stamp='';renderHud()}
 else if(act==='observatory')$('desk').click()
 else if(act==='talkAll')$('parler').click()
 else if(act==='offices')$('control').click()
 else if(act==='production')openProduction()
 else if(act==='officeMap'){tab='buildings';residentOpen=false;renderHud(0)}
})
window.addEventListener('city-production',e=>{
 const changed=handleProduction(e.detail?.production)
 if(ready&&(changed||tab==='data'||tab==='city'))renderHud()
 if(building&&OFFICE_BUILDINGS.has(building))refreshOffice()
})
window.addEventListener('visit-office',e=>{
 const id=e.detail?.bureauId
 const b=(org?.bureaux||[]).find(x=>x.id===id)
 if(!b)return
 const target=b.building==='Bureau de quartier'?'Bureau de quartier':b.building
 if(!floors[target])return
 const k=floors[target].indexOf(b.room)
 enter(target,k>=0?k:0)
})
window.addEventListener('focus-agent',e=>{
 const id=e.detail?.id
 const a=citizens.find(c=>c.charId===id|| (id&&org?.personnages?.find(p=>p.id===id)?.name===c.name))
 if(!a)return
 selected=a.key;district=a.zone;following=true;radius=5;pitch=.51;residentOpen=true;tab='people';stamp='';renderHud(0)
})
const traffic=new T.InstancedMesh(cube,mat,4096);traffic.frustumCulled=false;scene.add(traffic)
function move(t){
 let n=0
 if(s.life?.land){
  // Island transit, fountain jets and park activity share the existing
  // instanced traffic buffer so the software renderer also sees them.
  const counts=new Map()
  for(const a of citizens)counts.set(a.zone,(counts.get(a.zone)||0)+1)
  const visible=(x,z)=>Math.hypot(x-target.x,z-target.z)<radius*1.35+7
  function piece(x,y,z,w,h,d,color,yaw=0){
   if(n>=4050)return
   tmp.position.set(x,y,z);tmp.rotation.set(0,yaw,0);tmp.scale.set(w,h,d);tmp.updateMatrix()
   traffic.setMatrixAt(n,tmp.matrix);traffic.setColorAt(n++,new T.Color(color))
  }
  for(let row=0;row*4<s.life.land;row++){
   const columns=Math.min(4,s.life.land-row*4)
   let residents=0
   for(let i=0;i<columns;i++)residents+=counts.get(row*4+i)||0
   const fleet=Math.ceil(residents/(night?10:5))
   for(let j=0;j<fleet;j++){
    const [x,z,yaw]=Life.shuttle(row,columns,j,fleet,t)
    if(!visible(x,z))continue
    const bus=j%4===0,color=[0xffad35,0x48a2bb,0xf65d47,0xf7edd8][j%4]
    const length=bus?.54:.36,c=Math.cos(yaw),u=Math.sin(yaw)
    const part=(dx,y,dz,w,h,d,col)=>piece(x+dx*c+dz*u,y,z-dx*u+dz*c,w,h,d,col,yaw)
    part(0,.128,0,length,.095,.17,color)
    part(-.015,.202,0,length-.10,.084,.151,night?0xffdb82:0x244653)
    part(-.015,.251,0,length-.086,.025,.17,bus?0xfff3db:color)
    for(const side of [-1,1]){
     part(length*side*.31,.087,0,.07,.074,.189,0x253644)
     part(side*length/2,.14,0,.014,.039,.125,side>0?0xfff5bd:0xe23d3c)
    }
    if(bus)for(const d of [-.12,0,.12])part(d,.204,0,.018,.09,.161,color)
   }
  }
  for(const [zone,count] of counts){
   const [x,z]=Life.origin(zone)
   if(!visible(x,z))continue
   const jets=3+Math.floor(count/6)
   for(let j=0;j<jets;j++){
    const a=j*Math.PI*2/jets+t*.00038
    for(let k=0;k<6;k++){
     const f=(t*.0015+j*.03+k/6)%1
     const y=.355-.27*f+1.78*f*(1-f)
     piece(x-3.85+.68*f*Math.cos(a),y,z+3.4+.52*f*Math.sin(a),.052,.068,.052,night?0x82fbff:0xe1fcff)
    }
   }
   for(let j=0;j<Math.ceil(count/4);j++){
    const phase=t*.002+zone+j*1.71
    const bx=x+2.12+j*.42+Math.sin(phase)*.25,bz=z+4.12+Math.cos(phase)*.28
    const h=.43+.16*Math.sin(phase*1.6),flap=.043*Math.sin(t*.022+j)
    for(const side of [-1,1])piece(bx+side*.043,h+flap,bz,.057,.029,.081,night?0xffec73:j%2?0xff7948:0x8e60cb,phase)
   }
  }
  const span=Math.min(4,s.life.land)*14
  for(let boat=0;boat<Math.min(8,s.life.land*2)&&n<4090;boat++){
   const u=(t/1700+boat*11)%(span*2)
   const x=2-(u<span?u:2*span-u),z=12.57+boat%2*.77
   for(const [h,w,d,color] of [[.025,1.12,.43,0xf5f1d9],[.151,.63,.35,boat%2?0xe46d43:0x318ea9],[.236,.68,.36,0xfff5dc]]){
    tmp.position.set(x,h,z);tmp.rotation.set(0,0,0);tmp.scale.set(w,h===.025?.19:.11,d);tmp.updateMatrix()
    traffic.setMatrixAt(n,tmp.matrix);traffic.setColorAt(n++,new T.Color(color))
   }
  }
  // Trajet des livraisons réelles : départ du bureau, vol vers l'île du thème, arrivée.
  flights=flights.filter(f=>t-f.start<f.dur)
  for(const f of flights){
   if(n>=4050)break
   const p=Math.max(0,Math.min(1,(t-f.start)/f.dur)),col=f.color
   if(p<.18){
    const r=.22+p*2.4
    for(let k=0;k<8;k++){const a=k*Math.PI/4;piece(f.from.x+Math.cos(a)*r,.12,f.from.z+Math.sin(a)*r,.07,.07,.07,col)}
   }else if(p<.88){
    const u=(p-.18)/.70
    const x=f.from.x+(f.to.x-f.from.x)*u,z=f.from.z+(f.to.z-f.from.z)*u,y=.42+Math.sin(u*Math.PI)*1.15
    piece(x,y,z,.17,.12,.17,col)
    piece(x,y+.055,z,.26,.03,.08,0xfff3cf)
    piece(x,y-.085,z,.06,.06,.06,night?0x8ff0d0:0x143749)
    for(let k=1;k<=4;k++){
     const uu=Math.max(0,u-k*.035),tx=f.from.x+(f.to.x-f.from.x)*uu,tz=f.from.z+(f.to.z-f.from.z)*uu
     piece(tx,.42+Math.sin(uu*Math.PI)*1.15,tz,.05,.05,.05,col)
    }
   }else{
    const u=(p-.88)/.12,r=.2+u*1.6
    for(let k=0;k<10;k++){const a=k*Math.PI/5;piece(f.to.x+Math.cos(a)*r,.18+Math.sin(u*Math.PI)*.42,f.to.z+Math.sin(a)*r,.06,.06,.06,k%2?0xfff0a8:col)}
   }
  }
 }
 traffic.count=n;traffic.instanceMatrix.needsUpdate=true;if(traffic.instanceColor)traffic.instanceColor.needsUpdate=true
}
function resize(){renderer.setSize(innerWidth,innerHeight,false);cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix()}

resize();addEventListener('resize',resize)
let prev=0,clock=0
function draw(now){
 requestAnimationFrame(draw);if(now-prev<30)return
 clock+=Math.min(100,now-prev);prev=now

 night=!building&&(hour()<6||hour()>=21)
 if(!building&&following){
  const a=citizens.find(a=>a.key===selected)
  if(a){const p=portrait(a);target.set(p.x,.19,p.z)}
 }
 scene.fog.density=radius>35?.004:.018

 let version=building?building+room:[district,s.day,Math.round(s.cash),night,citizens.length,s.life?.land,s.life?.growth?.buildings,s.life?.growth?.floors,s.life?.growth?.themes?.length].join('|')
 if(version!==stamp){
 stamp=version;scene.background.set(building?0x1d3244:night?0x11203e:0xbce4f7);scene.fog.color.copy(scene.background)
 light.target.position.set(!building?target.x:14,0,!building?target.z:14)
 light.position.copy(light.target.position).add(new V(-21,29,10))
 light.intensity=night?.35:2.3;sky.intensity=night?.48:1.8;sea.material.color.set(night?0x123359:0x2a9fb4)

 rebuild()}
 if(!building){
  const sun=Life.daylight(hour())
  light.intensity=.32+sun*1.98;sky.intensity=.53+sun*1.27
  scene.background.set(0x11203e).lerp(new T.Color(0xbce4f7),sun)
  scene.fog.color.copy(scene.background)
  sea.material.color.set(0x123359).lerp(new T.Color(0x2a9fb4),sun)
 }else{
  light.intensity=2.8;sky.intensity=2.2
  light.position.set(-4,19,27);light.target.position.set(13,0,13)
 }
 if(!building&&innerWidth<700)cam.setViewOffset(innerWidth,innerHeight,0,Math.floor(innerHeight*(document.body.classList.contains('collapsed')?.085:.15)),innerWidth,innerHeight)
 else if(cam.view?.enabled)cam.clearViewOffset()
 cam.position.copy(target).add(new V(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(radius))
 cam.lookAt(target);airScreen.visible=!building;if(!building){airScreen.lookAt(cam.position);move(clock);animatePeople()};renderer.render(scene,cam);placePins()
}
const points=new Map(),ray=new T.Raycaster()
let moved=0,rotating=false
function zoom(k){radius=T.MathUtils.clamp(radius*k,2,145)}
function tilt(v){pitch=T.MathUtils.clamp(pitch+v,.23,1.52)}
function pan(dx,dy){
 let scale=radius*.79/innerHeight
 target.x=T.MathUtils.clamp(target.x-scale*(dx*Math.cos(angle)+dy*Math.sin(angle)/Math.sin(pitch)),-57,-2)
 target.z=T.MathUtils.clamp(target.z-scale*(-dx*Math.sin(angle)+dy*Math.cos(angle)/Math.sin(pitch)),0,Math.max(12,14*Math.ceil((s.life?.land||0)/4)))
}
C.oncontextmenu=e=>e.preventDefault()
C.onpointerdown=e=>{C.setPointerCapture(e.pointerId);points.set(e.pointerId,[e.clientX,e.clientY]);moved=points.size>1?100:0}
C.onpointermove=e=>{
 let p=points.get(e.pointerId);if(!p)return
 let dx=e.clientX-p[0],dy=e.clientY-p[1];moved+=Math.hypot(dx,dy)
 if(points.size===2){
 let q=[...points.values()].find(v=>v!==p)
 zoom(Math.hypot(p[0]-q[0],p[1]-q[1])/Math.max(1,Math.hypot(e.clientX-q[0],e.clientY-q[1])))
 angle+=Math.atan2(e.clientY-q[1],e.clientX-q[0])-Math.atan2(p[1]-q[1],p[0]-q[0])
 tilt(dy*.002)
 }else if(rotating||e.buttons===2||e.shiftKey){angle-=dx*.008;tilt(dy*.006)}
 else pan(dx,dy)
 points.set(e.pointerId,[e.clientX,e.clientY])}
C.onpointercancel=e=>points.delete(e.pointerId)
C.onpointerup=e=>{
 points.delete(e.pointerId);if(moved>6||e.button===2)return
 ray.setFromCamera({x:e.clientX/innerWidth*2-1,y:1-e.clientY/innerHeight*2},cam)
 let hit=ray.intersectObjects(city.children,false)[0]
 const airHit=!building&&ray.intersectObject(airScreen,false)[0]
 if(airHit&&(!hit||airHit.distance<=hit.distance)){openEcran();return}
 const person=!building&&ray.intersectObject(peopleMesh,false)[0]
 if(person&&(!hit||person.distance<hit.distance)){
  const a=peopleMesh.userData.people[person.instanceId]
  selected=a.key;district=a.zone;residentOpen=true;tab='people';following=true;radius=5;pitch=.51;stamp='';renderHud(0)
  if(a.charId&&!a.robot&&!a.simulated)return openAgentComputer(String(a.charId))
  return
 }
   const screen=ray.intersectObjects(screens.children,false)[0]
 if(screen&&(!hit||screen.distance<=hit.distance+.03)){
  const user=screen.object.userData
  if(user.agentId)return openAgentComputer(String(user.agentId))
  if(user.agent!=null)return window.dispatchEvent(new CustomEvent('open-desk',{detail:user.agent}))
 }
 if(hit){let idx=hit.object.userData.lots[hit.instanceId];if(!building&&idx<=-2){
  const zone=-idx-2,[x,z]=Life.origin(zone),dx=hit.point.x-x,dz=hit.point.z-z
  if(zone===district&&radius<(innerWidth<700?43:26)&&citizens.some(a=>a.zone===zone)){
   if(dx>3.9&&Math.abs(dz+2.25)<1)return enter('Centre Data')
   if(dx>3.9&&Math.abs(dz-2.15)<1.2){tab='buildings';residentOpen=false;renderHud(0);return}
   if(Math.abs(dx-2.45)<.78&&Math.abs(dz+2.35)<.68)return enter('Bureau de quartier')
   if(Math.abs(dx-.17)<.85&&Math.abs(dz+2.5)<.76)return enter('Université',2)
   if(Math.abs(dz+4.55)<.8&&Math.abs(dx)<4.5)return enter('Habitation')
  }
  return selectIsland(zone,true)
 }if(idx>=1000)enter(building,idx-1000);}
}
$('orbit').onclick=()=>{rotating=!rotating;$('orbit').classList.toggle('active',rotating);message(rotating?'Glisse horizontalement pour tourner, verticalement pour incliner.':'Déplacement de la carte activé.')}
$('plus').onclick=()=>zoom(.78);$('minus').onclick=()=>zoom(1.28);$('plan').onclick=()=>{pitch=pitch>1.4?.6:1.51}
$('home').onclick=()=>selectIsland(district,true)

function tick(){
 if(!ready)return
 const now=Date.now()
 const dt=Math.min(120000,now-(lastTick||now));lastTick=now
 const rate=s.life.paused?0:(s.life.fast?2:1)
 if(rate!==1)s.life.midnight+=dt*(rate-1)
 const time=Life.catchup(s,now)
 if(time.days){
  for(let n=0;n<time.days;n++)advanceTown()
  s.life.midnight=now-time.elapsed
  dirty=true;stamp=''
 }
 elapsed=time.elapsed
 const won=checkObjectives()
 if(s.day!==lastDay){lastDay=s.day;renderHud()}
 else if(won)renderHud()
 tickAges(document)
 paintTop()
 if(dirty)save()
}
async function start(){
 const res=await fetch(endpoint,{cache:'no-store'})
 if(!res.ok)throw Error()
 const row=await res.json()
 if(row){s=JSON.parse(row.body);rev=row.rev}
 Life.settle(s,[])
 const now=Date.now()
 if(!Number.isFinite(s.life.midnight)){s.life.midnight=now-8*Life.HOUR;dirty=true}
 if(s.life.clock!==Life.CLOCK){
  const h=(Math.max(0,now-s.life.midnight)/3600000)%24
  s.life.midnight=now-h*Life.HOUR;s.life.clock=Life.CLOCK;dirty=true
 }
 try{rosterCache=await (await fetch('/api/staff/runtime')).json()}catch{}
 try{const fr=await fetch('/api/ville/city',{cache:'no-store'});if(fr.ok)facts=await fr.json()}catch{}
 try{const or=await fetch('/api/ville/organisation',{cache:'no-store'});if(or.ok)org=await or.json()}catch{}
 try{const pr=await fetch('/api/ville/personnages',{cache:'no-store'});if(pr.ok)villePeople=(await pr.json()).personnages||[]}catch{}
 syncPeople()
 if(!citizens.length){
  message('Registre indisponible. Nouvelle lecture dans 15 secondes.')
  setTimeout(()=>start().catch(failed),15000);return
 }
 if(facts)Life.grow(s,facts,citizens)
 ready=true;hydrated=true
 document.body.classList.add('living')
 window.addEventListener('italia',syncPeople)
 lastTick=now;lastDay=s.day
 if(!citizens.some(a=>a.key===selected))selected=citizens[0]?.key||''
 district=citizens.find(a=>a.key===selected)?.zone??0
 checkObjectives()
 faceDistrict();handleProduction(getProduction());renderHud();tick()
 refreshProduction(true)
 refreshAutonomie()
 refreshDroits()
 refreshEcran()
 window.addEventListener('autonomie-updated',()=>{if(ready&&tab==='city')renderHud()})
 window.addEventListener('droits-updated',()=>{if(ready&&tab==='city')renderHud()})
 if(location.hash==='#production'){history.replaceState(null,'',location.pathname+location.search);openProduction()}
 else if(location.hash==='#italie'){history.replaceState(null,'',location.pathname+location.search);enter('Centre Data')}
 else if(parseInteriorHash(location.hash))syncFromLocation()
 setInterval(tick,1000)
 setInterval(()=>{refreshFacts()},5000)
 setInterval(()=>{refreshAutonomie()},5000)
 setInterval(()=>{refreshDroits()},15000)
 setInterval(()=>{if(building&&OFFICE_BUILDINGS.has(building))refreshOffice(true)},5000)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()})
 addEventListener('pagehide',save)
 requestAnimationFrame(draw)
}
function failed(e){console.error(e);message('Lecture de la ville impossible. Sauvegarde conservée.')}
start().catch(failed)

const pins=[],point=new V()
function placePins(){
 const wide=innerWidth>700,overview=radius>=(wide?26:43)
 let n=0
 const taken=[]
 const topEl=document.querySelector('.hudtop')?.getBoundingClientRect().bottom||70
 const sheetEl=document.body.classList.contains('collapsed')?null:document.querySelector('.sheet')
 const botLimit=sheetEl&&sheetEl.offsetHeight?sheetEl.getBoundingClientRect().top:innerHeight-(document.querySelector('.tabs')?.getBoundingClientRect().height||70)-12
 function pin(x,y,z,label,action){
  point.set(x,y,z).project(cam)
  const u=Math.round((1+point.x)*innerWidth/2),v=Math.round((1-point.y)*innerHeight/2)-6
  if(point.z>1||point.z< -1||u<52||u>innerWidth-52||v<topEl+22||v>botLimit-22)return
  if(taken.some(([x,y])=>Math.abs(x-u)<126&&Math.abs(y-v)<38))return
  taken.push([u,v])
  if(!pins[n]){
   const b=document.createElement('button')
   b.className='pin'
   document.body.append(b);pins.push(b)
  }
  const b=pins[n++]
  b.hidden=false
  if(b.textContent!==label)b.textContent=label
  b.style.transform='translate3d('+u+'px,'+v+'px,0) translate(-50%,-100%)'
  b.onclick=action
 }
 if(!building&&!following&&s.life){
  if(overview){
   for(let i=0;i<s.life.land;i++){
    const [x,z]=Life.origin(i)
    pin(x,1,z,Life.islandName(i)+' · '+citizens.filter(a=>a.zone===i).length,()=>selectIsland(i,true))
   }
  }else if(radius>9){
   const [x,z]=Life.origin(district)
   pin(x+4.71,2.2,z-2.25,'Centre de données',()=>enter('Centre Data'))
   pin(x+2.45,1.55,z-2.35,'Bureau de quartier',()=>enter('Bureau de quartier'))
   pin(x+.3,.3,z+3.58,Life.projects[Life.venue(s.life,district)][0],()=>{tab='buildings';residentOpen=false;renderHud(0)})
   if(citizens.some(a=>a.zone===district))pin(x-2.3,1.9,z-4.55,'Logements',()=>enter('Habitation'))
  }
 }
 for(let j=n;j<pins.length;j++)pins[j].hidden=true
}
