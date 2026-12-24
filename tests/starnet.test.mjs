import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

function fixture(t){
 const DB=openDB(),env={DB}
 let body
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(new URL(url).hostname,'recherche-entreprises.api.gouv.fr')
  assert.equal(init.redirect,'error')
  return Response.json(body)
 })
 const call=(path,method='GET')=>worker.fetch(new Request('https://local/api/observatory?'+path,{method,headers:{'x-city':'1',origin:'https://local'}}),env)
 return {DB,env,call,post:async(data,extra='')=>{
  body=data
  const res=await call('source=annuaire'+extra,'POST')
  assert.equal(res.status,200)
  return res.json()
 }}
}
const a={results:[{nom_complet:'A',siren:'123'}]}
test('StarNet · two identical responses create one version and a verifiable digest',async t=>{
 const {DB,post}=fixture(t)
 const reports=await Promise.all([post(a),post({results:[{siren:'123',nom_complet:'A'}]})])
 assert.equal(reports.filter(r=>r.collection.reused).length,1)
 const r=reports[0]
 assert.equal(r.version.digest,createHash('sha256').update(JSON.stringify(r.data)).digest('hex'))
 assert.equal(DB.prepare('SELECT count(*) n FROM observations').first().n,1)
 assert.equal(DB.prepare('SELECT count(*) n FROM staff_state').first().n,0)
})
test('StarNet · transitions A/B/A are retained and requests isolated',async t=>{
 const {post}=fixture(t)
 await post(a)
 assert.equal((await post({results:[]})).history.length,2)
 assert.equal((await post(a)).history.length,3)
 assert.equal((await post(a,'&term=Paris')).history.length,1)
 assert.equal((await post(a)).history.length,3)
})
test('StarNet · one registry entity and one proof per identical row, damaged records excluded',async t=>{
 const {DB,call,post}=fixture(t)
 const {version}=await post({results:[...a.results,...a.results]})
 const directory=async()=> (await call('directory=1')).json()
 const [entry]=await directory()
 assert.equal(entry.evidence.length,1)
 assert.equal(entry.evidence[0].digest,version.digest)
 DB.prepare("UPDATE observations SET payload=replace(payload,'123','456')").run()
 assert.equal((await call('source=annuaire')).status,409)
 assert.deepEqual(await directory(),[])
})
