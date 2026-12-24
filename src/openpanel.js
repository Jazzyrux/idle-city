// A desk conversation only. Never read gateway credentials or submit a cycle.
const stamp=t=>new Date(t).toLocaleTimeString('fr-FR')
const states={running:'En cours',failed:'Échec',expired:'Délai dépassé',ok:'Terminé'}
const lanes={desk:'Poste',peer:'Consultation',turn:'Conversation',office:'Bureau'}
const publicText=s=>String(s??'').replace(/(?:bearer\s+|(?:api[_-]?key|authorization|token|password|secret|x-idle-key)\s*[:=]\s*["']?)[^\s"',]+/ig,'[masqué]').replace(/\bsk-[\w-]{12,}/g,'[masqué]')
function line(parent,text,tag='div'){
 const el=document.createElement(tag)
 el.textContent=publicText(text)
 parent.append(el)
 return el
}
async function read(path,payload){
 const response=await fetch('/api/staff/'+path,{cache:'no-store',redirect:'error',credentials:'same-origin',
  ...(payload?{method:'POST',headers:{'x-city':'1','content-type':'application/json'},body:JSON.stringify(payload)}:{})})
 if(!response.ok)throw Object.assign(Error(),{status:response.status})
 return response.json()
}
export function mountOpenPanel(container,initialAgent=0){
 const box=document.createElement('div')
 box.className='idle-openpanel'
 container.replaceChildren(box)
 box.innerHTML=`<style>
 .idle-openpanel{display:grid;gap:12px;min-width:0;overflow-wrap:anywhere;line-height:1.45;color:#e6f6fc;background:#0c2331;padding:16px;border-radius:14px;user-select:text}
 .idle-openpanel>*{min-width:0}
 .idle-openpanel .ocbar{display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:8px}
 .idle-openpanel select,.idle-openpanel textarea,.idle-openpanel button{border:1px solid #497182;border-radius:9px;padding:10px;background:#123342;color:#ecfaff;font:inherit;box-sizing:border-box;max-width:100%}
 .idle-openpanel select,.idle-openpanel textarea{display:block;width:100%;margin:6px 0}
 .idle-openpanel button{cursor:pointer}
 .idle-openpanel button[type=submit]{background:#7ce4cb!important;color:#0b2731!important}
 .idle-openpanel button:disabled{cursor:default;opacity:.55}
 .idle-openpanel [data-ok=true]{color:#84ebce}
 .idle-openpanel [data-ok=false],.idle-openpanel [role=status]{color:#ffd59b}
 .idle-openpanel small{display:block;color:#afcbd6}
 .idle-openpanel .oclog{max-height:300px;overflow:auto}
 .idle-openpanel .oclog>div{white-space:pre-wrap;background:#163747;margin:6px 0;padding:10px;border-radius:8px}
 .idle-openpanel .oclog>div.mine{background:#185150}
 </style>
 <div class="ocbar"><strong>OpenClaw · Postes</strong><button type="button">Actualiser</button></div>
 <div><b>Lecture du relais…</b><small class="ocmeta"></small></div>
 <label>Poste à consulter<select disabled></select></label>
 <div class="ocrole"></div>
 <details><summary>Exécutions récentes du poste</summary><div class="ocruns"></div></details>
 <strong>Échanges du poste</strong><div class="oclog"></div>
 <form><label>Question à l’agent<textarea rows="3" required maxlength="1500" placeholder="Quelle source appuie ton dernier résultat ?"></textarea></label>
 <small>La question sera enregistrée. L’agent peut consulter un collègue ou utiliser une lecture autorisée. Ne saisis aucun secret.</small>
 <div class="ocbar"><button type="submit" disabled>Interroger via OpenClaw</button><span role="status"></span></div></form>`
 const q=s=>box.querySelector(s), select=q('select'),log=q('.oclog'),input=q('textarea'),send=q('[type=submit]'),reload=q('button'),notice=q('[role=status]')
 let id=Number.isInteger(initialAgent)&&initialAgent>=0?initialAgent:0
 let serial=0,dead=false,pending=false,allowed=false,history='',roster='',lastRead=0
 const drafts=new Map()
 function enable(){
  send.disabled=!allowed||pending||!input.value.trim()||Date.now()-lastRead>18000
  input.disabled=pending
  select.disabled=pending||!select.options.length
  reload.disabled=pending
 }
 function display(r,d){
  const people=r.people||[]
  const signature=JSON.stringify(people.map(p=>[p.i,p.name,p.office]))
  if(signature!==roster){
   select.replaceChildren(...people.map(p=>new Option(publicText(p.name+' · '+p.office),String(p.i))))
   select.value=String(id)
   roster=signature
  }
  const occupied=d.runtime.some(x=>x.lane==='turn'&&x.state==='running')
  const reason=!r.relayOnline||!d.chat||!d.gateway?'Relais hors ligne':r.lock==='sleep'?'Ville en veille':id>=96?'Poste hors relais':occupied?'Conversation en cours':r.slots>=r.limit?'Capacité atteinte':'Relais en ligne'
  allowed=reason==='Relais en ligne'
  q('b').textContent=reason
  q('b').dataset.ok=String(allowed)
  q('.ocmeta').textContent=r.slots+' / '+r.limit+' appels actifs · cycle '+(d.cycle??'—')+' · vérifié à '+stamp(lastRead)
  q('.ocrole').replaceChildren()
  line(q('.ocrole'),d.current.mission||d.current.name)
  line(q('.ocrole'),d.available.length?'Lectures autorisées · '+d.available.join(', '):'Aucune lecture attribuée','small')
  const runs=q('.ocruns')
  runs.replaceChildren()
  for(const x of d.runtime)line(runs,stamp(x.started)+' · '+(lanes[x.lane]||x.lane)+' · '+(states[x.state]||x.state)+(x.finished?' · '+((x.finished-x.started)/1000).toFixed(1)+' s':''))
  if(!d.runtime.length)line(runs,'Aucune exécution récente.')
  const messages=d.messages.filter(m=>['ask','Réponse','Consultation','Avis','Lecture outil','Capacité','Erreur technique'].includes(m.kind))
  const sig=id+'/'+messages.map(m=>m.id).join(',')
  if(sig!==history){
   const follow=!history||log.scrollHeight-log.clientHeight-log.scrollTop<40
   log.replaceChildren()
   for(const m of messages){
    const el=line(log,'')
    if(m.sender===-1)el.className='mine'
    const author=m.sender===-1?'Vous':people.find(p=>p.i===m.sender)?.name||'Agent'
    line(el,author+' · '+stamp(m.at)+' · '+(m.kind==='ask'?'Question':m.kind),'small')
    line(el,m.body)
   }
   if(!messages.length)line(log,'Aucun échange récent sur ce poste.')
   history=sig
   if(follow)log.scrollTop=log.scrollHeight
  }
 }
 async function refresh(){
  if(dead||pending)return
  const version=++serial
  try{
   const [r,d]=await Promise.all([read('runtime'),read('desk?agent='+id)])
   if(dead||version!==serial)return
   lastRead=Date.now()
   display(r,d)
  }catch{
   if(dead||version!==serial)return
   allowed=false
   q('b').textContent='État du relais indisponible'
   q('b').dataset.ok='false'
   q('.ocmeta').textContent='Actualise pour vérifier à nouveau.'
  }
  enable()
 }
 select.onchange=()=>{
  drafts.set(id,input.value)
  id=Number(select.value)
  input.value=drafts.get(id)||''
  history='';allowed=false;notice.textContent=''
  for(const s of ['.oclog','.ocrole','.ocruns','.ocmeta'])q(s).replaceChildren()
  q('b').textContent='Lecture du poste…'
  enable();void refresh()
 }
 reload.onclick=refresh
 input.oninput=enable
 q('form').onsubmit=async e=>{
  e.preventDefault()
  enable()
  if(dead||send.disabled)return
  pending=true;serial++;enable()
  notice.textContent='En attente de la réponse…'
  try{
   const result=await read('desk?agent='+id,{action:'ask',text:input.value.trim(),requestId:crypto.randomUUID(),requireOpenClaw:true})
   if(dead)return
   notice.textContent=result.duplicate?'Demande déjà traitée.':'Réponse enregistrée.'
   input.value='';drafts.delete(id)
  }catch(e){
   if(dead)return
   notice.textContent=({403:'Poste non autorisé.',409:'Poste occupé ou demande déjà reçue.',423:'Ville en veille.',429:'Capacité atteinte.',502:'Réponse incomplète. Consulte les échanges.',503:'Relais hors ligne.'})[e.status]||'Envoi incertain. Vérifie les échanges avant tout nouvel essai.'
  }finally{
   pending=false;allowed=false
   if(!dead){enable();void refresh()}
  }
 }
 void refresh()
 const timer=setInterval(()=>{
  if(!box.isConnected)return dispose()
  if(!document.hidden&&!pending)void refresh()
 },12000)
 function dispose(){dead=true;serial++;clearInterval(timer);box.remove()}
 return dispose
}
