// Where the number of a goal comes from. Each reader asks the module that owns the data, through a capability, and answers a number or the honest reason it has none.
// Every reader asks as the goal's owner, or the agent that started it for them (host.ts), never through ctx.call: that would lend the reader the rights of whoever set the read off.
// Nothing here believes an agent: a report from the lead never moves the number. The owner's own number (manual) and a checklist live on the goal and change only by the owner's press or a finished task.
import { ownerRead, startedBy } from "./host.ts";
import type { OwnerRead } from "./host.ts";
import type { Goal, GoalsCtx, Source } from "./projections.ts";

export interface Reading {
  ok: boolean;
  value?: number;
  error?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const why = (e: unknown): string => {
  const o = e as { message?: unknown; body?: { error?: { message?: unknown } }; code?: unknown };
  const m = o?.body?.error?.message ?? o?.message;
  return typeof m === "string" && m.trim() !== "" ? m.trim().slice(0, 200) : "the source did not answer";
};

/** The number at a dotted path ("meta.total", "items.length", "data.0.count"); a list at the path counts its rows. Also a number written in plain text, when that is all there is. */
export function numberAt(value: unknown, path: string | undefined): number | undefined {
  let cur: unknown = value;
  for (const part of (path ?? "").split(".").filter((p) => p !== "")) {
    if (part === "length" && Array.isArray(cur)) {
      cur = cur.length;
      continue;
    }
    if (Array.isArray(cur) && /^\d+$/.test(part)) {
      cur = cur[Number(part)];
      continue;
    }
    if (!isObj(cur)) return undefined;
    cur = cur[part];
  }
  if (typeof cur === "number" && Number.isFinite(cur)) return cur;
  if (Array.isArray(cur)) return cur.length;
  if (typeof cur === "string") {
    const m = /-?\d+(?:\.\d+)?/.exec(cur.replace(/,/g, ""));
    return m ? Number(m[0]) : undefined;
  }
  return undefined;
}

async function readRecords(read: OwnerRead, s: Source): Promise<Reading> {
  if (!s.type) return { ok: false, error: "the source names no record type" };
  const out = (await read("records.counts", {
    type: s.type,
    ...(s.filter !== undefined ? { filter: s.filter } : {}),
  })) as { count?: unknown };
  return typeof out?.count === "number"
    ? { ok: true, value: out.count }
    : { ok: false, error: `${s.type} gave no count` };
}
type Named = { known?: boolean; value?: number; why?: string; ask?: string; version?: number };
const askNumber = async (read: OwnerRead, s: Source): Promise<Named | undefined> =>
  (await read("numbers.value", { name: s.number })) as Named | undefined;
/** A shared number is changed by admins, not by the goal's owner, and the goal reads it as the owner. So the owner agrees to one version of what it means, here. */
export async function agreeNumber(ctx: GoalsCtx, g: Goal): Promise<void> {
  delete g.sourceVersion;
  const s = g.finish.kind === "number" ? g.finish.source : undefined;
  const read = ownerRead(ctx, g);
  if (s?.kind !== "number" || !s.number || !read) return;
  // one that cannot be asked is not agreed to: every reading says so until the owner saves the finish line again
  const out = await askNumber(read, s).catch((e: unknown): Named => ({ known: false, why: why(e) }));
  if (out?.version !== undefined) g.sourceVersion = out.version;
}
async function readNumber(read: OwnerRead, g: Goal, s: Source): Promise<Reading> {
  if (!s.number) return { ok: false, error: "the source names no number" };
  const out = await askNumber(read, s);
  if (out?.version !== undefined && out.version !== g.sourceVersion)
    return {
      ok: false,
      error: `what "${s.number}" means is new to this goal; its owner opens it and saves the finish line to accept it`,
    };
  return out?.known === true && typeof out.value === "number"
    ? { ok: true, value: out.value }
    : { ok: false, error: out?.why ?? out?.ask ?? `${s.number} is not known` };
}
async function readConnection(read: OwnerRead, s: Source, key: string): Promise<Reading> {
  if (!s.connector || !s.connectionId || !s.action)
    return { ok: false, error: "the source needs a connector, a connection and a read action" };
  const out = (await read("connectors.read", {
    key: s.connector,
    action: s.action,
    connectionId: s.connectionId,
    input: s.input ?? {},
    idempotencyKey: key,
  })) as { output?: unknown };
  const v = numberAt(out?.output, s.path);
  return v === undefined
    ? { ok: false, error: `no number at "${s.path ?? ""}" in what ${s.connector} answered` }
    : { ok: true, value: v };
}
async function readMcp(read: OwnerRead, g: Goal, s: Source): Promise<Reading> {
  if (!s.server || !s.tool) return { ok: false, error: "the source needs an MCP server and tool" };
  const out = (await read("engine.mcp.read", {
    agentId: g.leadAgentId,
    server: s.server,
    tool: s.tool,
    ...(s.input !== undefined ? { input: s.input } : {}),
  })) as { isError?: boolean; text?: string; structured?: unknown };
  if (out?.isError) return { ok: false, error: `${s.tool} answered an error: ${String(out.text ?? "").slice(0, 160)}` };
  const v =
    numberAt(out?.structured ?? out?.text, out?.structured !== undefined ? s.path : undefined) ??
    numberAt(out?.text, undefined);
  return v === undefined ? { ok: false, error: `no number in what ${s.tool} answered` } : { ok: true, value: v };
}
/** What an automation answered: the result of the last step that succeeded in its newest successful run. A test run is another kind and never counts. */
async function readAutomation(read: OwnerRead, s: Source): Promise<Reading> {
  if (!s.automationId) return { ok: false, error: "the source names no automation" };
  const list = (await read("runs.list", {
    scope: "subject",
    subject: { type: "automation", id: s.automationId },
    kinds: ["automation"],
    statuses: ["succeeded"],
    limit: 1,
  })) as { runs?: Array<{ id: string }> };
  const runId = list?.runs?.[0]?.id;
  if (!runId) return { ok: false, error: "the automation has no successful run you can see yet" };
  let last: string | undefined;
  let cursor: string | undefined;
  do {
    const page = (await read("runs.steps", { runId, limit: 500, ...(cursor ? { cursor } : {}) })) as {
      steps?: Array<{ step: string; state: string }>;
      next?: string | null;
    };
    last = page.steps?.filter((x) => x.state === "succeeded").at(-1)?.step ?? last;
    cursor = page.next ?? undefined;
  } while (cursor);
  if (!last) return { ok: false, error: "no step of the automation's last run gave a result" };
  const io = (await read("runs.step_io", { runId, step: last })) as { output?: unknown; truncated?: boolean };
  // a result that was cut comes back as text: a number found in half of it would be a guess
  if (io.truncated && typeof io.output === "string")
    return { ok: false, error: "the automation's result is too long to read a number from" };
  const v = numberAt(io.output, s.path);
  return v === undefined
    ? { ok: false, error: `no number at "${s.path ?? ""}" in what the automation's last step gave` }
    : { ok: true, value: v };
}

async function readWatch(read: OwnerRead, s: Source): Promise<Reading> {
  if (!s.watchId) return { ok: false, error: "the source names no watch" };
  const out = (await read("automations.watches.list", { watchId: s.watchId })) as {
    watches?: Array<{ state?: string; value?: string; changes?: number; error?: string }>;
  };
  const w = out?.watches?.[0];
  if (!w) return { ok: false, error: "the watch is gone or is not the owner's" };
  if (s.path === "changes") return { ok: true, value: Number(w.changes ?? 0) };
  if (w.value === undefined)
    return {
      ok: false,
      error: w.error ? `the watch could not read the page: ${w.error}` : "the watch has not read the page yet",
    };
  const v = numberAt(w.value, undefined);
  return v === undefined ? { ok: false, error: "no number in what the watch read" } : { ok: true, value: v };
}

/** Read the number of a goal now. Checklist and owner goals have no number to read: their progress is the goal's own items and tasks. */
export async function readSource(ctx: GoalsCtx, g: Goal): Promise<Reading> {
  const f = g.finish;
  if (f.kind !== "number") return { ok: true };
  const s = f.source;
  if (!s) return { ok: false, error: "the finish line names no source" };
  if (s.kind === "manual")
    return g.value === undefined
      ? { ok: false, error: "waiting for the owner to set the number" }
      : { ok: true, value: g.value };
  const agent = startedBy(g);
  if (sendsOut(s) && g.sourceBy !== g.owner)
    return {
      ok: false,
      error: "only the owner can choose a connected app or an outside tool, and they have not chosen this one themselves",
    };
  if (g.sourceBy !== g.owner && !agent)
    return {
      ok: false,
      error: "the owner has not agreed yet to what this goal counts; they open it and save its finish line",
    };
  const read = ownerRead(ctx, g);
  if (!read) return { ok: false, error: "the source cannot be reached from here" };
  try {
    if (s.kind === "records") return await readRecords(read, s);
    if (s.kind === "number") return await readNumber(read, g, s);
    if (s.kind === "connection") return await readConnection(read, s, `goal-read:${g.id}:${ctx.now()}`); // a key of its own for each read, or an old number would come back
    if (s.kind === "mcp") return await readMcp(read, g, s);
    if (s.kind === "automation") return await readAutomation(read, s);
    if (s.kind === "watch") return await readWatch(read, s);
    return { ok: false, error: `unknown source ${String((s as { kind: unknown }).kind)}` };
  } catch (e) {
    return {
      ok: false,
      error: agent
        ? `the agent that started this goal could not read it (${why(e)}); to count it with the owner's access, ask the owner to open the goal and save its finish line`
        : why(e),
    };
  }
}

/** Whether reading this source sends its own text to somebody outside, with a key the one who wrote the text may not have: a connected app (the Space's) or an outside tool (the lead's). */
export const sendsOut = (s: Source | undefined): boolean => s?.kind === "connection" || s?.kind === "mcp";
/** The source as somebody else than the owner hands it in: Vyre writes its name, so the owner never agrees to a name that hides what is read. */
export const namedByVyre = (s: Source): Source => {
  const { label: _theirs, ...rest } = s;
  return { ...rest, label: sourceWords(rest) };
};
/** Whether two sources read the same thing: the name they show does not count. */
export const readsSame = (a: Source | undefined, b: Source | undefined): boolean =>
  JSON.stringify({ ...a, label: undefined }) === JSON.stringify({ ...b, label: undefined });

/** The source in words, for the brief, the card and the activity line. */
export function sourceWords(s: Source | undefined): string {
  if (!s) return "no source";
  if (s.label) return s.label;
  if (s.kind === "number") return s.number ?? "a number";
  if (s.kind === "records") return `the count of ${s.type ?? "records"}`;
  if (s.kind === "connection") return `${s.connector ?? "a connection"} (${s.action ?? "read"})`;
  if (s.kind === "mcp") return `${s.server ?? "an MCP server"} ${s.tool ?? ""}`.trim();
  if (s.kind === "automation") return "an automation's output";
  if (s.kind === "watch")
    return s.path === "changes" ? "how often a watched page changes" : "a number on a watched page";
  return "a number the owner sets";
}
