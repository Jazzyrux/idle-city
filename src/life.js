// The city is a projection. No writes to the workforce or to its queue.
export const capacity=24
export const places=['Maison','Bureau','Jardin','Café','Terrain de sport','Scène','Atelier','Bassin','Bibliothèque']
export const islands=['Les Tamaris','Port-Lumière','Les Alizés','La Canopée','Saphir','Les Arcades','Cap Serein','Les Dunes']
export const islandName=i=>islands[i%islands.length]+(i>=islands.length?' '+(1+Math.floor(i/islands.length)):'')
export function origin(i){return [-8-14*(i%4),6+14*Math.floor(i/4)]}
export function population(staff,runtime){
 const people=staff?.personnages?.length?staff.personnages:staff?.agents?.length?staff.agents:runtime?.people||[]
 const seen=new Set(),list=[]
 for(const [group,robot] of [[people,false],[staff?.robots,true],[staff?.eco?.robots,true]]){
  if(!Array.isArray(group))continue
  for(const a of group){
   if(!a||a.retired||a.deleted)continue
   const machine=robot||a.kind==='robot'||a.type==='robot'
   const id=machine?(a.id??a.i??a.name):(a.characterId??a.i??a.id??a.name)
   if(id==null)continue
   const key=(machine?'r':'a')+(a.characterId??id)
   if(seen.has(key))continue
   seen.add(key)
   const charId=a.characterId??a.id??null
   list.push({key,name:String(a.name||'Unité '+id),robot:machine,office:a.office||a.bureau||'Atelier',i:a.profile??a.i,shift:a.shift||'day',charId:typeof charId==='string'||typeof charId==='number'?charId:null,creator:a.createdBy??a.by})
  }
 }
 return list
}
export function settle(state,list){
 const city=state.life??={land:0,lots:{},venues:{},records:{},wins:0}
 if(!list.length)return city
 const needed=Math.ceil(list.length/capacity)
 city.land=Math.max(city.land,2**Math.ceil(Math.log2(needed)))
 const keys=new Set(list.map(a=>a.key))
 for(const k of Object.keys(city.lots))if(!keys.has(k)){delete city.lots[k]}
 const taken=new Set(Object.values(city.lots))
 let free=0
 for(const a of list){
  while(taken.has(free))free++
  const slot=city.lots[a.key]??=free
  taken.add(slot)
  a.slot=slot;a.zone=Math.floor(slot/capacity);a.unit=slot%capacity
  city.records[a.key]??=[70,80,0,'',0]
 }
 return city
}
export function venue(city,zone){return city.venues[zone]||'prairie'}
export const projects={
 prairie:['Prairie',0,0],jardin:['Jardin partagé',340,3],festival:['Kiosque musical',520,5],atelier:['Fabrique',650,6],sport:['Club nautique',420,4]
}
export function build(state,zone,key){
 const c=state.life,p=Object.hasOwn(projects,key)&&projects[key]
 if(!p||!Number.isInteger(zone)||zone<0||zone>=c.land||venue(c,zone)===key||state.cash<p[1])return false
 state.cash-=p[1];c.venues[zone]=key;return true
}
export function event(day){return ['Marché des quais','Relais des îles','Nuit des lanternes','Journée des inventeurs','Fête des jardins'][Math.floor((day-1)/4)%5]}
export function outing(a,day,c){
 const v=venue(c,a.zone)
 if((day-1)%4===3)return [3,4,5,6,2][Math.floor((day-1)/4)%5]
 const record=c.records[a.key]
 if(record?.[1]<35)return a.robot?6:2
 if(record?.[0]<50)return 3
 if(a.unit%3!==day%3&&v!=='prairie')return v==='jardin'?2:v==='sport'?7:v==='atelier'?6:5
 return [2,4,3,8,7,5,6][(a.slot*3+day)%7]
}
export function finishDay(s,list,stats){
 if(!list.length)return
 const c=s.life,groups=new Map()
 for(const a of list){
  const k=a.zone+'-'+outing(a,s.day,c)
  if(!groups.has(k))groups.set(k,[])
  groups.get(k).push(a)
 }
 let matches=0
 for(const team of groups.values()){
  team.forEach((a,i)=>{
   const m=c.records[a.key],friend=team[(i+1)%team.length],v=venue(c,a.zone)
   const social=friend!==a,fun=outing(a,s.day,c)
   if(social){
    m[2]++;m[5]=m[3]===friend.key?(m[5]||1)+1:1;m[3]=friend.key;matches++
   }
   m[4]=fun
   m[1]=Math.max(5,Math.min(100,m[1]+(stats.supply>=.8?3:-4)+([2,6].includes(fun)?9:0)-(fun===4?6:1)))
   m[0]=Math.max(1,Math.min(100,Math.round(.8*m[0]+.2*(stats.happy*.35+m[1]*.3+(social?20:0)+(v!=='prairie'?15:0)))))
  })
 }
 let cost=Object.values(c.venues).reduce((n,k)=>n+projects[k][2],0)
 const income=list.reduce((n,a)=>n+(a.robot?1:2),0)
 c.net=income-cost;s.cash+=c.net
 if(s.day%4===0){
  const goal=['prairie','sport','festival','atelier','jardin'][Math.floor((s.day-1)/4)%5]
  const success=matches>=list.length/2&&list.some(a=>venue(c,a.zone)===goal)
  c.report=[s.day,event(s.day),success,matches]
  if(success){c.wins++;s.cash+=180}
 }
}
const travelHours=5/60
export function position(a,hour,day,c,onDuty=false){
 const [x,z]=origin(a.zone),u=a.unit
 const shift=(u%6)*.05,off=day%7===0||day%7===6
 const leisure=outing(a,day,c)
 const plan=[[0,0],[6,3],[8,off?2:a.robot?6:1],[12,3],[13.5,off?7:a.robot?6:1],[17,leisure],[20,day%4===0?5:2],[22,0],[24,0]]
 if(onDuty){const post=a.robot?6:1;plan.splice(0,plan.length,[0,post],[24,post])}
 const h=Math.max(0,hour-shift)
 let j=0
 while(j<plan.length-2&&plan[j+1][0]<=h)j++
 // Doors and public plazas lie on either side of a pedestrian spine.
 const lane=(u%4-1.5)*.16,row=(u%6-2.5)*.32
 const dest=[[ -3.4+Math.floor(u/6)*2.2,-3.65+lane],[3.65+lane,-1.9+row],[-2.7+row,1.3+lane],[1.8+row,-.4+lane],[-2.5+row,-1.6+lane],[.3+row,3.45+lane],[3.6+lane,2+row],[-4.5+lane,2.8+row],[.2+row,-1.3+lane]]
 const from=plan[Math.max(0,j-1)][1],to=plan[j][1],A=dest[from],B=dest[to]
 // Parallel footpaths keep residents off the driving lanes except at crossings.
 const sidewalk=(A[1]<0?-1:1)*(.397+lane*.21)
 const route=[A,[A[0],sidewalk],[B[0],sidewalk],B]
 const lengths=route.slice(1).map(([a,b],k)=>Math.hypot(a-route[k][0],b-route[k][1]))
 const total=lengths.reduce((a,b)=>a+b,0)
 let progress=Math.min(1,(h-plan[j][0])/travelHours),d=progress*total
 let px=B[0],pz=B[1],heading=0
 for(let k=0;k<3;k++){
  if(d<lengths[k]){
   const [sx,sz]=route[k],dx=route[k+1][0]-sx,dz=route[k+1][1]-sz
   px=sx+dx*d/lengths[k];pz=sz+dz*d/lengths[k];heading=Math.atan2(dx,dz);break
  }
  d-=lengths[k]
 }
 let walking=progress<1&&total>0
 if(!walking&&[2,4,5,7].includes(to)){
  const phase=(h-plan[j][0]-travelHours)*Math.PI*2+u
  const step=Math.sin(phase)*.18
  if(to===7)pz+=step
  else px+=step
  heading=to===5?0:Math.cos(phase)>0?Math.PI/2:-Math.PI/2
 }
 
 return {x:x+px,z:z+pz,heading,walking,to,inside:!walking&&[0,1,6,8].includes(to),activity:onDuty?'En service':walking?'Vers '+places[to].toLowerCase():['Repos','Au bureau','Promenade','Au café','Sport','Spectacle','Fabrication','Au bord de l’eau','Lecture'][to]}
}

export const HOUR=3600000,DAY=24*HOUR
export function catchup(state,now){
 const ms=Math.max(0,now-state.life.midnight)
 return {days:Math.min(30,Math.floor(ms/DAY)),elapsed:ms%DAY}
}
export function daylight(h){
 // Smooth dawn and dusk between 05:30 and 21:30.
 if(h<=5.5||h>=21.5)return 0
 if(h<7)return (h-5.5)/1.5
 if(h>20)return (21.5-h)/1.5
 return 1
}
export function services(s,list){
 const c=s.life
 // Convert existing utilities to shared capacity once. Keep old lots intact.
 c.capacity??=48+Math.min(...[6,7].map(type=>(s.tiles||[]).filter(v=>v===type).length))*24
 const supply=Math.min(1,(c.capacity+24*(c.extensions||0))/Math.max(1,list.reduce((n,a)=>n+(a.robot?2:1),0)))
 const happy=list.reduce((n,a)=>n+c.records[a.key][0],0)/Math.max(1,list.length)
 return {supply,happy}
}

// Fabrication is simulated and cannot launch a process, grant a permission or create a task.
export function companions(c){
 return (c.machines||[]).map((m,i)=>({key:'m'+i,name:'Rivet '+(i+1),creator:m.author,office:'Fabrique · simulation',robot:true,simulated:true}))
}
export function manufacture(s,list,stats){
 const c=s.life
 if(s.day%3||list.length>=192||stats.supply<.65||s.cash<1420)return
 c.machines??=[]
 const eligible=list.filter(a=>!a.robot&&venue(c,a.zone)==='atelier'&&c.records[a.key][1]>=35&&!c.machines.some(m=>m.key===a.key))
 const maker=eligible.sort((a,b)=>c.records[b.key][2]-c.records[a.key][2])[0]
 if(!maker)return
 c.machines.push({key:maker.key,author:maker.i,day:s.day})
 s.cash-=220
 return maker
}

// Each row shares a bridge-connected road. The two semicircles ensure a
// continuous heading on both return lanes. Units are metres in scene space.
export function shuttle(row,columns,index,total,time){
 const z=origin(4*row)[1],left=origin(4*row+columns-1)[0]-5.18
 const right=origin(4*row)[0]+5.18,span=right-left,r=.145,arc=Math.PI*r
 const length=2*(span+arc)
 const p=(time*.0014+length*index/total+row*3.8)%length
 if(p<span)return [left+p,z-r,0]
 if(p<span+arc){
  const a=(p-span)/r
  return [right+r*Math.sin(a),z-r*Math.cos(a),-a]
 }
 if(p<2*span+arc)return [right-(p-span-arc),z+r,-Math.PI]
 const a=(p-2*span-arc)/r
 return [left-r*Math.sin(a),z+r*Math.cos(a),-Math.PI-a]
}
