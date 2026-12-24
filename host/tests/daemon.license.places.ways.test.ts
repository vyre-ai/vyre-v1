// The ways a reviewer took a place without being asked: a role with nothing in it, the Space given to a guest, two at the same moment.
// Boots the real daemon (startDaemon, through license-places-fixture.ts), so the runner counts it slow.
import test from "node:test";
import assert from "node:assert/strict";
import { assign, done, fill, group, groupRef, guests, k, members, person, refused, space, withHost, type Answer } from "./license-places-fixture.ts";

test("a role with nothing in it takes a place from the start, so filling it later adds nobody", { timeout: 180_000 }, () =>
  withHost(async (h) => {
    const role = ((await h.ok("access.roles.create", { name: "Empty", idempotencyKey: k() }))["role"] as { id: string }).id;
    await h.install(30);
    const before = await h.used();
    await h.install(before + 1);
    await h.join(role);
    assert.equal(await h.used(), before + 1);
  }),
);

test("the Space given to a guest, by any way in, needs a free place", { timeout: 300_000 }, () =>
  withHost(async (h) => {
    const [shared, excepted, grouped, asked] = (await guests(h, 4)) as [string, string, string, string];
    const withView = await group(h);
    await h.ok("access.share", { resource: space, subject: groupRef(withView), level: "view", idempotencyKey: k() });
    const holding = await group(h, [grouped]);
    // somebody with no role and nothing shared with them is outside the company, and may not ask
    await h.ok("access.roles.unassign", { subject: person(asked), roleId: "rol_guest", idempotencyKey: k() });
    const outside = await h.as(asked, "access.request", { resource: space, level: "view", idempotencyKey: k() });
    assert.equal(outside.status, 403, outside.text);
    // one shared folder is enough to be a guest who may
    const { roots } = (await h.ok("files.tree", {})) as unknown as { roots: { key: string; folderId?: string }[] };
    const top = roots.find((r) => r.key === "personal")!.folderId!;
    const { folder } = (await h.ok("files.folder.create", { parentId: top, name: "For the guest", idempotencyKey: k() })) as { folder: { folderId: string } };
    await h.ok("access.share", { resource: { type: "folder", id: folder.folderId }, subject: person(asked), level: "view", idempotencyKey: k() });
    const asking = await h.as(asked, "access.request", { resource: space, level: "view", idempotencyKey: k() });
    done(asking, "a guest asks for the Space");
    const requestId = (asking.data["request"] as { id: string }).id;
    const full = await fill(h);

    const ways: [string, () => Promise<Answer>][] = [
      ["share with the guest", () => h.post("access.share", { resource: space, subject: person(shared), level: "view", idempotencyKey: k() })],
      ["share with Everyone", () => h.post("access.share", { resource: space, subject: groupRef("grp_everyone"), level: "view", idempotencyKey: k() })],
      ["share with the guest\x27s group", () => h.post("access.share", { resource: space, subject: groupRef(holding), level: "view", idempotencyKey: k() })],
      ["Everyone\x27s defaults", () => h.post("access.groups.defaults_set", { grants: [{ resource: space, level: "view" }] })],
      ["a yes to the guest\x27s request", () => h.post("access.requests.approve", { requestId })],
      ["handing the Space over", () => h.post("access.make_owner", { resource: space, personId: shared, idempotencyKey: k() })],
      ["an exception", () => h.post("access.exceptions.set", { subject: person(excepted), effect: "allow", perms: ["records.export"], idempotencyKey: k() })],
      ["a group that sees the Space", () => h.post("access.groups.add_member", { groupId: withView, member: person(asked), idempotencyKey: k() })],
    ];
    for (const [what, way] of ways) refused(await way(), what);
    await h.install(30);
    assert.equal(await h.used(), full, "nothing was changed by a refused way");
    await h.install(full + 1);
    done(await h.post("access.share", { resource: space, subject: person(shared), level: "view", idempotencyKey: k() }), "one place free");
    assert.equal(await h.used(), full + 1);
  }),
);

test("three at once cannot share the last place", { timeout: 300_000 }, () =>
  withHost(async (h) => {
    const back = await members(h, 4);
    for (const personId of back) await h.ok("members.suspend", { personId });
    const up = await guests(h, 3);
    const race = async (what: string, ways: (() => Promise<Answer>)[]): Promise<void> => {
      await h.install(30);
      const used = await h.used();
      await h.install(used + 1);
      const got = await Promise.all(ways.map((way) => way()));
      assert.deepEqual(got.map((a) => a.status).sort(), [200, 403, 403], `${what}: ${got.map((a) => a.text).join(" ")}`);
    };
    await race("reactivate", back.slice(0, 3).map((personId) => () => h.post("members.reactivate", { personId })));
    await race("assign", up.map((id) => () => assign(h, person(id), "rol_member")));
    // invites share the turn: one sent while a person is coming back must see them counted
    const invite = () => h.post("members.invites.create", { role: "rol_member", idempotencyKey: k() });
    await race("invite", [() => h.post("members.reactivate", { personId: back[3] }), invite, invite]);
  }),
);

test("a share of the Space that ran out is not brought back without a place", { timeout: 300_000 }, () =>
  withHost(async (h) => {
    const [guest] = (await guests(h, 1)) as [string];
    const shared = await h.ok("access.share", { resource: space, subject: person(guest), level: "view", conditions: { expiresAt: Date.now() + 2000 }, idempotencyKey: k() });
    const grantId = (shared as { grant: { id: string } }).grant.id;
    await new Promise((r) => setTimeout(r, 2500));
    await h.install(30);
    const full = await h.used();
    await h.install(full);
    const later = { grantId, conditions: { expiresAt: Date.now() + 3_600_000 } };
    refused(await h.post("access.grants.update", later), "a later end date");
    await h.install(full + 1);
    done(await h.post("access.grants.update", later), "one place free");
    assert.equal(await h.used(), full + 1);
  }),
);
