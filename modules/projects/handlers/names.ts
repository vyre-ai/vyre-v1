// The names of a project's folder and chat. A project keeps the name a person gave it; a folder cannot carry every sign, and a chat's name is short.
import { codeOf } from "../projections.ts";

/** A folder name from a project title: no slashes or control characters, never empty. */
export function folderNameOf(title: unknown): string {
  const n = (typeof title === "string" ? title.trim() : "")
    .replace(/[\\/]/g, "-")
    .replace(/[\u0000-\u001f]/g, " ")
    .trim()
    .slice(0, 240);
  return n === "." || n === ".." || n === "" ? "Untitled project" : n;
}

/** The longest name a chat takes (MAX_NAME in Chat, which refuses more). */
const CHAT_NAME = 80;
/** A chat name from a project title: no # in front, never too long, never empty. `end` keeps two projects of one name apart. */
export function chatNameOf(title: string, end = ""): string {
  const n = title.replace(/^[\s#]+/, "").replace(/\s+/g, " ").trim();
  const most = end ? CHAT_NAME - end.length - 1 : CHAT_NAME;
  /* a cut in the middle of an emoji would leave half a sign */
  const name = (n.length > most ? `${n.slice(0, most - 3).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}...` : n) || "Project";
  return end ? `${name} ${end}` : name;
}

/** Chat refused a name because another chat has it: two projects may share a name, two chats may not. */
export function nameTaken(e: unknown): boolean {
  const x = e as { error?: { details?: { name?: unknown } }; details?: { name?: unknown } };
  return codeOf(e) === "validation.bad_input" && (x.error?.details?.name ?? x.details?.name) !== undefined;
}
