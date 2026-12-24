import {DatabaseSync} from 'node:sqlite';
import {createHash, randomUUID} from 'node:crypto';

const digest = s => createHash('sha256').update(s).digest('hex');
function identifier(value) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 512)
    throw new TypeError('Expected a nonempty identifier with no surrounding whitespace');
  return value;
}
// Stable JSON for replay comparisons. Reject silent coercions such as NaN -> null.
function encode(value) {
  if (value === null || ['string','boolean'].includes(typeof value) || Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + Array.from(value, encode).join(',') + ']';
  if (typeof value !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))
    throw new TypeError('Expected plain JSON');
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+encode(value[k])).join(',') + '}';
}
const now = () => new Date().toISOString();

// Server-side only. All workers for one city must share the same durable local file.
export function openLedger(path, cityId) {
  identifier(cityId);
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS idle_cities (
      city TEXT PRIMARY KEY, sleeping INTEGER NOT NULL DEFAULT 1 CHECK (sleeping IN (0,1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS idle_mandates (
      city TEXT NOT NULL REFERENCES idle_cities(city), id TEXT NOT NULL,
      mission TEXT NOT NULL, imported TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('ready','running','review','done')),
      attempt TEXT, started TEXT, finished TEXT, output TEXT, proof TEXT,
      PRIMARY KEY(city,id)
    ) STRICT;
  `);
  db.prepare('INSERT OR IGNORE INTO idle_cities(city) VALUES (?)').run(cityId);
  function atomic(f) {
    db.exec('BEGIN IMMEDIATE');
    try { const data=f(); db.exec('COMMIT'); return data; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const load = id => {
    const row = db.prepare('SELECT * FROM idle_mandates WHERE city=? AND id=?').get(cityId,identifier(id));
    if (!row) throw new Error('Unknown mandate');
    return row;
  };
  const key = id => digest(encode([cityId,id]));
  function evidence(row) {
    return {cityId, id:row.id, attempt:row.attempt, idempotencyKey:key(row.id),
      started:row.started, finished:row.finished, missionSha256:digest(row.mission),
      resultSha256:digest(row.output)};
  }
  function view(row) {
    const data = {mission:JSON.parse(row.mission), status:row.status, imported:row.imported,
      attempt:row.attempt, started:row.started, finished:row.finished};
    if (row.status==='done') {
      if (row.proof !== encode(evidence(row))) throw new Error('Evidence mismatch');
      data.proof=JSON.parse(row.proof);
      data.result=JSON.parse(row.output);
    }
    return data;
  }
  function importMandate(mission) {
    const {id,bureau,agent,tool,input,mandateId}=mission;
    for (const field of [id,bureau,agent,tool,mandateId]) identifier(field);
    if (mission.cityId !== undefined && mission.cityId !== cityId) throw new Error('Wrong city');
    const content=encode({id,bureau,agent,tool,input,mandateId});
    return atomic(()=>{
      db.prepare("INSERT OR IGNORE INTO idle_mandates(city,id,mission,imported,status) VALUES(?,?,?,?,'ready')")
        .run(cityId,id,content,now());
      const row=load(id);
      if (row.mission !== content) throw new Error('Conflicting mandate');
      return view(row);
    });
  }
  function setSleeping(flag) {
    if (typeof flag !== 'boolean') throw new TypeError('Expected boolean');
    db.prepare('UPDATE idle_cities SET sleeping=? WHERE city=?').run(Number(flag),cityId);
  }
  async function run(id, execute) {
    if (typeof execute !== 'function') throw new TypeError('Expected an executor');
    const attempt=randomUUID();
    const claim=atomic(()=>{
      const row=load(id);
      if (row.status!=='ready') return {skip:view(row)};
      if (db.prepare('SELECT sleeping FROM idle_cities WHERE city=?').get(cityId).sleeping)
        return {skip:{status:'sleeping'}};
      db.prepare("UPDATE idle_mandates SET status='running',attempt=?,started=? WHERE city=? AND id=?")
        .run(attempt,now(),cityId,id);
      return {mission:JSON.parse(row.mission)};
    });
    if (claim.skip) return claim.skip;
    // Never hold a transaction over an external call. An interrupted attempt remains
    // running until reconciled by its bureau. There is no automatic replay.
    try {
      const output=encode(await execute(claim.mission,{idempotencyKey:key(id)}));
      return atomic(()=>{
        const row=load(id);
        if (row.attempt!==attempt || row.status!=='running') throw new Error('Claim lost');
        const finished=now();
        const proof=encode(evidence({...row,output,finished}));
        db.prepare("UPDATE idle_mandates SET status='done',finished=?,output=?,proof=? WHERE city=? AND id=?")
          .run(finished,output,proof,cityId,id);
        return view(load(id));
      });
    } catch (err) {
      db.prepare("UPDATE idle_mandates SET status='review',finished=? WHERE city=? AND id=? AND status='running' AND attempt=?")
        .run(now(),cityId,id,attempt);
      throw err;
    }
  }
  return {isSleeping:()=>Boolean(db.prepare("SELECT sleeping FROM idle_cities WHERE city=?").get(cityId).sleeping),importMandate, setSleeping, run, get:id=>view(load(id)), close:()=>db.close()};
}
