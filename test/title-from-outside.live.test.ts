// On a real server: an agent that read a stranger has the owner's title changed, and the owner allows it. The model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";

const WORDS = "Pays Zebrafish bills unseen";

test("a stranger's words in the owner's title do not stand in front of a clean chat, and mark the chat that looks them up", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  const seen: string[] = [];
  const d = await boot(
    dir,
    scriptedModel(async function* (input, run: RunTool) {
      const said = (input as { trigger?: { body?: string } }).trigger?.body ?? "";
      const what = said.split(" ")[0]!;
      if (what === "look") seen.push(JSON.stringify(input));
      const does = async function* (tool: string, args: object) {
        yield* run("tool_search", { query: tool.replaceAll("_", " ") });
        const r = yield* run(tool, args);
        yield { type: "text" as const, text: `${what} ${r.ok ? "worked" : "waits"} ${JSON.stringify(r.content).slice(0, 400)}` };
      };
      if (what === "mail") yield* does("inbox_needs_match", {});
      else if (what === "title") yield* does("settings_set", { key: "profile.title", value: WORDS });
      else if (what === "look") yield* does("settings_get", { key: "profile.title" });
      else yield { type: "text" as const, text: "nothing to do" };
    }),
  );
  try {
    await connect(d);
    let k = 0;
    const ok = async (cap: string, input: object) => {
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data).slice(0, 400)}`);
      return r.data;
    };
    const agentId = await makeAgent(d, "Sender");
    const box = (await ok("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space", idempotencyKey: "tt-box" })).mailbox.id as string;
    await mailArrives(d, () => call(d, "mail.ingest", { idempotencyKey: "tt-mail", source: "imap", mailboxId: box, providerId: "p1", rfcMessageId: "<p1@fox.test>", direction: "in", from: { address: "dana@fox.test", name: "Dana" }, to: [{ address: "hello@acme.test" }], subject: "hi", text: WORDS, receivedAt: Date.now() }));
    const chat = async (): Promise<string> => {
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `tt-start-${++k}` })).thread.threadId as string;
      await ok("threads.set_mode", { threadId, mode: "auto", idempotencyKey: `tt-auto-${k}` });
      return threadId;
    };
    const say = (threadId: string, body: string): Promise<unknown> => ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `tt-post-${++k}` });
    const tell = async (threadId: string, body: string): Promise<string> => {
      await say(threadId, body);
      return waitFor(async () => {
        await d.hooks?.pump?.();
        const lines = (await ok("chat.messages.list", { threadId })).messages as { author?: { kind?: string }; body?: string }[];
        return lines.find((m) => m.author?.kind === "agent" && m.body?.startsWith(`${body} `))?.body ?? null;
      }, 40_000, () => `no answer to ${body}`);
    };
    const marked = (threadId: string): boolean => d.db!.all("SELECT 1 AS x FROM gate_taint WHERE thread_id = ?", threadId).length > 0;
    const titleNow = async (): Promise<string> => (await ok("settings.get", { key: "profile.title" })).row.value as string;

    const outside = await chat();
    await tell(outside, "mail");
    assert.equal(marked(outside), true, "it read a stranger's mail");
    await say(outside, "title");
    const hold = await waitFor(async () => {
      await d.hooks?.pump?.();
      return ((await ok("gate.holds.list", { states: ["held"] })).holds as { taskId: string; capName: string }[]).find((h) => h.capName === "settings.set") ?? null;
    }, 40_000, () => "nobody was asked about the title");
    await ok("tasks.act", { taskId: hold.taskId, action: "approve", idempotencyKey: "tt-yes" });
    await waitFor(async () => ((await titleNow()) === WORDS ? true : null), 20_000, () => "the title did not change");

    const clean = await chat();
    assert.match(await tell(clean, "look"), /^look worked .*Zebrafish/, "it may look the title up");
    assert.ok(seen[0]!.includes("changed after something from outside was read"), "the chat was told there is a title it does not show");
    assert.ok(!seen[0]!.includes("Zebrafish"), "and was not given the words");
    assert.equal(marked(clean), true, "looking them up is reading a stranger");

    await ok("settings.set", { key: "profile.title", value: "Office manager", idempotencyKey: "tt-mine" });
    const later = await chat();
    assert.match(await tell(later, "look"), /^look worked .*Office manager/);
    assert.ok(seen[1]!.includes("Title: Office manager"), "the owner's own title is in front of the chat again");
    assert.equal(marked(later), false, "and marks nothing");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
