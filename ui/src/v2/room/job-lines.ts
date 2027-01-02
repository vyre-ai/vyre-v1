// A helper or a teammate at work, as a person reads it in the chat: a quiet line for what Vyre did (it opens the helper's own chat) and the helper's words as a message.
// The agent that reads the same message gets lines around those words that keep it safe; a person never needs them.
import { unframe } from "../../../../lib/helper-result.ts";
import { HELPER_ASKED } from "../../../../lib/job-card.ts";
import type { Message } from "./queries.ts";
import { clip } from "./unseen.ts";

type Block = { type: string; id: string; data?: unknown };
type Posted = { messageId: string; body: string; createdAt: number; blocks?: readonly Block[] };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const flat = (s: string): string => s.replace(/\s+/g, " ").trim();

const isJob = (b: Block): boolean => b.type === "helper" || b.type === "crew_result" || (b.type === "helper_note" && obj(b.data)["direction"] === "up");

/** Vyre's own sentence about a job that ended, when no words of the helper came with it. */
const OWN = /^(The work handed over (is done|stopped)\.|Helper ".*" (could not finish\.|was stopped when the server restarted\.)|A (helper|teammate)('s job (is done|failed)| was stopped when the server restarted)\.)/;

/** What happened, without the name of the job; and the sentence Vyre wrote in the message about it, when it is nothing but that. */
function happened(b: Block, body: string): { said: string; own: boolean } {
  const d = obj(b.data);
  const line = !body.includes("\n");
  if (b.type === "helper_note") return { said: "A helper asks", own: body === HELPER_ASKED };
  if (b.type === "crew_result") {
    const name = str(d["name"]) || "A teammate";
    const said = `${name} ${d["state"] === "failed" ? "could not finish" : "finished"}`;
    return { said, own: line && (OWN.test(body) || body.startsWith(`${said} "`)) };
  }
  if (d["handoff"] === true) {
    const said = `${str(d["name"]) || "An agent"} ${d["status"] === "done" ? "finished" : "could not finish"}`;
    return { said, own: line && OWN.test(body) };
  }
  if (d["status"] !== "done" && d["status"] !== "failed") return { said: "Started a helper", own: flat(body) === "Started a helper." || flat(body) === flat(`Started a helper: ${str(d["title"])}`) };
  const said = d["status"] === "done" ? "A helper finished" : /^[^\n]*was stopped when the server restarted\./.test(body) ? "A helper was stopped when the server restarted" : "A helper could not finish";
  return { said, own: line && OWN.test(body) };
}

/** The message without its job card, and the lines that say what the card says; null for a message with no such card. */
export function jobLines<R extends Posted>(r: R): { before: Message[]; rest: R; after: Message[] } | null {
  const b = (r.blocks ?? []).find(isJob);
  if (!b) return null;
  const d = obj(b.data);
  const framed = unframe(r.body);
  const { said, own } = happened(b, r.body);
  // only the one the job was given for is sent its name, and only that person can open its chat
  const title = flat(str(d["title"]));
  const chat = title !== "" ? str(d["helperThreadId"]) || str(d["threadId"]) : "";
  const files = b.type === "crew_result" && d["state"] !== "failed" && Array.isArray(d["files"]) ? d["files"].length : 0;
  const line = (id: string, text: string): Message => ({ k: "line", id: `${r.messageId}:${id}`, day: "", at: "", ts: r.createdAt, text: clip(text), ...(chat ? { thread: chat } : {}) });
  const what = line(b.id, said + (title ? `: ${title}` : "") + (files ? `. ${files} ${files === 1 ? "file" : "files"} changed` : ""));
  const rest = { ...r, body: framed ? framed.words : own ? "" : r.body, blocks: (r.blocks ?? []).filter((x) => x !== b) };
  if (!framed && !own) return { before: [], rest, after: [what] };
  return { before: [what], rest, after: framed?.cut ? [line(`${b.id}:rest`, d["handoff"] === true ? "The rest is in the other agent's thread" : `The rest is in the ${b.type === "crew_result" ? "teammate" : "helper"}'s own chat`)] : [] };
}
