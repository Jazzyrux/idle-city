// One simulation clock and one source of truth: the host's bay state.
const order=[0,1,2,3,4,14,15,5,6,7,8,9,10,11,12,13]
const names=['Sol','Route','Logements','Commerces','Ateliers','Parc','Centrale','Eau','Hôpital','École','Pompiers','Police','Port','Retirer','Budget','Bus']
const prices=[0,40,55,65,70,100,950,650,800,700,600,600,900,30,0,120]
const format=n=>Math.round(n).toLocaleString('fr-FR')
const signed=n=>(n>0?'+':'')+format(n)
const escape=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const blocks=[
 ['Cours du marché',[2,2,3,5], 'Deux logements, une boutique et un jardin'],
 ['Allée des métiers',[4,4,3,5], 'Deux ateliers, une boutique et un jardin'],
 ['Les sources',[6,7,2,3], 'Énergie, eau, logement et boutique'],
 ['Campus public',[8,9,10,11], 'Santé, école, incendie et sécurité']
]
export function blockPlan(s,id,near=404){
 const types=blocks[id]?.[1]
 if(!types)return null
 const center=near>=0&&near<900?near:404
 // Find an empty two-sided strip along an existing road. Add missing road segments.
 const connected=s.tiles.includes(1)
 let best=null
 for(let y=1;y<29;y++)for(let x=1;x<29;x++)for(const d of [1,30]){
  if((d===1?x:y)>27)continue
  const i=30*y+x,p=d===1?30:1,road=[i,i+d],lots=[i-p,i+d-p,i+p,i+d+p]
  if(lots.some(j=>s.tiles[j]!==0)||road.some(j=>![0,1].includes(s.tiles[j])))continue
  if(connected&&![i-d,...road,i+2*d].some(j=>s.tiles[j]===1))continue
  const cells=lots.map((j,k)=>[j,types[k]]).concat(road.filter(j=>!s.tiles[j]).map(j=>[j,1]))
  const rank=Math.abs(x-center%30)+Math.abs(y-Math.floor(center/30))+2*(cells.length-4)
  if(!best||best.rank>rank)best={rank,id,i,cells,cost:cells.reduce((v,[,t])=>v+prices[t],0)}
 }
 return best
}
export function buildBlock(s,plan){
 if(!plan)return false
 const actual=blockPlan(s,plan.id,plan.i)
 if(!actual||actual.cost!==plan.cost||JSON.stringify(plan.cells)!==JSON.stringify(actual.cells)||s.cash<actual.cost)return false
 for(const [i,t] of actual.cells){s.tiles[i]=t;s.level[i]=0}
 s.cash-=actual.cost
 s.events??=[]
 s.events.unshift({day:s.day,text:blocks[actual.id][0]+' · −'+actual.cost+' ₳'})
 s.events.length=Math.min(60,s.events.length)
 return true
}
export function urbanDay(s,a,log){
 const u=s.urban??={history:[]}
 if(u.day===s.day)return
 u.day=s.day
 u.history.push([s.day,s.cash,a.congestion])
 u.history=u.history.slice(-21)
 if(u.event&&s.day>=u.event.until){
  const e=u.event
  const ok=e.kind===0?a.congestion<=e.goal:e.kind===1?a.happy>=e.goal:a.employed>=e.goal
  if(ok)s.cash+=e.reward
  log(e.name+(ok?' · prime de '+e.reward+' ₳':' · objectif non atteint'))
  delete u.event
 }
 if(!u.event&&s.day%7===0&&a.pop>0){
  const kind=a.congestion>1?0:a.happy<75?1:2
  const goal=[Math.max(0,a.congestion-2),Math.min(90,a.happy+4),a.employed+12][kind]
  u.event={kind,goal,until:s.day+5,reward:320,name:['Dimanche sans bouchon','Jardins ouverts','Foire des métiers'][kind]}
  log(u.event.name+' · défi de cinq jours')
 }
}
const css=`
:host{position:fixed;z-index:25;right:58px;top:84px;display:block;width:min(372px,calc(100vw - 28px));color:#f0f6ee;font:14px/1.45 system-ui;font-variant-numeric:tabular-nums;letter-spacing:normal;user-select:text}
:host([hidden]){display:none}
*{box-sizing:border-box}
main{max-height:calc(100dvh - 183px);overflow:auto;overscroll-behavior:contain;background:#0c2632f7;border:1px solid #54747a;border-radius:18px;box-shadow:0 15px 48px #05172170;padding:15px;scrollbar-width:thin}
header,.row{display:flex;gap:7px;align-items:center;justify-content:space-between;flex-wrap:wrap}
header{position:sticky;top:-15px;margin:-15px -15px 12px;background:#10333f;padding:14px 15px;z-index:2}
small{color:#a9c8c9;font-size:12px}h2{font-size:20px;letter-spacing:-.6px;margin:0}
button,select{font:inherit;font-size:13px;cursor:pointer;padding:8px 10px;border:1px solid #375966;border-radius:9px;background:#1d414f;color:inherit;max-width:100%}
button:hover,summary:hover,button:focus-visible{color:#b0fae3;border-color:#8ff0cf}
button[aria-pressed=true],button.go{color:#062d31;background:#93efc9;font-weight:700}
button:disabled{opacity:.45;cursor:default}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:9px 0}
.grid div,.event{background:#173945;padding:9px;border-radius:10px}
.event{border-left:3px solid #f5c67c;margin:10px 0}.event b{color:#ffda96}
b{color:#9ef4ce;display:block;font-weight:650}p{margin:8px 0;color:#c2dada;font-size:13px}
details{border-top:1px solid #31515b;margin-top:12px;padding-bottom:2px}
summary{padding:12px 0 6px;cursor:pointer;font-weight:620}
.meter{display:grid;grid-template-columns:94px 1fr 42px;align-items:center;gap:7px;margin:6px 0}
progress{width:100%;accent-color:#8ee1c6;height:10px}
svg{display:block;width:100%;height:48px}
#tools{display:flex;flex-wrap:wrap;gap:6px}
@media(max-width:650px),(max-height:530px){:host{right:10px;top:auto;bottom:max(10px,env(safe-area-inset-bottom));width:min(372px,calc(100vw - 20px))}main{max-height:72dvh}}
`
function trend(history){
 const values=(history||[]).map(h=>h[1])
 if(values.length<2)return ''
 const min=Math.min(...values),span=Math.max(1,Math.max(...values)-min)
 return '<svg aria-hidden="true" viewBox="0 0 300 48" preserveAspectRatio="none"><polyline fill="none" stroke="#93efc9" stroke-width="2" points="'+values.map((v,i)=>i*300/(values.length-1)+','+(44-40*(v-min)/span)).join(' ')+'"/></svg><small>Trésorerie sur '+values.length+' jours · '+signed(values.at(-1)-values[0])+' ₳</small>'
}
export function mountUrban({read,change,layer,pick,rate,focus,host}){
 const launch=document.createElement('button'),panel=document.createElement('div')
 launch.textContent='Quartiers';launch.type='button';launch.setAttribute('aria-expanded','false')
 panel.hidden=true
 launch.id='quarters';host.append(launch);document.body.append(panel)
 const root=panel.attachShadow({mode:'open'})
 root.innerHTML='<style>'+css+'</style><main aria-label="Gestion urbaine"><header><div><small id="day"></small><h2>Conseil de ville</h2></div><button data-close aria-label="Fermer">Fermer ×</button></header><section></section></main>'
 const section=root.querySelector('section'),main=root.querySelector('main')
 let chosen=0,plan=null,notice='',version='',opened=new Set(['plan'])
 const btn=(cmd,i,text,active=false)=>'<button data-'+cmd+'="'+i+'"'+(active?' aria-pressed="true"':'')+'>'+text+'</button>'
 const fold=(key,title,body)=>'<details id="'+key+'" '+(opened.has(key)?'open':'')+'><summary>'+title+'</summary>'+body+'</details>'
 const tool=i=>btn('pick',i,names[i]+' · '+prices[i])
 function hide(){panel.hidden=true;launch.setAttribute('aria-expanded','false')}
 function paint(force=false){
  if(panel.hidden)return
  const {s,stats:a,pressure,flow,coverage,utility,mode,speed,sel,hidden}=read()
  if(hidden)return hide()
  const key=[s.day,s.cash,s.tax,s.auto,speed,mode,sel,a.pop,a.congestion,s.stops.length].join()
  if(!force&&version===key)return
  version=key
  if(section.children.length)opened=new Set([...section.querySelectorAll('details[open]')].map(d=>d.id))
  const y=main.scrollTop
  const event=s.urban?.event
  const roads=s.tiles.flatMap((t,i)=>t===1?[i]:[]).sort((a,b)=>flow[b]-flow[a])
  const homes=s.tiles.flatMap((t,i)=>t===2?[i]:[])
  const poorly=homes.filter(i=>coverage[i]<2)
  const low=homes.filter(i=>utility[i]<.8)
  plan=blockPlan(s,chosen,sel)
  root.querySelector('#day').textContent='JOUR '+s.day+'   /   '+(s.season||'')+' · '+(s.climate||'')
  section.innerHTML='<div class="row">'+[0,1,3].map(i=>btn('rate',i,i?'× '+i:'Pause',speed===i)).join('')+'<small>'+format(a.pop+(s.life?.count||0))+' habitants</small></div>'+
  '<div class="grid">'+[['Trésor',format(s.cash)+' ₳'],['Solde / j',signed(a.balance)],['Bonheur',a.happy+' %']].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div>'+
  (event?'<div class="event"><b>'+escape(event.name)+'</b>'+['Axes saturés ≤ ','Bonheur ≥ ','Emplois pourvus ≥ '][event.kind]+event.goal+' avant J'+event.until+' · +'+event.reward+' ₳</div>':'')+
  (notice?'<p role="status">'+escape(notice)+'</p>':'')+
  fold('plan','Aménager un quartier',
  [2,3,4].map(i=>'<div class="meter">'+names[i]+'<progress aria-label="Demande '+names[i]+'" value="'+pressure[i]+'" max="100"></progress>'+pressure[i]+' %</div>').join('')+
  '<p>Demande par zone · choisir un lotissement autour de la parcelle sélectionnée ou près du centre.</p><select aria-label="Plan de quartier">'+blocks.map(([label],i)=>'<option value="'+i+'" '+(chosen===i?'selected':'')+'>'+label+'</option>').join('')+'</select><p>'+blocks[chosen][2]+'</p>'+
  (plan?'<div class="row">'+btn('focus',plan.i,'Voir le lot '+(plan.i+1))+'<button class="go" data-build '+(plan.cost>s.cash?'disabled':'')+'>Construire · '+plan.cost+' ₳</button></div><p>'+plan.cells.filter(x=>x[1]===1).length+' tronçon(s) neuf(s) inclus. Seuls les terrains libres sont utilisés.</p>':'<p>Aucun emplacement adapté. Prolonge une route sur une zone libre.</p>')+
  '<div id="tools">'+[1,2,3,4,5].map(tool).join('')+'</div>')+
  fold('services','Services et réseaux · '+Math.round(100*a.supply)+' %',
  '<p>'+low.length+' lots résidentiels alimentés à moins de 80 %. '+poorly.length+' ont moins de deux services accessibles en 12 tronçons.</p><div class="row">'+btn('layer',3,'Voir les services')+((low.length||poorly.length)?btn('focus',low[0]??poorly[0],'Localiser une lacune'):'')+'</div><div class="grid">'+[6,7,8,9,10,11].map(i=>btn('pick',i,names[i]+' × '+a.n[i])).join('')+'</div><small>Choisir un équipement pour passer à la pose sur la carte.</small>')+
  fold('roads','Mobilité · '+a.congestion+' axes saturés','<p>'+s.stops.length+' arrêts de bus. Relie deux routes près des habitations et des emplois pour réduire les trajets en voiture.</p><div class="row">'+btn('layer',1,'Voir le trafic')+tool(15)+'</div>'+roads.filter(i=>flow[i]>0).slice(0,3).map(i=>'<p class="row">Tronçon '+(i+1)+' · '+flow[i]+' véhicules '+btn('focus',i,'Voir')+'</p>').join(''))+
  fold('budget','Budget et fiscalité',trend(s.urban?.history)+'<p>Recettes '+a.income+' ₳ · charges '+a.expenses+' ₳ par jour, hors travaux, îles et événements.</p><div class="row">'+btn('tax',-1,'− 1 pt')+'Impôt '+s.tax+' %'+btn('tax',1,'+ 1 pt')+'</div><p>Une hausse réduit la demande résidentielle et commerciale.</p>'+btn('auto',0,s.auto?'Suspendre les travaux automatiques':'Autoriser les travaux automatiques'))+
  fold('events','Journal municipal',(s.events||[]).slice(0,8).map(x=>'<p><small>J'+Number(x.day)+'</small> · '+escape(x.text)+'</p>').join('')||'<p>Aucun événement enregistré.</p>')+
  '<div class="row">'+btn('layer',0,'Vue normale')+btn('layer',2,'Air')+btn('layer',4,'Zonage')+'</div>'
  main.scrollTop=y
 }
 section.onchange=e=>{chosen=+e.target.value;notice='';paint(true)}
 root.addEventListener('click',e=>{
  const d=e.target.closest('button')?.dataset
  if(!d)return
  const {s,hidden}=read()
  if(hidden||'close'in d)return hide()
  notice=''
  if('rate'in d)rate(+d.rate)
  if('focus'in d){hide();pick(0);focus(+d.focus);return}
  if('layer'in d){hide();layer(+d.layer);return}
  if('pick'in d){hide();pick(order.indexOf(+d.pick));return}
  if('tax'in d){s.tax=Math.max(1,Math.min(20,s.tax+Number(d.tax)));change()}
  if('auto'in d){s.auto=!s.auto;change()}
  if('build'in d){
   if(buildBlock(s,plan)){notice='Quartier construit au lot '+(plan.i+1)+'.';change()}
   else notice='Le terrain ou le budget a changé. Vérifie le nouveau devis.'
  }
  paint(true)
 })
 root.addEventListener('keydown',e=>{if(e.key==='Escape'){hide();launch.focus()}})
 launch.onclick=()=>{if(!panel.hidden)return hide();panel.hidden=false;launch.setAttribute('aria-expanded','true');paint(true);root.querySelector('[data-close]').focus()}
 const timer=setInterval(()=>paint(),700)
 return ()=>{clearInterval(timer);launch.remove();panel.remove()}
}
