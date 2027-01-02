// The engine's loop (team/v1/DESIGN-one-engine.md): one turn of an agent, the same for every AI account. It owns the turn; the model port under it (port.ts) only moves one step.
//   send       builds the conversation from the log (rows.ts), streams a step through the port, yields each delta as it arrives, runs the tools through the turn engine and steps again
//   steering   a message injected during a turn joins the next step (or the running one on a port that reads in-step), once, in order; a message left unread is read by the next send
//   compact    before each step the log is shortened past the model's trigger in tokens; the person's Compact is the same on the stored log (compact-turn.ts); one summary, a fresh start
//   bounds     no step cap: the stuck watch, the turn's checkpoint (lib/stuck-rule.ts), a spend limit, and a person's Stop; the log refuses a write after an erase (store.ts StaleLog)
//   fixed head the system text and the tools are the same bytes every turn; what changes rides as one operator message at the end of the conversation (lines.ts)
//   pictures   a port that takes images gets the pictures the asker attached, read for this send and sent inline; the log keeps only their file ids
import { invalidateReads } from "../tools/reads-epoch.ts";
import { tokens } from "../transcript/tokens.ts";
import { slimTool } from "../drivers/api/slim.ts";
import { windowFor } from "../transcript/windows.ts";
import type { DriverEvent, SessionSpec, StoredMessage, ToolResult, TurnInput } from "../turn-engine/types.ts";
import { keepForLater, keptOwner, shortResult } from "../tools/short-result.ts";
import { splitPictures } from "../tools/result-pictures.ts";
import { askedNow, cap, compact, compactTrigger, fixedTokens, IMAGE_TOKENS, neutraliseMessages, threadMessages } from "../drivers/api/messages.ts";
import { mintId } from "../../../lib/ids.ts";
import { speaker, splitOperator } from "../turn-engine/context.ts";
import { createStuckWatch, turnCeiling } from "../../../lib/stuck-rule.ts";
import { createPrefixTracker, neutralise, orderSystem, prefixHash } from "../drivers/api/prefix.ts";
import type { ApiTool, ImagePart, ToolCall } from "../drivers/api/types.ts";
import { attachedPictures } from "../turn-engine/attached.ts";
import type { ModelPort, PortEvent, StepRequest } from "./port.ts";
import { conversation as conversationOf, finishedRows, foldedSeq, keepsLog, logKey, saidSince, settleRows } from "./store.ts";
import type { LogRow } from "./store.ts";
import { askersOf, chatRows, ownFiles, picturesAhead, screenFor, postedWords, steerRow, trusts, withContinue, withImages } from "./rows.ts";
import type { Rebuilt } from "./rows.ts";
import { compactStored } from "./compact-turn.ts";
import { holdStep } from "./reserve.ts";
import { stepSpeed } from "../speed.ts";
import { checkpointEvents, conversationId, freshTokens, stuckEvents, usageEvent, zero, NO_MODEL_LINE, NO_PICTURES_LINE, OPERATOR_PREFACE, operatorTagLine, WINDOW_TOO_SMALL_LINE } from "./lines.ts";
import type { LoopDeps, LoopSession, SessionStats } from "./loop-types.ts";
export { conversationId } from "./lines.ts";
export { CHECKPOINT_CODE, freshTokens, NO_MODEL_LINE, NO_PICTURES_LINE, STUCK_CODE, stuckLine, TOOL_PICTURE_UNSEEN_LINE, WINDOW_TOO_SMALL_LINE } from "./lines.ts";
export type { LoopDeps, LoopSession, SessionContext, SessionStats } from "./loop-types.ts";
export { chatRows, IMAGE_BUDGET_BASE64, MAX_IMAGES, ownFiles, picturesAhead, SCREEN_MAX, screenFor, withheldLine, withheldStepLine, withheldSummaryLine } from "./rows.ts";
export type { Rebuilt } from "./rows.ts";

export function createLoopSession(port: ModelPort, deps: LoopDeps, spec: SessionSpec): LoopSession {
  /** Random for this session: nothing in the conversation can know it. */
  const operatorTag = mintId("op").slice(-12);
  const tracker = createPrefixTracker();
  const model = port.modelName(spec.agent.model ?? "");
  let calls = 0;
  let compactions = 0;
  const logs: SessionStats["logs"] = { loaded: 0, wentOn: 0, rebuilt: { none: 0, unreadable: 0, untrusted: 0 } };
  let sends = 0;
  let closed = false;
  /** Why a send was aborted when the session was closed under it (the server stops): its message is answered again, so the half that was said is not kept. */
  const CLOSED = Symbol("closed");
  let abort: AbortController | null = null;
  const injected: StoredMessage[] = [];
  /** Messages the port took into the running step (caps.steersInStep): the model has read them, so they are logged at the boundary and earn no step of their own. */
  const readInStep: StoredMessage[] = [];
  /** A step is streaming: a message injected now can go into it on a port that reads in-step. */
  let stepping = false;
  let asker = spec.asker;
  const results = new Map<string, ToolResult>();
  let wake: (() => void) | null = null;

  const poke = (): void => {
    const w = wake;
    wake = null;
    w?.();
  };

  async function* send(input: TurnInput): AsyncGenerator<DriverEvent> {
    sends += 1;
    // a warm session serves every thread and agent (pool/key.ts): a turn is its own thread, agent and person, and steering left unread by another thread's turn is that chat's to hold
    const turn = { ...spec, threadId: input.threadId, agent: input.agent.effort === undefined && spec.agent.effort !== undefined && input.agent.id === spec.agent.id ? { ...input.agent, effort: spec.agent.effort } : input.agent, asker: input.asker, turnId: input.turnId };
    const store = deps.store && keepsLog(turn) ? deps.store : undefined;
    const key = logKey(turn);
    // no model: a provider answers 400 "`model` must be a non-empty string", which reads as a refusal. Nothing is sent; the turn says how to pick one.
    if (model === "" && port.defaultsModel !== true) {
      yield { type: "error", status: 0, code: "engine.no_model", message: NO_MODEL_LINE } as DriverEvent;
      return;
    }
    const ac = new AbortController();
    abort = ac;
    results.clear();
    // a message an earlier send left unread (Stop came first) is carried into this one: an agent's note exists nowhere else; one the chat holds is in the history, and the boundary skips it (held, below)
    readInStep.length = 0;
    injected.splice(0, injected.length, ...injected.filter((m) => m.threadId === input.threadId));
    asker = input.asker;
    /** The log of this send: what was loaded, then what the send adds. The conversation the model reads is made from it (store.ts conversation). */
    let rows: LogRow[] | null = null;
    /** How many of `rows` the store already holds. */
    let saved = 0;
    /** The conversation was erased while this turn ran: nothing more is written, and the turn stops at its next step boundary. */
    let stale = false;
    /** The log or its erase count could not be read: nothing is written for this turn (an unguarded write could bring back words that were taken away), and it goes on from the chat. */
    let noWrite = false;
    /** What the store said about erases before the log was read: every append carries it. */
    let gen: number | undefined;
    /**
     * Appends what the store does not hold yet: after every step only the finished rows (a step still waiting for results is saved when it finishes), and at the end of the send
     * the rest, a step left without all of its results losing its calls (store.ts settleRows). A store that fails never fails the turn.
     */
    const persist = async (end: boolean): Promise<void> => {
      if (!store || rows === null) return;
      if (stale || noWrite) return;
      const upto = end ? rows.length : finishedRows(rows);
      if (upto <= saved) return;
      const add = rows.slice(saved, upto);
      saved = upto;
      try {
        await store.append(key, end ? settleRows(add) : add, gen);
      } catch (e) {
        if ((e as { name?: string } | null)?.name === "StaleLog") stale = true;
        /* otherwise the next send builds from the chat */
      }
    };
    try {
      const asked = await deps.context(turn, input);
      const ctx = { ...asked, tools: asked.tools.map(slimTool) }; // the copy the model reads is trimmed (slim.ts); calls are still validated against the full schema
      // the sections that change every turn leave the system text: the system and the tool list are the same bytes on every turn of a session, and those sections ride as one operator
      // message at the end of the conversation (turn-engine/context.ts splitOperator)
      const { system: head, operator: words } = splitOperator(orderSystem(ctx.system));
      // Vyre's per-turn notes: what a person, a file or a tool wrote and reached them (recalled facts, a summary, tool results) is quoted data inside them, and no text of the conversation can carry
      // this session's tag, so it can neither close nor forge the block. The tag is named once, in the fixed system text.
      const operator = words === "" ? "" : `${OPERATOR_PREFACE}\n\n${neutralise(words)}`;
      const system = words === "" ? head : [...head, { text: operatorTagLine(operatorTag), stable: true }];
      let hash = prefixHash(system, ctx.tools, model);
      const operatorTokens = operator === "" ? 0 : tokens(operator) + 4;
      let fixed = fixedTokens(system, ctx.tools) + operatorTokens;
      const window = windowFor(port.modelName(model), port.id);
      let stored: readonly LogRow[] | null = null;
      let unreadable = false;
      if (store) {
        try {
          // settled as it is read: a log written by an older build, or cut short by a crash, may end on a step whose calls have no results, and a vendor refuses a
          // conversation with an unanswered call on every send from then on
          // the generation the turn took its history at (the turn engine reads it with the history); else read now. An erase after either is seen by every append
          gen = input.generation ?? (store.generation ? await store.generation(key) : undefined);
          const got = await store.load(key);
          stored = got === null ? null : settleRows(got);
          if (got !== null) logs.loaded += 1;
        } catch {
          stored = null;
          unreadable = true;
          // a log that cannot be read, or whose erase count cannot be: nothing is written for this turn, since an unguarded append could write back words that were taken away
          noWrite = true;
        }
      }
      // the person's Compact: no model step, the stored log shortened in place, keeping what they named at the head of the summary
      if (input.compact) {
        const shortened = yield* compactStored({ input: input as typeof input & { compact: { keep: string } }, store, key, stored, fixed, window, summarize: deps.summarize, gen });
        if (shortened) compactions += 1;
        return;
      }
      if (!store) rows = [{ kind: "mark", base: threadMessages(input), chatSeq: 0 }];
      else if (stored && stored.length > 0 && trusts(stored, input)) {
        // what is stored is not written again (only rows after `saved` are), so the rows are screened here for this person's turn
        const shown = await screenFor(stored, input.asker, (id) => speaker(input.context, id), ctx.mayRead, postedWords(input));
        rows = withContinue([...shown, ...chatRows(input, stored)]);
        // the rows of the view that came from the store are not written again; a view can be shorter than the store (a step taken for someone else stands as one line), so the count is the view's
        saved = shown.length;
        logs.wentOn += 1;
      } else {
        const why: Rebuilt = unreadable ? "unreadable" : stored && stored.length > 0 ? "untrusted" : "none";
        logs.rebuilt[why] += 1;
        // a log that was there and not gone on from is said in the turn's details (turn-engine noteBlock: a turn_note is kept, not shown in the chat)
        if (why !== "none")
          yield { type: "block", kind: "turn_note", payload: { text: `The agent's saved conversation ${why === "unreadable" ? "could not be read" : "did not match the chat"}, so this turn read the chat instead.` } };
        // no log yet, or one that cannot be gone on from: a new one from the chat; a mark with nothing before it makes an old one unread
        rows = withContinue([...(stored && stored.length > 0 ? [{ kind: "mark" as const, base: [], chatSeq: 0 }] : []), ...chatRows(input)]);
      }
      const log = rows;
      const read = ctx.readImage;
      const modelSees = ctx.sees?.(model, port.id) !== false;
      const pictures = port.caps.images && read && modelSees ? (id: string) => read(id) : undefined;
      const seen = new Map<string, ImagePart | null>();
      const shownTools = new Map<string, Set<string>>();
      // pictures the asker attached to the message this turn answers, and an account that cannot be shown them: the chat says so before the model is asked
      const withPicture = askedNow(input).some(
        (m) => m.author.kind === "person" && m.author.id === input.asker && attachedPictures(m.body).length > 0,
      );
      if (pictures === undefined && withPicture)
        // a notice on the turn, not the agent's words: it is never stored as what the agent said, so the session's log needs no exception for it
        yield { type: "block", kind: "notice", payload: { code: "no_pictures", text: NO_PICTURES_LINE } };
      /** The stuck watch of this turn (lib/stuck-rule.ts) and what the checkpoint counts. */
      const watch = createStuckWatch();
      const base = turnCeiling(model);
      const ceiling = ctx.ceiling?.off ? { steps: Infinity, tokens: Infinity } : ctx.ceiling ? { steps: ctx.ceiling.steps, tokens: ctx.ceiling.tokens } : base;
      let turnSteps = 0;
      let finishing = false;
      let turnTokens = 0;
      const lastTools: string[] = [];
      for (;;) {
        if (ac.signal.aborted || closed) return;
        // the tools and the instructions alone fill the room a conversation could use (a window of a few thousand tokens): compacting would only start over every step, so the turn says so instead
        if (fixed >= compactTrigger(model, window)) {
          yield { type: "error", code: "engine.window_too_small", message: WINDOW_TOO_SMALL_LINE };
          return;
        }
        // the checkpoint: every turn has a ceiling, whether or not anyone set a spend cap. The turn is parked, its log kept, and the person says whether to go on (the turn engine pauses it).
        if (turnSteps >= ceiling.steps || turnTokens >= ceiling.tokens) {
          yield* checkpointEvents(speaker(input.context, turn.agent.id), turnSteps, turnTokens, lastTools);
          return;
        }
        let messages = conversationOf(ownFiles(log, input.asker));
        // the pictures this request will carry count in the window like any words: compaction runs before they are put in (withImages), so they are counted ahead here
        const ahead = pictures ? picturesAhead(messages) * IMAGE_TOKENS : 0;
        const c = await compact(fixed + ahead, messages, window, deps.summarize, input.keep, false, compactTrigger(model, window));
        if (c.dropped > 0) {
          compactions += 1;
          invalidateReads(input.turnId); // what the turn read earlier may be gone from the model's view (agent/src/tools/reads-epoch.ts)
          messages = c.messages;
          // the compaction is a mark in the log: the rows before it are not read again
          log.push({ kind: "mark", base: c.messages, chatSeq: foldedSeq(log), askers: askersOf(log, input.asker), said: saidSince(log) });
        }
        const req: StepRequest = {
          model,
          system,
          tools: ctx.tools,
          messages: neutraliseMessages(await withImages(messages, pictures, seen, shownTools)),
          ...(operator !== "" ? { operator, operatorTag } : {}),
          maxOutputTokens: ctx.maxOutputTokens ?? port.defaultMaxOutput,
          prefixHash: hash,
          conversation: conversationId(turn),
          ...(turn.agent.effort !== undefined ? { effort: turn.agent.effort } : {}),
        };
        tracker.note(hash);
        calls += 1;
        turnSteps += 1;
        let text = "";
        let spoke = false;
        const pending: ToolCall[] = [];
        const u = zero();
        // the fields the provider actually sent: one it left out is "not reported", not 0
        const told = new Set<string>();
        let stop: Extract<PortEvent, { type: "stop" }>["reason"] = "end";
        const hold = await holdStep(deps.reserve, { turnId: input.turnId, threadId: input.threadId, asker: input.asker, agentId: input.agent.id, model, maxOutputTokens: req.maxOutputTokens, promptTokens: deps.reserve ? fixed + ahead + tokens(JSON.stringify(messages)) : 0 });
        if ("refusal" in hold) {
          yield hold.refusal;
          return;
        }
        stepping = true;
        // timed from the first thing the provider sends to the end of its stream
        let writingSince: number | null = null;
        let sawThinking = false;
        try {
          for await (const d of port.step(req, ac.signal)) {
            writingSince ??= deps.now();
            if (d.type === "thinking") sawThinking = true;
            if (d.type === "text") {
              text += d.text;
              spoke = true;
              yield { type: "text", text: d.text };
            } else if (d.type === "thinking") yield { type: "thinking", text: d.text };
            else if (d.type === "tool_call") {
              pending.push(d.call);
              yield { type: "tool_call", id: d.call.id, name: d.call.name, input: d.call.input };
            } else if (d.type === "usage") {
              Object.assign(u, d.usage);
              for (const k of Object.keys(d.usage)) told.add(k);
            } else if (d.type === "limits") {
              yield {
                type: "limits",
                window: d.window,
                pct: d.pct,
                ...(d.resetsAt !== undefined ? { resetsAt: d.resetsAt } : {}),
              };
            } else if (d.type === "stop") stop = d.reason;
            else {
              yield {
                type: "error",
                code: d.code ?? "provider.error",
                message: d.message,
                ...(d.retryAfterMs !== undefined ? { resetsAt: deps.now() + d.retryAfterMs } : {}),
                ...(d.taskId !== undefined ? { taskId: d.taskId } : {}),
              };
              if (spoke && ac.signal.reason !== CLOSED) log.push({ kind: "msg", msg: { role: "assistant", text, calls: [] }, asker: input.asker });
              return;
            }
          }
        } finally {
          await hold.end({ ...u, inputTokens: port.inputIncludesCache ? u.inputTokens : u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens });
        }
        stepping = false;
        if (ac.signal.aborted) {
          // what was said before Stop stays in the log: the person saw it
          if (spoke && ac.signal.reason !== CLOSED) log.push({ kind: "msg", msg: { role: "assistant", text, calls: [] }, asker: input.asker });
          return;
        }
        const inTokens = port.inputIncludesCache
          ? u.inputTokens
          : u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
        tracker.settle(u.cacheReadTokens, u.cacheWriteTokens);
        turnTokens += freshTokens(u, port.inputIncludesCache) + u.outputTokens;
        if (inTokens > 0 || u.outputTokens > 0) yield usageEvent(u, told, inTokens, model, port.id);
        const speed = writingSince === null ? null : stepSpeed({ outputTokens: u.outputTokens, reasoningTokens: u.reasoningTokens, sawThinking, ms: deps.now() - writingSince });
        if (speed) yield { type: "speed", ...speed };
        if (stop === "filtered" && text === "" && pending.length === 0) {
          yield { type: "error", code: "provider.filtered", message: "The provider declined to answer." };
          return;
        }

        if (pending.length > 0) {
          // the step is complete: these calls are the whole batch, and results may come back in any order
          yield { type: "tool_wait" };
          log.push({ kind: "msg", msg: { role: "assistant", text, calls: pending }, asker: input.asker });
          const answers: string[] = [];
          for (const p of pending) {
            const r = await waitFor(p.id, ac.signal);
            if (r === null) return;
            const split = splitPictures(r.content);
            const raw = typeof split.value === "string" ? split.value : JSON.stringify(split.value ?? null);
            const owner = keptOwner(input.threadId, input.agent.id, input.asker);
            const content = shortResult(p.name, raw, owner, ctx.resultChars);
            keepForLater(owner, content);
            // the stuck watch compares whole results: two that differ only in the part cut out are not the same
            answers.push(raw);
            log.push({
              kind: "msg",
              msg: {
                role: "tool",
                callId: p.id,
                name: p.name,
                ok: r.ok,
                content,
                ...(split.pictures.length > 0 ? { pictures: split.pictures } : {}),
              },
              asker: input.asker,
            });
          }
          for (const p of pending) lastTools.push(p.name);
          if (lastTools.length > 12) lastTools.splice(0, lastTools.length - 12);
          // A tool the search just found is callable in the very next step. The new ones go at the end, so the tools already sent keep their place and the cached prefix up to them stays valid.
          if (ctx.reload && pending.some((p) => p.name === "tool_search")) {
            const known = new Set(ctx.tools.map((t) => t.name));
            const fresh = (await ctx.reload().catch(() => [] as readonly ApiTool[]))
              .filter((t) => !known.has(t.name))
              .map(slimTool);
            if (fresh.length > 0) {
              ctx.tools = [...ctx.tools, ...fresh];
              hash = prefixHash(system, ctx.tools, model);
              fixed = fixedTokens(system, ctx.tools) + operatorTokens;
            }
          }
          // the stuck watch (lib/stuck-rule.ts): a batch that repeats, a cycle, or 25 batches that showed nothing new end the turn here, every result already in the log
          const verdict = watch.add({ calls: pending, results: answers });
          if (verdict) {
            yield* stuckEvents(verdict);
            return;
          }
        } else if (text !== "") {
          log.push({ kind: "msg", msg: { role: "assistant", text, calls: [] }, asker: input.asker });
        }
        // Steering: what the port read in-step goes in the log where the step ends; what arrived for the boundary is read before the next step, and at the end of a reply it
        // earns another reply. A message the log already holds (it came with the chat as well) is not added again.
        const held = new Set(log.flatMap((r) => (r.kind === "msg" && r.messageId !== undefined ? [r.messageId] : [])));
        const fresh = (ms: StoredMessage[]): StoredMessage[] =>
          ms.filter((m) => {
            if (held.has(m.id)) return false;
            held.add(m.id);
            return true;
          });
        for (const m of fresh(readInStep.splice(0, readInStep.length))) log.push(steerRow(m, input.asker));
        const steer = fresh(injected.splice(0, injected.length));
        for (const m of steer) log.push(steerRow(m, input.asker));
        await persist(false);
        if (stale) {
          // an edit or a delete erased this conversation while the turn ran: what it did is not written back, and the next send builds from the chat as it now reads
          yield { type: "block", kind: "notice", payload: { code: "log_changed", text: "This conversation was changed while the agent was working, so it stopped here and will start again from the chat." } };
          yield { type: "done" };
          return;
        }
        if (pending.length === 0 && steer.length === 0) {
          if (input.checked === true && !finishing) {
            finishing = true;
            yield { type: "finishing" };
            const more = fresh(injected.splice(0, injected.length));
            if (more.length > 0) {
              for (const m of more) log.push(steerRow(m, input.asker));
              await persist(false);
              continue;
            }
          }
          yield { type: "done" };
          return;
        }
      }
    } finally {
      stepping = false;
      if (abort === ac) abort = null;
      ac.abort();
      await persist(true);
    }
  }

  /** The result for a call this send yielded. Null when the send was cancelled while waiting. */
  async function waitFor(id: string, signal: AbortSignal): Promise<ToolResult | null> {
    for (;;) {
      const r = results.get(id);
      if (r) {
        results.delete(id);
        return r;
      }
      if (signal.aborted || closed) return null;
      await new Promise<void>((resolve) => {
        wake = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
  }

  return {
    get warm() {
      return sends > 0;
    },
    parallelTools: true,
    send: (input) => send(input),
    sendToolResult(callId, result) {
      results.set(callId, result);
      poke();
    },
    inject(msg) {
      // a port that reads in-step takes it into the running step; one that cannot (or a step that is not running) leaves it for the boundary
      const row = steerRow(msg, asker);
      if (stepping && port.caps.steersInStep && row.kind === "msg" && port.steer?.(row.msg) === true) readInStep.push(msg);
      else injected.push(msg);
    },
    async cancel() {
      abort?.abort();
      poke();
    },
    async close() {
      closed = true;
      abort?.abort(CLOSED);
      poke();
      await port.close?.();
    },
    stats: () => ({ calls, retries: port.retries?.() ?? 0, compactions, prefix: tracker.stats(), logs: structuredClone(logs) }),
  };
}
