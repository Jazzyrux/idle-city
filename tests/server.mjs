import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
import {openDB} from '../scripts/db.mjs'
const DB=openDB()
const result=await worker.fetch(new Request('https://local/api/city',{method:'POST',headers:{'x-city':'1'},body:'{}'}),{DB})
assert.equal(result.status,410)
assert.equal(DB.prepare('SELECT COUNT(*) AS n FROM city').first().n,0)
assert.equal(DB.prepare('SELECT COUNT(*) AS n FROM staff_journal').first().n,0)
