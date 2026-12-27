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
 assert.equal(l.position(p[0],8.04,1,c).walking,true)
 assert.equal(l.position(p[0],8.5,1,c).walking,false)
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
test('24 real hours, 15 daylight hours, no speed inherited from old saves',()=>{
 const s=state(),people=sample(4),c=l.settle(s,people)
 Object.assign(c,{midnight:100,rate:3,time:59000})
 const at=h=>l.catchup(s,100+h*l.HOUR)
 assert.deepEqual(at(10),{days:0,elapsed:10*l.HOUR})
 assert.equal(at(23).days,0)
 assert.deepEqual(at(24),{days:1,elapsed:0})
 assert.deepEqual(at(80),{days:3,elapsed:8*l.HOUR})
 assert.equal(at(24*45).days,30)
 assert.equal(Array.from({length:24},(_,h)=>l.daylight(h+.5)).filter(x=>x===1).length,15)
 assert.equal(l.position(people[0],23,7,c,true).activity,'En service')
 assert.equal(l.position(people[0],23,7,c).activity,'Repos')
})
test('Utilities and saved progression survive migration without running the old grid',()=>{
 const s={...state(),tiles:[6,7,2,3],history:[42],day:78}
 const people=sample(31),c=l.settle(s,people)
 c.records.a1[2]=42
 l.services(s,people)
 assert.equal(c.capacity,72)
 l.settle(s,people.slice(2));l.settle(s,people)
 assert.equal(c.records.a1[2],42)
 assert.equal(s.day,78);assert.deepEqual(s.history,[42]);assert.deepEqual(s.tiles,[6,7,2,3])
})
test('La ville grandit avec les livraisons et les thèmes réels, avec un journal daté',()=>{
 const s=state(),p=sample(30)
 const facts={deliveries:2956,lastDeliveredAt:Date.UTC(2026,11,27,13),themes:[{key:'sante',count:1060,firstAt:Date.UTC(2026,9,11)},{key:'population',count:747,firstAt:Date.UTC(2026,5,26)}]}
 const c=l.settle(s,p)
 l.grow(s,facts,p)
 assert.equal(c.land,12)
 assert.equal(c.growth.buildings,62)
 assert.equal(c.growth.floors,25)
 assert.equal(c.growth.themes.length,2)
 assert.equal(c.log.find(e=>e.text.includes('Quartier Santé')).at,Date.UTC(2026,9,11))
 const plan=l.islandPlan(c,0)
 assert.equal(plan.towerFloors,15)
 assert.ok(plan.buildings>=5)
 const before=c.log.length
 l.grow(s,{...facts,deliveries:3000},p)
 assert.equal(c.growth.floors,26)
 assert.equal(c.growth.buildings,63)
 assert.equal(c.land,13,'une nouvelle île à 3 000 livraisons')
 assert.ok(c.log.length>before)
 assert.ok(c.log[0].text.includes('Nouvelle île'))
 assert.ok(c.log.some(e=>e.text.includes('étage 26'))&&c.log.some(e=>e.text.includes('63 dans la ville')))
 l.grow(s,{...facts,deliveries:3000,themes:[...facts.themes,{key:'mobilite',count:8,firstAt:Date.UTC(2026,11,1)}]},p)
 assert.ok(c.log.some(e=>e.text.includes('Mobilité')))
 assert.equal(c.land,13,'pas de nouvelle île sans livraison supplémentaire')
})
test('Actions : construire, améliorer, fêter, offrir une pause, objectifs encaissés une fois',()=>{
 const s=state(),p=sample(24),c=l.settle(s,p)
 assert.ok(l.build(s,0,'jardin'));assert.equal(s.cash,18000-340)
 assert.ok(l.upgrade(s,0));assert.equal(c.levels[0],1)
 assert.equal(l.upgradeCost(s,0).cost,360)
 assert.equal(l.party(s,p,{supply:1}).ok,false,'fête impossible sans l’équipement du jour')
 s.day=5
 c.venues[0]=l.partyGoal(s.day)
 const cash=s.cash,r=l.party(s,p,{supply:1})
 assert.equal(r.ok,true);assert.equal(s.cash,cash-l.PARTY_COST+180)
 assert.equal(l.party(s,p,{supply:1}).ok,false,'pas deux fois le même jour')
 assert.ok(l.gift(s,p[0].key))
 const won=l.claimObjectives(s,{deliveries:0}).map(w=>w.key)
 assert.ok(won.includes('venue')&&won.includes('upgrade')&&won.includes('party'))
 assert.equal(l.claimObjectives(s,{deliveries:0}).length,0,'déjà encaissés')
 assert.ok(l.dailyIncome(s,p)>48,'revenu quotidien réel')
})
