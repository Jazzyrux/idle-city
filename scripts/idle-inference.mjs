import http from 'node:http'
const {getLlama,LlamaChatSession}=await import(process.env.IDLE_LLAMA_MODULE||'node-llama-cpp')
const llama=await getLlama({gpu:false,build:'never'})
const model=await llama.loadModel({modelPath:process.env.IDLE_GGUF})
const context=await model.createContext({contextSize:4096,threads:6})
const grammar=await llama.getGrammarFor('json')
let lane=Promise.resolve()
async function generate(messages){
 const q=messages.filter(m=>m.role==='user').at(-1)?.content
 const prompt=(typeof q==='string'?q:JSON.stringify(q)).slice(-6500)
 const sequence=context.getSequence()
 const session=new LlamaChatSession({contextSequence:sequence,systemPrompt:'Tu es un agent de bureau francophone. Réponds exclusivement en JSON. Pour une question de dialogue, renvoie {"text":"réponse en français, courte et factuelle"}. Pour une décision de bureau suis le schéma JSON demandé. Ne prétends jamais avoir effectué une action.'})
 try{return await session.prompt(prompt,{temperature:0.1,maxTokens:165,grammar})}
 finally{session.dispose();sequence.dispose()}
}
http.createServer(async(req,res)=>{
 try{
 if(req.url!='/v1/chat/completions'||req.method!=='POST')return res.writeHead(404).end()
 let raw=''
 for await(const chunk of req)raw+=chunk
 const data=JSON.parse(raw)
 const task=lane.then(()=>generate(data.messages))
 lane=task.catch(()=>{})
 const content=await task
 const base={id:'chatcmpl-'+crypto.randomUUID(),created:Math.floor(Date.now()/1000),model:'auto'}
 const message={role:'assistant',content}
 if(data.stream){
  res.writeHead(200,{'content-type':'text/event-stream'})
  res.end('data: '+JSON.stringify({...base,object:'chat.completion.chunk',choices:[{index:0,delta:message,finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n')
 }else res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({...base,object:'chat.completion',choices:[{index:0,message,finish_reason:'stop'}]}))
 }catch(e){console.log('local inference failed',e.name);res.writeHead(502).end()}
}).listen(18897,'127.0.0.1')
