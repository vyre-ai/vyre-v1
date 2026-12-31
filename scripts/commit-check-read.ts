// Reads a diff and a type check, for the check at each commit.

/** The lines each file gained or changed, from `git diff --unified=0`. */
export function changedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let lines: Set<number> | undefined;
  for (const l of diff.split("\n")) {
    const file = /^\+\+\+ b\/(.+)$/.exec(l);
    if (file) out.set(file[1]!, (lines = new Set()));
    const hunk = /^@@ \S+ \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (hunk && lines) for (let i = 0; i < Number(hunk[2] ?? 1); i++) lines.add(Number(hunk[1]) + i);
  }
  return out;
}

export const faultsInChanges = (tsc: string, changed: ReadonlyMap<string, ReadonlySet<number>>): string[] =>
  tsc.split("\n").filter((l) => {
    const at = /^(.+?)\((\d+),\d+\): error /.exec(l);
    return !!at && !!changed.get(at[1]!)?.has(Number(at[2]));
  });
