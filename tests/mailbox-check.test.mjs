// A mailbox check tells a silent mail server apart from one that answers and refuses.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { testImapConnection, testSmtpConnection } from "../lib/email/sender.ts";
const listen = async (t, onSocket) => { const open = new Set(), server = net.createServer(s => { open.add(s); s.on("error", () => {}); onSocket(s); }); await new Promise(r => server.listen(0, "127.0.0.1", r)); t.after(() => { for (const s of open) s.destroy(); server.close(); }); return server.address().port; };
const box = port => ({ from_email: "a@example.invalid", from_name: null, smtp_host: "127.0.0.1", smtp_port: port, smtp_secure: 0, imap_host: "127.0.0.1", imap_port: port, username: "x", password: "x", imap_username: null, imap_password: null });
test("a mail server that never answers is named with its port", { timeout: 30_000 }, async t => {
  const port = await listen(t, () => {});
  const [smtp, imap] = await Promise.all([testSmtpConnection(box(port)), testImapConnection(box(port))]);
  for (const message of [smtp, imap]) assert.match(message, new RegExp(`^127\\.0\\.0\\.1 did not answer on port ${port}\\. `));
});
test("a server that answers keeps its own words", async t => {
  const port = await listen(t, s => s.end("554 no service here\r\n"));
  const message = await testSmtpConnection(box(port)); assert.ok(message); assert.doesNotMatch(message, /did not answer/);
});
test("a server that hangs up without a word is a failure, not a wait without end", { timeout: 8_000 }, async t => {
  const port = await listen(t, s => s.end()); const [smtp, imap] = await Promise.all([testSmtpConnection(box(port)), testImapConnection(box(port))]);
  for (const message of [smtp, imap]) assert.ok(message);
});
