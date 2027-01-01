// Before a card about a goal is put in front of a person: only what a yes could really do is asked, and only when that person's own word is behind the turn. Everything else is a plain no, without a card.
import test from "node:test";
import assert from "node:assert/strict";
import * as goals from "../impl.ts";
import { ALINA, HOUR, LEAD, OWNER, T0, labGoal, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const agent: Caller = { id: LEAD, kind: "agent", actingFor: OWNER, thread: "thr_here" };
const released: Caller = { ...agent, depth: 1, callerCap: "gate.release", approvedBy: OWNER };
const ASKED = { kind: "message", routine: false, askedBy: { person: OWNER, messageIds: ["msg_1"], at: T0 } };
const PRESSED = { kind: "message", routine: false, answeredBy: OWNER };
const ROUTINE = { kind: "wake", routine: true };
const LATER = T0 + 4000 * HOUR;
const because =
  (reason: string) =>
  (e: Any): boolean =>
    e.error?.code === "validation.precondition_failed" && e.error?.details?.reason === reason;

const running = async (o: { draft?: boolean; projectId?: string } = {}): Promise<{ w: Any; id: string }> => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal(o.projectId ? { projectId: o.projectId } : {}), o.draft ? agent : undefined);
  if (!o.draft && goal.status === "draft") await w.call("goals.confirm", { goalId: goal.id });
  w.state.turn = ROUTINE;
  return { w, id: goal.id };
};
const check = async (w: Any, cap: string, input: object, who: Caller = agent): Promise<unknown> =>
  (goals as Any).askChecks[cap](w.ctx(who, cap), input);
const status = async (w: Any, id: string): Promise<string> => (await w.call("goals.get", { goalId: id })).goal.status;
const CHANGES: [string, object][] = [
  ["goals.stop", {}],
  ["goals.pause", {}],
  ["goals.extend", { deadline: LATER }],
  ["goals.update", { title: "New name" }],
];

test("stop, pause, extend and rename: nobody is asked when the owner said nothing in this turn", async () => {
  const turns = [
    ROUTINE,
    { kind: "none", routine: false },
    { ...ASKED, askedBy: { ...ASKED.askedBy, person: ALINA } },
    { ...PRESSED, answeredBy: ALINA },
  ];
  for (const [cap, extra] of CHANGES)
    for (const turn of turns) {
      const { w, id } = await running();
      w.state.turn = turn;
      await assert.rejects(check(w, cap, { goalId: id, ...extra }), because("owner_only"), `${cap} ${JSON.stringify(turn)}`);
    }
});

test("they are asked when the owner wrote it, and when the owner pressed an answer", async () => {
  for (const [cap, extra] of CHANGES)
    for (const turn of [ASKED, PRESSED]) {
      const { w, id } = await running();
      w.state.turn = turn;
      await check(w, cap, { goalId: id, ...extra });
    }
});

test("a pressed answer alone still changes nothing: it only brings the card", async () => {
  for (const [cap, extra] of CHANGES) {
    const { w, id } = await running();
    w.state.turn = PRESSED;
    await assert.rejects(w.call(cap, { goalId: id, ...extra }, agent), because("owner_only"), cap);
  }
});

test("an agent working for somebody else brings no card to the owner", async () => {
  for (const [cap, extra] of CHANGES) {
    const { w, id } = await running();
    w.state.turn = { ...ASKED, askedBy: { ...ASKED.askedBy, person: ALINA } };
    await assert.rejects(check(w, cap, { goalId: id, ...extra }, { ...agent, actingFor: ALINA }));
  }
});

test("the owner's yes on the card does it", async () => {
  for (const [cap, extra] of CHANGES) {
    const { w, id } = await running();
    await w.call(cap, { goalId: id, ...extra }, released);
    const { goal } = await w.call("goals.get", { goalId: id });
    if (cap === "goals.stop") assert.equal(goal.status, "stopped");
    if (cap === "goals.pause") assert.equal(goal.status, "paused");
    if (cap === "goals.extend") assert.equal(goal.deadline, LATER);
    if (cap === "goals.update") assert.equal(goal.title, "New name");
  }
});

test("somebody else's yes does nothing, nor the owner's yes for an agent of somebody else", async () => {
  for (const [cap, extra] of CHANGES)
    for (const over of [{ approvedBy: ALINA }, { actingFor: ALINA }, { callerCap: "chat.post" }]) {
      const { w, id } = await running();
      const before = await status(w, id);
      await assert.rejects(w.call(cap, { goalId: id, ...extra }, { ...released, ...over }), `${cap} ${JSON.stringify(over)}`);
      assert.equal(await status(w, id), before);
    }
});

test("a bigger budget, another lead or a new permission stays the owner's own press: no card, and a yes does not do it either", async () => {
  const patches = [
    { budget: { spendMicros: 900_000_000 } },
    { leadAgentId: "agt_other" },
    { permissions: [{ act: "send", target: "*", label: "Anything" }] },
  ];
  for (const patch of patches) {
    const { w, id } = await running();
    w.state.turn = ASKED;
    await assert.rejects(check(w, "goals.update", { goalId: id, ...patch }), because("owner_press_only"), JSON.stringify(patch));
    await assert.rejects(w.call("goals.update", { goalId: id, ...patch }, released), because("owner_press_only"), JSON.stringify(patch));
  }
});

test("what the goal itself would refuse is refused before anybody is asked", async () => {
  const { w, id } = await running();
  w.state.turn = ASKED;
  await assert.rejects(check(w, "goals.extend", { goalId: id, deadline: T0 - HOUR }), because("deadline_past"));
  await assert.rejects(check(w, "goals.confirm", { goalId: id }), because("not_draft"));
  await assert.rejects(check(w, "goals.resume", { goalId: id }), because("not_paused"));
  await w.call("goals.stop", { goalId: id });
  await assert.rejects(check(w, "goals.stop", { goalId: id }), because("ended"));
  await assert.rejects(check(w, "goals.pause", { goalId: id }), because("not_live"));
  await assert.rejects(check(w, "goals.extend", { goalId: id, deadline: LATER }), because("not_extendable"));
});

test("a start nobody asked for: a card where only the Space's own words were read, a plain no after a stranger's", async () => {
  for (const cap of ["goals.confirm", "goals.resume"]) {
    const { w, id } = await running({ draft: cap === "goals.confirm" });
    if (cap === "goals.resume") await w.call("goals.pause", { goalId: id });
    await check(w, cap, { goalId: id });
    w.state.outside.add("thr_here");
    await assert.rejects(check(w, cap, { goalId: id }), because("owner_only"), cap);
    for (const turn of [ASKED, PRESSED]) {
      w.state.turn = turn;
      await check(w, cap, { goalId: id });
    }
  }
});

test("a chat above this one that read a stranger's words counts too, and so does what can not be read", async () => {
  const { w, id } = await running({ draft: true });
  w.state.above.set("thr_here", "thr_top");
  await check(w, "goals.confirm", { goalId: id });
  w.state.outside.add("thr_top");
  await assert.rejects(check(w, "goals.confirm", { goalId: id }), because("owner_only"));
  w.state.outside.clear();
  const { thread: _none, ...nowhere } = agent;
  await assert.rejects(check(w, "goals.confirm", { goalId: id }, nowhere), because("owner_only"));
  const down = (): never => {
    throw new Error("down");
  };
  const broken = world({ count: 10, fakes: { "gate.text.outside": down } });
  const { goal } = await broken.call("goals.create", labGoal(), agent);
  await assert.rejects(check(broken, "goals.confirm", { goalId: goal.id }), because("owner_only"));
});

test("the owner, and a person who manages the Space, are asked nothing new", async () => {
  for (const [cap, extra] of CHANGES) {
    const { w, id } = await running({ projectId: "prj_mine" });
    await check(w, cap, { goalId: id, ...extra }, { id: OWNER, kind: "person" });
    await check(w, cap, { goalId: id, ...extra }, { id: "usr_admin", kind: "person" });
  }
});
