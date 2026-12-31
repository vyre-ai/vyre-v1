// Who is a trusted service (P-SEC_10). Several modules let a principal of kind "service" do what a person may not: act for every task slot, handle every hold, list every Run, read anyone's digest, schedule as anyone.
// That is right for the host and for the system services it runs, and wrong for a service principal a tenant can create: a Space Automation runs as its own svc_<32 hex>, a public form submits as svc_form_<id>, a site
// container as svc_site_<hex>. Those hold only the grants they were given, so they are never trusted by kind alone. The gateway never makes a caller a service at all: sessions are people (kind person) and signed-out
// callers are actors (kind actor, ruling 67); a service reaches a handler only from the host's own seams or by a module's nested call keeping the identity it was called with.
export interface PrincipalLike {
  kind: string;
  id: string;
}

export const HOST_SERVICE = "svc_host";

/** The server itself: the hooks, the scheduler and the engine seams run as this. */
/**
 * The host's own replays: calls the host makes by itself, on its own data, before any request is served, whose nested calls were approved when the work they repeat was first done. Only these capabilities,
 * only for the host service with preAuth and not forwarded (host/src/invoke.ts). Every other host call that carries someone's request (an engine turn, members.accept, a scheduled send) still asks.
 */
export const HOST_REPLAYS: ReadonlySet<string> = new Set(["governance.tombstones.reapply"]);

export const isHostService = (p: PrincipalLike | null | undefined): boolean =>
  !!p && p.kind === "service" && p.id === HOST_SERVICE;

const TENANT_SERVICE: readonly RegExp[] = [/^svc_form_/, /^svc_site_/, /^svc_[0-9a-f]{32}$/];

/** A service principal a tenant can create: a Space Automation, a public form, a site. */
export const isTenantService = (p: PrincipalLike | null | undefined): boolean =>
  !!p && p.kind === "service" && TENANT_SERVICE.some((re) => re.test(p.id));

/** The services the host itself runs, by name. An allow-list: any other service id (a tenant's, a legacy one, one nobody has heard of) is not one of them. */
export const HOST_OWN_SERVICES: ReadonlySet<string> = new Set(["svc_host", "svc_engine", "svc_sync"]);
export const isHostOwnService = (p: PrincipalLike | null | undefined): boolean =>
  !!p && p.kind === "service" && HOST_OWN_SERVICES.has(p.id);

/** The source of a grant somebody holds because a person put them on a task that lives under an agent (host/src/gateway/task-named.ts). */
export const ON_TASK = "on-task";

/** The start of the source of a grant a company Automation's service holds because a person turned it on or saved it: automation:<its id> (modules/access/handlers/share.ts automationSenders). */
export const FOR_AUTOMATION = "automation:";

/** A service the host runs (svc_host, svc_engine, svc_sync...), never one a tenant made. This is what "a service caller acts for every slot" means. */
export const isTrustedService = (p: PrincipalLike | null | undefined): boolean =>
  !!p && p.kind === "service" && !isTenantService(p);

/**
 * The connectors whose own code records what a paid tool cost (engine.spend.record_tool). The call is theirs by construction: the capability whose handler makes it (ctx.callerCap, set by the pipeline) must be on this list,
 * and the price comes from the connector's code, never from what a caller sent. Any other capability a person or an agent nests through is refused, and so is a direct call from an agent.
 */
export const TOOL_COST_CALLERS: readonly string[] = ["resend.send_email", "twilio.sms.send", "telephony.ingest_status", "talk.session_end", "talk.speak", "talk.read_aloud"];
export const isToolCostCall = (ctx: {
  depth?: number | undefined;
  principal?: PrincipalLike | undefined;
  forwarded?: boolean | undefined;
  callerCap?: string | undefined;
}): boolean =>
  isHostOwnService(ctx.principal) ||
  (!isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerCap !== undefined && TOOL_COST_CALLERS.includes(ctx.callerCap));

/**
 * The budget door's calls into the engine (engine.spend.used, limit, limits_of, charge, ask_raise): the host's own services only, or a nested call whose callerCap is on this list. The list is empty: the door is the host's
 * own code. Never any nested call, so an automation step or an agent nesting through another capability cannot reach them.
 */
/**
 * Who may ask talk.speak for a sentence of an agent's voice: the host's own service, or a nested call made by huddles.say. Nothing else: a person, an agent, or any other capability nesting through is refused,
 * so the Space's voice key is spent only by a huddle that has already checked the floor, the budget and the length.
 */
export const SPEECH_CALLERS: readonly string[] = ["huddles.say", "huddles.read_reply"];
export const isSpeechCall = (ctx: {
  depth?: number | undefined;
  principal?: PrincipalLike | undefined;
  forwarded?: boolean | undefined;
  callerCap?: string | undefined;
}): boolean =>
  isHostService(ctx.principal) ||
  (!isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerCap !== undefined && SPEECH_CALLERS.includes(ctx.callerCap));
export const BUDGET_CALLERS: readonly string[] = ["huddles.say", "huddles.read_reply", "talk.read_aloud"];
export const isBudgetCall = (ctx: {
  depth?: number | undefined;
  principal?: PrincipalLike | undefined;
  forwarded?: boolean | undefined;
  callerCap?: string | undefined;
}): boolean =>
  isHostOwnService(ctx.principal) ||
  (!isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerCap !== undefined && BUDGET_CALLERS.includes(ctx.callerCap));

/**
 * The system halves of sign-in, devices, audit and sessions are for other modules and the host, not for a person typing a URL. A call another capability made carries depth above zero; a call from the gateway
 * carries zero. The host (svc_host) may call them directly. A call another module only forwarded for someone (ctx.forwarded) is that someone's own call and is refused.
 */
export const isSystemCall = (ctx: {
  depth?: number | undefined;
  principal?: PrincipalLike | undefined;
  forwarded?: boolean | undefined;
}): boolean => isHostService(ctx.principal) || (!isForwarded(ctx) && (ctx.depth ?? 0) > 0);

/**
 * A call another module only forwarded for someone (CallOpts.asCaller: a schedule a person stored, a template's step, a Kit's step) carries that someone's standing, not the module's. It runs one level down like module
 * code, so every check that trusts "a call another capability made" (depth above zero, or a server origin) must refuse it first. The host's own identity stays trusted: no member can be it.
 */
export const isForwarded = (ctx: { forwarded?: boolean | undefined }): boolean => ctx.forwarded === true;

/**
 * The turn engine keeping its own books (engine.turn.start, engine.lease.acquire and the like): the host's own services, or the engine itself, which records a turn as the person it ran for. The host sets the
 * origin of a call and no client can name one, so a person's or an agent's own call, a nested call and a forwarded one are all refused.
 */
export const isEngineCall = (ctx: {
  depth?: number | undefined;
  principal?: PrincipalLike | undefined;
  forwarded?: boolean | undefined;
  origin?: string | undefined;
}): boolean =>
  isHostOwnService(ctx.principal) ||
  (!isForwarded(ctx) && (ctx.depth ?? 0) === 0 && ctx.origin === "engine" && ctx.principal?.kind === "person");

/**
 * A person's own press: a person, and not a call that came through the MCP door or from a terminal sign-in. Under the setup grant (owner ruling 3 Nov) an outside agent's call runs as its person, but it is still the agent's act:
 * it never writes what only a press may write, such as an automation's standing permission to send (docs/ask-the-person.md).
 */
export const isPersonPress = (ctx: { principal?: PrincipalLike | undefined; origin?: string | undefined }): boolean =>
  !!ctx.principal && ctx.principal.kind === "person" && ctx.origin !== "mcp" && ctx.origin !== "terminal";

/**
 * A person's own direct call with their session: the app or the API ("user"), or their own offline writes ("sync"), and never on someone's behalf. An allowlist, not a denylist: a call the
 * engine, a hook, a schedule or any other part of the server makes as a person is not their press (review 12 Nov, 7). What an Automation runs as, and who starts an agent's waiting task, count
 * only this.
 */
export const OWN_PRESS_ORIGINS: ReadonlySet<string> = new Set(["user", "sync"]);
export const isOwnPress = (ctx: {
  principal?: PrincipalLike | undefined;
  origin?: string | undefined;
  actingFor?: string | undefined;
}): boolean =>
  !!ctx.principal &&
  ctx.principal.kind === "person" &&
  ctx.actingFor === undefined &&
  typeof ctx.origin === "string" &&
  OWN_PRESS_ORIGINS.has(ctx.origin);
