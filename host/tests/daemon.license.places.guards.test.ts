// Each place check on roles, groups, coming back and open invites, through the real daemon. Each fails when the protection it names is removed.
// Boots the real daemon (startDaemon, through license-places-fixture.ts), so the runner counts it slow.
import test from "node:test";
import { assign, done, fill, group, groupRef, guests, k, members, person, refused, withHost } from "./license-places-fixture.ts";

test("a role given to a group, or a guest joining a group that holds one, needs a free place", { timeout: 300_000 }, () =>
  withHost(async (h) => {
    const [inGroup, joiner] = (await guests(h, 2)) as [string, string];
    const waiting = await group(h, [inGroup]);
    const holding = await group(h);
    await h.ok("access.roles.assign", { subject: groupRef(holding), roleId: "rol_member", idempotencyKey: k() });
    await fill(h);
    refused(await assign(h, groupRef(waiting), "rol_member"), "the role given to the group");
    refused(await h.post("access.groups.add_member", { groupId: holding, member: person(joiner), idempotencyKey: k() }), "joining the group");
  }),
);

test("a suspended person needs a free place to come back, and an open invite holds one", { timeout: 300_000 }, () =>
  withHost(async (h) => {
    const [personId] = (await members(h, 1)) as [string];
    await h.ok("members.suspend", { personId });
    await h.install(30);
    const used = await h.used();
    await h.install(used);
    refused(await h.post("members.reactivate", { personId }), "full");
    await h.install(used + 1);
    await h.invite("rol_member");
    refused(await h.post("members.reactivate", { personId }), "the last place is held by an open invite");
    await h.install(used + 2);
    done(await h.post("members.reactivate", { personId }), "a place was added");
  }),
);

test("a guest made a member cannot take the place an open invite holds", { timeout: 300_000 }, () =>
  withHost(async (h) => {
    const [guest] = (await guests(h, 1)) as [string];
    await h.install(30);
    const used = await h.used();
    await h.install(used + 1);
    await h.invite("rol_member");
    refused(await assign(h, person(guest), "rol_member"), "the last place is held by an open invite");
    await h.install(used + 2);
    done(await assign(h, person(guest), "rol_member"), "a place was added");
  }),
);
