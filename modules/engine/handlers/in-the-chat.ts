// The question every engine call about a chat asks first: is this caller in it? It stands in front of the handlers, in the handler tables, and not where a chat is opened: the engine keeps a chat open
// after its first turn, so a check there is made once and never again. asks-the-chat.test.ts fails when a call that names a chat has neither this question nor a written reason.
import { isInChat } from "../../../lib/in-chat.ts";
import { isEngineCall, isHostOwnService, isSystemCall } from "../../../lib/trust.ts";
import { ensure, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";

type Run<I, O> = (ctx: EngineCtx, input: I) => O;
type Asked<I, O> = (ctx: EngineCtx, input: I) => Promise<Awaited<O>>;

const asking = new WeakSet<object>();
/** Does this handler ask before it runs? For the test that looks at every engine call. */
export const asksFirst = (run: unknown): boolean => typeof run === "function" && asking.has(run);
const marked = <F extends object>(run: F): F => {
  asking.add(run);
  return run;
};

/** The server's own work, and the engine running a turn for somebody whose place in the chat was asked when the turn began. */
const isServer = (ctx: EngineCtx): boolean => isHostOwnService(ctx.principal) || isEngineCall(ctx);

/** The engine's own books: who runs in a chat, what it wrote, how it ended. A person or an agent who names a chat's id must not write them, also not in their own chat. */
export const engineOnly = <I, O>(run: Run<I, O>): Run<I, O> =>
  marked((ctx: EngineCtx, input: I): O =>
    isEngineCall(ctx) ? run(ctx, input) : raise(ctx, "permission.no_grant", "Only the server does this.", { reason: "server_only" }),
  );

/** May this caller read the words of a job: what a teammate or helper was told, is doing and found? Its chat says (modules/chat/handlers/may-read.ts mayEnterJob). */
export const readsJob = async (ctx: EngineCtx, jobThreadId: string): Promise<boolean> => isServer(ctx) || (await isInChat(ctx, jobThreadId, "view"));

/** For the people in the chat: "view" to read what an agent does there, "use" to change it. For anybody else the chat does not exist. */
export const inTheChat = <I extends { threadId: string }, O>(level: "view" | "use", run: Run<I, O>): Asked<I, O> =>
  marked(async (ctx: EngineCtx, input: I): Promise<Awaited<O>> =>
    isServer(ctx) || (await isInChat(ctx, input.threadId, level))
      ? await run(ctx, input)
      : raise(ctx, "validation.not_found", "That chat does not exist or is not yours."),
  );

/**
 * The same, for the handles that other parts of Vyre use after a check of their own: whoever runs a workflow stops its step without being in the step's chat. A call that was only passed on for somebody
 * (a schedule, a template's step) is that somebody's own and is asked like any other.
 */
export const inTheChatOrInside = <I extends { threadId: string }, O>(run: Run<I, O>): Asked<I, O> => {
  const ask = inTheChat("use", run);
  return marked(async (ctx: EngineCtx, input: I): Promise<Awaited<O>> => (isSystemCall(ctx) ? await run(ctx, input) : await ask(ctx, input)));
};

/**
 * Which agent leads a chat is not for everybody in it. The chat knows for whom (leadRefusal in modules/chat), so it is asked, and its own ways have asked before they tell the engine: only a direct call is
 * asked here. An agent may always step back itself.
 */
export const choosesLead = <I extends { threadId: string; agentId: string; mode: "lead" | "listen" }, O>(run: Run<I, O>): Asked<I, O> => {
  const direct = inTheChat("use", async (ctx: EngineCtx, input: I): Promise<Awaited<O>> => {
    const { why } = (await ctx.call("host.hook.call.chat.lead_refusal", {
      input: { threadId: input.threadId, ...(input.mode === "listen" ? { stepsBack: input.agentId } : {}) },
    })) as { why?: string };
    if (why !== undefined) raise(ctx, "permission.role_lacks_permission", why);
    return await run(ctx, input);
  });
  return marked(async (ctx: EngineCtx, input: I): Promise<Awaited<O>> => (isSystemCall(ctx) || isServer(ctx) ? await run(ctx, input) : await direct(ctx, input)));
};

/** For the calls that name a teammate's job: the job belongs to the chat it was started from and to whoever may open its own chat. Anybody else hears what they hear about a job that does not exist. */
export const inTheJobsChat = <I extends { jobId: string }, O>(run: Run<I, O>): Asked<I, O> =>
  marked(async (ctx: EngineCtx, input: I): Promise<Awaited<O>> => {
    ensure(ctx.db);
    const job = ctx.db.all("SELECT lead_thread_id, thread_id FROM engine_crew_job WHERE job_id = ?", input.jobId)[0] as { lead_thread_id?: unknown; thread_id?: unknown } | undefined;
    return job && (isServer(ctx) || ((await isInChat(ctx, String(job.lead_thread_id), "use")) && (await isInChat(ctx, String(job.thread_id), "use"))))
      ? await run(ctx, input)
      : raise(ctx, "validation.not_found", "There is no such teammate job.");
  });
