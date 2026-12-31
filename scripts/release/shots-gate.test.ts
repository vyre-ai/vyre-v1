import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shotsMain } from "./cli.ts";
import { findShotsRun, whyShotsNotGreen, WALK_JOBS } from "./shots-gate.ts";
import type { ShotsJob, ShotsRun } from "./shots-gate.ts";
import type { Getter } from "../lib/gh-api.ts";

const SHA = "a".repeat(40);
const INT = "b".repeat(40);
const run = (o: Partial<ShotsRun> = {}): ShotsRun => ({
  id: 10,
  head_sha: SHA,
  status: "completed",
  conclusion: "success",
  event: "push",
  html_url: "https://github.com/o/r/actions/runs/10",
  head_branch: "int/rc29",
  ...o,
});
const green = (): ShotsJob[] => [
  ...WALK_JOBS.map((name) => ({ name, conclusion: "success" })),
  ...Array.from({ length: 36 }, (_, i) => ({ name: `shots (${i})`, conclusion: "success" })),
];

test("a finished green run whose five browser-walk jobs all succeeded counts", () => {
  assert.deepEqual(whyShotsNotGreen(run(), green()), []);
});

test("a red walk job, a red screenshot shard, a missing or skipped walk job and an unfinished run are each refused with the reason", () => {
  const why = (r: ShotsRun, jobs: ShotsJob[]) => whyShotsNotGreen(r, jobs).join(" | ");
  assert.match(why(run({ conclusion: "failure" }), green()), /it failure/);
  assert.match(why(run({ status: "in_progress", conclusion: null }), green()), /it is in_progress/);
  assert.match(
    why(
      run(),
      green().map((j) => (j.name === "release-evidence-walks" ? { ...j, conclusion: "failure" } : j)),
    ),
    /release-evidence-walks is failure.*job release-evidence-walks failure/,
  );
  assert.match(
    why(
      run(),
      green().map((j) => (j.name === "shots (9)" ? { ...j, conclusion: "failure" } : j)),
    ),
    /job shots \(9\) failure/,
  );
  assert.match(
    why(
      run(),
      green().filter((j) => j.name !== "release-evidence-clicks (team)"),
    ),
    /release-evidence-clicks \(team\) is missing/,
  );
  // a short round (workflow_dispatch walks=...) skips release-evidence: not a pass
  assert.match(
    why(
      run(),
      green().map((j) => (j.name === "release-evidence" ? { ...j, conclusion: "skipped" } : j)),
    ),
    /release-evidence is skipped \(a short round/,
  );
});

function fakeApi(o: {
  exact: ShotsRun[];
  recent: ShotsRun[];
  jobs: Record<number, ShotsJob[]>;
  trees: Record<string, string>;
  compare?: Record<string, { status: string; files: Array<{ filename: string; previous_filename?: string }> }>;
}) {
  const urls: string[] = [];
  const get: Getter = async (url) => {
    urls.push(url);
    const u = new URL(url);
    const page = Number(u.searchParams.get("page") ?? 1),
      per = Number(u.searchParams.get("per_page") ?? 30);
    const slice = <T>(all: T[]) => all.slice((page - 1) * per, page * per);
    if (/\/workflows\/shots\.yml\/runs$/.test(u.pathname)) {
      if (u.searchParams.get("head_sha")) return { status: 200, json: async () => ({ workflow_runs: slice(o.exact) }) };
      assert.equal(u.searchParams.get("status"), "completed");
      return { status: 200, json: async () => ({ workflow_runs: o.recent }) };
    }
    const m = /\/runs\/(\d+)\/jobs$/.exec(u.pathname);
    if (m) return { status: 200, json: async () => ({ jobs: slice(o.jobs[Number(m[1])] ?? []) }) };
    const c = /\/git\/commits\/([0-9a-f]{40})$/.exec(u.pathname);
    if (c) return { status: 200, json: async () => ({ tree: { sha: o.trees[c[1]!] ?? "tree-" + c[1] } }) };
    const d = /\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(u.pathname);
    const cmp = d && d[2] === SHA ? o.compare?.[d[1]!] : undefined;
    if (cmp) return { status: 200, json: async () => cmp };
    return { status: 404, json: async () => ({}) };
  };
  return { get, urls };
}
const common = { repo: "o/r", sha: SHA, token: "t", pauseMs: 1, sleep: async () => {} };

test("a run on exactly the tagged commit is named", async () => {
  const api = fakeApi({ exact: [run()], recent: [], jobs: { 10: green() }, trees: {} });
  const r = await findShotsRun({ ...common, get: api.get });
  assert.equal(r.found?.run.id, 10);
  assert.equal(r.found?.how, "same commit");
  assert.match(r.found!.line, /^Browser walks: https:\/\/github\.com\/o\/r\/actions\/runs\/10 /);
});

test("a squash commit on main has no run of its own: the green run of the integration head with the same files stands in, a red one does not", async () => {
  const api = fakeApi({
    exact: [],
    recent: [run({ id: 20, head_sha: INT, head_branch: "int/rc28" })],
    jobs: { 20: green() },
    trees: { [SHA]: "same", [INT]: "same" },
  });
  const r = await findShotsRun({ ...common, get: api.get });
  assert.equal(r.found?.run.id, 20);
  assert.equal(r.found?.how, "same files");
  const red = fakeApi({
    exact: [],
    recent: [run({ id: 20, head_sha: INT })],
    jobs: { 20: green().map((j) => (j.name === "release-evidence" ? { ...j, conclusion: "failure" } : j)) },
    trees: { [SHA]: "same", [INT]: "same" },
  });
  const rr = await findShotsRun({ ...common, get: red.get });
  assert.equal(rr.found, null);
  assert.match(rr.refused.join(), /run 20 \(int\/rc29, same files\): release-evidence is failure/);
});

test("no run for the commit, or only runs on other files, finds nothing and says so", async () => {
  const none = await findShotsRun({ ...common, get: fakeApi({ exact: [], recent: [], jobs: {}, trees: {} }).get });
  assert.equal(none.found, null);
  assert.match(none.refused.join(), /no finished shots run for aaaaaaaaaa or for a commit with the same files/);
  const other = fakeApi({
    exact: [],
    recent: [run({ id: 20, head_sha: INT })],
    jobs: { 20: green() },
    trees: { [SHA]: "one", [INT]: "two" },
  });
  assert.equal(
    (await findShotsRun({ ...common, get: other.get })).found,
    null,
    "green on different files proves nothing",
  );
});

test("a lookup that keeps failing throws, so the gate stops the release instead of letting it through", async () => {
  const get: Getter = async () => ({ status: 502, json: async () => ({}) });
  await assert.rejects(findShotsRun({ ...common, get, attempts: 2 }), /github api 502/);
});

const CLICKS = ["release-evidence-clicks (team)", "release-evidence-clicks (personal)"];
const buttonsRed = (): ShotsJob[] => [
  ...green().map((j) => (CLICKS.includes(j.name) ? { ...j, conclusion: "failure" } : j)),
  { name: "aggregate-shots", conclusion: "skipped" },
];
const redRun = (o: Partial<ShotsRun> = {}) => run({ conclusion: "failure", ...o });

test("a red button check does not stop the release, and the line names it instead of saying it succeeded", async () => {
  const api = fakeApi({ exact: [redRun()], recent: [], jobs: { 10: buttonsRed() }, trees: {} });
  const r = await findShotsRun({ ...common, get: api.get });
  assert.equal(r.found?.run.id, 10);
  const line = r.found!.line;
  assert.match(line, /NOT PASSED: release-evidence-clicks \(team\), release-evidence-clicks \(personal\)/);
  assert.match(line, /actions\/runs\/10/);
  assert.doesNotMatch(line, /clicks[^.]*succeeded/);
});

test("only the button check may be red: a red walk, another red job, or a button check that did not run still stops", () => {
  const with_ = (name: string, conclusion: string) =>
    whyShotsNotGreen(redRun(), [...buttonsRed().filter((j) => j.name !== name), { name, conclusion }]).join(" | ");
  assert.match(with_("release-evidence-walks-c", "failure"), /release-evidence-walks-c is failure/);
  assert.match(with_("release-evidence", "failure"), /release-evidence is failure/);
  assert.match(with_("shots (9)", "failure"), /job shots \(9\) failure/);
  assert.match(with_("aggregate-shots", "failure"), /job aggregate-shots failure/);
  assert.match(with_("release-evidence-clicks (team)", "skipped"), /clicks \(team\) is skipped/);
  assert.match(with_("release-evidence-clicks (team)", "cancelled"), /clicks \(team\) is cancelled/);
  assert.match(
    whyShotsNotGreen(redRun(), buttonsRed().filter((j) => j.name !== "release-evidence-walks")).join(),
    /release-evidence-walks is missing/,
  );
  // a red run with no red button check is red for a reason this gate cannot see
  assert.match(whyShotsNotGreen(redRun(), green()).join(), /it failure/);
  assert.match(whyShotsNotGreen(run({ conclusion: "cancelled" }), buttonsRed()).join(), /it cancelled/);
});

const later = (files: string[], status = "ahead") => ({
  exact: [],
  recent: [redRun({ id: 20, head_sha: INT })],
  jobs: { 20: buttonsRed() },
  trees: { [SHA]: "new", [INT]: "old" },
  compare: { [INT]: { status, files: files.map((filename) => ({ filename })) } },
});
const GATE = ["scripts/release/shots-gate.ts", "scripts/release/shots-gate.test.ts"];

test("walks of an earlier commit count when the later one changes only the gate and its test", async () => {
  const r = await findShotsRun({ ...common, get: fakeApi(later(GATE)).get });
  assert.equal(r.found?.run.id, 20);
  assert.match(r.found!.line, /only the release gate differs/);
});

test("any other changed file, a renamed one, a commit that does not come after, or a comparison that fails: no", async () => {
  const found = async (o: Parameters<typeof fakeApi>[0]) =>
    (await findShotsRun({ ...common, get: fakeApi(o).get, attempts: 1 })).found;
  assert.equal(await found(later([...GATE, "apps/app/src/a.tsx"])), null);
  const moved = later(GATE);
  moved.compare[INT]!.files = [{ filename: GATE[0]!, previous_filename: "ui/src/a.ts" } as { filename: string }];
  assert.equal(await found(moved), null);
  assert.equal(await found(later(GATE, "diverged")), null);
  assert.equal(await found({ ...later(GATE), compare: {} }), null);
});

test("a file list that is empty or cut short, or a gate file renamed into the app, proves nothing", async () => {
  const found = async (o: Parameters<typeof fakeApi>[0]) => (await findShotsRun({ ...common, get: fakeApi(o).get })).found;
  assert.equal(await found(later([])), null);
  assert.equal(await found(later(Array.from({ length: 300 }, (_, i) => GATE[i % 2]!))), null);
  const out = later(GATE);
  out.compare[INT]!.files = [{ filename: "ui/src/a.ts", previous_filename: GATE[0]! } as { filename: string }];
  assert.equal(await found(out), null);
});

test("the search stops at the first run that proves the commit: older runs are not looked at", async () => {
  const o = later(GATE);
  o.recent.push(...Array.from({ length: 40 }, (_, i) => redRun({ id: 1 + i % 19, head_sha: i.toString(16).padStart(40, "c") })));
  const api = fakeApi(o);
  assert.equal((await findShotsRun({ ...common, get: api.get })).found?.run.id, 20);
  assert.equal(api.urls.filter((u) => u.includes("/compare/")).length, 1);
  const exact = fakeApi({ exact: [redRun()], recent: o.recent, jobs: { 10: buttonsRed() }, trees: {} });
  await findShotsRun({ ...common, get: exact.get });
  assert.equal(exact.urls.filter((u) => u.includes("/compare/") || u.includes("status=completed&per_page=100")).length, 0);
});

/** The gate's command as the release runs it. GitHub answers 404 to everything: there is no walk run at all. */
async function gate(version: string | undefined, dryrun = "false"): Promise<{ code: number; asked: number; notes: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shots-gate-"));
  const output = path.join(dir, "out");
  const set: Record<string, string | undefined> = {
    GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: undefined, DRYRUN: dryrun, VERSION: version,
  };
  const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  const put = (o: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(o)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = (async () => { asked++; return new Response("{}", { status: 404 }); }) as typeof fetch;
  put(set);
  try {
    const code = await shotsMain(["shots", SHA]);
    return { code, asked, notes: fs.readFileSync(output, "utf8") };
  } finally {
    globalThis.fetch = realFetch;
    put(before);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a beta goes out without the walks, does not even look for them, and its notes say they were not waited for", async () => {
  const r = await gate("2.0.1-beta.2");
  assert.equal(r.code, 0);
  assert.equal(r.asked, 0, "a slow or failing lookup can not hold a beta");
  assert.match(r.notes, /^run=$/m);
  assert.match(r.notes, /^tests=Browser walks: not waited for, this is a beta\./m);
  assert.doesNotMatch(r.notes, /succeeded|green/);
});

test("everything that is not a beta still stops without green walks: a release, a release candidate, and a version that is missing or only looks like a beta", async () => {
  for (const v of ["2.0.1", "2.0.1-rc.3", "", undefined, "2.0.1-beta", "2.0.1-beta.2x", "2.0.1-rc.1-beta.2", "x2.0.1-beta.2", "2.0.1\n2.0.1-beta.2"]) {
    const r = await gate(v);
    assert.equal(r.code, 1, `${JSON.stringify(v)} must stop`);
    assert.ok(r.asked > 0, `${JSON.stringify(v)} must be looked up`);
  }
});

test("the button check of the 2.0 screens is a job, has to run, and a red one does not stop a release yet", () => {
  const yml = readFileSync(new URL("../../.github/workflows/shots.yml", import.meta.url), "utf8");
  const job = yml.split("\n  release-evidence-new-clicks:\n")[1]?.split(/\n  [a-z][a-z-]*:\n/)[0] ?? "";
  assert.match(job, /space: \[personal, team\]/);
  assert.match(job, /dead-buttons\.mjs .*--front /);
  assert.doesNotMatch(job, /--no-gate|--update-baseline|continue-on-error/);
  const run = { id: 10, head_sha: "a", status: "completed", conclusion: "failure", event: "push", html_url: "u" };
  for (const name of ["release-evidence-new-clicks (team)", "release-evidence-new-clicks (personal)"]) {
    const red = WALK_JOBS.map((n) => ({ name: n, conclusion: n === name ? "failure" : "success" }));
    assert.deepEqual(whyShotsNotGreen(run, red), []);
    const gone = red.filter((j) => j.name !== name);
    assert.match(whyShotsNotGreen({ ...run, conclusion: "success" }, gone).join("; "), /is missing/);
  }
});
