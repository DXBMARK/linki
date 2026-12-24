// The proxy in front of Linki on the staging host, from the file that is deployed. What it says while Linki is away, and that it never repeats a change.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
const { createProxy } = createRequire(import.meta.url)("../integrations/staging-ingress/ne010-linki-bridge.cjs");
const HOST = "openenrich-staging.dxbmark.com", PATH = "/leadops/linki";
const listen = server => new Promise(done => server.listen(0, "127.0.0.1", () => done(server.address().port)));

test("a page waits, a read may be repeated, and a change is never repeated by itself", async () => {
  let writes = 0;
  // Linki that stores the change and then goes away before it answers.
  const app = http.createServer((req, res) => { if (req.method === "POST") writes++; if (req.url.endsWith("/fine")) return res.end("ok"); req.socket.destroy(); });
  const proxy = createProxy({ hostname: "127.0.0.1", port: await listen(app) }), port = await listen(proxy);
  const ask = (path, { method = "GET", accept = "application/json", origin = method === "GET" ? undefined : `https://${HOST}` } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: PATH + path, method, headers: { host: HOST, accept, ...(origin && { origin }) } }, res => { let body = ""; res.on("data", d => { body += d; }); res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], retry: res.headers["retry-after"], body })); });
    req.on("error", reject); req.end();
  });
  try {
    const page = await ask("/lists", { accept: "text/html" });
    assert.deepEqual([page.status, page.retry], [503, "5"]); assert.match(page.body, /http-equiv="refresh"/);
    const read = await ask("/api/lists");
    assert.deepEqual([read.status, read.type, read.retry], [503, "application/json; charset=utf-8", "5"]);
    assert.deepEqual([JSON.parse(read.body).retryable, JSON.parse(read.body).outcome], [true, "not_read"]);
    const change = await ask("/api/lists/a/enrichment", { method: "POST" });
    assert.equal(change.status, 503); assert.deepEqual([JSON.parse(change.body).retryable, JSON.parse(change.body).outcome], [false, "unknown"]);
    assert.equal(writes, 1, "one request, one attempt");
    assert.equal((await ask("/api/lists", { method: "POST", origin: "https://other.example" })).status, 404); assert.equal(writes, 1);
    assert.equal((await ask("/fine")).body, "ok");
    // An empty query is the same address. Everything else that is not written plainly stays refused.
    assert.notEqual((await ask("/fine?")).status, 404);
    for (const path of ["/../x", "/%2fx", "/a\\b", "/a#b"]) assert.equal((await ask(path)).status, 404, path);
  } finally { for (const server of [app, proxy]) { server.closeAllConnections(); server.close(); } }
});
