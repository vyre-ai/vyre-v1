// The phone's "Chats" after a move: the chats brought over are there, and a press goes on with one.
import assert from "node:assert/strict";
import test from "node:test";
import { findPage, readChats } from "./chat-find.ts";
import { viewFind } from "./find.ts";
import { openHit } from "./send.ts";
import { knowFaces } from "../faces/shapes.ts";
import type { SurfaceCtx } from "../surface.ts";

const ROWS = [{ id: "ch_1", title: "Launch plan", at: 2, agents: [], people: [] }];
const OLD = [{ id: "isc_1", title: "Garden quote", at: 1 }];
const data = (reads: Record<string, unknown>, acts: unknown[] = []): SurfaceCtx["data"] => ({
  get: async (q: string) => { if (reads[q] instanceof Error) throw reads[q]; return reads[q] ?? null; },
  act: async (a: string, input: unknown) => { acts.push([a, input]); return { threadId: "th_new" }; },
}) as unknown as SurfaceCtx["data"];

test("the moved chats stand under Imported, and typing narrows them", async () => {
  const d = data({ "phone.chats": ROWS, "phone.old_chats": OLD });
  const chats = await readChats(d, true);
  const all = await findPage(d, chats, "", true, 3);
  assert.deepEqual(all.groups.map((g) => [g.kind, g.items.map((i) => i.t)]), [["Chats", ["Launch plan"]], ["Imported", ["Garden quote"]]]);
  assert.deepEqual(all.groups[1]!.items[0]!.open, { kind: "imported", id: "isc_1" });
  assert.deepEqual((await findPage(d, chats, "garden", true, 3)).groups.map((g) => g.kind), ["Imported"]);
});

test("when the moved chats cannot be read, the others still list and it says so", async () => {
  const d = data({ "phone.chats": ROWS, "phone.old_chats": new Error("no") });
  const page = await findPage(d, await readChats(d, true), "", true, 3);
  assert.deepEqual(page.groups.map((g) => g.kind), ["Chats"]);
  assert.match(viewFind(page, "", "Northwind"), /Imported chats could not be read\./);
});

test("pressing a moved chat goes on with it and opens it as a chat", async () => {
  const acts: unknown[] = [], opened: unknown[] = [];
  const ctx = { data: data({ "phone.assistant": { agentId: "agt_1" }, "session.space": { id: "spc_1" } }, acts), onOpen: (t: unknown) => opened.push(t) } as unknown as SurfaceCtx;
  await openHit({ ctx: () => ctx, view: () => "find", failed: (_w, why) => assert.fail(why) }, { kind: "imported", id: "isc_1" });
  assert.deepEqual(acts, [["phone.oldContinue", { conversationId: "isc_1", spaceId: "spc_1", agentId: "agt_1" }]]);
  assert.deepEqual(opened, [{ kind: "chat", id: "th_new" }]);
});

test("the talk before this one is a small line under its chat in Chats, and not in the plain search", async () => {
  const d = data({ "phone.chats": [{ ...ROWS[0], before: { title: "Repairing the printer", messageId: "msg_1", at: 1 } }], "phone.find": { q: "", groups: [] } });
  const chats = await readChats(d, true);
  const page = await findPage(d, chats, "", true, 3);
  assert.deepEqual(page.groups[0]!.items.map((i) => [i.t, i.open]), [["Launch plan", { kind: "chat", id: "ch_1" }], ["Before: Repairing the printer", { kind: "chat", id: "ch_1", at: "msg_1" }]]);
  assert.match(viewFind(page, "", "Northwind"), /class="row2 fr bef"[^>]*><span class="r2t"><b>Before: Repairing the printer/);
  assert.deepEqual((await findPage(d, chats, "", false, 3)).groups.map((g) => g.items.map((i) => i.t)), [["Launch plan"]]);
});

test("a chat with something new is marked in Chats, a read one is not", async () => {
  const d = data({ "phone.chats": [{ ...ROWS[0], unread: true }, { ...ROWS[0], id: "ch_2", title: "Price list" }], "phone.old_chats": [] });
  const page = await findPage(d, await readChats(d, true), "", true, 3);
  assert.deepEqual(page.groups[0]!.items.map((i) => [i.t, i.unread ?? false]), [["Launch plan", true], ["Price list", false]]);
  const html = viewFind(page, "", "Northwind");
  assert.match(html, /class="row2 fr ch un"[^>]*><span class="r2t"><b>Launch plan[^]*?aria-label="New"/);
  assert.match(html, /class="row2 fr ch"[^>]*><span class="r2t"><b>Price list/);
  assert.equal(html.match(/aria-label="New"/g)?.length, 1);
});

test("a chat with one agent shows their face and name in its row, whatever the title", async () => {
  knowFaces([{ agentId: "agt_rio", name: "Rio" }]);
  const d = data({ "phone.chats": [{ id: "ch_1", title: "Day Question Answer", at: 2, agents: ["agt_rio"], people: [] }], "phone.old_chats": [] });
  const page = await findPage(d, await readChats(d, true), "", true, 3);
  const html = viewFind(page, "", "");
  assert.match(html, /data-agent="agt_rio"/);
  assert.match(html, /Rio \u00b7 /);
});
