// Work, live: the virtual capabilities of live.ts answer from the real ones, composed. A fake capability client plays the Space (modules/computers, modules/terminal) and records every call.
import test from "node:test";
import assert from "node:assert/strict";
import { maps, workClient } from "./live.ts";
import type { LiveClient } from "./live.ts";
import type { TermView, WorkState } from "./queries.ts";

interface Fake extends LiveClient {
  calls: Array<{ cap: string; input: unknown }>;
}
function fake(world: Record<string, unknown>): Fake {
  const calls: Fake["calls"] = [];
  return {
    calls,
    async call(cap, input) {
      calls.push({ cap, input });
      if (!(cap in world)) throw new Error("no " + cap);
      const v = world[cap];
      return typeof v === "function" ? (v as (i: unknown) => unknown)(input) : v;
    },
  };
}
const profile = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ agentId: "agt_sage", running: true, tabs: 3, busy: true, viewers: 0, state: "running", line: "Sage is checking 94 new emails, 61 done", access: "owner", ...o });
const term = (id: string, o: Record<string, unknown> = {}): Record<string, unknown> => ({ terminalId: id, name: "check list", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null, ...o });
const world = (o: { profile?: Record<string, unknown> | null; terms?: Array<Record<string, unknown>> } = {}): Record<string, unknown> => ({
  "computers.browser.profiles": { profiles: o.profile === null ? [] : [o.profile ?? profile()], maxRunning: 4 },
  "terminal.list": { terminals: o.terms ?? [term("trm_1"), term("trm_other", { agentId: "agt_other" })] },
  "agents.get": { agent: { agentId: "agt_sage", name: "Sage" } },
  "computers.browser.pointer": { state: "live", pointer: { seq: 1, tool: "click", x: 640, y: 400, at: 1 } },
});

test("the project's browser is one live tab with the Space's own line, and the agent's terminals are its terminals", async () => {
  const c = workClient(fake(world()));
  const s = (await c.call("work:state", { project: "agt_sage" })) as WorkState;
  assert.equal(s.tabs.length, 1);
  assert.equal(s.tabs[0]!.page.kind, "live");
  assert.equal(s.tabs[0]!.line?.text, "Sage is checking 94 new emails, 61 done");
  assert.equal(s.tabs[0]!.line?.tone, "working");
  assert.equal(s.tabs[0]!.agent, "sage");
  assert.equal(s.tabs[0]!.working, true);
  assert.deepEqual(s.tabs[0]!.pointer, { agent: "sage", x: 640, y: 400 });
  assert.deepEqual(s.terms.map((t) => t.id), ["trm_1"], "another agent's terminal is not shown");
  assert.equal(s.terms[0]!.running, true);
  assert.equal(s.control, false);
  assert.equal(s.asleep, false);
});

test("an idle browser sleeps as a tab; no browser and no terminal is the whole thing asleep", async () => {
  const idle = workClient(fake(world({ profile: profile({ state: "asleep", busy: false, running: false, lastActiveAt: new Date(2026, 11, 17, 12, 40).getTime() }) })));
  const s = (await idle.call("work:state", { project: "agt_sage" })) as WorkState;
  assert.equal(s.tabs[0]!.asleep, "12:40");
  assert.equal(s.asleep, false, "a terminal is still open");
  const none = workClient(fake(world({ profile: null, terms: [] })));
  const n = (await none.call("work:state", { project: "agt_sage" })) as WorkState;
  assert.equal(n.asleep, true);
  assert.deepEqual(n.tabs, []);
});

test("who has control: the person's own take-over, not someone else's", async () => {
  const mine = workClient(fake(world({ profile: profile({ takeoverBy: "usr_me" }) })), { me: "usr_me" });
  assert.equal(((await mine.call("work:state", { project: "agt_sage" })) as WorkState).control, true);
  const other = workClient(fake(world({ profile: profile({ takeoverBy: "usr_other" }) })), { me: "usr_me" });
  const o = (await other.call("work:state", { project: "agt_sage" })) as WorkState;
  assert.equal(o.control, false);
  assert.equal(o.tabs[0]!.pointer, undefined, "no pointer while a person holds the browser");
  const held = workClient(fake(world({ terms: [term("trm_1", { heldBy: "usr_me" })] })), { me: "usr_me" });
  assert.equal(((await held.call("work:state", { project: "agt_sage" })) as WorkState).control, true, "a terminal held by the person counts");
});

test("take control and give back go to the browser or the terminal in front", async () => {
  const f = fake({ ...world(), "computers.browser.take_over": {}, "computers.browser.give_back": {}, "terminal.take_over": {}, "terminal.give_back": {} });
  const c = workClient(f);
  await c.call("work:control", { project: "agt_sage", on: true, tab: "browser" });
  await c.call("work:control", { project: "agt_sage", on: true, tab: "trm_1" });
  await c.call("work:control", { project: "agt_sage", on: false, tab: "browser" });
  assert.deepEqual(f.calls.filter((x) => /take_over|give_back/.test(x.cap)), [
    { cap: "computers.browser.take_over", input: { agentId: "agt_sage" } },
    { cap: "terminal.take_over", input: { terminalId: "trm_1" } },
    { cap: "computers.browser.give_back", input: { agentId: "agt_sage" } },
  ]);
});

test("giving back one terminal only leaves the others with the person", async () => {
  const held = { ...world({ terms: [term("trm_1", { heldBy: "usr_me" }), term("trm_2", { heldBy: "usr_me" })] }), "terminal.give_back": {} };
  const f = fake(held);
  const c = workClient(f, { me: "usr_me" });
  const backs = (): unknown[] => f.calls.filter((x) => x.cap === "terminal.give_back").map((x) => (x.input as { terminalId: string }).terminalId);
  await c.call("work:control", { project: "agt_sage", on: false, tab: "trm_1", only: true });
  assert.deepEqual(backs(), ["trm_1"]);
  await c.call("work:control", { project: "agt_sage", on: false, tab: "trm_1" });
  assert.deepEqual(backs(), ["trm_1", "trm_1", "trm_2"]);
});

test("a terminal's screen is plain lines; a line typed goes with its Enter", async () => {
  const f = fake({ ...world(), "terminal.read": { text: "\u001b[32mok\u001b[0m 1\r\nok 2\n\n", next: 3 }, "terminal.get": { terminal: term("trm_1") }, "terminal.input": { ok: true } });
  const c = workClient(f);
  const v = (await c.call("work:term", { project: "agt_sage", term: "trm_1" })) as TermView;
  assert.deepEqual(v.lines, [["", "ok 1"], ["", "ok 2"]]);
  assert.equal(v.running, true);
  await c.call("work:term.input", { project: "agt_sage", term: "trm_1", line: "ls" });
  assert.deepEqual(f.calls.at(-1), { cap: "terminal.input", input: { terminalId: "trm_1", data: "ls\r" } });
});

test("a new terminal opens on the agent's computer and the person takes it; closing a terminal closes it, a browser tab has no capability yet", async () => {
  const f = fake({ ...world(), "terminal.open": { terminal: { terminalId: "trm_new" } }, "terminal.take_over": {}, "terminal.close": { closed: true } });
  const c = workClient(f);
  assert.deepEqual(await c.call("work:new", { project: "agt_sage", kind: "term" }), { id: "trm_new" });
  const open = f.calls.find((x) => x.cap === "terminal.open")!.input as { host: string; agentId: string; idempotencyKey: string };
  assert.equal(open.host, "agent_computer");
  assert.equal(open.agentId, "agt_sage");
  assert.ok(open.idempotencyKey.length > 8);
  assert.deepEqual(await c.call("work:close", { project: "agt_sage", tab: "trm_1" }), { ok: true });
  assert.deepEqual(await c.call("work:close", { project: "agt_sage", tab: "browser" }), { ok: false });
});

test("the live address, waking, and names that are not ours pass straight through", async () => {
  const f = fake({ ...world(), "computers.browser.stream": { url: "/v1/x", ws: "/v1/ws?t=1", width: 1280, height: 800, expiresAt: 1 }, "computers.browser.warm": { state: "warming" }, "other.cap": 7 });
  const c = workClient(f);
  assert.deepEqual(await c.call("work:view", { project: "agt_sage", tab: "browser", control: true }), { url: "/v1/x", ws: "/v1/ws?t=1", width: 1280, height: 800, expiresAt: 1 });
  assert.deepEqual(await c.call("work:wake", { project: "agt_sage" }), { ok: true });
  assert.equal(await c.call("other.cap", {}), 7);
});

test("every name the surface asks is mapped, to a capability that exists in the client", () => {
  assert.deepEqual(Object.keys(maps.get!).sort(), ["work.list", "work.state", "work.term"]);
  assert.deepEqual(Object.keys(maps.stream!), ["work.frames", "work.term.live"]);
  assert.deepEqual(Object.keys(maps.act!).sort(), ["work.close", "work.control", "work.new", "work.signin", "work.term.input", "work.wake"]);
});
