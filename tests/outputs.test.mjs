import test from 'node:test'
import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
test('Read-only production dashboard, provenance, downloads and search',async()=>{
 const DB=openDB()
 const get=p=>worker.fetch(new Request('https://local'+p),{DB})
 const path='/api/staff/outputs'
 const receipt=JSON.stringify({cycle:15,at:'2026-12-22',audit:[{agent:'A',decision:'Validé'}],agents:[{name:'A',proof:{count:3}}],lastActor:0})
 DB.prepare("INSERT INTO staff_journal VALUES('atlas-it-1',15,?)").bind(receipt).run()
 DB.prepare("INSERT INTO staff_module_runs VALUES('atlas-it-1',15,'ext-1','v1','{}','[1,2,3]')").run()
 DB.prepare("INSERT INTO staff_documents VALUES('abc','Office','Paris','CC0','[]','2026')").run()
 assert.match(await (await get('/productions')).text(),/outputs.js/)
 assert.equal((await (await get(path)).json()).history[0].audit[0].agent,'A')
 assert.equal((await (await get(path+'?cycle=15')).json()).proof.count,3)
 assert.equal((await (await get(path+'?docs=1&q=paris')).json()).count,1)
 assert.equal((await (await get(path+'?run=15&module=ext-1')).json()).rows.length,3)
 assert.equal((await get(path+'?docs=1&page=-1')).status,400)
 assert.equal(DB.prepare('SELECT count(*) n FROM staff_state').first().n,0)
})
import {readFileSync} from 'node:fs'
test('Zero counts use represented towns, validated separately in JS and SQL',async()=>{
 const DB=openDB()
 const src=['pharmacies','ecosystem'].map(k=>readFileSync('worker/'+k+'.js','utf8')).join('\n')
 const {useRecipe,normalizePharmacies,recipeOf}=Function('files','sql',src+';return {useRecipe,normalizePharmacies,recipeOf}')({'/data/profiles.json':'{}'},(db,q,...args)=>db.prepare(q).bind(...args))
 const spec={measure:'max',activity:'0',group:'town',threshold:1}
 const t={id:'tool-389',name:'Communes sans pharmacie',...spec,contract:spec}
 assert.throws(()=>recipeOf(t))
 normalizePharmacies({tools:[t]})
 const ctx={db:DB,codes:['15'],raw:JSON.parse(readFileSync('public/data/it-health.json')),call:(_,op,params,fn)=>fn(),fail:m=>{throw Error(m)}}
 const out=await useRecipe(t,'15',{i:1},{i:2},ctx)
 assert.equal(out.value,6)
 assert.equal(out.groups,538)
 assert.deepEqual(out.towns,['062040','063065','063075','064038','064076','064103'])
 const state=JSON.stringify({eco:{outputs:[{id:t.id,region:'15',value:253}]}})
 DB.prepare("INSERT INTO staff_state(mission,snapshot) VALUES('atlas-it-1',?)").bind(state).run()
 const data=await (await worker.fetch(new Request('https://local/api/staff/outputs'),{DB})).json()
 assert.equal(data.outputs[0].value,6)
 assert.equal(data.outputs[0].previousValue,253)
 assert.equal(data.coverage.excluded,11)
 assert.equal(DB.prepare('SELECT snapshot FROM staff_state').first().snapshot,state)
})
