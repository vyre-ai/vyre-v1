// Two people on the device link in one Space: each one's agents reach that person's own computer and nobody else's (lib/personal-chrome-remote.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { createRemotePort } from "../personal-chrome-remote.ts";

const SPACE = "spc_a";
const ask = { tool: "chrome_snapshot", args: {}, agent: { id: "agt_x", name: "x" }, space: SPACE, timeoutMs: 1000 };

test("with two people linked in one Space, a call goes to the computer that answered for ITS person, whichever answered last; a call naming no person goes nowhere", async () => {
  const asked: string[] = [];
  const r = createRemotePort({
    devices: (p) => [{ nodeId: `node_${p}`, person: p }],
    ask: async (node, kind, input) => {
      asked.push(`${node}:${kind}`);
      if (kind === "chrome.available") return true;
      return { from: node, forPerson: (input as { person: string }).person };
    },
  });
  assert.equal(await r.port.available({ space: SPACE, person: "usr_dana" }), true);
  assert.equal(await r.port.available({ space: SPACE, person: "usr_omar" }), true);
  // Omar was the last to be found, and Dana's agent must still reach Dana's computer
  assert.deepEqual(await r.port.call({ ...ask, person: "usr_dana" }), { from: "node_usr_dana", forPerson: "usr_dana" });
  assert.deepEqual(await r.port.call({ ...ask, person: "usr_omar" }), { from: "node_usr_omar", forPerson: "usr_omar" });
  await assert.rejects(r.port.call(ask), (e: { code?: string }) => e.code === "offline", "no person named: not guessed");
  await assert.rejects(r.port.call({ ...ask, person: "usr_zed" }), (e: { code?: string }) => e.code === "offline", "a person not found here");
  assert.deepEqual(asked.filter((a) => a.endsWith("chrome.call")), ["node_usr_dana:chrome.call", "node_usr_omar:chrome.call"]);
});
