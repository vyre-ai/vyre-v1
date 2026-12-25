// "Make a table for our leads" in a normal chat, on a running Vyre: the agent has the tool, one card asks the person, and nothing is made before the press. The model is a stand-in, everything else is real.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped, me } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Row = Record<string, unknown>;
type Hold = { id: string; taskId: string; act: string } & Row;
const rowsOf = (d: Daemon, sql: string, ...a: unknown[]): Row[] => (d as unknown as { db: { all(sql: string, ...a: unknown[]): Row[] } }).db.all(sql, ...a);
const leads = (more: Row = {}): Row => ({
  ops: [
    {
      op: "type.create",
      type: "lead",
      def: {
        title: "Lead",
        plural: "Leads",
        icon: "users",
        titleField: "name",
        fields: [
          { key: "name", type: "text", title: "Name", required: true },
          { key: "email", type: "email", title: "Email" },
          { key: "phone", type: "phone", title: "Phone" },
        ],
        ...more,
      },
    },
  ],
});
const start = async (d: Daemon, who: Who, agent: string, mode?: string): Promise<string> => {
  const { threadId } = (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [agent] })).thread;
  if (mode) await ok(d, who.token, "threads.set_mode", { threadId, mode });
  return threadId;
};
const write = async (d: Daemon, who: Who, agent: string, threadId: string, body = "create a new table for our leads"): Promise<void> => {
  await ok(d, who.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agent }] });
};
const ended = (d: Daemon, threadId: string): Promise<Row> =>
  pumped(d, "the answer to end", async () => {
    const t = rowsOf(d, "SELECT state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(String(t["state"])) ? t : null;
  }).catch((e: unknown) => {
    throw new Error(`the turns stand at ${JSON.stringify(rowsOf(d, "SELECT state, error, started_at FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId))}`, { cause: e });
  });
const holds = async (d: Daemon, who: Who): Promise<Hold[]> => ((await ok(d, who.token, "gate.holds.list", { states: ["held"] })) as unknown as { holds: Hold[] }).holds;
/** What the tool answered, as the model was given it. */
type Sent = { messages?: { role?: string; content?: unknown }[]; tools?: unknown[] };
const answered = (requests: readonly string[]): string => {
  const said = requests.flatMap((r) => ((JSON.parse(r) as Sent).messages ?? []).filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content)));
  assert.ok(said.length > 0, "the model was given the answer of its call");
  return said.at(-1)!;
};
/** The card, or what the tool answered instead of one. */
const cardOf = (d: Daemon, who: Who, requests: readonly string[]): Promise<Hold[]> =>
  pumped(d, "the card", async () => {
    const h = await holds(d, who);
    return h.length > 0 ? h : null;
  }).catch((e: unknown) => {
    throw new Error(`no card; the tool answered ${answered(requests).slice(0, 900)}`, { cause: e });
  });
const types = async (d: Daemon, who: Who): Promise<string[]> => ((await ok(d, who.token, "schema.types.list", { limit: 500 })) as unknown as { types: { key: string }[] }).types.map((t) => t.key);

for (const mode of ["ask", "auto"])
  test(`a chat set to ${mode}: the tool is offered from the start, one card asks, and the press makes the table`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner, lead, model) => {
      const threadId = await start(d, owner, lead, mode);
      model.script.push({ tool: { name: "schema_apply", args: leads() } }, { text: "Leads is ready to add." });
      await write(d, owner, lead, threadId);
      const [card, ...more] = await cardOf(d, owner, model.requests);
      assert.ok(model.requests.some((r) => ((JSON.parse(r) as Sent).tools ?? []).some((t) => JSON.stringify(t).includes('"name":"schema_apply"'))), "listed without a search");
      assert.equal(more.length, 0, "one card");
      const { task } = (await ok(d, owner.token, "tasks.get", { taskId: card!.taskId })) as unknown as { task: { title: string } };
      assert.match(task.title, /add the table Leads with Name, Email and Phone/i, "the card says the table and its columns");
      assert.ok(!(await types(d, owner)).includes("lead"), "nothing is made before the press");
      await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "approve" });
      await pumped(d, "the table", async () => ((await types(d, owner)).includes("lead") ? true : null));
      await ended(d, threadId);
    }),
  );

test("a member who may not make tables gets no card, and the agent is told it is a missing right", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, _lead, model) => {
    const mia = await me(d, "member mia", (await join(d, as(d, owner.token), "Member", "mia", "Mia")).token);
    const agent = (await ok(d, owner.token, "agents.create", { name: "Front desk", role: "Helps." })).agent.agentId;
    await ok(d, owner.token, "access.share", { resource: { type: "agent", id: agent }, subject: { kind: "person", id: mia.id }, level: "use" });
    const threadId = await start(d, mia, agent);
    model.script.push({ tool: { name: "schema_apply", args: leads() } }, { text: "You need somebody else for this." });
    await write(d, mia, agent, threadId);
    await ended(d, threadId);
    assert.equal(model.script.length, 0, "the agent did try");
    const told = answered(model.requests);
    assert.match(told, /permission\.|not allowed|right/i, told);
    assert.doesNotMatch(told, /engineer/, told);
    assert.deepEqual(await holds(d, owner), []);
    assert.ok(!(await types(d, owner)).includes("lead"));
  }),
);

test("a table that is there already is refused before anybody is asked", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    await ok(d, owner.token, "schema.apply", leads());
    const threadId = await start(d, owner, lead);
    model.script.push({ tool: { name: "schema_apply", args: leads() } }, { text: "Leads is there already." });
    await write(d, owner, lead, threadId);
    await pumped(d, "a card or an end", async () => ((await holds(d, owner)).length > 0 || model.script.length === 0 ? true : null));
    await ended(d, threadId);
    assert.deepEqual(await holds(d, owner), [], "no card that can only fail");
    assert.match(answered(model.requests), /already exists/);
  }),
);

test("a card that is dismissed makes nothing", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const threadId = await start(d, owner, lead);
    model.script.push({ tool: { name: "schema_apply", args: leads() } }, { text: "Fine, no table." });
    await write(d, owner, lead, threadId);
    const [card] = await cardOf(d, owner, model.requests);
    await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "reject", note: "Not now." });
    await ended(d, threadId);
    assert.deepEqual(await holds(d, owner), []);
    assert.ok(!(await types(d, owner)).includes("lead"));
  }),
);

test("a delete says the name people know, not the one the agent sent, and five at once are not asked at all", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    await ok(d, owner.token, "schema.apply", leads({ plural: "Customers" }));
    const more = ["a1", "a2", "a3", "a4", "a5"];
    await ok(d, owner.token, "schema.apply", { ops: more.map((field) => ({ op: "field.add", type: "lead", field, def: { type: "text", title: field } })) });
    const threadId = await start(d, owner, lead);
    model.script.push(
      { tool: { name: "schema_apply", args: { ops: more.map((field) => ({ op: "field.drop", type: "lead", field })), confirm: more.map((field) => `field.drop:lead.${field}`) } } },
      { tool: { name: "schema_apply", args: { ops: [{ op: "field.drop", type: "lead", field: "phone", def: { title: "Old test column" } }], confirm: ["field.drop:lead.phone"] } } },
      { text: "Asked." },
    );
    await write(d, owner, lead, threadId, "tidy the table");
    const [card, ...others] = await cardOf(d, owner, model.requests);
    assert.equal(others.length, 0, "only the small one is asked");
    const { task } = (await ok(d, owner.token, "tasks.get", { taskId: card!.taskId })) as unknown as { task: { title: string } };
    assert.match(task.title, /delete Phone from Customers/, task.title);
    assert.doesNotMatch(task.title, /Old test/, task.title);
    assert.ok(model.requests.some((r) => r.includes("more than a person can weigh in one question")), "the agent is told to split it");
  }),
);

test("where a rule wants the owner's yes, an admin is not asked in the owner's place", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, _lead, model) => {
    const ana = await me(d, "admin ana", (await join(d, as(d, owner.token), "Admin", "ana", "Ana")).token);
    const agent = (await ok(d, owner.token, "agents.create", { name: "Front desk", role: "Helps." })).agent.agentId;
    await ok(d, owner.token, "access.share", { resource: { type: "agent", id: agent }, subject: { kind: "person", id: ana.id }, level: "use" });
    await ok(d, owner.token, "gate.rules.set", { act: "authority", scope: "space", mode: "hold", approvers: "owner" });
    const threadId = await start(d, ana, agent);
    model.script.push({ tool: { name: "schema_apply", args: leads() } }, { text: "The owner decides this." });
    await write(d, ana, agent, threadId);
    await ended(d, threadId);
    assert.match(answered(model.requests), /The owner approves this here/);
    assert.deepEqual([...(await holds(d, owner)), ...(await holds(d, ana))], []);
    assert.ok(!(await types(d, owner)).includes("lead"));
  }),
);

test("a column swapped while the card waits is not deleted: the press does nothing, the card closes and the agent is told", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    await ok(d, owner.token, "schema.apply", leads());
    const threadId = await start(d, owner, lead);
    model.script.push({ tool: { name: "schema_apply", args: { ops: [{ op: "field.drop", type: "lead", field: "phone" }], confirm: ["field.drop:lead.phone"] } } }, { text: "I read the table again." });
    await write(d, owner, lead, threadId, "delete the phone column");
    const [card] = await cardOf(d, owner, model.requests);
    const swap = [
      { op: "field.rename", type: "lead", field: "phone", newKey: "old_phone" },
      { op: "field.rename", type: "lead", field: "email", newKey: "phone" },
    ];
    await ok(d, owner.token, "schema.apply", { ops: swap, confirm: ["field.rename:lead.phone", "field.rename:lead.email"] });
    await assert.rejects(ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "approve" }), /table changed after this was asked/);
    await ended(d, threadId);
    const { types: now } = (await ok(d, owner.token, "schema.describe", {})) as unknown as { types: { key: string; fields: { key: string; title: string }[] }[] };
    const columns = now.find((t) => t.key === "lead")!.fields.map((f) => `${f.key}: ${f.title}`);
    for (const c of ["old_phone: Phone", "phone: Email"]) assert.ok(columns.includes(c), columns.join(", "));
    assert.deepEqual(await holds(d, owner), [], "the card is closed");
    await pumped(d, "the agent to be told why", async () => (model.requests.some((r) => /table changed after this was asked/.test(r)) ? true : null)).catch((e: unknown) => {
      throw new Error(`the agent was given ${model.requests.length} requests, the last ${(model.requests.at(-1) ?? "").slice(-900)}; turns ${JSON.stringify(rowsOf(d, "SELECT state, error FROM engine_turns WHERE thread_id = ?", threadId))}`, { cause: e });
    });
  }),
);

const copies: Record<string, { ask: Row; swap: Row[] }> = (() => {
  const drop = { ops: [{ op: "field.drop", type: "lead", field: "phone" }], confirm: ["field.drop:lead.phone"] };
  const whole = { ops: [{ op: "type.drop", type: "lead" }], confirm: ["type.drop:lead"] };
  const add = { op: "field.add", type: "lead", field: "phone", def: (leads() as { ops: { def: { fields: Row[] } }[] }).ops[0]!.def.fields.find((f) => f["key"] === "phone")! };
  return {
    "renamed away, and a copy in its place": { ask: drop, swap: [{ ops: [{ op: "field.rename", type: "lead", field: "phone", newKey: "older" }, add], confirm: ["field.rename:lead.phone"] }] },
    "deleted and made again": { ask: drop, swap: [drop, { ops: [add] }] },
    "a whole table made again": { ask: whole, swap: [whole, leads() as Row] },
  };
})();
for (const [way, { ask, swap }] of Object.entries(copies))
  test(`a copy that looks the same is not deleted: ${way}`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner, lead, model) => {
      await ok(d, owner.token, "schema.apply", leads());
      const threadId = await start(d, owner, lead);
      model.script.push({ tool: { name: "schema_apply", args: ask } }, { text: "I read the table again." });
      await write(d, owner, lead, threadId, "delete it");
      const [card] = await cardOf(d, owner, model.requests);
      for (const s of swap) await ok(d, owner.token, "schema.apply", s);
      await ok(d, owner.token, "records.create", { type: "lead", fields: { name: "New", phone: "+66 1" } });
      await assert.rejects(ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "approve" }), /table changed after this was asked/);
      await ended(d, threadId);
      const { rows } = (await ok(d, owner.token, "records.query", { type: "lead" })) as unknown as { rows: { fields: Row }[] };
      assert.deepEqual(rows.map((r) => r.fields["phone"]), ["+66 1"], "what was written after the question is still there");
      assert.deepEqual(await holds(d, owner), [], "the card is closed");
    }),
  );

test("a change of kind says what it empties and which choices go, and a new value that does not fit closes the card", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const base = leads() as { ops: { def: { fields: Row[] } }[] };
    base.ops[0]!.def.fields.push({ key: "budget", type: "text", title: "Budget" }, { key: "stage", type: "choice", title: "Stage", options: { choices: [{ key: "new", title: "New" }, { key: "won", title: "Won" }] } });
    await ok(d, owner.token, "schema.apply", base as Row);
    const add = (name: string, budget: string) => ok(d, owner.token, "records.create", { type: "lead", fields: { name, budget, stage: "won" } });
    for (const [i, budget] of ["about ten", "12", "ask Ann"].entries()) await add(`Person ${i}`, budget);
    const ops = [
      { op: "field.retype", type: "lead", field: "budget", toType: "number" },
      { op: "field.retype", type: "lead", field: "stage", toType: "multichoice", def: { options: { choices: [{ key: "new", title: "New" }] } } },
    ];
    const call = { tool: { name: "schema_apply", args: { ops, confirm: ["field.retype:lead.budget", "field.retype:lead.stage"] } } };
    const ask = async (): Promise<{ card: Hold; title: string; threadId: string }> => {
      const threadId = await start(d, owner, lead);
      model.script.push(call, { text: "Asked." });
      await write(d, owner, lead, threadId, "make budget a number and let a lead have several stages");
      const [card] = await cardOf(d, owner, model.requests);
      const { task } = (await ok(d, owner.token, "tasks.get", { taskId: card!.taskId })) as unknown as { task: { title: string } };
      return { card: card!, title: task.title, threadId };
    };
    const first = await ask();
    assert.match(first.title, /kind of Budget in Leads and empty 2 of its 3 values \(they do not fit\)/);
    assert.match(first.title, /take Won out of its choices and empty all 3 values \(they do not fit\)/);
    await add("Person 3", "a lot");
    await assert.rejects(ok(d, owner.token, "tasks.act", { taskId: first.card.taskId, action: "approve" }), /table changed after this was asked/);
    await ended(d, first.threadId);

    const second = await ask();
    assert.match(second.title, /empty 3 of its 4 values/);
    await ok(d, owner.token, "tasks.act", { taskId: second.card.taskId, action: "approve" });
    await ended(d, second.threadId);
    const { rows } = (await ok(d, owner.token, "records.query", { type: "lead" })) as unknown as { rows: { fields: Row }[] };
    assert.deepEqual(rows.map((r) => r.fields["budget"]).filter((v) => v !== undefined && v !== null), [12]);
  }),
);
