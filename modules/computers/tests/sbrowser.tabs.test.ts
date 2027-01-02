// The tabs of an agent's browser in the live view: everybody who watches hears which are open, and a person who has the controls opens, closes and switches them. The browser is a stand-in, the view server the real one.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { START, world } from "./sbrowser.view-kit.ts";
import type { Cdp } from "../../../images/agent-computer/agentd/cdp.ts";
import { createScreencastHub } from "../../../images/space-browser/browserd/view.ts";
import type { HubTab } from "../../../images/space-browser/browserd/view.ts";

const A = { id: "a", url: "https://mail.example/in?token=hush", title: "Inbox (3)" };
const B = { id: "b", url: "https://www.bank.example/acc/77?key=hush", title: "Balance 4,200" };

test("the tabs that are open are told when the view opens, and again when the agent opens or closes one", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  const v = await w.watch();
  assert.deepEqual((await v.tabs((x) => x.length === 2)).tabs, [
    { id: "a", title: "Inbox (3)", front: true },
    { id: "b", title: "Balance 4,200", front: false },
  ]);
  w.open = [B];
  assert.deepEqual((await v.tabs((x) => x.length === 1)).tabs, [{ id: "b", title: "Balance 4,200", front: true }]);
});

test("a second viewer hears the tabs at once", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  await (await w.watch()).tabs((x) => x.length === 2);
  await (await w.watch()).tabs((x) => x.length === 2);
});

test("with the controls a tab is opened, used and closed, and the new list is told before the answer", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  const v = await w.watch();
  await v.tabs((x) => x.length === 2);
  const after = async (m: Record<string, unknown>): Promise<string[]> => {
    v.msgs.length = 0;
    assert.equal((await v.ask({ t: "tab", ...m })).t, "ack");
    const told = v.msgs.slice(0, v.msgs.findIndex((x) => x.t === "ack")).findLast((x) => x.t === "tabs");
    assert.ok(told, "told before the answer");
    return told.tabs!.map((x) => x.id);
  };
  assert.deepEqual(await after({ do: "use", id: "b" }), ["b", "a"]);
  assert.deepEqual(await after({ do: "new" }), ["new2", "b", "a"]);
  assert.equal(w.calls[1], `new ${START}`, "a new tab is the start page");
  assert.deepEqual(await after({ do: "close", id: "a" }), ["new2", "b"]);
  assert.deepEqual(await after({ do: "close", id: "new2" }), ["b"]);
  assert.equal(w.calls.at(-1), "use b", "the browser itself shows the next one too, or its picture stands still");
});

test("closing the last tab leaves a fresh start page, also when two are closed at once", async (t) => {
  const w = await world(t, [START]);
  w.open = [A];
  const v = await w.watch();
  assert.equal((await v.ask({ t: "tab", do: "close", id: "a" })).t, "ack");
  assert.deepEqual(w.open.map((x) => x.url), [START]);
  w.open = [A, B];
  w.slowTool = true;
  const both = await Promise.all([v.ask({ t: "tab", do: "close", id: "a" }), v.ask({ t: "tab", do: "close", id: "b" })]);
  assert.deepEqual(both.map((x) => x.t), ["ack", "ack"]);
  assert.deepEqual(w.open.map((x) => x.url), [START]);
});

test("without the controls no tab changes", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  w.taken = false;
  const v = await w.watch();
  for (const m of [{ do: "new" }, { do: "use", id: "b" }, { do: "close", id: "a" }]) assert.equal((await v.ask({ t: "tab", ...m })).t, "refused");
  assert.deepEqual(w.calls, []);
});

test("a tab that is not there, one too many and a message that makes no sense are refused, and the next move still works", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  w.limit = 2;
  const v = await w.watch();
  assert.match((await v.ask({ t: "tab", do: "close", id: "gone" })).reason!, /not open any more/);
  assert.match((await v.ask({ t: "tab", do: "new" })).reason!, /limit/);
  const was = w.calls.length;
  for (const m of [{}, { do: "away" }, { do: "close" }, { do: "use", id: "" }, { do: "use", id: 7 }, { do: "use", id: "x".repeat(200) }]) assert.equal((await v.ask({ t: "tab", ...m })).t, "refused", JSON.stringify(m));
  assert.equal(w.calls.length, was);
  assert.equal((await v.ask({ t: "tab", do: "use", id: "b" })).t, "ack");
});

test("who only watches reads the title of the tab in front and only the site of the others", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  w.taken = false;
  const v = await w.watch();
  assert.deepEqual((await v.tabs((x) => x.length === 2)).tabs!.map((x) => x.title), ["Inbox (3)", "bank.example"]);
  w.taken = true;
  v.msgs.length = 0;
  await w.hub.tellPage(); // browserd asks for this when somebody takes over (main.ts)
  assert.deepEqual((await v.tabs((x) => x.length === 2)).tabs!.map((x) => x.title), ["Inbox (3)", "Balance 4,200"]);
});

test("a page without a title goes by its address in the browser: only its site is told, to nobody the rest", async (t) => {
  for (const [url, title] of [
    ["https://www.shop.example/pay?token=hush", "shop.example/pay?token=hush"],
    ["https://shop.example/pay?token=hush", "https://shop.example/pay?token=hush"],
    ["https://dana:hush@shop.example/a%20b", "shop.example/a b"],
    ["https://shop.example/", ""],
  ] as const)
    for (const taken of [true, false]) {
      const w = await world(t, [START]);
      w.open = [{ id: "a", url, title }];
      w.taken = taken;
      assert.equal((await (await w.watch()).tabs((x) => x.length === 1)).tabs![0]!.title, "shop.example", title);
    }
});

test("the start page, an empty tab and a file have no title to tell", async (t) => {
  const w = await world(t, [START]);
  w.open = [START, "about:blank", "chrome://newtab/", "file:///data/profiles/agt_dex/x.pdf"].map((url, i) => ({ id: `t${i}`, url, title: "Dex" }));
  assert.deepEqual((await (await w.watch()).tabs((x) => x.length === 4)).tabs!.map((x) => x.title), ["", "", "", ""]);
});

test("the record of what the person did says what they did with a tab, never which page it was", async (t) => {
  const w = await world(t, [START]);
  w.open = [A, B];
  const v = await w.watch();
  await v.ask({ t: "tab", do: "close", id: "b" });
  assert.deepEqual(w.log, [{ type: "tab", by: "person", do: "close" }]);
});

test("the controls are given back in the middle of a move: the rest of it does not happen", async (t) => {
  const w = await world(t, [START]);
  w.open = [A];
  w.slowTool = true;
  const v = await w.watch();
  const asked = v.ask({ t: "tab", do: "close", id: "a" });
  const late = Date.now() + 3000;
  while (!w.calls.length && Date.now() < late) await new Promise((r) => setImmediate(r));
  w.taken = false;
  assert.equal((await asked).t, "refused");
  assert.deepEqual(w.calls, ["list"]);
});

/** Moves of which the first is at the browser and the rest wait; `go` lets the browser finish. */
async function queued(t: TestContext, n: number) {
  const w = await world(t, [START]);
  w.open = [A, B];
  const v = await w.watch();
  await v.tabs((x) => x.length === 2);
  let go = (): void => undefined;
  w.gate = new Promise<void>((ok) => (go = ok));
  const asked = Array.from({ length: n }, () => v.ask({ t: "tab", do: "use", id: "b" }));
  const late = Date.now() + 3000;
  while (!w.calls.length && Date.now() < late) await new Promise((r) => setImmediate(r));
  return { w, v, asked, go };
}

test("the controls are given back and taken again: what the first one still had waiting is dropped", async (t) => {
  const { w, v, asked, go } = await queued(t, 4);
  assert.equal((await v.ask({ t: "tab", do: "away" })).t, "refused"); // answered at once, so the four before it have arrived
  w.turn = {};
  go();
  assert.deepEqual((await Promise.all(asked)).map((x) => x.t), ["ack", "refused", "refused", "refused"]);
  assert.equal((await v.ask({ t: "tab", do: "use", id: "a" })).t, "ack");
  assert.deepEqual(w.calls, ["use b", "use a"], "only the step that ran already, and the new move");
});

test("the view is closed: what it still had waiting is dropped, also while the person keeps the controls", async (t) => {
  const { w, v, asked, go } = await queued(t, 4);
  void Promise.allSettled(asked); // nobody is there to hear the answers
  v.ws.close();
  const late = Date.now() + 3000;
  while (w.views.viewersOf("agt_dex", "usr_dana") && Date.now() < late) await new Promise((r) => setImmediate(r));
  assert.equal(w.views.viewersOf("agt_dex", "usr_dana"), 0);
  go();
  assert.equal((await (await w.watch()).ask({ t: "tab", do: "use", id: "a" })).t, "ack");
  assert.deepEqual(w.calls, ["use b", "use a"]);
});

test("only so many moves may wait: the rest is refused at once", async (t) => {
  const { w, v, asked, go } = await queued(t, 30);
  await v.until(() => v.msgs.filter((x) => x.t === "refused").length === 10 ? v.msgs[0] : undefined, "ten refusals while the browser is busy");
  go();
  assert.equal((await Promise.all(asked)).filter((x) => x.t === "ack").length, 20);
  assert.equal(w.calls.length, 20);
});

test("a site whose name is not written in plain letters: its address is not taken for a title either", async (t) => {
  for (const title of ["bücher.example/pay?token=hush", "https://bücher.example/pay?token=hush", "BÜCHER.example:8443/pay?token=hush", "xn--bcher-kva.example:8443/pay?token=hush"]) {
    const w = await world(t, [START]);
    w.open = [{ id: "a", url: `https://xn--bcher-kva.example${title.includes("8443") ? ":8443" : ""}/pay?token=hush`, title }];
    assert.doesNotMatch(JSON.stringify((await (await w.watch()).tabs((x) => x.length === 1)).tabs), /hush/, title);
  }
});

test("a page Chrome never draws does not hold up the list of tabs", async (t) => {
  const w = await world(t, [START]);
  w.tab.stuck = "Page.captureScreenshot";
  w.open = [A];
  const v = await w.watch();
  await v.tabs((x) => x.length === 1);
  w.open = [B, A];
  await v.tabs((x) => x.length === 2);
});

test("a viewer who leaves and comes back a moment later hears about the tabs like before, from one look at a time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  const pass = async (ms: number): Promise<void> => {
    t.mock.timers.tick(ms);
    await settle();
  };
  let title = "";
  let looks = 0;
  const page = { send: async () => ({ data: "" }), on: () => undefined, close: () => undefined } as unknown as Cdp;
  const tabs = async (): Promise<HubTab[]> => (looks++, [{ id: "one", url: "https://a.example/", title }]);
  const hub = createScreencastHub({ chrome: () => ({ tabs, attach: async () => page }), wake: async () => undefined, lingerMs: 3000 });
  for (const away of [100, 800, 4000]) {
    const leave = hub.watch(() => undefined);
    await settle();
    leave();
    await pass(away);
    const heard: string[] = [];
    const leaveAgain = hub.watch(() => undefined, undefined, (open) => void heard.push(open[0]!.title));
    await pass(700);
    title = `The page after ${away}`;
    looks = 0;
    await pass(700);
    assert.equal(heard.at(-1), title, `away for ${away} ms`);
    assert.equal(looks, 1, `one look at a time, away for ${away} ms`);
    leaveAgain();
    await pass(4000);
  }
});

test("a flood of new sizes reconnects to the page once in a while, never in a queue, and the newest one is put on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  const pass = async (ms: number): Promise<void> => {
    t.mock.timers.tick(ms);
    await settle();
  };
  let attached = 0;
  const widths: number[] = [];
  const page = {
    send: async (method: string, params?: { width?: number }) => {
      if (method === "Emulation.setDeviceMetricsOverride") widths.push(params!.width!);
      return { data: "" };
    },
    on: () => undefined,
    close: () => undefined,
  } as unknown as Cdp;
  const tabs = async (): Promise<HubTab[]> => [{ id: "one", url: "https://a.example/", title: "" }];
  const hub = createScreencastHub({ chrome: () => ({ tabs, attach: async () => (attached++, page) }), wake: async () => undefined, lingerMs: 0 });
  const leave = hub.watch(() => undefined);
  await settle();
  const before = attached;
  for (let i = 0; i < 500; i++) {
    void hub.setScreen({ width: i % 2 ? 800 : 1600, height: 900, scale: 1, desk: true });
    if (i % 50 === 0) await pass(1);
  }
  await pass(100);
  assert.equal(attached - before, 1, "the first goes on at once, the rest wait");
  await pass(1500);
  assert.equal(attached - before, 2, "then one more, not a queue");
  assert.equal(widths.at(-1), 800, "the newest size");
  await pass(5000);
  assert.equal(attached - before, 2, "and nothing is left over");
  leave();
  await pass(1);
});
