// The Library\x27s numbers as a company with its own data gets them: only what is really there is counted.
import test from "node:test";
import assert from "node:assert/strict";
import { maps } from "./live.ts";
import { EMAILS_NOTE, TEMPLATES_NOTE, templateLine } from "./bits.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";

const provider = (connections: { connector: string }[]) =>
  createLiveProvider(
    {
      call: async (cap) => {
        if (cap === "connectors.list") return { connectors: [], total: 16 };
        if (cap === "connections.list") return { connections, total: connections.length };
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );

test("a company that connected nothing uses no connectors, however many could be connected", async () => {
  assert.equal(await provider([]).get("library.conns", {}), 0);
});

test("two accounts of one service are one connector in use", async () => {
  assert.equal(await provider([{ connector: "gmail" }, { connector: "gmail" }, { connector: "stripe" }]).get("library.conns", {}), 2);
});

test("loop templates come with Vyre, and one that never ran shows what it does, not a run count", () => {
  assert.equal(TEMPLATES_NOTE, "Come with Vyre");
  assert.equal(templateLine({ where: "Chases unpaid invoices", runs: 0, fails: 0, m: 0 }), "Chases unpaid invoices");
  assert.equal(templateLine({ where: "x", runs: 4, fails: 1, m: 2 }), "Ran 4 times, 1 failure, last 2 min ago");
});

test("email designs claim no outreach loops", () => {
  assert.equal(EMAILS_NOTE, "");
});
