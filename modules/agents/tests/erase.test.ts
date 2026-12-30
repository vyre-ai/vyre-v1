// Delete for good (F77): the rules of the job, on the real agents tables with a fake neighbour per module. Each test names the rule it pins.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, restoreAgentFiles } from "../impl.ts";
import { ERASE_STEPS, onTrashed, runErase, sweepExpired, retentionMs, TRASH_KEEP_MS } from "../handlers/erase.ts";
import { unseatErasedOnce } from "../handlers/unseat-erased.ts";
import { DANA, MAYA, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
let n = 0;
/** A harness whose neighbours answer the erase calls (each module's host call), as the daemon's do. */
const world = (): Harness => {
  const hn = harness();
  for (const m of ERASE_STEPS) hn.world.answer(`host.hook.call.${m}.erase_agent`, () => ({}));
  return hn;
};
const make = async (hn: Harness, name = "Desk"): Promise<any> =>
  (await h["agents.create"]!(hn.ctx, { name, idempotencyKey: `k${++n}` })).agent;
const stepsCalled = (hn: Harness): string[] =>
  hn.world.calls
    .filter((c) => c.cap.endsWith(".erase_agent") && (c.input as { input?: { dry?: boolean } }).input?.dry !== true)
    .map((c) => c.cap.replace("host.hook.call.", "").replace(".erase_agent", ""));

test("an agent that is not in Trash is refused in one plain sentence, and nothing starts", async () => {
  const hn = world();
  const a = await make(hn);
  assert.equal(
    await failure(() => h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId })),
    "validation.precondition_failed",
  );
  assert.deepEqual(hn.named("agent.erasing"), []);
});

test("a person's Chief of Staff is refused, in one plain sentence; a former one is not", async () => {
  const hn = world();
  const a = await make(hn, "Dana Assistant");
  hn.ctx.db.run("UPDATE agents_agent SET kind = 'assistant', chiefAt = 0, deletedAt = 1 WHERE id = ?", a.agentId);
  await assert.rejects(h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }), (e: unknown) =>
    /Chief of Staff stays with them/.test(String((e as Error).message)),
  );
  hn.ctx.db.run("UPDATE agents_agent SET chiefAt = NULL WHERE id = ?", a.agentId);
  assert.deepEqual(await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }), { erasing: true });
});

test("delete for good records one job, pressing again changes nothing, and the job clears every store then the agent's own rows, leaving a tombstone", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  assert.deepEqual(await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }), { erasing: true });
  assert.deepEqual(
    await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }),
    { erasing: true },
    "twice is the same job",
  );
  assert.equal(hn.named("agent.erasing").length, 1);
  const listed = await h["agents.trash.list"]!(hn.ctx, {});
  assert.equal(listed.agents[0].deleting, true, "the row says Deleting");
  assert.deepEqual(await runErase(hn.ctx as never), [a.agentId]);
  assert.deepEqual(stepsCalled(hn), [...ERASE_STEPS], "every module is asked, in order");
  assert.equal(
    hn.ctx.db.all("SELECT id FROM agents_agent WHERE id = ?", a.agentId).length,
    0,
    "the row and profile are gone",
  );
  assert.equal(
    (hn.ctx.db.all("SELECT state FROM agents_erase WHERE agentId = ?", a.agentId)[0] as Record<string, unknown>)[
      "state"
    ],
    "erased",
    "the tombstone stays",
  );
  assert.deepEqual(await runErase(hn.ctx as never), [], "run again: nothing to do, no error");
  assert.deepEqual(
    await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }),
    { erasing: false },
    "pressing on an erased agent is not an error",
  );
  assert.equal(hn.named("agent.erased").length, 1);
});

test("a store that fails keeps the job where it is; the next pass resumes at that store and never skips it", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId });
  let down = true;
  hn.world.answer("host.hook.call.memory.erase_agent", () => {
    if (down) throw new Error("memory is down");
    return {};
  });
  assert.deepEqual(await runErase(hn.ctx as never), []);
  assert.equal(
    hn.ctx.db.all("SELECT id FROM agents_agent WHERE id = ?", a.agentId).length,
    1,
    "the agent's own row waits for every store",
  );
  down = false;
  hn.advance(3_001); // the back-off after the failure
  assert.deepEqual(await runErase(hn.ctx as never), [a.agentId]);
  assert.equal(stepsCalled(hn).filter((s) => s === "engine").length, 1, "a step that was done is not asked again");
});

test("an agent being deleted for good cannot be restored", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId });
  assert.equal(
    await failure(() => h["agents.restore"]!(hn.ctx, { agentId: a.agentId })),
    "validation.precondition_failed",
  );
});

test("Trash's keep time runs out: the agent is started on the Space's own trash clock, and not before", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  hn.world.answer("governance.retention.get", () => ({ kinds: [{ key: "trash", value: "7d" }] }));
  hn.advance(6 * 86_400_000);
  assert.deepEqual(await sweepExpired(hn.ctx as never), []);
  hn.advance(2 * 86_400_000);
  assert.deepEqual(await sweepExpired(hn.ctx as never), [a.agentId]);
  assert.equal(TRASH_KEEP_MS, retentionMs("30d"));
  void DANA;
});

test("an agent deleted for good is never adopted again from the access list, and its id is never reused", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId });
  await runErase(hn.ctx as never);
  hn.world.answer("access.principals.list", () => ({
    principals: [{ id: a.agentId, kind: "agent", name: "Desk", owner: "usr_dana", status: "active" }],
  }));
  await restoreAgentFiles(hn.ctx as never);
  assert.equal(
    hn.ctx.db.all("SELECT id FROM agents_agent WHERE id = ?", a.agentId).length,
    0,
    "no ghost record comes back",
  );
});

test("an agent, an agent acting for a person and a service are refused in one plain sentence: only a person deletes for good", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  for (const who of [
    { principal: { kind: "agent", id: a.agentId } },
    { principal: { kind: "agent", id: "agt_other" }, actingFor: DANA },
    { principal: { kind: "service", id: "svc_aut" } },
  ]) {
    const ctx = { ...hn.ctx, ...who } as Harness["ctx"];
    await assert.rejects(h["agents.delete_for_good"]!(ctx, { agentId: a.agentId }), (e: unknown) =>
      /Only a person can delete an agent for good\./.test(String((e as Error).message)),
    );
  }
  assert.deepEqual(hn.named("agent.erasing"), []);
});

test("the Trash clock never guesses: a failed retention read, or a value it cannot read, erases nothing; only a missing setting means 30 days", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  hn.advance(31 * 86_400_000);
  hn.world.answer("governance.retention.get", () => ({ kinds: [{ key: "trash", value: "forever" }] }));
  assert.deepEqual(await sweepExpired(hn.ctx as never), [], "forever keeps it");
  hn.world.answer("governance.retention.get", () => {
    throw new Error("governance is starting");
  });
  assert.deepEqual(await sweepExpired(hn.ctx as never), [], "a failed read at boot keeps it");
  hn.world.answer("governance.retention.get", () => ({ kinds: [{ key: "trash", value: "soon" }] }));
  assert.deepEqual(await sweepExpired(hn.ctx as never), [], "a value it cannot read keeps it");
  hn.world.answer("governance.retention.get", () => {
    throw Object.assign(new Error("no such capability"), { error: { code: "validation.unknown_capability" } });
  });
  assert.deepEqual(await sweepExpired(hn.ctx as never), [a.agentId], "no retention setting at all: the 30 day default");
});

test("a teammate is not pressed for good by a person (it goes with its project or chat)", async () => {
  const hn = world();
  const a = await make(hn, "Helper");
  hn.ctx.db.run("UPDATE agents_agent SET kind = 'teammate', deletedAt = 1 WHERE id = ?", a.agentId);
  await assert.rejects(h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }), (e: unknown) =>
    /goes with its project or chat/.test(String((e as Error).message)),
  );
});

test("a step that keeps failing backs off (3 s, 30 s, 5 min), the Trash row says what it could not finish, and pressing again is Try again", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId });
  hn.world.answer("host.hook.call.memory.erase_agent", () => {
    throw new Error("memory is down");
  });
  const at = (): number =>
    Number(
      (
        hn.ctx.db.all("SELECT nextAt FROM agents_erase_retry WHERE agentId = ?", a.agentId)[0] as Record<
          string,
          unknown
        >
      )["nextAt"],
    );
  const t0 = hn.ctx.now();
  await runErase(hn.ctx as never);
  assert.equal(at() - t0, 3_000);
  const calls = (): number =>
    hn.world.calls.filter(
      (c) =>
        c.cap === "host.hook.call.memory.erase_agent" && (c.input as { input?: { dry?: boolean } }).input?.dry !== true,
    ).length;
  const n1 = calls();
  await runErase(hn.ctx as never);
  assert.equal(calls(), n1, "inside the back-off nothing is tried");
  hn.advance(3_001);
  await runErase(hn.ctx as never);
  assert.equal(at() - hn.ctx.now(), 30_000);
  hn.advance(30_001);
  await runErase(hn.ctx as never);
  assert.equal(at() - hn.ctx.now(), 300_000);
  const row = (await h["agents.trash.list"]!(hn.ctx, {})).agents[0];
  assert.equal(row.failed, "its memory", "the row says what it could not finish");
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }); // Try again
  assert.equal(
    hn.ctx.db.all("SELECT nextAt FROM agents_erase_retry WHERE agentId = ?", a.agentId).length,
    0,
    "it goes at once",
  );
});

test("the people with a chat with the agent, or their own folder on its computer, are told when it goes to Trash (with the day it will be erased) and again when it is erased; the confirm counts and names them", async () => {
  const hn = world();
  const a = await make(hn);
  const dry = (who: Record<string, string[]>) => (i: { input?: { dry?: boolean } }) =>
    i.input?.dry === true ? who : {};
  hn.world.answer("host.hook.call.chat.erase_agent", dry({ chatPeople: ["usr_maya", "usr_leo"] }) as never);
  hn.world.answer("host.hook.call.terminal.erase_agent", dry({ folderPeople: ["usr_leo", "usr_noah"] }) as never);
  hn.world.answer("access.principals.get", ((i: { principal: { id: string } }) => ({
    principal: { name: i.principal.id.slice(4) },
  })) as never);
  hn.world.answer("tasks.create", (() => ({ task: { taskId: "tsk_x" } })) as never);
  hn.world.answer("governance.retention.get", () => ({ kinds: [{ key: "trash", value: "30d" }] }));
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  const told = (): Array<{ to: string; title: string }> =>
    hn.world.calls
      .filter((c) => c.cap === "tasks.create")
      .map((c) => ({
        to: (c.input as { assigned: { id: string } }).assigned.id,
        title: (c.input as { title: string }).title,
      }));
  await onTrashed(hn.ctx as never, { payload: { agentId: a.agentId, name: "Desk", by: DANA } });
  assert.deepEqual(
    told()
      .map((t) => t.to)
      .sort(),
    ["usr_leo", "usr_maya", "usr_noah"],
  );
  assert.match(
    told()[0]!.title,
    /Desk is in Trash\. It will be erased on .+ Take your files out of its computer before then\./,
  );
  const preview = await h["agents.delete_preview"]!(hn.ctx, { agentId: a.agentId });
  assert.deepEqual(
    preview.chatPeople.map((p: { name: string }) => p.name),
    ["maya", "leo"],
  );
  assert.deepEqual(
    preview.folderPeople.map((p: { name: string }) => p.name),
    ["leo", "noah"],
  );
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId });
  hn.world.calls.length = 0;
  await runErase(hn.ctx as never);
  assert.deepEqual(
    told()
      .map((t) => t.to)
      .sort(),
    ["usr_leo", "usr_maya", "usr_noah"],
  );
  assert.ok(told().every((t) => t.title === "Desk was deleted for good."));
});

test("a restore that lands before the Trash notice runs sends nothing about an agent that is no longer in Trash", async () => {
  const hn = world();
  const a = await make(hn);
  hn.world.answer("host.hook.call.chat.erase_agent", ((i: { input?: { dry?: boolean } }) =>
    i.input?.dry === true ? { chatPeople: ["usr_maya"] } : {}) as never);
  hn.world.answer("tasks.create", (() => ({ task: { taskId: "tsk_x" } })) as never);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.restore"]!(hn.ctx, { agentId: a.agentId });
  const told = await onTrashed(hn.ctx as never, { payload: { agentId: a.agentId, name: "Desk", by: DANA } });
  assert.deepEqual(told, []);
  assert.equal(hn.world.calls.filter((c) => c.cap === "tasks.create").length, 0, "no notice");
});

test("the people who chat privately with the agent are named to its owner; an admin who is not the owner sees the count", async () => {
  const hn = world();
  const a = await make(hn);
  hn.world.answer("host.hook.call.chat.erase_agent", ((i: { input?: { dry?: boolean } }) =>
    i.input?.dry === true ? { chatPeople: ["usr_maya", "usr_leo"] } : {}) as never);
  hn.world.answer("access.principals.get", ((i: { principal: { id: string } }) => ({
    principal: { name: i.principal.id.slice(4) },
  })) as never);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  const owner = await h["agents.delete_preview"]!(hn.ctx, { agentId: a.agentId });
  assert.deepEqual([owner.chatPeopleCount, owner.chatPeople.length], [2, 2]);
  const admin = { ...hn.ctx, principal: { kind: "person", id: "usr_admin" } } as Harness["ctx"];
  const seen = await h["agents.delete_preview"]!(admin, { agentId: a.agentId });
  assert.deepEqual([seen.chatPeopleCount, seen.chatPeople], [2, []], "the count, no names");
});

test("a goal the caller may not open is counted in the preview, without its words", async () => {
  const hn = world();
  const a = await make(hn);
  hn.world.answer("host.hook.call.goals.erase_agent", ((i: { input?: { dry?: boolean } }) =>
    i.input?.dry === true ? { named: [{ kind: "goal", id: "gol_1", title: "Plover is paid" }] } : {}) as never);
  hn.world.answer("goals.get", (() => {
    throw Object.assign(new Error("not found"), { code: "validation.not_found" });
  }) as never);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  const seen = await h["agents.delete_preview"]!(hn.ctx, { agentId: a.agentId });
  assert.deepEqual(seen.named.map((n: { title: string }) => n.title), ["A goal you cannot open"]);
});

// A person pressed Allow on the question: the Gate runs the parked call again in the agent's name, with the person who said yes beside it (host/src/invoke.ts, gate.release).
const released = (hn: Harness, approvedBy: string, managers: string[] = []): Harness["ctx"] =>
  ({
    ...hn.ctx,
    principal: { kind: "agent", id: "agt_other" },
    actingFor: approvedBy,
    approvedBy,
    callerCap: "gate.release",
    mayAll: (people: readonly string[]) => people.every((p) => managers.includes(p)),
  }) as unknown as Harness["ctx"];

test("after a person who may delete the agent pressed Allow, the parked delete runs and records who said yes", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  assert.deepEqual(await h["agents.delete_for_good"]!(released(hn, DANA), { agentId: a.agentId }), { erasing: true });
  const row = hn.ctx.db.all("SELECT requestedBy FROM agents_erase WHERE agentId = ?", a.agentId)[0] as Record<
    string,
    unknown
  >;
  assert.equal(row["requestedBy"], DANA);
});

test("a yes from somebody who may not delete the agent deletes nothing", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  assert.equal(
    await failure(() => h["agents.delete_for_good"]!(released(hn, "usr_stranger"), { agentId: a.agentId })),
    "validation.not_found",
  );
  assert.deepEqual(hn.named("agent.erasing"), []);
  // somebody who manages agents in the Space may, though it is not theirs
  assert.deepEqual(
    await h["agents.delete_for_good"]!(released(hn, "usr_admin", ["usr_admin"]), { agentId: a.agentId }),
    { erasing: true },
  );
});

test("a yes that was given for something else does not carry over to deleting an agent", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  const inherited = { ...released(hn, DANA), callerCap: "kits.install" } as unknown as Harness["ctx"];
  assert.equal(
    await failure(() => h["agents.delete_for_good"]!(inherited, { agentId: a.agentId })),
    "validation.precondition_failed",
  );
  assert.deepEqual(hn.named("agent.erasing"), []);
});

test("an agent can not delete itself, even after a person pressed Allow", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  const itself = { ...released(hn, DANA), principal: { kind: "agent", id: a.agentId } } as Harness["ctx"];
  assert.equal(await failure(() => h["agents.delete_for_good"]!(itself, { agentId: a.agentId })), "validation.precondition_failed");
  assert.deepEqual(hn.named("agent.erasing"), []);
});

test("who pressed Allow decides it, not the person the agent works for", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  const stranger = { ...released(hn, "usr_stranger"), actingFor: DANA } as Harness["ctx"];
  assert.equal(await failure(() => h["agents.delete_for_good"]!(stranger, { agentId: a.agentId })), "validation.not_found");
  const owner = { ...released(hn, DANA), actingFor: "usr_stranger" } as Harness["ctx"];
  assert.deepEqual(await h["agents.delete_for_good"]!(owner, { agentId: a.agentId }), { erasing: true });
});

/** What governance and chat say about holds: `on` holds the agent's own person, `chat` a chat with it. */
const holds = (hn: Harness, now: { on: boolean; chat?: boolean }): void => {
  hn.world.answer("host.hook.call.governance.on_hold", ((i: { input: { items: { id: string }[] } }) => ({
    held: now.on ? i.input.items.map((x) => x.id) : [],
    overridden: false,
  })) as never);
  hn.world.answer("host.hook.call.chat.erase_agent", (() => ({ held: now.chat === true })) as never);
};

test("legal hold: an agent whose Trash time ran out stays while it is held, and goes once the hold is released", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  hn.advance(TRASH_KEEP_MS + 86_400_000);
  hn.world.answer("governance.retention.get", () => ({ kinds: [{ key: "trash", value: "30d" }] }));
  const now = { on: true, chat: false };
  holds(hn, now);
  assert.deepEqual(await sweepExpired(hn.ctx as never), []);
  Object.assign(now, { on: false, chat: true });
  assert.deepEqual(await sweepExpired(hn.ctx as never), [], "a held chat with it counts too");
  assert.deepEqual(hn.named("agent.erasing"), []);
  now.chat = false;
  assert.deepEqual(await sweepExpired(hn.ctx as never), [a.agentId]);
});

test("legal hold: a hold that lands after the press stops the job before its first store, and it goes on once released", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  assert.deepEqual(await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }), { erasing: true });
  const now = { on: true };
  holds(hn, now);
  assert.deepEqual(await runErase(hn.ctx as never), []);
  assert.deepEqual(stepsCalled(hn), [], "no store was cleared");
  assert.equal(hn.ctx.db.all("SELECT id FROM agents_agent WHERE id = ?", a.agentId).length, 1);
  now.on = false;
  hn.advance(3_600_000);
  assert.deepEqual(await runErase(hn.ctx as never), [a.agentId]);
});

test("legal hold: an answer that cannot be read starts nothing", async () => {
  const hn = world();
  const a = await make(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  hn.world.answer("host.hook.call.governance.on_hold", (() => ({})) as never);
  await assert.rejects(h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId }));
  assert.deepEqual(hn.named("agent.erasing"), []);
  assert.deepEqual(stepsCalled(hn), []);
});

test("the old name of an agent deleted for good is told to its own person only", async () => {
  const hn = world();
  const a = await make(hn, "Layoffs helper");
  await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: a.agentId });
  await runErase(hn.ctx as never);
  const seenBy = async (ctx: Harness["ctx"]): Promise<string> => (await h["agents.erased"]!(ctx, {})).agents[0].name;
  assert.equal(await seenBy(hn.ctx), "Layoffs helper");
  assert.equal(await seenBy(hn.as({ kind: "person", id: MAYA })), "Deleted agent");
  assert.equal(await seenBy(hn.as({ kind: "agent", id: "agt_other" }, DANA)), "Layoffs helper");
});

test("once after a start the job names the agents erased for good, not the one in Trash, so their old seats are taken out", async () => {
  const hn = world();
  const asked: unknown[] = [];
  hn.world.answer("host.hook.call.chat.unseat_erased", (i) => (asked.push((i as { input?: unknown }).input), {}));
  const gone = await make(hn, "Gone");
  const trashed = await make(hn, "Trashed");
  for (const a of [gone, trashed]) await h["agents.delete"]!(hn.ctx, { agentId: a.agentId });
  await h["agents.delete_for_good"]!(hn.ctx, { agentId: gone.agentId });
  await runErase(hn.ctx);
  await unseatErasedOnce(hn.ctx);
  await unseatErasedOnce(hn.ctx);
  assert.deepEqual(asked, [{ ids: [gone.agentId] }]);
});

