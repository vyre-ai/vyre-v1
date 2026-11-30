// Tests that assert how long the event loop is held (a bound of 100 ms and the like). On a shared CI runner other jobs take the cores and the same work takes three times as long, so these fail for the
// runner's load and not for a long unit of work. They carry the line `// @loop-bound` and run in one job on the pinned perf host (check.yml, loop-bound), never in a shard.
//   node scripts/loop-bound.ts          prints the marked files, one per line
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const MARK = /^\/\/ @loop-bound\b/m;
/** Does this source mark itself as asserting a loop-hold bound? */
export const isLoopBound = (source: string): boolean => MARK.test(source.slice(0, 600));
/** A test that asserts a bound on how long the loop is held (a limit, a budget or a bound next to a held, block or stretch of the loop). */
export const assertsLoopBound = (source: string): boolean =>
  /(the )?loop (was )?held|held the loop|holds the loop|longest (loop )?(block|stretch)/i.test(source) &&
  /assert\.[a-z]+\([^;]*(<=?|≤)\s*(100|BUDGET_MS|BOUND_MS|LOOP_HELD_BUDGET_MS|BLOCK_BOUND_MS)\b|(longest|worst|max|best)[A-Za-z]* *<=? *(100|[A-Z_]*BUDGET_MS|[A-Z_]*BOUND_MS)\b/.test(
    source,
  );

export function markedFiles(root: string, tracked: string[]): string[] {
  return tracked
    .filter((f) => /\.test\.[cm]?[jt]s$/.test(f))
    .filter((f) => {
      try {
        return isLoopBound(fs.readFileSync(path.join(root, f), "utf8"));
      } catch {
        return false;
      }
    })
    .sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tracked = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
    .stdout.split("\n")
    .filter(Boolean);
  for (const f of markedFiles(root, tracked)) console.log(f);
}
