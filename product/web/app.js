import {setupImport} from './blueprint.js'
const $=s=>document.querySelector(s)
const view=$('#view'),state=$('#state')
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const query=new URLSearchParams(location.search)
let city,id=query.get('id'),tab=query.get('tab')||'home',drafts=[],loading=false
const options=(rows,sel)=>rows.map(([k,v])=>'<option value="'+esc(k)+'" '+(String(sel)===String(k)?'selected':'')+'>'+esc(v)+'</option>').join('')
const api=async (payload,path='/city?id='+id)=>{
 const r=await fetch(path,payload?{method:'POST',headers:{'x-idle':'1','content-type':'application/json'},body:JSON.stringify(payload)}:{})
 const data=await r.json()
 if(!r.ok)throw Error(data.error||'Service indisponible')
 return data
}
function bind(selector,fn){
 const node=$(selector)
 if(!node)return
 const form=node.tagName==='FORM'
 node[form?'onsubmit':'onclick']=async e=>{
  e.preventDefault();if(loading)return
  loading=true;state.textContent='Traitement…'
  const button=form?e.submitter:node
  if(button)button.disabled=true
  try{await fn(form?Object.fromEntries(new FormData(node)):e);state.textContent=''}
  catch(err){state.textContent=err.message}
  finally{loading=false;if(button)button.disabled=false}
 }
}
function startCity(){
 $('#intro').innerHTML='<small>PREMIERS PAS</small><h1>À quoi servira ta ville ?</h1><p>Décris ton activité. Tu pourras ensuite choisir le modèle, composer les bureaux et attribuer leurs outils.</p>'
 view.innerHTML=`<form id="new"><h2>Créer une ville indépendante</h2>
 <details><summary>Importer une configuration de ville</summary><p class="hint">Vérifie les rôles et les consignes avant de les utiliser. Aucune connexion ni autorisation ne sera importée.</p><input type="file" accept=".json" id="blueprint"><div id="roles"></div><input class="minor" type="button" id="blank" value="Retirer la configuration"></details><p class="hint" role="status" id="selection">Ville vierge · aucun poste.</p>
 <label>Nom de la ville<input name="name" required maxlength="75" placeholder="Nom de ton entreprise ou projet"></label>
 <label>Objectif et contraintes<textarea name="goal" required maxlength="1200" placeholder="Ex. Organiser les locations de bateaux, analyser les réservations et préparer les devis."></textarea></label>
 <p class="hint">Les données restent sur cette instance locale. Tu choisiras les modèles et les outils après la création.</p><button type="submit">Créer ma ville</button></form>`
 const selection=setupImport($('#new'))
 bind('#new',async data=>{const result=await api({...data,agents:selection()},'/cities');location.assign('/?id='+result.id+'&tab=links')})
}
const protocols={
 openai:['OpenAI ou API compatible','https://api.openai.com/v1/chat/completions'],
 anthropic:['Anthropic Messages','https://api.anthropic.com/v1/messages'],
 gemini:['Gemini · base des modèles','https://generativelanguage.googleapis.com/v1beta/models'],
 get:['API JSON · GET fixe',''],mcp:['Serveur MCP · HTTP','']
}
const models=()=>city.links.filter(x=>x.category==='model')
const modelField=()=>'<label>Modèle<select required name="model">'+options(models().map(x=>[x.id,x.label+' · '+x.model]))+'</select></label>'
const tabs={home:'Accueil',links:'Connexions',team:'Équipe',tasks:'Travaux'}
async function render(next=tab){
 city=await api()
 tab=Object.hasOwn(tabs,next)?next:'home'
 history.replaceState(null,'','/?id='+id+'&tab='+tab)
 $('#intro').innerHTML='<small>ESPACE LOCAL　 /　 '+city.agents.length+' AGENTS</small><h1>'+esc(city.name)+'</h1><p>'+esc(city.goal)+'</p>'
 $('nav').innerHTML=Object.entries(tabs).map(([k,n])=>'<button class="'+(tab===k?'on':'')+'" data-page="'+k+'">'+n+'</button>').join('')+'<a href="/play?id='+id+'#archipel">Voir la ville 3D ↗</a>'
 if(tab==='home'){
  const [name,desc,page]=!models().length?['Choisir un modèle','Sélectionne un protocole et ajoute ta clé.','links']:!city.agents.length?['Constituer ton équipe','Demande une proposition au modèle ou crée tes rôles.','team']:['Confier un travail','Choisis un agent et, si nécessaire, un collègue pour la relecture.','tasks']
  view.innerHTML=`<article class="wide"><small>PROCHAINE ACTION</small><h2>${name}</h2><p>${desc}</p><button data-page="${page}">Continuer →</button></article><div class="grid"><article><h2>Activité</h2><p>${city.jobs.length} travaux récents · ${city.jobs.filter(j=>j.status==='approval').length} à valider</p><button data-page="tasks" class="minor">Ouvrir les travaux</button></article><article><h2>${city.links.length} connexions</h2><p>${models().length} modèles · ${city.links.length-models().length} sources ou serveurs MCP</p><button class="minor" data-page="links">Gérer les connexions</button></article></div>`
 view.insertAdjacentHTML('beforeend',`<details><summary>Paramètres et modèle de ville</summary><form id="profile"><label>Nom<input name="name" value="${esc(city.name)}" maxlength="75" required></label><label>Objectif<textarea name="goal" maxlength="1200" required>${esc(city.goal)}</textarea></label><button>Enregistrer</button></form><article><p>Exporter le nom, l’objectif et les fiches de poste enregistrées. Le fichier ne contient ni connexions, ni clés, ni droits, ni travaux. Relis les textes avant tout partage.</p><button id="blueprint" class="minor">Exporter en JSON</button></article></details>`)
 view.insertAdjacentHTML('afterbegin',`<article><h2>${city.sleeping?'File en veille':'File active'}</h2><p>La veille suspend les prochains travaux. Un appel en cours peut se terminer.</p><button id="sleep">${city.sleeping?'Activer la file':'Mettre en veille'}</button></article>`)
 bind('#sleep',async()=>{await api({action:'sleep',sleeping:!city.sleeping});await render('home')})
 bind('#profile',async data=>{await api({...data,action:'profile'});location.reload()})
 bind('#blueprint',async()=>{
  const preset=await api({action:'blueprint'})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(preset,null,2)],{type:'application/json'}))
  a.download='Idle-City-modele.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 })
 }else if(tab==='links')connections()
 else if(tab==='team')team()
 else tasks()
}
function connections(){
 view.innerHTML=`<div class="grid"><form id="link" autocomplete="off"><h2>Ajouter une connexion</h2>
 <label>Type<select name="protocol">${options(Object.entries(protocols).map(([k,v])=>[k,v[0]]))}</select></label>
 <label>Nom pour l’équipe<input name="label" maxlength="120" required></label>
 <label id="address">Adresse du service<input name="endpoint" type="url" required></label>
 <label id="model">Identifiant du modèle<input name="model" maxlength="160" placeholder="Identifiant exact chez le fournisseur"></label>
 <label id="auth">Authentification<select name="auth"><option value="bearer">Bearer</option><option value="api-key">X-API-Key</option></select></label>
 <label>Clé ou jeton si nécessaire<input name="key" type="password" autocomplete="new-password"></label>
 <p class="hint" id="info"></p><button>Enregistrer</button></form>
 <div><h2>Connexions de la ville</h2>${city.links.map(l=>`<article><span class="tag">${esc(protocols[l.protocol][0])}</span><h3>${esc(l.label)}</h3><small>${esc(l.endpoint)}</small>
 <p>${l.category==='model'?esc(l.model):l.tools.length+' outil(s) disponible(s)'}</p>
 ${l.tools.map(t=>'<details><summary>'+esc(t.name)+'</summary>'+esc(t.description)+'<pre>'+esc(JSON.stringify(t.inputSchema,null,2))+'</pre></details>').join('')}
 ${l.protocol==='mcp'?`<details><summary>OpenClaw · MCP</summary><p class="hint">Teste le catalogue par un relais temporaire en lecture seule. Aucun appel d’outil. Le profil à exporter vise directement le service et ne modifie pas ton installation.</p><button class="minor" id="verify-${l.id}">Vérifier la connexion</button> <button class="minor" id="profile-${l.id}">Afficher le profil</button><p role="status" id="result-${l.id}"></p><pre hidden id="config-${l.id}"></pre></details>`:''}
 <button class="danger" data-remove="${l.id}">Déconnecter</button></article>`).join('')||'<p>Aucune connexion enregistrée.</p>'}<button data-page="team" class="minor">Configurer les agents →</button></div></div>`
 for(const l of city.links.filter(x=>x.protocol==='mcp')){
  const out=$('#result-'+l.id)
  bind('#verify-'+l.id,async()=>{
   out.textContent='Vérification en cours…'
   try{
    const r=await api({action:'ocVerify',id:l.id})
    out.textContent=(r.verified?'OpenClaw a détecté le catalogue MCP.':'Catalogue MCP lu. OpenClaw non testé. Définir IDLE_OPENCLAW_CLI sur le serveur puis redémarrer.')+' '+r.names.length+' outil(s) · '+r.names.join(', ')+(r.changed?' Catalogue modifié. Vérifie les droits avant de reconnecter le service.':'')
   }catch(e){out.textContent=e.message}
  })
  bind('#profile-'+l.id,async()=>{
   const r=await api({action:'ocProfile',id:l.id})
   const node=$('#config-'+l.id)
   node.hidden=false
   node.textContent=JSON.stringify(r.config,null,2)
   out.textContent=(r.variable?'Définis '+r.variable+' dans l’environnement OpenClaw avec ton jeton. ':'')+'Fusionne ce fragment dans openclaw.json. Les permissions Idle ne sont pas transférées.'
  })
 }
 const el=$('#link').elements
 el.protocol.onchange=()=>{
  const k=el.protocol.value,isModel=!['get','mcp'].includes(k)
  el.endpoint.value=protocols[k][1];el.model.required=isModel
  $('#model').style.display=isModel?'block':'none';$('#auth').style.display=isModel?'none':'block'
  el.key.value=''
  $('#info').textContent=isModel?'La clé est chiffrée sur le serveur local. Le modèle sera appelé lors de la première demande.':'Utilise une adresse de confiance sans paramètres. Le catalogue MCP est lu à l’enregistrement. Chaque utilisation d’outil exige ta confirmation.'
 }
 el.protocol.onchange()
 bind('#link',async data=>{await api({...data,action:'connect'});el.key.value='';await render()})
}
function team(){
 view.innerHTML=`<div class="grid"><div>${models().length?`<form id="plan"><h2>Proposer une équipe</h2>${modelField()}<p class="hint">Transmet le nom et l’objectif au modèle choisi. Les propositions ne reçoivent aucun droit.</p><button>Générer des rôles</button></form>`:''}<div id="drafts"></div><form id="agent"><h2>Fiche de poste</h2>
 <input type="hidden" name="i"><label>Nom<input name="name" required maxlength="60"></label>
 <label>Bureau<input name="office" required maxlength="60"></label>
 <label>Rôle et limites<textarea name="mission" required maxlength="1800"></textarea></label>
 <fieldset><legend>Outils autorisés</legend>${city.links.flatMap(l=>l.tools.map(t=>'<label><input type="checkbox" name="permit" value="'+esc(JSON.stringify({id:l.id,name:t.name}))+'">'+esc(l.label)+' · '+esc(t.name)+'</label>')).join('')||'Aucun outil configuré.'}</fieldset>
 <button>Enregistrer le poste</button></form></div><div><h2>Agents de la ville</h2>
 ${city.agents.map(a=>`<article><small>${esc(a.office)}</small><h3>${esc(a.name)}</h3><p>${esc(a.mission)}</p><button data-agent="${a.i}" class="minor">Modifier</button></article>`).join('')||'<p>Aucun poste créé.</p>'}<button data-page="tasks">Passer aux travaux →</button></div></div>`
 const show=()=>$('#drafts').innerHTML=drafts.map((a,i)=>'<article><b>'+esc(a.name)+' · '+esc(a.office)+'</b><p>'+esc(a.mission)+'</p><button class="minor" data-draft="'+i+'">Préremplir le poste</button></article>').join('')
 show()
 bind('#plan',async d=>{drafts=(await api({...d,action:'suggest'})).agents;show()})
 bind('#agent',async d=>{
  await api({action:'agent',name:d.name,office:d.office,mission:d.mission,i:Number(d.i),permissions:new FormData($('#agent')).getAll('permit').map(x=>JSON.parse(x))})
  drafts=drafts.filter(a=>a.name!==d.name)
  await render()
 })
}
function fill(a){
 const form=$('#agent')
 for(const k of ['name','office','mission','i'])form.elements[k].value=a[k]??''
 for(const cb of form.querySelectorAll('[name=permit]'))cb.checked=a.permissions?.some(p=>JSON.stringify(p)===cb.value)||false
 form.scrollIntoView({behavior:'smooth',block:'center'})
}
const status={queued:'En attente',running:'Réflexion',approval:'Accord requis',approved:'Autorisé',calling:'Appel en cours',synthesis:'Synthèse',review:'À relire',reviewing:'Relecture',done:'Terminé',failed:'Échec',cancelled:'Annulé',uncertain:'À vérifier',interrupted:'Interrompu'}
function historyList(){
 $('#jobs').innerHTML=city.jobs.map(j=>{
 const p=j.proposal
 return `<article><span class="tag">${status[j.status]}</span>　${esc(city.agents.find(a=>a.i===j.agent)?.name)}<p>${esc(j.task)}</p>
 ${p?'<details '+(j.status==='approval'?'open':'')+'><summary>'+esc(p.label)+' · '+esc(p.name)+'</summary><small>'+esc(p.endpoint)+'</small><pre>'+esc(JSON.stringify(p.args,null,2))+'</pre></details>':''}
 ${j.status==='approval'?'<p>Cette action peut modifier le service externe. La réponse sera envoyée au modèle choisi. Vérifie la cible et les paramètres.</p><button data-ok="'+j.id+'">Autoriser une fois</button> ':''}
 ${['approval','approved','queued','synthesis','review'].includes(j.status)?'<button class="danger" data-cancel="'+j.id+'">Annuler</button>':''}
 ${j.proof?'<details><summary>Preuve d’exécution</summary><pre>'+esc(JSON.stringify(j.proof,null,2))+'</pre></details>':''}
 ${j.observation?'<details><summary>Observation</summary><pre>'+esc(j.observation)+'</pre></details>':''}
 ${j.result?'<pre>'+esc(j.result)+'</pre>':''}${j.review?'<b>Relecture · '+esc(city.agents.find(a=>a.i===j.reviewer)?.name)+'</b><pre>'+esc(j.review)+'</pre>':''}
 ${j.error?'<p class="error">'+esc(j.error)+'</p>':''}</article>`
 }).join('')||'Aucun travail confié.'
}
function tasks(){
 const agents=city.agents.map(a=>[a.i,a.name+' · '+a.office])
 view.innerHTML=`<div class="grid"><div>${agents.length&&models().length?`<form id="submit"><h2>Nouveau travail</h2>${modelField()}<label>Responsable<select name="agent">${options(agents,query.get('agent'))}</select></label><label>Relecture<select name="reviewer"><option value="">Sans relecture</option>${options(agents)}</select></label><label>Demande<textarea name="task" required maxlength="4000"></textarea></label><button>Confier le travail</button></form>`:'<article>Configure au moins un modèle et un agent.</article>'}</div><div><h2>Travaux récents</h2><div id="jobs"></div></div></div>`
 historyList()
 let submission
 bind('#submit',async d=>{
  const key=JSON.stringify(d)
  if(submission?.key!==key)submission={id:crypto.randomUUID(),key}
  await api({...d,id:submission.id,agent:Number(d.agent),reviewer:Number(d.reviewer),action:'submit'})
  submission=null;await render()
 })
}
document.addEventListener('click',async e=>{
 const d=e.target.dataset
 if(loading)return
 try{
 if(d.page){state.textContent='';await render(d.page)}
 if(d.draft)fill(drafts[+d.draft])
 if(d.agent)fill(city.agents.find(a=>a.i===+d.agent))
 if(d.remove&&confirm('Déconnecter ce service et retirer son accès aux agents ?')){await api({action:'disconnect',id:d.remove});await render()}
 if(d.ok||d.cancel){const j=city.jobs.find(j=>j.id===(d.ok||d.cancel));await api({action:d.ok?'approve':'cancel',id:j.id,ticket:j.proposal?.ticket});await render()}
 }catch(err){state.textContent=err.message}
})
async function start(){
 const list=await api(null,'/cities')
 if(!id&&!query.has('new'))id=list[0]?.id
 $('#switch').innerHTML=options([['','Mes villes'],...list.map(x=>[x.id,x.name])],id)
 $('#switch').onchange=e=>location.assign(e.target.value?'/?id='+e.target.value:'/?new')
 if(!id)return startCity()
 await render()
 setInterval(async()=>{
  if(tab!=='tasks'||loading)return
  try{
   const fresh=await api()
   if(tab==='tasks'&&JSON.stringify(fresh.jobs)!==JSON.stringify(city.jobs)){city=fresh;historyList()}
  }catch(e){state.textContent=e.message}
 },2200)
}
start().catch(e=>state.textContent=e.message)
