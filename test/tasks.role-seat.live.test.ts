// A question put to a role ("Admins") is shown to and answered by the people who have that role at that moment, not by everybody who may use tasks.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, req, me } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const admins = { kind: "role", id: "admin" } as const;

test("only those who have the role see and answer its question, and losing the role ends it at once", { timeout: 300_000 }, async () =>
  modelled(async (d: Daemon, owner: Who) => {
    const O = as(d, owner.token);
    const a = await join(d, O, "Admin", "ann", "Ann");
    const ann = await me(d, "admin ann", a.token);
    const b = await join(d, O, "Member", "mia", "Mia");
    const mia = await me(d, "member mia", b.token);
    const ask = async (title: string): Promise<string> => (await ok(d, owner.token, "tasks.create", { kind: "answer", title, assigned: admins })).task.id as string;
    const shown = async (who: Who, scope: string): Promise<string[]> => (await ok(d, who.token, "tasks.list", { scope })).tasks.map((t) => t.title).filter((t) => /^Ask /.test(t)).sort();
    const press = (who: Who, taskId: string, action: string, note = "yes"): Promise<{ status: number }> => req(d, who.token, "tasks.act", { taskId, action, note, idempotencyKey: `${who.id}-${action}-${taskId}` });

    const [one, two] = [await ask("Ask one"), await ask("Ask two")];
    assert.deepEqual(await shown(owner, "mine"), ["Ask one", "Ask two"], "the owner");
    assert.deepEqual(await shown(ann, "mine"), ["Ask one", "Ask two"], "an admin");
    assert.deepEqual(await shown(mia, "mine"), [], "a member is not asked");

    assert.notEqual((await press(mia, one, "answer")).status, 200, "a member can not answer it");
    assert.notEqual((await req(d, mia.token, "tasks.take", { taskId: one, idempotencyKey: "mia-take" })).status, 200, "nor take it");
    assert.equal((await press(ann, one, "answer")).status, 200, "an admin answers");

    const roles = (await O("access.roles.list")).data.roles as { id: string; name: string }[];
    const off = await O("access.roles.unassign", { subject: { kind: "person", id: ann.id }, roleId: roles.find((r) => r.name === "Admin")!.id });
    assert.equal(off.status, 200, JSON.stringify(off.data));
    assert.deepEqual(await shown(ann, "mine"), [], "no longer an admin, no longer asked");
    assert.notEqual((await press(ann, two, "answer")).status, 200, "and can not answer");
    assert.equal((await press(owner, two, "answer")).status, 200);
  }),
);

test("a manager without the role can neither answer its question nor move it onto somebody else; who holds the role can hand it on", { timeout: 300_000 }, async () =>
  modelled(async (d: Daemon, owner: Who) => {
    const O = as(d, owner.token);
    const a = await join(d, O, "Admin", "ann", "Ann");
    const ann = await me(d, "admin ann", a.token);
    const unseen = await ok(d, owner.token, "tasks.create", { kind: "answer", title: "For the owner alone", assigned: { kind: "role", id: "owner" } });
    assert.equal((await req(d, ann.token, "tasks.get", { taskId: unseen.task.id })).status, 404, "an admin who is not on it does not see the owner's question");
    // the admin is on it to look it over, so the refusal below is about the role and not about seeing it
    const made = await ok(d, owner.token, "tasks.create", { kind: "answer", title: "Ask the owner", assigned: { kind: "role", id: "owner" }, reviewer: { kind: "person", id: ann.id } });
    const taskId = made.task.id as string;
    const move = (who: Who): Promise<{ status: number }> => req(d, who.token, "tasks.assign", { taskId, slot: "assigned", to: { kind: "person", id: ann.id }, idempotencyKey: `${who.id}-move` });

    assert.equal((await move(ann)).status, 422, "an admin does not take the owner's question for themselves");
    assert.notEqual((await req(d, ann.token, "tasks.act", { taskId, action: "answer", note: "yes", idempotencyKey: "ann-answer" })).status, 200);
    assert.equal((await move(owner)).status, 200, "the owner hands it on");
    assert.equal((await req(d, ann.token, "tasks.act", { taskId, action: "answer", note: "yes", idempotencyKey: "ann-answer-2" })).status, 200);
  }),
);
