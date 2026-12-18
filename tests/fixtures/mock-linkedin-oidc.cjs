'use strict';

const target = process.env.LINKI_TEST_OIDC_ORIGIN;
if (target && typeof globalThis.fetch === 'function') {
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input?.url;
    if (typeof url === 'string' && (url.startsWith('https://www.linkedin.com/') || url.startsWith('https://api.linkedin.com/'))) {
      const u = new URL(url);
      return realFetch(target + u.pathname + u.search, init);
    }
    return realFetch(input, init);
  };
}
