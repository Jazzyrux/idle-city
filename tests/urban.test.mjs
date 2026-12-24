import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blockPlan,buildBlock,urbanDay} from '../src/urban.js'
const state=()=>({tiles:Array(900).fill(0),level:Array(900).fill(0),cash:5000,day:7})
test('Empty city plan, exact cost and repeated purchase blocked',()=>{
 const s=state(),p=blockPlan(s,0)
 assert.equal(p.cost,355)
 assert.ok(buildBlock(s,p))
 assert.equal(s.cash,4645)
 assert.equal(s.tiles.filter(v=>v===1).length,2)
 assert.ok(!buildBlock(s,p))
 assert.equal(s.cash,4645)
})
test('Reject invalid lot, shoreline and low cash',()=>{
 const s=state(),p=blockPlan(s,1)
 s.tiles[p.i]=-1
 assert.ok(!buildBlock(s,p))
 s.cash=0
 assert.ok(!buildBlock(s,blockPlan(s,1)))
 s.tiles.fill(-1)
 assert.equal(blockPlan(s,0),null)
})
test('No duplicate payout on reloading the same day',()=>{
 const s=state(),log=[],a={pop:400,happy:53,employed:130,congestion:3}
 for(let d=7;d<=12;d++){s.day=d;urbanDay(s,a,t=>log.push(t));a.congestion=0}
 urbanDay(s,a,t=>log.push(t))
 assert.equal(log.length,2)
 assert.equal(s.cash,5320)
})
