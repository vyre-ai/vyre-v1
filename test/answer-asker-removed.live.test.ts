// Somebody asks an agent in a shared chat and is gone while the agent is still answering: taken out of the chat, paused, or removed from the company. The people who stay read why no answer came,
// without the answer's words, and the answer does not turn up later: not after a restart, and not when that person is let in again. The work does not read as still running. On a booted server.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import test from "node:test";
import { boot, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { API_KEY, KEY } from "./support/eco-live.ts";
import { ok, okAs, PEOPLE } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { DriverEvent, EngineSession, OpenSession } from "../agent/src/turn-engine/types.ts";

const LINE = "The answer is not shown here, because the person who asked can no longer open this chat.";
const SECRET = "The safe code is 4471.";
interface Row {
  author: { kind: string; id: string };
  body: string;
}
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};


const GONE = [
  { how: "taken out of the chat", person: "usr_mia", go: ["threads.members.remove", {}], back: ["threads.members.add", {}] },
  { how: "paused", person: "usr_noah", go: ["members.suspend", { reason: "away" }], back: ["members.reactivate", {}] },
  { how: "removed from the company", person: "usr_adam", go: ["members.remove", { plan: [] }], back: null },
] as const;

test("the one who asked is gone mid-answer: the chat says so once, and the answer never comes", { timeout: 300_000 }, async () => {
  const held = new Map<string, () => void>(); // who asked: lets that answer finish
  const open: OpenSession = async () => {
    let finish = (): void => {};
    let stopped = false;
    return {
      warm: true,
      async *send(input): AsyncGenerator<DriverEvent> {
        // only the first time: a later turn reads the old question again
        const who = GONE.map((g) => g.person).find((p) => !held.has(p) && JSON.stringify(input).includes(`the code for ${p}`));
        if (who) {
          const wait = new Promise<void>((r) => (finish = r));
          held.set(who, finish);
          await wait;
          if (stopped) return;
          yield { type: "text", text: SECRET };
        } else yield { type: "text", text: "Hello." };
        yield { type: "done" };
      },
      sendToolResult() {},
      inject() {},
      cancel: async () => {
        stopped = true;
        finish();
      },
      async close() {},
    } as EngineSession;
  };
  const dir = seededDir();
  const start = (): Promise<Daemon> => boot(dir, open, undefined, { session } as never);
  let d = await start();
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  const chat = async (threadId: string): Promise<Row[]> => (await ok(d, "chat.messages.list", { threadId, limit: 50 })).messages as Row[];
  const inChat = (cap: string, more: object, threadId: string, personId: string): Promise<unknown> =>
    ok(d, cap, { ...(cap.startsWith("threads.") ? { threadId } : {}), personId, ...more });
  const running = (threadId: string): number => {
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    try {
      return Number(db.prepare("SELECT COUNT(*) AS n FROM engine_turns WHERE thread_id = ? AND state = 'running'").get(threadId)?.["n"]);
    } finally {
      db.close();
    }
  };
  const threads = new Map<string, string>();
  try {
    await connect(d);
    const pip = await newAgent(d, "Pip");
    // none of them has an AI account of their own: the agent answers on one the company shares
    const { folder } = await ok(d, "vault.folders.create", { name: "AI accounts", scope: "shared" });
    const { provider } = await ok(d, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}T`, name: "Team AI", scope: "shared", folderId: folder.id });
    await ok(d, "agents.update", { agentId: pip.id, patch: { accountPolicy: "key", accountKey: provider.handle } });
    for (const { how, person, go, back } of GONE) {
      const { thread } = await ok(d, "threads.start", { kind: "chat", agentIds: [pip.id], title: how });
      const threadId = String(thread.threadId);
      threads.set(person, threadId);
      await ok(d, "threads.members.add", { threadId, personId: person });
      await okAs(d, person, "chat.post", { threadId, body: `@Pip What is the code for ${person}?`, mentions: [{ kind: "agent", id: pip.id }] });
      await waitFor(async () => (held.has(person) ? true : null), 40_000, () => hostLog(d));
      assert.equal(running(threadId), 1, "the work is on");
      await inChat(go[0], go[1], threadId, person);
      // whoever is removed from the company has their work stopped by the server: that alone must end it
      if (back) held.get(person)!();
      const lines = await waitFor(async () => {
        const l = (await chat(threadId)).filter((m) => m.body === LINE);
        return l.length > 0 ? l : null;
      }, 40_000, () => `${how}\n${hostLog(d)}`);
      assert.equal(lines[0]!.author.id.startsWith("agt_"), false, "Vyre says it, not the agent");
      await waitFor(async () => (running(threadId) === 0 ? true : null), 10_000, () => `${how}: the work still reads as running\n${hostLog(d)}`);
    }

    // let in again, and the server starts anew
    for (const { person, back } of GONE) if (back) await inChat(back[0], back[1], threads.get(person)!, person);
    await d.stop();
    d = await start();
    for (const { how, person, back } of GONE) {
      const threadId = threads.get(person)!;
      // a later question is answered, so whatever was still to be posted in this chat went before it
      await okAs(d, back ? person : "usr_olivia", "chat.post", { threadId, body: "@Pip Hi again", mentions: [{ kind: "agent", id: pip.id }] });
      await waitFor(async () => ((await chat(threadId)).some((m) => m.body === "Hello.") ? true : null), 40_000, () => `${how}\n${hostLog(d)}`);
      const all = await chat(threadId);
      assert.equal(all.some((m) => JSON.stringify(m).includes("4471")), false, `${how}: the answer is nowhere in the chat`);
      assert.equal(all.filter((m) => m.body === LINE).length, 1, `${how}: said once`);
    }
  } finally {
    for (const finish of held.values()) finish();
    clearInterval(pumping);
    await d.stop();
  }
});
