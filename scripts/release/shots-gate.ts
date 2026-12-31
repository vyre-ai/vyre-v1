// A release that is not a beta is cut only on a commit whose browser walks ran green (15 Nov 2026; betas since 25 Dec 2026, see walksHold).
//
// The `shots` workflow runs the walks that drive the real exported app in a real browser (release-evidence, release-evidence-walks, release-evidence-clicks). The `check` workflow does not run them, so on
// 15 Nov 2026 rc.27 and rc.28 were cut with `shots` red on every integration push and nobody had read it. `reuse` only looks at main.yml. This lookup finds the finished, green `shots` run that proves the
// tagged commit and the release refuses to go live without one.
//
// Which run proves a commit: a finished `shots.yml` run that concluded success, whose head commit is exactly the tagged commit, OR whose head commit has exactly the same tree (a squash merge to main is a new
// commit with the same files as the integration branch head it was made from; shots never runs on main itself), OR whose head commit comes before the tagged one with nothing but this gate changed since.
// Every walk job must have succeeded, none skipped: a run dispatched with only some walks skips the others and proves nothing. The one exception (Ivan, 25 Dec 2026): the button check
// (release-evidence-clicks, and release-evidence-new-clicks for the 2.0 screens until their walk is first clean) may be red. It must still have run, and the line names it as not passed. Anything else, including a lookup that failed, means "no run", and the release stops with the reason.
import { API, getAll, getJson } from "../lib/gh-api.ts";
import type { GetOptions } from "../lib/gh-api.ts";

/** A beta does not wait for the walks (Ivan, 25 Dec 2026): they run beside it and red there is repaired in the next beta. Every other version waits, also one that can not be read. */
export const walksHold = (version: string | undefined): boolean => !/^\d+\.\d+\.\d+-beta\.\d+$/.test(version ?? "");

/** The jobs that drive the real app in a browser; each must have succeeded in the run. */
export const WALK_JOBS: readonly string[] = [
  "release-evidence",
  "release-evidence-walks",
  "release-evidence-walks-b",
  "release-evidence-walks-c",
  "release-evidence-walks-d",
  "release-evidence-clicks (team)",
  "release-evidence-clicks (personal)",
  "release-evidence-new-clicks (team)",
  "release-evidence-new-clicks (personal)",
];

/** These may fail without stopping a release. Failed, not skipped, cancelled or missing. */
const MAY_FAIL: readonly string[] = [
  "release-evidence-clicks (team)",
  "release-evidence-clicks (personal)",
  // the 2.0 screens: may be red until their walk is clean once, then these two come out
  "release-evidence-new-clicks (team)",
  "release-evidence-new-clicks (personal)",
];
const mayBeRed = (name: string, result: string | null | undefined) =>
  MAY_FAIL.includes(name) && (result === "failure" || result === "timed_out");

/** A walk run of an earlier commit still counts when only these differ: the walks never read them. */
const GATE_FILES: readonly string[] = ["scripts/release/shots-gate.ts", "scripts/release/shots-gate.test.ts"];

export interface ShotsRun {
  id: number;
  head_sha: string;
  status: string;
  conclusion: string | null;
  event: string;
  html_url: string;
  path?: string;
  head_branch?: string | null;
}
export interface ShotsJob {
  name: string;
  conclusion: string | null;
}

/** Why a run cannot stand in for the walks of this commit; an empty list means it can. */
export function whyShotsNotGreen(run: ShotsRun, jobs: ShotsJob[]): string[] {
  const why: string[] = [];
  if (run.status !== "completed") why.push(`it is ${run.status}`);
  else if (run.conclusion !== "success" && !(run.conclusion === "failure" && jobs.some((j) => mayBeRed(j.name, j.conclusion))))
    why.push(`it ${run.conclusion ?? "has no result"}`);
  const byName = new Map(jobs.map((j) => [j.name, j] as const));
  for (const n of WALK_JOBS) {
    const r = byName.get(n)?.conclusion;
    if (r !== "success" && !mayBeRed(n, r))
      why.push(
        `${n} is ${r ?? "missing"}${r === "skipped" ? " (a short round skips the walks it does not name)" : ""}`,
      );
  }
  const failed = jobs.filter(
    (j) => j.conclusion !== null && !["success", "skipped"].includes(j.conclusion) && !mayBeRed(j.name, j.conclusion),
  );
  for (const j of failed.slice(0, 6)) why.push(`job ${j.name} ${j.conclusion}`);
  return why;
}

type How = "same commit" | "same files" | "earlier commit, only the release gate differs";

export interface ShotsLookup {
  found: { run: ShotsRun; how: How; line: string } | null;
  refused: string[];
}

interface CommitInfo {
  tree: { sha: string };
}
interface Comparison {
  status: string;
  files?: Array<{ filename: string; previous_filename?: string }>;
}

/** The newest green shots run that proves `sha`, and the reason each other candidate was refused. */
export async function findShotsRun(o: { repo: string; sha: string } & GetOptions): Promise<ShotsLookup> {
  const { repo, sha, ...api } = o;
  const refused: string[] = [];
  const base = `${API}/repos/${repo}/actions/workflows/shots.yml/runs`;
  const treeOf = async (s: string) =>
    (await getJson<CommitInfo>(`${API}/repos/${repo}/git/commits/${s}`, api)).tree.sha;
  const exact = await getAll<ShotsRun>(`${base}?head_sha=${sha}&status=completed`, "workflow_runs", api);
  // true only when `from` comes before `sha` and the gate is all that changed; no answer from GitHub is a no
  const onlyGateSince = async (from: string) => {
    try {
      const c = await getJson<Comparison>(`${API}/repos/${repo}/compare/${from}...${sha}`, api);
      const files = c.files ?? [];
      // GitHub lists at most 300 files: a full list may be cut short
      if (c.status !== "ahead" || files.length === 0 || files.length >= 300) return false;
      return files.every((f) => GATE_FILES.includes(f.filename) && GATE_FILES.includes(f.previous_filename ?? f.filename));
    } catch (e) {
      refused.push(`could not compare ${from.slice(0, 10)} with ${sha.slice(0, 10)}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };
  // each run is judged as soon as it is found, newest first: comparing every old run first took minutes and many of GitHub's allowed calls
  const judge = async (run: ShotsRun, how: How): Promise<ShotsLookup["found"]> => {
    const jobs = await getAll<ShotsJob>(`${API}/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, "jobs", api);
    const why = whyShotsNotGreen(run, jobs);
    if (why.length) {
      refused.push(`run ${run.id} (${run.head_branch ?? run.event}, ${how}): ${why.join("; ")}`);
      return null;
    }
    const red = jobs.filter((j) => mayBeRed(j.name, j.conclusion)).map((j) => j.name);
    const clicks = red.length
      ? `release-evidence and the four walks jobs succeeded. NOT PASSED: ${red.join(", ")} (the button check does not block a release), see ${run.html_url}`
      : "release-evidence, release-evidence-walks and all four button check jobs succeeded";
    return {
      run,
      how,
      line: `Browser walks: ${run.html_url} (${run.head_branch ?? "a branch"}, ${how.startsWith("same") ? `${how} as` : `${how} from`} ${sha.slice(0, 10)}): ${clicks}.`,
    };
  };
  let judged = 0;
  const own = exact.filter((r) => r.head_sha === sha).sort((a, b) => b.id - a.id);
  for (const run of own) {
    judged++;
    const found = await judge(run, "same commit");
    if (found) return { found, refused };
  }
  // the squash commit on main is new, its files are the integration head's: look at the newest finished runs on any branch and compare trees (a run with a red button check is not "success")
  const mine = await treeOf(sha);
  const recent = await getJson<{ workflow_runs: ShotsRun[] }>(`${base}?status=completed&per_page=100`, api);
  for (const run of recent.workflow_runs.sort((a, b) => b.id - a.id)) {
    if (judged >= 12) break;
    if (run.head_sha === sha || own.some((r) => r.id === run.id)) continue;
    if (run.conclusion !== "success" && run.conclusion !== "failure") continue;
    const how: How | null =
      (await treeOf(run.head_sha)) === mine
        ? "same files"
        : (await onlyGateSince(run.head_sha))
          ? "earlier commit, only the release gate differs"
          : null;
    if (!how) continue;
    judged++;
    const found = await judge(run, how);
    if (found) return { found, refused };
  }
  if (judged === 0) refused.push(`no finished shots run for ${sha.slice(0, 10)} or for a commit with the same files`);
  return { found: null, refused };
}
