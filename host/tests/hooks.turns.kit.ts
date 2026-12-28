// The runner and the made-up log that the two hooks.turns test files share.
import { createHookRunner } from "../src/daemon/consumers.ts";
import type { ModuleHooks } from "../src/daemon/consumers.ts";
import type { Invoke } from "../src/invoke.ts";

export const ev = (seq: number, type: string) => ({
  id: `e${seq}`,
  seq,
  type,
  entity: null,
  entity_id: null,
  enc: 0,
  payload: new TextEncoder().encode("{}"),
  actor: "a",
  trace_id: "t".repeat(32),
  at: 1,
  depth: 0,
  run_id: null,
  device: null,
});
export type Ev = ReturnType<typeof ev>;
export type Run = (e: { seq: number }) => Promise<void> | void;

export const busy = (ms: number): void => {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    /* the consumer's own work */
  }
};

/** Every name is a consumer of the event type with that name, in this order. */
export function runner(db: Map<string, number>, events: Ev[], consumers: Record<string, Run>, after: Record<string, string[]> = {}, elapsed?: () => number, asked?: () => Promise<void> | void) {
  const hooks: ModuleHooks[] = Object.entries(consumers).map(([type, run]) => ({
    module: type,
    periodic: [],
    consumers: [{ name: `m.${type}`, module: type, on: [type], ...(after[type] ? { after: after[type] } : {}), run: (_c: unknown, e: { seq: number }) => run(e) }] as never,
  }));
  const holder: { r?: ReturnType<typeof createHookRunner> } = {};
  const invoke = (async (cap: string, input: unknown) => ({
    status: "ok",
    output: await holder.r!.handlers[cap]!({} as never, input as never),
    traceId: "t",
  })) as unknown as Invoke;
  holder.r = createHookRunner({
    space: "spc_t",
    ...(elapsed ? { elapsed } : {}),
    now: () => 1,
    invoke,
    emitsOf: () => [],
    capOf: () => undefined,
    warn: () => undefined,
    hooks,
    db: {
      all: (_sql: string, name?: unknown) => (db.has(String(name)) ? [{ seq: db.get(String(name)) }] : []),
      run: (sql: string, ...a: unknown[]) => {
        if (sql.startsWith("INSERT")) db.set(String(a[0]), Number(a[1]));
        return { changes: 1 };
      },
    },
    log: {
      read: async (q: { after?: number; limit?: number; types?: readonly string[] }) => {
        await asked?.();
        return events.filter((e) => e.seq > (q.after ?? 0) && (!q.types || q.types.includes(e.type))).slice(0, q.limit ?? 200) as never;
      },
      currentHead: async () => {
        await asked?.();
        return { seq: events.at(-1)?.seq ?? 0 };
      },
    },
  } as never);
  return holder.r;
}

export const PILE = 1_000; // 1 ms each: a second of work, twenty turns
export const pile = (): Ev[] => Array.from({ length: PILE }, (_, i) => ev(i + 1, "long"));
export const zeros = (...types: string[]) => new Map(types.map((t) => [`m.${t}`, 0]));
export const inOrder = Array.from({ length: PILE }, (_, i) => i + 1);
