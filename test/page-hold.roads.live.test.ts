// Real server, each road by which a page's folder or file reaches a reader, from a chat that read a channel every colleague may open and no guest: once for a colleague (Noah), once for a guest (Tess).
// The questions about publishing and sharing are in page-hold.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { pageWorld, type Row } from "./page-hold-kit.ts";

test("what a page is made of asks on every road to a reader, for a colleague and for a guest", { timeout: 400_000 }, async (t) => {
  const { agent, ok, start, holds, publish, id, folderOf, fileOf, give, go, board, tess, noah, key, tool } = await pageWorld(t);
  // Notes is from a clean chat, Plan from one that read the stranger
  await go(await start(), publish("Notes", "<p>n</p>"));
  const dirty = await start();
  await go(dirty, "TOOL inbox_needs_match {}");
  await go(dirty, publish("Plan", "<p>p</p>"));
  for (const name of ["Plan", "Notes"]) {
    await give("folder", folderOf(name));
    await give("file", fileOf(name));
  }
  const channel = (await ok("channels.create", { name: "team-talk", visibility: "public", agentIds: [agent.id] }))["channel"] as Row;
  const threadId = String(channel["mainThreadId"]);
  await ok("chat.post", { threadId, body: "Cedar pays 310k" });
  type Who = typeof tess;
  const roads: Record<string, (from: string, to: string, who: Who) => Promise<string[]>> = {
    "its folder on a shared page": async (from, to, who) => [tool("artifact_publish", { title: await board(to, who), folderId: folderOf(from), ...key() })],
    "its folder behind a shared page, by an update": async (from, to, who) => [tool("sites_update", { siteId: id(await board(to, who)), folderId: folderOf(from), ...key() })],
    "its file on a shared page": async (from, to, who) => [tool("artifact_publish", { title: await board(to, who), fileId: fileOf(from), ...key() })],
    "sharing its folder": async (from, _to, who) => [tool("access_share", { resource: { type: "folder", id: folderOf(from) }, ...who, ...key() })],
    "sharing its file": async (from, _to, who) => [tool("access_share", { resource: { type: "file", id: fileOf(from) }, ...who, ...key() })],
    "sharing its file, from Files": async (from, _to, who) => [tool("files_share", { fileId: fileOf(from), ...who, ...key() })],
  };
  // the Share of Files is covered by the standing yes this agent has (page-hold-kit.ts); the general Share is not
  // changing what a site shows that others can open asks every time, whatever is in the folder (site-live-asks.live.test.ts)
  const asksAnyway = new Set(["sharing its folder", "sharing its file", "its folder behind a shared page, by an update"]);
  let nth = 0;
  for (const [road, steps] of Object.entries(roads))
    // a colleague may open the channel, so for Noah only the stranger's words ask. Tess is a guest: after reading what she may not open, whatever lets her in asks, also under the standing yes
    for (const [from, reader, who] of [["Notes", "Noah", noah], ["Plan", "Noah", noah], ["Notes", "Tess", tess], ["Plan", "Tess", tess]] as const) {
      const lines = await steps(from, `Board ${++nth}`, who);
      const thread = await start();
      await go(thread, tool("chat_messages_list", { threadId }));
      for (const line of lines) await go(thread, line);
      assert.equal(holds(thread).length, from === "Plan" || reader === "Tess" || asksAnyway.has(road) ? 1 : 0, `${road}, from ${from}, for ${reader}`);
    }
});
