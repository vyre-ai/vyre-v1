// In a chat an agent puts a private task into a project when its person named both there, once; everything else asks, and a yes does it (lead, 22 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { okAs } from "./vault-turn-asker-kit.ts";
import { clock } from "./memory-live-kit.ts";
import { type J, key, owner, settle, space, wasHeld, wentThrough } from "./support/private-task-kit.ts";

test("in a chat: a plain request files the task it names, once; everything else asks, and a yes files it", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, diary, garden } = s;
  try {
    const shed = await s.project("Shed");
    const mine = { kind: "agent", id: diary };
    const chat = await s.chat(diary);
    const [a, b, c, e] = [await s.make("Fence", mine), await s.make("Gate", mine), await s.make("Roof", mine), await s.make("Door", mine)];

    wentThrough(await s.turn(chat, diary, "Put the fence task in the Garden project", "tasks_links_add", { taskId: a, recordId: garden }), "named");
    await settle(d);
    assert.equal(await s.opens(a), true);

    const other = wasHeld(await s.turn(await s.chat(diary), diary, "Put the gate task in the Garden project, please", "tasks_links_add", { taskId: b, recordId: shed }), "another project than the one named");
    assert.equal(s.filed(b), null);
    wasHeld(await s.turn(await s.chat(diary), diary, "Yes", "tasks_links_add", { taskId: c, recordId: garden }), "a plain yes names no project");
    wasHeld(await s.turn(await s.chat(diary), diary, "Put the door task in project Garden", "tasks_update", { taskId: e, fields: { project: shed } }), "another project, by the other way in");
    wasHeld(await s.turn(await s.chat(diary), diary, "Put the gate task in Garden", "tasks_links_add", { taskId: c, recordId: garden }), "another task than the one named");
    wasHeld(await s.turn(await s.chat(diary), diary, "Put it in the Garden project", "tasks_links_add", { taskId: c, recordId: garden }), "it, in a chat that is no task's");
    wasHeld(await s.turn(await s.chat(diary), diary, "Put the roof task in Garden if Noah agrees", "tasks_links_add", { taskId: c, recordId: garden }), "a condition");
    assert.equal(s.filed(c), null);

    // the card says what happens, and yes does it
    assert.match(JSON.stringify(await okAs(d, owner, "tasks.get", { taskId: other["taskId"] })), /where more people see it/);
    await okAs(d, owner, "tasks.act", { taskId: other["taskId"], action: "approve", idempotencyKey: key() });
    await settle(d);
    assert.equal(s.filed(b), shed);
    assert.equal(await s.opens(b), true);

    // an answer to another message, or one with a file, says more than its words
    const quoting = await s.chat(diary);
    const first = (await okAs(d, owner, "chat.post", { threadId: quoting, body: "Only when the paint is dry", idempotencyKey: key() })).message.messageId as string;
    wasHeld(await s.turn(quoting, diary, "Put the door task in the Garden project", "tasks_links_add", { taskId: e, recordId: garden }, { replyTo: first }), "an answer to another message");
    const folderId = (await okAs(d, owner, "agents.get", { agentId: diary })).agent.folderId as string;
    const note = (await okAs(d, owner, "files.create", { folderId, name: "when.txt", content: { text: "Only when the paint is dry" }, idempotencyKey: key() })).file.fileId as string;
    wasHeld(await s.turn(await s.chat(diary), diary, "Please put the door task in the Garden project", "tasks_links_add", { taskId: e, recordId: garden }, { attachments: [note] }), "a message with a file");
    assert.equal(s.filed(e), null);

    // named once is one time
    const twice = await s.chat(diary);
    wentThrough(await s.turn(twice, diary, "Move the roof task to the Garden project", "tasks_links_add", { taskId: c, recordId: garden }), "named again");
    wasHeld(await s.turn(twice, diary, "And how is the door?", "tasks_links_add", { taskId: e, recordId: garden }), "the ask was used");

    // the same ask by the other way in; asked for the move, it is no yes to new words in the same edit
    const f = await s.make("Bench", mine);
    await settle(d);
    wentThrough(await s.turn(await s.chat(diary), diary, "Put the bench task in the Garden project", "tasks_update", { taskId: f, fields: { project: garden } }), "named, as an edit");
    const g = (await okAs(d, owner, "tasks.create", { title: "Paint", kind: "review", summary: "Paint it red?", assigned: { kind: "person", id: owner }, source: { kind: "chat", id: await s.chat(diary) }, idempotencyKey: key() })).task.id as string;
    await settle(d);
    const both = wasHeld(await s.turn(await s.chat(diary), diary, "Put the paint task in the Garden project", "tasks_update", { taskId: g, title: "Paint it blue?", fields: { project: garden } }), "new words and a move");
    assert.equal(s.filed(g), null);
    assert.match(JSON.stringify(await okAs(d, owner, "tasks.get", { taskId: both["taskId"] })), /change the words of/);

    // a standing yes, in a chat: one for access covers the move alone, one for rules the new words alone, and neither covers both
    const allow = async (name: string): Promise<string> =>
      (await okAs(d, owner, "gate.allow.set", { act: "authority", target: `scope:${name}`, agentId: diary, idempotencyKey: key() })).rule.id as string;
    const [m, r] = [await s.make("Trellis", mine), await s.make("Shovel", mine)];
    await settle(d);
    const edit = async (n: string, input: J) => s.turn(await s.chat(diary), diary, `Go on, part ${n}`, "tasks_update", input);
    const move = { fields: { project: garden } };
    const rules = await allow("rules");
    wasHeld(await edit("one", { taskId: m, ...move }), "rules, for a move");
    wasHeld(await edit("two", { taskId: g, title: "Paint it grey?", ...move }), "rules, for both");
    wentThrough(await edit("three", { taskId: g, title: "Paint it grey?" }), "rules, for new words");
    await okAs(d, owner, "gate.allow.remove", { id: rules, idempotencyKey: key() });
    const access = await allow("access");
    await settle(d);
    wasHeld(await edit("four", { taskId: g, title: "Paint it pink?" }), "access, for new words");
    wasHeld(await edit("five", { taskId: g, title: "Paint it black?", ...move }), "access, for both");
    wentThrough(await edit("six", { taskId: r, ...move }), "access, for a move");
    assert.equal(s.filed(r), garden);
    assert.equal(s.filed(g), null);
    await okAs(d, owner, "gate.allow.remove", { id: access, idempotencyKey: key() });

    // a stranger's words were read in this chat: the name does not count
    const read = await s.chat(diary);
    d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail:x', ?)", read, clock.t);
    wasHeld(await s.turn(read, diary, "Now put the door task in the Garden project", "tasks_links_add", { taskId: e, recordId: garden }), "outside words in the chat");
    assert.equal(s.filed(e), null);
  } finally {
    await d.stop();
  }
});
