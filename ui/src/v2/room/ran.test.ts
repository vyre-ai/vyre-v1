import test from "node:test";
import assert from "node:assert/strict";
import { ran, ranText } from "./ran.ts";

const use = (o: Record<string, unknown>) => ({ ruleId: "grt_1", agentId: "agt_rook", threadId: "thr_1", act: "send", cap: "mail.send", target: "dana@example.com", usedAt: 20, ...o });
const asked = (used: unknown[], rules: unknown[] | null) => {
  const calls: [string, unknown][] = [];
  const call = async (cap: string, input: unknown) => {
    calls.push([cap, input]);
    if (cap === "gate.allow.used") return { used };
    if (!rules) throw new Error("no");
    return { rules };
  };
  return { calls, lines: async () => (await ran(call as never, "thr_1")).map((m) => (m.k === "line" ? [m.ts, m.text, m.ran?.state] : [])) };
};

test("each thing done under a rule is one line, oldest first, and says whether the rule still stands", async () => {
  const a = asked([use({ ruleId: "grt_2", act: "push_protected", target: "main", usedAt: 30 }), use({})], [{ id: "grt_2" }]);
  assert.deepEqual(await a.lines(), [[20, "sent a message to dana@example.com", "off"], [30, "pushed changes to main", "on"]]);
  assert.deepEqual(a.calls[0], ["gate.allow.used", { threadId: "thr_1" }], "only this chat");
});

test("with nothing done the rules are not read, and rules that cannot be read give a line with no button", async () => {
  const none = asked([], []);
  assert.deepEqual(await none.lines(), []);
  assert.equal(none.calls.length, 1);
  assert.deepEqual(await asked([use({})], null).lines(), [[20, "sent a message to dana@example.com", "unknown"]]);
});

test("a chat that cannot be asked shows no lines, and opens all the same", async () => {
  assert.deepEqual(await ran((async () => Promise.reject(new Error("no"))) as never, "thr_1"), []);
});

test("the server's own names and a kind nobody has words for are never shown as written", () => {
  assert.equal(ranText({ act: "delete", target: "file_01ABC" }), "deleted something");
  assert.equal(ranText({ act: "send", target: "dana@example.com, usr_9" }), "sent a message");
  assert.equal(ranText({ act: "brand_new" as never }), "did a step");
  assert.equal(ranText({ act: "delete", target: "x".repeat(200) }).length, "deleted ".length + 80);
});

test("an answer without a list never keeps the chat from opening", async () => {
  assert.deepEqual(await ran((async () => ({})) as never, "thr_1"), []);
  const noRules = async (cap: string) => (cap === "gate.allow.used" ? { used: [use({})] } : {});
  const [line] = await ran(noRules as never, "thr_1");
  assert.equal(line?.k === "line" && line.ran?.state, "unknown");
});
