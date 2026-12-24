function field(value,limit,label){
 if(typeof value!=='string'||!value.trim()||value.length>limit||value.includes('\0'))throw Error(label+' invalide (1 à '+limit+' caractères).')
 return value.trim()
}

export function parseBlueprint(raw){
 let data
 try{data=JSON.parse(raw)}catch{throw Error('Le fichier JSON est illisible.')}
 if(data?.format!=='idle-city/1')throw Error('Format attendu : idle-city/1.')
 if(!Array.isArray(data.agents)||data.agents.length>192)throw Error('La liste doit contenir de 0 à 192 postes.')
 return {
  name:field(data.name,75,'Nom de ville'),
  goal:field(data.goal,1200,'Objectif'),
  agents:data.agents.map((a,i)=>({
   name:field(a?.name,60,'Nom du poste '+(i+1)),
   office:field(a?.office,60,'Bureau du poste '+(i+1)),
   mission:field(a?.mission,1800,'Mission du poste '+(i+1))
  }))
 }
}

export function setupImport(form){
 const file=form.querySelector('#blueprint'),roles=form.querySelector('#roles')
 const submit=form.querySelector('[type=submit]'),status=form.querySelector('#selection')
 const {name,goal}=form.elements
 let generation=0,previous=null,selected=[],reading=false
 function clear(){
  if(previous){name.value=previous.name;goal.value=previous.goal}
  previous=null
  selected=[]
  roles.replaceChildren()
  status.textContent='Ville vierge · aucun poste.'
 }
 function ready(){
  reading=false
  submit.disabled=name.disabled=goal.disabled=false
 }
 function show(data){
  previous={name:name.value,goal:goal.value}
  name.value=data.name
  goal.value=data.goal
  const boxes=data.agents.map(()=>document.createElement('input'))
  const offices=Map.groupBy(data.agents.keys(),i=>data.agents[i].office)
  const groups=[]
  function update(){
   selected=data.agents.filter((_,i)=>boxes[i].checked)
   for(const [box,indices] of groups){
    const count=indices.filter(i=>boxes[i].checked).length
    box.checked=count===indices.length
    box.indeterminate=count>0&&!box.checked
   }
   status.textContent=selected.length+' / '+boxes.length+' postes sélectionnés · aucune connexion ni autorisation importée.'
  }
  function label(box,title){
   const node=document.createElement('label')
   box.type='checkbox';box.checked=true
   node.append(box,title)
   return node
  }
  for(const [office,indices] of offices){
   const group=document.createElement('fieldset'),legend=document.createElement('legend'),toggle=document.createElement('input')
   groups.push([toggle,indices])
   legend.append(label(toggle,office+' ('+indices.length+')'))
   group.append(legend)
   toggle.onchange=()=>{for(const i of indices)boxes[i].checked=toggle.checked;update()}
   for(const i of indices){
    const a=data.agents[i],node=label(boxes[i],a.name)
    boxes[i].onchange=update
    const detail=document.createElement('span')
    detail.textContent=a.mission
    node.append(detail);group.append(node)
   }
   roles.append(group)
  }
  update()
 }
 form.querySelector('#blank').onclick=()=>{
  generation++;file.value='';clear();ready()
 }
 file.onchange=async()=>{
  const stamp=++generation,item=file.files[0]
  clear()
  if(!item){ready();return}
  reading=true
  submit.disabled=name.disabled=goal.disabled=true
  status.textContent='Lecture de la configuration…'
  try{
   if(item.size>2000000)throw Error('Fichier trop volumineux (2 Mo maximum).')
   const raw=await item.text()
   if(stamp===generation)show(parseBlueprint(raw))
  }catch(err){
   if(stamp!==generation)return
   clear();file.value=''
   status.textContent=err.message+' Aucun poste importé.'
  }finally{if(stamp===generation)ready()}
 }
 return ()=>{
  if(reading)throw Error('Lecture en cours.')
  return selected
 }
}
