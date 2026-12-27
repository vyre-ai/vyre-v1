// The one-time clean-up of what a colleague had picked for somebody else's own Assistant (model and AI account): what they provably picked goes, also where a chat was copied; what its own person picked stays; it
// runs once, and a stop halfway loses nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INTAKE, harness } from "../fixtures/harness.ts";
import { dropOthersPicks, setModelHistory } from "../handlers/others-picks.ts";
import { start } from "../handlers/thread.ts";

const OWNER = "usr_owner";
const MIA = "usr_mia";
type H = ReturnType<typeof harness>;
type Kept = { threadId: string; model: string | null; accountRef: string | null };

/** Every agent is OWNER's own, unless the test says it is everybody's. `log` is the event history, `engine` what the engine keeps. */
function world(o: { shared?: boolean; forget?: () => void; owns?: () => unknown } = {}) {
  const log: [thread: string, by: string, model: string][] = [];
  const engine: Kept[] = [];
  setModelHistory(async () => log.map(([threadId, by, model]) => ({ threadId, agentId: INTAKE, model, by })));
  const hn = harness({
    calls: {
      "host.hook.call.agents.others_own": () => (o.owns ? o.owns() : o.shared ? { othersOwn: false } : { othersOwn: true, owner: OWNER }),
      "host.hook.call.engine.picks_of": () => ({ picks: engine }),
      "host.hook.call.engine.forget_picks": (i) => {
        o.forget?.();
        const x = i["input"] as { threadId: string; accounts: string[]; models: string[] };
        for (const k of engine) {
          if (k.threadId !== x.threadId) continue;
          if (x.accounts.includes(k.accountRef ?? "")) k.accountRef = null;
          if (x.models.includes(k.model ?? "")) k.model = null;
        }
        return { ok: true };
      },
    },
  });
  // where a copy is written down
  for (const f of ["0003_fork.sql", "0015_level_from.sql"])
    for (const sql of readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8").replace(/^--.*$/gm, "").split(";"))
      if (sql.trim()) hn.db.run(sql);
  const chat = async (model: string | null, ref: string | null, pick: string | null, by: [string, string][] = [], kept?: [string | null, string | null]): Promise<string> => {
    const id = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
    hn.db.run("UPDATE chat_thread_agent SET model = ?, provider = ?, accountRef = ?, accountPick = ? WHERE thread = ?", model, model && "openai", ref, pick, id);
    for (const [who, what] of by) log.push([id, who, what]);
    if (kept) engine.push({ threadId: id, model: kept[0], accountRef: kept[1] });
    return id;
  };
  /** model and account, in the chat and in the engine */
  const has = (id: string): unknown[] => {
    const r = hn.rows("SELECT model, provider, accountRef, accountPick FROM chat_thread_agent WHERE thread = ?", id)[0]!;
    assert.equal(r["provider"] === null, r["model"] === null, "a model and its provider go together");
    assert.ok(r["accountRef"] !== null || r["accountPick"] === null, "no name is left without its account");
    const k = engine.find((e) => e.threadId === id);
    return [r["model"], r["accountRef"], ...(k ? [k.model, k.accountRef] : [])];
  };
  return { hn, log, chat, has };
}
const GPT = "gpt-4o-mini";

test("what a colleague picked goes, account and model together, in the chat and in the engine", async () => {
  const w = world();
  const both = await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]], [GPT, "#B"]);
  const accountOnly = await w.chat(null, "#C", `${MIA} #C`);
  const noTrace = await w.chat("grok-4", "#C", `${MIA} #C`);
  const switched = await w.chat(null, null, null, [[MIA, GPT]], [GPT, "#D"]);
  const modelOnly = await w.chat(null, null, null, [[MIA, GPT]], [GPT, null]);
  w.hn.clear();
  assert.deepEqual(await dropOthersPicks(w.hn.ctx), { cleared: 5, ran: true });
  assert.deepEqual([both, accountOnly, noTrace, switched, modelOnly].map(w.has), [[null, null, null, null], [null, null], [null, null], [null, null, null, null], [null, null, null, null]]);
  assert.deepEqual(w.hn.named("thread.updated").map((e) => e.payload.threadId).sort(), [both, accountOnly, noTrace, switched, modelOnly].sort());
});

test("a copy of such a chat, which does not say who picked, loses it too", async () => {
  const w = world();
  await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]], [GPT, "#B"]);
  await w.chat(null, null, null, [[MIA, "o4"]], ["o4", "#D"]);
  const copies = [await w.chat(GPT, "#B", null), await w.chat(null, "#D", null), await w.chat(GPT, null, null)];
  await dropOthersPicks(w.hn.ctx);
  assert.deepEqual(copies.map(w.has), [[null, null], [null, null], [null, null]]);
});

test("what its own person picked stays; the same model again after a colleague, and an account without a name, can not be told and go", async () => {
  const w = world();
  await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]], [GPT, "#B"]);
  const own = await w.chat(GPT, "#B", `${OWNER} #B`, [[OWNER, GPT]], [GPT, "#B"]);
  const again = await w.chat(GPT, "#B", `${OWNER} #B`, [[MIA, GPT], [OWNER, GPT]], [GPT, "#B"]);
  const switched = await w.chat(null, null, null, [[OWNER, GPT]], [GPT, "#B"]);
  const other = await w.chat("claude-x", "#A", null);
  const server = await w.chat("claude-y", null, null, [["svc_host", "claude-y"]], ["claude-y", null]);
  assert.equal((await dropOthersPicks(w.hn.ctx)).cleared, 3);
  assert.deepEqual([own, again, switched, other, server].map(w.has), [[GPT, "#B", GPT, "#B"], [null, "#B", null, "#B"], [null, null, GPT, null], ["claude-x", "#A"], ["claude-y", null, "claude-y", null]]);
});

test("each of the two goes by itself when the person picked the other one", async () => {
  const w = world();
  const modelBack = await w.chat("claude-x", "#B", `${MIA} #B`, [[MIA, GPT], [OWNER, "claude-x"]], ["claude-x", "#B"]);
  const accountBack = await w.chat(GPT, "#A", `${OWNER} #A`, [[MIA, GPT]], [GPT, "#A"]);
  await dropOthersPicks(w.hn.ctx);
  assert.deepEqual([modelBack, accountBack].map(w.has), [["claude-x", null, "claude-x", null], [null, "#A", null, "#A"]]);
});

test("what its own person picks while the clean-up runs stays", async () => {
  const picks: [model: string, ref: string, left: unknown[]][] = [
    ["claude-x", "#A", ["claude-x", "#A"]], // something else
    [GPT, "#B", [null, "#B"]], // the same account, now in the person's own name
  ];
  for (const [model, ref, left] of picks) {
    let id = "";
    const w = world({
      forget: () => void w.hn.db.run("UPDATE chat_thread_agent SET model = ?, accountRef = ?, accountPick = ? WHERE thread = ?", model, ref, `${OWNER} ${ref}`, id),
    });
    id = await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]]);
    await dropOthersPicks(w.hn.ctx);
    assert.deepEqual(w.has(id), left, `picked ${model} and ${ref}`);
  }
});

test("an agent everybody uses, and one no colleague ever picked for, are not touched; it runs once", async () => {
  const shared = world({ shared: true });
  const id = await shared.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]], [GPT, "#B"]);
  assert.deepEqual(await dropOthersPicks(shared.hn.ctx), { cleared: 0, ran: true });
  assert.deepEqual(shared.has(id), [GPT, "#B", GPT, "#B"]);
  assert.deepEqual(await dropOthersPicks(shared.hn.ctx), { cleared: 0, ran: false }, "once");

  const quiet = world();
  const mine = [await quiet.chat(GPT, "#B", `${OWNER} #B`, [[OWNER, GPT]], [GPT, "#B"]), await quiet.chat(GPT, "#B", null)];
  assert.deepEqual(await dropOthersPicks(quiet.hn.ctx), { cleared: 0, ran: true });
  assert.deepEqual(mine.map(quiet.has), [[GPT, "#B", GPT, "#B"], [GPT, "#B"]]);
});

test("wherever it stops, the next run ends the same, copies too", async () => {
  for (let stop = 1; stop <= 4; stop++) {
    let n = 0;
    const w = world({
      forget: () => {
        if (++n === stop) throw new Error("the server stops");
      },
    });
    const ids = [await w.chat(GPT, "#B", `${MIA} #B`), await w.chat(null, null, null, [[MIA, "o4"]], ["o4", "#D"]), await w.chat(GPT, "#B", null), await w.chat(null, "#D", null)];
    await assert.rejects(dropOthersPicks(w.hn.ctx), /the server stops/);
    assert.equal((await dropOthersPicks(w.hn.ctx)).ran, true);
    assert.deepEqual(ids.map((id) => w.has(id).every((x) => x === null)), [true, true, true, true], `stopped at ${stop}`);
  }
});

test("changing only how hard it thinks picks no model, for a colleague and for its own person", async () => {
  const w = world();
  const hers = await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT], [OWNER, GPT]], [GPT, "#B"]);
  const own = await w.chat("o4", "#A", `${OWNER} #A`, [[OWNER, "o4"], [MIA, "o4"]], ["o4", "#A"]);
  const back = await w.chat("o4", "#A", `${OWNER} #A`, [[OWNER, "o4"], [MIA, GPT], [OWNER, "o4"], [MIA, "o4"]], ["o4", "#A"]);
  const unsaid = await w.chat("o5", "#B", `${MIA} #B`, [[OWNER, "o5"]], ["o5", "#B"]); // she picked it together with the account, in a way the history does not have
  await dropOthersPicks(w.hn.ctx);
  assert.deepEqual([hers, own, back, unsaid].map(w.has), [[null, null, null, null], ["o4", "#A", "o4", "#A"], ["o4", "#A", "o4", "#A"], [null, null, null, null]]);
});

test("a colleague's model left in the chat's own row goes too when the person's later choice stays", async () => {
  const w = world();
  const together = await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT], [OWNER, "claude-x"]], ["claude-x", "#B"]);
  const noAccount = await w.chat(GPT, null, null, [[MIA, GPT], [OWNER, "claude-x"]], ["claude-x", null]);
  const unsaid = await w.chat("o5", "#B", `${MIA} #B`, [[MIA, GPT], [OWNER, "claude-x"]], ["claude-x", "#B"]);
  await dropOthersPicks(w.hn.ctx);
  for (const id of [together, noAccount, unsaid]) assert.deepEqual(w.has(id), [null, null, "claude-x", null]);
});

test("in a copy, what its own person changed says nothing about what came along", async () => {
  const w = world();
  await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]], [GPT, "#B"]);
  const copy = async (...a: Parameters<typeof w.chat>): Promise<string> => {
    const id = await w.chat(...a);
    w.hn.db.run("INSERT INTO chat_level_from (thread, origin) VALUES (?, ?)", id, "thr_first");
    return id;
  };
  const effort = await copy(GPT, "#B", null, [[OWNER, GPT]], [GPT, "#B"]);
  const model = await copy(GPT, "#B", null, [[OWNER, "claude-x"]], ["claude-x", "#B"]);
  const all = await copy("claude-x", "#B", `${OWNER} #B`, [[OWNER, "claude-x"]], ["claude-x", "#B"]);
  await dropOthersPicks(w.hn.ctx);
  assert.deepEqual([effort, all].map(w.has), [[null, null, null, null], ["claude-x", "#B", "claude-x", "#B"]]);
  assert.deepEqual(w.has(model), [null, null, "claude-x", null], "her own model stays; the model and the account that came along go");
});

test("without the history nothing is cleared, and it is not done", async () => {
  const w = world();
  const id = await w.chat(GPT, "#B", `${MIA} #B`, [[MIA, GPT]]);
  setModelHistory(null);
  await assert.rejects(dropOthersPicks(w.hn.ctx), /can not be read/);
  assert.deepEqual(w.has(id), [GPT, "#B"]);
  setModelHistory(async () => []);
  assert.deepEqual(await dropOthersPicks(w.hn.ctx), { cleared: 1, ran: true });
});

test("while nobody can say whose an agent is, nothing is cleared and it is not done", async () => {
  let down = true;
  const w = world({
    owns: () => {
      if (down) throw new Error("not up yet");
      return { othersOwn: true, owner: OWNER };
    },
  });
  const id = await w.chat(GPT, "#B", `${MIA} #B`);
  await assert.rejects(dropOthersPicks(w.hn.ctx), /not up yet/);
  assert.deepEqual(w.has(id), [GPT, "#B"]);
  down = false;
  assert.deepEqual(await dropOthersPicks(w.hn.ctx), { cleared: 1, ran: true });
});
