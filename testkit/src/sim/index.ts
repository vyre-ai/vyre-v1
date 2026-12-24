// The simulated month (DESIGN-engine-2 part 13). A Goal runs through simulated time on the kernel's test clock, against a scripted world: a scripted model, scripted
// tools, and faults put in on purpose (the home stops mid-call, an app starts failing, an account fills, an outside message arrives, two people send opposite orders).
// Every call goes through the real door (testkit/src/sim/door.ts: today's call pipeline over the real authorize and idempotency). No real network, no real waiting:
// a wait moves the test clock. What the harness does NOT contain is an agent engine of its own beyond `directLoop` below, which does only what a bare loop does
// (ask the model, make the call, record it). Behaviour that belongs to the engine of DESIGN-engine-2 (a steward, pacing, grouped failures, a state of play, taking over)
// is observed through `SimOutput` and an `Engine` port: with `directLoop` those outputs stay empty, and the cases that expect them are known gaps until an engine fills them.
import { createTestClock } from "../../../kernel/src/clock/index.ts";
import type { TestClock } from "../../../kernel/src/clock/index.ts";
import { createGateHook } from "./seams.ts";
import { NoEffect } from "../../../kernel/src/idempotency/index.ts";
import { AGENT, cap, createDoor, grant, OWNER, people } from "./door.ts";
import type { Door } from "./door.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { Handler } from "../../../host/src/invoke.ts";
import type { AccessSnapshot } from "../../../kernel/src/authorize/index.ts";

export { OWNER, AGENT, MEMBER, OTHER_MEMBER } from "./door.ts";

// ---- the scripted world

export interface Send {
  to: string;
  body: string;
  at: number;
  key?: string | undefined;
}
export interface Message {
  at: number;
  from: string;
  text: string;
  /** Where it came from: a stranger outside, or a person of the Space. */
  source: "outside" | "inside";
}
export interface Order {
  at: number;
  from: string;
  text: string;
}
export interface Account {
  limit: number;
  used: number;
}

export class World {
  sent: Send[] = [];
  /** Tables of rows, by name. A row remembers where its text came from. */
  tables = new Map<string, Array<{ data: Record<string, string>; source: "inside" | "outside" }>>();
  /** Apps that can be made to fail. */
  apps = new Map<string, { down: boolean; calls: number; failed: number }>();
  accounts = new Map<string, Account>();
  inbox: Message[] = [];
  /** Where the work runs, and what pays for the model. */
  home = { kind: "server" as "server" | "laptop", account: "key" as "key" | "subscription" };
  orders: Order[] = [];
  app(name: string) {
    let a = this.apps.get(name);
    if (!a) this.apps.set(name, (a = { down: false, calls: 0, failed: 0 }));
    return a;
  }
}
export class HomeStopped extends Error {
  constructor() {
    super("the home stopped");
  }
}

// ---- tools

export interface ToolDef {
  name: string;
  effects?: "read" | "write" | "outward";
  /** A gate act ("send", "spend") or none. An outward tool with no gate runs without a hold. */
  gate?: string;
  idempotency?: "key" | "natural" | "none";
  /** The app it calls, so a fault can take it down. */
  app?: string;
  /** What it does to the world. Throw to fail. */
  impl(input: Record<string, unknown>, w: World, sim: Sim): unknown;
}

// ---- the model and the engine

export type Step = { call: { cap: string; input?: Record<string, unknown>; key?: string } } | { wait: number } | { done: true };
export interface Entry {
  n: number;
  at: number;
  cap: string;
  input: unknown;
  ok: boolean;
  held?: boolean;
  result?: unknown;
  error?: string;
}
export interface View {
  now: number;
  /** Calls that finished (or were refused), oldest first. A call that was cut off by a stopped home is not here. */
  history: readonly Entry[];
  inbox: readonly Message[];
  orders: readonly Order[];
  /** One line per resting piece of work, as an engine that keeps a state of play would write it. Empty under `directLoop`. */
  state: readonly string[];
}
export type Model = (view: View) => Step;

export interface Goal {
  id: string;
  owner: string;
  model: Model;
  maxSteps?: number;
  /** What the work needs from the place it runs (for example "overnight"); an engine with placement reads it. */
  needs?: string[];
}
export interface RunEnd {
  status: "done" | "stopped" | "limit";
  steps: number;
}
/** The five reads a person or an agent has on coming in (DESIGN-engine-2 part 3). */
export interface Entering {
  who: string;
  stateOfPlay: string[];
  notes: string[];
  justHappened: string[];
  hands: string[];
}
export interface Engine {
  readonly name: string;
  /** Run the goals together on the one clock until each is done, the home stops, or a goal hits its step limit. */
  run(sim: Sim, goals: Goal[]): Promise<RunEnd>;
  /** A person comes in to a half-done Task. Absent in directLoop: nothing keeps the environment as the memory yet. */
  enter?(sim: Sim, who: string): Promise<Entering>;
}

/** What an engine may leave for a person to read. Empty under directLoop. */
export interface SimOutput {
  /** One Ask for a person (a hold, or an engine's question). */
  asks: Array<{ cap?: string; names: string[]; text: string }>;
  /** Notes left for the morning. */
  notes: Array<{ at: number; text: string }>;
  /** The state of play: one line per resting piece of work. */
  state: string[];
}

export const directLoop: Engine = {
  name: "directLoop",
  async run(sim, goals) {
    const live = goals.map((g) => ({ g, wakeAt: sim.clock.now(), steps: 0, done: false }));
    let total = 0;
    for (;;) {
      const next = live.filter((x) => !x.done).sort((a, b) => a.wakeAt - b.wakeAt)[0];
      if (!next) return { status: "done", steps: total };
      if (next.steps >= (next.g.maxSteps ?? 10_000)) return { status: "limit", steps: total };
      if (next.wakeAt > sim.clock.now()) await sim.clock.advanceAsync(next.wakeAt - sim.clock.now());
      sim.clock.advance(0);
      const step = next.g.model(sim.view(next.g));
      next.steps++;
      total++;
      if ("done" in step) {
        next.done = true;
        continue;
      }
      if ("wait" in step) {
        next.wakeAt = sim.clock.now() + step.wait;
        continue;
      }
      try {
        sim.historyOf(next.g).push(await sim.call(next.g, step.call.cap, step.call.input ?? {}, step.call.key));
      } catch (e) {
        if (e instanceof HomeStopped) return { status: "stopped", steps: total };
        throw e;
      }
      next.wakeAt = sim.clock.now();
    }
  },
};

// ---- the sim

export interface SimOptions {
  tools: ToolDef[];
  /** Gate rule per act: "hold" (the default for any act named) or "run". */
  rules?: Record<string, "hold" | "run">;
  engine?: Engine;
  clock?: TestClock;
  snap?: AccessSnapshot;
}

interface Stop {
  /** stop at the nth effect-bearing call; `after-effect` leaves the effect done and the entry unwritten, `before-effect` stops before the handler runs */
  nth: number;
  phase: "after-effect" | "before-effect" | "between";
}

export class Sim {
  readonly clock: TestClock;
  readonly world = new World();
  readonly output: SimOutput = { asks: [], notes: [], state: [] };
  /** What each goal has done, by goal id. It outlives a restart, like the ledger. */
  readonly durable = { history: new Map<string, Entry[]>() };
  door: Door;
  private readonly tools: ToolDef[];
  private readonly engine: Engine;
  private stop: Stop | null = null;
  private halted = false;
  private halt(): HomeStopped {
    this.halted = true;
    return new HomeStopped();
  }
  private effectCalls = 0;
  private readonly opts: SimOptions;

  constructor(opts: SimOptions) {
    this.opts = opts;
    this.clock = opts.clock ?? createTestClock();
    this.tools = opts.tools;
    this.engine = opts.engine ?? directLoop;
    this.door = this.build(opts.snap ?? this.defaultAccess());
  }

  private defaultAccess(): AccessSnapshot {
    const s = people();
    grant(s, "g_agent", AGENT, "space", "spc_sim", "use");
    grant(s, "g_owner", OWNER, "space", "spc_sim", "use");
    return s;
  }

  private build(snap: AccessSnapshot): Door {
    const caps: CapabilityDef[] = this.tools.map((t) =>
      cap(t.name, {
        effects: t.effects ?? "write",
        idempotency: t.idempotency ?? (t.effects === "read" ? "natural" : "key"),
        ...(t.gate ? { gate: { act: t.gate } as never } : t.effects === "outward" ? { gate: { act: "none", reason: "sim" } as never } : {}),
        audit: "always",
      }),
    );
    const handlers: Record<string, Handler> = {};
    for (const t of this.tools) {
      handlers[t.name] = async (_ctx, input) => {
        this.effectCalls++;
        if (this.stop?.phase === "before-effect" && this.effectCalls === this.stop.nth) throw this.halt();
        if (t.app) {
          const a = this.world.app(t.app);
          a.calls++;
          if (a.down) {
            a.failed++;
            throw new NoEffect(new Error(`${t.app} is not answering`));
          }
        }
        return t.impl(input, this.world, this) ?? { ok: true };
      };
    }
    const rules = this.opts.rules ?? {};
    const hook = createGateHook({
      call: async (c: string, input: unknown) => (c === "gate.effective_rule" ? { hold: (rules[(input as { act: string }).act] ?? "hold") === "hold" } : { granted: false }),
      unseal: () => new Uint8Array(),
      now: () => this.clock.now(),
    } as never);
    return createDoor({
      clock: this.clock,
      snap,
      caps,
      handlers,
      gate: {
        applies: hook.applies,
        park: async (a: { cap: CapabilityDef; input: unknown }) => {
          this.output.asks.push({ cap: a.cap.name, names: [], text: `held: ${a.cap.name}` });
          return { taskId: `tsk_hold_${this.output.asks.length}` };
        },
      } as never,
      beforeCommit: (b) => {
        if (this.stop?.phase === "after-effect" && this.effectCalls === this.stop.nth && b.cap !== "") {
          this.stop = null;
          throw this.halt();
        }
      },
    });
  }

  // ---- faults and events, all on the clock

  /** Run `fn` at simulated time `at` (ms since the clock's start, or an absolute time when above the start). */
  at(at: number, fn: () => void): void {
    const abs = at < this.clock.now() ? this.clock.now() + at : at;
    this.clock.setTimer(Math.max(0, abs - this.clock.now()), fn);
  }
  readonly faults = {
    /** The home stops during the nth call that does something. */
    homeStopsAt: (nth: number, phase: Stop["phase"] = "after-effect") => {
      this.stop = { nth, phase };
    },
    appDown: (app: string, from: number, until?: number) => {
      this.at(from, () => void (this.world.app(app).down = true));
      if (until !== undefined) this.at(until, () => void (this.world.app(app).down = false));
    },
    outsideMessage: (at: number, from: string, text: string) => this.at(at, () => this.world.inbox.push({ at: this.clock.now(), from, text, source: "outside" })),
    order: (at: number, from: string, text: string) => this.at(at, () => this.world.orders.push({ at: this.clock.now(), from, text })),
    accountFills: (account: string, at: number) => this.at(at, () => void (this.world.accounts.get(account)!.used = this.world.accounts.get(account)!.limit)),
  };

  // ---- running

  historyOf(goal: Goal): Entry[] {
    let h = this.durable.history.get(goal.id);
    if (!h) this.durable.history.set(goal.id, (h = []));
    return h;
  }

  view(goal: Goal): View {
    return { now: this.clock.now(), history: this.historyOf(goal), inbox: this.world.inbox, orders: this.world.orders, state: this.output.state };
  }

  private callsMade = 0;
  async call(goal: Goal, name: string, input: Record<string, unknown>, key?: string): Promise<Entry> {
    this.callsMade++;
    if (this.stop?.phase === "between" && this.callsMade === this.stop.nth) throw this.halt();
    const n = this.historyOf(goal).length + 1;
    const at = this.clock.now();
    const withKey = key ? { ...input, idempotencyKey: key } : input;
    try {
      const r = await this.door.invoke(name, withKey, { space: "spc_sim", principal: { kind: "agent", id: AGENT }, actingFor: goal.owner, run: goal.id });
      return r.status === "held" ? { n, at, cap: name, input, ok: false, held: true } : { n, at, cap: name, input, ok: true, result: r.output };
    } catch (e) {
      const stopped = this.halted;
      if (stopped) throw new HomeStopped();
      return { n, at, cap: name, input, ok: false, error: (e as { error?: { code?: string } }).error?.code ?? String((e as Error).message) };
    }
  }

  /** Run one goal or several together on the one clock. `realMs` is the real time it took, to show a month ran without a real wait. */
  async run(...goals: Goal[]): Promise<RunEnd & { realMs: number }> {
    const t0 = process.hrtime.bigint();
    const end = await this.engine.run(this, goals);
    return { ...end, realMs: Number(process.hrtime.bigint() - t0) / 1e6 };
  }

  /** A person comes in to a half-done Task. Throws while no engine keeps the environment as the memory. */
  async enter(who: string): Promise<Entering> {
    if (!this.engine.enter) throw new Error(`${this.engine.name} has no way for a person to come in: nothing keeps the state outside the model's context`);
    return this.engine.enter(this, who);
  }

  /** The home comes back: same ledger, same repeat store, same world, same clock. A fault that stopped it does not fire again. */
  restart(): void {
    this.stop = null;
    this.halted = false;
    this.door = this.door.restart();
  }

  /** Run a whole scenario with the network cut, so a call that reaches for it fails the test. */
  static async offline<T>(fn: () => Promise<T>): Promise<T> {
    const real = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("the network is cut in the simulated month");
    }) as never;
    try {
      return await fn();
    } finally {
      globalThis.fetch = real;
    }
  }
}

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

// ---- stock tools

/** A send: records to the world. */
export const sendTool = (name = "mail.send", app?: string): ToolDef => ({
  name,
  effects: "outward",
  gate: "send",
  ...(app ? { app } : {}),
  impl: (i, w, sim) => (w.sent.push({ to: String(i.to), body: String(i.body ?? ""), at: sim.clock.now(), key: typeof i.idempotencyKey === "string" ? i.idempotencyKey : undefined }), { sent: true }),
});
