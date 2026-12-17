import assert from "node:assert/strict";
import { launchLinkedinBrowser } from "../lib/linkedin/browser-launch.ts";

assert.equal(process.getuid(), 1000, "Browser must run as the unprivileged application user");
assert.ok(!process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "Use the locked browser in release QA");
const browser = await launchLinkedinBrowser(true);
try {
  assert.equal(browser.version(), "160.0.8195.19");
  const cdp = await browser.newBrowserCDPSession();
  const { arguments: args } = await cdp.send("Browser.getBrowserCommandLine");
  assert.ok(!args.includes("--no-sandbox"), "Chromium namespace sandbox must not be disabled");
  assert.ok(!args.includes("--disable-setuid-sandbox"), "No explicit sandbox bypass");
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>Linki sandbox QA</title><main>ready</main>');
  assert.equal(await page.title(), "Linki sandbox QA");
  assert.equal(await page.locator("main").textContent(), "ready");
  assert.equal(await page.evaluate(() => 6 * 7), 42);
  console.log("PASS: application launcher, sandboxed Chromium, local HTML rendering");
} finally {
  await browser.close();
}
