/* Local-only image test. Never call external services or load client data. */
(async()=>{
  const {default:assert}=await import("node:assert/strict");
  const {encode}=await import("next-auth/jwt");
  const {chromium}=await import("playwright");
  const base="http://127.0.0.1:3000";
  const token=await encode({secret:process.env.NEXTAUTH_SECRET,token:{sub:process.env.LINKI_EVALUATION_OWNER_ID,email:"fixture@example.invalid"}});
  const headers={cookie:"next-auth.session-token="+token};
  const get=path=>fetch(base+path,{headers,signal:AbortSignal.timeout(5000)});
  if(process.argv[2]==="seed"){
    // Nobody is signed in without an account. The first attempt to sign in makes the database, and then the owner is put into it.
    const first=await fetch(base+"/api/auth/csrf"),csrfToken=(await first.json()).csrfToken,cookie=first.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
    assert.equal((await get("/api/lists")).status,401,"an owner without an account");
    await fetch(base+"/api/auth/callback/credentials",{method:"POST",redirect:"manual",headers:{cookie,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({csrfToken,email:"fixture@example.invalid",password:"none"})});
    const db=new (await import("better-sqlite3")).default(process.env.LINKI_DB_PATH);
    db.prepare("INSERT INTO users (id,email,password_hash) VALUES (?,?,?)").run(process.env.LINKI_EVALUATION_OWNER_ID,"fixture@example.invalid","none");db.close();
  }
  const status=await get("/api/system/update"); assert.equal(status.status,200);
  const current=await status.json();
  assert.equal(current.current,process.env.APP_VERSION);
  assert.equal(current.revision,process.env.APP_REVISION);
  assert.equal((await fetch(base+"/api/lists")).status,401);
  assert.equal((await get("/api/accounts")).status,403);
  assert.equal((await get("/api/mcp")).status,403);
  let result=await (await get("/api/lists")).json();
  if(process.argv[2]==="seed"){
    assert.equal(result.length,0);
    const r=await fetch(base+"/api/lists",{method:"POST",headers:{...headers,"content-type":"application/json"},body:JSON.stringify({name:"Isolated container fixture"})});
    assert.equal(r.status,201);
    const {id}=await r.json();
    const imported=await fetch(base+"/api/lists/"+id+"/import-csv",{method:"POST",headers:{...headers,"content-type":"application/json"},body:JSON.stringify({csv:"email,first_name\nfixture@example.invalid,Fixture\n"})});
    assert.equal(imported.status,200); assert.equal((await imported.json()).imported,1);
  }else{
    assert.equal(result.length,1);
    const row=await (await get("/api/lists/"+result[0].id)).json();
    assert.equal(row.targets.length,1);
    assert.equal(row.targets[0].email,"fixture@example.invalid");
    const exported=await get("/api/lists/"+result[0].id+"/export-csv");
    assert.equal(exported.status,200);assert.ok((await exported.text()).includes("fixture@example.invalid"));
    const browser=await chromium.launch({executablePath:"/usr/bin/chromium",headless:true});
    try{
      const context=await browser.newContext({serviceWorkers:"block"});
      await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
      await context.addCookies([{name:"next-auth.session-token",value:token,url:base}]);
      const page=await context.newPage();
      const r=await page.goto(base+"/lists/"+result[0].id);
      assert.equal(r.status(),200);
      await page.getByText("Isolated container fixture",{exact:true}).first().waitFor();
      await page.getByText("v"+process.env.APP_VERSION,{exact:true}).first().waitFor();
    }finally{await browser.close();}
  }
  console.log("PASS: "+process.argv[2]+" local image runtime, authentication, version, isolation and persistence");
})().catch(e=>{console.error(e.message);process.exit(1);});
