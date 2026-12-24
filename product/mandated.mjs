import {callTool,ensure} from './providers.mjs'
// Server-side boundary. Only supply a trusted bureau grant and the current agent's connector.
export async function runGranted(ledger,grant,connector,allowed=[]){
 const {cityId,agent,bureau,mandateId,id,tool,connectorId,endpoint,args}=grant
 ensure(connector.id===connectorId&&connector.endpoint===endpoint&&connector.category==='tool','Connexion non autorisée')
 ensure(connector.tools.some(t=>t.name===tool),'Outil non autorisé')
 ledger.importMandate({cityId,id,bureau,agent,tool,mandateId,input:{connectorId,endpoint,args}})
 return ledger.run(id,async m=>{
  const raw=await callTool(connector,m.tool,m.input.args,allowed)
  return JSON.parse(raw)
 })
}
