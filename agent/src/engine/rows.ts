// The rows of a session's log as one turn reads them (DESIGN-one-engine part 8): the chat as rows, the picture budget, what another person's steps and results stand as in this person's view
// (screenFor), whose results a summary was made from, and whether a stored log can be gone on from. Pure functions of rows and the turn's input; the loop (loop.ts) owns the turn.
import { stableJson } from "../../../lib/stuck-rule.ts";
import { shortResult } from "../tools/short-result.ts";
import { askedNow, cap, chatOf } from "../drivers/api/messages.ts";
import { speaker } from "../turn-engine/context.ts";
import { attachedFiles, attachedPictures } from "../turn-engine/attached.ts";
import type { StoredMessage, TurnInput } from "../turn-engine/types.ts";
import type { ImagePart, Msg } from "../drivers/api/types.ts";
import { TOOL_PICTURE_UNSEEN_LINE } from "./lines.ts";
import { conversation as conversationOf, foldedSeq, postedIn, saidSince } from "./store.ts";
import type { LogRow } from "./store.ts";

/** The most pictures one request carries: the newest ones. Older ones stay as their attachment lines, which the model can open with the files tool. */
export const MAX_IMAGES = 20;

/** How many pictures a request built from these messages will carry at most: the asker's own attachment lines that name a picture and tool results that carry a picture, newest first, up to MAX_IMAGES. */
export function picturesAhead(messages: readonly Msg[]): number {
  let n = 0;
  for (let i = messages.length - 1; i >= 0 && n < MAX_IMAGES; i--) {
    const m = messages[i];
    if (!m) continue;
    if (m.role === "tool") {
      if (m.pictures) for (const _id of m.pictures) if (n < MAX_IMAGES) n += 1;
      continue;
    }
    if (m.role !== "user" || !m.files || m.files.length === 0) continue;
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
 * `shown` records, per tool row, the picture ids that were really attached in an earlier request of the turn. A row left out only for room keeps its line without claiming the page
 * was unseen once every picture it carries has been attached. A tool result with any picture that was never attached (no reader, a failed read, or no room in the request that first
 * carried it) says plainly that the page was not seen.
 */
export async function withImages(
  messages: readonly Msg[],
  read: ((fileId: string) => Promise<ImagePart | null>) | undefined,
  seen: Map<string, ImagePart | null>,
  shown: Map<string, Set<string>> = new Map(),
): Promise<Msg[]> {
  const out = [...messages];
  let left = MAX_IMAGES;
  let bytes = IMAGE_BUDGET_BASE64;
  const reader = read;
  const keyOf = (m: Extract<Msg, { role: "tool" }>): string => `${m.callId}\n${(m.pictures ?? []).join("\n")}`;
  if (reader) {
    const load = async (id: string): Promise<ImagePart | null> => {
      if (!seen.has(id)) seen.set(id, await reader(id).catch(() => null));
      return seen.get(id) ?? null;
    };
    for (let i = out.length - 1; i >= 0 && left > 0 && bytes > 0; i--) {
      const m = out[i];
      if (!m) continue;
      if (m.role === "tool") {
        if (!m.pictures || m.pictures.length === 0) continue;
        const images: ImagePart[] = [];
        const attached = shown.get(keyOf(m)) ?? new Set<string>();
        for (const id of m.pictures) {
          if (left === 0 || bytes <= 0) break;
          const img = await load(id);
          if (!img) continue;
          if (img.data.length > bytes) {
            bytes = 0; // past the budget: this picture and every older one go as their lines
            break;
          }
          images.push(img);
          attached.add(id);
          left -= 1;
          bytes -= img.data.length;
        }
        if (attached.size > 0) shown.set(keyOf(m), attached);
        if (images.length > 0) out[i] = { ...m, images };
        continue;
      }
      if (m.role !== "user" || !m.files || m.files.length === 0) continue;
      const images: ImagePart[] = [];
      for (const id of m.files) {
        if (left === 0 || bytes <= 0) break;
        const img = await load(id);
        if (!img) continue;
        if (img.data.length > bytes) {
          bytes = 0;
          break;
        }
        images.push(img);
        left -= 1;
        bytes -= img.data.length;
      }
      if (images.length > 0) out[i] = { ...m, images };
    }
  }
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (!m || m.role !== "tool" || !m.pictures || m.pictures.length === 0) continue;
    const attached = shown.get(keyOf(m));
    // a row counts as seen only when every picture it carries was attached in this request or an earlier one
    if (attached && m.pictures.every((id) => attached.has(id))) continue;
    if (m.content.includes(TOOL_PICTURE_UNSEEN_LINE)) continue;
    out[i] = { ...m, content: `${TOOL_PICTURE_UNSEEN_LINE}\n\n${m.content}` };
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
export const bare = (s: string): string => s.replace(/\s+/g, "");

/**
 * The chat's messages as log rows, one per message, read the way threadMessages reads them (drivers/api/messages.ts): the conversation these rows make is the one it builds. Each
 * row names its chat message, so an edit or a delete in the chat reaches it. With `stored`, only the messages after the last one that log folds in, and not the agent's own (its log holds
 * its replies); what this turn has to answer is there also when it is older and the log does not have it.
 */
export function chatRows(input: TurnInput, stored?: readonly LogRow[]): LogRow[] {
  const afterSeq = stored === undefined ? undefined : foldedSeq(stored);
  const held = new Set((stored ?? []).flatMap((r) => (r.kind === "msg" && r.messageId !== undefined ? [r.messageId] : [])));
  const unread = new Set(input.resumed ? [] : askedNow(input).flatMap((m) => (held.has(m.id) ? [] : [m.id])));
  const self = input.agent.id;
  const all = chatOf(input);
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
    if (afterSeq !== undefined && (mine || (r.threadSeq <= afterSeq && !unread.has(r.id)))) continue;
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
        text: `(tool ${r.toolName} ${r.approved ? "was approved" : "was declined"}; ${r.result.ok ? "result" : "error"}: ${shortResult(r.toolName, body)})`,
      },
      join: true,
      // the answer to a call a person approved carries what the call read: it is that person's, like a tool result
      asker: input.asker,
      fromResult: true,
    });
  }
  if (input.notice) out.push({ kind: "msg", msg: { role: "user", text: `(Vyre: ${input.notice})` }, join: true });
  return out;
}

/** A steering message as a log row: the person's own words bare, anyone else's with their id in front (the way the key route always wrote them), the asker's files with it. */
export function steerRow(m: StoredMessage, asker: string): LogRow {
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
    // an agent's own note (a background job that ended, a result handed back) carries what a tool returned
    ...(m.author.kind === "agent" ? { fromResult: true } : {}),
  };
}

/** The line a result read for someone else stands as, for a person who may not read it. */
export const withheldLine = (name: string): string => `A result read for ${name}. Ask again to see it as you.`;

/** What a step taken for someone else stands as, for a person who may not read all it read: no words, no call, no arguments. */
export const withheldStepLine = (name: string): string => `A step taken for ${name}.`;

/** The head a compaction made from someone else's results stands as, for a person who may not see them. */
export const withheldSummaryLine = (names: string): string =>
  `Earlier in this conversation (shortened while working for ${names}; that summary is not shown here, since it may hold what only they could read. Ask again for anything you need from it.)`;

/** How many tool results from other people's turns a load may ask about, newest first. Older ones stand as the line unasked, so a load costs the same however long the log. */
export const SCREEN_MAX = 50;

/**
 * The stored rows as this person's turn may be shown them (part 8 item 2, option A). Rows are only read here; what is written stays as it was, so another person's turn sees what
 * they may. For a step taken in another person's turn:
 *   every result of the step is one this person may read (`mayRead`, asked now: a change of access counts, one question per distinct tool and target per load, and only for the newest
 *   SCREEN_MAX results, so a load costs the same however long the log) -> the step stands as it is;
 *   any result they may not read, or one past SCREEN_MAX -> the step is one line, "A step taken for Ana.": its call arguments and its results are not carried, and its words only when they
 *   were posted in the chat, which everyone in it reads (`posted`). A step with no call is the same: its words stand when posted and are the line when not.
 * A summary made from someone else's results stands as one line, whole.
 */
export async function screenFor(
  rows: readonly LogRow[],
  person: string,
  nameOf: (id: string) => string,
  mayRead: ((name: string, input: unknown) => Promise<boolean>) | undefined,
  posted: (text: string) => boolean = () => false,
): Promise<LogRow[]> {
  const calls = new Map<string, { name: string; input: unknown }>();
  const asked = new Map<string, Promise<boolean>>();
  let foreign = 0;
  for (const r of rows) if (r.kind === "msg" && r.msg.role === "tool" && r.asker !== undefined && r.asker !== person) foreign += 1;
  let seenForeign = 0;
  const readable = new Map<string, boolean>();
  const isForeign = (r: LogRow): r is Extract<LogRow, { kind: "msg" }> => r.kind === "msg" && r.asker !== undefined && r.asker !== person;
  // first the results: which of another person's results this person may read
  for (const r of rows) {
    if (r.kind !== "msg") continue;
    const m = r.msg;
    if (m.role === "assistant") for (const c of m.calls) calls.set(c.id, { name: c.name, input: c.input });
    if (m.role !== "tool" || !isForeign(r)) continue;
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
    readable.set(m.callId, ok);
  }
  const out: LogRow[] = [];
  const dropped = new Set<string>();
  for (const r of rows) {
    if (r.kind === "mark") {
      const others = (r.askers ?? []).filter((a) => a !== person);
      if (others.length === 0) out.push(r);
      else out.push({ ...r, base: [{ role: "user", text: withheldSummaryLine(others.map(nameOf).join(" and ")) }], withheld: true });
      continue;
    }
    const m = r.msg;
    if (m.role === "tool") {
      if (dropped.has(m.callId)) continue; // its step is one line now
      out.push(r);
      continue;
    }
    // every other row that carries a result (the answer to an approved call, a note a job left) is shown in full only to the person it was read for: to anyone else it is the one line
    if (r.fromResult === true && r.asker !== undefined && r.asker !== person) {
      out.push({ ...r, msg: { role: "user", text: withheldLine(nameOf(r.asker)) }, withheld: true });
      continue;
    }
    if (m.role !== "assistant" || !isForeign(r)) {
      out.push(r);
      continue;
    }
    const line = withheldStepLine(nameOf(r.asker!));
    // many steps of one turn that stand as the same line are one line
    const push = (row: LogRow): void => {
      const last = out[out.length - 1];
      if (row.kind === "msg" && row.msg.role === "assistant" && row.withheld && last?.kind === "msg" && last.withheld && last.msg.role === "assistant" && last.msg.text === row.msg.text) return;
      out.push(row);
    };
    if (m.calls.length === 0) {
      push(posted(m.text) ? r : { ...r, msg: { ...m, text: line }, withheld: true });
      continue;
    }
    if (m.calls.every((c) => readable.get(c.id) === true)) {
      out.push(r);
      continue;
    }
    for (const c of m.calls) dropped.add(c.id);
    push({ ...r, msg: { role: "assistant", text: posted(m.text) && m.text.trim() !== "" ? m.text : line, calls: [] }, withheld: true });
  }
  return out;
}

/** Whose tool results a compaction of these rows is made from: the askers of the results shown, and those of a summary shown whole. */
export function askersOf(rows: readonly LogRow[], person: string): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.kind === "mark") {
      out.clear();
      if (!r.withheld) for (const a of r.askers ?? []) out.add(a);
      continue;
    }
    if ((r.msg.role === "tool" || r.fromResult === true) && !r.withheld) out.add(r.asker ?? person);
  }
  return [...out];
}

/** "(continue)" when the conversation would not end with the person: every provider wants the last word to be the user's. */
export function withContinue(rows: LogRow[]): LogRow[] {
  const last = conversationOf(rows).at(-1);
  if (!last || last.role !== "user") rows.push({ kind: "msg", msg: { role: "user", text: "(continue)" }, join: true });
  return rows;
}

/**
 * Whether the stored rows can be gone on from: every one of the agent's own chat messages after the last one they fold in was said through them. Not so after a turn on another
 * route, or one the log lost to a crash: then the conversation is built from the chat as before.
 */
export function trusts(rows: readonly LogRow[], input: TurnInput): boolean {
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
export function withoutPointers(body: string): string {
  return body.replace(/(\n\[(Attached|Linked): [^\n]*\])+\s*$/, "");
}

/** Why a send did not go on from a stored log: none yet, one that could not be read, or one that does not explain the agent's messages in the chat (trusts). */
export type Rebuilt = "none" | "unreadable" | "untrusted";

/**
 * Whether words an agent said in another person's turn were posted in the chat: they are part of a message the agent has in the chat, which every reader of the chat sees. Compared without
 * whitespace, since a reply is put together from the pieces of a step.
 */
export function postedWords(input: TurnInput): (text: string) => boolean {
  const bodies = [...input.history, ...(input.trigger ? [input.trigger] : [])]
    .filter((r) => r.author.kind === "agent" && r.author.id === input.agent.id)
    .map((r) => bare(withoutPointers(r.body)));
  return (text) => {
    const b = bare(text);
    return b === "" || bodies.some((x) => x.includes(b));
  };
}

