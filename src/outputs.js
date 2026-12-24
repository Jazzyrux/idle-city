const main=document.querySelector('main'),api='/api/staff/outputs',num=n=>Number(n||0).toLocaleString('fr-FR')
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const date=x=>x?new Date(x).toLocaleString('fr-FR'):''
const proof=x=>'<pre>'+esc(JSON.stringify(x,null,2))+'</pre>'
const tabs=['Journal','Santé','Catalogue','Modules','Calculs']
let data,tab=0,page=0,query='',serial=0,filter=''
async function get(path=''){
 const r=await fetch(api+path,{cache:'no-store'})
 if(!r.ok)throw Error()
 return r.json()
}
async function refresh(force=false){
 try{
  const next=await get()
  if(force||!data||data.cycle!==next.cycle){
   data=next
   main.innerHTML='<header><a href="/">← ATLAS · Ville</a><button id="refresh">Actualiser</button></header><h1>Productions des agents</h1><div class="row"><time>Cycle '+data.cycle+' · '+date(data.at)+'</time><span class="alert">'+num(data.errors)+' incident(s) au dernier cycle</span></div><section>'+[[1,data.totalHealth,'Lignes santé'],[2,data.total,'Notices'],[3,data.modules.length,'Modules actifs']].map(([id,n,t])=>'<button data-tab="'+id+'"><strong>'+num(n)+'</strong>'+t+'</button>').join('')+'</section><nav>'+tabs.map((t,i)=>'<button data-tab="'+i+'">'+t+'</button>').join('')+'</nav><div id="body"></div>'
   render()
  }
  main.querySelector('#refresh').textContent='Actualiser'
 }catch{if(!data)main.innerHTML='<button id="refresh">Réessayer la lecture</button>';else main.querySelector('#refresh').textContent='Hors ligne · Réessayer'}
}
function render(){
 const box=document.querySelector('#body'),id=++serial
 main.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.tab===tab))
 if(tab===0){
  const rows=data.history.flatMap(h=>h.audit.map(a=>({...a,cycle:h.cycle,at:h.at})))
  const agents=[...new Set(rows.map(a=>a.agent).filter(Boolean))]
  box.innerHTML='<div class="row"><small>Décisions et preuves des 60 derniers cycles</small><select aria-label="Agent"><option value="">Tous les agents</option>'+agents.map(a=>'<option '+(filter===a?'selected':'')+'>'+esc(a)+'</option>').join('')+'</select></div>'+ (rows.filter(a=>!filter||filter===a.agent).map(a=>'<article><div class="row"><small>#'+a.cycle+' · '+date(a.at)+' · '+esc(a.agent)+'</small><b class="'+(a.decision==='Validé'?'':'alert')+'">'+esc(a.decision)+'</b></div><h2>'+esc(a.lot)+'</h2><p>'+esc(a.preuve||a.motif)+'</p>'+(a.preuve&&a.motif?'<small>'+esc(a.motif)+'</small>':'')+'<p><a href="'+api+'?cycle='+a.cycle+'">Télécharger la preuve du cycle ↓</a></p></article>').join('')||'<p>Aucune décision dans cette sélection.</p>')
  box.querySelector('select').onchange=e=>{filter=e.target.value;render()}
 }else if(tab===1){
  box.innerHTML='<h2>Communes observées sans pharmacie</h2><p>Registre italien du 16 décembre 2026. Sont comptées les communes avec une parapharmacie et aucune pharmacie dans le fichier. Les communes absentes du registre restent inconnues. '+num(data.coverage.excluded)+' lignes sans rattachement ont été écartées.</p>'+Object.entries(data.coverage.regions).sort().map(([r,v])=>'<details><summary>ISTAT '+esc(r)+' · '+num(v.value)+' sur '+num(v.groups)+' communes observées</summary><p>'+esc(v.towns.join(', ')||'Aucune')+'</p></details>').join('')+'<div class="row"><h2>Résultats par région ISTAT</h2><a download href="/data/it-health.json">Données source ↓</a></div><div class="scroll"><table><tr><th>Région</th><th>Pharmacies</th><th>Parapharmacies</th><th>Communes</th><th>Lignes</th></tr>'+Object.entries(data.health||{}).sort().map(([r,v])=>'<tr><td>'+esc(r)+'</td>'+[...v,v[0]+v[1]].map(n=>'<td>'+num(n)+'</td>').join('')+'</tr>').join('')+'</table></div>'
 }else if(tab===2){
  box.innerHTML='<form class="row"><input aria-label="Recherche" placeholder="Titre, éditeur ou identifiant" maxlength="120" value="'+esc(query)+'"><button>Rechercher</button></form><p><small>Les notices décrivent les sources. Les fichiers liés sont hébergés par leurs éditeurs.</small></p><div id="results">Chargement…</div>'
  box.querySelector('form').onsubmit=e=>{e.preventDefault();query=box.querySelector('input').value;page=0;render()}
  const target=box.querySelector('#results')
  get('?docs=1&page='+page+'&q='+encodeURIComponent(query)).then(d=>{
   if(serial!==id)return
   target.innerHTML='<div class="row"><button id="prev" '+(!page?'disabled':'')+'>←</button>'+num(d.count)+' notices · page '+(page+1)+' / '+Math.max(1,Math.ceil(d.count/50))+'<button id="next" '+((page+1)*50>=d.count?'disabled':'')+'>→</button></div>'+d.items.map(x=>'<article><b>'+esc(x.title)+'</b><p>'+esc(x.publisher)+' · '+esc(x.licence||'Licence non précisée')+'</p><small>'+esc(x.id)+'</small><p>'+x.links.filter(l=>/^https:\/\//.test(l[0])).map(([url,f])=>'<a rel="noopener noreferrer" target="_blank" href="'+esc(url)+'">'+esc(f||'Source')+' ↗</a>').join(' · ')+'</p></article>').join('')
   target.querySelector('#prev').onclick=()=>{page--;render()}
   target.querySelector('#next').onclick=()=>{page++;render()}
  }).catch(()=>target.textContent='Lecture impossible. Réessaie la recherche.')
 }else if(tab===3){
  box.innerHTML='<h2>Modules actifs</h2>'+data.modules.map(m=>'<article><b>'+esc(m.name)+'</b> · '+esc(m.author)+' <a href="/api/staff/modules?format=js&id='+encodeURIComponent(m.id)+'">Code ↓</a></article>').join('')+'<h2>Dernières exécutions</h2>'+(data.runs.map(r=>'<article><div class="row"><b>'+esc(r.module_id)+' · #'+r.cycle+' · '+num(r.n)+' lignes</b><a href="'+api+'?run='+r.cycle+'&module='+encodeURIComponent(r.module_id)+'">Résultats JSON ↓</a></div><details><summary>Preuve et paramètres</summary>'+proof(r.proof)+'</details></article>').join('')||'Aucune exécution enregistrée.')
 }else box.innerHTML=data.outputs.map((x,i)=>'<details '+(!i?'open':'')+'><summary>'+esc(x.measure==='zero'?'Communes observées sans pharmacie':x.id||'Calcul')+' · Région '+esc(x.region)+' · '+esc(x.value)+'</summary>'+proof(x)+'</details>').join('')||'Aucun calcul enregistré.'
}
main.onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='refresh')refresh(true);if(b.dataset.tab){tab=+b.dataset.tab;render()}}
refresh()
setInterval(()=>{if(!document.hidden)refresh()},30000)
