// The trigger "Something happens" (31 Dec 2026): which news may start a routine, whose right is asked, and what never starts it again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, create, engine, goodDefinition, node } from "../fixtures/seed.ts";
import { consumeEvent } from "../impl.ts";
import { filterIssues } from "../reads.ts";
import type { LoggedEvent } from "../handlers/triggers.ts";
import { findRunLink } from "../projections.ts";
import { HAPPENINGS, HAPPENING_EVENTS, narrowBy, NEVER_STARTS } from "../../../lib/happenings.ts";

const registry = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as {
  events: { name: string; trigger?: boolean; payload: { $ref?: string; properties?: Record<string, unknown> } }[];
  triggers: { key: string; source: { event?: string; events?: string[] } }[];
  $defs: Record<string, { properties?: Record<string, unknown> }>;
};
const step = node("a", "records.update", { type: "contact", recordId: "rec_1", patch: { status: "x" } });
const live = async (h: Harness, filter: unknown, who = alice): Promise<string> => {
  const id = (
    await h.call("automations.create", create({ definition: goodDefinition({ triggers: [{ key: "happening", filter }], nodes: [step] }) }), who)
  ).automation.id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, who);
  return id;
};
const made = (id: string, projectId: string, more: Partial<LoggedEvent> = {}): LoggedEvent => ({
  id,
  type: "project.created",
  payload: { projectId, type: "case", name: "not listed" },
  subject: `project/${projectId}`,
  ...more,
});
const fired = (h: Harness, e: LoggedEvent) => h.consumer(engine, (ctx) => consumeEvent(ctx, e));
const news = { event: "project.created" };
const reason = (out: Awaited<ReturnType<typeof fired>>) => out.map((o) => ("runId" in o.result ? "ran" : (o.result as { dropped?: string }).dropped));

test("every trigger event is sorted once, and what is listed is really in the event", () => {
  const all = registry.events.filter((e) => e.trigger);
  const other = new Set(registry.triggers.filter((t) => t.key !== "happening").flatMap((t) => t.source.events ?? (t.source.event ? [t.source.event] : [])));
  const sorted = [...HAPPENING_EVENTS, ...Object.keys(NEVER_STARTS)];
  assert.equal(new Set(sorted).size, sorted.length, "none stands in both lists");
  for (const [name, h] of Object.entries(HAPPENINGS)) {
    const e = all.find((x) => x.name === name);
    assert.ok(e, `${name} is an event that may start something`);
    const props = (e.payload.$ref ? registry.$defs[e.payload.$ref.split("/").at(-1)!]?.properties : e.payload.properties) ?? {};
    for (const k of [...h.carries, h.thing.at, ...Object.keys(h.only ?? {})]) assert.ok(k in props, `${name} has ${k}`);
  }
  const unsorted = all.map((e) => e.name).filter((n) => !sorted.includes(n) && !other.has(n));
  assert.deepEqual(unsorted, [], "sort these in lib/happenings.ts: may it start a routine, and what must its owner be able to open?");
});

test("it starts with the listed parts of the news and nothing else", async () => {
  const h = harness();
  await live(h, news);
  const out = await fired(h, made("evt_1", "prj_1"));
  assert.equal(out.length, 1);
  const p = findRunLink(h.db as never, (out[0]!.result as { runId: string }).runId)?.payload;
  assert.deepEqual(p, { projectId: "prj_1", type: "case", event: "project.created", what: "A project is made", thing: { type: "project", id: "prj_1" } });
  assert.deepEqual(await fired(h, { ...made("evt_2", "prj_1"), type: "goal.created" }), [], "other news is not its news");
});

test("a value it asks for must be there, and tasks that are no work are no news", async () => {
  const h = harness();
  await live(h, { ...news, where: { type: "matter" } });
  assert.deepEqual(await fired(h, made("evt_1", "prj_1")), []);
  const t = harness();
  await live(t, { event: "task.created" });
  const task = (id: string, kind: string): LoggedEvent => ({ id, type: "task.created", payload: { taskId: "tsk_1", title: "Say yes", kind }, subject: "task/tsk_1" });
  assert.deepEqual(await fired(t, task("evt_2", "approval")), []);
  assert.equal((await fired(t, task("evt_3", "work"))).length, 1);
});

test("news about something its person may not open starts nothing and says nothing, asked each time", async () => {
  const shut = new Set(["prj_secret"]);
  const h = harness({ closed: (_who, r) => r.type === "project" && shut.has(r.id ?? "") });
  await live(h, news);
  assert.deepEqual(await fired(h, made("evt_1", "prj_secret")), []);
  assert.deepEqual(reason(await fired(h, made("evt_2", "prj_1"))), ["ran"]);
  shut.add("prj_1");
  assert.deepEqual(await fired(h, made("evt_3", "prj_1")), [], "taken away since: no more news");
  assert.deepEqual(await fired(h, { ...made("evt_4", "x"), payload: { type: "case" }, subject: "project/x" }), [], "news that does not say what it is about");
});

test("money and signatures need the whole Space as well", async () => {
  const h = harness({ closed: (_who, r) => r.type === "space" });
  await live(h, { event: "invoice.paid" });
  assert.deepEqual(await fired(h, { id: "evt_1", type: "invoice.paid", payload: { recordId: "rec_1", amount: 5 }, subject: "record/rec_1" }), []);
});

test("it can not be saved for news that never starts a routine, for no news, or with a part the news does not have", async () => {
  const h = harness();
  for (const [filter, says] of [
    [{ event: "vault.requested" }, /can not start a routine/],
    [{ event: "project.creatd" }, /Did you mean "project.created"/],
    [{}, /Choose what has to happen/],
    [{ ...news, where: { name: "x" } }, /does not carry "name"/],
  ] as const) {
    const r = await h
      .call("automations.create", create({ definition: goodDefinition({ triggers: [{ key: "happening", filter }], nodes: [step] }) }), alice)
      .then((x) => JSON.stringify(x), (e) => `${String(e)} ${JSON.stringify(e)}`);
    assert.match(r.replaceAll("\\\"", "\""), says);
  }
});

test("every example the screen gives for narrowing it down is accepted, and fits where the event says what fits", () => {
  let seen = 0;
  for (const event of HAPPENING_EVENTS) {
    const e = registry.events.find((x) => x.name === event)!;
    const props = (e.payload.$ref ? registry.$defs[e.payload.$ref.split("/").at(-1)!]?.properties : e.payload.properties) ?? {};
    for (const { part, example } of narrowBy(event)) {
      seen++;
      assert.deepEqual(filterIssues(goodDefinition({ triggers: [{ key: "happening", filter: { event, where: { [part]: example } } }] }) as never), [], `${event} ${part}`);
      let shape = props[part] as { $ref?: string; enum?: unknown[] };
      if (shape.$ref) shape = registry.$defs[shape.$ref.split("/").at(-1)!] as typeof shape;
      if (shape.enum) assert.ok(shape.enum.includes(example), `${event}: ${part} is never "${example}"`);
    }
  }
  assert.ok(seen >= 25, `only ${seen}`);
  assert.deepEqual(narrowBy("project.created").map((x) => x.part), ["type"]);
});

test("with nothing chosen yet a draft is saved and says what is missing; it can not be turned on, and a live one keeps its start", async () => {
  const h = harness();
  const a = (await h.call("automations.create", create({ definition: goodDefinition({ nodes: [step] }) }), alice)).automation;
  const empty = goodDefinition({ triggers: [{ key: "happening" }], nodes: [step] });
  await h.call("automations.update", { automationId: a.id, definition: empty, expectedVersion: a.version }, alice);
  const ready = await h.call("automations.readiness", { automationId: a.id }, alice);
  assert.match(ready.sentence, /^When something happens/);
  assert.equal(ready.blocked[0].line, "Choose what has to happen.");
  await assert.rejects(async () => h.call("automations.set_enabled", { automationId: a.id, enabled: true }, alice));
  const id = await live(h, news);
  const on = (await h.call("automations.get", { automationId: id }, alice)).automation;
  await assert.rejects(async () => h.call("automations.update", { automationId: id, definition: empty, expectedVersion: on.version }, alice));
});

test("it never starts from its own work: its step, an agent working for it, or later news about what it changed", async () => {
  const h = harness();
  const a = await live(h, news);
  assert.deepEqual(reason(await fired(h, made("evt_1", "prj_1", { ranBy: a }))), ["self_trigger"]);
  assert.deepEqual(reason(await fired(h, made("evt_2", "prj_1"))), ["self_trigger"], "the server says it again, later");
  assert.deepEqual(reason(await fired(h, made("evt_3", "prj_2", { agentFor: a }))), ["self_trigger"]);
  assert.deepEqual(reason(await fired(h, made("evt_4", "prj_3", { agentFor: "aut_other" }))), ["depth_limit"]);
  assert.deepEqual(reason(await fired(h, made("evt_5", "prj_1", { byHand: true }))), ["ran"], "a person did it by hand");
  assert.deepEqual(reason(await fired(h, made("evt_6", "prj_1"))), ["ran"], "and from then on it is theirs");
  assert.deepEqual(reason(await fired(h, made("evt_7", "prj_9"))), ["ran"], "a thing it never touched");
});

test("what an agent does in a chat the routine wrote in is the routine's own work, until a person writes there", async () => {
  const h = harness();
  const a = await live(h, news);
  const said = (id: string, threadId: string, more: Partial<LoggedEvent>): LoggedEvent => ({ id, type: "message.received", payload: { threadId, messageId: `msg_${id}` }, ...more });
  const inChat = (threadId: string): Partial<LoggedEvent> => ({ chosenBy: { agentId: "agt_1", threadId } });
  await fired(h, said("evt_1", "thr_1", { ranBy: a, depth: 1 }));
  assert.deepEqual(reason(await fired(h, made("evt_2", "prj_1", inChat("thr_1")))), ["self_trigger"]);
  assert.deepEqual(reason(await fired(h, made("evt_3", "prj_1"))), ["self_trigger"], "later news about what the agent made");
  assert.deepEqual(reason(await fired(h, made("evt_4", "prj_2", inChat("thr_2")))), ["ran"], "the same agent in a chat of its person");
  await fired(h, said("evt_5", "thr_3", inChat("thr_1")));
  assert.deepEqual(reason(await fired(h, made("evt_6", "prj_3", inChat("thr_3")))), ["self_trigger"], "the agent carried it to another chat");
  await fired(h, { id: "evt_7", type: "thread.updated", payload: { threadId: "thr_1" }, byHand: true });
  assert.deepEqual(reason(await fired(h, made("evt_8", "prj_4", inChat("thr_1")))), ["self_trigger"], "a new name for the chat asks nothing");
  await fired(h, said("evt_9", "thr_1", { byHand: true }));
  assert.deepEqual(reason(await fired(h, made("evt_10", "prj_5", inChat("thr_1")))), ["ran"], "the person asked for it");
});

test("what an agent does after a timer of its own went off starts no routine, until a person writes in that chat", async () => {
  const h = harness();
  await live(h, news);
  const at = h.now();
  const timed = (threadId: string, when = at): Partial<LoggedEvent> => ({ chosenBy: { agentId: "agt_1", threadId }, workOf: [`thread/${threadId}`, `timer/${threadId}/${when}`] });
  assert.deepEqual(reason(await fired(h, made("evt_1", "prj_1", timed("thr_1")))), ["depth_limit"]);
  assert.deepEqual(reason(await fired(h, made("evt_2", "prj_1"))), ["depth_limit"], "later news about what it made");
  await fired(h, { id: "evt_3", type: "message.received", payload: { threadId: "thr_2", messageId: "msg_3" }, ...timed("thr_1") });
  assert.deepEqual(reason(await fired(h, made("evt_4", "prj_2", { chosenBy: { agentId: "agt_1", threadId: "thr_2" } }))), ["depth_limit"], "carried to another chat");
  h.advance(1000);
  await fired(h, { id: "evt_5", type: "message.received", payload: { threadId: "thr_1", messageId: "msg_5" }, byHand: true });
  assert.deepEqual(reason(await fired(h, made("evt_6", "prj_3", timed("thr_1")))), ["ran"], "a person asked since");
  assert.deepEqual(reason(await fired(h, made("evt_7", "prj_4", timed("thr_1", at + 2000)))), ["depth_limit"], "and the timer went off again");
});

test("one routine may set off another, and the chain ends there, so none comes back to itself", async () => {
  const h = harness();
  const a = await live(h, news);
  const b = await live(h, { event: "project.created" }, bob);
  const by = (r: Awaited<ReturnType<typeof fired>>, id: string) => JSON.stringify((r as { automationId?: string }[]).filter((x) => x.automationId === id));
  assert.match(by(await fired(h, made("evt_1", "prj_1", { ranBy: b, depth: 1 })), a), /started|run_/, "the first link");
  assert.match(by(await fired(h, made("evt_2", "prj_2", { ranBy: b, depth: 2 })), a), /depth_limit/, "b was itself set off by a routine");
  assert.match(by(await fired(h, made("evt_3", "prj_2")), a), /depth_limit/, "later news about the same thing");
});

test("two routines that answer each other stop at the limit", async () => {
  const h = harness();
  await live(h, news);
  const b = await live(h, { event: "goal.created" }, bob);
  assert.deepEqual(reason(await fired(h, made("evt_1", "prj_1", { ranBy: b, depth: 99 }))), ["depth_limit"]);
  assert.deepEqual(reason(await fired(h, made("evt_2", "prj_1"))), ["depth_limit"], "later news keeps how long the chain is");
});

test("an event written beside the filter, or in a config, is answered with where it goes", () => {
  for (const loose of [{ config: { event: "file.created" } }, { event: "file.created" }]) {
    const issues = filterIssues(goodDefinition({ triggers: [{ key: "happening", ...loose } as never], nodes: [] }) as never);
    assert.match(issues[0]!.message, /Put the event inside "filter": \{"key":"happening","filter":\{"event":"file.created"\}\}/);
  }
});

// a calendar's news: who owns it and whether it is private travel with it (2 Jan 2027)
const meeting = (id: string, type: string, isPrivate: boolean | undefined, ownerId: string, more: Record<string, unknown> = {}): LoggedEvent => ({
  id,
  type,
  payload: { eventId: "cev_1", calendarId: "cld_1", startsAt: 1, ...(isPrivate === undefined ? {} : { private: isPrivate }), ownerId, ...more },
  subject: "entity/cev_1",
});

test("a private calendar's meetings start nothing for anyone but its owner, whoever else may open it", async () => {
  for (const type of ["calendar_event.created", "calendar_event.starting_soon"]) {
    const h = harness();
    await live(h, { event: type });
    const soon = type.endsWith("soon") ? { minutes: 15 } : {};
    assert.deepEqual(await fired(h, meeting("evt_1", type, true, bob.id, soon)), [], "bob's private calendar");
    assert.deepEqual(await fired(h, meeting("evt_2", type, undefined, bob.id, soon)), [], "news that does not say is private");
    assert.deepEqual(reason(await fired(h, meeting("evt_3", type, true, alice.id, soon))), ["ran"], "her own");
    assert.deepEqual(reason(await fired(h, meeting("evt_4", type, false, bob.id, soon))), ["ran"], "a team calendar she may open");
  }
});

test("a meeting starting soon is told 15 minutes before unless another lead is asked for", async () => {
  const soon = (id: string, minutes: number) => meeting(id, "calendar_event.starting_soon", false, alice.id, { minutes });
  const h = harness();
  await live(h, { event: "calendar_event.starting_soon" });
  assert.deepEqual(await fired(h, soon("evt_1", 60)), []);
  assert.deepEqual(reason(await fired(h, soon("evt_2", 15))), ["ran"]);
  const t = harness();
  await live(t, { event: "calendar_event.starting_soon", where: { minutes: 60 } });
  assert.deepEqual(await fired(t, soon("evt_3", 15)), []);
  assert.deepEqual(reason(await fired(t, soon("evt_4", 60))), ["ran"]);
  const issues = filterIssues(goodDefinition({ triggers: [{ key: "happening", filter: { event: "calendar_event.starting_soon", where: { minutes: 10 } } }] }) as never);
  assert.match(issues[0]!.message, /60, 15, 5/);
});
