// Admission is one conditional SQL statement even across distinct worker instances.
// A conversation holds a turn lease, never a model slot while waiting for a peer.
async function admit(db,agent,lane,id=crypto.randomUUID()){
 const now=Date.now(),turn=lane==='turn'
 const ttl=turn?110000:30000
 const key=[jobId,agent,lane,id]
 const insert=sql(db,`INSERT OR IGNORE INTO agent_runs(mission,agent,lane,id,started,expires,state)
 SELECT ?,?,?,?,?,?,'running' WHERE NOT EXISTS (
 SELECT 1 FROM agent_runs WHERE mission=? AND agent=? AND state='running'
 AND expires>? AND (lane='turn')=?)
 AND (?=1 OR (SELECT COUNT(*) FROM agent_runs WHERE mission=? AND state='running'
 AND expires>? AND lane!='turn')<4)`,...key,now,now+ttl,jobId,agent,now,+turn,+turn,jobId,now)
 const result=await db.batch([
  sql(db,"UPDATE agent_runs SET state='expired',finished=expires WHERE mission=? AND state='running' AND expires<=?",jobId,now),
  sql(db,"DELETE FROM agent_runs WHERE rowid IN (SELECT rowid FROM agent_runs WHERE mission=? AND finished<? LIMIT 100)",jobId,now-86400000),
  insert
 ])
 if(!result[2].meta.changes){
  const prior=await sql(db,'SELECT state FROM agent_runs WHERE mission=? AND agent=? AND lane=? AND id=?',...key).first()
  return {prior:prior?.state||'busy'}
 }
 return {id,async end(state){
  const at=Date.now()
  const row=await sql(db,`UPDATE agent_runs SET state=CASE WHEN expires<=? THEN 'expired' ELSE ? END,finished=?
   WHERE mission=? AND agent=? AND lane=? AND id=? AND state='running' RETURNING state`,at,state,at,...key).first()
  return row?.state===state
 }}
}
async function invokeAgent(db,agent,lane,fn){
 const lock=await admit(db,agent,lane)
 if(lock.prior)throw Object.assign(Error('busy'),{publicMessage:'Agent occupé ou capacité atteinte'})
 let value
 try{value=await fn()}catch(e){await lock.end('failed');throw e}
 if(!await lock.end('ok'))throw Object.assign(Error('expired'),{expired:true})
 return value
}
async function runtimeView(db,i){
 return (await sql(db,`SELECT lane,started,finished,expires,
 CASE WHEN state='running' AND expires<=? THEN 'expired' ELSE state END state
 FROM agent_runs WHERE mission=? AND agent=? ORDER BY started DESC LIMIT 12`,Date.now(),jobId,i).all()).results
}

// This read model never advances a cycle or takes an execution lock.
async function supervision(env){
 const now=Date.now(),db=env.DB
 const current=await sql(db,'SELECT snapshot,until_ms,owner FROM staff_state WHERE mission=?',jobId).first()
 const snapshot=JSON.parse(current?.snapshot||'{}')
 const people=snapshot.agents?.length?snapshot.agents:roster(snapshot,0)
 const metrics=(await sql(db,`SELECT agent,lane,
 SUM(state='running' AND expires>?) active,
 SUM(state='ok') succeeded,SUM(state='failed') failed,
 SUM(state='expired' OR (state='running' AND expires<=?)) expired,
 MAX(started) latest, ROUND(AVG(CASE WHEN state='ok' THEN finished-started END)) latency
 FROM agent_runs WHERE mission=? AND started>=? GROUP BY agent,lane ORDER BY agent,lane`,now,now,jobId,now-86400000).all()).results
 const slots=metrics.reduce((n,m)=>n+(m.lane==='turn'?0:m.active),0)
 return staffJson({relayOnline:env.DESK_GATEWAY===true&&!!env.DESK_CHAT,engine:env.GATEWAY?'OpenClaw':env.DESK_GATEWAY?'Bureaux standard · Postes OpenClaw':'Standard',chat:!!env.DESK_CHAT,browser:!!env.DESK_WEB,
  lock:current?.until_ms>now?(current.owner?'active':'sleep'):'free',until:current?.until_ms||0,
  slots,limit:4,metrics,people:people.map(({i,name,office,rights})=>({i,name,office,rights}))})
}
