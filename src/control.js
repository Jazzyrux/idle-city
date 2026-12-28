import {renderDesk} from './desk.js'
// Dialogue créé à la demande (open-desk) : aucun dialogue orphelin dans le DOM au chargement.
const d=document.createElement('dialog')
d.id='monitor'
d.innerHTML=`<style>
#monitor{color:#e5f3f6;background:#0a1d29;border:1px solid #335463;border-radius:18px;width:min(1040px,96vw);height:min(820px,92dvh);padding:20px;user-select:text;overflow:auto;line-height:1.55}
#monitor::backdrop{background:#02121cc9}
#monitor h2,#monitor h3{margin:0 0 8px}#monitor h3{color:#79e4ca;font-size:16px}
#monitor main{display:grid;grid-template-columns:235px 1fr;gap:20px;margin-top:18px}
#monitor article{min-width:0;overflow-wrap:anywhere}
#monitor button{padding:9px 12px;color:#daedef;cursor:pointer;border:1px solid #304e5c;font:inherit}
#monitor button[aria-pressed=true]{color:#09242a;background:#77e7ce}
#monitor section{max-height:62vh;overflow:auto}
#monitor section button{display:flex;text-align:left;width:100%;justify-content:space-between;gap:6px;margin-bottom:4px}
#monitor small{font-size:12px;opacity:.85}#monitor summary{cursor:pointer;padding:9px 0}
#monitor details,#monitor p{border-top:1px solid #274450;margin:8px 0;padding:7px 0}
#monitor pre{white-space:pre-wrap;font-size:12px;padding:10px;background:#102f3f;border-radius:8px}
#monitor a{color:#80dffc}#monitor output{display:block;color:#ffda99;margin:8px 0}
@media(max-width:680px){#monitor main{display:block}#monitor section{max-height:155px;margin-bottom:14px}#monitor{padding:12px}}
</style><button style="float:right" id="exitMonitor">Fermer ×</button><h2>Supervision · <a href="/productions">Productions ↗</a></h2><output></output><button data-v="5">Poste & chat</button> <button data-v="0">Agents</button> <button data-v="1">Intégrations</button> <button data-v="2">Contrôles</button> <button data-v="6">Exécution</button> <button data-v="3">Écosystème</button> <button data-v="4">Modules</button><main><section></section><article></article></main>`
const q=s=>d.querySelector(s)
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const json=x=>'<pre>'+esc(JSON.stringify(x,null,2))+'</pre>'
const tag={ok:'Vérifié',blocked:'Bloqué',error:'Erreur',idle:'Disponible',working:'En cours',review:'En revue',delegated:'Délégué'}
let selected=24,tab=5,serial=0,signature='',timer,polling=false
const time=t=>new Date(t).toLocaleString('fr-FR')
function modulesView(s,list){
 const reg=s?.extensions
 if(!reg)return '<h3>Atelier modules</h3>Registre en attente du prochain passage.'
 const title=i=>esc(list.find(a=>a.i===i)?.name||i)
 const cards=reg.active.map(m=>{
  const link='/api/staff/modules?id='+encodeURIComponent(m.id)
  return '<details open><summary><b>'+esc(m.program.name)+'</b> · v'+m.version+' · '+m.runs+' exécution(s)</summary>'+
  '<p>Source · '+esc(m.program.source)+'<br>Développement · '+title(m.by)+'<br>Certification · '+title(m.approvedBy)+'</p>'+
  '<a target="_blank" rel="noopener" href="'+link+'">Résultats et preuves ↗</a>　<a href="'+link+'&amp;format=js">Exporter .mjs</a>'+
  '<p>Passage '+m.last.cycle+' · '+m.last.read+' lignes lues · '+m.last.written+' produites</p>'+
  '<details><summary>Programme et test</summary>'+json({programme:m.program,test:m.test,sha256:m.hash})+'</details></details>'
 }).join('')
 return '<h3>Modules actifs · '+reg.active.length+'</h3>'+(reg.pending?'<output>Reprise en attente · '+esc(reg.pending.reason)+'</output>':'')+
 (cards||'<p>Aucune extension certifiée.</p>')+'<h3>Versions précédentes · '+reg.archive.length+'</h3>'+
 reg.archive.map(m=>'<p>'+esc(m.program.name)+' · '+esc(m.id)+' · v'+m.version+'</p>').join('')+
 '<h3>Journal des opérations</h3>'+reg.events.map(e=>'<details><summary>#'+e.cycle+' · '+esc(e.action)+'</summary>'+json(e.detail)+'</details>').join('')
}

function ecosystem(s,list){
 const e=s?.eco
 if(!e)return '<h3>Registre des compétences</h3>En attente du premier inventaire.'
 const members=id=>list.filter(a=>a.rights?.includes(id)).map(a=>esc(a.name)).join(' · ')||'Aucun titulaire'
 const tools=e.tools.map(t=>{
  const proofs=e.outputs.filter(o=>o.id===t.id)
  return '<details open><summary><b>'+(t.suspended?'Suspendu · ':'')+esc(t.name)+'</b> · '+esc(t.id)+' · cycle '+t.cycle+'</summary>Créé par '+esc(list[t.by]?.name)+' · Autorisés : '+members(t.id)+(t.suspended?'<output>Résultat historique non conforme au besoin. '+(t.replacedBy?'Remplacé par '+esc(t.replacedBy):'Correction en attente')+'</output>':'')+
  '<p>Activité '+esc(({all:'toutes',0:'pharmacies',1:'parapharmacies'})[t.activity])+' · par '+(t.group==='town'?'commune':'activité')+' · seuil ≥ '+t.threshold+' · '+esc(({max:'maximum',min:'minimum',sum:'somme',mean:'moyenne',groups:'nombre de groupes'})[t.measure])+'</p>'+
  proofs.map(o=>'<p>#'+o.cycle+' · '+esc(list[o.author]?.name)+' · ISTAT '+esc(o.region)+' → <b>'+esc(o.value)+'</b><br><small>'+o.rows+' lignes · '+o.groups+' groupes · contrôle SQL par '+esc(list[o.tester]?.name)+'</small></p>').join('')+'</details>'
 }).join('')
 return '<h3>Ressources · cycle '+s.cycle+'</h3><b>'+list.length+' agents · '+new Set(list.flatMap(a=>a.skills||[])).size+' compétences · '+(Object.keys(e.library).length+e.tools.length)+' outils</b>'+
 '<p>'+esc(e.diagnosis?.note||'Inventaire en cours')+'</p>'+(e.pending?'<output>À reprendre · '+esc(e.pending.phase)+' · '+esc(e.pending.reason)+'</output>':'')+
 '<h3>Recrutements</h3>'+(e.people.map(p=>'<p><b>'+esc(p.name)+'</b> · cycle '+p.cycle+' · par '+esc(list[p.by]?.name)+'<br>'+esc(p.skills.join(' · '))+'<br>Accès : '+esc(p.rights.join(' · '))+'</p>').join('')||'<p>Aucun profil ajouté.</p>')+
 '<h3>Outils créés et résultats</h3>'+(tools||'<p>Aucune recette validée.</p>')+
 '<h3>Inventaire des accès</h3>'+Object.entries(e.library).map(([k,v])=>'<p><b>'+esc(v)+'</b><br>'+members(k)+'</p>').join('')+
 '<h3>Journal des changements</h3>'+e.log.map(l=>'<details><summary>#'+l.cycle+' · '+esc(l.event)+'</summary>'+json(l.detail)+'</details>').join('')
}

function detail(a){
 return '<b>'+esc(a.task||a.name)+'</b> · '+esc(a.engine||'Modèle non renseigné')+' · '+(a.tokens||'—')+' tokens · '+(a.end?Math.max(0,a.end-a.at)+' ms':'durée inconnue')+
 '<p>'+esc(a.note)+'</p>'+(a.decision?'<h3>Décision</h3>'+esc(a.decision):'')+
 (a.proof?'<details open><summary>Preuves et résultats</summary>'+json(a.proof)+'</details>':'')+
 (a.calls?.length?'<h3>Appels enregistrés</h3>'+a.calls.map(c=>'<details><summary>'+esc(c.tool)+' · '+(c.ms??'…')+' ms · '+(c.error?'Échec':c.ms==null?'En cours':'Réponse')+'</summary>'+time(c.at)+json({entrée:c.input,sortie:c.output,erreur:c.error})+'</details>').join(''):'<p>Aucun appel enregistré sur ce passage.</p>')
}
async function refresh(){
 const seq=++serial
 try{
  if(tab===5){
   signature=''
   d.querySelectorAll('[data-v]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==='5'))
   q('output').textContent='Journal des outils et messages · actualisation toutes les 3 s'
   await renderDesk(d,selected,()=>seq===serial&&d.open)
   return
  }
  const get=async path=>{const r=await fetch('/api/staff'+path,{cache:'no-store'});if(!r.ok)throw Error();return r.json()}
  if(tab===6){
   const r=await get('/runtime')
   if(seq!==serial||!d.open)return
   const lock={active:'cycle actif',sleep:'veille',free:'libre'}
   q('output').textContent=r.engine+' · '+r.slots+'/'+r.limit+' appels en cours · '+lock[r.lock]+(r.lock==='free'?'':' jusqu’au '+time(r.until))
   const key=JSON.stringify(r)
   if(signature===key)return
   signature=key
   d.querySelectorAll('[data-v]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==='6'))
   q('section').hidden=true
   q('main').style.gridTemplateColumns='1fr'
   const labels={office:'Bureau',desk:'Dialogue',peer:'Avis',turn:'Discussion complète'}
   const rows=r.people.map(a=>{
    const runs=r.metrics.filter(m=>m.agent===a.i)
    const failures=runs.reduce((n,m)=>n+m.failed+m.expired,0)
    const active=runs.some(m=>m.active)
    return {rank:active?2:failures?1:0,html:'<details><summary>'+esc(a.name)+' · '+esc(a.office)+' · '+(active?'En cours':runs.length?'Disponible':'Sans appel')+(failures?' · incidents signalés':'')+'</summary><p>Droits · '+esc(a.rights?.join(', ')||'aucun')+'</p>'+
     runs.map(m=>'<p>'+esc(labels[m.lane])+' · '+m.succeeded+' réussites · '+m.failed+' échecs · '+m.expired+' expirations'+(m.latency!=null?' · moyenne '+m.latency+' ms':'')+'</p>').join('')+
     '<button data-v="5" data-agent="'+a.i+'">Voir le poste</button></details>'}
   })
   const el=q('article')
   const opened=new Set([...el.querySelectorAll('details[open] [data-agent]')].map(b=>b.dataset.agent))
   el.innerHTML='<h3>'+rows.length+' agents · dernières 24 h</h3><p>Dialogue '+(r.chat?'configuré':'désactivé')+' · navigateur '+(r.browser?'configuré':'désactivé')+'</p>'+rows.sort((a,b)=>b.rank-a.rank).map(x=>x.html).join('')
   for(const b of el.querySelectorAll('[data-agent]'))if(opened.has(b.dataset.agent))b.closest('details').open=true
   return
  }
  const [s,log]=await Promise.all([get(''),get('/inspect?agent='+selected)])
  if(seq!==serial||!d.open)return
  const live=s?.live?.expires>Date.now()?s.live:null
  const list=(s?.agents||live?.agents||[]).map(a=>live?.agents.find(b=>b.i===a.i)||a)
  q('output').textContent=s?'Cycle '+(live?.cycle||s.cycle)+' · '+(live?'En cours':'Enregistré')+' · '+time(live?.at||s.at)+' · '+(s.engine||'Ancien moteur')+(s.providerIssue?' · '+s.providerIssue+' · reprise en attente':''):'En attente du premier cycle'
  const key=JSON.stringify([selected,tab,s?.cycle,live,log.docs[0]?.updated])
  if(signature===key)return
  signature=key
  const article=q('article'),side=q('section'),scroll=side.scrollTop
  d.querySelectorAll('[data-v]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.v===tab))
  side.hidden=tab!==0;q('main').style.gridTemplateColumns=tab?'1fr':''
  if(!tab){
   side.innerHTML=list.slice().sort((a,b)=>Number(a.state==='idle')-Number(b.state==='idle')).map(a=>'<button data-agent="'+a.i+'" aria-pressed="'+(a.i===selected)+'">'+esc(a.name)+' <small>'+esc(!s.engine&&!a.calls?'Historique':tag[a.state])+'</small></button>').join('')
   side.scrollTop=scroll
   const a=list.find(x=>x.i===selected)
   article.innerHTML=(a?'<h3>'+esc(a.name)+'</h3>'+esc(a.mission||a.office)+'<br><small>'+esc(a.skills?.join(' · '))+' · Outils : '+esc(a.rights?.join(', '))+'</small><br>'+(a.strikes||0)+' écarts relevés<p></p>'+detail(a):'Aucun passage')+
    '<h3>Historique · 60 derniers cycles</h3>'+log.history.filter(h=>h.state!=='idle').map(h=>'<details><summary>#'+h.cycle+' · '+time(h.at)+' · '+esc(h.note)+'</summary>'+detail(h)+'</details>').join('')
  }else if(tab===1){
   article.innerHTML='<h3>Catalogue italien · '+(s?.total??'—')+' notices</h3>Base D1 · staff_documents · 40 dernières écritures. Les notices référencent des fichiers. Leur présence ne prouve pas leur import dans ATLAS.<details open><summary>Notices et licences</summary>'+log.docs.map(x=>'<p><b>'+esc(x.title)+'</b><br>'+esc(x.publisher)+' · '+esc(x.licence||'Licence inconnue')+' · '+x.links+' liens<br><small>'+esc(x.id)+' · '+time(x.updated)+'</small></p>').join('')+'</details><h3>Santé · '+(s?.totalHealth??'—')+' lignes rattachées</h3><a href="/data/it-health.json" target="_blank" rel="noopener">Source ministérielle locale ↗</a> · IODL 2.0 · 16/12/2026'+Object.entries(s?.health||{}).sort().map(([r,v])=>'<p>ISTAT '+esc(r)+' · '+v[0]+' pharmacies · '+v[1]+' parapharmacies · '+v[2]+' communes</p>').join('')
  }else if(tab===3)article.innerHTML=ecosystem(s,list)
  else if(tab===4)article.innerHTML=modulesView(s,list)
  else article.innerHTML='<h3>ULTRON · décisions et reprises</h3>'+json(s?.audit||[])+ '<h3>File de correction</h3>'+json(s?.queue?.corrections||[])+'<h3>Contrôles précédents</h3>'+log.history.filter(h=>h.proof).map(h=>'<details><summary>#'+h.cycle+' · '+esc(h.note)+'</summary>'+json(h.proof)+'</details>').join('')
 }catch{if(seq===serial)q('output').textContent='Lecture interrompue · nouvelle tentative automatique'}
}
d.onclick=e=>{
 const b=e.target.closest('button');if(!b)return
 if(b.id==='exitMonitor')return d.close()
 if(!b.dataset.v&&!b.dataset.agent)return
 if(b.dataset.v){tab=+b.dataset.v;if(tab===2)selected=24}
 if(b.dataset.agent)selected=+b.dataset.agent
 refresh()
}
d.addEventListener('desk-refresh',refresh)
function show(){if(!d.isConnected)document.body.append(d);if(!d.open)d.showModal();refresh();clearInterval(timer);timer=setInterval(async()=>{if(polling||document.hidden)return;polling=true;try{await refresh()}finally{polling=false}},3000)}
window.addEventListener('open-desk',e=>{selected=e.detail;tab=5;show()})
document.querySelector('#control')?.addEventListener('click',show)
d.onclose=()=>{clearInterval(timer);serial++;signature='';q('article').replaceChildren()}
