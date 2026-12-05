import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { encode, decode } from "next-auth/jwt";
import { encryptSecret, decryptSecret } from "../lib/crypto.ts";
import { rotateDatabaseCopy } from "../scripts/rotate-encrypted-secrets.mjs";
test("offline rotation preserves original database and rotates every credential column atomically", () => {
  const dir = mkdtempSync(join(tmpdir(),"linki-rotation-"));
  const oldKey = randomBytes(32).toString("hex"), newKey = randomBytes(32).toString("hex");
  const source=join(dir,"original.db"), destination=join(dir,"rotated.db"), wrong=join(dir,"wrong.db");
  try {
    const db = new Database(source);
    db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY, cookies_json TEXT); CREATE TABLE email_accounts(id TEXT PRIMARY KEY,password TEXT,imap_password TEXT); CREATE TABLE integrations(key TEXT PRIMARY KEY,api_key TEXT); CREATE TABLE users(id TEXT PRIMARY KEY,password_hash TEXT)");
    db.prepare("INSERT INTO accounts VALUES (?,?)").run("a",encryptSecret("synthetic-cookie",oldKey));
    db.prepare("INSERT INTO email_accounts VALUES (?,?,?)").run("a",encryptSecret("synthetic-smtp",oldKey),encryptSecret("synthetic-imap",oldKey));
    db.prepare("INSERT INTO email_accounts VALUES (?,?,?)").run("b",encryptSecret("synthetic-smtp2",oldKey),null);
    db.prepare("INSERT INTO integrations VALUES (?,?)").run("a",encryptSecret("synthetic-key",oldKey));
    db.prepare("INSERT INTO users VALUES (?,?)").run("u","synthetic-hash");
    db.close();
    const before=readFileSync(source);
    assert.throws(()=>rotateDatabaseCopy(source,wrong,randomBytes(32).toString("hex"),newKey));
    assert.equal(existsSync(wrong),false);
    assert.throws(()=>rotateDatabaseCopy(source,source,oldKey,newKey));
    const counts=rotateDatabaseCopy(source,destination,oldKey,newKey);
    assert.deepEqual(counts,{"accounts.cookies_json":1,"email_accounts.password":2,"email_accounts.imap_password":1,"integrations.api_key":1});
    assert.deepEqual(readFileSync(source),before);
    assert.equal(statSync(destination).mode & 0o777,0o600);
    assert.throws(()=>rotateDatabaseCopy(source,destination,oldKey,newKey));
    const rotated=new Database(destination,{readonly:true});
    try {
      const cookie=rotated.prepare("SELECT cookies_json AS secret FROM accounts").get().secret;
      assert.equal(decryptSecret(cookie,newKey),"synthetic-cookie");
      assert.throws(()=>decryptSecret(cookie,oldKey));
      const email=rotated.prepare("SELECT * FROM email_accounts WHERE id='a'").get();
      assert.equal(decryptSecret(email.password,newKey),"synthetic-smtp");
      assert.equal(decryptSecret(email.imap_password,newKey),"synthetic-imap");
      assert.equal(rotated.prepare("SELECT imap_password FROM email_accounts WHERE id='b'").get().imap_password,null);
      assert.equal(decryptSecret(rotated.prepare("SELECT api_key FROM integrations").get().api_key,newKey),"synthetic-key");
      assert.equal(rotated.prepare("SELECT password_hash FROM users").get().password_hash,"synthetic-hash");
    } finally { rotated.close(); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test("rotating the NextAuth secret invalidates previous JWTs",async()=>{
  const oldKey=randomBytes(32).toString("hex"),newKey=randomBytes(32).toString("hex");
  const token=await encode({secret:oldKey,token:{sub:"fixture"},maxAge:60});
  assert.equal((await decode({secret:oldKey,token})).sub,"fixture");
  await assert.rejects(()=>decode({secret:newKey,token}));
});
