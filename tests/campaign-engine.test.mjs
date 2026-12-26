// The campaign engine with stand-ins for LinkedIn and a private mail server on this machine. It covers drafting, scheduling,
// stopping, retrying and never sending twice, and proves that nothing connects anywhere else. Every person is invented.
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";

const root = new URL("../", import.meta.url), tmp = mkdtempSync(join(tmpdir(), "linki-campaign-"));
Object.assign(process.env, { LINKI_DB_PATH: join(tmp, "app.db"), NEXTAUTH_SECRET: "campaign-engine-test-secret-0123456789", LINKI_LINKEDIN_AUTOMATION: "enabled", LINKI_LINKEDIN_SERVER: "enabled", LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_SENDING: "enabled", LINKI_PROVIDERS: "enabled" });
delete process.env.LINKI_PILOT;

// Everything that would open LinkedIn or a real inbox is replaced and only records what it was asked to do.
const world = globalThis.campaignWorld = { linkedin: [], onLinkedin: null, outside: [], provider: [] };
const act = kind => `async (...a) => { globalThis.campaignWorld.linkedin.push(["${kind}", ...a.slice(1)]); await globalThis.campaignWorld.onLinkedin?.(); return { messagingUrn: null, isFirstDegree: false }; }`;
const STAND_INS = {
  "@/lib/linkedin/session": "const page = { close: async () => {} }; export const getSessionPage = async () => page, saveSessionState = async () => {}, getSessionContext = async () => ({}), markNeedsReauth = () => {};",
  "@/lib/linkedin/visit": `export const visitProfile = ${act("visit")};`,
  "@/lib/linkedin/connect": `export class WeeklyLimitError extends Error {} export class AlreadyConnectedError extends Error {} export class PendingInviteError extends Error {} export const sendConnectionRequest = ${act("connect")};`,
  "@/lib/linkedin/message": `export class NotConnectedError extends Error {} export const sendMessage = ${act("message")};`,
  "@/lib/linkedin/sync-accepted": "export const shouldSyncAccepted = () => false, syncAcceptedConnections = async () => 0;",
  "@/lib/linkedin/enrich": "export const enrichProfile = async () => {};",
  "@/lib/apollo": "export class ApolloError extends Error {} export const applyApolloMatchResult = () => {}; export const matchPerson = async url => { globalThis.campaignWorld.provider.push(url); return null; };",
  "@/lib/update-check": "export const scheduleUpdateCheck = () => {};",
  "@/lib/premium": "export const premium = null;",
};
registerHooks({
  resolve(name, context, next) {
    if (STAND_INS[name]) return { url: "data:text/javascript," + encodeURIComponent(STAND_INS[name]), shortCircuit: true };
    if (name.startsWith("@/")) return next(new URL(name.slice(2) + (name.endsWith(".ts") ? "" : ".ts"), root).href, context);
    return next(name, context);
  },
});
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0], host = typeof target === "object" ? target.host ?? "localhost" : "localhost";
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) { world.outside.push(host); throw new Error("outside connection refused: " + host); }
  return connect.apply(this, args);
};
// The engine waits 8 to 20 seconds between people, always a fraction. Only those waits are skipped here.
const later = globalThis.setTimeout;
globalThis.setTimeout = (work, ms, ...rest) => later(work, Number.isInteger(ms) || ms === undefined ? ms : 0, ...rest);

/** A mail server that keeps what it receives. `refuse` answers the next recipient with a permanent error. */
const sink = { mail: [], refuse: false, onMail: null };
const smtp = socket => {
  let buffer = "", data = null, to = "";
  const say = line => socket.write(line + "\r\n");
  socket.on("error", () => {}); say("220 sink"); socket.setEncoding("utf8");
  socket.on("data", chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\r\n")) >= 0;) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
      if (data !== null) { if (line !== ".") { data += line + "\n"; continue; } sink.mail.push({ to, text: data }); data = null; sink.onMail?.(); say("250 kept"); continue; }
      const word = line.slice(0, 4).toUpperCase();
      if (word === "EHLO") { say("250-sink"); say("250 AUTH PLAIN"); }
      else if (word === "AUTH") say("235 ok");
      else if (word === "RCPT") { if (sink.refuse) { sink.refuse = false; say("550 no such mailbox"); } else { to = line.match(/<(.+)>/)[1]; say("250 ok"); } }
      else if (word === "DATA") { data = ""; say("354 go"); }
      else if (word === "QUIT") { say("221 bye"); socket.end(); }
      else say("250 ok");
    }
  });
};
/** An inbox that holds the given letters. It understands only what Linki asks: sign in, open, search, and read by number. */
const inbox = { letters: [], asked: [], arrived: null };
/** When a letter came in, as the server says it. Without a date in the test that is now, after everything Linki sent. */
const internalDate = () => { const at = inbox.arrived ?? new Date(); return `${String(at.getUTCDate()).padStart(2, "0")}-${at.toLocaleString("en-US", { month: "short", timeZone: "UTC" })}-${at.getUTCFullYear()} ${at.toISOString().slice(11, 19)} +0000`; };
const imap = socket => {
  let buffer = "";
  const say = line => socket.write(line + "\r\n");
  socket.on("error", () => {}); socket.setEncoding("utf8"); say("* OK ready");
  socket.on("data", chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\r\n")) >= 0;) {
      const [tag, ...rest] = buffer.slice(0, end).split(" "), line = rest.join(" "); buffer = buffer.slice(end + 2); inbox.asked.push(line.split(" ")[0] === "LOGIN" ? "LOGIN" : line);
      if (line === "CAPABILITY") say("* CAPABILITY IMAP4rev1");
      else if (line.startsWith("LIST")) say('* LIST (\\Noselect) "/" ""');
      else if (/^(EXAMINE|SELECT)/.test(line)) { say(`* ${inbox.letters.length} EXISTS`); say("* 0 RECENT"); say("* OK [UIDVALIDITY 1] ok"); }
      else if (line.startsWith("UID SEARCH")) say("* SEARCH " + inbox.letters.map((_, i) => i + 1).join(" "));
      else if (line.startsWith("UID FETCH")) inbox.letters.forEach((letter, i) => {
        const wanted = line.split(" ")[2]; if (/^\d+$/.test(wanted) && Number(wanted) !== i + 1) return;
        const header = line.includes("HEADER.FIELDS (FROM)"), text = header ? letter.split("\r\n").find(l => l.startsWith("From:")) + "\r\n\r\n" : letter;
        socket.write(`* ${i + 1} FETCH (UID ${i + 1} FLAGS () INTERNALDATE "${internalDate()}" BODY[${header ? "HEADER.FIELDS (FROM)" : ""}] {${Buffer.byteLength(text)}}\r\n${text})\r\n`);
      });
      say(`${tag} OK done`); if (line === "LOGOUT") socket.end();
    }
  });
};
let db, tick, runner, server, imapServer, routes;
before(async () => {
  const certificate = name => { const file = part => join(tmp, `${name}.${part}`); execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${name}`, "-addext", `subjectAltName=DNS:${name}`, "-keyout", file("key"), "-out", file("crt")], { stdio: "ignore" }); return { key: readFileSync(file("key")), cert: readFileSync(file("crt"), "utf8") }; };
  // As shared hosting does it: who does not say which server they want gets the certificate of the machine. Both are trusted here, so only the name decides.
  const machine = certificate("machine.example.invalid"), mine = certificate("localhost");
  tls.setDefaultCACertificates([machine.cert, mine.cert]);
  const hosted = async talk => { const made = tls.createServer(machine, talk); made.addContext("localhost", mine); await new Promise(resolve => made.listen(0, "127.0.0.1", resolve)); return made; };
  server = await hosted(smtp); imapServer = await hosted(imap);
  const load = async path => { const m = await import(new URL(path, root)); return m.default?.default ?? m.default ?? m; };
  db = (await import(new URL("lib/db.ts", root))).getDb();
  runner = await import(new URL("lib/linkedin/runner.ts", root)); tick = () => runner.tick(db);
  routes = { create: await load("pages/api/runs/index.ts"), account: await load("pages/api/email-accounts/[id]/index.ts"), run: await load("pages/api/runs/[id]/index.ts"), start: await load("pages/api/runs/[id]/start.ts"), retry: await load("pages/api/runs/[id]/retry.ts"), unenroll: await load("pages/api/runs/[id]/unenroll.ts"), workflow: await load("pages/api/workflows/[id]/index.ts"), check: await load("pages/api/inbox/check.ts"), thread: await load("pages/api/inbox/thread.ts"), contact: await load("pages/api/targets/[id]/emails.ts"), reply: await load("pages/api/inbox/reply.ts"), mailbox: await load("pages/api/email-accounts/[id]/test.ts"), person: await load("pages/api/targets/[id]/emails.ts") };
});
after(() => { server?.close(); imapServer?.close(); db?.close(); rmSync(tmp, { recursive: true, force: true }); assert.deepEqual(world.outside, [], "nothing connected outside this machine"); });

const call = (route, method, id, body) => { let status = 200, sent; const res = { status(s) { status = s; return res; }, json(b) { sent = b; return res; }, end() { return res; }, setHeader() {} }; routes[route]({ method, query: { id }, body }, res); return { status, body: sent }; };
const people = ["ada", "ben", "cleo"];
const steps = (workflow, list) => {
  db.prepare("DELETE FROM workflow_steps WHERE workflow_id = ?").run(workflow);
  list.forEach((s, i) => db.prepare("INSERT INTO workflow_steps (id, workflow_id, step_order, track, step_type, delay_seconds, email_subject, email_body, message_body) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)")
    .run(`${workflow}-${s}-${i}`, workflow, i + 1, s === "email" ? "email" : "linkedin", s, "Hello {{first_name}}", "Body " + (i + 1), "Hi {{first_name}}"));
};
beforeEach(() => {
  // The database is this test's own, in a temporary folder.
  for (const table of ["logs", "run_profile_tracks", "run_profiles", "runs", "workflow_steps", "workflows", "list_targets", "lists", "targets", "email_accounts", "accounts", "email_replies", "sent_emails", "integrations"]) db.prepare(`DELETE FROM ${table}`).run();
  Object.assign(sink, { mail: [], refuse: false, onMail: null }); world.linkedin = []; world.provider = []; world.onLinkedin = null; Object.assign(inbox, { letters: [], asked: [], arrived: null });
  for (const [id, signedIn] of [["li", 1], ["li-out", 0]]) db.prepare("INSERT INTO accounts (id, name, email, is_authenticated, active_hours_start, active_hours_end, working_days, timezone) VALUES (?, ?, ?, ?, 0, 24, '1,2,3,4,5,6,7', 'UTC')").run(id, id, id + "@example.invalid", signedIn);
  db.prepare("INSERT INTO email_accounts (id, name, from_email, smtp_host, smtp_port, smtp_secure, imap_host, imap_port, username, password, daily_email_limit, active_hours_start, active_hours_end, working_days, timezone) VALUES ('mail', 'mail', 'demo@example.invalid', 'localhost', ?, 1, 'localhost', 1, 'demo', 'fixture', 50, 0, 24, '1,2,3,4,5,6,7', 'UTC')").run(server.address().port);
  db.prepare("UPDATE email_accounts SET inbox_synced_at = ?").run(new Date().toISOString()); // the inbox is read only where a test asks for it
  db.prepare("INSERT INTO lists (id, name) VALUES ('list', 'Demo')").run();
  for (const name of people) {
    db.prepare("INSERT INTO targets (id, linkedin_url, full_name, first_name, email, degree) VALUES (?, ?, ?, ?, ?, 1)").run(name, `https://www.linkedin.com/in/demo-${name}`, name + " Demo", name, `${name}@example.invalid`);
    db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES ('list', ?)").run(name);
  }
  for (const id of ["wf", "wf2"]) { db.prepare("INSERT INTO workflows (id, name) VALUES (?, ?)").run(id, id); steps(id, ["email"]); }
});
const create = (extra = {}) => call("create", "POST", undefined, { workflow_id: "wf", list_id: "list", account_id: "li", email_account_id: "mail", ...extra });
const launch = extra => { const made = create(extra); assert.ok(made.status < 300, JSON.stringify(made.body)); db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(made.body.id); return made.body.id; };
const due = () => db.prepare("UPDATE run_profile_tracks SET state = 'in_progress', next_step_at = NULL WHERE state IN ('pending', 'in_progress')").run();
const tracks = () => db.prepare("SELECT rp.target_id who, rt.state, rt.error_message error, rt.next_step_at next FROM run_profile_tracks rt JOIN run_profiles rp ON rp.id = rt.run_profile_id ORDER BY who").all();
const received = () => sink.mail.map(m => m.to.split("@")[0]).sort();
const status = id => db.prepare("SELECT status FROM runs WHERE id = ?").get(id).status;

test("a draft and a campaign that was not started send nothing", async () => {
  await tick(); create(); due(); await tick();
  assert.deepEqual([sink.mail, world.linkedin], [[], []]);
});
test("starting schedules everyone first, and then each person gets one message", async () => {
  launch(); await tick();
  assert.deepEqual(tracks().map(t => [t.state, !!t.next]), people.map(() => ["in_progress", true])); assert.equal(sink.mail.length, 0, "the first round only plans");
  due(); await tick(); assert.deepEqual(received(), people); assert.match(sink.mail[0].text, /Subject: Hello (ada|ben|cleo)/);
  await tick(); await tick(); assert.equal(sink.mail.length, 3, "later rounds repeat nothing"); assert.ok(tracks().every(t => t.state === "completed"));
});
test("a finished campaign closes itself", async () => { const id = launch(); due(); await tick(); await tick(); assert.equal(status(id), "completed"); });
test("people over the daily limit wait until tomorrow", async () => {
  db.prepare("UPDATE email_accounts SET daily_email_limit = 2").run(); launch(); due(); await tick();
  assert.equal(sink.mail.length, 2); const waiting = tracks().filter(t => t.state === "in_progress"); assert.equal(waiting.length, 1); assert.ok(new Date(waiting[0].next) > new Date());
});
const dayFromNow = n => new Date(Date.now() + n * 86_400_000).getUTCDay() || 7, planned = t => new Date(t.next).getUTCDay() || 7;
test("a campaign started on a day off is planned for the next working day", async () => {
  db.prepare("UPDATE email_accounts SET working_days = ?").run(String(dayFromNow(3))); launch(); await tick();
  assert.deepEqual(tracks().map(planned), people.map(() => dayFromNow(3))); assert.equal(sink.mail.length, 0);
});
test("people over the daily limit wait until the next working day, not simply until tomorrow", async () => {
  db.prepare("UPDATE email_accounts SET daily_email_limit = 1, working_days = ?").run([dayFromNow(0), dayFromNow(3)].join()); launch(); due(); await tick();
  assert.equal(sink.mail.length, 1); assert.deepEqual(tracks().filter(t => t.state === "in_progress").map(planned), [dayFromNow(3), dayFromNow(3)]);
});
test("people without an address take no place in the day's limit", async () => {
  delete process.env.LINKI_PROVIDERS;
  try {
    db.prepare("UPDATE email_accounts SET daily_email_limit = 1").run(); db.prepare("UPDATE targets SET email = NULL WHERE id IN ('ada', 'ben')").run(); launch(); await tick();
    assert.equal(tracks().find(t => t.who === "cleo").state, "in_progress", "the one who can be reached is planned first");
    due(); await tick(); assert.deepEqual(received(), ["cleo"]); assert.deepEqual(tracks().map(t => [t.who, t.state]), [["ada", "skipped"], ["ben", "skipped"], ["cleo", "completed"]]);
  } finally { process.env.LINKI_PROVIDERS = "enabled"; }
});
for (const wanted of ["paused", "completed"]) test(`setting a campaign to ${wanted} during a round keeps the rest from being sent`, async () => {
  const id = launch(); due();
  sink.onMail = () => { sink.onMail = null; assert.equal(call("run", "PATCH", id, { status: wanted }).status, 200); };
  await tick(); await tick(); assert.equal(sink.mail.length, 1); assert.equal(status(id), wanted);
});
test("someone unenrolled during a round is not contacted", async () => {
  const id = launch(); due();
  sink.onMail = () => { sink.onMail = null; for (const name of people) if (!received().includes(name)) call("unenroll", "POST", id, { target_id: name }); };
  await tick(); assert.equal(sink.mail.length, 1);
});
test("a refused message is not repeated until the operator retries it", async () => {
  const id = launch({ target_ids: ["ada"] }); due(); sink.refuse = true; await tick();
  assert.equal(tracks()[0].state, "failed"); assert.match(tracks()[0].error, /550/); await tick(); assert.equal(sink.mail.length, 0);
  db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(id);
  assert.deepEqual(call("retry", "POST", id, { target_ids: ["ada"] }).body, { ok: true, retried: 1 }); await tick(); await tick(); assert.deepEqual(received(), ["ada"]);
});
for (const [kind, name] of [["email", "an email"], ["message", "a LinkedIn message"]]) test(`a restart while ${name} is being sent never sends it twice`, async () => {
  steps("wf", [kind]); const id = launch({ target_ids: ["ada"] }); due();
  const sent = () => kind === "email" ? sink.mail.length : world.linkedin.filter(a => a[0] === "message").length;
  // What the database holds at the moment the message leaves is what a restart would find.
  let held; const look = () => { held = db.prepare("SELECT * FROM run_profile_tracks").get(); }; sink.onMail = look; world.onLinkedin = look;
  await tick(); assert.equal(sent(), 1); assert.equal(held.state, "in_progress");
  db.prepare("UPDATE run_profile_tracks SET state = ?, current_step = ?, next_step_at = NULL, sending_step = ? WHERE id = ?").run(held.state, held.current_step, held.sending_step, held.id); db.prepare("UPDATE runs SET status = 'running'").run();
  await tick(); assert.equal(sent(), 1, "not sent again"); assert.equal(tracks()[0].state, "failed"); assert.match(tracks()[0].error, /Check whether it arrived/);
  db.prepare("UPDATE runs SET status = 'running'").run(); call("retry", "POST", id, { target_ids: ["ada"] }); await tick(); assert.equal(sent(), 2, "the operator decided to send it again");
});
test("one person is never in two campaigns at once, or twice in the same one", async () => {
  const id = launch({ target_ids: ["ada"] });
  assert.equal(create().body.error, "workflow_already_active");
  assert.equal(create({ workflow_id: "wf2", target_ids: ["ada"] }).body.error, "all_already_enrolled");
  const other = launch({ workflow_id: "wf2" }); assert.deepEqual(db.prepare("SELECT target_id FROM run_profiles WHERE run_id = ? ORDER BY target_id").all(other).map(r => r.target_id), ["ben", "cleo"]);
  due(); await tick(); assert.deepEqual(received(), people); call("run", "PATCH", id, { status: "completed" });
  assert.equal(create({ target_ids: ["ada"] }).body.error, "all_already_enrolled");
});
test("an invitation is sent once and then only checked", async () => {
  db.prepare("UPDATE targets SET degree = NULL").run(); steps("wf", ["connect", "message"]); launch({ target_ids: ["ada"] });
  for (let i = 0; i < 3; i++) { due(); await tick(); }
  assert.deepEqual(world.linkedin.map(a => a[0]), ["connect"]);
});
test("an email campaign needs a mailbox and no LinkedIn session, also when LinkedIn is off on this server", async () => {
  delete process.env.LINKI_LINKEDIN_SERVER;
  try {
    const without = create({ account_id: "li-out", email_account_id: undefined }); assert.equal(without.status, 409); assert.match(without.body.message, /Choose a mailbox/);
    const made = create({ account_id: undefined }); assert.equal(made.status, 201, JSON.stringify(made.body)); const id = made.body.id;
    db.prepare("UPDATE accounts SET is_authenticated = 0").run(); db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(id); due(); await tick();
    assert.deepEqual(received(), people); assert.equal(status(id), "running"); await tick(); assert.equal(status(id), "completed"); assert.deepEqual(world.linkedin, []);
    steps("wf2", []); assert.match(create({ workflow_id: "wf2" }).body.message, /Add at least one step/);
    steps("wf2", ["email"]); db.prepare("UPDATE workflow_steps SET email_subject = ' ' WHERE workflow_id = 'wf2'").run(); assert.match(create({ workflow_id: "wf2" }).body.message, /no subject or no text/);
  } finally { process.env.LINKI_LINKEDIN_SERVER = "enabled"; }
});
test("a campaign with LinkedIn steps does not run while LinkedIn is off on this server", async () => {
  steps("wf", ["message", "email"]); const id = launch(); due(); delete process.env.LINKI_LINKEDIN_SERVER;
  try {
    steps("wf2", ["visit"]); const refused = create({ workflow_id: "wf2" }); assert.equal(refused.status, 409); assert.match(refused.body.message, /turned off on this server/);
    await tick(); assert.equal(status(id), "paused"); assert.deepEqual([sink.mail, world.linkedin], [[], []]);
    assert.match(db.prepare("SELECT message FROM logs WHERE run_id = ?").get(id).message, /Remove the LinkedIn steps/); assert.equal(call("start", "POST", id).status, 409);
  } finally { process.env.LINKI_LINKEDIN_SERVER = "enabled"; }
});
test("a campaign without a signed-in account is never shown as running", async () => {
  for (const id of ["wf", "wf2"]) steps(id, ["message"]);
  const refused = create({ account_id: "li-out" }); assert.equal(refused.status, 409); assert.match(refused.body.message, /not signed in/);
  assert.equal(db.prepare("SELECT count(*) n FROM run_profiles").get().n, 0, "nobody was enrolled, so everyone can still be enrolled later");
  const stays = launch({ target_ids: ["ada"] }), loses = launch({ workflow_id: "wf2", target_ids: ["ben"] }); db.prepare("UPDATE runs SET account_id = 'li-out' WHERE id = ?").run(loses);
  due(); await tick(); assert.deepEqual(world.linkedin.map(a => a[0]), ["message"], "only the signed-in account works"); assert.equal(status(loses), "paused"); assert.equal(status(stays), "running");
  assert.match(db.prepare("SELECT message FROM logs WHERE run_id = ?").get(loses).message, /no longer signed in/);
  assert.equal(call("start", "POST", loses).status, 409); assert.equal(status(loses), "paused");
});
test("a campaign can be paused or stopped but not started through its status", () => {
  const id = launch(); for (const wanted of ["running", "canceled", "", undefined]) assert.equal(call("run", "PATCH", id, { status: wanted }).status, 400);
  assert.equal(call("run", "PATCH", "missing", { status: "paused" }).status, 404); call("run", "PATCH", id, { status: "completed" }); call("run", "PATCH", id, { status: "paused" }); assert.equal(status(id), "completed");
});
test("in the pilot no campaign runs or looks as if it did", async () => {
  const id = launch(); due(); process.env.LINKI_PILOT = "enabled";
  try { runner.ensureGlobalRunnerStarted(); } finally { delete process.env.LINKI_PILOT; }
  assert.equal(status(id), "paused"); await tick(); assert.deepEqual([sink.mail, world.linkedin], [[], []]);
});
test("while sending is off nothing leaves, whatever was started before, and a saved provider key is not used", async () => {
  const id = launch(); due(); db.prepare("INSERT INTO integrations (key, api_key) VALUES ('apollo', 'saved-by-the-owner')").run(); db.prepare("UPDATE targets SET email = NULL WHERE id = 'ada'").run();
  delete process.env.LINKI_SENDING; delete process.env.LINKI_PROVIDERS;
  try {
    await tick(); assert.equal(status(id), "paused"); assert.match(db.prepare("SELECT message FROM logs WHERE run_id = ?").get(id).message, /sending is turned off/);
    db.prepare("UPDATE runs SET status = 'running'").run(); await tick(); assert.equal(status(id), "paused"); assert.deepEqual([sink.mail, world.linkedin, world.provider], [[], [], []]);
    const { sendEmail } = await import(new URL("lib/email/sender.ts", root)); await assert.rejects(sendEmail({}, "ada@example.invalid", "x", "y"), /Sending is turned off/);
    // Sending alone does not bring the provider back: the person without an address is skipped and nobody is asked.
    process.env.LINKI_SENDING = "enabled"; db.prepare("UPDATE runs SET status = 'running'").run(); due(); await tick();
    assert.deepEqual(received(), ["ben", "cleo"]); assert.deepEqual(world.provider, [], "the saved key was not used"); assert.equal(db.prepare("SELECT api_key FROM integrations").get().api_key, "saved-by-the-owner");
  } finally { process.env.LINKI_SENDING = "enabled"; process.env.LINKI_PROVIDERS = "enabled"; }
});
test("a reply is kept and stops the rest of the sequence for that person only", async () => {
  steps("wf", ["email", "email"]); const id = launch({ target_ids: ["ada", "ben"] }); due(); await tick(); assert.deepEqual(received(), ["ada", "ben"]);
  inbox.letters = ["Someone <stranger@example.invalid>", "Ada Demo <ada@example.invalid>"].map((from, i) => `From: ${from}\r\nTo: demo@example.invalid\r\nSubject: Re: Hello\r\nDate: Thu, 24 Dec 2026 10:0${i}:00 +0000\r\n\r\nPlease call me.\r\n`);
  db.prepare("UPDATE email_accounts SET inbox_synced_at = NULL, imap_port = ?").run(imapServer.address().port);
  due(); await tick();
  assert.deepEqual(received(), ["ada", "ben", "ben"], "the second letter went to the person who had not answered");
  assert.deepEqual(db.prepare("SELECT target_id, from_email, body_text FROM email_replies").all(), [{ target_id: "ada", from_email: "ada@example.invalid", body_text: "Please call me." }]);
  assert.deepEqual(tracks().filter(t => t.who === "ada").map(t => [t.state, t.error, t.next]), [["skipped", "Lead replied", null]]);
  assert.ok(inbox.asked.some(line => line.startsWith("EXAMINE")) && !inbox.asked.some(line => /STORE|EXPUNGE|APPEND|COPY/.test(line)), "the mailbox is read and never changed"); assert.equal(status(id), "running");
});

// NE-OPS-047: what a customer meets who only sends email.
/** As call, for a handler that answers later, and with the query it is asked with. */
const ask = async (route, method, query, body) => { let status = 200, sent; const res = { status(s) { status = s; return res; }, json(b) { sent = b; return res; }, end() { return res; }, setHeader() {} }; await routes[route]({ method, query, body }, res); return { status, body: sent }; };
const letter = (from, body, at = "10:00", more = "") => `From: ${from}\r\nTo: demo@example.invalid\r\nSubject: Re: Hello\r\nDate: Thu, 24 Dec 2026 ${at}:00 +0000\r\n${more}\r\n${body}\r\n`;
const readFrom = at => db.prepare("UPDATE email_accounts SET inbox_synced_at = ?, imap_port = ?").run(at, imapServer.address().port);
const minutesAgo = n => new Date(Date.now() - n * 60_000).toISOString().slice(0, 19).replace("T", " ");

test("an email campaign runs where no LinkedIn account was ever added", async () => {
  db.prepare("DELETE FROM accounts").run(); const made = create({ account_id: undefined }); assert.equal(made.status, 201, JSON.stringify(made.body)); const id = made.body.id;
  db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(id); due(); await tick(); assert.deepEqual(received(), people); await tick(); assert.equal(status(id), "completed");
  steps("wf2", ["message"]); const refused = create({ workflow_id: "wf2", account_id: undefined }); assert.equal(refused.status, 409); assert.match(refused.body.message, /Choose an account/, "LinkedIn steps still need one");
});
test("the inbox is read again before a follow-up leaves, so nobody who answered gets one", async () => {
  steps("wf", ["email", "email"]); launch({ target_ids: ["ada", "ben"] }); due(); await tick(); assert.deepEqual(received(), ["ada", "ben"]);
  inbox.letters = [letter("Ada Demo <ada@example.invalid>", "Yes please.")]; readFrom(minutesAgo(60)); due(); await tick();
  assert.deepEqual(received(), ["ada", "ben", "ben"]); assert.deepEqual(tracks().filter(t => t.who === "ada").map(t => t.error), ["Lead replied"]);
  assert.equal(inbox.asked.filter(line => line === "LOGIN").length, 1); inbox.asked = []; await tick(); assert.deepEqual(inbox.asked, [], "and it is not read over and over");
});
test("replies are fetched when asked for, also after the campaign has finished", async () => {
  const id = launch({ target_ids: ["ada", "ben"] }); due(); await tick(); await tick(); assert.equal(status(id), "completed");
  inbox.letters = [letter("Ada Demo <ada@example.invalid>", "Call me on Monday.")]; readFrom(minutesAgo(1));
  const first = await ask("check", "POST", {}); assert.deepEqual([first.status, first.body.mailboxes, first.body.replies, first.body.problems], [200, 1, 1, []]);
  assert.deepEqual(db.prepare("SELECT body_text FROM email_replies").all(), [{ body_text: "Call me on Monday." }]);
  assert.equal((await ask("check", "POST", {})).body.replies, 0); assert.equal(db.prepare("SELECT count(*) n FROM email_replies").get().n, 1, "the same reply is kept once");
  db.prepare("UPDATE email_accounts SET imap_port = 1").run(); const failed = await ask("check", "POST", {}); assert.equal(failed.body.problems.length, 1, "a mailbox that cannot be read is named"); assert.equal(failed.body.problems[0].mailbox, "mail");
});
test("a conversation shows what was sent as well as the answer, and a reply stays in the same thread", async () => {
  launch({ target_ids: ["ada"] }); due(); await tick(); const sentAt = db.prepare("SELECT sent_at, message_id FROM sent_emails").get(); assert.match(sentAt.message_id, /^<.+@.+>$/);
  db.prepare("UPDATE sent_emails SET sent_at = '2026-12-24T09:00:00.000Z'").run();
  inbox.letters = [letter("Ada Demo <ada@example.invalid>", "Yes please.", "10:00", "Message-ID: <answer@example.invalid>\r\n")]; readFrom(minutesAgo(1)); await ask("check", "POST", {});
  const read = async () => (await ask("thread", "GET", { targetId: "ada", emailAccountId: "mail" })).body.messages; let thread = await read();
  assert.deepEqual(thread.map(m => [m.text.trim(), m.subject]), [["Body 1", "Hello ada"], ["Yes please.", "Re: Hello"]]);
  const sent = await ask("reply", "POST", {}, { emailAccountId: "mail", targetId: "ada", to: "ada@example.invalid", subject: "Re: Hello", body: "Thank you.", inReplyTo: thread[1].messageId }); assert.equal(sent.status, 200);
  assert.match(sink.mail.at(-1).text, /In-Reply-To: <answer@example\.invalid>/); thread = await read(); assert.equal(thread.length, 3); assert.equal(thread.at(-1).text, "Thank you.");
});
test("a letter from before the campaign is not an answer to it", async () => {
  steps("wf", ["email", "email"]); launch({ target_ids: ["ada", "ben"] }); due(); await tick(); assert.deepEqual(received(), ["ada", "ben"]);
  inbox.letters = [letter("Ada Demo <ada@example.invalid>", "About something else.")]; inbox.arrived = new Date(Date.now() - 6 * 3_600_000); readFrom(minutesAgo(60)); due(); await tick();
  assert.deepEqual(received(), ["ada", "ada", "ben", "ben"], "both get the follow-up"); assert.equal(db.prepare("SELECT count(*) n FROM email_replies").get().n, 0); assert.equal(db.prepare("SELECT count(*) n FROM targets WHERE email_replied_at IS NOT NULL").get().n, 0);
  inbox.arrived = null; readFrom(minutesAgo(60)); assert.equal((await ask("check", "POST", {})).body.replies, 1, "one that comes afterwards is");
  // From before Linki kept a copy of what it sent: only the second letter is known, and the answer came before it.
  inbox.arrived = new Date(Date.now() - 6 * 3_600_000); db.prepare("UPDATE run_profiles SET created_at = datetime('now', '-2 days') WHERE target_id = 'ben'").run(); inbox.letters = [letter("Ben Demo <ben@example.invalid>", "Stop please.")]; readFrom(minutesAgo(60));
  assert.equal((await ask("check", "POST", {})).body.replies, 1, "in doubt it is an answer");
});
test("letters outside the campaign are told apart from its conversation", async () => {
  launch({ target_ids: ["ada"] }); due(); await tick(); const { message_id: mine } = db.prepare("SELECT message_id FROM sent_emails").get();
  db.prepare("UPDATE sent_emails SET sent_at = '2026-12-24T09:30:00.000Z'").run(); const ada = "Ada Demo <ada@example.invalid>", about = (text, subject) => text.replace(/^Subject: .*$/m, "Subject: " + subject);
  inbox.letters = [
    about(letter(ada, "Forwarded, a month before.", "08:00"), "Fwd: A job for you"),
    letter(ada, "Yes please.", "10:00", `Message-ID: <answer@example.invalid>\r\nIn-Reply-To: ${mine}\r\n`),
    about(letter(ada, "And one more thing.", "10:10", "References: <first@example.invalid>\r\n <answer@example.invalid>\r\n"), "Another subject"),
    about(letter(ada, "No header, same subject.", "10:20"), "AW: RE: Hello  ada"),
    about(letter(ada, "Something else entirely.", "10:30"), "Invoice 12"),
  ];
  readFrom(minutesAgo(1)); const { body } = await ask("thread", "GET", { targetId: "ada", emailAccountId: "mail" });
  assert.deepEqual(body.messages.map(m => [m.part, m.text.trim()]), [["history", "Forwarded, a month before."], ["conversation", "Body 1"], ["conversation", "Yes please."], ["conversation", "And one more thing."], ["conversation", "No header, same subject."], ["history", "Something else entirely."]]);
  assert.deepEqual((await ask("contact", "GET", { id: "ada" })).body.messages.map(m => m.part), body.messages.map(m => m.part), "the contact's own page and the MCP server say the same");
  db.prepare("DELETE FROM sent_emails").run(); db.prepare("UPDATE run_profiles SET created_at = '2026-12-24 10:05:00'").run();
  const older = (await ask("thread", "GET", { targetId: "ada", emailAccountId: "mail" })).body.messages; assert.deepEqual(older.map(m => m.part), ["history", "history", "conversation", "conversation", "conversation"], "without a copy of what was sent the date decides");
  db.prepare("DELETE FROM run_profiles").run(); assert.ok((await ask("thread", "GET", { targetId: "ada", emailAccountId: "mail" })).body.messages.every(m => m.part === "history"), "no campaign, no conversation of one");
});
test("a conversation leaves out what somebody else wrote to the contact", async () => {
  launch({ target_ids: ["ada"] }); due(); await tick(); const mine = db.prepare("SELECT from_email FROM email_accounts").get().from_email;
  const to = (text, who) => text.replace(/^To: .*$/m, "To: " + who);
  inbox.letters = [
    to(letter("Notices <notices@other.invalid>", "Your code is 1234.", "09:00"), "ada@example.invalid"),
    to(letter("Nada Demo <nada@example.invalid>", "Another person.", "09:10"), mine),
    to(letter(`Us <${mine}>`, "Written by hand.", "09:20"), "Ada <ada@example.invalid>"),
    letter("Ada Demo <ada@example.invalid>", "Yes please.", "10:00"),
  ];
  readFrom(minutesAgo(1));
  const { body } = await ask("thread", "GET", { targetId: "ada", emailAccountId: "mail" }), texts = body.messages.filter(m => m.uid).map(m => m.text.trim());
  assert.deepEqual(texts, ["Written by hand.", "Yes please."]);
});
test("a draft keeps its list, its people and its mailbox until it starts", () => {
  const kept = { list_id: "list", target_ids: ["ada"], account_id: null, email_account_ids: ["mail"] };
  assert.equal(call("workflow", "PUT", "wf", { draft: { ...kept, anything: "else" } }).status, 200); const read = () => JSON.parse(db.prepare("SELECT draft_json FROM workflows WHERE id = 'wf'").get().draft_json);
  assert.deepEqual(read(), kept, "only what is known is kept"); call("workflow", "PUT", "wf", { name: "Renamed" }); assert.deepEqual(read(), kept, "renaming does not lose it");
  assert.equal(call("workflow", "PUT", "wf", { draft: "x" }).status, 400); call("workflow", "PUT", "wf", { draft: null }); assert.equal(db.prepare("SELECT draft_json FROM workflows WHERE id = 'wf'").get().draft_json, null);
});
test("a mailbox that stops working is no longer shown as tested", async () => {
  readFrom(minutesAgo(1)); const verified = () => db.prepare("SELECT is_verified FROM email_accounts").get().is_verified; db.prepare("UPDATE email_accounts SET is_verified = 0").run();
  const good = await ask("mailbox", "POST", { id: "mail" }); assert.equal(good.status, 200, JSON.stringify(good.body)); assert.equal(verified(), 1);
  db.prepare("UPDATE email_accounts SET imap_port = 1").run(); const bad = await ask("mailbox", "POST", { id: "mail" }); assert.equal(bad.status, 400); assert.match(bad.body.imap.error, /did not accept the connection/, "a refusal without words is still a failure"); assert.equal(verified(), 0);
});
test("both halves of a mailbox test are kept until the mail settings change", async () => {
  readFrom(minutesAgo(1)); const kept = () => { const row = db.prepare("SELECT is_verified, connection_test FROM email_accounts WHERE id = 'mail'").get(); return [row.is_verified, JSON.parse(row.connection_test)]; };
  await ask("mailbox", "POST", { id: "mail" }); let [mark, found] = kept(); assert.equal(mark, 1); assert.deepEqual([found.smtp, found.imap], [{ ok: true }, { ok: true }]); assert.ok(Date.parse(found.at));
  const saved = db.prepare("SELECT name, from_email, smtp_host, smtp_port, smtp_secure, imap_host, imap_port, username, imap_username FROM email_accounts WHERE id = 'mail'").get();
  assert.equal(call("account", "PUT", "mail", { ...saved, signature: "Kind regards" }).status, 200); assert.equal(kept()[0], 1, "other settings leave the result alone");
  assert.equal(call("account", "PUT", "mail", { ...saved, imap_port: 1 }).status, 200); assert.deepEqual(kept(), [0, null], "a new port has not been tested");
  assert.equal((await ask("mailbox", "POST", { id: "mail" })).status, 400); [mark, found] = kept(); assert.equal(mark, 0); assert.deepEqual([found.smtp.ok, found.imap.ok], [true, false], "one side can work without the other");
  assert.equal(call("account", "PUT", "mail", { ...saved, password: "another" }).status, 200); assert.deepEqual(kept(), [0, null], "a new password has not been tested");
  const missing = await ask("mailbox", "POST", { id: "gone" }); assert.deepEqual([missing.status, Boolean(missing.body.error), missing.body.smtp], [404, true, undefined]);
});
test("every planned time lies in the working hours of the mailbox, in its own time zone", async () => {
  steps("wf", ["email"]); for (const zone of ["Asia/Dubai", "Pacific/Auckland", "America/Los_Angeles", "Europe/London"]) {
    db.prepare("DELETE FROM runs").run(); db.prepare("UPDATE email_accounts SET timezone = ?, active_hours_start = 9, active_hours_end = 18").run(zone); launch(); await tick();
    for (const { next } of tracks()) { const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(new Date(next))); assert.ok(hour >= 9 && hour < 18, `${zone}: ${next} is ${hour} o'clock there`); }
  }
});
test("an email step sends one of its templates to each person, and its own text when it has none", async () => {
  const step = db.prepare("SELECT id FROM workflow_steps WHERE workflow_id = 'wf'").get().id;
  for (const [id, body] of [["warm", "Warm {{full_name}}"], ["short", "Short {{ First_Name }}"]]) { db.prepare("INSERT OR REPLACE INTO templates (id, name, body) VALUES (?, ?, ?)").run(id, id, body); db.prepare("INSERT INTO workflow_step_templates (step_id, template_id) VALUES (?, ?)").run(step, id); }
  db.prepare("UPDATE workflow_steps SET email_body = NULL WHERE id = ?").run(step);
  const chance = Math.random; let turn = 0; Math.random = () => (turn++ % 2 ? 0.91234567 : 0.12345678); // a fraction, so the engine's waits stay skipped
  try { launch(); await tick(); due(); await tick(); } finally { Math.random = chance; }
  assert.deepEqual(received(), people, "a step that has only templates is complete");
  const texts = sink.mail.map(m => m.text);
  assert.ok(texts.some(t => /Warm \w+ Demo/.test(t)) && texts.some(t => /Short (ada|ben|cleo)/.test(t)), texts.join("|")); assert.ok(texts.every(t => !t.includes("{{")));
});
test("a campaign with a field Linki does not know does not start", async () => {
  const { campaignStartProblem } = await import(new URL("lib/linkedin/activation.ts", root)), ask = () => campaignStartProblem(db, { workflowId: "wf", accountId: null, hasMailbox: true });
  assert.equal(ask(), null);
  db.prepare("UPDATE workflow_steps SET email_body = 'Hi {{firstname}} and {{first name}}' WHERE workflow_id = 'wf'").run();
  assert.match(ask(), /\{\{firstname\}\}, \{\{first name\}\}/);
  db.prepare("UPDATE workflow_steps SET email_body = '' WHERE workflow_id = 'wf'").run(); assert.match(ask(), /no subject or no text/);
});
test("a campaign never asks Apollo by itself, even with a saved key and providers on", async () => {
  db.prepare("UPDATE targets SET email = NULL WHERE id = 'ada'").run(); db.prepare("INSERT INTO integrations (key, api_key) VALUES ('apollo', 'saved')").run();
  launch(); await tick(); due(); await tick(); assert.deepEqual(world.provider, [], "a paid look-up needs a person who asks for it");
  assert.deepEqual(received(), ["ben", "cleo"]); assert.equal(db.prepare("SELECT apollo_enriched_at at FROM targets WHERE id = 'ada'").get().at, null);
});

// NE-OPS-048: the mailbox of the customer stands on shared hosting.
test("a mail server is asked for by its name, and a wrong certificate is refused before the password is sent", async () => {
  const { testImapConnection, testSmtpConnection } = await import(new URL("lib/email/sender.ts", root)), port = imapServer.address().port;
  const box = host => ({ from_email: "a@example.invalid", from_name: null, smtp_host: host, smtp_port: server.address().port, smtp_secure: 1, imap_host: host, imap_port: port, username: "x", password: "x", imap_username: null, imap_password: null });
  assert.deepEqual([await testSmtpConnection(box("localhost")), await testImapConnection(box("localhost"))], [null, null]); inbox.asked = [];
  // An address has no name to ask for, so the machine shows its own certificate. That one is trusted, but it is not this server.
  const refused = await testImapConnection(box("127.0.0.1")); assert.match(refused, /^127\.0\.0\.1 showed a certificate for machine\.example\.invalid\. Linki does not sign in/);
  assert.match(await testSmtpConnection(box("127.0.0.1")), /^127\.0\.0\.1 showed a certificate for machine\.example\.invalid\. Linki does not sign in/); assert.ok(!inbox.asked.some(line => line !== "LOGOUT"), "nothing was said to it, no password either");
});
test("every page that reads a mailbox reaches it in the same way", async () => {
  launch({ target_ids: ["ada"] }); due(); await tick(); inbox.letters = [letter("Ada Demo <ada@example.invalid>", "Yes please.")]; readFrom(minutesAgo(1));
  assert.equal((await ask("mailbox", "POST", { id: "mail" })).status, 200);
  assert.ok((await ask("person", "GET", { id: "ada" })).body.messages.some(m => m.text.trim() === "Yes please."));
  assert.ok((await ask("thread", "GET", { targetId: "ada", emailAccountId: "mail" })).body.messages.some(m => m.text.trim() === "Yes please."));
  assert.deepEqual((await ask("check", "POST", {})).body, { mailboxes: 1, replies: 1, bounces: 0, problems: [] });
});
test("no follow-up leaves while the inbox cannot be read, and it goes on by itself afterwards", async () => {
  steps("wf", ["email", "email"]); const id = launch({ target_ids: ["ada", "ben"] }); due(); await tick(); assert.deepEqual(received(), ["ada", "ben"]);
  inbox.letters = [letter("Ada Demo <ada@example.invalid>", "Yes please.")]; const at = () => db.prepare("SELECT inbox_error, inbox_synced_at FROM email_accounts").get();
  db.prepare("UPDATE email_accounts SET inbox_synced_at = ?, imap_host = '127.0.0.1', imap_port = ?").run(minutesAgo(60), imapServer.address().port); due(); await tick();
  assert.deepEqual(received(), ["ada", "ben"], "who has answered is not known, so nobody is written to again"); assert.match(at().inbox_error, /certificate for machine/); assert.equal(status(id), "running");
  assert.match(db.prepare("SELECT message FROM logs WHERE run_id = ? AND level = 'warn'").get(id).message, /could not be read for replies, so follow-ups wait/);
  for (const t of tracks()) assert.ok(Date.parse(t.next) > Date.now() + 9 * 60_000, "it is tried again later, not all the time");
  // The first email to somebody new does not depend on the inbox.
  launch({ workflow_id: "wf2", target_ids: ["cleo"] }); db.prepare("UPDATE run_profile_tracks SET state = 'in_progress', next_step_at = NULL WHERE state = 'pending'").run(); await tick(); assert.deepEqual(received(), ["ada", "ben", "cleo"]);
  // The right name is entered. The inbox is read again at once, before anything leaves.
  const saved = db.prepare("SELECT name, from_email, smtp_host, smtp_port, smtp_secure, imap_port, username, imap_username FROM email_accounts WHERE id = 'mail'").get();
  assert.equal(call("account", "PUT", "mail", { ...saved, imap_host: "localhost", password: "fixture" }).status, 200); assert.equal(at().inbox_synced_at, null);
  due(); await tick(); assert.deepEqual(received(), ["ada", "ben", "ben", "cleo"]); assert.equal(at().inbox_error, null); assert.deepEqual(tracks().filter(t => t.who === "ada").map(t => t.error), ["Lead replied"]);
});
