// Test support for the tool tests: the generated catalog, a fake invoke that models the Gate, and a session factory. No assertions here.
import { readFileSync } from "node:fs";
import { buildCatalog, parseDefaultTools } from "./catalog.ts";
import { createToolSession } from "./call.ts";
import type { CallDeps, ToolSession } from "./call.ts";
import type { LocalDecision } from "./local.ts";
import type { Invoke } from "../../../host/src/invoke.ts";
import { HostError, makeError } from "../../../host/src/routes/errors.ts";
import { validateInput } from "../../../generated/validators.ts";
import type { AgentToolRow, Catalog, Level, McpToolRow, RegistryCapRow, ThreadFacts, ToolCtx } from "./types.ts";

const read = (f: string): string => readFileSync(new URL(`../../../${f}`, import.meta.url), "utf8");

export interface Loaded {
  catalog: Catalog;
  caps: Map<string, RegistryCapRow>;
  defaults: Set<string>;
}
let cached: Loaded | null = null;

/** The real generated catalog and frozen default list. */
export function loadGenerated(): Loaded {
  if (cached) return cached;
  const reg = JSON.parse(read("generated/registry.json")) as {
    capabilities: RegistryCapRow[];
    agentTools: AgentToolRow[];
  };
  const tools = (JSON.parse(read("generated/mcp-tools.json")) as { tools: McpToolRow[] }).tools;
  cached = {
    catalog: buildCatalog(reg.capabilities, tools, reg.agentTools),
    caps: new Map(reg.capabilities.map((c) => [c.name, c] as const)),
    defaults: parseDefaultTools(read("docs/frozen/agent-tools.md")),
  };
  return cached;
}

export interface InvokeRecord {
  askFirst?: boolean | undefined;
  askPerson?: "always" | undefined;
  cap: string;
  principal: string;
  actingFor: string | undefined;
  approval: string | undefined;
  preAuth: boolean | undefined;
}

/** Models what the pipeline does with a Gate: an agent's call to a capability that has a real Gate rule is held until an approval token arrives. */
export function fakeInvoke(caps: ReadonlyMap<string, RegistryCapRow>): { invoke: Invoke; calls: InvokeRecord[] } {
  const calls: InvokeRecord[] = [];
  let n = 0;
  const invoke: Invoke = async (cap, input, seed) => {
    calls.push({
      cap,
      principal: seed.principal.id,
      actingFor: seed.actingFor,
      approval: seed.approval,
      preAuth: seed.preAuth,
      ...(seed.askFirst === true ? { askFirst: true } : {}),
      ...(seed.askPerson === "always" ? { askPerson: "always" } : {}),
    });
    const row = caps.get(cap);
    const gate = row?.gate as { act?: string; when?: string } | undefined;
    const traceId = seed.trace?.traceId ?? "trace";
    // the pipeline parks what only a person does for the person the agent acts for (docs/ask-the-person.md)
    if (seed.askPerson === "always") return { status: "held", taskId: `task_${++n}`, traceId };
    // the real rule holds only a change that names an address (host/src/daemon/authority-whens.ts)
    const plain = gate?.when === "records.changes_address(input)" && !(JSON.stringify(input) ?? "").includes("@");
    if (gate && gate.act !== "none" && !plain && seed.principal.kind === "agent" && seed.approval === undefined)
      return { status: "held", taskId: `task_${++n}`, traceId };
    return { status: "ok", output: { cap }, traceId };
  };
  return { invoke, calls };
}

export function thread(over: Partial<ThreadFacts> = {}): ThreadFacts {
  return { threadId: "T1", kind: "chat", planMode: false, ...over };
}

export function ctx(over: Partial<ToolCtx> = {}): ToolCtx {
  return { space: "spc_1", agentId: "agt_intake", asker: "per_dana", thread: thread(), ...over };
}

export function makeSession(
  o: {
    levels?: Record<string, Level>;
    localPolicy?: (...a: Parameters<NonNullable<CallDeps["localPolicy"]>>) => LocalDecision;
    prompt?: CallDeps["prompt"];
    engineer?: boolean;
    hooks?: CallDeps["hooks"];
  } = {},
): {
  session: ToolSession;
  calls: InvokeRecord[];
  loaded: Loaded;
} {
  const loaded = loadGenerated();
  const { invoke, calls } = fakeInvoke(loaded.caps);
  const deps: CallDeps = {
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    invoke,
    levelFor: (asker, scope) => o.levels?.[`${asker}:${scope.type}:${scope.id}`] ?? null,
    canEngineer: () => o.engineer === true,
    traceId: () => "trace_fixed",
  };
  if (o.localPolicy) deps.localPolicy = o.localPolicy;
  if (o.hooks) deps.hooks = o.hooks;
  if (o.prompt) deps.prompt = o.prompt;
  return { session: createToolSession(deps), calls, loaded };
}

/**
 * An invoke that does what the real pipeline does BEFORE a handler (host/src/invoke.ts steps 2 and 3): the generated validators on the input, then the idempotency key a `key` capability requires.
 * A call that passes comes back ok with the input it was given, so a test reads exactly what the tool layer sent. No handler runs: this is for what the tool layer sends, not for what a handler does.
 */
export function validatingInvoke(caps: ReadonlyMap<string, RegistryCapRow>): {
  invoke: Invoke;
  sent: Array<{ cap: string; input: unknown }>;
} {
  const sent: Array<{ cap: string; input: unknown }> = [];
  const invoke: Invoke = async (cap, input, seed) => {
    const traceId = seed.trace?.traceId ?? "trace";
    const row = caps.get(cap);
    const problems = validateInput(cap, row?.v ?? 1, input);
    if (problems.length)
      throw new HostError(
        makeError("validation.bad_input", traceId, { details: { errors: problems.slice(0, 20), cap } }),
      );
    sent.push({ cap, input });
    // the tool layer asks where the person's files are and whether a path is a file or a folder (agent/src/tools/place.ts): a path with a dot in its last part is a file, "Personal" is the root, any other path is not there
    if (cap === "files.resolve") {
      const path = String((input as { path?: unknown }).path ?? "");
      if (/\.[a-z0-9]{1,5}$/i.test(path))
        return { status: "ok", output: { kind: "file", fileId: "fil_found1" }, traceId };
      if (path === "Personal") return { status: "ok", output: { kind: "folder", folderId: "fld_personal1" }, traceId };
      throw new HostError(makeError("validation.not_found", traceId, { message: "That path is not in this Space." }));
    }
    if (cap === "files.folder.create") return { status: "ok", output: { folder: { folderId: "fld_made1" } }, traceId };
    return { status: "ok", output: { cap }, traceId };
  };
  return { invoke, sent };
}
