// A small company on a real server for what an agent had read and where it may put the words: Olivia's agent may open a closed task, Noah and Adam may not (used by the *-words-ways live tests).
import assert from "node:assert/strict";
import { boot, connect, hostLog, newAgent, onOrder, seededDir, waitFor } from "./memory-live-kit.ts";
import { SPACE_KEY, vendor } from "./member-key-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
export const key = (): { idempotencyKey: string } => ({ idempotencyKey: `ways-${++n}` });
export const tool = (name: string, input: object): string => `TOOL ${name} ${JSON.stringify(input)}`;

/** Every message to the agent is an order that says which tools it uses. */
function order(lines: readonly string[]): string {
  const body = `Order ${++n} please`;
  onOrder.set(body, lines.join("\n"));
  return body;
}

export async function company() {
  const session = (h: Record<string, string | undefined>): Any => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  const d: Any = await boot(seededDir(), undefined, undefined, { now: () => Date.now(), session } as never);
  const as = (who: string, cap: string, input: object): Promise<Any> => okAs(d, who, cap, input) as Promise<Any>;
  const olivia = (cap: string, input: object): Promise<Any> => as("usr_olivia", cap, { ...input, ...key() });
  const pump = async (): Promise<void> => void (await d.hooks?.pump?.());
  await connect(d);
  let stub: Awaited<ReturnType<typeof vendor>> | undefined;
  /** The company's shared AI key: whoever has no account of their own runs on it. */
  const sharedKey = async (): Promise<void> => {
    stub ??= await vendor();
    const { endpoint } = await olivia("providers.custom_add", { name: "Stub", baseUrl: stub.base, apiKey: SPACE_KEY, scope: "mine" });
    await olivia("providers.space_key.set", { providerKey: endpoint.key, apiKey: SPACE_KEY });
  };
  const agent: string = (await newAgent(d, "Starter")).id;
  const diary = (await olivia("agents.create", { name: "Diary", role: "Helps", sharing: "me" })).agent.agentId;
  /** A task only Olivia can open: it is with an agent she keeps to herself. */
  const hers = async (title: string): Promise<string> => (await olivia("tasks.create", { title, assigned: { kind: "agent", id: diary } })).task.id;
  const closed = await hers("Limit is 310k");
  for (const who of ["usr_noah", "usr_adam"]) await assert.rejects(as(who, "tasks.get", { taskId: closed }), `${who} may not open the task`);

  const channel = async (name: string, memberIds: string[]): Promise<string> =>
    (await olivia("channels.create", { name, visibility: "invite", memberIds, agentIds: [agent] })).channel.mainThreadId;
  /** A new private chat of Olivia with the agent, where it asks nothing. */
  const chat = async (): Promise<string> => {
    const threadId = (await olivia("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
    await as("usr_olivia", "threads.set_mode", { threadId, mode: "never" });
    return threadId;
  };
  /** Somebody comes into a chat. The agent opens nothing closed while they are in it, so what it has to know it reads before. */
  const letIn = async (who: string, threadId: string): Promise<void> => void (await as("usr_olivia", "threads.members.add", { threadId, personId: who, ...key() }));
  /** The same with somebody else in it. */
  const room = async (who: string): Promise<string> => {
    const threadId = await chat();
    await letIn(who, threadId);
    return threadId;
  };
  const say = async (who: string, threadId: string, ...lines: string[]): Promise<void> =>
    void (await as(who, "chat.post", { threadId, body: order(lines), mentions: [{ kind: "agent", id: agent }], ...key() }));
  /** One request of somebody; answers with what the tools said, or that the answer went to her privately. */
  const turnOf = async (who: string, threadId: string, ...lines: string[]): Promise<string> => {
    const under = async (): Promise<string[]> => ((await as(who, "threads.list", { parentThreadId: threadId })).threads as Any[]).map((t) => t.threadId);
    // in a channel the agent answers in the thread under the message
    const answers = async (): Promise<Any[]> =>
      (await Promise.all([threadId, ...(await under())].map(async (id) => (await as(who, "chat.messages.list", { threadId: id })).messages as Any[]))).flat().filter((m) => /TOOL RESULT|sent you the details privately|can not answer that here/.test(String(m.body)));
    const was = new Set((await answers()).map((m) => m.id ?? m.messageId));
    await say(who, threadId, ...lines);
    return waitFor(async () => {
      await pump();
      const fresh = (await answers()).find((m) => !was.has(m.id ?? m.messageId));
      return fresh ? String(fresh.body) : null;
    }).catch(async (e: unknown) => {
      const { messages } = await as(who, "chat.messages.list", { threadId });
      throw new Error(`no answer: ${JSON.stringify(messages.map((m: Any) => [m.author?.kind, m.kind, m.body, m.error])).slice(0, 1500)}; ${hostLog(d).slice(-1500)}`, { cause: e });
    }) as Promise<string>;
  };
  const turn = (threadId: string, ...lines: string[]): Promise<string> => turnOf("usr_olivia", threadId, ...lines);
  /** What somebody gets when they open something, as text; a refusal is text too. */
  const sees = (who: string, cap: string, input: object): Promise<string> =>
    as(who, cap, input).then((x) => JSON.stringify(x), (e: unknown) => `REFUSED ${e instanceof Error ? e.message : JSON.stringify(e)}`);
  const stop = async (): Promise<void> => {
    onOrder.clear();
    await d.stop();
    await stub?.close();
  };
  return { d, as, olivia, pump, sharedKey, agent, hers, read: tool("tasks_get", { taskId: closed }), channel, chat, letIn, room, say, turn, turnOf, sees, stop };
}
export type Company = Awaited<ReturnType<typeof company>>;
