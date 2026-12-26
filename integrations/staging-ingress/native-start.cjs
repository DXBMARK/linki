/* eslint-disable @typescript-eslint/no-require-imports -- runs as it is, without a build. These are the deployed bytes, see README.md. */
'use strict';
// Starts Linki on the staging server with the key kept in the data volume.
// It starts with any number of accounts, and with campaigns running: Linki goes on with those by itself.
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {createRequire}=require('node:module');
const work=process.env.LINKI_START_WORK||'/work/source',data=process.env.LINKI_START_DATA||'/data';
const stateFile=data+'/ne009-private-owner.json',dbFile=data+'/linki.db';
process.umask(0o077);
if(process.env.NE009_INTERNAL_NATIVE_ONLY!=='1'||process.env.LINKI_DEPLOYMENT_PROFILE!=='normal'||process.env.LINKI_ENABLE_INTERNAL_API!=='false')throw Error('Linki start: these settings belong to another deployment');
// Nothing is created here. A missing key or database means that the wrong volume is attached, and a new one would hide that.
function privateFile(file,what){let s;try{s=fs.lstatSync(file);}catch{throw Error('Linki start: '+what+' is missing');}if(!s.isFile()||(s.mode&0o077)!==0)throw Error('Linki start: '+what+' is not a private file');}
privateFile(stateFile,'the key file');privateFile(dbFile,'the database');
const key=JSON.parse(fs.readFileSync(stateFile,'utf8'));
if(!/^[0-9a-f-]{36}$/.test(key.id)||!/^[a-f0-9]{64}$/.test(key.secret))throw Error('Linki start: the key file is not valid');
const Database=createRequire(work+'/package.json')('better-sqlite3'),db=new Database(dbFile,{readonly:true});
try{
 const n=sql=>db.prepare(sql).get().n,accounts=n('SELECT COUNT(*) AS n FROM users');
 if(accounts<1)throw Error('Linki start: the database has no account');
 console.log('Linki start: accounts '+accounts+', running campaigns '+n("SELECT COUNT(*) AS n FROM runs WHERE status='running'"));
}finally{db.close();}
const app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','0.0.0.0','--port','3000'],{cwd:work,env:{...process.env,LINKI_DB_PATH:dbFile,LINKI_EVALUATION_OWNER_ID:key.id,NEXTAUTH_SECRET:key.secret,NEXT_TELEMETRY_DISABLED:'1'},stdio:'inherit'});
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>app.kill(sig));
app.once('exit',code=>process.exit(code??1));
