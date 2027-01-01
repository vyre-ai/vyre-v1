// Real server: the same job asked for three times makes one card for that person; pressing Keep posts the request into that chat as them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { joinAs, passwordSignIn } from "./support/vault-matrix.ts";

type Row = Record<string, any>; // standard-ok: answers of many calls, read loosely as a client would

/** The stand-in model for a job of several steps: one TOOL line of the message at a time. */
const steps: typeof standIn = async (spec) => {
  const inner = await standIn(spec);
  return {
    ...inner,
    async *send(input) {
      const lines = String(input.trigger?.body ?? "").split("\n").filter((l) => l.startsWith("TOOL "));
      if (lines.length < 2) return yield* inner.send(input);
      for (const [i, body] of lines.entries())
        for await (const ev of inner.send({ ...input, trigger: { ...input.trigger!, body } }))
          if (ev.type !== "done" || i === lines.length - 1) yield ev;
    },
  };
};

test("three of the same job, one card, Keep asks the agent in that chat", { timeout: 200_000 }, async (t) => {
  const dir = seededDir();
  let d = await boot(dir, steps, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let n = 0;
  const ok = async (cap: string, input: Row): Promise<Row> => {
    const r = await call(d, cap, { idempotencyKey: `so-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as Row;
  };
  const read = async (cap: string, input: Row): Promise<Row> => (await call(d, cap, input)).data as Row;
  await connect(d);
  const agent = await newAgent(d, "Probe");
  const root = /fld_[a-z0-9_]+/.exec(JSON.stringify(await read("files.tree", {})))?.[0];
  const cards = async (): Promise<Row[]> => ((await read("tasks.list", { scope: "all" }))["tasks"] as Row[]).filter((x) => String(x["title"]).includes("Keep it as a skill?"));
  let thread = "";
  for (const i of [1, 2, 3]) {
    thread = (await ok("chat.start", { kind: "chat", agentIds: [agent.id] }))["thread"].threadId as string;
    await ok("chat.post", { threadId: thread, body: `TOOL files_folder_create ${JSON.stringify({ name: `Weekly ${i}`, parentId: root })}\nTOOL files_create ${JSON.stringify({ folderId: root, name: `notes-${i}.md`, content: { text: "week" } })}`, mentions: [{ kind: "agent", id: agent.id }] });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return ((await read("chat.messages.list", { threadId: thread }))["messages"] as Row[]).length >= 2 ? true : null;
    }, 30_000).catch(async () => assert.fail(`turn ${i}: ${JSON.stringify(await read("chat.messages.list", { threadId: thread })).slice(-1500)} TREE ${JSON.stringify(await read("files.tree", {})).slice(0, 600)}`));
  }
  const card = await waitFor(async () => {
    await d.hooks?.pump?.();
    return (await cards())[0] ?? null;
  }, 30_000).catch(async () => assert.fail(`no card: ${JSON.stringify(await read("chat.messages.list", { threadId: thread })).slice(-1500)}`));
  // the server stops between the card and the press
  await d.stop();
  d = await boot(dir, steps, undefined, { now: () => Date.now() });
  await connect(d);
  // another person, an Admin, can neither see the card nor press it for them
  const admin = await joinAs(d, d.token, "bea", "Admin");
  const other = { ...d, token: await passwordSignIn(d, admin, "desktop") };
  assert.ok(!JSON.stringify((await call(other, "tasks.list", { scope: "all" })).data).includes("Keep it as a skill?"));
  const pressed = await call(other, "tasks.act", { idempotencyKey: "so-other", taskId: card["id"] ?? card["taskId"], action: "approve" });
  assert.notEqual(pressed.status, 200, JSON.stringify(pressed.data).slice(0, 400));
  await ok("tasks.act", { taskId: card["id"] ?? card["taskId"], action: "approve" });
  const words = "Keep what you just did for me as a skill";
  await waitFor(async () => {
    await d.hooks?.pump?.();
    return JSON.stringify(await read("chat.messages.list", { threadId: thread })).includes(words) ? true : null;
  }, 30_000).catch(async () => assert.fail(`no request in the chat: ${JSON.stringify(await cards()).slice(0, 900)}`));
  assert.equal((await cards()).length, 1);
});
