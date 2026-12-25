// A reply being written names an agent by name, as the saved message does, never by its code.
import test from "node:test";
import assert from "node:assert/strict";
import { textOf } from "./vnode.ts";
import { boot, q, settle } from "./test-boot.ts";

test("while a reply is written an agent is named, not shown as a code", async () => {
  const { room } = await boot();
  await settle();
  room.state.people.set("agt_01abc", { name: "Dex" } as never);
  room.state.live = { by: "agt_01abc", text: "Dex is writing", words: "Ask agt_01abc about it" };
  const shown = textOf(q(room, "live")[0] as never);
  assert.match(shown, /Ask .*Dex about it/);
  assert.doesNotMatch(shown, /agt_/);
});
