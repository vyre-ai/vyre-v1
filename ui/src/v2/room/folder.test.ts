import test from "node:test";
import assert from "node:assert/strict";
import { createAsks } from "./asks.ts";
import { plainAnswer, questionMessage, questionView } from "./question.ts";
import type { CardState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Said = { name: string; input: Record<string, unknown> };
const card = (keys: string[]) => questionMessage({ id: "b1", data: { mode: "single", prompt: "Open a folder for me", options: keys.map((key) => ({ key, label: key })) } }, { id: "m", day: "", at: "" }, "agt_a");

function room(folders: SurfaceCtx["folders"]) {
  const said: Said[] = [];
  const ctx = { folders, data: { act: async (name: string, input: Record<string, unknown>) => (said.push({ name, input }), { ok: true }) }, now: () => 0 } as unknown as SurfaceCtx;
  const state: CardState = { me: "", people: new Map(), holds: {}, checking: {} };
  const asks = createAsks(ctx, state, () => "Ada", () => undefined, () => true);
  const buttons = (keys: string[]): VNode => questionView(state, card(keys), card(keys).q!, null);
  return { said, asks, buttons };
}
// the answers offered; the cross every card has is not one (question.test.ts holds it)
const labels = (v: VNode): string[] => findAll(v, (n) => n.tag === "button" && n.act !== "qaway").map((n) => textOf(n));
const folders = (computer: boolean, got: { name: string; folderId: string; shared: boolean } | null, asked: string[] = []): SurfaceCtx["folders"] => ({ computer, connect: async (source, agent) => (asked.push(`${source} ${agent}`), got) });

test("a press connects the folder for the agent that asked and tells it where", async () => {
  const asked: string[] = [];
  const r = room(folders(true, { name: "Clients", folderId: "fld_1", shared: true }, asked));
  await r.asks.question("t1", card(["mount:google_drive"]), "mount:google_drive");
  assert.deepEqual(asked, ["google_drive agt_a"]);
  assert.equal(r.said[0]?.name, "room.answer.question");
  assert.deepEqual(r.said[0]?.input, { thread: "t1", block: "b1", keys: [], text: "Mounted \"Clients\" (folder fld_1). It is shared with you: list and read it with the file tools." });
});

test("closing the sheet answers nothing, and Not now lets the agent go on", async () => {
  const r = room(folders(true, null));
  await r.asks.question("t1", card(["mount:onedrive"]), "mount:onedrive");
  assert.equal(r.said.length, 0);
  await r.asks.question("t1", card(["mount:onedrive"]), "skip");
  assert.equal(r.said[0]?.input["text"], "Not now. Carry on without it.");
});

test("the card offers this computer only where a folder of it can be chosen, else says where", () => {
  const here = room(folders(true, null)).buttons(["mount:google_drive"]);
  assert.deepEqual(labels(here), ["Google Drive", "This computer", "Not now"]);
  const phone = room(folders(false, null)).buttons(["mount:google_drive"]);
  assert.deepEqual(labels(phone), ["Google Drive", "Not now"]);
  assert.match(textOf(phone), /connected from the Vyre app on that computer/);
});

test("a question with any other choice stays an ordinary question", () => {
  const r = room(folders(true, null));
  assert.deepEqual(labels(r.buttons(["mount:google_drive", "later"])), ["mount:google_drive", "later"]);
});

test("the person reads one line, not what the agent was told", () => {
  assert.equal(plainAnswer("Answered: Mounted \"Clients\" (folder fld_1). It is shared with you: list and read it with the file tools.", []), "Connected Clients");
});
