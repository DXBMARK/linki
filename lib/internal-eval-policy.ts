// Private single-operator evaluation; not a tenant authorization model.
type DeploymentProfile = 'normal' | 'data-only' | 'internal-operator' | 'invalid';
type ApiPolicy = 'auth' | 'owner' | 'deny';
const id = '[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}';
const uuid = new RegExp('^' + id + '$');
const readAuth = new Set(['/api/auth/providers', '/api/auth/session', '/api/auth/csrf']);
const writeAuth = new Set(['/api/auth/callback/credentials', '/api/auth/signout']);
const readData = new Set(['/api/lists', '/api/targets', '/api/companies', '/api/system/update']);
const createData = new Set(['/api/lists', '/api/targets', '/api/export']);
const list = new RegExp('^/api/lists/' + id + '(?:/csv-template|/export-csv)?$');
const target = new RegExp('^/api/targets/' + id + '$');
const csvImport = new RegExp('^/api/lists/' + id + '/import-csv$');

export function deploymentProfile(value: string | undefined): DeploymentProfile {
  if (value === undefined || value === 'normal') return 'normal';
  return value === 'data-only' || value === 'internal-operator' ? value : 'invalid';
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


// Management-only staging: no worker, external providers, account authentication, or send/sync API.
// Keep this allowlist to explicit native handlers whose implementation has been reviewed.
const managementPages = new Set([
  '/', '/lists', '/contacts', '/companies', '/settings', '/workflows', '/inbox', '/email-health',
  '/dialer', '/dialer/scripts', '/dialer/analytics', '/dialer/settings',
]);
const managementDetail = new RegExp('^/(?:lists|contacts|companies|workflows)/' + id + '$');
const managementRead = new Set([
  '/api/accounts', '/api/email-accounts', '/api/integrations', '/api/premium-status',
  '/api/templates', '/api/settings/import-cap', '/api/workflows', '/api/dashboard/stats',
  '/api/dashboard/agent-stats', '/api/inbox', '/api/email-health', '/api/dialer',
  '/api/dialer/analytics', '/api/dialer/scripts', '/api/tour', '/api/companies/links', '/api/activity-logs', '/api/imports',
]);
const byId = new RegExp('^/api/(?:accounts|email-accounts|companies)/' + id + '$');
const localList = new RegExp('^/api/lists/' + id + '/(?:analyze|conflicts|import-status)$');
const localMembership = new RegExp('^/api/lists/' + id + '/(?:add-members|remove-members|move-targets)$');
const localListTargets = new RegExp('^/api/lists/' + id + '/targets$');
const template = new RegExp('^/api/templates/' + id + '$');
const workflow = new RegExp('^/api/workflows/' + id + '$');
const workflowRead = new RegExp('^/api/workflows/' + id + '/(?:steps|stats|analytics|prospects|enrollments)$');
const workflowSteps = new RegExp('^/api/workflows/' + id + '/steps$');
const workflowStep = new RegExp('^/api/workflows/' + id + '/steps/' + id + '$');
const duplicateWorkflow = new RegExp('^/api/workflows/' + id + '/duplicate$');
const localAccount = new RegExp('^/api/accounts/' + id + '$');
const localEmail = new RegExp('^/api/email-accounts/' + id + '$');
const localCompany = new RegExp('^/api/companies/' + id + '$');
const localListDetail = new RegExp('^/api/lists/' + id + '$');
const targetHours = new RegExp('^/api/targets/' + id + '/hours$');
const targetRuns = new RegExp('^/api/targets/' + id + '/runs$');
const localPost = new Set(['/api/accounts', '/api/companies', '/api/templates', '/api/workflows', '/api/tour', '/api/dialer/scripts', '/api/dialer', '/api/email-accounts', '/api/integrations', '/api/activity-logs', '/api/companies/links']);

export function operatorPage(method: string, pathname: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const p = pathname === '/' ? pathname : pathname.replace(/\/$/, '');
  return managementPages.has(p) || managementDetail.test(p);
}
export function operatorApi(method: string, pathname: string): ApiPolicy {
  const previouslyAllowed = evaluationApi(method, pathname);
  if (previouslyAllowed !== 'deny') return previouslyAllowed;
  if (method === 'GET' && (
    managementRead.has(pathname) || byId.test(pathname) || localList.test(pathname) ||
    template.test(pathname) || workflow.test(pathname) || workflowRead.test(pathname) || targetHours.test(pathname) || targetRuns.test(pathname)
  )) return 'owner';
  if (method === 'POST' && (localPost.has(pathname) || duplicateWorkflow.test(pathname) || workflowSteps.test(pathname) || localMembership.test(pathname))) return 'owner';
  if (method === 'PUT' && (
    workflow.test(pathname) || localAccount.test(pathname) || localCompany.test(pathname) ||
    localListDetail.test(pathname) || template.test(pathname) || targetHours.test(pathname) || workflowStep.test(pathname) || localEmail.test(pathname) || pathname === '/api/settings/import-cap'
  )) return 'owner';
  if (method === 'PATCH' && (workflow.test(pathname) || target.test(pathname) || pathname === '/api/dialer/scripts' || pathname === '/api/activity-logs')) return 'owner';
  if (method === 'DELETE' && (workflowStep.test(pathname) || workflow.test(pathname) || localListDetail.test(pathname) || localListTargets.test(pathname) || localAccount.test(pathname) || localEmail.test(pathname) || localCompany.test(pathname) || template.test(pathname) || target.test(pathname) || ['/api/targets','/api/dialer/scripts','/api/activity-logs','/api/integrations'].includes(pathname))) return 'owner';
  return 'deny';
}
