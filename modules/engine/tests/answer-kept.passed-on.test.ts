// "This person could open it when the agent read it" goes along with the words: into what is known about one person's reads, into a chat that quotes an older one, and into what is made from them.
import test from "node:test";
import assert from "node:assert/strict";
import { asksAccess, keepReads, keepReadsIn, keptReads, perAsker, shutNow } from "../../../host/src/seams/answer-kept.ts";
import { behindLines, noteSources } from "../../../host/src/seams/made-from.ts";
import { recallFor } from "../recall.ts";
import type { TurnInput } from "../../../agent/src/turn-engine/types.ts";

const MIA = "usr_mia";
const NOAH = "usr_noah";
const deal = { type: "record", id: "rec_deal" };
const line = { threadId: "thr_old", source: "message", author: { kind: "agent", id: "agt_1" } };

/** Mia's agent read the deal in an older chat while she could open it. Then it was closed to her. */
const readThenClosed = async (f: () => void | Promise<void>): Promise<void> => {
  let open = true;
  keepReadsIn(null, () => open);
  try {
    keepReads({ thread: "thr_old", agent: "agt_1", asker: MIA }, [deal], false);
    open = false;
    await f();
  } finally {
    keepReadsIn(null);
  }
};
const markIn = (thread: string, person: string): number | undefined =>
  keptReads(thread, "agt_1").find((r) => r.id === deal.id)?.opened[person];

test("what one person's agent has read says that they could open it", () =>
  readThenClosed(() => {
    const [read] = keptReads("thr_old", "agt_1").flatMap(perAsker);
    assert.equal(read?.opened, true);
    assert.equal(shutNow(MIA, [read!]), true, "so it is closed to her now");
  }));

test("a line of an older chat, quoted in a new one, is still closed there", () =>
  readThenClosed(async () => {
    const quote = { ...line, ref: "msg_1", text: "The limit is 310k", at: 1, link: "/chats/thr_old" };
    const turn = (threadId: string, asker: string): TurnInput => ({
      threadId,
      turnId: "trn_1",
      agent: { id: "agt_1" } as TurnInput["agent"],
      trigger: { id: "msg_2", author: { kind: "person", id: asker }, body: "What did Mia say about the limit of the deal?" } as TurnInput["trigger"],
      history: [],
      listeners: [],
      asker,
    });
    const host = async (cap: string): Promise<unknown> => (cap === "memory.quote" ? { quotes: [quote] } : { lines: [] });
    assert.equal((await recallFor(host, turn("thr_new", MIA))).length, 1, "the line was handed over");
    assert.equal(markIn("thr_new", MIA), 1);
    await recallFor(host, turn("thr_noah", NOAH));
    assert.equal(markIn("thr_noah", NOAH), 0, "Noah could never open it, so the mark is not his");
  }));

test("what is made from those words is still closed", () =>
  readThenClosed(async () => {
    const sources = behindLines([line]);
    assert.equal(sources.length, 1);
    await noteSources({}, { agent: "agt_1", asker: MIA, places: ["thr_made"] }, sources);
    assert.equal(markIn("thr_made", MIA), 1);
    await noteSources({}, { agent: "agt_1", asker: NOAH, places: ["thr_made_noah"] }, sources);
    assert.equal(markIn("thr_made_noah", NOAH), 0, "Noah could never open it, so the mark is not his");
  }));

test("while access is read again, what is read counts as opened and stays closed until it is known", () => {
  let stale = true;
  keepReadsIn(null, asksAccess(() => stale, () => !stale));
  try {
    keepReads({ thread: "thr_stale", agent: "agt_1", asker: MIA }, [deal], false);
    assert.equal(markIn("thr_stale", MIA), 1, "not known is not a no");
    assert.equal(shutNow(MIA, [{ ...deal, opened: true }]), true);
    stale = false;
    assert.equal(shutNow(MIA, [{ ...deal, opened: true }]), false, "known again, and open to her");
  } finally {
    keepReadsIn(null);
  }
});
