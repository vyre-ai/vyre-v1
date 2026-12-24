// The name, the description and the line that explains a proposal are words too. When an agent wrote one after reading something, what it had read is kept beside the version, as it is for a step.
import { isHostService, isPersonPress } from "../../lib/trust.ts";
import { readBefore, versionWritten, withReads, writtenFrom } from "./authors.ts";
import type { StepAuthor, Words, Written } from "./authors.ts";
import type { AutoCtx, Automation } from "./projections.ts";

const wordsIn = (text: string): string[] =>
  [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text.toLowerCase())]
    .filter((x) => x.isWordLike && (x.segment.length > 1 || !/^[a-z]$/.test(x.segment)))
    .map((x) => x.segment);
/** Some of the old text still stands in the new one. */
const stillIn = (old: string, now: string): boolean =>
  wordsIn(now).some((w) => old.toLowerCase().includes(w)) || wordsIn(old).some((w) => now.toLowerCase().includes(w));

/** The mark on one text. `before` is where it can come from, the nearest first; `yes` when the caller changes the text itself, and does not copy it. */
export function markOf(ctx: AutoCtx, whole: Words, text: string | undefined, before: readonly Written[], yes: boolean): StepAuthor[] {
  if (!text) return [];
  const marks = before.flatMap((w) => (w.authors ?? []).filter((x) => x.whole === whole));
  const was = (x: StepAuthor): string => x.mine?.[0] ?? "";
  const same = marks.find((x) => was(x) === text);
  if (same) return [same];
  if (isPersonPress(ctx) || isHostService(ctx.principal)) {
    // whoever changes some of it has seen the rest
    return marks
      .filter((x) => stillIn(was(x), text))
      .slice(0, 1)
      .map((x) => ({ ...x, mine: [text], ...(yes ? { seen: [...new Set([...(x.seen ?? []), ctx.principal.id])] } : {}) }));
  }
  const from = withReads(writtenFrom(ctx).from ?? {}, readBefore(before));
  return from.reads ? [{ stepId: "", whole, by: ctx.principal.id, person: false, from, mine: [text] }] : [];
}

export const namesOf = (ctx: AutoCtx, a: Automation, before: readonly Written[], yes: boolean): StepAuthor[] => [
  ...markOf(ctx, "name", a.name, before, yes),
  ...markOf(ctx, "description", a.description, before, yes),
];

/** After a new name or description on the version that stands: that version has the new name, and the marks that go with it. */
export function renamed(ctx: AutoCtx, a: Automation): void {
  const before = versionWritten(ctx.db, a.id, a.version);
  const kept = before[0]?.authors;
  const names = namesOf(ctx, a, before, true);
  if (!kept && names.length === 0) return;
  const rest = (kept ?? []).filter((x) => x.whole !== "name" && x.whole !== "description");
  ctx.db.run("UPDATE automations_versions SET authors = ?, name = ? WHERE automation_id = ? AND n = ?", JSON.stringify([...rest, ...names]), a.name, a.id, a.version);
}
