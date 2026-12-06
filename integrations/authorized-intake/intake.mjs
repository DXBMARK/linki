import {createHash,verify} from 'node:crypto';

const kinds=new Set(['linkedin-official-crm-contact-creation','linkedin-approved-partner-feed']);
const keyRx=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const domainRx=/^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;

export class IntakeHold extends Error { constructor(code){super(code);this.code=code;} }
const hold=(code)=>{throw new IntakeHold(code);};
const obj=(v)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
function exact(v, keys, code){
  if(!obj(v)||Object.keys(v).sort().join('\0')!==[...keys].sort().join('\0'))hold(code);
}
const text=(s,max,required=false)=>{
  if(typeof s!=='string'||s.length>max||/[\u0000-\u001f\u007f]/u.test(s)) hold('invalid_identity_field');
  const out=s.normalize('NFC').trim();
  if(required&&!out)hold('missing_identity_field');
  return out;
};
function profile(s){
  const v=text(s,240);if(!v)return '';let u;
  try{u=new URL(v);}catch{hold('invalid_profile_ref');}
  if(u.protocol!=='https:'||!['www.linkedin.com','linkedin.com'].includes(u.hostname)||
    u.username||u.password||u.port||u.search||u.hash||!/^\/in\/[a-z\d_-]+\/?$/i.test(u.pathname)) hold('invalid_profile_ref');
  return 'https://www.linkedin.com'+u.pathname.replace(/\/$/,'').toLowerCase();
}
function evidence(s,domain){
  const v=text(s,500,!!domain);if(!domain){if(v)hold('unexpected_company_evidence');return '';}
  let u;try{u=new URL(v);}catch{hold('invalid_company_evidence');}
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
    !(u.hostname===domain||u.hostname.endsWith('.'+domain))) hold('invalid_company_evidence');
  return u.href;
}
const hash=(x)=>createHash('sha256').update(x).digest('hex');
function decodeBase64(s,max,code){
  if(typeof s!=='string'||s.length>max||!s||!/^[A-Za-z0-9_-]+$/.test(s))hold(code);
  const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)hold(code);return b;
}

// This gate makes no network calls, uses no LinkedIn credential, and never submits jobs.
// approval envelope must be signed by the separately configured official-source reviewer.
export function prepareAuthorizedBatch({list,approval},{publicKey,tenantId,providerListId,storedListId,now=Date.now()}){
  if(!publicKey||!keyRx.test(tenantId??'')||!/^[0-9]{8,24}$/.test(providerListId??'')||
    !uuid.test(storedListId??'')||!Number.isFinite(now))hold('trusted_configuration_missing');
  exact(approval,['document','signature'],'approval_required');
  const document=decodeBase64(approval.document,50000,'approval_format');
  const signature=decodeBase64(approval.signature,120,'approval_format');
  try{if(signature.length!==64||!verify(null,document,publicKey,signature))hold('approval_signature');}
  catch{hold('approval_signature');}
  let a;try{a=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(document));}catch{hold('approval_format');}
  exact(a,['schema','tenantId','providerListId','storedListId','purpose','sourceKind','sourceRecordRef','issuedAt','expiresAt','records'],'approval_shape');
  if(a.schema!==1||a.tenantId!==tenantId||a.providerListId!==providerListId||
    a.storedListId!==storedListId)hold('approval_scope');
  if(!kinds.has(a.sourceKind)||!keyRx.test(a.sourceRecordRef??''))hold('unsupported_source');
  if(!Number.isSafeInteger(a.issuedAt)||!Number.isSafeInteger(a.expiresAt)||a.issuedAt>now||
    a.expiresAt<=now||a.expiresAt<=a.issuedAt||a.expiresAt-a.issuedAt>86_400_000)hold('approval_expired');
  if(!Array.isArray(a.records)||!['pilot','full'].includes(a.purpose)||
    (a.purpose==='pilot'?(a.records.length<3||a.records.length>5):a.records.length!==25))hold('invalid_cohort_size');
  if(!obj(list)||list.id!==storedListId||!Array.isArray(list.targets)||list.targets.length!==a.records.length)hold('list_mismatch');
  const rows=new Map(), urls=new Set(), sourceIds=new Set(), missingProfileKeys=new Set();
  for(const r of a.records){
    exact(r,['id','sourceId','profile','firstName','lastName','company','jobTitle','domain','companyEvidence'],'approval_record_shape');
    if(!uuid.test(r.id??'')||!keyRx.test(r.sourceId??''))hold('approval_record_id');
    const u=profile(r.profile);
    const personKey=JSON.stringify([r.firstName,r.lastName,r.company].map(s=>text(s,220).toLowerCase()));
    if(rows.has(r.id)||(u?urls.has(u):missingProfileKeys.has(personKey))||sourceIds.has(r.sourceId))hold('duplicate_membership');
    if(u)urls.add(u);else missingProfileKeys.add(personKey);
    sourceIds.add(r.sourceId);
    const domain=text(r.domain,253).toLowerCase();
    if(domain&&(!domainRx.test(domain)||/(?:^|\.)(test|invalid|example|localhost|local|internal|onion)$/.test(domain)))hold('invalid_company_domain');
    rows.set(r.id,{source_record_id:r.sourceId,profile:u,first_name:text(r.firstName,140,true),
      last_name:text(r.lastName,140,true),company_name:text(r.company,220),
      job_title:text(r.jobTitle,240),company_domain:domain,company_evidence:evidence(r.companyEvidence,domain)});
  }
  const normalized=[], looked=new Set();
  for(const t of list.targets){
    if(!obj(t)||!uuid.test(t.id??'')||looked.has(t.id))hold('duplicate_or_invalid_linki_record');
    const r=rows.get(t.id);if(!r||(r.profile&&profile(t.linkedin_url??'')!==r.profile)||
      text(t.first_name,140,true)!==r.first_name||text(t.last_name,140,true)!==r.last_name||
      text(t.company??'',220)!==r.company_name||text(t.title??'',240)!==r.job_title)hold('membership_or_identity_mismatch');
    looked.add(t.id);
    if(!r.company_domain){
      normalized.push({...r,status:'company_lookup_required'});
    }else{
      normalized.push({...r,status:'requires_verified_adapter_policy'});
    }
  }
  normalized.sort((a,b)=>a.source_record_id<b.source_record_id?-1:a.source_record_id>b.source_record_id?1:0);
  return {schema:1,purpose:a.purpose,selected:normalized.length,requiresCompanyLookup:normalized.filter(r=>!r.company_domain).length,
    idempotencyKey:'approved-'+hash(JSON.stringify([tenantId,providerListId,a.purpose,normalized])).slice(0,32),
    source:{kind:a.sourceKind,ref:a.sourceRecordRef},rows:normalized};
}
