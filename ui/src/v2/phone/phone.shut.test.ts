// Somebody is taken off a project while they look at its chats on a phone: one sentence says why the list is gone, and nothing is offered that would be refused.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

const ROW = { id: "t1", who: [], n: "Launch plan", line: "Draft is ready", at: "4 min", st: "active" };
const LIST = { project: { id: "prj_1", n: "prj_1" }, threads: [ROW] };
const over = { "phone.projectThreads": LIST, "phone.record": { name: "Launch" }, "phone.goal": {} };
const SAID = "This project is not here, or you may not see it.";
const plus = 'button[aria-label="New thread"]';

type Hooked = typeof globalThis & { __on: Record<string, (v: unknown) => void>; __data: { get(q: string, i?: unknown): Promise<unknown> } };

/** The list is on screen; then it comes back empty, and the project itself answers with `says` (null: it still reads). */
async function emptied(says: string | null) {
  const p = await withHome(() => {}, over, "threads", "prj_1");
  await p.waitForSelector(".row2.th");
  await p.evaluate(([code, list]) => {
    const w = window as unknown as Hooked;
    const get = w.__data.get.bind(w.__data);
    w.__data.get = (q, i) => (q === "phone.record" && code ? Promise.reject(Object.assign(new Error("refused"), { code })) : get(q, i));
    w.__on["phone.projectThreads"]!({ ...(list as object), threads: [] });
  }, [says, LIST] as const);
  await p.waitForTimeout(100);
  return p;
}

test("taken off while looking: the list says so, without the plus", async () => {
  const p = await emptied("validation.not_found");
  assert.equal(await p.locator(".wempty").innerText(), SAID);
  assert.equal(await p.locator(plus).count(), 0);
  assert.equal(await p.locator("button[aria-label=Back]").count(), 1, "there is a way out");
  await p.close();
});

for (const [name, says] of [["a project that only has no chats left", null], ["a project that could not be read just now", "internal.unavailable"]] as const) {
  test(name + " keeps its page and its plus", async () => {
    const p = await emptied(says);
    assert.equal(await p.getByText(SAID).count(), 0);
    assert.equal(await p.locator(plus).count(), 1);
    await p.close();
  });
}

/** A project open to the whole company: the record still reads for somebody taken out, only its chat says no. */
const OPEN = { "phone.projectThreads": LIST, "phone.record": { name: "Launch", channelId: "ch_1" }, "phone.goal": {} };
const chatRefused = async (p: Awaited<ReturnType<typeof withHome>>) =>
  p.evaluate(() => {
    const w = window as unknown as Hooked;
    const get = w.__data.get.bind(w.__data);
    w.__data.get = (q, i) => (q === "phone.channel" ? Promise.reject(Object.assign(new Error("refused"), { code: "validation.not_found" })) : get(q, i));
  });

test("open to the whole company, taken off while looking: the list says so", async () => {
  const p = await withHome(() => {}, OPEN, "threads", "prj_1");
  await p.waitForSelector(".row2.th");
  await chatRefused(p);
  await p.evaluate((list) => (window as unknown as Hooked).__on["phone.projectThreads"]!({ ...(list as object), threads: [] }), LIST);
  await p.waitForTimeout(100);
  assert.equal(await p.locator(".wempty").innerText(), SAID);
  assert.equal(await p.locator(plus).count(), 0);
  await p.close();
});

test("open to the whole company, loaded again after being taken off: the same sentence", async () => {
  const p = await withHome(() => {}, { ...OPEN, "phone.projectThreads": { ...LIST, threads: [] }, "phone.channel": { refused: "validation.not_found" } }, "threads", "prj_1");
  await p.waitForSelector(".wempty");
  await p.waitForTimeout(100);
  assert.equal(await p.locator(".wempty").innerText(), SAID);
  assert.equal(await p.locator(plus).count(), 0);
  await p.close();
});
