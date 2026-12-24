// A company with nothing to show sees nothing made up on Start: every view and state is opened as the harness does with ?data=nomaps (nothing answers, every action refused),
// every button and field is used a few steps deep, and the words, tooltips and placeholders are read after each.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, type, words, pressables, type FakeEl, type Found } from "./test-dom.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { emptyStart, makeStartLoad } from "./sample.ts";

const MADE_UP: RegExp[] = [
  /\$\{/,
  // names
  /\b(Mira|Otto|Sage|Rook|Jordan|Priya|Sam|Dana|Ortiz|Northwind|Walk Law|Someone)\b/,
  // titles and things
  /Book \d+|demo calls|clinics?\b|Handbook|Price watch|Instantly|Findymail|Apollo|Claude Max|ChatGPT Plus|Documents\/|MacBook|iPad/i,
  // numbers nobody measured
  /\$\d|\b214\b|\d+ (folders|files|sessions|sections|projects|screens|loops|sites)|\bof \d+\b|half full|\b\d+:\d\d\b/,
  // things that never happened
  /Nothing stopped|Nothing is lost|booked|is installed|(?<!You )(is|are) invited|is ready|is copied|Link sent|Opened Storage|moves to|Waiting for (your phone|approval)|is setting up|Connected|Approved|Asked |Thinking with|Found |passkey\.|It runs on|Still not answering|One email when|Signed (in|out)\b/,
];

const OPENINGS: [string, string[]][] = [
  ["first", []],
  ...["empty", "said", "who", "noai", "ai", "team", "access", "limits", "setup", "landed", "later", "folder", "landedf", "invite", "history", "history=done", "chrome", "lost", "kit", "kit=done"].map((t): [string, string[]] => ["first", [t]]),
  ["join", []], ["join", ["invite"]], ["join", ["lost"]],
  ["door", []],
  ...["out", "other", "mail", "expired", "invite", "invite-in", "used", "asleep", "device", "password", "second", "unclaimed"].map((t): [string, string[]] => ["door", [t]]),
  ["door", ["mail", "sent"]],
  ["claim", []],
];
const DEPTH = 6;
const MOST = 600;

const idOf = (b: Found): string => JSON.stringify([b.dataset, b.tag]);
const said = (el: FakeEl): string =>
  [words(el), ...[...el.innerHTML.matchAll(/(?:title|aria-label|placeholder|value)="([^"]*)"/g)].map((m) => m[1])].join(" | ");

async function open(view: string, tokens: string[]) {
  const el = fakeEl();
  const clock = createTestClock();
  const k = fakeCtx({}, { view, start: ["still", ...tokens] });
  k.ctx.data = createLiveProvider({ call: async () => { throw new Error("nothing is mapped"); } }, {}, clock);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return el;
}

async function step(el: FakeEl, b: Found) {
  if (b.tag === "input") type(el, b.dataset.k!, b.dataset.k === "orgmail" || b.dataset.k === "dmailto" ? "zed@acme.test" : b.dataset.k === "dcode" ? "123456" : "zed-typed-words");
  else for (const f of [...(el._l.click || [])]) f({ target: b });
  await flush();
  await flush();
}

for (const [view, tokens] of OPENINGS)
  test(`start ${view} ${tokens.join(",")}: an empty company sees nothing made up`, async () => {
    const found = new Map<string, string>();
    const seen = new Set<string>();
    let queue: string[][] = [[]];
    for (let depth = 0; depth <= DEPTH && queue.length; depth++) {
      const next: string[][] = [];
      for (const path of queue) {
        if (seen.size >= MOST) break;
        const el = await open(view, tokens);
        let ok = true;
        for (const id of path) {
          const b = pressables(el).find((x) => idOf(x) === id);
          if (!b) { ok = false; break; }
          await step(el, b);
        }
        const key = el.innerHTML + pressables(el).length + path.filter((p) => p.includes('"input"')).join();
        if (!ok || seen.has(key)) continue;
        seen.add(key);
        const text = said(el);
        for (const re of MADE_UP) {
          const m = re.exec(text);
          if (m && !found.has(m[0])) found.set(m[0], `"${text.slice(Math.max(0, m.index - 60), m.index + 60)}" after ${path.join(" ")}`);
        }
        for (const b of pressables(el)) if (b.dataset.a !== undefined || b.dataset.k !== undefined) next.push([...path, idOf(b)]);
      }
      queue = next;
    }
    assert.ok(seen.size > 0);
    assert.deepEqual([...found].map(([w, where]) => `${w} in ${where}`), []);
  });

const clean = (el: FakeEl) => assert.deepEqual(MADE_UP.filter((re) => re.test(said(el))).map((re) => `${re.exec(said(el))![0]} in ${said(el)}`), []);
const press = async (el: FakeEl, a: string) => {
  const b = pressables(el).find((x) => x.dataset.a === a);
  assert.ok(b, `no ${a} button in: ${words(el)}`);
  await step(el, b);
  clean(el);
};

test("a company with no data whose AI key is stored goes on to home with only its own goal", async () => {
  const el = fakeEl();
  mount(el as unknown as HTMLElement, fakeCtx({ "start.load": emptyStart() }, { view: "first" }).ctx);
  await flush();
  type(el, "goal", "Ship the new price page");
  await press(el, "send");
  await press(el, "who");
  await press(el, "aikey");
  type(el, "aikey", "zed-typed-words");
  await press(el, "aikeygo");
  // no team, apps or limits to ask about, so no step says it cannot be done: straight home
  await flush();
  assert.match(words(el), /This is home\. Ship the new price page$/);
});

test("a used invite names who to ask, with sample data and without", async () => {
  for (const [load, label] of [[makeStartLoad(), /Ask Jordan for a new one/], [emptyStart(), /Ask for a new one/]] as const) {
    const el = fakeEl();
    mount(el as unknown as HTMLElement, fakeCtx({ "start.load": load }, { view: "door", start: ["still", "used"] }).ctx);
    await flush();
    assert.match(words(el), label);
    assert.doesNotMatch(el.innerHTML, /\$\{/);
  }
});
