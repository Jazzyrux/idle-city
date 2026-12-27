import {origin,venue,islandPlan} from './life.js'
export function quays({city,people,box,add,tree,tower,round,ball,roof,glow,night,rand,setLot}){
 for(let i=0;i<city.land;i++){
  const [X,Z]=origin(i),local=people.filter(a=>a.zone===i),count=local.length
  const v=venue(city,i),accent=[0xf27656,0x3689a5,0x18a58a,0xb579ae][i%4],plan=islandPlan(city,i)
  setLot(-i-2)
  function B(x,y,z,w,h,d,color,m){box(X+x,y,Z+z,w,h,d,color,m)}
  function R(x,y,z,w,h,d,color,m){add(round,X+x,y,Z+z,w,h,d,color,m)}
  function T(x,z,index){tree(X+x,Z+z,.55+rand(index)*.46,rand(index*3+1))}
  // Limestone revetment and stepped turf with recessed corners
  for(const [w,d] of [[11.6,10.3],[10.3,11.6]]){
   B(0,-.34,0,w,.30,d,0xd6bb8c)
   B(0,-.045,0,w-.24,.052,d-.24,i%2?0x99bf80:0x98c787)
  }
  B(0,.012,0,11.55, .022,1.24,0xdbcdb3)
  B(0,.011,0,11.55,.03,.48,0x6b8086)
  for(let k=-5;k<=5;k++)B(k,.042,0,.36,.008,.035,0xffebbc)
  if(i%4!==0){
   const len=2.78
   B(5.65+len/2,-.05,0,len,.09,.75,0x677c81)
   for(const side of [-1,1])B(5.65+len/2,.04,side*.38,len,.085,.035,0xffedc8)
  }
  if(i>=4)B(0,-.03,-7,.7,.075,2.7,0xab8e68)
  for(const x of [-4.5,-3.4,-1.2,1,3.2,3.75])B(x,.009,-1.95,.41,.018,3.9,0xe6d8b8)
  for(const x of [-4.5,-2.7,.3,3.6])B(x,.009,2,.46,.018,4,0xe6d8b8)
  for(let k=0;k<14;k++)T(-4.85+k*.74,4.96,i*110+k)
  for(let k=0;k<7;k++)T(-5.1,-4.7+k*.59,k+14)
  if(count){
   for(let j=0;j<4;j++){
    B(-3.72+j*.32,0,5.88,.27,.086,1.08,0xc19260)
    B(-3.72+j*.32,.09,6.36,.074,.17,.074,0x715143)
   }
   for(let n=0;n<4;n++){
    B(-3.14+n*.35,.06,.34,.18,.015,.45,0xfff9da)
    B(3.39+n*.21,.06,-.23,.105,.015,.62,0xfff9da)
   }
  }
  // Centre de données : les étages montent avec les livraisons réelles.
  const towerH=Math.max(.62,plan.towerFloors*.205)
  tower(X+4.71,Z-2.25,towerH,1.29,i+3,false)
  // Bâtiments nés des livraisons et des thèmes livrés (données réelles, datées dans le journal).
  const dataSpots=[[-4.78,-3.35],[4.78,-.95],[4.78,.95],[-4.72,2.6],[2.95,5.0],[4.15,5.0],[-2.55,5.0],[-3.85,5.0],[-4.78,-.1],[1.05,5.0],[-1.2,5.0],[4.78,2.7],[-4.78,.8],[.05,-4.98]]
  const block=(x,z,k,seed,h)=>{
   const w=.62+rand(seed)*.2,d=.56+rand(seed+3)*.22,hh=h??(.42+rand(seed+5)*.52),col=[0xe6dac5,0xcfdad6,0xdccdae,0xb9cdd2][k%4]
   B(x,0,z,w,hh,d,col)
   add(roof,X+x,hh,Z+z,w+.17,.17,d+.17,[0xd9654f,0x3f7a8e,0xcc9b52,0x557d68,0xb0567a][k%5])
   for(let f=0;f<Math.floor(hh/.26);f++)B(x,.12+f*.26,z,w+.03,.07,d+.03,night?0xffd375:0x4d7488,night?glow:undefined)
   B(x,0,z+d/2+.01,.15,.19,.04,0x5a4b49)
  }
  let bi=0
  for(;bi<Math.min(plan.buildings,dataSpots.length);bi++){const [sx,sz]=dataSpots[bi];block(sx,sz,bi,i*31+bi)}
  const themeCols=[0xd9654f,0x4d86b0,0xd7a04a,0x7f8f57,0x9b77b8,0x3f9c8b]
  plan.themes.forEach((th,n)=>{
   const [sx,sz]=dataSpots[Math.min(bi+n,dataSpots.length-1)]||dataSpots[0]
   const k=[...String(th.key||'')].reduce((h,c)=>h+c.charCodeAt(0),0)%themeCols.length
   const lvl=Math.min(3,1+Math.floor((th.count||0)/350)),h=.78+lvl*.2
   B(sx,0,sz,.86,h,.82,themeCols[k])
   add(roof,X+sx,h,Z+sz,1.02,.22,.98,themeCols[(k+2)%themeCols.length])
   for(let f=0;f<Math.floor(h/.24);f++)B(sx,.12+f*.24,sz,.88,.07,.84,night?0xffd375:0x3f6474,night?glow:undefined)
   add(ball,X+sx,h+.24,Z+sz,.2,.2,.2,themeCols[k],glow)
  })
  if(!count){
   for(let k=0;k<10;k++)T(rand(k+4)*7-3.5,rand(k+1)*2.2+1.5,k)
   continue
  }
  for(let k=0;k<Math.ceil(count/6);k++){
   const x=-3.4+k*2.2,h=.44+.22*Math.min(6,count-k*6)
   B(x,0,-4.55,1.58,h,1.12,[0xffebc0,0xfff1d7,0xe8b79f,0xf0d798][k])
   add(roof,X+x,h,Z-4.55,1.91,.48,1.48,accent)
   B(x+.45,h+.12,-4.62,.16,.41,.17,0xb96348)
   for(let f=0;f<Math.floor(h/.34);f++){
    for(let j=-1;j<=1;j++)B(x+j*.43,.12+f*.34,-3.98,.24,.18,.03,night?0xffd375:0x427087,night?glow:undefined)
    B(x+.8,.13+f*.34,-4.55,.03,.16,.71,night?0xffc866:0x50889b)
   }
   B(x,0,-3.96,.27,.31,.06,0x5a4b49)
   T(x-.88,-4.08,k*31)
  }
  // Bureau de quartier : lieu visitable depuis la carte, avec les bureaux réels des agents de l'île.
  B(2.45,0,-2.35,1.3,.86,1.05,0xe9dfcd)
  add(roof,X+2.45,.86,Z-2.35,1.55,.24,1.25,0x2f6f7e)
  B(2.45,.42,-1.82,.68,.1,.05,0x2f6f7e)
  for(let k=0;k<3;k++)B(2.05+k*.4,.14,-1.82,.22,.24,.04,night?0xffdc8f:0x4a7a8a,night?glow:undefined)
  B(2.45,0,-1.81,.28,.34,.05,0x6a5448)
  // Library and a workshop with a sawtooth roof.
  B(.17,0,-2.5,1.27,.65,1.05,0xf8e8c4)
  B(.17,.65,-2.5,1.45,.1,1.23,accent)
  for(let k=-2;k<=2;k++)B(.17+k*.22,0,-1.92,.08,.61,.11,0xfff5dd)
  B(4.7,0,2.15,1.45,.52,2.02,0xc6d1c6)
  for(let k=0;k<3;k++)add(roof,X+4.7,.52,Z+1.49+k*.65,1.64,.33,.74,0x447787)
  if(v==='atelier')for(let k=0;k<3;k++)R(4.4+k*.35,0,3.6,.29,1.02,.29,0x498393)
  // Two-tone court, nets, hoops
  B(-2.5,.02,-1.87,2.69,.018,1.63,0xfff5db)
  B(-2.5,.039,-1.87,2.58,.009,1.51,0xd57752)
  B(-2.5,.05,-1.87,.035,.01,1.51,0xffffff)
  R(-2.5,.05,-1.87,.55,.01,.55,0xf5b577)
  for(const x of [-3.75,-1.25]){
   B(x,.06,-1.87,.04,.42,.04,0xfff8ea)
   B(x,.43,-1.87,.05,.17,.38,0xfff6e3)
  }
  for(let k=0;k<3;k++){
   const x=1.27+k*.68
   R(x,.025,-1.23,.34,.19,.34,0x975f43)
   R(x,.2,-1.23,.033,.42,.033,0xfaf0df)
   add(roof,X+x,.61,Z-1.23,.68,.18,.68,k%2?0xffae44:0xd95440)
  }
  // Garden, pond, waterfront stage and benches
  R(-3.85,.015,3.4,2.13,.025,1.62,0xf6e2a2)
  R(-3.85,.04,3.4,1.92,.02,1.4,0x37b8c1)
  // Tiered fountain and beds grow with occupied lots, not elapsed time.
  R(-3.85,.06,3.4,.38,.1,.38,0xe6daba)
  R(-3.85,.16,3.4,.12,.15,.12,0x86b8b7)
  R(-3.85,.31,3.4,.25,.045,.25,0xffebc5)
  for(let band=0;band<Math.ceil(count/6);band++){
   const x=1.98+.73*band
   B(x,.02,4.16,.63,.07,.39,0x66895a)
   for(let j=0;j<6;j++){
    const h=.11+rand(73+i*17+band*6+j)*.16
    add(ball,X+x+(j%3-1)*.18,h,Z+4.16+(j<3?-.08:.08),.17,.15,.17,[0xff7d69,0xffda66,0xfff6cf,0xc498dd][band])
   }
  }
  for(let k=0;k<9;k++)T(-3.85+rand(k)*2.42,2.04+rand(k+2)*.65,k+i)
  for(let k=0;k<5;k++){B(-.84+k*.55,.04,2.28,.38,.13,.14,0x925b40);T(2.42,1.03+k*.68,k*18)}
  R(.3,.02,3.58,2.53,.11,1.61,0xc08a5e)
  if(v==='festival'){
   for(const j of [-1,1])B(.3+j,.12,3.99,.08,1.05,.08,0x513355)
   B(.3,1.14,3.99,2.13,.08,.09,0x513355)
   for(let k=-3;k<=3;k++)add(ball,X+.3+k*.29,1,Z+3.99,.14,.14,.14,[0xffda65,0xf97567,0x55e6c8][k+3-(Math.floor((k+3)/3)*3)],glow)
  }
  if(v==='jardin')for(let n=0;n<4;n++){
   B(1.32,.05,.94+n*.3,1.15,.04,.24,0x805738)
   for(let k=0;k<5;k++)add(ball,X+.88+k*.22,.09,Z+.94+n*.3,.13,.15,.13,k%2?0xf67769:0x517c3d)
  }
  if(v==='sport')for(let j=0;j<3;j++)R(-4+j*.33,.07,3.47,.2,.09,.88,j%2?0xf68644:0xffee95)
  for(let k=-4;k<=4;k+=2){
   R(k,.04,.54,.037,.54,.037,0x404954)
   add(ball,X+k,.57,Z+.54,.14,.17,.14,night?0xffcf51:0xfff7cc,glow)
  }
 }
 setLot(-1)
}
