// A chat's own folder for a terminal engine, on a booted daemon (chats in folders): the daemon, Files, chat and the read gate are real; the engine is a scripted session that does what Claude Code
// does in its work folder. The sync around its turns is the production wrapper (modules/engine/chat-folder.ts).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { workFolder } from "../modules/engine/sandbox.ts";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../agent/src/turn-engine/types.ts";

let keys = 0;
type Reply = {
  folders: { path: string; folderId: string }[];
  folder: { folderId: string };
  file: { fileId: string };
  files: { name: string }[];
  thread: { threadId: string };
  text: string;
};
const ok = async (d: Awaited<ReturnType<typeof boot>>, cap: string, input: Record<string, unknown>): Promise<Reply> => {
  const r = await call(d, cap, { idempotencyKey: `cfl-${cap}-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as Reply;
};

test(
  "chat folder live: a chat started in a folder works on its files where the engine starts, and they are saved back",
  { timeout: 120_000 },
  async () => {
    const dir = seededDir();
    let script: ((work: string) => void) | null = null;
    let turns = 0;
    const open: OpenSession = async () =>
      ({
        warm: true,
        async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
          const s = script;
          script = null;
          if (s) s(workFolder(dir, input.asker, input.threadId, input.agent.id));
          turns++;
          yield { type: "text", text: "Done." };
          yield { type: "done" };
        },
        sendToolResult() {},
        inject() {},
        async cancel() {},
        async close() {},
      }) as EngineSession;
    const d = await boot(dir, open);
    const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
    try {
      await connect(d);
      const desk = await newAgent(d, "Lab Desk");
      const roots = (await ok(d, "files.folder.search", { q: "Personal", scope: "folders" })).folders;
      const personal = roots.find((f) => f.path === "Personal").folderId;
      const folder = (await ok(d, "files.folder.create", { parentId: personal, name: "Website" })).folder.folderId;
      const mk = async (name: string, text: string): Promise<string> =>
        (await ok(d, "files.create", { folderId: folder, name, content: { text } })).file.fileId;
      await mk("CLAUDE.md", "Write in British English.\n");
      const page = await mk("page.md", "Hello\n");
      const threadId = (await ok(d, "threads.start", { kind: "chat", folderId: folder, agentIds: [desk.id] })).thread.threadId;

      const seen: Record<string, string> = {};
      script = (work) => {
        for (const f of ["CLAUDE.md", "page.md"]) seen[f] = fs.readFileSync(path.join(work, f), "utf8");
        fs.appendFileSync(path.join(work, "page.md"), "World\n");
        fs.writeFileSync(path.join(work, "new.md"), "found it");
      };
      await ok(d, "chat.post", { threadId, body: "work on it", mentions: [{ kind: "agent", id: desk.id }] });
      await waitFor(
        async () => (turns >= 1 ? true : null),
        40_000,
        () => hostLog(d),
      );
      assert.equal(seen["CLAUDE.md"], "Write in British English.\n");
      assert.equal(seen["page.md"], "Hello\n");
      await waitFor(
        async () => {
          const files = (await ok(d, "files.list", { folder })).files.map((f) => f.name).sort();
          return files.join() === "CLAUDE.md,new.md,page.md" ? true : null;
        },
        20_000,
        () => hostLog(d),
      );
      assert.equal((await ok(d, "files.read", { fileId: page })).text, "Hello\nWorld\n");
      // the point Rewind goes back to holds the folder's files: taken before they were copied in, going back would empty the folder
      const points = await waitFor(
        async () => {
          const r = (await call(d, "engine.rewind.points", { threadId })).data as { points: { files: number }[] };
          return r.points.length > 0 ? r.points : null;
        },
        20_000,
        () => hostLog(d),
      );
      assert.ok(points.at(-1)!.files >= 2, JSON.stringify(points));

      // the folder goes to Trash: the next message is not answered from an empty folder, and the chat says why
      await ok(d, "files.folder.delete", { folderId: folder });
      const ran = turns;
      await ok(d, "chat.post", { threadId, body: "and again", mentions: [{ kind: "agent", id: desk.id }] });
      await waitFor(
        async () => {
          const r = (await call(d, "chat.messages.list", { threadId, limit: 20 })).data;
          return JSON.stringify(r).includes("engine.folder_unopened") ? true : null;
        },
        30_000,
        () => hostLog(d),
      );
      assert.equal(turns, ran, "the agent ran without its folder");
    } finally {
      clearInterval(pumping);
      await d.stop?.();
    }
  },
);
