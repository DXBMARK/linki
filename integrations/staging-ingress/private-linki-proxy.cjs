'use strict';
const {createServer,request}=process.getBuiltinModule('node:http');
const {createPublicKey,verify}=process.getBuiltinModule('node:crypto');
const {readFileSync}=process.getBuiltinModule('node:fs');
const {createRequire}=process.getBuiltinModule('node:module');
const PREFIX='/leadops/linki';
const OIDC_CONNECT_PATH=PREFIX+'/api/linkedin/connect';
const OIDC_COOKIE='__Secure-linki-oidc-attempt';
const OIDC_SET_COOKIE_RE=/^__Secure-linki-oidc-attempt=(?:[A-Za-z0-9_-]{43}|); Path=\/leadops\/linki\/api\/linkedin\/connect; Max-Age=(?:600|0); HttpOnly; Secure; SameSite=Lax$/;
const SESSION='__Secure-linki-auth.session-token';
const AUTH='cf-access-jwt-assertion';
const HOST='openenrich-staging.dxbmark.com';
const APP_ORIGIN='https://'+HOST;
function part(x) {
 if(!/^[A-Za-z0-9_-]{1,8000}$/.test(x))throw Error('bad_jwt');
 return Buffer.from(x,'base64url');
}
function authenticator({issuer,audience,operator,fetchKeys,now=()=>Date.now()}){
 if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||!(/^[a-f0-9]{64}$/.test(audience))||!(/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(operator)))throw Error('invalid_access_contract');
 let keys=new Map(),fetched=0,flight;
 async function refresh(){
   if(flight)return flight;
   flight=(async()=>{const set=await fetchKeys(issuer+'/cdn-cgi/access/certs');
    const raw=set?.keys;if(!Array.isArray(raw)||!raw.length||raw.length>20)throw Error('bad_jwks');
    const entries=raw.filter(j=>j?.kty==='RSA'&&(!j.alg||j.alg==='RS256')&&typeof j.kid==='string'&&j.kid.length<110)
       .map(j=>[j.kid,createPublicKey({key:j,format:'jwk'})]);
    if(!entries.length)throw Error('bad_jwks');
    keys=new Map(entries);fetched=now();
   })();
   try{await flight;}finally{flight=undefined;}
 }
 return async function(token) {
  try{
   if(typeof token!=='string'||token.length>11500)return false;
   const s=token.split('.');if(s.length!==3)return false;
   const h=JSON.parse(part(s[0])), p=JSON.parse(part(s[1])), sig=part(s[2]), t=Math.floor(now()/1000);
   if(h.alg!=='RS256'||typeof h.kid!=='string'||h.kid.length>100||p.iss!==issuer||!Array.isArray(p.aud)||!p.aud.includes(audience)||
      typeof p.email!=='string'||p.email.toLowerCase()!==operator.toLowerCase()||typeof p.sub!=='string'||!p.sub.length||
      !Number.isInteger(p.iat)||p.iat>t+30||!Number.isInteger(p.exp)||p.exp<=t||p.exp-p.iat>86460||
      (p.nbf!==undefined&&(!Number.isInteger(p.nbf)||p.nbf>t+30)))return false;
   if(!fetched||now()-fetched>300000||(!keys.has(h.kid)&&now()-fetched>30000))await refresh();
   const key=keys.get(h.kid);
   return !!key&&verify('RSA-SHA256',Buffer.from(s[0]+'.'+s[1]),key,sig);
  }catch{return false;}
 };
}
function canonical(url){
 if(typeof url!=='string'||url.length>6550||!url.startsWith(PREFIX)||/^[^?]*[\\#\u0000-\u0020]/.test(url)||
    /%2f|%5c|%2e|%25|%00/i.test(url.split('?')[0]))return false;
 try {const p=new URL(url,APP_ORIGIN);return p.origin===APP_ORIGIN&&(p.pathname===PREFIX||p.pathname.startsWith(PREFIX+'/'))&&p.pathname+p.search===url;}catch{return false;}
}
function respond(res,status){
 if(res.headersSent){res.destroy();return;}
 res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'});
 res.end(status===404?'Not found\n':'Service unavailable\n');
}
function readOidcAttemptCookie(cookieHeader){
 if(typeof cookieHeader!=='string'||cookieHeader.length>8192)return null;
 for(const part of cookieHeader.split(';')){
  const trimmed=part.trim();
  if(trimmed.startsWith(OIDC_COOKIE+'=')){
   const val=trimmed.slice(OIDC_COOKIE.length+1);
   if(/^[A-Za-z0-9_-]{43}$/.test(val))return val;
  }
 }
 return null;
}
function createPrivateProxy({authenticate,mint,upstream='linki-native-internal',port=3000}) {
 return createServer({headersTimeout:4500,requestTimeout:20000,maxHeaderSize:18000},async(req,res)=>{
  if(req.headers.host!==HOST||!canonical(req.url)||!['GET','HEAD','POST','PUT','DELETE','PATCH'].includes(req.method))return respond(res,404);
  if(!['GET','HEAD'].includes(req.method)&&(req.headers.origin!==APP_ORIGIN||!['same-origin',undefined].includes(req.headers['sec-fetch-site'])))return respond(res,404);
  if(!await authenticate(req.headers[AUTH]))return respond(res,404);
  let token;try{token=await mint();}catch{return respond(res,502);}
  const isOidcConnect=req.url.split('?')[0]===OIDC_CONNECT_PATH;
  const oidcAttempt=isOidcConnect?readOidcAttemptCookie(req.headers.cookie):null;
  const headers={host:HOST,'x-forwarded-host':HOST,'x-forwarded-proto':'https',cookie:SESSION+'='+token+(oidcAttempt?'; '+OIDC_COOKIE+'='+oidcAttempt:'')};
  for(const h of ['accept','accept-language','content-type','content-length','origin','referer','range','user-agent','if-none-match','x-nextjs-data'])if(typeof req.headers[h]==='string')headers[h]=req.headers[h];
  const u=request({hostname:upstream,port,path:req.url,method:req.method,headers,timeout:18000},orig=>{
   const reply={'cache-control':'private, no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'same-origin','x-robots-tag':'noindex, nofollow'};
   for(const h of ['content-type','content-disposition','content-length','content-encoding','etag','vary','content-range'])if(orig.headers[h]!==undefined)reply[h]=orig.headers[h];
   if(isOidcConnect&&Array.isArray(orig.headers['set-cookie'])){
    const allowed=orig.headers['set-cookie'].filter(v=>typeof v==='string'&&OIDC_SET_COOKIE_RE.test(v));
    if(allowed.length)reply['set-cookie']=allowed;
   }
   if(isOidcConnect){
    console.info('[private-linki-proxy] oidc-connect method=%s status=%s attempt_cookie_in=%s attempt_set_cookie_out=%s',req.method,orig.statusCode??502,Boolean(oidcAttempt),Array.isArray(reply['set-cookie'])&&reply['set-cookie'].length>0);
   }
   const location=orig.headers.location;
   if(location){
    let val=location;if(val.startsWith(APP_ORIGIN))val=val.slice(APP_ORIGIN.length);
    if(!canonical(val)){orig.destroy();return respond(res,502);}
    reply.location=val;
   }
   res.writeHead(orig.statusCode??502,reply);orig.pipe(res);
  });
  u.on('timeout',()=>u.destroy());u.on('error',()=>respond(res,502));req.on('aborted',()=>u.destroy());req.pipe(u);
 });
}
if(require.main===module){
 const {LINKI_ACCESS_ISSUER:issuer,LINKI_ACCESS_AUD:audience,LINKI_OPERATOR_EMAIL:operator}=process.env;
 const fetchKeys=async url=>{
   const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3500),headers:{accept:'application/json'}});
   if(!r.ok)throw Error('jwks_fetch_failed');
   const raw=await r.text();if(raw.length>65000)throw Error('jwks_too_large');return JSON.parse(raw);
 };
 const authenticate=authenticator({issuer,audience,operator,fetchKeys});
 const {encode}=createRequire('/work/source/package.json')('next-auth/jwt');
 let cached=null,until=0;
 const mint=async()=>{
   if(Date.now()<until&&cached)return cached;
   const cfg=JSON.parse(readFileSync('/data/ne009-private-owner.json','utf8'));
   if(cfg.email!=='owner@linki.internal.invalid'||!(/^[a-f0-9-]{36}$/.test(cfg.id))||!(/^[a-f0-9]{64}$/.test(cfg.secret)))throw Error('owner_not_ready');
   cached=await encode({secret:cfg.secret,token:{sub:cfg.id,email:cfg.email,name:'DXBMARK Operator'},maxAge:120});until=Date.now()+20000;return cached;
 };
 const s=createPrivateProxy({authenticate,mint});
 s.listen(18443,'0.0.0.0',()=>console.log('private Linki proxy ready; identity required'));
}
module.exports={authenticator,canonical,createPrivateProxy};
