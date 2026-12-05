import {readFileSync} from "node:fs";
const lock=JSON.parse(readFileSync("package-lock.json","utf8"));
const rows=Object.entries(lock.packages).filter(([path])=>path).map(([path,p])=>({path,name:p.name||path.split("node_modules/").pop(),version:p.version,license:p.license||null,dev:!!p.dev}));
const missing=rows.filter(r=>!r.license);
console.log(JSON.stringify({count:rows.length,missingLicenseMetadata:missing.length,licenses:[...new Set(rows.map(r=>r.license).filter(Boolean))].sort()},null,2));
if(process.argv.includes("--json"))console.log(JSON.stringify(rows));
