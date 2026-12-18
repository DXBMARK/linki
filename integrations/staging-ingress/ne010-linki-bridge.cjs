/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const H = require('node:http');
const HOST = 'openenrich-staging.dxbmark.com';
const P = '/leadops/linki';
const O = 'https://' + HOST;
const F = [
  'accept', 'accept-language', 'content-type', 'content-length', 'origin',
  'referer', 'range', 'user-agent', 'if-none-match', 'x-nextjs-data', 'sec-fetch-site',
];
const R = [
  'content-type', 'content-disposition', 'content-length', 'content-encoding',
  'etag', 'vary', 'content-range', 'retry-after', 'www-authenticate',
];
const C = /^__Secure-linki-auth\.(?:session-token(?:\.\d+)?|csrf-token|callback-url|state|pkce\.code_verifier|nonce)$/;
const OIDC_PATH = P + '/api/linkedin/connect';
const OIDC_COOKIE = '__Secure-linki-oidc-attempt';
const OIDC_VAL = /^[A-Za-z0-9_-]{43}$/;
const OIDC_SET = /^__Secure-linki-oidc-attempt=(?:[A-Za-z0-9_-]{43})?; Path=\/leadops\/linki\/api\/linkedin\/connect; (?:Max-Age=(?:600|0); )?HttpOnly; Secure; SameSite=Lax$/i;

function canonical(x) {
  if (typeof x !== 'string' || x.length > 6550) return false;
  const p = x.split('?')[0];
  if (
    !(p === P || p.startsWith(P + '/')) ||
    /%(?:2f|5c|2e|25|00)/i.test(p) ||
    p.includes(String.fromCharCode(92)) ||
    p.includes('#') ||
    [...p].some((c) => c.charCodeAt(0) <= 32)
  ) return false;
  try {
    const u = new URL(x, O);
    return u.origin === O && u.pathname + u.search === x;
  } catch {
    return false;
  }
}

function cookies(v, url) {
  if (typeof v !== 'string' || v.length > 16384) return '';
  const isOidc = typeof url === 'string' && url.split('?')[0] === OIDC_PATH;
  const out = [];
  const seen = new Set();
  for (const raw of v.split(';')) {
    const t = raw.trim();
    const i = t.indexOf('=');
    const n = t.slice(0, i);
    const val = t.slice(i + 1);
    if (i < 1) continue;
    const ok = C.test(n) || (isOidc && n === OIDC_COOKIE && OIDC_VAL.test(val));
    if (!ok) continue;
    if (seen.has(n) || /[\u0000-\u0020\u007f]/.test(t)) return '';
    seen.add(n);
    out.push(t);
  }
  return out.join('; ');
}

function responseCookies(v, url) {
  if (!Array.isArray(v)) return [];
  const isOidc = typeof url === 'string' && url.split('?')[0] === OIDC_PATH;
  return v.filter((s) => {
    if (isOidc && typeof s === 'string' && OIDC_SET.test(s)) return true;
    const [pair, ...parts] = s.split(';');
    const n = pair.split('=')[0];
    const a = parts.map((x) => x.trim().toLowerCase());
    return (
      C.test(n) &&
      a.includes('path=' + P) &&
      a.includes('secure') &&
      a.includes('httponly') &&
      a.includes('samesite=lax') &&
      !a.some((x) => x.startsWith('domain='))
    );
  });
}

function fail(r, c = 404) {
  if (r.headersSent) return r.destroy();
  r.writeHead(c, {
    'cache-control': 'private, no-store',
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
  });
  r.end(c === 404 ? 'Not found' : 'Service unavailable');
}

function forward(q, r, target) {
  if (q.headers.host !== HOST || !canonical(q.url) || !['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(q.method)) {
    return fail(r);
  }
  if (!['GET', 'HEAD'].includes(q.method) && (q.headers.origin !== O || !['same-origin', undefined].includes(q.headers['sec-fetch-site']))) {
    return fail(r);
  }
  const headers = { host: HOST, 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https' };
  const cookie = cookies(q.headers.cookie, q.url);
  if (cookie) headers.cookie = cookie;
  for (const k of F) if (typeof q.headers[k] === 'string') headers[k] = q.headers[k];
  const u = H.request({ ...target, path: q.url, method: q.method, headers, timeout: 18000 }, (b) => {
    const h = {
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'same-origin',
      'x-robots-tag': 'noindex, nofollow',
      'content-security-policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
    };
    for (const k of R) if (b.headers[k] !== undefined) h[k] = b.headers[k];
    if (b.headers.location !== undefined) {
      const loc = b.headers.location.startsWith(O + '/') ? b.headers.location.slice(O.length) : b.headers.location;
      if (!canonical(loc)) {
        b.destroy();
        return fail(r, 502);
      }
      h.location = loc;
    }
    const sc = responseCookies(b.headers['set-cookie'], q.url);
    if (sc.length) h['set-cookie'] = sc;
    r.writeHead(b.statusCode ?? 502, h);
    b.on('error', () => r.destroy());
    b.pipe(r);
  });
  u.on('timeout', () => u.destroy());
  u.on('error', () => fail(r, 502));
  q.on('aborted', () => u.destroy());
  r.on('close', () => { if (!r.writableEnded) u.destroy(); });
  q.pipe(u);
}

function dispatch(q, r, next, target = { socketPath: '/ne010-linki-bridge/linki-edge.sock' }) {
  const p = (q.url || '').split('?')[0];
  if (!(p === P || p.startsWith(P + '/'))) return next(q, r);
  if (q.socket.encrypted !== true) return fail(r);
  return forward(q, r, target);
}

function createProxy(target = { hostname: 'linki-native-internal', port: 3000 }) {
  return H.createServer({ headersTimeout: 4500, requestTimeout: 20000, maxHeaderSize: 18000 }, (q, r) => forward(q, r, target));
}

if (require.main === module) {
  const fs = require('node:fs');
  const p = '/bridge/linki-edge.sock';
  process.umask(0o117);
  try {
    if (!fs.lstatSync(p).isSocket()) throw Error('unexpected bridge inode');
    fs.unlinkSync(p);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  createProxy().listen(p, () => console.log('Linki native-auth proxy ready'));
}

module.exports = { dispatch, canonical, cookies, responseCookies, createProxy };
