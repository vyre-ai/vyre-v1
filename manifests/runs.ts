// runs (lane L6): the one Run model (spec 2.13, 4.3; architecture 4.7): automation runs, routines, deployments,
// runbook runs, agent background waits, terminal sessions. Owns the durable step log and `runs.undo`.
// DECISION: stop and retry need Manage on the run (the owner has it implicitly); admins hold it through the `runs.manage` role permission in the handler.
// DECISION: `runs.replay` is the sandbox replay of section b9 (outward capabilities stubbed, needs `server.logs`); `automations.replay` re-runs for real.
// DECISION: the lifecycle capabilities runs.start, mark_waiting, resume, finish and record_step are system calls (no tool) used by the engine, the Gate and other modules.
import { defineManifest, entity, ev, health, read, screen, t, write } from "../packages/contracts/src/index.ts";
import { id, ok, pageIn, pageOut, purgeOut, resourceRef, runStarted } from "./_common.ts";

const runKind = t.enm(
  "automation",
  "automation_test",
  "journey",
  "journey_migrate",
  "routine",
  "deployment",
  "connector_sync",
  "connector_build",
  "import",
  "runbook",
  "wait",
  "terminal",
  "replay",
  "other",
);
const runStatus = t.enm("queued", "running", "waiting", "succeeded", "failed", "stopped");
const waitReason = t.enm("approval", "background", "key");
const stepState = t.enm("pending", "running", "succeeded", "failed", "skipped", "waiting", "stopped");

// What woke a Run that an event started: the message, its thread and the channel (a watcher routine), so the agent answers that message.
/** what set a routine's run off: a message in a chat, a mail in a mailbox, a server check, or something that happened to a thing */
const runTrigger = t.obj({ messageId: t.opt(id.message), threadId: t.opt(id.thread), channelId: t.opt(id.channel), mailboxId: t.opt(id.mailbox), mailId: t.opt(t.id("eml")), check: t.opt(t.str()), event: t.opt(t.str()), thingType: t.opt(t.str()), thingId: t.opt(t.str()), recordType: t.opt(t.str()) });
const runRow = t.obj({
  id: id.run,
  kind: runKind,
  name: t.opt(t.str()),
  owner: t.str({ examples: ["usr_a1b2c3"] }),
  startedBy: t.str(),
  subject: t.opt(resourceRef),
  status: runStatus,
  waitReason: t.opt(waitReason),
  definitionVersion: t.opt(t.int()),
  keyUsed: t.opt(t.str()),
  modelUsed: t.opt(t.str()),
  costMicros: t.int({ minimum: 0 }),
  startedAt: t.ts(),
  endedAt: t.opt(t.ts()),
  parentRun: t.opt(id.run),
  threadId: t.opt(id.thread),
  traceId: id.trace,
  summary: t.opt(t.str({ description: "One-line result" })),
  trigger: t.opt(runTrigger),
  errorCode: t.opt(t.str({ description: "Why it failed, as a code; from runs.get only" })),
});
const stepRow = t.obj({
  step: t.str({ examples: ["step_1"] }),
  attempt: t.int({ minimum: 1 }),
  state: stepState,
  branch: t.opt(t.str()),
  inputRef: t.opt(t.str()),
  outputRef: t.opt(t.str()),
  error: t.opt(t.obj({ code: t.str(), message: t.str() })),
  notes: t.opt(t.arr(t.str())),
  startedAt: t.opt(t.ts()),
  endedAt: t.opt(t.ts()),
  traceSpan: t.opt(t.str()),
});
const target = { runId: id.run };
const undoReport = {
  undone: t.arr(t.obj({ eventId: id.event, summary: t.str() })),
  skipped: t.arr(
    t.obj({ eventId: id.event, summary: t.str(), reason: t.enm("changed_since", "not_undoable", "sent", "deployed") }),
  ),
};
/** The wait of an agent ended: which agent starts again, in which chat, for whom. messageId: the message in that same chat that ended it, if one did. */
const waitWake = t.obj({ threadId: id.thread, agentId: id.agent, personId: t.str(), messageId: t.opt(id.message) });
const waitOn = t.union(
  t.obj({ event: t.str({ examples: ["record.updated"] }), filter: t.opt(t.json()) }),
  t.obj({ run: id.run }),
  t.obj({ at: t.ts() }),
  t.obj({
    any: t.arr(t.obj({ event: t.str({ examples: ["run.node_ended"] }), filter: t.opt(t.json()) }), {
      minItems: 1,
      maxItems: 5,
    }),
  }),
);

// ---- the Run node (r42-runtime): one unit of agent work in a tree; see modules/runs/node.ts
const nodeKind = t.enm(
  "turn",
  "subagent",
  "helper",
  "crew",
  "handoff",
  "ask",
  "routine",
  "wait",
  "watcher",
  "terminal",
  "job",
  "mcp",
  "other",
);
const nodeStatus = t.enm("queued", "running", "waiting", "paused", "succeeded", "failed", "stopped");
const nodeWhy = t.enm(
  "started",
  "claimed",
  "slept",
  "woke",
  "paused",
  "resumed",
  "done",
  "failed",
  "stopped",
  "worker_lost",
  "budget",
  "stuck",
  "parent_stopped",
  "parent_paused",
  "retry",
  "lease_lost",
);
const nodeWake = t.obj({
  kind: t.enm("event", "time", "process", "person", "child", "deps", "log"),
  label: t.opt(t.str()),
  dueAt: t.opt(t.ts()),
  on: t.opt(t.json()),
  wokeCount: t.opt(t.int({ minimum: 0 })),
});
const nodeSpent = t.obj({
  tokensIn: t.int({ minimum: 0 }),
  tokensOut: t.int({ minimum: 0 }),
  cacheRead: t.int({ minimum: 0 }),
  usdMicros: t.int({ minimum: 0 }),
  calls: t.int({ minimum: 0 }),
});
const nodeStep = t.obj({
  icon: t.enm("read", "web", "term", "edit", "find", "think", "send", "cal", "wait", "kid"),
  text: t.str(),
});
const nodeRow = t.obj({
  id: id.run,
  rootRun: id.run,
  parentRun: t.opt(id.run),
  depth: t.int({ minimum: 0 }),
  kind: nodeKind,
  name: t.opt(t.str()),
  owner: t.str(),
  startedBy: t.str(),
  whoKind: t.str(),
  whoId: t.opt(t.str()),
  engine: t.opt(t.str()),
  model: t.opt(t.str()),
  threadId: t.opt(id.thread),
  status: nodeStatus,
  version: t.int({ minimum: 0 }),
  attempt: t.int({ minimum: 1 }),
  brief: t.opt(t.json()),
  budget: t.opt(t.json()),
  spent: nodeSpent,
  wake: t.opt(nodeWake),
  can: t.opt(t.obj({ manage: t.bool() })),
  result: t.opt(t.json()),
  evidence: t.opt(t.json()),
  origin: t.opt(t.json()),
  summary: t.opt(t.str()),
  step: t.opt(nodeStep),
  need: t.opt(t.obj({ requestId: t.str(), what: t.str(), why: t.str() })),
  stuck: t.opt(t.obj({ since: t.ts(), reason: t.str() })),
  whoName: t.opt(t.str()),
  dependsOn: t.opt(t.arr(id.run)),
  errorCode: t.opt(t.str()),
  reason: t.opt(t.str({ description: "Why it failed, in words a person can read; the raw error stays in the logs" })),
  stopReason: t.opt(t.str()),
  leaseHolder: t.opt(t.str()),
  leaseUntil: t.opt(t.ts()),
  startedAt: t.ts(),
  endedAt: t.opt(t.ts()),
  updatedAt: t.ts(),
});
const nodeEvent = t.obj({
  rootRun: id.run,
  seq: t.int({ minimum: 1 }),
  runId: id.run,
  at: t.ts(),
  type: t.str({ examples: ["state", "step", "said", "usage"] }),
  actor: t.opt(t.str()),
  key: t.opt(t.str()),
  payload: t.json(),
});
const boardEntry = t.obj({
  id: t.str(),
  rootRun: id.run,
  kind: t.enm("fact", "decision", "question"),
  topic: t.opt(t.str()),
  text: t.str(),
  byRun: id.run,
  evidence: t.arr(t.str()),
  at: t.ts(),
  supersededBy: t.opt(t.str()),
  answer: t.opt(t.obj({ byRun: t.str(), text: t.str(), at: t.ts() })),
});
const nodeMessage = t.obj({
  id: t.str(),
  rootRun: id.run,
  fromRun: id.run,
  toRun: id.run,
  body: t.str(),
  at: t.ts(),
  deliveredAt: t.opt(t.ts()),
  seenAt: t.opt(t.ts()),
  fromName: t.opt(t.str()),
});
const nodeTarget = { runId: id.run };

export default defineManifest({
  id: "runs",
  title: "Runs",
  owner: "L6",
  entities: [
    entity(
      "run",
      "runs_items",
      "run_",
      {
        kind: "choice",
        name: "text",
        owner: "person",
        started_by: "text",
        subject: "text",
        status: "status",
        wait_reason: "choice",
        definition_version: "number",
        key_used: "text",
        model_used: "text",
        cost_micros: "number",
        started_at: "datetime",
        ended_at: "datetime",
        parent_run: "text",
        thread_id: "text",
        trace_id: "text",
        summary: "text",
      },
      "run",
      {
        ownerField: "owner",
        sync: { window: { days: 30, recentCount: 300 }, protectedFields: ["status", "owner", "key_used"] },
        retention: "run_logs",
      },
    ),
  ],
  events: [
    // ---- erase and purge (P-CC_39): governance removes data through these; each hard-deletes inside its own store
    ev("run.erased", "A Run was erased for good with its steps (ids only)", {
      p: { runId: id.run },
      subject: ["entity", "/runId"],
      retention: "audit",
    }),
    ev("runs.purged", "Runs past their retention were removed with their step logs (a count)", {
      p: { removed: t.int({ minimum: 0 }) },
      subject: ["entity", "/removed"],
      retention: "audit",
    }),
    ev("run.node_state", "A node of the agent work tree changed state", {
      p: {
        runId: id.run,
        rootRun: id.run,
        kind: nodeKind,
        from: t.opt(nodeStatus),
        to: nodeStatus,
        why: nodeWhy,
      },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
    ev(
      "run.node_ended",
      "A node of the agent work tree is over (done, failed or stopped); it carries no words except, for a terminal command, one line of how it ended (the exit and how long); read the node for what it found. Native nodes only: a routine, wait or terminal Run mirrored into the tree is waited for as a Run",
      {
        p: {
          runId: id.run,
          rootRun: id.run,
          kind: nodeKind,
          to: t.enm("succeeded", "failed", "stopped"),
          summary: t.opt(t.str()),
        },
        subject: ["run", "/runId"],
        retention: "run_logs",
      },
    ),
    ev("run.started", "A Run started", {
      p: {
        runId: id.run,
        kind: runKind,
        name: t.opt(t.str()),
        owner: t.str(),
        subject: t.opt(resourceRef),
        definitionVersion: t.opt(t.int()),
        parentRun: t.opt(id.run),
      },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
    ev("run.waiting", "A Run is waiting for approval, background work or a key", {
      p: { runId: id.run, reason: waitReason, taskId: t.opt(id.task), on: t.opt(t.str()) },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
    ev("run.resumed", "A waiting Run continued", {
      p: { runId: id.run, reason: waitReason },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
    ev("run.succeeded", "A Run finished", {
      p: { runId: id.run, kind: runKind, summary: t.opt(t.str()), costMicros: t.int(), wake: t.opt(waitWake) },
      subject: ["run", "/runId"],
      retention: "run_logs",
      trigger: { title: "A run succeeds", fields: ["/kind"] },
    }),
    ev("run.failed", "A Run failed; it lands in the owner Needs you", {
      p: {
        runId: id.run,
        kind: runKind,
        step: t.opt(t.str()),
        code: t.str(),
        message: t.str(),
        owner: t.str(),
        consecutive: t.opt(t.int()),
        wake: t.opt(waitWake),
      },
      subject: ["run", "/runId"],
      retention: "run_logs",
      notify: "run.failed",
      trigger: { title: "A run fails", fields: ["/kind"] },
    }),
    ev("run.stopped", "A Run was stopped by its owner or a Manage holder", {
      p: { runId: id.run, by: t.str(), reason: t.opt(t.str()), wake: t.opt(waitWake) },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
    ev("run.retried", "A Run was retried; the new Run points at the old one", {
      p: { runId: id.run, newRunId: id.run, fromStep: t.opt(t.str()) },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
    ev("run.undone", "The writes of a Run were undone where possible", {
      p: { runId: id.run, undone: t.int(), skipped: t.int() },
      subject: ["run", "/runId"],
      retention: "run_logs",
      replay: "stub",
    }),
    ev("run.key_fallback", "A lost key fell back to the backup key (the Run chat records it)", {
      p: { runId: id.run, step: t.opt(t.str()), fromKey: t.str(), toKey: t.opt(t.str()), reason: t.str() },
      subject: ["run", "/runId"],
      retention: "run_logs",
    }),
  ],
  capabilities: [
    // ---- the Run node: one unit of agent work in a tree (r42-runtime, modules/runs/node.ts)
    write(
      "runs.node.start",
      "Make a node in the agent work tree: a turn, helper, subagent, handoff, ask, watcher, terminal command or job (the engine, chat and terminal call this)",
      {
        in: {
          kind: nodeKind,
          name: t.opt(t.str()),
          owner: t.str(),
          parentRun: t.opt(id.run),
          parentThread: t.opt(id.thread),
          threadId: t.opt(id.thread),
          whoKind: t.opt(t.str()),
          whoId: t.opt(t.str()),
          whoName: t.opt(t.str({ maxLength: 120 })),
          dependsOn: t.opt(t.arr(id.run, { maxItems: 20 })),
          dependsOnThreads: t.opt(t.arr(id.thread, { maxItems: 20 })),
          adoptKey: t.opt(t.str()),
          retriesThread: t.opt(id.thread),
          engine: t.opt(t.str()),
          model: t.opt(t.str()),
          brief: t.opt(t.json()),
          budget: t.opt(t.json()),
          origin: t.opt(t.json()),
          policy: t.opt(t.json()),
          running: t.opt(t.bool()),
          idemKey: t.opt(t.str()),
        },
        out: { node: nodeRow, created: t.bool() },
        emits: ["run.node_state", "run.node_ended"],
      },
    ),
    write("runs.node.label", "Give a node its name, once the task it was asked is known (the server)", {
      in: { ...nodeTarget, name: t.str({ maxLength: 120 }) },
      out: { ok: t.bool() },
    }),
    write(
      "runs.node.move",
      "Move a node to another state; the one way a node changes state (a node already there answers as a no-op, a finished one refuses)",
      {
        in: {
          ...nodeTarget,
          to: nodeStatus,
          why: nodeWhy,
          expectedVersion: t.opt(t.int({ minimum: 0 })),
          expectedFrom: t.opt(nodeStatus),
          summary: t.opt(t.str()),
          result: t.opt(t.json()),
          evidence: t.opt(t.json()),
          error: t.opt(t.obj({ code: t.str(), message: t.str() })),
          stopReason: t.opt(t.str()),
          wake: t.opt(nodeWake),
          checkpoint: t.opt(t.json()),
          holder: t.opt(
            t.str({
              description:
                "The lease a worker holds: a move by a worker that no longer holds it is refused; none when the node holds none",
            }),
          ),
          attempt: t.int({
            minimum: 1,
            description: "The attempt the worker holds: a move of an older attempt is refused",
          }),
        },
        out: { node: nodeRow, changed: t.bool() },
        emits: ["run.node_state", "run.node_ended"],
      },
    ),
    write(
      "runs.node.event",
      "Add one event to the record of a node, idempotent by key; a usage event adds to the spend of that node once",
      {
        in: {
          ...nodeTarget,
          type: t.str(),
          key: t.opt(t.str()),
          actor: t.opt(t.str()),
          payload: t.opt(t.json()),
          at: t.opt(t.ts()),
        },
        out: { seq: t.int({ minimum: 1 }), duplicate: t.bool() },
      },
    ),
    write(
      "runs.node.claim",
      "Take a queued node for a worker: queued to running with a lease; returns the node, or none when it was not free",
      {
        in: { ...nodeTarget, holder: t.str() },
        out: { node: t.opt(nodeRow) },
        emits: ["run.node_state", "run.node_ended"],
      },
    ),
    write(
      "runs.node.beat",
      "A worker's heartbeat on a node it holds; false means the lease is gone and the worker must stop",
      {
        in: { ...nodeTarget, holder: t.str() },
        out: { held: t.bool() },
      },
    ),
    write(
      "runs.node.reclaim",
      "Put nodes whose worker stopped beating back in the queue with the next attempt (the host's sweep)",
      {
        in: {},
        out: { reclaimed: t.arr(id.run) },
        emits: ["run.node_state", "run.node_ended"],
      },
    ),
    write(
      "runs.node.control",
      "Pause, resume or stop a node and, with subtree, everything under it (the owner or someone who manages runs)",
      {
        in: {
          ...nodeTarget,
          action: t.enm("pause", "resume", "stop"),
          reason: t.opt(t.str()),
          subtree: t.opt(t.bool()),
        },
        out: { nodes: t.arr(nodeRow) },
        on: ["run", "/runId"],
        level: "manage",
        emits: ["run.node_state", "run.node_ended", "run.stopped"],
        offline: "online",
      },
    ),
    read("runs.node.get", "Read one node of the agent work tree", {
      in: nodeTarget,
      out: { node: nodeRow },
      on: ["run", "/runId"],
    }),
    read(
      "runs.node.find",
      "The nodes that stand for given threads and idempotency keys (for a tile to read its node), only those the person may see",
      {
        in: {
          threadIds: t.opt(t.arr(id.thread, { maxItems: 50 })),
          keys: t.opt(t.arr(t.str({ maxLength: 200 }), { maxItems: 50 })),
        },
        out: { byThread: t.rec(id.run), byKey: t.rec(id.run) },
      },
    ),
    write("runs.ops", "Agent work: look, tell, steer; read the runs skill", {
      in: { action: t.str(), id: t.opt(t.str()), args: t.opt(t.rec()) },
      out: { result: t.json() },
      gate: {
        act: "approve",
        when: "runs.ops_gate(input)",
        reason: "Makes a new agent from this work",
      },
      emits: ["run.node_state", "run.node_ended", "run.stopped"],
      tool: "agents",
      offline: "online",
      errors: ["validation.bad_input", "validation.precondition_failed"],
    }),
    write(
      "runs.node.save_as_agent",
      "Make a finished piece of work into an agent: its brief becomes the instructions, with the same model and the tool limits it began with (the allowed list only for someone who manages its agent). Made as the person who asks; an agent asking needs the person's ok",
      {
        in: {
          ...nodeTarget,
          name: t.opt(t.str({ maxLength: 60 })),
          role: t.opt(t.str({ maxLength: 200 })),
          instructions: t.opt(
            t.str({
              maxLength: 4000,
              description: "What the person edited: told to the agent instead of the work's own brief",
            }),
          ),
          sharing: t.opt(t.enm("me", "everyone")),
        },
        out: {
          agent: t.json(),
          runId: id.run,
          toolsCarried: t.enm("kept", "narrowed", "default"),
          leftOut: t.opt(t.arr(t.str())),
        },
        on: ["run", "/runId"],
        level: "manage",
        gate: { act: "approve", when: "actor.kind != 'person'", reason: "Makes a new agent from this work" },
        offline: "online",
        errors: ["validation.precondition_failed", "validation.duplicate"],
      },
    ),
    write(
      "runs.node.rerun",
      "Start a finished helper again beside the first, with an edited brief or another model; both are kept and read side by side with runs.node.compare",
      {
        in: {
          ...nodeTarget,
          goal: t.opt(t.str({ maxLength: 500 })),
          instructions: t.opt(t.str({ maxLength: 20000 })),
          model: t.opt(t.str()),
        },
        out: { threadId: id.thread, rerunOf: id.run },
        on: ["run", "/runId"],
        level: "manage",
        emits: ["run.node_state", "run.node_ended"],
        offline: "online",
        errors: ["validation.precondition_failed", "validation.bad_input"],
      },
    ),
    read(
      "runs.node.compare",
      "A finished node and everything started again from it, side by side: brief, result, cost and time of each (only for the owner or a manager of runs; someone who may only view the run is refused)",
      {
        in: nodeTarget,
        out: {
          sides: t.arr(
            t.obj({
              runId: t.opt(id.run),
              threadId: t.opt(id.thread),
              status: t.str(),
              brief: t.opt(t.obj({ goal: t.opt(t.str()), instructions: t.opt(t.str()) })),
              result: t.opt(t.str()),
              usdMicros: t.int({ minimum: 0 }),
              tokens: t.int({ minimum: 0 }),
              seconds: t.opt(t.int({ minimum: 0 })),
              model: t.opt(t.str()),
            }),
          ),
        },
        on: ["run", "/runId"],
      },
    ),
    read(
      "runs.tree.find",
      "The trees of agent work that ran in a chat or in a helper's own thread, newest first, with the root of each (only those the person may see; full says whether they see all of it or only that it goes on)",
      {
        in: { threadId: id.thread, active: t.opt(t.bool()), kind: t.opt(nodeKind), limit: t.opt(t.int({ minimum: 1, maximum: 100 })) },
        out: {
          roots: t.arr(
            t.obj({
              rootRun: id.run,
              runId: id.run,
              kind: nodeKind,
              status: nodeStatus,
              startedAt: t.ts(),
              endedAt: t.opt(t.ts()),
              full: t.bool(),
              name: t.opt(t.str()),
              whoId: t.opt(t.str()),
            }),
          ),
        },
      },
    ),
    read(
      "runs.tree.get",
      "Read a whole tree of agent work: every node, with what each has spent and what it waits for",
      {
        in: nodeTarget,
        out: { nodes: t.arr(nodeRow), spent: nodeSpent, lastSeq: t.int({ minimum: 0 }) },
        on: ["run", "/runId"],
      },
    ),
    read(
      "runs.activity.list",
      "Everything of the agent work tree that is running, asleep or paused for the person (or for everyone, for someone who manages runs), newest first; finished: whole tasks, the ended ones too",
      {
        in: {
          scope: t.opt(t.enm("mine", "all")),
          finished: t.opt(t.bool()),
          limit: t.opt(t.int({ minimum: 1, maximum: 200 })),
        },
        out: {
          rows: t.arr(
            t.obj({
              runId: id.run,
              rootRun: id.run,
              kind: nodeKind,
              name: t.opt(t.str()),
              whoKind: t.str(),
              whoId: t.opt(t.str()),
              whoName: t.opt(t.str()),
              status: nodeStatus,
              step: t.opt(nodeStep),
              stuck: t.opt(t.obj({ since: t.ts(), reason: t.str() })),
              need: t.opt(t.obj({ requestId: t.str(), what: t.str(), why: t.str() })),
              wake: t.opt(nodeWake),
              threadId: t.opt(id.thread),
              startedAt: t.ts(),
              endedAt: t.opt(t.ts()),
              updatedAt: t.ts(),
              usdMicros: t.int({ minimum: 0 }),
            }),
          ),
          // work in private chats the caller is not in (scope all: anybody's, scope mine: their own), one line for a piece of work and its helpers; no name, no chat, no task. runs.node.control stop works on it.
          inPrivateChats: t.opt(
            t.arr(
              t.obj({
                runId: id.run,
                agentId: t.opt(t.str()),
                agentName: t.opt(t.str()),
                startedAt: t.ts(),
                usdMicros: t.int({ minimum: 0 }),
              }),
            ),
          ),
        },
      },
    ),
    write(
      "runs.budget.set",
      "Set, raise or clear the limit of a node and everything under it (money, tokens or both); raising it past what was used lets the work it paused go on",
      {
        in: {
          ...nodeTarget,
          usdMicros: t.opt(t.int({ minimum: 1 })),
          tokens: t.opt(t.int({ minimum: 1 })),
          clear: t.opt(t.bool()),
        },
        out: { node: nodeRow, resumed: t.int({ minimum: 0 }) },
        on: ["run", "/runId"],
        level: "manage",
        emits: ["run.node_state"],
        gate: { act: "spend_raise", when: "runs.budget_raise_gate(input)", reason: "Lets this work spend more" },
        offline: "online",
      },
    ),
    write(
      "runs.board.put",
      "A node writes to the board of its tree: a fact or decision with what it stands on, or a question",
      {
        in: {
          ...nodeTarget,
          kind: t.enm("fact", "decision", "question"),
          text: t.str({ maxLength: 2000 }),
          topic: t.opt(t.str({ maxLength: 120 })),
          evidence: t.opt(t.arr(t.str({ maxLength: 500 }), { maxItems: 12 })),
        },
        out: { entry: boardEntry, conflict: t.opt(boardEntry) },
        on: ["run", "/runId"],
        level: "use",
      },
    ),
    write("runs.board.answer", "The parent, the owner or a manager answers a question on the board", {
      in: { ...nodeTarget, entryId: t.str(), text: t.str({ maxLength: 2000 }) },
      out: { entry: boardEntry },
      on: ["run", "/runId"],
      level: "use",
    }),
    read("runs.board.list", "The board of a tree: what its nodes know together, newest last", {
      in: { ...nodeTarget, all: t.opt(t.bool()) },
      out: { entries: t.arr(boardEntry) },
      on: ["run", "/runId"],
    }),
    write(
      "runs.message.send",
      "A node tells another node of its tree something (a sibling, or its parent); it is read at the receiver's next step",
      {
        in: { ...nodeTarget, to: t.str(), body: t.str({ maxLength: 2000 }), key: t.opt(t.str({ maxLength: 120 })) },
        out: { message: nodeMessage, duplicate: t.bool() },
        on: ["run", "/runId"],
        level: "use",
      },
    ),
    write("runs.message.take", "The server hands a node what waits for it and marks it delivered, once", {
      in: nodeTarget,
      out: { messages: t.arr(nodeMessage) },
    }),
    write("runs.message.seen", "The server marks delivered messages as read by their receiver", {
      in: { messageIds: t.arr(t.str(), { maxItems: 100 }) },
      out: { marked: t.int({ minimum: 0 }) },
    }),
    read(
      "runs.message.list",
      "The messages of a node, sent and received, with how far each got; with tree the messages of the whole tree",
      {
        in: { ...nodeTarget, tree: t.opt(t.bool()) },
        out: { messages: t.arr(nodeMessage) },
        on: ["run", "/runId"],
      },
    ),
    read("runs.events.list", "A tree's events since a cursor, in order (one node's with runId)", {
      in: {
        ...nodeTarget,
        since: t.opt(t.int({ minimum: 0 })),
        limit: t.opt(t.int({ minimum: 1, maximum: 500 })),
        only: t.opt(id.run),
      },
      out: { events: t.arr(nodeEvent), lastSeq: t.int({ minimum: 0 }) },
      on: ["run", "/runId"],
    }),
    // ---- erase and purge (P-CC_39)
    write("runs.erase", "Erase one Run for good with its steps, waits and alerts (governance erase)", {
      level: "manage",
      perm: "policy.manage",
      idem: "key",
      in: { runId: id.run },
      out: { erased: t.bool() },
      emits: ["run.erased"],
      audit: "always",
      risk: "high",
    }),
    write("runs.purge", "Remove Runs and step logs older than a time, a batch at a time (retention)", {
      gate: { act: "authority", scope: "data", when: "gate.by_actor(input)" },
      level: "manage",
      perm: "policy.manage",
      idem: "key",
      in: { before: t.ts(), limit: t.opt(t.int({ minimum: 1, maximum: 5000 })) },
      out: purgeOut,
      emits: ["runs.purged"],
      audit: "always",
      risk: "high",
    }),
    read("runs.list", "List Runs by owner, subject, kind and status; scope all is for Manage holders and the Console", {
      in: {
        scope: t.enm("mine", "subject", "owner", "all"),
        ownerId: t.opt(t.str()),
        subject: t.opt(resourceRef),
        kinds: t.opt(t.arr(runKind)),
        statuses: t.opt(t.arr(runStatus)),
        since: t.opt(t.ts()),
        ...pageIn,
      },
      out: { runs: t.arr(runRow), ...pageOut },
      tool: "automations",
      label: "filter",
      cli: "vyre runs list",
    }),
    read("runs.get", "Read one Run: status, owner, key and model used, cost, thread, trace", {
      in: target,
      out: { run: runRow },
      on: ["run", "/runId"],
      tool: "automations",
      label: "check",
      cli: "vyre runs get",
    }),
    read(
      "runs.states",
      'System: the status of many Runs at once (up to 200); every id asked gets an answer: its status, or "gone" for a Run that is not there. For the host\'s sweeps, so a pass over open fires costs one call, not one per fire',
      {
        in: { runIds: t.arr(id.run, { maxItems: 200 }) },
        out: {
          states: t.arr(
            t.obj({
              runId: id.run,
              status: t.str({ description: 'The Run\'s status, or "gone" when there is no such Run' }),
            }),
          ),
        },
        errors: ["permission.no_grant", "validation.bad_input"],
      },
    ),
    read("runs.steps", "The durable step log of a Run", {
      in: { ...target, ...pageIn },
      /** `closed`: the Run read a file or record the caller may not see. A person then gets the steps without their reasons, an agent gets none. */
      out: { steps: t.arr(stepRow), closed: t.opt(t.bool()), ...pageOut },
      on: ["run", "/runId"],
      tool: "automations",
    }),
    read(
      "runs.step_io",
      "What one step of a Run was given and what it answered, as the step log holds them, with anything that looks like a key hidden",
      {
        in: { ...target, step: t.str(), attempt: t.opt(t.int({ minimum: 1 })) },
        out: {
          step: t.str(),
          attempt: t.int({ minimum: 1 }),
          input: t.opt(t.json()),
          output: t.opt(t.json()),
          hidden: t.int({ minimum: 0 }),
          truncated: t.bool(),
        },
        on: ["run", "/runId"],
        tool: "automations",
        errors: ["validation.not_found"],
      },
    ),
    read("runs.count", "Count Runs by status for badges (failed runs in Needs you, running now)", {
      in: { scope: t.enm("mine", "all"), statuses: t.opt(t.arr(runStatus)) },
      out: { count: t.int() },
      tool: "automations",
    }),
    read(
      "runs.people_counts",
      "How many Runs each person's own agents have, counted and never listed: an admin sees the number, not the work",
      {
        in: { statuses: t.opt(t.arr(runStatus)) },
        out: { people: t.arr(t.obj({ person: t.str(), runs: t.int({ minimum: 0 }) })) },
        level: "manage",
        perm: "runs.manage",
        tool: "automations",
      },
    ),
    write("runs.stop", "Stop a Run (owner or Manage holder); stoppable work halts at the next safe point", {
      in: { ...target, reason: t.opt(t.str()) },
      out: { run: runRow },
      on: ["run", "/runId"],
      level: "manage",
      emits: ["run.stopped"],
      tool: "automations",
      offline: "online",
      cli: "vyre runs stop",
    }),
    write("runs.retry", "Retry a failed or stopped Run from the start or from a step", {
      in: { ...target, fromStep: t.opt(t.str()) },
      out: runStarted,
      on: ["run", "/runId"],
      level: "manage",
      emits: ["run.retried", "run.started"],
      run: { kind: "retry", stoppable: true },
      tool: "automations",
      cli: "vyre runs retry",
      errors: ["validation.precondition_failed"],
    }),
    read(
      "runs.preview_undo",
      "Show what Undo this run would reverse and what it cannot (sent messages and deployments)",
      { in: target, out: undoReport, on: ["run", "/runId"], tool: "automations" },
    ),
    write(
      "runs.undo",
      "Undo this run: replay the inverse of its writes for events still at the Run version and report the rest",
      {
        in: { ...target, reason: t.opt(t.str()) },
        out: undoReport,
        on: ["run", "/runId"],
        level: "manage",
        risk: "high",
        emits: ["run.undone"],
        audit: "always",
        tool: "automations",
        errors: ["validation.precondition_failed", "permission.on_hold"],
      },
    ),
    write(
      "runs.replay",
      "Replay a past Run in the sandbox: outward steps are recorded, never executed; sealed and Restricted values are synthetic unless the replayer is cleared",
      {
        in: { ...target, version: t.opt(t.enm("same", "current")), withClearance: t.opt(t.bool()) },
        out: runStarted,
        on: ["run", "/runId"],
        perm: "server.logs",
        emits: ["run.started"],
        run: { kind: "replay", stoppable: true },
        audit: "always",
        tool: "automations",
        agent: { planMode: "blocked" },
      },
    ),
    write(
      "runs.wait_for",
      "Wait for an event, a Run, a time or any of several events; wakes this chat on a match. Default timeout 30 days",
      {
        in: {
          on: waitOn,
          timeout: t.opt(t.str({ description: "Duration such as 30d or 6h", examples: ["30d"] })),
          subject: t.opt(resourceRef),
          threadId: t.opt(id.thread),
          label: t.opt(t.str()),
          note: t.opt(
            t.str({
              maxLength: 600,
              description: "Your note, returned on wake",
            }),
          ),
        },
        out: runStarted,
        emits: ["run.started", "run.waiting"],
        run: { kind: "wait", stoppable: true },
        tool: "automations",
        mcpName: "wait_for",
        agent: { planMode: "allowed" },
      },
    ),
    write("runs.start", "Create a Run record (engine, Gate and other modules call this for any long-lived work)", {
      in: {
        kind: runKind,
        name: t.opt(t.str()),
        owner: t.str(),
        subject: t.opt(resourceRef),
        definitionVersion: t.opt(t.int()),
        parentRun: t.opt(id.run),
        threadId: t.opt(id.thread),
        keyUsed: t.opt(t.str()),
        modelUsed: t.opt(t.str()),
        trigger: t.opt(runTrigger),
        /** the record that set the Run off: what the Run was given counts as read from it */
        read: t.opt(t.obj({ type: t.str(), recordId: t.str(), fields: t.arr(t.str()) })),
        /** the older Run whose start this one is given again: the files that one read stay with it (Vyre itself only) */
        given: t.opt(id.run),
      },
      out: runStarted,
      emits: ["run.started"],
      idem: "key",
      dedupes: true,
    }),
    write("runs.mark_waiting", "Mark a Run as waiting for approval, background work or a key", {
      in: { ...target, reason: waitReason, taskId: t.opt(id.task), on: t.opt(t.str()) },
      out: { run: runRow },
      on: ["run", "/runId"],
      level: "use",
      emits: ["run.waiting"],
    }),
    write("runs.resume", "Continue a waiting Run", {
      in: { ...target, reason: waitReason },
      out: { run: runRow },
      on: ["run", "/runId"],
      level: "use",
      emits: ["run.resumed"],
    }),
    write("runs.pin_version", "Move an active Run onto a definition version without replaying its steps", {
      in: { ...target, definitionVersion: t.int({ minimum: 1 }) },
      out: { run: runRow },
      on: ["run", "/runId"],
      level: "use",
    }),
    write("runs.record_key", "Record the key and model a step used, or a fallback to the backup key", {
      in: {
        ...target,
        step: t.opt(t.str()),
        keyUsed: t.str(),
        modelUsed: t.opt(t.str()),
        fellBackFrom: t.opt(t.str()),
        reason: t.opt(t.str()),
      },
      out: { run: runRow },
      on: ["run", "/runId"],
      level: "use",
      emits: ["run.key_fallback"],
    }),
    write(
      "runs.record_step",
      "Write one row of the durable step log (state, input and output refs, error, trace span)",
      {
        in: {
          ...target,
          step: t.str(),
          attempt: t.int({ minimum: 1 }),
          state: stepState,
          branch: t.opt(t.str()),
          inputRef: t.opt(t.str()),
          outputRef: t.opt(t.str()),
          error: t.opt(t.obj({ code: t.str(), message: t.str() })),
          traceSpan: t.opt(t.str()),
        },
        out: ok,
        on: ["run", "/runId"],
        level: "use",
        idem: "natural",
      },
    ),
    write("runs.finish", "Finish a Run as succeeded, failed or stopped with cost and a one-line result", {
      in: {
        ...target,
        status: t.enm("succeeded", "failed", "stopped"),
        summary: t.opt(t.str()),
        costMicros: t.opt(t.int({ minimum: 0 })),
        error: t.opt(t.obj({ code: t.str(), message: t.str(), step: t.opt(t.str()) })),
      },
      out: { run: runRow },
      on: ["run", "/runId"],
      level: "use",
      emits: ["run.succeeded", "run.failed", "run.stopped"],
    }),
    read("runs.status", "Cheap health probe of the Run engine: queue depth, oldest queued Run, stuck Runs", {
      in: {},
      out: {
        state: t.enm("healthy", "degraded", "down"),
        detail: t.opt(t.str()),
        latencyMs: t.opt(t.int()),
        queued: t.int(),
        stuck: t.int(),
      },
    }),
  ],
  health: [
    health(
      "run_engine",
      "Run engine",
      "runs.status",
      "Open Failed runs and stop the stuck ones, or restart the server from the Console.",
      { pauses: ["automations"] },
    ),
  ],
  screens: [
    screen("runs.history", "automations", "ui:RunHistory", {
      q: {
        runs: ["runs.list", { scope: "/state/scope", subject: "/state/subject", statuses: "/state/statuses" }, true],
      },
      a: {
        stop: ["runs.stop", { runId: "/state/runId" }],
        retry: ["runs.retry", { runId: "/state/runId", fromStep: "/state/fromStep" }],
      },
      empty: "No runs yet",
    }),
    screen("runs.failed", "automations", "ui:FailedRuns", {
      q: {
        runs: ["runs.list", { scope: "/state/scope", statuses: "/state/statuses" }, true],
        count: ["runs.count", { scope: "/state/scope", statuses: "/state/statuses" }, true],
      },
      a: {
        retry: ["runs.retry", { runId: "/state/runId" }],
        undo: ["runs.undo", { runId: "/state/runId" }, "Undo what this run changed?"],
      },
      empty: "No failed runs",
    }),
    screen("runs.chat", "automations", "ui:RunChat", {
      slot: "tab",
      q: {
        run: ["runs.get", { runId: "/route/runId" }, true],
        steps: ["runs.steps", { runId: "/route/runId" }, true],
        undo: ["runs.preview_undo", { runId: "/route/runId" }, false],
      },
      a: {
        stop: ["runs.stop", { runId: "/route/runId" }],
        retry: ["runs.retry", { runId: "/route/runId", fromStep: "/state/fromStep" }],
        undo: ["runs.undo", { runId: "/route/runId" }, "Undo what this run changed?"],
        replay: ["runs.replay", { runId: "/route/runId", version: "/state/version" }],
      },
      empty: "This run is not available",
    }),
    screen("runs.my-runs", "home", "ui:MyRuns", {
      q: { runs: ["runs.list", { scope: "/state/scope", statuses: "/state/statuses" }, true] },
      a: { stop: ["runs.stop", { runId: "/state/runId" }] },
      empty: "Nothing is running",
    }),
  ],
});
