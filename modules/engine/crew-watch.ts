// The crew's lifecycle (DESIGN-crew.md, step 2): what a teammate's turns do to its job, and the one result card that reaches the lead's chat when a teammate finishes. The bridge reports every turn start, end and
// the moment the reply is posted (StreamEvent); this reads those for the threads that are crew jobs and nothing else. A finished teammate has its leftovers committed, its branch summarised, and posts one
// message in the lead's chat, as itself and mentioning the lead, with a `crew_result` block. That message is the wake: the lead's turn starts from it the ordinary way, so nobody polls and nothing new is routed.
import { AI_PAUSED, GOAL_BUDGET, GOAL_BUDGET_BUSY } from "../../lib/words/failure.ts";
import { failedBody, oneLineTitle, parentBody, teammateBody } from "../../lib/helper-result.ts";
import { noteSteps } from "./helper-tests.ts";
import { hangOwn, noteOwn, settleOwn } from "./own-subagents.ts";
import type { Db } from "./projections.ts";
import type { EngineHostSeam } from "./runtime.ts";
import { commitLeftovers, summarize } from "./crew-git.ts";
import type { CrewSummary } from "./crew-git.ts";
import type { StreamEvent } from "./handlers/bridge.ts";
import { ensure } from "./projections.ts";
import { workFolder } from "./sandbox.ts";
import { agentDisplay } from "./agent-names.ts";
import { createSubNodes } from "./sub-nodes.ts";
import { keepWord, rowOfTurn } from "./word.ts";
import { handedBack, type HandedThread } from "./handoff-back.ts";
import type { InTurn } from "./word.ts";

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** The reply text a card quotes: the last thing the teammate said, short, framed as the teammate's own words (lib/helper-result.ts teammateBody). */
export function cardBody(o: {
  name: string;
  title: string;
  state: "done" | "failed";
  branch: string;
  summary?: CrewSummary;
  text?: string;
}): string {
  if (o.state === "failed")
    return teammateBody({
      name: o.name,
      title: o.title,
      state: "failed",
      ...(o.text ? { text: o.text } : {}),
      max: 600,
    });
  const s = o.summary;
  const work =
    s && (s.ahead > 0 || s.files.length > 0)
      ? `${s.ahead} commit${s.ahead === 1 ? "" : "s"}, ${s.files.length} file${s.files.length === 1 ? "" : "s"} on ${o.branch}.`
      : `no changes on ${o.branch}.`;
  return teammateBody({
    name: o.name,
    title: o.title,
    state: "done",
    work,
    ...(o.text ? { text: o.text } : {}),
    max: 1500,
  });
}

export function createCrewWatcher(o: {
  db: Db;
  host: Pick<EngineHostSeam, "call" | "log" | "dataDir" | "helperAs"> & Required<Pick<EngineHostSeam, "postAs">>;
  now: () => number;
  nodeFor?: (turnId: string) => string | undefined;
  nameOf?: (agentId: string) => Promise<string | undefined>;
  /** True: the helper is a swarm's (swarm.ts ended), which reports for all of them, so no line of its own is posted. */
  swarm?: (e: { threadId: string; parentThreadId: string; title: string; state: "done" | "failed" | "lost"; text: string; word?: InTurn | undefined }) => Promise<boolean>;
}): (e: StreamEvent) => void {
  const subNodes = createSubNodes({
    call: (cap, input, as) => o.host.call(cap, input, as),
    log: o.host.log,
    nodeFor: o.nodeFor,
    nameOf: o.nameOf,
  });
  const ended = new Map<string, "done" | "failed" | "cancelled" | "waiting" | "lost">();
  const askers = new Map<string, string>(); // turnId -> the person it ran for, kept from its start for the result of a helper
  const codes = new Map<string, string>(); // turnId -> why a failed turn failed, for work that was handed over
  const warn = (msg: string, attrs: Record<string, unknown>): void => o.host.log?.(msg, attrs);
  /** The person a turn ran for, from its record. */
  /** The turn that did the work: its result goes on being the word of whoever began it. */
  const inTurn = (threadId: string, agentId: string, turnId: string): InTurn | undefined => {
    const row = rowOfTurn(o.db, threadId, turnId);
    return row === undefined ? undefined : { threadId, agentId, row };
  };
  const askerOfTurn = (turnId: string): string | undefined => {
    try {
      return (
        str((o.db.all("SELECT asker FROM engine_turns WHERE turn_id = ?", turnId)[0] as Row | undefined)?.["asker"]) ||
        undefined
      );
    } catch {
      return undefined;
    }
  };

  /**
   * A helper's turn ended. Its answer goes to the chat that started it as the helper's own line, carrying a `helper` block that names the thread and how it ended. chat.post checks that block, and the engine then
   * wakes the lead, even when the lead is the helper's own agent, and bills the person the helper works for. Stopped or waiting on a person, it has nothing to report yet.
   */
  async function helperResult(e: Extract<StreamEvent, { kind: "final" }>): Promise<void> {
    // who the turn ran for: kept from its start, or, when the server restarted in the middle of it, read from the turn's record (the recovered turn has no start here)
    const asker = askers.get(e.turnId) ?? askerOfTurn(e.turnId);
    const state = ended.get(e.turnId) ?? "done";
    askers.delete(e.turnId);
    ended.delete(e.turnId);
    const code = codes.get(e.turnId);
    codes.delete(e.turnId);
    if (!asker || state === "waiting" || state === "cancelled") return;
    const th = (
      (await o.host.call("threads.get", { threadId: e.threadId }, asker)) as {
        thread?: HandedThread;
      }
    ).thread;
    // work one agent handed to another sits in a thread under the chat it came from (chat.handoff)
    if (th?.kind === "thread" && th.parentThreadId) {
      const source = th.parentThreadId;
      const keep = (m: { id: string; threadId: string }): void => keepWord(o.db, m, inTurn(e.threadId, e.agentId, e.turnId), o.now());
      return handedBack({ db: o.db, host: o.host, keep }, e, { state, code, asker }, { ...th, parentThreadId: source });
    }
    if (th?.kind !== "helper" || !th.parentThreadId) return;
    // a helper whose own helpers still work has nothing final to say: their reports wake it, and the turn after the last one reports
    if (state === "done") {
      const own = (await o.host.call("engine.helpers.status", { threadId: e.threadId }, asker).catch(() => ({ helpers: [] }))) as {
        helpers?: Array<{ state?: string }>;
      };
      const queued = o.db.all("SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' LIMIT 1", e.threadId).length > 0;
      if (own.helpers?.some((h) => h.state === "working" || h.state === "needs_you") || (own.helpers?.length && queued)) return;
    }
    let text = "";
    if (e.messageId) {
      try {
        text = str(
          (
            (await o.host.call("chat.message.get", { threadId: e.threadId, messageId: e.messageId }, asker)) as {
              message?: { body?: string };
            }
          ).message?.body,
        ).trim();
      } catch {
        /* the line goes without the words */
      }
    }
    const title = str(th.title);
    const word = inTurn(e.threadId, e.agentId, e.turnId);
    if (await o.swarm?.({ threadId: e.threadId, parentThreadId: th.parentThreadId, title, state, text, word })) return;
    // the server stopped under it: it may have done part of the work, so the lead hears that and decides, and the result is not "found"
    const body =
      state === "lost"
        ? `Helper "${oneLineTitle(title)}" was stopped when the server restarted. It may have done part of its work, so look at what is done before you start it again.`
        : state === "failed"
          ? failedBody(title, text)
          : parentBody(title, text, e.messageId ? { threadId: e.threadId, messageId: e.messageId } : undefined);
    const clientId = `msg_hlp${e.turnId.replace(/^trn_/, "")}`.replace(/[^a-z0-9_]/g, "");
    keepWord(o.db, { id: clientId, threadId: th.parentThreadId }, inTurn(e.threadId, e.agentId, e.turnId), o.now());
    await o.host.postAs(e.agentId, {
      actingFor: asker,
      threadId: th.parentThreadId,
      from: e.threadId,
      body: state === "lost" ? "A helper was stopped when the server restarted." : state === "failed" ? "A helper's job failed." : "A helper's job is done.",
      mentions: [],
      clientId,
      blocks: [
        {
          type: "helper",
          v: 1,
          data: {
            threadId: e.threadId,
            parentThreadId: th.parentThreadId,
            title,
            status: state === "done" ? "done" : "failed",
            agentId: e.agentId,
            path: [],
            words: body,
          },
        },
      ],
    });
  }

  async function finish(job: Row, turnId: string, state: "done" | "failed", messageId: string | null): Promise<void> {
    const asker = str(job["asker"]);
    const thread = str(job["thread_id"]);
    let summary: CrewSummary | undefined;
    const dataDir = o.host.dataDir;
    if (dataDir && state === "done") {
      const dir = workFolder(dataDir, asker, thread, str(job["agent_id"]));
      try {
        await commitLeftovers(dir, `Work in progress by ${str(job["agent_id"])}`);
        summary = await summarize(dir, str(job["base_branch"]));
      } catch (e) {
        warn("the teammate's branch could not be summarised", {
          jobId: str(job["job_id"]),
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    let text = "";
    if (messageId) {
      try {
        text = str(
          (
            (await o.host.call("chat.message.get", { threadId: thread, messageId }, asker)) as {
              message?: { body?: string };
            }
          ).message?.body,
        ).trim();
      } catch {
        /* the card goes without the words */
      }
    }
    const name = (await agentDisplay((cap, i) => o.host.call(cap, i, asker), str(job["agent_id"]))).name;
    const result = { text, ...(summary ? { summary } : {}) };
    o.db.run(
      "UPDATE engine_crew_job SET state = ?, ended_at = ?, result_json = ? WHERE job_id = ? AND state != 'merged'",
      state,
      o.now(),
      JSON.stringify(result),
      str(job["job_id"]),
    );
    let lead: string | undefined;
    try {
      lead = (
        (await o.host.call("threads.get", { threadId: str(job["lead_thread_id"]) }, asker)) as {
          thread?: { agents?: Array<{ agentId: string; mode: string }> };
        }
      ).thread?.agents?.find((a) => a.mode === "lead")?.agentId;
    } catch {
      /* no one to wake */
    }
    const data = {
      jobId: str(job["job_id"]),
      threadId: thread,
      agentId: str(job["agent_id"]),
      name,
      title: str(job["title"]),
      branch: str(job["branch"]),
      base: str(job["base_branch"]),
      state,
      ...(summary ? { commits: summary.commits, files: summary.files, ahead: summary.ahead } : {}),
      ...(text ? { text: cut(text, 4000) } : {}),
    };
    const clientId = `msg_crw${str(job["job_id"]).replace(/^crw_/, "")}${turnId.replace(/^trn_/, "")}`.replace(/[^a-z0-9_]/g, "");
    keepWord(o.db, { id: clientId, threadId: str(job["lead_thread_id"]) }, inTurn(thread, str(job["agent_id"]), turnId), o.now());
    await o.host.postAs(str(job["agent_id"]), {
      actingFor: asker,
      threadId: str(job["lead_thread_id"]),
      from: thread,
      body: state === "done" ? "A teammate's job is done." : "A teammate's job failed.",
      blocks: [{
        type: "crew_result",
        v: 1,
        data: { ...data, words: cardBody({ name, title: str(job["title"]), state, branch: str(job["branch"]), ...(summary ? { summary } : {}), text }) },
      }],
      mentions: lead ? [{ kind: "agent", id: lead }] : [],
      clientId,
    });
  }

  /** Only a helper's chat has notes waiting for it: every other chat starts a turn without a call that could only be refused (F41: one refused call on each turn of every chat). */
  async function isHelperChat(threadId: string, asker: string): Promise<boolean> {
    try {
      const t = (await o.host.call("threads.get", { threadId }, asker)) as { thread?: { kind?: string } };
      return t.thread?.kind === "helper";
    } catch {
      return false;
    }
  }

  async function handle(e: StreamEvent): Promise<void> {
    ensure(o.db);
    // the subagents of a command-line engine are nodes of the Run tree too (sub-nodes.ts); what they said and used goes to their record only
    if (e.kind === "step" || e.kind === "sub") {
      void subNodes.feed({ ...e, asker: askerOfTurn(e.turnId) ?? askers.get(e.turnId) ?? "" });
      if (e.kind === "sub") return;
    }
    // each step as it happens (the watcher is fed the raw stream, not the coalesced live line): a test run is read from its call, its command and its result
    if (e.kind === "step") {
      try {
        noteSteps(o.db, e.threadId, [e], o.now());
      } catch {
        /* the test state is best effort */
      }
      try {
        // the asker is the one the engine recorded for the turn (engine_turns.asker): the one source, which the chat's own askedBy is filled from
        noteOwn(o.db, { ...e, asker: askerOfTurn(e.turnId) ?? askers.get(e.turnId) ?? "" }, [e], o.now());
      } catch (err) {
        warn("a subagent step was not kept", {
          threadId: e.threadId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    // the reply was posted: the engine's own subagents of that turn hang under it
    if (e.kind === "final" && e.messageId) {
      try {
        hangOwn(o.db, e.turnId, e.messageId);
      } catch {
        /* the rows are best effort */
      }
    }
    // a turn that ends takes any subagent of its own that never returned with it
    if (e.kind === "end") {
      try {
        settleOwn(o.db, e.turnId, o.now());
      } catch {
        /* the rows are best effort */
      }
    }
    if (e.kind === "steps") {
      try {
        noteSteps(o.db, e.threadId, e.steps, o.now());
      } catch {
        /* the test state is best effort */
      }
      return;
    }
    if (e.kind === "start") askers.set(e.turnId, e.asker);
    const job = o.db.all("SELECT * FROM engine_crew_job WHERE thread_id = ?", e.threadId)[0] as Row | undefined;
    if (!job) {
      // a helper's agent starts a turn: the notes waiting for it are read now
      if (e.kind === "start" && (await isHelperChat(e.threadId, e.asker))) {
        try {
          await o.host.call("chat.helper.note_seen", { threadId: e.threadId }, e.asker);
        } catch {
          /* nothing waiting */
        }
      }
      if (e.kind === "end") ended.set(e.turnId, e.code === "host_lost" || e.code === "host_resumed" ? "lost" : e.state);
      if (e.kind === "end" && e.state === "failed" && e.code) codes.set(e.turnId, e.code);
      if (e.kind === "final") await helperResult(e);
      return;
    }
    if (e.kind === "final") askers.delete(e.turnId);
    if (e.kind === "start") {
      o.db.run(
        "UPDATE engine_crew_job SET state = 'working', ended_at = NULL WHERE job_id = ? AND state IN ('done', 'failed', 'stopped', 'waiting', 'lost', 'paused')",
        str(job["job_id"]),
      );
      return;
    }
    if (e.kind === "end") {
      ended.set(e.turnId, e.code === "host_lost" || e.code === "host_resumed" ? "lost" : e.state);
      // waiting for a full AI plan or for a goal's budget is not waiting for an answer in this chat: the job goes on by itself, so it stays working
      if (e.state === "waiting" && e.code !== "provider.rate_limited" && e.code !== GOAL_BUDGET && e.code !== GOAL_BUDGET_BUSY && e.code !== AI_PAUSED)
        o.db.run(
          "UPDATE engine_crew_job SET state = 'waiting' WHERE job_id = ? AND state = 'working'",
          str(job["job_id"]),
        );
      return;
    }
    if (e.kind !== "final") return;
    const state = ended.get(e.turnId) ?? "done";
    ended.delete(e.turnId);
    if (state === "waiting") return;
    // a pause stopped this turn on purpose (handlers/departures.ts) and the job already says paused
    if (state === "cancelled") {
      o.db.run(
        "UPDATE engine_crew_job SET state = 'stopped', ended_at = ? WHERE job_id = ? AND state IN ('working', 'waiting')",
        o.now(),
        str(job["job_id"]),
      );
      return;
    }
    // the server stopped under it: it may have done part of the work, so the lead is not woken and nothing runs again until a person presses Run again
    if (state === "lost") {
      o.db.run(
        "UPDATE engine_crew_job SET state = 'lost', ended_at = ? WHERE job_id = ? AND state IN ('working', 'waiting')",
        o.now(),
        str(job["job_id"]),
      );
      return;
    }
    await finish(job, e.turnId, state, e.messageId);
  }

  return (e) => {
    void handle(e).catch((err) =>
      warn("a crew teammate's turn could not be followed", {
        threadId: e.threadId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  };
}
