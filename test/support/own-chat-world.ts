// A company with a model that does what it is told: an owner, two colleagues and an agent, and short ways to chat, run one tool, save a file and count the questions.
import assert from "node:assert/strict";
import { as, join } from "./people.ts";
import { modelled, ok, pumped } from "./model-space.ts";
import { obey } from "./obey.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
export type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
export const key = (): { idempotencyKey: string } => ({ idempotencyKey: `own-${++n}` });
export const REFUSED = /not open to everyone in this chat/;

export const world = (body: (w: Any) => Promise<void>, who: "team" | "assistant" = "team") => (): Promise<void> =>
  modelled(async (d, owner, _lead, v) => {
    const gave = new Map<string, string>();
    const orders = obey(v, gave);
    const call = async (cap: string, i: object = {}): Promise<Any> => (await ok(d, owner.token, cap as never, { ...key(), ...i } as never)) as Any;
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    await join(d, as(d, owner.token), "Member", "mia", "Mia");
    const hand: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const agent: string = who === "team"
      ? hand
      : await pumped(d, "the Assistant", async () => ((await call("agents.list", { section: "personal", limit: 100 })).agents as Any[]).find((a) => a.role === "assistant")?.agentId ?? null);
    const channel = async (name: string): Promise<Any> => (await call("channels.create", { name, visibility: "public", memberIds: [noah.id], agentIds: [hand] })).channel;
    const bodies = async (threadId: string): Promise<string[]> => ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? ""));
    const chat = async (): Promise<string> => (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
    const cards = async (): Promise<number> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve").length;
    const run = async (threadId: string, tool: string, args: Record<string, unknown>, inChannel = false): Promise<string> => {
      const id = String(++n);
      orders.set(id, [[tool, args]]);
      const answers = async (): Promise<string[]> => (await bodies(threadId)).filter((x) => x.includes("TOOL RESULT"));
      const [had, asked] = [(await answers()).length, await cards()];
      await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }] });
      return pumped(d, `the answer of ${tool}`, async () => { const told = await answers(); return told.length > had ? told.at(-1)! : inChannel && gave.has(id) ? gave.get(id)! : (await cards()) > asked ? "HELD" : null; }).catch(async (e: Error) => { throw new Error(`${e.message}. The chat says: ${JSON.stringify(await bodies(threadId)).slice(0, 1500)}`); });
    };
    // with somebody else's words in the chat, saving waits for a yes; the read of the chat is noted all the same
    const save = async (threadId: string, held = false, inChannel = false): Promise<void> => assert.match(await run(threadId, "files_create", { name: `offer-${++n}.md`, content: { text: "Offer for Fox: 3 days of work" } }, inChannel), held ? /HELD|fil_/ : /fil_/);
    await body({ d, owner, noah, call, channel, bodies, chat, run, save, cards, hand });
  });

export const PLAIN = "The Fox offer is being written";
