// Single tabs of a Space browser profile (images/space-browser/browserd/tidy.ts), with a stand-in for Chromium: a tab the agent opened sleeps after 10 quiet minutes and closes after a day; every other tab is left.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProfileManager } from "../../../images/space-browser/browserd/profiles.ts";
import type { LaunchFn } from "../../../images/space-browser/browserd/profiles.ts";
import type { Chrome } from "../../../images/agent-computer/agentd/chrome.ts";
import type { typedInForm } from "../../../images/space-browser/browserd/typed.d.ts";
/** What the in-page check says for a tab with something typed. */
const yes: ReturnType<typeof typedInForm> = true;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const site = (n: string): string => `https://${n}.example/`;

interface Tab {
  id: string;
  url: string;
  title?: string;
}

/** One browser's tabs, the front one first. `restored`: the addresses a restarted browser brings back, under new ids. */
function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-sbtidy-"));
  const clock = { t: 1_000_000 };
  const w = {
    root,
    clock,
    tabs: [] as Tab[],
    current: null as string | null,
    typed: new Set<string>(),
    held: [] as string[],
    frozen: new Set<string>(),
    log: [] as string[],
    n: 0,
  };
  const add = (url: string, front = true): string => {
    const id = `t${++w.n}`;
    if (front) w.tabs.unshift({ id, url });
    else w.tabs.push({ id, url });
    return id;
  };
  const launch: LaunchFn = () => {
    let alive = true;
    return {
      port: null,
      async ready() {},
      alive: () => alive,
      async tabs() {
        return w.tabs.map((t) => ({ ...t, type: "page", title: t.title ?? "" }));
      },
      current: () => w.current,
      async tool(name: string, args: Record<string, unknown>) {
        if (name === "chrome_open" && args["newTab"] === true) {
          w.current = add(String(args["url"]));
          return { tabId: w.current, url: args["url"], title: "" };
        }
        if (name === "chrome_tabs" && args["action"] === "new") w.current = add(String(args["url"]));
        if (name === "chrome_tabs" && args["action"] === "close") {
          w.tabs = w.tabs.filter((t) => t.id !== args["tabId"]);
          if (w.current === args["tabId"]) w.current = null;
        }
        if (name === "chrome_tabs" && args["action"] === "use") {
          w.current = String(args["tabId"]);
          w.log.push(`use ${w.current} ${w.frozen.has(w.current) ? "asleep" : "awake"}`);
        }
        return { ok: true };
      },
      async attach(id: string) {
        return {
          async send(method: string, p?: Record<string, unknown>) {
            if (method === "Runtime.evaluate") return { result: { value: { typed: w.typed.has(id) === yes, visible: false } } };
            if (method === "DOM.getDocument") return { root: { nodeName: "#document" } };
            if (method === "Page.setWebLifecycleState") {
              if (p?.["state"] === "frozen") w.frozen.add(id);
              else w.frozen.delete(id);
            }
            return {};
          },
          close() {},
        };
      },
      async browser() {
        return {
          async send(method: string, p?: Record<string, unknown>) {
            if (method === "Target.closeTarget") w.tabs = w.tabs.filter((t) => t.id !== p?.["targetId"]);
            return {};
          },
          on() {},
          close() {},
        };
      },
      heldIds: () => w.held,
      stop() {
        alive = false;
      },
      async shutdown() {
        alive = false;
      },
    } as unknown as Chrome;
  };
  const manager = () =>
    createProfileManager({ root, extensionDir: null, log: () => {}, launch, now: () => clock.t, idleMs: 365 * DAY });
  let m = manager();
  const call = (tool: string, args: Record<string, unknown> = {}, by?: string) =>
    m.tool({ profileId: "agt_dex", tool, args, timeoutMs: 5000, ...(by ? { by } : {}) });
  return Object.assign(w, {
    add,
    call,
    m: () => m,
    /** A tab the agent opened. */
    async open(name: string): Promise<string> {
      return String((await call("chrome_open", { url: site(name), newTab: true }))["tabId"]);
    },
    async after(ms: number) {
      clock.t += ms;
      await m.sweep();
    },
    ids: () => w.tabs.map((t) => t.id),
    /** The service stops and starts again; Chrome brings the tabs back under new ids. */
    async restart() {
      await m.stopAll();
      const urls = w.tabs.map((t) => t.url);
      w.tabs = [];
      w.frozen.clear();
      w.current = null;
      for (const u of urls) add(u, false);
      m = manager();
      await m.ensure("agt_dex");
    },
    async done() {
      await m.stopAll();
      fs.rmSync(root, { recursive: true, force: true });
    },
  });
}

/** A browser with a person's tab, then two the agent opened: `old` is behind `now`, the one it works in. */
async function setup() {
  const w = world();
  await w.m().ensure("agt_dex");
  const person = w.add(site("mine"));
  const old = await w.open("old");
  const now = await w.open("now");
  return { w, person, old, now };
}

test("a tab the agent opened and left for 10 minutes sleeps and keeps its address; using it wakes it first", async () => {
  const { w, person, old, now } = await setup();
  await w.after(9 * MIN);
  assert.deepEqual([...w.frozen], []);
  await w.after(MIN);
  assert.deepEqual([...w.frozen], [old], `not ${person} (a person's) and not ${now} (worked in)`);
  assert.equal(w.tabs.find((t) => t.id === old)?.url, site("old"));
  await w.call("chrome_tabs", { action: "use", tabId: old });
  assert.deepEqual(w.log, [`use ${old} awake`]);
  await w.done();
});

test("after the agent closes the tab it is on, the sleeping one it lands on is woken before it is read", async () => {
  const { w, old, now } = await setup();
  await w.after(10 * MIN);
  await w.call("chrome_tabs", { action: "close", tabId: now });
  assert.deepEqual([...w.frozen], [old]);
  await w.call("chrome_snapshot");
  assert.deepEqual([...w.frozen], []);
  await w.done();
});

test("a tab not used for a day is closed; a person's tab and the one the agent is on stay", async () => {
  const { w, person, now } = await setup();
  await w.after(DAY);
  assert.deepEqual(w.ids(), [now, person]);
  await w.done();
});

test("calls that name no tab leave a sleeping tab asleep, and its day still runs", async () => {
  const { w, old } = await setup();
  await w.after(10 * MIN);
  await w.call("chrome_click", { ref: "e1" });
  assert.deepEqual([...w.frozen], [old]);
  await w.after(DAY - 10 * MIN);
  assert.equal(w.ids().includes(old), false);
  await w.done();
});

test("a tab the agent only navigated, not opened, is never touched", async () => {
  const w = world();
  await w.m().ensure("agt_dex");
  const theirs = w.add(site("mine"));
  await w.call("chrome_open", { url: site("elsewhere") });
  await w.open("a");
  await w.open("b");
  await w.after(DAY);
  assert.ok(w.ids().includes(theirs));
  assert.equal(w.frozen.has(theirs), false);
  await w.done();
});

test("left alone: a form typed in, a held send, somebody watching, somebody at the controls, the front tab", async () => {
  for (const guard of ["typed", "held", "watched", "takeover", "front"] as const) {
    const { w, old } = await setup();
    if (guard === "typed") w.typed.add(old);
    if (guard === "held") w.held.push("hld_1");
    if (guard === "watched") w.m().get("agt_dex").viewers = 1;
    if (guard === "takeover") w.m().takeover("agt_dex", "per_1");
    if (guard === "front") w.tabs.sort((a) => (a.id === old ? -1 : 1));
    await w.after(DAY);
    assert.ok(w.ids().includes(old), guard);
    assert.equal(w.frozen.has(old), false, guard);
    await w.done();
  }
});

test("a person who starts watching or takes over wakes the sleeping tabs", async () => {
  for (const how of ["watch", "takeover"] as const) {
    const { w } = await setup();
    await w.after(10 * MIN);
    assert.equal(w.frozen.size, 1);
    if (how === "watch") {
      w.m().get("agt_dex").viewers = 1;
      w.m().touch("agt_dex");
    } else w.m().takeover("agt_dex", "per_1");
    await w.m().sweep();
    assert.equal(w.frozen.size, 0, how);
    await w.done();
  }
});

test("after a restart, a page a person has open at an address the agent had is not the agent's", async () => {
  const { w } = await setup();
  await w.restart();
  await w.after(DAY);
  assert.deepEqual(
    w.tabs.map((t) => t.url),
    [site("now"), site("old"), site("mine")],
  );
  await w.done();
});

test("after a restart, an address a person also has open is nobody's to close", async () => {
  const { w, old } = await setup();
  w.add(site("old"), false);
  assert.ok(old);
  await w.restart();
  await w.after(DAY);
  assert.equal(w.tabs.filter((t) => t.url === site("old")).length, 2);
  await w.done();
});

test("the list says which tabs are the agent's, and by the same rules why each stays or when it closes", async () => {
  const { w, person, old, now } = await setup();
  w.tabs.find((t) => t.id === old)!.title = "Old page";
  const t0 = w.clock.t;
  const rows = await w.m().tabs("agt_dex");
  assert.deepEqual(rows, [
    { id: old, url: site("old"), title: "Old page", used: t0, closesAt: t0 + DAY },
    { id: now, url: site("now"), title: "", used: t0, stays: "in_front" },
  ]);
  assert.ok(!rows.some((r) => r.id === person), "a person's tab is never listed");
  await w.done();
});

test("the list names the guard that keeps a tab, and listing changes nothing", async () => {
  for (const [guard, stays] of [["typed", "typed"], ["held", "held"], ["watched", "watched"], ["takeover", "watched"], ["busy", "busy"]] as const) {
    const { w, old } = await setup();
    if (guard === "typed") w.typed.add(old);
    if (guard === "held") w.held.push("hld_1");
    if (guard === "watched") w.m().get("agt_dex").viewers = 1;
    if (guard === "takeover") w.m().takeover("agt_dex", "per_1");
    if (guard === "busy") w.m().get("agt_dex").state.busy = 1;
    w.clock.t += 2 * DAY;
    const row = (await w.m().tabs("agt_dex")).find((r) => r.id === old)!;
    assert.equal(row.stays, stays, guard);
    assert.equal(row.closesAt, undefined, guard);
    assert.equal(w.ids().includes(old), true);
    assert.equal(w.frozen.size, 0);
    await w.done();
  }
});

test("a browser that is not running lists what it last knew, and is not started", async () => {
  const { w, old, now } = await setup();
  w.tabs.find((t) => t.id === old)!.title = "Old page";
  await w.call("chrome_tabs", { action: "use", tabId: old });
  const t0 = w.clock.t;
  await w.m().stop("agt_dex");
  const rows = await w.m().tabs("agt_dex");
  assert.deepEqual(rows.map((r) => [r.id, r.title, r.closesAt, r.stays]), [
    [old, "Old page", t0 + DAY, undefined],
    [now, "", t0 + DAY, undefined],
  ]);
  assert.equal(w.m().get("agt_dex").chrome, null);
  await w.done();
});

test("a tab remembers the chat it was last used in", async () => {
  const { w, old } = await setup();
  await w.m().tool({ profileId: "agt_dex", tool: "chrome_tabs", args: { action: "use", tabId: old }, timeoutMs: 5000, thread: "thr_1" });
  const rows = await w.m().tabs("agt_dex");
  assert.equal(rows.find((r) => r.id === old)?.thread, "thr_1");
  await w.done();
});

test("the form check run in the page is the same file as the one in the person's Chrome", () => {
  const read = (f: string) => fs.readFileSync(new URL(f, import.meta.url), "utf8");
  assert.equal(
    read("../../../images/space-browser/browserd/typed.js"),
    read("../../../apps/chrome/src/agent/typed.js"),
  );
});
