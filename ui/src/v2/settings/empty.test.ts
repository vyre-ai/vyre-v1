// A company with nothing to show sees nothing made up on Settings. Every button on every view is pressed, a few presses deep, and the words are read after each.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, click, press, type, words, pressables, type Found } from "./test-dom.ts";
import { accountsFromProviders } from "./overlay.ts";

// names, then things that never happened or were never measured
const MADE_UP: RegExp[] = [
  /\b(Mira|Otto|Sage|Rook|Jordan|Priya|Sam|Dana|Northwind|Tidewater|Cursor|Windsurf)\b/i,
  /Book 10|12 emails|214 events|482 916|4F2A|SPK-7F3A/i,
  /Studio Mac mini|MacBook|iPhone|Backblaze B2|mcp\.northwind/i,
  /\b(310 MB|13\.8 GB|12\.4 GB|1\.1 GB|4\.2 GB|184 KB|96 GB|38 MB)\b/,
  /\b(14 days|2\.0\.[23]\b|9 of 34|1,284|43,200)/,
  /\b(Exported|Sent to Vyre|A test message worked|Receipt saved)\b/,
  /\$(9|14|24|50|58)\b/,
];
const VIEWS = ["settings", "ai", "link", "storage", "runtime", "install", "usage"];
const DEPTH = 4;
const MOST = 1500;

const idOf = (b: Found): string => JSON.stringify([b.dataset, b.tag]);

async function open(view: string) {
  const el = fakeEl();
  const k = fakeCtx({}, { view, start: ["still"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return el;
}

/** Replay a path of presses on a fresh page. */
async function at(view: string, path: string[]) {
  const el = await open(view);
  for (const step of path) {
    const b = pressables(el).find((x) => idOf(x) === step);
    if (!b) return null;
    if (b.dataset.in !== undefined) type(el, b.dataset.in, "dana");
    else click(el, b);
    await flush();
  }
  return el;
}

for (const view of VIEWS)
  test(`settings ${view}: pressing through an empty company shows nothing made up`, async () => {
    const found = new Map<string, string>();
    const seen = new Set<string>();
    let queue: string[][] = [[]];
    for (let depth = 0; depth <= DEPTH && queue.length; depth++) {
      const next: string[][] = [];
      for (const path of queue) {
        if (seen.size >= MOST) break;
        const el = await at(view, path);
        if (!el || seen.has(el.innerHTML)) continue;
        seen.add(el.innerHTML);
        const text = words(el);
        for (const re of MADE_UP) {
          const m = re.exec(text);
          if (m && !found.has(m[0])) found.set(m[0], `"${text.slice(Math.max(0, m.index - 60), m.index + 60)}"`);
        }
        for (const b of pressables(el)) if (b.dataset.a !== undefined || b.dataset.in !== undefined) next.push([...path, idOf(b)]);
      }
      queue = next;
    }
    assert.deepEqual([...found].map(([w, where]) => `${w} in ${where}`), []);
  });

test("a real AI account shows as the product has it, opened too", async () => {
  const accounts = accountsFromProviders({ providers: [{ id: "p1", providerKey: "openai", name: "OpenAI", connection: "api_key", via: "key", scope: "mine", agentsUsing: ["agt_scout"], usage: { costCents: 250, tokens: 0, periodStart: Date.UTC(2026, 11, 1) }, state: "ok" }] });
  const el = fakeEl();
  mount(el as unknown as HTMLElement, fakeCtx({ "sys.accounts": accounts }, { view: "ai", start: ["still"] }).ctx);
  await flush();
  press(el, "toggle");
  const text = words(el);
  for (const t of ["1 account.", "OpenAI", "$2.50", "agt_scout"]) assert.ok(text.includes(t), `missing ${t}: ${text}`);
  for (const t of ["used first", "May see", "Signed in", "test message"]) assert.ok(!text.includes(t), `claims ${t}`);
});

test("pages the new screens do not have yet are one press away from Settings", async () => {
  const el = await open("home");
  for (const at of ["/console?old", "/calendar?old", "/tasks?old"]) assert.ok(el.innerHTML.includes(`href="${at}"`), at);
});
