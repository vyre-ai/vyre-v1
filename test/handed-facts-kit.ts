// A real server where memory handed an agent one fact, for the tests of where that fact may go (page-handed-*.live.test.ts).
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { call, waitFor } from "./memory-live-kit.ts";
import { pageWorld, type Row } from "./page-hold-kit.ts";

export const FACT = "The price for Zebrafish Corp is 4711 dollars.";

/** A page one other person can open (Tess is a guest, Noah a colleague); one saved fact; and a chat in which the agent was really handed it. */
export async function world(t: TestContext, layer: "person" | "space", reader: "usr_tess" | "usr_noah" = "usr_tess") {
  const w = await pageWorld(t, {
    session: (h) => {
      const who = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      return who === "" ? null : { space: "spc_core", principal: { kind: "person", id: who === reader ? reader : "usr_olivia" }, device: "mac" };
    },
  });
  const { d, agent, q, ok, start, writes, sayIn, publish, said, id, fileOf, mentions, tool } = w;
  await sayIn(await start(), publish("Own", "<p>old</p>"), () => writes("Own") === 1);
  const file = fileOf("Own");
  await ok("access.share", { resource: { type: "site", id: id("Own") }, subject: { kind: "person", id: reader }, level: "view" });
  await ok("access.share", { resource: { type: "file", id: file }, subject: { kind: "agent", id: agent.id }, level: "edit" });
  for (const f of q("memory_facts", "SELECT id FROM memory_facts")) await ok("memory.forget", { factIds: [String(f["id"])] });
  await ok("memory.remember", { text: FACT, layer });
  const fact = q("memory_facts", "SELECT id, state FROM memory_facts WHERE text = ?", FACT)[0]!;
  if (layer === "space") await ok("memory.fact.accept", { factId: String(fact["id"]) });

  const thread = await start();
  await ok("chat.post", { threadId: thread, body: "What is the price for Zebrafish Corp?", mentions });
  const reply = await waitFor(async () => {
    await d.hooks?.pump?.();
    return (JSON.parse(await said(thread)) as Row[]).find((m) => m["author"]?.kind === "agent" && m["body"]) ?? null;
  }, 30_000);
  assert.match(String(reply["body"]), /4711/, "the agent was handed the fact, or this test proves nothing");

  const version = (): number => Number(q("files_file", "SELECT version FROM files_file WHERE id = ?", file)[0]!["version"]);
  const read = async (): Promise<string> => {
    const r = await fetch(`${d.url}/v1/files/read`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${reader}` }, body: JSON.stringify({ fileId: file, as: "text" }) });
    const body = (await r.json()) as { data?: { text?: string } };
    assert.equal(r.status, 200, `${reader} opens the page: ${JSON.stringify(body).slice(0, 300)}`);
    return String(body.data?.text);
  };
  assert.match(await read(), /old/, "the reader can open the page");
  const write = async (text: string): Promise<void> => {
    const was = version();
    await sayIn(thread, tool("files_write", { fileId: file, content: { text } }), () => version() !== was);
  };
  const card = async (): Promise<string> => {
    const held = (await call(d, "gate.holds.list", { states: ["held"] })).data["holds"] as Row[];
    return JSON.stringify(await ok("tasks.get", { taskId: held.at(-1)?.["taskId"] }));
  };
  return { ...w, thread, write, read, card };
}

/** A new file of Olivia only, with the fact in it, that the agent may manage. */
export async function draft(w: Awaited<ReturnType<typeof world>>, text = `<p>${FACT}</p>`): Promise<string> {
  const folderId = await w.newFolder("Drafts", w.root);
  const made = await w.ok("files.create", { folderId, name: "draft.html", content: { text } });
  const fileId = String(/fil_[a-z0-9]+/.exec(JSON.stringify(made))?.[0]);
  await w.ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: w.agent.id }, level: "manage" });
  return fileId;
}
