// The last step of a channel becoming a project gives access to whoever is in the channel at that moment, not to whoever was when it began.
import test from "node:test";
import assert from "node:assert/strict";
import { grantOnProject } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import { run } from "../fixtures/seed.ts";

const MAYA = "usr_maya00000000000000000000000000";
type Made = { projectId: string; recordId: string; folderId: string; channelId: string };

async function begun(visibility: "public" | "invite") {
  const h = harness();
  const make = h.world.handlers["channels.create"]!;
  const { channel } = make({ name: "margins", visibility }) as { channel: { channelId: string; visibility: string; members?: unknown } };
  const people = new Set([MAYA]);
  h.world.channelPeople.set(channel.channelId, people);
  channel.members = [{ id: MAYA }];
  h.world.handlers["members.get"] ??= () => ({ member: { status: "active" } });
  const made = (await run(h, "projects.from_channel", { channelId: channel.channelId })) as Made;
  const everyone = () => h.world.grants.filter((g) => g.subject.id === "grp_everyone").length;
  const hers = () => h.world.grants.filter((g) => g.subject.id === MAYA).map((g) => g.resource.type).sort();
  return { h, channel, people, made, everyone, hers };
}
/** Runs once, right after the first grant of the last step. */
function whileItRuns(h: ReturnType<typeof harness>, change: () => void): void {
  const share = h.world.handlers["access.share"]!;
  let once = false;
  h.world.handlers["access.share"] = (i, o) => {
    const out = share(i, o);
    if (!once) change();
    once = true;
    return out;
  };
}

test("nothing changed: its people have it, and everybody can read it only when the channel was open", async () => {
  for (const v of ["public", "invite"] as const) {
    const w = await begun(v);
    await grantOnProject(w.h.ctx, w.made.projectId);
    assert.deepEqual(w.hers(), ["folder", "project", "record"]);
    assert.equal(w.everyone(), v === "public" ? 1 : 0);
  }
});

test("a channel closed before the last step, or while it runs, gives a closed project", async () => {
  const before = await begun("public");
  before.channel.visibility = "invite";
  await grantOnProject(before.h.ctx, before.made.projectId);
  assert.equal(before.everyone(), 0);

  const during = await begun("public");
  whileItRuns(during.h, () => (during.channel.visibility = "invite"));
  await grantOnProject(during.h.ctx, during.made.projectId);
  assert.equal(during.everyone(), 0);
});

test("somebody taken out before the last step, or while it runs, gets nothing and keeps nothing", async () => {
  const before = await begun("invite");
  before.people.delete(MAYA);
  await grantOnProject(before.h.ctx, before.made.projectId);
  assert.deepEqual(before.hers(), []);

  const during = await begun("invite");
  whileItRuns(during.h, () => during.people.delete(MAYA));
  await grantOnProject(during.h.ctx, during.made.projectId);
  assert.deepEqual(during.hers(), []);
  const { members } = (await run(during.h, "projects.members.list", { projectId: during.made.projectId })) as { members: Array<{ principal: string }> };
  assert.equal(members.some((m) => m.principal === MAYA), false);
});

test("a finished project that its people closed is not opened again when the same event comes twice", async () => {
  const w = await begun("public");
  await grantOnProject(w.h.ctx, w.made.projectId);
  const at = w.h.world.grants.findIndex((g) => g.subject.id === "grp_everyone");
  w.h.world.grants.splice(at, 1);
  await grantOnProject(w.h.ctx, w.made.projectId);
  assert.equal(w.everyone(), 0);
});
