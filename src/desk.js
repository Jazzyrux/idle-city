const escape=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const when=t=>t?new Date(t).toLocaleString('fr-FR'):'—'
const states={working:'En cours',review:'En revue',idle:'Disponible',blocked:'Bloqué',ok:'Vérifié',error:'Échec',delegated:'Délégué'}
const drafts=new Map()
export async function renderDesk(dialog,id,valid){
 const url='/api/staff/desk?agent='+id
 async function api(data){
  const r=await fetch(url,data?{method:'POST',headers:{'content-type':'application/json','x-city':'1'},body:JSON.stringify(data)}:{cache:'no-store'})
  const out=await r.json()
  if(!r.ok)throw Error(out.message||'Service indisponible')
  return out
 }
 const s=await api()
 if(!valid())return
 const a=s.current,b=s.browser
 const q=x=>dialog.querySelector(x),article=q('article')
 const name=i=>i===-1?'Vous':s.people.find(p=>p.i===i)?.name||'#'+i
 const side=q('section')
 side.hidden=false
 q('main').style.gridTemplateColumns=''
 const serviceKey=JSON.stringify([s.chat,s.gateway,b?.mode])
 if(article.dataset.desk!==String(id)||article.dataset.services!==serviceKey||!q('#compose')){
  article.dataset.services=serviceKey
  article.dataset.desk=id
  const top=side.scrollTop
  side.innerHTML=s.people.map(p=>'<button data-agent="'+p.i+'" aria-pressed="'+(p.i===id)+'">'+escape(p.name)+'</button>').join('')
  side.scrollTop=top
  article.innerHTML=`<style>
  #monitor input,#monitor textarea,#monitor select{background:#132f40;color:#f1fff9;border:1px solid #3a6072;border-radius:8px;font:inherit;padding:8px;max-width:100%}
  #monitor textarea,#monitor input{display:block;width:100%;box-sizing:border-box;margin:8px 0;user-select:text}
  #monitor #thread{overflow:auto;max-height:310px}
  #monitor #thread p{white-space:pre-wrap;padding:10px;background:#143345;border:0;border-radius:8px;margin-right:8%}
  #monitor #thread p.mine{background:#164945;margin:8px 0 8px 8%}
  #monitor #screen{background:#06141f;padding:14px;border:1px solid #275060;border-radius:12px;max-height:330px;overflow:auto}
  #monitor #screen pre{overflow-wrap:anywhere;margin:5px 0}
  #monitor #frame img{width:100%;display:block;border-radius:7px;margin:10px 0}
  </style>
  <h3>${escape(name(id))} · poste de travail</h3>
  <div id="runtime"></div>
  <div id="screen"></div>
  <div id="production"></div>
  <details open><summary>Outils du poste · sans modèle</summary>
  <div id="manualTools"></div><input id="manualFilter" maxlength="100" placeholder="Région, code commune ou nom d’entreprise" aria-label="Filtre des outils">
  <pre style="white-space:pre-wrap;max-height:200px;overflow:auto;user-select:text" id="manualResult"></pre></details>
  <details open><summary>Discussion du bureau</summary>
  <div id="thread" role="log"></div>
  <form id="compose"><textarea aria-label="Message" maxlength="1500" rows="2" placeholder="Écrire à ${escape(name(id))}…"></textarea>
  <small>Les notes restent dans le bureau. /état interroge le journal. ${s.chat?'Demander transmet la question, les échanges IA récents et le bilan au modèle configuré. Il peut consulter un collègue ou lire un résultat, y compris une page publique pour les agents habilités.':'Relais déconnecté. Un modèle externe peut être choisi ci-dessous.'}</small><br>
  <button value="note">Déposer une note</button> <button value="remember">Mémoriser pour ce poste</button> <button value="status">/état</button> ${s.chat?'<button value="ask">Demander à l’agent</button>':''}
  <details><summary>Choisir un autre modèle pour ce message</summary>
  <select id="externalProvider" aria-label="Fournisseur"><option value="free">Free.ai</option><option value="openai">OpenAI</option><option value="mistral">Mistral</option></select>
  <input id="modelName" aria-label="Modèle" value="auto-reasoning" maxlength="100"><input type="password" autocomplete="off" id="modelKey" aria-label="Clé temporaire" placeholder="Clé pour cet envoi" disabled>
  <small>Le fournisseur reçoit cette question, les rôles et les résultats des lectures ou consultations demandées. La clé ne sera pas enregistrée. Le fournisseur peut facturer les appels.</small>
  <button value="external">Envoyer au fournisseur choisi</button></details></form></details>
  <details><summary>Repères partagés avec le modèle de ce poste · 30 derniers</summary><div id="mem"></div></details>
  <details open><summary>Navigateur · ${escape(b?.mode||'non connecté')}</summary>
  ${b?'<small>Lecture seule · '+escape(b.hosts.join(', '))+'</small><form id="visit"><input aria-label="Adresse HTTPS" type="url" value="https://www.dati.gov.it/"><button>Ouvrir</button></form><div id="frame"></div>':'Connecter Chromium ou un navigateur CDP dans le serveur Node.'}</details>
  <output id="feedback" role="status"></output>`
  const field=q('#compose textarea')
  field.value=drafts.get(id)||''
  field.oninput=()=>drafts.set(id,field.value)
  let pending=false
  const feedback=q('#feedback')
  async function submit(payload){
   if(pending)return
   pending=true
   feedback.textContent='En cours…'
   try{
    if(payload.action==='ask')payload.requestId=crypto.randomUUID()
    await api(payload)
    feedback.textContent=''
    if(payload.text===field.value){field.value='';drafts.delete(id)}
    if(feedback.isConnected&&dialog.open)dialog.dispatchEvent(new Event('desk-refresh'))
   }catch(e){feedback.textContent=e.message}
   finally{pending=false}
  }
  const names={atlas_pharmacies:'Pharmacies',entreprises:'Entreprises',documents:'Notices',analyses:'Analyses livrées',observatoire:'Relevés StarNet'}
  const dest=q('#manualTools'),out=q('#manualResult'),filter=q('#manualFilter')
  for(const tool of s.available.filter(k=>Object.hasOwn(names,k))){
   const button=document.createElement('button')
   button.textContent=names[tool]
   button.onclick=async()=>{
    button.disabled=true;out.textContent='Lecture…'
    try{
     const result=await api({action:'readTool',tool,query:['entreprises','atlas_pharmacies'].includes(tool)?filter.value.trim():''})
     out.textContent=JSON.stringify(result,null,2)
    }catch(e){out.textContent=e.message}finally{button.disabled=false}
   }
   dest.append(button)
  }
  if(!dest.childElementCount)dest.textContent='Aucune lecture directe autorisée pour ce poste.'
  filter.hidden=!s.available.some(k=>['entreprises','atlas_pharmacies'].includes(k))
  q('#mem').onclick=e=>{if(e.target.dataset.forget)submit({action:'forget',id:Number(e.target.dataset.forget)})}
  const vendor=q('#externalProvider'),credential=q('#modelKey'),model=q('#modelName')
  vendor.onchange=()=>{credential.value='';credential.disabled=vendor.value==='free';model.value=credential.disabled?'auto-reasoning':'';model.placeholder='Identifiant du modèle'}
  q('#compose').onsubmit=e=>{
   e.preventDefault()
   const action=e.submitter?.value||'note'
   if(action==='external'){
    if(!field.value.trim()||!model.value.trim()||(!credential.disabled&&!credential.value.trim())){feedback.textContent='Renseigne la question, le modèle et la clé si nécessaire.';return}
    const external={provider:vendor.value,model:model.value.trim(),key:credential.value.trim()}
    credential.value=''
    return submit({action:'ask',text:field.value,external})
   }
   if(action==='status'||field.value.trim())submit({action,text:action==='status'?'/état':field.value})
  }
  if(b){
   q('#visit').onsubmit=e=>{e.preventDefault();submit({action:'web',op:'open',url:q('#visit input').value})}
   q('#frame').onclick=e=>{
    const op=e.target.dataset.op
    if(op)submit({action:'web',op,index:Number(e.target.dataset.index)})
   }
  }
 }
 q('#mem').innerHTML=(s.memory||[]).map(m=>'<p>'+escape(m.body)+' <button data-forget="'+m.id+'">Oublier</button></p>').join('')||'Aucun repère. Utilise le champ de discussion pour en mémoriser un.'
 const runtime=q('#runtime')
 const labels={running:'en cours',failed:'échec',expired:'interrompu',ok:'terminé',turn:'Discussion',desk:'Modèle',office:'Bureau',peer:'Consultation'}
 const rows=(s.runtime||[]).map(r=>'<p>'+escape(labels[r.lane])+' · '+escape(labels[r.state])+' · '+when(r.started)+(r.finished?' · '+(r.finished-r.started)+' ms':'')+'</p>').join('')
 const trace='<details><summary>'+(s.gateway?'Idle City · local':'Moteur standard')+' · '+(rows?'Journal du poste':'Aucune exécution récente')+'</summary>'+rows+'</details>'
 if(runtime.dataset.trace!==trace){
  const open=runtime.firstElementChild?.open
  runtime.innerHTML=trace
  runtime.firstElementChild.open=!!open
  runtime.dataset.trace=trace
 }
 const production=q('#production')
 const outputs=s.tools.map(m=>'<a target="_blank" rel="noopener" href="/api/staff/modules?id='+encodeURIComponent(m.id)+'">'+escape(m.name)+' · v'+escape(m.version)+' ↗</a>').join(' · ')+
 (s.documents.length?'<details><summary>'+s.documents.length+' notices du lot</summary>'+s.documents.map(x=>'<p>'+escape(x.title)+'<br><small>'+escape(x.publisher)+' · '+escape(x.licence)+'</small></p>').join('')+'</details>':'')
 if(production.dataset.key!==outputs){production.dataset.key=outputs;production.innerHTML=outputs}
 const thread=q('#thread')
 if(thread.dataset.last!==String(s.messages.at(-1)?.id)){
  const follow=!thread.dataset.last||thread.scrollHeight-thread.scrollTop-thread.clientHeight<50
  thread.dataset.last=String(s.messages.at(-1)?.id)
  thread.innerHTML=s.messages.map(m=>'<p class="'+(m.sender===-1?'mine':'')+'"><small>'+escape(name(m.sender))+' → '+escape(name(m.recipient))+' · '+escape(m.kind)+' · '+when(m.at)+' · #'+m.id+(m.reply?' ↩ '+m.reply:'')+'</small><br>'+escape(m.body)+'</p>').join('')||'Aucun échange enregistré.'
  if(follow)thread.scrollTop=thread.scrollHeight
 }
 const screen=q('#screen')
 const html='<small>'+(s.active?'EN COURS':'DERNIER ÉTAT')+' · Cycle '+(s.cycle??'—')+' · '+when(s.updated)+'</small><h3>'+escape(states[a.state]||a.state)+' · '+escape(a.task||a.mission)+'</h3>'+escape(a.note)+
 (a.proof?'<pre>'+escape(JSON.stringify(a.proof,null,2))+'</pre>':'')+
 (a.calls||[]).slice().reverse().map(c=>'<b>'+escape(c.tool)+'</b> · '+(c.ms==null?'…':c.ms+' ms')+'<pre>'+escape(JSON.stringify({entrée:c.input,sortie:c.output,erreur:c.error},null,2))+'</pre>').join('')
 if(screen.dataset.key!==html){screen.dataset.key=html;screen.innerHTML=html}
 const frame=q('#frame')
 if(frame&&frame.dataset.at!==String(b.at)){
  frame.dataset.at=String(b.at)
  frame.innerHTML=b.image?'<small>Capture · '+when(b.at)+' · '+escape(b.url)+'</small><img alt="Capture de la session Chromium" src="'+escape(b.image)+'">'+
   Object.entries({back:'Retour',up:'↑',down:'↓',capture:'Capturer',close:'Fermer la session'}).map(([k,v])=>'<button data-op="'+k+'">'+v+'</button>').join(' ')+
   '<details><summary>Liens de la page</summary>'+b.links.map((l,n)=>'<button data-op="link" data-index="'+n+'">'+escape(l.label)+'</button>').join(' ')+'</details>':'Aucune session ouverte.'
 }
}
