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
   list.push({key,name:String(a.name||'Unité '+id),robot:machine,office:a.office||a.bureau||'Atelier',i:a.profile??a.i,shift:a.shift||'day',charId:typeof charId==='string'||typeof charId==='number'?charId:null,creator:a.createdBy??a.by,connectors:Array.isArray(a.connectors)?a.connectors:[],permissions:Array.isArray(a.permissions)?a.permissions:[]})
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
 state.cash-=p[1];c.venues[zone]=key
 // Effet immédiat visible : les habitants de l'île retrouvent le moral et de l'énergie.
 for(const k of Object.keys(c.records||{})){
  const slot=c.lots?.[k]
  if(slot!=null&&Math.floor(slot/capacity)===zone){const r=c.records[k];r[0]=Math.min(100,r[0]+8);r[1]=Math.min(100,r[1]+5)}
 }
 return true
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
// Recette quotidienne prévue : habitants (1 ₳ robot, 2 ₳ agent) + équipements + niveaux.
export function dailyIncome(s,list){
 const c=s.life||{}
 const venueIncome=Object.entries(c.venues||{}).reduce((n,[z,k])=>n+Math.round((projects[k]?.[2]||0)*(1+((c.levels?.[z]||0)*.5))),0)
 const upgrades=Object.values(c.levels||{}).reduce((n,v)=>n+(v||0)*2,0)
 return (list||[]).reduce((n,a)=>n+(a.robot?1:2),0)+venueIncome+upgrades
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
 // Les équipements aménagés rapportent chaque jour leur loyer (× 1,5 par niveau).
 const income=dailyIncome(s,list)
 c.net=income;s.cash+=c.net
 if(s.day%4===0){
  const goal=partyGoal(s.day)
  const success=c.partyDay!==s.day&&matches>=list.length/2&&list.some(a=>venue(c,a.zone)===goal)
  c.report=[s.day,event(s.day),success,matches]
  if(success){c.wins++;s.cash+=180}
 }
}
export const HOUR=30000,DAY=24*HOUR,CLOCK=2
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

export function catchup(state,now){
 const ms=Math.max(0,now-state.life.midnight)
 return {days:Math.min(30,Math.floor(ms/DAY)),elapsed:ms%DAY}
}
export function daylight(h){
 const t=Math.max(0,Math.min(1,h-5.5,21.5-h))
 return t*t*(3-2*t)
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

// ── Croissance de la ville : chaque niveau vient d'un chiffre réel (livraisons, thèmes, habitants) ──
export const GROWTH_LAND_STEP=250,GROWTH_BUILDING_STEP=50,GROWTH_FLOOR_STEP=120,GROWTH_BASE_BUILDINGS=3
const THEME_LABELS={territoire:'Territoire',population:'Population',sante:'Santé',entreprises:'Entreprises',integration:'Intégration',environnement:'Environnement',mobilite:'Mobilité',catalogues:'Catalogues',economie:'Économie',numerique:'Numérique',donnees:'Données',ville:'Ville'}
export const themeLabel=key=>THEME_LABELS[key]||String(key||'Autre').replace(/^./,c=>c.toUpperCase())
export const phase=h=>h<6?'Nuit':h<12?'Aube':h<18?'Jour':'Soir'
export const phaseHint=h=>h<6?`Nuit · aube à 6 h`:h<21?`Jour · nuit à 21 h`:`Nuit · aube à 6 h`
export function growthPlan(facts){
 const deliveries=Math.max(0,Math.floor(Number(facts?.deliveries)||0))
 const themes=(Array.isArray(facts?.themes)?facts.themes:[]).filter(t=>t&&t.key&&t.count>0)
 return {
  deliveries,
  dataLand:Math.max(1,1+Math.floor(deliveries/GROWTH_LAND_STEP),1+Math.floor(themes.length/3)),
  buildings:GROWTH_BASE_BUILDINGS+Math.floor(deliveries/GROWTH_BUILDING_STEP),
  floors:1+Math.floor(deliveries/GROWTH_FLOOR_STEP),
  themes:themes.map(t=>({key:t.key,label:themeLabel(t.key),count:t.count,firstAt:t.firstAt||null,lastAt:t.lastAt||null}))
 }
}
// Répartition par île, utilisée par le rendu 3D et par les fiches de la ville.
export function islandPlan(c,i){
 const g=c?.growth||{},land=Math.max(1,c?.land||1),total=Math.max(0,g.buildings||0)
 const buildings=Math.floor(total/land)+(i<total%land?1:0)
 const floors=Math.max(1,g.floors||1)
 const towerFloors=i===0?Math.max(1,Math.ceil(floors*.6)):1
 const themes=(g.themes||[]).map((t,k)=>({...t,island:k%land})).filter(t=>t.island===i)
 return {buildings,towerFloors,themes}
}
// Met à jour la ville physique depuis les faits réels et note chaque palier avec sa date.
export function grow(s,facts,list=[]){
 const c=s.life||(s.life={land:0,lots:{},venues:{},records:{},wins:0})
 const plan=growthPlan(facts),prev=c.growth||null
 const popLand=1<<Math.max(0,Math.ceil(Math.log2(Math.max(1,Math.ceil(list.length/capacity)))))
 const land=Math.max(1,c.land||1,popLand,plan.dataLand)
 const when=(t,fallback)=>Number.isFinite(Number(t))&&Number(t)>0?Number(t):fallback
 const now=Date.now(),stamp=when(facts?.lastDeliveredAt,now)
 const log=Array.isArray(c.log)?c.log:[]
 const note=(kind,text,at)=>log.unshift({at:when(at,stamp),kind,text})
 if(!prev){
  note('city',`La ville compte ${land} île${land>1?'s':''}, ${plan.buildings} bâtiments, ${plan.floors} étage${plan.floors>1?'s':''} de données et ${list.length} habitants.`,stamp)
  for(const t of plan.themes)note('theme',`Quartier ${t.label} ouvert · ${t.count} mesure${t.count>1?'s':''} livrée${t.count>1?'s':''}`,t.firstAt)
 }else{
  if(plan.buildings>prev.buildings){const n=plan.buildings-prev.buildings;note('building',`${n} nouveau${n>1?'x':''} bâtiment${n>1?'s':''} · ${plan.buildings} dans la ville`)}
  if(plan.floors>prev.floors){const n=plan.floors-prev.floors;note('floor',`Centre de données : étage ${plan.floors}${n>1?' (+'+n+')':''}`)}
  const oldLand=Math.max(1,prev.land||1)
  if(land>oldLand){
   const n=Math.min(land-oldLand,4)
   for(let i=oldLand;i<oldLand+n;i++)note('island',`Nouvelle île · ${islandName(i)} · ${land} îles`)
   if(land-oldLand>n)note('island',`+${land-oldLand-n} autres îles ouvertes · ${land} îles`)
  }
  const seenTheme=new Set(prev.themeKeys||[]),seenWho=new Set(prev.roster||[])
  for(const t of plan.themes)if(!seenTheme.has(t.key))note('theme',`Nouveau quartier · ${t.label} · ${t.count} mesure${t.count>1?'s':''} livrée${t.count>1?'s':''}`,t.firstAt)
  for(const a of list)if(!seenWho.has(a.key))note('resident',`Nouvel arrivant · ${a.name} · ${a.robot?'robot':a.office||'agent'}`,now)
 }
 log.sort((a,b)=>(b.at||0)-(a.at||0))
 c.log=log.slice(0,60)
 const changed=!prev||plan.buildings!==prev.buildings||plan.floors!==prev.floors||land!==(prev.land||1)||plan.themes.length!==(prev.themes||[]).length||list.length!==(prev.roster||[]).length
 c.land=land
 c.growth={...plan,land,themeKeys:plan.themes.map(t=>t.key),roster:list.map(a=>a.key)}
 return changed
}

// ── Actions du joueur : construire, améliorer, fêter, offrir une pause ──
export const MISSION_COST=30,PARTY_COST=60,GIFT_COST=10
export function partyGoal(day){return ['prairie','sport','festival','atelier','jardin'][Math.floor(((Math.max(1,day)-1)%20)/4)%5]}
const UPGRADE_BASE={prairie:120,jardin:180,festival:240,atelier:280,sport:220}
export function upgradeCost(s,zone){
 const c=s.life
 if(!c||!Number.isInteger(zone)||zone<0||zone>=c.land)return null
 const level=c.levels?.[zone]||0
 if(level>=3)return null
 const v=venue(c,zone),base=UPGRADE_BASE[v]??120
 return {level,next:level+1,cost:Math.round(base*(level+1))}
}
export function upgrade(s,zone){
 const c=s.life,o=upgradeCost(s,zone)
 if(!o||s.cash<o.cost)return false
 c.levels??={}
 c.levels[zone]=o.next
 s.cash-=o.cost
 for(const k of Object.keys(c.records)){
  const slot=c.lots?.[k]
  if(slot!=null&&Math.floor(slot/capacity)===zone){const r=c.records[k];r[0]=Math.min(100,r[0]+6);r[1]=Math.min(100,r[1]+4)}
 }
 return true
}
export function party(s,list,stats){
 const c=s.life
 if(!list.length)return {ok:false,reason:'Aucun habitant dans la ville.'}
 if(c.partyDay===s.day)return {ok:false,reason:'La fête du jour est déjà faite.'}
 const goal=partyGoal(s.day)
 const zone=[...new Set(list.map(a=>a.zone))].find(z=>venue(c,z)===goal)
 if(zone==null)return {ok:false,reason:`Il faut un espace « ${projects[goal][0]} » sur une île habitée.`}
 if(s.cash<PARTY_COST)return {ok:false,reason:`Pas assez de budget (${PARTY_COST} ₳).`}
 s.cash-=PARTY_COST
 c.partyDay=s.day;c.wins=(c.wins||0)+1;s.parties=(s.parties||0)+1
 const participants=list.filter(a=>a.zone===zone).length
 for(const a of list){const r=c.records[a.key];if(r){r[0]=Math.min(100,r[0]+(a.zone===zone?10:4));r[1]=Math.min(100,r[1]+6)}}
 c.report=[s.day,event(s.day),true,participants]
 s.cash+=180
 return {ok:true,zone,participants,reward:180,cost:PARTY_COST}
}
export function gift(s,key){
 const c=s.life,r=c?.records?.[key]
 if(!r||s.cash<GIFT_COST)return false
 s.cash-=GIFT_COST
 r[1]=Math.min(100,r[1]+18);r[0]=Math.min(100,r[0]+6)
 return true
}
// Envie du moment, déduite de l'état réel de l'habitant.
export function wish(a,s){
 const c=s.life,r=c.records?.[a.key]||[70,80,0,'',0],v=venue(c,a.zone),goal=partyGoal(s.day)
 if(r[1]<45)return {kind:'rest',label:'a besoin de repos',hint:`Offre-lui une pause (${GIFT_COST} ₳) ou construis un jardin.`}
 if(r[0]<58||v==='prairie')return {kind:'venue',label:'trouve son île triste',hint:'Aménage ou améliore un équipement sur son île.'}
 if(v===goal&&c.partyDay!==s.day)return {kind:'party',label:`attend la fête du jour (${event(s.day)})`,hint:'Organise la fête depuis l’onglet Ville.'}
 if(a.connectors?.length&&a.permissions?.includes('mission'))return {kind:'mission',label:'veut partir en mission réelle',hint:`Envoie-le en mission (${MISSION_COST} ₳).`}
 return {kind:'happy',label:'est content de sa ville',hint:''}
}
// Objectifs qui débloquent la suite : mélange d'actions du joueur et de données réelles.
const OBJECTIVES=[
 {key:'buildings',label:'Faire grandir la ville : 10 bâtiments',reward:200,value:(s,f)=>(s.life?.growth?.buildings||0),target:()=>10},
 {key:'venue',label:'Aménager une île : construire un équipement',reward:120,value:s=>Object.keys(s.life?.venues||{}).length,target:()=>1},
 {key:'party',label:'Organiser la fête du jour',reward:150,value:s=>(s.parties||0),target:()=>1},
 {key:'mission',label:'Envoyer un agent en mission réelle',reward:150,value:s=>(s.missions?.count||0),target:()=>1},
 {key:'network',label:'Étendre les réseaux une première fois',reward:100,value:s=>(s.life?.extensions||0),target:()=>1},
 {key:'upgrade',label:'Améliorer un équipement au niveau 2',reward:220,value:s=>Object.values(s.life?.levels||{}).filter(v=>v>=1).length,target:()=>1},
 {key:'themes',label:'Ouvrir 12 quartiers de données',reward:250,value:(s,f)=>(s.life?.growth?.themes||[]).length,target:()=>12},
 {key:'deliveries',label:'Atteindre 3 000 livraisons ATLAS',reward:300,value:(s,f)=>Number(f?.deliveries||0),target:()=>3000},
 {key:'deliveries2',label:'Atteindre 5 000 livraisons ATLAS',reward:500,value:(s,f)=>Number(f?.deliveries||0),target:()=>5000},
 {key:'floor',label:'Centre de données : 30 étages',reward:400,value:s=>(s.life?.growth?.floors||0),target:()=>30},
 {key:'party3',label:'Faire réussir 3 fêtes',reward:350,value:s=>(s.parties||0),target:()=>3},
 {key:'mission3',label:'Envoyer 3 missions réelles',reward:300,value:s=>(s.missions?.count||0),target:()=>3},
]
export function objectives(s,facts){
 const done=new Set(s.goals?.done||[])
 return OBJECTIVES.map(o=>({key:o.key,label:o.label,reward:o.reward,target:o.target(),value:Math.min(o.target(),Math.max(0,Math.floor(o.value(s,facts)||0))),done:done.has(o.key)}))
}
// Encaisse les objectifs atteints ; renvoie ceux qui viennent de se terminer.
export function claimObjectives(s,facts){
 s.goals??={done:[]}
 const done=new Set(s.goals.done),won=[]
 for(const o of OBJECTIVES){
  if(done.has(o.key))continue
  if((o.value(s,facts)||0)>=o.target()){
   done.add(o.key);s.goals.done.push(o.key);s.cash+=o.reward;won.push({key:o.key,label:o.label,reward:o.reward})
  }
 }
 return won
}
