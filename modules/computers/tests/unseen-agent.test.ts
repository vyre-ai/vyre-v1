// An agent's older desktop belongs to that agent, so whoever may not see the agent has no desktop there either (found 23 Dec: a plain member watched, read, wrote and typed on a colleague's private agent).
// The walk takes its actions from the registry, not from a list kept here: a new action that names a desktop or a recording and forgets the question turns this file red.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { giveBack, health, takeOver } from "../handlers/lifecycle.ts";
import { nodeStreamInput, nodeStreamSees } from "../handlers/node.ts";
import { onTakeOver } from "../live-views.ts";
import { asPerson, codeOf, contractErrors, INTAKE, OMAR, TRACE } from "../fixtures/harness.ts";
import type { Harness, HarnessOptions } from "../fixtures/harness.ts";
import { agentd, tool, world } from "./tools.fixture.ts";

type Json = Record<string, unknown>;
const defs = registry.$defs as unknown as Json;
const resolve = (s: Json): Json => (typeof s["$ref"] === "string" ? resolve(defs[String(s["$ref"]).replace("#/$defs/", "")] as Json) : s);

/** The smallest input the contract takes. */
function sample(raw: Json): unknown {
  const s = resolve(raw);
  const one = (s["oneOf"] ?? s["anyOf"]) as Json[] | undefined;
  if (one) return sample(one[0]!);
  if (s["const"] !== undefined) return s["const"];
  if (Array.isArray(s["enum"])) return s["enum"][0];
  if (Array.isArray(s["examples"])) return s["examples"][0];
  if (s["type"] === "object" || s["properties"]) {
    const need = (s["required"] ?? []) as string[];
    return Object.fromEntries(need.map((k) => [k, sample((s["properties"] as Json)[k] as Json)]));
  }
  if (s["type"] === "array") return Array.from({ length: Math.max(1, Number(s["minItems"] ?? 1)) }, () => sample(s["items"] as Json));
  if (s["type"] === "integer" || s["type"] === "number") return Math.max(1, Number(s["minimum"] ?? 1));
  if (s["type"] === "boolean") return false;
  return "https://example.com/";
}

/** Every name of a field an action's input can carry, whichever form it takes. */
function fields(raw: Json, into = new Set<string>()): Set<string> {
  const s = resolve(raw);
  for (const k of Object.keys((s["properties"] ?? {}) as Json)) into.add(k);
  for (const k of ["oneOf", "anyOf", "allOf"]) for (const x of (s[k] ?? []) as Json[]) fields(x, into);
  return into;
}

const actions = registry.capabilities.filter((c) => c.name.startsWith("computers."));
const takes = (name: string, field: string): boolean =>
  actions.some((c) => c.name === name && fields(c.input as Json).has(field));
const names = [...new Set(actions.map((c) => c.name))];
const onDesktop = names.filter((n) => takes(n, "computerId"));
const onRecording = names.filter((n) => takes(n, "recordingId"));
/** What a few actions need before they look at any desktop: their contract is wider than what they take. */
const NEEDS: Readonly<Record<string, Json>> = {
  "computers.act.apply": { tool: "chrome_click", args: { ref: "e1" } },
  "computers.chrome.act": { action: "click", ref: "e1" },
  "computers.chrome.batch": { steps: [{ tool: "snapshot", args: {} }] },
  "computers.chrome.click": { ref: "e1" },
  "computers.files.move": { from: "a.md", to: "b.md" },
};
const inputOf = (name: string, extra: Json): Json => ({
  ...(sample(actions.filter((c) => c.name === name).sort((a, b) => b.v - a.v)[0]!.input as Json) as Json),
  ...NEEDS[name],
  ...extra,
});

const UNSEEN: HarnessOptions = {
  respond: {
    "agents.get": () => {
      throw fail("validation.not_found", TRACE, { message: "That agent does not exist." });
    },
  },
};

/** Olivia's agent with a desktop that has something in every place, and Omar, for whom the agent does not exist. He holds the desktop right itself, at its highest, as an admin does. */
async function private_() {
  const w = await world();
  const { computerId: c } = { computerId: w.id };
  w.h.db.run(
    "INSERT INTO computers_recordings (recording_id, computer_id, agent_id, started_at, ended_at, duration_ms, folder_path, state, intents, by_person, task_id) VALUES ('rcd_a1b2c3', ?, ?, 1, 2, 1, 'work/recordings/rcd_a1b2c3', 'saved', '[]', 'usr_dana', NULL)",
    c,
    INTAKE,
  );
  w.h.db.run(
    "INSERT INTO computers_timeline (step_id, computer_id, idx, at, by_who, caption, tool) VALUES ('stp_a1b2c3', ?, 0, 1, 'agent', 'Read the offer', 'screen_click')",
    c,
  );
  const omar = asPerson(w.h, { kind: "person", id: OMAR }, UNSEEN);
  const d = agentd(w.h);
  return { ...w, omar, d };
}
const state = (h: Harness): string =>
  JSON.stringify(
    ["computers", "recordings", "timeline", "sessions", "tickets"].map((t) => h.rows(`SELECT * FROM computers_${t}`)),
  );
const answer = async (h: Harness, name: string, input: Json): Promise<string> => {
  try {
    return `answered ${JSON.stringify(await tool[name]!(h.ctx, input))}`;
  } catch (e) {
    return `${codeOf(e)}: ${(e as { error?: { message?: string } }).error?.message ?? String(e)}`;
  }
};

test("the walk covers the desktop part: every action either names a desktop or a recording, or is on the short list of those that name neither", () => {
  const neither = names.filter((n) => !onDesktop.includes(n) && !onRecording.includes(n) && !takes(n, "agentId"));
  assert.deepEqual(neither.sort(), [
    "computers.browser.ask_signin",
    "computers.browser.profiles",
    "computers.chrome.held",
    "computers.chrome.read",
    "computers.chrome.search",
    "computers.health",
    "computers.hosts",
    // the Space's own setting (731): it names no desktop
    "computers.internet.get",
    "computers.internet.off",
    "computers.internet.set",
    "computers.internet.test",
    "computers.list",
  ]);
  assert.ok(onDesktop.length > 45, `${onDesktop.length} actions name a desktop`);
  assert.ok(onRecording.length >= 3);
});

for (const name of [...onDesktop, ...onRecording])
  test(`${name}: a desktop whose agent you may not see answers as one that is not there, and nothing happens on it`, async () => {
    const { h, id, omar, d } = await private_();
    const target = onDesktop.includes(name) ? { computerId: id } : { recordingId: "rcd_a1b2c3" };
    const none = onDesktop.includes(name) ? { computerId: "cmt_none" } : { recordingId: "rcd_none" };
    const extra = takes(name, "stepId") ? { stepId: "stp_a1b2c3" } : {};
    const input = inputOf(name, { ...extra, ...target });
    assert.deepEqual(contractErrors(name, "in", input), [], "the walk sends what the contract takes");
    const before = state(h);
    const machine = h.fake.calls.length;
    const asked = d.calls.length;
    const said = await answer(omar, name, input);
    assert.equal(said, await answer(omar, name, inputOf(name, { ...extra, ...none })));
    if (name === "computers.recording.delete") assert.equal(said, 'answered {"deleted":false}');
    else assert.match(said, /There is no such (agent computer|recording)\./);
    assert.equal(state(h), before, "no row changed");
    assert.equal(h.fake.calls.length, machine, "the machine was not asked");
    assert.equal(d.calls.length, asked, "the desktop was not asked");
    assert.deepEqual(omar.emitted, []);
    // the same call by someone who may see the agent gets past this question, so the refusal above is the question and not a bad input
    assert.notEqual(await answer(h, name, input), said);
  });

test("the list and its count hold only desktops whose agent you may see, and nobody else's is asked how it is", async () => {
  const { h, omar } = await private_();
  assert.equal((await tool["computers.list"]!(h.ctx, {})).total, 1);
  const machine = h.fake.calls.length;
  assert.deepEqual(await tool["computers.list"]!(omar.ctx, {}), { computers: [], total: 0 });
  assert.equal(h.fake.calls.length, machine);
});

test("an agent that names another agent's desktop is asked the same", async () => {
  const { h, id } = await private_();
  const other = asPerson(h, { kind: "agent", id: "agt_other" }, { ...UNSEEN, actingFor: OMAR });
  agentd(h);
  assert.match(await answer(other, "computers.files.read", { computerId: id, path: "a.md" }), /^validation.not_found: There is no such agent computer/);
  assert.match(await answer(other, "computers.timeline", { computerId: id }), /^validation.not_found: There is no such agent computer/);
});

test("the agent itself keeps its own desktop", async () => {
  const { id, agent } = await private_();
  const me = agent();
  me.respond["agents.get"] = UNSEEN.respond!["agents.get"]!;
  assert.match(await answer(me, "computers.files.read", { computerId: id, path: "a.md" }), /^answered/);
  assert.match(await answer(me, "computers.files.read", { path: "a.md" }), /^answered/);
});

test("the server's own reading counts every desktop, but a call it carries for a person is asked as that person", async () => {
  const { h } = await private_();
  const server = asPerson(h, { kind: "service", id: "svc_host" }, UNSEEN);
  assert.equal((await tool["computers.list"]!(server.ctx, {})).total, 1);
  const carried = asPerson(h, { kind: "service", id: "svc_host" }, { ...UNSEEN, actingFor: OMAR });
  assert.equal((await tool["computers.list"]!(carried.ctx, {})).total, 0);
  const automation = asPerson(h, { kind: "service", id: `svc_${"a".repeat(32)}` }, UNSEEN);
  assert.equal((await tool["computers.list"]!(automation.ctx, {})).total, 0);
});

test("a question that got no answer is a no", async () => {
  const { h, id } = await private_();
  const lost = asPerson(h, { kind: "person", id: OMAR }, { respond: { "agents.get": () => { throw new Error("stopped"); } } });
  assert.match(await answer(lost, "computers.get", { computerId: id }), /^validation.not_found/);
  assert.match(await answer(lost, "computers.recording.get", { recordingId: "rcd_a1b2c3" }), /There is no such recording/);
});

test("someone at the controls whose right to the agent ended can still let go of them, and do nothing else", async () => {
  const { h, id } = await private_();
  const omar = asPerson(h, { kind: "person", id: OMAR });
  await takeOver(omar.ctx, { computerId: id });
  omar.respond["agents.get"] = UNSEEN.respond!["agents.get"]!;
  assert.match(await answer(omar, "computers.record_start", { computerId: id }), /^validation.not_found/);
  assert.match(await answer(omar, "computers.take_over", { computerId: id }), /^validation.not_found/);
  assert.equal((await giveBack(omar.ctx, { computerId: id })).computer.state, "working");
});

test("a call that is only passed on for someone does not count as the server's own, whoever's name it carries", async () => {
  const { h, id } = await private_();
  const passedOn = asPerson(h, { kind: "service", id: "svc_host" }, UNSEEN);
  passedOn.ctx.forwarded = true;
  assert.equal((await tool["computers.list"]!(passedOn.ctx, {})).total, 0);
  assert.match(await answer(passedOn, "computers.get", { computerId: id }), /^validation.not_found/);
});

test("the health counts hold only desktops whose agent you may see, and a broken one you may not see is not told", async () => {
  const { h, id, omar } = await private_();
  assert.equal((await health(h.ctx, {})).awake, 1);
  assert.deepEqual([(await health(omar.ctx, {})).awake, (await health(omar.ctx, {})).asleep], [0, 0]);
  h.db.run("UPDATE computers_computers SET state = 'error' WHERE computer_id = ?", id);
  assert.equal((await health(h.ctx, {})).state, "degraded");
  const his = await health(omar.ctx, {});
  assert.equal(his.state, "healthy");
  assert.doesNotMatch(his.detail ?? "", /error state/);
});

test("an open view is asked about as its person: losing the agent ends the watching and the steering, and the server itself is never the viewer", async () => {
  const { h, id } = await private_();
  const omar = asPerson(h, { kind: "person", id: OMAR });
  await takeOver(omar.ctx, { computerId: id });
  assert.deepEqual([await nodeStreamSees(omar.ctx, { computerId: id }), await nodeStreamInput(omar.ctx, { computerId: id })], [true, true]);
  omar.respond["agents.get"] = UNSEEN.respond!["agents.get"]!;
  assert.deepEqual([await nodeStreamSees(omar.ctx, { computerId: id }), await nodeStreamInput(omar.ctx, { computerId: id })], [false, false]);
  const server = asPerson(h, { kind: "service", id: "svc_host" });
  assert.deepEqual([await nodeStreamSees(server.ctx, { computerId: id }), await nodeStreamInput(server.ctx, { computerId: id })], [false, false]);
});

test("while somebody has the controls of a desktop nobody else sees its screen: open views end first, no new view, no picture; and all of it is back once they give them back", async () => {
  const w = await world();
  agentd(w.h);
  const ask = { computerId: w.id };
  const omar = asPerson(w.h, { kind: "person", id: OMAR });
  assert.equal(await nodeStreamSees(omar.ctx, ask), true, "he may see this agent");
  const ended: Array<[string, string]> = [];
  const off = onTakeOver((id, holder) => ended.push([id, holder]));
  try {
    const got = await takeOver(w.h.ctx, ask);
    assert.deepEqual(ended, [[w.id, got.computer.takeoverBy]], "before the ticket that lets them type is handed out");
  } finally {
    off();
  }
  assert.equal(await nodeStreamSees(omar.ctx, ask), false);
  assert.equal(await nodeStreamSees(w.h.ctx, ask), true, "whoever has the controls sees what they do");
  for (const name of ["computers.stream", "computers.screenshot"])
    assert.equal(codeOf(await tool[name]!(omar.ctx, ask).then(() => null, (e: unknown) => e)), "validation.precondition_failed", name);
  await giveBack(w.h.ctx, ask);
  assert.equal(await nodeStreamSees(omar.ctx, ask), true);
});

test("a picture that was being made when somebody took the controls is not kept: it may show what they type", async () => {
  const w = await world();
  const { screenshot } = w.h.fake.host;
  w.h.fake.host.screenshot = async (id) => {
    const shot = await screenshot(id);
    await takeOver(w.h.ctx, { computerId: w.id });
    return shot;
  };
  agentd(w.h);
  const omar = asPerson(w.h, { kind: "person", id: OMAR });
  const refused = await tool["computers.screenshot"]!(omar.ctx, { computerId: w.id }).then(() => null, (e: unknown) => e);
  assert.equal(codeOf(refused), "validation.precondition_failed");
});
