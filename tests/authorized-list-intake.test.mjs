import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {prepareAuthorizedBatch,IntakeHold} from '../integrations/authorized-intake/intake.mjs';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const now=1780000000000, storedListId='aaaaaaaa-0000-4000-8000-000000000000';
const providerListId='900000000000000001';
const config={publicKey,tenantId:'project-fixture',providerListId,storedListId,now};
const id=i=>`aaaaaaaa-0000-4000-8000-${String(i+1).padStart(12,'0')}`;
function make(n=3,purpose='pilot'){
 const records=Array.from({length:n},(_,i)=>({id:id(i),sourceId:'authorized-crm-ref-'+i,profile:'https://www.linkedin.com/in/fixture-'+i,
  firstName:'Contract',lastName:'Fixture '+i,company:'Fixture '+i,jobTitle:'Director',
  domain:i===0?'example.org':'',companyEvidence:i===0?'https://example.org/about':''}));
 const claim={schema:1,tenantId:config.tenantId,providerListId,storedListId,purpose,sourceKind:'linkedin-official-crm-contact-creation',sourceRecordRef:'test-receipt-1',issuedAt:now-5000,expiresAt:now+60000,records};
 return {claim,list:{id:storedListId,targets:records.map(r=>({id:r.id,linkedin_url:r.profile,first_name:r.firstName,last_name:r.lastName,company:r.company,title:r.jobTitle,email:'not-forwarded@example.org',phone:'000',summary:'not forwarded'}))}};
}
function wrap(claim){const b=Buffer.from(JSON.stringify(claim));return {document:b.toString('base64url'),signature:sign(null,b,privateKey).toString('base64url')};}
const run=(c,opt={})=>prepareAuthorizedBatch({list:c.list,approval:wrap(c.claim)},{...config,...opt});
const rejects=(fn,code)=>assert.throws(fn,e=>e instanceof IntakeHold&&e.code===code);
test('exact authorized pilot; strips stored emails and unrelated fields; missing domains held for lookup',()=>{
 const r=run(make());
 assert.equal(r.selected,3);assert.equal(r.requiresCompanyLookup,2);
 assert.equal(r.rows[0].company_evidence,'https://example.org/about');
 assert.equal(r.rows[0].status,'requires_verified_adapter_policy');
 assert.equal(r.rows[1].status,'company_lookup_required');
 assert.ok(!JSON.stringify(r).includes('not-forwarded'));assert.ok(!('phone'in r.rows[0]));
});
test('reordered exports and renewed signatures retain the same idempotency key',()=>{
 const c=make();const r=run(c);c.list.targets.reverse();c.claim.records.reverse();c.claim.expiresAt+=10;
 assert.equal(run(c).idempotencyKey,r.idempotencyKey);
});
test('tampering fails before processing',()=>{
 const c=make(),a=wrap(c.claim);a.document=Buffer.from(JSON.stringify({...c.claim,providerListId:'900000000000000002'})).toString('base64url');
 rejects(()=>prepareAuthorizedBatch({list:c.list,approval:a},config),'approval_signature');
});
test('wrong tenant, list or expiry rejected',()=>{
 rejects(()=>run(make(),{tenantId:'another-client'}),'approval_scope');
 rejects(()=>run(make(),{providerListId:'900000000000000002'}),'approval_scope');
 rejects(()=>run(make(),{now:now+61000}),'approval_expired');
 rejects(()=>run(make(),{publicKey:null}),'trusted_configuration_missing');
});
test('no use of unofficial data or substitution',()=>{
 const c=make();c.claim.sourceKind='linkedin-session-scraper';
 rejects(()=>run(c),'unsupported_source');
 const d=make();d.list.targets[1].linkedin_url='https://www.linkedin.com/in/substitute';
 rejects(()=>run(d),'membership_or_identity_mismatch');
 const e=make();e.list.targets[1].title='Altered position';
 rejects(()=>run(e),'membership_or_identity_mismatch');
});
test('duplicate or several matches are rejected, not silently dropped',()=>{
 const c=make();c.claim.records[2].sourceId=c.claim.records[1].sourceId;
 rejects(()=>run(c),'duplicate_membership');
 const d=make();d.list.targets[2]=d.list.targets[1];
 rejects(()=>run(d),'duplicate_or_invalid_linki_record');
});
test('full cohort requires exact 25; pilot accepts three to five',()=>{
 assert.equal(run(make(25,'full')).selected,25);
 rejects(()=>run(make(24,'full')),'invalid_cohort_size');
 rejects(()=>run(make(2)),'invalid_cohort_size');
 rejects(()=>run(make(6)),'invalid_cohort_size');
});
test('company source cannot be replaced by an unbound host or arbitrary test domain',()=>{
 const c=make();c.claim.records[0].companyEvidence='https://example.org.attacker.com/';
 rejects(()=>run(c),'invalid_company_evidence');
 const d=make();d.claim.records[0].domain='different.invalid';
 rejects(()=>run(d),'invalid_company_domain');
});
test('official Contact Creation can omit profile URL and company; unsourced fields are not forwarded',()=>{
 const c=make();c.claim.records[1].profile='';c.claim.records[1].company='';c.list.targets[1].company=null;
 const r=run(c).rows[1]; assert.equal(r.profile,'');assert.equal(r.company_name,'');assert.equal(r.status,'company_lookup_required');
});
