import {createInterface} from "node:readline"
import {setTimeout as wait} from 'node:timers/promises'
export async function run({web,chat,gateway}){
 let key=process.env.IDLE_RELAY_KEY,access=process.env.IDLE_SITE_ACCESS
 if(!key&&!access){
 const input=createInterface({input:process.stdin,terminal:false})
 ;({key,access}=JSON.parse(await new Promise(ok=>input.once("line",ok))))
 input.close()
 }
 if(!key||!access)throw Error('Missing relay credentials')
 delete process.env.IDLE_RELAY_KEY
 delete process.env.IDLE_SITE_ACCESS
 const send=async body=>{
  const res=await fetch('https://idle-city.advent-8694.chatgpt.site/api/staff/relay',{method:'POST',redirect:'error',signal:AbortSignal.timeout(13000),
   headers:{'content-type':'application/json','x-idle-key':key,'OAI-Sites-Authorization':'Bearer '+access},body:JSON.stringify(body)})
  if(res.status!==200)throw Error(String(res.status))
  return res.json()
 }
 async function handle({id,kind,i,data}){
  let result={ok:false}
  try{
   if(!Number.isInteger(i)||i<0||i>=96)throw Error()
   let value
   if(kind==='chat')value=await chat({...data,agent:i})
   else if(kind==='web')value=await web.act(i,data)
   else if(kind==='office'){
    const response=await gateway(i,data)
    if(!response.ok)throw Error()
    value=await response.json()
   }else throw Error()
   result={ok:true,value}
  }catch{}
  console.log('Relay task',kind,result.ok)
  await send({id,result})
 }
 let errors=0
 while(errors<8){
  try{
   const {tasks}=await send({})
   if(!Array.isArray(tasks))throw Error()
   for(const t of tasks)void handle(t).catch(()=>console.log('Response failed'))
   errors=0
  }catch(e){errors++;console.log('Relay unavailable',Number(e.message)||0)}
  await wait(3200)
 }
 throw Error('Relay unavailable')
}
