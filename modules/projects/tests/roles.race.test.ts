// Taking a project role away is in force when the call returns, even while the `project.created` consumer (projects.initial_roles) is still running for the same project. The consumer reads the
// members and then writes one grant per member; a remove or a role change made between its read and its writes used to be undone by those writes (CI run 7 of PR 907: a removed member read 'edit').
// Each test holds the consumer's first write deterministically, makes the change while it is held, then lets it finish.
import test from "node:test";
import assert from "node:assert/strict";
import { BOT, DANA, LEO, MAYA, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { key, run } from "../fixtures/seed.ts";
import { grantOnProject } from "../impl.ts";

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

/** Hold the next access.share the consumer makes on the project itself until `release` is called. */
function holdProjectShare(h: Harness, projectId: string): { held: Promise<void>; release: () => void } {
  const real = h.world.handlers["access.share"]!;
  let release!: () => void;
  let reached!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const held = new Promise<void>((r) => {
    reached = r;
  });
  let once = false;
  h.world.handlers["access.share"] = async (i, o) => {
    if (!once && i.resource?.type === "project" && i.resource.id === projectId) {
      once = true;
      reached();
      await gate;
    }
    return real(i, o);
  };
  return { held, release };
}

const onProject = (h: Harness, projectId: string, who: string): string[] =>
  h.world.grants
    .filter((g) => g.subject.id === who && g.resource.type === "project" && g.resource.id === projectId)
    .map((g) => g.level)
    .sort();

for (const change of ["remove", "role down"] as const) {
  test(`a ${change} made while the project's starting-roles consumer is mid-way is not undone by it`, async () => {
    const h = harness();
    const made = await run(h, "projects.create", { type: "project", title: "Race", idempotencyKey: key() });
    await run(h, "projects.members.set", {
      projectId: made.projectId,
      principal: LEO,
      role: change === "remove" ? "member" : "lead",
    });
    assert.deepEqual(
      onProject(h, made.projectId, LEO),
      [change === "remove" ? "edit" : "manage"],
      "the role landed on the project",
    );
    // the consumer for project.created is delivered late (a hook backlog): it reads the members, Leo among them, and its first write is held
    const hold = holdProjectShare(h, made.projectId);
    const late = grantOnProject(h.ctx, made.projectId);
    await hold.held;
    const changed =
      change === "remove"
        ? run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO })
        : run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "guest" });
    await tick(); // every fake answers in a microtask: the change has finished, or it is waiting for the consumer
    hold.release();
    await Promise.all([late, changed]);
    if (change === "remove") {
      assert.deepEqual(onProject(h, made.projectId, LEO), [], "the removed member holds nothing on the project");
      assert.equal(
        h.rows("SELECT * FROM projects_member WHERE projectId = ? AND principal = ?", made.projectId, LEO).length,
        0,
      );
    } else {
      assert.deepEqual(
        onProject(h, made.projectId, LEO),
        ["view"],
        "after the change to Guest, Leo holds View and nothing more",
      );
    }
    assert.deepEqual(onProject(h, made.projectId, DANA), ["manage"], "the maker still leads");
  });
}

test("a remove that arrives while a role for the same person is still queued behind the consumer removes them once the role lands: the last press wins", async () => {
  const h = harness();
  const made = await run(h, "projects.create", { type: "project", title: "Race 2", idempotencyKey: key() });
  const hold = holdProjectShare(h, made.projectId);
  const late = grantOnProject(h.ctx, made.projectId); // the consumer is in the project's queue, its first write held
  await hold.held;
  const setting = run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" }); // queued behind it
  const removing = run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO }); // pressed after the set
  await tick();
  hold.release();
  const [, , removed] = await Promise.all([late, setting, removing]);
  assert.deepEqual(removed, { removed: true }, "the remove found the role the earlier press gave");
  assert.equal(
    h.rows("SELECT * FROM projects_member WHERE projectId = ? AND principal = ?", made.projectId, LEO).length,
    0,
    "Leo is not in the project",
  );
  assert.deepEqual(onProject(h, made.projectId, LEO), [], "and holds nothing on it");
});

test("removing someone from a project fails plainly when they cannot be taken out of its channel: it never answers removed while they stay in", async () => {
  const h = harness();
  const made = await run(h, "projects.create", { type: "project", title: "Channel", idempotencyKey: key() });
  await run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" });
  h.world.handlers["channels.members.remove"] = () => {
    throw Object.assign(new Error("refused"), { error: { code: "permission.no_grant", message: "refused" } });
  };
  await assert.rejects(
    run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO }),
    (e: { error?: { code?: string } }) => e.error?.code === "permission.no_grant",
  );
  assert.equal(
    h.rows("SELECT * FROM projects_member WHERE projectId = ? AND principal = ?", made.projectId, LEO).length,
    1,
    "the role stays, so a retry finishes the job",
  );
});

test("a remove decides its channel is gone only when the channel itself cannot be found, never from a refusal dressed as not-found", async () => {
  const h = harness();
  const made = await run(h, "projects.create", { type: "project", title: "Hidden channel", idempotencyKey: key() });
  await run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" });
  // an invite-only channel answers not_found to someone who is not in it; the channel is still there
  h.world.handlers["channels.members.remove"] = () => {
    throw Object.assign(new Error("hidden"), {
      error: { code: "validation.not_found", message: "That channel does not exist." },
    });
  };
  await assert.rejects(run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO }));
  assert.equal(
    h.rows("SELECT * FROM projects_member WHERE projectId = ? AND principal = ?", made.projectId, LEO).length,
    1,
    "nothing is reported removed while the person may still be in the channel",
  );
  // the channel really is gone: the remove goes through
  h.world.handlers["channels.get"] = () => {
    throw Object.assign(new Error("gone"), {
      error: { code: "validation.not_found", message: "That channel does not exist." },
    });
  };
  assert.deepEqual(await run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO }), {
    removed: true,
  });
});

test("a remove that failed half-way is finished by the next call: everything the project gave is gone", async () => {
  const h = harness();
  const made = await run(h, "projects.create", { type: "project", title: "Half", idempotencyKey: key() });
  await run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" });
  const real = h.world.handlers["channels.members.remove"]!;
  let once = true;
  h.world.handlers["channels.members.remove"] = (i, o) => {
    if (once) {
      once = false;
      throw Object.assign(new Error("busy"), { error: { code: "internal.unavailable", message: "busy" } });
    }
    return real(i, o);
  };
  await assert.rejects(run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO }));
  assert.deepEqual(
    await run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO }),
    { removed: true },
    "the second call finishes the job",
  );
  assert.equal(
    h.rows("SELECT * FROM projects_member WHERE projectId = ? AND principal = ?", made.projectId, LEO).length,
    0,
  );
  assert.deepEqual(
    h.world.grants.filter((g) => g.subject.id === LEO),
    [],
    "nothing on the project, its folder or its channel",
  );
  assert.equal(h.world.channelPeople.get(made.channelId)?.has(LEO) ?? false, false, "out of the channel");
});

test("an archived project channel is recognised by its reason, not its words: the role still changes; a refusal with other reasons is said", async () => {
  const h = harness();
  const made = await run(h, "projects.create", { type: "project", title: "Archived", idempotencyKey: key() });
  const refuse = (details: Record<string, unknown> | undefined, message: string) => {
    h.world.handlers["channels.members.add"] = () => {
      throw Object.assign(new Error(message), {
        error: { code: "validation.bad_input", message, ...(details ? { details } : {}) },
      });
    };
  };
  // the chat module's archived refusal carries reason archived, whatever its words say
  refuse({ reason: "archived" }, "This chat is closed for now.");
  await run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" });
  assert.deepEqual(
    onProject(h, made.projectId, LEO),
    ["edit"],
    "the role changed although the channel takes no one in",
  );
  // the word "archived" in some other refusal is not the archived case
  refuse(undefined, "The archived settings say no.");
  await assert.rejects(
    () => run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "lead" }),
    /archived settings say no/,
  );
});

for (const [had, what] of [[undefined, "nothing"], ["guest", "the role they had"]] as const)
  test(`a role refused part way leaves the person with ${what}, and the refusal is a plain sentence`, async () => {
    const h = harness();
    const made = await run(h, "projects.create", { type: "project", title: "Half", idempotencyKey: key() });
    await grantOnProject(h.ctx, made.projectId);
    if (had) await run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: had });
    const holds = (): string[] =>
      h.world.grants.filter((g) => g.subject.id === LEO).map((g) => `${g.resource.type} ${g.level}`).sort();
    const was = holds();
    assert.equal(was.length > 0, had !== undefined);
    const real = h.world.handlers["access.share"]!;
    h.world.handlers["access.share"] = (i, o) => {
      if (i.resource.type === "channel" && i.level === "edit")
        throw Object.assign(new Error("no"), { error: { code: "permission.no_grant", message: "sharing needs edit on this" } });
      return real(i, o);
    };
    await assert.rejects(
      run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" }),
      (e: { error?: { code?: string; message?: string } }) =>
        e.error?.code === "permission.no_grant" && /^You can not add people to this project\./.test(e.error.message ?? ""),
    );
    assert.deepEqual(holds(), was);
  });

test("an agent asked for a project with others in it makes it without them and says who is missing; its person gets them all", async () => {
  const input = {
    type: "project",
    title: "With others",
    lead: LEO,
    members: [
      { principal: MAYA, role: "member" },
      { principal: BOT, role: "member" },
    ],
  };
  const h = harness({ principal: { kind: "agent", id: BOT }, actingFor: DANA });
  const out = await run(h, "projects.create", { ...input, idempotencyKey: key() });
  assert.equal(
    out.note,
    `The project is ready. Name of ${LEO} and Name of ${MAYA} are not in it yet. Name of ${DANA} can add them under Add people.`,
  );
  const asked = h.world.calls.filter((c) => c.cap === "channels.create");
  assert.deepEqual(asked.map((c) => [c.input.memberIds, c.input.agentIds]), [[[DANA], [BOT]]]);
  assert.ok(!h.world.grants.some((g) => [LEO, MAYA].includes(g.subject.id)), "nobody else holds anything");

  // another agent is left out as a person is; the person's own Assistant comes in
  const helper = "agt_01J00000000000000000000008";
  const assistant = "agt_01J00000000000000000000009";
  const a = harness({ principal: { kind: "agent", id: BOT }, actingFor: DANA });
  a.world.handlers["agents.assistant_of"] = () => ({ agentId: assistant });
  const two = await run(a, "projects.create", {
    type: "project",
    title: "With agents",
    lead: helper,
    members: [{ principal: assistant, role: "member" }],
    idempotencyKey: key(),
  });
  assert.equal(
    two.note,
    `The project is ready. Name of ${helper} is not in it yet. Name of ${DANA} can add them under Add people.`,
  );
  const chats = a.world.calls.filter((c) => c.cap === "channels.create");
  assert.deepEqual(chats.map((c) => c.input.agentIds), [[assistant]]);
  assert.ok(!a.world.grants.some((g) => g.subject.id === helper), "the other agent holds nothing");

  const p = harness();
  const own = await run(p, "projects.create", { ...input, idempotencyKey: key() });
  assert.equal(own.note, undefined);
  assert.ok(p.world.grants.some((g) => g.subject.id === MAYA) && p.world.grants.some((g) => g.subject.id === LEO));
});

test("an agent that names somebody who was removed is refused before anything is made, not told they can be added later", async () => {
  const h = harness({ principal: { kind: "agent", id: BOT }, actingFor: DANA });
  const real = h.world.handlers["access.principals.get"]!;
  h.world.handlers["access.principals.get"] = (i, o) =>
    i.principal.id === LEO ? { principal: { id: LEO, kind: "person", name: "Leo", status: "removed" } } : real(i, o);
  await assert.rejects(
    run(h, "projects.create", { type: "project", title: "Gone", members: [{ principal: LEO, role: "member" }], idempotencyKey: key() }),
    (e: { error?: { code?: string } }) => e.error?.code === "validation.bad_input",
  );
  assert.ok(!h.world.calls.some((c) => c.cap === "channels.create" || c.cap === "records.create"), "nothing is made");
});

for (const change of ["add", "remove"] as const)
  test(`the project gets a new chat while somebody waits to be ${change === "add" ? "added" : "removed"}: it happens on the new chat`, async () => {
    const h = harness();
    const made = await run(h, "projects.create", { type: "project", title: "Moved", idempotencyKey: key() });
    if (change === "remove") await run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" });
    const hold = holdProjectShare(h, made.projectId);
    const late = grantOnProject(h.ctx, made.projectId);
    await hold.held;
    const changed =
      change === "add"
        ? run(h, "projects.members.set", { projectId: made.projectId, principal: LEO, role: "member" })
        : run(h, "projects.members.remove", { projectId: made.projectId, principal: LEO });
    await tick(); // the change has read the project, and waits behind the consumer
    h.world.channelPeople.set("chn_new", new Set(change === "remove" ? [DANA, LEO] : [DANA]));
    h.db.run("UPDATE projects_project SET channelId = 'chn_new' WHERE projectId = ?", made.projectId);
    hold.release();
    await Promise.all([late, changed]);
    assert.equal(h.world.channelPeople.get("chn_new")!.has(LEO), change === "add");
  });
