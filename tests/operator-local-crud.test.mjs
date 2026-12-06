import {test} from 'node:test';
import assert from 'node:assert/strict';
import {operatorApi,evaluationApi} from '../lib/internal-eval-policy.ts';
const id='11223344-5566-4788-99aa-bbccddeeff00';
const local=[
 ['POST','/api/companies'],['PUT','/api/companies/'+id],['DELETE','/api/companies/'+id],
 ['PATCH','/api/targets/'+id],['DELETE','/api/targets/'+id],['GET','/api/targets/'+id+'/runs'],
 ['POST','/api/lists/'+id+'/add-members'],['POST','/api/lists/'+id+'/remove-members'],
 ['POST','/api/lists/'+id+'/move-targets'],['DELETE','/api/lists/'+id+'/targets'],
 ['DELETE','/api/lists/'+id],['GET','/api/lists/'+id+'/import-status'],
 ['GET','/api/templates/'+id],['PUT','/api/templates/'+id],['DELETE','/api/templates/'+id],
 ['DELETE','/api/workflows/'+id],['DELETE','/api/accounts/'+id],
 ['POST','/api/email-accounts'],['PUT','/api/email-accounts/'+id],['DELETE','/api/email-accounts/'+id],
 ['POST','/api/integrations'],['DELETE','/api/integrations'],['DELETE','/api/dialer/scripts'],
];
for(const [method,path] of local)test(`${method} ${path} is available to the private operator`,()=>assert.equal(operatorApi(method,path),'owner'));
const external=[['POST','/api/accounts/'+id+'/authenticate'],['POST','/api/accounts/'+id+'/login'],['POST','/api/lists/'+id+'/import'],['POST','/api/lists/'+id+'/sync-status'],['POST','/api/lists/'+id+'/enrich'],['POST','/api/email-accounts/'+id+'/send-test'],['POST','/api/email-accounts/'+id+'/test'],['POST','/api/runs/'+id+'/start'],['POST','/api/inbox/reply'],['GET','/api/targets/'+id+'/emails'],['GET','/api/mcp'],['POST','/api/auth/signup'],['GET','/api/templates/not-a-uuid']];
for(const [method,path] of external)test(`${method} ${path} is not an internal CRUD action`,()=>assert.equal(operatorApi(method,path),'deny'));
test('legacy data-only does not gain company writes, account configuration or deletes',()=>{for(const [method,path] of [['POST','/api/companies'],['PATCH','/api/targets/'+id],['DELETE','/api/lists/'+id],['POST','/api/integrations'],['POST','/api/email-accounts']])assert.equal(evaluationApi(method,path),'deny')});
