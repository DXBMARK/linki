import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const {privateKey, publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const key={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
const now=1700000000;
const config={clientId:'fixture-client',clientSecret:'fixture-secret',redirectUri:'https://example.invalid/leadops/linki/api/linkedin/connect'};
const claims={iss:'https://www.linkedin.com',aud:config.clientId,sub:'fixture-subject',nonce:'fixture-nonce',iat:now-1,exp:now+300};
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(payload=claims, header={alg:'RS256',kid:'fixture'}) {
  const data=encode(header)+'.'+encode(payload);
  return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
}
async function moduleUnderTest(){return import('../lib/linkedin/oidc.ts');}
test('verified signed ID token requires issuer, audience, nonce, expiry and subject',async()=>{
  const {verifyLinkedInIdToken}=await moduleUnderTest();
  assert.equal(verifyLinkedInIdToken(token(),[key],config.clientId,claims.nonce,now).sub,claims.sub);
  for(const patch of [{iss:'https://example.invalid'},{aud:'other'},{nonce:'other'},{exp:now},{iat:now+120},{sub:''},{aud:[config.clientId,'other']}]){
    assert.throws(()=>verifyLinkedInIdToken(token({...claims,...patch}),[key],config.clientId,claims.nonce,now));
  }
  assert.throws(()=>verifyLinkedInIdToken(token(claims,{alg:'none',kid:'fixture'}),[key],config.clientId,claims.nonce,now));
  assert.throws(()=>verifyLinkedInIdToken(token().split('.').slice(0,2).join('.')+'.AAAA',[key],config.clientId,claims.nonce,now));
  assert.throws(()=>verifyLinkedInIdToken(token(),[],config.clientId,claims.nonce,now));
});
test('authorization state is time-bounded, bound to operator/account, and consumed once',async()=>{
  const {createOidcAttempt,consumeOidcAttempt,ensureOidcSchema}=await moduleUnderTest();
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY,email TEXT,is_authenticated INTEGER);INSERT INTO accounts VALUES('acct','fixture@example.invalid',0)");
  ensureOidcSchema(db);
  const binding='a'.repeat(43);
  const attempt=createOidcAttempt(db,'owner','acct','fixture@example.invalid',config,binding,now);
  const url=new URL(attempt.authorizationUrl);
  assert.equal(url.origin,'https://www.linkedin.com');
  assert.equal(url.searchParams.get('scope'),'openid profile email');
  const state=url.searchParams.get('state');
  assert.equal(consumeOidcAttempt(db,'other',state,binding,now),undefined);
  assert.equal(consumeOidcAttempt(db,'owner',state,'b'.repeat(43),now),undefined);
  assert.equal(consumeOidcAttempt(db,'owner',state,binding,now).account_id,'acct');
  assert.equal(consumeOidcAttempt(db,'owner',state,binding,now),undefined);
  const expired=createOidcAttempt(db,'owner','acct','fixture@example.invalid',config,binding,now);
  assert.equal(consumeOidcAttempt(db,'owner',new URL(expired.authorizationUrl).searchParams.get('state'),binding,now+601),undefined);
  db.close();
});
test('provider response binds verified email and userinfo subject; no token leaks',async()=>{
  const {exchangeLinkedInCode}=await moduleUnderTest();
  const expected={nonce:claims.nonce,email:'fixture@example.invalid'};
  const responses=(profile, jwt=token())=>async url=>{
    if(url.endsWith('/accessToken'))return Response.json({access_token:'secret-fixture',id_token:jwt,token_type:'Bearer'});
    if(url.endsWith('/jwks'))return Response.json({keys:[key]});
    if(url.endsWith('/userinfo'))return Response.json(profile);
    throw Error('Unexpected URL');
  };
  const good={sub:claims.sub,email:expected.email,email_verified:true};
  const result=await exchangeLinkedInCode(config,'fixture-code',expected,responses(good),now);
  assert.equal(result.sub,claims.sub);
  assert.doesNotMatch(JSON.stringify(result),/secret-fixture/);
  for(const profile of [{...good,sub:'wrong'},{...good,email_verified:false},{...good,email:'other@example.invalid'}]){
    await assert.rejects(exchangeLinkedInCode(config,'fixture-code',expected,responses(profile),now));
  }
  await assert.rejects(exchangeLinkedInCode(config,'fixture-code',expected,async()=>new Response('bad gateway',{status:502}),now));
});
test('a signed-in URL without a session cookie never saves a login; saved state cannot elevate auth',async()=>{
  const s=readFileSync(new URL('../lib/linkedin/session.ts',import.meta.url),'utf8');
  const {hasLinkedInSession}=await import('../lib/linkedin/session-cookies.ts');
  let writes=0;
  const persist=new Function('hasLinkedInSession','getDb','encryptSecret','closeSession',stripTypeScriptTypes(s.slice(s.indexOf('async function persistLogin'),s.indexOf('/**',s.indexOf('async function persistLogin'))))+';return persistLogin;')(
    hasLinkedInSession,()=>({prepare:()=>({run:()=>{writes++;}})}),x=>x,async()=>{});
  const ctx=cookies=>({storageState:async()=>({cookies})});
  await assert.rejects(persist('a',ctx([{name:'bcookie',value:'v',domain:'.linkedin.com'}])),/did not issue a session/);
  assert.equal(writes,0);
  await persist('a',ctx([{name:'li_at',value:'v',domain:'.www.linkedin.com'}]));
  assert.equal(writes,1);
  const save=s.slice(s.indexOf('export async function saveSessionState'),s.indexOf('export async function closeSession'));
  assert.doesNotMatch(save,/is_authenticated\s*=\s*1/);
});
test('missing stats are rejected rather than saved as fabricated zero',async()=>{
  const {parseObservedStat}=await import('../lib/linkedin/li-stats.ts');
  assert.equal(parseObservedStat('0 connections',/^(\d[\d,]*) connections?$/i),0);
  assert.equal(parseObservedStat('2,315 connections',/^(\d[\d,]*) connections?$/i),2315);
  assert.throws(()=>parseObservedStat(undefined,/^(\d+) connections?$/i));
  assert.throws(()=>parseObservedStat('unavailable',/^(\d+) connections?$/i));
});

test('official receipt does not elevate legacy browser session or authorize data scopes',async()=>{
  const {ensureOidcSchema,recordOidcReceipt,listOidcReceipts}=await moduleUnderTest();
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY,email TEXT,is_authenticated INTEGER);INSERT INTO accounts VALUES('acct','fixture@example.invalid',0),('other','other@example.invalid',0)");
  ensureOidcSchema(db);
  const receipt={email:'fixture@example.invalid',sub:'subject',verifiedAt:now};
  assert.equal(recordOidcReceipt(db,'operator','acct',config,receipt),true);
  assert.equal(db.prepare("SELECT is_authenticated FROM accounts WHERE id='acct'").get().is_authenticated,0);
  const receipts=listOidcReceipts(db,'operator',config);
  assert.equal(receipts.length,1);assert.equal(receipts[0].account_id,'acct');
  assert.equal(listOidcReceipts(db,'other',config).length,0);
  assert.equal(recordOidcReceipt(db,'operator','other',config,receipt),false);
  assert.equal(recordOidcReceipt(db,'operator','acct',config,{...receipt,sub:'different'}),false);
  db.exec("UPDATE accounts SET email='changed@example.invalid' WHERE id='acct'");
  assert.equal(listOidcReceipts(db,'operator',config).length,0);
  db.close();
});

test('API contract rejects unauthenticated and wrong-origin requests; callback is one-use and only records verified receipt',async()=>{
  const oidc=await moduleUnderTest();
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('owner');CREATE TABLE accounts(id TEXT PRIMARY KEY,email TEXT,is_authenticated INTEGER);INSERT INTO accounts VALUES('acct','fixture@example.invalid',0)");
  const source=readFileSync(new URL('../pages/api/linkedin/connect.ts',import.meta.url),'utf8');
  const body=source.replace(/^import .*;\n/gm,'').replace(/export const config/,'const config').replace('export default async function handler','async function handler');
  const env={NEXTAUTH_SECRET:'x'.repeat(32),LINKI_LINKEDIN_CLIENT_ID:config.clientId,LINKI_LINKEDIN_CLIENT_SECRET:config.clientSecret,LINKI_LINKEDIN_REDIRECT_URI:config.redirectUri};
  const deps={...oidc,getToken:async({req})=>req.fixtureOwner?{sub:req.fixtureOwner}:null,getDb:()=>db,
    linkiAuthOrigin:()=> 'https://example.invalid',linkiSessionTokenOptions:()=>({}),linkiPath:x=>'/leadops/linki'+x,
    deploymentProfile:()=> 'normal',process:{env},exchangeLinkedInCode:async(_cfg,code,attempt)=>{
      assert.equal(code,'fixture-code');
      return oidc.exchangeLinkedInCode(_cfg, code, attempt, async (url, init)=>{
        if(url.endsWith('/accessToken')) {
          assert.equal(init.body.get('redirect_uri'),config.redirectUri);
          assert.equal(init.body.get('grant_type'),'authorization_code');
          assert.equal(init.body.get('client_secret'),config.clientSecret);
          return Response.json({access_token:'fixture-access',id_token:token({...claims,iss:'https://www.linkedin.com/oauth',nonce:attempt.nonce})});
        }
        if(url.endsWith('/jwks'))return Response.json({keys:[key]});
        if(url.endsWith('/userinfo')) {
          assert.equal(init.headers.Authorization,'Bearer fixture-access');
          return Response.json({sub:claims.sub,email:attempt.email,email_verified:true});
        }
        throw Error('Unexpected endpoint');
      },now);
    }};
  const handler=new Function(...Object.keys(deps),stripTypeScriptTypes(body)+';return handler;')(...Object.values(deps));
  async function invoke(req) {
    const result={status:200,headers:{}};
    await handler({method:'GET',headers:{},query:{},...req},{
      setHeader(k,v){result.headers[k]=v},
      status(n){result.status=n;return this},json(value){result.body=value},end(){},redirect(n,url){result.status=n;result.location=url}
    });
    return result;
  }
  assert.equal((await invoke({})).status,401);
  const post={method:'POST',fixtureOwner:'owner',headers:{origin:'https://example.invalid','content-type':'application/json'},body:{accountId:'acct'}};
  assert.equal((await invoke({...post,headers:{...post.headers,origin:'https://evil.invalid'}})).status,403);
  const start=await invoke(post);
  assert.equal(start.status,200);
  const state=new URL(start.body.authorizationUrl).searchParams.get('state');
  const cookies = result => {
    const val=result.headers['Set-Cookie'];
    assert.match(val,/HttpOnly; Secure; SameSite=Lax/);
    assert.match(val,/Path=\/leadops\/linki\/api\/linkedin\/connect/);
    return {'__Secure-linki-oidc-attempt':val.split(';')[0].split('=')[1]};
  };
  const withoutCookie=await invoke({fixtureOwner:'owner',query:{state,code:'fixture-code'}});
  assert.match(withoutCookie.location,/reason=invalid_attempt/);
  const wrongCookie=await invoke({fixtureOwner:'owner',cookies:{'__Secure-linki-oidc-attempt':'b'.repeat(43)},query:{state,code:'fixture-code'}});
  assert.match(wrongCookie.location,/reason=invalid_attempt/);
  db.exec("INSERT INTO users VALUES('other-owner')");
  const wrongOwner=await invoke({fixtureOwner:'other-owner',cookies:cookies(start),query:{state,code:'fixture-code'}});
  assert.match(wrongOwner.location,/reason=invalid_attempt/);
  const denied=await invoke({fixtureOwner:'owner',cookies:cookies(start),query:{state,error:'user_cancelled_authorize'}});
  assert.equal(denied.status,303);assert.match(denied.location,/linkedin=denied/);
  const replay=await invoke({fixtureOwner:'owner',cookies:cookies(start),query:{state,code:'fixture-code'}});
  assert.match(replay.location,/linkedin=failed/);
  const first=await invoke(post);
  const second=await invoke(post);
  const superseded=await invoke({fixtureOwner:'owner',cookies:cookies(first),query:{state:new URL(first.body.authorizationUrl).searchParams.get('state'),code:'fixture-code'}});
  assert.match(superseded.location,/reason=invalid_attempt/);
  const next=second;
  const valid=await invoke({fixtureOwner:'owner',cookies:cookies(next),query:{state:new URL(next.body.authorizationUrl).searchParams.get('state'),code:'fixture-code'}});
  assert.match(valid.location,/linkedin=verified/);
  assert.match(valid.headers['Set-Cookie'],/Max-Age=0/);
  const status=await invoke({fixtureOwner:'owner'});
  assert.equal(status.body.receipts.length,1);
  assert.equal(db.prepare("SELECT is_authenticated FROM accounts WHERE id='acct'").get().is_authenticated,0);
  assert.doesNotMatch(JSON.stringify(status),/fixture-code|fixture-secret|fixture-subject/);
  env.LINKI_LINKEDIN_REDIRECT_URI='https://example.invalid/wrong/callback';
  assert.equal((await invoke({fixtureOwner:'owner'})).body.configured,false);
  assert.equal((await invoke(post)).status,503);
  db.close();
});

test('LinkedIn live discovery issuer and documented token response without token_type',async()=>{
  const {exchangeLinkedInCode,oidcFailureReason}=await moduleUnderTest();
  const expected={nonce:claims.nonce,email:'fixture@example.invalid'};
  const profile={sub:claims.sub,email:expected.email,email_verified:true};
  const provider=(payload={},type,info=profile)=>async url=>{
    if(url.endsWith('/accessToken'))return Response.json({access_token:'fixture-access',id_token:token({...claims,iss:'https://www.linkedin.com/oauth',...payload}),...(type===undefined?{}:{token_type:type})});
    if(url.endsWith('/jwks'))return Response.json({keys:[key]});
    if(url.endsWith('/userinfo'))return Response.json(info);
    throw Error('private-error-text');
  };
  const invoke=(fetcher)=>exchangeLinkedInCode(config,'fixture-code',expected,fetcher,now);
  assert.equal((await invoke(provider())).sub,claims.sub);
  assert.equal((await invoke(provider({nonce:undefined}))).sub,claims.sub);
  for(const [fetcher,reason] of [
    [provider({},'MAC'),'unsupported_token_type'],
    [provider({iss:'https://www.linkedin.com.evil.invalid'}),'issuer_mismatch'],
    [provider({nonce:'wrong'}),'nonce_mismatch'],
    [provider({},undefined,{...profile,email:undefined}),'email_missing'],
    [provider({},undefined,{...profile,email_verified:undefined}),'email_unverified'],
    [provider({},undefined,{...profile,email:'other@example.invalid'}),'email_mismatch'],
    [provider({},undefined,{...profile,sub:'wrong'}),'subject_mismatch'],
    [async()=>{throw Error('private-error-text')},'token_exchange'],
  ]) {
    await assert.rejects(invoke(fetcher),err=>{
      assert.equal(oidcFailureReason(err),reason);
      assert.doesNotMatch(err.message,/private-error-text|fixture-code|fixture-access|other@example/);
      return true;
    });
  }
  assert.equal(oidcFailureReason(new Error('private-error-text')),'unexpected_error');
});

test('optional userinfo email claims may be verified by signed ID token but conflicts fail closed',async()=>{
  const {exchangeLinkedInCode,oidcFailureReason}=await moduleUnderTest();
  const email='fixture@example.invalid', expected={nonce:claims.nonce,email};
  const provider=(idClaims,info)=>async url=>{
    if(url.endsWith('/accessToken'))return Response.json({access_token:'fixture-access',id_token:token({...claims,...idClaims})});
    if(url.endsWith('/jwks'))return Response.json({keys:[key]});
    return Response.json({sub:claims.sub,...info});
  };
  const invoke=(idClaims,info)=>exchangeLinkedInCode(config,'fixture-code',expected,provider(idClaims,info),now);
  assert.equal((await invoke({email,email_verified:true},{})).email,email);
  await assert.rejects(invoke({email,email_verified:true},{email:'other@example.invalid'}),e=>oidcFailureReason(e)==='email_mismatch');
  await assert.rejects(invoke({email,email_verified:true},{email_verified:false}),e=>oidcFailureReason(e)==='email_unverified');
  await assert.rejects(invoke({email},{email_verified:true}),e=>oidcFailureReason(e)==='email_unverified');
});

test('consumeOidcAttemptDetailed returns distinguishable internal diagnostic reason codes',async()=>{
  const {createOidcAttempt,consumeOidcAttemptDetailed,ensureOidcSchema}=await moduleUnderTest();
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY,email TEXT,is_authenticated INTEGER);INSERT INTO accounts VALUES('acct','fixture@example.invalid',0)");
  ensureOidcSchema(db);
  const binding='a'.repeat(43);
  const attempt=createOidcAttempt(db,'owner','acct','fixture@example.invalid',config,binding,now);
  const state=new URL(attempt.authorizationUrl).searchParams.get('state');
  assert.deepEqual(consumeOidcAttemptDetailed(db,'owner','short',binding,now),{error:'invalid_state'});
  assert.deepEqual(consumeOidcAttemptDetailed(db,'owner',state,'',now),{error:'missing_binding_cookie'});
  assert.deepEqual(consumeOidcAttemptDetailed(db,'owner',state,'short',now),{error:'invalid_binding_cookie'});
  assert.deepEqual(consumeOidcAttemptDetailed(db,'owner',state,'b'.repeat(43),now),{error:'attempt_not_found'});
  assert.deepEqual(consumeOidcAttemptDetailed(db,'other',state,binding,now),{error:'attempt_owner_mismatch'});
  assert.deepEqual(consumeOidcAttemptDetailed(db,'owner',state,binding,now+601),{error:'attempt_expired'});
  const ok=consumeOidcAttemptDetailed(db,'owner',state,binding,now);
  assert.equal(ok.attempt?.account_id,'acct');
  assert.deepEqual(consumeOidcAttemptDetailed(db,'owner',state,binding,now),{error:'attempt_not_found'});
  db.close();
});

test('diagnostic mode captures sanitized 21-point OIDC outcomes without leaking secrets or emails',async()=>{
  const {exchangeLinkedInCode,oidcFailureReason}=await moduleUnderTest();
  const email='sensitive-operator@example.invalid';
  const expected={nonce:claims.nonce,email};
  const provider=(idClaims,info)=>async url=>{
    if(url.endsWith('/accessToken'))return Response.json({access_token:'secret-access-tok',id_token:token({...claims,...idClaims}),expires_in:3600});
    if(url.endsWith('/jwks'))return Response.json({keys:[key]});
    return Response.json({sub:claims.sub,...info});
  };
  let captured=null;
  await assert.rejects(
    exchangeLinkedInCode(config,'secret-auth-code',expected,provider({email:undefined,email_verified:undefined},{email,email_verified:false}),now,d=>{captured=d;}),
    err=>oidcFailureReason(err)==='email_unverified',
  );
  assert.ok(captured);
  assert.equal(captured.token_http_status,200);
  assert.equal(captured.jwks_http_status,200);
  assert.equal(captured.userinfo_http_status,200);
  assert.equal(captured.jwt_sig_ok,true);
  assert.equal(captured.iss_ok,true);
  assert.equal(captured.aud_ok,true);
  assert.equal(captured.exp_ok,true);
  assert.equal(captured.iat_ok,true);
  assert.equal(captured.sub_match,true);
  assert.equal(captured.userinfo_email_present,true);
  assert.equal(captured.userinfo_email_match,true);
  assert.equal(captured.userinfo_email_verified_type,'boolean');
  assert.equal(captured.userinfo_email_verified_val,'false');
  assert.doesNotMatch(JSON.stringify(captured),/sensitive-operator|secret-access-tok|secret-auth-code|fixture-nonce/);

  let strEv=null;
  await assert.rejects(
    exchangeLinkedInCode(config,'secret-auth-code',expected,provider({email,email_verified:'true'},{email,email_verified:'true'}),now,d=>{strEv=d;}),
    err=>oidcFailureReason(err)==='email_unverified',
  );
  assert.equal(strEv.userinfo_email_verified_type,'string');
  assert.equal(strEv.userinfo_email_verified_val,'string_true');
});

test('NE-OPS-042-R5: exact observed LinkedIn response (ID token string email_verified + UserInfo boolean true) succeeds with debug ON/OFF parity',async()=>{
  const {exchangeLinkedInCode,oidcFailureReason}=await moduleUnderTest();
  const email='ownthereroomuk@example.invalid';
  const expected={nonce:claims.nonce,email};
  const makeProvider=(idPatch,infoPatch)=>async url=>{
    if(url.endsWith('/accessToken'))return Response.json({access_token:'live-like-access',id_token:token({...claims,iss:'https://www.linkedin.com/oauth',nonce:undefined,email,...idPatch}),expires_in:5184000,scope:'email,openid,profile',token_type:'Bearer'});
    if(url.endsWith('/jwks'))return Response.json({keys:[key]});
    return Response.json({sub:claims.sub,email,...infoPatch});
  };

  // 1. Exact observed LinkedIn response: ID token has string "true" & no nonce; UserInfo has boolean true
  for(const debugMode of [false,true]){
    let diag=null;
    const res=await exchangeLinkedInCode(config,'code-live',expected,makeProvider({email_verified:'true'},{email_verified:true}),now,debugMode?(d=>{diag=d;}):undefined);
    assert.equal(res.sub,claims.sub);
    assert.equal(res.email,email);
    if(debugMode){
      assert.equal(diag.id_email_verified_type,'string');
      assert.equal(diag.id_email_verified_val,'string_true');
      assert.equal(diag.userinfo_email_verified_type,'boolean');
      assert.equal(diag.userinfo_email_verified_val,'true');
      assert.equal(diag.sub_match,true);
    }
  }

  // 2. Malformed ID token email_verified string with authoritative UserInfo boolean true -> succeeds; without UserInfo boolean true -> fails
  for(const debugMode of [false,true]){
    const res=await exchangeLinkedInCode(config,'code-malformed-id',expected,makeProvider({email_verified:'yes'},{email_verified:true}),now,debugMode?(()=>{}) :undefined);
    assert.equal(res.sub,claims.sub);
  }

  // 3. Rejections with strict Debug ON/OFF parity:
  const rejectCases=[
    ['string false in ID token contradicts UserInfo true', {email_verified:'false'}, {email_verified:true}, 'email_unverified'],
    ['boolean false in ID token contradicts UserInfo true', {email_verified:false}, {email_verified:true}, 'email_unverified'],
    ['boolean false in UserInfo contradicts ID token true', {email_verified:true}, {email_verified:false}, 'email_unverified'],
    ['string false in UserInfo rejected', {email_verified:true}, {email_verified:'false'}, 'email_unverified'],
    ['string true in ID token without UserInfo boolean true rejected (no truthiness coercion)', {email_verified:'true'}, {email_verified:undefined}, 'email_unverified'],
    ['malformed string in ID token without UserInfo boolean true rejected', {email_verified:'yes'}, {email_verified:undefined}, 'email_unverified'],
    ['malformed string in UserInfo rejected even with ID token boolean true', {email_verified:true}, {email_verified:'yes'}, 'email_unverified'],
    ['missing email_verified in both rejected', {email_verified:undefined}, {email_verified:undefined}, 'email_unverified'],
    ['email mismatch in ID token rejected', {email:'other@example.invalid',email_verified:'true'}, {email_verified:true}, 'email_mismatch'],
    ['subject mismatch between ID token and UserInfo rejected', {email_verified:'true'}, {sub:'different-sub',email_verified:true}, 'subject_mismatch'],
  ];
  for(const [label,idPatch,infoPatch,expectedReason] of rejectCases){
    for(const debugMode of [false,true]){
      await assert.rejects(
        exchangeLinkedInCode(config,'code-rej',expected,makeProvider(idPatch,infoPatch),now,debugMode?(()=>{}) :undefined),
        err=>{
          assert.equal(oidcFailureReason(err),expectedReason,`${label} (debug=${debugMode})`);
          return true;
        },
      );
    }
  }
});
