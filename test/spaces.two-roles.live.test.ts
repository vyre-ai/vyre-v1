// A member who is also made an admin is shown, and treated, as an admin: the tile that clients and agents read says so (ticket 753). Booted daemon, two people.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";
import { join } from "./project-goal-kit.ts";

test("a member who is also made an admin reads Admin", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const bea = await join(d, "bea");
    assert.equal(((await bea("spaces.switcher", {})).data as unknown as { role: string }).role, "Member");
    const roles = (await call(d, "access.roles.list", {})).data.roles as Array<{ id: string; name: string }>;
    const people = (await call(d, "access.principals.list", {})).data as unknown as { principals: Array<{ kind: string; id: string; name: string }> };
    const person = people.principals.find((p) => p.name === "bea Test");
    assert.ok(person, JSON.stringify(people));
    const given = await call(d, "access.roles.assign", { subject: { kind: "person", id: person!.id }, roleId: roles.find((r) => r.name === "Admin")!.id, idempotencyKey: "two-roles" });
    assert.equal(given.status, 200, JSON.stringify(given.data));
    await d.hooks?.pump?.();
    const tile = await bea("spaces.switcher", {});
    assert.equal((tile.data as unknown as { role: string }).role, "Admin", tile.body);
  } finally {
    await d.stop();
  }
});
