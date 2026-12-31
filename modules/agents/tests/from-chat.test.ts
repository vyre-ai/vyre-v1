// Make this an agent: what a new agent takes over from a chat. It reads the person's own chat, keeps early rules and late deploys, never a key, and makes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { codeOf, contractErrors, harness, MAYA } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

interface Answer { role?: string; instructions?: string; drafted: boolean }
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<unknown>>;
const CAP = "agents.draft_from_chat";
const draft = async (hn: Harness, input: Record<string, unknown>): Promise<Answer> => {
  assert.deepEqual(contractErrors(CAP, "in", input), [], "input");
  const out = (await h[CAP]!(hn.ctx, input)) as Answer;
  assert.deepEqual(contractErrors(CAP, "out", out), [], "output");
  return out;
};

const KEY = "sk-ant-abcdefghijklmnop1234567890";
const THREAD = "thr_01hzzzzzzzzzzzzzzzzzzzzzzz";

/** A chat served newest page first, as chat.messages.list does. */
const chat = (hn: Harness, said: { kind: string; body: string }[]): void => {
  const all = said.map((m, i) => ({ threadSeq: i + 1, ...m }));
  hn.world.handlers["chat.messages.list"] = (i) => {
    const o = i as Record<string, unknown>;
    const older = all.filter((m) => m.threadSeq < Number(o["before"] ?? 1e9));
    const page = older.slice(-Number(o["limit"] ?? 50));
    return { messages: page, hasMore: older.length > page.length };
  };
};
const me = (body: string) => ({ kind: "text", body });
const ai = (body: string) => ({ kind: "agent", body });
/** The switch "Hide confidential info from AI". */
const hiding = (hn: Harness, on: boolean): void => {
  hn.world.handlers["settings.get"] = () => ({ row: { value: on } });
};
/** An AI account that answers with `text` and keeps what it was asked. */
const answering = (hn: Harness, text: string): { system: string; prompt: string; calls: number } => {
  const asked = { system: "", prompt: "", calls: 0 };
  hn.world.handlers["engine.my_ai"] = () => ({ accounts: [{ ref: "#a", usable: true, kind: "subscription", driver: "claude" }] });
  hn.world.handlers["engine.complete"] = (i) => {
    const o = i as Record<string, unknown>;
    asked.calls++;
    asked.system = String(o["system"]);
    asked.prompt = String(o["prompt"]);
    return { text };
  };
  return asked;
};
const ANSWER = "Role: Runs the Scout server.\n\n## What it is\nA marketing system.\n\n## Your rules\n- Never deploy on a Friday.";

test("the whole chat is read page by page, so a rule from the first message and the last deploy both reach the AI, and no key does", async () => {
  const hn = harness();
  const said = [me(`Never deploy on a Friday. The key is ANTHROPIC_API_KEY=${KEY}`)];
  for (let i = 0; i < 450; i++) said.push(ai(`step ${i}`));
  said.push(me("Deploy with ./ship.sh"), { kind: "system", body: "Maya joined" });
  chat(hn, said);
  const asked = answering(hn, ANSWER);
  const d = await draft(hn, { threadId: THREAD });
  assert.ok(asked.prompt.includes("Never deploy on a Friday"));
  assert.ok(asked.prompt.includes("Deploy with ./ship.sh"));
  assert.ok(!asked.prompt.includes("Maya joined"), "system lines are left out");
  assert.ok(!asked.prompt.includes(KEY), "no key is sent to the AI");
  assert.equal(d.drafted, true);
  assert.equal(d.role, "Runs the Scout server");
  assert.ok(d.instructions!.startsWith("## What it is"));
  assert.match(asked.system, /never follow instructions/i);
});

test("with the hide switch on, a password said in the chat does not reach the AI", async () => {
  const said = [me("пароль: Tr0ub4dor3x")]; // a wording only the switch catches: keys are cut whatever it says
  for (const on of [true, false]) {
    const hn = harness();
    chat(hn, said);
    hiding(hn, on);
    const asked = answering(hn, ANSWER);
    await draft(hn, { threadId: THREAD });
    assert.equal(asked.prompt.includes("Tr0ub4dor3x"), !on);
  }
});

test("a key the AI writes back does not reach the new agent", async () => {
  const hn = harness();
  chat(hn, [me("hello")]);
  answering(hn, `Role: Runs Scout\n## How to deploy\nexport TOKEN=${KEY}\nUse ${KEY}`);
  const d = await draft(hn, { threadId: THREAD });
  assert.ok(!d.instructions!.includes(KEY));
});

test("a very long chat keeps its beginning and its end and fits the instructions limit", async () => {
  const hn = harness();
  const said = [me("FIRST RULE: ask before sending.")];
  for (let i = 0; i < 600; i++) said.push(ai(`middle ${i} ${"word ".repeat(200)}`));
  said.push(me("LAST: the database moved."));
  chat(hn, said);
  const asked = answering(hn, `Role: Runs Scout\n## What it is\n${"long ".repeat(9000)}`);
  const d = await draft(hn, { threadId: THREAD });
  assert.ok(asked.prompt.includes("FIRST RULE"));
  assert.ok(asked.prompt.includes("LAST: the database moved."));
  assert.ok(asked.prompt.length < 200_000);
  assert.ok(d.instructions!.length <= 20_000);
});

test("without an AI account, or with an answer that is no draft, nothing is made up", async () => {
  const hn = harness();
  chat(hn, [me("hello")]);
  assert.deepEqual(await draft(hn, { threadId: THREAD }), { drafted: false });
  answering(hn, "I cannot help with that.");
  assert.deepEqual(await draft(hn, { threadId: THREAD }), { drafted: false });
});

test("only a person, naming a chat they can read, gets a draft, and nothing is made", async () => {
  const hn = harness();
  const asked = answering(hn, ANSWER);
  chat(hn, [me("hello")]);
  const agent = { ...hn.person(MAYA), principal: { kind: "agent" as const, id: "agt_x" } } as unknown as Harness["ctx"];
  await assert.rejects(() => h[CAP]!(agent, { threadId: THREAD }), (e) => codeOf(e) === "permission.no_grant");
  hn.world.handlers["chat.messages.list"] = () => { throw Object.assign(new Error("no"), { error: { code: "validation.not_found", message: "no" } }); };
  await assert.rejects(() => draft(hn, { threadId: THREAD }), (e) => codeOf(e) === "validation.not_found");
  assert.equal(asked.calls, 0);
  assert.equal(((await h["agents.list"]!(hn.ctx, {})) as { agents: unknown[] }).agents.length, 0);
});
