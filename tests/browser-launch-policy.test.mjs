import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const session = readFileSync(new URL("../lib/linkedin/session.ts", import.meta.url), "utf8");

test("production browser launches use one shared, sandboxed launcher", () => {
  assert.doesNotMatch(session, /chromium\.launch\s*\(/);
  assert.doesNotMatch(session, /--(?:no-sandbox|disable-setuid-sandbox)/);
  assert.doesNotMatch(session, /playwright-extra|StealthPlugin|puppeteer-extra-plugin-stealth/);
  assert.match(session, /launchLinkedinBrowser\(headless\)/);
  assert.doesNotMatch(session, /launchLinkedinBrowser\(false\)/); // legacy manual launcher retired
  const launcher = readFileSync(new URL("../lib/linkedin/browser-launch.ts", import.meta.url), "utf8");
  assert.match(launcher, /chromiumSandbox:\s*true/);
  assert.doesNotMatch(launcher, /--(?:no-sandbox|disable-setuid-sandbox)|ignoreDefaultArgs/);
});

test("browser contexts do not request unnecessary clipboard access or impersonate a different browser", () => {
  assert.doesNotMatch(session, /userAgent:\s*|timezoneId:\s*|clipboard-read|clipboard-write/);
});

test("security challenges remain user-controlled", () => {
  assert.ok(!session.includes("Use cookie paste instead"));
  assert.ok(!session.includes("button:has-text('Yes')"));
  assert.doesNotMatch(session, /\/sales\/home/);
});

