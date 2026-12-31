// The access card against a real server: an agent asks to open a folder, the person who may decide allows it in the chat, and a colleague in the same chat never learns what it was about.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, hostLog, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { as, join } from "./support/people.ts";
import { screen } from "./support/room-screen.ts";
import { textOf } from "../ui/src/v2/room/vnode.ts";

const NAME = "Zanzibar papers";

test("access an agent asks for is given on the card by the one who may decide, and nobody else learns what for", async () => {
  let folder = "";
  const said: unknown[] = [];
  const model = scriptedModel(async function* (input, run) {
    const asked = /ask (one|two|three)/.exec(input.trigger?.body ?? "")?.[1];
    if (asked) {
      // no reason given: one written in a closed chat waits for a yes first (host/src/gateway/words-answered.ts)
      yield* run("tool_search", { query: "access request" });
      said.push(yield* run("access_request", { resource: { type: "folder", id: folder }, level: asked === "one" ? "edit" : "manage", idempotencyKey: `ask-${asked}` }));
    }
    yield { type: "text", text: "All right." };
  });
  const d = await boot(seededDir(), model, { vault: undefined });
  try {
    await connect(d);
    const agent = await makeAgent(d, "Ops");
    const thread = await startChat(d, agent, "a1");
    const project = await ok(d, "projects.create", { type: "project", title: "Plan", idempotencyKey: "a1-project" });
    folder = (await ok(d, "files.folder.create", { name: NAME, parentId: project.folderId, idempotencyKey: "a1-folder" })).folder.folderId as string;
    const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
    await ok(d, "threads.members.add", { threadId: thread, personId: mia.id, idempotencyKey: "a1-mia" });
    await ok(d, "access.audience_set", { resource: { type: "folder", id: folder }, audience: "added", idempotencyKey: "a1-only" });
    const owner = (d.db!.all("SELECT ownerId FROM agents_agent WHERE id = ?", agent)[0] as { ownerId: string }).ownerId;
    const names = [{ id: agent, name: "Ops" }];
    const until = <T>(what: () => Promise<T | null> | T | null) => waitFor(async () => (await d.hooks?.pump?.(), what()), 30_000, () => JSON.stringify(said) + hostLog(d));
    const given = async (level: string) => (await ok(d, "access.check", { principal: { kind: "agent", id: agent }, actingFor: { kind: "person", id: owner }, action: { level }, resource: { type: "folder", id: folder } })).decision.effect === "allow";
    const ask = async (n: string) => {
      await ok(d, "chat.post", { threadId: thread, body: `ask ${n}`, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `a1-${n}` });
      const cards = async () => ((await ok(d, "chat.messages.list", { threadId: thread })).messages as { blocks: { type: string }[] }[]).filter((m) => m.blocks.some((b) => b.type === "access_request")).length;
      await until(async () => ((await cards()) === ["one", "two", "three"].indexOf(n) + 1 ? true : null));
    };
    const press = async (s: Awaited<ReturnType<typeof screen>>, label: string) => {
      const b = s.inCard("button").find((x) => textOf(x) === label)!;
      await s.room.act(b.act!, b.data as Record<string, string>);
    };

    await ask("one");
    const mine = await screen(d, d.token, owner, thread, names);
    await until(() => (mine.changed(), mine.cards().length === 1 ? true : null));
    assert.match(textOf(mine.cards()[0]!), /Ops asks to change the folder Zanzibar papers/);
    const hers = await screen(d, mia.token, mia.id, thread, names);
    await until(() => (/Asked for access/.test(hers.text()) ? true : null));
    assert.equal(hers.cards().length, 0, "a colleague has nothing to press");
    assert.doesNotMatch(JSON.stringify(hers.room.tree()), /Zanzibar/);

    assert.equal(await given("edit"), false, "asking gives nothing");
    await press(mine, "Allow");
    await until(() => (/Access given: Zanzibar papers/.test(mine.text()) ? true : null));
    assert.equal(mine.cards().length, 0);
    assert.deepEqual([await given("edit"), await given("manage")], [true, false], "what the card said, and no more");

    await ask("two");
    const again = await screen(d, d.token, owner, thread, names);
    await until(() => (again.changed(), again.cards().length === 1 ? true : null));
    assert.match(textOf(again.cards()[0]!), /asks to manage the folder/);
    await ok(d, "files.folder.rename", { folderId: folder, name: "Quagga papers", idempotencyKey: "a1-rename" });
    await until(() => (again.changed(), /the folder Quagga papers/.test(textOf(again.cards()[0]!)) ? true : null));
    await ok(d, "files.folder.delete", { folderId: folder, idempotencyKey: "a1-delete" });
    await until(async () => (await press(again, "Allow"), /That folder was deleted/.test(again.text()) ? true : null));
    assert.equal(again.cards().length, 1, "it can still be refused");
    assert.equal(await given("manage"), false);
    await press(again, "Don't allow");
    await until(() => (/Access not given: Quagga papers/.test(again.text()) ? true : null));
    assert.equal(await given("manage"), false);

    // deleted for good: the same sentence, and not that it lies in Trash
    folder = (await ok(d, "files.folder.create", { name: "Okapi papers", parentId: project.folderId, idempotencyKey: "a1-folder2" })).folder.folderId as string;
    await ask("three");
    const last = await screen(d, d.token, owner, thread, names);
    await until(() => (last.changed(), last.cards().length === 1 ? true : null));
    await ok(d, "files.folder.delete", { folderId: folder, idempotencyKey: "a1-delete2" });
    await ok(d, "files.folder.purge", { folderId: folder });
    await until(async () => (await press(last, "Allow"), /That folder was deleted/.test(last.text()) ? true : null));
    await press(last, "Don't allow");
    await until(() => (/Access not given: Okapi papers/.test(last.text()) ? true : null));

    hers.changed();
    const later = await screen(d, mia.token, mia.id, thread, names);
    for (const s of [hers, later]) assert.doesNotMatch(JSON.stringify(s.room.tree()), /Zanzibar|Quagga/, "nor once it is decided");
  } finally {
    await stop(d);
  }
});
