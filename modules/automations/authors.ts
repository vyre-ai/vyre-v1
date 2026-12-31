// Who wrote each step of an Automation. A press by a person (Accept, Restore, Make live, a save of another step) does not make an agent's step theirs, so every version, draft and proposal keeps the
// writer of each step beside its definition. The Gate's standing yes reads it (grants.ts), and the page shows it.
import { canonical } from "../../lib/canonical.ts";
import { isHostService, isPersonPress } from "../../lib/trust.ts";
import { peekReads, readPlace } from "../../host/src/seams/answer-reads.ts";
import { keptReads, unseenBoth } from "../../host/src/seams/answer-kept.ts";
import { fedBy, madeFrom, piecesOf, readsIn, worksOut } from "./pieces.ts";
import type { AutoCtx, ChosenBy, Db, Definition, Node, RunLink } from "./projections.ts";

export interface StepAuthor {
  stepId: string;
  by: string;
  /** a person's own press wrote it; false for an agent, an outside tool working as its person, and a service */
  person: boolean;
  /** the chat it was written in had read text from outside; absent when that is not known, which is never the same as no */
  outside?: boolean;
  /** an agent wrote it after agents were told that a posted message starts no work (typed-by.ts). Absent on what was written before that: such a line may be how its work gets done. Never shown. */
  told?: true;
  /** whom an agent worked for and the chat it wrote the step in. The chat can be private, so this never leaves the server: every read answers with shownAuthors. */
  from?: Omit<ChosenBy, "agentId">;
  /** a person turned the Automation on, or saved it, with this step as it stands: they could read what is typed into it, but not what it works out while it runs */
  pressed?: true;
  /** who pressed. What an agent read for one person is let out by that person alone. Never shown. */
  seen?: string[];
  /** a person changed some of an agent's step and it is theirs now, but what it answers can still be that agent's. Never shown. */
  answer?: { by: string; from?: StepAuthor["from"] };
  /** an agent's step that stood only in a draft and was taken out: it does not stand there any more, it is kept to know it again (keepGone) */
  gone?: Node;
  /** not a step but what holds for all of them: what starts the Automation, or the order its steps run in. Never shown. */
  whole?: Whole | Words;
  /** of the start or the order: the parts an agent brought in (partsOf); of a name: the text itself. It stays that agent's while one of them stands. None kept: all of it. Never shown. */
  mine?: string[];
}
export type Whole = "start" | "order";
/** The texts beside the steps (name-marks.ts). */
export type Words = "name" | "description" | "summary";

/** Who wrote a step. A step can have any name, so what holds for the whole Automation is never found by one. */
export const writerOf = (list: readonly StepAuthor[] | undefined, stepId: string): StepAuthor | undefined =>
  list?.find((x) => !x.whole && !x.gone && x.stepId === stepId);

/** The writers as a reader gets them. */
export const shownAuthors = (list: readonly StepAuthor[]): StepAuthor[] =>
  list.filter((x) => !x.whole && !x.gone).map(({ stepId, by, person, outside }) => ({ stepId, by, person, ...(outside === undefined ? {} : { outside }) }));

/** A definition somebody saved before, with its writers; none for one saved before writers were kept. */
export interface Written {
  definition: Definition;
  authors: StepAuthor[] | undefined;
  /** only proposed: it does not stand there until a person accepts it */
  proposed?: true;
}

export type Raw = { definition: string; authors: string | null; by_who?: string };
/**
 * A version an agent saved before writers were kept is that agent's, in a chat nobody knows any more. So is a proposal (`proposed`), also of an outside tool, which was kept under its person's name.
 * A draft was always kept under the person's name, so an old one does not say whose it is.
 */
export const read = (r: Raw, proposed = false): Written => {
  const definition = JSON.parse(r.definition) as Definition;
  const kept = r.authors === null ? undefined : (JSON.parse(r.authors) as StepAuthor[]);
  const by = r.by_who;
  if (!by || !(proposed || by.startsWith("agt_")) || kept?.some((x) => !x.gone)) return { definition, authors: kept };
  const all = [...definition.nodes.map((n) => ({ stepId: n.id })), ...WHOLE.map((whole) => ({ stepId: "", whole }))];
  return { definition, authors: [...all.map((x) => ({ ...x, by, person: false })), ...(kept ?? [])] };
};

/** The same step for a standing yes: it does the same with the same input, wherever it stands. */
export const sameStep = (a: Node, b: Node | undefined): boolean =>
  b !== undefined && a.key === b.key && JSON.stringify(a.input) === JSON.stringify(b.input);

/**
 * Everything in a definition counts as written by whoever changed it, also a field nobody knows yet. Only a step's title does not: no Run reads it.
 * Where a step goes next is part of the order.
 */
const allOf = ({ title: _title, next: _next, ...rest }: Node): string => canonical(rest);
const wholeOf: Record<Whole, (d: Definition) => string> = {
  start: (d) => canonical(d.triggers ?? null),
  order: ({ triggers: _triggers, nodes, ...rest }) => canonical([rest, nodes.map((n) => [n.id, n.next, n.branches])]),
};
export const WHOLE = Object.keys(wholeOf) as Whole[];
/** Every step that can come after another one: with no next, that is the one below it in the list. */
const waysOf = ({ nodes }: Definition): unknown[] => [
  ["first", nodes[0]?.id],
  ...nodes.flatMap((n, i): unknown[] => {
    const next = n.next ?? nodes.slice(i + 1, i + 2).map((x) => x.id);
    return [...(next.length > 0 ? next : [null]).map((to) => ["next", n.id, to]), ...(n.branches ?? []).map((b) => ["branch", n.id, b])];
  }),
];
/** The start and the order in parts, so a person who adds something beside an agent's part does not make that part theirs. */
const partsOf: Record<Whole, (d: Definition) => string[]> = {
  start: (d) => (d.triggers ?? []).map((x) => canonical(x)),
  order: ({ triggers: _triggers, nodes, ...rest }) =>
    [...waysOf({ triggers: [], nodes }), ...Object.entries(rest).map((x) => ["rest", ...x])].map((x) => canonical(x)),
};
export const poolWithStep = (pool: readonly Written[], n: Node): Written | undefined =>
  pool.find((w) => w.definition.nodes.some((x) => x.id === n.id && allOf(x) === allOf(n)));
export const withWhole = (pool: readonly Written[], def: Definition, part: Whole): Written | undefined =>
  pool.find((w) => wholeOf[part](w.definition) === wholeOf[part](def));
export const wroteWhole = (w: Written | undefined, part: Whole): StepAuthor | undefined => w?.authors?.find((x) => x.whole === part);

export const versionWritten = (db: Db, id: string, n: number): Written[] =>
  (
    db.all("SELECT definition, authors, by_who FROM automations_versions WHERE automation_id = ? AND n = ?", id, n) as Raw[]
  ).map((r) => read(r));

/** What stands on the page of an Automation: its version, the draft and the proposal. A step taken from any of them keeps its writer. */
export function onThePage(db: Db, id: string, version: number): Written[] {
  const beside = (table: "automations_drafts" | "automations_proposals"): Written[] =>
    (db.all(`SELECT definition, authors, by_who FROM ${table} WHERE automation_id = ?`, id) as Raw[]).map((r) => read(r, table === "automations_proposals"));
  const proposals = beside("automations_proposals").map((w): Written => ({ ...w, proposed: true }));
  return [...versionWritten(db, id, version), ...beside("automations_drafts"), ...proposals];
}

/** Every version, the newest first unless asked otherwise, and the steps of an agent that only ever stood in a draft. */
export const olderOf = (db: Db, id: string, first: "newest" | "oldest" = "newest"): Written[] =>
  (
    db.all(`SELECT definition, authors, by_who FROM automations_versions WHERE automation_id = ? ORDER BY n ${first === "oldest" ? "ASC" : "DESC"}`, id) as Raw[]
  )
    .map((r) => read(r))
    .flatMap(withGone);
/** A version and the steps of an agent that only ever stood in a draft beside it. */
export const withGone = (w: Written): Written[] => [
  w,
  ...(w.authors ?? []).flatMap(({ gone, ...mark }): Written[] => (gone ? [{ definition: { triggers: [], nodes: [gone] }, authors: [mark] }] : [])),
];

/**
 * Before a draft is written over or thrown away: an agent's steps that stood only there are kept beside the newest version, so a step that comes back with undo is still the agent's.
 * `next` is what stands after it.
 */
export function keepGone(db: Db, id: string, next?: Definition): void {
  const draft = (db.all("SELECT definition, authors FROM automations_drafts WHERE automation_id = ?", id) as Raw[]).map((r) => read(r))[0];
  const now = (db.all("SELECT n, definition, authors FROM automations_versions WHERE automation_id = ? ORDER BY n DESC LIMIT 1", id) as (Raw & { n: number })[])[0];
  if (!draft || !now) return;
  const kept = now.authors === null ? [] : (JSON.parse(now.authors) as StepAuthor[]);
  const same = (a: Node, b: Node): boolean => a.id === b.id && allOf(a) === allOf(b);
  const standing = [...(next ?? (JSON.parse(now.definition) as Definition)).nodes, ...kept.flatMap((x) => (x.gone ? [x.gone] : []))];
  const more = draft.definition.nodes.flatMap((n): StepAuthor[] => {
    const mark = writerOf(draft.authors, n.id);
    return mark && (!mark.person || mark.answer) && !standing.some((x) => same(x, n)) ? [{ ...mark, gone: n }] : [];
  });
  if (more.length)
    db.run("UPDATE automations_versions SET authors = ? WHERE automation_id = ? AND n = ?", JSON.stringify([...kept, ...more]), id, now.n);
}

/**
 * The writers of a definition about to be saved: a step that was there already keeps its writer (none when nobody kept it), any other step is the caller's.
 * A person who changes only what is around an agent's text did not write that text (agentsStill). So do the start and the order stay the agent's while a part it brought in stands (agentsParts).
 * An agent that changes something in a later answer still knows what it read for this Automation before, so its new mark carries that too (readBefore).
 * `older` is what stood there earlier (olderOf); it is read only when something is not on the page.
 */
export const writersOf = (ctx: AutoCtx, def: Definition, before: readonly Written[], older?: () => readonly Written[]): StepAuthor[] =>
  writersBy({ by: ctx.principal.id, person: isPersonPress(ctx), ...(isPersonPress(ctx) ? {} : { told: true as const }), ...writtenFrom(ctx) }, def, before, older);

/** The same for a caller known only by what was kept of them (unkept.ts). */
export function writersBy(
  writer: Pick<StepAuthor, "by" | "person" | "told" | "from">,
  def: Definition,
  before: readonly Written[],
  older: () => readonly Written[] = () => [],
): StepAuthor[] {
  const out: StepAuthor[] = [];
  const press = writer.person;
  let past: readonly Written[] | undefined;
  let mark: Omit<StepAuthor, "stepId"> | undefined;
  const caller = (): Omit<StepAuthor, "stepId"> => {
    if (mark) return mark;
    const known = writer.from && withReads(writer.from, readBefore([...before, ...(past ??= older())]));
    return (mark = { by: writer.by, person: press, ...(writer.told ? { told: true as const } : {}), ...(known ? { from: known } : {}) });
  };
  for (const n of def.nodes) {
    const had = poolWithStep(before, n);
    const kept = had ? writerOf(had.authors, n.id) : press ? agentsStill(n, before, (past ??= older())) : undefined;
    if (kept) out.push(kept);
    else if (!had) out.push({ stepId: n.id, ...caller(), ...(press ? answerOf(n, [...before, ...past!]) : {}) });
  }
  for (const whole of WHOLE) {
    const had = withWhole(before, def, whole);
    if (had) {
      const kept = wroteWhole(had, whole);
      if (kept) out.push(kept);
      continue;
    }
    const now = partsOf[whole](def);
    const left = agentsParts(before, press ? (past ??= older()) : [], whole, now);
    if (press || isHostService({ kind: "service", id: writer.by })) out.push(left ? { ...left.mark, mine: left.parts } : { stepId: "", whole, ...caller() });
    else {
      const known = new Set(before.filter((w) => !w.proposed && wroteWhole(w, whole)).flatMap((w) => partsOf[whole](w.definition)));
      out.push({ stepId: "", whole, ...caller(), mine: now.filter((x) => !known.has(x) || left?.parts.includes(x)) });
    }
  }
  return out;
}

/** What an agent brought into the start or the order and still stands in `now`, with that agent's mark; one no person has said yes to goes first. What the person had there is theirs. */
function agentsParts(before: readonly Written[], past: readonly Written[], whole: Whole, now: readonly string[]): { mark: StepAuthor; parts: string[] } | undefined {
  const agents = (pool: readonly Written[]): { mark: StepAuthor; parts: string[] }[] =>
    pool.flatMap((w) => {
      const mark = wroteWhole(w, whole);
      return mark && isAgents(mark) ? [{ mark, parts: mark.mine ?? partsOf[whole](w.definition) }] : [];
    });
  const page = agents(before.filter((w) => !w.proposed));
  const ofAgents = new Set(page.flatMap((x) => x.parts));
  const hers = new Set(before.filter((w) => !w.proposed && wroteWhole(w, whole)).flatMap((w) => partsOf[whole](w.definition)).filter((x) => !ofAgents.has(x)));
  const all = [...page, ...agents([...before.filter((w) => w.proposed), ...past])]
    .map((x) => ({ mark: x.mark, parts: x.parts.filter((p) => now.includes(p) && !hers.has(p)) }))
    .filter((x) => x.parts.length > 0);
  const first = all.find((x) => waits(x.mark)) ?? all[0];
  if (!first) return undefined;
  // one mark stands for all of these parts, so it carries what each of their agents had read
  const from = withReads(first.mark.from ?? {}, all.map((x) => chosenBy(x.mark)));
  return { mark: { ...first.mark, ...(first.mark.from || from.reads ? { from } : {}) }, parts: [...new Set(all.flatMap((x) => x.parts))] };
}

/** An agent's mark that no person has said yes to. */
const waits = (w: StepAuthor | undefined): boolean => w !== undefined && !w.person && !w.pressed;

type Stood = { node: Node; mark: StepAuthor };
const stoodIn = (pool: readonly Written[]): Stood[] =>
  pool.flatMap((w) => w.definition.nodes.flatMap((node) => ((mark) => (mark ? [{ node, mark }] : []))(writerOf(w.authors, node.id))));

/**
 * The agent's mark on a step a person changed, renamed or put back: it still does the same with the same input, or still holds a text the agent works out there.
 * A plain name such as trigger.record.email says nothing about who wrote it, except in the same step. What the person had in this step before is theirs, also when an agent wrote the same elsewhere.
 */
function agentsStill(n: Node, before: readonly Written[], past: readonly Written[]): StepAuthor | undefined {
  const page = stoodIn(before);
  const hers = page.filter((x) => x.mark.person && x.node.id === n.id);
  if (hers.some((x) => sameStep(n, x.node))) return undefined;
  // put back exactly as a person had it, before an agent changed something around it
  const last = stoodIn(past).find((x) => x.node.id === n.id && allOf(x.node) === allOf(n))?.mark;
  if (last?.person) return last;
  const herPieces = new Set(hers.flatMap((x) => piecesOf(x.node)).map((p) => p.text));
  const pieces = new Set(piecesOf(n).map((p) => p.text).filter((t) => !herPieces.has(t)));
  const still = (x: Stood, here: boolean): boolean =>
    !x.mark.person && (sameStep(n, x.node) || piecesOf(x.node).some((p) => pieces.has(p.text) && (!p.plain || (here && x.node.id === n.id))));
  const now = page.filter((x) => still(x, true)).map((x) => x.mark);
  const mark = now.find(waits) ?? now[0] ?? stoodIn(past).find((x) => still(x, false))?.mark;
  return mark && { ...mark, stepId: n.id };
}

/** The agent whose step a person made theirs by changing some of it: what the step answers can still be what the agent made of it. */
function answerOf(n: Node, pool: readonly Written[]): Pick<StepAuthor, "answer"> {
  const from = stoodIn(pool).find((x) => (!x.mark.person || x.mark.answer) && madeFrom(n, x.node))?.mark;
  if (!from) return {};
  return { answer: from.answer ?? { by: from.by, ...(from.from ? { from: from.from } : {}) } };
}

const chosenBy = (w: { by: string; from?: StepAuthor["from"] }): ChosenBy => ({ ...(w.by.startsWith("agt_") ? { agentId: w.by } : {}), ...w.from });
const isAgents = (w: StepAuthor): boolean => !w.person && !isHostService({ kind: "service", id: w.by });
/** The agent behind what a step answers, also after a person said yes to the step or changed some of it. */
export const answeredBy = (w: StepAuthor | undefined, n: Node): ChosenBy | undefined =>
  w && isAgents(w) ? byOf(w, n) : w?.answer ? seenIn(n, chosenBy(w.answer), sawIt(w)) : undefined;
/** What agents had read for all that ever stood here, whatever the step was called. A person who said yes read those words, not what the agent writes next from what it still knows. */
export const readBefore = (pool: readonly Written[]): ChosenBy[] => pool.flatMap((w) => (w.authors ?? []).flatMap((x) => [chosenBy(x), ...(x.answer ? [chosenBy(x.answer)] : [])]));
const sawIt = (w: StepAuthor): Set<string> => new Set([...(w.seen ?? []), ...(w.person ? [w.by] : [])]);
/** What agents had read for the words standing here, and nobody it was read for has said yes to. */
export const heldReads = (pool: readonly Written[]): NonNullable<ChosenBy["reads"]> =>
  pool.flatMap((w) =>
    (w.authors ?? []).flatMap((x) => (x.gone ? [] : [...(x.from?.reads ?? []), ...(x.answer?.from?.reads ?? [])].filter((r) => !sawIt(x).has(r.person)))),
  );
/** The agent whose words can still stand in a step a person changed some of, when nobody it read for has seen them. */
function unseenIn(w: StepAuthor | undefined): ChosenBy | undefined {
  if (!w?.person || !w.answer) return undefined;
  const saw = sawIt(w);
  const reads = w.answer.from?.reads?.filter((r) => !saw.has(r.person));
  return reads?.length ? { ...chosenBy(w.answer), reads } : undefined;
}
const byOf = (w: StepAuthor, n: Node | undefined): ChosenBy => (w.pressed && n ? seenIn(n, chosenBy(w), sawIt(w)) : chosenBy(w));

/** What the agent of this call has read so far in its chat, for the person it works for. Its words can hold any of it. */
export function readSoFar(ctx: AutoCtx): ChosenBy["reads"] {
  if (ctx.principal.kind !== "agent" || ctx.actingFor === undefined) return undefined;
  const place = readPlace(ctx);
  if (place === undefined) return undefined;
  const person = ctx.actingFor;
  const kept = keptReads(place, ctx.principal.id);
  // what it read for somebody else in this chat stays that person's: a yes from the one it works for now does not let it out
  const readFor = (r: { type: string; id: string | null; others?: boolean }): string[] =>
    r.others ? (kept.find((k) => k.type === r.type && k.id === r.id)?.askers ?? [person]) : [person];
  const reads = peekReads(place, ctx.principal.id, person).flatMap((r) =>
    readFor(r).map((p) => ({ type: r.type, id: r.id, person: p, ...(r.unseen?.[p] ? { unseen: { [p]: r.unseen[p] } } : {}) })),
  );
  return reads.length > 0 ? reads : undefined;
}

/**
 * A person who said yes to a step has read what is typed into it, so what the agent had read for that person no longer counts. It still does for anybody else (`saw` is who said yes),
 * and for what a formula or code puts together: nobody could read that.
 */
function seenIn(n: Node, { reads, ...by }: ChosenBy, saw: ReadonlySet<string>): ChosenBy {
  const left = piecesOf(n).some((p) => !p.plain) ? reads : reads?.filter((r) => !saw.has(r.person));
  return left?.length ? { ...by, reads: left } : by;
}

/** `by`, with what all of these had read: words can come from any of them. Of a thing read twice for one person, only a field they did not see either time stays one the agent never read. */
export function withReads(by: ChosenBy, from: Iterable<ChosenBy | undefined>): ChosenBy {
  const all = new Map<string, NonNullable<ChosenBy["reads"]>[number]>();
  for (const r of [by, ...from].flatMap((x) => x?.reads ?? [])) {
    const at = JSON.stringify([r.person, r.type, r.id]);
    const [now, had] = [r.unseen?.[r.person], all.get(at)];
    const unseen = had ? unseenBoth(now, had.unseen?.[r.person]) : now;
    all.set(at, { type: r.type, id: r.id, person: r.person, ...(unseen ? { unseen: { [r.person]: unseen } } : {}) });
  }
  return all.size > 0 ? { ...by, reads: [...all.values()] } : by;
}

export function writtenFrom(ctx: AutoCtx): Pick<StepAuthor, "from"> {
  if (isPersonPress(ctx) || isHostService(ctx.principal)) return {};
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  const reads = readSoFar(ctx);
  return { from: { ...(person ? { person } : {}), ...(ctx.thread ? { threadId: ctx.thread } : {}), ...(reads ? { reads } : {}) } };
}

/**
 * A person's press. Turn on takes the whole Automation as it stands. A save takes only what it brought in, such as an accepted proposal: a mark that waited there before still waits for Turn on.
 * `before` is what stood there.
 */
export function notePress(db: Db, id: string, now: { version: number; definition: Definition }, press: "save" | "on", who: string, before?: Definition): void {
  const authors = versionWritten(db, id, now.version)[0]?.authors ?? [];
  const earlier = versionWritten(db, id, now.version - 1)[0]?.authors;
  const text = (d: Definition, w: StepAuthor): string | undefined => {
    if (w.whole) return w.whole === "start" || w.whole === "order" ? wholeOf[w.whole](d) : undefined;
    const n = d.nodes.find((x) => x.id === w.stepId);
    return n && allOf(n);
  };
  const brought = (w: StepAuthor): boolean => {
    if (press === "on" || !before) return true;
    const was = w.whole ? earlier?.find((x) => x.whole === w.whole) : writerOf(earlier, w.stepId);
    return !waits(was) && text(before, w) !== text(now.definition, w);
  };
  const after = authors.map((w): StepAuthor => ((!w.person || w.answer) && !w.gone && brought(w) ? { ...w, ...(w.person ? {} : { pressed: true }), seen: [...new Set([...(w.seen ?? []), who])] } : w));
  db.run("UPDATE automations_versions SET authors = ? WHERE automation_id = ? AND n = ?", JSON.stringify(after), id, now.version);
}

const FROM_OTHER_STEPS = new Set(["steps", "vars", "item", "index", "journey"]);
const FROM_THE_START = new Set(["trigger", "input", "journey"]);

const namesIn = (n: Node): string[] => readsIn(n).map((r) => r.root);

export const poolOf = (db: Db, link: RunLink): Written[] => (link.draftDefinition ? onThePage : versionWritten)(db, link.automationId, link.version);

/**
 * The steps of a Run whose values an agent chose, and no person has said yes to:
 * - the steps it wrote. A person's press says yes to what they could read in a step; one that works its value out while it runs stays the agent's, as it does for the Gate's standing yes (targetIsComputed);
 * - the steps that take something from the start, when an agent chose what starts it;
 * - the steps that take something from another one, when an agent chose a step;
 * - the steps that take something from what an agent's step answers, also after a person said yes to that step: nobody has read what it will answer;
 * - every step, when an agent chose the order: of two steps that save an address the last one wins, and one that was taken out no longer does.
 * `any` is that agent for what the Run sets off: another Automation it starts, or a record it changes.
 */
export function agentChoices(db: Db, link: RunLink, def: Definition): { steps: Record<string, ChosenBy>; any?: ChosenBy } {
  const pool = poolOf(db, link);
  /** The agent behind one part of the definition; `pressed` when a person said yes to it since. */
  const behind = (had: Written | undefined, w: StepAuthor | undefined, n?: Node): { by: ChosenBy; pressed: boolean } | undefined => {
    if (w) return isAgents(w) ? { by: byOf(w, n), pressed: w.pressed === true } : undefined;
    // a draft that was thrown away after its test began: whoever began it
    return !had && link.chosenBy ? { by: link.chosenBy, pressed: false } : undefined;
  };
  const whole = (part: Whole): ChosenBy | undefined => {
    const had = withWhole(pool, def, part);
    const it = behind(had, wroteWhole(had, part));
    return it?.pressed ? undefined : it?.by;
  };
  const started = whole("start");
  const steps: Record<string, ChosenBy> = {};
  for (const n of def.nodes) {
    const had = poolWithStep(pool, n);
    const it = behind(had, writerOf(had?.authors, n.id), n);
    const unseen = unseenIn(writerOf(had?.authors, n.id));
    if (it && (!it.pressed || worksOut(n) || it.by.reads)) steps[n.id] = it.by;
    else if (unseen) steps[n.id] = unseen;
    else if (started && namesIn(n).some((r) => FROM_THE_START.has(r))) steps[n.id] = started;
  }
  const ordered = whole("order");
  const other = ordered ?? Object.values(steps)[0];
  if (other) for (const n of def.nodes) if (!steps[n.id] && (ordered || namesIn(n).some((r) => FROM_OTHER_STEPS.has(r)))) steps[n.id] = other;
  const answering = new Map(def.nodes.map((n) => [n.id, answeredBy(writerOf(poolWithStep(pool, n)?.authors, n.id), n)]));
  const answers = fedBy(def, (n) => answering.get(n.id));
  for (const [stepId, by] of answers) steps[stepId] ??= by;
  // a step that takes something from another one can hold the words of every agent here, not only of the one it is put down to
  const everyone = [...Object.values(steps), ...answering.values()];
  for (const n of def.nodes) {
    const by = steps[n.id];
    if (by && (ordered || namesIn(n).some((r) => FROM_OTHER_STEPS.has(r)))) steps[n.id] = withReads(by, everyone);
  }
  const [first] = Object.values(steps);
  const any = first && withReads(first, everyone);
  return { steps, ...(any ? { any } : {}) };
}
