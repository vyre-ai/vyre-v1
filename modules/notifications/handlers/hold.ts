// What kind of hold a notification's request is, from the Gate's own record of it (the act it holds and the capability it holds), so the lock screen knows which ones may be allowed with a press. Money, keys and code are never
// allowed from the lock screen: the shell opens the card and the person reads what is being approved.
import type { NotifCtx } from "../projections.ts";

export type HoldKind = "send" | "money" | "keys" | "code" | "delete" | "other";
/** The kinds a press may not allow. */
export const OPEN_TO_DECIDE: ReadonlySet<HoldKind> = new Set(["money", "keys", "code"]);
/** The acts a press may allow, when nothing in the held capability's scope says otherwise: a message, a post, a signature sent, a delete, an erase, an ordinary approval. Every other act (authority, access, admit, install, transfer, an enrolment, and any act the Gate gains later) is opened and read. */
const ONE_PRESS_ACTS: ReadonlySet<string> = new Set(["send", "post", "signature_send", "delete", "agent_erase", "approve"]);

const BY_ACT: Readonly<Record<string, HoldKind>> = {
  send: "send",
  post: "send",
  signature_send: "send",
  pay: "money",
  spend_raise: "money",
  secret_export: "keys",
  connection_change: "keys",
  signin_change: "keys",
  deploy: "code",
  push_protected: "code",
  github_approval: "code",
  site_promote: "code",
  install: "code",
  delete: "delete",
  agent_erase: "delete",
};
/** The scope of the held capability can say more than the act does: a Vault capability is keys, a payments one is money, a code host one is code. */
const BY_SCOPE: ReadonlyArray<readonly [RegExp, HoldKind]> = [
  [/^vault\./, "keys"],
  [/^(stripe|billing)\./, "money"],
  [/^(git|github|ci|sites)\./, "code"],
];

export function holdKindOf(act: string, capName: string): HoldKind {
  for (const [re, kind] of BY_SCOPE) if (re.test(capName)) return kind;
  return BY_ACT[act] ?? "other";
}

/** May a press allow this hold? Only an ordinary act whose scope is not money, keys or code. Authority, an act nobody here knows, and an act that is missing are all "open it to decide", whatever the scope. */
export function mayAllowByPress(act: string, capName: string): boolean {
  return ONE_PRESS_ACTS.has(act) && !OPEN_TO_DECIDE.has(holdKindOf(act, capName));
}

type Hold = { taskId?: string; act?: string; capName?: string; expiresAt?: number };
const PAGE = 200;

/**
 * The kind of every open hold, by the task it waits on. undefined when the Gate cannot be asked: a caller that needs the answer to allow something treats that as "open it to decide", never as "ordinary". A task that is not a hold
 * is simply not in the map.
 */
export async function holdKinds(ctx: NotifCtx): Promise<Map<string, { kind: HoldKind; press: boolean; expiresAt?: number }> | undefined> {
  if (!ctx.call) return undefined;
  try {
    const out = (await ctx.call("gate.holds.list", { states: ["held"], limit: PAGE })) as { holds?: Hold[] } | null;
    const map = new Map<string, { kind: HoldKind; press: boolean; expiresAt?: number }>();
    for (const h of out?.holds ?? []) {
      if (typeof h.taskId !== "string") continue;
      const act = String(h.act ?? "");
      const cap = String(h.capName ?? "");
      map.set(h.taskId, {
        kind: holdKindOf(act, cap),
        press: mayAllowByPress(act, cap),
        ...(typeof h.expiresAt === "number" ? { expiresAt: h.expiresAt } : {}),
      });
    }
    return map;
  } catch {
    return undefined;
  }
}
