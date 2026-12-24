const $=id=>document.getElementById(id),C=document.querySelector('canvas'),N=30,rand=i=>Math.abs(Math.sin(i*736.11+2)*15467)%1
const types=['Terrain','Route','Logements','Commerce','Industrie','Parc','Électricité','Eau','Hôpital','École','Pompiers','Police','Port','Démolir','Budget','Bus'],cost=[0,40,55,65,70,100,950,650,800,700,600,600,900,30,0,120],icons=['⌖','🛣','🏡','🏢','🏭','🌳','⚡','💧','🏥','🏫','🚒','🚓','⚓','⛏','📊','🚌']
const water=(a,b)=>a+b>40+2*Math.sin(b*.65)||a<0||b<0||a>=N||b>=N
const initial=()=>Array.from({length:900},(_,i)=>{
 let a=i%N,b=i/N|0,d=Math.hypot(a-13,b-13)
 if(water(a,b))return -1
 if(a<4||b<4||a>23||b>23)return 0
 if(a%4===0||b%4===0)return 1
 return ({'5,5':6,'6,5':7,'9,10':8,'10,9':9,'14,15':10,'15,14':11,'19,21':12})[[a,b]]??(rand(i)<.12?5:d<4?3:d>10?0:b<8?4:2)
})
const fresh=globalThis.location?.hash==='#fondation',endpoint='/api/bay'+(fresh?'?slot=new':'')
let s={tiles:fresh?initial().map(t=>t<0?-1:0):initial(),cash:18000,day:1,tax:9},rev=0,ready=false,dirty=false,saving=false,speed=1,tool=0,mode=0,night=false,x=0,y=0,z=1,sel=-1,pending=-1,stats,net,view='',err=''
const adj=i=>[i-N,i+N,...(i%N?[i-1]:[]),...(i%N<N-1?[i+1]:[])]
const zoned=v=>v>=2&&v<=4
const clamp=v=>Math.max(0,Math.min(100,Math.round(v)))
const dist=(i,j)=>Math.abs(i%N-j%N)+Math.abs((i/N|0)-(j/N|0))
let utility=[],anchor=-1,selection=[],paths=[],flow=[],quality=[],smog=[],access=[],coverage=[],pressure=[],routes=[],transit=[],routeStart=-1
function economy(){
 const t=s.tiles,ids=[...t.keys()]
 s.level??=t.map(v=>zoned(v)?1:0)
 s.stops??=[]
 s.history??=[]
 const roads=ids.filter(i=>t[i]===1)
 const link=i=>adj(i).find(j=>t[j]===1)??adj(i).filter(j=>t[j]>1).flatMap(adj).find(j=>t[j]===1)
 access=ids.map(i=>t[i]===1?i:link(i))
 const graph=roads.map(i=>adj(i).filter(j=>t[j]===1)),edges=new Map(roads.map((i,k)=>[i,graph[k]]))
 function bfs(start){
 let queue=[start],d={[start]:0},prev={}
 for(let i of queue)for(let j of edges.get(i)||[])if(d[j]===undefined){prev[j]=i;d[j]=d[i]+1;queue.push(j)}
 return {d,prev}
 }
 const cache=new Map()
 function walk(i){if(!cache.has(i))cache.set(i,bfs(i));return cache.get(i)}
 net=new Set(ids.filter(i=>access[i]!=null))
 const n=types.map(()=>0),services=ids.filter(i=>t[i]>=6&&net.has(i))
 for(let i of ids)if(net.has(i)&&t[i]>0)n[t[i]]++
 const need=i=>zoned(t[i])?(t[i]-1)*s.level[i]:0
 const load=new Map(),groups=new Map()
 for(let i of roads)if(!groups.has(i)){let g={power:0,water:0,need:0};for(let k of Object.keys(walk(i).d))groups.set(+k,g)}
 for(let i of net){let g=groups.get(access[i]);g.need+=need(i);if(t[i]===6)g.power+=340;if(t[i]===7)g.water+=320}
 const islandLoad=s.life?.load||0
 const tie=roads.sort((a,b)=>dist(a,180)-dist(b,180)).find(i=>groups.get(i).power&&groups.get(i).water)
 if(tie!=null)groups.get(tie).need+=islandLoad
 const supplyAt=i=>{let g=groups.get(access[i]);return g?Math.min(1,g.power/Math.max(1,g.need),g.water/Math.max(1,g.need)):0}
 utility=ids.map(supplyAt);const industry=ids.filter(i=>t[i]===6||t[i]===4&&s.level[i]),parks=ids.filter(i=>t[i]===5)
 smog=ids.map(i=>clamp(industry.reduce((v,j)=>v+Math.max(0,5-dist(i,j))*3*(s.level[j]||1),0)))
 coverage=ids.map(i=>[8,9,10,11].filter(v=>services.some(j=>t[j]===v&&walk(access[j]).d[access[i]]<=12)).length)
 quality=ids.map(i=>clamp((52+coverage[i]*10+parks.filter(j=>dist(i,j)<4).length*4-smog[i]*.6-(s.tax-9)*3)*supplyAt(i)))
 const homes=ids.filter(i=>t[i]===2&&s.level[i]),work=ids.filter(i=>[3,4,12].includes(t[i])&&net.has(i))
 let jobs=0,pop=0,employed=0,h=0,demand=islandLoad,delivered=tie!=null?islandLoad*supplyAt(tie):0
 for(let i of work){let count=Math.floor((t[i]===12?60:(t[i]===3?25:32)*s.level[i])*supplyAt(i));load.set(i,count);jobs+=count}
 for(let i of ids){demand+=need(i);delivered+=need(i)*supplyAt(i)}
 flow=ids.map(()=>0);paths=[];routes=[];transit=ids.map(()=>false)
 const path=(a,b)=>{let {prev,d}=walk(a);if(d[b]===undefined)return [];let r=[b];while(b!==a){b=prev[b];r.push(b)}return r.reverse()}
 s.stops=s.stops.filter(i=>t[i]===1)
 for(let k=1;k<s.stops.length;k++){let r=path(s.stops[k-1],s.stops[k]);if(r.length){routes.push(r);for(let j of r)transit[j]=true}}
 const nearby=i=>s.stops.some(j=>dist(i,j)<4&&transit[j])
 for(let i of homes){
 let residents=Math.round(s.level[i]*24*(.55+quality[i]/220)*supplyAt(i));pop+=residents;h+=residents*quality[i]
 let left=Math.round(residents*.55)
 if(!left)continue
 let {d}=walk(access[i])
 for(let j of work.filter(j=>load.get(j)>0&&d[access[j]]<=30).sort((a,b)=>d[access[a]]-d[access[b]])){
 let amt=Math.min(left,load.get(j)),r=path(access[i],access[j])
 let cars=nearby(i)&&nearby(j)?Math.ceil(amt*.35):amt
 for(let k of r)flow[k]+=cars
 if(r.length>1)paths.push(r)
 employed+=amt;left-=amt;load.set(j,load.get(j)-amt);if(!left)break
 }}
 let congestion=roads.filter(i=>flow[i]>48).length
 let happy=pop?clamp(h/pop-30*Math.max(0,1-employed/(pop*.55))-congestion*.6):0
 let supply=demand?delivered/demand:0
 let income=Math.floor((pop+employed*.55)*s.tax/25),expenses=n.reduce((a,v,i)=>a+v*[0,1,0,0,0,3,65,45,55,45,40,40,25,0,0,0][i],0)+s.stops.length*8
 pressure=[0,0,clamp(42+(jobs-pop*.55)/13+happy/6-(s.tax-9)*5),clamp(50+(pop-n[3]*75)/35-(s.tax-9)*4),clamp(45+(pop*.55-jobs)/18+(n[12]?16:0))]
 stats={pop,happy,jobs,income,expenses,balance:income-expenses,supply,n,demand,employed,congestion}
 $('demand').innerHTML=['Habitat','Commerce','Industrie'].map((v,i)=>'<span>'+v+' <b>'+pressure[i+2]+'%</b><progress max="100" value="'+pressure[i+2]+'"></progress></span>').join('')
 $('bar').innerHTML='<div><small>ATLAS / J'+s.day+'</small><b>'+(fresh?'Rive-Neuve':'Belle-Rive')+'</b></div><div><small>Centre + îles</small><b>'+(pop+(s.life?.count||0))+'</b></div><div><small>Bonheur</small><b>'+happy+' %</b></div><div><small>'+(err||((stats.balance>=0?'+':'')+stats.balance+' / j'))+'</small><b>'+s.cash+' ₳</b></div><button id="speed" title="Lecture, accélération, pause">'+(speed===0?'▶︎':speed===1?'×1':'×3')+'</button>'
 $('speed').onclick=()=>{speed=({0:1,1:3,3:0})[speed];economy()}
}
async function save(){
 if(!ready||saving||!dirty||s.life?.count&&!citizens.length)return
 if(s.life){s.life.savedAt=Date.now();s.life.rate=building?previous[5]:speed;s.life.time=elapsed}
 saving=true;dirty=false
 try{let r=await fetch(endpoint,{method:'POST',headers:{'x-city':'1'},body:JSON.stringify({rev,body:JSON.stringify(s)}),keepalive:JSON.stringify(s).length<45000})
 if(r.status===409){ready=false;err='Recharger';message('Partie modifiée ailleurs. Recharge la page.')}else if(!r.ok)throw Error();else{rev++;err=''}}
 catch{dirty=true;err='Hors ligne'}finally{saving=false}
}
function message(html){$('note').innerHTML='<em id="close">×</em>'+html;$('close').onclick=()=>{$('note').replaceChildren();pending=-1;sel=-1;anchor=-1;selection=[]}}
$('slot').onclick=()=>{message('<strong>Deux villes · deux sauvegardes</strong><br><button id="switchCity">'+(fresh?'Retour à Belle-Rive':'Fonder ou reprendre une ville vierge')+'</button>');$('switchCity').onclick=async()=>{speed=0;while(saving)await new Promise(r=>setTimeout(r,100));await save();if(!dirty){location.hash=fresh?'':'fondation';location.reload()}}}
function budget(){let a=stats;message('<strong>Finances et services</strong><br>Archipel · '+citizens.length+' résidents · solde précédent '+(s.life?.net||0)+' ₳<br>Impôts '+s.tax+' % · Recettes '+a.income+' · Charges '+a.expenses+' ₳ / jour<br>'+a.jobs+' emplois · '+a.employed+' pourvus · '+a.congestion+' routes saturées · Eau '+a.n[7]*320+' · Énergie '+a.n[6]*340+' · Besoin '+a.demand+'<br>Population sur '+s.history.length+' jours · '+(a.pop-(s.history[0]??a.pop))+' hab.<br>Réseaux couverts à '+Math.round(a.supply*100)+' %<br><button id="less">Impôt −</button><button id="more">Impôt +</button>');for(let k of ['less','more'])$(k).onclick=()=>{s.tax=Math.max(1,Math.min(20,s.tax+(k==='more'?1:-1)));dirty=true;economy();budget()}}
function toolbar(){
 $('tools').replaceChildren()
 for(let i of [0,1,2,3,4,14,15,5,6,7,8,9,10,11,12,13]){
 let b=document.createElement('button');b.innerHTML='<i>'+['⌖','╱╱','⌂','▥','⚙','♧','ϟ','◉','✚','▤','♨','♜','⚓','✕','₳','▣'][i]+'</i>'+(i===14?'Budget':i?types[i]:'Explorer');b.className=tool===i?'active':''
 b.onclick=()=>{pending=-1;anchor=-1;selection=[];if(i===14)return budget();tool=i;for(let el of $('tools').children)el.classList.toggle('active',el===b);message(i===15?'Bus · 120 ₳ par arrêt. Touche deux routes reliées.':i?types[i]+' · '+cost[i]+' ₳ — touche une parcelle'+(i===13?' occupée.':' libre.'):'Touche un bâtiment pour l’inspecter. Fais glisser la ville pour explorer.')}
 $('tools').append(b)}
}
function logCity(text){
 s.events??=[];s.events.unshift({day:s.day,text});s.events.length=Math.min(60,s.events.length)
}
function expand(){
 if(!s.auto||s.day%3)return
 const t=s.tiles,free=t.map((v,i)=>v===0?i:-1).filter(i=>i>=0)
 const street=free.filter(i=>adj(i).some(j=>t[j]===1))
 const capacity=Math.min(stats.n[6]*340,stats.n[7]*320)
 let v=!stats.n[1]?1:!stats.n[6]?6:!stats.n[7]?7:stats.demand>capacity*.87?(stats.n[6]<stats.n[7]?6:7):!stats.n[2]?2:!stats.jobs?3:[8,9,10,11].find(k=>stats.pop>300&&!stats.n[k])||(!street.length||s.day%9===0?1:stats.happy<55&&s.day%12===0?5:[2,3,4].sort((a,b)=>pressure[b]-pressure[a])[0])
 const rank=i=>v===1?adj(i).filter(j=>t[j]===0).length*10-dist(i,403)*.1:v===4?smog[i]+(i/30<9?50:0):v===5?adj(i).filter(j=>t[j]===2).length*40:quality[i]-dist(i,403)*.2
 if(stats.n[1]&&street.length<=2)v=1
 const pool=stats.n[1]?street:free
 if(!pool.length||s.cash<cost[v]+1200)return
 const i=stats.n[1]?pool.sort((a,b)=>rank(b)-rank(a))[0]:free.sort((a,b)=>dist(a,403)-dist(b,403))[0]
 t[i]=v;s.level[i]=0;s.cash-=cost[v];logCity('Plan municipal · '+types[v]+' · lot '+(i+1)+' · −'+cost[v]+' ₳')
}
function daily(){
 s.climate=['Ciel clair','Brume','Pluie','Ciel clair','Vent'][Math.floor(rand(s.day+99)*5)]
 s.season=['Printemps','Été','Automne','Hiver'][Math.floor((s.day-1)/30)%4]
 if(s.day%23===0&&stats.pop>0){
 let flood=s.day%46===0,fee=flood?480:stats.n[10]?85:720
 s.cash-=fee;logCity((flood?'Crue · remise en état des berges':stats.n[10]?'Feu maîtrisé par les pompiers':'Incendie · réparations')+' · −'+fee+' ₳')
 }
 expand()
}

function simulate(){
 const t=s.tiles;s.day++;s.cash+=stats.balance;daily();urbanDay(s,stats,logCity)
 let candidates=[]
 for(let i=0;i<t.length;i++)if(zoned(t[i])){
 let v=t[i],q=v===4?Math.min(100,quality[i]+smog[i]):quality[i]
 let target=!utility[i]?0:utility[i]<.8?Math.min(1,s.level[i]):q>=75&&pressure[v]>=48?3:q>=48&&pressure[v]>25?2:pressure[v]>5||s.level[i]?1:0
 if(target!==s.level[i])candidates.push([i,Math.sign(target-s.level[i]),rand(i+s.day*927)+(s.level[i]===0?2:0)])
 }
 for(let [i,delta] of candidates.sort((a,b)=>b[2]-a[2]).slice(0,4))s.level[i]+=delta
 s.history.push(stats.pop);s.history=s.history.slice(-30);dirty=true;economy()
}
function plan(i){
 let a=anchor%N,b=anchor/N|0,u=i%N,v=i/N|0
 let lots=[]
 for(let j=Math.min(a,u);j<=Math.max(a,u);j++)for(let k=Math.min(b,v);k<=Math.max(b,v);k++)if(tool!==1||j===u||k===b)lots.push(j+N*k)
 return lots.filter(j=>s.tiles[j]===0)
}
function confirmLots(lots){
 selection=lots
 let total=cost[tool]*lots.length
 message('<strong>'+types[tool]+' · '+lots.length+' parcelle(s)</strong><br>'+(tool<=4?'Touche une autre case pour étendre le tracé.<br>':'')+'<button id="buy">Valider · '+total+' ₳</button>')
 $('buy').onclick=()=>{
 if(!lots.length||s.cash<total)return message('Budget insuffisant ou terrain occupé.')
 for(let j of lots){s.tiles[j]=tool===13?0:tool;s.level[j]=0}
 logCity(types[tool]+" · "+lots.length+" lots · −"+total+" ₳");s.cash-=total;anchor=-1;selection=[];dirty=true;economy();save();$('note').replaceChildren()
 }
}
function inspect(i){
 if(!ready||i<0||i>=900)return
 let t=s.tiles[i];sel=i
 if(tool===15){
 if(t!==1)return message('Bus · Touche une route pour placer un arrêt. Deux arrêts reliés créent une ligne.')
 if(s.stops.includes(i))s.stops=s.stops.filter(j=>j!==i)
 else{if(s.cash<120)return message('Fonds insuffisants');s.cash-=120;s.stops.push(i)}
 dirty=true;economy();save();return message('Bus · '+s.stops.length+' arrêts · '+routes.length+' tronçons en service. Touche un arrêt pour le retirer.')
 }
 if(t<0)return message('Baie de Belle-Rive · Zone maritime')
 if(!tool&&t>=2&&t!==5){
 let name=({2:'Habitation',3:'Centre Data',4:'Entreprise',8:'Hôpital',9:'Université'})[t]||'Réseaux'
 message('<strong>'+types[t]+' · Lot '+(i+1)+'</strong> · Attractivité '+quality[i]+' % · Pollution '+smog[i]+' % · Services '+coverage[i]+'/4<br>'+(zoned(t)&&!s.level[i]?'En attente de construction':'<button id="visit">Entrer · '+name+'</button>'))
 if($('visit'))$('visit').onclick=()=>enter(name)
 return
 }
 if(!tool)return message('<strong>'+types[t]+' · Lot '+(i+1)+'</strong><br>'+(zoned(t)?(s.level[i]?'Densité '+s.level[i]+'/3':'Zone en attente de construction')+' · ':'')+(t===1?flow[i]+' trajets automobiles · '+(flow[i]>48?'Saturé':'Fluide'):net.has(i)?'Accès routier':'Route manquante')+'<br>Attractivité '+quality[i]+' % · Pollution '+smog[i]+' % · Services '+coverage[i]+'/4')
 if(tool<=4&&anchor>=0)return confirmLots(plan(i))
 if(tool===13?!t:t)return message(tool===13?'Terrain déjà libre':'Parcelle occupée.')
 if(tool===12&&!adj(i).some(j=>s.tiles[j]===-1))return message('Le port doit toucher la mer.')
 if(tool<=4)anchor=i
 confirmLots([i])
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
 if(!building){previous=[angle,pitch,radius,target.clone(),night,speed];speed=0;night=false}
 building=name;room=j;document.body.classList.add('inside');$('note').replaceChildren()
 angle=.23;pitch=.75;radius=innerWidth<650?10:13;target.set(innerWidth<650?9+4*(j%3):13,.32,innerWidth<650?11+4*(j>=3)+.6:14)
 stamp='';panel()
 if(name==='Centre Data')refreshOffices()
}
function leave(){
 if(!building)return
 if(location.hash==='#italie')history.replaceState(null,'',location.pathname);building='';[angle,pitch,radius,target,night,speed]=previous;document.body.classList.remove('inside');stamp='';economy()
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
 section.innerHTML='<small>SIMULATION MUNICIPALE · JOUR '+s.day+'</small>'+[stats.pop+' habitants',stats.balance+' ₳ / jour',stats.jobs+' emplois',stats.congestion+' axes saturés',stats.happy+' % de satisfaction',Math.round(stats.supply*100)+' % de couverture'][room]+' · '+s.season+'<br><button id="openData">Rejoindre les six missions Italie →</button>'
 $('openData').onclick=()=>enter('Centre Data',room)
 }
}
let orderText='Mairie · lecture des mandats…'
fetch('/api/mayor').then(r=>r.json()).then(m=>{
 orderText=m?'P0 · Mairie → '+m.label+' / '+m.lead+' · Italie · '+(m.acknowledged_at?'accepté':'mandat en attente de prise en charge'):'Aucun mandat'
 if(building==='Centre Data')panel()
}).catch(()=>{orderText='Mairie indisponible'})
const feed=window.Italia
feed.visible=()=>liveMode||building==='Centre Data'||$('star')?.open
const fmtIT=n=>Number(n).toLocaleString('fr-FR')
function officeLine(i){
 const key=slugs[i],release=feed.release,rep=release?.report,v=rep?.results[key]
 const ev=feed.events.find(e=>e.description.startsWith(key+' ')),stage=ev?.description.split(' ')[1]
 let info=stage==='start'?'Traitement en cours':stage==='error'?'Échec':stage==='ok'?'Traité':feed.active?'En attente':''
 if(stage==='ok'){
  try{
   const x=JSON.parse(ev.description.slice(key.length+4))
   info+=' · '+[()=> 'ISTAT '+x,()=>x+' communes ciblées',()=>Object.values(x).reduce((a,b)=>a+b,0)+' fiches',()=>x[0]+' stations, '+x[1]+' prix joints',()=>x+' capteurs',()=>x[0]+' lus, '+x[1]+' nouveaux, '+x[2]+' ressources'][i]()
  }catch{}
 }
 const z=feed.events[0]?.description.split(' ')[0]
 const head=feed.message+' '+(feed.time||'')+(feed.active&&z?' · Étape en cours · '+(offices[slugs.indexOf(z)]||'Intégration'):'')+(info?' · '+info:'')+(ev?' à '+new Date(ev.created_at).toLocaleTimeString('fr-FR'):'')
 if(!v)return head+' — Aucun bilan publié disponible'
 const rows=Object.entries(rep.joined).filter(([k])=>[true,/^(addresses|parcels)/.test(k),false,/^(fuel|stops)/.test(k),k==='lombardia',false][i])
 const total=rows.reduce((a,[k,[n]])=>a+n,0),lost=rows.reduce((a,[k,[,n]])=>a+n,0)
 const count=release.rows.filter(r=>Object.entries(r.observed_layers).some(([k,n])=>n&&rows.some(([id])=>id.split('-')[0]===k))).length
 const scope=release.rows.map(r=>[r.name,Object.entries(r.observed_layers).reduce((a,[k,n])=>a+(rows.some(([id])=>id.split('-')[0]===k)?n:0),0)]).filter(x=>x[1]).sort((a,b)=>b[1]-a[1])
 const detail=[
 ()=> 'ISTAT · empreinte '+v.slice(0,12)+' · 20 régions de référence',
 ()=> 'ANNCSU / cadastre · '+v.length+' communes ciblées ('+v.join(', ')+') · '+rep.retry+' reprises en attente',
 ()=> Object.entries(v).map(([k,n])=>k+' '+fmtIT(n)).join(' · ')+' · fiches importées, hors agrégation spatiale',
 ()=> fmtIT(v.stations_read)+' stations lues · '+fmtIT(v.prices_joined)+' prix joints',
 ()=> 'ARPA Lombardia · '+fmtIT(v)+' capteurs traités',
 ()=> v.processed+' jeux lus · '+v.added+' nouveaux · '+fmtIT(v.uniqueSeen)+' distincts cumulés · '+fmtIT(v.resources)+' ressources recensées, par éditeur'
 ][i]()
 return head+'\nPublié le '+new Date(release.at).toLocaleString('fr-FR')+' · '+detail+(rows.length?'\nLot intégré · '+rows.length+' couches · '+fmtIT(total-lost)+' objets rattachés · '+lost+' hors limites · cumul sur '+count+' régions · '+scope.slice(0,3).map(([name,n])=>name+' '+fmtIT(n)).join(' / '):'')+'\nÉcran · '+['objets rattachés','communes ciblées','fiches importées','prix joints','capteurs','nouveaux jeux'][i]+' par lot publié'+(rep.pending?.length?'\nCycle partiel · '+rep.pending.length+' entrées en attente':'')
}
window.officeLine=officeLine
function refreshOffices(){feed.refresh()}
window.addEventListener('italia',()=>{if(building==='Centre Data'){stamp='';panel()}})

function household(i){
 const n=Math.round(24*s.level[i]*(.55+quality[i]/220)*utility[i])
 const names=['Lina','Lou','Sam','Jules','Luca','Alba','Nina','Marc','Léo','Mia','Iris','Axel']
 const jobs=s.tiles.map((v,k)=>[3,4,12].includes(v)&&net.has(k)?k:-1).filter(k=>k>=0).sort((a,b)=>dist(a,i)-dist(b,i))
 message('<strong>Résidence '+(i+1)+' · '+n+' habitants simulés</strong><br>'+Array.from({length:n},(_,j)=>{
 const seed=100*i+j,age=5+Math.floor(rand(seed)*77),work=jobs[Math.floor(rand(seed+3)*Math.min(4,jobs.length))]
 return names[seed%12]+' · '+age+' ans · '+(age<18?'Scolarité':age>65?'Retraite':work==null?'Recherche d’emploi':'Affectation indicative · lot '+(work+1))}).join('<br>')+'<br><button id="res">Visiter</button>');$('res').onclick=()=>enter('Habitation')
}
function menu(page='Ville'){
 const pages=['Ville','Quartiers','Population','Finances','Réseaux','Missions','Laboratoire','Journal','Réglages']
 const a=stats
 const tiles=s.tiles
 const campus=Object.keys(floors).map((n,j)=>'<button data-floor="'+j+'">'+n+'</button>').join('')
 let content=[
 '<b>'+s.season+' · '+s.climate+'</b><br>'+campus,
 'Occupation du territoire · '+tiles.filter(v=>v>0).length+' lots utilisés<br>'+types.slice(1,13).map((n,j)=>'<button data-lot="'+(j+1)+'">'+n+' · '+tiles.filter(v=>v===j+1).length+'</button>').join(''),
 a.pop+' habitants du centre · '+(s.life?.count||0)+' résidents de l’archipel · '+a.employed+' emplois pourvus sur '+a.jobs+'<br>'+tiles.map((t,i)=>t===2&&s.level[i]?'<button data-focus="'+i+'">Résidence '+(i+1)+' · niveau '+s.level[i]+'</button>':'').join(''),
 'Trésorerie '+s.cash+' ₳ · Solde '+a.balance+' ₳ / jour<br><button id="finance">Régler les impôts</button>',
 a.congestion+' axes saturés · '+routes.length+' tronçons de bus · '+Math.round(a.supply*100)+' % des besoins couverts<br>'+['Trafic','Pollution','Services','Zonage','Vue normale'].map((v,i)=>'<button data-map="'+((i+1)%5)+'">'+v+'</button>').join(''),
 '<b>Italie · 6 missions data</b><br>'+offices.map((v,i)=>'<button data-team="'+i+'">'+v+'</button>').join('')+'<p>Chaque bureau suit le cycle Italie et son dernier lot publié.</p>',
 'Projection budgétaire à population et charges constantes<br>'+[6,9,12,15].map(v=>'Taxe '+v+' % · '+(Math.floor((a.pop+a.employed*.55)*v/25)-a.expenses)+' ₳ par jour').join('<br>')+'<br><button data-floor="2">Laboratoire StarNet</button>',
 (s.events||[]).map(e=>'J'+e.day+' · '+safe(e.text)).join('<br>')||'Aucune intervention enregistrée.',
 'La mairie finance une construction tous les trois jours si la réserve de 1 200 ₳ est préservée. Progression pendant la simulation ouverte.<br><button id="auto">Expansion autonome · '+(s.auto?'active':'désactivée')+'</button><button id="pause">'+(speed?'Pause':'Lancer')+'</button>'
 ][pages.indexOf(page)]
 message('<strong>ATLAS / '+page+'</strong><nav>'+pages.map(v=>'<button data-page="'+v+'">'+v+'</button>').join('')+'</nav><div>'+content+'</div>')
 const bind=(key,fn)=>$('note').querySelectorAll('[data-'+key+']').forEach(b=>b.onclick=()=>fn(b.dataset[key]))
 bind('page',menu);bind('floor',i=>enter(Object.keys(floors)[i]));bind('team',i=>enter('Centre Data',+i))
 bind('map',i=>{mode=+i;$('close').click()})
 function focus(i){if(i<0)return;target.set(i%30,.3,i/30|0);radius=7;tool=0;toolbar();$('close').click();inspect(i)}
 bind('focus',i=>household(+i));bind('lot',i=>focus(tiles.indexOf(+i)))
 if($('finance'))$('finance').onclick=budget
 if($('auto'))$('auto').onclick=()=>{s.auto=!s.auto;logCity('Expansion '+(s.auto?'activée':'suspendue'));dirty=true;save();menu(page)}
 if($('pause'))$('pause').onclick=()=>{speed=speed?0:1;economy();menu(page)}
}
$('hub').onclick=()=>menu()
$('italy').onclick=()=>enter('Centre Data')

function rebuild(){
 for(const m of [...screens.children]){
  screens.remove(m);m.geometry.dispose();m.material.map.dispose();m.material.dispose()
 }
 for(const child of [...city.children]){city.remove(child);child.dispose()}
 groups={};lot=-1;sea.visible=!building;traffic.visible=!building;peopleMesh.visible=!building;peopleMesh.count=0;traffic.count=0; if(building)interior();else{
 for(let j=0;j<170;j++){
 let a=rand(j+15)*Math.PI*2,r=36+rand(j)*27,H=3+rand(j+4)*10
 if(14+Math.cos(a)*r<7)continue
 add(pine,14+Math.cos(a)*r,-2,14+Math.sin(a)*r,18,H,19,0x668f87)}
 for(let i=0;i<900;i++){
 lot=i
 const x=i%30,z=Math.floor(i/30),t=s.tiles[i],l=s.level[i],q=rand(i+1),k=Math.floor(q*100)
 if(t<0)continue
 const coast=adj(i).some(j=>s.tiles[j]===-1)
 let base=coast?0xe3ce9f:q>.5?0x91b764:0x9fbf71
 if(t===1)base=0x515e68
 if(t>1&&t!==5)base=0xc5c8bc
 if(zoned(t)&&!l)base=[0,0,0x6bca80,0x63baf0,0xf8c654][t]
 if(mode===1&&t===1)base=flow[i]>48?0xe65340:flow[i]>24?0xfbb035:0x36ca9f
 if(mode===2)base=new T.Color(0x77c489).lerp(new T.Color(0xff4922),smog[i]/100)
 if(mode===3)base=new T.Color(0xdb4837).lerp(new T.Color(0x48dba2),coverage[i]/4)
 if(mode===4&&zoned(t))base=[0,0,0x57d976,0x2c9af4,0xffaa3e][t]
 if(tool&&t===0)base=0xa4d5ad
 box(x,-.32,z,tool&&t===0?.97:1,.32,tool&&t===0?.97:1,base)
 if(selection.includes(i)||sel===i)for(let j of [-.46,.46]){
 box(x+j,.02,z,.05,.06,.97,0xffdb45,glow);box(x,.02,z+j,.97,.06,.05,0xffdb45,glow)}
 if(t===1){
 let ew=s.tiles[i-1]===1||s.tiles[i+1]===1,ns=s.tiles[i-30]===1||s.tiles[i+30]===1
 for(let j of [-.33,0,.33]){
 if(ew&&!ns)box(x+j,.004,z,.18,.007,.019,0xfff3cd)
 if(ns&&!ew)box(x,.004,z+j,.019,.007,.18,0xfff3cd)}
 for(let j of [-.44,.44]){
 if(!ns)box(x,.001,z+j,1,.034,.12,0xcfd1c9)
 if(!ew)box(x+j,.001,z,.12,.034,1,0xcfd1c9)
 if(ew&&ns)for(let f=-.3;f<=.31;f+=.1){box(x+f,.006,z+j,.055,.006,.12,0xeeeeef);box(x+j,.006,z+f,.12,.006,.055,0xeeeeef)}}
 if(s.stops.includes(i)){box(x,.02,z+.34,.52,.22,.13,0x2186a0);box(x,.24,z+.34,.56,.04,.21,0xffbf43)}
 if(i%3===0){box(x+.4,0,z+.4,.018,.34,.018,0x607582);box(x+.4,.34,z+.4,.07,.04,.07,night?0xffdb77:0xcbd8d8,glow)}
 continue}
 if(!t||t===5){
 if(t===5){box(x,.01,z,.13,.012,1,0xf6dfbe);box(x,.01,z,1,.012,.13,0xf6dfbe)}
 if(!coast&&(q>.27||t===5))for(let j=0;j<(t===5?5:3);j++)tree(x+rand(i+j*44)*.75-.37,z+rand(i+j*91)*.75-.37,.28+rand(i+j*23)*.47,rand(i+j*7))
 continue}
 if(zoned(t)&&!l)continue
 if(t===2&&l===1){
 box(x,0,z,.94,.012,.94,0x88ae63)
 box(x,.01,z,.62,.29,.54,0xffebce)
 add(roof,x,.30,z,.72,.23,.64,[0xb4553b,0x5f7081,0xcd704d,0x825143][k%4])
 for(let side of [-1,1])for(let j of [-.18,.18])box(x+j,.12,z+side*.275,.12,.115,.018,night?0xffda89:0x527a94,night?glow:mat)
 box(x,.01,z+.28,.102,.19,.016,0x6c4837);box(x,.015,z+.38,.14,.01,.22,0xded9cc)
 tree(x-.34,z-.28,.53,q);tree(x+.33,z+.29,.38,1-q)
 }else if(t===2||t===3){
 box(x,0,z,.87,.09,.87,0xa4b0ae)
 if(t===3&&k%4===1){
 box(x,0,z,.68,.65,.64,0xc19776)
 for(let j of [.1,.33,.54])box(x,j,z,.69,.11,.66,night?0xffcc6a:0x45586a,night?glow:glass)
 box(x,.65,z,.74,.055,.71,0xe9e0ce)
 tower(x,z,.6+l*.57,.43,k,false)
 }else tower(x,z,t===3?(.85+q*2.25)*(.72+l*.32):.32+l*.33,.49+.22*q,k,t===2)
 tree(x+.38,z+.38,.28,q)
 }else if(t===4||t===6){
 box(x,0,z,.77,.36,.68,0xac8264)
 for(let j of [-.23,0,.23])box(x+j,.36,z,.216,.07,.72,0xe5e1ce)
 for(let j of [-.19,.19]){add(round,x+j,0,z-.24,.114,t===6?1.15:.73,.114,0xb35a40);for(let h of [.47,.6])add(round,x+j,h,z-.24,.117,.066,.117,0xf1e6d4)}
 }else if(t===7){add(round,x,0,z,.17,.76,.17,0xdddcd0);add(round,x,.67,z,.58,.36,.58,0x458fb5);add(pine,x,1.03,z,.65,.16,.65,0xf7f8ed)}
 else if(t===12){for(let j=-1;j<=1;j++)box(x+.22*j,0,z,.20,.2,.65,[0xd66539,0x32799e,0xf2bc44][j+1]);box(x,0,z,.065,.88,.065,0xfcb845);box(x,.87,z,.07,.07,1.45,0xfcb845)}
 else{box(x,0,z,.78,.49,.59,0xf6ecd4);box(x,.25,z,.79,.12,.61,0x44809a)
 box(x,.49,z,.83,.06,.65,[0xf8ffff,0xe69e48,0xc34731,0x305ca1][t-8])
 if(t===8){box(x,.55,z,.36,.025,.1,0xd13932);box(x,.55,z,.1,.025,.36,0xd13932)}}
 }
 }
 if(!building&&s.life?.land)quays({city:s.life,people:citizens,box,add,tree,tower,round,ball,roof,glow,night,rand,setLot:i=>lot=i})
 for(let {g,m,list} of Object.values(groups)){
 let mesh=new T.InstancedMesh(g,m,list.length);mesh.userData.lots=[]
 list.forEach(([transform,col,id],j)=>{mesh.setMatrixAt(j,transform);mesh.setColorAt(j,col);mesh.userData.lots.push(id)})
 mesh.castShadow=m!==glow;mesh.receiveShadow=true;city.add(mesh)}
 renderer.shadowMap.needsUpdate=true
}
import * as Life from './life.js'
import {quays} from './quays.js'
let citizens=[],rosterCache,selected='',following=false,district=0,elapsed=0,liveMode=false,autoLight=true
const peopleMesh=new T.InstancedMesh(cube,mat,4096)
peopleMesh.frustumCulled=false;peopleMesh.count=0;scene.add(peopleMesh)
const hour=()=>elapsed*24/60000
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
 s.life.count=list.length;s.life.load=Math.ceil(list.reduce((n,a)=>n+(a.robot?2:1),0)/6);economy()
 if(before<s.life.land)logCity('Nouvelles terres · '+s.life.land+' îles pour '+list.length+' résidents')
 if(!list.some(a=>a.key===selected))selected=list[0].key
 dirty=true;stamp=''
 $('living').textContent='Archipel · '+list.length
 if(liveMode){district=citizens.find(a=>a.key===selected)?.zone??0;paintLife()}
}
window.addEventListener('italia',syncPeople)
async function initLife(){
 Life.settle(s,[])
 elapsed=s.life.time??16200
 if(!building&&[0,1,3].includes(s.life.rate)){speed=s.life.rate;economy()}
 syncPeople()
 try{rosterCache=await (await fetch('/api/staff/runtime')).json();syncPeople()}catch{}
 if(ready&&citizens.length){
  const away=Life.catchup(s,Date.now());elapsed=away.elapsed
  for(let j=0;j<away.days;j++){advanceTown()}
  if(away.days){logCity('Pendant votre absence · '+away.days+' jours simulés');save()}
 }
 if(location.hash==='#archipel')openLife(0)
}
function advanceTown(){
 Life.finishDay(s,citizens,stats)
 const maker=Life.manufacture(s,citizens,stats)
 if(maker){logCity(maker.name+' a assemblé Rivet '+s.life.machines.length+' · robot simulé · −220 ₳');syncPeople()}
 simulate()
}
function portrait(a){return Life.position(a,hour(),s.day,s.life)}
function animatePeople(){
 let n=0
 const ids=[]
 for(const a of citizens){
  if(n+10>=4096)break
  const p=portrait(a),chosen=liveMode&&selected===a.key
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
  if(p.inside&&!chosen)continue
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
 target.set(x,.35,z);pitch=.83;angle=.42;radius=innerWidth<700?22:17
}
function openLife(i=0){
 if(!citizens.length)return message('Registre des habitants indisponible. Les bureaux ne sont pas modifiés.')
 liveMode=true;district=i;following=false
 document.body.classList.add('living')
 $('note').replaceChildren()
 if(!citizens.some(a=>a.key===selected&&a.zone===i))selected=citizens.find(a=>a.zone===i)?.key||''
 faceDistrict();paintLife()
}
function closeLife(){
 liveMode=false;following=false;night=false;document.body.classList.remove('living');reset();stamp='';economy()
}
function paintLife(){
 const a=citizens.find(a=>a.key===selected),c=s.life
 const local=citizens.filter(a=>a.zone===district),robots=citizens.filter(a=>a.robot).length
 const board=$('neighborhood')
 const opened=['works','festival'].filter(k=>$(k)?.open)
 board.innerHTML=`<div class="row"><b>ARCHIPEL　/　J${s.day}</b><button id="exitLife">Centre ×</button></div>
 <select id="island" aria-label="Quartier">${Array.from({length:c.land},(_,k)=>'<option value="'+k+'">'+Life.islandName(k)+' · '+citizens.filter(a=>a.zone===k).length+' / 24</option>').join('')}</select>
 <div class="muted">${citizens.length-robots} agents · ${robots} robots${c.machines?.length?' dont '+c.machines.length+' simulés':''} · ${c.land} îles · ${s.cash} ₳</div>
 <div class="row"><strong id="civilTime"></strong><button id="runTime">${speed?'×'+speed:'▶'}</button><button id="lightMode">${autoLight?'Soleil auto':night?'Nuit':'Jour'}</button></div>
 <div class="row"><button id="region">Région</button><button id="district">Île</button><button id="street">Rue</button></div>
 ${a?`<select id="resident" aria-label="Habitant">${local.map(x=>'<option value="'+x.slot+'">'+safe(x.name)+'</option>').join('')}</select>
 <div id="activity"></div><div class="muted" id="mood"></div>
 <div class="row"><button id="follow">${following?'Détacher':'Suivre'}</button>${Number.isInteger(a.i)&&!a.robot?'<button id="work">Poste ↗</button>':''}</div>`:'<p>Réserve pour les prochaines arrivées.</p>'}
 <details id="festival"><summary>${Life.event(s.day)} · J${Math.ceil(s.day/4)*4}</summary>
 <p>Réunir au moins la moitié des habitants et aménager sur une île habitée un espace de type <b>${['Prairie','Club nautique','Kiosque musical','Fabrique','Jardin partagé'][Math.floor((s.day-1)/4)%5]}</b>. Gain de 180 ₳.</p>
 <p>${c.report?'J'+c.report[0]+' · '+c.report[1]+' · '+(c.report[2]?'réussi':'manqué')+' · '+c.report[3]+' participants':'Premier rendez-vous à venir'}</p></details>
 <details id="works"><summary>Aménager · ${Life.projects[Life.venue(c,district)][0]}</summary>
 <p>Un équipement par île. La fabrique permet aux agents de créer un compagnon simulé tous les 3 jours pour 220 ₳ si les ressources le permettent. Un seul par créateur.</p>
 ${Object.entries(Life.projects).map(([key,[name,price,rent]])=>'<button data-plan="'+key+'" '+(s.cash<price||key===Life.venue(c,district)?'disabled':'')+'>'+name+' · '+price+' ₳ · '+rent+'/j</button>').join('')}</details>`
 for(const k of opened)$(k).open=true
 $('island').value=district;$('island').onchange=e=>openLife(+e.target.value)
 $('exitLife').onclick=closeLife
 $('runTime').onclick=()=>{$('speed').click();dirty=true;save();paintLife()}
 $('lightMode').onclick=()=>{if(autoLight){autoLight=false;night=false}else if(!night)night=true;else autoLight=true;paintLife()}
 $('region').onclick=()=>{following=false;target.set(-8-Math.min(c.land-1,3)*7-(innerWidth>=700?6:0),0,6+7*Math.floor((c.land-1)/4));radius=Math.min(142,Math.max(30,Math.min(4,c.land)*16,Math.ceil(c.land/4)*19)*(innerWidth<700?1.9:1));angle=.06;pitch=1.36;paintLife()}
 $('district').onclick=()=>{following=false;faceDistrict();paintLife()}
 $('street').onclick=()=>{following=false;faceDistrict();radius=7;pitch=.31;paintLife()}
 if(a){
  $('resident').value=a.slot
  $('resident').onchange=e=>{selected=local.find(x=>x.slot===+e.target.value).key;following=true;radius=5;pitch=.5;paintLife()}
  $('follow').onclick=()=>{following=!following;if(following){radius=5;pitch=.5}paintLife()}
  if($('work'))$('work').onclick=()=>window.dispatchEvent(new CustomEvent('open-desk',{detail:a.i}))
 }
 for(const btn of board.querySelectorAll('[data-plan]'))btn.onclick=()=>{
  if(Life.build(s,district,btn.dataset.plan)){
   logCity(Life.islandName(district)+' · '+Life.projects[btn.dataset.plan][0]);dirty=true;stamp='';economy();paintLife();save()
  }
 }
 refreshLife()
}
function refreshLife(){
 if(!liveMode)return
 const a=citizens.find(a=>a.key===selected)
 $('civilTime').textContent=String(Math.floor(hour())).padStart(2,'0')+' h '+String(Math.floor(hour()*60)%60).padStart(2,'0')
 if(!a)return
 const m=s.life.records[a.key],friend=citizens.find(b=>b.key===m[3])
 $('activity').textContent=portrait(a).activity+' · '+a.office
 $('mood').textContent='Moral '+m[0]+' · Énergie '+m[1]+(friend?' · Dernière rencontre avec '+friend.name:'')+' · '+m[2]+' rencontres'+(m[5]>1?' · '+m[5]+' jours de suite':'')+(a.creator!=null?' · Création de '+(citizens.find(p=>p.i===a.creator)?.name??a.creator):'')
}

$('living').onclick=()=>openLife(0)
const traffic=new T.InstancedMesh(cube,mat,4096);traffic.frustumCulled=false;scene.add(traffic)
function move(t){
 let n=0
 for(let [j,r] of paths.concat(routes).entries()){
 if(r.length<2||n>=990)continue
 let bus=j>=paths.length,u=(t/(bus?870:530)+j*2.43)%(2*r.length-2),back=u>=r.length-1
 if(back)u=2*r.length-2-u
 let k=Math.min(r.length-2,Math.floor(u)),a=r[k],b=r[k+1],d=b%30-a%30,e=(b/30|0)-(a/30|0),side=back?-.17:.17
 tmp.position.set(a%30+d*(u-k)+e*side,.06,(a/30|0)+e*(u-k)-d*side)
 tmp.rotation.set(0,Math.atan2(d,e),0);tmp.scale.set(.103,bus?.13:.076,bus?.39:.19);tmp.updateMatrix()
 traffic.setMatrixAt(n,tmp.matrix);traffic.setColorAt(n++,new T.Color(bus?0xfbc14b:[0xfeffff,0xb24938,0x387295,0xdbe5e5][j%4]))
 }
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
function reset(){angle=.72;pitch=.63;radius=innerWidth<600?18:15;target.set(13,1,13)}
resize();reset();addEventListener('resize',resize)
let prev=0,clock=0,lastView=''
function draw(now){
 requestAnimationFrame(draw);if(now-prev<30)return
 clock+=Math.min(100,now-prev)*speed;prev=now
 if(liveMode&&autoLight)night=hour()<5.7||hour()>19.6
 if(liveMode&&following){
  const a=citizens.find(a=>a.key===selected)
  if(a){const p=portrait(a);target.set(p.x,.19,p.z)}
 }
 scene.fog.density=radius>35?.004:.018
 let version=building?building+room:[building,room,liveMode,district,s.day,s.cash,s.tax,night,tool,mode,sel,selection.join(),s.stops.join()].join('|')
 let frameKey=[version,liveMode,selected,angle,pitch,radius,target.x,target.z,innerWidth,innerHeight].join('/')
 if(!speed&&stamp&&lastView===frameKey)return;lastView=frameKey
 if(version!==stamp){
 stamp=version;scene.background.set(building?0x152130:night?0x11203e:0xbce4f7);scene.fog.color.copy(scene.background)
 light.target.position.set(liveMode?target.x:14,0,liveMode?target.z:14)
 light.position.copy(light.target.position).add(new V(-21,29,10))
 light.intensity=night?.35:2.3;sky.intensity=night?.48:1.8;sea.material.color.set(night?0x123359:0x2a9fb4)
 rebuild()}
 if(liveMode&&innerWidth<700)cam.setViewOffset(innerWidth,innerHeight,0,Math.floor(innerHeight*.17),innerWidth,innerHeight)
 else if(cam.view?.enabled)cam.clearViewOffset()
 cam.position.copy(target).add(new V(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(radius))
 cam.lookAt(target);if(!building){move(clock);animatePeople()};renderer.render(scene,cam)
}
const points=new Map(),ray=new T.Raycaster()
let moved=0,rotating=false
function zoom(k){radius=T.MathUtils.clamp(radius*k,2,145)}
function tilt(v){pitch=T.MathUtils.clamp(pitch+v,.23,1.52)}
function pan(dx,dy){
 let scale=radius*.79/innerHeight
 target.x=T.MathUtils.clamp(target.x-scale*(dx*Math.cos(angle)+dy*Math.sin(angle)/Math.sin(pitch)),-57,29)
 target.z=T.MathUtils.clamp(target.z-scale*(-dx*Math.sin(angle)+dy*Math.cos(angle)/Math.sin(pitch)),0,Math.max(29,14*Math.ceil((s.life?.land||0)/4)))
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
 if(hit){let idx=hit.object.userData.lots[hit.instanceId];if(!building&&idx<=-2)return openLife(-idx-2);if(liveMode)return;if(idx>=1000)enter(building,idx-1000);else if(!building&&idx>=0)inspect(idx)}
}
C.onwheel=e=>zoom(Math.exp(e.deltaY*.001))
$('orbit').onclick=()=>{rotating=!rotating;$('orbit').classList.toggle('active',rotating);message(rotating?'Glisse horizontalement pour tourner, verticalement pour incliner.':'Déplacement de la carte activé.')}
$('plus').onclick=()=>zoom(.78);$('minus').onclick=()=>zoom(1.28);$('home').onclick=()=>liveMode?closeLife():reset()
$('plan').onclick=()=>{pitch=pitch>1.4?.6:1.51}
$('sun').onclick=()=>{night=!night;$('sun').textContent=night?'☾':'☀'}
$('layer').onclick=()=>{mode=(mode+1)%5;message(['Vue urbaine','Trafic · vert fluide, orange chargé, rouge saturé','Pollution industrielle · rouge intense = exposition élevée','Services accessibles en 12 tronçons · rouge aucun, vert quatre','Zonage · vert habitat, bleu commerce, or industrie'][mode])}
import {mountUrban,urbanDay} from './urban.js'
async function start(){
 try{let row=await (await fetch(endpoint)).json();if(row){s=JSON.parse(row.body);rev=row.rev}else if(fresh)message('Commence par une route. Place une centrale et un château d’eau à proximité, puis zone des logements et des emplois.');ready=true}catch{err='Lecture seule';message('Sauvegarde inaccessible. Recharge la page.')}
 s.auto??=!fresh;s.climate??="Ciel clair";s.season??="Printemps";toolbar();economy();
 mountUrban({read:()=>({s,stats,pressure,flow,coverage,utility,mode,speed,sel,hidden:!!building||liveMode}),
 change:()=>{dirty=true;stamp='';economy();save()},layer:i=>{mode=i;stamp=''},pick:i=>$('tools').children[i]?.click(),rate:i=>{speed=i;economy()},focus:i=>{target.set(i%30,.3,i/30|0);radius=9;inspect(i)},host:$('gate')})
 if(location.hash==='#quartiers'&&$('quarters').getAttribute('aria-expanded')==='false')$('quarters').click();const loadedLife=initLife();requestAnimationFrame(draw);if(location.hash==="#italie")enter("Centre Data")
 await loadedLife
 let last=performance.now(),checkpoint=last
 setInterval(()=>{
  const now=performance.now(),delta=Math.min(1500,now-last);last=now
  if(!ready||!citizens.length&&s.life.count)return
  const rate=building?previous[5]:speed
  if(rate){
   elapsed+=delta*rate
   if(elapsed>=60000){
    elapsed-=60000
    advanceTown()
    if(liveMode)paintLife()
   }
   s.life.time=elapsed;dirty=true
   if(now-checkpoint>10000){dirty=true;checkpoint=now;save()}
  }
  refreshLife()
 },180)
 addEventListener('pagehide',()=>{dirty=true;save()})
}
start()
