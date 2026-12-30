// "/feedback words": the words open the Feedback sheet, where the person reads what goes before pressing Send. Nothing is posted to the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./test-boot.ts";

const G = globalThis as { dispatchEvent?: unknown; CustomEvent?: unknown };

async function typed(text: string) {
  const got = await boot();
  const opened: unknown[] = [];
  const was = { d: G.dispatchEvent, c: G.CustomEvent };
  G.CustomEvent = class { detail: unknown; constructor(_t: string, i: { detail: unknown }) { this.detail = i.detail; } };
  G.dispatchEvent = (e: { detail: unknown }) => (opened.push(e.detail), true);
  try {
    got.room.input("field", text);
    await got.room.act("send");
    await settle();
  } finally {
    G.dispatchEvent = was.d;
    G.CustomEvent = was.c;
  }
  return { got, opened, sent: got.sample.log.filter((l) => l.a === "room.send" || l.a === "reports.submit") };
}

test("/feedback with words opens the sheet with only those words and sends nothing", async () => {
  const { got, opened, sent } = await typed("/feedback the list jumps");
  assert.deepEqual(opened, [{ note: "the list jumps" }]);
  assert.equal(sent.length, 0);
  assert.equal(got.room.state.draft, "");
});

test("/feedback alone opens an empty sheet; the word later in a message is only text", async () => {
  assert.deepEqual((await typed("/feedback")).opened, [{}]);
  const later = await typed("see /feedback later");
  assert.deepEqual(later.opened, []);
  assert.equal(later.sent.length, 1);
});
