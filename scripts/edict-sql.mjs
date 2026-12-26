// Génère la migration du pack Edict depuis le seul fichier de données public/data/ville/edict.json.
import {readFileSync,writeFileSync} from 'node:fs'
export function edictSql(){
 const pack=JSON.parse(readFileSync('public/data/ville/edict.json','utf8'))
 const org=JSON.parse(readFileSync('public/data/ville/organisation.json','utf8'))
 const q=v=>"'"+String(v).replaceAll("'","''").replace(/\s+/g,' ').trim()+"'"
 const bureau=id=>org.bureaux.find(b=>b.id===id)||org.bureaux[0]
 const roles=pack.roles||[]
 const parts=[]
 parts.push(`CREATE TABLE IF NOT EXISTS ville_edict_roles (
  id TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  titre TEXT NOT NULL,
  rang INTEGER NOT NULL,
  directive TEXT NOT NULL,
  office TEXT NOT NULL,
  peut_parler_a TEXT NOT NULL,
  profil INTEGER NOT NULL
);`)
 parts.push(`CREATE TABLE IF NOT EXISTS ville_edict_taches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titre TEXT NOT NULL,
  ordre TEXT NOT NULL,
  etat TEXT NOT NULL DEFAULT 'recue',
  plan TEXT,
  revue TEXT,
  revue_motif TEXT,
  distribution TEXT,
  resultats TEXT,
  rapport TEXT,
  auteur TEXT,
  cree INTEGER NOT NULL,
  maj INTEGER NOT NULL
);`)
 parts.push(`CREATE TABLE IF NOT EXISTS ville_edict_trace (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tache INTEGER,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ok INTEGER NOT NULL DEFAULT 1,
  at INTEGER NOT NULL
);`)
 parts.push(`CREATE TABLE IF NOT EXISTS ville_edict_robots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  fonction TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'actif',
  cout INTEGER NOT NULL DEFAULT 0,
  cree_par TEXT NOT NULL,
  bureau TEXT,
  tache INTEGER,
  at INTEGER NOT NULL
);`)
 parts.push(`CREATE TABLE IF NOT EXISTS ville_edict_creations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  cible TEXT NOT NULL,
  nom TEXT NOT NULL,
  bureau TEXT,
  parent TEXT,
  cout INTEGER NOT NULL DEFAULT 0,
  par TEXT NOT NULL,
  tache INTEGER,
  at INTEGER NOT NULL
);`)
 parts.push(`CREATE TABLE IF NOT EXISTS ville_edict_regles (
  cle TEXT PRIMARY KEY,
  valeur TEXT NOT NULL
);`)
 const regles=Object.entries(pack.regles||{}).map(([k,v])=>`(${q(k)},${q(JSON.stringify(v))})`).join(',')
 parts.push(`INSERT OR IGNORE INTO ville_edict_regles(cle,valeur) VALUES ${regles};`)
 const roleRows=roles.map((r,i)=>`(${q(r.id)},${q(r.name)},${q(r.titre)},${i+1},${q(r.directive)},${q(r.office)},${q(JSON.stringify(r.peutParlerA||[]))},${Number(r.profile)||0})`).join(',')
 parts.push(`INSERT OR IGNORE INTO ville_edict_roles(id,nom,titre,rang,directive,office,peut_parler_a,profil) VALUES ${roleRows};`)
 const charRows=roles.map(r=>{
  const b=bureau(r.office)
  const data={id:r.id,name:r.name,role:r.titre,office:b.id,chef:false,temperament:r.temperament||'',speech:r.speech||'',instruction:r.directive,directive:r.directive,tools:r.tools||[],connectors:r.connectors||[],permissions:r.permissions||['chat'],shift:b.id==='nuit'?'night':'day',building:b.building,room:b.room,profile:r.profile,glyph:r.glyph||'◆',model:'auto',pack:'edict',peutParlerA:r.peutParlerA||[]}
  return `(${q(r.id)},${q(JSON.stringify(data))},'ready','auto',(strftime('%s','now')*1000),(strftime('%s','now')*1000))`
 }).join(',')
 parts.push(`INSERT OR IGNORE INTO ville_personnages(id,data,status,model,created,updated) VALUES ${charRows};`)
 return parts.join('\n--> statement-breakpoint\n')+'\n'
}
export function writeEdictMigration(dir='drizzle'){
 writeFileSync(dir+'/0012_edict.sql',edictSql())
}
