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
get('oc').onclick=()=>{panel.showModal();clean=mountOpenPanel(panel.querySelector('section'))}
get('localtools').onclick=()=>{panel.close();get('control').click()}
get('control').textContent='Postes & outils'
get('desk').textContent='StarNet'
get('hub').textContent='Ville'
get('italy').textContent='Bureaux Italie'
get('outlink').textContent='Productions'
const names=['Rotation','Plan','Zoom avant','Zoom arrière','Recentrer','Cartes thématiques','Jour ou nuit','Changer de ville']
document.querySelectorAll('aside button').forEach((b,i)=>{b.title=names[i];b.setAttribute('aria-label',names[i])})
if(location.hash==='#openclaw')get('oc').click()
