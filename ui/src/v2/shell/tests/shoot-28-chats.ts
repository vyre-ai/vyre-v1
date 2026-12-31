// Pictures of Archive on the Chats list, on made-up chats.  node ui/src/v2/shell/tests/shoot-28-chats.ts [outdir]
import { mkdirSync } from "node:fs";
import type { ChatRow } from "../chat-list.ts";
import { closeBrowser, open } from "./harness.ts";

const out = process.argv[2] ?? "shots-28";
mkdirSync(out, { recursive: true });

const NOW = Date.UTC(2026, 11, 17, 9), HOUR = 3_600_000;
const WHAT = ["Launch plan", "Price list", "Quarterly figures", "Supplier follow up", "Website copy", "Team rota", "Invoice questions", "Spring catalogue", "Delivery delays", "Hiring notes", "Client onboarding", "Stock count"];
const WHEN = ["", " for March", " for April", " draft", " review", " second round", " for the board", " with changes", " summary", " next steps"];
const name = (i: number): string => `${WHAT[i % WHAT.length]}${WHEN[Math.floor(i / WHAT.length) % WHEN.length]}`;
/** 300 chats, 12 of them archived. */
const long: ChatRow[] = Array.from({ length: 300 }, (_, i) => ({ id: `l${i}`, title: name(i), at: NOW - i * 7 * HOUR, agents: [i % 3 ? "mira" : "otto"], people: [], ...(i % 25 === 9 ? { archived: true as const } : {}) }));

for (const size of ["short", "long"] as const) {
  for (const theme of ["light", "dark"] as const) {
    const hs = await open({ theme, width: 1440, height: 900, ...(size === "long" ? { reads: { "shell.chats": long } } : {}) });
    const p = hs.page;
    const still = async (): Promise<void> => { await p.waitForTimeout(500); };
    const shot = async (f: string): Promise<void> => {
      await p.screenshot({ path: `${out}/${f}.png` });
      console.log("shot", f, hs.errors.join(" | "));
    };
    if (size === "short") {
      await p.hover('.x7-rw:has([data-id="ch_price"])');
      await still();
      await shot(`chats-home-hover-${theme}`);
    }
    await p.click(".sg-space");
    await p.click('.x7-navm [data-k="chats"]');
    await p.waitForSelector(".x7-palq");
    /* the foot of the list, where the "Archived" line is */
    await p.$eval(".pal-l", (l) => { l.scrollTop = l.scrollHeight; });
    await p.mouse.move(4, 4);
    await still();
    await shot(`chats-${size}-closed-${theme}-1440`);
    await p.click(".pal-put");
    await p.mouse.move(4, 4);
    await still();
    await shot(`chats-${size}-open-${theme}-1440`);
    if (size === "short") {
      await p.click(".pal-put");
      await p.hover('.pal-w:has([data-id="ch_sam"])');
      await p.hover('.pal-x[data-id="ch_sam"]');
      await still();
      await shot(`chats-hover-${theme}`);
      /* after pressing it: the row is gone and the Undo is offered */
      await p.click('.pal-x[data-id="ch_sam"]');
      await p.mouse.move(4, 4);
      await still();
      await shot(`chats-undo-${theme}`);
    }
    await hs.close();
  }
}
await closeBrowser();
