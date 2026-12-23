import {readFileSync,writeFileSync,rmSync,cpSync,mkdirSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8')
const files={'/':read('index.html'),'/manifest.json':read('public/manifest.json')}
for(const dir of ['src','public/data']) for(const f of readdirSync(dir,{recursive:true})) if(/\.(js|css|json)$/.test(f))files['/'+dir.replace('public/','')+'/'+f]=read(dir+'/'+f)
let code='const files='+JSON.stringify(files)+';\n'
for(const name of ['constants','rng','mind','world','sim']){
 const src=files['/src/game/'+name+'.js']
 const names=[...src.matchAll(/^export (?:function|const) (\w+)/gm)].map(m=>m[1])
 code+='const '+name+'=(()=>{\n'+src.replace(/^import (\{[^}]*\}) from '\.\/(\w+)\.js';/gm,(_,keys,mod)=>'const '+keys.replaceAll(' as ',':')+'='+mod+';').replace(/^export /gm,'')+'\nreturn {'+names+'}})();\n'
}
rmSync('dist',{recursive:true,force:true})
mkdirSync('dist/server',{recursive:true})

cpSync('drizzle','dist/drizzle',{recursive:true})
writeFileSync('dist/server/index.js',code+read('worker/runtime.js')+read('worker/staff.js')+read('worker/index.js'))
