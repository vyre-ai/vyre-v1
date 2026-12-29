// A question an agent asked in a chat: how its block becomes a card with its choices, and how the card is drawn. A press answers the block itself (chat.answer_block), the same answer Needs you gives.
import { commandOf, commandView } from "./command.ts";
import { folderAsk, folderLine, folderView } from "./folder.ts";
import type { Message, Question, Signin } from "./queries.ts";
import { signinView } from "./signin.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
type Row = { blocks?: { id: string; type: string; data?: unknown; state?: string }[] | undefined };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

const optionsOf = (data: unknown): Question["options"] => {
  const list = obj(data)["options"];
  return (Array.isArray(list) ? list : []).map((o) => ({ key: str(obj(o)["key"]), label: str(obj(o)["label"]) })).filter((o) => o.key !== "");
};
const questionBlocks = (rows: Row[]) => rows.flatMap((r) => (r.blocks ?? []).filter((b) => b.type === "question"));

/** The sign-in card a question carries (lib/signin-card.ts): where, whose computer, which terminal or site. */
function signinOf(d: Record<string, unknown>): Signin | undefined {
  const c = obj(d["card"]);
  const surface = str(c["surface"]);
  if (c["kind"] !== "signin" || (surface !== "terminal" && surface !== "browser") || !str(c["agentId"])) return undefined;
  const terminalId = str(c["terminalId"]);
  const site = str(c["site"]);
  const signer = str(d["signer"]) || str(c["signer"]);
  return { surface, agentId: str(c["agentId"]), ...(terminalId ? { terminalId } : {}), ...(site ? { site } : {}), ...(signer ? { signer } : {}) };
}

/** The message a question block adds: waiting, it is a card; decided, the question stays as one quiet line (the answer is the next message). */
export function questionMessage(block: { id: string; data?: unknown; state?: string }, base: { id: string; day: string; at: string; ts?: number }, by: string): Ask {
  const d = obj(block.data);
  const mode = str(d["mode"]) === "single" || str(d["mode"]) === "multi" ? (str(d["mode"]) as "single" | "multi") : "free";
  const open = (block.state ?? "waiting") === "waiting";
  const signin = signinOf(d);
  const command = commandOf(d);
  return {
    ...base, k: "ask", id: "q:" + block.id, by, question: str(d["prompt"]), what: "", yes: "", no: "",
    ...(open ? {} : { answered: "yes" as const }),
    q: { block: block.id, mode, options: optionsOf(d), other: mode === "free" || d["allowOther"] === true, ...(signin ? { signin } : {}), ...(command ? { command } : {}) },
  };
}

/** What a turn parked on a question names (the block itself) and the task that question opened: neither is drawn as an approval too. */
export const questionTasks = (rows: Row[]): Set<string> => new Set(questionBlocks(rows).flatMap((b) => [b.id, str(obj(b.data)["taskId"])]).filter((id) => id !== ""));

/** The answer the server writes names each pick as "Label (key)" for the agent; a person reads the label. */
export function plainAnswer(text: string, rows: Row[]): string {
  if (!text.startsWith("Answered: ")) return text;
  const folder = folderLine(text);
  if (folder !== text) return folder;
  return questionBlocks(rows).flatMap((b) => optionsOf(b.data)).reduce((t, o) => t.split(`${o.label} (${o.key})`).join(o.label), text);
}

export function questionView(s: CardState, a: Ask, q: Question, face: VNode | string | null): VNode {
  if (q.signin) return signinView(s, a, q.signin, face);
  if (q.command) return commandView(s, a, q.command, face);
  if (s.folders && folderAsk(q)) return folderView(s, a, q, face);
  const picked = s.picked?.[a.id] ?? [];
  const choices = q.options.map((o) => {
    const on = picked.includes(o.key);
    return h("button", { cls: "qopt" + (on ? " on" : ""), act: "qpick", data: { id: a.id, key: o.key }, attrs: { type: "button", ...(q.mode === "multi" ? { "aria-pressed": String(on) } : {}) } }, o.label);
  });
  return h(
    "div",
    { cls: "askc", data: { ask: a.id } },
    face,
    h(
      "div",
      { cls: "qbody" },
      h("b", null, a.question),
      choices.length ? h("div", { cls: "qopts", attrs: { role: "group", "aria-label": a.question } }, choices) : null,
      q.other ? h("input", { cls: "qown", data: { own: a.id }, attrs: { type: "text", id: "rm-own-" + a.id, value: s.typed?.[a.id] ?? "", placeholder: choices.length ? "Your own answer" : "Your answer", "aria-label": "Your answer" } }) : null,
      q.other || q.mode === "multi" ? h("div", { cls: "prb" }, h("button", { cls: "do", act: "qsend", data: { id: a.id }, attrs: { type: "button" } }, "Answer")) : null,
    ),
  );
}
