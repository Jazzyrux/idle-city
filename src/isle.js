const root=document.querySelector('#isle'),canvas=root.querySelector('canvas'),c=canvas.getContext('2d'),panel=root.querySelector('article'),nav=root.querySelector('nav')
const names=['ULTRON','JARVIS','FORGE'],colors=['#52efdc','#ffbe65','#b8a0ff']
let selected=0,data={},hits=[],zoom=1,dx=0,dy=0
const back=document.createElement('button')
back.id='backCity';back.textContent='↙ Métropole';back.hidden=true;document.body.append(back)
back.onclick=()=>{root.hidden=false;back.hidden=true}
root.querySelector('button').onclick=()=>{root.hidden=true;back.hidden=false}
function show(i){
 selected=i
 const d=data
 nav.replaceChildren()
 names.forEach((name,j)=>{let b=document.createElement('button');b.textContent=name;b.onclick=()=>show(j);if(j===i)b.style.cssText='background:'+colors[j]+';color:#092136';nav.append(b)})
 panel.innerHTML='<b style="color:'+colors[i]+'">'+['Collecte','Contrôle qualité','Observatoire'][i]+'</b>　/　'+names[i]+'<br>'
 panel.append(['Flux sismique mondial • dernière heure','Contrôle des coordonnées, magnitudes et doublons','Classement par magnitude'][i])
 if(!d.at)return
 panel.append(document.createElement('br'),[d.raw+' événements reçus',d.count+' validés · '+(d.raw-d.count)+' écartés',d.count+' événements · les 10 plus forts'][i])
 const link=(url,t)=>{let a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener';a.textContent=t;panel.append(document.createElement('br'),a)}
 if(i===2)for(const e of d.events)link('https://earthquake.usgs.gov/earthquakes/eventpage/'+encodeURIComponent(e.id),'M '+e.m.toFixed(1)+' · '+e.place)
 else link(d.url,'Vérifier le flux USGS ↗')
}
async function refresh(){
 try{let r=await fetch('/api/radar');if(!r.ok)throw Error();data=await r.json()}catch{data.failed=true}
 document.querySelector('#pulse').textContent=(data.failed?'● Flux indisponible':'● USGS   /   Cycle de 5 min')+(data.at?'   ·   Dernier relevé '+new Date(data.at).toLocaleString('fr-FR'):'')
 show(selected)
}
show(0);refresh();setInterval(refresh,300000)
function poly(fill,...p){c.fillStyle=fill;c.beginPath();for(let i=0;i<p.length;i+=2)c.lineTo(p[i],p[i+1]);c.closePath();c.fill()}
function box(x,y,w,h,top,l,r){
 poly(l,x-w,y,x,y+w/2,x,y+w/2-h,x-w,y-h)
 poly(r,x+w,y,x,y+w/2,x,y+w/2-h,x+w,y-h)
 poly(top,x,y-h-w/2,x+w,y-h,x,y-h+w/2,x-w,y-h)
}
function frame(t){
 requestAnimationFrame(frame);if(root.hidden)return
 let W=innerWidth,H=innerHeight,S=Math.min(W/620,H/800)*zoom
 if(canvas.width!==W*2||canvas.height!==H*2){canvas.width=W*2;canvas.height=H*2}
 c.setTransform(2,0,0,2,0,0);c.clearRect(0,0,W,H)
 c.translate(W/2+dx,H*.44+dy);c.scale(S,S);hits=[]
 for(let i=0;i<200;i++){let x=(i*137+t*.009)%1400-700,y=i*79%800-400;c.fillStyle='#92edff31';c.fillRect(x,y,6+i%14,1)}
 box(0,10,288,20,'#173048','#0b2039','#081c30')
 for(let a=0;a<9;a++)for(let b=0;b<9;b++){
 const x=(a-b)*32,y=(a+b-8)*16-10,k=[[2,5],[4,4],[5,2]].findIndex(([u,v])=>u===a&&v===b)
 if(a%3===0||b%3===0){
 for(let j=-1;j<=1;j++){const f=((t*.025+90*a+43*b)%64)-32;c.fillStyle='#e0fdff66';c.fillRect(x+j*10,y+j*(a%3?5:-5),3,1);if(j===0)box(x+f,y+f*(a%3?.5:-.5),4,4,'#fffbd0','#ffa264','#6cdfea')}
 continue}
 box(x,y,31,4,'#396474','#22455e','#162840')
 if((a+b)%4===0&&k<0){for(let j=-1;j<=1;j++){box(x+j*11,y,2,8,'#999','#733','#532');box(x+j*11,y-8,8,11+j*4,'#69deb1','#218678','#175b5e')}continue}
 const h=k>=0?[100,155,96][k]:14+(a*23+b*11)%44,col=colors[k]||'#85abc1'
 box(x,y-5,23,h,col,'#284868','#142842')
 for(let z=4;z<h-3;z+=8)for(let j=0;j<4;j++)for(let side of [-1,1]){
 let X=x+side*(2+j*5),Y=y-z+3-j*2.5
 c.fillStyle=(j+z+a+b)%5===0?'#112239':k>=0?col:'#edcf95';c.fillRect(X,Y,3,3)}
 box(x,y-h-5,12,6,'#b8dae4','#51758b','#375575')
 if(k>=0)hits.push({x,y:y-h-32,k,h})
 }
 for(const {x,y,k} of hits){
 c.shadowColor=colors[k];c.shadowBlur=k===selected?24:5;c.fillStyle=k===selected?colors[k]:'#091526';c.beginPath();c.roundRect(x-47,y-16,94,32,12);c.fill();c.shadowBlur=0;c.fillStyle=k===selected?'#102237':colors[k];c.font='bold 16px system-ui';c.textAlign='center';c.fillText(names[k],x,y+6)}
}
requestAnimationFrame(frame)
let start
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);start=[e.clientX,e.clientY,dx,dy]}
canvas.onpointermove=e=>{if(start){dx=Math.max(-innerWidth*.4,Math.min(innerWidth*.4,start[2]+e.clientX-start[0]));dy=Math.max(-innerHeight*.3,Math.min(innerHeight*.3,start[3]+e.clientY-start[1]))}}
canvas.onpointerup=e=>{if(!start)return;let s=Math.min(innerWidth/620,innerHeight/800)*zoom,X=(e.clientX-innerWidth/2-dx)/s,Y=(e.clientY-innerHeight*.44-dy)/s
 if(Math.hypot(e.clientX-start[0],e.clientY-start[1])<8){let hit=hits.find(p=>Math.abs(p.x-X)<48&&Y>p.y-20&&Y<p.y+p.h+30);if(hit)show(hit.k);else zoom=zoom===1?1.45:1}
 start=null}
canvas.onpointercancel=()=>start=null
