// The proxy in front of Linki on the staging host, from the file that is deployed. What it says while Linki is away, and that it never repeats a change.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("through both layers: a page, a script's request and a write each get an answer they can use", async () => {
  // Layer one is the gateway with its TLS end, layer two the private proxy on a socket, and behind it Linki, which keeps changes by request key.
  const { dispatch } = createRequire(import.meta.url)("../integrations/staging-ingress/ne010-linki-bridge.cjs"), folder = mkdtempSync(join(tmpdir(), "linki-bridge-")), socketPath = join(folder, "s.sock");
  const kept = new Map(); let mode = "up", writes = 0;
  const app = http.createServer(async (req, res) => {
    let body = ""; for await (const part of req) body += part;
    if (mode === "down") return req.socket.destroy();
    if (req.method === "POST") { writes++; const { key } = JSON.parse(body); if (!kept.has(key)) kept.set(key, `job-${kept.size + 1}`); if (mode === "stores and dies") return req.socket.destroy(); return res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ job: kept.get(key) })); }
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ url: req.url }));
  });
  const inner = createProxy({ hostname: "127.0.0.1", port: await listen(app) }); await new Promise(done => inner.listen(socketPath, done));
  const outer = http.createServer((req, res) => { req.socket.encrypted = true; dispatch(req, res, (_q, r) => r.writeHead(404).end(), { socketPath }); }), port = await listen(outer);
  const ask = (path, { method = "GET", accept, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: PATH + path, method, headers: { host: HOST, ...(accept && { accept }), ...(method !== "GET" && { origin: `https://${HOST}`, "content-type": "application/json" }) } }, res => { let text = ""; res.on("data", d => { text += d; }); res.on("end", () => resolve({ status: res.statusCode, type: (res.headers["content-type"] ?? "").split(";")[0], retry: res.headers["retry-after"], text })); });
    req.on("error", reject); req.end(body && JSON.stringify(body));
  });
  const both = async check => { mode = "down"; await check("Linki away"); await new Promise(done => { inner.closeAllConnections(); inner.close(done); }); await check("private proxy away"); await new Promise(done => inner.listen(socketPath, done)); mode = "up"; };
  try {
    // The inbox: no filter, the empty query an older page still sends, and real filters.
    for (const path of ["/api/inbox", "/api/inbox?", "/api/inbox?channel=email", "/api/inbox?channel=linkedin"]) { const answer = await ask(path, { accept: "*/*" }); assert.equal(answer.status, 200, path); assert.equal(JSON.parse(answer.text).url.replace(/\?$/, ""), (PATH + path).replace(/\?$/, "")); }
    await both(async where => {
      const page = await ask("/lists", { accept: "text/html,application/xhtml+xml,*/*;q=0.8" }); assert.deepEqual([page.status, page.type, page.retry], [503, "text/html", "5"], where);
      for (const accept of ["*/*", "application/json", undefined]) { const read = await ask("/api/lists", { accept }); assert.deepEqual([read.status, read.type, read.retry, JSON.parse(read.text).outcome], [503, "application/json", "5", "not_read"], `${where}, ${accept}`); }
      for (const accept of ["*/*", "text/html"]) { const change = await ask("/api/lists/a/enrichment", { method: "POST", accept, body: { key: "never" } }); assert.deepEqual([change.type, JSON.parse(change.text).retryable, JSON.parse(change.text).outcome], ["application/json", false, "unknown"], `${where}, a change never gets a page`); }
    });
    assert.equal(kept.size, 0);
    // Linki stored the change and was gone before it could say so. Neither layer repeats it, and the same key finds the same job.
    mode = "stores and dies"; const lost = await ask("/api/lists/a/enrichment", { method: "POST", accept: "*/*", body: { key: "one" } }); assert.equal(JSON.parse(lost.text).outcome, "unknown"); assert.equal(writes, 1);
    mode = "up"; const again = await ask("/api/lists/a/enrichment", { method: "POST", accept: "*/*", body: { key: "one" } }); assert.deepEqual([again.status, JSON.parse(again.text).job, kept.size, writes], [202, "job-1", 1, 2]);
  } finally { for (const server of [app, inner, outer]) { server.closeAllConnections(); server.close(); } rmSync(folder, { recursive: true, force: true }); }
});
