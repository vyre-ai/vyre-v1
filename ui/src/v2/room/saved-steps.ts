// The lines a finished reply opens to. The server keeps each step with its own plain sentence (lib/turn-steps.ts) and they are read from there; a reply saved before that has only its tool calls.
import { stepDid, type StepLine } from "../../stream/work.ts";
import type { Worked } from "./queries.ts";
import { opensAs } from "../md.ts";
import { plainSaid } from "../../../../lib/tool-said.ts";
import { foldSame, isHelperLine, joined } from "./same-steps.ts";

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

/** The lines with each run of the same done step as one. They are matched to the saved steps in order; a person's line stands between. */
export function foldLines(row: { steps?: unknown }, lines: Worked["steps"]): Worked["steps"] {
  const kept = Array.isArray(row.steps) ? row.steps.map(obj) : [];
  if (kept.length !== lines.filter((l) => !l.from).length) return lines;
  let at = 0;
  const pairs = lines.map((line) => ({ line, step: line.from ? null : (kept[at++] ?? null) }));
  const say = ({ line, step }: (typeof pairs)[number]): string | null => (step && step["state"] === "done" && !step["by"] && !step["ref"] && !isHelperLine(line.title) ? line.title : null);
  return foldSame(pairs, say, (run, title) => {
    const times = run.flatMap((x) => (typeof x.step?.["ms"] === "number" ? [x.step["ms"]] : []));
    const note = did({ state: "done", more: joined(run.map((x) => str(x.step?.["more"]))), ...(times.length ? { ms: times.reduce((a, b) => a + b, 0) } : {}) });
    return { line: { title, did: note, n: run.length, one: run[0]!.line.title }, step: run[0]?.step ?? null };
  }).map((x) => x.line);
}

export function savedLines(row: unknown, calls: StepLine[]): Worked["steps"] {
  const kept = obj(row)["steps"];
  if (Array.isArray(kept) && kept.length) return kept.map((x) => ({ title: plainSaid(str(obj(x)["say"])) || "A step", did: did(obj(x)), ...(obj(x)["state"] === "failed" ? { failed: true as const } : {}), ...(opensAs(str(obj(x)["ref"])) ? { ref: str(obj(x)["ref"]) } : {}) }));
  // a long reply saved before its steps were kept has only their number: say that, not "Done."
  return calls.map((s) => ({ title: s.title, did: /^\d+ steps$/.test(s.title) ? "What each one did was not kept." : stepDid(s), ...(s.ok === false ? { failed: true as const } : {}) }));
}
