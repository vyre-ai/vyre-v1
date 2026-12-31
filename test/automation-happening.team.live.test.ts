// The trigger "Something happens" on a real server: it starts from what a person really does, not from its own work, and not for somebody who may not open the thing.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { waitFor } from "./support/eco-live.ts";

test("Team: a routine starts from news its person may open, and never from its own work", { timeout: 170_000 }, async () => {
  const r = await bootReach();
  try {
    const O = "owner";
    const M = "usr_mia";
    const project = await r.must(O, "projects.create", { type: "project", title: "Closed" });
    await r.must(O, "access.audience_set", { resource: { type: "record", id: project.recordId }, audience: "added" });
    const folderOf = async (recordId: string): Promise<string> =>
      /"folder":"(fld_[a-z0-9]+)"/.exec(JSON.stringify((await r.as(O, "records.get", { type: "project", recordId })).data))![1]!;
    const shutFolder = await folderOf(project.recordId);
    const file = async (folderId: string, name: string): Promise<string> =>
      /fil_[a-z0-9]+/.exec(JSON.stringify((await r.as(O, "files.create", { folderId, name, content: { text: name }, mime: "text/plain" })).data))![0];
    const room = async (who: string, name: string): Promise<string> =>
      (await r.must(who, "channels.create", { name, visibility: "invite" })).channel.mainThreadId as string;
    const start = async (who: string, name: string, filter: object, nodes: object[]): Promise<string> => {
      const made = await r.must(who, "automations.create", { name, definition: { triggers: [{ key: "happening", filter }], nodes } });
      const automationId = /aut_[a-z0-9]+/.exec(JSON.stringify(made))![0];
      await r.must(who, "automations.set_enabled", { automationId, enabled: true });
      return automationId;
    };
    const say = (threadId: string, text: string): object => ({ id: "say", key: "post_message", input: { threadId, text } });
    const read = async (who: string, threadId: string): Promise<string> => {
      await r.d.hooks?.pump?.();
      return JSON.stringify((await r.as(who, "chat.messages.list", { threadId })).data);
    };
    const count = (s: string, w: string): number => new Set([...s.matchAll(new RegExp(`${w} [a-z]+_[a-z0-9]+`, "g"))].map((m) => m[0])).size;

    const mine = await room(O, "mine");
    const hers = await room(M, "hers");
    await start(O, "Projects", { event: "project.created" }, [say(mine, "PROJECT {{ trigger.projectId }}")]);
    // answers every new file with a new file: this would go round for ever
    await start(O, "Files", { event: "file.created" }, [
      { id: "add", key: "files.create", input: { folderId: shutFolder, name: "answer-{{ trigger.fileId }}.txt", content: { text: "answer" }, mime: "text/plain" }, next: ["say"] },
      say(mine, "FILE {{ trigger.fileId }}"),
    ]);
    await start(M, "Hers", { event: "file.created" }, [say(hers, "SEEN {{ trigger.fileId }}")]);

    const next = await r.must(O, "projects.create", { type: "project", title: "Fresh" });
    await waitFor(async () => (count(await read(O, mine), "PROJECT") === 1 ? true : null), 30_000);
    assert.ok((await read(O, mine)).includes(`PROJECT ${next.projectId ?? next.recordId}`), "the routine knows which project");

    const shut = await file(shutFolder, "shut.txt");
    await waitFor(async () => ((await read(O, mine)).includes(`FILE ${shut}`) ? true : null), 30_000);
    const open = await file(await folderOf(next.recordId), "open.txt");
    const canSee = (await r.as(M, "files.get", { fileId: open })).status === 200;
    await waitFor(async () => ((await read(O, mine)).includes(`FILE ${open}`) ? true : null), 30_000);
    if (canSee) await waitFor(async () => ((await read(M, hers)).includes(`SEEN ${open}`) ? true : null), 30_000);
    for (let i = 0; i < 20; i++) await r.d.hooks?.pump?.();
    assert.equal(count(await read(O, mine), "FILE"), 2, "two files by hand, two starts: the files it made itself start nothing");
    const told = await read(M, hers);
    assert.ok(!told.includes(shut), "Mia hears nothing of a file that is closed to her");
    assert.ok(canSee, "the second file is open to Mia, so that the line above says something");
  } finally {
    await r.stop();
  }
});
