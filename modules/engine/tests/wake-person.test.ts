// Work that goes on by itself is for the person it names (runtime.ts shutOut, engine.ts payerOf): when they may not open the chat any more it does not run, and it never runs for the chat's starter instead.
// @reads /modules/engine/migrations/0040_wake_person.sql
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { hostSeams } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { bindEngine } from "../projections.ts";
import { harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { fail } from "../../../host/src/routes/errors.ts";

const T = "thr_wake";
const AGENT = "agt_desk";

/** Mia's work goes on in a chat Tess started. `read` is what the server says when the chat is opened: as somebody, or as the server itself. */
async function goesOn(o: { about?: string; from?: string; scope?: string; times?: number; thenTess?: boolean; read: (as: string | undefined) => void }): Promise<{ askers: string[]; codes: Array<string | undefined> }> {
  bindEngine(null);
  const thread = { threadId: T, kind: "chat", starter: "usr_tess", scopeType: o.scope ?? "space", agents: [{ agentId: AGENT, mode: "lead" as const }] };
  const h = harness({ threads: [thread] });
  const p = scriptedProvider({ script: [{ type: "text", text: "Done." }, { type: "usage", inputTokens: 5, outputTokens: 2 }, { type: "done" }] });
  hostSeams.setEngineHost({
    holder: "host:spc_wake",
    openSession: p.openSession,
    now: () => 1_760_000_000_000,
    async call(cap: string, _input: unknown, as?: string) {
      if (cap === "threads.get") {
        o.read(as);
        return { thread };
      }
      if (cap === "agents.status") return { status: "awake" };
      if (cap === "engine.account.resolve") return { accountRef: "#Mia", payer: "usr_mia", reason: "steerer", allowed: true, itemId: "vit_aaaaaaaaaaaa" };
      if (cap === "engine.accounts.list") return { accounts: [{ ref: "#Mia", driver: "claude_code", kind: "subscription", status: "ok" }] };
      return { notes: [] };
    },
  } as never);
  try {
    const engine = (await ensureRuntime(h.ctx))!;
    engine.openThread({ id: T, kind: "chat", starter: "usr_tess", agents: [{ id: AGENT, mode: "lead" }] });
    for (let i = 0; i < (o.times ?? 1); i++) {
      engine.wake(T, AGENT, { about: o.about ?? `wait:run_${i + 1}`, from: o.from ?? "usr_mia" });
      await engine.idle(T);
    }
    if (o.thenTess) {
      engine.receive({ threadId: T, author: { id: "usr_tess", kind: "person" }, body: "And now?" });
      await engine.idle(T);
    }
    return { askers: p.specs.map((s) => String(s.asker)), codes: engine.turns(T).map((t) => (t.error?.code === "engine_error" ? t.error.message : t.error?.code)) };
  } finally {
    hostSeams.setEngineHost(null);
  }
}
const no = (code: "validation.not_found" | "permission.not_found" | "internal.unavailable") => (as: string | undefined): void => {
  if (as === "usr_mia") throw fail(code, "0".repeat(32));
};

test("work that goes on by itself runs for the person it names, not for the chat's starter", async () => {
  assert.deepEqual(await goesOn({ read: () => undefined }), { askers: ["usr_mia"], codes: [undefined] });
});

test("the person may not open the chat any more: nothing runs, also not for the starter", async () => {
  for (const code of ["validation.not_found", "permission.not_found"] as const)
    for (const about of ["wait:run_1", "helpers", "answer:tsk_1", "review:req_1"])
      assert.deepEqual(await goesOn({ about, read: no(code) }), { askers: [], codes: ["asker_out"] }, `${about} ${code}`);
});

test("a server that can not say whether they may open it is no yes", async () => {
  assert.deepEqual(await goesOn({ read: no("internal.unavailable") }), { askers: [], codes: ["agent_unchecked"] });
});

test("nobody named: nothing runs", async () => {
  assert.deepEqual(await goesOn({ from: "", read: () => undefined }), { askers: [], codes: ["no_asker"] });
});

test("work that is refused again and again does not stop the agent for the people who are still in the chat", async () => {
  const out = await goesOn({ times: 4, thenTess: true, read: no("validation.not_found") });
  assert.deepEqual(out, { askers: ["usr_tess"], codes: ["asker_out", "asker_out", "asker_out", "asker_out", undefined] });
  const nobody = await goesOn({ times: 4, thenTess: true, from: "", read: () => undefined });
  assert.deepEqual(nobody, { askers: ["usr_tess"], codes: ["no_asker", "no_asker", "no_asker", "no_asker", undefined] });
});

test("handed-over work goes on for its person, who need not be in the chat it is done in", async () => {
  assert.deepEqual(await goesOn({ about: "task:tsk_1:a", read: no("validation.not_found") }), { askers: ["usr_mia"], codes: [undefined] });
  assert.deepEqual(await goesOn({ about: "helpers", scope: "task", read: no("validation.not_found") }), { askers: ["usr_mia"], codes: [undefined] });
});

test("work that waited since before the repair names nobody where others asked too, and stays as it is where only one person did", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE engine_thread_queue (thread_id TEXT, qseq INTEGER, kind TEXT, from_principal TEXT, state TEXT, routine INTEGER, about TEXT)");
  const add = db.prepare("INSERT INTO engine_thread_queue VALUES (?, ?, ?, ?, ?, ?, ?)");
  add.run("two", 1, "message", "usr_mia", "done", 0, null);
  add.run("two", 2, "wake", "usr_tess", "queued", 0, "answer:tsk_1");
  add.run("two", 3, "wake", "usr_tess", "queued", 0, "wait:run_1"); // a wait always named its person
  add.run("two", 4, "wake", "usr_tess", "queued", 1, "run:run_2"); // so did a Routine
  add.run("one", 1, "message", "usr_tess", "done", 0, null);
  add.run("one", 2, "wake", "usr_tess", "queued", 0, "answer:tsk_2");
  db.exec(readFileSync(new URL("../migrations/0040_wake_person.sql", import.meta.url), "utf8"));
  const left = db.prepare("SELECT from_principal AS p FROM engine_thread_queue WHERE kind = 'wake' ORDER BY thread_id, qseq").all().map((r) => r["p"]);
  assert.deepEqual(left, ["usr_tess", "", "usr_tess", "usr_tess"]);
});
