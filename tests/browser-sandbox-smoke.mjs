import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { launchLinkedinBrowser } from "../lib/linkedin/browser-launch.ts";

assert.equal(process.getuid(), 1000, "Browser must run as the unprivileged application user");
assert.ok(!process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "Use the locked browser in release QA");
const browser = await launchLinkedinBrowser(true);
try {
  assert.equal(browser.version(), "160.0.8195.19");
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>Linki sandbox QA</title><main>ready</main>');
  assert.equal(await page.title(), "Linki sandbox QA");
  assert.equal(await page.locator("main").textContent(), "ready");
  assert.equal(await page.evaluate(() => 6 * 7), 42);
  // Headless Shell can omit --enable-automation, making the CDP command-line
  // API unavailable. Inspect the real process instead, without changing launch flags.
  const main = [];
  for (const pid of readdirSync("/proc").filter(name => /^[0-9]+$/.test(name))) {
    try {
      const args = readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0");
      if (args[0]?.startsWith("/opt/ms-playwright/") &&
          args.includes("--remote-debugging-pipe") &&
          !args.some(arg => arg.startsWith("--type="))) main.push(args);
    } catch (error) {
      if (!["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code)) throw error;
    }
  }
  assert.equal(main.length, 1, "Inspect the actual isolated Chromium main process");
  assert.ok(!main[0].includes("--no-sandbox"), "Chromium namespace sandbox must not be disabled");
  assert.ok(!main[0].includes("--disable-setuid-sandbox"), "No explicit sandbox bypass");
  console.log("PASS: application launcher, verified browser process flags, sandboxed local HTML rendering");
} finally {
  await browser.close();
}
