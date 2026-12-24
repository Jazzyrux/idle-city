import test from 'node:test'
import assert from 'node:assert/strict'
import * as l from '../src/life.js'
const sample=n=>l.population({agents:Array.from({length:n},(_,i)=>({i,name:'P'+i}))})
const state=()=>({day:1,cash:18000})
test('One resident per agent or robot, tools excluded',()=>{
 const p=l.population({agents:[{i:0},{i:1,type:'robot'}],robots:[{id:1}],eco:{robots:[{id:2}],tools:[{id:'tool-1'}]}})
 assert.equal(p.length,3)
 assert.equal(p.filter(x=>x.robot).length,2)
})
test('Stable addresses and land doubling with no demolition on shrink',()=>{
 let s=state()
 for(const [n,land] of [[1,1],[24,1],[25,2],[49,4],[97,8],[192,8],[15,8]]){
  const p=sample(n)
  const c=l.settle(s,p)
  assert.equal(c.land,land)
  assert.equal(new Set(p.map(x=>x.slot)).size,n)
  assert.equal(p[0].slot,0)
 }
 const list=sample(15).reverse()
 l.settle(s,list)
 assert.equal(list[0].slot,14)
})
test('Weekly schedules, routes, shared activity and successive days',()=>{
 const s=state(),p=sample(32),c=l.settle(s,p)
 assert.equal(l.position(p[0],10,1,c).to,1)
 assert.equal(l.position(p[0],10,7,c).to,2)
 assert.equal(l.position(p[0],8.5,1,c).walking,true)
 for(let day=1;day<=30;day++){
  s.day=day
  for(const a of p)for(let h=0;h<24;h+=.25){
   const {x,z}=l.position(a,h,day,c),[X,Z]=l.origin(a.zone)
   assert.ok(Math.abs(X-x)<6&&Math.abs(Z-z)<6)
  }
  l.finishDay(s,p,{supply:1,happy:70})
 }
 assert.ok(c.records.a0[2]>0)
 assert.ok(c.wins>=1)
})
test('Scenario financing, robot parent and survival across save',()=>{
 const s=state(),p=sample(24),c=l.settle(s,p)
 assert.ok(l.build(s,0,'atelier'))
 assert.ok(!l.build(s,0,'atelier'))
 assert.ok(!l.build(s,1,'jardin'))
 s.day=3
 assert.equal(l.manufacture(s,p,{supply:0}),undefined)
 const creator=l.manufacture(s,p,{supply:1})
 assert.equal(creator.i,0)
 const copy=JSON.parse(JSON.stringify(s))
 const full=p.concat(l.companions(copy.life))
 assert.equal(l.settle(copy,full).land,2)
 assert.equal(full.at(-1).creator,0)
 assert.equal(copy.cash,18000-650-220)
})
test('Offline simulation capped at thirty days, pause preserved',()=>{
 const s=state();l.settle(s,sample(4))
 Object.assign(s.life,{rate:1,time:15000,savedAt:100})
 assert.deepEqual(l.catchup(s,7200100),{days:30,elapsed:15000})
 s.life.rate=0;assert.equal(l.catchup(s,7200100).days,0)
})
