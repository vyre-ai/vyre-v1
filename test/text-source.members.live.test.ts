// Kernel law 6, live: who somebody is does not make a chat a stranger's. Nobody is signed in yet when the owner starts a company, when a person accepts an invitation or when they sign in, so each counts
// as something from outside. The person is not what came in: an agent that works for them works in an ordinary chat.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { claimedSpace, scriptedModel, stop, waitFor } from "./support/eco-live.ts";
import { PASSWORD, connectClaude, door, join, ok } from "./member-key-kit.ts";

type Row = Record<string, unknown>;
/** What the Gate keeps, read from the Space's own files. */
const rows = (dir: string, table: string, sql: string, ...args: string[]): Row[] => {
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (!f.endsWith(".db")) continue;
    const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)) return db.prepare(sql).all(...args) as Row[];
    } finally {
      db.close();
    }
  }
  return [];
};
const labelOf = (dir: string, id: string): string => String(rows(dir, "gate_text_source", "SELECT source FROM gate_text_source WHERE id = ?", id)[0]?.source ?? "");
const markOf = (dir: string, chat: string): string => String(rows(dir, "gate_taint", "SELECT source FROM gate_taint WHERE thread_id = ?", chat)[0]?.source ?? "");

test("the owner of a new company and a member who accepted an invitation work in ordinary chats", { timeout: 150_000 }, async () => {
  const s = await claimedSpace(
    scriptedModel(async function* () {
      yield { type: "text", text: "Here is the plan." };
    }),
  );
  const dir = s.d.paths.root;
  try {
    const noah = await join(s.d, "noah");
    const asNoah = (cap: string, input: Row): ReturnType<typeof s.api> => ok(s.d, noah.token, cap, input);
    const again = await fetch(`${s.d.url}/v1/identity/sign_in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "noah", password: PASSWORD, deviceName: "Another Mac", deviceClass: "desktop" }),
    });
    assert.equal(again.status, 200, await again.clone().text());
    assert.deepEqual([labelOf(dir, s.owner), labelOf(dir, noah.personId)], ["", ""], "neither the owner nor the member is a stranger's text");

    // the member pays for their own agent, as every member does
    assert.equal((await door(s.d, noah.token, "unlock", noah.personKey)).status, 204);
    await connectClaude(s.d, noah.token, "Noah_Claude");
    const agent = (await s.api("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "tm-dex" })).agent.agentId as string;
    for (const [who, api] of [["the owner", s.api], ["the member", asNoah]] as const) {
      const chat = (await api("chat.start", { kind: "chat", agentIds: [agent], title: "Plan", idempotencyKey: `tm-chat-${who}` })).thread.threadId as string;
      await api("chat.post", { threadId: chat, body: "Make a plan", mentions: [{ kind: "agent", id: agent }], idempotencyKey: `tm-say-${who}` });
      await waitFor(async () => {
        await s.d.hooks?.pump?.();
        const said = (await api("chat.messages.list", { threadId: chat })).messages as { body?: string }[];
        return said.some((m) => m.body === "Here is the plan.") ? true : null;
      }, 20_000);
      assert.equal(markOf(dir, chat), "", `no stranger wrote anything in the chat of ${who}`);
    }
  } finally {
    await stop(s.d);
  }
});
