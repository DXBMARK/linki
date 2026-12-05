// Private single-operator evaluation; not a tenant authorization model.
type DeploymentProfile = 'normal' | 'data-only' | 'invalid';
type ApiPolicy = 'auth' | 'owner' | 'deny';
const id = '[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}';
const uuid = new RegExp('^' + id + '$');
const readAuth = new Set(['/api/auth/providers', '/api/auth/session', '/api/auth/csrf']);
const writeAuth = new Set(['/api/auth/callback/credentials', '/api/auth/signout']);
const readData = new Set(['/api/lists', '/api/targets', '/api/companies', '/api/system/update']);
const createData = new Set(['/api/lists', '/api/targets']);
const list = new RegExp('^/api/lists/' + id + '(?:/csv-template|/export-csv)?$');
const target = new RegExp('^/api/targets/' + id + '$');
const csvImport = new RegExp('^/api/lists/' + id + '/import-csv$');

export function deploymentProfile(value: string | undefined): DeploymentProfile {
  if (value === undefined || value === 'normal') return 'normal';
  return value === 'data-only' ? 'data-only' : 'invalid';
}
export function evaluationOwner(value: string | undefined, secret: string | undefined): string | null {
  if (!value || !uuid.test(value) || !secret || secret.trim().length < 32) return null;
  return value;
}
export function isEvaluationOwner(subject: unknown, owner: string | null): boolean {
  return owner !== null && typeof subject === 'string' && subject === owner;
}
export function evaluationApi(method: string, pathname: string): ApiPolicy {
  if ((method === 'GET' && readAuth.has(pathname)) || (method === 'POST' && writeAuth.has(pathname))) return 'auth';
  if (method === 'GET' && (readData.has(pathname) || list.test(pathname) || target.test(pathname))) return 'owner';
  if (method === 'POST' && (createData.has(pathname) || csvImport.test(pathname))) return 'owner';
  return 'deny';
}
