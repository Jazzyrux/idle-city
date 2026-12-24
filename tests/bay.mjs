import assert from 'node:assert/strict'
import {openDB} from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import {settle,services} from '../src/life.js'
const DB=openDB()
const call=(rev,state)=>worker.fetch(new Request('https://local/api/bay',state?{method:'POST',headers:{'x-city':'1'},body:JSON.stringify({rev,body:JSON.stringify(state)})}:{}),{DB})
const state={cash:7345,day:207,tiles:[6,7,2],events:[{day:206,text:'test'}]}
assert.equal((await call(0,state)).status,200)
const row=await (await call()).json()
const migrated=JSON.parse(row.body)
const people=[{key:'a1'}]
settle(migrated,people)
services(migrated,people)
assert.equal((await call(row.rev,migrated)).status,200)
assert.equal((await call(row.rev,state)).status,409)
const saved=JSON.parse((await (await call()).json()).body)
for(const key in state)assert.deepEqual(saved[key],state[key])
