const panel=document.createElement('dialog')
panel.id='star'
document.body.append(panel)
const escape=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const link=(url,t)=>/^https:\/\//.test(url)?'<a target="_blank" rel="noreferrer" href="'+escape(url)+'">'+escape(t)+' ↗</a>':''
const repo='https://github.com/Jazzyrux/sextant/'
const root='https://github.com/Jazzyrux/idle-city/tree/main/connectors'
let tab=0,groups
async function openDesk(){
 tab=0;if(!panel.open)panel.showModal()
 panel.innerHTML='<button id="back">Retour</button> Chargement des registres…'
 panel.querySelector('button').onclick=()=>panel.close()
 try{
 const [catalog,enterprise,missions,regions]=await Promise.all(['starnet-catalog','connecteurs','italie','it-regions'].map(async n=>(await fetch('/data/'+n+'.json')).json()))
 groups=[
 ['Italie',missions.map((x,i)=>({label:['Territoires','Adresses','Entreprises','Mobilité','Environnement','Catalogues'][i],description:x.note,docs:repo+'commit/'+x.sha,detail:x.sha.slice(0,10)}))],
 ['Régions',regions.map(r=>({label:r.name,detail:'ISTAT '+r.it_regione+' · '+r.catalogue_entries+' jeux des éditeurs identifiés',description:Object.entries(r.observed_layers).map(([k,n])=>k.replace('.geojson','')+' · '+n).join(' / ')||'Aucun objet rattaché dans cet extrait',docs:repo+'blob/691175bd49b0e9d45ee3920b0f69bcbc8655bbed/public/data/it/regional-summary.json'}))],
 ['Livrables',[]],
 ['Entreprise',enterprise.inventory.entries.map(x=>({...x,detail:[x.category,x.auth,x.probeAvailable?'sonde prévue':'sans sonde',x.stateLabel].join(' · '),more:x.requires.join(' · ')}))],
 ['Sans clé',catalog.keyless.map(x=>({...x,description:x.licence,detail:[x.scope,x.kind,x.http?('Test du '+x.checked.slice(0,10)+' · HTTP '+x.http+(x.json?' · JSON lu':' · sans JSON')):'non testé'].join(' · ')}))],
 ['Compte requis',catalog.account.map(x=>({...x,detail:x.requires,description:x.alternative?'Alternative · '+x.alternative:''}))],
 ['Registres',catalog.registers.map(x=>({...x,label:x.name+' · '+x.register,description:x.note,docs:x.url,detail:x.access+' · '+x.licence}))],
 ]
 render()
 }catch(e){panel.append(' Chargement incomplet. Réouvre la console.')}
}
function render(){
 panel.innerHTML='<button id="back">Fermer ×</button><small>ATLAS　/　EXPLOITATION</small><h2>STARNET</h2><div id="italy-live">Lecture GitHub…</div><p>Bureaux STARNET · Mairie · mandat Italie. Les régions historiques sont distinguées des mesures du serveur. Sondes publiques à la demande.</p><nav>'+groups.map(([k,v],i)=>'<button class="'+(tab===i?'active':'')+'">'+k+' '+v.length+'</button>').join('')+'</nav><input type="search" placeholder="Chercher une source, un pays, un module…" aria-label="Recherche"><section></section>'
 panel.querySelector('#back').onclick=()=>panel.close()
 panel.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>{tab=i;render()})
 const input=panel.querySelector('input'),list=panel.querySelector('section')
 input.oninput=()=>{
 const q=input.value.toLowerCase()
 list.innerHTML=groups[tab][1].filter(x=>[x.label,x.detail,x.description,x.more,x.id].join(' ').toLowerCase().includes(q)).map(x=>'<article><b>'+escape(x.label||x.id)+'</b><small>'+escape(x.detail)+'</small>'+escape(x.description)+'<div>'+escape(x.more)+'</div>'+link(x.docs,'Source')+(groups[tab][0]==='Sans clé'&&x.kind==='api'?'<button data-probe="'+escape(x.id)+'">Tester maintenant</button><output></output>':'')+'</article>').join('')||'Aucun résultat'
 list.querySelectorAll('[data-probe]').forEach(b=>b.onclick=async()=>{
 const out=b.nextElementSibling;b.disabled=true;out.textContent='Connexion…'
 try{let r=await fetch('/api/public-check?id='+encodeURIComponent(b.dataset.probe),{cache:'no-store'}),a=await r.json()
 out.textContent=(a.http?'HTTP '+a.http+' · '+(a.json?'JSON reçu':'sans JSON'):'Indisponible')+' · '+new Date(a.at).toLocaleString('fr-FR')
 }catch{out.textContent='Sonde indisponible'}finally{b.disabled=false}
 })
 }
 liveStatus();input.oninput()
}

function liveStatus(){
 const el=panel.querySelector('#italy-live'),f=window.Italia,r=f.staff
 if(!el)return
 el.textContent=f.message
 if(!r)return
 el.textContent+=' · '+r.agents.filter(a=>a.state==='ok').length+'/27 rôles sans erreur · '+r.total+' notices · '+r.totalHealth+' établissements rattachés · '+(r.queue?.regions.length??0)+' régions en file · '+(r.queue?.retry.length??0)+' reprises'
 groups[0]=['Italie',r.agents.map(a=>({label:a.name,description:a.note+(a.decision?' · '+a.decision.mode+' · choix '+a.decision.choice:'')+(a.after?.length?' · Après '+a.after.map(i=>r.agents[i].name).join(', '):''),more:a.runId,detail:a.office+' · '+(a.state==='ok'?'terminé':a.state==='blocked'?'en attente':'à reprendre')+' · '+new Date(a.at).toLocaleTimeString('fr-FR')}))]
 groups[1][1]=f.release.rows.map(x=>{const h=r.health?.[x.it_regione];return {label:x.name,detail:'ISTAT '+x.it_regione,description:h?h[0]+' pharmacies · '+h[1]+' parapharmacies · '+h[2]+' communes · IODL 2.0':'En attente'}})
 const buttons=panel.querySelectorAll('nav button')
 if(buttons[0])buttons[0].textContent='Italie · 27'
 groups[2][1]=(f.documents||[]).map(d=>({label:d.title||d.id,detail:d.publisher+' · '+d.licence,description:d.id+' · '+d.updated}))
 if(buttons[2])buttons[2].textContent='Livrables · '+groups[2][1].length
 if(tab<=2)panel.querySelector('input').oninput()
}
window.addEventListener('italia',()=>{if(panel.open)liveStatus()})
document.querySelector('#desk').onclick=openDesk
if(location.hash==='#starnet')openDesk()
