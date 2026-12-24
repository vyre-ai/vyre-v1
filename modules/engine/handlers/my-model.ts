// engine.my_model.get and set: the caller's own choice of model for an agent (my-model.ts). Seeing the agent is enough.
import { myModel, setMyModel } from "../my-model.ts";
import { isSingleMaker, providerOfModel, sameProviderFamily } from "../../../agent/src/accounts/provider.ts";
import { blockedBy } from "./extra/config.ts";
import { actorOf, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";

export async function myModelGet(
  ctx: EngineCtx,
  input: { agentId: string },
): Promise<{ model?: string; provider?: string }> {
  await ctx.call("agents.get", { agentId: input.agentId });
  const mine = myModel(ctx.db, actorOf(ctx), input.agentId);
  return mine ? { model: mine.model, ...(mine.provider ? { provider: mine.provider } : {}) } : {};
}

/** The same refusal as the Settings default: a model the Space does not allow is not kept. */
async function mustAllow(ctx: EngineCtx, model: string, provider: string | undefined): Promise<void> {
  const p = (await ctx.call("engine.policy.get", {})) as { allowedModels?: string[]; allowedProviders?: string[] };
  const allowed = p.allowedProviders ?? [];
  const maker = providerOfModel(model);
  // the model's own name says who makes it, whatever the call says: only a router may carry another maker's model
  const otherMaker =
    maker !== undefined &&
    allowed.length > 0 &&
    (provider === undefined || isSingleMaker(provider)) &&
    !allowed.some((a) => sameProviderFamily(a, maker));
  const why = otherMaker
    ? "policy_model"
    : blockedBy(
        { allowedModels: p.allowedModels ?? [], allowedProviders: allowed, labelProviders: {} },
        { model, ...(provider ? { provider } : {}) },
      );
  if (why !== null)
    raise(ctx, "validation.bad_input", `${model} is not allowed by this Space's AI policy.`, { reason: why });
}

/** No model named: the choice is dropped. */
export async function myModelSet(
  ctx: EngineCtx,
  input: { agentId: string; model?: string; provider?: string },
): Promise<{ ok: true }> {
  // it decides what the person's own account is billed for, so an agent never sets it
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.no_grant", "Only a person chooses their own model for an agent.", { reason: "person_only" });
  await ctx.call("agents.get", { agentId: input.agentId });
  if (input.model) await mustAllow(ctx, input.model, input.provider);
  setMyModel(
    ctx.db,
    actorOf(ctx),
    input.agentId,
    input.model ? { model: input.model, provider: input.provider ?? null } : null,
    ctx.now(),
  );
  return { ok: true };
}
