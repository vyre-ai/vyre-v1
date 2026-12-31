// What a test file skipped, read from what node said about it. One place for both runners (scripts/test-run.mjs and scripts/test-run.ts).
// A skipped test did not run, so its file is never "ok": 24 browser walks skipped in every release check while a few tiny tests beside them passed, and each file read as ok (23 Dec 2026).

/** The count and each skipped test with its reason. @param {string} out @returns {{ n: number, lines: string[] }} */
export function skippedOf(out) {
  return {
    n: Number(/^ℹ skipped (\d+)/m.exec(out)?.[1] ?? 0),
    lines: out
      .split("\n")
      .filter((l) => /^\s*﹣ .* # /.test(l))
      .map((l) => l.trim()),
  };
}

/** @param {string} out */
const firstReason = (out) => /^\s*﹣ .*? # (.+)$/m.exec(out)?.[1]?.trim() ?? "no reason given";

/** A file whose every test was skipped (it ran nothing): the reason of the first skip. Null when any test ran or nothing was skipped. @param {string} out @returns {string | null} */
export function allSkipped(out) {
  if (skippedOf(out).n === 0 || /^ℹ (?:pass|fail) [1-9]/m.test(out)) return null;
  return firstReason(out);
}

/**
 * The line a green file gets: ok only when all its tests ran.
 * @param {string} file @param {string} out @param {string} took
 */
export function greenLine(file, out, took) {
  const { n } = skippedOf(out);
  if (n === 0) return `ok   ${file} ${took}`;
  if (allSkipped(out) !== null) return `skip ${file} (${firstReason(out)})`;
  return `part ${file} (${n} of its tests did not run: ${firstReason(out)})`;
}

/** With --no-skip a file that skipped anything has failed: what to say, or null. @param {string} file @param {string} out @returns {string | null} */
export function skipFailure(file, out) {
  const s = skippedOf(out);
  if (s.n === 0) return null;
  return `${file} skipped ${s.n} test(s), and with --no-skip a skip is a failure:\n${s.lines.join("\n")}\n`;
}

/** The files known to run no test in an ordinary run, one "file<TAB>where it does run" a line (test/not-run.txt). The list only gets shorter. @param {string} text @returns {Set<string>} */
export const notRunList = (text) => new Set(text.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")[0]));

/**
 * A file none of whose tests ran is not a pass (31 Dec 2026: 93 files counted as passed on Beta 30 with no test run). Null when a test ran, when the file is on the list, or off Linux,
 * where the files made for another system rightly skip.
 * @param {string} file @param {string} out @param {Set<string>} listed @returns {string | null}
 */
export function neverRan(file, out, listed, platform = process.platform) {
  const reason = platform === "linux" && !listed.has(file) ? allSkipped(out) : null;
  if (reason === null) return null;
  return `${file}: none of its tests ran (${reason}). A file that did not run is not a pass: make it run here, or write it into test/not-run.txt with where it does run.\n`;
}
