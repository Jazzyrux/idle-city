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
function showCycle(){
 const f=window.Italia,s=f.staff
 const down=f.message?.includes('indisponible')
 const title=receipt.querySelector('span'),metric=receipt.querySelector('strong'),status=receipt.querySelector('em')
 details.replaceChildren()
 if(!s){metric.textContent=f.message;status.textContent='';return}
 readTrend(s.cycle)
 const issues=(s.agents||[]).filter(a=>a.state==='blocked'||/HTTP [45]\d\d/.test(a.note))
 const unavailable=issues.some(a=>/HTTP 503/.test(a.note))
 title.textContent='ATLAS   /   Cycle '+s.cycle+'   ·   '+new Date(s.at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
 metric.textContent=Number(s.total).toLocaleString('fr-FR')+' notices   ·   '+(s.delta>0?'+':'')+(s.delta??'—')+' ce cycle'
 status.textContent=down?'Hors ligne · dernier bilan':unavailable?'Modèle indisponible · HTTP 503':issues.length?issues.length+' postes bloqués':'Détail du cycle'
 receipt.classList.toggle('warning',!!(down||issues.length))
 const p=document.createElement('p')
 p.textContent=new Date(s.at).toLocaleString('fr-FR')+' · '+s.engine+' · '+(s.remaining?.length??'—')+' régions restantes'
 details.append(p)
 for(const a of issues){
  const b=document.createElement('button')
  b.textContent=a.name+' · '+a.note+' ↗'
  b.onclick=()=>window.dispatchEvent(new CustomEvent('open-desk',{detail:a.i}))
  details.append(b)
 }
}
window.addEventListener('italia',showCycle)
let trendCycle
showCycle()
async function readTrend(cycle){
 if(trendCycle===cycle)return
 trendCycle=cycle
 const chart=get('trend')
 chart.replaceChildren()
 try{
  const r=await fetch('/api/staff/outputs?trend=1',{cache:'no-store'})
  if(!r.ok)throw Error()
  const rows=await r.json()
  if(trendCycle!==cycle||!rows.length)return
  const count=rows.filter(x=>Number.isFinite(x.delta))
  const sum=count.reduce((n,x)=>n+x.delta,0)
  const caption=document.createElement('span')
  caption.textContent=count.length===rows.length?sum.toLocaleString('fr-FR')+' ajout'+(sum===1?'':'s')+' sur '+rows.length+' cycle'+(rows.length===1?'':'s'):'Historique partiel'
  const strip=document.createElement('div')
  for(const x of rows.reverse()){
   const link=document.createElement('a')
   link.href='/api/staff/outputs?cycle='+x.cycle
   link.title='Cycle '+x.cycle+' · '+(x.delta??'—')+' ajout(s) · '+(x.errors??'—')+' incident(s) · Télécharger le reçu'
   link.setAttribute('aria-label',link.title)
   link.className=x.delta>0?'gain':x.errors?'incident':'empty'
   strip.append(link)
  }
  chart.append(caption,strip)
 }catch{if(trendCycle===cycle){trendCycle=null;chart.textContent='Historique indisponible'}}
}
