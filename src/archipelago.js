const $=id=>document.getElementById(id),C=document.querySelector('canvas'),rand=i=>Math.abs(Math.sin(i*736.11+2)*15467)%1

const endpoint='/api/bay'
let s={cash:18000,day:1},rev=0,ready=false,dirty=false,saving=false,night=false,err=''
function message(msg){$('note').textContent=msg}
function logCity(text){
 s.events??=[];s.events.unshift({day:s.day,text});s.events.length=Math.min(60,s.events.length)
}
async function save(){
 if(!ready||saving||!dirty||s.life?.count&&!citizens.length)return
 saving=true;dirty=false
 try{let r=await fetch(endpoint,{method:'POST',headers:{'x-city':'1'},body:JSON.stringify({rev,body:JSON.stringify(s)}),keepalive:JSON.stringify(s).length<45000})
 if(r.status===409){ready=false;err='Recharger';message('Partie modifiée ailleurs. Recharge la page.')}else if(!r.ok)throw Error();else{rev++;err=''}}
 catch{dirty=true;err='Hors ligne'}finally{saving=false}
}
import * as T from './three.js'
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
 'Réseaux':['Énergie','Eau','Transport','Port','Atelier','Régulation']
}
let building='',room=0,previous
const safe=str=>String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const seats=[[4,17,19,23],[0,1,15,24],[2,3,5,8,16,18],[7,12,20],[13,14,21,22,26],[6,9,10,11,25]]
const screens=new T.Group()
scene.add(screens)
function membersAt(j){
 const s=feed.staff,live=s?.live?.expires>Date.now()?s.live.agents:[]
 return (s?.agents||[]).filter(a=>seats[j].includes(a.i)||(a.i>=27&&a.i%6===j))
  .map(a=>live.find(b=>b.i===a.i)||a)
  .sort((a,b)=>Number(a.state==='idle')-Number(b.state==='idle')||(b.last||0)-(a.last||0))
}
function addMonitor(x,z,a){
 if(!a)return
 const c=document.createElement('canvas')
 c.width=512;c.height=256
 const ctx=c.getContext('2d')
 ctx.fillStyle='#061720';ctx.fillRect(0,0,512,256)
 const call=a.calls?.at(-1)
 const lines=[a.name+'  /  '+a.state,call?.tool||a.task||a.office,a.note,JSON.stringify(call?.output??a.proof??call?.input??'')]
 for(const [n,line] of lines.entries()){
  ctx.font=n?'24px monospace':'bold 32px system-ui'
  ctx.fillStyle=n===0?'#74f5ce':n===3?'#ffd995':'#ecfaff'
  ctx.fillText(String(line||'').slice(0,35),16,48+n*55,480)
 }
 const map=new T.CanvasTexture(c)
 const mesh=new T.Mesh(new T.PlaneGeometry(.76,.39),new T.MeshBasicMaterial({map}))
 mesh.position.set(x,1.17,z-.108);mesh.userData.agent=a.i;screens.add(mesh)
}
function interior(){
 const ink=0x203a50,oak=0xd5ad7b
 lot=-1;box(13,-.38,13,12.5,.34,8.2,ink)
 for(let j=0;j<6;j++){
 lot=1000+j
 const x=9+4*(j%3),z=11+4*(j>=3),hue=colors[j]
 box(x,-.04,z,3.98,.08,3.98,room===j?0xd3eadf:0xb1c3cc)
 box(x,.04,z-1.91,4,1.48,.12,ink)
 box(x-1.94,.04,z,.1,.8,3.9,0x617a86)
 box(x,1.52,z-1.91,4,.07,.14,hue,glow)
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
 box(X,.79,z-.16,.08,.23,.1,ink);box(X,.93,z-.18,.84,.48,.07,ink)
 box(X,.98,z-.13,.75,.39,.02,0x244759)
 if(building==="Centre Data")addMonitor(X,z,membersAt(j)[side<0?0:1])
 else for(let r=0;r<4;r++)box(X-.09,1+r*.085,z-.11,.25+.28*rand(j+r),.025,.02,hue,glow)
 box(X,.79,z+.19,.55,.025,.18,ink)
 box(X,.05,z+.8,.1,.4,.1,ink);box(X,.45,z+.8,.54,.12,.52,ink)
 box(X,.51,z+1.02,.55,.48,.09,ink)
 if(side===-1){
 add(round,X,.53,z+.68,.43,.56,.39,hue)
 add(ball,X,1.07,z+.64,.43,.48,.44,[0xb57653,0xffce94,0xd8946e][j%3])
 add(ball,X,1.31,z+.69,.48,.31,.48,0x3a2c31)
 for(let d of [-1,1])box(X+d*.23,.8,z+.49,.115,.14,.46,hue)}
 }
 add(round,x+1.52,.04,z-1.23,.41,.39,.41,0xe5dec7)
 add(ball,x+1.52,.42,z-1.23,.68,.89,.68,0x418962)
 if(j===room)box(x,.055,z+1.85,3.89,.045,.09,hue,glow)
 }
}
function enter(name,j=0){
 if(!building){previous=[angle,pitch,radius,target.clone(),night];night=false}
 building=name;room=j;document.body.classList.add('inside');$('note').replaceChildren()
 angle=.23;pitch=.75;radius=innerWidth<650?10:13;target.set(innerWidth<650?9+4*(j%3):13,.32,innerWidth<650?11+4*(j>=3)+.6:14)
 stamp='';panel()
 if(name==='Centre Data')refreshOffices()
}
function leave(){
 if(!building)return
 if(location.hash==='#italie')history.replaceState(null,'',location.pathname);building='';[angle,pitch,radius,target,night]=previous;document.body.classList.remove('inside');stamp=''
}
function panel(){
 const dest=$('rooms'),data=building==='Centre Data',label=floors[building][room]
 dest.innerHTML='<div><b>'+building+' / '+label+'</b><button id="out">Ville ↗</button></div><nav>'+floors[building].map((n,j)=>'<button class="'+(j===room?'active':'')+'">'+(j+1)+' · '+n+'</button>').join('')+'</nav><section></section>'
 $('out').onclick=leave
 dest.querySelectorAll('nav button').forEach((b,j)=>b.onclick=()=>enter(building,j))
 let section=dest.querySelector('section')
 if(data){
 const staff=feed.staff
 const results=membersAt(room)
 section.innerHTML='<small>'+safe(staff?'P0 · Mairie → JARVIS · Italie · '+feed.message:orderText)+'</small>'+results.map(x=>'<p style="margin:5px 0;color:'+(x.state==='ok'?'#aef4dc':'#ffbc88')+'"><button data-post="'+x.i+'">'+safe(x.name)+' ↗</button> · '+safe(x.note)+'</p>').join('')+'<a href="/productions">Productions ↗</a> <button id="staffAll">Tous les postes ↗</button> <a target="_blank" rel="noopener" href="https://atlas-world-prototype.advent-8694.chatgpt.site/#italie">Globe · archive ↗</a>'
 section.querySelectorAll('[data-post]').forEach(el=>el.onclick=()=>window.dispatchEvent(new CustomEvent('open-desk',{detail:+el.dataset.post})))
 $('staffAll').onclick=()=>$('control').click()

   }else{
   const people=(feed.personnages||[]).filter(p=>p.building===building)
   section.innerHTML='<p>Jour '+s.day+' · '+citizens.length+' habitants · '+s.cash+' ₳ · Réseaux '+Math.round(Life.services(s,citizens).supply*100)+' %</p>'+(people.length?'<p><b>Personnages du bâtiment</b></p>'+people.map(p=>'<p style="margin:5px 0"><button data-parler="'+safe(p.characterId)+'">'+safe(p.glyph||'●')+' '+safe(p.name)+' · Parler</button> <small style="color:#b8ced6">'+safe(p.role)+'</small></p>').join(''):'')
  }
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
 for(const m of [...screens.children]){
  screens.remove(m);m.geometry.dispose();m.material.map.dispose();m.material.dispose()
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
import * as Life from './life.js'
import {quays} from './quays.js'

let citizens=[],rosterCache,selected='',following=false,district=0,elapsed=0
const hour=()=>elapsed/Life.HOUR
const peopleMesh=new T.InstancedMesh(cube,mat,4096)
peopleMesh.frustumCulled=false;peopleMesh.count=0;scene.add(peopleMesh)
function syncPeople(){
 if(!s.life)return
 const roster=Life.population(feed.staff,rosterCache)
 if(!roster.length)return
 const list=roster.concat(Life.companions(s.life))
 const identity=a=>[a.key,a.name,a.office,a.creator]
 const changed=JSON.stringify(list.map(identity))!==JSON.stringify(citizens.map(identity))
 if(!changed)return
 const before=s.life.land
 Life.settle(s,list);citizens=list
 s.life.count=list.length;s.life.load=Math.ceil(list.reduce((n,a)=>n+(a.robot?2:1),0)/6)
 if(before<s.life.land)logCity('Nouvelles terres · '+s.life.land+' îles pour '+list.length+' résidents')
 if(!list.some(a=>a.key===selected))selected=list[0].key
 dirty=true;stamp=''

 if(ready){district=citizens.find(a=>a.key===selected)?.zone??0;paintLife()}
}
function advanceTown(){
 const stats=Life.services(s,citizens)
 Life.finishDay(s,citizens,stats)
 const maker=Life.manufacture(s,citizens,stats)
 if(maker){logCity(maker.name+' a assemblé Rivet '+s.life.machines.length+' · robot simulé · −220 ₳');syncPeople()}

 s.day++;dirty=true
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
function openLife(i=0){
 if(!citizens.length)return message('Registre des habitants indisponible. Les bureaux ne sont pas modifiés.')
 district=i;following=false
 document.body.classList.add('living')
 $('note').replaceChildren()
 if(!citizens.some(a=>a.key===selected&&a.zone===i))selected=citizens.find(a=>a.zone===i)?.key||''
 faceDistrict();paintLife()
}
function paintLife(){
 const a=citizens.find(a=>a.key===selected),c=s.life
 const local=citizens.filter(a=>a.zone===district),robots=citizens.filter(a=>a.robot).length
 const board=$('neighborhood')
 const opened=['works','festival','addresses'].filter(k=>$(k)?.open)

 board.innerHTML=`<div class="row"><b>ATLAS　/　J${s.day}</b><button id="exitLife">Réduire</button></div>
 <div class="row"><strong id="civilTime"></strong><span id="phase"></span></div>
 <div class="quick"><button id="doors">Bâtiments</button><button id="develop">Aménager</button></div><div id="server" class="muted"></div>
 <select id="island" aria-label="Quartier">${Array.from({length:c.land},(_,k)=>'<option value="'+k+'">'+Life.islandName(k)+' · '+citizens.filter(a=>a.zone===k).length+' / 24</option>').join('')}</select>
 <div class="muted">${citizens.length-robots} agents · ${robots} robots${c.machines?.length?' dont '+c.machines.length+' simulés':''} · ${c.land} îles · ${s.cash} ₳</div>
 <div class="row"><button id="region">Région</button><button id="district">Île</button><button id="street">Rue</button></div>
 ${a?`<select id="resident" aria-label="Habitant">${local.map(x=>'<option value="'+x.slot+'">'+safe(x.name)+'</option>').join('')}</select>
 <div id="census"></div><div id="activity"></div><div class="muted" id="mood"></div>
 <div class="row"><button id="follow">${following?'Détacher':'Suivre'}</button>${a.charId?'<button id="talk">Parler</button>':Number.isInteger(a.i)&&!a.robot?'<button id="work">Poste ↗</button>':''}</div>`:'<p>Réserve pour les prochaines arrivées.</p>'}
 <details id="festival"><summary>${Life.event(s.day)} · J${Math.ceil(s.day/4)*4}</summary>
 <p>Réunir au moins la moitié des habitants et aménager sur une île habitée un espace de type <b>${['Prairie','Club nautique','Kiosque musical','Fabrique','Jardin partagé'][Math.floor((s.day-1)/4)%5]}</b>. Gain de 180 ₳.</p>
 <p>${c.report?'J'+c.report[0]+' · '+c.report[1]+' · '+(c.report[2]?'réussi':'manqué')+' · '+c.report[3]+' participants':'Premier rendez-vous à venir'}</p></details>

 <details id="addresses"><summary>Bâtiments et services</summary>
 ${Object.keys(floors).map((name,i)=>'<button data-door="'+i+'">'+name+'</button>').join(' ')}
 <p>Réseaux ${Math.round(Life.services(s,citizens).supply*100)} % · Solde du dernier jour ${c.net??0} ₳</p>
 <button id="grid">Étendre les réseaux · 300 ₳</button></details>
 <details id="works"><summary>Aménager · ${Life.projects[Life.venue(c,district)][0]}</summary>
 <p>Un équipement par île. La fabrique permet aux agents de créer un compagnon simulé tous les 3 jours pour 220 ₳ si les ressources le permettent. Un seul par créateur.</p>
 ${Object.entries(Life.projects).map(([key,[name,price,rent]])=>'<button data-plan="'+key+'" '+(s.cash<price||key===Life.venue(c,district)?'disabled':'')+'>'+name+' · '+price+' ₳ · '+rent+'/j</button>').join('')}</details>`
 for(const k of opened)$(k).open=true
 $('doors').onclick=()=>reveal('addresses');$('develop').onclick=()=>reveal('works')
 $('neighborhood').scrollTop=0;$('island').value=district;$('island').onchange=e=>openLife(+e.target.value)

 const compact=()=>{$('exitLife').textContent=document.body.classList.contains('compact')?'Ouvrir':'Réduire'}
 compact();$('exitLife').onclick=()=>{document.body.classList.toggle('compact');compact()}
 for(const btn of board.querySelectorAll('[data-door]'))btn.onclick=()=>enter(Object.keys(floors)[btn.dataset.door])
 $('grid').onclick=()=>{
  if(!ready||s.cash<300)return message('Budget ou sauvegarde indisponible')
  s.cash-=300;c.extensions=(c.extensions||0)+1;dirty=true;paintLife();save()
 }
 $('region').onclick=()=>{following=false;target.set(-8-Math.min(c.land-1,3)*7-(innerWidth>=700?6:0),0,6+7*Math.floor((c.land-1)/4));radius=Math.min(142,Math.max(30,Math.min(4,c.land)*16,Math.ceil(c.land/4)*19)*(innerWidth<700?1.9:1));angle=.06;pitch=1.36;paintLife()}
 $('district').onclick=()=>{following=false;faceDistrict();paintLife()}
 $('street').onclick=()=>{following=false;faceDistrict();radius=7;pitch=.31;paintLife()}
 if(a){
  $('resident').value=a.slot
  $('resident').onchange=e=>{selected=local.find(x=>x.slot===+e.target.value).key;following=true;radius=5;pitch=.5;paintLife()}
  $('follow').onclick=()=>{following=!following;if(following){radius=5;pitch=.5}paintLife()}
  if($('work'))$('work').onclick=()=>window.dispatchEvent(new CustomEvent('open-desk',{detail:a.i}))
  if($('talk'))$('talk').onclick=()=>window.dispatchEvent(new CustomEvent('open-ville',{detail:{personnage:a.charId}}))
 }
 for(const btn of board.querySelectorAll('[data-plan]'))btn.onclick=()=>{
  if(ready&&Life.build(s,district,btn.dataset.plan)){
   logCity(Life.islandName(district)+' · '+Life.projects[btn.dataset.plan][0]);dirty=true;stamp='';paintLife();save()
  }
 }
 refreshLife()
}
function refreshLife(){
 const a=citizens.find(a=>a.key===selected)
 $('civilTime').textContent=String(Math.floor(hour())).padStart(2,'0')+' h '+String(Math.floor(hour()*60)%60).padStart(2,'0')

 $('phase').textContent=hour()<6||hour()>=21?'Nuit · aube à 6 h':'Jour · nuit à 21 h'
 $('server').textContent=err||''
 if(!a)return
 const local=citizens.filter(x=>x.zone===district)
 const groups=new Map()
 for(const x of local){const label=portrait(x).activity;groups.set(label,1+(groups.get(label)||0))}
 $('census').textContent='Vie simulée · '+[...groups].map(([k,n])=>n+' '+k.toLowerCase()).join(' · ')
 const m=s.life.records[a.key],friend=citizens.find(b=>b.key===m[3])
 $('activity').textContent=a.name+' · '+portrait(a).activity+' · '+a.office
 $('mood').textContent='Moral '+m[0]+' · Énergie '+m[1]+(friend?' · Dernière rencontre avec '+friend.name:'')+' · '+m[2]+' rencontres'+(m[5]>1?' · '+m[5]+' jours de suite':'')+(a.creator!=null?' · Création de '+(citizens.find(p=>p.i===a.creator)?.name??a.creator):'')
}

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

 let version=building?building+room:[district,s.day,s.cash,night,citizens.length].join('|')
 if(version!==stamp){
 stamp=version;scene.background.set(building?0x152130:night?0x11203e:0xbce4f7);scene.fog.color.copy(scene.background)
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
 }
 if(!building&&innerWidth<700)cam.setViewOffset(innerWidth,innerHeight,0,Math.floor(innerHeight*.085),innerWidth,innerHeight)
 else if(cam.view?.enabled)cam.clearViewOffset()
 cam.position.copy(target).add(new V(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(radius))
 cam.lookAt(target);if(!building){move(clock);animatePeople()};renderer.render(scene,cam);placePins()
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
 const person=!building&&ray.intersectObject(peopleMesh,false)[0]
 if(person&&(!hit||person.distance<hit.distance)){
  const a=peopleMesh.userData.people[person.instanceId]
  selected=a.key;openLife(a.zone);following=true;radius=5;pitch=.51;paintLife();return
 }
 const screen=ray.intersectObjects(screens.children,false)[0]
 if(screen&&(!hit||screen.distance<=hit.distance+.03))return window.dispatchEvent(new CustomEvent('open-desk',{detail:screen.object.userData.agent}))
 if(hit){let idx=hit.object.userData.lots[hit.instanceId];if(!building&&idx<=-2){
  const zone=-idx-2,[x,z]=Life.origin(zone),dx=hit.point.x-x,dz=hit.point.z-z
  if(zone===district&&radius<(innerWidth<700?43:26)&&citizens.some(a=>a.zone===zone)){
   if(dx>3.9&&Math.abs(dz+2.25)<1)return enter('Centre Data')
   if(dx>3.9&&Math.abs(dz-2.15)<1.2)return reveal('works')
   if(Math.abs(dx-.17)<.85&&Math.abs(dz+2.5)<.76)return enter('Université',2)
   if(Math.abs(dz+4.55)<.8&&Math.abs(dx)<4.5)return enter('Habitation')
  }
  return openLife(zone)
 }if(idx>=1000)enter(building,idx-1000);}
}
C.onwheel=e=>zoom(Math.exp(e.deltaY*.001))
$('orbit').onclick=()=>{rotating=!rotating;$('orbit').classList.toggle('active',rotating);message(rotating?'Glisse horizontalement pour tourner, verticalement pour incliner.':'Déplacement de la carte activé.')}
$('plus').onclick=()=>zoom(.78);$('minus').onclick=()=>zoom(1.28);$('home').onclick=()=>openLife(district)
$('plan').onclick=()=>{pitch=pitch>1.4?.6:1.51}

function tick(){
 if(!ready)return
 const now=Date.now()
 const time=Life.catchup(s,now)
 elapsed=time.elapsed
 if(time.days){
  for(let n=0;n<time.days;n++)advanceTown()
  s.life.midnight=now-elapsed
  paintLife()
 }
 refreshLife()
 if(dirty)save()
}
async function start(){
 const res=await fetch(endpoint,{cache:'no-store'})
 if(!res.ok)throw Error()
 const row=await res.json()
 if(row){s=JSON.parse(row.body);rev=row.rev}
 Life.settle(s,[])
 if(!Number.isFinite(s.life.midnight)){
  s.life.midnight=Date.now()-8*Life.HOUR
  dirty=true
 }
 try{rosterCache=await (await fetch('/api/staff/runtime')).json()}catch{}
 syncPeople()
 if(!citizens.length){
  message('Registre indisponible. Nouvelle lecture dans 15 secondes.')
  setTimeout(()=>start().catch(failed),15000);return
 }
 ready=true
 window.addEventListener('italia',syncPeople)
 openLife(0);tick()
 if(location.hash==='#italie')enter('Centre Data')
 setInterval(tick,1000)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()})
 addEventListener('pagehide',save)
 requestAnimationFrame(draw)
}
function failed(e){console.error(e);message('Lecture de la ville impossible. Sauvegarde conservée.')}
start().catch(failed)

function reveal(id){
 document.body.classList.remove('compact')
 $('exitLife').textContent='Réduire'
 const box=$(id)
 box.open=true
 box.scrollIntoView({block:'nearest'})
}
const pins=[],point=new V()
function placePins(){
 const wide=innerWidth>700,overview=radius>=(wide?26:43)
 let n=0
 const taken=[]
 function pin(x,y,z,label,action){
  point.set(x,y,z).project(cam)
  let u=Math.round((1+point.x)*innerWidth/2),v=Math.round((1-point.y)*innerHeight/2)-6
  if(!wide&&label==="Centre Data"&&u<innerWidth&&v>140)u=Math.min(u,innerWidth-94)
  if(point.z>1||point.z< -1||u<60||v<(wide?38:151)||u>innerWidth-62||v>innerHeight*(wide?.96:.60))return
  if(!wide&&u>innerWidth-82&&v>innerHeight*.24)return
  if(wide&&((u<345&&!document.body.classList.contains('compact'))||(u>innerWidth-340&&(v<176||v>innerHeight-92))))return
  if(taken.some(([x,y])=>Math.abs(x-u)<116&&Math.abs(y-v)<40))return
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
 if(!building&&!following){
  if(overview){
   for(let i=0;i<s.life.land;i++){
    const [x,z]=Life.origin(i)
    pin(x,1,z,Life.islandName(i)+' · '+citizens.filter(a=>a.zone===i).length,()=>openLife(i))
   }
  }else if(radius>9&&citizens.some(a=>a.zone===district)){
   const [x,z]=Life.origin(district)
   pin(x+4.71,2.2,z-2.25,'Centre Data',()=>enter('Centre Data'))
   pin(x+.3,.25,z+3.58,Life.projects[Life.venue(s.life,district)][0],()=>reveal('works'))
   pin(x-2.3,1.9,z-4.55,'Logements',()=>enter('Habitation'))
   pin(x+4.7,.9,z+2.15,'Atelier',()=>reveal('works'))
   pin(x+.17,.85,z-2.5,'Bibliothèque',()=>enter('Université',2))
   pin(x-3.85,.4,z+3.4,'Fête · J'+Math.ceil(s.day/4)*4,()=>reveal('festival'))
  }
 }
 for(let j=n;j<pins.length;j++)pins[j].hidden=true
}
