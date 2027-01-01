// The model and account buttons on the product: the chat says who is in it, the engine says what each runs on and which accounts and models there are.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveMap } from "../provider/types.ts";
import { route } from "../../../../lib/route.ts";
import { assistantOf } from "../shell/assistant.ts";
import type { Brain } from "./queries.ts";
import { isEffort, levelsOf } from "./effort.ts";

type Model = CapMap["engine.models.list"]["out"]["models"][number];
interface Here {
  kind?: string;
  projectId?: string;
  agents?: { agentId: string; mode?: string; quiet?: boolean; effort?: string }[];
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** `coming`: only the release's own list is there, which names no default, and the account's is being read right now. `wait` waits for that read. */
const listFor = async (call: LiveCall, threadId: string, accountRef: string, how: { refresh?: true; wait?: true }): Promise<{ models: Model[]; coming: boolean }> => {
  const got = (await call("engine.models.list", { threadId, ...(accountRef ? { accountRef } : {}), ...how })) as CapMap["engine.models.list"]["out"];
  return { models: got.models.filter((m) => m.allowed), coming: got.listed?.source === "shipped" && got.listed.refreshing === true };
};

const rowOf = (m: Model) => {
  const levels = levelsOf(m);
  return {
    id: m.model,
    name: m.title,
    provider: m.provider,
    ...(m.isDefault ? { isDefault: true } : {}),
    ...(levels.length ? { efforts: levels } : {}),
    ...(levels.length && isEffort(m.defaultEffort) && levels.includes(m.defaultEffort) ? { defaultEffort: m.defaultEffort } : {}),
  };
};

/** The fuller of the two usage windows is the one that stops the work, cut to what the screen uses. */
const usedOf = (raw: unknown): { pct: number; resetsAt?: number } | null => {
  const u = raw as CapMap["engine.usage.get"]["out"] | null;
  if (!u) return null;
  const w = [u.session, u.week].filter((x) => !!x).sort((a, b) => b!.pct - a!.pct)[0];
  return w ? { pct: w.pct, ...(w.resetsAt === undefined ? {} : { resetsAt: w.resetsAt }) } : null;
};

export const aiModels: LiveMap = {
  cap: "engine.models.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]), accountRef: str(obj(i)["account"]), refresh: true }),
  out: (raw) => (raw as CapMap["engine.models.list"]["out"]).models.filter((m) => m.allowed).map(rowOf),
};

export const aiUsed: LiveMap = {
  cap: "engine.usage.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]), accountRef: str(obj(i)["account"]) }),
  out: (raw) => usedOf(raw),
};

/** Somebody else's own Assistant: the server says "not found" for it, and it answers nobody but its person. */
const theirs = (agentId: string, call: LiveCall): Promise<boolean> =>
  call("agents.get", { agentId }).then(() => false, (e: unknown) => String(obj(e)["code"] ?? "").endsWith("not_found"));

/**
 * Who answers this person here when nobody is named, by the server's own rule (modules/chat/handlers/no-lead.ts and lib/route.ts): the lead, else the one agent where one alone answers, else the project's lead (`want`), else this person's Assistant.
 * One that is somebody else's own is passed over. Undefined: whoever will answer is not in this chat yet, so there is nobody to set an AI for.
 */
async function answers(thread: Here, want: string, call: LiveCall): Promise<string | undefined> {
  const here = thread.agents ?? [];
  const lead = here.find((m) => m.mode === "lead")?.agentId;
  const routed = route({ agents: here.map((m) => ({ id: m.agentId, mode: "listen" as const, ...(m.quiet ? { quiet: true } : {}) })), ...(thread.kind ? { kind: thread.kind } : {}) }, { author: { kind: "person", id: "" }, mentions: [] });
  const alone = thread.projectId ? routed.responders[0] : here.length === 1 ? here[0]!.agentId : undefined;
  for (const id of new Set([lead, lead ? undefined : alone, want])) {
    if (id && !(await theirs(id, call))) return here.some((m) => m.agentId === id) ? id : undefined;
  }
  if (!here.length) return undefined;
  const own = assistantOf(await call("agents.list", { section: "personal", limit: 100 }))?.agentId;
  return here.find((m) => m.agentId === own)?.agentId;
}

/** Who the menu is about, without its lists: asked again after a message, because the first one can bring somebody in. */
export const answering: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: async (raw, i, _also, call): Promise<string> => (call && (await answers((raw as { thread: Here }).thread, str(obj(i)["agent"]), call))) || "",
};

export const brain: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: async (raw, i, _also, call): Promise<Brain | null> => {
    if (!call) return null;
    const thread = (raw as { thread: Here }).thread;
    const agentId = await answers(thread, str(obj(i)["agent"]), call);
    // nobody in the chat who could be set: no buttons
    if (!agentId) return null;
    // every account this person can use here; one that is signed out, broken or at its cap stays in the list and says so
    const listed = ((await call("engine.accounts.list", { place: "chat" })) as CapMap["engine.accounts.list"]["out"]).accounts.filter((a) => a.usable !== false || a.code === "expired" || a.code === "failed" || a.code === "capped");
    const accounts = listed.filter((a) => (a.status === "ok" || a.status === "untested") && a.usable !== false);
    const threadId = str(obj(i)["thread"]);
    // what this agent runs on here; asking it asks no vendor
    const picked = ((await call("engine.models.list", { threadId, agentId, probe: false })) as CapMap["engine.models.list"]["out"]).picked;
    // the account shown is the one that would pay, asked from the part that decides it: with no pick, or a pick the payment does not follow, the saved one is not it
    const paying = await call("engine.account.resolve", { threadId, agentId, dry: true }).then((r) => str(obj(r)["accountRef"]), () => "");
    // nothing would pay, or it is not one this person can pick: what was picked, else their first account
    const account = (accounts.find((a) => a.ref === paying) ?? accounts.find((a) => a.ref === picked?.accountRef) ?? accounts[0])?.ref ?? "";
    const wait = obj(i)["wait"] === true;
    const { models, coming } = await listFor(call, threadId, account, { refresh: true, ...(wait ? { wait } : {}) });
    // how much of the account is used, read when the chat opens so a full one is said before a message is sent
    const used = account ? usedOf(await call("engine.usage.get", { threadId, agentId, accountRef: account }).catch(() => null)) : null;
    // the thinking level saved for this chat, only when the engine runs it
    const savedEffort = thread.agents?.find((a) => a.agentId === agentId)?.effort ?? "";
    // a pick may be saved under the short name (sonnet) of the row it runs
    const row = (id?: string): string | undefined => (id === undefined ? undefined : models.find((m) => m.model === id || m.alias === id)?.model);
    return {
      agent: agentId,
      models: models.map(rowOf),
      accounts: listed.map((a) => ({ id: a.ref, name: a.title, sub: a.name && a.name !== a.title ? a.name : a.mine ? "Yours" : "Everyone", driver: a.driver, ...(a.provider ? { provider: a.provider } : {}), ...(a.providerId ? { providerId: a.providerId } : {}), ...(a.usable === false && a.code ? { code: a.code, why: a.why ?? "" } : a.status === "expired" || a.status === "failed" ? { code: a.status } : {}) })),
      // the pick, else the account's own default, else what last answered here; never a guess
      model: row(picked?.model) ?? picked?.model ?? models.find((m) => m.isDefault)?.model ?? row(picked?.ran) ?? "",
      account,
      ...(isEffort(savedEffort) ? { effort: savedEffort } : {}),
      used,
      ...(coming ? { coming } : {}),
    };
  },
};

export const brainSet: LiveMap = {
  cap: "engine.set_model",
  input: async (i, call) => {
    const q = obj(i);
    const threadId = str(q["thread"]);
    const accountRef = str(q["account"]);
    const provider = str(q["provider"]);
    const effort = str(q["effort"]);
    let model = str(q["model"]);
    // another account: a model of the old one's maker would not run there, so it gets that account's own
    if (!model && call) {
      const has = (await listFor(call, threadId, accountRef, {})).models;
      model = (has.find((m) => m.isDefault) ?? has[0])?.model ?? "";
    }
    return { threadId, agentId: str(q["agent"]), ...(model ? { model } : {}), ...(provider ? { provider } : {}), ...(accountRef ? { accountRef } : {}), ...(isEffort(effort) ? { effort } : {}) };
  },
  out: () => ({ ok: true }),
};

export const wrote: LiveMap = {
  cap: "engine.turn.of_message",
  input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["messageId"]) }),
  out: (raw) => {
    const turn = (raw as CapMap["engine.turn.of_message"]["out"]).turn as { model?: unknown; effort?: unknown; ranOn?: { name: string }[] } | null | undefined;
    const model = str(turn?.model); // empty when the engine never said which one it ran
    const effort = str(turn?.effort);
    const on = turn?.ranOn?.at(-1)?.name; // it can move while it works: where it ended
    if (!model && !on) return null;
    return { model, ...(isEffort(effort) ? { effort } : {}), ...(on ? { on } : {}) };
  },
};
