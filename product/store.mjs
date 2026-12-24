import {openLedger} from './ledger.mjs'
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes,randomUUID,createCipheriv,createDecipheriv} from 'node:crypto'
import {ensure} from './providers.mjs'

export function library(root){
 mkdirSync(root,{recursive:true,mode:0o700})
 const vault=join(root,'vault.key')
 if(!existsSync(vault)){
  ensure(!readdirSync(root).some(f=>f.endsWith('.sqlite')),'Clé du coffre manquante')
  writeFileSync(vault,randomBytes(32),{mode:0o600,flag:'wx'})
 }
 const key=readFileSync(vault)
 ensure(key.length===32,'Clé du coffre invalide')
 const open=new Map()
 function city(id){
  ensure(/^[0-9a-f-]{36}$/.test(id)&&existsSync(join(root,id+'.sqlite')),'Ville inconnue')
  if(open.has(id))return open.get(id)
  const db=new DatabaseSync(join(root,id+'.sqlite'))
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000")
  const get=(q,...params)=>db.prepare(q).get(...params)
  const list=(q,...params)=>db.prepare(q).all(...params)
  const run=(q,...params)=>db.prepare(q).run(...params)
  function seal(name,secret){
   const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv)
   c.setAAD(Buffer.from(id+':'+name))
   return Buffer.concat([iv,c.update(secret,'utf8'),c.final(),c.getAuthTag()])
  }
  function unlock(row){
   const raw=Buffer.from(row.secret),c=createDecipheriv('aes-256-gcm',key,raw.subarray(0,12))
   c.setAAD(Buffer.from(id+':'+row.id))
   c.setAuthTag(raw.subarray(-16))
   return {...row,tools:JSON.parse(row.tools),key:Buffer.concat([c.update(raw.subarray(12,-16)),c.final()]).toString()}
  }
  const obj={id,db,ledger:openLedger(join(root,id+".sqlite"),id),get,list,run,seal,unlock}
  open.set(id,obj)
  return obj
 }
 function create(name,goal){
  const id=randomUUID()
  writeFileSync(join(root,id+'.sqlite'),'',{mode:0o600,flag:'wx'})
  const c=city(id)
  c.db.exec(`
  CREATE TABLE settings(name TEXT,goal TEXT);
  CREATE TABLE links(id TEXT PRIMARY KEY,category TEXT,label TEXT,protocol TEXT,endpoint TEXT,model TEXT,auth TEXT,secret BLOB,tools TEXT);
  CREATE TABLE agents(i INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,office TEXT,mission TEXT,permissions TEXT);
  CREATE TABLE jobs(id TEXT PRIMARY KEY,agent INTEGER,reviewer INTEGER,task TEXT,model TEXT,status TEXT,created INTEGER,proposal TEXT,observation TEXT,result TEXT,review TEXT,error TEXT);
  CREATE TABLE map(slot INTEGER PRIMARY KEY,rev INTEGER,body TEXT);
  `)
  c.run('INSERT INTO settings VALUES (?,?)',name,goal)
  return id
 }
 function ids(){return readdirSync(root).filter(f=>/^[0-9a-f-]{36}\.sqlite$/.test(f)).map(f=>f.slice(0,-7))}
 return {ids,city,create,close(){for(const c of open.values()){c.ledger.close();c.db.close()}}}
}
