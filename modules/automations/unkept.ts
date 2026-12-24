// Automations saved before Vyre kept who wrote each step. Going through the saved versions again from the first one shows what an agent brought in back then: that stays the agent's.
// The rest has no writer until a person says on the page that it is theirs. A proposal a person accepted back then was saved as theirs, so only that person can know: the page asks them to read the steps.
// The same goes for a draft an agent saved, for what an outside tool saved in a person's name, and for a package or a copy whose source is gone: Vyre kept only the person's name, or nothing. An agent's step a person took out and pastes into a copy counts as that person's.
import { canonical } from "../../lib/canonical.ts";
import { read, WHOLE, withGone, writerOf, writersBy } from "./authors.ts";
import type { Raw, StepAuthor, Whole, Written } from "./authors.ts";
import { allPersons } from "./grants.ts";
import type { Db, Definition } from "./projections.ts";
import { EMPTY, TEMPLATES } from "./templates.ts";

const wholeIn = (list: readonly StepAuthor[] | undefined, whole: Whole): StepAuthor | undefined => list?.find((x) => x.whole === whole);
/** The marks of a definition in order: what `first` has, else what `then` has. The steps kept from a draft (keepGone) stay beside them. */
function filled(w: Written, then: readonly StepAuthor[]): StepAuthor[] {
  const steps = w.definition.nodes.map((n) => writerOf(w.authors, n.id) ?? writerOf(then, n.id));
  const wholes = WHOLE.map((x) => wholeIn(w.authors, x) ?? wholeIn(then, x));
  return [...[...steps, ...wholes].filter((x) => x !== undefined), ...(w.authors ?? []).filter((x) => x.gone)];
}
const complete = (w: Written): boolean => w.definition.nodes.every((n) => writerOf(w.authors, n.id)) && WHOLE.every((x) => wholeIn(w.authors, x));

/** What the earlier versions showed, by Automation: they never change, and every step of a Run asks. A long history takes a second to go through. */
const seen = new Map<string, { of: string; worked: StepAuthor[] }>();
const SEEN_MAX = 500;

/** A version with the marks that were kept, and the writers the versions before it show for the rest. None when every mark was kept. */
function workedOut(db: Db, id: string, version: number): { now: Written; worked: StepAuthor[] } | undefined {
  const raw = (db.all("SELECT definition, authors, by_who FROM automations_versions WHERE automation_id = ? AND n = ?", id, version) as Raw[])[0];
  const last = raw && read(raw);
  if (!last || complete(last)) return undefined;
  const of = JSON.stringify([version, raw]);
  const had = seen.get(id);
  if (had?.of === of) return { now: last, worked: had.worked };
  const { worked } = through(db, id, version);
  if (seen.size >= SEEN_MAX) seen.clear();
  seen.set(id, { of, worked });
  return { now: last, worked };
}

type Row = Raw & { automation_id: string; n: number; by_who: string; row: number };
/** What one Automation showed so far, the newest version first, and the writers of its last version for what nobody kept. */
type Shown = { past: Written[]; worked: StepAuthor[] };

/** The versions up to this one, with the writers each shows for what nobody kept. Everything it can be copied from is gone through beside it, the oldest first, so each version is worked out once. */
function through(db: Db, id: string, version: number): Shown {
  const shown = new Map<string, Shown>();
  const { rows, copies } = withOriginals(db, id, version);
  for (const r of rows) {
    // not read(): that gives an agent every step of a version it saved, and here the versions before it say which ones it brought in
    const w: Written = { definition: JSON.parse(r.definition), authors: r.authors === null ? undefined : JSON.parse(r.authors) };
    const by = { by: r.by_who, person: r.by_who.startsWith("usr_") };
    const had = shown.get(r.automation_id);
    const past = had?.past ?? [];
    const same = copies.get(r.definition);
    const worked = writersBy(by, w.definition, past.slice(0, 1), () => (had || r.authors !== null ? past : [...(same?.values() ?? [])]));
    const now = { ...w, authors: filled(w, worked) };
    // many hold the same with the same writers: one of them says it
    const marks = JSON.stringify(now.authors);
    if (same && !same.has(marks)) same.set(marks, now);
    shown.set(r.automation_id, { past: [...withGone(now), ...past], worked });
  }
  return shown.get(id) ?? { past: [], worked: [] };
}

/**
 * The versions up to this one and all they can come from, the oldest first. `copies` has a place for each definition that was looked for.
 * A copy holds exactly what the original held then, and a saved version never changes, so the name of the original does not matter.
 * Only an earlier one counts: an agent that copies a person's Automation later takes nothing from that person. Earlier is by the order they were saved in (rowid): a clock can be set back.
 */
function withOriginals(db: Db, id: string, version: number): { rows: Row[]; copies: Map<string, Map<string, Written>> } {
  const upTo = new Map([[id, version]]);
  const looked = new Map<string, number>();
  // a Map gives what is added while it is gone through, so this ends when nothing new was found
  for (const one of upTo.keys()) {
    const start = (db.all("SELECT definition, authors, rowid AS row FROM automations_versions WHERE automation_id = ? ORDER BY n LIMIT 1", one) as Row[])[0];
    if (!start || start.authors !== null || start.row <= (looked.get(start.definition) ?? -Infinity) || givenByVyre(start.definition)) continue;
    looked.set(start.definition, start.row);
    for (const x of db.all("SELECT automation_id, n FROM automations_versions WHERE definition = ? AND rowid < ?", start.definition, start.row) as Row[])
      upTo.set(x.automation_id, Math.max(x.n, upTo.get(x.automation_id) ?? 0));
  }
  const rows = [...upTo].flatMap(([one, n]) => db.all("SELECT rowid AS row, * FROM automations_versions WHERE automation_id = ? AND n <= ?", one, n) as Row[]);
  rows.sort((a, b) => a.row - b.row);
  return { rows, copies: new Map([...looked.keys()].map((d) => [d, new Map()])) };
}

/** What a new Automation holds before anybody chose something in it, empty or from a template: two that begin the same way are no copies, and no agent wrote what is in them. */
const given = new Set([EMPTY, ...TEMPLATES.map((t) => t.definition)].map((d) => canonical(d)));
const givenByVyre = (definition: string): boolean => given.has(canonical(JSON.parse(definition)));

/** The marks of a version once `by` says the parts nobody kept are theirs. None when there is no such part, or when an agent's part stands in it: then saying so would change nothing. */
export function claimable(db: Db, id: string, version: number, by: string): StepAuthor[] | undefined {
  const it = workedOut(db, id, version);
  if (!it) return undefined;
  const authors = filled(it.now, it.worked.map((x) => (x.person ? { ...x, by } : x)));
  return allPersons(authors, it.now.definition) ? authors : undefined;
}

/** A version to copy from, with what an agent brought in before writers were kept. A part nobody kept has no mark in the copy either. */
export function known(db: Db, id: string, version: number): Written[] {
  const it = workedOut(db, id, version);
  return it ? [{ ...it.now, authors: filled(it.now, it.worked.filter((x) => !x.person || x.answer)) }] : [];
}

/** A package from before writers were kept: what an agent brought into the Automation it came from. `packed` makes a version what a package holds of it. */
export function knownPackage(db: Db, source: string, definition: Definition, packed: (d: Definition) => Definition): StepAuthor[] {
  const past = through(db, source, Number.MAX_SAFE_INTEGER).past.map((w) => ({ ...w, definition: packed(w.definition) }));
  return writersBy({ by: "", person: true }, definition, [], () => past).filter((x) => !x.person || x.answer);
}
