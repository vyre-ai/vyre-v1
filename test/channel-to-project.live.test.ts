// A channel that becomes a project stays open to exactly the people it was open to: nobody sees more after than before, and nobody in it loses it.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, waitFor } from "./memory-live-kit.ts";
import { standIn } from "./member-key-kit.ts";
import { as, join } from "./support/people.ts";
import type { Caller, Out } from "./support/people.ts";

const got = async (r: Promise<Out>, what: string) => {
  const out = await r;
  assert.equal(out.status, 200, `${what}: ${JSON.stringify(out.data)}`);
  return out.data;
};

async function world() {
  const d = await boot(seededDir(), standIn);
  try {
    const owner = as(d, d.token);
    const person = async (role: "Admin" | "Member", name: string): Promise<{ id: string; call: Caller }> => {
      const p = await join(d, owner, role, name, name);
      return { id: p.id, call: as(d, p.token) };
    };
    const adam = await person("Admin", "adam"),
      maya = await person("Member", "maya"),
      noah = await person("Member", "noah");
    for (const p of [adam, maya, noah]) await got(p.call("channels.list"), "everybody is signed in");
    return { d, owner, adam, maya, noah };
  } catch (e) {
    // nobody has it yet to stop it, and a server that runs on keeps the whole file waiting
    await d.stop();
    throw e;
  }
}

/** What somebody can reach of a project, each asked at its own door. */
async function reach(call: Caller, p: { projectId: string; recordId: string; folderId: string; channelId: string }) {
  const open = async (cap: string, input: Record<string, unknown>) => (await call(cap, input)).status === 200;
  const listed = await got(call("projects.list", {}), "the list of projects");
  const records = await got(call("records.query", { type: "project" }), "the list of records");
  return {
    project: await open("projects.get", { projectId: p.projectId }),
    listed: JSON.stringify(listed).includes(p.projectId),
    record: await open("records.get", { type: "project", recordId: p.recordId }),
    named: JSON.stringify([listed, records]).includes("margins"),
    folder: await open("files.folder.get", { folderId: p.folderId }),
    channel: await open("channels.get", { channelId: p.channelId }),
  };
}
/** The server gives the others their access right after the call, so this waits until somebody can reach it all, and says what is missing when they never can. */
async function reachesAll(call: Caller, p: Parameters<typeof reach>[1], why: string): Promise<void> {
  let last: unknown;
  await waitFor(
    async () => {
      last = await reach(call, p);
      return JSON.stringify(last) === JSON.stringify(ALL) ? true : null;
    },
    20_000,
    () => `${why}: ${JSON.stringify(last)}`,
  );
}
const ALL = { project: true, listed: true, record: true, named: true, folder: true, channel: true };
const NONE = { project: false, listed: false, record: false, named: false, folder: false, channel: false };

test("a closed channel made a project is open to the people in it and to nobody else, an admin included", { timeout: 600_000 }, async () => {
  const w = await world();
  try {
    const ch = (await got(w.owner("channels.create", { name: "margins", visibility: "invite", memberIds: [w.maya.id] }), "the channel")).channel;
    assert.equal((await w.adam.call("channels.get", { channelId: ch.channelId })).status === 200, false, "an admin can not open it before");
    const made = await got(w.owner("projects.from_channel", { channelId: ch.channelId }), "make it a project");
    assert.deepEqual(await reach(w.noah.call, made), NONE, "not for a moment either");
    await reachesAll(w.maya.call, made, "Maya was in the channel");
    assert.deepEqual(await reach(w.noah.call, made), NONE, "Noah was not");
    assert.deepEqual(await reach(w.adam.call, made), NONE, "nor was Adam, the admin");
  } finally {
    await w.d.stop();
  }
});

test("an open channel made a project stays open to everybody", { timeout: 600_000 }, async () => {
  const w = await world();
  try {
    const ch = (await got(w.owner("channels.create", { name: "margins", visibility: "public" }), "the channel")).channel;
    const made = await got(w.owner("projects.from_channel", { channelId: ch.channelId }), "make it a project");
    await reachesAll(w.noah.call, made, "Noah could read the open channel");
  } finally {
    await w.d.stop();
  }
});

test("a channel whose files lie in a folder of somebody else becomes a project all the same, and that folder is left as it was", { timeout: 600_000 }, async (t) => {
  const w = await world();
  try {
    const roots = (await got(w.adam.call("files.tree", {}), "Adam's files")).roots as Array<{ key: string; folderId?: string }>;
    const parentId = roots.find((r) => r.key === "personal")!.folderId;
    for (const level of ["view", "edit", "manage"] as const)
      await t.test(`its maker may ${level} the folder`, async () => {
        const { folderId } = (await got(w.adam.call("files.folder.create", { name: `Adams papers ${level}`, parentId }), "the folder")).folder;
        const share = { resource: { type: "folder", id: folderId }, subject: { kind: "person", id: w.maya.id }, level };
        await got(w.adam.call("access.share", share), "Maya gets the folder");
        const opens = async () => {
          const out: Record<string, boolean> = {};
          for (const [who, call] of Object.entries({ owner: w.owner, adam: w.adam.call, maya: w.maya.call, noah: w.noah.call }))
            out[who] = (await call("files.folder.get", { folderId })).status === 200;
          return out;
        };
        const before = await opens();
        const { channel } = await got(
          w.maya.call("channels.create", { name: `margins-${level}`, visibility: "invite", memberIds: [w.noah.id], folderId }),
          "the channel in Adam's folder",
        );
        const made = await got(w.maya.call("projects.from_channel", { channelId: channel.channelId }), "make it a project");
        assert.notEqual(made.folderId, folderId, "the project has a folder of its own");
        await reachesAll(w.noah.call, made, "Noah was in the channel");
        assert.deepEqual(await reach(w.adam.call, made), NONE, "Adam was not");
        assert.deepEqual(await opens(), before, "Adam's folder is open to the same people");
      });
  } finally {
    await w.d.stop();
  }
});

test("a channel in somebody's own folder inside a folder of somebody else leaves both folders to the people who had them", { timeout: 600_000 }, async () => {
  const w = await world();
  try {
    const roots = (await got(w.adam.call("files.tree", {}), "Adam's files")).roots as Array<{ key: string; folderId?: string }>;
    const parentId = roots.find((r) => r.key === "personal")!.folderId;
    const outer = (await got(w.adam.call("files.folder.create", { name: "Adams papers", parentId }), "Adam's folder")).folder.folderId;
    const beside = (await got(w.adam.call("files.folder.create", { name: "Adams other", parentId: outer }), "another one in it")).folder.folderId;
    await got(w.adam.call("access.share", { resource: { type: "folder", id: outer }, subject: { kind: "person", id: w.maya.id }, level: "edit" }), "Maya may work in it");
    const inner = (await got(w.maya.call("files.folder.create", { name: "Mayas own", parentId: outer }), "Maya's folder in it")).folder.folderId;
    const opens = async () => {
      const out: string[] = [];
      for (const [who, call] of Object.entries({ owner: w.owner, adam: w.adam.call, maya: w.maya.call, noah: w.noah.call }))
        for (const [what, folderId] of Object.entries({ outer, beside, inner }))
          out.push(`${who} ${what} ${(await call("files.folder.get", { folderId })).status === 200}`);
      return out;
    };
    const before = await opens();
    assert.ok(before.includes("adam inner true") && before.includes("noah inner false"), before.join(", "));
    const { channel } = await got(w.maya.call("channels.create", { name: "margins", visibility: "invite", memberIds: [w.noah.id], folderId: inner }), "the channel in it");
    const made = await got(w.maya.call("projects.from_channel", { channelId: channel.channelId }), "make it a project");
    assert.notEqual(made.folderId, inner);
    await reachesAll(w.noah.call, made, "Noah was in the channel");
    assert.deepEqual(await opens(), before, "the folders are open to the same people");
  } finally {
    await w.d.stop();
  }
});
