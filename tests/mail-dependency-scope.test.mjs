import test from "node:test";
import assert from "node:assert/strict";
import {execFile,execFileSync} from "node:child_process";
import {promisify} from "node:util";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import tls from "node:tls";
test("direct locked IMAP dependency replaces unused wrapper",()=>{
  const pkg=JSON.parse(readFileSync("package.json","utf8"));
  const lock=JSON.parse(readFileSync("package-lock.json","utf8"));
  assert.equal(pkg.dependencies.imap,"0.8.19");
  assert.equal(pkg.devDependencies["@types/imap"],"0.8.43");
  assert.equal(pkg.dependencies["imap-simple"],undefined);
  assert.equal(lock.packages["node_modules/imap-simple"],undefined);
  assert.equal(lock.packages["node_modules/@types/imap-simple"],undefined);
  const files=execFileSync("git",["ls-files","lib","pages","components"],{encoding:"utf8"}).trim().split("\n");
  for(const f of files.filter(f=>/\.(ts|tsx|js|mjs)$/.test(f)))assert.ok(!/from\s+['"]imap-simple['"]|require\(['"]imap-simple['"]\)/.test(readFileSync(f,"utf8")),"no wrapper imports");
});
test("SMTP and IMAP connect and authenticate against trusted local TLS fixtures only",{timeout:35000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"linki-local-mail-"));
  const sockets=new Set(),servers=[];
  let smtpAuth=0,imapAuth=0;
  try{
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1,DNS:localhost","-keyout",join(dir,"key.pem"),"-out",join(dir,"cert.pem")],{stdio:"ignore"});
    const options={key:readFileSync(join(dir,"key.pem")),cert:readFileSync(join(dir,"cert.pem")),minVersion:"TLSv1.2"};
    async function server(protocol){
      const srv=tls.createServer(options,socket=>{
        sockets.add(socket);socket.on("close",()=>sockets.delete(socket));socket.on("error",()=>{});
        socket.setEncoding("utf8");
        socket.write(protocol==="smtp"?"220 localhost ESMTP local fixture\r\n":"* OK IMAP local fixture\r\n");
        let buffer="";
        socket.on("data",chunk=>{
          buffer+=chunk;
          while(buffer.includes("\r\n")){
            const end=buffer.indexOf("\r\n"),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
            if(protocol==="smtp"){
              if(/^EHLO /i.test(line))socket.write("250-localhost\r\n250 AUTH PLAIN\r\n");
              else if(/^AUTH PLAIN /i.test(line)){smtpAuth++;socket.write("235 2.7.0 Authentication successful\r\n");}
              else if(/^QUIT$/i.test(line))socket.end("221 Bye\r\n");
              else socket.write("500 Unsupported fixture command\r\n");
            }else{
              const [tag,command]=line.split(" ");
              const cmd=command?.toUpperCase();
              if(cmd==="CAPABILITY")socket.write("* CAPABILITY IMAP4rev1\r\n"+tag+" OK CAPABILITY\r\n");
              else if(cmd==="LOGIN"){imapAuth++;socket.write(tag+" OK LOGIN\r\n");}
              else if(cmd==="LIST")socket.write('* LIST (\\Noselect) "/" ""\r\n'+tag+" OK LIST\r\n");
              else if(cmd==="NAMESPACE")socket.write('* NAMESPACE (("" "/")) NIL NIL\r\n'+tag+" OK NAMESPACE\r\n");
              else if(cmd==="LOGOUT")socket.end("* BYE Local fixture\r\n"+tag+" OK LOGOUT\r\n");
              else socket.write(tag+" BAD Unsupported fixture command\r\n");
            }
          }
        });
      });
      servers.push(srv);srv.on("tlsClientError",()=>{});
      await new Promise((resolve,reject)=>{srv.once("error",reject);srv.listen(0,"127.0.0.1",resolve);});
      return srv.address().port;
    }
    const smtpPort=await server("smtp"),imapPort=await server("imap");
    const childEnv={...process.env,NODE_EXTRA_CA_CERTS:join(dir,"cert.pem"),FIXTURE_SMTP_PORT:String(smtpPort),FIXTURE_IMAP_PORT:String(imapPort)};
    delete childEnv.NODE_TLS_REJECT_UNAUTHORIZED;
    const code=`import assert from "node:assert/strict";import {testSmtpConnection,testImapConnection} from "./lib/email/sender.ts";
      assert.equal(await testSmtpConnection({from_email:"fixture@example.invalid",from_name:null,smtp_host:"127.0.0.1",smtp_port:Number(process.env.FIXTURE_SMTP_PORT),smtp_secure:1,username:"fixture",password:"fixture"}),null);
      assert.equal(await testImapConnection({imap_host:"127.0.0.1",imap_port:Number(process.env.FIXTURE_IMAP_PORT),username:"fixture",password:"fixture",imap_username:null,imap_password:null}),null);`;
    await promisify(execFile)(process.execPath,["--experimental-strip-types","--input-type=module","-e",code],{env:childEnv,timeout:26000});
    assert.equal(smtpAuth,1);assert.equal(imapAuth,1);
  }finally{
    for(const s of sockets)s.destroy();
    await Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve))));
    rmSync(dir,{recursive:true,force:true});
  }
});
