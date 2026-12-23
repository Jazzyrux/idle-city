const officeStaff=JSON.parse(files['/data/releve.json']).roster.offices.flatMap(o=>o.team.map(a=>({name:a.name,office:o.id}))).concat(['NOVA','ULTRON','JARVIS','FORGE'].map((name,i)=>({name,office:['mairie','acquisition','source','nuit'][i]})))
const jobId='atlas-it-1'
const sql=(db,q,...p)=>db.prepare(q).bind(...p)
async function runOffices(db,continuation=null,config){
 const mail=await sql(db,'SELECT i.office,m.priority FROM office_inbox i JOIN mayor_orders m ON m.id=i.order_id WHERE i.order_id=?',jobId).first()
 if(mail?.office!=='source')return {status:'aucun mandat'}
 const key=crypto.randomUUID(),now=Date.now()
 const lock=await sql(db,'INSERT INTO staff_state(mission,until_ms,owner) VALUES (?,?,?) ON CONFLICT(mission) DO UPDATE SET until_ms=excluded.until_ms,owner=excluded.owner WHERE staff_state.until_ms<? OR staff_state.owner=? RETURNING snapshot',jobId,now+120000,key,now,continuation).first()
 if(!lock)return {status:'occupé ou en veille'}
 const old=JSON.parse(lock.snapshot||'{}'),cycle=(old.cycle||0)+1
 const s={...old,mission:jobId,cycle,at:new Date().toISOString(),agents:[],events:[],decisions:{},priority:mail.priority}
 const needs={23:[],25:[23],24:[23],26:[23],0:[24],15:[26,25],9:[15],6:[9],10:[9],11:[6,10],12:[11],1:[0],2:[1],4:[24],5:[2],16:[5,4],18:[16],3:[18],8:[3],19:[8],7:[19],17:[19],13:[12],20:[13],14:[20],21:[7,17],22:[21,14]}
 const jobs=new Map()
 const act=(i,fn)=>jobs.set(i,fn)
 const base=JSON.parse(files['/data/it-release.json'])
 const raw=JSON.parse(files['/data/it-health.json'])
 const count=async()=>Number((await db.prepare('SELECT COUNT(*) n FROM staff_documents').first()).n)
 const before=await count()
 let docs=[],licensed=[],batch=[],projected=[],checked=[],page,compiled,valid=false,received=false
 act(23,()=>{s.focus=old.sourceError?'réparer la collecte':!s.health?'intégrer les établissements':'étendre les sources';return 'P'+mail.priority+' · '+s.focus})
 act(25,async()=>{
  await sql(db,'UPDATE office_inbox SET acknowledged_at=COALESCE(acknowledged_at,CURRENT_TIMESTAMP) WHERE order_id=?',jobId).run()
  s.cursor=old.queue?.cursor??old.cursor??base.report.results.catalogues.next
  s.sourceError=true;s.limit=old.sourceError?Math.max(5,Math.floor((old.limit||20)/2)):old.yieldRate>.8?40:20
  const limits=[...new Set([s.limit,...[5,10,20,40].filter(n=>n<=s.limit)])]
  s.decisions.JARVIS=await decide(config,'JARVIS','Optimise les nouvelles notices par page en limitant les erreurs. Choisis la taille du lot.',limits,{recent:old.training?.slice(-5)||[],error:!!old.sourceError},old.decisions?.JARVIS)
  s.limit=s.decisions.JARVIS.choice
  return 'Mandat Italie accepté · CKAN depuis '+s.cursor+' · lot de '+s.limit
 })
 act(24,async()=>{
  const todo=old.queue?.regions?.length?[...old.queue.regions]:base.rows.slice().sort((a,b)=>(old.health?.[a.it_regione]?.[2]||0)-(old.health?.[b.it_regione]?.[2]||0)).map(x=>x.it_regione)
  s.decisions.ULTRON=await decide(config,'ULTRON','Priorise une région sans couverture puis les régions les moins couvertes.',todo,{communes:todo.map(id=>[id,old.health?.[id]?.[2]??null])},old.decisions?.ULTRON)
  const [id]=todo.splice(todo.indexOf(s.decisions.ULTRON.choice),1)
  s.slice=Number(id);s.remaining=todo
  return 'Priorité · '+base.rows.find(x=>x.it_regione===id).name+' · '+todo.length+' régions en file'
 })
 act(26,()=>{s.incidents=(old.agents||[]).filter(x=>x.state==='error').map(x=>x.name);return s.incidents.length?'Reprise · '+s.incidents.join(', '):'Contrôle des dépendances et des sorties'})
 act(0,()=>before+' références en base · '+(old.missing||0)+' points à revoir')
 act(15,()=>{s.retries=old.sourceError?(old.retries||0)+1:0;s.sort='id asc';return old.sourceError?'Reprise sans avancer le curseur · lot de '+s.limit:'File vérifiée · aucun échec de collecte en attente'})
 act(9,async()=>{
  const url='https://www.dati.gov.it/opendata/api/3/action/package_search?'+new URLSearchParams({start:s.cursor,rows:s.limit,sort:s.sort})
  s.sourceError=true
  const r=await fetch(url,{signal:AbortSignal.timeout(14000),redirect:'follow'})
  if(!r.ok)throw Error('CKAN HTTP '+r.status)
  const x=await r.json()
  if(!x.success||!Array.isArray(x.result?.results)||!Number.isInteger(x.result.count))throw Error('Réponse non conforme')
  page=x.result
  if(!page.results.length&&s.cursor<page.count)throw Error('Page incomplète')
  docs=page.results.filter(x=>x.id&&!x.private)
  received=true
  return docs.length+' fiches ouvertes sur '+page.count
 })
 act(6,()=>{if(!received)throw Error('Collecte à reprendre');s.publishers=[...new Set(docs.map(d=>d.organization?.name).filter(Boolean))];return s.publishers.length+' éditeurs · '+s.publishers.slice(0,3).join(', ')})
 act(10,()=>{if(!received)throw Error('Aucune page à qualifier');licensed=docs.filter(d=>/^(cc-by-4\.0|cc-zero|iodl-2\.0|cc0-1\.0)$|\(CC BY 4\.0\)$/i.test(d.license_id||''));return licensed.length+' licences candidates · '+(docs.length-licensed.length)+' en attente'})
 act(11,()=>{
  if(!received)throw Error('Source indisponible')
  batch=docs.map(d=>[String(d.id).slice(0,150),String(d.organization?.name||'').slice(0,150),String(d.title||d.name||'').slice(0,300),String(d.license_id||'').slice(0,170),JSON.stringify(licensed.includes(d)?(d.resources||[]).filter(r=>/^https:\/\/[^@?#]+$/i.test(r.url)).slice(0,8).map(r=>[r.url.slice(0,500),String(r.format||'').slice(0,32)]):[]),s.at])
  return batch.filter(x=>x[4]!=='[]').length+' jeux avec liens HTTPS admissibles'
 })
 act(12,async()=>{
  if(!received||batch.length!==docs.length||new Set(batch.map(x=>x[0])).size!==batch.length)throw Error('Lot non validé · curseur conservé')
  if(batch.length)await sql(db,"INSERT OR REPLACE INTO staff_documents SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]') FROM json_each(?) WHERE EXISTS (SELECT 1 FROM staff_state WHERE mission=? AND owner=?)",JSON.stringify(batch),jobId,key).run()
  s.cursor=s.cursor+page.results.length>=page.count?0:s.cursor+page.results.length
  s.sourceError=false;s.examples=batch.slice(0,3).map(x=>x[2])
  return batch.length+' métadonnées intégrées · '+(s.examples[0]||'fin de série')
 })
 act(1,()=>{s.registry=raw.length;return raw.length+' points Santé · Ministero della Salute, IODL 2.0, 16/12/2026'})
 act(2,()=>{projected=raw.filter(r=>!old.health||+r[1]===s.slice);return projected.length+' établissements lus dans le lot ministériel local'})
 act(4,()=>{s.codes=base.rows.map(r=>r.it_regione);if(new Set(s.codes).size!==20)throw Error('ISTAT incomplet');return s.codes.length+' régions ISTAT disponibles'})
 act(5,()=>{s.schema=projected[0]?.length===3?['activité','région','commune']:[];if(!s.schema.length)throw Error('Projection inconnue');return s.schema.join(' → ')})
 act(16,()=>{if(s.schema.length!==3)throw Error('Schéma absent');compiled=([kind,r,c])=>[0,1].includes(kind)&&s.codes.includes(r)&&/^\d{6}$/.test(c);return 'Filtre activité et code ISTAT à six chiffres construit'})
 act(18,()=>{if(projected.length<2||!compiled(projected[0])||!compiled(projected.at(-1)))throw Error('Témoins incomplets');valid=true;return 'Deux témoins recoupés sur la projection'})
 act(3,()=>{if(!valid)throw Error('Projection en attente');checked=projected.filter(compiled);return checked.length+' points avec activité et commune'})
 act(8,()=>{if(!valid)throw Error('Jointure bloquée');s.missing=raw.filter(x=>!compiled(x)).length;return s.missing+' points exclus du cumul national'})
 act(19,()=>{
  if(!valid||!checked.length)throw Error('Agrégat précédent conservé')
  const bins={},towns={}
  for(const [k,r,c] of checked){(bins[r]??=[0,0])[k]++;(towns[r]??=new Set()).add(c)}
  s.health={...old.health,...Object.fromEntries(Object.entries(bins).map(([r,n])=>[r,[...n,towns[r].size]]))}
  return Object.keys(bins).length+' régions recalculées · '+Object.values(towns).reduce((n,a)=>n+a.size,0)+' communes'
 })
 act(7,()=>{s.totalHealth=Object.values(s.health||{}).reduce((a,x)=>a+x[0]+x[1],0);return s.totalHealth+' établissements rattachés · '+Object.keys(s.health||{}).length+' régions'})
 act(17,()=>{s.gaps=s.codes.filter(r=>!s.health?.[r]);if(s.gaps.length)s.remaining=[...new Set([...s.gaps,...s.remaining])];return s.gaps.length?'Priorité aux régions manquantes · '+s.gaps.join(' '):'Couverture régionale complète · reprise tournante'})
 act(13,async()=>{s.total=await count();s.delta=s.total-before;return s.total+' notices conservées · '+s.delta+' inédites'})
 act(20,()=>{s.yieldRate=s.sourceError?0:s.delta/Math.max(1,docs.length);s.training=[...(old.training||[]),[s.limit,s.delta,s.sourceError]].slice(-60);return s.training.length+' observations · rendement '+Math.round(s.yieldRate*100)+' %'})
 act(14,()=>{s.policy=s.sourceError?'réduire la page et reprendre':s.yieldRate>.8?'élargir la page':'poursuivre au curseur';return 'Consigne à JARVIS · '+s.policy})
 act(21,()=>{if(!s.health||s.totalHealth+s.missing!==raw.length)throw Error('Écart de bilan');s.validAt=s.at;return 'Bilan Santé réconcilié · '+s.totalHealth+' + '+s.missing})
 act(22,()=>{s.errors=s.agents.filter(a=>a.state!=='ok').length;return 'Passage '+cycle+' · '+s.errors+' incidents'})
 await executeGraph({jobs,needs,roster:officeStaff,previous:old,snapshot:s,allowFailed:[13,22,15]})
 const failed=s.agents.filter(a=>a.state!=='ok').map(a=>a.i)
 const failedRegion=failed.some(i=>[24,1,2,4,5,16,18,3,8,19,7,17,21].includes(i))
 if(failedRegion){s.health=old.health;s.totalHealth=old.totalHealth;s.validAt=old.validAt}
 s.queue={cursor:s.cursor??old.cursor,regions:[...new Set([...(s.remaining||[]),...(failedRegion?[String(s.slice).padStart(2,'0')]:[])])],retry:failed}
 s.agents.sort((a,b)=>a.i-b.i)
 const follow=!continuation&&!s.sourceError&&s.delta>0&&Date.now()-now<18000
 const json=JSON.stringify(s)
 await db.batch([sql(db,'INSERT INTO staff_journal SELECT mission,?,? FROM staff_state WHERE mission=? AND owner=?',cycle,json,jobId,key),sql(db,'UPDATE staff_state SET snapshot=?,until_ms=?,owner=? WHERE mission=? AND owner=?',json,Date.now()+120000,follow?key:null,jobId,key),sql(db,'DELETE FROM staff_journal WHERE mission=? AND cycle<?',jobId,cycle-60)])
 if(follow)return runOffices(db,key,config)
 return s
}
