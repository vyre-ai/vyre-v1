// An agent started in a folder works in that folder, on a booted daemon (ticket 730). A private agent with no grant of its own: in a chat its person started in a folder it is told the folder, reads a
// file in it and saves one, with no access request. Outside that chat, and outside that folder, it still has nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { OpenSession } from "../agent/src/turn-engine/types.ts";
import { boot, call, clock, connect, hostLog, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

/** The work folder the sync put the chat folder in: the manifest is kept beside it. */
function workFolders(root: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const at = path.join(root, e.name);
    if (fs.existsSync(`${at}.vyre-folder.json`)) out.push(at);
    else out.push(...workFolders(at));
  }
  return out;
}

/** The stand-in, which also writes a file into its work folder when the message says `WRITE <name>`, as a terminal engine does with its own tools. */
const writing = (dir: string): OpenSession => async (spec) => {
  const s = await standIn(spec);
  return Object.assign(Object.create(s) as typeof s, {
    async *send(input: Parameters<typeof s.send>[0]) {
      const name = /WRITE (\S+)/.exec(String(input.trigger?.body ?? ""))?.[1];
      if (name) for (const w of workFolders(dir)) fs.writeFileSync(path.join(w, name), "made in the folder");
      yield* s.send(input);
    },
    sendToolResult: s.sendToolResult.bind(s),
  });
};

test("a private agent with no grant works in the folder its chat was started in, and nowhere else", async () => {
  const dir = seededDir();
  const d = await boot(dir, writing(dir));
  let n = 0;
  const key = () => `fl-${++n}`;
  try {
    await connect(d);
    const ok = async (cap: string, input: Record<string, unknown>) => {
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const agentId = (await ok("agents.create", { name: "Cy", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
    const roots = (await ok("files.tree", {})).roots as Array<{ key: string; folderId?: string }>;
    const home = roots.find((r) => r.key === "personal" && r.folderId)!.folderId!;
    const folder = async (name: string) => (await ok("files.folder.create", { parentId: home, name, idempotencyKey: key() })).folder.folderId as string;
    const full = await folder("Trip");
    const bare = await folder("Empty one");
    const other = await folder("Elsewhere");
    await ok("files.create", { folderId: full, name: "plan.md", content: { text: "leave on the ninth" }, idempotencyKey: key() });
    const secret = (await ok("files.create", { folderId: other, name: "other.md", content: { text: "not yours" }, idempotencyKey: key() })).file.fileId as string;
    await d.hooks?.pump?.();
    // the folders are for the people added to them only, so the agent has no grant on them, as on a real server
    for (const id of [full, bare, other]) await ok("access.audience_set", { resource: { type: "folder", id }, audience: "added", idempotencyKey: key() });
    await d.hooks?.pump?.();

    const chat = async (folderId: string | undefined) => {
      clock.t += 1000;
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId], ...(folderId ? { folderId } : {}), idempotencyKey: key() })).thread.threadId as string;
      let replies = 0;
      // the agent's answer, or "ASKS <title>" when the turn stops at an approval card instead
      return async (body: string): Promise<string> => {
        clock.t += 1000;
        await ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: key() });
        replies++;
        return waitFor(
          async () => {
            await d.hooks?.pump?.();
            const all = ((await call(d, "chat.messages.list", { threadId })).data.messages ?? []) as Array<{ author?: { kind?: string }; body?: string; blocks?: Array<{ type: string; data: { title?: string; icon?: string } }> }>;
            const said = all.filter((m) => m.author?.kind === "agent" && ((m.body ?? "") !== "" || m.blocks?.some((b) => b.type === "link_card")));
            if (said.length < replies) return null;
            const card = said.at(-1)!.blocks?.find((b) => b.type === "link_card" && b.data.icon === "approval");
            return card ? `ASKS ${card.data.title}` : (said.at(-1)!.body ?? null);
          },
          40_000,
          () => hostLog(d),
        );
      };
    };
    const names = async (folderId: string) => ((await ok("files.list", { folder: folderId })).files as Array<{ name: string }>).map((f) => f.name).sort();

    const inFull = await chat(full);
    const told = await inFull("Where are you?");
    assert.match(told, /started in the folder "Personal\/Trip"/);
    assert.doesNotMatch(told, /It is empty so far/);
    const looked = await inFull(`TOOL files_folder_get {"folderId":"${full}"}`);
    assert.match(looked, /TOOL RESULT ok/);
    await inFull("WRITE notes.md");
    await waitFor(async () => ((await names(full)).includes("notes.md") ? true : null), 20_000, () => hostLog(d));
    // a tool save, in a chat of its own: one that has read a closed folder is asked before its words are saved as a tool call, here as for an agent with a grant of its own (the closed-words rule)
    const byTool = await chat(full);
    assert.match(await byTool(`TOOL files_create {"folderId":"${full}","name":"by-tool.md","content":{"text":"hi"}}`), /TOOL RESULT ok/);
    assert.match(await inFull(`TOOL files_read {"fileId":"${secret}"}`), /TOOL RESULT failed/);
    const inBare = await chat(bare);
    const toldBare = await inBare("Where are you?");
    assert.match(toldBare, /started in the folder "Personal\/Empty one".*It is empty so far/s);
    await inBare("WRITE first.md");
    await waitFor(async () => ((await names(bare)).includes("first.md") ? true : null), 20_000, () => hostLog(d));

    // saving outside the folder and deleting inside it stop at an approval or fail, and nothing changes. Each in its own chat: a card holds the turn
    const outside = await chat(full);
    assert.match(await outside(`TOOL files_create {"folderId":"${other}","name":"x.md","content":{"text":"hi"}}`), /^ASKS |TOOL RESULT failed/);
    assert.equal((await names(other)).join(), "other.md");
    const plan = ((await ok("files.list", { folder: full })).files as Array<{ name: string; fileId: string }>).find((f) => f.name === "plan.md")!.fileId;
    const deleting = await chat(full);
    assert.match(await deleting(`TOOL files_delete {"fileId":"${plan}"}`), /^ASKS |TOOL RESULT failed/);
    assert.ok((await names(full)).includes("plan.md"));

    // the lent folder shut to AI takes nothing new, by a tool or by the agent's own saving
    await ok("files.agent_access.set", { target: { type: "folder", id: bare }, value: "off" });
    const shutChat = await chat(bare);
    assert.match(await shutChat(`TOOL files_create {"folderId":"${bare}","name":"shut.md","content":{"text":"hi"}}`), /TOOL RESULT failed/);
    assert.equal((await names(bare)).join(), "first.md");

    // the same agent in a chat that was not started there has nothing
    const plain = await chat(undefined);
    assert.match(await plain(`TOOL files_folder_get {"folderId":"${full}"}`), /TOOL RESULT failed/);
  } finally {
    await d.stop();
  }
});
