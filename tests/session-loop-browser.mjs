// A real local HTTP server plays LinkedIn's cookie behaviour: a rejected session is deleted on
// www.linkedin.com and the page is sent back to itself. No LinkedIn page is ever contacted.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { sessionStateFromInput, scopeSessionCookies } from "../lib/linkedin/session-cookies.ts";

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/list" && /(^|; )li_at=/.test(req.headers.cookie ?? "")) {
    res.writeHead(302, { location: "/list", "set-cookie": "li_at=; Domain=.www.linkedin.com; Path=/; Max-Age=0" });
  } else if (path === "/list") res.writeHead(302, { location: "/login" });
  else res.writeHead(200, { "content-type": "text/html" });
  res.end("page");
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const port = server.address().port;
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: [`--host-resolver-rules=MAP * 127.0.0.1:${port}`] });
try {
  const visit = async state => {
    const page = await (await browser.newContext({ storageState: { ...state, cookies: state.cookies.map(c => ({ ...c, secure: false, sameSite: "Lax" })) } })).newPage();
    const error = await page.goto(`http://www.linkedin.com:${port}/list`).then(() => null, e => e.message);
    return error ?? new URL(page.url()).pathname;
  };
  const saved = sessionStateFromInput({ li_at: "A".repeat(60) });
  const old = { ...saved, cookies: saved.cookies.map(c => ({ ...c, domain: ".linkedin.com" })) };
  assert.match(await visit(old), /ERR_TOO_MANY_REDIRECTS/, "the old scope reproduces the loop");
  assert.equal(await visit(saved), "/login");
  assert.equal(await visit(scopeSessionCookies(old)), "/login");
  console.log("PASS: a rejected session reaches the sign-in page instead of looping");
} finally { await browser.close(); server.close(); }
