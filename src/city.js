import {mountOpenPanel} from './openpanel.js'
const get=id=>document.getElementById(id),gate=get('gate')
const more=document.createElement('button')
more.id='more';more.textContent='Bureaux ▾';more.setAttribute('aria-expanded','false')
gate.prepend(more)
const menu=show=>{gate.classList.toggle('expanded',show);more.setAttribute('aria-expanded',String(show));more.textContent=show?'Fermer ×':'Bureaux ▾'}
more.onclick=()=>menu(!gate.classList.contains('expanded'))
document.addEventListener('pointerdown',e=>{if(!gate.contains(e.target))menu(false)})
gate.addEventListener('click',e=>{if(e.target!==more)menu(false)})
const panel=document.createElement('dialog')
panel.id='bridge'
panel.innerHTML='<div class="bridgebar"><strong>POSTES　 /　 ATLAS</strong><button>Fermer ×</button></div><section></section><p>Sans relais, les repères et les outils autorisés restent disponibles dans les postes. Les analyses utilisent quatre agents et un contrôle SQL.</p><button id="localtools">Postes et outils</button>　<a href="/travaux">Analyses autonomes ↗</a>'
document.body.append(panel)
let clean
panel.querySelector('button').onclick=()=>panel.close()
panel.onclose=()=>{clean?.();clean=null}
get('localtools').onclick=()=>{panel.close();get('control').click()}
get('control').textContent='Postes & outils'
get('desk').textContent='Observatoire'
get('parler').onclick=()=>window.dispatchEvent(new CustomEvent('open-ville',{detail:{}}))

get('italy').textContent='Bureaux Italie'
get('outlink').textContent='Productions'
const names=['Rotation','Plan','Zoom avant','Zoom arrière','Recentrer']
document.querySelectorAll('aside button').forEach((b,i)=>{b.title=names[i];b.setAttribute('aria-label',names[i])})
if(location.hash==='#parler')get('parler').click()

// Read only. A visible resident is never proof of a completed task.
const report=document.createElement('section')
report.id='cycleReport'
report.innerHTML='<button id="receipt" aria-expanded="false"><span>ATLAS · Production</span><strong>Lecture du cycle…</strong><em></em></button><div id="trend"></div><div hidden id="breakdown"></div><div class="links"><a href="/productions">Productions</a><a href="/travaux">Analyses</a><button id="staffList">Postes</button></div>'
document.body.append(report)
const receipt=get('receipt'),details=get('breakdown')
receipt.onclick=()=>{details.hidden=!details.hidden;receipt.setAttribute('aria-expanded',String(!details.hidden))}
get('staffList').onclick=()=>get('control').click()
const finite=v=>typeof v==='number'&&Number.isFinite(v)
const fmtNum=v=>finite(v)?v.toLocaleString('fr-FR'):null
const asDate=t=>{if(t==null)return null;const d=new Date(t);return Number.isFinite(d.getTime())?d:null}
const tzShort=d=>{try{return new Intl.DateTimeFormat('fr-FR',{timeZoneName:'short'}).formatToParts(d).find(p=>p.type==='timeZoneName')?.value||''}catch{return ''}}
const localTime=d=>[d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}),tzShort(d)].filter(Boolean).join(' ')
const localFull=d=>[d.toLocaleString('fr-FR'),tzShort(d)].filter(Boolean).join(' ')
const utcFull=d=>d.toLocaleString('fr-FR',{timeZone:'UTC'})+' UTC'
const utcTime=d=>d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'UTC'})
function ageText(ms){
 if(!Number.isFinite(ms))return null
 const s=Math.max(0,Math.round(ms/1000))
 if(s<5)return "à l'instant"
 if(s<60)return 'il y a '+s+' s'
 const m=Math.round(s/60)
 if(m<60)return 'il y a '+m+' min'
 const h=Math.round(m/60)
 if(h<48)return 'il y a '+h+' h'
 return 'il y a '+Math.round(h/24)+' j'
}
let production=null,prodDown=false,prodLoading=false,prodReadAt=0
function showCycle(){
 const title=receipt.querySelector('span'),metric=receipt.querySelector('strong'),status=receipt.querySelector('em')
 details.replaceChildren()
 const p=production
 if(!p){
  title.textContent='ATLAS   /   Production'
  metric.textContent=prodDown?'Production indisponible':'Lecture de la production…'
  status.textContent=prodDown?'Réessayer':' '
  receipt.classList.toggle('warning',prodDown)
  return
 }
 const total=finite(p.total)?p.total:null
 const lc=p.lastCycle&&p.lastCycle.id!=null?p.lastCycle:null
 const lcAt=asDate(lc?.at)
 const lcDeliveries=finite(lc?.deliveries)?lc.deliveries:null
 const incidents=finite(lc?.incidents)?lc.incidents:null
 title.textContent='ATLAS   /   '+(lc?'Cycle n°'+lc.id:'Production')+(lcAt?'   ·   '+localTime(lcAt):'')
 receipt.title=lcAt?'Heure UTC : '+utcFull(lcAt):''
 if(lc&&lcDeliveries!=null){
  const n=lcDeliveries
  metric.textContent=fmtNum(n)+' livraison'+(n===1?'':'s')+' au dernier cycle'
 }else if(total!=null)metric.textContent=fmtNum(total)+' livraison'+(total===1?'':'s')+' au total'
 else metric.textContent='Aucune livraison pour le moment'
 status.textContent=prodDown?'Connexion interrompue · dernière lecture':incidents?incidents+' incident'+(incidents===1?'':'s')+' réel'+(incidents===1?'':'s'):'Détail de la production'
 receipt.classList.toggle('warning',Boolean(prodDown||(incidents&&incidents>0)))
 if(lcAt||lc?.titre){
  const p1=document.createElement('p')
  p1.textContent=[lcAt?localFull(lcAt):null,lcAt?'UTC '+utcTime(lcAt):null,lc?.titre||null].filter(Boolean).join(' · ')
  if(lcAt)p1.title='Heure UTC : '+utcFull(lcAt)
  details.append(p1)
 }
 const facts=[]
 if(total!=null)facts.push(fmtNum(total)+' livraison'+(total===1?'':'s')+' au total')
 const d=p.discovery
 if(d){
  const z=finite(d.pendingZones)?d.pendingZones:null,t=finite(d.pendingThemes)?d.pendingThemes:null,m=finite(d.pendingMeasures)?d.pendingMeasures:null
  if(z!=null||t!=null||m!=null)facts.push('file restante : '+(z??'—')+' zone'+(z===1?'':'s')+' · '+(t??'—')+' thème'+(t===1?'':'s')+' · '+(m??'—')+' mesure'+(m===1?'':'s'))
  if(d.next?.title)facts.push('prochain travail : '+d.next.title)
 }
 if(facts.length){const p2=document.createElement('p');p2.textContent=facts.join(' · ');details.append(p2)}
 const last=asDate(p.lastDeliveredAt)
 if(last){const p3=document.createElement('p');p3.textContent='Dernière livraison '+ageText(Date.now()-last.getTime())+'.';details.append(p3)}
}
async function readProduction(force=false){
 if(prodLoading)return
 const now=Date.now()
 if(!force&&now-prodReadAt<5000)return
 prodLoading=true
 try{
  const r=await fetch('/api/ville/edict/production',{cache:'no-store'})
  if(!r.ok)throw Error('HTTP '+r.status)
  const p=await r.json()
  if(!p||typeof p!=='object'||p.ok===false)throw Error('Production illisible')
  production=p;prodDown=false;prodReadAt=Date.now()
 }catch{prodDown=true}
 finally{prodLoading=false;showCycle()}
}
window.addEventListener('italia',()=>readProduction())
readProduction(true)
