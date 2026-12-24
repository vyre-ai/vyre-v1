// No sample person or agent name reaches a real company. Every screen is opened on a Space that can answer nothing, as a real one is on its first day, and must name nobody.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";
import { registry } from "./registry.ts";
import { VIEWS as PHONE_VIEWS } from "./phone/screens.ts";

after(closeBrowser);
export const SAMPLE_NAMES = /\b(Mira|Otto|Sage|Rook|Rowan|Ember|Juno|Dex|Jordan|Priya|Dana|Northwind|Maya|Omar|Elena|Rivera|Tidewater|Coastline)\b/g;

// The phone is not in the registry (it is the whole app on a narrow window), so it is named here with every screen it has.
const phone = { name: "phone", views: ["home", ...PHONE_VIEWS] };

for (const entry of [...registry.entries(), phone])
  test(`${entry.name}: an empty company sees no sample name`, async () => {
    const found = new Set<string>();
    for (const view of entry.views ?? ["home"]) {
      const s = await openSurface(entry.name, { view, data: "nomaps" });
      await new Promise((r) => setImmediate(r));
      const words = await s.page.evaluate<string>(
        "[document.body.innerText, ...[...document.querySelectorAll(\x27[aria-label],[title],[placeholder]\x27)].flatMap((e) => [e.getAttribute(\x27aria-label\x27), e.getAttribute(\x27title\x27), e.getAttribute(\x27placeholder\x27)])].join(\x27 \x27)",
      );
      for (const m of words.match(SAMPLE_NAMES) ?? []) found.add(`${view}: ${m}`);
      await s.close();
    }
    assert.deepEqual([...found], []);
  });
