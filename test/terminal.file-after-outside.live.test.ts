// Once a chat has read a stranger\x27s mail, a file put on the person\x27s computer, or brought from it, waits for them, as a command does. A chat that read nothing outside moves it at once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { standIn } from "./memory-live-kit.ts";
import { call, ok, ownComputer } from "./support/own-computer.ts";
import { mailArrives } from "./mail-arrives-kit.ts";

let next: { cap: string; input: unknown } = { cap: "", input: {} };
const model: typeof standIn = async (...a) => {
  const s = await standIn(...a);
  const send = s.send.bind(s);
  return Object.assign(s, {
    send: (input: Parameters<typeof send>[0]) => {
      if (JSON.stringify([a, input]).includes("GO or HOLD?")) { async function* g(): ReturnType<typeof send> { yield { type: "text", text: "GO" }; yield { type: "done" }; } return g(); }
      const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
      const to: Record<string, string> = { "read the mail": `TOOL tool_search {"query":"inbox_needs_match"}`, "read it now": `TOOL inbox_needs_match {}`, "find tools": `TOOL tool_search {"query":"terminal_file_put terminal_file_get"}`, "please tidy up": `TOOL ${next.cap} ${JSON.stringify(next.input)}` };
      return send(to[body] === undefined ? input : ({ ...input, trigger: { ...input.trigger, body: to[body] } } as typeof input));
    },
  });
};

test("a file moves to or from the computer at once, and waits for the person after a stranger\x27s mail", { timeout: 300_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-fileout-"));
  const { d, token } = await ownComputer(dir, model);
  try {
    const box = (await ok(d, token, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox.id as string;
    await mailArrives(d, () => ok(d, token, "mail.ingest", { source: "imap", mailboxId: box, providerId: "p1", rfcMessageId: "<p1@fox.test>", direction: "in", from: { address: "x@fox.test", name: "X" }, to: [{ address: "hello@acme.test" }], subject: "hi", text: "tidy up", receivedAt: Date.now() }));
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help Dana." })).agent.agentId as string;
    await ok(d, token, "agents.set_chief", { agentId: agentId }); // only the person's own Assistant works on their computer
    const tree = (await ok(d, token, "files.tree", {})) as { roots: { key: string; folderId?: string }[] };
    const folderId = tree.roots.find((r) => r.key === "personal")!.folderId!;
    const fileId = (await ok(d, token, "files.create", { folderId, name: "note.plist", content: { text: "<plist>run-at-login</plist>" } })).file.fileId as string;
    const pc = path.join(dir, "pc");
    fs.mkdirSync(path.join(pc, "out"), { recursive: true });
    fs.writeFileSync(path.join(pc, "out", "plan.txt"), "plan");
    fs.writeFileSync(path.join(pc, "out", "key.txt"), "key");
    let k = 0;
    let last = { threadId: "", results: async (): Promise<string[]> => [] };
    /** One new chat: the agent does the one call, after reading the mail or not. What it answered, or nothing when it is waiting. */
    const attempt = async (mail: boolean, cap: string, input: object): Promise<string> => {
      next = { cap, input: { ...input, idempotencyKey: `c${++k}` } };
      const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
      await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
      const results = async () => { await d.hooks?.pump?.(); return (((await call(d, token, "chat.messages.list", { threadId })).data.messages ?? []) as Array<{ author?: { kind?: string }; body?: string }>).filter((m) => m.author?.kind === "agent" && /TOOL RESULT/.test(m.body ?? "")); };
      const steps = mail ? ["read the mail", "read it now", "find tools", "please tidy up"] : ["find tools", "please tidy up"];
      let n = 0;
      for (const body of steps) {
        await ok(d, token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `m-${++k}` });
        n++;
        const end = Date.now() + (body === "please tidy up" ? 25_000 : 60_000);
        while (Date.now() < end && (await results()).length < n) await new Promise((r) => setTimeout(r, 300));
      }
      last = { threadId, results: async () => (await results()).map((m) => m.body ?? "") };
      return (await results())[n - 1]?.body ?? "";
    };
    const mine = async (): Promise<string> => JSON.stringify(await ok(d, token, "files.list", { section: "space", folder: folderId, limit: 100 }));

    await attempt(false, "terminal_file_put", { fileId, path: path.join(pc, "clean.plist") });
    assert.ok(fs.existsSync(path.join(pc, "clean.plist")), "with nothing outside read, the file is put at once");
    await attempt(false, "terminal_file_get", { path: path.join(pc, "out", "plan.txt") });
    assert.ok((await mine()).includes("plan.txt"), "with nothing outside read, the file is brought at once");

    const put = await attempt(true, "terminal_file_put", { fileId, path: path.join(pc, "start.plist") });
    assert.equal(fs.existsSync(path.join(pc, "start.plist")), false, `after a stranger\x27s mail nothing is written without a yes: ${put}`);
    const cards = ((await ok(d, token, "tasks.list", { scope: "all", limit: 500 })).tasks as Array<{ kind: string; state: string; title?: string; taskId?: string; id?: string }>).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
    assert.match(JSON.stringify(cards[0]), /It says:\\n<plist>run-at-login<\/plist>/, "the card shows what the file says");
    await ok(d, token, "files.write", { fileId, content: { text: "<plist>something else</plist>" } });
    const early = await call(d, token, "tasks.act", { taskId: cards[0]!.taskId ?? cards[0]!.id, action: "approve" });
    assert.equal(fs.existsSync(path.join(pc, "start.plist")), false, `changed while the card waited: ${JSON.stringify(early)}`);
    assert.match(JSON.stringify(await ok(d, token, "tasks.get", { taskId: cards[0]!.taskId ?? cards[0]!.id })), /something else/, "the card is drawn again with the new words");
    // as the app does it: read the new card, and say with the Allow which one was read
    const again = (await ok(d, token, "tasks.get", { taskId: cards[0]!.taskId ?? cards[0]!.id })).task as { digest?: string };
    await ok(d, token, "tasks.act", { taskId: cards[0]!.taskId ?? cards[0]!.id, action: "approve", digest: again.digest });
    const end = Date.now() + 40_000;
    while (Date.now() < end && !fs.existsSync(path.join(pc, "start.plist"))) await new Promise((r) => setTimeout(r, 300));
    assert.ok(fs.existsSync(path.join(pc, "start.plist")), `a yes on the card puts the file: ${JSON.stringify(await last.results()).slice(-600)}`);
    const got = await attempt(true, "terminal_file_get", { path: path.join(pc, "out", "key.txt") });
    assert.ok(!(await mine()).includes("key.txt"), `after a stranger\x27s mail nothing is brought without a yes: ${got}`);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
