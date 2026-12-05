import {readFileSync,readdirSync,statSync,lstatSync,mkdirSync,writeFileSync,copyFileSync} from "node:fs";
import {join,resolve,relative} from "node:path";
import {createHash} from "node:crypto";
const root=process.cwd();
const lock=JSON.parse(readFileSync(join(root,"package-lock.json"),"utf8"));
const sha=b=>createHash("sha256").update(b).digest("hex");
const output=process.argv.includes("--notices") ? resolve(process.argv[process.argv.indexOf("--notices")+1]) : null;
if(output) mkdirSync(output,{recursive:true,mode:0o700});
const rows=Object.entries(lock.packages).filter(([p])=>p).map(([path,p])=>{
  const name=p.name||path.split("node_modules/").pop(),dir=resolve(root,path);
  if(!dir.startsWith(root+"/node_modules/"))throw Error("unexpected package path");
  const row={path,name,version:p.version,license:p.license||null,dev:!!p.dev,optional:!!p.optional,installed:false,noticeFiles:[]};
  try {if(!lstatSync(dir).isDirectory())return row;}catch{return row;}
  row.installed=true;
  const actual=JSON.parse(readFileSync(join(dir,"package.json"),"utf8"));
  if(actual.version!==p.version||actual.name!==name)throw Error("installed identity mismatch: "+path);
  row.installedLicense=actual.license??actual.licenses??null;
  for(const e of readdirSync(dir,{withFileTypes:true})){
    if(!e.isFile()||! /^(?:licen[cs]e|copying|notice|copyright|authors)(?:[.\-_].*|$)/i.test(e.name))continue;
    const src=join(dir,e.name),bytes=readFileSync(src);
    row.noticeFiles.push({name:e.name,sha256:sha(bytes)});
    if(output){const dest=join(output,sha(path),e.name);mkdirSync(resolve(dest,".."),{recursive:true});copyFileSync(src,dest);}
  }
  return row;
});
const summary={count:rows.length,installed:rows.filter(r=>r.installed).length,notInstalled:rows.filter(r=>!r.installed).map(r=>({path:r.path,optional:r.optional})),missingLicenseMetadata:rows.filter(r=>!r.license).map(r=>({path:r.path,version:r.version,noticeFiles:r.noticeFiles,installedLicense:r.installedLicense??null})),licenses:[...new Set(rows.map(r=>r.license).filter(Boolean))].sort(),licenseSha256:sha(readFileSync("LICENSE"))};
console.log(JSON.stringify(summary,null,2));
if(output){writeFileSync(join(output,"inventory.json"),JSON.stringify({summary,rows},null,2)+"\n");copyFileSync("LICENSE",join(output,"LINKI-LICENSE.txt"));}
if(process.argv.includes("--json"))console.log(JSON.stringify(rows));
if(rows.some(r=>!r.installed&&!r.optional))process.exitCode=1;
