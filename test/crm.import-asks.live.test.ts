// Who an import's new tables are open to, on a running Vyre: in Ask first one yes covers the whole import, and a rule somebody wrote stops it with no card left behind.
import test from "node:test";
import assert from "node:assert/strict";
import { agentSaid, api, chatSetup, ok, startSpace, untilValue } from "./support/crm-journey-kit.ts";
import type { Space } from "./support/crm-journey-kit.ts";
import { ledgerKnow } from "./support/crm-journey-helpers.ts";

interface Hold {
  capName: string;
  taskId: string;
}
interface Block {
  type: string;
  state?: string;
  blockId?: string;
  id?: string;
  data: { options: { key: string; label: string }[] };
}
const held = async (s: Space): Promise<Hold[]> => (await ok(s, "gate.holds.list", { states: ["held"] })).holds;
const openTo = async (s: Space, id: string): Promise<string> => {
  const r = await api(s, "access.shares_of", { resource: { type: "record_type", id } });
  return r.status === 200 ? r.data.audience : "no table";
};
const sayGo = async (s: Space, threadId: string): Promise<void> => {
  const blocks = ((await ok(s, "chat.messages.list", { threadId })).messages as { blocks?: Block[] }[]).flatMap((m) => m.blocks ?? []);
  const q = blocks.find((b) => b.type === "question" && b.state !== "done");
  assert.ok(q, "the import has a question");
  const go = q.data.options.find((o) => /looks good/i.test(o.label));
  assert.ok(go, "the question has a yes");
  await ok(s, "chat.answer_block", { threadId, blockId: q.blockId ?? q.id, answer: { keys: [go.key] } });
};

test("Ask first: the yes to the import also closes the tables it makes", async () => {
  const s = await startSpace({ kind: "team", name: "Firm", address: "https://firm.example" });
  try {
    const { threadId } = await chatSetup(s, (h) => ledgerKnow(h, { audience: "added" }), "Ledger", async (id) => {
      await ok(s, "threads.set_mode", { threadId: id, mode: "ask" });
      await sayGo(s, id);
    });
    const card = await untilValue("the import asks", async () => (await held(s))[0] ?? null, 60_000);
    assert.equal(card.capName, "sync_specs.apply");
    await ok(s, "tasks.act", { taskId: card.taskId, action: "approve" });
    const end = await untilValue(
      "the import ends",
      async () => {
        const said = await agentSaid(s, threadId);
        const more = await held(s);
        const org = await openTo(s, "org");
        return more.length > 0 || org === "added" || /That failed/.test(said) ? { said, more: more.map((h) => h.capName), org } : null;
      },
      60_000,
    );
    assert.deepEqual([end.more, end.org, await openTo(s, "person")], [[], "added", "added"], end.said);
  } finally {
    await s.stop();
  }
});

test("a rule somebody wrote stops the import, says so, and leaves no table and no card", async () => {
  const s = await startSpace({ kind: "team", name: "Firm", address: "https://firm.example" });
  try {
    const { threadId } = await chatSetup(s, (h) => ledgerKnow(h, { audience: "added" }), "Ledger", async (id) => {
      await ok(s, "gate.rules.set", { act: "authority", scope: "space", mode: "hold" });
      await sayGo(s, id);
    });
    const said = await untilValue(
      "the import stops",
      async () => {
        const t = await agentSaid(s, threadId);
        return /That failed|Done\./.test(t) ? t : null;
      },
      60_000,
    );
    assert.match(said, /rule of this Space/);
    assert.deepEqual([await held(s), await openTo(s, "org"), await openTo(s, "person")], [[], "no table", "no table"]);
  } finally {
    await s.stop();
  }
});
