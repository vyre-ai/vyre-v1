// An agent's settings give and take back real keys: one list, the one the Vault enforces. Each key goes through vault.share or vault.unshare as the caller, so the same checks and the same question apply.
import { mintId } from "../../../lib/ids.ts";
import { raise } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";

/** The name of a key, however it was written: "#CRM.api_key", "#CRM" and "crm" are one. */
const bare = (name: string): string => name.replace(/^#/, "").split(".")[0]!.toLowerCase();

async function idOf(ctx: AgentsCtx, name: string): Promise<string> {
  const listed = (await ctx.call!("vault.items.list", { q: name.replace(/^#/, "").split(".")[0], limit: 100 })) as { items: { id: string; handle: string }[] };
  const found = listed.items.find((k) => bare(k.handle) === bare(name));
  if (!found) raise(ctx, "validation.bad_input", `There is no key called ${name} in your Vault.`, { reason: "no_such_key" });
  return found.id;
}

/** Make the keys the agent was given match `wanted`. Every name is looked up first, so a wrong one changes nothing. */
export async function giveKeys(ctx: AgentsCtx, agentId: string, wanted: readonly string[]): Promise<void> {
  if (!ctx.keysOf || !ctx.call) return;
  const have = ctx.keysOf(agentId);
  const added = wanted.filter((w) => !have.some((h) => bare(h) === bare(w)));
  const gone = have.filter((h) => !wanted.some((w) => bare(w) === bare(h)));
  if (added.length === 0 && gone.length === 0) return;
  const take: string[] = [];
  for (const name of gone) take.push(await idOf(ctx, name));
  const give: string[] = [];
  for (const name of added) give.push(await idOf(ctx, name));
  const subject = { kind: "agent", id: agentId };
  for (const id of take) await ctx.call("vault.unshare", { resource: { type: "vault_item", id }, subject, idempotencyKey: mintId("act") });
  const kept = gone.filter((name) => ctx.keysOf!(agentId).includes(name));
  if (kept.length > 0)
    raise(ctx, "validation.bad_input", `This agent also has ${kept.join(", ")} through a group or a folder. Take it away there.`, { reason: "key_from_elsewhere" });
  for (const id of give) await ctx.call("vault.share", { resource: { type: "vault_item", id }, subject, level: "use", idempotencyKey: mintId("act") });
}
