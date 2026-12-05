import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";import {createHash} from "node:crypto";
test("upstream license is preserved byte-for-byte and hosted-service restriction is not removed",()=>{
 const license=readFileSync("LICENSE");
 const hash=createHash("sha1").update(Buffer.from("blob "+license.length+"\0")).update(license).digest("hex");
 assert.equal(hash,"83303a53bd4dce8dbd8d0e2f4a1131cd6aa7534d");
 assert.match(license.toString(),/not offering it as a managed hosting service to third parties/);
 assert.match(readFileSync("docs/license-and-distribution-review.md","utf8"),/NO-GO/);
});
