// The person's own hold time (gate.hold_time.set) is the one the bar asks for: from the server's answer to what the press listens for.
import assert from "node:assert/strict";
import test from "node:test";
import { askBar } from "./ask-bar.ts";
import { holdView } from "./hold.ts";
import { maps } from "./live.ts";
import type { RawHold } from "./queries.ts";
import type { RoomState } from "./view.ts";

const task = { task: { title: "Delete a file", state: "awaiting_approval", assigned: { kind: "person", id: "usr_me" }, blocks: [{ type: "approval", data: { holdId: "hld_1", cap: "files.delete", act: "delete", input: { fileId: "f_1" }, gone: "payroll.xlsx" } }] } };
const ask = { k: "ask", id: "a1", by: "mira", day: "Today", at: "now", question: "", what: "", yes: "Allow", no: "Deny", task: "t1" } as const;

/** What the press waits for, in milliseconds, when the Gate answers with these seconds. */
async function held(holdSeconds?: number): Promise<string | undefined> {
  const call = async (): Promise<unknown> => ({ hold: holdSeconds === undefined ? {} : { holdSeconds } });
  const raw = (await maps.get!["room.hold"]!.out!(task, { task: "t1" }, undefined as never, call as never)) as RawHold;
  const v = holdView(raw, { agent: "Mira", nameOf: () => undefined, yours: () => "" });
  const bar = askBar({ holds: { t1: v }, agents: new Map(), people: new Map() } as unknown as RoomState, ask);
  return (bar as unknown as { data: { ms: string } }).data.ms;
}

test("the bar is held for the server's seconds: 5 when it names none, never under 3, no longest", async () => {
  assert.equal(await held(), "5000");
  assert.equal(await held(12), "12000");
  assert.equal(await held(3), "3000");
  assert.equal(await held(1), "3000");
  assert.equal(await held(600), "600000");
});
