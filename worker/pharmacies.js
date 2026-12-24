function zeroPharmacyIntent(name){
 return /\b(?:communes?|municipalit[eé]s?)\b.*\bsans (?:aucune )?pharmacies?\b/i.test(name||'')
}
function zeroPharmacySpec(t){
 return t.measure==='zero'&&t.group==='town'&&t.activity==='0'&&t.threshold===1
}
function normalizePharmacies(eco){
 for(const t of eco?.tools||[]){
  if(t.id!=='tool-389'||!zeroPharmacyIntent(t.name)||t.measure!=='max'||!t.contract||t.contract.measure!=='max')continue
  const spec={activity:'0',group:'town',threshold:1,measure:'zero'}
  t.previousContract={...t.contract}
  Object.assign(t,spec,{contract:spec})
 }
}
function countUnserved(rows){
const seen=new Set(),served=new Set()
  for(const [kind,,town] of rows){seen.add(town);if(kind===0)served.add(town)}
  const towns=[...seen].filter(code=>!served.has(code)).sort()
  return {groups:seen.size,value:towns.length,towns,measure:'zero'}
 }
function pharmacyCoverage(rows){
 const regions=new Map()
 let excluded=0
 for(const row of rows){
  const [kind,region,town]=row
  if(![0,1].includes(kind)||!/^(0[1-9]|1[0-9]|20)$/.test(region)||!/^\d{6}$/.test(town)){excluded++;continue}
  if(!regions.has(region))regions.set(region,[])
  regions.get(region).push(row)
 }
 return {excluded,regions:Object.fromEntries([...regions].map(([r,list])=>[r,countUnserved(list)]))}
}
