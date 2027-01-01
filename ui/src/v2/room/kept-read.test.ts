// What a chat says was saved to memory, and taking it back.
import test from "node:test";
import assert from "node:assert/strict";
import type { SurfaceData } from "../surface.ts";
import { fillKept, takeBack, type Kept } from "./kept-read.ts";
import { messagesOf } from "./live.ts";

type Row = Parameters<typeof messagesOf>[0];
const card = (data: object): Row => ({ messageId: "m1", threadSeq: 1, author: { kind: "system", id: "vyre" }, kind: "system", body: "Noted: decision, go with Harbor", createdAt: 5, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [{ type: "link_card", v: 1, id: "b", traceId: "t", data }] }) as unknown as Row;
const FACT = { id: "fact_1", text: "Go with Harbor", at: 5 };
const answering = (facts: object[], act: () => Promise<unknown> = async () => ({ ok: true })): SurfaceData => ({ get: async () => facts, act, watch: () => () => undefined }) as unknown as SurfaceData;

test("the line in a shared chat carries the fact, and never the word Noted", () => {
  const [line, ...more] = messagesOf(card({ lead: "Noted: decision", title: "Go with Harbor", style: "noted", target: { type: "fact", id: "fact_1" } }));
  assert.deepEqual(more, []);
  assert.equal(line?.k, "line");
  assert.deepEqual(line?.k === "line" && line.noted, FACT);
  assert.doesNotMatch(JSON.stringify(line), /Noted/);
});

test("an open question from memory is not a saved thing", () => {
  const said = messagesOf(card({ lead: "Open question", title: "Maya and Omar disagree", style: "question" }));
  assert.ok(said.every((m) => m.k !== "line" || !m.noted));
});

test("a fact with a line of its own is not marked on the reply as well", async () => {
  const kept: Kept = {};
  const own = { id: "fact_2", text: "Only for me", at: 5 };
  const more = await fillKept(answering([FACT, own]), kept, "th_1", [{ id: "r", saved: { from: 0, to: 9 } }, { id: "m1", noted: FACT }]);
  assert.equal(more, true);
  assert.deepEqual(kept, { m1: [FACT], r: [own] });
});

test("someone who may not take it back is told who can, and it stays", async () => {
  const kept: Kept = { m1: [{ ...FACT }] };
  const wrong = await takeBack(answering([], async () => { throw Object.assign(new Error("no"), { code: "permission.no_grant" }); }), kept, "fact_1");
  assert.equal(wrong, "Only the person who said this can take it out of memory.");
  assert.deepEqual(kept, { m1: [FACT] });
  assert.equal(await takeBack(answering([]), kept, "fact_1"), "");
  assert.deepEqual(kept, { m1: [{ ...FACT, gone: true }] });
});
