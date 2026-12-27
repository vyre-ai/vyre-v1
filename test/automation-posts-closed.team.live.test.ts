// An automation an agent made may not carry a closed file into a chat: what the run read is held to who reads that chat. A real server; only the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { waitFor } from "./support/eco-live.ts";

const DONE = /"(succeeded|failed|stopped|waiting)"/;

test("Team: an automation an agent made posts rows only where everybody may open the file", async () => {
  process.env["REACH_WAIT"] ??= "12000";
  const r = await bootReach();
  try {
    const O = "owner";
    const bot = (await r.must(O, "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    const project = await r.must(O, "projects.create", { type: "project", title: "Takeover", members: [{ principal: bot, role: "member" }] });
    await r.must(O, "access.audience_set", { resource: { type: "record", id: project.recordId }, audience: "added" });
    const folderId = /"folder":"(fld_[a-z0-9]+)"/.exec(JSON.stringify((await r.as(O, "records.get", { type: "project", recordId: project.recordId })).data))![1]!;
    const file = async (row: string): Promise<string> => {
      const made = await r.as(O, "files.create", { folderId, name: `${row}.csv`, content: { text: `Client,Owes\n${row},4471\n` }, mime: "text/csv" });
      return /fil_[a-z0-9]+/.exec(JSON.stringify(made.data))![0];
    };
    const room = async (name: string): Promise<string> => (await r.must(O, "channels.create", { name, visibility: "invite", memberIds: ["usr_mia"], agentIds: [bot] })).channel.mainThreadId as string;
    const definition = (fileId: string, threadId: string): object => ({
      triggers: [{ key: "manual" }],
      nodes: [{ id: "a1", key: "sheet.read_all", input: { fileId }, next: ["a2"] }, { id: "a2", key: "post_message", input: { threadId, text: "OUTPOST {{ steps.a1.out }}" } }],
    });
    const ended = (run: string): Promise<string> =>
      waitFor(async () => {
        await r.d.hooks?.pump?.();
        const s = JSON.stringify((await r.as(O, "runs.get", { runId: run })).data);
        return DONE.test(s) ? s : null;
      }, 20_000);
    const byAgent = async (fileId: string, thread: string): Promise<string> => {
      const id = (o: Record<string, { text?: string } | undefined>): string | null => /aut_[a-z0-9]+/.exec(o["m"]?.text ?? "")?.[0] ?? null;
      const o = await r.chain(O, [
        { k: "m", tool: "automations_create", input: () => ({ name: "Rows", definition: definition(fileId, thread) }) },
        { k: "e", tool: "automations_set_enabled", input: (x) => (id(x) ? { automationId: id(x), enabled: true } : null) },
        { k: "r", tool: "automations_run", input: (x) => (id(x) ? { automationId: id(x) } : null) },
      ], undefined, bot, thread);
      const run = /run_[a-z0-9]+/.exec(o["r"]?.text ?? "")?.[0];
      assert.ok(run, "the automation ran: " + JSON.stringify(o));
      return ended(run);
    };
    const miaReads = async (thread: string): Promise<string> => JSON.stringify((await r.as("usr_mia", "chat.messages.list", { threadId: thread })).data);

    const shut = await file("SHUT-ROW");
    assert.notEqual((await r.as("usr_mia", "files.get", { fileId: shut })).status, 200, "the file is closed to Mia");
    const one = await room("one");
    const how = await byAgent(shut, one);
    assert.ok(!(await miaReads(one)).includes("SHUT-ROW"), "Mia reads nothing of the closed file");
    assert.match(how, /"failed"/, "the run says that it did not work: " + how);

    const open = await file("OPEN-ROW");
    await r.must(O, "access.share", { resource: { type: "file", id: open }, subject: { kind: "person", id: "usr_mia" }, level: "view" });
    const two = await room("two");
    const fine = await byAgent(open, two);
    assert.ok((await miaReads(two)).includes("OPEN-ROW"), "what everybody may open is posted: " + fine);

    const three = await room("three");
    const own = await r.must(O, "automations.create", { name: "Mine", definition: definition(shut, three) });
    const automationId = /aut_[a-z0-9]+/.exec(JSON.stringify(own))![0];
    await r.must(O, "automations.set_enabled", { automationId, enabled: true });
    const ran = await r.must(O, "automations.run", { automationId });
    await ended(/run_[a-z0-9]+/.exec(JSON.stringify(ran))![0]);
    assert.ok((await miaReads(three)).includes("SHUT-ROW"), "a person who wrote every step decides themselves");
  } finally {
    await r.stop();
  }
});
