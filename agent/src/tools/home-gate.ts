// The first real act for words typed on Home waits until the job has its own thread (turn-engine/home-turn.ts). Reading and looking things up stay free. The engine runtime binds the one question asked here;
// both ways an agent can act ask it: Vyre's own tools (call.ts) and the tools a command-line engine brings (mcp/server.ts).
import type { ToolDef } from "./types.ts";

/** Null: go on. Text: the act is not done, and this is what the agent is told. */
export type BeforeAct = (threadId: string, agentId: string) => Promise<string | null>;
export const beforeActHolder: { ask: BeforeAct | null } = { ask: null };
export const bindBeforeAct = (ask: BeforeAct | null): void => {
  beforeActHolder.ask = ask;
};

/** What an agent keeps for itself is no act for the person. */
export const isAct = (t: Pick<ToolDef, "effects" | "cap">): boolean => t.effects !== "read" && !t.cap?.startsWith("memory.");

/** The engines' own tools that only read, look up or plan. Any other name is an act, also one we do not know. */
const LOOKS: ReadonlySet<string> = new Set([
  "Read", "Glob", "Grep", "LS", "NotebookRead", "WebSearch", "WebFetch", "ToolSearch", "TodoWrite",
  "read_file", "list_dir", "grep_search", "web_search", "web_fetch",
]);
export const isBuiltinAct = (tool: string | undefined): boolean => tool === undefined || !LOOKS.has(tool);

/** Asked before an act. A question that fails holds the act: nothing is done in the wrong place. */
export async function heldAct(threadId: string, agentId: string): Promise<string | null> {
  if (!beforeActHolder.ask) return null;
  try {
    return await beforeActHolder.ask(threadId, agentId);
  } catch {
    return "Not done. It could not be checked where this belongs. Try once more.";
  }
}
