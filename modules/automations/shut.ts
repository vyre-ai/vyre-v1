// Opening an Automation is reading the words in it. An agent may have written them from something this reader may not open, and it may have been shared later or by anybody. So it is asked here, when
// somebody opens it, whoever brought them to it. They can still stop it and throw it away, and get none of its words. A yes from the person it was read for opens it for everybody (authors.ts).
import { notePlaces, noteReads } from "../../host/src/seams/answer-reads.ts";
import { givenTo } from "../../host/src/seams/answer-kept.ts";
import { anyClosed, everyoneIn } from "../../lib/closed-words.ts";
import { isTenantService, isTrustedService } from "../../lib/trust.ts";
import { heldReads, onThePage, versionWritten } from "./authors.ts";
import type { Written } from "./authors.ts";
import { clean, findAutomation, raise, versionById } from "./projections.ts";
import type { AutoCtx, Automation, Definition, VersionRow } from "./projections.ts";

type Row = Record<string, unknown>;
type Held = ReturnType<typeof heldReads>;

/** What stands where a name would be. */
export const HIDDEN = "Name hidden";
const NOTHING: Definition = { triggers: [{ key: "manual" }], nodes: [] };
const SHUT = "This automation holds something you may not open. The person it was made for can turn it on, and then everyone here can open it. You can still turn it off.";

/** What somebody may do to an Automation they may not open: stop it, or take something away. The answer holds none of its words. */
export const STILL_OPEN: ReadonlySet<string> = new Set([
  "automations.delete",
  "automations.stop",
  "automations.set_enabled", // only to turn it off
  "automations.draft.discard",
  "automations.proposal.discard",
  "automations.followers.remove",
]);
const stops = (cap: string, input: Row): boolean => STILL_OPEN.has(cap) && (cap !== "automations.set_enabled" || input.enabled === false);
/** What the steps of a Space Automation do to another one without reading it. */
const BLIND: ReadonlySet<string> = new Set(["automations.run", "automations.fire", "automations.retry", "automations.stop", "automations.set_enabled"]);
/** Reads that answer without the words, for a caller that shows its answer to people it does not name. */
const PLAIN: ReadonlySet<string> = new Set(["automations.get", "automations.list"]);

/** Search and the line on an approval ask as the server and show it to others; the steps of a Space Automation leave it in a Run. */
const showsOthers = (ctx: AutoCtx): boolean =>
  /^(search|gate)\./.test(ctx.callerCap ?? "") || isTenantService(ctx.principal);

/** Who gets to read the answer; "server" when that is nobody but the server itself. */
function readersOf(ctx: AutoCtx): readonly string[] | null | "server" {
  if (showsOthers(ctx)) return everyoneIn(ctx);
  if (isTrustedService(ctx.principal)) return "server";
  return [ctx.principal.kind === "person" ? ctx.principal.id : (ctx.actingFor ?? ctx.principal.id)];
}

/** One question for each thing, however many Automations hold it. The same record read with other fields hidden is another question. */
function judge(ctx: AutoCtx): (held: Held) => Promise<boolean> {
  const who = readersOf(ctx);
  const asked = new Map<string, Promise<boolean>>();
  return async (held) => {
    if (who === "server") return false;
    for (const r of held) {
      const at = JSON.stringify([r.type, r.id, r.person, r.unseen?.[r.person]]);
      const closed = asked.get(at) ?? anyClosed(ctx, [r], who, r.person);
      asked.set(at, closed);
      if (await closed) return true;
    }
    return false;
  };
}

/** An agent that got the words carries along what they were made from, and which fields those can hold. */
function carry(ctx: AutoCtx, held: Held): void {
  const { principal, actingFor: asker } = ctx;
  if (principal.kind !== "agent" || asker === undefined) return;
  for (const thread of notePlaces(ctx)) noteReads({ thread, agent: principal.id, asker }, held.map((r) => givenTo(asker, r)));
}

/** Which of these the caller may not open. For a list: it leaves them out, or shows them without their words. */
export async function shutAmong(ctx: AutoCtx, rows: readonly Automation[]): Promise<ReadonlySet<string>> {
  const closed = judge(ctx);
  const shut = new Set<string>();
  for (const a of rows) {
    const held = heldReads(versionWritten(ctx.db, a.id, a.version));
    if (await closed(held)) shut.add(a.id);
    else carry(ctx, held);
  }
  return shut;
}
export const openAmong = async (ctx: AutoCtx, rows: readonly Automation[]): Promise<Automation[]> => {
  const shut = await shutAmong(ctx, rows);
  return rows.filter((a) => !shut.has(a.id));
};

const without = (row: Row, ...keys: string[]): Row => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

/** The same answer without its words: what is left says that it is there, who has it, and that it changed. */
function wordless(answer: unknown): unknown {
  if (!isRow(answer)) return answer;
  const { automation, draft, proposal } = answer;
  return {
    ...without(answer, "authors", "draftReads"),
    ...(isRow(automation) ? { automation: { ...without(automation, "description", "pausedReason"), name: HIDDEN, definition: NOTHING } } : {}),
    ...("reads" in answer ? { reads: [] } : {}),
    ...(isRow(draft) ? { draft: { ...without(draft, "authors"), definition: NOTHING } } : {}),
    ...(isRow(proposal) ? { proposal: { ...without(proposal, "authors"), definition: NOTHING, summary: HIDDEN, steps: 0 } } : {}),
  };
}

/** The versions this call reads beside the one that stands. */
function versionsIn(ctx: AutoCtx, a: Automation, input: Row): number[] {
  const kept = typeof input.versionId === "string" ? versionById(ctx.db, a.id, input.versionId)?.n : undefined;
  return [input.version, input.toVersion, kept].filter((n): n is number => typeof n === "number" && n !== a.version);
}
const usesDraft = (cap: string, input: Row): boolean => cap === "automations.make_live" || input.draft === true;

type Handler = (ctx: AutoCtx, input: never) => unknown;
type CanView = (ctx: AutoCtx, a: Automation) => boolean;

/** The Automations a call is about. A template is installed by somebody who may not see what it was saved from: templates.save has asked before. */
function namedIn(ctx: AutoCtx, input: Row): string[] {
  const from = ctx.callerCap === "templates.install" ? undefined : input.copyOf;
  return [input.automationId, from].filter((x): x is string => typeof x === "string" && x !== "");
}

async function open(cap: string, h: Handler, canView: CanView, ctx: AutoCtx, input: Row, ids: readonly string[]): Promise<unknown> {
  const closed = judge(ctx);
  const read: Held = [];
  let blank = false;
  for (const id of ids) {
    const a = findAutomation(ctx.db, id, true);
    if (!a || !canView(ctx, a)) continue; // the handler says it is not there
    const page = onThePage(ctx.db, a.id, a.version);
    const beside = (proposed: boolean): Written[] =>
      page.slice(versionWritten(ctx.db, a.id, a.version).length).filter((w) => (w.proposed === true) === proposed);
    const needed = heldReads([
      ...versionWritten(ctx.db, a.id, a.version),
      ...versionsIn(ctx, a, input).flatMap((n) => versionWritten(ctx.db, a.id, n)),
      ...(usesDraft(cap, input) ? beside(false) : []),
      ...(cap === "automations.proposal.accept" ? beside(true) : []),
    ]);
    if (!(await closed(needed))) read.push(...needed);
    else if (stops(cap, input) || (PLAIN.has(cap) && showsOthers(ctx))) blank = true;
    else if (!(BLIND.has(cap) && (isTenantService(ctx.principal) || isTrustedService(ctx.principal)))) raise(ctx, "permission.no_grant", SHUT, { reason: "source_not_open" });
  }
  const answer = await h(ctx, input as never);
  if (blank) return wordless(answer);
  if (BLIND.has(cap) && !(isRow(answer) && answer.automation)) return answer; // it was started, and nothing of it was told
  return shown(ctx, answer, closed, read);
}

/** What stands beside the version is hidden alone: one proposal must not shut everybody out. */
async function shown(ctx: AutoCtx, answer: unknown, closed: (held: Held) => Promise<boolean>, read: Held): Promise<unknown> {
  let out = answer;
  const a = isRow(answer) && isRow(answer.automation) ? answer.automation : undefined;
  if (isRow(answer) && a && (answer.draft || answer.proposal)) {
    const live = versionWritten(ctx.db, String(a.id), Number(a.version)).length;
    for (const w of onThePage(ctx.db, String(a.id), Number(a.version)).slice(live)) {
      const held = heldReads([w]);
      if (!(await closed(held))) read.push(...held);
      else out = without(out as Row, ...(w.proposed ? ["proposal"] : ["draft", "draftReads"]));
    }
  }
  carry(ctx, read);
  return out;
}

/** The list of versions: an older one can hold words this one does not. Those keep who saved them and when. */
export async function versionsShown(ctx: AutoCtx, id: string, rows: readonly VersionRow[]): Promise<VersionRow[]> {
  const closed = judge(ctx);
  const out: VersionRow[] = [];
  for (const { reason, name, authors, ...row } of rows) {
    const held = heldReads(versionWritten(ctx.db, id, row.n));
    const shut = await closed(held);
    if (!shut) carry(ctx, held);
    out.push(shut ? row : clean({ ...row, reason, name, authors }));
  }
  return out;
}

/** Every call that names an Automation, asked in one place. */
export function guarded<T extends Record<string, Handler>>(handlers: T, canView: CanView): T {
  const one = ([cap, h]: [string, Handler]): [string, Handler] => [
    cap,
    (ctx, input) => {
      const ids = isRow(input) ? namedIn(ctx, input) : [];
      return ids.length === 0 ? h(ctx, input) : open(cap, h, canView, ctx, input, ids);
    },
  ];
  return Object.fromEntries(Object.entries(handlers).map(one)) as T;
}
