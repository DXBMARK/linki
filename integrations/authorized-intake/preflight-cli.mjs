import {openSync,closeSync,fstatSync,readFileSync,constants} from 'node:fs';
import {createPublicKey} from 'node:crypto';
import {prepareAuthorizedBatch,IntakeHold} from './intake.mjs';

function readPrivate(file,limit,privateMode=true){
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const s=fstatSync(fd);
    if(!s.isFile()||s.size>limit||(privateMode&&(s.mode&0o077)!==0))throw new Error('input_file_permission_or_size');
    const contents=readFileSync(fd,'utf8');
    if(Buffer.byteLength(contents)>limit)throw new Error('input_file_permission_or_size');
    return contents;
  }finally{closeSync(fd);}
}
try{
  const [listPath,approvalPath]=process.argv.slice(2);
  if(!listPath||!approvalPath||process.argv.length!==4)throw new Error('use_exactly_two_private_input_files');
  const keyPath=process.env.LINKI_APPROVAL_TRUST_KEY_FILE;
  if(!keyPath)throw new Error('trusted_key_not_configured');
  const publicKey=createPublicKey(readPrivate(keyPath,8192,false));
  if(publicKey.asymmetricKeyType!=='ed25519')throw new Error('wrong_trust_key_type');
  const list=JSON.parse(readPrivate(listPath,192_000));
  const approval=JSON.parse(readPrivate(approvalPath,64_000));
  const result=prepareAuthorizedBatch({list,approval},{publicKey,tenantId:process.env.LINKI_APPROVED_TENANT,
    providerListId:process.env.LINKI_APPROVED_SOURCE_LIST,storedListId:process.env.LINKI_APPROVED_STORED_LIST});
  // The CLI emits aggregate evidence, not names, profiles, source manifests or credentials.
  console.log(JSON.stringify({state:'scope_verified_offline',purpose:result.purpose,selected:result.selected,
    requiresCompanyLookup:result.requiresCompanyLookup,submitted:0,processingEnabled:false}));
}catch(e){
  console.error(JSON.stringify({state:'hold',reason:e instanceof IntakeHold?e.code:'private_input_or_trust_configuration_error',submitted:0}));
  process.exitCode=2;
}
