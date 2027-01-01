// What the tests of the silent check share: a chat with the real grants and the real Gate hook, and readers that answer what the test says.
import { createCheckedGateHook, createLooker } from "../host/src/daemon/check-hook.ts";
import { inChatHarness } from "../modules/gate/fixtures/db.ts";
import { alice } from "../modules/gate/fixtures/seed.ts";
import { tellStopped } from "../modules/gate/handlers/check.ts";
import { askedIn } from "../lib/asked.ts";
import type { CapabilityDef } from "../packages/contracts/src/types.ts";

/** The first line of a private key, in two parts so the scan for real keys does not take a test for one. */
export const KEY_HEADER = ["-----BEGIN PRIVATE", "KEY-----"].join(" ");
export const mail = { name: "mail.send", v: 1, gate: { act: "send" }, effects: "outward" } as unknown as CapabilityDef;
export const pay = { name: "stripe.charge", v: 1, gate: { act: "pay" } } as unknown as CapabilityDef;
export const terminal = { name: "terminal.run", v: 1, gate: { act: "approve", when: "terminal.is_danger(input.command)" } } as unknown as CapabilityDef;
export const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
export const agent = () => ({ principal: { kind: "agent", id: "agt_0123456789abcdef0123456789abcdef" }, actingFor: alice.id, thread: "thr_0123456789abcdef0123456789abcdef", chatMode: "auto" }) as never;
export const CHAT = "thr_0123456789abcdef0123456789abcdef";

export async function world(o: { admin?: boolean; silent?: boolean; answers?: string[]; rule?: { hold: boolean; adminRule?: boolean }; account?: boolean; outside?: boolean; hides?: boolean | "unread"; words?: { id: string; body: string }[]; files?: Record<string, Buffer> } = {}) {
  const h = inChatHarness({ authorize: () => o.admin === true });
  const said: { messageId: string; threadSeq: number; createdAt: number; author: { kind: string; id: string }; kind: string; body: string; job?: true; pressed?: true }[] = [];
  const asked: { system: string; prompt: string; model?: string }[] = [];
  const checks: unknown[] = [];
  const told: string[] = [];
  let seq = 0;
  const put = (kind: string, author: string, body: string) => {
    const n = ++seq;
    said.push({ messageId: `msg_${String(n).padStart(32, "0")}`, threadSeq: n, createdAt: n, author: { kind: author === "person" ? "person" : author, id: author === "person" ? alice.id : "agt_x" }, kind, body });
    return said.at(-1)!;
  };
  /** the turn ends: the module's consumer says what was stopped */
  const ends = async (): Promise<void> => {
    await tellStopped({ db: h.db, call: async (_cap: string, i: { body: string }) => (told.push(i.body), put("system", "service", i.body)) } as never, CHAT);
  };
  const answers = [...(o.answers ?? [])];
  h.callee("chat.messages.list", () => ({ messages: said, hasMore: false }));
  h.callee("host.hook.call.engine.words_of", () => ({ words: o.words ?? [], typed: said.filter((m) => !m.job).map((m) => m.messageId) }));
  h.callee("host.hook.call.chat.pressed", (i: { input: { messageId: string } }) => ({ pressed: said.some((m) => m.pressed && m.messageId === i.input.messageId) }));
  h.callee("engine.account.resolve", () => (o.account === false ? { accountRef: null, allowed: false } : { accountRef: "acc_1", allowed: true, model: "big-model" }));
  h.callee("settings.get", () => {
    if (o.hides === "unread") throw new Error("not now");
    return { row: { value: o.hides === true } };
  });
  h.callee("engine.accounts.list", () => ({ accounts: [{ ref: "acc_1", driver: "openai" }] }));
  h.callee("engine.models.list", () => ({ models: [{ model: "big-model", allowed: true }, { model: "small-mini", allowed: true }] }));
  h.callee("engine.complete", (i: { system: string; prompt: string; model?: string }) => {
    asked.push(i);
    const text = answers.shift() ?? "HOLD";
    if (text === "DOWN") throw new Error("no answer in time");
    return { text };
  });
  const say = async (body: string): Promise<void> => {
    const m = put("text", "person", body);
    await h.call("gate.grants.ask", { threadId: CHAT, messageId: m.messageId, asked: askedIn(body) }, alice);
  };
  const press = (body: string): void => void (put("text", "person", body).pressed = true);
  const looker = createLooker({ check: async (i) => (checks.push(i), o.silent ? Promise.reject(new Error("no answer")) : h.call("gate.check", i, gate)), file: async (_person, fileId) => o.files?.[fileId] ?? null }, (id) => [id], () => o.outside !== false);
  const hook = createCheckedGateHook({
    call: async (cap, input) => (cap === "gate.effective_rule" ? (o.rule ?? { hold: true, adminRule: false }) : h.call(cap, input, gate)),
    unseal: () => new Uint8Array(),
    now: () => h.now(),
    hold: () => null,
    threads: (id) => [id],
    evaluators: { "terminal.is_danger": (i) => /\brm -rf\b|deploy/.test(String((i as { command: string }).command)) },
  }, looker);
  /** the agent reads a mail: the chat is marked and the words go no further */
  const reads = async (_text: string, source = "mail.message.get"): Promise<void> => {
    await h.call("gate.taint.mark", { threads: [CHAT], source }, gate);
  };
  /** a line under the person's name that they did not type: an agent filled it in, or an Automation sent it */
  const inTheirName = (body: string, mark: { filledBy: string } | { via: unknown }): void => void Object.assign(put("text", "person", body), mark);
  /** a job posts in the person's name, and the message carries no mark of it: only the engine knows they did not type it */
  const jobPosts = (body: string): void => void Object.assign(put("text", "person", body), { job: true });
  return { h, hook, looker, say, press, reads, asked, told, ends, checks, inTheirName, jobPosts, agentSays: (body: string) => void put("text", "agent", body) };
}
export const to = { to: ["sarah@bellarch.com"], subject: "Friday", text: "Friday works." };
