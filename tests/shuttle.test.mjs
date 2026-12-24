import test from 'node:test'
import assert from 'node:assert/strict'
import {shuttle,origin} from '../src/life.js'
test('Island shuttles stay on roads and turn without teleportation',()=>{
 for(let n=1;n<=4;n++){
  let prev=shuttle(0,n,0,1,0)
  for(let t=20;t<86000;t+=20){
   const [x,z,yaw]=shuttle(0,n,0,1,t)
   assert.ok(Math.hypot(x-prev[0],z-prev[1])<=.028001)
   assert.ok(x>=origin(n-1)[0]-5.33&&x<=origin(0)[0]+5.33)
   assert.ok(Math.abs(z-6)<=.146)
   assert.ok(Math.cos(yaw-prev[2])>.98)
   prev=[x,z,yaw]
  }
 }
})
