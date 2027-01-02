// What became of a request for a yes, said in the chat where it was asked: allowed, denied, or closed with no answer.
// A message only points at the request. The answer and what was asked come from the server, which tells them only to somebody who may see the request, so no message can claim an answer nobody gave.
import { visibleWords } from "../../../../lib/visible-text.ts";
import { outsideAsked } from "../../../../lib/outside-tool-words.ts";
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveClient } from "../provider/types.ts";
import { heldOf } from "./held.ts";
import { holdView } from "./hold.ts";
import type { Message, RawHold } from "./queries.ts";
import { clip } from "./unseen.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

/** The request a block of an agent's work points at, or none. */
export function requestIn(b: { type: string; data?: unknown }): string | undefined {
  const d = obj(b.data);
  const to = obj(d["target"]);
  return b.type === "link_card" && d["icon"] === "approval" && to["type"] === "task" && typeof to["id"] === "string" && to["id"] ? to["id"] : undefined;
}

/** What was asked, in the words of its card without who asks, and the name of the thing it is about: Create an agent, "Bookkeeper". The name is the agent's own text, so it stands in quotes and hides nothing. */
function asked(raw: RawHold): string {
  const { question, subject, rows } = holdView(raw, { agent: "", nameOf: () => undefined, yours: () => "" });
  // an outside tool's own name alone ("ask wiki question") does not say what was allowed
  const held = heldOf(raw.blocks);
  const what = outsideAsked(held.cap, held.input) ?? question.replace(/^ (wants to|asks you to:|asks:) /, "").trim();
  const name = visibleWords(subject ?? rows.find((r) => r.label === "Name" || r.label === "Title")?.text ?? "").trim();
  return what.charAt(0).toUpperCase() + what.slice(1) + (name && !what.includes(name) ? `, "${name}"` : "");
}

/** The line of a request that is over, or null while it waits, when it is no request, and when it cannot be read now. */
async function answerOf(call: LiveCall, taskId: string): Promise<string | null> {
  try {
    const { task } = (await call("tasks.get", { taskId })) as CapMap["tasks.get"]["out"];
    if (task.kind !== "approve" || task.source?.kind !== "gate" || (task.state !== "done" && task.state !== "canceled")) return null;
    // a request that ran out is closed like a denied one: only its history tells them apart
    const { entries } = (await call("tasks.history", { taskId })) as CapMap["tasks.history"]["out"];
    const answer = entries.find((e) => e.type === "approved" || e.type === "rejected")?.type;
    const said = answer === "approved" ? "Allowed" : answer === "rejected" ? "Denied" : "Closed without an answer";
    return clip(`${said}: ${asked({ title: task.title, blocks: task.blocks.map((b) => ({ type: b.type, data: b.data })) })}`);
  } catch {
    return null; // not theirs to see, or no answer now: the line stays as it was, and nothing is guessed
  }
}

/** An answer is final, so it is read once for each sign-in. */
const known = new WeakMap<LiveClient, Map<string, string>>();

/** The request a message stands for: its quiet line, or a card with Allow and Deny. Keys, access, tools, questions and plans say their own result. */
const requestOf = (m: Message): string | undefined => (m.k === "line" ? m.request : m.k === "ask" && !m.need && !m.connect && !m.access && !m.turnOn && !m.plan && !m.q && !m.voice ? m.task : undefined);

/** The chat's messages, where each request that is over says its answer, once. */
export async function withAnswers(call: LiveCall, client: LiveClient | undefined, messages: Message[]): Promise<Message[]> {
  const ids = [...new Set(messages.flatMap((m) => requestOf(m) ?? []))];
  if (!ids.length) return messages; // a note whose request is not in this chat stays as it is
  const kept = (client && known.get(client)) ?? new Map<string, string>();
  if (client) known.set(client, kept);
  const read = async (id: string): Promise<void> => {
    const line = await answerOf(call, id);
    if (line) kept.set(id, line);
  };
  await Promise.all(ids.filter((id) => !kept.has(id)).map(read));
  const lined = new Set(messages.flatMap((m) => (m.k === "line" && m.request ? [m.request] : [])));
  // who answered, from the engine's own note: said on the request's line, so one yes is one line, where it was asked
  const noted = new Map(messages.flatMap((m) => (m.k === "line" && m.answeredBy ? [[m.answeredBy.request, visibleWords(m.answeredBy.by)] as const] : [])));
  const asks = new Set(messages.flatMap((m) => requestOf(m) ?? []));
  const named = (id: string, text: string): string => {
    const by = noted.get(id);
    return by && !text.startsWith("Closed") ? clip(text.replace(":", ` by ${by}:`)) : text;
  };
  return messages.flatMap((m): Message[] => {
    if (m.k === "line" && m.answeredBy && asks.has(m.answeredBy.request) && kept.has(m.answeredBy.request)) return [];
    const id = requestOf(m);
    const text = id ? kept.get(id) : undefined;
    if (!id || !text) return [m];
    if (m.k === "line") return [{ ...m, text: named(id, text) }];
    return lined.has(id) ? [] : [{ k: "line", id: m.id, day: m.day, at: m.at, ...(m.ts !== undefined ? { ts: m.ts } : {}), text: named(id, text), request: id }];
  });
}
