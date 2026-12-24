// The AI accounts an automation may run on, asked of the engine: the one rule behind the picker, the check at save (key-steps.ts) and the check when it goes live (handlers/defs.ts).
import type { AutoCtx } from "./projections.ts";

/** One AI account as engine.accounts.list { place: "automation" } answers it: the same rule the resolver applies, with the reason when it cannot run an automation. */
export interface AccountLite {
  ref: string;
  providerId?: string;
  name?: string;
  title: string;
  mine: boolean;
  status: string;
  usable?: boolean;
  why?: string;
  aliases?: string[];
}

/** Null when the engine did not answer. Without `runsAs` it is what the picker shows: a Space account counts only when it is kept for automations. */
export async function aiAccounts(
  ctx: AutoCtx,
  how: { runsAs?: "space" | "person"; explicit?: true } = {},
): Promise<AccountLite[] | null> {
  if (!ctx.call) return null;
  try {
    const r = (await ctx.call("engine.accounts.list", { place: "automation", ...how })) as {
      accounts?: AccountLite[];
    } | null;
    return Array.isArray(r?.accounts) ? r.accounts : [];
  } catch {
    return null;
  }
}

/** Every way a step may name this account. */
export const refsOf = (p: AccountLite): string[] =>
  [p.ref, p.providerId, ...(p.aliases ?? []), p.name].filter((x): x is string => typeof x === "string" && x !== "");
