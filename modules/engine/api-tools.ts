// Tools for a chat on an API key (ARCH 6.7): the API driver advertises the same tool set the MCP endpoint offers this agent for this asker, and each call runs as one capability invoke through
// the host's pipeline, as the agent acting for the asker (agent/src/drivers/open/api-tools.ts). This builds that from the host's `invoke` and the generated catalog, the way the MCP module does.
// @reads /generated/registry.json
// @reads /generated/mcp-tools.json
// @reads /docs/frozen/agent-tools.md
import { inSpace } from "../../agent/src/tools/catalog.ts";
import { createBackgroundPort } from "./background-jobs.ts";
import { readFileSync } from "node:fs";
import { createApiTools } from "../../agent/src/drivers/open/api-tools.ts";
import { readImage } from "./images.ts";
import { seesPictures } from "./handlers/extra/models.ts";
import type { ApiTools } from "../../agent/src/drivers/open/api-tools.ts";
import { agentRefusedNeedsYou } from "../../lib/needs-you.ts";
import { rulesOf } from "../../agent/src/tools/access.ts";
import { createToolSession } from "../../agent/src/tools/call.ts";
import { decideLocal, dialFor, modePair } from "../../agent/src/tools/local.ts";
import { localFacts } from "../../agent/src/tools/local-facts.ts";
import type { ModePair } from "../../agent/src/tools/local.ts";
import { generatedCatalog, warmGeneratedCatalog } from "../../agent/src/tools/generated-catalog.ts";
import { placeTools } from "./place-tools.ts";
import { DEFERRED_CAPS } from "../../host/src/routes/deferred.ts";
import type { AgentToolRow, Catalog, McpToolRow, RegistryCapRow } from "../../agent/src/tools/types.ts";
import type { Invoke } from "../../host/src/invoke.ts";
import type { AgentRules, Level, ThreadFacts } from "../../agent/src/tools/types.ts";
import type { CallHooks, DynamicTools } from "../../agent/src/tools/call.ts";
import type { ToolCtx, ToolDef } from "../../agent/src/tools/types.ts";
import type { SystemBlock } from "../../agent/src/drivers/api/types.ts";
import type { SessionSpec, TurnInput } from "../../agent/src/turn-engine/types.ts";

interface SettingRow {
  value?: unknown;
  floor?: unknown;
}
export { modePair };

const read = (rel: string): string => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

export interface EngineApiToolsDeps {
  invoke: Invoke;
  space: string;
  /** The agent's role as system prompt blocks. */
  system(spec: SessionSpec, input: TurnInput): Promise<SystemBlock[]>;
  /** Call a capability as a person: what the tool set of a turn depends on is read this way, before the turn's tools are chosen. */
  call?(cap: string, input: unknown, as?: string): Promise<unknown>;
  /** The MCP tools of the agent's plugins and connections, and the plugin hooks around every call (modules/engine/plugin-tools.ts). */
  /** What each agent has used: counted after a call, read to list its top tools at the start of a turn (modules/engine/tool-use.ts). */
  usage?: { record(agentId: string, tool: string): void; top(agentId: string): readonly string[] };
  /** The one hooks layer for Vyre's own tools; replaces the plugin-only hooks. */
  hooks?: CallHooks;
  plugins?: { extra(ctx: ToolCtx): Promise<ToolDef[]>; dynamic: DynamicTools; hooks: CallHooks };
}

let catalog: Catalog | null = null;
let defaults: Set<string> | null = null;
/** Listed for every turn: an agent sees who is in and can message a teammate for its person (lane l-agentdm). */
import { ROOM_TOOLS, isRoom } from "./room-pack.ts";
export const TEAMMATE_TOOLS: readonly string[] = ["people_status", "message_person"];
/**
 * Listed for every turn too: the reads a question about the Inbox or a mail thread starts with. Found only through tool_search, a model asked "what came in about X" searched nineteen times and never
 * had them (a 7 minute, 1.5 million token turn). Every read an asked domain starts with belongs here.
 */
export const CORE_READ_TOOLS: readonly string[] = [
  "time_convert",
  "inbox_counts",
  "inbox_list_by_thread",
  "inbox_thread",
  "mail_thread_get",
  "mail_message_get",
];

/** The Forum, listed in every chat: an agent looks up what the team knows before it starts and says what it did when it is done (design parts 6 and 27). */
export const FORUM_TOOLS: readonly string[] = ["forum_feed", "forum_get", "forum_post", "forum_reply", "forum_take_skill"];

/** Making a table is a first-hour ask, listed in every chat: found only by a search, a model said Vyre could not do it. */
export const TABLE_TOOLS: readonly string[] = ["schema_apply"];

/** Reads that still run alone: they change what the agent can call, ask the person, park the turn, or hand the work on. */
export const SEQUENTIAL_READS: ReadonlySet<string> = new Set([
  "tool_search",
  "ask_question",
  "plan_propose",
  "wait_for",
  "handoff",
  "switch_model",
  "load_skill",
  "vault_request",
]);

/**
 * What the tool sets are built from: the generated registry and tool list, read and parsed once per process. The first agent turn used to pay for it (176 ms in one stretch, in a profile of a busy server);
 * the engine module asks for it in the first idle tick after it loads, so a turn finds it warm.
 */
export function warmApiToolCatalog(): void {
  if (catalog && defaults) return;
  const g = generatedCatalog();
  catalog = g.catalog;
  defaults = g.defaults;
}
/** The same, built with a turn of the loop between its steps (the first idle tick after the module loads: the one catalog the MCP runtime shares, agent/src/tools/generated-catalog.ts). */
export async function warmApiToolCatalogSliced(): Promise<void> {
  if (catalog && defaults) return;
  const g = await warmGeneratedCatalog(() => new Promise<void>((done) => setImmediate(done)));
  catalog ??= g.catalog;
  defaults ??= g.defaults;
}
/** Has the catalog been built (a turn would not pay for it)? */
export const apiToolCatalogWarm = (): boolean => catalog !== null && defaults !== null;

export function createEngineApiTools(d: EngineApiToolsDeps): ApiTools {
  warmApiToolCatalog();
  if (!catalog || !defaults) throw new Error("the tool catalog is not built");
  // What decides a turn's tool set is read as the asker before the set is built (the tool session asks synchronously): the agent's allow and deny lists, what the thread is (an Ask pane about an object,
  // plan mode), and the asker's level on that object. An Ask pane never offers more than the asker holds on what it is about.
  const rules = new Map<string, AgentRules>();
  const facts = new Map<string, Omit<ThreadFacts, "threadId">>();
  const levels = new Map<string, Level | null>();
  const modes = new Map<string, { terminal: ModePair; chrome: ModePair }>();
  /** A Personal Space, read with the rest of what a turn depends on: its Team Space tools say that they do not work here. Read until it is known once, a Space does not change its kind. */
  let personal: boolean | undefined;
  /** Each asker's time zone (profile.timezone), read with the rest of what a turn depends on. */
  const zones = new Map<string, string>();
  const levelKey = (asker: string, scope: { type: string; id: string }): string => `${asker}|${scope.type}|${scope.id}`;
  const session = createToolSession({
    nextHints: true,
    // a long command the model left running is a node of the Run tree (background-jobs.ts); it needs the server's own door to the runs module
    ...(d.call
      ? { background: createBackgroundPort({ call: (cap, input) => d.call!(cap, input) }, `host:${d.space}`) }
      : {}),
    invoke: d.invoke,
    catalog: inSpace(catalog, () => personal === true),
    defaults,
    zoneOf: (c) => zones.get(c.asker),
    levelFor: (asker, scope) => levels.get(levelKey(asker, scope)) ?? null,
    canEngineer: () => false,
    // a routine whose agent met a refusal it can never fix tells the person it works for, once, in Needs you (agent/src/tools/call.ts)
    ...(d.call
      ? {
          needsYou: (n: { agentId: string; tool: string; asker: string }): void => {
            const call = d.call!;
            void (async () => {
              const got = (await call("agents.get", { agentId: n.agentId }, n.asker).catch(() => undefined)) as
                | { agent?: { name?: string } }
                | undefined;
              await agentRefusedNeedsYou((cap, input) => call(cap, input, n.asker), {
                ...n,
                ...(got?.agent?.name ? { agentName: got.agent.name } : {}),
              });
            })();
          },
        }
      : {}),
    // A local tool (terminal, Chrome, screen, files on the agent computer) follows the chat's mode, held to the owner's floor (the floor of Settings, This computer: Terminal prompts, Chrome prompts),
    // with the hard walls of the call itself (a path that leaves the work folder is refused, a delete outside it always asks). A "prompt" is not a refusal and not a silent run: the call is held at the Gate and
    // the person answers it in the chat. Settings are read as the asker before the turn (the tool session asks synchronously); one that cannot be read means the strictest mode.
    localPolicy: (t, ctx, input) => {
      const m = modes.get(ctx.asker);
      const dial = dialFor(ctx.thread.mode, t.local === "chrome" || t.local === "screen" ? m?.chrome : m?.terminal);
      return decideLocal(t, dial.person, dial.floor, localFacts(t, input));
    },
    ...(d.plugins ? { dynamic: d.plugins.dynamic } : {}),
    ...(d.hooks ? { hooks: d.hooks } : d.plugins ? { hooks: d.plugins.hooks } : {}),
  });
  const primed = new Set<string>();
  const hasHelpers = async (t: { threadId: string; asker: string }): Promise<boolean> => {
    if (!d.call) return false;
    try {
      return (
        (((await d.call("chat.helpers.list", { threadId: t.threadId }, t.asker)) as { helpers?: unknown[] }).helpers
          ?.length ?? 0) > 0
      );
    } catch {
      return false;
    }
  };
  const prepare = async (t: { threadId: string; agentId: string; asker: string; turnId: string }): Promise<void> => {
    if (!d.call || primed.has(t.turnId)) return;
    primed.add(t.turnId);
    if (primed.size > 500) primed.delete(primed.values().next().value as string);
    const [agent, thread] = await Promise.all([
      d.call("agents.get", { agentId: t.agentId }, t.asker).catch(() => undefined) as Promise<
        { agent?: { toolsAllowed?: string[]; toolsDenied?: string[] } } | undefined
      >,
      d.call("threads.get", { threadId: t.threadId }, t.asker).catch(() => undefined) as Promise<
        | {
            thread?: {
              kind?: ThreadFacts["kind"];
              planMode?: boolean;
              mode?: ThreadFacts["mode"];
              scopeType?: string;
              scopeId?: string;
            };
          }
        | undefined
      >,
    ]);
    const [terminalMode, chromeMode] = await Promise.all(
      ["security.terminal_mode", "security.chrome_mode"].map(
        (key) =>
          d.call!("settings.get", { key }, t.asker).catch(() => undefined) as Promise<{ row?: SettingRow } | undefined>,
      ),
    );
    if (personal === undefined) {
      const [space] = await Promise.allSettled([d.call("spaces.matrix", {}, t.asker)]);
      const kind = space.status === "fulfilled" ? (space.value as { kind?: string } | undefined)?.kind : undefined;
      if (kind) personal = kind === "personal"; // not known: the tools read as ever, the server still refuses, and the next turn asks again
    }
    const tz = (await d.call!("settings.get", { key: "profile.timezone" }, t.asker).catch(() => undefined)) as
      | { row?: { value?: unknown } }
      | undefined;
    if (typeof tz?.row?.value === "string" && tz.row.value !== "") zones.set(t.asker, tz.row.value);
    modes.set(t.asker, { terminal: modePair(terminalMode?.row, d.space), chrome: modePair(chromeMode?.row, d.space) });
    const a = agent?.agent;
    rules.set(t.agentId, rulesOf(a));
    const th = thread?.thread;
    const scope = th?.scopeType && th.scopeId ? { type: th.scopeType, id: th.scopeId } : undefined;
    // who is in and a message to a teammate are listed in every chat, without a tool_search (owner ruling 3 Nov, lane l-agentdm)
    session.preload(t.threadId, ["run_script", "steps_keep"]);
    session.preload(t.threadId, TEAMMATE_TOOLS);
    session.preload(t.threadId, CORE_READ_TOOLS);
    session.preload(t.threadId, FORUM_TOOLS);
    session.preload(t.threadId, TABLE_TOOLS);
    if (isRoom(th as never)) session.preload(t.threadId, ROOM_TOOLS); // a room's reads, so a tagged agent never searches before it speaks
    // a helper and the agent that started it talk with helper_note: listed in a helper chat and in the chat above it, so neither has to search for it
    if (th?.kind === "helper" || (await hasHelpers(t))) session.preload(t.threadId, ["helper_note"]);
    // where the chat is decides which area's core tools are listed too (a goal chat the goal tools, an Ask about a file the file reads)
    session.preload(t.threadId, placeTools({ kind: th?.kind ?? "chat", scope }));
    // and the tools this agent reaches for most, learned from its own use
    if (d.usage) session.preload(t.threadId, d.usage.top(t.agentId));
    facts.set(t.threadId, {
      kind: th?.kind ?? "chat",
      planMode: th?.planMode === true,
      ...(th?.mode === "ask" || th?.mode === "auto" || th?.mode === "plan" || th?.mode === "never" ? { mode: th.mode } : {}),
      ...(scope ? { scope } : {}),
    });
    if (th?.kind === "ask" && scope) {
      const lvl = (await d.call("chat.ask_level", { threadId: t.threadId }, t.asker).catch(() => undefined)) as
        | { level?: Level | null }
        | undefined;
      levels.set(levelKey(t.asker, scope), lvl?.level ?? null);
    }
  };
  // independent reads (no effect, no Gate rule, nothing local) may run together; everything else runs alone and in order
  const toolClass = (name: string): "read" | "other" => {
    const t = catalog!.byName(name);
    return t !== undefined && t.effects === "read" && !t.gated && t.local === "none" && !SEQUENTIAL_READS.has(name)
      ? "read"
      : "other";
  };
  // how safe a call is to ask again after a restart (agent/src/turn-engine/journal.ts): a plain read, or a call that carries an idempotency key the server answers once; the rest may have changed something
  const toolSafety = (name: string): "read" | "keyed" | "unsafe" => {
    const t = catalog!.byName(name);
    if (t === undefined || t.local !== "none") return "unsafe";
    if (t.effects === "read" && !t.gated) return "read";
    return t.keyed === true ? "keyed" : "unsafe";
  };
  const tools = createApiTools({
    session,
    space: d.space,
    system: (spec, input) => d.system(spec, input),
    prepare,
    rules: (id) => rules.get(id),
    rulesNow: async (agentId, asker) => {
      try {
        const read = (await d.call?.("agents.get", { agentId }, asker)) as
          | { agent?: Parameters<typeof rulesOf>[0] }
          | undefined;
        if (read?.agent) rules.set(agentId, rulesOf(read.agent));
      } catch {
        // an agent the asker cannot read keeps what the turn started with, as at the start of a turn
        return rules.get(agentId) ?? {};
      }
      return rules.get(agentId) ?? {};
    },
    thread: (id) => facts.get(id),
    isRead: (n: string) => toolClass(n) === "read",
    ...(d.usage
      ? {
          used: (agentId: string, tool: string) => {
            if (!defaults!.has(tool)) d.usage!.record(agentId, tool);
          },
        }
      : {}),
    ...(d.plugins ? { extra: d.plugins.extra } : {}),
    // a picture the asker attached reaches the model as a picture, read as the asker (issue #976)
    ...(d.call ? { image: (who: { asker: string }, fileId: string) => readImage(d.call!, who.asker, fileId) } : {}),
    // whether the chat's model can be shown them, by the models catalog's own rule (never by a name pattern of the loop's)
    sees: seesPictures,
  });
  return { ...tools, toolClass, toolSafety };
}
