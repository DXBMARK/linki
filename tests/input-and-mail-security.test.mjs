import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import tls from 'node:tls';
import Database from 'better-sqlite3';
import { importCsv } from '../lib/csv-import.ts';
import { testSmtpConnection, testImapConnection } from '../lib/email/sender.ts';

function database(){
  const db=new Database(':memory:');
  db.exec('CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT, domain TEXT, website TEXT); CREATE TABLE targets (id TEXT PRIMARY KEY, company_id TEXT, linkedin_url TEXT UNIQUE, sales_nav_url TEXT, email TEXT, full_name TEXT, first_name TEXT, last_name TEXT, title TEXT, company TEXT, location TEXT, city TEXT, country TEXT, phone TEXT, headline TEXT, summary TEXT, notes TEXT); CREATE TABLE list_targets (list_id TEXT,target_id TEXT,PRIMARY KEY(list_id,target_id));');
  return db;
}
test('CSV rejects lookalike, credential-bearing and non-HTTPS profile references',()=>{
  const db=database();
  try{
    const csv='linkedin_url,email\nhttps://example.invalid/linkedin.com/in/fixture,\nhttps://linkedin.com@example.invalid/in/fixture,\nhttp://www.linkedin.com/in/fixture,\nhttps://www.linkedin.com/in/fixture,';
    const result=importCsv(db,'fixture',csv);
    assert.equal(result.imported,1);
    assert.equal(result.errors.length,3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM targets').get().n,1);
  }finally{db.close();}
});
test('CSV rejects malformed quoted data without writing partial rows',()=>{
  const db=database();
  try{
    const result=importCsv(db,'fixture','email,first_name\nfixture@example.invalid,Fixture\nother@example.invalid,"unterminated');
    assert.equal(result.imported,0);
    assert.ok(result.errors.length);
    assert.equal(db.prepare('SELECT count(*) AS n FROM targets').get().n,0);
  }finally{db.close();}
});
test('CSV rejects a batch over 5000 rows without partial writes',()=>{
  const db=database();
  try{
    const result=importCsv(db,'fixture','email\n'+Array.from({length:5001},(_,i)=>'fixture'+i+'@example.invalid').join('\n'));
    assert.equal(result.imported,0);
    assert.ok(result.errors.length);
    assert.equal(db.prepare('SELECT count(*) AS n FROM targets').get().n,0);
  }finally{db.close();}
});
test('SMTP and IMAP reject an untrusted local certificate before authentication', {timeout:35000}, async()=>{
  const dir=mkdtempSync(join(tmpdir(),'linki-tls-fixture-'));
  let server; const sockets=new Set(); let authenticated=0; let secure=0;
  try{
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem')],{stdio:'ignore'});
    let protocol='smtp';
    server=tls.createServer({key:readFileSync(join(dir,'key.pem')),cert:readFileSync(join(dir,'cert.pem'))},socket=>{
      secure++;
      socket.on('error',()=>{});
      socket.write(protocol==='smtp'?'220 localhost ESMTP fixture\r\n':'* OK IMAP fixture\r\n');
      socket.on('data',data=>{
        const s=data.toString();
        if(/AUTH|LOGIN/i.test(s))authenticated++;
        socket.destroy();
      });
    });
    server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
    server.on('tlsClientError',()=>{});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const port=server.address().port;
    const smtp=await testSmtpConnection({from_email:'fixture@example.invalid',from_name:null,smtp_host:'127.0.0.1',smtp_port:port,smtp_secure:1,username:'fixture',password:'fixture'});
    assert.ok(typeof smtp==='string');
    protocol='imap';
    const imap=await testImapConnection({imap_host:'127.0.0.1',imap_port:port,username:'fixture',password:'fixture',imap_username:null,imap_password:null});
    assert.ok(typeof imap==='string');
    assert.equal(secure,0,'untrusted TLS connection must never complete');
    assert.equal(authenticated,0);
  }finally{
    for(const s of sockets)s.destroy();
    if(server)await new Promise(resolve=>server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  }
});
