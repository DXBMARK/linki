import {createHash} from 'node:crypto';
import {prepareAuthorizedBatch,IntakeHold} from './intake.mjs';
const hold=code=>{throw new IntakeHold(code);};
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Only use a dedicated, private, single-tenant Linki database. The caller supplies
// independently established policy and a signature; this function never signs.
export function persistCustomerReferenceBatch(db,input,config){
  if(typeof input?.referenceText!=='string'||input.list!==undefined)hold('invalid_reference_input');
  const batch=prepareAuthorizedBatch(input,config);
  if(batch.source.kind!=='customer-authorized-reference')hold('unsupported_source');
  const {tenantId,providerListId,storedListId}=batch.scope;
  const rowIds=new Set(batch.rows.map(r=>r.record_id));
  db.exec('PRAGMA foreign_keys=ON');
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!db.prepare('SELECT id FROM lists WHERE id=?').get(storedListId))hold('stored_list_missing');
    db.exec(`CREATE TABLE IF NOT EXISTS authorized_reference_receipts (
      list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      target_id TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL, provider_list_id TEXT NOT NULL, source_id TEXT NOT NULL,
      identity_digest TEXT NOT NULL, membership_ref TEXT NOT NULL, permission_ref TEXT NOT NULL,
      identity_source_kind TEXT NOT NULL, identity_source_ref TEXT NOT NULL, source_ref TEXT NOT NULL,
      PRIMARY KEY(list_id,target_id), UNIQUE(tenant_id,provider_list_id,source_id)
    )`);
    const members=db.prepare('SELECT target_id FROM list_targets WHERE list_id=?').all(storedListId);
    if(members.some(m=>!rowIds.has(m.target_id)))hold('existing_list_membership_conflict');
    let inserted=0,reused=0;
    for(const r of batch.rows){
      const target=db.prepare('SELECT id,linkedin_url,first_name,last_name,full_name,title,company FROM targets WHERE id=?').get(r.record_id);
      const receipt=db.prepare('SELECT * FROM authorized_reference_receipts WHERE list_id=? AND target_id=?').get(storedListId,r.record_id);
      const fullName=r.first_name+' '+r.last_name;
      const identity=[r.profile||null,r.first_name,r.last_name,fullName,r.job_title||null,r.company_name||null];
      const identityDigest=digest([r,batch.source,tenantId,providerListId,storedListId]);
      if(target){
        if(!receipt)hold('existing_target_conflict');
        if(receipt.tenant_id!==tenantId||receipt.provider_list_id!==providerListId||receipt.source_id!==r.source_record_id||receipt.identity_digest!==identityDigest||
          receipt.membership_ref!==batch.source.authorization.membershipRef||receipt.permission_ref!==batch.source.authorization.permissionRef||
          receipt.identity_source_kind!==r.identity_source_kind||receipt.identity_source_ref!==r.identity_source_ref||receipt.source_ref!==batch.source.ref||
          JSON.stringify([target.linkedin_url,target.first_name,target.last_name,target.full_name,target.title,target.company])!==JSON.stringify(identity)||
          !members.some(m=>m.target_id===r.record_id))hold('existing_receipt_conflict');
        reused++;continue;
      }
      if(receipt)hold('existing_receipt_conflict');
      if(r.profile&&db.prepare("SELECT id FROM targets WHERE lower(rtrim(linkedin_url,'/')) IN (?,?)").get(r.profile,r.profile.replace('www.','')))hold('existing_target_conflict');
      if(db.prepare('SELECT target_id FROM authorized_reference_receipts WHERE tenant_id=? AND provider_list_id=? AND source_id=?').get(tenantId,providerListId,r.source_record_id))hold('existing_receipt_conflict');
      db.prepare('INSERT INTO targets(id,linkedin_url,first_name,last_name,full_name,title,company) VALUES(?,?,?,?,?,?,?)').run(r.record_id,...identity);
      db.prepare('INSERT INTO list_targets(list_id,target_id) VALUES(?,?)').run(storedListId,r.record_id);
      db.prepare('INSERT INTO authorized_reference_receipts(list_id,target_id,tenant_id,provider_list_id,source_id,identity_digest,membership_ref,permission_ref,identity_source_kind,identity_source_ref,source_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(storedListId,r.record_id,tenantId,providerListId,r.source_record_id,identityDigest,batch.source.authorization.membershipRef,batch.source.authorization.permissionRef,r.identity_source_kind,r.identity_source_ref,batch.source.ref);
      inserted++;
    }
    const stored=db.prepare('SELECT t.id,t.linkedin_url,t.first_name,t.last_name,t.title,t.company FROM targets t JOIN list_targets lt ON lt.target_id=t.id WHERE lt.list_id=?').all(storedListId).map(r=>({...r}));
    const verified=prepareAuthorizedBatch({list:{id:storedListId,targets:stored},approval:input.approval},config);
    if(verified.idempotencyKey!==batch.idempotencyKey)hold('stored_reconciliation_failed');
    db.exec('COMMIT');
    return {inserted,reused,batch:verified};
  }catch(e){db.exec('ROLLBACK');throw e;}
}
