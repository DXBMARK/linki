import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deploymentProfile,operatorApi,operatorPage,evaluationApi} from '../lib/internal-eval-policy.ts';
const id='11223344-5566-4788-99aa-bbccddeeff00';
test('exact internal profile, no implicit elevation',()=>{
 assert.equal(deploymentProfile('internal-operator'),'internal-operator');
 assert.equal(deploymentProfile('operator'),'invalid');
 assert.equal(evaluationApi('GET','/api/accounts'),'deny');
});
test('the native public-build pages are admitted as read navigation only',()=>{
 for(const p of ['/','/settings','/workflows','/workflows/'+id,'/lists','/contacts','/companies','/inbox','/email-health','/dialer','/dialer/scripts','/dialer/settings','/dialer/analytics']){
  assert.equal(operatorPage('GET',p),true,p);assert.equal(operatorPage('HEAD',p),true,p);assert.equal(operatorPage('POST',p),false,p);
 }
 for(const p of ['/todos','/settings/anything','/workflows/odd-id','/api/accounts','/admin'])assert.equal(operatorPage('GET',p),false,p);
});
test('operator can read metadata and manage local drafts without remote activation',()=>{
 for(const [m,p] of [
  ['GET','/api/accounts'],['GET','/api/accounts/'+id],['GET','/api/email-accounts'],['GET','/api/integrations'],
  ['GET','/api/settings/import-cap'],['GET','/api/dashboard/stats'],['GET','/api/inbox'],
  ['POST','/api/workflows'],['PUT','/api/workflows/'+id],['POST','/api/workflows/'+id+'/steps'],
  ['DELETE','/api/workflows/'+id+'/steps/'+id],['POST','/api/accounts'],['PUT','/api/accounts/'+id],
  ['POST','/api/integrations'],['DELETE','/api/accounts/'+id],['PATCH','/api/targets/'+id],['PUT','/api/templates/'+id],
  ['DELETE','/api/lists/'+id],['POST','/api/lists/'+id+'/add-members'],
 ])assert.equal(operatorApi(m,p),'owner',m+' '+p);
});
test('external and unsupported routes remain closed even for owner',()=>{
 for(const [m,p] of [
  ['GET','/api/inbox/thread'],['GET','/api/integrations/apollo-lists'],['GET','/api/accounts/'+id+'/li-stats'],
  ['POST','/api/accounts/'+id+'/authenticate'],['POST','/api/accounts/'+id+'/login'],['POST','/api/accounts/'+id+'/sync-accepted'],
  ['POST','/api/email-accounts/'+id+'/send-test'],['POST','/api/email-accounts/'+id+'/test'],['POST','/api/runs'],
  ['POST','/api/runs/'+id+'/enroll'],['POST','/api/runs/'+id+'/start'],['POST','/api/inbox/reply'],
  ['POST','/api/lists/'+id+'/import'],['POST','/api/lists/'+id+'/apollo-enrich'],['POST','/api/lists/'+id+'/enrich'],['GET','/api/targets/'+id+'/emails'],
  ['POST','/api/auth/signup'],['GET','/api/mcp'],['GET','/api/openrouter/models'],
 ])assert.equal(operatorApi(m,p),'deny',m+' '+p);
});
