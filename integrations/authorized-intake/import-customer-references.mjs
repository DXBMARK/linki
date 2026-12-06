import {openSync,closeSync,fstatSync,lstatSync,readFileSync,readSync,writeFileSync,unlinkSync,constants} from 'node:fs';
import {dirname} from 'node:path';
import {createPublicKey} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {persistCustomerReferenceBatch} from './customer-reference.mjs';
import {IntakeHold} from './intake.mjs';

function readPrivate(path,limit,privateMode=true){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const st=fstatSync(fd);
    if(!st.isFile()||st.size>limit||(privateMode&&(st.mode&0o077)!==0))throw Error('private_input_required');
    const raw=readFileSync(fd);
    if(raw.length>limit)throw Error('private_input_required');
    return new TextDecoder('utf-8',{fatal:true}).decode(raw);
  }finally{closeSync(fd);}
}
function privateDirectory(path){
  const st=lstatSync(path);
  if(!st.isDirectory()||(st.mode&0o077)!==0)throw Error('private_directory_required');
}
function readStdin(){
  const chunks=[];let total=0;const buf=Buffer.alloc(4096);
  for(;;){const n=readSync(0,buf,0,buf.length,null);if(!n)break;total+=n;if(total>12000)throw Error('reference_input_too_large');chunks.push(Buffer.from(buf.subarray(0,n)));}
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
let db,fd,output,created=false,done=false;
try{
  const [referencePath,approvalPath,outputPath]=process.argv.slice(2);
  const env=process.env;
  if(process.argv.length!==5||!referencePath||!approvalPath||!outputPath||env.LINKI_DEPLOYMENT_PROFILE!=='data-only'||!env.LINKI_DB_PATH||!env.LINKI_APPROVAL_TRUST_KEY_FILE)throw Error('private_intake_configuration_required');
  const ds=lstatSync(env.LINKI_DB_PATH);
  if(!ds.isFile()||(ds.mode&0o077)!==0)throw Error('private_database_required');
  privateDirectory(dirname(env.LINKI_DB_PATH));privateDirectory(dirname(outputPath));
  const publicKey=createPublicKey(readPrivate(env.LINKI_APPROVAL_TRUST_KEY_FILE,8192,false));
  if(publicKey.asymmetricKeyType!=='ed25519')throw Error('wrong_trust_key_type');
  const referenceText=referencePath==='--stdin'?readStdin():readPrivate(referencePath,12000);
  if(Buffer.byteLength(referenceText)>12000)throw Error('reference_input_too_large');
  const approval=JSON.parse(readPrivate(approvalPath,64000));
  const config={publicKey,tenantId:env.LINKI_APPROVED_TENANT,providerListId:env.LINKI_APPROVED_SOURCE_LIST,storedListId:env.LINKI_APPROVED_STORED_LIST,customerReferencePolicy:{membershipRef:env.LINKI_CUSTOMER_MEMBERSHIP_REF,permissionRef:env.LINKI_CUSTOMER_PERMISSION_REF,referenceMethod:env.LINKI_CUSTOMER_REFERENCE_METHOD}};
  output=outputPath;fd=openSync(output,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);created=true;
  db=new DatabaseSync(env.LINKI_DB_PATH);db.exec('PRAGMA busy_timeout=5000');
  const r=persistCustomerReferenceBatch(db,{referenceText,approval},config);
  // A downstream consumer must verify the signed approval itself and explicitly
  // enforce tenant, storage, permission, source and provider policy. Shape is not authorization.
  writeFileSync(fd,JSON.stringify({schema:2,referenceText,approval,batch:r.batch})+'\n','utf8');
  done=true;
  console.log(JSON.stringify({state:'stored_private_handoff_ready',selected:r.batch.selected,inserted:r.inserted,reused:r.reused,requiresCompanyLookup:r.batch.requiresCompanyLookup,submitted:0,processingEnabled:false}));
}catch(e){
  console.error(JSON.stringify({state:'hold',reason:e instanceof IntakeHold?e.code:'private_intake_io_or_configuration_error',submitted:0}));process.exitCode=2;
}finally{
  if(db)db.close();if(fd!==undefined)closeSync(fd);
  if(created&&!done)unlinkSync(output);
}
