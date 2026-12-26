import {readFileSync,writeFileSync,rmSync,cpSync,mkdirSync,readdirSync} from 'node:fs';
import {writeEdictMigration} from './edict-sql.mjs';
writeEdictMigration();
const read=p=>readFileSync(p,'utf8')
const files={'/':read('index.html'),'/manifest.json':read('public/manifest.json')}
for(const dir of ['src','public/data']) for(const f of readdirSync(dir,{recursive:true})) if(/\.(js|css|json)$/.test(f)&&!/^openclaw\.(js|css)$/.test(f))files['/'+dir.replace('public/','')+'/'+f]=read(dir+'/'+f)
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
writeFileSync('dist/server/index.js','const files='+JSON.stringify(live)+';\nconst migrations='+JSON.stringify(migrations)+';\n'+read('worker/work.js')+read('worker/atlas-mcp.js')+read('worker/observatory.js')+read('worker/pharmacies.js')+read('worker/outputs.js')+read('worker/relay.js')+read('worker/runtime.js')+read('worker/desk.js')+read('worker/modules.js')+read('worker/ecosystem.js')+read('worker/staff.js')+read('worker/starnet.js')+read('worker/ville.js')+read('worker/personnages.js')+read('worker/edict.js')+read('worker/index.js'))
// Keep the optional Sextant publisher isolated from the production engine.
for(const path of ['index.html','src/bay.js','src/feed.js','src/star.js'])files[path==='index.html'?'/':'/'+path]=read('sextant/'+path)
const alternate='const files='+JSON.stringify(files)+';\n'+code.slice(code.indexOf('\n')+1)
writeFileSync('dist/server/sextant.js',alternate+['runtime','staff','index'].map(name=>read('sextant/worker/'+name+'.js')).join('\n'))
