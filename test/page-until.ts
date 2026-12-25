// Waits until something is true in a browser page, when the page has to be asked with a promise (service workers, caches). Playwright's own page.waitForFunction does not do this: it takes the promise
// an async function returns as a yes and goes on at once, whatever the answer is. A page that loads again while it is asked has not answered yet, so it is asked again.
import type { Page } from "playwright-core";

const LOADING_AGAIN = /Execution context was destroyed|Cannot find context with specified id/;

export async function pageUntil(page: Page, what: string, ask: () => Promise<boolean>, ms: number): Promise<void> {
  const by = Date.now() + ms;
  for (;;) {
    const yes = await page.evaluate(ask).catch((e: unknown) => {
      if (LOADING_AGAIN.test(String(e))) return false;
      throw e;
    });
    if (yes) return;
    if (Date.now() > by) throw new Error(`waited ${ms} ms and it did not happen: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
