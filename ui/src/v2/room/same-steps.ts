// The same step done several times in a row is one line ("Read 3 emails"). Used by the line being written and by the saved steps of a finished reply.
import { saidTimes } from "../../../../lib/tool-said.ts";

/** `say` is what an entry reads, or null when it never folds (not done, a helper, a person's words). `join` makes the one entry of a run; `apart` keeps two entries from joining. */
export function foldSame<T>(list: readonly T[], say: (x: T) => string | null, join: (run: readonly T[], said: string) => T, apart: (b: T) => boolean = () => false): T[] {
  const out: T[] = [];
  let run: T[] = [];
  let words: string | null = null;
  const end = (): void => {
    if (run.length) out.push(run.length === 1 || words === null ? (run[0] as T) : join(run, saidTimes(words, run.length)));
    run = [];
  };
  for (const x of list) {
    const next = say(x);
    if (next === null || next !== words || apart(x)) end();
    run.push(x);
    words = next;
  }
  end();
  return out;
}

/** A helper's row, and the step that started it, stay their own lines. */
export const isHelperLine = (label: string): boolean => /\ba helper\b/i.test(label);

/** The notes of a run, together. */
export const joined = (notes: readonly (string | undefined)[]): string => notes.filter((x) => x).join(", ");
