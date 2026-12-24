// The tabs an agent opens are closed by rule, even after Chrome restarted the extension's worker, and never one a person is using.
import test from "node:test";
import assert from "node:assert/strict";
import { createSessions } from "../src/agent/sessions.js";
import { createTabList } from "../src/agent/tablist.js";
import { createTidy, CLOSE_AFTER_DONE_MS, CLOSE_AFTER_MS, LOOKED_MS, SLEEP_AFTER_MS } from "../src/agent/tidy.js";
import { parseCommand } from "../src/agent/protocol.js";

type Tab = { id: number; groupId: number; active: boolean; pinned: boolean; discarded?: boolean; title?: string; url?: string; lastAccessed?: number };

function world() {
  const stored: Record<string, unknown> = {};
  const w = {
    now: 1_000,
    tabs: new Map<number, Tab>(),
    typed: new Set<number>(),
    closed: [] as number[],
    slept: [] as number[],
    tab(id: number): Tab {
      const t = w.tabs.get(id);
      if (!t) throw new Error("no tab");
      return t;
    },
  };
  for (const id of [1, 2]) w.tabs.set(id, { id, groupId: -1, active: false, pinned: false, title: `Page ${id}`, url: `https://p${id}.example/` });
  const area = {
    get: async () => structuredClone(stored),
    set: async (v: object) => void Object.assign(stored, structuredClone(v)),
  };
  const ext = {
    scripting: { executeScript: async ({ target, func }: { target: { tabId: number }; func: { name: string } }) => [{ result: func.name === "typedInForm" ? w.typed.has(target.tabId) : true }] },
    tabs: {
      get: async (id: number) => ({ ...w.tab(id) }),
      remove: async (id: number) => void (w.closed.push(id), w.tabs.delete(id)),
      // Chrome may give a slept tab a new id
      discard: async (id: number) => {
        const t = { ...w.tab(id), id: id + 100, discarded: true };
        w.tabs.delete(id);
        w.tabs.set(t.id, t);
        w.slept.push(id);
        return { ...t };
      },
      group: async ({ tabIds, groupId }: { tabIds: number[]; groupId?: number }) => {
        const g = groupId ?? 50;
        for (const id of tabIds) w.tab(id).groupId = g;
        return g;
      },
    },
    tabGroups: { update: async () => {} },
  };
  /** A service worker: everything it knows in memory is new, storage and tabs are the browser's. */
  const worker = async () => {
    const list = createTabList({ area, now: () => w.now });
    const sessions = createSessions({ ext, cdp: { detach: async () => {} }, traffic: { forget() {} }, emit: () => {}, now: () => w.now, setTimer: () => 0, clearTimer: () => {}, list });
    await sessions.restore();
    const tidy = createTidy({ ext, list, busy: sessions.busy, why: sessions.why, grouping: () => true, now: () => w.now });
    return { list, sessions, tidy };
  };
  return Object.assign(w, { worker });
}
type World = ReturnType<typeof world>;
type Worker = Awaited<ReturnType<World["worker"]>>;
const scout = { agent: { id: "agt_scout", name: "Scout" }, space: "spc_a" };
/** The agent opens tab 1 itself and is handed the person's tab 2; the job ends. */
async function job(w: World) {
  const a = await w.worker();
  a.sessions.opened(scout.agent.id, 1);
  await a.sessions.group(scout.agent, 1);
  a.sessions.own(scout.agent.id, 2);
  a.sessions.borrow(scout.agent.id, 2);
  await a.sessions.group(scout.agent, 2);
  a.list.done(scout.agent.id);
  await a.list.save();
  return a;
}

test("five minutes after the job ends the agent's own tab is closed, after a worker restart too; the person's tab never", async () => {
  const w = world();
  await job(w);
  const next = await w.worker();
  assert.equal(next.sessions.owns(scout.agent.id, 1), true, "the new worker knows the tab is the agent's");
  assert.equal(next.sessions.borrowed(scout.agent.id, 2), true, "and that the other one is the person's");
  assert.equal(await next.sessions.inGroup(scout.agent.id, 1), true, "and still knows the agent's group");
  w.now += CLOSE_AFTER_DONE_MS - 1;
  await next.tidy.sweep();
  assert.deepEqual(w.closed, []);
  w.now += 1;
  await next.tidy.sweep();
  assert.deepEqual(w.closed, [1]);
  w.now += CLOSE_AFTER_MS;
  await next.tidy.sweep();
  assert.deepEqual(w.closed, [1], "the person's tab stays");
});

for (const [what, set] of Object.entries<(w: World, a: Worker) => unknown>({
  "something typed in a form": (w) => w.typed.add(1),
  "the tab in front": (w) => (w.tab(1).active = true),
  "a pinned tab": (w) => (w.tab(1).pinned = true),
  "a tab the person moved out of the agent's group": (w) => (w.tab(1).groupId = -1),
  "a tab the agent is working in": (_w, a) => a.sessions.begin(scout, 1),
  "a tab with a send waiting for the person": (_w, a) => a.sessions.hold(scout, 1, { kind: "send", why: "w", summary: "s", selector: null, action: { type: "press", key: "Enter" } }),
  "a tab the person took over": async (_w, a) => {
    await a.sessions.begin(scout, 1);
    await a.sessions.pause(scout.agent.id, "takeover");
  },
})) {
  test(`never closed or slept: ${what}`, async () => {
    const w = world();
    const a = await job(w);
    await set(w, a);
    // a card that waits runs out after ten minutes, so that one is asked about while it still waits
    w.now += what.includes("waiting") ? CLOSE_AFTER_DONE_MS : CLOSE_AFTER_MS * 2;
    await a.tidy.sweep();
    assert.deepEqual([w.closed, w.slept], [[], []]);
  });
}

test("a quiet tab sleeps after ten minutes, is still the agent's under its new id, and closes the next day", async () => {
  const w = world();
  const a = await w.worker();
  a.sessions.opened(scout.agent.id, 1);
  w.now += SLEEP_AFTER_MS;
  await a.tidy.sweep();
  assert.deepEqual([w.slept, w.closed], [[1], []]);
  assert.equal(a.sessions.owns(scout.agent.id, 101), true);
  w.now += CLOSE_AFTER_MS;
  await a.tidy.sweep();
  assert.deepEqual(w.closed, [101]);
});

test("the agent working in a tab again takes back the job's end", async () => {
  const w = world();
  const a = await job(w);
  a.sessions.touch(1);
  w.now += CLOSE_AFTER_DONE_MS;
  await a.tidy.sweep();
  assert.deepEqual(w.closed, []);
});

test("the app can say a job ended", () => {
  assert.deepEqual(parseCommand({ type: "agent.done", agent: "agt_scout" }), { type: "agent.done", agent: "agt_scout" });
});

test("the list says why each of the agent's tabs stays or when it closes, and never lists a person's", async () => {
  const w = world();
  const a = await job(w);
  const at = w.now;
  assert.deepEqual(await a.tidy.list(scout.agent.id), [{ id: "1", name: "Page 1", lastUsedAt: at, closesAt: at + CLOSE_AFTER_DONE_MS }]);
  for (const [stays, set] of [
    ["in_front", () => (w.tab(1).active = true)],
    ["typed", () => ((w.tab(1).active = false), w.typed.add(1))],
    ["held", () => a.sessions.hold(scout, 1, { kind: "send", why: "w", summary: "s", selector: null, action: { type: "press", key: "Enter" } })],
  ] as const) {
    await set();
    assert.deepEqual(await a.tidy.list(scout.agent.id), [{ id: "1", name: "Page 1", lastUsedAt: at, stays }], stays);
  }
  assert.deepEqual(await a.tidy.list("agt_other"), []);
  assert.deepEqual([w.closed, w.slept], [[], []], "listing closes nothing");
});

test("a tab the agent is working in is busy, one with no title is named by its address without the query, and a pinned one says neither", async () => {
  const w = world();
  const a = await w.worker();
  a.sessions.opened(scout.agent.id, 1);
  Object.assign(w.tab(1), { title: "", url: "https://a.example/x?token=abc" });
  await a.sessions.begin(scout, 1);
  const [busy] = await a.tidy.list(scout.agent.id);
  assert.equal(busy!.stays, "busy");
  assert.ok(busy!.name.startsWith("https://a.example/x") && !busy!.name.includes("abc"), busy!.name);
  const next = await w.worker();
  w.tab(1).pinned = true;
  const [pinned] = await next.tidy.list(scout.agent.id);
  assert.deepEqual([pinned!.stays, pinned!.closesAt], [undefined, undefined]);
});

test("a tab the person had in front a moment ago is left for ten minutes, by what Chrome says or what a pass saw", async () => {
  const w = world();
  const a = await job(w);
  w.now += CLOSE_AFTER_DONE_MS + 60_000;
  w.tab(1).lastAccessed = w.now - 10_000;
  await a.tidy.sweep();
  assert.deepEqual(w.closed, []);
  w.now += LOOKED_MS;
  // in front during one pass, then behind again, with a Chrome that only notes when a tab was brought to the front
  w.tab(1).active = true;
  await a.tidy.sweep();
  w.tab(1).active = false;
  w.now += 60_000;
  await a.tidy.sweep();
  assert.deepEqual(w.closed, []);
  w.now += LOOKED_MS;
  await a.tidy.sweep();
  assert.deepEqual(w.closed, [1]);
});
