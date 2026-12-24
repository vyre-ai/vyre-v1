// An agent connected from outside starts an automation of its person and reads that run. Another person, and that person's agent, are told there is no such run.
import test from "node:test";
import assert from "node:assert/strict";
import { ok, outsideAgent, sha12, save, teamRig, tool, waitFor } from "./support/vault-matrix.ts";

test(
  "an outside agent reads the run it started; another person's agent is told it does not exist, like one that never was",
  { timeout: 60_000 },
  async () => {
    const rig = await teamRig({ froms: ["desktop"] });
    try {
      const { d } = rig;
      const token = rig.people.member!.tokens.desktop!;
      const { saved } = await save(rig, { token }, "own-run", "mine", {});
      assert.ok(saved);
      const made = await ok(d, token, "automations.create", {
        name: "Key check",
        definition: {
          triggers: [{ key: "manual" }],
          nodes: [{ id: "n1", key: "ai", input: { prompt: "keycheck" }, ai: { keyId: saved.ai.handle } }],
          start: ["n1"],
        },
      });
      const automationId = made.automation.id as string;
      await ok(d, token, "automations.set_enabled", { automationId, enabled: true });
      const mine = await outsideAgent(d, token, false);
      const started = await tool(mine.c, "automations_run", { automationId, idempotencyKey: "own-run-1" });
      assert.equal(started.isError, false, started.text);
      const runId = started.data.runId as string;
      assert.match(String(runId), /^run_/, started.text);
      const run = await waitFor(
        async () => {
          await d.hooks?.pump?.();
          const r = await tool(mine.c, "runs_get", { runId });
          assert.equal(r.isError, false, r.text);
          return ["succeeded", "failed", "cancelled", "waiting"].includes(r.data.run.status) ? r.data.run : null;
        },
        20_000,
        "the run",
      );
      assert.equal(run.status, "succeeded", JSON.stringify(run));
      const io = await ok(d, token, "runs.step_io", { runId, step: "n1" });
      assert.match(String(io.output?.text), new RegExp(`key=${sha12(saved.ai.value)}`));

      const other = await outsideAgent(d, rig.peer!.tokens.desktop!, false);
      const refused = await tool(other.c, "runs_get", { runId });
      const never = await tool(other.c, "runs_get", { runId: "run_0000000000000000000000000000000a" });
      assert.equal(refused.isError, true, refused.text);
      assert.equal(
        refused.text.replaceAll(runId, "ID"),
        never.text.replaceAll("run_0000000000000000000000000000000a", "ID"),
      );
    } finally {
      await rig.stop();
    }
  },
);
