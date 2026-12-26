// Suspend, reactivate and the removal wizard (spec 2.1, 3.10; golden 9): each kind of thing the person owns has a default, reassignments go to a named member with a diff,
// held sends are dropped, every device of the person ends, and a refused removal changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { codeOf, harness } from "../fixtures/db.ts";
import { KINDS, WIZARD } from "../handlers/remove.ts";
import { fail } from "../../../host/src/routes/errors.ts";

const DAY = 24 * 3_600_000;

function world() {
  const h = harness();
  h.person("usr_bob", "Bob");
  h.person("usr_cara", "Cara");
  h.world.devices.set("usr_bob", [{ id: "dev_b1" }, { id: "dev_b2" }]);
  h.world.devices.set("usr_cara", [{ id: "dev_c1" }]);
  const sample = (type: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ type, id: `${type}_${i}`, title: `${type} ${i}` }));
  h.world.owned.set("usr_bob", {
    routines: { count: 3, sample: sample("routine", 3) },
    automations: { count: 2, sample: sample("automation", 2) },
    agents: { count: 1, sample: sample("agent", 1) },
    records: { count: 40, sample: sample("record", 8) },
    files: { count: 5, sample: sample("file", 5) },
    channels: { count: 2, sample: sample("channel", 2) },
    projects: { count: 1, sample: sample("project", 1) },
    mailbox_connections: { count: 1, sample: sample("connection", 1) },
    vault_mine: { count: 4, sample: [] },
    private_chats: { count: 7, sample: [] },
    memory_from_you: { count: 12, sample: [] },
  });
  h.world.holds = [
    { id: "hld_1", taskId: "tsk_1", principal: { id: "usr_bob" } },
    { id: "hld_2", taskId: "tsk_2", principal: { id: "agt_x" }, actingFor: "usr_bob" },
    { id: "hld_3", taskId: "tsk_3", principal: { id: "usr_cara" } },
  ];
  return h;
}
const rowOf = (h: ReturnType<typeof harness>, id: string) =>
  h.raw.rows("members_status").find((r) => r["person_id"] === id);

test("suspending ends the person's devices, says so once, and reactivating undoes it", async () => {
  const h = world();
  const a = h.as("usr_admin");
  h.events.length = 0;
  await handlers["members.suspend"](a, { personId: "usr_bob", reason: "on leave" });
  await handlers["members.suspend"](a, { personId: "usr_bob" });
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload]),
    [["principal.suspended", { principalId: "usr_bob", reason: "on leave" }]],
  );
  assert.equal(rowOf(h, "usr_bob")!["status"], "suspended");
  assert.ok(
    h.world.devices.get("usr_bob")!.every((d) => d.revokedAt !== undefined),
    "both devices ended",
  );
  assert.ok(
    h.world.devices.get("usr_cara")!.every((d) => d.revokedAt === undefined),
    "nobody else's",
  );
  h.events.length = 0;
  await handlers["members.reactivate"](a, { personId: "usr_bob" });
  await handlers["members.reactivate"](a, { personId: "usr_bob" });
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["principal.reactivated"],
  );
  assert.equal(rowOf(h, "usr_bob"), undefined);
});

test("you cannot suspend or remove yourself or the owner", async () => {
  const h = world();
  const a = h.as("usr_admin");
  for (const [fn, input] of [
    ["members.suspend", { personId: "usr_admin" }],
    ["members.suspend", { personId: "usr_owner" }],
    ["members.remove", { personId: "usr_admin", plan: [] }],
    ["members.remove", { personId: "usr_owner", plan: [] }],
    ["members.remove_preview", { personId: "usr_admin" }],
    ["members.remove_preview", { personId: "usr_owner" }],
  ] as const) {
    await assert.rejects(
      (handlers[fn] as (c: typeof a, i: unknown) => Promise<unknown>)(a, input),
      (e) => codeOf(e) === "validation.precondition_failed",
      `${fn} ${input.personId}`,
    );
  }
  assert.equal(h.events.length, 0);
  assert.equal(h.world.applied.length, 0);
});

test("the wizard lists every kind with its default, the choices, who gets reassigned things and how long exports last", async () => {
  const h = world();
  const out = await handlers["members.remove_preview"](h.as("usr_admin"), { personId: "usr_bob" });
  assert.deepEqual(
    out.items.map((i) => i.kind),
    [...KINDS],
  );
  assert.equal(out.exportUntil, h.now() + 30 * DAY);
  const by = Object.fromEntries(out.items.map((i) => [i.kind, i]));
  assert.deepEqual(Object.fromEntries(out.items.map((i) => [i.kind, i.defaultAction])), {
    routines: "pause",
    automations: "reassign",
    agents: "reassign",
    records: "reassign",
    files: "reassign",
    channels: "reassign",
    projects: "reassign",
    mailbox_connections: "revoke",
    vault_mine: "export",
    private_chats: "retain",
    memory_from_you: "keep",
  });
  for (const k of KINDS) assert.deepEqual(by[k]!.options, [...WIZARD[k].options]);
  assert.equal(by["records"]!.count, 40);
  assert.equal(by["records"]!.sample.length, 5, "a sample, not a dump");
  assert.equal(by["records"]!.reassignTo, "usr_admin");
  assert.equal(by["mailbox_connections"]!.reassignTo, undefined);
  assert.equal(by["vault_mine"]!.reassignTo, undefined, "Mine items are never handed to someone else");
  assert.deepEqual(by["private_chats"]!.options, ["retain", "delete"]);
  assert.equal(h.world.applied.length, 0, "a preview changes nothing");
});

test("golden 9: removing a person applies the wizard defaults, drops their held sends, ends their devices and takes their access away", async () => {
  const h = world();
  const a = h.as("usr_admin");
  const preview = await handlers["members.remove_preview"](a, { personId: "usr_bob" });
  h.events.length = 0;
  h.calls.length = 0;
  await handlers["members.remove"](a, { personId: "usr_bob", plan: [], reason: "left the firm" });
  // the transfer diff: what was applied is what the preview promised, kind by kind, to the person who removed them; channels after projects, and automations last, when the agents they ask have their new owner
  const last = (i: { kind: string }): number => ["channels", "automations"].indexOf(i.kind);
  assert.deepEqual(
    h.world.applied,
    preview.items
      .filter((i) => i.count > 0)
      .sort((x, y) => last(x) - last(y))
      .map((i) => ({
        person: "usr_bob",
        kind: i.kind,
        action: i.defaultAction,
        ...(i.defaultAction === "reassign" && i.reassignTo ? { to: i.reassignTo } : {}),
      })),
  );
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["principal.suspended", "member.removal_plan_applied", "principal.suspended", "member.removed"],
    "out first, announced last",
  );
  const applied = h.events[1]!.payload as {
    personId: string;
    kinds: { kind: string; action: string; count: number }[];
  };
  assert.equal(applied.kinds.length, 11);
  assert.deepEqual(
    applied.kinds.find((k) => k.kind === "records"),
    { kind: "records", action: "reassign", count: 40 },
  );
  assert.deepEqual(h.events[3]!.payload, { personId: "usr_bob", by: "usr_admin", reason: "left the firm" });
  // access is gone: roles, groups, devices
  const bob = h.world.principals.get("usr_bob")!;
  assert.deepEqual([bob.roles, bob.groups], [[], []]);
  assert.ok(h.world.devices.get("usr_bob")!.every((d) => d.revokedAt !== undefined));
  assert.ok(h.world.devices.get("usr_cara")!.every((d) => d.revokedAt === undefined));
  // Gate rejectAllOf: what Bob asked for, and what an agent asked for on his behalf, is dropped; Cara's hold stays
  assert.deepEqual(
    h.world.holds.map((x) => x.id),
    ["hld_3"],
  );
  assert.deepEqual(
    h.calls
      .filter((c) => c.cap === "gate.deny")
      .map((c) => (c.input as { holdId: string; mode: string }).holdId + ":" + (c.input as { mode: string }).mode),
    ["hld_1:drop", "hld_2:drop"],
  );
  // the order of the trace: the person is out and their devices ended, then access, then holds
  const caps = h.calls.map((c) => c.cap);
  const order = ["host.hook.call.members.lock_out", "devices.list", "access.roles.unassign", "gate.holds.list"].map((c) => caps.indexOf(c));
  assert.ok(order[0]! >= 0);
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  const st = rowOf(h, "usr_bob")!;
  assert.equal(st["status"], "removed");
  assert.equal(st["key_rotation_pending"], 1, "the Space key epoch still has to rotate on an admin's device");
  assert.equal(st["export_until"], h.now() + 30 * DAY);
  assert.equal((JSON.parse(String(st["plan"])) as unknown[]).length, 11);
  // once is enough
  h.events.length = 0;
  await handlers["members.remove"](a, { personId: "usr_bob", plan: [] });
  assert.equal(h.events.length, 0);
  await assert.rejects(
    handlers["members.reactivate"](a, { personId: "usr_bob" }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  await assert.rejects(
    handlers["members.suspend"](a, { personId: "usr_bob" }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  await assert.rejects(
    handlers["members.remove_preview"](a, { personId: "usr_bob" }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
});

test("the plan can choose: a named person gets the records, private chats are deleted instead of retained", async () => {
  const h = world();
  await handlers["members.remove"](h.as("usr_admin"), {
    personId: "usr_bob",
    plan: [
      { kind: "records", action: "reassign", to: "usr_cara" },
      { kind: "private_chats", action: "delete" },
      { kind: "routines", action: "delete" },
    ],
  });
  const got = Object.fromEntries(h.world.applied.map((x) => [x.kind, x]));
  assert.deepEqual(got["records"], { person: "usr_bob", kind: "records", action: "reassign", to: "usr_cara" });
  assert.equal(got["private_chats"]!.action, "delete");
  assert.equal(got["routines"]!.action, "delete");
  assert.equal(got["files"]!.to, "usr_admin", "kinds the plan leaves out take the default");
});

test("whoever gets the agents is asked about too, so the AI teammate of a project closed to them does not go there", async () => {
  const h = world();
  const a = h.as("usr_admin");
  let takers: readonly string[] = [];
  const owned = { ...a.owned!, handOnClosedProjects: async (_gone: string, to: readonly string[]) => void (takers = to) };
  await handlers["members.remove"]({ ...a, owned }, { personId: "usr_bob", plan: [{ kind: "agents", action: "reassign", to: "usr_cara" }] });
  assert.ok(takers.includes("usr_cara"), String(takers));
});

test("a bad plan is refused whole, before anything is touched", async () => {
  const h = world();
  const a = h.as("usr_admin");
  await handlers["members.suspend"](a, { personId: "usr_cara" });
  h.events.length = 0;
  const refuse = async (plan: unknown[], want: string, why: string) => {
    await assert.rejects(
      handlers["members.remove"](a, { personId: "usr_bob", plan: plan as never }),
      (e) => codeOf(e) === want,
      why,
    );
    assert.equal(h.world.applied.length, 0, why);
    assert.equal(rowOf(h, "usr_bob"), undefined, why);
    assert.equal(h.events.length, 0, why);
    assert.deepEqual(h.world.principals.get("usr_bob")!.roles, ["rol_member"], why);
  };
  await refuse(
    [{ kind: "records", action: "reassign", to: "usr_bob" }],
    "validation.precondition_failed",
    "to the person being removed",
  );
  await refuse(
    [{ kind: "records", action: "reassign", to: "usr_cara" }],
    "validation.precondition_failed",
    "to a suspended member",
  );
  await refuse([{ kind: "records", action: "reassign", to: "usr_nobody" }], "validation.not_found", "to nobody");
  await refuse([{ kind: "nope", action: "keep" }], "validation.bad_input", "unknown kind");
  await refuse([{ kind: "mailbox_connections", action: "delete" }], "validation.bad_input", "action not offered");
  await refuse(
    [
      { kind: "files", action: "reassign" },
      { kind: "files", action: "retain" },
    ],
    "validation.bad_input",
    "kind twice",
  );
});

test("things under a legal hold block a delete, and the refusal changes nothing", async () => {
  const h = world();
  const a = h.as("usr_admin");
  h.world.heldItems = 2;
  await assert.rejects(
    handlers["members.remove"](a, { personId: "usr_bob", plan: [{ kind: "vault_mine", action: "delete" }] }),
    (e) => codeOf(e) === "permission.on_hold",
  );
  assert.equal(h.world.applied.length, 0);
  assert.equal(rowOf(h, "usr_bob"), undefined);
  // the defaults delete nothing, so a hold does not stop a removal
  await handlers["members.remove"](a, { personId: "usr_bob", plan: [] });
  assert.equal(rowOf(h, "usr_bob")!["status"], "removed");
});

test("an agent never removes a person on its own say-so", async () => {
  const h = world();
  const agent = { ...h.as("usr_admin"), principal: { kind: "agent", id: "agt_helper" } };
  await assert.rejects(
    handlers["members.remove"](agent, { personId: "usr_bob", plan: [] }),
    (e) => codeOf(e) === "permission.needs_approval",
  );
  assert.equal(h.world.applied.length, 0);
  assert.equal(h.events.length, 0);
});

test("an agent removes a person after somebody said yes: that person is named, and gets what was theirs", async () => {
  const h = world();
  const agent = { ...h.as("usr_admin"), principal: { kind: "agent", id: "agt_helper" }, approvedBy: "usr_cara" };
  await handlers["members.remove"](agent, { personId: "usr_bob", plan: [] });
  assert.equal(rowOf(h, "usr_bob")!["by"], "usr_cara");
  assert.equal((h.events.find((e) => e.name === "member.removed")!.payload as { by: string }).by, "usr_cara");
  assert.ok(JSON.stringify(h.world.applied).includes("usr_cara"));
  assert.ok(!JSON.stringify(h.world.applied).includes("agt_helper"));
});

test("a yes from the person who is to go, or from no person, removes nobody", async () => {
  for (const approvedBy of ["usr_bob", "agt_other"]) {
    const h = world();
    const agent = { ...h.as("usr_admin"), principal: { kind: "agent", id: "agt_helper" }, approvedBy };
    await assert.rejects(handlers["members.remove"](agent, { personId: "usr_bob", plan: [] }));
    assert.equal(h.world.applied.length, 0);
    assert.equal(h.events.length, 0);
  }
});

test("a suspended person can still be removed, and a removal of someone unknown is not found", async () => {
  const h = world();
  const a = h.as("usr_admin");
  await handlers["members.suspend"](a, { personId: "usr_bob" });
  h.events.length = 0;
  await handlers["members.remove"](a, { personId: "usr_bob", plan: [] });
  assert.equal(rowOf(h, "usr_bob")!["status"], "removed");
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["member.removal_plan_applied", "principal.suspended", "member.removed"],
  );
  await assert.rejects(
    handlers["members.remove"](a, { personId: "usr_ghost", plan: [] }),
    (e) => codeOf(e) === "validation.not_found",
  );
});

test("a step of the hand-over that fails stops the removal: the person is out, nothing is announced, and a second try finishes it", async () => {
  const h = world();
  const a = h.as("usr_admin");
  const real = a.owned!.apply;
  let broken = true;
  const flaky = {
    ...a,
    owned: {
      ...a.owned!,
      apply: async (...x: Parameters<typeof real>) => {
        if (broken && x[1] === "files") throw new Error("the disk is full");
        return real(...x);
      },
    },
  };
  await assert.rejects(handlers["members.remove"](flaky, { personId: "usr_bob", plan: [] }), /the disk is full/);
  assert.equal(rowOf(h, "usr_bob")!["status"], "suspended");
  assert.equal(h.world.principals.get("usr_bob")!.status, "suspended");
  assert.ok(h.world.devices.get("usr_bob")!.every((d) => d.revokedAt !== undefined));
  assert.ok(!h.events.some((e) => e.name === "member.removed" || e.name === "member.removal_plan_applied"));
  broken = false;
  await handlers["members.remove"](flaky, { personId: "usr_bob", plan: [] });
  assert.equal(rowOf(h, "usr_bob")!["status"], "removed");
  assert.equal(h.events.filter((e) => e.name === "member.removed").length, 1);
});

test("a suspension that was cut off before it locked the person out is finished by the next one", async () => {
  const h = world();
  const a = h.as("usr_admin");
  // the row is saved at once; what locks the person out is saved when the call ends, and here it never ended
  await handlers["members.suspend"](a, { personId: "usr_bob", reason: "on leave" });
  h.world.principals.get("usr_bob")!.status = "active";
  delete h.world.devices.get("usr_bob")![1]!.revokedAt;
  h.events.length = 0;
  await handlers["members.suspend"](a, { personId: "usr_bob" });
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload]),
    [["principal.suspended", { principalId: "usr_bob", reason: "on leave" }]],
  );
  assert.ok(h.world.devices.get("usr_bob")!.every((d) => d.revokedAt !== undefined));
});

test("a held send that can not be dropped stops the removal, one that somebody just decided does not", async () => {
  for (const [reason, code, stops] of [
    ["not_held", "validation.precondition_failed", false],
    ["sending", "validation.precondition_failed", false],
    ["other", "validation.precondition_failed", true],
    ["", "internal.unavailable", true],
  ] as const) {
    const h = world();
    const a = h.as("usr_admin");
    const ctx = {
      ...a,
      call: async (cap: string, i: unknown) => {
        if (cap === "gate.deny") throw fail(code, "0".repeat(32), { details: { reason } });
        return a.call(cap, i);
      },
    };
    const done = handlers["members.remove"](ctx, { personId: "usr_bob", plan: [] });
    if (stops) await assert.rejects(done, (e) => codeOf(e) === code);
    else await done;
    assert.equal(rowOf(h, "usr_bob")!["status"], stops ? "suspended" : "removed", reason);
  }
});

test("somebody with hundreds of held sends leaves none of them behind", async () => {
  const h = world();
  h.world.holds = Array.from({ length: 450 }, (_, n) => ({
    id: `hld_${n}`,
    taskId: `tsk_${n}`,
    principal: { id: n % 3 === 0 ? "usr_admin" : "usr_bob" },
  }));
  await handlers["members.remove"](h.as("usr_admin"), { personId: "usr_bob", plan: [] });
  assert.equal(h.world.holds.length, 150);
  assert.ok(h.world.holds.every((x) => x.principal.id === "usr_admin"));
});
