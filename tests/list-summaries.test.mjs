import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {getListSummaries} from '../lib/list-summaries.ts';

test('list summary counts membership once and chooses one deterministic active campaign',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE lists(id TEXT PRIMARY KEY,name TEXT,created_at TEXT);
      CREATE TABLE list_targets(list_id TEXT,target_id TEXT,PRIMARY KEY(list_id,target_id));
      CREATE TABLE targets(id TEXT PRIMARY KEY,email TEXT);
      INSERT INTO targets VALUES ('one','one@example.invalid'),('two',''),('three',NULL);
      CREATE TABLE workflows(id TEXT PRIMARY KEY,name TEXT);
      CREATE TABLE runs(id TEXT PRIMARY KEY,list_id TEXT,workflow_id TEXT,status TEXT,created_at TEXT);
      INSERT INTO lists VALUES ('a','A','2026-12-18'),('b','B','2026-12-17');
      INSERT INTO list_targets VALUES ('a','one'),('a','two');
      INSERT INTO workflows VALUES ('w','Running'),('w2','Paused');
      INSERT INTO runs VALUES ('r','a','w','running','2026-12-17'),('r2','a','w2','paused','2026-12-18'),('r3','a','w','running','2026-12-17'),('r4','b','w','completed','2026-12-18');
    `);
    const oldCount = db.prepare("SELECT COUNT(lt.target_id) AS n FROM lists l LEFT JOIN list_targets lt ON lt.list_id=l.id LEFT JOIN runs r ON r.list_id=l.id AND r.status IN ('running','paused') WHERE l.id='a' GROUP BY l.id").get().n;
    assert.equal(oldCount,6);
    const [a,b]=getListSummaries(db);
    assert.equal(a.target_count,2);
    assert.equal(a.email_count,1);
    assert.equal(b.email_count,0);
    assert.equal(a.active_run_id,'r3');
    assert.equal(a.active_workflow_name,'Running');
    assert.equal(b.target_count,0);
    assert.equal(b.active_run_id,null);
    db.exec("DELETE FROM list_targets WHERE list_id='a' AND target_id='one'");
    assert.equal(getListSummaries(db)[0].target_count,1);
  } finally {db.close();}
});
