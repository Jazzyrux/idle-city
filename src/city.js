// Lecture de la production ATLAS pour l'onglet « Données » de la ville.
// Lecture seule : aucun bouton mort, aucune donnée inventée.
const finite=v=>typeof v==='number'&&Number.isFinite(v)
export const fmtNum=v=>finite(v)?v.toLocaleString('fr-FR'):null
const asDate=t=>{if(t==null)return null;const d=new Date(t);return Number.isFinite(d.getTime())?d:null}
const TZ='Etc/GMT-11',TZ_LABEL='UTC+11'
const tzShort=d=>{try{const n=new Intl.DateTimeFormat('fr-FR',{timeZone:TZ,timeZoneName:'short'}).formatToParts(d).find(p=>p.type==='timeZoneName')?.value||'';return /11/.test(n)?TZ_LABEL:(n||TZ_LABEL)}catch{return TZ_LABEL}}
export const localTime=d=>[d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:TZ}),tzShort(d)].filter(Boolean).join(' ')
export const localFull=d=>[d.toLocaleString('fr-FR',{timeZone:TZ}),tzShort(d)].filter(Boolean).join(' ')
export const utcFull=d=>d.toLocaleString('fr-FR',{timeZone:'UTC'})+' UTC'
export const utcTime=d=>d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'UTC'})
export function ageText(ms){
 if(!Number.isFinite(ms))return null
 const s=Math.max(0,Math.round(ms/1000))
 if(s<5)return "à l'instant"
 if(s<60)return 'il y a '+s+' s'
 const m=Math.round(s/60)
 if(m<60)return 'il y a '+m+' min'
 const h=Math.round(m/60)
 if(h<48)return 'il y a '+h+' h'
 return 'il y a '+Math.round(h/24)+' j'
}
// Résumé lisible du dernier cycle Édict (heure locale, UTC en infobulle).
export function cycleSummary(p){
 if(!p||typeof p!=='object')return null
 const lc=p.lastCycle&&p.lastCycle.id!=null?p.lastCycle:null
 const at=asDate(lc?.at)
 const total=finite(p.total)?p.total:null
 const d=finite(lc?.deliveries)?lc.deliveries:null
 return {
  id:lc?.id??null,titre:lc?.titre||'',at,total,deliveries:d,
  incidents:finite(lc?.incidents)?lc.incidents:null,
  metric:d!=null?`${fmtNum(d)} livraison${d===1?'':'s'} au dernier cycle`:total!=null?`${fmtNum(total)} livraison${total===1?'':'s'} au total`:'Aucune livraison pour le moment',
  time:at?localTime(at):'',utcTitle:at?'Heure UTC : '+utcFull(at):'',
  full:at?localFull(at):'',utc:at?utcTime(at):'',
 }
}
let production=null,down=false,loading=false,readAt=0
export const getProduction=()=>production
export const productionDown=()=>down
export const productionAt=()=>readAt
export async function refreshProduction(force=false){
 if(loading)return production
 const now=Date.now()
 if(!force&&now-readAt<5000)return production
 loading=true
 try{
  const r=await fetch('/api/ville/edict/production',{cache:'no-store'})
  if(!r.ok)throw Error('HTTP '+r.status)
  const p=await r.json()
  if(!p||typeof p!=='object'||p.ok===false)throw Error('Production illisible')
  production=p;down=false;readAt=Date.now()
 }catch{down=true}
 finally{
  loading=false
  window.dispatchEvent(new CustomEvent('city-production',{detail:{production,down,at:readAt}}))
 }
 return production
}
window.addEventListener('italia',()=>refreshProduction())
refreshProduction(true)
setInterval(()=>refreshProduction(true),5000)
