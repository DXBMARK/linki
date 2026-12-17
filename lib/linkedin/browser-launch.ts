import { chromium, type Browser } from "playwright";

/**
 * Shared browser launch contract. Never retry without the Chromium sandbox.
 * The deployment must provide a compatible, scoped container security policy.
 */
export function launchLinkedinBrowser(headless: boolean): Promise<Browser> {
  return chromium.launch({
    headless,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    chromiumSandbox: true,
  });
}
