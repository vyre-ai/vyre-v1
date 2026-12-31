// A terminal signed in with `vyre login` may read, chat and sign out, and nothing else. The same person in the app is not stopped by this.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, door, join, standIn } from "./member-key-kit.ts";
import { main } from "../host/src/cli/index.ts";
import { processIo } from "../host/src/cli/io.ts";
import type { CliIo } from "../host/src/cli/io.ts";

test("a terminal sign-in may read, chat and sign out, and nothing else", { timeout: 120_000 }, async () => {
  const dir = seededDir();
  const mine = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-login-"));
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as Parameters<typeof boot>[3]);
  let stopped = false;
  try {
    const ada = await join(d, "ada", undefined, "Member");
    await door(d, ada.token, "unlock", ada.personKey);
    const made = await api(d, ada.token, "identity.pair_create", { purpose: "daemon", idempotencyKey: "pc-1" });
    const code = (made.data as { code: string }).code;
    const io: CliIo = { ...processIo(), env: {}, out: () => undefined, err: () => undefined, ask: async () => code };
    assert.equal(await main(["login", d.url, "--data-dir", mine], io), 0);
    const token = (JSON.parse(fs.readFileSync(path.join(mine, "login.json"), "utf8")) as { token: string }).token;

    const why = async (who: string, cap: string, input: unknown): Promise<unknown> => {
      const r = (await api(d, who, cap, input)).data as { error?: { details?: { reason?: unknown } } } | null;
      return r?.error?.details?.reason;
    };
    const refused: [string, unknown][] = [
      ["tasks.act", { taskId: "tsk_x", action: "approve" }],
      ["tasks.act", { taskId: "tsk_x", action: "reject" }],
      ["tasks.decide", { taskId: "tsk_x", verdict: "approve" }],
      ["chat.approve_plan", {}],
      ["gate.allow.set", {}],
      ["gate.rules.set", {}],
      ["access.share", {}],
      ["members.invites.create", {}],
      ["settings.set", { key: "x", value: 1 }],
      ["agents.update", {}],
      ["threads.set_mode", {}],
      ["vault.item.reveal", {}],
      ["identity.pair_create", { purpose: "app", idempotencyKey: "pc-2" }],
      ["threads.members.add", { threadId: "thr_x", personId: "usr_x" }],
      ["hooks.allow_once", { id: "hk_x" }],
      ["hooks.allow_always", { id: "hk_x" }],
      ["chat.answer_block", {}],
      ["webhooks.create", {}],
      ["skills.policy.set", { scriptsAdminOnly: false }],
      ["automations.create", {}],
      ["mail.send", {}],
      ["spaces.delete", {}],
      ["spaces.transfer_ownership", {}],
      ["vault.fill", {}],
      ["members.join_link.get", {}],
    ];
    for (const [cap, input] of refused) assert.equal(await why(token, cap, input), "terminal", cap);
    let out = "";
    assert.equal(await main(["chat", "--data-dir", mine], { ...io, out: (t) => void (out += t) }), 0, out);
    // the app's own session is not stopped by this rule, and the terminal still reads and chats
    for (const [cap, input] of refused) assert.notEqual(await why(ada.token, cap, input), "terminal", cap);
    const agent = ((await api(d, token, "agents.list", {})).data as { agents: { agentId: string }[] }).agents[0]!;
    const chat = await api(d, token, "chat.start", { kind: "chat", agentIds: [agent.agentId], idempotencyKey: "t-chat" });
    assert.equal(chat.status, 200, JSON.stringify(chat.data));
    const threadId = (chat.data as { thread: { threadId: string } }).thread.threadId;
    for (const [cap, input] of [["chat.post", { threadId, body: "hello", idempotencyKey: "t-1" }], ["chat.messages.list", { threadId }], ["devices.mine", {}]] as const)
      assert.equal((await api(d, token, cap, input)).status, 200, cap);
    // what a terminal sends is marked and is never "typed", so it asks for nothing outward; the same words from the app are
    const order = "Email noah@acme.test the figures. yes";
    assert.equal((await api(d, token, "chat.post", { threadId, body: order, idempotencyKey: "t-2" })).status, 200);
    assert.equal((await api(d, ada.token, "chat.post", { threadId, body: order, idempotencyKey: "t-3" })).status, 200);
    const sent = ((await api(d, ada.token, "chat.messages.list", { threadId })).data as { messages: { messageId: string; body: string; terminal?: boolean }[] }).messages.filter((m) => m.body === order);
    assert.deepEqual(sent.map((m) => m.terminal === true).sort(), [false, true]);
    // a chat a terminal starts in a folder is not the person lending that folder; the same from the app is
    const roots = ((await api(d, ada.token, "files.tree", {})).data as { roots: { key: string; folderId?: string }[] }).roots;
    const parentId = roots.find((r) => r.key === "personal" && r.folderId)!.folderId!;
    const made2 = await api(d, ada.token, "files.folder.create", { parentId, name: "Ada papers", idempotencyKey: "f-1" });
    assert.equal(made2.status, 200, JSON.stringify(made2.data));
    const folderId = (made2.data as { folder: { folderId: string } }).folder.folderId;
    const startedIn = async (who: string, key: string): Promise<string> => {
      const r = await api(d, who, "chat.start", { kind: "chat", agentIds: [agent.agentId], folderId, idempotencyKey: key });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return (r.data as { thread: { threadId: string } }).thread.threadId;
    };
    const fromTerminal = await startedIn(token, "f-term");
    const fromApp = await startedIn(ada.token, "f-app");
    assert.equal((await api(d, token, "identity.sign_out", {})).status, 200, "identity.sign_out");
    await d.stop();
    stopped = true;
    const mods = new DatabaseSync(path.join(dir, "modules.db"));
    const lent = (mods.prepare("SELECT thread FROM chat_folder_by WHERE folder = ?").all(folderId) as { thread: string }[]).map((r) => r.thread);
    mods.close();
    assert.equal(lent.includes(fromTerminal), false, "a terminal lends no folder");
    assert.equal(lent.includes(fromApp), true, "the app does");
    const log = new DatabaseSync(path.join(dir, "events.db"));
    const typed = new Map(
      (log.prepare("SELECT payload FROM events WHERE type = 'message.received'").all() as { payload: Uint8Array }[])
        .map((r) => JSON.parse(Buffer.from(r.payload).toString("utf8")) as { messageId: string; typed?: boolean })
        .map((e) => [e.messageId, e.typed === true]),
    );
    log.close();
    for (const m of sent) assert.equal(typed.get(m.messageId), m.terminal !== true, m.terminal ? "a terminal's words" : "the app's words");
  } finally {
    if (!stopped) await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mine, { recursive: true, force: true });
  }
});
