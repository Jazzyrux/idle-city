import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
test('MCP read only',async()=>{
 const DB=openDB()
 const call=async(method,params)=> (await worker.fetch(new Request('https://local/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',method,id:1,params})}),{DB})).json()
 assert.equal((await call('tools/list')).result.tools.length,2)
 assert.equal((await call('tools/call',{name:'pulse'})).error.code,-32602)
 const result=(await call('tools/call',{name:'atlas_pharmacies',arguments:{region:'15'}})).result.structuredContent
 assert.deepEqual([result.observed,result.zeros.length,result.maximum],[538,6,253])
 assert.equal((await call('tools/call',{name:'atlas_cycle'})).result.structuredContent.cycle,null)
})
