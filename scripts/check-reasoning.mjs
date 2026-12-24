import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const input=JSON.stringify({model:'auto-reasoning',max_tokens:1000,response_format:{type:'json_object'},messages:[{role:'user',content:'Réponds uniquement en JSON avec la clé total numérique. Un bureau a traité 17 lignes puis 25. Combien au total ?'}]})
const result=JSON.parse(execFileSync('curl',['-q','-fsS','--max-time','45','-H','Content-Type: application/json','--data-binary','@-','https://api.free.ai/v1/chat/completions'],{input}))
assert.equal(JSON.parse(result.choices[0].message.content).total,42)
console.log('Réponse validée',result.model, result.usage?.total_tokens)
