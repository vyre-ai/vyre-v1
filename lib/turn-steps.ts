// The steps of a turn as a screen reads them, the same shape while the agent works and after a reload. Vyre writes the sentence, so no screen turns a tool name into words. What a step touched is the
// asker's alone (F51): a caller builds a step with mayDetail false for everyone else, and it then names only the kind of thing that happened.
import { doneWords, fileBase, isHelperTool, stepWords } from "./plain-words.ts";

export type StepState = "running" | "done" | "failed" | "waiting" | "stopped";

export interface TurnStep {
  id: string;
  /** when it began, ms since 1970; absent on replies saved before it was kept */
  at?: number;
  /** how long it took; absent while it runs */
  ms?: number;
  say: string;
  state: StepState;
  kind: "tool";
  /** a second line for when the step is opened: what it touched. The asker only. */
  more?: string;
  /** who helped, on a step that handed work to a helper. It names no job: what the helper was asked is in `more`, for the asker. */
  by?: { name: string };
  /** a running command of our own terminal: the only kind that can move to the background. Said here because a screen is not told the tool's own name. */
  cmd?: true;
  /** the file, task, chat or other thing of ours the step touched, so a press opens it. The asker only. */
  ref?: string;
}

const OUR_COMMAND = /^(mcp__vyre__|vyre\.)?terminal_run$/;
const FILE_TOOLS = /^(mcp__vyre__|vyre\.)?(Read|Edit|Write|MultiEdit|NotebookEdit|files_read|files_create|files_write)/i;

/** One step. `touched` is the live line's detail (or the kept file name), `ran` the counts of a test run. */
export function turnStep(
  s: { id: string; name: string; state: StepState; at?: number; ms?: number; touched?: string; ran?: string; ref?: string },
  mayDetail: boolean,
): TurnStep {
  const touched = mayDetail ? (s.touched ?? "") : "";
  const file = FILE_TOOLS.test(s.name) ? fileBase(touched) : "";
  const over = s.state === "done" || s.state === "failed";
  return {
    id: s.id,
    ...(s.at !== undefined ? { at: s.at } : {}),
    ...(s.ms !== undefined ? { ms: s.ms } : {}),
    say: over
      ? doneWords(s.name, file || undefined, mayDetail ? s.ran : undefined, mayDetail)
      : stepWords(s.name, file || undefined, mayDetail),
    state: s.state,
    kind: "tool",
    ...(isHelperTool(s.name) ? { by: { name: "Helper" } } : {}),
    ...(s.state === "running" && OUR_COMMAND.test(s.name) ? { cmd: true as const } : {}),
    ...(touched !== "" && touched !== file ? { more: touched.slice(0, 200) } : {}),
    ...(mayDetail && s.ref ? { ref: s.ref } : {}),
  };
}

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The steps of a saved reply, from the calls and results kept on it. A call with no result was cut off: it reads as stopped, or as waiting when the reply says its turn stopped to ask a person. */
export function savedSteps(blocks: ReadonlyArray<Record<string, unknown>>, mayDetail: boolean): TurnStep[] {
  const results = new Map<string, Record<string, unknown>>();
  for (const b of blocks) if (b["type"] === "tool_result") results.set(str(rec(b["data"])["id"]), rec(b["data"]));
  const open: StepState = blocks.some((b) => b["type"] === "turn_status" && rec(b["data"])["state"] === "waiting") ? "waiting" : "stopped";
  const out: TurnStep[] = [];
  for (const b of blocks) {
    // a long reply keeps its calls in one block (bridge.ts fitBlocks): they are steps all the same
    if (b["type"] === "tool_steps") {
      const list = rec(b["data"])["list"];
      for (const x of Array.isArray(list) ? list.map(rec) : []) out.push(...savedSteps([{ type: "tool_call", data: x }, ...(x["ended"] === true ? [{ type: "tool_result", data: x }] : []), ...blocks.filter((o) => o["type"] === "turn_status")], mayDetail));
      continue;
    }
    if (b["type"] !== "tool_call") continue;
    const call = rec(b["data"]);
    const id = str(call["id"]);
    if (id === "") continue;
    const result = results.get(id);
    const secs = num(result?.["secs"]);
    const ms = num(result?.["ms"]) ?? (secs === undefined ? undefined : secs * 1000);
    const at = num(call["at"]);
    const touched = str(call["label"]);
    const ran = str(call["ran"]);
    out.push(
      turnStep(
        {
          id,
          name: str(call["name"]),
          state: !result ? open : result["ok"] === false ? "failed" : "done",
          ...(at !== undefined ? { at } : {}),
          ...(ms !== undefined ? { ms } : {}),
          ...(touched !== "" ? { touched } : {}),
          ...(ran !== "" ? { ran } : {}),
          ...(str(call["ref"]) !== "" ? { ref: str(call["ref"]) } : {}),
        },
        mayDetail,
      ),
    );
  }
  return out;
}
