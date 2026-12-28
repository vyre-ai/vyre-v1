// What a held change of an agent says: which agent, and each part of it that would change. The accounts are named as the person who is asked sees them in the Vault.
import type { CardRow } from "../../../lib/hold-rows.ts";
import { readable } from "../../../lib/hold-fold.ts";
import { thingName } from "../../../lib/thing-name.ts";
import { visibleText, visibleWords } from "../../../lib/visible-text.ts";

type Obj = Record<string, unknown>;
type Read = (cap: string, input: Obj) => Promise<Obj>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const line = (v: unknown): string => visibleText(readable(v), Infinity);
const PAYS: ReadonlySet<string> = new Set(["accountPolicy", "accountKey", "accountFallback", "workKey", "memoryKey"]);

/** The agent by its name, and whether only the account that pays would change. Nothing when the person who is asked can not see the agent. */
export interface AgentChange {
  name: string;
  pays: boolean;
  itself: boolean;
}
export async function agentChange(read: Read, input: unknown, self: string): Promise<AgentChange | undefined> {
  const { agentId, patch } = obj(input);
  if (typeof agentId !== "string") return undefined;
  const name = await thingName(read, { type: "agent", id: agentId });
  const parts = Object.keys(obj(patch));
  return name ? { name: visibleText(name.trim(), 40), pays: parts.length > 0 && parts.every((k) => PAYS.has(k)), itself: agentId === self } : undefined;
}

/** One account for everybody, and none named, in the change or on the agent: it can only fail after the yes. An agent the reader can not see is left to the change itself. */
export async function noAccountNamed(read: Read, input: unknown): Promise<boolean> {
  const { agentId, patch } = obj(input);
  const { accountPolicy, accountKey } = obj(patch);
  if (accountPolicy !== "key" || (typeof accountKey === "string" && accountKey !== "")) return false;
  if (accountKey !== undefined) return true;
  const has = obj((await read("agents.get", { agentId }).catch(() => ({ agent: { accountKey: "unknown" } })))["agent"])["accountKey"];
  return typeof has !== "string" || has === "";
}

const LABELS: Readonly<Record<string, string>> = {
  name: "Name",
  role: "Role",
  model: "Model",
  fallbackModel: "Second model",
  accountPolicy: "Who pays",
  accountKey: "Account",
  accountFallback: "If that one runs out",
  workKey: "Account for its own work",
  memoryKey: "Account for its memory",
  switchOnLimit: "Moves to the next account at a limit",
  helperModels: "Models for its helpers",
  toolsAllowed: "Tools it may use",
  toolsDenied: "Tools it may not use",
  vaultKeys: "Vault keys",
  limits: "Limits",
  handoffs: "Hands work to",
};
const LIMITS: Readonly<Record<string, string>> = {
  runCostMicros: "Limit a run",
  dayCostMicros: "Daily limit",
  monthCostMicros: "Monthly limit",
  turnsPerDay: "Turns a day",
  minutesPerRun: "Minutes a run",
  tokensPerDay: "Tokens a day",
};
const own = (of: Readonly<Record<string, string>>, k: string): string | undefined => (Object.hasOwn(of, k) ? of[k] : undefined);
const labelOf = (k: string): string => {
  const w = k.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return line(w.charAt(0).toUpperCase() + w.slice(1));
};
const limitOf = ([k, v]: [string, unknown]): string => {
  const figure = v === null ? "none" : k.endsWith("Micros") && typeof v === "number" ? `$${Number.isInteger(v / 1e6) ? v / 1e6 : (v / 1e6).toFixed(2)}` : line(v);
  return `${own(LIMITS, k) ?? labelOf(k)} ${figure}`;
};

/** `each`: the read as every reader of the card. An account only one of them can see is named to none of them. */
export async function agentRows(read: Read, each: (cap: string, input: Obj) => Promise<Obj[]>, input: Obj): Promise<CardRow[]> {
  const patch = obj(input["patch"]);
  const seen = Object.keys(patch).some((k) => PAYS.has(k)) ? (await each("providers.list", {})).map((r) => list(r["providers"]).map(obj)) : [];
  const account = (ref: unknown): string => {
    const found = seen.map((accounts) => accounts.find((x) => typeof ref === "string" && x["handle"] === ref));
    const a = found[0];
    if (!a || found.includes(undefined)) return `${line(ref)}, ${seen.length > 1 ? "which not everybody who reads this can see" : "which you can not see"}`;
    return `${line(a["itemName"]) || line(a["name"])} (${a["scope"] !== "mine" ? "shared" : seen.length > 1 ? "private" : "yours"})`;
  };
  const say = (k: string, v: unknown): string => {
    if (v === null || v === "" || (Array.isArray(v) && v.length === 0)) return "None";
    if (k === "accountPolicy") return v === "key" ? "One account, for everybody who chats with it" : v === "asker" ? "Whoever asks, with their own account" : line(v);
    if (k === "accountFallback") return list(v).map(account).join(", then ");
    if (PAYS.has(k)) return account(v);
    if (k === "limits") return Object.entries(obj(v)).map(limitOf).join("\n") || line(v);
    if (typeof v === "boolean") return v ? "Yes" : "No";
    return visibleWords(readable(v));
  };
  const id = input["agentId"];
  const name = typeof id === "string" ? await thingName(read, { type: "agent", id }) : undefined;
  const order = [...Object.keys(LABELS).filter((k) => Object.hasOwn(patch, k)), ...Object.keys(patch).filter((k) => !Object.hasOwn(LABELS, k))];
  return [{ label: "Agent", text: line(name) || line(id) }, ...order.map((k) => ({ label: own(LABELS, k) ?? labelOf(k), text: say(k, patch[k]) }))];
}
