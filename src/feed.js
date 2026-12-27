(()=>{
 const f=window.Italia={refresh,events:[],message:'Lecture du mandat…'}
 let busy=false,last=0
 async function refresh(){
  if(busy||document.hidden)return
  busy=true
  try{
   if(!f.release)f.release=await (await fetch('/data/it-release.json')).json()
   last=Date.now()
   const r=await fetch('/api/staff',{cache:'no-store'})
   if(!r.ok)throw Error()
   const staff=await r.json()
   const base=staff&&typeof staff==='object'?staff:{}
   try{
    const v=await (await fetch('/api/ville/personnages',{cache:'no-store'})).json()
    if(v?.personnages?.length){
     const real=v.personnages.map(c=>({id:c.id,characterId:c.id,name:c.name,office:c.bureau,profile:c.profile??c.i,shift:c.shift,building:c.building,room:c.room,status:c.status,role:c.role,glyph:c.glyph,connectors:c.connectors||[],permissions:c.permissions||[]}))
     f.personnages=real
     // La carte compte les personnages réels de ville_personnages, jamais les agents simulés du staff.
     base.personnages=real
     base.agents=[]
    }
   }catch{}
   try{
    const e=await (await fetch('/api/ville/edict',{cache:'no-store'})).json()
    if(Array.isArray(e?.robots)){
     f.robots=e.robots
     // Les robots réels de la ville viennent de la base et apparaissent sur la carte.
     base.robots=e.robots.filter(r=>r.statut!=='retire').map(r=>({id:r.id,name:r.nom,kind:'robot',office:r.bureau||'Atelier',createdBy:r.cree_par}))
    }
   }catch{}
   f.staff=base
   f.message=staff?'Passage '+staff.cycle+' · '+new Date(staff.at).toLocaleString('fr-FR'):'En attente de prise en charge'
  }catch{f.message='Serveur indisponible · dernier bilan conservé'}
  finally{busy=false;f.time=new Date().toLocaleTimeString('fr-FR');window.dispatchEvent(new Event('italia'))}
 }
 setInterval(()=>{if(Date.now()-last>120000||f.visible?.())refresh()},15000)
 document.addEventListener('visibilitychange',refresh)
 refresh()
})()
