import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {openLedger} from '../ledger.mjs';

const mission={id:'one',bureau:'office',agent:'worker',mandateId:'example',tool:'fixture',input:{b:1,a:2}};
function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'fixture-'));
  const path=join(dir,'state.sqlite');
  const conns=new Set();
  const open=(city='test')=>{const d=openLedger(path,city);conns.add(d);return d};
  const close=d=>{d.close();conns.delete(d)};
  t.after(()=>{for(const d of conns) d.close();rmSync(dir,{recursive:true,force:true})});
  const db=open();
  return {db,path,open,close};
}
test('only imported mandates and exact repeats',async t=>{
  const {db}=setup(t);
  await assert.rejects(db.run('one',assert.fail),/Unknown/);
  assert.throws(()=>db.importMandate({...mission,mandateId:''}));
  assert.throws(()=>db.importMandate({...mission,cityId:'other'}));
  const first=db.importMandate(mission);
  assert.deepEqual(db.importMandate({...mission,input:{a:2,b:1}}),first);
  assert.throws(()=>db.importMandate({...mission,agent:'other'}),/Conflicting/);
});
test('sleep survives reopening and leaves work ready',async t=>{
  const {db,open,close}=setup(t);
  db.importMandate(mission);
  assert.equal((await db.run('one',assert.fail)).status,'sleeping');
  db.setSleeping(false);db.setSleeping(true);close(db);
  const again=open();
  assert.equal((await again.run('one',assert.fail)).status,'sleeping');
  assert.equal(again.get('one').status,'ready');
});
test('two workers, one effect, durable proof and no replay',async t=>{
  const {db,open,close}=setup(t);
  db.importMandate(mission);db.setSleeping(false);
  const second=open();
  let release;
  const gate=new Promise(resolve=>release=resolve);
  let key;
  const pending=db.run('one',async(m,ctx)=>{
    assert.deepEqual(m,mission);key=ctx.idempotencyKey;await gate;return {rows:1};
  });
  assert.equal((await second.run('one',assert.fail)).status,'running');
  release();
  const actual=await pending;
  assert.equal(actual.status,'done');
  assert.equal(actual.proof.idempotencyKey,key);
  assert.deepEqual(actual.result,{rows:1});
  close(second);close(db);
  assert.deepEqual(await open().run('one',assert.fail),actual);
});
test('distinct tenants and no cross-city lock',async t=>{
  const {db,open}=setup(t);
  const other=open('other');
  db.importMandate(mission); other.importMandate(mission);
  db.setSleeping(false);
  assert.equal((await other.run('one',assert.fail)).status,'sleeping');
  other.setSleeping(false);
  const a=await db.run('one',()=>1), b=await other.run('one',()=>2);
  assert.notEqual(a.proof.idempotencyKey,b.proof.idempotencyKey);
  assert.equal(db.get('one').result,1);
});
test('uncertain effect and invalid result require bureau review',async t=>{
  const {db}=setup(t);
  db.setSleeping(false);
  for(const [id,fn] of [['failure',()=>{throw Error('private')}],['invalid',()=>NaN]]) {
    db.importMandate({...mission,id});
    await assert.rejects(db.run(id,fn));
    const state=await db.run(id,assert.fail);
    assert.equal(state.status,'review');
    assert.ok(!JSON.stringify(state).includes('private'));
  }
});
test('process crash never triggers replay',async t=>{
  const {db,path}=setup(t);
  db.importMandate(mission); db.setSleeping(false);
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import {openLedger} from '${new URL('../ledger.mjs',import.meta.url)}';
    await openLedger(process.argv[1],'test').run('one',()=>process.exit(9));
  `,path]);
  assert.equal(child.status,9);
  assert.equal((await db.run('one',assert.fail)).status,'running');
});
test('detects altered result',async t=>{
  const {db,path}=setup(t);
  db.importMandate(mission);db.setSleeping(false);
  await db.run('one',()=>1);
  const sql=new DatabaseSync(path);
  sql.exec("UPDATE idle_mandates SET output='2'");sql.close();
  assert.throws(()=>db.get('one'),/Evidence mismatch/);
});
