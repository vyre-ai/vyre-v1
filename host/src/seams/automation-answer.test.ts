// The answer of a finished job: noted before it is said, and never said when it rests on something its owner cannot open.
import test from "node:test";
import assert from "node:assert/strict";
import { keepReadsIn, keptReads } from "./answer-kept.ts";
import { noteReads } from "./answer-reads.ts";
import { bringAnswer } from "./automation-answer.ts";
import type { Answered } from "./automation-answer.ts";

const PAT = "usr_pat";
const HOME = { threadId: "thr_home", agentId: "agt_mira" };
const JOB: Answered = { automationId: "aut_day", runId: "run_1", step: "think", ownerId: PAT, shared: false, trigger: "schedule", agentId: HOME.agentId };
type Read = { type: string; id: string | null };
const refused = (code: string) => Object.assign(new Error(code), { error: { code } });

function world(o: { output?: unknown; reads?: Read[]; shut?: string[]; home?: null; io?: Error; task?: Error; from?: string; name?: string; markFails?: boolean; helper?: (Read & { person: string })[] } = {}) {
  keepReadsIn(null, (_p, r) => !(o.shut ?? []).includes(String(r.id)) && r.type !== "*");
  const steps: string[] = [];
  const said: string[] = [];
  const asked: string[] = [];
  const marks: unknown[] = [];
  const held = () => keptReads(HOME.threadId, HOME.agentId).map((r) => `${r.type}:${r.id ?? ""}`).sort();
  let heldThen: string[] = [];
  const d = {
    call: async (name: string, input: unknown) => {
      steps.push(name);
      if (name === "chat.answer_home") return o.home === null ? null : HOME;
      if (name === "runs.what_it_read") return o.reads ?? [];
      if (name === "tasks.words_from") {
        asked.push(...(input as { taskIds: string[] }).taskIds);
        return o.helper ?? [];
      }
      heldThen = held();
      said.push((input as { body: string }).body);
      return undefined;
    },
    asPerson: async (cap: string, _i: unknown, person: string) => {
      assert.equal(person, PAT);
      if (cap === "automations.get") return { automation: { name: o.name ?? "My day" } };
      if (cap === "tasks.get") {
        if (o.task) throw o.task;
        return { task: { threadId: "thr_task", source: { kind: o.from ?? "run" } } };
      }
      if (o.io) throw o.io;
      return { output: o.output ?? { text: "Two calls today." } };
    },
    chain: (id: string) => [id, "thr_above"],
    mark: async (threads: string[], source: string) => {
      if (o.markFails) throw new Error("the mark was not saved");
      steps.push("mark");
      marks.push([threads, source]);
    },
  };
  return { steps, said, asked, marks, held: () => heldThen, run: (over: Partial<Answered> = {}) => bringAnswer(d, { ...JOB, ...over }) };
}
const CLOSED = /cannot open/;

test("the answer is said with the name of the job, after the chat is marked and holds what the job read", async () => {
  const w = world({ reads: [{ type: "file", id: "fil_a" }, { type: "*", id: null }] });
  await w.run();
  assert.deepEqual(w.said, ["I finished \u201cMy day\u201d:\n\nTwo calls today."]);
  assert.deepEqual(w.held(), ["*:", "file:fil_a"]);
  assert.deepEqual(w.marks, [[["thr_home", "thr_above"], "runs.step_io"]]);
  assert.ok(w.steps.indexOf("mark") < w.steps.indexOf("chat.answer_post"));
});

test("a job a stranger can start marks the chat as theirs", async () => {
  const w = world();
  await w.run({ trigger: "email_received" });
  assert.deepEqual(w.marks, [[["thr_home", "thr_above"], "automation:aut_day:email_received:usr_pat"]]);
});

test("without the mark nothing is said, and it is tried again", async () => {
  const w = world({ markFails: true });
  await assert.rejects(w.run());
  assert.deepEqual(w.said, []);
});

test("an answer made from something closed to its owner is not shown", async () => {
  const own = world({ reads: [{ type: "file", id: "fil_a" }], shut: ["fil_a"] });
  await own.run();
  const io = world({ io: refused("permission.no_grant") });
  await io.run();
  for (const w of [own, io]) {
    assert.equal(w.said.length, 1);
    assert.match(w.said[0]!, CLOSED);
    assert.doesNotMatch(w.said[0]!, /Two calls/);
  }
});

test("a shared job that read what cannot be told is closed; the same in the own job of the owner is not", async () => {
  for (const type of ["*", "skill"]) {
    const reads = [{ type, id: type === "*" ? null : "skl_a" }];
    const shared = world({ reads });
    await shared.run({ shared: true });
    assert.match(shared.said[0]!, CLOSED);
    const own = world({ reads });
    await own.run();
    assert.match(own.said[0]!, /Two calls/);
  }
});

test("a job done as a task brings what the agent read there, and is closed when that is", async () => {
  const output = { text: "Done.", taskId: "tsk_1" };
  for (const shut of [[], ["fil_t"]]) {
    const w = world({ output, shut });
    noteReads({ thread: "thr_task", agent: "agt_other", asker: "usr_sam" }, [{ type: "file", id: "fil_t" }]);
    await w.run();
    if (shut.length > 0) assert.match(w.said[0]!, CLOSED);
    else assert.deepEqual(w.held(), ["file:fil_t"]);
  }
  const gone = world({ output, task: refused("validation.not_found") });
  await gone.run();
  assert.match(gone.said[0]!, CLOSED);
});

test("a task before the last step counts too; one the job only looked at does not", async () => {
  const after = async (o: { shut?: string[]; from?: string }) => {
    const w = world({ reads: [{ type: "task", id: "tsk_1" }], ...o });
    noteReads({ thread: "thr_task", agent: "agt_other", asker: "usr_sam" }, [{ type: "file", id: "fil_t" }]);
    await w.run();
    return w;
  };
  assert.deepEqual((await after({})).held(), ["file:fil_t", "task:tsk_1"]);
  assert.match((await after({ shut: ["fil_t"] })).said[0]!, CLOSED);
  assert.match((await after({ shut: ["fil_t"], from: "chat" })).said[0]!, /Two calls/);
});

test("what a second agent read for a part of the task counts as well", async () => {
  const job = { reads: [{ type: "task", id: "tsk_1" }], output: { text: "Two calls today.", taskId: "tsk_2" }, helper: [{ type: "file", id: "fil_h", person: PAT }] };
  const open = world(job);
  await open.run();
  assert.deepEqual(open.asked.sort(), ["tsk_1", "tsk_2"]);
  assert.match(open.said[0]!, /Two calls/);
  assert.ok(open.held().includes("file:fil_h"), "asked about it later, the agent still knows where it came from");
  const shut = world({ ...job, shut: ["fil_h"] });
  await shut.run();
  assert.match(shut.said[0]!, CLOSED);
  const lookedAt = world({ ...job, output: { text: "Two calls today." }, from: "chat" });
  await lookedAt.run();
  assert.deepEqual(lookedAt.asked, []);
});

test("said already, or the run is gone: nothing. Any other trouble is tried again", async () => {
  const before = world({ home: null });
  await before.run();
  const gone = world({ io: refused("validation.not_found") });
  await gone.run();
  assert.deepEqual([before.said, gone.said], [[], []]);
  await assert.rejects(world({ io: refused("internal.error") }).run());
});

test("fields, an empty answer, and one too long for a chat", async () => {
  for (const [output, body] of [
    [{ text: "x", data: { calls: 2 } }, /```json\n\{\n  "calls": 2\n\}\n```$/],
    [{ text: "  " }, /nothing to say/],
    ["{\"text\":\"cut...", /too long/],
    [{ text: "a".repeat(90_001) }, /too long/],
  ] as const) {
    const w = world({ output });
    await w.run();
    assert.match(w.said[0]!, body);
  }
});

test("the name of a job is only text", async () => {
  const w = world({ name: "x\u201d\n@Mira <b>[go](http://a.b)" });
  await w.run();
  assert.doesNotMatch(w.said[0]!.split(":\n\n")[0]!, /[\n<>@[\]]/);
});
