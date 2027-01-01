// A quiet line in a chat for each thing its agent did without asking because the person said "Always allow", with Ask me again on it.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message, Ran } from "./queries.ts";

type Used = CapMap["gate.allow.used"]["out"]["used"][number];

/** What was done, in words: by itself, and with what it was done to after it. */
const DID: Record<string, readonly [alone: string, to: string]> = {
  send: ["sent a message", "sent a message to"],
  post: ["posted publicly", "posted publicly to"],
  pay: ["made a payment", "paid"],
  delete: ["deleted something", "deleted"],
  transfer: ["handed over ownership", "handed over ownership to"],
  enroll_node: ["added a computer", "added the computer"],
  connection_change: ["changed a connection", "changed the connection to"],
  push_protected: ["pushed changes", "pushed changes to"],
  secret_export: ["exported a secret", "exported a secret to"],
  site_promote: ["published a site", "published"],
  deploy: ["deployed a site", "deployed"],
  signature_send: ["sent a document to sign", "sent a document to sign to"],
  spend_raise: ["raised a spending limit", "raised the spending limit of"],
  signin_change: ["changed how people sign in", "changed the sign-in of"],
  admit: ["let someone in", "let in"],
  authority: ["changed what is allowed", "changed what is allowed for"],
  access: ["changed who has access", "changed the access of"],
  install: ["installed something", "installed"],
};
const ANY = ["did a step", "did a step:"] as const;

/** A name the server keeps for itself says nothing to a person, so the line goes without it. */
const readable = (target: string): boolean => target !== "" && target.split(", ").every((t) => t !== "*" && !/^[a-z]{2,6}_[A-Za-z0-9]+$/.test(t) && !t.startsWith("scope:"));
const short = (s: string): string => (s.length > 80 ? s.slice(0, 79).trimEnd() + "…" : s);

export function ranText(u: Pick<Used, "act" | "target">): string {
  const [alone, to] = DID[u.act] ?? ANY;
  return u.target && readable(u.target) ? `${to} ${short(u.target)}` : alone;
}

/** The whole line, the same on a computer and a phone. */
export const ranLine = (name: string, text: string, state: Ran["state"]): string => `${name} ${text}, under your rule.${state === "off" ? " Asks you again now." : ""}`;

/** Only the person whose rule it is is told. When it cannot be asked there are no lines, and when the rules cannot be read the lines have no button. */
export async function ran(call: LiveCall, threadId: string): Promise<Message[]> {
  const got = (await call("gate.allow.used", { threadId }).catch(() => null)) as Partial<CapMap["gate.allow.used"]["out"]> | null;
  if (!got?.used?.length) return [];
  const rules = (await call("gate.allow.list", {}).catch(() => null)) as Partial<CapMap["gate.allow.list"]["out"]> | null;
  const live = rules?.rules && new Set(rules.rules.map((r) => r.id));
  return [...got.used].sort((a, b) => a.usedAt - b.usedAt).map((u): Message => ({
    k: "line", id: ["ran", u.ruleId, u.cap, u.target ?? "", u.usedAt].join(":"), day: "", at: "", ts: u.usedAt, text: ranText(u),
    ran: { rule: u.ruleId, by: u.agentId, state: !live ? "unknown" : live.has(u.ruleId) ? "on" : "off" },
  }));
}
