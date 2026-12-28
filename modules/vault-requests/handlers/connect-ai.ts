// A Claude account on the connect card: the person pastes the token `claude setup-token` shows them. It is not a connector, so nothing here makes a connection or an item of its own: the token goes through the
// Vault module, by the sign-in a person already has there (providers.subscription_start, then subscription_complete), which tries it with Claude and keeps it in that person's own Mine.
// DECISION: only the person the card was asked for may fill it. An admin can connect a Space service for somebody, never an AI account: it is that person's own.
import { asRow, nid, raise, strOf } from "../projections.ts";
import type { VaultReqCtx } from "../projections.ts";

export const CLAUDE_ACCOUNT = "claude_account";
const PROVIDER = "claude-code";
const FIELD = "setup_token";
const TOKEN = /^sk-ant-oat01-[A-Za-z0-9_-]+$/;
const NAMES = new Set(["claude", "claudecode", "claudeaccount", "claudesubscription", "claudesetuptoken", "claudesetup"]);

/** Does this name mean the person's own Claude account? "Anthropic" is the API key and stays a connector. */
export const isAiAccount = (said: string): boolean => NAMES.has(said.toLowerCase().replace(/[^a-z0-9]+/g, ""));

/** The person's own Claude sign-in as it is now. A list that cannot be read answers that there is none: the card then asks, and saving has its own checks. */
async function signedIn(ctx: VaultReqCtx) {
  try {
    const got = asRow(await ctx.call("providers.list", {}));
    const own = (Array.isArray(got?.["providers"]) ? (got["providers"] as unknown[]) : [])
      .map((p) => asRow(p))
      .filter((p) => p?.["providerKey"] === PROVIDER && p["connection"] === "subscription" && p["scope"] === "mine");
    const best = own.find((p) => p!["state"] === "ok") ?? own[0];
    if (!best) return undefined;
    return { connectionId: String(best["id"]), owner: "mine" as const, state: best["state"] === "ok" ? "active" : "needs_key" };
  } catch (e) {
    ctx.log.warn("connect card: the AI accounts could not be read", { error: e instanceof Error ? e.message : String(e) });
    return undefined;
  }
}

/** The account in the shape of a service, so the card, its pin and the words to the agent are the ones every service has. */
export async function aiAccount(ctx: VaultReqCtx) {
  const connection = await signedIn(ctx);
  return {
    key: CLAUDE_ACCOUNT,
    revision: "1",
    title: "Claude",
    scope: "person" as const,
    fields: [{ name: FIELD, label: "Setup token", optional: false }],
    site: "https://code.claude.com/docs/en/authentication#generate-a-long-lived-token",
    host: "api.anthropic.com",
    hosts: ["api.anthropic.com"],
    builtin: true,
    checks: true,
    ...(connection ? { connection } : {}),
  };
}

/** Try the token and keep it. `wrong`: Claude refused it, or it is no setup token (then it is sent nowhere). `offline`: Claude could not be asked. Any other refusal (a locked Vault) is passed on in its own words. */
export async function keepAiToken(
  ctx: VaultReqCtx,
  row: { id: string; asker_id?: string | null; requester_id: string },
  me: string,
  given: ReadonlyMap<string, string>,
): Promise<{ result: "wrong" | "offline" } | { result: "kept"; itemId: string }> {
  if ((row.asker_id ?? row.requester_id) !== me)
    raise(ctx.trace.traceId, "permission.no_grant", "Only the person this was asked for can sign in to their own account.");
  // a terminal breaks a long token over two lines, and a paste brings the break along
  const token = (given.get(FIELD) ?? "").replace(/\s+/g, "");
  if (!TOKEN.test(token)) return { result: "wrong" };
  try {
    const flow = asRow(
      await ctx.call("providers.subscription_start", { providerKey: PROVIDER, idempotencyKey: `${row.id}:ai:${nid("att")}` }),
    );
    const got = asRow(await ctx.call("providers.subscription_complete", { flowId: String(flow?.["flowId"]), code: token }));
    const itemId = strOf(asRow(got?.["provider"])?.["itemId"]);
    return itemId ? { result: "kept", itemId } : { result: "offline" };
  } catch (e) {
    const code = (e as { error?: { code?: unknown } } | null)?.error?.code;
    if (code === "provider.auth_failed") return { result: "wrong" };
    if (code === "provider.network") return { result: "offline" };
    throw e;
  }
}
