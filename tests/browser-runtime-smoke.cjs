const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function main() {
  assert.equal(process.getuid(), 1000, 'Run as unprivileged Node user');
  assert.equal(require('playwright/package.json').version, '1.58.2', 'Expected release dependency');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>Linki Browser QA</title><main id="result">ready</main>');
    assert.equal(await page.title(), 'Linki Browser QA');
    assert.equal(await page.locator('#result').textContent(), 'ready');
    assert.equal(await page.evaluate(() => 6 * 7), 42);
    console.log(JSON.stringify({status:'PASS',playwright:require('playwright/package.json').version,chromium:browser.version(),fixture:'offline-local-html'}));
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
