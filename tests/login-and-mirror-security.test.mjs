import test from "node:test";
import assert from "node:assert/strict";
import { trustedLoginPage, parseAccountLoginAction, isStoredAccountEmail } from "../lib/linkedin/login-policy.ts";
import { mirrorIgnorePattern } from "../scripts/mirror-ee.js";

test("authentication page classification validates HTTPS origin and pathname",()=>{
  assert.equal(trustedLoginPage("https://www.linkedin.com/feed/"),"authenticated");
  assert.equal(trustedLoginPage("https://linkedin.com/sales/home"),"authenticated");
  assert.equal(trustedLoginPage("https://www.linkedin.com/checkpoint/challenge/fixture"),"checkpoint");
  assert.equal(trustedLoginPage("https://www.linkedin.com/login?next=/feed/"),"other");
  for(const url of [
    "https://example.invalid/feed/",
    "https://example.invalid/?target=https://www.linkedin.com/sales/home",
    "https://www.linkedin.com.example.invalid/feed/",
    "https://linkedin.com@example.invalid/feed/",
    "http://www.linkedin.com/feed/",
    "https://www.linkedin.com:8443/feed/",
    "not-a-url",
  ]) assert.equal(trustedLoginPage(url),"untrusted");
});
test("login dispatch accepts only explicitly validated request actions",()=>{
  for(const value of [null,[],{}, {step:"unknown"},{step:"start",email:"fixture@example.invalid"},
    {step:"start",email:[],password:"fixture"},{step:"verify",code:[]},
    {step:"verify",code:" "},{step:"await",password:"fixture"}]) assert.equal(parseAccountLoginAction(value),null);
  assert.deepEqual(parseAccountLoginAction({step:"start",email:"fixture@example.invalid",password:"fixture"}),{step:"start",email:"fixture@example.invalid",password:"fixture"});
  assert.deepEqual(parseAccountLoginAction({step:"verify",code:" 123456 "}),{step:"verify",code:"123456"});
  assert.deepEqual(parseAccountLoginAction({step:"await"}),{step:"await"});
  assert.equal(isStoredAccountEmail("Fixture@example.invalid","fixture@example.invalid"),true);
  assert.equal(isStoredAccountEmail("other@example.invalid","fixture@example.invalid"),false);
});
test("literal mirror paths escape every gitignore metacharacter",()=>{
  assert.equal(mirrorIgnorePattern("api/[id]/file*[x]?.ts"),"/api/\\[id\\]/file\\*\\[x\\]\\?.ts");
  assert.equal(mirrorIgnorePattern("a #!.ts "),"/a\\ \\#\\!.ts\\ ");
  for(const value of ["","../outside","a/../outside","/absolute","a//b","a\nb","a\r\nb"]) assert.throws(()=>mirrorIgnorePattern(value));
});
