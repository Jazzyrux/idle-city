import {execFile} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// Explicit opt-in for a locally authenticated Codex CLI. Never pass the writer token.
export async function localModel(prompt){
 const cwd=await mkdtemp(join(tmpdir(),'idle-'))
 const {HOME,PATH,CODEX_HOME}=process.env
 try{
  return await new Promise((resolve,reject)=>{
   const child=execFile('codex',['exec','--skip-git-repo-check','--ephemeral','--ignore-user-config','--sandbox','read-only','-'],
    {cwd,env:{HOME,PATH,CODEX_HOME},timeout:30000,maxBuffer:1000000},
    (err,out)=>err?reject(Error('Codex indisponible')):resolve(out.trim()))
   child.stdin.on('error',()=>{})
   child.stdin.end('Sans outil ni accès au système, réponds exclusivement en JSON. '+prompt)
  })
 } finally {await rm(cwd,{recursive:true,force:true})}
}
