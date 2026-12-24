import test from 'node:test'
import assert from 'node:assert/strict'
import {parseBlueprint} from '../web/blueprint.js'
const role={name:'Marie',office:'Cuisine',mission:'Gérer le stock'}
const city={format:'idle-city/1',name:'Bistro',goal:'Service',agents:[role]}
const parse=x=>parseBlueprint(JSON.stringify(x))
test('Portable profiles only retain public fields, no privileges or history',()=>{
 assert.deepEqual(parse({...city,links:[{key:'secret'}],jobs:[{}],agents:[{...role,permissions:[{id:'service'}]}]}),{name:'Bistro',goal:'Service',agents:[role]})
 assert.deepEqual(parse({...city,agents:[]}).agents,[])
})
test('Reject invalid or oversized profiles in full',()=>{
 for(const edit of [{format:'unknown'},{name:1},{goal:' '},{agents:[role,null]},{agents:Array(193).fill(role)},{agents:[{...role,mission:'x'.repeat(1801)}]}])assert.throws(()=>parse({...city,...edit}))
 assert.throws(()=>parseBlueprint('{'))
})
