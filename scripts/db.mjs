import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'
export function openDB(path=':memory:'){
 const db=new DatabaseSync(path)
 db.exec('CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)')
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE')
  try{const result=fn();db.exec('COMMIT');return result}
  catch(error){db.exec('ROLLBACK');throw error}
 }
 for(const name of readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort()){
  transaction(()=>{
   if(db.prepare('SELECT name FROM migrations WHERE name=?').get(name))return
   db.exec(readFileSync('drizzle/'+name,'utf8'))
   db.prepare('INSERT INTO migrations VALUES (?)').run(name)
  })
 }
 return {
  prepare(query){
   const statement=db.prepare(query)
   const bind=(...args)=>({bind,first:()=>statement.get(...args),all:()=>({results:statement.all(...args)}),run:()=>{const meta=statement.run(...args);return {meta:{...meta,last_row_id:meta.lastInsertRowid}}}})
   return bind()
  },
  exec:query=>db.exec(query),
  batch:items=>transaction(()=>items.map(item=>item.run()))
 }
}
