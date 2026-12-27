// What a Run read goes along to every step once an agent wrote one of them, so the step can ask who may see it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRunsHost } from "../src/seams/runs.ts";

type Link = { read?: { type: string; id: string; person: string }[] };
/** runs the step a person wrote, in a Run that read one file, and says what the step was handed */
async function handed(who: { wrote?: Record<string, object>; chosenBy?: object }): Promise<Link["read"]> {
  let seen: Link | undefined;
  const host = createRunsHost({
    call: async (name, input) => {
      if (name === "automations.run_plan")
        return {
          link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1", ...(who.chosenBy ? { chosenBy: who.chosenBy } : {}) },
          definition: { nodes: [{ id: "look", key: "files.get", input: {} }, { id: "post", key: "chat.post", input: {} }] },
          ...(who.wrote ? { wrote: who.wrote } : {}),
        };
      if (name === "runs.what_it_read") return [{ type: "file", id: "fil_shut" }];
      if (name === "steps-core.run_step") {
        // wherever the step is handed it: the test asks what arrives, not under which name
        const find = (v: unknown): Link | undefined => {
          if (!v || typeof v !== "object") return undefined;
          if (Array.isArray((v as Link).read)) return v as Link;
          return Object.values(v).map(find).find((x) => x !== undefined);
        };
        seen = find(input);
      }
      return name === "automations.child_links" ? [] : { output: {} };
    },
  });
  const r = (await host.resolve({ id: "run_1" }))!;
  await r.exec({ id: "post" }, { attempt: 1, key: "k", once: "run_1:post" } as never);
  return seen?.read;
}
const agent = { agentId: "agt_scout", person: "usr_noah", threadId: "thr_1" };
const file = [{ type: "file", id: "fil_shut", person: "usr_noah" }];

test("a step a person wrote is handed what the Run read when an agent wrote the step beside it", async () => {
  assert.deepEqual(await handed({ wrote: { look: agent } }), file);
});

test("so is every step of a Run that an agent started", async () => {
  assert.deepEqual(await handed({ chosenBy: agent }), file);
});

test("where a person wrote every step and started it, the person decides and nothing goes along", async () => {
  assert.equal(await handed({}), undefined);
});

test("what started the Run is noted before the step asks what the Run read", async () => {
  const calls: string[] = [];
  let noted: unknown;
  const host = createRunsHost({
    typeOf: (id: string) => (id.startsWith("fil_") ? "file" : undefined),
    call: async (name: string, input: unknown) => {
      calls.push(name);
      if (name === "runs.note_looked") noted = input;
      if (name === "automations.run_plan")
        return { link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1", chosenBy: agent, payload: { file: { fileId: "fil_start", name: "Offer" } } }, definition: { nodes: [{ id: "post", key: "chat.post", input: {} }] } };
      if (name === "runs.what_it_read") return [];
      return name === "automations.child_links" ? [] : { output: {} };
    },
  } as never);
  const r = (await host.resolve({ id: "run_1" }))!;
  await r.exec({ id: "post" }, { attempt: 1, key: "k", once: "run_1:post" } as never);
  assert.deepEqual(noted, { runId: "run_1", things: [{ type: "file", id: "fil_start" }] });
  assert.ok(calls.indexOf("runs.note_looked") < calls.indexOf("runs.what_it_read"), calls.join());
});
