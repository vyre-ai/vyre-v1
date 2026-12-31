// Chapters of a long chat: named marks that go to where a part began, also when that is further back than what the room read.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { acts, boot, q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import { guestMay } from "./guest.ts";
import type { Message, ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";

const chapters = [
  { startMsg: "old-1", title: "Picking the venue", summary: "Two places compared.", current: false },
  { startMsg: "now", title: "Invitations", summary: "", current: true },
];

/** The sample as a long chat: older messages behind it, or none of that and so too short to ask. */
function chat(opts: { long: boolean; fail?: boolean }): { data: SurfaceCtx["data"]; asked: string[] } {
  const sample = createSampleData();
  const asked: string[] = [];
  const data = {
    ...sample.data,
    get: async (name: string, input: Record<string, unknown>) => {
      if (name === "room.chapters") {
        asked.push(name);
        if (opts.fail) throw new Error("gone");
        return { chapters };
      }
      if (name === "room.older") {
        asked.push(name);
        return { messages: [{ k: "m", id: "old-1", by: "mira", text: "shall we look at venues", at: "09:00", day: "Monday" } as Message], before: null };
      }
      const out = await sample.data.get(name as "room.thread", input as { thread: string });
      return name === "room.thread" && opts.long ? { ...(out as ThreadView), older: 200 } : out;
    },
  } as unknown as SurfaceCtx["data"];
  return { data, asked };
}

test("a long chat has a named mark for each chapter, and pressing one far back reads back to it", async () => {
  const { data, asked } = chat({ long: true });
  const { room } = await boot({ data });
  await settle();
  const marks = acts(room, "chapter");
  assert.deepEqual(marks.map((m) => m.attrs?.["aria-label"]), ["Picking the venue", "Invitations"]);
  assert.equal(marks[1]?.attrs?.["aria-current"], "true");
  assert.doesNotMatch(textOf(q(room, "rm-conv")[0]!), /shall we look at venues/);
  await room.act("chapter", { id: "old-1" });
  assert.match(textOf(q(room, "rm-conv")[0]!), /shall we look at venues/);
  assert.equal(room.state.jump?.[0], "old-1");
  assert.deepEqual(asked, ["room.chapters", "room.older"]);
});

test("a short chat is not asked about, and a failed read shows no marks", async () => {
  const short = chat({ long: false });
  const a = await boot({ data: short.data });
  await settle();
  assert.deepEqual(short.asked, []);
  assert.equal(q(a.room, "rm-chaps").length, 0);
  const b = await boot({ data: chat({ long: true, fail: true }).data });
  await settle();
  assert.equal(q(b.room, "rm-chaps").length, 0);
});

test("somebody who may only read the chat may go to a chapter", () => {
  assert.equal(guestMay("chapter", "view"), true);
});
