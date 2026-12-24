// The server of the played month, in a process of its own (month.ts starts and kills it). Its model is a stand-in that counts: each answer is
// one more than the last count it can read in what it was given, so an agent that comes back without its own past starts at 1 again and is seen.
import fs from "node:fs";
import path from "node:path";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../../agent/src/turn-engine/types.ts";
import { boot } from "../memory-live-kit.ts";

type Result = { ok: boolean; content: unknown };
const dir = process.argv[process.argv.indexOf("--data-dir") + 1]!;
const turnMs = Number(process.env["VYRE_MONTH_TURN_MS"] ?? 0);
const full = path.join(dir, "month-full.json"); // { [account ref or "*"]: usable again at }
const book = (row: Record<string, unknown>): void =>
  fs.appendFileSync(path.join(dir, "month-turns.jsonl"), `${JSON.stringify({ at: Date.now(), ...row })}\n`);
const lastCount = (texts: readonly string[]): number =>
  Math.max(0, ...texts.flatMap((t) => [...t.matchAll(/COUNT (\d+)/g)].map((m) => Number(m[1]))));

const open: OpenSession = async (spec) => {
  const waiting = new Map<string, (r: Result) => void>();
  let n = 0;
  const ref = spec.account?.ref ?? "none";
  const use = async function* (name: string, input: unknown): AsyncGenerator<DriverEvent, Result> {
    const id = `c${++n}`;
    const back = new Promise<Result>((r) => waiting.set(id, r));
    yield { type: "tool_call", id, name, input } as DriverEvent;
    return await back;
  };
  return {
    warm: true,
    async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
      const goal = input.context?.sections.find((s) => s.id === "goal")?.text ?? "";
      const goalId = /goalId (gol_[a-z0-9]+)/.exec(goal)?.[1];
      const wakeId = /wakeId (\S+)\. End this turn/.exec(goal)?.[1];
      // messages that waited together are answered in one turn: the answer names each of them
      const waited = (input as { waiting?: ReadonlyArray<{ body?: unknown }> }).waiting ?? [];
      // what was said before stands in front of a message ("The chat since you last looked: ... [7] You: ..."): only its own words count as asked
      const own = (body: unknown): string => String(body ?? "").split(/\n\[\d+\] You: /).at(-1)!;
      const asked = [...waited, ...(input.trigger ? [input.trigger] : [])].map((m) => own(m.body)).join("] [");
      const who = { agent: input.agent.id, thread: input.threadId, turn: input.turnId, ref, asked, goalId, wakeId };
      const limits = fs.existsSync(full) ? (JSON.parse(fs.readFileSync(full, "utf8")) as Record<string, number>) : {};
      const until = limits[ref] ?? limits["*"] ?? 0;
      if (until > Date.now()) {
        book({ ...who, what: "full" });
        yield { type: "error", code: "provider.rate_limited", message: "You have hit your weekly limit", resetsAt: until };
        return;
      }
      book({ ...who, what: "start" });
      await new Promise((r) => setTimeout(r, Math.random() * turnMs));
      const count = lastCount([goal, ...input.history.map((m) => String(m.body ?? ""))]) + 1;
      let took: unknown;
      if (goalId && wakeId) {
        yield* use("tool_search", { query: "goals_checkin_post" });
        took = yield* use("goals_checkin_post", { goalId, wakeId, summary: `COUNT ${count} check-in ${wakeId}` });
      }
      yield { type: "text", text: `COUNT ${count} for [${asked}]` };
      book({ ...who, what: "end", count, took });
      yield { type: "done" };
    },
    sendToolResult(callId: string, result: Result) {
      waiting.get(callId)?.(result);
    },
    inject() {},
    async cancel() {
      for (const f of waiting.values()) f({ ok: false, content: "cancelled" });
    },
    async close() {},
  } as unknown as EngineSession;
};

const d = await boot(dir, open, undefined, {
  now: () => Date.now(),
  // each seeded person can call: "Bearer usr_..." is that person, anything else the owner
  session: ((h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: /^usr_[a-z]+$/.test(id) ? id : "usr_olivia" }, device: "mac" };
  }) as never,
  intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 250, hooks: 200, tick: 200 },
});
process.stdout.write(`listening ${d.url} ${d.token}\n`);
