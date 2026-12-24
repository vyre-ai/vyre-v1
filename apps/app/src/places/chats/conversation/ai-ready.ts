// Before a message is sent, not after it fails (owner, 3 Nov): when the person has no AI account that could pay for their next message in this chat, the composer says so in one quiet line with
// the fix beside it. The answer is engine.account.resolve in dry mode (the caller is the asker; nothing is recorded), so it is the same rule a turn follows: their own account, then the Space
// accounts kept for team chats. An owner or admin is also offered the Space AI key, which covers everyone. Any error reads as ready: a check that cannot answer never nags.
// Anyone else is told who can add one, and can ask them: the same Vault request Add an AI provider sends (vault.request, to the owners and admins). It carries no value.
import { adminOf } from "../../../ai-signin/own-ai.ts";

export type Call = (cap: string, input: unknown) => Promise<unknown>;

export const NO_AI_LINE = "No AI account for this chat yet.";
export const CONNECT_YOURS = "Connect yours";
export const SET_SPACE_KEY = "set a Space AI key";

export interface AiReady {
  ready: boolean;
  admin: boolean;
}

/** Would the caller's next message to this agent here find an account? `admin`: they may set the Space AI key (asked only when not ready). */
export async function aiReady(call: Call, threadId: string, agentId: string): Promise<AiReady> {
  try {
    const r = (await call("engine.account.resolve", { threadId, agentId, dry: true })) as {
      allowed?: boolean;
      why?: string;
    };
    if (r.allowed !== false) return { ready: true, admin: false };
    // Company accounts only, with none set: the person cannot fix it by connecting their own
    const admin = await (call("providers.space_key.get", {}) as Promise<{ mayManage?: boolean }>).then(
      (k) => k.mayManage === true,
      () => false,
    );
    return { ready: false, admin };
  } catch {
    return { ready: true, admin: false };
  }
}

export const ASK_NAME = "AI_key";
export const ASK_REASON =
  "I have no AI account for chats here. Please add one in AI accounts and turn on \"The Space can use this key\".";
export const ASK_FAILED = "That did not send. Try again.";
export const whoCanAddLine = (h: AiHelp): string => `${h.name} (${h.role}) can add one for everyone.`;
export const askLabel = (h: AiHelp): string => `Ask ${h.name}`;
export const askedLine = (h: AiHelp): string => `Asked ${h.name} to add one.`;

export interface AiHelp {
  name: string;
  role: "owner" | "admin";
  /** My request is still waiting for them. */
  asked: boolean;
}

/** Who can add an AI account for everyone (never me), and whether I already asked. Null: nobody else to name, or the people could not be read. */
export async function aiHelp(call: Call, meId: string): Promise<AiHelp | null> {
  try {
    const r = (await call("access.principals.list", { kind: "person", status: "active", limit: 500 })) as {
      principals?: Parameters<typeof adminOf>[0];
    };
    const found = /^(.*) \((owner|admin)\)$/.exec(adminOf(r.principals ?? [], meId) ?? "");
    if (!found) return null;
    const asked = await call("vault.requests.list", { mine: true, state: "waiting" }).then(
      (x) => ((x as { requests?: { name?: string }[] }).requests ?? []).some((q) => q.name === ASK_NAME),
      () => false,
    );
    return { name: found[1]!, role: found[2] as AiHelp["role"], asked };
  } catch {
    return null;
  }
}

/** Sends the request. The server keeps one waiting request per person and name, so a second send makes no second card. */
export async function askForAi(call: Call): Promise<void> {
  await call("vault.request", {
    name: ASK_NAME,
    fields: ["api_key"],
    reason: ASK_REASON,
    idempotencyKey: `ask-ai-key:${globalThis.crypto.randomUUID()}`,
  });
}
