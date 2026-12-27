// The lines a finished reply opens to. The server keeps each step with its own plain sentence (lib/turn-steps.ts) and they are read from there; a reply saved before that has only its tool calls.
import { stepDid, type StepLine } from "../../stream/work.ts";
import type { Worked } from "./queries.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** What one saved step did: what it touched, then how it ended. */
function did(s: Record<string, unknown>): string {
  const more = str(s["more"]);
  const unfinished = s["state"] === "stopped" ? "Stopped." : s["state"] === "waiting" ? "Waiting." : "";
  if (unfinished) return more ? `${more}. ${unfinished}` : unfinished;
  const ms = s["ms"];
  return stepDid({ id: "", title: "", sub: more, state: "done", ...(s["state"] === "failed" ? { ok: false } : {}), ...(typeof ms === "number" ? { secs: ms / 1000 } : {}) });
}

/** Puts what people wrote while a saved reply was worked on among its steps, by time. */
export function withWritten(row: { createdAt: number; steps?: unknown }, lines: Worked["steps"], written: readonly { createdAt: number; body: string; author: { kind: string; id: string } }[]): Worked["steps"] {
  const kept = Array.isArray(row.steps) ? row.steps.map((x) => obj(x)["at"]) : [];
  const first = kept[0];
  if (typeof first !== "number" || kept.length !== lines.length) return lines;
  const waiting = written.filter((w) => w.author.kind === "person" && w.body.trim() && w.createdAt >= first && w.createdAt < row.createdAt).sort((a, b) => a.createdAt - b.createdAt);
  if (!waiting.length) return lines;
  const out: Worked["steps"] = [];
  const put = (until: number): void => {
    while (waiting[0] && waiting[0].createdAt < until) {
      const w = waiting.shift() as (typeof waiting)[number];
      out.push({ title: w.body, did: "", from: w.author.id });
    }
  };
  lines.forEach((s, i) => {
    put(Number(kept[i]) || 0);
    out.push(s);
  });
  put(Infinity);
  return out;
}

export function savedLines(row: unknown, calls: StepLine[]): Worked["steps"] {
  const kept = obj(row)["steps"];
  if (Array.isArray(kept) && kept.length) return kept.map((x) => ({ title: str(obj(x)["say"]) || "A step", did: did(obj(x)) }));
  return calls.map((s) => ({ title: s.title, did: stepDid(s) }));
}
