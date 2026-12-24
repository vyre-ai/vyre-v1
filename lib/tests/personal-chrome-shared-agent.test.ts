// A shared agent works for two people in two Chromes: what one person's Chrome reported (a held card, a picture of the agent's tab, its plan) is never shown to the other, on every route, and the
// buttons on a card (Don't send, Take over, Watch) reach only the Chrome of the person who pressed them.
import test from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent, ChromeBridge } from "../chrome-bridge.ts";
import { composePorts, createRemotePort } from "../personal-chrome-remote.ts";
import { createBridgePort } from "../personal-chrome-bridge.ts";
import { createSocketRoute } from "../personal-chrome-socket.ts";

const SPACE = "spc_a";
const AGENT = "agt_shared";
const tick = () => new Promise((r) => setImmediate(r));
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await tick();
};

function fakeBridge(label: string, log: string[]) {
  return {
    connected: 1,
    opened: { spaces: [SPACE], mode: "personal" as const },
    async callTool(c: { tool: string }) {
      log.push(`${label}:call:${c.tool}`);
      return { ok: true, from: label };
    },
    dropHeld(id: string) {
      log.push(`${label}:drop:${id}`);
      return 1;
    },
    jobDone() {
      log.push(`${label}:done`);
      return 1;
    },
    takeOver(id: string) {
      log.push(`${label}:takeover:${id}`);
    },
    watch(id: string) {
      log.push(`${label}:watch:${id}`);
    },
  } as unknown as ChromeBridge;
}
const held = (id: string, to: string): AgentEvent => ({ event: "held", id, agent: AGENT, kind: "send", summary: `to ${to}`, card: { to } }) as AgentEvent;
const frame = (site: string): AgentEvent => ({ event: "frame", agent: AGENT, site, thumb: `data:${site}` }) as AgentEvent;
const plan = (goal: string): AgentEvent => ({ event: "plan", agent: AGENT, goal, steps: ["one"], done: 0 }) as AgentEvent;

test("socket route: one shared agent, two people, two Chromes: each person sees only their own card, picture and plan, and their buttons reach only their own Chrome", async () => {
  const log: string[] = [];
  const bridges: Record<string, ChromeBridge> = { usr_a: fakeBridge("A", log), usr_b: fakeBridge("B", log) };
  const route = createSocketRoute({
    bridgeOf: (p) => bridges[p] ?? null,
    sessionOf: (p) => (bridges[p] ? { person: p, space: SPACE } : null),
    agentName: async (id) => id,
  });
  route.onEvent({ person: "usr_a" }, held("hld_1", "a@x.test"));
  route.onEvent({ person: "usr_a" }, frame("a.test"));
  route.onEvent({ person: "usr_a" }, plan("A's goal"));
  route.onEvent({ person: "usr_b" }, held("hld_2", "b@x.test"));
  route.onEvent({ person: "usr_b" }, frame("b.test"));
  route.onEvent({ person: "usr_b" }, plan("B's goal"));
  await tick();
  assert.equal((await route.port.held("hld_1", "usr_a"))!.card!["to"], "a@x.test");
  assert.equal(await route.port.held("hld_1", "usr_b"), null, "B never sees A's card");
  assert.equal(await route.port.held("hld_2", "usr_a"), null);
  assert.equal(route.port.frame(AGENT, "usr_a")!.site, "a.test");
  assert.equal(route.port.frame(AGENT, "usr_b")!.site, "b.test");
  assert.equal(route.port.plan(AGENT, "usr_a")!.goal, "A's goal");
  assert.equal(route.port.plan(AGENT, "usr_b")!.goal, "B's goal");
  assert.equal(route.port.frame(AGENT, "usr_nobody"), null);
  // B presses Don't send, Take over and Watch: only B's Chrome hears, and B cannot drop A's card
  route.port.drop("hld_1", "usr_b");
  route.port.drop("hld_2", "usr_b");
  route.port.takeOver(AGENT, "usr_b");
  route.port.watch(AGENT, "usr_b");
  await settle();
  // everything B pressed went to B's own extension (which does not hold A's card and ignores the id); A's Chrome heard nothing
  assert.deepEqual([...log].sort(), ["B:drop:hld_1", "B:drop:hld_2", "B:takeover:agt_shared", "B:watch:agt_shared"]);
  assert.equal(log.some((l) => l.startsWith("A:")), false, "A's Chrome heard nothing");
});

test("desktop bridge: what the extension says is kept under the person it is signed in as, and another person's agent gets nothing and cannot call it", async () => {
  const log: string[] = [];
  const bridge = fakeBridge("D", log);
  const { port, onEvent } = createBridgePort({ bridge, whoami: async () => ({ person: "usr_a", spaceId: SPACE }), agentName: async (id) => id });
  onEvent(held("hld_1", "a@x.test"));
  onEvent(frame("a.test"));
  onEvent(plan("A's goal"));
  await tick();
  assert.equal((await port.held("hld_1", "usr_a"))!.card!["to"], "a@x.test");
  assert.equal(await port.held("hld_1", "usr_b"), null);
  assert.equal(port.frame(AGENT, "usr_a")!.site, "a.test");
  assert.equal(port.frame(AGENT, "usr_b"), null);
  assert.equal(port.plan(AGENT, "usr_b"), null);
  port.drop("hld_1", "usr_b");
  port.takeOver(AGENT, "usr_b");
  port.watch(AGENT, "usr_b");
  await settle();
  assert.deepEqual(log, [], "B's buttons did nothing to A's Chrome");
  const ask = { tool: "chrome_snapshot", args: {}, agent: { id: AGENT, name: "x" }, space: SPACE, timeoutMs: 1000 };
  await assert.rejects(port.call({ ...ask, person: "usr_b" }), (e: { code?: string }) => e.code === "offline", "B's agent cannot drive the Chrome A is signed in to");
  await assert.rejects(port.call(ask), (e: { code?: string }) => e.code === "offline", "a call that names no one is not served");
  assert.deepEqual(await port.call({ ...ask, person: "usr_a" }), { ok: true, from: "D" });
  port.drop("hld_1", "usr_a");
  await settle();
  assert.deepEqual(log, ["D:call:chrome_snapshot", "D:drop:hld_1"]);
});

test("device link: two people's computers report the same shared agent, and each person is shown their own and can act on their own computer only", async () => {
  const asked: string[] = [];
  const remote = createRemotePort({
    devices: (p) => [{ nodeId: `node_${p}`, person: p }],
    ask: async (node, kind, input) => {
      asked.push(`${node}:${kind}:${(input as { person?: string }).person ?? ""}`);
      return true;
    },
  });
  remote.onEvent({ nodeId: "node_usr_a", person: "usr_a" }, held("hld_1", "a@x.test"));
  remote.onEvent({ nodeId: "node_usr_a", person: "usr_a" }, frame("a.test"));
  remote.onEvent({ nodeId: "node_usr_b", person: "usr_b" }, held("hld_2", "b@x.test"));
  remote.onEvent({ nodeId: "node_usr_b", person: "usr_b" }, frame("b.test"));
  assert.equal(remote.port.frame(AGENT, "usr_a")!.site, "a.test");
  assert.equal(remote.port.frame(AGENT, "usr_b")!.site, "b.test");
  assert.equal(await remote.port.held("hld_2", "usr_a"), null);
  remote.port.takeOver(AGENT, "usr_b");
  remote.port.drop("hld_1", "usr_b");
  await tick();
  assert.deepEqual(asked, ["node_usr_b:chrome.takeover:usr_b"], "B's button reached B's computer, and B could not drop A's card");
});

test("composed: the routes are asked in order, per person, and a lookup for one person never returns another's", async () => {
  const desktop = createBridgePort({ bridge: fakeBridge("D", []), whoami: async () => ({ person: "usr_a", spaceId: SPACE }), agentName: async (id) => id });
  const bridgeB = fakeBridge("B", []);
  const sock = createSocketRoute({ bridgeOf: (p) => (p === "usr_b" ? bridgeB : null), sessionOf: (p) => (p === "usr_b" ? { person: p, space: SPACE } : null), agentName: async (id) => id });
  const remote = createRemotePort({ devices: () => [], ask: async () => false });
  const port = composePorts(desktop.port, remote.port, sock.port);
  desktop.onEvent(frame("a.test"));
  sock.onEvent({ person: "usr_b" }, frame("b.test"));
  await tick();
  assert.equal(port.frame(AGENT, "usr_a")!.site, "a.test");
  assert.equal(port.frame(AGENT, "usr_b")!.site, "b.test");
  assert.equal(port.frame(AGENT, "usr_c"), null);
  // a person whose route went away loses it: no stale route serves a later call
  const ask = { tool: "chrome_snapshot", args: {}, agent: { id: AGENT, name: "x" }, space: SPACE, timeoutMs: 1000 };
  assert.equal(await port.available({ space: SPACE, person: "usr_a" }), true);
  assert.deepEqual(await port.call({ ...ask, person: "usr_a" }), { ok: true, from: "D" });
  desktop.port.available = async () => false; // the extension is closed to agents
  assert.equal(await port.available({ space: SPACE, person: "usr_a" }), false);
  await assert.rejects(port.call({ ...ask, person: "usr_a" }), (e: { code?: string }) => e.code === "offline");
});

test("a finished job reaches every Chrome the agent worked in, over each route, once", async () => {
  const log: string[] = [];
  const desktop = createBridgePort({ bridge: fakeBridge("D", log), whoami: async () => ({ person: "usr_a", spaceId: SPACE }), agentName: async (id) => id });
  const bridgeB = fakeBridge("B", log);
  const sock = createSocketRoute({ bridgeOf: (p) => (p === "usr_b" ? bridgeB : null), sessionOf: (p) => (p === "usr_b" ? { person: p, space: SPACE } : null), agentName: async (id) => id });
  const asked: string[] = [];
  const remote = createRemotePort({
    devices: (p) => (p === "usr_c" ? [{ nodeId: "node_c", person: p }] : []),
    ask: async (node, kind) => {
      asked.push(`${node}:${kind}`);
      return true;
    },
  });
  const port = composePorts(desktop.port, remote.port, sock.port);
  const snap = { tool: "chrome_snapshot", args: {}, agent: { id: AGENT, name: "Scout" }, space: SPACE, timeoutMs: 1_000 };
  for (const person of ["usr_b", "usr_c"]) {
    await port.available({ space: SPACE, person });
    await port.call({ ...snap, person });
  }
  log.length = 0;
  asked.length = 0;
  port.jobDone(AGENT);
  await tick();
  assert.deepEqual(log.sort(), ["B:done", "D:done"]);
  assert.deepEqual(asked, ["node_c:chrome.done"]);
  port.jobDone(AGENT);
  await tick();
  assert.deepEqual(asked, ["node_c:chrome.done"], "a computer is told once per job");
});
