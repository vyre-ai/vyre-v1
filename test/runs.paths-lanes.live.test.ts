import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, seededDir, waitFor } from "./memory-live-kit.ts";
import { removeStep } from "../ui/src/v2/run/step-graph.ts";
type Reply = { runId: string; status?: string; run?: { status: string }; automation: { id: string }; steps: { step?: string; stepId?: string; nodeId?: string }[] };

test("a path of an automation never runs the steps of another path", { timeout: 170_000 }, async () => {
  const d = await boot(seededDir());
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<Reply> => {
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 600)}`);
      return r.data as Reply;
    };
    const step = (id: string, extra: object = {}) => ({ id, key: "transform", input: { value: { a: 1 }, mapping: { b: "a" } }, ...extra });
    const def = (split: object, ...rest: object[]) => ({ triggers: [{ key: "button" }], start: ["split"], nodes: [split, ...rest] });
    const paths = (yes: string, extra: object = {}) => ({ id: "split", key: "paths", input: { paths: [{ name: "Yes", when: yes }, { name: "No", when: "true" }] }, branches: [{ label: "Yes", to: "a" }, { label: "No", to: "b" }], ...extra });
    const iff = { id: "split", key: "if", input: { condition: "true" }, branches: [{ label: "then", to: "a" }, { label: "else", to: "b" }] };
    const ran = async (name: string, definition: object): Promise<string> => {
      const made = await ok("automations.create", { name, definition, idempotencyKey: `pl-${name}` });
      const id = made.automation.id;
      await ok("automations.set_enabled", { automationId: id, enabled: true, idempotencyKey: `on-${name}` });
      const { runId } = await ok("automations.run", { automationId: id, trigger: "button", idempotencyKey: `run-${name}` });
      await waitFor(async () => ((r) => (["succeeded", "failed", "stopped"].includes(r.status ?? r.run?.status) ? r : null))(await ok("runs.get", { runId })));
      return (await ok("runs.steps", { runId })).steps.map((s) => s.step ?? s.stepId ?? s.nodeId).join(",");
    };
    assert.equal(await ran("if true", def(iff, step("a"), step("b"))), "split,a", "if: the then path only");
    assert.equal(await ran("paths yes", def(paths("true"), step("a"), step("b"))), "split,a", "paths: the Yes path only");
    assert.equal(await ran("paths no", def(paths("false"), step("a"), step("b"))), "split,b");
    assert.equal(await ran("yes removed", removeStep(def(paths("true"), step("a"), step("b")), "a")), "split", "a Yes path with no steps left does nothing");
    const bad = { id: "a", key: "transform", input: { value: { a: 1 }, mapping: { b: "no.such(" } }, onError: { mode: "continue" } };
    assert.equal(await ran("goes on after a failure", def(iff, bad, step("b"))), "split,a", "a path step that fails and goes on ends its path");
    const joined = def(paths("true", { next: ["c"] }), step("a", { next: ["c"] }), step("b", { next: ["c"] }), step("c"));
    assert.equal(await ran("joined", joined), "split,a,c", "paths that come together still do");
    assert.equal(await ran("gone path then on", removeStep(structuredClone(joined), "a")), "split,c");
  } finally {
    clearInterval(pumping);
    await d.stop();
  }
});
