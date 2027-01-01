// The chats in the file a person downloads from chatgpt.com or claude.ai: the zip, or the conversations.json inside it. Read on the person's own device; nothing is sent here.
import { sanitizeImportedText } from "../../../lib/import-text.ts";
import type { SessionMessage, SessionPayload, SessionSource } from "./parse.ts";
import { zipEntries } from "./unzip.ts";

export interface ExportChats {
  sources: SessionSource[];
  /** By sessionKey. */
  sessions: Map<string, SessionPayload>;
}

/** One message is never this long by hand; the rest of a longer one stays behind. */
const LONG = 200_000;
const NOT_ONE = "That is not a ChatGPT or Claude export. Choose the zip you downloaded, or the conversations.json inside it.";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** ChatGPT writes seconds since 1970, Claude writes a date in words. */
const ms = (v: unknown): number => {
  const n = typeof v === "number" ? Math.round(v * 1000) : Date.parse(str(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const said = (id: string, role: "user" | "assistant", text: string, at: number): SessionMessage | null => {
  const clean = sanitizeImportedText(text).slice(0, LONG).trim();
  return clean && id ? { sourceMessageId: id, role, text: clean, at } : null;
};

/** ChatGPT keeps every try of a reply as a tree. The chat the person last saw is the way from current_node up to the top. */
function fromChatGpt(chat: Obj, start: number): SessionMessage[] {
  const mapping = obj(chat["mapping"]);
  const path: [string, Obj][] = [];
  const seen = new Set<string>();
  for (let id = str(chat["current_node"]); id && !seen.has(id) && mapping[id]; id = str(obj(mapping[id])["parent"])) {
    seen.add(id);
    path.push([id, obj(mapping[id])]);
  }
  path.reverse();
  const out: SessionMessage[] = [];
  let at = start;
  for (const [id, node] of path) {
    const m = obj(node["message"]);
    const role = str(obj(m["author"])["role"]);
    if (role !== "user" && role !== "assistant") continue;
    if (obj(m["metadata"])["is_visually_hidden_from_conversation"] === true) continue;
    if (role === "assistant" && !["", "all"].includes(str(m["recipient"]))) continue; // words to a tool, not to the person
    const content = obj(m["content"]);
    if (!["text", "multimodal_text"].includes(str(content["content_type"]))) continue;
    const parts = Array.isArray(content["parts"]) ? content["parts"] : [];
    at = ms(m["create_time"]) || at;
    const one = said(str(m["id"]) || id, role, parts.filter((p): p is string => typeof p === "string").join("\n"), at);
    if (one) out.push(one);
  }
  return out;
}

function fromClaude(chat: Obj, start: number): SessionMessage[] {
  const out: SessionMessage[] = [];
  let at = start;
  for (const [i, raw] of (chat["chat_messages"] as unknown[]).entries()) {
    const m = obj(raw);
    const sender = str(m["sender"]);
    if (sender !== "human" && sender !== "assistant") continue;
    const blocks = Array.isArray(m["content"]) ? m["content"].map(obj).filter((b) => b["type"] === "text").map((b) => str(b["text"])).filter(Boolean) : [];
    at = ms(m["created_at"]) || at;
    const one = said(str(m["uuid"]) || String(i), sender === "human" ? "user" : "assistant", blocks.length ? blocks.join("\n") : str(m["text"]), at);
    if (one) out.push(one);
  }
  return out;
}

/** Adds the chats of one conversations.json. False when it is not one. */
export function readConversations(json: string, into: ExportChats): boolean {
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return false;
  }
  if (!Array.isArray(list)) return false;
  let known = list.length === 0;
  for (const raw of list) {
    const chat = obj(raw);
    const claude = Array.isArray(chat["chat_messages"]);
    if (!claude && !chat["mapping"]) continue;
    known = true;
    const id = claude ? str(chat["uuid"]) : str(chat["conversation_id"]) || str(chat["id"]);
    if (!id) continue;
    const start = ms(claude ? chat["created_at"] : chat["create_time"]);
    const messages = claude ? fromClaude(chat, start) : fromChatGpt(chat, start);
    if (!messages.length) continue;
    const provider = claude ? "claude_ai" : "chatgpt";
    const title = sanitizeImportedText(str(claude ? chat["name"] : chat["title"])).slice(0, 200);
    const updated = ms(claude ? chat["updated_at"] : chat["update_time"]) || messages.at(-1)!.at;
    const sessionKey = `${provider}:${id}`;
    if (!into.sessions.has(sessionKey)) into.sources.push({ provider, sessionId: id, sessionKey, title, updatedAt: new Date(updated).toISOString() });
    into.sessions.set(sessionKey, { sourceSessionId: id, title, startedAt: start || messages[0]!.at, messages });
  }
  return known;
}

/** The chats in the chosen file. Throws with words a person can read. */
export async function readExport(file: Blob): Promise<ExportChats> {
  const into: ExportChats = { sources: [], sessions: new Map() };
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  let texts: string[];
  try {
    // A long history comes as several files: conversations-000.json and on.
    texts = head[0] === 0x50 && head[1] === 0x4b
      ? await zipEntries(file, (name) => /(^|\/)conversations(-\d+)?\.json$/.test(name))
      : [await file.text()];
  } catch {
    throw new Error("That file could not be opened. A very large export may need its conversations.json taken out first.");
  }
  let known = false;
  for (const text of texts) known = readConversations(text, into) || known;
  if (!known) throw new Error(NOT_ONE);
  if (!into.sources.length) throw new Error("There are no chats in that file.");
  return into;
}
