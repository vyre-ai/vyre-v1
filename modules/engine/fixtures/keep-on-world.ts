// A chat with one agent that keeps a list of open steps, for the tests of keep-on.ts.
import { handlers } from "../impl.ts";
import { answer, THREAD, world } from "./wait-world.ts";
import type { DriverEvent, TurnInput } from "../../../agent/src/turn-engine/types.ts";
import type { Step } from "../keep-on.ts";
import { withHeldNotes } from "../held-notes.ts";

export const MIN = 60_000;
export const open = (text = "Send the offer"): Step => ({ text, state: "open" });
export const did = (n: number, name = "records_update", mark = `m${n}`): DriverEvent[] => [
  { type: "block", kind: "tool_call", payload: { id: `c${n}`, name, own: true } },
  { type: "block", kind: "tool_result", payload: { id: `c${n}`, ok: true, mark } },
  ...answer,
];

export interface Plan {
  /** the list the agent writes in round n (undefined: it does not touch it) */
  list?: (n: number) => Step[] | undefined;
  /** what it does in round n */
  does?: (n: number) => DriverEvent[];
  says?: Record<string, (input: never) => unknown>;
  during?: (n: number) => Promise<void> | void;
  /** the chat takes its time with a line, or fails */
  posting?: () => Promise<void> | void;
  /** who can open the chat; nobody asks when it is not given */
  reads?: (person: string) => boolean;
}
export function setup(p: Plan) {
  let opened = false;
  const wrote = new Set<number>();
  const told: Array<{ asker: string; notice: string }> = [];
  const w = world(
    (n) => (p.does ?? ((x) => did(x)))(n),
    async (n) => {
      if (wrote.has(n)) return;
      wrote.add(n);
      const steps = p.list?.(n);
      if (steps) await keep(steps);
      await p.during?.(n);
    },
    p.says,
    p.posting,
    (openSession) => ({
      openSession: withHeldNotes(async (spec) => {
        const inner = await openSession(spec);
        const send = inner.send.bind(inner);
        return Object.assign(inner, { send: (input: TurnInput) => (told.push({ asker: String(input.asker), notice: String(input.notice ?? "") }), send(input)) });
      }),
      ...(p.reads ? { readsChat: (people: readonly string[]) => people.every(p.reads!) } : {}),
    }),
  );
  const agent = { ...w.h.ctx, principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_dana", thread: THREAD };
  const keep = (steps: Step[], ctx: unknown = agent): Promise<unknown> =>
    (async () => handlers["engine.steps.keep"]!(ctx as never, { threadId: THREAD, steps } as never))();
  type Life = Awaited<ReturnType<typeof w.boot>>;
  /** Everything that starts by itself has started and ended. */
  const settle = async (s: Life): Promise<void> => {
    for (let quiet = 0, seen = -1; quiet < 5; ) {
      try {
        await s.engine.idle(THREAD);
      } catch (e) {
        if (!(e instanceof RangeError)) throw e; // nobody opened the chat in this server's life
      }
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      quiet = w.tries() === seen ? quiet + 1 : 0;
      seen = w.tries();
    }
  };
  const say = async (s: Life, body: string, typed = true, who = "usr_dana"): Promise<void> => {
    if (!opened) await w.open(); // it presses Stop, so only before there is a list
    opened = true;
    w.h.advance(1000);
    const got = s.engine.receive({ threadId: THREAD, author: { kind: "person", id: who }, body } as never);
    if (typed) w.h.db.run("INSERT INTO engine_typed_message (message_id, thread_id, at) VALUES (?, ?, ?)", got.messageId, THREAD, w.h.clock.t);
  };
  const look = async (s: Life): Promise<void> => {
    const { periodic } = await import("../impl.ts");
    w.h.advance(MIN);
    await periodic["engine.keep_on"].run(w.h.ctx);
    await settle(s);
  };
  const lists = () => w.h.rows("SELECT * FROM engine_keep");
  const stuck = () => w.told().map((b) => String(b.data["text"])).filter((t) => t.startsWith("Stopped before"));
  return { ...w, agent, keep, settle, say, look, lists, stuck, rounds: told };
}
