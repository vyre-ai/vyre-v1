// Closing the chat of a project, and taking somebody out of it, through the real doors, also when the server stops right after: the project, its page and its folder follow.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, waitFor } from "./memory-live-kit.ts";
import { standIn } from "./member-key-kit.ts";
import { as, join } from "./support/people.ts";
import type { Out } from "./support/people.ts";

type Made = { projectId: string; recordId: string; folderId: string; channelId: string };
const got = async (r: Promise<Out>, what: string) => {
  const out = await r;
  assert.equal(out.status, 200, `${what}: ${JSON.stringify(out.data)}`);
  return out.data;
};

test("a project follows its chat", { timeout: 600_000 }, async () => {
  const dir = seededDir();
  let d = await boot(dir, standIn);
  try {
    const owner = as(d, d.token);
    const people = {} as Record<"maya" | "tess" | "noah", Awaited<ReturnType<typeof join>>>;
    for (const n of ["maya", "tess", "noah"] as const) people[n] = await join(d, owner, "Member", n, n);
    const M = (cap: string, input: unknown) => as(d, people.maya.token)(cap, input);
    const reads = async (who: keyof typeof people, p: Made): Promise<string> => {
      const call = as(d, people[who].token);
      const all = [
        await call("projects.get", { projectId: p.projectId }),
        await call("records.get", { type: "project", recordId: p.recordId }),
        await call("files.folder.get", { folderId: p.folderId }),
        await call("channels.get", { channelId: p.channelId }),
      ];
      return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
    };
    const until = (who: keyof typeof people, p: Made, want: string, what: string) => {
      let last = "";
      return waitFor(async () => ((last = await reads(who, p)) === want ? true : null), 40_000, () => `${what}: ${who} reads ${last}, not ${want}`);
    };
    const moved = async (name: string, visibility: string): Promise<Made> => {
      const { channel } = await got(M("channels.create", { name, visibility, memberIds: [people.tess.id] }), name);
      const p = (await got(M("projects.from_channel", { channelId: channel.channelId }), "its project")) as Made;
      await until("tess", p, "yyyy", "moved");
      if (visibility === "public") await until("noah", p, "yyyy", "moved and open");
      return p;
    };
    const takeOut = (p: Made, who: keyof typeof people) => got(M("channels.members.remove", { channelId: p.channelId, personId: people[who].id }), "taken out");
    const close = (p: Made) => got(M("channels.update", { channelId: p.channelId, visibility: "invite" }), "closed");
    const isOn = async (p: Made, who: keyof typeof people) => JSON.stringify(await got(M("projects.members.list", { projectId: p.projectId }), "its people")).includes(people[who].id);

    const lunch = await moved("lunch", "public");
    await close(lunch);
    await until("noah", lunch, "nnnn", "the chat is closed");
    assert.equal(await reads("tess", lunch), "yyyy", "who is in it keeps it");
    await takeOut(lunch, "tess");
    await until("tess", lunch, "nnnn", "taken out");
    assert.equal(await reads("maya", lunch), "yyyy");

    const plain = (await got(M("projects.create", { type: "project", title: "Harbour", members: [{ principal: people.tess.id, role: "member" }, { principal: people.noah.id, role: "member" }] }), "an ordinary project")) as Made;
    await until("tess", plain, "yyyy", "made");
    await got(as(d, people.noah.token)("channels.leave", { channelId: plain.channelId }), "Noah leaves the chat");
    await takeOut(plain, "tess");
    await waitFor(async () => ((await isOn(plain, "tess")) ? null : true), 40_000, () => "Tess is still on the ordinary project");
    assert.equal(await isOn(plain, "noah"), true, "who leaves the chat keeps the project");

    // the server stops right after the press, before the project could follow
    const summer = await moved("summer", "public");
    const wages = await moved("wages", "invite");
    await close(summer);
    await takeOut(wages, "tess");
    await d.stop();
    d = await boot(dir, standIn);
    await until("noah", summer, "nnnn", "closed, and the server stopped");
    await until("tess", wages, "nnnn", "taken out, and the server stopped");
    assert.equal(await reads("tess", summer), "yyyy");
    assert.equal(await reads("maya", wages), "yyyy");
  } finally {
    await d.stop();
  }
});
