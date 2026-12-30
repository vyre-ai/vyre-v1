// A plan an agent proposed in a chat: how its block becomes a card with its title and steps. Go ahead and Change it (which sends the plan back) answer the plan itself, the same answer Needs you gives; decided, one quiet line stays.
import type { Message } from "./queries.ts";

type Ask = Extract<Message, { k: "ask" }>;
type Row = { blocks?: { id: string; type: string; data?: unknown }[] | undefined };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export function planMessage(block: { data?: unknown; state?: string; id: string }, base: { id: string; day: string; at: string; ts?: number }, by: string): Ask {
  const d = obj(block.data);
  const open = (block.state ?? "waiting") === "waiting";
  const approved = str(d["state"]) === "approved" || str(d["state"]) === "done";
  const steps = (Array.isArray(d["steps"]) ? d["steps"] : []).map((s) => str(obj(s)["text"])).filter((s) => s !== "");
  return {
    ...base, k: "ask", id: "plan:" + block.id, by, question: str(d["title"]), what: "",
    yes: open ? "Go ahead" : "approved", no: open ? "Change it" : "sent back",
    ...(open ? {} : { answered: approved ? ("yes" as const) : ("no" as const) }),
    plan: { id: str(d["planId"]), steps, ...(str(d["taskId"]) ? { task: str(d["taskId"]) } : {}) },
  };
}

/** What a turn parked on a plan names (the block) and the task the plan opened: neither is drawn as an approval too. */
export const planTasks = (rows: Row[]): string[] => rows.flatMap((r) => (r.blocks ?? []).filter((b) => b.type === "plan").flatMap((b) => [b.id, str(obj(b.data)["taskId"])])).filter((id) => id !== "");
