export function mount(root,sources){
 root.innerHTML='<details open><summary>Relevés de la ville</summary><p>Chaque collecte lit la requête prédéfinie de la source. Les 20 dernières versions sont conservées par requête. Un relevé identique au précédent ne crée aucune version.</p><select aria-label="Source"></select><input maxlength="80" aria-label="Nom à rechercher" placeholder="Nom de société facultatif · 10 résultats maximum"> <button>Collecter</button> <select aria-label="Version"></select><p role="status"></p><div></div></details><details><summary>Répertoire des entreprises · 80 requêtes récentes</summary><input type="search" placeholder="Nom, pays ou identifiant"><button>Rechercher dans les relevés</button><section></section></details>'
 const [source,version]=root.querySelectorAll('select'),collect=root.querySelector('button'),status=root.querySelector('p[role]'),view=root.querySelector('div'),term=root.querySelector('input')
 const directory=root.querySelector('section'),findCompany=directory.previousElementSibling
 findCompany.onclick=async()=>{
  findCompany.disabled=true
  try{
   const r=await fetch('/api/observatory?directory=1&q='+encodeURIComponent(findCompany.previousElementSibling.value))
   const rows=await r.json()
   directory.textContent=rows.length?'':'Aucune entreprise identifiée dans les relevés récents.'
   for(const row of rows){
    const card=document.createElement('article')
    card.textContent=[row.name,row.key,row.country].filter(Boolean).join(' · ')
    for(const e of row.evidence){
     const small=document.createElement('small'),link=document.createElement('a')
     link.href=e.endpoint;link.target='_blank';link.rel='noreferrer';link.textContent=e.source
     small.append(link,' · '+e.name+' · '+date(e)+' · '+(e.licence||'Licence inconnue'));small.title='SHA-256 '+e.digest;card.append(small)
    }
    directory.append(card)
   }
  }catch{directory.textContent='Répertoire indisponible.'}finally{findCompany.disabled=false}
 }
 for(const x of sources.filter(x=>x.kind==='api'&&x.probeUrl?.startsWith('https://')))source.add(new Option(x.label,x.id))
 const date=v=>new Date(v.at).toLocaleString('fr-FR')+' · n° '+v.id
 async function load(post=false,id=''){
  term.disabled=source.disabled=version.disabled=collect.disabled=true
  status.textContent=post?'Collecte en cours…':'Lecture des relevés…'
  try{
   const url='/api/observatory?'+new URLSearchParams({source:source.value,version:id,term:term.value.trim()})
   const response=await fetch(url,post?{method:'POST',headers:{'x-city':'1'}}:{})
   if(!response.ok)throw Error()
   const x=await response.json()
   version.replaceChildren()
   view.replaceChildren()
   for(const v of x.history)version.add(new Option(date(v),v.id))
   if(!x.version){status.textContent='Aucun relevé local pour cette source.';return}
   version.value=x.version.id
   status.textContent=(x.collection?.reused?'Relevé inchangé · ':'')+(x.previous?x.changes.length+' différences avec le relevé n° '+x.previous.id:'Premier relevé conservé')+' · '+(x.version.licence||'Licence à vérifier')
   const info=document.createElement('small'),pre=document.createElement('pre'),download=document.createElement('button'),find=document.createElement('input')
   info.textContent=x.version.endpoint+' · SHA-256 '+x.version.digest
   info.style.overflowWrap='anywhere'
   download.textContent='Exporter ce relevé JSON'
   download.onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify({version:x.version,data:x.data,changes:x.changes},null,2)],{type:'application/json'}))
    a.download=source.value+'-'+x.version.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
   }
   find.placeholder='Filtrer les lignes du relevé et des différences'
   pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;background:#081924;padding:12px'
   const lines=JSON.stringify({différences:x.changes,données:x.data},null,2).split('\n')
   find.oninput=()=>pre.textContent=lines.filter(l=>l.toLowerCase().includes(find.value.toLowerCase())).slice(0,500).join('\n').slice(0,30000)||'Aucune ligne'
   find.oninput()
   view.append(info,download,find,pre)
  }catch{status.textContent='Lecture ou collecte impossible. Les relevés précédents sont conservés.'}
  finally{term.disabled=source.disabled=collect.disabled=false;version.disabled=!version.length}
 }
 collect.onclick=()=>load(true)
 term.oninput=()=>{view.replaceChildren();version.replaceChildren();version.disabled=true;status.textContent='Entrée pour lire les archives de ce nom. Collecter interroge la source.'}
 term.onkeydown=e=>{if(e.key==='Enter')load()}
 source.onchange=()=>{term.hidden=!['gleif','annuaire','prh','brreg'].includes(source.value);term.value='';view.replaceChildren();version.replaceChildren();load()}
 version.onchange=()=>load(false,version.value)
 load()
}
