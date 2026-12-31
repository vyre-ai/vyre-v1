// What a waiting request said before it changed, so the card can show the old value crossed out beside the new one.
import type { HoldView } from "./hold.ts";

export interface Was {
  /** the row the old value stood in; "title" and "what" are the card's own lines */
  label: string;
  text: string;
}

/** Longer than this and only the start of the old value is shown: it is not what the yes covers. */
const MOST_OLD = 200;

/** Every value of a request a person reads, under the label it stands at. */
function values(v: HoldView): Was[] {
  const one = (label: string, text: string | undefined): Was[] => (text ? [{ label, text }] : []);
  return [
    ...one("title", v.question),
    ...one("what", v.what),
    ...one("To", v.to.join(", ")),
    ...(v.copies ?? []),
    ...one("Subject", v.subject),
    ...one("When", v.when),
    // a long text is compared line by line, so only the lines that are gone are shown
    ...(v.body ?? "").split("\n").filter((l) => l.trim()).map((text) => ({ label: "Says", text })),
    ...v.rows.map((r) => ({ label: r.label, text: r.text })),
    ...one("Address", v.address),
    ...(v.diff?.lines ?? []).map((l) => ({ label: "Line", text: (l.kind === "add" ? "+ " : "- ") + l.text })),
  ];
}

/** The new words, marked as changed, with what is no longer there. */
export function markChanged(before: HoldView, next: HoldView): HoldView {
  const left = values(next).map((x) => x.label + "\u0000" + x.text);
  const gone: Was[] = [];
  for (const x of values(before)) {
    // a summary the new card leaves out was not reworded: there is nothing new for it to stand beside
    if (x.label === "what" && !next.what) continue;
    const i = left.indexOf(x.label + "\u0000" + x.text);
    if (i >= 0) left.splice(i, 1);
    else gone.push(x);
  }
  const was: Was[] = [];
  for (const x of gone) {
    const text = x.text.length > MOST_OLD ? x.text.slice(0, MOST_OLD) + "\u2026" : x.text;
    const same = x.label === "Says" ? was.find((y) => y.label === "Says") : undefined;
    if (same) same.text += "\n" + text;
    else was.push({ label: x.label, text });
  }
  return { ...next, changed: (before.changed ?? 0) + 1, ...(was.length ? { was } : {}) };
}
