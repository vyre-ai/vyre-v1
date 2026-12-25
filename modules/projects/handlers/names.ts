// The names of a project's folder and chat. A project keeps the name a person gave it; a folder cannot carry every sign, and a chat's name is short.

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
/** A chat name from a project title: no # in front, never too long, never empty. */
export function chatNameOf(title: string): string {
  const n = title.replace(/^[\s#]+/, "").replace(/\s+/g, " ").trim();
  /* a cut in the middle of an emoji would leave half a sign */
  return (n.length > CHAT_NAME ? `${n.slice(0, CHAT_NAME - 3).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}...` : n) || "Project";
}
