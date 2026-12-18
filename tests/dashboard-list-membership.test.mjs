import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';

// Exercise the real API handler and real SQL with a disposable database.
const db = new DatabaseSync(':memory:');
globalThis.__dashboardFixtureDb = db;
const hook = registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier === '@/lib/db') return {url:'data:text/javascript,export const getDb=()=>globalThis.__dashboardFixtureDb',shortCircuit:true};
  return nextResolve(specifier,context);
}});
const {default: handler} = await import('../pages/api/dashboard/stats.ts');
hook.deregister();
db.exec(`
CREATE TABLE lists(id TEXT PRIMARY KEY,name TEXT);
CREATE TABLE workflows(id TEXT PRIMARY KEY,name TEXT);
CREATE TABLE targets(id TEXT PRIMARY KEY,connection_requested_at TEXT,connected_at TEXT,message_sent_at TEXT,inmail_sent_at TEXT,last_replied_at TEXT,email_replied_at TEXT);
CREATE TABLE list_targets(list_id TEXT,target_id TEXT,PRIMARY KEY(list_id,target_id));
CREATE TABLE runs(id TEXT PRIMARY KEY,list_id TEXT,workflow_id TEXT,status TEXT);
CREATE TABLE run_profiles(run_id TEXT,target_id TEXT);
CREATE TABLE logs(run_id TEXT,target_id TEXT,message TEXT,created_at TEXT);
INSERT INTO lists VALUES ('a','A'),('b','B');
INSERT INTO workflows VALUES ('w','Workflow');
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
