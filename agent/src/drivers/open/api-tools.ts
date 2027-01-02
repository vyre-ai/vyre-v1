// Tools for API-key chats (ARCH 6.7, spec 2.2): the API driver advertises the same tool set the MCP endpoint offers this agent for this asker, and the engine's tool runner executes each
// call through the tool session, which is one capability invoke as the agent acting for the asker. Access, the Gate and the audit happen in that pipeline; nothing here decides them.
// A call the asker may not make comes back as a refused tool result the model reads; a call held at the Gate parks the turn (turn.waiting) through toolRunnerFrom.
import type { ToolSession } from "../../tools/call.ts";
import type { AgentRules, ThreadFacts, ToolCtx, ToolDef } from "../../tools/types.ts";
import { toolRunnerFrom } from "../../turn-engine/tools.ts";
import type { ToolOutcomeLike } from "../../turn-engine/tools.ts";
import type { ToolRunner } from "../../turn-engine/engine.ts";
import type { SessionSpec, TurnInput } from "../../turn-engine/types.ts";
import type { SessionContext } from "../api/session.ts";
import type { ApiTool, ImagePart, SystemBlock } from "../api/types.ts";
import { HELPER_RESULT_CHARS } from "../../tools/short-result.ts";
import { splitPictures } from "../../tools/result-pictures.ts";

export interface ApiToolsDeps {
  session: ToolSession;
  space: string;
  /** The system prompt blocks for a turn (guide, VYRE.md, AGENT.md). */
  system(spec: SessionSpec, input: TurnInput): SystemBlock[] | Promise<SystemBlock[]>;
  /** The agent's allow and deny lists. */
  rules?(agentId: string): AgentRules | undefined;
  /** The lists as they are now, for a script that is already running. */
  rulesNow?(agentId: string, asker: string): Promise<AgentRules>;
  /** Read what decides a turn's tool set (the agent's lists, the thread, the asker's level on an Ask pane's object) before the set is built or a tool runs. Called once per turn. */
  prepare?(turn: { threadId: string; agentId: string; asker: string; turnId: string }): Promise<void>;
  /** Tools this turn has besides the catalog (an agent's plugin MCP tools). Listed to the model after the catalog's own; the tool session finds them again by name. */
  extra?(ctx: ToolCtx): Promise<readonly ToolDef[]>;
  /** Told after a call reached its tool (not a search, not a refusal): which agent used which tool. The engine counts it to list the agent's most used tools next time. */
  used?(agentId: string, tool: string): void;
  /** Is this tool an independent read? tool_batch runs only those. */
  isRead?(name: string): boolean;
  /** A file attached to the asker's own message, read as the asker for the model: the picture, or null when it is none (modules/engine/images.ts). Absent: pictures stay attachment lines. */
  image?(who: { asker: string; agentId: string; threadId: string }, fileId: string): Promise<ImagePart | null>;
  /** Whether a model can be shown pictures (the models catalog): false keeps them as lines, undefined (a model it does not know) sends them. */
  sees?(model: string, provider: string): boolean | undefined;
  /** What the thread is (kind, Ask scope, plan mode). Default: a plain chat. */
  thread?(threadId: string): Omit<ThreadFacts, "threadId">;
}

/** The most reads one tool_batch runs. */
export const BATCH_MAX = 6;
/** Providers whose models are not told parallel calls are on (a local or custom server): they get tool_batch, so several reads still go in one step. */
export const BATCH_PROVIDERS: ReadonlySet<string> = new Set(["local", "custom"]);
const BATCH_TOOL: ApiTool = {
  name: "tool_batch",
  description: `Run up to ${BATCH_MAX} independent read-only tools at once. Each request has an id you choose, the tool name and its input; the results come back keyed by id. Only reads: anything that changes or sends something is called on its own.`,
  inputSchema: {
    type: "object",
    properties: {
      requests: {
        type: "array",
        maxItems: BATCH_MAX,
        items: {
          type: "object",
          properties: { id: { type: "string" }, tool: { type: "string" }, input: { type: "object" } },
          required: ["id", "tool"],
        },
      },
    },
    required: ["requests"],
  },
};

export interface ApiTools {
  /** SessionOpenerDeps.apiContext */
  context: (spec: SessionSpec, input: TurnInput) => Promise<SessionContext>;
  /** EngineOptions.callTool */
  runner: ToolRunner;
  /** EngineOptions.toolClass: which calls of one step may run together (independent reads). */
  toolClass?: (name: string) => "read" | "other";
  /** EngineOptions.toolSafety: how safe a call is to ask again after a restart (agent/src/turn-engine/journal.ts). */
  toolSafety?: (name: string) => "read" | "keyed" | "unsafe";
}

const view = (t: ToolDef): ApiTool => ({
  name: t.name,
  description: t.summary,
  inputSchema: t.inputSchema ?? { type: "object", properties: {} },
});

export function createApiTools(d: ApiToolsDeps): ApiTools {
  /** The engine's provider per thread, recorded when the turn's context is built, so the label-vs-provider rule sees it when the tool runs. */
  const providerOf = new Map<string, string>();
  /** How many tool calls each turn has made so far in this process. A provider's call id is not unique inside a turn (Google numbers its calls from 0 at every step; OpenAI falls back to the call's index), so the key
   * of a call is its position in the turn and the provider's id together. A turn that is run again after a restart counts from 0 again: its calls are new calls, as they were when a model made up its own key. */
  const calledIn = new Map<string, number>();
  /** Names this process: the position counter starts again at 0 after a restart, so a rerun of the same turn must not meet the keys of the run before it (the store keeps them 30 days and would swallow or refuse its calls). */
  const boot = globalThis.crypto.randomUUID().slice(0, 8);
  const nextCallId = (turnId: string | undefined, id: string): string | undefined => {
    if (!turnId || !id) return undefined;
    const n = calledIn.get(turnId) ?? 0;
    calledIn.set(turnId, n + 1);
    if (calledIn.size > 500) calledIn.delete(calledIn.keys().next().value as string);
    return `${boot}.${n}:${id}`;
  };
  const ctxFor = (
    threadId: string,
    agentId: string,
    asker: string,
    turnId?: string,
    callId?: string,
    startedAt?: number,
  ): ToolCtx => {
    const rules = d.rules?.(agentId);
    const provider = providerOf.get(threadId);
    return {
      space: d.space,
      agentId,
      asker,
      thread: { threadId, kind: "chat", planMode: false, ...d.thread?.(threadId) },
      ...(rules ? { rules } : {}),
      ...(d.rulesNow ? { rulesNow: () => d.rulesNow!(agentId, asker) } : {}),
      ...(provider ? { provider } : {}),
      ...(turnId ? { turnId, repeatSafe: true as const } : {}),
      ...(callId ? { callId } : {}),
      ...(startedAt !== undefined ? { turnStartedAt: startedAt } : {}),
    };
  };
  /** tool_batch: the reads run together and each answer comes back under its request id; a request that is not an independent read is refused by itself and does not stop the rest. */
  const runBatch = async (
    input: unknown,
    ctx: { threadId: string; agentId: string; asker: string; turnId: string; startedAt?: number },
  ): Promise<ToolOutcomeLike> => {
    const asked = (input as { requests?: unknown } | null)?.requests;
    const list = Array.isArray(asked) ? asked.slice(0, BATCH_MAX) : [];
    const c = ctxFor(ctx.threadId, ctx.agentId, ctx.asker, ctx.turnId, undefined, ctx.startedAt);
    const settled = await Promise.allSettled(
      list.map(async (r, i) => {
        const q = (r ?? {}) as { id?: unknown; tool?: unknown; input?: unknown };
        const id = typeof q.id === "string" && q.id !== "" ? q.id : String(i + 1);
        if (typeof q.tool !== "string" || !d.isRead!(q.tool))
          return [
            id,
            { ok: false, content: { error: "tool_batch runs independent reads only. Call this one on its own." } },
          ] as const;
        const out = await d.session.call(c, q.tool, q.input ?? {});
        if (out.kind === "result" && out.result.ok) {
          try {
            d.used?.(ctx.agentId, q.tool);
          } catch {
            /* counting never fails a call */
          }
        }
        return [id, { ok: out.result.ok, content: out.result.content }] as const;
      }),
    );
    const results: Record<string, unknown> = {};
    const pictures: string[] = [];
    settled.forEach((s, i) => {
      const id = s.status === "fulfilled" ? s.value[0] : String(i + 1);
      if (s.status !== "fulfilled") {
        results[id] = { ok: false, content: { error: "That read failed." } };
        return;
      }
      const part = splitPictures(s.value[1].content);
      for (const one of part.pictures) pictures.push(one);
      results[id] = { ...s.value[1], content: part.value };
    });
    if (Array.isArray(asked) && asked.length > BATCH_MAX)
      results["_skipped"] = {
        ok: false,
        content: { error: `Only the first ${BATCH_MAX} requests ran. Ask for the rest in another call.` },
      };
    return {
      kind: "result",
      result: { ok: true, content: { data: { results }, ...(pictures.length > 0 ? { pictures } : {}) } },
    };
  };
  return {
    async context(spec, input) {
      const account = (spec as SessionSpec & { account?: { provider?: string } }).account;
      if (account?.provider) providerOf.set(input.threadId, account.provider);
      // The system prompt first: building it may read what decides the tool set (the agent's lists, the thread, the asker's level on an Ask pane's object).
      await d.prepare?.({
        threadId: input.threadId,
        agentId: input.agent.id,
        asker: input.asker,
        turnId: input.turnId,
      });
      const system = await d.system(spec, input);
      const c = ctxFor(input.threadId, input.agent.id, input.asker, input.turnId);
      const set = d.session.toolsFor(c);
      const loaded = d.session.loaded(input.threadId);
      const extra = d.extra ? await d.extra(c).catch(() => []) : [];
      const batch =
        account?.provider !== undefined && BATCH_PROVIDERS.has(account.provider) && d.isRead !== undefined
          ? [BATCH_TOOL]
          : [];
      const tools = [...set.listed, ...set.searchable.filter((t) => loaded.has(t.name)), ...extra]
        .map(view)
        .concat(batch);
      // the same set read again: after tool_search the loaded set has grown, and the driver adds what is new to the next step of the turn
      const reload = async (): Promise<ApiTool[]> => {
        const now = d.session.toolsFor(c);
        const have = d.session.loaded(input.threadId);
        return [...now.listed, ...now.searchable.filter((t) => have.has(t.name)), ...extra].map(view).concat(batch);
      };
      // a result another person's turn read is shown in this turn only when this person may read it too (engine/loop.ts screenFor): the access question only, asked as them now
      // (tools/call.ts mayRead). The read is never made again, so nothing reaches an outside service and no audit row says this person read what they never asked for.
      const mayRead = (name: string, callInput: unknown): Promise<boolean> =>
        d.session.mayRead(ctxFor(input.threadId, input.agent.id, input.asker, input.turnId), name, callInput);
      const image = d.image;
      const sees = d.sees;
      return {
        system,
        tools,
        reload,
        mayRead,
        ...(image
          ? {
              readImage: (fileId: string) =>
                image({ asker: input.asker, agentId: input.agent.id, threadId: input.threadId }, fileId),
            }
          : {}),
        ...(sees ? { sees } : {}),
        // what the chat is was read while the context was built, so it is asked for only now
        ...(d.thread?.(input.threadId)?.kind === "helper" ? { resultChars: HELPER_RESULT_CHARS } : {}),
      };
    },
    runner: toolRunnerFrom(async (call, ctx) => {
      await d.prepare?.(ctx);
      if (call.name === "tool_batch" && d.isRead) return runBatch(call.input, ctx);
      const out = await d.session.call(
        {
          ...ctxFor(
            ctx.threadId,
            ctx.agentId,
            ctx.asker,
            ctx.turnId,
            ctx.callKey ?? nextCallId(ctx.turnId, call.id),
            ctx.startedAt,
          ),
          ...(ctx.said !== undefined ? { said: ctx.said } : {}),
        },
        call.name,
        call.input,
      );
      if (out.kind === "result" && out.result.ok && call.name !== "tool_search") {
        try {
          d.used?.(ctx.agentId, call.name);
        } catch {
          /* counting never fails a call */
        }
      }
      return out;
    }),
  };
}
