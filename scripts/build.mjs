import {readFileSync,writeFileSync,rmSync,cpSync,mkdirSync,readdirSync} from 'node:fs';
import {writeEdictMigration} from './edict-sql.mjs';
writeEdictMigration();
const read=p=>readFileSync(p,'utf8')
const files={'/':read('index.html'),'/manifest.json':read('public/manifest.json')}
// Configuration des bassins d'inférence (direction payant / micro gratuit) : une seule source.
try{files['/data/ville/bassins.json']=read('deploiement/providers.json')}catch{}
for(const dir of ['src','public/data']) for(const f of readdirSync(dir,{recursive:true})) if(/\.(js|css|json)$/.test(f)&&!/^openclaw\.(js|css)$/.test(f)&&!(dir==='public/data'&&f==='italy-zones.json'))files['/'+dir.replace('public/','')+'/'+f]=read(dir+'/'+f)
// Les rôles du pack Edict rejoignent l'organisation servie, depuis leur seul fichier public/data/ville/edict.json.
{
 const org=JSON.parse(files['/data/ville/organisation.json']),pack=JSON.parse(files['/data/ville/edict.json'])
 const known=new Set(org.personnages.map(p=>p.id))
 for(const r of pack.roles||[]){
  if(known.has(r.id))continue
  const b=org.bureaux.find(x=>x.id===r.office)||org.bureaux[0]
  org.personnages.push({id:r.id,name:r.name,role:r.titre,office:b.id,chef:false,temperament:r.temperament||'',speech:r.speech||'',instruction:r.directive,directive:r.directive,tools:r.tools||[],connectors:r.connectors||[],permissions:r.permissions||['chat'],shift:b.id==='nuit'?'night':'day',building:b.building,room:b.room,profile:r.profile,glyph:r.glyph||'◆',model:'auto',pack:'edict',peutParlerA:r.peutParlerA||[]})
 }
 files['/data/ville/organisation.json']=JSON.stringify(org)
}
// Ancien écran (carte de l'île, chat, productions, activités) toujours servi sur /ancien.
files['/ancien']=read('public/ancien.html')
let code='const files='+JSON.stringify(files)+';\n'
for(const name of ['constants','rng','mind','world','sim']){
 const src=files['/src/game/'+name+'.js']
 const names=[...src.matchAll(/^export (?:function|const) (\w+)/gm)].map(m=>m[1])
 code+='const '+name+'=(()=>{\n'+src.replace(/^import (\{[^}]*\}) from '\.\/(\w+)\.js';/gm,(_,keys,mod)=>'const '+keys.replaceAll(' as ',':')+'='+mod+';').replace(/^export /gm,'')+'\nreturn {'+names+'}})();\n'
}
rmSync('dist',{recursive:true,force:true})
mkdirSync('dist/server',{recursive:true})
cpSync('drizzle','dist/drizzle',{recursive:true})
const live=Object.fromEntries(Object.entries(files).filter(([p])=>!/^\/src\/(game\/|bay\.|urban\.|main\.|ui\.|render\.|isle\.)/.test(p)))
const migrations=readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort().map(n=>[n,read('drizzle/'+n)])
writeFileSync('dist/server/index.js','const files='+JSON.stringify(live)+';\nconst migrations='+JSON.stringify(migrations)+';\n'+read('worker/work.js')+read('worker/atlas-mcp.js')+read('worker/observatory.js')+read('worker/pharmacies.js')+read('worker/outputs.js')+read('worker/relay.js')+read('worker/runtime.js')+read('worker/desk.js')+read('worker/modules.js')+read('worker/ecosystem.js')+read('worker/staff.js')+read('worker/starnet.js')+read('worker/ville.js')+read('worker/equipe.js')+read('worker/atlas-deliver.js')+read('worker/hierarchie.js')+read('worker/autonomie.js')+read('worker/budget.js')+read('worker/recrutement.js')+read('worker/starnet-tranche2.js')+read('worker/starnet-reel.js')+read('worker/openclaw-tranche3.js')+read('worker/openclaw-tranche4.js')+read('worker/openclaw-routines.js')+read('worker/openclaw-canaux.js')+read('worker/openclaw-reel.js')+read('worker/openclaw-mcp.js')+read('worker/openclaw-workflows.js')+read('worker/organisation-etendue.js')+read('worker/droits.js')+read('worker/github-ville.js')+read('worker/outbox.js')+read('worker/backlog.js')+read('worker/orchestration.js')+read('worker/agent-screen.js')+read('worker/agent-boucle.js')+read('worker/console.js')+read('worker/personnages.js')+read('worker/edict.js')+read('worker/edict-cycle.js')+read('worker/edict-api.js')+read('worker/truman.js')+read('worker/index.js'))
// Keep the optional Sextant publisher isolated from the production engine.
for(const path of ['index.html','src/bay.js','src/feed.js','src/star.js'])files[path==='index.html'?'/':'/'+path]=read('sextant/'+path)
const alternate='const files='+JSON.stringify(files)+';\n'+code.slice(code.indexOf('\n')+1)
writeFileSync('dist/server/sextant.js',alternate+['runtime','staff','index'].map(name=>read('sextant/worker/'+name+'.js')).join('\n'))
