// A project on a computer whose CLAUDE.md points to a second file: after the last look both are on the project's Instructions page on a booted Personal Space, and the agent there is told both. A line left out stays on the computer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import type { DriverEvent, EngineSession, OpenSession } from "../agent/src/turn-engine/types.ts";
import type { FolderFinder, FolderItem, FoundFolder } from "../client/src/session-import/folders.ts";
import { filesOf, folderBringer } from "../ui/src/v2/welcome/bring-folders.ts";
import { boot, connect, hostLog, ok as okOf, seededDir, waitFor } from "./support/eco-live.ts";

test("a file the instructions point to comes into the project with them, and the agent there is told both", async () => {
  const told: string[] = [];
  const listens: OpenSession = async (...opened) =>
    ({
      warm: false,
      async *send(...sent: unknown[]): AsyncGenerator<DriverEvent> {
        told.push(JSON.stringify([opened, sent]));
        yield { type: "text", text: "Done." };
        yield { type: "done" };
      },
      sendToolResult() {},
      inject() {},
      async cancel() {},
      async close() {},
    }) as EngineSession;
  const dir = seededDir();
  const d = await boot(dir, listens, { config: loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3") });
  try {
    let n = 0;
    const call = async (cap: string, input: unknown): Promise<unknown> => okOf(d, cap, { idempotencyKey: `pointed-${++n}`, ...(input as object) });
    const words: Record<string, string> = { main: "House rules are in @docs/style.md", style: "Write prices in euros.\nMy door code is on the fridge." };
    const shop = {
      key: "folder:/Users/dana/Work/shop",
      kind: "project",
      name: "shop",
      chats: [],
      items: [{ key: "main", kind: "instructions", name: "CLAUDE.md" }, { key: "style", kind: "instructions", name: "docs/style.md" }],
    } as unknown as FoundFolder;
    const finder = {
      now: () => Date.now(),
      folders: {
        find: async () => [shop],
        read: async (item: FolderItem) => [{ path: item.name, text: words[item.key]!, cut: false }],
      } as unknown as FolderFinder,
    };
    const { files } = await filesOf(finder.folders, shop);
    assert.deepEqual(files.map((f) => f.name), ["CLAUDE.md", "docs/style.md"], "the last look names both files");
    // the second line of the second file is left out in the last look
    const looked = { at: Date.now(), files: Object.fromEntries(files.map((f) => [f.sum, f.name === "docs/style.md" ? [1] : []])) };
    assert.equal(await (await folderBringer(finder, call, looked)).rest(), true);

    const { projects } = (await call("projects.list", {})) as { projects: Array<{ projectId: string; title: string }> };
    const projectId = projects.find((p) => p.title === "shop")?.projectId;
    assert.ok(projectId, JSON.stringify(projects.map((p) => p.title)));
    const { notes } = (await call("memory.page.get", { title: "Instructions", layer: "project", projectId })) as { notes: string };
    assert.equal(notes, "## CLAUDE.md\n\nHouse rules are in @docs/style.md\n\n## docs/style.md\n\nWrite prices in euros.");

    await connect(d);
    const { agent } = (await call("agents.create", { name: "Carrier" })) as { agent: { agentId: string } };
    await call("threads.start", { kind: "chat", projectId, agentIds: [agent.agentId], title: "Shop", first: "hello" });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return told[0] ?? null;
    }, 40_000, () => hostLog(d));
    assert.match(told[0]!, /House rules are in @docs\/style\.md/);
    assert.match(told[0]!, /Write prices in euros\./);
    assert.ok(!told.join().includes("door code"), "a line that was left out came along");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
