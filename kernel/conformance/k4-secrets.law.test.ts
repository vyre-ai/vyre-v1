// @nocache  (reads files and modules outside its import closure)
// K4. A model never holds a secret. Nor does an agent's process. The test the design names: a key planted in the Vault cannot be found in any model
// request, log or process environment.
// Held today: a key does not reach a log line or an error an agent reads (the door scrubs by the process's current secrets; the terminal scrubs output).
// Not held today: the terminal fills a Vault value into the command's environment (modules/terminal/handlers/sessions.ts `env[name] = ...` then the fill), so the
// agent's process holds the key while the command runs. Slice 7 puts the key on the wire at the network edge instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { agentSeed, AGENT, cap, createDoor, grant, OWNER, people } from "../../testkit/src/sim/door.ts";
import { gap } from "./known-gap.ts";
import { reach } from "./reach.ts";

const KEY = "sk-live-PLANTED-0123456789abcdef";

test("K4: a key a handler trips over does not reach the log or the error the agent reads", async () => {
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const door = createDoor({
    clock: createTestClock(),
    snap,
    secrets: () => [KEY],
    caps: [cap("vendor.call", { effects: "read", idempotency: "natural" })],
    handlers: {
      "vendor.call": () => {
        throw new Error(`upstream said 401 for Authorization: Bearer ${KEY}`);
      },
    },
  });
  let said = "";
  try {
    await door.invoke("vendor.call", {}, agentSeed(OWNER));
  } catch (e) {
    said = JSON.stringify(e) + String((e as Error).message) + String((e as Error).stack);
  }
  assert.ok(said.length > 0, "the call failed");
  assert.equal(said.includes(KEY), false, "not in the error");
  assert.equal(door.logged().includes(KEY), false, "not in the log");
});

gap(
  "K4: a key planted in the Vault is not in the environment of the process an agent's command runs in",
  "slice 7 (keys at the edge)",
  "modules/terminal fills the Vault value into the command's environment for the length of the command; only the screen and the record are scrubbed",
  async () => {
    const h = await reach("modules/terminal/fixtures/harness.ts");
    const p = await reach("modules/terminal/projections.ts");
    const impl = await reach("modules/terminal/impl.ts");
    h.reset();
    const hn = h.harness();
    const host = h.fakeHost({});
    p.bindHost(host.host);
    p.bindValues(h.fakeValues({ "#Dana_Api.key": KEY }));
    const agent = hn.as({ kind: "agent", id: "agt_intake" }, "usr_dana");
    await impl.handlers["terminal.run"](agent, { command: "curl -H 'Authorization: #Dana_Api.key' https://api.example.com", idempotencyKey: "k4-1" });
    const sent = host.calls.at(-1)?.args as { command: string; env?: Record<string, string> };
    assert.equal(sent.command.includes(KEY), false, "the line holds no value (held today)");
    assert.equal(Object.values(sent.env ?? {}).includes(KEY), false, "the process environment holds no value (not held today)");
  },
);
