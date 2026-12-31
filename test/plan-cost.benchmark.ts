// The same ten jobs, measured, so a change can be judged by what it costs (747). Each job is one of the benchmark tasks (test/support/bench-tasks.ts), which already says whether it was done right.
// The figures are the ones Vyre records for every reply (engine.turn.of_message): tokens, how much of what was read came from the cache, time to the first answer and total time.
//   node --experimental-strip-types test/plan-cost.benchmark.ts                  a dry run: the stand-in model, so the figures only show that the tool works
//   VYRE_PLAN_REAL=1 VYRE_TEST_VAULT_SECRET=<Claude setup token> node ...        the real engine on this computer, which needs the claude program. THIS SPENDS YOUR PLAN
//   VYRE_PLAN_OUT=now.json       keeps the figures            VYRE_PLAN_BEFORE=old.json    puts an earlier run beside them
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { call } from "./support/live.ts";
import { runMode } from "./support/bench-tasks.ts";
import type { Replied } from "./support/bench-tasks.ts";

/** Ten jobs of the kinds people give: find, file, look up, make a routine or an automation, use a key, say where they are. Changing this list makes earlier figures not comparable. */
export const JOBS = ["rec-email", "rec-count", "rec-update", "file-read", "file-edit", "file-create", "aut-explain", "rtn-weekly", "vlt-use", "who-me"] as const;

export interface Job {
  id: string;
  right: boolean;
  why?: string;
  tokensIn: number;
  fromCache: number;
  tokensOut: number;
  firstMs?: number;
  totalMs?: number;
}

export async function measure(real: boolean): Promise<Job[]> {
  const turns = new Map<string, Omit<Job, "right" | "why">>();
  const results = await runMode("after", JOBS, {
    real,
    async onReply({ id, d, threadId, messageId }: Replied) {
      // the turn is written as it ends, which can be a moment after its words are in the chat
      for (let i = 0; i < 100; i++) {
        const got = await call(d, "engine.turn.of_message", { threadId, messageId });
        const t = got.data?.turn;
        if (t?.timing?.endedAt !== undefined) {
          const from = t.timing.queuedAt ?? t.timing.startedAt;
          turns.set(id, {
            id,
            tokensIn: t.tokens.in,
            fromCache: t.tokens.cacheRead ?? 0,
            tokensOut: t.tokens.out,
            ...(t.timing.firstTokenAt === undefined ? {} : { firstMs: t.timing.firstTokenAt - from }),
            totalMs: t.timing.endedAt - from,
          });
          return;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    },
  });
  if (results.length !== JOBS.length) throw new Error(`Only ${results.length} of the ten jobs ran: a name in JOBS is no task.`);
  return results.map((r) => ({
    ...(turns.get(r.id) ?? { id: r.id, tokensIn: 0, fromCache: 0, tokensOut: 0 }),
    right: r.pass,
    ...(r.why === null ? {} : { why: r.why }),
  }));
}

const share = (j: { tokensIn: number; fromCache: number }): string => (j.tokensIn > 0 ? `${Math.round((100 * j.fromCache) / j.tokensIn)}%` : "-");
const secs = (ms: number | undefined): string => (ms === undefined ? "-" : `${(ms / 1000).toFixed(1)}s`);

/** One line per job and one for all ten. With an earlier run, the change in tokens read and written is beside each. */
export function table(now: readonly Job[], before: readonly Job[] = []): string {
  const was = new Map(before.map((j) => [j.id, j]));
  const change = (a: number, b: number): string => (b > 0 ? `${a >= b ? "+" : ""}${Math.round((100 * (a - b)) / b)}%` : "-");
  const row = (cells: string[]): string => cells.map((c, i) => c.padEnd(i === 0 ? 16 : 10)).join("").trimEnd();
  const lines = [row(["job", "right", "read", "cached", "written", "first", "total", ...(before.length ? ["tokens"] : [])])];
  for (const j of now) {
    const b = was.get(j.id);
    lines.push(row([j.id, j.right ? "yes" : "NO", String(j.tokensIn), share(j), String(j.tokensOut), secs(j.firstMs), secs(j.totalMs), ...(b ? [change(j.tokensIn + j.tokensOut, b.tokensIn + b.tokensOut)] : [])]));
  }
  const sum = (k: "tokensIn" | "fromCache" | "tokensOut", js: readonly Job[]): number => js.reduce((n, j) => n + j[k], 0);
  const total = { tokensIn: sum("tokensIn", now), fromCache: sum("fromCache", now), tokensOut: sum("tokensOut", now) };
  const right = now.filter((j) => j.right).length;
  const old = before.length ? change(total.tokensIn + total.tokensOut, sum("tokensIn", before) + sum("tokensOut", before)) : "";
  lines.push(row(["ALL", `${right}/${now.length}`, String(total.tokensIn), share(total), String(total.tokensOut), "", secs(now.reduce((n, j) => n + (j.totalMs ?? 0), 0)), ...(old ? [old] : [])]));
  // a saving that loses a job is not a saving
  const lost = now.filter((j) => !j.right && was.get(j.id)?.right).map((j) => j.id);
  if (lost.length) lines.push(`WORSE: done right before and not now: ${lost.join(", ")}`);
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const real = process.env["VYRE_PLAN_REAL"] === "1";
  if (real && !process.env["VYRE_TEST_VAULT_SECRET"]) throw new Error("A real run needs VYRE_TEST_VAULT_SECRET, the setup token of the Claude plan it may spend.");
  const earlier = process.env["VYRE_PLAN_BEFORE"];
  const before = earlier ? (JSON.parse(fs.readFileSync(earlier, "utf8")) as { jobs: Job[] }).jobs : [];
  const jobs = await measure(real);
  if (!real) console.log("Dry run with the stand-in model: these figures say nothing about cost.");
  console.log(table(jobs, before));
  const out = process.env["VYRE_PLAN_OUT"];
  if (out) fs.writeFileSync(out, JSON.stringify({ real, jobs }, null, 2) + "\n");
}
