import test from "node:test";
import assert from "node:assert/strict";
import { isRateLimited } from "../lib/rate-limit.ts";
import { encryptSecret, decryptSecret } from "../lib/crypto.ts";
test("untrusted forwarded headers cannot create unlimited login buckets",()=>{
  const key="test-spoofed-header";
  for(let i=0;i<3;i++)assert.equal(isRateLimited({headers:{"x-forwarded-for":"192.0.2."+i},socket:{remoteAddress:"127.0.0.1"}},key,3,60000),false);
  assert.equal(isRateLimited({headers:{"x-real-ip":"192.0.2.99"},socket:{remoteAddress:"127.0.0.1"}},key,3,60000),true);
});
test("weak encryption configuration fails closed and valid secrets round-trip",()=>{
 const previous=process.env.NEXTAUTH_SECRET;
 try{
  process.env.NEXTAUTH_SECRET="weak";assert.throws(()=>encryptSecret("fixture"));
  process.env.NEXTAUTH_SECRET="synthetic-fixture-secret".repeat(3);
  const encoded=encryptSecret("fixture");assert.notEqual(encoded,"fixture");assert.equal(decryptSecret(encoded),"fixture");
  process.env.NEXTAUTH_SECRET="different-synthetic-secret".repeat(3);
  assert.throws(()=>decryptSecret(encoded));
 }finally{if(previous===undefined)delete process.env.NEXTAUTH_SECRET;else process.env.NEXTAUTH_SECRET=previous;}
});
