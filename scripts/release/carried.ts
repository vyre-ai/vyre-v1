// Did a repair made on a release come back into the version the next release is made from? On 24 Dec 2026 seven were only in 2.0.0, and 2.0.1 would have lost them.
// A public release is a cleaned copy, so its history says nothing. What counts is the change from that first cleaned copy to the release: laid over `next`, it must change nothing.
// Nobody names the first copy by hand: a later one already holds the repairs, and then nothing would seem to be missing. Whoever makes it saves it, once:
//   git update-ref refs/cleaned/<release> <commit> ""
// Known limit: it compares text file by file. Lines the release took out, and `next` had meanwhile moved to another file, are not seen.
// Nor is a line the release took out of a change note (changelog.d) that `next` edited, where git is set to keep both sides of notes.
import { execFileSync, spawnSync } from "node:child_process";

export interface Carried {
  /** How many files were changed on the release after its first cleaned copy. */
  compared: number;
  /** Files where the release holds a repair that `next` lacks. */
  missing: string[];
  /** Files both sides changed in the same place: a person has to look. */
  unclear: string[];
}

/** What `next` would still gain, or clash on, if the change from `base` to `change` were laid over it. */
function laid(cwd: string, b: string, n: string, r: string): { missing: string[]; unclear: string[] } {
  const git = (...a: string[]): string => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
  const m = spawnSync(
    "git",
    // .gitattributes keeps our side of generated files where that driver is set up; here they are compared like the rest
    [
      "-c",
      "merge.ours.driver=git merge-file -q %A %O %B",
      "merge-tree",
      "--write-tree",
      "--name-only",
      "--no-messages",
      "-z",
      `--merge-base=${b}`,
      n,
      r,
    ],
    { cwd, encoding: "utf8" },
  );
  // 0 is a clean merge, 1 one with clashes; anything else did not compare at all
  if (m.status !== 0 && m.status !== 1)
    throw new Error(`git could not compare them: ${(m.stderr || String(m.error ?? "")).trim()}`);
  const [tree = "", ...clash] = m.stdout.split("\0").filter(Boolean);
  const unclear = [...new Set(clash)].sort();
  const missing = git("diff", "--name-only", "--no-renames", "-z", n, tree)
    .split("\0")
    .filter((f) => f && !unclear.includes(f));
  return { missing, unclear };
}

/**
 * The repairs of the last release that were made beside the shared version and never came into `next`, as files. `from` is the commit that release was cut from.
 * On 26 Dec 2026 beta 7 was cut from beta 6 and two repairs; the shared version lacked one, and the next beta would have stopped the same company again.
 * `carried` can not see that: those repairs were in the first cleaned copy already.
 */
export function leftBehind(cwd: string, from: string, next: string): string[] {
  const base = execFileSync("git", ["merge-base", from, next], { cwd, encoding: "utf8" }).trim();
  const { missing, unclear } = laid(cwd, base, next, from);
  return [...missing, ...unclear].sort();
}

/**
 * A release tagged a second time is a new commit that nobody saved a copy under. Its first cleaned copy is the oldest one saved for the same version:
 * the older the copy, the more was changed since, so this can only name more to look at. 26 Dec 2026: beta 10's cut stopped on beta 9's second tag.
 */
function sameVersion(cwd: string, release: string): string | undefined {
  const git = (...a: string[]): string => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
  const version = /^Vyre (\S+)$/.exec(git("log", "-1", "--format=%s", release))?.[1];
  if (!version) return undefined;
  const saved = git("for-each-ref", "--sort=committerdate", "--format=%(objectname)%09%(subject)", "refs/cleaned");
  for (const line of saved.split("\n")) {
    const [copy, subject] = line.split("\t");
    if (subject === `first cleaned copy of ${version}` && copy !== release) return copy;
  }
  return undefined;
}

export function carried(cwd: string, release: string, next: string): Carried | "taken in" {
  const git = (...a: string[]): string => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
  const id = (name: string): string => git("rev-parse", "--verify", "--end-of-options", `${name}^{commit}`);
  const [r, n] = [id(release), id(next)];
  // every public copy is built on top of the last release, whether or not the repairs are in it
  if (git("rev-list", "--first-parent", n).split("\n").includes(r))
    throw new Error(`${next} is built on top of ${release}, as every public copy is: name the shared version instead`);
  // Taken in on purpose is a merge of the release commit itself; from then on, later changes to the same lines are meant. A joined branch that was only started from the release says nothing about its repairs.
  const joins = git("rev-list", "--merges", "--parents", n).split("\n");
  if (joins.some((line) => line.split(" ").slice(2).includes(r))) return "taken in";
  const saved = `refs/cleaned/${release}`;
  const own = spawnSync("git", ["rev-parse", "--verify", "--quiet", saved], { cwd }).status === 0;
  const b = own ? id(saved) : sameVersion(cwd, r);
  if (!b) throw new Error(`the first cleaned copy of ${release} was not saved (${saved}), so nothing can be compared`);
  if (b === r)
    throw new Error("the first cleaned copy and the release are the same commit, so there is nothing to compare");
  const { missing, unclear } = laid(cwd, b, n, r);
  const compared = git("diff", "--name-only", "--no-renames", "-z", b, r).split("\0").filter(Boolean).length;
  return { compared, missing, unclear };
}
