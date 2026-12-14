async function main() {
  const { default: assert } = await import('node:assert/strict');
  const { chromium } = await import('playwright');
  const { default: metadata } = await import('playwright/package.json', { with: { type: 'json' } });
  assert.equal(process.getuid(), 1000, 'Run as unprivileged Node user');
  assert.equal(metadata.version, '1.66.0', 'Expected release dependency');
  const browser = await chromium.launch({ headless: true });
  try {
    assert.equal(browser.version(), '160.0.8195.19', 'Exact reviewed Playwright browser');
    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>Linki Browser QA</title><main id="result">ready</main>');
    assert.equal(await page.title(), 'Linki Browser QA');
    assert.equal(await page.locator('#result').textContent(), 'ready');
    assert.equal(await page.evaluate(() => 6 * 7), 42);
    console.log(JSON.stringify({status:'PASS',playwright:metadata.version,chromium:browser.version(),fixture:'offline-local-html'}));
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
