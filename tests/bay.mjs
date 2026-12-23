import fs from 'node:fs'
import assert from 'node:assert/strict'
let js=fs.readFileSync('src/bay.js','utf8')
global.document={getElementById:()=>({}),querySelector:()=>({getContext:()=>({})})}
eval(js.split('import * as T')[0]+'economy();console.log(stats.balance);assert.ok(Number.isFinite(stats.balance));s.tiles.fill(0);economy();assert.equal(stats.balance,0)')
eval(js.split('import * as T')[0]+`
economy()
assert.ok(stats.employed>0)
let cars=flow.reduce((a,b)=>a+b,0)
s.stops=[8*30+8,12*30+12,16*30+16]
economy()
assert.equal(routes.length,2)
assert.ok(flow.reduce((a,b)=>a+b,0)<cars)
for(let k=0;k<45;k++)simulate()
console.log(stats.pop,stats.balance,s.cash)
assert.ok(Number.isFinite(s.cash))
s.tiles=s.tiles.map(v=>v===7?0:v);economy();assert.equal(stats.pop,0)
s.tiles=initial().map(v=>v===1?0:v);economy();assert.equal(stats.employed,0)
assert.equal(paths.length,0)
`)
eval(js.split('import * as T')[0]+`
s={tiles:initial().map(v=>v<0?v:0),cash:18000,day:1,tax:9,auto:true};economy()
for(let j=0;j<60;j++) simulate()
console.log('expansion',stats.pop,stats.jobs,stats.n,s.cash)
assert.ok(stats.pop>0 && stats.jobs>0 && s.events.length>0&&stats.n[1]>1)
s.auto=false
let before=s.tiles.join()
for(let j=0;j<12;j++)simulate()
assert.equal(s.tiles.join(),before)
`)
