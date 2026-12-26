import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';

// Exercise the real API handler and real SQL with a disposable database.
const db = new DatabaseSync(':memory:');
globalThis.__dashboardFixtureDb = db;
const hook = registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier === '@/lib/db') return {url:'data:text/javascript,export const getDb=()=>globalThis.__dashboardFixtureDb',shortCircuit:true};
  if (specifier.startsWith('@/')) return nextResolve(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  return nextResolve(specifier,context);
}});
const {default: handler} = await import('../pages/api/dashboard/stats.ts');
hook.deregister();
db.exec(`
CREATE TABLE lists(id TEXT PRIMARY KEY,name TEXT);
CREATE TABLE workflows(id TEXT PRIMARY KEY,name TEXT,is_test INTEGER NOT NULL DEFAULT 0);
CREATE TABLE targets(id TEXT PRIMARY KEY,connection_requested_at TEXT,connected_at TEXT,message_sent_at TEXT,inmail_sent_at TEXT,last_replied_at TEXT,email_replied_at TEXT);
CREATE TABLE list_targets(list_id TEXT,target_id TEXT,PRIMARY KEY(list_id,target_id));
CREATE TABLE runs(id TEXT PRIMARY KEY,list_id TEXT,workflow_id TEXT,status TEXT);
CREATE TABLE run_profiles(run_id TEXT,target_id TEXT);
CREATE TABLE logs(run_id TEXT,target_id TEXT,message TEXT,created_at TEXT);
INSERT INTO lists VALUES ('a','A'),('b','B');
INSERT INTO workflows(id,name) VALUES ('w','Workflow');
INSERT INTO targets(id) VALUES ('one'),('two'),('three');
INSERT INTO list_targets VALUES ('a','one'),('a','two'),('b','two'),('b','three');
`);
function request(query={}) {
  let status=200, body;
  const res={status(n){status=n;return this},json(x){body=x;return this},end(){return this}};
  handler({method:'GET',query},res);
  return {status,body};
}
test('list membership is reported before a campaign exists; global count deduplicates shared contacts',()=>{
  const a=request({list_id:'a'}), b=request({list_id:'b'}), global=request();
  assert.equal(a.status,200); assert.equal(a.body.totals.total_targets,2);
  assert.equal(b.body.totals.total_targets,2);
  assert.equal(global.body.totals.total_targets,3);
  assert.equal(a.body.totals.connections_requested,0);
});
test('list membership remains independent of workflow enrollment and duplicates across runs',()=>{
  db.exec("INSERT INTO runs VALUES ('r','a','w','completed'),('r2','a','w','completed'); INSERT INTO run_profiles VALUES ('r','one'),('r2','one')");
  assert.equal(request({list_id:'a'}).body.totals.total_targets,2);
  assert.equal(request({workflow_id:'w'}).body.totals.total_targets,1);
});
test('ambiguous filters are rejected and fractional durations are normalized',()=>{
  assert.equal(request({list_id:'a',workflow_id:'w'}).status,400);
  assert.equal(request({days:'7.8'}).body.activity.length,7);
});
test('a test campaign keeps its own numbers and stays out of the overall ones',()=>{
  db.exec(`INSERT INTO lists VALUES ('t','Tried'); INSERT INTO workflows VALUES ('x','Tried',0); INSERT INTO targets(id,email_replied_at) VALUES ('me','2026-12-26'); INSERT INTO list_targets VALUES ('t','me');
    INSERT INTO runs VALUES ('rx','t','x','completed'),('none',NULL,'w','completed'); INSERT INTO run_profiles VALUES ('rx','me');
    INSERT INTO logs VALUES ('rx','me','Email sent to me',datetime('now')),('r','one','Email sent to one',datetime('now')),(NULL,'one','Email sent to one',datetime('now'))`);
  const numbers=()=>{const {totals:t,today,activity}=request().body;return [t.total_targets,t.emails_sent,t.email_replies,t.total_lists,t.total_workflows,today.emails_today,activity.at(-1).emails]};
  assert.deepEqual(numbers(),[4,3,1,3,2,3,3]);
  db.exec("UPDATE workflows SET is_test=1 WHERE id='x'"); assert.deepEqual(numbers(),[3,2,0,2,1,2,2]);
  const own=request({workflow_id:'x'}).body; assert.deepEqual([own.totals.total_targets,own.totals.emails_sent,own.totals.email_replies],[1,1,1]);
  assert.equal(own.today.emails_today,3,'and what it did today'); db.exec("UPDATE runs SET status='running' WHERE id='rx'"); assert.equal(request().body.totals.active_runs,0); db.exec("UPDATE runs SET status='completed' WHERE id='rx'");
  assert.ok(own.lists.some(l=>l.id==='t')&&own.workflows.some(w=>w.id==='x'),'both can still be chosen');
  db.exec("INSERT INTO runs VALUES ('real','t','w','running')"); assert.deepEqual(numbers().slice(0,4),[4,2,1,3],'a list that a real campaign uses counts');
  assert.deepEqual(db.prepare("SELECT count(*) n FROM logs WHERE run_id='rx'").get().n,1,'nothing was deleted');
});
