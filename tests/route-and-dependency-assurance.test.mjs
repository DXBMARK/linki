import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { evaluationApi, operatorApi } from "../lib/internal-eval-policy.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
const require=createRequire(import.meta.url);
const inventory=JSON.parse(readFileSync(new URL("../docs/api-route-inventory.json",import.meta.url),"utf8"));
function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]);}
test("every public-build API route and server page has an explicit reviewed entry",()=>{
  assert.deepEqual(walk("pages/api").filter(p=>p.endsWith(".ts")).sort(),inventory.api.map(r=>r.file).sort());
  assert.deepEqual(walk("pages").filter(p=>p.endsWith(".tsx")&&!p.startsWith("pages/api/")&&!p.startsWith("pages/_")).sort(),inventory.pages);
  for(const r of inventory.api){
    if(r.file==="pages/api/auth/[...nextauth].ts")continue;
    for(const method of ["GET","POST","PUT","PATCH","DELETE","OPTIONS"]){
      const expected=r.dataOnly.includes(method+" owner")?"owner":"deny";
      assert.equal(evaluationApi(method,r.example),expected,r.file+" "+method);
    }
  }
});
test("official LinkedIn connect is denied in both restricted deployment profiles",()=>{
  for(const method of ["GET","POST","PUT","PATCH","DELETE","OPTIONS","HEAD"]){
    assert.equal(evaluationApi(method,"/api/linkedin/connect"),"deny");
    assert.equal(operatorApi(method,"/api/linkedin/connect"),"deny");
  }
});
test("patched URL and IP parsers handle local synthetic fixtures without outbound calls",()=>{
  const uri=require("fast-uri");
  const {Address4,Address6}=require("ip-address");
  const parsed=uri.parse("https://example.invalid:443/fixture?x=1");
  assert.equal(parsed.scheme,"https");assert.equal(parsed.host,"example.invalid");
  assert.equal(Address4.isValid("192.0.2.1"),true);
  assert.equal(Address4.isValid("300.0.0.1"),false);
  assert.equal(Address6.isValid("2001:db8::1"),true);
  assert.equal(Address6.isValid("2001:::1"),false);
});
test("patched SDK permits a bounded local tool and rejects malformed input",{timeout:10000},async()=>{
  const server=new McpServer({name:"isolated-fixture",version:"1.0.0"});
  const client=new Client({name:"isolated-test",version:"1.0.0"});
  let calls=0;
  server.registerTool("fixture",{inputSchema:{value:z.string().min(1).max(16)}},async({value})=>{
    calls++;return {content:[{type:"text",text:value}]};
  });
  const [a,b]=InMemoryTransport.createLinkedPair();
  try{
    await server.connect(a);await client.connect(b);
    const ok=await client.callTool({name:"fixture",arguments:{value:"local-fixture"}});
    assert.equal(ok.isError??false,false);
    assert.equal(ok.content[0].text,"local-fixture");
    try{const bad=await client.callTool({name:"fixture",arguments:{value:"x".repeat(17)}});assert.equal(bad.isError,true);}
    catch(e){assert.ok(e instanceof Error);}
    assert.equal(calls,1,"invalid input never invokes fixture tool");
  }finally{await client.close();await server.close();}
});
