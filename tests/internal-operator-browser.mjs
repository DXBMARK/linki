import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import {encode} from 'next-auth/jwt';
const work=await mkdtemp(join(tmpdir(),'linki-operator-qa-')), file=join(work,'operator.db');
const origin='http://127.0.0.1:48747',prefix='/leadops/linki',base=origin+prefix;
const owner=randomUUID(),other=randomUUID(), fixtureSecret=randomBytes(32).toString('hex');
const mail='operator@example.invalid',password=randomBytes(20).toString('hex');
let app,browser;
try{
 const db=new Database(file);db.exec('CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime(\'now\')))');
 db.prepare('INSERT INTO users(id,email,password_hash) VALUES (?,?,?)').run(owner,mail,bcrypt.hashSync(password,8));db.close();
 app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','48747'],{env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',LINKI_BASE_PATH:prefix,LINKI_DEPLOYMENT_PROFILE:'internal-operator',LINKI_EVALUATION_OWNER_ID:owner,LINKI_DB_PATH:file,NEXTAUTH_URL:base+'/api/auth',NEXTAUTH_SECRET:fixtureSecret,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','ignore','inherit']});
 let ok=false;for(let i=0;i<90&&!ok;i++){try{ok=(await fetch(base+'/api/auth/csrf',{signal:AbortSignal.timeout(700)})).ok}catch{}if(!ok)await delay(150);}
 assert.ok(ok,'isolated app ready');
 browser=await chromium.launch({executablePath:process.env.LINKI_CHROMIUM??'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const ctx=await browser.newContext(),page=await ctx.newPage();await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 assert.equal((await ctx.request.get(base+'/api/accounts')).status(),401);
 const wrong=await encode({secret:fixtureSecret,token:{sub:other,email:mail}});
 assert.equal((await ctx.request.get(base+'/api/integrations',{headers:{cookie:'linki-auth.session-token='+wrong}})).status(),401);
 const token=await encode({secret:fixtureSecret,token:{sub:owner,email:mail}});
 await ctx.addCookies([{name:'linki-auth.session-token',value:token,domain:'127.0.0.1',path:prefix,httpOnly:true,sameSite:'Lax'}]);
 const errors=[];page.on('response',r=>{const u=new URL(r.url());if(u.origin===origin&&r.status()>=400)errors.push(r.status()+' '+u.pathname)});
 const paths=['','/lists','/contacts','/companies','/settings','/settings?tab=email','/settings?tab=templates','/settings?tab=integrations','/settings?tab=general','/workflows','/inbox','/email-health','/dialer','/dialer/scripts','/dialer/analytics','/dialer/settings'];
 for(const p of paths){const rx=await page.goto(base+p,{waitUntil:'networkidle'});assert.equal(rx?.status(),200,p);assert.equal(new URL(page.url()).pathname.startsWith(prefix),true,p);assert.ok((await page.locator('main').innerText()).trim().length>8,p);console.log('BROWSER',p||'/',rx.status())}
 for(const p of ['/api/accounts','/api/email-accounts','/api/integrations','/api/workflows','/api/inbox','/api/email-health','/api/dialer','/api/dashboard/stats'])assert.equal((await ctx.request.get(base+p)).status(),200,p);
 const created=await ctx.request.post(base+'/api/workflows',{data:{name:'Isolated operator draft'}});
 assert.ok(created.ok());const {id}=await created.json();assert.match(id,/^[a-f0-9-]{36}$/);
 const detail=await page.goto(base+'/workflows/'+id,{waitUntil:'domcontentloaded'});assert.equal(detail?.status(),200);await page.getByText('Isolated operator draft',{exact:true}).first().waitFor({timeout:8000});
 assert.equal((await ctx.request.post(base+'/api/runs/'+id+'/start')).status(),403);
 assert.equal((await ctx.request.post(base+'/api/lists/'+id+'/import')).status(),403);
 assert.equal((await ctx.request.post(base+'/api/accounts/'+id+'/authenticate')).status(),403);
 assert.equal((await ctx.request.post(base+'/api/email-accounts/'+id+'/send-test')).status(),403);
 assert.equal((await ctx.request.get(base+'/api/inbox/thread')).status(),403);
 assert.deepEqual(errors,[],'browser navigation should make no failing local requests');
 console.log('PASS owner/native navigation, local draft writes, anonymous/non-owner denial, no external actions');
}finally{
 if(browser)await browser.close();
 if(app&&app.exitCode===null){const x=new Promise(r=>app.once('exit',r));app.kill('SIGTERM');await Promise.race([x,delay(2500)]);}
 await rm(work,{recursive:true,force:true});
}
