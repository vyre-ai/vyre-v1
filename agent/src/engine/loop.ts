// The engine's loop (team/v1/DESIGN-one-engine.md): one turn of an agent, the same for every AI account. It owns the turn; the model port under it (port.ts) only moves one step.
//
//   send       builds the conversation from the thread, streams one step through the port, yields each delta the moment it arrives, and when the model asks for tools yields the calls,
//              waits for sendToolResult, and steps again
//   steering   a message injected during a turn is the engine's, the same for every port: a port that reads in-step (caps.steersInStep) is handed it while the step runs and the
//              model reads it there; otherwise it joins the next step, and one that arrives with the last reply earns another step. Either way it is in the log once, in order,
//              and a message left unread when a send ends (Stop, an error) is read by the next send once, from the chat's history or, for an agent's note, from the queue
//   compact    before each step the log is shortened when it passes 80% of the model's window (drivers/api/messages.ts); the person's Compact (TurnInput.compact) is the same
//              compaction on the stored log, asked for, and writes the same mark. One path for both, on every port: the next step of any account reads from the mark
//   cancel     aborts the step in flight and releases any wait for a tool result; the generator ends without an error event
//   log        with a store, the session keeps its own log of every step (tool calls and results included) and appends each finished step to it, so the next send, in this
//              process or after a restart, goes on from it and adds only the chat messages that came after; without one it builds the conversation from the chat on every send
//   pictures   a port that takes images gets the pictures attached to the asker's own messages, read for this send and sent inline; the log keeps only their file ids
//   caching    the stable system blocks and the sorted tool list are hashed (drivers/api/prefix.ts); each step notes whether the prefix matched the one before
// Moved from drivers/api/session.ts, where it was the key route's own loop with the HTTP call inside it; the call is now the key port (ports/key.ts).
import { invalidateReads } from "../tools/reads-epoch.ts";
import { slimTool } from "../drivers/api/slim.ts";
import { windowFor } from "../transcript/windows.ts";
import type {
  DriverEvent,
  EngineSession,
  SessionSpec,
  StoredMessage,
  ToolResult,
  TurnInput,
} from "../turn-engine/types.ts";
import { sha256b64 } from "../../../kernel/src/seal/wire.ts";
import { cap, compact, fixedTokens, IMAGE_TOKENS, msgTokens, threadMessages } from "../drivers/api/messages.ts";
import { speaker } from "../turn-engine/context.ts";
import type { Summarize } from "../drivers/api/messages.ts";
import { createPrefixTracker, orderSystem, prefixHash } from "../drivers/api/prefix.ts";
import type { PrefixStats } from "../drivers/api/prefix.ts";
import type { ApiTool, ImagePart, Msg, SystemBlock, ToolCall, Usage } from "../drivers/api/types.ts";
import { attachedFiles, attachedPictures } from "../turn-engine/attached.ts";
import type { ModelPort, PortEvent, StepRequest } from "./port.ts";
import { conversation as conversationOf, finishedRows, foldedSeq, keepsLog, logKey, postedIn, saidSince, settleRows } from "./store.ts";
import type { LogRow, SessionStore } from "./store.ts";

export interface SessionContext {
  system: SystemBlock[];
  tools: ApiTool[];
  maxOutputTokens?: number;
  /** The tool set as it stands now. Read again after a step that ran tool_search: what the search loaded is callable in the next step of the same turn. */
  reload?(): Promise<readonly ApiTool[]>;
  /** A file attached to the asker's own message, read as the asker: the picture, or null when it is not a picture the model can take (or cannot be read). */
  readImage?(fileId: string): Promise<ImagePart | null>;
  /** Whether the model can be shown pictures, as the models catalog knows it: false keeps them as their lines; undefined (a model it does not know) sends them. */
  sees?(model: string, provider: string): boolean | undefined;
  /**
   * Whether the person this turn runs for may read what this call read: the access question only, asked now as them (tools/call.ts mayRead, Invoke.decide). The read is never
   * made again: nothing reaches an outside service and no audit row is written. A tool result another person's turn put in a shared log is shown to the model only when this
   * says yes. Absent: no such result is shown.
   */
  mayRead?(name: string, input: unknown): Promise<boolean>;
}

export interface LoopDeps {
  context(spec: SessionSpec, input: TurnInput): SessionContext | Promise<SessionContext>;
  summarize?: Summarize;
  /** Model steps in one send. Default 40. */
  maxSteps?: number;
  /** Epoch ms, for a limit refusal's reset time. */
  now(): number;
  /** Where the session's log is kept (store.ts). Absent: the conversation is built from the chat on every send. */
  store?: SessionStore;
}

export interface SessionStats {
  calls: number;
  retries: number;
  compactions: number;
  prefix: PrefixStats;
  /** The session's own log, counted per send: logs loaded, gone on from, and rebuilt from the chat with the reason. A slice that rebuilds every time shows here, not silently. */
  logs: { loaded: number; wentOn: number; rebuilt: Record<Rebuilt, number> };
}

export interface LoopSession extends EngineSession {
  stats(): SessionStats;
}

const MAX_STEPS = 40;
/** The most pictures one request carries: the newest ones. Older ones stay as their attachment lines, which the model can open with the files tool. */
export const MAX_IMAGES = 20;

/** How many pictures a request built from these messages will carry at most: the asker's own attachment lines that name a picture, newest first, up to MAX_IMAGES. */
export function picturesAhead(messages: readonly Msg[]): number {
  let n = 0;
  for (let i = messages.length - 1; i >= 0 && n < MAX_IMAGES; i--) {
    const m = messages[i];
    if (!m || m.role !== "user" || !m.files || m.files.length === 0) continue;
    const named = new Set(attachedPictures(m.text));
    for (const id of m.files) if (named.has(id) && n < MAX_IMAGES) n += 1;
  }
  return n;
}

/**
 * The base64 bytes of pictures one request may carry in all. Each vendor caps the whole request, and the lowest cap sets this budget, with room left for the words:
 *   - Google Gemini: 20 MB in all, "Inline image data limits your total request size (text prompts, system instructions, and inline bytes) to 20MB."
 *     https://aistudio.google.com/docs/image-understanding (read 12 Dec 2026)
 *   - Anthropic: 128 MB a request ("Messages, Token Counting | 128 MB", over it a 413 request_too_large) and 10 MB of base64 a picture.
 *     https://platform.claude.com/docs/en/api/overview and https://platform.claude.com/docs/en/build-with-claude/vision (read 12 Dec 2026)
 *   - OpenAI: "Up to 512 MB total payload per request". https://developers.openai.com/api/docs/guides/images-vision (read 12 Dec 2026)
 * 12 MB of pictures leaves 8 MB of Gemini's 20 MB for the system, the tools and the conversation.
 */
export const IMAGE_BUDGET_BASE64 = 12 * 1024 * 1024;

/**
 * The log with its pictures put in, for one request: the newest files that read back as pictures, at most MAX_IMAGES and at most IMAGE_BUDGET_BASE64 in all. The first picture
 * that would go past the budget, and every older one, stays as its attachment line. `seen` keeps what was read this send, so a picture is read once however many steps the turn takes.
 */
async function withImages(
  messages: readonly Msg[],
  read: (fileId: string) => Promise<ImagePart | null>,
  seen: Map<string, ImagePart | null>,
): Promise<Msg[]> {
  const out = [...messages];
  let left = MAX_IMAGES;
  let bytes = IMAGE_BUDGET_BASE64;
  for (let i = out.length - 1; i >= 0 && left > 0 && bytes > 0; i--) {
    const m = out[i];
    if (!m || m.role !== "user" || !m.files || m.files.length === 0) continue;
    const images: ImagePart[] = [];
    for (const id of m.files) {
      if (left === 0 || bytes <= 0) break;
      if (!seen.has(id)) seen.set(id, await read(id).catch(() => null));
      const img = seen.get(id);
      if (!img) continue;
      if (img.data.length > bytes) {
        bytes = 0; // past the budget: this picture and every older one go as their lines
        break;
      }
      images.push(img);
      left -= 1;
      bytes -= img.data.length;
    }
    if (images.length > 0) out[i] = { ...m, images };
  }
  return out;
}

/**
 * The rows as one person's send may read their files: a row keeps its files only when they came from that person's own message (`filesOf`). The rule that writes a row's
 * files (chatRows, steerRow) is applied again here when they are read, because the person a log was written for is not always the person a later send runs for: one log per
 * chat and agent (option A) is read by everyone in the chat. Words are not touched: the chat shows them to everyone.
 */
export function ownFiles(rows: readonly LogRow[], asker: string): LogRow[] {
  return rows.map((r) => {
    if (r.kind !== "msg" || r.msg.role !== "user" || !r.msg.files || r.filesOf === asker) return r;
    const { files: _files, ...msg } = r.msg;
    return { ...r, msg };
  });
}

/** Without any whitespace: a chat message and the words that made it are compared this way, since the reply may be put together with other spacing. */
const bare = (s: string): string => s.replace(/\s+/g, "");

/**
 * The chat's messages as log rows, one per message, read the way threadMessages reads them (drivers/api/messages.ts): the conversation these rows make is the one it builds. Each
 * row names its chat message, so an edit or a delete in the chat reaches it. With `afterSeq`, only the messages after it, and not the agent's own (its log holds its replies).
 */
export function chatRows(input: TurnInput, afterSeq?: number): LogRow[] {
  const self = input.agent.id;
  const all: StoredMessage[] = [...input.history];
  if (input.trigger && !all.some((r) => r.id === input.trigger?.id)) all.push(input.trigger);
  const others = new Set<string>();
  let anyAgent = false;
  for (const r of all) {
    if (r.author.kind === "agent" && r.author.id === self) continue;
    others.add(r.author.id);
    if (r.author.kind === "agent") anyAgent = true;
  }
  const named = others.size > 1 || anyAgent;
  const out: LogRow[] = [];
  for (const r of all) {
    const mine = r.author.kind === "agent" && r.author.id === self;
    if (r.body.trim() === "") continue;
    if (afterSeq !== undefined && (mine || r.threadSeq <= afterSeq)) continue;
    const prefix = !mine && named ? `${speaker(input.context, r.author.id)}: ` : "";
    // files go to the model only from the messages of the person the turn runs for (drivers/api/messages.ts threadMessages)
    const files = !mine && r.author.kind === "person" && r.author.id === input.asker ? attachedFiles(r.body) : [];
    out.push({
      kind: "msg",
      msg: mine
        ? { role: "assistant", text: r.body, calls: [] }
        : { role: "user", text: `${prefix}${r.body}`, ...(files.length > 0 ? { files } : {}) },
      messageId: r.id,
      chatSeq: r.threadSeq,
      join: true,
      ...(prefix !== "" ? { prefix } : {}),
      ...(files.length > 0 ? { filesOf: input.asker } : {}),
    });
  }
  if (input.resumed) {
    const r = input.resumed;
    const body = typeof r.result.content === "string" ? r.result.content : JSON.stringify(r.result.content ?? null);
    out.push({
      kind: "msg",
      msg: {
        role: "user",
        text: `(tool ${r.toolName} ${r.approved ? "was approved" : "was declined"}; ${r.result.ok ? "result" : "error"}: ${cap(body)})`,
      },
      join: true,
    });
  }
  if (input.notice) out.push({ kind: "msg", msg: { role: "user", text: `(Vyre: ${input.notice})` }, join: true });
  return out;
}

/** A steering message as a log row: the person's own words bare, anyone else's with their id in front (the way the key route always wrote them), the asker's files with it. */
function steerRow(m: StoredMessage, asker: string): LogRow {
  const prefix = m.author.kind === "agent" || m.author.id !== asker ? `${m.author.id}: ` : "";
  const own = m.author.kind === "person" && m.author.id === asker;
  const files = own ? attachedFiles(m.body) : [];
  return {
    kind: "msg",
    msg: { role: "user", text: `${prefix}${m.body}`, ...(files.length > 0 ? { files } : {}) },
    messageId: m.id,
    chatSeq: m.threadSeq,
    ...(prefix !== "" ? { prefix } : {}),
    ...(files.length > 0 ? { filesOf: asker } : {}),
    asker,
  };
}

/** The line a result read for someone else stands as, for a person who may not read it. */
export const withheldLine = (name: string): string => `A result read for ${name}. Ask again to see it as you.`;

/** The head a compaction made from someone else's results stands as, for a person who may not see them. */
export const withheldSummaryLine = (names: string): string =>
  `Earlier in this conversation (shortened while working for ${names}; that summary is not shown here, since it may hold what only they could read. Ask again for anything you need from it.)`;

/** How many tool results from other people's turns a load may ask about, newest first. Older ones stand as the line unasked, so a load costs the same however long the log. */
export const SCREEN_MAX = 50;

/**
 * The stored rows as this person's turn may be shown them (part 8 item 2, option A). Rows are only read here; what is written stays as it was, so another person's turn sees what
 * they may. A tool result from another person's turn stays when `mayRead` says this person may read what the call read, asked now (a change of access since the last turn
 * counts), and otherwise stands as one line. One question per distinct tool and target per load, and only for the newest SCREEN_MAX such results: older ones stand as the line
 * unasked, so a load costs the same however long the log. A summary made from someone else's results stands as one line, with its tool results as lines too.
 */
export async function screenFor(
  rows: readonly LogRow[],
  person: string,
  nameOf: (id: string) => string,
  mayRead: ((name: string, input: unknown) => Promise<boolean>) | undefined,
): Promise<LogRow[]> {
  const calls = new Map<string, { name: string; input: unknown }>();
  // one decision per distinct tool and target for this person, and only for the newest SCREEN_MAX results from other people's turns
  const asked = new Map<string, Promise<boolean>>();
  let foreign = 0;
  for (const r of rows) if (r.kind === "msg" && r.msg.role === "tool" && r.asker !== undefined && r.asker !== person) foreign += 1;
  let seenForeign = 0;
  const out: LogRow[] = [];
  for (const r of rows) {
    if (r.kind === "mark") {
      const others = (r.askers ?? []).filter((a) => a !== person);
      if (others.length === 0) {
        out.push(r);
        continue;
      }
      const base: Msg[] = [{ role: "user", text: withheldSummaryLine(others.map(nameOf).join(" and ")) }];
      for (const m of r.base.slice(1))
        base.push(m.role === "tool" ? { ...m, content: withheldLine(others.map(nameOf).join(" or ")) } : m);
      out.push({ ...r, base, withheld: true });
      continue;
    }
    const m = r.msg;
    if (m.role === "assistant") for (const c of m.calls) calls.set(c.id, { name: c.name, input: c.input });
    if (m.role !== "tool" || r.asker === undefined || r.asker === person) {
      out.push(r);
      continue;
    }
    seenForeign += 1;
    const call = calls.get(m.callId);
    let ok = false;
    if (call !== undefined && mayRead !== undefined && foreign - seenForeign < SCREEN_MAX) {
      const key = `${call.name}\u0000${stableJson(call.input)}`;
      let p = asked.get(key);
      if (p === undefined) {
        p = mayRead(call.name, call.input).catch(() => false);
        asked.set(key, p);
      }
      ok = await p;
    }
    out.push(ok ? r : { ...r, msg: { ...m, content: withheldLine(nameOf(r.asker)) }, withheld: true });
  }
  return out;
}

/** JSON with object keys in order, so the same target asked twice is one key. */
function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}

/** Whose tool results a compaction of these rows is made from: the askers of the results shown, and those of a summary shown whole. */
function askersOf(rows: readonly LogRow[], person: string): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.kind === "mark") {
      out.clear();
      if (!r.withheld) for (const a of r.askers ?? []) out.add(a);
      continue;
    }
    if (r.msg.role === "tool" && !r.withheld) out.add(r.asker ?? person);
  }
  return [...out];
}

/** "(continue)" when the conversation would not end with the person: every provider wants the last word to be the user's. */
function withContinue(rows: LogRow[]): LogRow[] {
  const last = conversationOf(rows).at(-1);
  if (!last || last.role !== "user") rows.push({ kind: "msg", msg: { role: "user", text: "(continue)" }, join: true });
  return rows;
}

/**
 * Whether the stored rows can be gone on from: every one of the agent's own chat messages after the last one they fold in was said through them. Not so after a turn on another
 * route, or one the log lost to a crash: then the conversation is built from the chat as before.
 */
function trusts(rows: readonly LogRow[], input: TurnInput): boolean {
  const said = bare(saidSince(rows));
  // a message the agent posted with chat_post is in the log as a call's body, not as its words
  const posted = new Set(postedIn(rows).map(bare));
  const up = foldedSeq(rows);
  for (const r of [...input.history, ...(input.trigger ? [input.trigger] : [])])
    if (r.threadSeq > up && r.author.kind === "agent" && r.author.id === input.agent.id) {
      const b = bare(withoutPointers(r.body));
      if (b !== "" && !said.includes(b) && !posted.has(b)) return false;
    }
  return true;
}

/** A message without the lines the bridge adds after its words, "[Attached: brief.docx (file fil_1)]" and "[Linked: Rivera Holdings (record rec_2)]" (bridge.ts pointers): the agent never said them. */
function withoutPointers(body: string): string {
  return body.replace(/(\n\[(Attached|Linked): [^\n]*\])+\s*$/, "");
}

/** Why a send did not go on from a stored log: none yet, one that could not be read, or one that does not explain the agent's messages in the chat (trusts). */
export type Rebuilt = "none" | "unreadable" | "untrusted";

const zero = (): Usage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

/**
 * A stable id of the conversation: the same for every turn of one agent in one chat (thread ids are unique in the Space), so a provider that keys its cache or its session on it
 * (OpenCode Go's x-opencode-session) sees one conversation. A one-shot job (memory learning, upkeep: a `oneshot_` thread per call) gets one id per job kind and person.
 */
export function conversationId(spec: Pick<SessionSpec, "threadId" | "agent" | "asker">): string {
  const where = spec.threadId.startsWith("oneshot_")
    ? `oneshot|${spec.agent.id}|${spec.asker}`
    : `${spec.threadId}|${spec.agent.id}`;
  return `vyre-${sha256b64(where).slice(0, 32)}`;
}

/** Said before anything is sent when the person attached pictures and this account cannot show them to the model: the pictures go as their names only. */
export const NO_PICTURES_LINE =
  "The model on this chat cannot be shown pictures, so it reads only the names of the pictures attached. To have them looked at, pick a model that can see them in the chat's model menu.";

export const NO_MODEL_LINE =
  "No model is set for this chat. Pick one in the chat's model menu, or set the agent's model in its settings.";

export function createLoopSession(port: ModelPort, deps: LoopDeps, spec: SessionSpec): LoopSession {
  const tracker = createPrefixTracker();
  const model = port.modelName(spec.agent.model ?? "");
  const conversation = conversationId(spec);
  const store = deps.store && keepsLog(spec) ? deps.store : undefined;
  const key = logKey(spec);
  let calls = 0;
  let compactions = 0;
  const logs: SessionStats["logs"] = { loaded: 0, wentOn: 0, rebuilt: { none: 0, unreadable: 0, untrusted: 0 } };
  let sends = 0;
  let closed = false;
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
    // no model: a provider answers 400 "`model` must be a non-empty string", which reads as a refusal. Nothing is sent; the turn says how to pick one.
    if (model === "" && port.defaultsModel !== true) {
      yield { type: "error", status: 0, code: "engine.no_model", message: NO_MODEL_LINE } as DriverEvent;
      return;
    }
    const ac = new AbortController();
    abort = ac;
    results.clear();
    // a message an earlier send left unread (Stop came first) is carried into this one, as before: an agent's note exists nowhere else. One the chat holds as well is in
    // this send's history already, and the boundary skips it (held, below)
    readInStep.length = 0;
    asker = input.asker;
    /** The log of this send: what was loaded, then what the send adds. The conversation the model reads is made from it (store.ts conversation). */
    let rows: LogRow[] | null = null;
    /** How many of `rows` the store already holds. */
    let saved = 0;
    /**
     * Appends what the store does not hold yet: after every step only the finished rows (a step still waiting for results is saved when it finishes), and at the end of the send
     * the rest, a step left without all of its results losing its calls (store.ts settleRows). A store that fails never fails the turn.
     */
    const persist = async (end: boolean): Promise<void> => {
      if (!store || rows === null) return;
      const upto = end ? rows.length : finishedRows(rows);
      if (upto <= saved) return;
      const add = rows.slice(saved, upto);
      saved = upto;
      try {
        await store.append(key, end ? settleRows(add) : add);
      } catch {
        /* the next send builds from the chat */
      }
    };
    try {
      const asked = await deps.context(spec, input);
      const ctx = { ...asked, tools: asked.tools.map(slimTool) }; // the copy the model reads is trimmed (slim.ts); calls are still validated against the full schema
      const system = orderSystem(ctx.system);
      let hash = prefixHash(system, ctx.tools, model);
      let fixed = fixedTokens(system, ctx.tools);
      const window = windowFor(port.modelName(model), port.id);
      let stored: readonly LogRow[] | null = null;
      let unreadable = false;
      if (store) {
        try {
          // settled as it is read: a log written by an older build, or cut short by a crash, may end on a step whose calls have no results, and a vendor refuses a
          // conversation with an unanswered call on every send from then on
          const got = await store.load(key);
          stored = got === null ? null : settleRows(got);
          if (got !== null) logs.loaded += 1;
        } catch {
          stored = null;
          unreadable = true;
        }
      }
      // the person's Compact: no model step, the stored log shortened in place, keeping what they named at the head of the summary
      if (input.compact) {
        if (!store) {
          yield { type: "error", status: 0, code: "engine.compact_unsupported", message: "This chat keeps no log of its own to compact." } as DriverEvent;
          return;
        }
        // what to compact: the stored log and the chat after it, or, with no log or one that cannot be gone on from (every chat on its first day of this build, or after an
        // erase), the chat itself. The chat rows are written with the mark in one append, so the mark records which messages its summary was made from (cli-sessions.ts covered)
        const trusted = stored !== null && stored.length > 0 && trusts(stored, input);
        const fresh = trusted ? chatRows(input, foldedSeq(stored!)) : chatRows(input);
        const have = [...(trusted ? stored! : []), ...fresh];
        const messages = conversationOf(have);
        const c = messages.length === 0 ? null : await compact(fixed, messages, window, deps.summarize, input.compact.keep, true);
        if (c === null || c.dropped === 0) {
          yield { type: "error", status: 0, code: "engine.nothing_to_compact", message: "There is nothing in this chat to compact yet." } as DriverEvent;
          return;
        }
        const tokens = (ms: readonly Msg[]): number => ms.reduce((n, m) => n + msgTokens(m), fixed);
        try {
          // on a shared log the summary may hold what another person's turn read: the mark names whose results it was made from, so screenFor shows it to them only
          await store.append(key, [
            ...fresh,
            { kind: "mark", base: c.messages, chatSeq: foldedSeq(have), said: saidSince(have), askers: askersOf(have, input.asker) },
          ]);
        } catch {
          yield {
            type: "error",
            status: 0,
            code: "engine.compact_failed",
            message: "The chat could not be compacted: its saved conversation could not be written. Nothing changed; try again.",
          } as DriverEvent;
          return;
        }
        compactions += 1;
        invalidateReads(input.turnId);
        yield { type: "block", kind: "compacted", payload: { before: tokens(messages), after: tokens(c.messages) } };
        yield { type: "done" };
        return;
      }
      if (!store) rows = [{ kind: "mark", base: threadMessages(input), chatSeq: 0 }];
      else if (stored && stored.length > 0 && trusts(stored, input)) {
        // what is stored is not written again (only rows after `saved` are), so the rows are screened here for this person's turn
        const shown = await screenFor(stored, input.asker, (id) => speaker(input.context, id), ctx.mayRead);
        rows = withContinue([...shown, ...chatRows(input, foldedSeq(stored))]);
        saved = stored.length;
        logs.wentOn += 1;
      } else {
        const why: Rebuilt = unreadable ? "unreadable" : stored && stored.length > 0 ? "untrusted" : "none";
        logs.rebuilt[why] += 1;
        // a log that was there and not gone on from is said in the turn's details (turn-engine noteBlock: a turn_note is kept, not shown in the chat)
        if (why !== "none")
          yield {
            type: "block",
            kind: "turn_note",
            payload: {
              text:
                why === "unreadable"
                  ? "The agent's saved conversation could not be read, so this turn read the chat instead."
                  : "The agent's saved conversation did not match the chat, so this turn read the chat instead.",
            },
          };
        // no log yet, or one that cannot be gone on from: a new one from the chat; a mark with nothing before it makes an old one unread
        rows = withContinue([...(stored && stored.length > 0 ? [{ kind: "mark" as const, base: [], chatSeq: 0 }] : []), ...chatRows(input)]);
      }
      const log = rows;
      const read = ctx.readImage;
      const modelSees = ctx.sees?.(model, port.id) !== false;
      const pictures = port.caps.images && read && modelSees ? (id: string) => read(id) : undefined;
      const seen = new Map<string, ImagePart | null>();
      // pictures the asker attached to the message this turn answers, and an account that cannot be shown them: the chat says so before the model is asked
      const trig = input.trigger;
      if (
        pictures === undefined &&
        trig &&
        trig.author.kind === "person" &&
        trig.author.id === input.asker &&
        attachedPictures(trig.body).length > 0
      )
        // a notice on the turn, not the agent's words: it is never stored as what the agent said, so the session's log needs no exception for it
        yield { type: "block", kind: "notice", payload: { code: "no_pictures", text: NO_PICTURES_LINE } };
      const maxSteps = deps.maxSteps ?? MAX_STEPS;
      for (let step = 0; step < maxSteps; step++) {
        if (ac.signal.aborted || closed) return;
        let messages = conversationOf(ownFiles(log, input.asker));
        // the pictures this request will carry count in the window like any words: compaction runs before they are put in (withImages), so they are counted ahead here
        const ahead = pictures ? picturesAhead(messages) * IMAGE_TOKENS : 0;
        const c = await compact(fixed + ahead, messages, window, deps.summarize, input.keep);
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
          messages: pictures ? await withImages(messages, pictures, seen) : messages,
          maxOutputTokens: ctx.maxOutputTokens ?? port.defaultMaxOutput,
          prefixHash: hash,
          conversation,
          ...(spec.agent.effort !== undefined ? { effort: spec.agent.effort } : {}),
        };
        tracker.note(hash);
        calls += 1;
        let text = "";
        let spoke = false;
        const pending: ToolCall[] = [];
        const u = zero();
        // the fields the provider actually sent: one it left out is "not reported", not 0
        const told = new Set<string>();
        let stop: Extract<PortEvent, { type: "stop" }>["reason"] = "end";
        stepping = true;
        for await (const d of port.step(req, ac.signal)) {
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
            };
            if (spoke) log.push({ kind: "msg", msg: { role: "assistant", text, calls: [] }, asker: input.asker });
            return;
          }
        }
        stepping = false;
        if (ac.signal.aborted) {
          // what was said before Stop stays in the log: the person saw it
          if (spoke) log.push({ kind: "msg", msg: { role: "assistant", text, calls: [] }, asker: input.asker });
          return;
        }
        const inTokens = port.inputIncludesCache
          ? u.inputTokens
          : u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
        tracker.settle(u.cacheReadTokens, u.cacheWriteTokens);
        if (inTokens > 0 || u.outputTokens > 0) {
          yield {
            type: "usage",
            inputTokens: inTokens,
            outputTokens: u.outputTokens,
            contextTokens: inTokens,
            ...(told.has("cacheReadTokens") ? { cacheReadTokens: u.cacheReadTokens } : {}),
            ...(told.has("cacheWriteTokens") ? { cacheWriteTokens: u.cacheWriteTokens } : {}),
            ...(u.reasoningTokens !== undefined ? { reasoningTokens: u.reasoningTokens } : {}),
            ...(u.costUsd !== undefined ? { costUsd: u.costUsd } : {}),
            // a request that named no model ran on the provider's default: its label is the model the provider reported, else the provider's name, never blank
            ...(model === "" ? { model: u.model ?? port.id } : {}),
          };
        }
        if (stop === "filtered" && text === "" && pending.length === 0) {
          yield { type: "error", code: "provider.filtered", message: "The provider declined to answer." };
          return;
        }

        if (pending.length > 0) {
          // the step is complete: these calls are the whole batch, and results may come back in any order
          yield { type: "tool_wait" };
          log.push({ kind: "msg", msg: { role: "assistant", text, calls: pending }, asker: input.asker });
          for (const p of pending) {
            const r = await waitFor(p.id, ac.signal);
            if (r === null) return;
            log.push({
              kind: "msg",
              msg: {
                role: "tool",
                callId: p.id,
                name: p.name,
                ok: r.ok,
                content: cap(typeof r.content === "string" ? r.content : JSON.stringify(r.content ?? null)),
              },
              asker: input.asker,
            });
          }
          // A tool the search just found is callable in the very next step. The new ones go at the end, so the tools already sent keep their place and the cached prefix up to them stays valid.
          if (ctx.reload && pending.some((p) => p.name === "tool_search")) {
            const known = new Set(ctx.tools.map((t) => t.name));
            const fresh = (await ctx.reload().catch(() => [] as readonly ApiTool[]))
              .filter((t) => !known.has(t.name))
              .map(slimTool);
            if (fresh.length > 0) {
              ctx.tools = [...ctx.tools, ...fresh];
              hash = prefixHash(system, ctx.tools, model);
              fixed = fixedTokens(system, ctx.tools);
            }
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
        if (pending.length === 0 && steer.length === 0) {
          yield { type: "done" };
          return;
        }
      }
      yield {
        type: "error",
        code: "engine.step_limit",
        message: `The agent made ${maxSteps} model calls in one turn and was stopped.`,
      };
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
      abort?.abort();
      poke();
      await port.close?.();
    },
    stats: () => ({ calls, retries: port.retries?.() ?? 0, compactions, prefix: tracker.stats(), logs: structuredClone(logs) }),
  };
}
