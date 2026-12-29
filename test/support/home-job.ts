// Home as a person uses it, for the tests of jobs typed there: a booted server with a stand-in for the AI that sends what it is told to send.
import assert from "node:assert/strict";
import { boot, connect, scriptedModel, seededDir, waitFor } from "./live.ts";
import { as, join } from "./people.ts";

type Line = { messageId: string; body?: string; author: { kind: string; id: string }; blocks?: { type: string; data?: Record<string, unknown> }[] };
type Thread = { threadId: string; parentMessageId?: string };

export const PEOPLE = ["Noah", "Mia", "Ben", "Ida", "Tom"];
export const order = (n: number, who = "Noah"): string => `Message ${who} that light ${n} is on`;
export const SENT = "Noah has it.";
const WAITS = "It waits.";
/** an order with this in it: the job asks a question instead of sending */
export const ASKS = "ask which light";

export async function home(people = 1) {
  const ids = new Map<string, string>();
  /** what the agent was given to read, by chat; and what to do in a chat before its last words */
  const read = new Map<string, string>();
  const before: { act?: (threadId: string, messageId: string) => void; end?: (threadId: string) => void; send?: (threadId: string, body: string) => Promise<void> } = {};
  const d = await boot(
    seededDir(),
    scriptedModel(async function* (input, run) {
      read.set(input.threadId, JSON.stringify([input.history, input.context ?? null]));
      const said = /^Message (\w+) that (light (\d+) is on)$/.exec(input.trigger?.body ?? "");
      if (/^What became of it/.test(input.trigger?.body ?? "")) {
        yield* run("tool_search", { query: "chat_messages_list" });
        const r = yield* run("chat_messages_list", { threadId: input.threadId });
        return yield { type: "text", text: JSON.stringify(r).includes(SENT) ? "I read it." : `Not there: ${JSON.stringify(r).slice(0, 900)}` };
      }
      const many = /^Message Noah: (.+)$/.exec(input.trigger?.body ?? "");
      if (many) {
        yield { type: "text", text: "On it. " };
        for (const body of many[1]!.split(" / ")) {
          await before.send?.(input.threadId, body);
          if (body === "show me the plan") {
            yield* run("plan_propose", { threadId: input.threadId, title: "Hall lights", steps: [{ text: "Buy bulbs" }], idempotencyKey: "home-job-plan" });
            return;
          }
          if (body === ASKS) {
            yield* run("ask_question", { threadId: input.threadId, prompt: "Which light?", mode: "single", options: [{ key: "a", label: "Green" }, { key: "b", label: "Blue" }], idempotencyKey: "home-job-ask" });
            return;
          }
          yield* run("message_person", { to: ids.get("Noah"), body, idempotencyKey: body.replace(/\W/g, "-") });
        }
        return yield { type: "text", text: "Finished." };
      }
      if (!said) return yield { type: "text", text: "Hello." };
      yield { type: "text", text: "On it. " };
      before.act?.(input.threadId, input.trigger!.id);
      const r = yield* run("message_person", { to: ids.get(said[1]!), body: said[2], idempotencyKey: `job-${said[3]}` });
      before.end?.(input.threadId);
      yield { type: "text", text: r.ok ? SENT : WAITS };
    }),
  );
  await connect(d);
  const mine = as(d, d.token);
  const did = async (cap: string, input: Record<string, unknown> = {}) => {
    const r = await mine(cap, input);
    assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const { agentId } = (await did("agents.create", { name: "Juno", role: "Chief of Staff", sharing: "me" })).agent;
  await did("agents.set_chief", { agentId });
  for (const name of PEOPLE.slice(0, people)) ids.set(name, (await join(d, mine, "Member", name.toLowerCase(), name)).id);
  const main = (await did("threads.main", { agentId })).thread.threadId as string;
  const under = async (messageId: string): Promise<Thread[]> =>
    ((await did("threads.list", { parentThreadId: main })).threads as Thread[]).filter((t) => t.parentMessageId === messageId);
  const lines = async (threadId: string): Promise<Line[]> => {
    await d.hooks?.pump?.();
    return (await did("chat.messages.list", { threadId, limit: 100 })).messages;
  };
  const mark = (threadId: string): void => void d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail:x', ?)", threadId, Date.now());
  const marked = (threadId: string): boolean => d.db!.all("SELECT 1 FROM gate_taint WHERE thread_id = ?", threadId).length > 0;
  return {
    d,
    did,
    read,
    before,
    mark,
    marked,
    main,
    lines,
    type: async (body: string): Promise<string> => (await did("chat.to_assistant", { body })).message.messageId,
    under,
    /** what stands in Noah's own chat, whatever the agent was told */
    got: (words: readonly string[]): string[] =>
      words.filter((w) => d.db!.all("SELECT 1 FROM chat_message m JOIN chat_thread_member p ON p.thread = m.thread WHERE p.principal = ? AND m.body = ?", ids.get("Noah")!, w).length > 0),
    held: async (): Promise<number> => (await did("gate.holds.list", { states: ["held"] })).holds.length,
    quiet: () =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        const open = [main, ...((await did("threads.list", { parentThreadId: main })).threads as Thread[]).map((t) => t.threadId)];
        const busy = await Promise.all(open.map((threadId) => did("engine.turns.list", { threadId, state: ["queued", "running"], limit: 1 })));
        return busy.every((b) => b.turns.length === 0) ? true : null;
      }),
  };
}

export type Home = Awaited<ReturnType<typeof home>>;

/** Types an order for one message to Noah, waits until the job is in its thread and about to send, does `then`, and lets it go on. */
export async function meanwhile(h: Home, body: string, then: (at: { id: string; job: string }) => Promise<unknown>): Promise<void> {
  let go!: () => void, there!: () => void;
  const open = new Promise<void>((r) => (go = r));
  const reached = new Promise<void>((r) => (there = r));
  h.before.send = async (threadId) => {
    if (threadId === h.main) return;
    there();
    await open;
  };
  const id = await h.type(body);
  const job = await waitFor(async () => (await h.lines(h.main), (await h.under(id))[0] ?? null));
  await h.lines(job.threadId);
  await reached;
  await then({ id, job: job.threadId });
  await h.lines(h.main);
  delete h.before.send;
  go();
  await waitFor(async () => (await h.lines(job.threadId)).some((m) => (m.body ?? "").includes("Finished.")) || (await h.held()) > 0 || null, 30_000);
  await h.quiet();
}
