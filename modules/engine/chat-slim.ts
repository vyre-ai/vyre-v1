// What Claude's own copy of a chat can do without once the chat is at rest. The agent goes on from this file, so only what it does not need to go on is taken: the program's records of its own requests,
// the second copy of each tool result, and the full pictures. After `keepDays` a long tool result is cut to its first letters. Words, answers, thinking, decisions and tool calls are never touched.

const DAY_MS = 24 * 3600 * 1000;
/** As much of an old tool result as stays: the same as an imported chat keeps. */
const KEPT = 2000;
/** Lines that only record what the program sent and got. Nothing is read back from them to go on. */
const RECORDS = new Set(["api-request-blob", "api-request-shape", "api-request", "data-flow-records", "call-started"]);
const PICTURE = "[A picture was here. It is not kept in an old chat: open the file or take the picture again to see it.]";
const CUT = "\n[The rest of this result was removed because it is old.]";

type Block = { type?: string; text?: string; content?: unknown; source?: { type?: string } };

const isPicture = (b: Block): boolean => (b.type === "image" || b.type === "document") && b.source?.type === "base64";

/** A list of blocks with its pictures noted in words and, when `old`, its long text cut. The same list when nothing changed. */
function slimBlocks(blocks: Block[], old: boolean, inResult: boolean): Block[] {
  let changed = false;
  const out = blocks.map((b) => {
    if (isPicture(b)) {
      changed = true;
      return { type: "text", text: PICTURE };
    }
    if (old && inResult && b.type === "text" && (b.text?.length ?? 0) > KEPT + CUT.length) {
      changed = true;
      return { ...b, text: b.text!.slice(0, KEPT) + CUT };
    }
    if (b.type !== "tool_result") return b;
    if (old && typeof b.content === "string" && b.content.length > KEPT + CUT.length) {
      changed = true;
      return { ...b, content: b.content.slice(0, KEPT) + CUT };
    }
    if (!Array.isArray(b.content)) return b;
    const content = slimBlocks(b.content as Block[], old, true);
    if (content === b.content) return b;
    changed = true;
    return { ...b, content };
  });
  return changed ? out : blocks;
}

/** One line of the file, smaller, or null when it goes. A line that can not be read, or has nothing to lose, comes back as it was. */
export function slimLine(line: string, now: number, keepDays: number): string | null {
  let row: { type?: string; timestamp?: string; toolUseResult?: unknown; message?: { content?: unknown } };
  try {
    row = JSON.parse(line) as typeof row;
  } catch {
    return line;
  }
  if (row === null || typeof row !== "object") return line;
  if (RECORDS.has(row.type ?? "")) return null;
  let changed = false;
  if (row.toolUseResult !== undefined) {
    delete row.toolUseResult;
    changed = true;
  }
  const content = row.message?.content;
  if (Array.isArray(content)) {
    const at = Date.parse(row.timestamp ?? "");
    // A line with no time is never called old.
    const old = keepDays > 0 && Number.isFinite(at) && now - at > keepDays * DAY_MS;
    const next = slimBlocks(content as Block[], old, false);
    if (next !== content) {
      row.message!.content = next;
      changed = true;
    }
  }
  return changed ? JSON.stringify(row) : line;
}

/** The whole file, smaller. `keepDays` 0 keeps tool results for good. */
export function slimText(text: string, now: number, keepDays: number): string {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const next = line === "" ? line : slimLine(line, now, keepDays);
    if (next !== null) out.push(next);
  }
  return out.join("\n");
}
