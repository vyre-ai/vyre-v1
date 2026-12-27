// The card a person answers before an agent's post or reply is read by others holds every word of it (guard, 27 Dec: it stopped after 400 letters, and the rest went out unseen).
import assert from "node:assert/strict";
import { test } from "node:test";
import { askBlocks } from "../projections.ts";

const long = "word ".repeat(900) + "LAST";

for (const [capName, extra] of [["forum.post", {}], ["forum.reply", { postId: "pst_1" }]] as const)
  test(`the card of ${capName} holds long words to their end and names who it calls`, () => {
    const input = { ...extra, body: long, more: long + " AGAIN", mentions: [{ kind: "agent", id: "agt_scout" }] };
    const blocks = askBlocks({ act: "act_1", what: "Post this in the Forum, for everyone who works here", agentName: "Mia", capName, input, calls: ["Scout (agent)"] });
    const rows = (blocks.find((b) => b.type === "table")!.data as { rows: [string, string][] }).rows;
    assert.deepEqual(rows, [["Post", long], ["Longer part", long + " AGAIN"], ["Calls", "Scout (agent)"]]);
  });
