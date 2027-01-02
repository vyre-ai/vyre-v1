// "Give me a link to what you made" (owner's wishes, 2 January 2027): an agent refused at files_share was told to ask for access for itself, which shared nothing. Now the answer names the call that works
// with one press by the person (access_share), and says plainly that a file has no outside link. A booted Team daemon, a scripted model that makes the agent's tool calls.
import test from "node:test";
import assert from "node:assert/strict";
import { world, type Step } from "./support/agentpc-world.ts";
import { waitFor } from "./support/eco-live.ts";

const call = (name: string, input: Record<string, unknown>): Step => ({ cmd: "", tool: { name, input } });

test("an agent sharing a file is sent to the call that one press finishes, and no outside link is promised", { timeout: 110_000 }, async () => {
  const w = await world();
  try {
    const roots = (await w.owner.call("files.tree", {})).data.roots as Array<{ key: string; folderId: string }>;
    const folderId = roots.find((r) => r.key === "personal")!.folderId;
    const made = await w.turn(w.owner, "make", [call("files_create", { name: "Summary.md", folderId, kind: "markdown", content: { text: "one page" } })], w.assistant);
    const fileId = /fil_[a-z0-9]+/.exec(made[0]!.text)?.[0];
    assert.ok(fileId, made[0]!.text);
    const holds = async () => (await w.owner.call("gate.holds.list", { states: ["held"] })).data.holds as Array<{ capName: string; taskId: string }>;

    const link = await w.turn(w.owner, "link", [call("files_share", { fileId, subject: { kind: "link", id: "new" }, level: "view" })], w.assistant);
    assert.match(link[0]!.text, /A file has no outside link/);
    const one = await w.turn(w.owner, "person", [call("files_share", { fileId, subject: { kind: "person", id: w.ana.id }, level: "view" })], w.assistant);
    assert.equal(one[0]!.ok, false);
    assert.ok(one[0]!.text.includes("Call access_share now with"), one[0]!.text);
    assert.equal((await holds()).length, 0, "nobody was asked by either refusal");

    // the named call is held, and the person's one press shares it
    const chat = await w.owner.call("chat.start", { kind: "chat", agentIds: [w.assistant] });
    const threadId = chat.data.thread.threadId as string;
    await w.owner.call("threads.set_mode", { threadId, mode: "auto" });
    const step = call("access_share", { resource: { type: "file", id: fileId }, subject: { kind: "person", id: w.ana.id }, level: "view" });
    await w.owner.call("chat.post", { threadId, body: `RUN share ${JSON.stringify([step])}`, mentions: [{ kind: "agent", id: w.assistant }] });
    const hold = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      return (await holds()).find((h) => h.capName === "access.share") ?? null;
    }, 60_000);
    const yes = await w.owner.call("tasks.act", { taskId: hold.taskId, action: "approve" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    await waitFor(async () => {
      await w.d.hooks?.pump?.();
      return (await w.ana.call("files.read", { fileId })).status === 200 ? true : null;
    }, 60_000);
  } finally {
    await w.close();
  }
});
