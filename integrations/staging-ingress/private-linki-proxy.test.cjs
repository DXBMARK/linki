const assert=process.getBuiltinModule('node:assert/strict');
const {test}=process.getBuiltinModule('node:test');
const {createServer,request}=process.getBuiltinModule('node:http');
const {generateKeyPairSync,sign}=process.getBuiltinModule('node:crypto');
const proxyModule=import('./private-linki-proxy.cjs').then(mod=>mod.default);
const issuer='https://office-test.cloudflareaccess.com',audience='f'.repeat(64),operator='owner@example.invalid';
const k=generateKeyPairSync('rsa',{modulusLength:2048});const jwtKey={...k.publicKey.export({format:'jwk'}),kid:'test',alg:'RS256'};
const time=Math.floor(Date.now()/1000);
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(p={},h={}){
 const s=b64({alg:'RS256',kid:'test',...h})+'.'+b64({iss:issuer,aud:[audience],email:operator,sub:'test-id',iat:time-1,exp:time+180,...p});
 return s+'.'+sign('RSA-SHA256',Buffer.from(s),k.privateKey).toString('base64url');
}
test('only pinned issuer, audience, expiry and operator with verified signature accepted',async()=>{
 const {authenticator}=await proxyModule;
 let url;
 const auth=authenticator({issuer,audience,operator,fetchKeys:async x=>{url=x;return {keys:[jwtKey]}}});
 assert.equal(await auth(null),false);
 assert.equal(await auth(jwt()),true);
 assert.equal(url,issuer+'/cdn-cgi/access/certs');
 for(const bad of [jwt({aud:['e'.repeat(64)]}),jwt({email:'other@example.invalid'}),jwt({exp:time-1}),jwt({iss:'https://other.cloudflareaccess.com'}),jwt({iat:time+500}),jwt({}, {alg:'HS256'}),jwt().replace(/\.[\w-]+$/i,'.AAA')])assert.equal(await auth(bad),false);
});
test('exact prefix and native Next subpaths, no origin escape',async()=>{
 const {canonical}=await proxyModule;
 for(const p of ['/leadops/linki','/leadops/linki/_next/static/a.js','/leadops/linki/api/auth/session?x=y'])assert.equal(canonical(p),true);
 for(const p of ['/leadops/linkix','/leadops','//other/leadops/linki','/leadops/linki/../private','/leadops/linki/%2fother','/leadops/linki/\\bad'])assert.equal(canonical(p),false);
});
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port)));
test('private runtime proxy is fail-closed, forwards native paths and trusted auth only',async()=>{
 const {createPrivateProxy}=await proxyModule;
 let upstreamHeaders;
 const up=createServer((req,res)=>{
  if(req.url.includes('/outside')){res.writeHead(302,{location:'https://example.invalid'});return res.end();}
  // Exercise stripping a properly protected upstream cookie; don't echo private request headers to the browser.
  upstreamHeaders=req.headers;
  res.setHeader('Set-Cookie','fixture-origin-cookie=test-only; Path=/leadops/linki; Secure; HttpOnly; SameSite=Lax');
  res.end(JSON.stringify({native:true}));
 });
 const native=await listen(up);
 const proxy=createPrivateProxy({authenticate:async a=>a==='verified',mint:async()=>'server-side-session',upstream:'127.0.0.1',port:native});
 const port=await listen(proxy), url='http://127.0.0.1:'+port;
 const fetch=(target,opt={})=>new Promise((resolve,reject)=>{const x=request(target,{headers:opt.headers,method:opt.method},y=>{const v=[];y.on('data',a=>v.push(a));y.on('end',()=>resolve({status:y.statusCode,headers:{get:k=>y.headers[k]??null},json:async()=>JSON.parse(Buffer.concat(v))}));});x.on('error',reject);x.end();});
 const host='openenrich-staging.dxbmark.com' , defaultHdr={host,'cf-access-jwt-assertion':'verified'};
 try{
 let r=await fetch(url+'/leadops/linki/api/auth/session',{headers:{...defaultHdr,cookie:'spoofed=bad','x-forwarded-proto':'http'}});assert.equal(r.status,200);assert.equal(r.headers.get('set-cookie'),null);assert.deepEqual(await r.json(),{native:true});
 assert.equal(upstreamHeaders['x-forwarded-proto'],'https');assert.equal(upstreamHeaders.cookie,'__Secure-linki-auth.session-token=server-side-session');assert.equal(upstreamHeaders['cf-access-jwt-assertion'],undefined);
 assert.equal((await fetch(url+'/leadops/linki',{headers:{host}})).status,404);
 assert.equal((await fetch(url+'/leadops/private',{headers:defaultHdr})).status,404);
 assert.equal((await fetch(url+'/leadops/linki/api/lists',{method:'POST',headers:{...defaultHdr,origin:'https://example.invalid'}})).status,404);
 assert.equal((await fetch(url+'/leadops/linki/api/lists',{method:'POST',headers:{...defaultHdr,origin:'https://'+host,'sec-fetch-site':'same-origin'}})).status,200);
 assert.equal((await fetch(url+'/leadops/linki/outside',{headers:defaultHdr,redirect:'manual'})).status,502);
 } finally {proxy.closeAllConnections();up.closeAllConnections();proxy.close();up.close();}
});
