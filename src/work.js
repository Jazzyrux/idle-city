const main=document.querySelector('main')
main.innerHTML=`<header><a href="/">← Ville</a>　 /　 BUREAUX</header>
<h1>Analyses</h1><p id="service">Lecture de la file des bureaux…</p>
<form><label>Source<select name="kind"><option value="health">Santé · Italie</option><option value="companies">Entreprises · répertoire local</option></select></label>
<label><span id="scope">Région ISTAT · de 01 à 20</span><input name="scope" maxlength="90" placeholder="Toutes les régions"></label>
<label id="mode"><span><input name="ai" type="checkbox"> Décision et synthèse IA locales</span><input name="goal" maxlength="240" disabled placeholder="Ex. Prioriser les communes"></label>
<button disabled>Lancer l’analyse</button></form>
<div role="status" id="issue"></div><h2>File de travail</h2><section></section>`
const $=q=>main.querySelector(q),form=$('form'),fields=form.elements
const labels={done:'Livrée',running:'En cours',queued:'En attente',blocked:'Bloquée',cancelled:'Annulée'}
const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
fields.kind.onchange=()=>{
 const local=fields.kind.value==='companies'
 $('#scope').textContent=local?'Nom, pays ou identifiant':'Région ISTAT · de 01 à 20'
 fields.scope.placeholder=local?'Toutes les entreprises':'Toutes les régions'
 fields.scope.value=''
 fields.goal.placeholder=local?'Ex. Prioriser les entités':'Ex. Prioriser les communes'
}
fields.ai.onchange=()=>fields.goal.disabled=!fields.ai.checked
let version='',pending=false,last=0
async function refresh(){
 const stamp=++last
 try{
  const r=await fetch('/api/work',{cache:'no-store'})
  if(!r.ok)throw Error()
  const data=await r.json()
  if(stamp!==last)return
  $('#service').textContent=data.runner?'Quatre agents distincts · calcul et vérification indépendants · '+(data.ai?'modèle local disponible':'mode déterministe'):'Exécution indisponible sur cette instance'
  fields.ai.disabled=!data.ai
  if(!data.ai){fields.ai.checked=false;fields.ai.onchange()}
  $('form button').disabled=!data.runner||pending
  const next=JSON.stringify(data.items)
  if(next===version)return
  version=next
  const opened=new Set([...main.querySelectorAll('details[open]')].map(d=>d.id))
  $('section').innerHTML=data.items.map(w=>{
   const h=w.history,proof=h[0]?.proof,done=w.status==='done'
   const actions=w.status==='blocked'?'<button data-op="resume">Reprendre</button><button data-op="restart">Recalculer depuis le début</button>':''
   const table=done?`<h3>En tête · ${escape(h[0].metric)}</h3><p>${escape(h[3].summary)}</p>
   ${h[3].note?'<p>Commentaire IA à vérifier · '+escape(h[3].note)+'</p>':w.ai?'<p>Synthèse libre écartée. Le tableau vérifié fait foi.</p>':''}
   <details id="raw-${w.id}"><summary>Tableau vérifié · ${h[2].groups} zones</summary>
   <div class="table"><table><thead><tr><th>Zone</th>${proof.vocabulary.map(t=>'<th>'+escape(t)+'</th>').join('')}</tr></thead>
   <tbody>${h[1].table.map(row=>'<tr>'+row.map(cell=>'<td>'+escape(cell)+'</td>').join('')+'</tr>').join('')}</tbody></table></div>
   <p>${escape(proof.source)} · ${h[0].size} lignes retenues${proof.excluded!=null?' · '+proof.excluded+' exclusions sur le fichier entier':''}</p><code>SHA-256 · ${proof.digest}</code></details>`:''
   return `<article data-id="${w.id}"><small>${new Date(w.created).toLocaleString('fr-FR')} · ${w.ai?'IA locale':'Règles'} · ${labels[w.status]}</small>
   <h2>${w.kind==='health'?'Santé · Italie':'Entreprises'} · ${escape(w.query)||'Ensemble'}</h2>
   ${w.goal?'<p>'+escape(w.goal)+'</p>':''}
   <ol>${data.phases.map((phase,i)=>'<li class="'+(h[i]?'ok':i===w.step?'now':'')+'">'+phase+'<br><b>'+escape(h[i]?.name||'—')+'</b></li>').join('')}</ol>
   ${w.issue?'<p class="error">'+escape(w.issue)+'</p>':''}${table}
   <footer>${actions}${!done&&w.status!=='cancelled'?'<button data-op="cancel">Annuler</button>':''}
   <a href="/api/work?id=${w.id}">Exporter le journal JSON ↓</a></footer></article>`
  }).join('')||'<p>Aucune analyse enregistrée. La consultation de cette page ne lance aucun travail.</p>'
  for(const d of main.querySelectorAll('details'))d.open=opened.has(d.id)
 }catch{$('#service').textContent='File inaccessible · nouvelle lecture dans quelques secondes';$('form button').disabled=true}
}
let submission=null
async function send(data){
 if(pending)return
 pending=true;$('form button').disabled=true;$('#issue').textContent=''
 try{
  const r=await fetch('/api/work',{method:'POST',headers:{'x-city':'1','content-type':'application/json'},body:JSON.stringify(data)})
  if(!r.ok)throw Error((await r.json()).message)
  if(data.action==='submit')submission=null
 }catch(e){$('#issue').textContent=e.message}
 finally{pending=false;await refresh()}
}
form.onsubmit=e=>{
 e.preventDefault()
 const payload={action:'submit',query:fields.scope.value,kind:fields.kind.value,ai:fields.ai.checked,goal:fields.goal.value}
 const key=JSON.stringify(payload)
 if(submission?.key!==key)submission={key,id:crypto.randomUUID()}
 send({...payload,id:submission.id})
}
$('section').onclick=e=>{if(e.target.dataset.op)send({action:e.target.dataset.op,id:e.target.closest('article').dataset.id})}
refresh();setInterval(()=>{if(!document.hidden&&!pending)refresh()},2200)
