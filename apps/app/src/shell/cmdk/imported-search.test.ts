// Chats a person brought from another app are found by name or words in the command bar, and open on the old chat (27 Dec 2026: 500 moved chats and none of them could be searched).
import test from "node:test";
import assert from "node:assert/strict";
import { createGateSearch } from "./gate.ts";
import { fromHash } from "../../places/chats/mounts/route.ts";

function bar(kind: "personal" | "team") {
  const calls: string[] = [];
  const asked: (string | undefined)[] = [];
  const went: [string, string | undefined][] = [];
  const rows = (from: number, titles: string[]) => titles.map((title, i) => ({ conversationId: `isc_${from + i}`, title }));
  const rt = {
    space: { id: "spc_1", kind, name: "Me" },
    connection: { get: () => "online" },
    screens: { query: () => ({ getSnapshot: () => ({ status: "loading" }) }) },
    principals: { getSnapshot: () => ({ status: "loading" }) },
    call: async (cap: string, input: { q?: string }) => {
      calls.push(cap);
      if (cap === "search.query") return { hits: [] };
      if (cap === "sessions.list") {
        asked.push(input.q);
        return { sessions: rows(3, ["Oven timer keeps resetting"]) };
      }
      throw new Error(cap);
    },
  };
  const nav = { go: (place: string, hash?: string) => went.push([place, hash]), newTab: () => undefined, flash: () => undefined };
  const data = createGateSearch({ runtime: rt, nav, state: { away: false, offline: false }, recent: () => [] } as never);
  return { data, calls, asked, went };
}

test("a moved chat the server finds by the typed words is a row, and pressing it opens that chat", async () => {
  const b = bar("personal");
  const hits = await b.data.server("vulcan forgets", null);
  assert.deepEqual(b.asked, ["vulcan forgets"]);
  assert.deepEqual(hits.map((h) => [h.kind, h.title]), [["chat", "Oven timer keeps resetting"]]);
  b.data.open(hits[0]!, { newTab: false });
  assert.deepEqual(b.went, [["chats", "subject=imported:isc_3"]]);
  assert.deepEqual(fromHash("subject=imported:isc_3").route, { view: "imported", conversationId: "isc_3" });
});

test("a search for something else than chats does not ask for moved ones", async () => {
  const b = bar("personal");
  await b.data.server("oven", ["file"]);
  assert.ok(!b.calls.includes("sessions.list"));
});

test("a company space has no moved chats and is not asked for them", async () => {
  const b = bar("team");
  assert.deepEqual(await b.data.server("oven", null), []);
  assert.ok(!b.calls.includes("sessions.list"));
});
