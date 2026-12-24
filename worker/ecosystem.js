const profiles=JSON.parse(files['/data/profiles.json'])
const builtins={
 modules:'Construire et exploiter les connecteurs et modules',
 certify:'Vérifier séparément les extensions avant activation',
 catalog:'Importer les métadonnées de la page CKAN suivante',
 health:'Agréger les activités et communes ISTAT',
 notices:'Profiler un échantillon des dernières notices en base',
 inventory:'Inventorier les compétences, outils et disponibilités',
 recruit:'Enregistrer un profil spécialisé sans privilèges administratifs',
 build:'Composer une recette statistique déclarative',
 test:'Recouper une recette par une seconde implémentation',
 review:'Contrôler la livraison et demander une reprise',
 delegate:'Choisir les intervenants éligibles'
}
function roster(old,cycle){
 const extra=Object.keys(profiles).filter(n=>!officeStaff.some(a=>a.name===n)).map(name=>({name,office:'ressources'}))
 const roles=[...officeStaff,...extra,...(old.eco?.people||[]),{name:'Atelier modules',office:'développement',mission:'Développer et maintenir des connecteurs',rights:['modules']},{name:'Certification',office:'contrôle',mission:'Vérifier les extensions avant mise en service',rights:['certify']}]
 const order=new Map((old.agents||[]).map(a=>[a.name,a.i]))
 roles.sort((a,b)=>(order.get(a.name)??Infinity)-(order.get(b.name)??Infinity))
 return roles.map((role,i)=>{
  const prev=old.agents?.[i]||{}
  const [mission,...rights]=Object.hasOwn(profiles,role.name)?profiles[role.name]:[role.mission,...(role.rights||[])]
  rights.push(...(old.eco?.grants?.[i]||[]))
  return {...role,i,mission,rights,skills:role.skills||[mission],at:Date.now(),state:'idle',note:'Disponible',calls:[],memory:prev.memory||[],last:prev.last||0,passes:prev.passes||0,strikes:prev.strikes||0}
 })
}
function contractOK(t){
 if((zeroPharmacyIntent(t?.name)||t?.measure==='zero')&&!zeroPharmacySpec(t))return false
 return !!t?.contract&&['activity','group','measure','threshold'].every(k=>t[k]===t.contract[k])
}
function staffView(s){
 if(!s?.eco)return s
 normalizePharmacies(s.eco)
 for(const t of s.eco.tools)if(!contractOK(t)){
  t.suspended=true
  for(const a of s.agents)a.rights=a.rights?.filter(k=>k!==t.id)
  if(!t.replacedBy)s.eco.pending??={phase:'Contrat de mesure',reason:'Recette suspendue · spécification à vérifier'}
 }
 return s
}
function freshEco(old){
 normalizePharmacies(old)
 return {grants:old?.grants||{},people:old?.people||[],tools:old?.tools||[],log:old?.log||[],outputs:old?.outputs||[],pending:old?.pending||null,library:builtins}
}
function label(v){
 if(typeof v!=='string')return ''
 return v.replace(/[^\p{L}\p{N} '’_-]/gu,'').trim().slice(0,62)
}
function recipeOf(x){
 const name=label(x.name)
 const activity=String(x.activity)
 const group=String(x.group)
 const measure=String(x.measure)
 const threshold=Number(x.threshold??1)
 if((zeroPharmacyIntent(name)||measure==='zero')&&!zeroPharmacySpec({measure,group,activity,threshold}))throw Error('Mesure sans pharmacie incompatible')
 if(!name||!['0','1','all'].includes(activity)||!['town','activity'].includes(group)||!['groups','max','min','mean','sum','zero'].includes(measure)||!Number.isInteger(threshold)||threshold<1||threshold>50)throw Error('Recette invalide')
 return {name,activity,group,measure,threshold}
}
function compute(t,rows){
 if(zeroPharmacySpec(t))return countUnserved(rows)
 const counts=new Map()
 for(const [k,,c] of rows){
  if(t.activity!=='all'&&String(k)!==t.activity)continue
  const g=t.group==='town'?c:k
  counts.set(g,(counts.get(g)||0)+1)
 }
 const bins=[...counts.values()].filter(n=>n>=t.threshold)
 if(!bins.length)throw Error('Échantillon vide')
 const sum=bins.reduce((a,b)=>a+b)
 return {groups:bins.length,value:{groups:bins.length,max:Math.max(...bins),min:Math.min(...bins),mean:sum/bins.length,sum}[t.measure]}
}
async function useRecipe(t,region,a,tester,ctx){
 const {raw,codes,db,call,fail}=ctx
 if(!contractOK(t))fail("Contrat de mesure absent ou divergent")
 if(!codes.includes(region))fail('Code ISTAT inconnu')
 const rows=raw.filter(([k,r,c])=>r===region&&[0,1].includes(k)&&/^\d{6}$/.test(c))
 const out=await call(a,t.id,{region,recipe:t},()=>compute(t,rows))
 const op={groups:'COUNT',max:'MAX',min:'MIN',mean:'AVG',sum:'SUM'}[t.measure]
 if(!op&&!zeroPharmacySpec(t))fail('Opérateur interdit')
 const ref=await call(tester,'Contre-calcul SQL',{id:t.id,region},async()=>zeroPharmacySpec(t)?sql(db,
  "SELECT COUNT(*) AS groups,COUNT(*) FILTER(WHERE n=0) AS value FROM (SELECT SUM(json_extract(value,'$[0]')=0) n FROM json_each(?) GROUP BY json_extract(value,'$[2]'))",JSON.stringify(rows)).first():sql(db,
  "SELECT COUNT(*) AS groups,"+op+"(n) AS value FROM (SELECT COUNT(*) n FROM json_each(?) WHERE ?='all' OR CAST(json_extract(value,'$[0]') AS TEXT)=? GROUP BY json_extract(value,?) HAVING COUNT(*)>=?)",
  JSON.stringify(rows),t.activity,t.activity,t.group==='town'?'$[2]':'$[0]',t.threshold).first())
 if(!ref||ref.groups!==out.groups||ref.value!==out.value)fail('Écart au contre-calcul')
 return {id:t.id,region,...out,source:'it-health.json',rows:rows.length,author:a.i,tester:tester.i,cycle:ctx.cycle}
}
async function develop(ctx){
 const {agents,s,cycle,call,fail,live,codes,available,old}=ctx
 const eco=s.eco
 const byRight=r=>agents.filter(a=>a.rights.includes(r))
 const hr=byRight('inventory')[0],recruiter=byRight('recruit')[0]
 const reviewer=byRight('review')[0]
 const repair=eco.tools.find(t=>!contractOK(t)&&!t.replacedBy)
 const specialist=repair&&eco.people.find(p=>p.rights.includes(repair.id))
 const demand=eco.pending
 const checkpoint=demand?.checkpoint||{}
 const begin=(a,n)=>{a.at=Date.now();a.last=cycle;a.state='working';a.note=n}
 const finish=(a,n,proof)=>{a.note=n;a.state='ok';a.passes++;a.proof=proof;a.end=Date.now()}
 const log=(event,detail)=>{eco.log=[{cycle,event,detail},...eco.log].slice(0,32)}
 const ask=(a,prompt)=>decide(a,prompt,call,fail)
 const catalog=agents.map(a=>({i:a.i,skills:a.skills,rights:a.rights,available:a.state==='idle',last:a.last,passes:a.passes}))
 const library=eco.tools.map(t=>[t.id,t.name,t.activity,t.group,t.measure,t.threshold])
 let participants=[hr],phase='Inventaire',request=demand?.request
 const involve=(a,n)=>{if(!a)fail('Compétence indisponible');participants.push(a);begin(a,n);return a}
 const leastBusy=r=>byRight(r).filter(a=>a.rights.length===1).sort((a,b)=>a.last-b.last||a.passes-b.passes)[0]
 try{
  begin(hr,phase)
  eco.inventory=await call(hr,'Registre · compétences et disponibilité',{},()=>({cycle,agents:catalog,tools:[...Object.keys(builtins),...eco.tools.map(t=>t.id)],skills:[...new Set(catalog.flatMap(x=>x.skills))]}),x=>({agents:x.agents.length,skills:x.skills.length,tools:x.tools.length}))
  await live()
  const prompt='Responsable des effectifs. Mandat statistique italien existant : exploiter des lignes publiques de pharmacies et parapharmacies par commune et région. Compétences présentes '+JSON.stringify(catalog.map(a=>a.skills[0]))+'. Les outils standards ne font que les totaux et les communes distinctes. Recettes disponibles '+JSON.stringify(library)+'. Nomme une compétence manquante en indiquant dans skill UNE mesure exacte et le regroupement, par exemple maximum de pharmacies par commune ou moyenne de lignes par commune. Données strictement disponibles : type d’activité, code région, code commune. Aucune population, surface, distance ou coordonnée. Ne demande ni densités, ni ratios, ni données absentes. Seules mesures réalisables : nombre de groupes, maximum, minimum, somme, moyenne des nombres de lignes par commune ou activité, avec seuil facultatif. Évalue séparément l’existence d’un spécialiste qualifié pour porter la mesure et l’existence de sa recette. Si les deux manquent, choisis both. Décide de réutiliser les moyens existants (reuse), créer un outil (build), recruter pour une recette existante (recruit), ou combler les deux lacunes (both). Ne duplique rien. Si le besoin est couvert, choisis reuse. Réponds {"action":"both|build|recruit|reuse","skill":"spécialité courte","tool":"identifiant existant si nécessaire","note":"diagnostic"}.'
  const specification=' Si action est différente de reuse, spécifie aussi dans le JSON quatre champs à la racine : activity (chaîne "0" pharmacies seules, "1" parapharmacies seules, "all" ensemble), group (town ou activity), measure (groups, max, min, mean, sum, zero pour les communes observées sans pharmacie avec activity 0, group town et threshold 1), threshold (1 par défaut, ne relève le seuil que si le besoin le précise).'
  const correction=repair?'Responsable des effectifs. Rétablis le contrat de la mission suivante : '+(specialist?.mission||repair.name)+'. Donne exactement action build, skill reprenant la mission, note et les paramètres. Ne change pas la population demandée.':''
  const original=specialist?.mission||''
  const target=/\bpharmacies?\b/i.test(original)&&!/parapharmacie/i.test(original)?'0':/parapharmacie/i.test(original)&&!/\bpharmacies?\b/i.test(original)?'1':null
  if(repair&&target&&request?.contract?.activity!==target){request=null;delete checkpoint.design;delete checkpoint.choice}
  const x=request||await ask(hr,(correction||prompt)+specification+(target?' Population exclusive imposée par le mandat : activity = '+target+'. Aucun seuil additionnel.':''))
  if(repair&&x.action!=='build')fail('Correction de contrat requise')
  if(!['both','build','recruit','reuse'].includes(x.action))fail('Demande RH invalide')
  request={action:x.action,skill:label(x.skill),tool:label(x.tool),note:String(x.note).slice(0,240)}
  if(x.action!=='reuse'){
   const {activity,group,threshold,measure}=recipeOf({...x,...x.contract,name:'Contrat'})
   if(repair&&target&&(activity!==target||threshold!==1||/moyenne/i.test(original)&&measure!=='mean'||/commune/i.test(original)&&group!=='town')){
    request=null;fail('Population ou mesure incompatible avec la mission originale')
   }
   if(zeroPharmacyIntent(request.skill)&&measure!=='zero'){request=null;fail('Mesure sans pharmacie incorrecte')}
   request.contract={activity,group,threshold,measure}
  }
  finish(hr,request.note,{action:x.action,skill:request.skill,effectif:agents.length,outils:eco.inventory.tools.length})
  eco.diagnosis=request
  if(x.action==='reuse'){eco.pending=null;log('Réutilisation',request.note);return}
  const hiring=['both','recruit'].includes(x.action),building=['both','build'].includes(x.action)
  if(!request.skill||eco.tools.length>=48&&building||eco.people.length>=32&&hiring)fail('Demande incomplète ou capacité atteinte')
  phase='Conception'
  const maker=building?involve(agents[checkpoint.maker]||leastBusy('build'),'Création de recette'):null
  if(hiring)involve(recruiter,'Définition du profil')
  await live()
  const need='Contrat obligatoire rédigé par les effectifs, à respecter exactement : '+JSON.stringify(request.contract)+'. Besoin sur des données sanitaires italiennes publiques : '+request.skill+'. Activité 0 pharmacie, 1 parapharmacie. '+(demand?.rejected?'Recette précédente refusée, revois les paramètres et leur accord avec le besoin : '+JSON.stringify(demand.rejected)+'. ':'')
  const drafts=await Promise.allSettled([
   building?checkpoint.design||ask(maker,need+'Conçois un nouvel outil paramétrable par région. Choisis filtre activity ("0","1","all"), group ("town" par commune ou "activity"), threshold (nombre minimal de lignes dans un groupe), measure ("groups" nombre de groupes conservés, "max", "min", "mean" ou "sum" de leurs effectifs). Évite les recettes existantes '+JSON.stringify(library)+'. JSON {"name":"nom précis","activity":"all","group":"town","threshold":1,"measure":"max","note":"utilité"}. Adapte ces champs.'):null,
   hiring?checkpoint.hire||ask(recruiter,need+'Définis un spécialiste distinct, pas de pouvoir de supervision. JSON {"name":"métier court et unique","skills":["compétence précise","seconde compétence"],"note":"responsabilité opérationnelle"}'):null
  ])
  if(drafts[0].value){checkpoint.design=drafts[0].value;checkpoint.maker=maker.i}
  if(drafts[1].value)checkpoint.hire=drafts[1].value
  for(const d of drafts)if(d.status==='rejected')throw d.reason
  const [design,hire]=drafts.map(d=>d.value)
  const tool=building?{...recipeOf(design),id:'tool-'+cycle,by:maker.i,cycle}:eco.tools.find(t=>t.id===request.tool)
  if(!tool)fail('Recette non enregistrée')
  if(building)tool.contract=request.contract
  if(!contractOK(tool)||!Object.keys(request.contract).every(k=>tool[k]===request.contract[k])){
   request.rejected=recipeOf(tool)
   fail('Recette différente du besoin : revoir activité, regroupement, mesure et seuil')
  }
  if(building&&eco.tools.filter(contractOK).some(t=>['group','threshold','activity','measure'].every(k=>t[k]===tool[k])||t.name===tool.name))fail('Outil déjà présent')
  const name=label(hire?.name)
  const skills=Array.isArray(hire?.skills)?hire.skills.map(label).filter(Boolean).slice(0,5):[]
  if(hiring&&(!name||!skills.length||agents.some(a=>a.name.toLowerCase()===name.toLowerCase())||Object.hasOwn(Object.prototype,name)))fail('Profil invalide ou déjà présent')
  const profile=hiring?{name,skills,mission:request.skill,office:'analyse',rights:[tool.id],by:recruiter.i,cycle}:null
  phase='Essai indépendant'
  const tester=involve(leastBusy('test'),'Contre-calcul indépendant')
  const applicant=hiring?{...profile,i:agents.length,calls:[],passes:0,strikes:0}:null
  const operator=involve(applicant||maker,'Essai de la recette')
  const choice=checkpoint.choice||await ask(operator,need+'Outil '+JSON.stringify(recipeOf(tool))+'. Choisis une région ISTAT pour un essai pertinent parmi '+JSON.stringify(available.length?available:codes)+'. JSON {"action":"run","region":"code sur deux chiffres","note":"motif du test"}.')
  if(choice.action!=='run'||!(available.length?available:codes).includes(choice.region))fail('Essai hors périmètre')
  checkpoint.choice=choice
  const proof=await useRecipe(tool,choice.region,operator,tester,ctx)
  phase='Revue indépendante'
  const reviewAgent={profileId:reviewer.i,calls:reviewer.calls,name:reviewer.name}
  const review=await ask(reviewAgent,'Contrôle indépendant d’une extension statistique italienne. Compétence visée : '+request.skill+'. Recette '+JSON.stringify(recipeOf(tool))+'. Résultat réel '+JSON.stringify({region:proof.region,groups:proof.groups,value:proof.value,rows:proof.rows})+'. La recette sélectionne les lignes (all toutes, 0 pharmacie, 1 parapharmacie), groupe par town (commune) ou activity puis conserve les groupes avec au moins threshold lignes. Exception zero : compter les communes observées sans ligne de type 0 en incluant au départ les deux activités. groups compte ces groupes. max, min, mean et sum mesurent leurs nombres de lignes. Deux calculs indépendants identiques (JavaScript et SQL). Aucun accès en écriture accordé au spécialiste. Autorise si la mesure est cohérente avec la recette, sinon renvoie en correction. Choisis exactement approve ou retry dans action. JSON avec action et note.')

  reviewer.tokens=(reviewer.tokens||0)+(reviewAgent.tokens||0)
  eco.review={cycle,model:reviewAgent.engine,decision:review.action,note:reviewAgent.decision}
  if(review.action!=='approve'){request.rejected=recipeOf(tool);fail('Revue refusée · '+reviewAgent.decision)}
  if(building){
   eco.tools.push(tool)
   if(repair){repair.replacedBy=tool.id;tool.replaces=repair.id}
   if(specialist){
    specialist.rights=specialist.rights.map(id=>id===repair.id?tool.id:id)
    const holder=agents.find(a=>a.name===specialist.name)
    holder.rights=[...specialist.rights]
   }
   finish(maker,'Recette enregistrée · '+tool.name,tool)
   if(!hiring&&!specialist){
    const assignee=agents.find(a=>a.rights.includes('health')&&a.state==='idle'&&a.i!==ctx.reserved)||agents.find(a=>a.rights.includes('health'))
    ;(eco.grants??={})[assignee.i]=[...new Set([...(eco.grants[assignee.i]||[]),tool.id])]
    assignee.rights.push(tool.id)
   }
  }
  if(hiring){
   eco.people.push(profile)
   agents.push(operator)
   finish(recruiter,'Profil enregistré · '+name,profile)
  }
  if(hiring)finish(operator,tool.name+' · ISTAT '+proof.region+' · '+proof.value,proof)
  finish(tester,'Double calcul concordant',proof)
  eco.outputs=[proof,...eco.outputs].slice(0,80)
  eco.pending=null
  log('Extension validée',{agent:operator.name,outil:tool.name,preuve:proof})
 }catch(e){
  const reason=e.publicMessage||e.message==='Échantillon vide'&&e.message||'Décision ou outil indisponible'
  for(const a of participants)if(a.state==='working'){a.state='blocked';a.note=reason;a.end=Date.now()}
  const attempts=(demand?.attempts||0)+1
  const temporary=/HTTP (402|429|5..)|différée/.test(reason)||e.name==='TimeoutError'||e.name==='AbortError'
  eco.pending={phase,reason,attempts,rejected:request?.rejected,request:temporary||attempts<2?request:null,checkpoint:temporary?checkpoint:null}
  log('Reprise · '+phase,reason)
 }
}
