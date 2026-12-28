// No sample person or agent name reaches a real company. Every screen is opened on a Space that can answer nothing, as a real one is on its first day, and must name nobody.
import test, { after, describe } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";
import { registry } from "./registry.ts";
import { VIEWS as PHONE_VIEWS } from "./phone/screens.ts";

after(closeBrowser);
export const SAMPLE_NAMES = /\b(Mira|Otto|Sage|Rook|Rowan|Ember|Juno|Dex|Jordan|Priya|Dana|Northwind|Maya|Omar|Elena|Rivera|Tidewater|Coastline)\b/g;

// The phone is not in the registry (it is the whole app on a narrow window), so it is named here with every screen it has.
const phone = { name: "phone", views: ["home", ...PHONE_VIEWS] };

// Opening one screen after another took longer than the cap for one file; a few at once in the one browser keep every screen checked and quick.
const AT_ONCE = 24;

async function sampleNamesOn(name: string, view: string): Promise<string[]> {
  const s = await openSurface(name, { view, data: "nomaps" });
  try {
    await new Promise((r) => setImmediate(r));
    const words = await s.page.evaluate<string>(
      "[document.body.innerText, ...[...document.querySelectorAll('[aria-label],[title],[placeholder]')].flatMap((e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('placeholder')])].join(' ')",
    );
    return (words.match(SAMPLE_NAMES) ?? []).map((m) => `${view}: ${m}`);
  } finally {
    await s.close();
  }
}

async function atOnce<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (let i = next++; i < items.length; i = next++) await run(items[i]);
    }),
  );
}

describe("an empty company sees no sample name", { concurrency: AT_ONCE }, () => {
  for (const entry of [...registry.entries(), phone])
    test(`${entry.name}: an empty company sees no sample name`, async () => {
      const found: string[] = [];
      await atOnce(entry.views ?? ["home"], AT_ONCE, async (view) => {
        found.push(...(await sampleNamesOn(entry.name, view)));
      });
      assert.deepEqual(found.sort(), []);
    });
});
