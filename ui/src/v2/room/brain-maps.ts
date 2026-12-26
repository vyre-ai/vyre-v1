// The model and account buttons on the product: the chat says who is in it, the engine says what each runs on and which accounts and models there are.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveMap } from "../provider/types.ts";
import type { Brain } from "./queries.ts";

type Model = CapMap["engine.models.list"]["out"]["models"][number];
interface Member {
  agentId: string;
  mode?: string;
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

const modelsFor = async (call: LiveCall, threadId: string, accountRef: string, refresh: boolean): Promise<Model[]> =>
  ((await call("engine.models.list", { threadId, ...(accountRef ? { accountRef } : {}), ...(refresh ? { refresh: true } : {}) })) as CapMap["engine.models.list"]["out"]).models.filter((m) => m.allowed);

const rowOf = (m: Model) => ({ id: m.model, name: m.title, provider: m.provider, ...(m.isDefault ? { isDefault: true } : {}) });

export const aiModels: LiveMap = {
  cap: "engine.models.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]), accountRef: str(obj(i)["account"]), refresh: true }),
  out: (raw) => (raw as CapMap["engine.models.list"]["out"]).models.filter((m) => m.allowed).map(rowOf),
};

export const aiUsed: LiveMap = {
  cap: "engine.usage.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]), accountRef: str(obj(i)["account"]) }),
  out: (raw) => {
    // the fuller of the two windows is the one that stops the work
    const u = raw as CapMap["engine.usage.get"]["out"];
    return [u.session, u.week].filter((w) => !!w).sort((a, b) => b!.pct - a!.pct)[0] ?? null;
  },
};

export const brain: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: async (raw, i, _also, call): Promise<Brain | null> => {
    const members = (raw as { thread: { agents?: Member[] } }).thread.agents ?? [];
    const want = str(obj(i)["agent"]);
    const member = members.find((m) => m.agentId === want) ?? members.find((m) => m.mode === "lead") ?? members[0];
    // nobody in the chat who could be set: no buttons
    if (!member || !call) return null;
    // every account this person can use here; one that is signed out, broken or at its cap stays in the list and says so
    const listed = ((await call("engine.accounts.list", { place: "chat" })) as CapMap["engine.accounts.list"]["out"]).accounts.filter((a) => a.usable !== false || a.code === "expired" || a.code === "failed" || a.code === "capped");
    const accounts = listed.filter((a) => (a.status === "ok" || a.status === "untested") && a.usable !== false);
    const threadId = str(obj(i)["thread"]);
    // what this agent runs on here; asking it asks no vendor
    const picked = ((await call("engine.models.list", { threadId, agentId: member.agentId, probe: false })) as CapMap["engine.models.list"]["out"]).picked;
    // the account shown is the one that would pay, asked from the part that decides it: with no pick, or a pick the payment does not follow, the saved one is not it
    const paying = await call("engine.account.resolve", { threadId, agentId: member.agentId, dry: true }).then((r) => str(obj(r)["accountRef"]), () => "");
    // nothing would pay, or it is not one this person can pick: what was picked, else their first account
    const account = (accounts.find((a) => a.ref === paying) ?? accounts.find((a) => a.ref === picked?.accountRef) ?? accounts[0])?.ref ?? "";
    const models = await modelsFor(call, threadId, account, true);
    // a pick may be saved under the short name (sonnet) of the row it runs
    const inUse = models.find((m) => m.model === picked?.model || (picked?.model !== undefined && m.alias === picked.model))?.model;
    return {
      models: models.map(rowOf),
      accounts: listed.map((a) => ({ id: a.ref, name: a.title, sub: a.name && a.name !== a.title ? a.name : a.mine ? "Yours" : "Everyone", driver: a.driver, ...(a.provider ? { provider: a.provider } : {}), ...(a.usable === false && a.code ? { code: a.code, why: a.why ?? "" } : a.status === "expired" || a.status === "failed" ? { code: a.status } : {}) })),
      model: inUse ?? picked?.model ?? models.find((m) => m.isDefault)?.model ?? "",
      account,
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
    let model = str(q["model"]);
    // another account: a model of the old one's maker would not run there, so it gets that account's own
    if (!model && call) {
      const has = await modelsFor(call, threadId, accountRef, false);
      model = (has.find((m) => m.isDefault) ?? has[0])?.model ?? "";
    }
    return { threadId, agentId: str(q["agent"]), ...(model ? { model } : {}), ...(provider ? { provider } : {}), ...(accountRef ? { accountRef } : {}) };
  },
  out: () => ({ ok: true }),
};
