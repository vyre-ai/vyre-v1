// A person's standing yes on an automation is for what that person wrote. When an agent changes the automation the yes is gone at once: nobody is asked first, and no later save by a person brings it back
// for the step the agent wrote.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, say, seededDir } from "./memory-live-kit.ts";

const mail = (id: string, to: string, subject: string) => ({ id, key: "send_email", input: { to: [to], subject, text: "Hi" } });
const def = (to: string, second: string) => ({
  triggers: [{ key: "manual" }],
  nodes: [mail("reply", to, "Thanks"), mail("note", "lee@acme.test", second)],
});

/** A Vyre of its own, and what the Gate holds as a standing yes for an automation. */
async function started(t: TestContext) {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const r = await call(d, cap, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data as Record<string, unknown>;
  };
  const rows = (sql: string, ...a: string[]): Record<string, unknown>[] => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(`${dir}/${f}`, { readOnly: true });
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gate_grants'").get()) return db.prepare(sql).all(...a) as Record<string, unknown>[];
      } finally {
        db.close();
      }
    }
    throw new Error("the Gate's tables were not found");
  };
  const yeses = (id: string): string[] =>
    rows("SELECT step_id, target FROM gate_grants WHERE kind = 'standing' AND subject_id = ? ORDER BY step_id, target", id).map((r) => `${String(r["step_id"])} ${String(r["target"])}`);
  return { d, ok, rows, yeses };
}

test("an agent's change to an automation takes the standing yes away, asks nothing, and a person's next save does not bring it back", { timeout: 180_000 }, async (t) => {
  const { d, ok, rows, yeses } = await started(t);
  await connect(d);
  const agent = await newAgent(d, "Thank-you helper");
  // the person writes a reply to whoever wrote in: that step may reach anybody it works out
  const made = await ok("automations.create", { name: "Thank them", definition: def("{{ trigger.input }}", "One"), idempotencyKey: "sy-make" });
  const automationId = (made["automation"] as { id: string }).id;
  assert.deepEqual(yeses(automationId), ["note lee@acme.test", "reply *"]);
  await ok("access.share", { resource: { type: "automation", id: automationId }, subject: { kind: "agent", id: agent.id }, level: "edit", idempotencyKey: "sy-share" });

  const { threadId, reply } = await say(d, agent.id, `TOOL automations_update ${JSON.stringify({ automationId, definition: def("eve@fox.test", "One") })}`, "sy-agent");
  assert.match(reply, /TOOL RESULT ok/);
  assert.deepEqual(yeses(automationId), [], "the agent's save leaves the automation with no yes");

  await ok("automations.update", { automationId, definition: def("eve@fox.test", "Two") });
  assert.deepEqual(yeses(automationId), ["note lee@acme.test"], "the person wrote the note, not the mail to eve");
  assert.deepEqual(rows("SELECT cap_name FROM gate_holds WHERE thread_id = ?", threadId), [], "nobody is asked for a yes that is only taken away");
});

test("Accept, Restore and Make live by a person do not make an agent's step theirs: it reaches the receivers it names, nobody it works out", { timeout: 300_000 }, async (t) => {
  const { d, ok, yeses } = await started(t);
  await connect(d);
  const agent = await newAgent(d, "Thank-you helper");
  const start = async (name: string, definition: unknown): Promise<string> => {
    const { automation } = (await ok("automations.create", { name, definition, idempotencyKey: `ab-make-${name}` })) as { automation: { id: string } };
    await ok("access.share", { resource: { type: "automation", id: automation.id }, subject: { kind: "agent", id: agent.id }, level: "edit", idempotencyKey: `ab-share-${name}` });
    return automation.id;
  };
  const byAgent = async (tool: string, input: Record<string, unknown>, key: string): Promise<void> => {
    const { reply } = await say(d, agent.id, `TOOL ${tool} ${JSON.stringify(input)}`, key);
    assert.match(reply, /TOOL RESULT ok/, tool);
  };
  const OPEN = "{{ trigger.input }}";
  // the agent's step names one receiver and works out another
  const both = { triggers: [{ key: "manual" }], nodes: [{ id: "reply", key: "send_email", input: { to: ["sam@acme.test", OPEN], subject: "Thanks", text: "Hi" } }, mail("note", "lee@acme.test", "One")] };

  const accept = await start("Accept", def("sam@acme.test", "One"));
  await byAgent("automations_draft_propose", { automationId: accept, definition: both, summary: "Thanks whoever wrote in" }, "ab-propose");
  await ok("automations.proposal.accept", { automationId: accept });
  assert.deepEqual(yeses(accept), ["note lee@acme.test", "reply sam@acme.test"], "Accept");

  const restore = await start("Restore", def("sam@acme.test", "One"));
  await byAgent("automations_update", { automationId: restore, definition: both }, "ab-update");
  await ok("automations.update", { automationId: restore, definition: def("sam@acme.test", "Two") });
  const { versions } = (await ok("automations.versions", { automationId: restore })) as { versions: { versionId: string; n: number; authors: { stepId: string; by: string; person: boolean }[] }[] };
  const agents = versions.find((v) => v.n === 2)!;
  assert.deepEqual(agents.authors.map((a) => [a.stepId, a.by === agent.id, a.person]), [["reply", true, false], ["note", false, true]], "the page can say who wrote each step");
  await ok("automations.restore_version", { automationId: restore, versionId: agents.versionId });
  assert.deepEqual(yeses(restore).filter((y) => y.startsWith("reply")), ["reply sam@acme.test"], "Restore");

  // a request to a web address: it can be turned on without a mailbox
  const web = (url: string, body: string) => ({ triggers: [{ key: "manual" }], nodes: [{ id: "post", key: "http_request", input: { method: "POST", url, body } }] });
  const live = await start("Live", web("https://api.acme.test/hook", "One"));
  await ok("automations.set_enabled", { automationId: live, enabled: true });
  assert.deepEqual(yeses(live), ["post api.acme.test"]);
  await byAgent("automations_draft_save", { automationId: live, definition: web(`https://${OPEN}/hook`, "One"), expectedVersion: 1 }, "ab-draft");
  await ok("automations.make_live", { automationId: live });
  assert.deepEqual(yeses(live), [], "Make live");

  // the person changes only the text: the address is still the one the agent works out
  await ok("automations.draft.save", { automationId: live, definition: web(`https://${OPEN}/hook`, "Two"), expectedVersion: 2 });
  await ok("automations.make_live", { automationId: live });
  assert.deepEqual(yeses(live), [], "an agent's address stays the agent's when a person changes the text beside it");

  // the person writes the address too: now the step is theirs
  await ok("automations.draft.save", { automationId: live, definition: web("https://{{ trigger.input.site }}/hook", "Two"), expectedVersion: 3 });
  await ok("automations.make_live", { automationId: live });
  assert.deepEqual(yeses(live), ["post *"], "a step the person wrote reaches whoever it works out");
});
