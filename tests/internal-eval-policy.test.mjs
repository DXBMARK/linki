import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deploymentProfile, evaluationApi, evaluationOwner, isEvaluationOwner } from '../lib/internal-eval-policy.ts';

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const secret = 'a'.repeat(64);

test('only unset and explicit normal preserve normal mode', () => {
  for (const value of [undefined, 'normal']) assert.equal(deploymentProfile(value), 'normal');
  assert.equal(deploymentProfile('data-only'), 'data-only');
  for (const value of ['', 'DATA-ONLY', ' normal ', 'typo']) assert.equal(deploymentProfile(value), 'invalid');
});
test('owner configuration requires an exact ID and a session secret', () => {
  assert.equal(evaluationOwner(owner, secret), owner);
  for (const value of [undefined, '', 'operator@example.invalid', ' ' + owner]) assert.equal(evaluationOwner(value, secret), null);
  for (const value of [undefined, '', 'weak']) assert.equal(evaluationOwner(owner, value), null);
});
test('owner authorization uses the signed immutable subject, not email', () => {
  assert.equal(isEvaluationOwner(owner, owner), true);
  for (const value of [undefined, null, '', other, 'operator@example.invalid']) assert.equal(isEvaluationOwner(value, owner), false);
  assert.equal(isEvaluationOwner(owner, null), false);
});
const cases = [
  ['GET', '/api/auth/providers', 'auth'], ['GET', '/api/auth/session', 'auth'], ['GET', '/api/auth/csrf', 'auth'],
  ['POST', '/api/auth/callback/credentials', 'auth'], ['POST', '/api/auth/signout', 'auth'],
  ['GET', '/api/lists', 'owner'], ['POST', '/api/lists', 'owner'], ['GET', '/api/targets', 'owner'],
  ['POST', '/api/targets', 'owner'], ['GET', '/api/companies', 'owner'],
  ['GET', '/api/system/update', 'owner'], ['GET', `/api/lists/${owner}`, 'owner'],
  ['GET', `/api/lists/${owner}/csv-template`, 'owner'], ['GET', `/api/lists/${owner}/export-csv`, 'owner'], ['POST', `/api/lists/${owner}/import-csv`, 'owner'],
  ['GET', `/api/targets/${owner}`, 'owner'], ['GET', `/api/lists/${owner}/targets`, 'deny'],
  ['POST', '/api/auth/signup', 'deny'], ['POST', '/api/auth/change-password', 'deny'],
  ['GET', '/api/accounts', 'deny'], ['POST', '/api/runs', 'deny'], ['GET', '/api/mcp', 'deny'],
  ['POST', `/api/lists/${owner}/import`, 'deny'], ['POST', `/api/lists/${owner}/apollo-enrich`, 'deny'],
  ['PATCH', `/api/targets/${owner}`, 'deny'], ['DELETE', `/api/lists/${owner}`, 'deny'],
  ['GET', '/api/targets/not-a-uuid', 'deny'], ['GET', '/api/targets/', 'deny'],
  ['GET', '/api/targets/extra', 'deny'], ['OPTIONS', '/api/lists', 'deny'], ['GET', '/api', 'deny'],
];
for (const [method, path, expected] of cases) {
  test(`${method} ${path}: ${expected}`, () => assert.equal(evaluationApi(method, path), expected));
}
