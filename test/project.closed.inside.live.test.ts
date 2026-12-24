// The other half of "a closed project answers like one that is not there": who is inside still gets the true answer and can still do the thing, and what somebody outside tries changes nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot, connect, seededDir } from "./memory-live-kit.ts";
import { goesOn, session } from "./private-answers-kit.ts";
import { closedProject } from "./project-closed-answers.kit.ts";
import { okAs, providerFetch } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("who is inside a closed project keeps the true answers, and who is outside changes nothing", { timeout: 115_000 }, async () => {
  const d = await boot(seededDir(), goesOn, undefined, { providerFetch, session } as never);
  let calls = 0;
  const says = async (who: string, cap: string, input: object): Promise<string> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(cap === "channels.create" ? { ...input, idempotencyKey: `inside-${++calls}` } : input),
    });
    return `${r.status} ${await r.text()}`;
  };
  try {
    await connect(d);
    const { targets } = await closedProject(d);
    const id = (kind: keyof typeof targets, n = 0): string => targets[kind]![n]![1];
    const [olivia, noah] = ["usr_olivia", "usr_noah"];
    const [record, folder, fact] = [id("record"), id("folder", 1), id("fact")];

    // a channel or a chat in it
    assert.match(await says(noah, "channels.create", { name: "outside", visibility: "public", folderId: folder }), /^404 .*does not exist or you cannot see it/);
    assert.match(await says(noah, "channels.create", { name: "outside", visibility: "public", recordId: record }), /^404 .*does not exist or you cannot see it/);
    assert.match(await says(olivia, "channels.create", { name: "inside", visibility: "invite", folderId: folder }), /^200/);
    assert.match(await says(olivia, "channels.create", { name: "again", visibility: "invite", recordId: record }), /already has a channel/);
    const open = await okAs(d, olivia, "projects.create", { type: "project", title: "Open plan" });
    const second = await says(noah, "channels.create", { name: "second", visibility: "public", recordId: open.recordId });
    assert.match(second, /can't get a channel from you/);
    assert.doesNotMatch(second, /already has/);

    // a share on it
    const share = { resource: { type: "folder", id: folder }, subject: { kind: "person", id: "usr_tess" } };
    await okAs(d, olivia, "access.share", { ...share, level: "view" });
    assert.match(await says(noah, "access.unshare", share), /"revoked":0/);
    assert.match(await says("usr_tess", "files.list", { folder }), /^200/, "the share is still there");
    assert.match(await says("usr_tess", "access.unshare", share), /^403 .*permission.no_grant/, "who sees it is told no");
    assert.match(await says(olivia, "access.unshare", share), /"revoked":1/);

    // its files, facts and goal
    assert.match(await says("usr_tess", "files.list", { folder }), /^404 .*not in this Space/);
    assert.match(await says(noah, "memory.facts.remove", { factIds: [fact] }), /"removed":0/);
    assert.match(await says(olivia, "memory.restore", { factId: fact }), /not in Trash/, "the fact was not removed");
    assert.match(await says(olivia, "memory.facts.remove", { factIds: [fact] }), /"removed":1/);
    assert.match(await says(noah, "memory.restore", { factId: fact }), /^404/);
    assert.match(await says(olivia, "memory.restore", { factId: fact }), /^200/);
    assert.match(await says(olivia, "goals.go", { goalId: id("goal") }), /"status"/);
    assert.doesNotMatch(await says(noah, "goals.go", { goalId: id("goal") }), /"status"/);
  } finally {
    await d.stop();
  }
});
