// "All done" is never said too early (RIGHT-BESIDE-THE-CHAT, point 9). The ways a piece of work can stand, on a booted daemon with real questions, stops, helpers and commands; only the model is scripted.
// Every way first proves that the chat really stands like that, and only then asks the one read, so a red line is about the read and not about the setting.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, makeAgent, ok, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { realTmuxHost, stopRealTmux } from "./support/real-tmux.ts";
import { bindHost as bindTerminal } from "../modules/terminal/impl.ts";
import { bindWorkspaces, bindWorkspaceStatus } from "../modules/terminal/projections.ts";

/** The fields this test reads from what the daemon answers: messages, their blocks, runs, helpers, accounts. */
interface Row {
  id: string;
  blockId?: string;
  threadId?: string;
  agentId: string;
  type?: string;
  kind?: string;
  state?: string;
  status?: string;
  body?: string;
  rootRun?: string;
  ref?: string;
  model?: string;
  available?: boolean;
  data?: { answer?: unknown };
  blocks?: Row[];
  models?: Row[];
}
let d: Awaited<ReturnType<typeof boot>>;
let mira = "", otto = "", n = 0;

/** The one read of the work beside the chat, asked in one place only. */
const READ = "engine.work.view";
const standing = async (threadId: string): Promise<{ done: boolean; missing: string }> => {
  const r = await call(d, READ, { threadId });
  assert.equal(r.status, 200, `${READ}: ${JSON.stringify(r.data).slice(0, 300)}`);
  assert.equal(typeof r.data.done, "boolean", "the read itself says done, yes or no");
  return { done: r.data.done, missing: JSON.stringify(r.data.missing) };
};
const notDone = async (threadId: string, names: RegExp[], never: RegExp[] = []): Promise<void> => {
  const w = await standing(threadId);
  assert.equal(w.done, false, `said done too early; missing: ${w.missing}`);
  for (const x of names) assert.match(w.missing, x);
  for (const x of never) assert.doesNotMatch(w.missing, x);
};

const model = scriptedModel(async function* (input, run) {
  const body = String(input.trigger?.body ?? "");
  const ask = (prompt: string, a: string, b: string) =>
    run("ask_question", { threadId: input.threadId, prompt, mode: "single", options: [{ key: "a", label: a }, { key: "b", label: b }] });
  if (/HOLD/.test(body)) await new Promise<void>(() => undefined); // working until a Stop
  else if (/PRICE/.test(body)) yield* ask("Which price is right?", "$29", "$35");
  else if (/NORA/.test(body)) yield* ask("Send this to Nora?", "Send", "Not now");
  else if (/PLAIN/.test(body)) yield { type: "text", text: "The mail is written. Shall I send it to Nora?" };
  else if (/BREAK/.test(body)) yield { type: "error", code: "model.failed", message: "could not finish" };
  else if (/COMMAND/.test(body)) {
    yield* run("tool_search", { query: "terminal run command" });
    yield* run("terminal_run", { command: "sleep 300", idempotencyKey: `wd-cmd-${input.turnId}` });
    yield { type: "text", text: "The form works." };
  } else yield { type: "text", text: "It is ready." };
});

const chat = async (...agentIds: string[]): Promise<string> => {
  const k = `wd-${++n}`;
  const threadId = (await ok(d, "chat.start", { kind: "chat", agentIds, idempotencyKey: k })).thread.threadId as string;
  await ok(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: `${k}-auto` });
  return threadId;
};
const say = (threadId: string, body: string, ...to: string[]) =>
  ok(d, "chat.post", { threadId, body, mentions: to.map((id) => ({ kind: "agent", id })), idempotencyKey: `wd-${++n}` });
const messages = async (threadId: string): Promise<Row[]> => (await ok(d, "chat.messages.list", { threadId })).messages;
const open = async (threadId: string): Promise<Row[]> =>
  (await messages(threadId)).flatMap((m) => m["blocks"] ?? []).filter((b) => b["type"] === "question" && b["state"] !== "done" && b["data"]?.answer === undefined);
const question = (threadId: string, words: RegExp) =>
  waitFor(async () => (await open(threadId)).find((b) => words.test(JSON.stringify(b))) ?? null, 30_000);
const answer = async (threadId: string, b: Row) =>
  ok(d, "chat.answer_block", { threadId, blockId: b["blockId"] ?? b["id"], answer: { keys: ["a"] }, idempotencyKey: `wd-${++n}` });
const working = async (threadId: string): Promise<string[]> =>
  (((await ok(d, "engine.now", {})).working ?? []) as Row[]).filter((w) => w["threadId"] === threadId).map((w) => w["agentId"]);
const works = (threadId: string, agentId: string) => waitFor(async () => ((await working(threadId)).includes(agentId) ? true : null), 20_000);
const rests = (threadId: string) => waitFor(async () => ((await working(threadId)).length === 0 ? true : null), 20_000);
const replies = (threadId: string, count: number) =>
  waitFor(async () => ((await messages(threadId)).filter((m) => m["body"] === "It is ready.").length >= count ? true : null), 30_000);

before(async () => {
  d = await boot(seededDir(), model);
  bindTerminal(realTmuxHost());
  bindWorkspaces(true);
  bindWorkspaceStatus(async () => ({ state: "running" as const, host: "space" as const }));
  await connect(d);
  mira = await makeAgent(d, "Mira");
  otto = await makeAgent(d, "Otto");
});
after(async () => {
  await stop(d);
  await stopRealTmux();
});

test("nobody answers: the open question is what is missing", async () => {
  const c = await chat(otto);
  await say(c, "PRICE", otto);
  await question(c, /Which price/);
  await notDone(c, [/Which price is right/]);
});

test("one of two questions is answered: the other one is still missing", async () => {
  const c = await chat(mira, otto);
  await say(c, "PRICE", otto);
  const price = await question(c, /Which price/);
  await say(c, "NORA", mira);
  await question(c, /Nora/);
  await answer(c, price);
  await replies(c, 1);
  assert.equal((await open(c)).length, 1);
  await notDone(c, [/Nora/], [/Which price/]);
});

test("both are answered and everybody has finished: done, and nothing is missing", async () => {
  const c = await chat(mira, otto);
  await say(c, "PRICE", otto);
  await answer(c, await question(c, /Which price/));
  await replies(c, 1);
  await say(c, "NORA", mira);
  await answer(c, await question(c, /Nora/));
  await replies(c, 2);
  await rests(c);
  assert.equal((await open(c)).length, 0);
  // an agent that was answered takes a moment to go on, and until then it is not done
  await waitFor(async () => ((await standing(c)).done ? true : null), 20_000);
  assert.deepEqual(await standing(c), { done: true, missing: "[]" });
});

test("an agent is stopped while it works, the other one finishes: the stopped one is named", async () => {
  const c = await chat(mira, otto);
  await say(c, "HOLD", otto);
  await works(c, otto);
  await say(c, "Look at the form", mira);
  await replies(c, 1);
  await ok(d, "engine.stop", { threadId: c, agentId: otto });
  await rests(c);
  await notDone(c, [new RegExp(`Otto|${otto}`)]);
});

/** Otto asks, waits for the answer, and is stopped there. */
test("an agent is stopped at one thing and then answers another it was sent meanwhile: the stopped one is still named", async () => {
  const c = await chat(otto);
  await say(c, "HOLD", otto);
  await works(c, otto);
  await say(c, "What day is it?", otto);
  await ok(d, "engine.stop", { threadId: c, agentId: otto });
  await replies(c, 1);
  await rests(c);
  await notDone(c, [/"stopped"/, /Otto/]);
});

test("a question stands, another request to the same agent fails, then the question is answered: the failed one is still named", async () => {
  const c = await chat(otto);
  await say(c, "PRICE", otto);
  const price = await question(c, /Which price/);
  await rests(c);
  await say(c, "BREAK", otto);
  await waitFor(async () => (/"failed"/.test((await standing(c)).missing) || (await messages(c)).some((m) => (m.blocks ?? []).some((b) => b.type === "turn_status" && JSON.stringify(b).includes("model.failed"))) ? true : null), 20_000);
  await rests(c);
  await answer(c, price);
  await replies(c, 1);
  await rests(c);
  // for a moment the answered question still counts as going on; it is never done meanwhile
  await waitFor(async () => { const w = await standing(c); assert.equal(w.done, false, "said done too early"); return /"waiting"/.test(w.missing) ? null : true; }, 20_000);
  await notDone(c, [/"failed"/, /Otto/], [/Which price/]);
});

test("Send now cuts in on what runs: the answer is done, and what it cut is not named as stopped", async () => {
  const c = await chat(otto);
  await say(c, "HOLD", otto);
  await works(c, otto);
  const { message } = await say(c, "Do this first", otto);
  await ok(d, "engine.move_to_background", { threadId: c, messageId: message.messageId, idempotencyKey: `wd-${++n}` });
  await replies(c, 1);
  await rests(c);
  assert.deepEqual(await standing(c), { done: true, missing: "[]" });
});

const stoppedWaiting = async (): Promise<string> => {
  const c = await chat(otto);
  await say(c, "PRICE", otto);
  await question(c, /Which price/);
  await rests(c);
  assert.equal((await ok(d, "engine.stop", { threadId: c, agentId: otto })).stopped, 1, "Stop reached the agent that waits");
  return c;
};

test("Stop on an agent that waits for an answer takes its question back", async () => {
  const c = await stoppedWaiting();
  await waitFor(async () => ((await open(c)).length === 0 ? true : null), 10_000, () => "the question of a stopped agent still stands");
});

test("an agent is stopped while its question stands: it is named as stopped, not its question", async () => {
  const c = await stoppedWaiting();
  await notDone(c, [new RegExp(`Otto|${otto}`)], [/Which price/]);
});

test("a command in the background is stopped halfway: the command is named", async () => {
  const c = await chat(mira);
  await say(c, "COMMAND", mira);
  await works(c, mira);
  const command = await waitFor(async () => {
    await call(d, "engine.move_to_background", { threadId: c, idempotencyKey: `wd-${++n}` });
    for (const r of (await ok(d, "runs.tree.find", { threadId: c, active: true })).roots as Row[]) {
      const at = ((await ok(d, "runs.tree.get", { runId: r["rootRun"] })).nodes as Row[]).find((x) => x["kind"] === "terminal" && x["status"] === "running");
      if (at) return at;
    }
    return null;
  }, 30_000);
  await rests(c);
  assert.equal((await ok(d, "runs.node.control", { runId: command["id"], action: "stop" })).nodes[0].status, "stopped");
  await notDone(c, [/command|sleep 300/i]);
});

test("a helper fails: the helper is named", async () => {
  const c = await chat(mira);
  await say(c, "Look at the form", mira);
  await replies(c, 1);
  const cat = await ok(d, "engine.helper_models", { threadId: c, agentId: mira });
  const pick = (cat.accounts as Row[]).flatMap((a) => (a["models"] ?? []).filter((m) => m["available"]).map((m) => ({ account: a["ref"], model: m["model"] })))[0]!;
  await ok(d, "chat.helper.start", { threadId: c, title: "Read every page", instruction: "BREAK", agentId: mira, ...pick, idempotencyKey: `wd-${++n}` });
  await waitFor(async () => ((await ok(d, "engine.helpers.status", { threadId: c })).helpers as Row[]).find((h) => h["state"] === "failed") ?? null, 60_000);
  await rests(c);
  await notDone(c, [/Read every page/]);
});

test("one is finished and one is still at it: not done", async () => {
  const c = await chat(mira, otto);
  await say(c, "Look at the form", mira);
  await replies(c, 1);
  await say(c, "HOLD", otto);
  await works(c, otto);
  await notDone(c, [new RegExp(`Otto|${otto}`)]);
  await ok(d, "engine.stop", { threadId: c, agentId: otto });
});

test("a question in plain words: not done until somebody answers it", async () => {
  const c = await chat(otto);
  await say(c, "PLAIN", otto);
  await waitFor(async () => ((await messages(c)).some((m) => /Shall I send it to Nora\?$/.test(String(m["body"]))) ? true : null), 30_000);
  await rests(c);
  await notDone(c, [/Nora/]);
  await say(c, "Yes, send it", otto);
  await replies(c, 1);
  await rests(c);
  assert.deepEqual(await standing(c), { done: true, missing: "[]" });
});
