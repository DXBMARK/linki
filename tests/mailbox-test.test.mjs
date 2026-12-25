// A connection test counts as passed only when Linki said so for that side. Everything else is told apart from a pass.
import test from "node:test";
import assert from "node:assert/strict";
import { readMailboxTest, storedMailboxTest } from "../lib/mailbox-test.ts";
import { linkiFetch } from "../lib/app-path.ts";
const json = (body, status = 200) => Response.json(body, { status }), good = { ok: true }, bad = { ok: false, error: "535 refused" };
test("only an explicit success is a success", async () => {
  assert.deepEqual(await readMailboxTest(json({ ok: true, smtp: good, imap: good })), { smtp: good, imap: good });
  assert.deepEqual(await readMailboxTest(json({ ok: true, smtp: good, imap: null })), { smtp: good, imap: null }, "receiving is not set up");
  assert.deepEqual(await readMailboxTest(json({ ok: false, smtp: bad, imap: good }, 400)), { smtp: bad, imap: good }, "each side keeps its own result");
  assert.deepEqual(await readMailboxTest(json({ ok: false, smtp: good, imap: bad }, 400)), { smtp: good, imap: bad });
});
test("an answer without a result is never a pass", async () => {
  assert.deepEqual(await readMailboxTest(json({ error: "This mailbox no longer exists." }, 404)), { problem: "This mailbox no longer exists." });
  assert.deepEqual(await readMailboxTest(json({ error: "Sending is off." }, 403)), { problem: "Sending is off." });
  for (const res of [json({}), json(null), json([]), json("ok"), json({ ok: true }), json({ smtp: {} }), json({ smtp: { ok: "true" }, imap: good }), json({ smtp: null, imap: null }), new Response("", { status: 200 }), new Response("<html>", { status: 502 })])
    assert.ok((await readMailboxTest(res)).problem, "no result");
  assert.ok((await readMailboxTest(json({ smtp: good, imap: good }, 500))).problem, "a failed answer that claims success");
  const half = await readMailboxTest(json({ smtp: good })); assert.deepEqual(half.smtp, good); assert.equal(half.imap.ok, false, "a missing side is not a pass");
  assert.match((await readMailboxTest(json({ smtp: { ok: false }, imap: null }, 400))).smtp.error, /refused/, "a failure without words has some");
});
test("a stored result that cannot be read counts as not tested", () => {
  const kept = { at: "2026-12-26T09:00:00.000Z", smtp: good, imap: bad };
  assert.deepEqual(storedMailboxTest(JSON.stringify(kept)), kept);
  for (const value of [null, undefined, "", "{", "[]", "{}", JSON.stringify({ at: kept.at, smtp: good }), JSON.stringify({ smtp: good, imap: null })]) assert.equal(storedMailboxTest(value), null);
});
test("a change that did not reach Linki, or was answered by something else, is a refusal with words", async t => {
  const send = async answer => { t.mock.method(globalThis, "fetch", async () => { if (answer instanceof Error) throw answer; return answer; }); return linkiFetch("/api/anything", { method: "POST" }); };
  const told = async (answer, status, words) => { const res = await send(answer); assert.equal(res.ok, false); assert.equal(res.status, status); assert.match((await res.json()).error, words); };
  await told(new TypeError("fetch failed"), 503, /could not be reached/);
  await told(json({ error: "Not authenticated" }, 401), 401, /session has expired/);
  await told(new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } }), 401, /session has expired/);
  await told(new Response("<h1>Bad gateway</h1>", { status: 502, headers: { "content-type": "text/html" } }), 502, /usable answer \(502\)/);
  await told(json({ error: "Wrong password" }, 401), 401, /Wrong password/);
  const fine = json({ id: 1 }); assert.equal(await send(fine), fine, "a real answer is passed on untouched");
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed"); }); await assert.rejects(linkiFetch("/api/anything"), TypeError, "reading keeps the browser's own error");
  const stop = AbortSignal.abort(); await assert.rejects(linkiFetch("/api/anything", { method: "POST", signal: stop }), "a stopped request is not a refusal");
});
