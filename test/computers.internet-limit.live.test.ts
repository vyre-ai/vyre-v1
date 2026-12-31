// On a booted daemon: saving the Space's internet limit puts an agent computer that is already awake to sleep. The computer is the scripted machine; the setting, its event and the module are live.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { bindHost } from "../modules/computers/projections.ts";
import { fakeHost } from "../modules/computers/fixtures/fake-host.ts";

test("computers live: limiting the internet stops the computer that is awake", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    bindHost(fakeHost().host);
    const agent = await newAgent(d, "Desk");
    const ok = async (cap: string, input: Record<string, unknown>): Promise<{ computer: { computerId: string } }> => {
      const r = await call(d, cap, { idempotencyKey: `il-${cap}`, ...input });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data as { computer: { computerId: string } };
    };
    const computerId = (await ok("computers.provision", { agentId: agent.id })).computer.computerId;
    await ok("computers.wake", { computerId });
    const state = async (): Promise<string> => (await call(d, "computers.get", { computerId })).data.computer.state as string;
    assert.equal(await state(), "working");
    await ok("settings.set_space", { key: "engine.egress", value: { mode: "list", hosts: ["example.com"] } });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await state()) === "asleep" ? true : null;
    });
  } finally {
    await d.stop();
    bindHost(null);
  }
});
