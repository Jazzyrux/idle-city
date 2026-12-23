onmessage=async({data:{index,workerData,sha}})=>{
try{
 async function fetchBytes(name){
 const res=await fetch('https://raw.githubusercontent.com/Jazzyrux/sextant/'+sha+'/public/data/'+name+'.json',{credentials:'omit',signal:AbortSignal.timeout(30000)})
 if(!res.ok)throw Error('GitHub '+res.status)
 return new Uint8Array(await res.arrayBuffer())
 }
 const i=workerData,ids=[],issues=[],files=[],start=Date.now(),digest=[]
 let stale=0,missing=0
 for(const [j,f] of index.shards.entries()){
 if(j%23!==i)continue
 if(!/^live-sources\/part-[0-9]+$/.test(f.nom))throw Error('invalid path')
 const bytes=await fetchBytes(f.nom),part=JSON.parse(new TextDecoder().decode(bytes))
 digest.push(bytes)
 files.push(f.nom.split('/')[1])
 if(bytes.length!==f.octets||part.sources.length!==f.entrees||part.nom!==f.nom)issues.push([f.nom,'index'])
 for(const v of part.sources){
 ids.push(v.id)
 let gaps=['id','name','protocol','license','geom','cadence'].filter(k=>!String(v[k]??'').trim())
 if(!v.url&&!v.group)gaps.push('url')
 if(gaps.length){missing++;issues.push([v.id,gaps.join(',')])}
 if(v.probe?.ok===false){stale++;issues.push([v.id,'probe:false'])}
 }
 }
 postMessage({i,files,ids,missing,stale,issues,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await new Blob(digest).arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join(''),ms:Date.now()-start})

}catch(e){postMessage({error:e.message})}
}
