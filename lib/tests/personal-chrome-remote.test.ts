// Two people, two device links, one Space: each person's agents reach that person's own computer and nobody else's (lib/personal-chrome-remote.ts). Shipped 1.0.0 picked the person by the first key
// of the Space, so the second person's agent drove the first person's Chrome.
import test from "node:test";
import assert from "node:assert/strict";
import { composePorts, createRemotePort } from "../personal-chrome-remote.ts";
import type { PersonalChrome } from "../personal-chrome.ts";

const SPACE = "spc_a";
const ask = { tool: "chrome_snapshot", args: {}, agent: { id: "agt_shared", name: "Shared" }, space: SPACE, timeoutMs: 1000 };

test("B's agent never reaches A's computer, whoever was found first, and a call naming no person goes nowhere", async () => {
  const sent: Array<{ node: string; person: unknown }> = [];
  const remote = createRemotePort({
    devices: (p) => [{ nodeId: `node_of_${p}`, person: p }],
    ask: async (node, kind, input) => {
      if (kind === "chrome.available") return true;
      sent.push({ node, person: (input as { person: unknown }).person });
      return { from: node };
    },
  });
  const never: PersonalChrome = { ...remote.port, available: async () => false };
  const port = composePorts(never, remote.port);
  // A is found first, then B
  assert.equal(await port.available({ space: SPACE, person: "usr_a" }), true);
  assert.equal(await port.available({ space: SPACE, person: "usr_b" }), true);
  assert.deepEqual(await port.call({ ...ask, person: "usr_b" }), { from: "node_of_usr_b" });
  assert.deepEqual(await port.call({ ...ask, person: "usr_a" }), { from: "node_of_usr_a" });
  assert.deepEqual(sent, [
    { node: "node_of_usr_b", person: "usr_b" },
    { node: "node_of_usr_a", person: "usr_a" },
  ]);
  await assert.rejects(port.call(ask), (e: { code?: string }) => e.code === "offline", "no person named");
  await assert.rejects(port.call({ ...ask, person: "usr_c" }), (e: { code?: string }) => e.code === "offline", "a person never found");
  await assert.rejects(remote.port.call(ask), (e: { code?: string }) => e.code === "offline", "the link route alone also refuses");
  assert.equal(sent.length, 2, "nothing else was sent to any computer");
});

test("one person, one device link: their agent still works for them end to end, and what their computer reports reaches them", async () => {
  const sent: string[] = [];
  const remote = createRemotePort({
    devices: (p) => (p === "usr_a" ? [{ nodeId: "node_a", person: p }] : []),
    ask: async (node, kind) => {
      sent.push(`${node}:${kind}`);
      return kind === "chrome.available" ? true : kind === "chrome.call" ? { ok: true, heldId: "hld_1" } : true;
    },
  });
  const never: PersonalChrome = { ...remote.port, available: async () => false, drop: () => undefined };
  const port = composePorts(never, remote.port);
  assert.equal(await port.available({ space: SPACE, person: "usr_a" }), true);
  assert.deepEqual(await port.call({ ...ask, person: "usr_a" }), { ok: true, heldId: "hld_1" });
  remote.onEvent({ nodeId: "node_a", person: "usr_a" }, { event: "held", id: "hld_1", agent: "agt_shared", kind: "send", card: { to: "x@y.test" } });
  assert.equal((await port.held("hld_1"))!.card!["to"], "x@y.test");
  port.drop("hld_1");
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(sent, ["node_a:chrome.available", "node_a:chrome.call", "node_a:chrome.drop"]);
  assert.equal(await port.available({ space: SPACE, person: "usr_b" }), false, "someone with no computer linked has no route");
});
