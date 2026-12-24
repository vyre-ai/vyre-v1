// The files somebody named for a test run that the run will not take, each with why.

/**
 * @param {string[]} named what follows --files, flags and all
 * @param {string[]} taken the files the run takes
 * @param {{ tracked: Set<string>, slow: Map<string, unknown>, isTest: (f: string) => boolean, slowRun: boolean }} o
 * @returns {{ file: string, why: string }[]}
 */
export function leftOut(named, taken, o) {
  const takes = new Set(taken);
  return [...new Set(named.filter((a) => !a.startsWith("--")))]
    .filter((f) => !takes.has(f))
    .map((file) => ({
      file,
      why: !o.isTest(file)
        ? "not a test file by its name"
        : !o.tracked.has(file)
          ? "git does not know it: git add it first, and write the path from the top folder"
          : o.slowRun
            ? "a fast test: run it without --slow"
            : "a slow or live test: run it with --slow",
    }));
}
