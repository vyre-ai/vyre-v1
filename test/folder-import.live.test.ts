// A project folder on a computer, moved in on a booted Personal Space: its instructions and saved memory become pages of its project, and the agent in a chat of that project is told them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import type { DriverEvent, EngineSession, OpenSession } from "../agent/src/turn-engine/types.ts";
import { boot, connect, hostLog, ok as okOf, seededDir, waitFor } from "./support/eco-live.ts";

test("a folder brings its instructions and memory into its project, and the agent there is told the instructions", async () => {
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
    const ok = async <T>(cap: string, input: object): Promise<T> => (await okOf(d, cap, { idempotencyKey: `folder-${++n}`, ...input })) as T;
    const bring = (rules: string, prices: string) =>
      ok<{ projectId: string; pages: Array<{ title: string; state: string }> }>("sessions.import_folder", {
        consent: { previewedAt: 1, confirmedAt: 2 },
        repo: { root: "/Users/dana/Work/shop" },
        items: [
          { kind: "instructions", name: "CLAUDE.md", text: rules },
          { kind: "memory", name: "prices.md", text: prices },
        ],
      });
    const states = (r: { pages: Array<{ title: string; state: string }> }) => r.pages.map((p) => `${p.title}: ${p.state}`);
    const first = await bring("Answer in one line.", "Prices are in euros.");
    const { projectId } = first;
    assert.deepEqual(states(first), ["Instructions: new", "prices: new"]);
    assert.deepEqual(states(await bring("Answer in two lines.", "Prices are in euros.")), ["Instructions: updated", "prices: same"]);

    const read = (title: string) => ok<{ page: { pageId: string; projectId?: string }; notes: string }>("memory.page.get", { title, layer: "project", projectId });
    const page = await read("Instructions");
    assert.deepEqual([page.notes, page.page.projectId], ["Answer in two lines.", projectId]);
    assert.equal((await read("prices")).notes, "Prices are in euros.");

    await connect(d);
    const { agent } = await ok<{ agent: { agentId: string } }>("agents.create", { name: "Carrier" });
    await ok("threads.start", { kind: "chat", projectId, agentIds: [agent.agentId], title: "Shop", first: "hello" });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return told[0] ?? null;
    }, 40_000, () => hostLog(d));
    assert.match(told[0]!, /project words [0-9a-f]{16} begin\][^[]*Answer in two lines\./);

    await ok("memory.page.put", { pageId: page.page.pageId, notes: "Mine." });
    await ok("memory.page.delete", { pageId: (await read("prices")).page.pageId });
    assert.deepEqual(states(await bring("Answer in three lines.", "Prices are in dollars.")), ["Instructions: kept", "prices: kept"]);
    assert.equal((await read("Instructions")).notes, "Mine.");

    const send = (items: object[], root = "/Users/dana/Work/shop") => ok<{ pages: Array<{ title: string; state: string }> }>("sessions.import_folder", { consent: { previewedAt: 1, confirmedAt: 2 }, repo: { root }, items });
    const pair = [{ kind: "memory", name: "plan.md", text: "small" }, { kind: "memory", name: "PLAN.md", text: "half \ud83d big" }];
    assert.deepEqual(states(await send(pair)), ["plan: new", "PLAN (2): new"]);
    assert.deepEqual(states(await send(pair.toReversed())), ["PLAN (2): same", "plan: same"]);
    await assert.rejects(send(pair, "../.."), /no project here/);
    await ok("projects.archive", { projectId });
    await assert.rejects(send([{ kind: "memory", name: "plan.md", text: "new words" }]), /This project is archived/);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
