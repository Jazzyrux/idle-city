// A public statistics exercise. Never send the worker prompt or any application state.
const endpoint='https://api.free.ai/v1/chat/completions'
const freeModels=['auto-reasoning','auto','auto-fast','qwen7b','mistral']
const publicTask='Statistiques publiques italiennes du 16 décembre 2026 (Ministero della Salute). Activité 0 pharmacies, 1 parapharmacies, "all" ensemble. Une ligne ne garantit pas un établissement unique. Mesures possibles: rows (lignes), towns (communes distinctes présentes dans les lignes, jamais les communes absentes), max (maximum de lignes dans une commune).'
async function askPublic(query){
 let lastError='Modèle indisponible'
 for(const model of freeModels){
  const r=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
  headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages:[{role:'user',content:publicTask+' '+query+' Réponds seulement en JSON valide en français.'}]})})
  if(!r.ok){lastError='HTTP '+r.status;continue}
  const response=await r.json()
  try{
   const answer=JSON.parse(response.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))
   return {answer,model:response.model}
  }catch{lastError='Réponse JSON illisible'}
 }
 throw Error(lastError)
}
export function selectMetric(){
 return askPublic('Choisis un indicateur de couverture géographique intéressant et une région ISTAT de 01 à 20 sans nommer la région. Format {"region":"code à deux chiffres","activity":0,"measure":"towns","note":"intérêt méthodologique sans supposer de résultat ou comparer les régions"}.')
}
// Only public numeric observations, never model prose, identifiers, names or messages.
function publicObservation(o){
 if(!/^(0[1-9]|1[0-9]|20)$/.test(o.region)||typeof o.region!=='string'||!['all',0,1].includes(o.activity)||!['towns','rows','max'].includes(o.measure)||![o.rows,o.value].every(n=>Number.isSafeInteger(n)&&n>0&&n<=26060))throw Error('invalid public input')
 return JSON.stringify({region:o.region,activity:o.activity,measure:o.measure,rows:o.rows,value:o.value})
}
export async function publicDecision({actor,result,review,reference}){
 if(review||result?.author===actor.i){
  const data=publicObservation(result.output)
  const task=review?'Compare les valeurs au second calcul '+publicObservation(reference)+'. Décide approve si cohérent ou wait en cas de doute. Indique le contrôle et la limite de la mesure.':'Décide submit pour soumettre une mesure exploitable ou wait si inutilisable. Interprète la valeur, cite les nombres, indique une limite.'
  const {answer,model}=await askPublic(data+' '+task+' Ne déduis ni taux, ni commune absente, ni nom de région. Remplace les points par un seul mot exact parmi les options anglaises. Format {"action":"...","note":"une phrase"}.')
  if(![review?'approve':'submit','wait'].includes(answer.action))throw Error('action')
  return {action:answer.action,note:answer.note,to:actor.i===8?18:8,engine:model}
 }
 const {answer,model}=await selectMetric()
 const {region,activity,measure,note}=answer
 publicObservation({region,activity,measure,rows:1,value:1})
 return {action:'create',name:'IT-'+region+'-'+activity+'-'+measure,region,activity,measure,note,engine:model}
}
