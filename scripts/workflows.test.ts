import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { checkNpmLicenses } from "./license-check.ts";
import { applyKnown } from "./boundaries.ts";
import { scanText } from "./security/secret-scan.ts";
import { failing as auditFailing, findings as auditFindings } from "./security/audit.ts";
import { MAIN_FULL_SELECT_ARGS } from "./release/reuse.ts";
import { WALK_JOBS } from "./release/shots-gate.ts";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.github/workflows");
type Job = { name: string; timeout: boolean; uses: boolean; needs: string[]; continueOnError: boolean; text: string };
type Wf = { file: string; text: string; jobs: Job[] };

/** Reads the restricted workflow style used here: two-space job keys under jobs:, needs as a flow list or a single name. */
function parse(file: string): Wf {
  const text = fs.readFileSync(path.join(dir, file), "utf8");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === "jobs:");
  const jobs: Job[] = [];
  let cur: { name: string; body: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const t = cur.body.join("\n");
    const n = /^ {4}needs:\s*(.+)$/m.exec(t)?.[1]?.trim() ?? "";
    jobs.push({
      name: cur.name,
      text: t,
      timeout: /^ {4}timeout-minutes:\s*\d+/m.test(t),
      uses: /^ {4}uses:/m.test(t),
      needs: n
        ? n
            .replace(/[\[\]]/g, "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
      continueOnError: /^ {4}continue-on-error:\s*true/m.test(t),
    });
  };
  for (const l of start < 0 ? [] : lines.slice(start + 1)) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (m) {
      flush();
      cur = { name: m[1]!, body: [] };
    } else cur?.body.push(l);
  }
  flush();
  return { file, text, jobs };
}
const files = fs
  .readdirSync(dir)
  .filter((f) => /\.ya?ml$/.test(f))
  .sort();
const all = files.map(parse);
const wf = (n: string) => all.find((w) => w.file === `${n}.yml`)!;

test("at most 21 workflow files, and the named stages exist", () => {
  assert.ok(files.length <= 21, `${files.length} workflow files`);
  for (const n of [
    "check",
    "golden",
    "client",
    "kits",
    "images",
    "heavy",
    "native",
    "desktop",
    "security",
    "main",
    "release",
    "deploy",
    "nightly",
  ])
    assert.ok(wf(n), `${n}.yml`);
});

test("every job that runs steps has timeout-minutes", () => {
  for (const w of all)
    for (const j of w.jobs) if (!j.uses) assert.ok(j.timeout, `${w.file}: job ${j.name} has no timeout-minutes`);
});

test("shots shards the complete visual suite and publishes release evidence through one canonical artifact", () => {
  const shots = wf("shots");
  const capture = shots.jobs.find((j) => j.name === "shots")!;
  const evidence = shots.jobs.find((j) => j.name === "release-evidence")!;
  const aggregate = shots.jobs.find((j) => j.name === "aggregate-shots")!;
  assert.ok(capture && evidence && aggregate, "capture, release evidence and aggregation jobs exist");
  assert.match(capture.text, /fromJSON\(startsWith\(github\.ref_name, 'build\/P-'\)/);
  assert.match(
    capture.text,
    /\[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35\]/,
  );
  assert.match(capture.text, /'1' \|\| '36'/);
  assert.match(capture.text, /--shard-index "\$\{\{ matrix\.shard \}\}" --shard-total "\$SHARD_TOTAL"/);
  assert.doesNotMatch(capture.text, /pwa-mobile|real-app\.e2e/, "release evidence does not wait behind visual shards");
  assert.deepEqual(evidence.needs, [], "release evidence starts independently");
  assert.match(evidence.text, /pwa-mobile\/evidence\.json/);
  assert.match(evidence.text, /pwa-mobile\/iphone-390x844-standalone-simulated\.png/);
  assert.deepEqual(aggregate.needs, ["shots", "release-evidence", "release-evidence-clicks"]);
  // the click-through runs in exactly one job, of its own (inside release-evidence it was cancelled at the cap, run after run), once per Space kind, under the same cap
  const clicks = shots.jobs.find((j) => j.name === "release-evidence-clicks")!;
  assert.ok(clicks, "the no-dead-buttons click-through has its own job");
  assert.deepEqual(clicks.needs, [], "the click-through starts independently");
  assert.match(clicks.text, /space: \[personal, team\]/);
  assert.match(
    clicks.text,
    /dead-buttons\.mjs --dist apps\/app\/dist --browser webkit --csp tauri --spaces "\$\{\{ matrix\.space \}\}"/,
  );
  assert.match(clicks.text, /grep -q "\^done in" dead-buttons\.out/);
  assert.match(clicks.text, /timeout-minutes: 35/);
  assert.equal(clicks.continueOnError, false);
  assert.doesNotMatch(evidence.text, /dead-buttons\.mjs/, "one job runs the click-through, not two");
  assert.match(aggregate.text, /pattern: shots-part-\*/);
  assert.match(aggregate.text, /name: shots-evidence/);
  assert.match(aggregate.text, /merge-index\.mjs/);
  assert.match(aggregate.text, /SHARD_TOTAL=36/);
  assert.match(aggregate.text, /name: shots\s*$/m);
  assert.match(aggregate.text, /if-no-files-found: error/);
  assert.equal(
    shots.jobs.reduce((count, job) => count + (job.text.match(/name: shots\s*$/gm) ?? []).length, 0),
    1,
    "only aggregation publishes the canonical shots artifact",
  );
});

test("shots: the last step can only find complete results, so a cancelled or red try never hides a full one", () => {
  // 25 Dec 2026: a cancelled try uploaded half of two parts under the same name as the full ones. The download takes the newest of a name, so it took the halves.
  const jobs = wf("shots").jobs;
  const named = (job: string, base: string) => {
    const text = jobs.find((j) => j.name === job)!.text;
    const names = [...text.matchAll(/^ +name: (.*shots-(?:part|evidence).*)$/gm)].map((m) => m[1]!);
    assert.equal(names.length, 1, `${job} uploads its result once`);
    const expr = /^\$\{\{ job\.status == 'success' && '([^']+)' \|\| '([^']+)' \}\}/.exec(names[0]!);
    assert.ok(expr, `${job} names its upload by how the job ended (success() is not allowed outside an if)`);
    assert.equal(expr[1], base);
    return expr[2]!;
  };
  assert.ok(!named("shots", "shots-part-").startsWith("shots-part-"), "shots-part-* leaves an unfinished part out");
  assert.notEqual(named("release-evidence", "shots-evidence"), "shots-evidence");
});

test("check, golden and budget are real jobs in check.yml, budget runs if always() at 5 minutes", () => {
  const c = wf("check");
  for (const n of ["check", "golden", "budget"])
    assert.ok(
      c.jobs.find((j) => j.name === n),
      `check.yml job ${n}`,
    );
  const b = c.jobs.find((j) => j.name === "budget")!;
  assert.match(b.text, /^ {4}if: always\(\)/m);
  assert.match(b.text, /ci-budget\.ts --kind push/);
  assert.match(c.text, /ci-select\.ts/);
  assert.match(c.text, /run-shard/);
});

test("budget jobs run if always() at 5, 10 and 25 minutes", () => {
  for (const [w, job, kind] of [
    ["check", "budget", "push"],
    ["main", "budget-main", "main"],
    ["release", "budget-tag", "tag"],
  ] as const) {
    const j = wf(w).jobs.find((x) => x.name === job);
    assert.ok(j, `${w}.yml ${job}`);
    assert.match(j!.text, /^ {4}if: always\(\)/m, `${job} if always`);
    assert.match(j!.text, new RegExp(`ci-budget\\.ts --kind ${kind}\\b`));
  }
  // guard is there for its clock (the budget job measures from it when the API cannot be read); the budget still stops at the live and deploy boundary, before desktop publication work
  assert.deepEqual(
    wf("release").jobs.find((j) => j.name === "budget-tag")!.needs,
    ["guard", "live", "deploy"],
    "tag budget stops at the live and deploy boundary, before desktop publication work",
  );
});

test("native stays non-blocking for live while the macOS desktop artifact gates only publication", () => {
  // every job that can run on a release tag is non-blocking; one that is limited to main never runs there, and fails out loud so a missing beta is heard
  const yml = fs.readFileSync(new URL("../.github/workflows/native.yml", import.meta.url), "utf8");
  for (const j of wf("native").jobs)
    assert.ok(j.continueOnError || new RegExp(`\\n  ${j.name}:\\n(?: {4}[^\\n]*\\n)*? {4}if: [^\\n]*github\\.ref == 'refs/heads/main'`).test(yml), `native.yml job ${j.name}`);
  const gates = all.flatMap((w) =>
    w.jobs.filter((j) => /^(live|merge-ok|deploy|check|golden|budget)$/.test(j.name)).map((j) => ({ w: w.file, j })),
  );
  assert.ok(gates.some((g) => g.j.name === "live") && gates.some((g) => g.j.name === "merge-ok"));
  for (const { w, j } of gates)
    for (const dep of j.needs) assert.ok(!/^(native|desktop)$/.test(dep), `${w}: ${j.name} needs ${dep}`);
  // deploy hangs off live, so native and desktop are not reachable from it either
  const rel = wf("release");
  const reach = (n: string, seen = new Set<string>()): Set<string> => {
    for (const d of rel.jobs.find((j) => j.name === n)?.needs ?? [])
      if (!seen.has(d)) {
        seen.add(d);
        reach(d, seen);
      }
    return seen;
  };
  for (const g of ["live", "deploy"])
    for (const bad of ["native", "desktop"]) assert.ok(!reach(g).has(bad), `${g} reaches ${bad}`);
  const assembled = rel.jobs.find((j) => j.name === "desktop-release-files");
  assert.ok(assembled, "release assembles the desktop artifact");
  assert.deepEqual(assembled.needs, ["package", "desktop-mac", "desktop-windows"]);
  assert.match(
    assembled.text,
    /^ {4}timeout-minutes: 30$/m,
    "assembling has room for a slow artifact service (rc.2 hit 15)",
  );
  // the DMG crosses the network once, into publish: assembling and signing carry only its SHA-256 sidecar
  assert.match(assembled.text, /name: desktop-macOS-sha256, path: desktop-sum/);
  assert.doesNotMatch(assembled.text, /name: desktop-macOS,/, "assembling never downloads the DMG");
  assert.match(assembled.text, /exactly one DMG/);
  assert.match(assembled.text, /name: release-files-desktop/);
  const desktop = wf("desktop");
  assert.match(desktop.text, /shasum -a 256/);
  assert.match(desktop.text, /name: desktop-macOS-sha256, path: dmg-sum/);
  const publish = rel.jobs.find((j) => j.name === "publish")!;
  assert.match(publish.text, /desktop-macOS=desktop-artifact/, "publish takes the DMG once");
  assert.match(
    publish.text,
    /sha256sum -c "\$dmg_name\.sha256"/,
    "publish checks the DMG against the build's SHA-256 sidecar before uploading",
  );
  assert.ok(
    publish.text.indexOf("sha256sum -c") < publish.text.indexOf("cli.ts publish"),
    "the check comes before the upload",
  );
  for (const n of ["sign", "sign-dryrun"])
    assert.doesNotMatch(rel.jobs.find((j) => j.name === n)!.text, /desktop-macOS/, `${n} never downloads the DMG`);
  assert.doesNotMatch(assembled.text, /nsis/i, "Windows installers never enter the release payload");
  for (const n of ["sign", "sign-dryrun"] as const) {
    const job = rel.jobs.find((j) => j.name === n)!;
    assert.ok(job.needs.includes("desktop-release-files"), `${n} waits for the macOS package`);
    assert.match(job.text, /name: release-files-desktop, path: dist/);
  }
});

test("a beta signs with its own key without waiting for anyone, and its server goes out before the apps are built", () => {
  const rel = wf("release");
  const job = (n: string) => {
    const j = rel.jobs.find((x) => x.name === n);
    assert.ok(j, `release.yml job ${n}`);
    return j;
  };
  const beta = String.raw`contains\(needs\.guard\.outputs\.version, '-beta\.'\)`;
  for (const n of ["sign-server", "sign-mac", "sign-beta"]) {
    const j = job(n);
    assert.match(j.text, new RegExp(String.raw`^ {4}if: always\(\) && needs\.guard\.result == 'success' && needs\.guard\.outputs\.dryrun != 'true' && ${beta} .*needs\.live\.result == 'success'$`, "m"), `${n}: beta tags only, and only with the tests green`);
    assert.match(j.text, /^ {4}environment: beta$/m);
    assert.doesNotMatch(j.text, /environment: release|secrets\.VYRE_SIGNING_KEY|stable/, `${n} can not reach the stable key or sign for stable`);
    assert.match(j.text, /cli\.ts sign dist beta /);
    assert.match(j.text, /RELEASE_BETA_PUBLIC_KEY_HEX/);
  }
  assert.match(job("sign").text, new RegExp(`^ {4}if: .*!${beta}`, "m"), "a beta never waits in the release Environment");
  assert.match(job("sign").text, /^ {4}environment: release$/m);
  assert.doesNotMatch(job("sign").text, /BETA/);
  assert.deepEqual(job("sign-server").needs, ["guard", "package", "live"], "nothing here waits for an app build");
  const publish = job("publish-server");
  assert.deepEqual(publish.needs, ["guard", "reuse", "shots-gate", "sign-server"]);
  assert.match(publish.text, /^ {4}if: always\(\) && needs\.sign-server\.result == 'success'$/m);
  assert.doesNotMatch(publish.text, /secrets\./);
  assert.match(publish.text, /cli\.ts publish dist[\s\S]*cli\.ts rolling dist beta[\s\S]*cli\.ts smoke /, "published, offered to beta servers, then read back");
  for (const n of ["publish-server", "sign-beta"]) assert.ok(job("publish").needs.includes(n), `publish waits for ${n}`);
  for (const j of [publish, job("publish")]) assert.match(j.text, /^ {4}concurrency: \{ group: rolling-beta, cancel-in-progress: false, queue: max \}$/m);
});

test("every job that writes the beta channel waits its turn in one line, and none is cancelled while it waits", () => {
  const writers = wf("release").jobs.filter((j) => /cli\.ts rolling /.test(j.text));
  assert.deepEqual(writers.map((j) => j.name).sort(), ["publish", "publish-mac", "publish-server"]);
  // one line, stable included (it writes the beta channel too), and `queue: max`: by default GitHub keeps only one job waiting in a line
  for (const j of writers) assert.match(j.text, /^ {4}concurrency: \{ group: rolling-beta, cancel-in-progress: false, queue: max \}$/m, j.name);
});

test("release artifact transfer stages have a bounded thirty-minute window", () => {
  const rel = wf("release");
  for (const name of ["sign", "sign-dryrun", "publish"]) {
    const job = rel.jobs.find((j) => j.name === name);
    assert.ok(job, `release.yml job ${name}`);
    assert.match(
      job!.text,
      /^ {4}timeout-minutes: 30$/m,
      `${name} allows the measured 127 MB artifact transfer plus its bounded work`,
    );
  }
  assert.match(rel.jobs.find((j) => j.name === "sign")!.text, /name: release-files-desktop, path: dist/);
  assert.match(rel.jobs.find((j) => j.name === "sign-dryrun")!.text, /name: release-files-desktop, path: dist/);
  assert.match(rel.jobs.find((j) => j.name === "publish")!.text, /release-signed=dist/);
});

test("the macOS desktop release path verifies, mounts, installs and exercises the DMG", () => {
  const desktop = wf("desktop");
  assert.doesNotMatch(
    files.join("\n"),
    /^mac\.yml$/m,
    "the removed server-installer workflow cannot stand in for a desktop DMG gate",
  );
  assert.match(desktop.text, /codesign --verify --deep --strict/);
  assert.match(desktop.text, /Signature=adhoc/);
  assert.match(desktop.text, /hdiutil verify/);
  assert.match(desktop.text, /hdiutil attach/);
  assert.match(desktop.text, /ditto /);
  assert.match(desktop.text, /hdiutil detach/);
  assert.match(desktop.text, /spctl --assess --type execute/);
  assert.match(desktop.text, /run-shell\.sh/);
  assert.match(desktop.text, /VYRE_SHELL_RELAUNCH=1/);
  assert.match(wf("release").jobs.find((j) => j.name === "publish")!.text, /desktop-macOS=desktop-artifact/);
  const runner = fs.readFileSync(path.resolve(dir, "../../apps/desktop/src-tauri/ci/run-shell.sh"), "utf8");
  const smoke = fs.readFileSync(path.resolve(dir, "../../apps/desktop/tests/shell.heavy.test.ts"), "utf8");
  assert.match(runner, /VYRE_SHELL_RELAUNCH/);
  assert.match(smoke, /VYRE_SHELL_RELAUNCH/);
  assert.match(smoke, /test\(\s*"the installed shell relaunches after a clean exit"/);
  assert.doesNotMatch(
    smoke,
    /if \(RELAUNCH\) await exerciseBuiltShell/,
    "the relaunch needs its own Node test timeout instead of sharing the first-launch 60 second budget",
  );
  assert.match(
    smoke,
    /function requestNormalQuit/,
    "platform-specific normal app shutdown belongs in one lifecycle helper",
  );
  assert.match(
    smoke,
    /tell application id \\?"ai\.vyre\.desktop\\?" to quit/,
    "macOS smoke must exercise the app's normal quit lifecycle before relaunching",
  );
  assert.match(smoke, /CloseMainWindow\(\)/, "Windows smoke must close the spawned process's real top-level window");
  assert.match(
    smoke,
    /normal packaged-shell quit is unsupported/,
    "unsupported platforms must fail explicitly rather than silently using a forceful signal",
  );
  assert.match(
    smoke,
    /awaitSidecarStop/,
    "the first launch must prove its packaged sidecar stopped before the relaunch begins",
  );
});

/** The steps of a job, in order, each with the matrix part it is for (none: every part). */
const stepsOf = (j: Job) =>
  j.text
    .split(/^ {6}- /m)
    .slice(1)
    .map((text) => ({
      text: text.replace(/^\s*#.*$/gm, ""),
      not: /if: matrix\.part != '(\w+)'/.exec(text)?.[1],
      part: /if: matrix\.part == '(\w+)'/.exec(text)?.[1],
    }));
const partsOf = (j: Job) => [...new Set(stepsOf(j).flatMap((s) => [s.part ?? "", s.not ?? ""]))];

test("a desktop job installs the lockfile tree before it runs Vyre's tests, in every part, also when a script starts them", () => {
  const root = path.join(dir, "../..");
  const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
  // A file runs without packages when it imports only Node's own modules and does not start the server from source, which needs them.
  const alone = (file: string) =>
    !/"host\/src\/daemon\/main\.ts"/.test(read(file)) &&
    [...read(file).matchAll(/(?:from |import\(|import )"([^"]+)"/g)].every((m) => m[1].startsWith("node:"));
  /** The files a text starts with node, through any shell script it calls; a test run that names no file counts as one that needs packages. */
  const started = (text: string): string[] => {
    const own = text.split("\n").flatMap((l) => {
      const run = /(?:^|[\s;&|])node (?:--test |[\w./-]+\.(?:ts|mjs)\b).*/.exec(l)?.[0];
      if (!run) return [];
      const files = run.match(/[\w./-]+\.(?:ts|mjs)\b/g) ?? [];
      return files.length > 0 ? files : [""];
    });
    const scripts = text.match(/[\w./-]+\.sh\b/g) ?? [];
    return [...own, ...scripts.filter((f) => fs.existsSync(path.join(root, f))).flatMap((f) => started(read(f)))];
  };
  const checked: string[] = [];
  for (const j of wf("desktop").jobs)
    for (const part of partsOf(j)) {
      let installed = false;
      for (const s of stepsOf(j)) {
        if ((s.part && s.part !== part) || (s.not && s.not === part)) continue;
        if (/npm ci --no-audit --no-fund/.test(s.text)) installed = true;
        const needy = started(s.text).filter((f) => !f || !fs.existsSync(path.join(root, f)) || !alone(f));
        if (needy.length === 0) continue;
        checked.push(`${j.name} ${part}`.trim());
        assert.ok(installed, `desktop.yml: job ${j.name} ${part} runs ${needy.join(", ")} before npm ci`);
      }
    }
  for (const n of ["sandbox-windows", "winfix-windows", "parity-windows", "mac-app install", "mac-app personal", "windows-app setup"])
    assert.ok(checked.includes(n), n);
});

test("whatever is asked of the app build runs something: one job asked for by name runs, whichever system is given", () => {
  const jobs = wf("desktop").jobs;
  /** The jobs that run for a choice, read from their own `if:` lines. */
  const running = (only: string, os: string) =>
    jobs
      .filter((j) => {
        const cond = /^ {4}if: \$\{\{ (.+) \}\}$/m.exec(j.text)?.[1];
        assert.ok(cond, `${j.name} has a condition`);
        const filled = cond
          .replaceAll("inputs.only", JSON.stringify(only))
          .replaceAll("inputs.os", JSON.stringify(os))
          .replaceAll("github.ref_type", '"branch"');
        assert.match(filled, /^(?:"[\w-]*"|'[\w-]*'|[!=&|() ])+$/, `${j.name}: only plain comparisons`);
        return Boolean(vm.runInNewContext(filled));
      })
      .map((j) => j.name);
  const named = [...new Set(jobs.flatMap((j) => [...j.text.matchAll(/inputs\.only == '([\w-]+)'/g)].map((m) => m[1]!)))];
  assert.ok(named.includes("update-proof") && named.includes("frame-macos"));
  for (const only of named)
    for (const os of ["", "macos", "windows"])
      assert.deepEqual(running(only, os), only === "update-proof" ? ["desktop", "windows-app"] : [only], `${only} ${os}`);
  assert.deepEqual(running("", ""), jobs.map((j) => j.name));
  for (const [os, other] of [["macos", "windows"], ["windows", "macos"]] as const) {
    const on = running("", os);
    // A job for both systems picks its machines by the system asked for.
    const picks = (n: string) => jobs.find((j) => j.name === n)!.text.replaceAll(")", "").includes(`inputs.os == '${os}' && fromJSON('["${os}-latest"]'`);
    assert.deepEqual(on.filter((n) => new RegExp(`${other}-latest`).test(jobs.find((j) => j.name === n)!.text) && !picks(n)), [], `${os} does not wait for ${other}`);
    assert.ok(on.includes(os === "macos" ? "mac-app" : "windows-app"));
  }
});

test("the app is built once and every proof of it still runs, beside each other", () => {
  const desktop = wf("desktop");
  const job = (n: string) => desktop.jobs.find((j) => j.name === n)!;
  // the build is made in one job; the others take what it made
  for (const j of desktop.jobs)
    assert.equal(/npm run build:(mac|win)/.test(j.text), j.name === "desktop", `${j.name} builds the app`);
  assert.deepEqual(job("mac-app").needs, ["desktop"]);
  assert.deepEqual(job("windows-app").needs, ["desktop"]);
  assert.match(job("mac-app").text, /part: \[install, personal, update\]/);
  assert.match(job("windows-app").text, /fromJSON\('\["setup", "script", "update"\]'\)/);
  // each proof, the job it is in and the part that runs it (none: every part of the job)
  const proofs: [string, string, RegExp][] = [
    ["desktop", "", /hdiutil verify/],
    ["desktop", "", /target\/release\/vyre-desktop\.exe" "\$PWD\/out"/],
    ["crates", "", /check licenses bans/],
    ["rust-tests", "", /cargo test --lib --manifest-path apps\/desktop\/src-tauri\/Cargo\.toml$/m],
    ["rust-tests", "", /real_native_personal_profile_concurrency_and_restart -- --ignored/],
    ["frame-macos", "", /owner-model\.test\.ts/],
    ["mac-app", "", /spctl --assess/],
    ["mac-app", "install", /VYRE_SHELL_RELAUNCH=1 .*run-shell\.sh/],
    ["mac-app", "install", /bundle-check\.ts/],
    ["mac-app", "personal", /dmg-window\.sh/],
    ["mac-app", "personal", /personal\.heavy\.test\.ts/],
    ["mac-app", "update", /update-proof-badsig\.json/],
    ["windows-app", "setup", /-Phase silent-install/],
    ["windows-app", "setup", /-Phase nsis-uninstall/],
    ["windows-app", "script", /-Phase via-script/],
    ["windows-app", "script", /-Phase script-uninstall/],
    ["windows-app", "update", /update-proof-badsig\.json/],
  ];
  for (const [name, part, what] of proofs) {
    const steps = job(name).text.split(/^ {6}- /m).filter((s) => what.test(s));
    assert.equal(steps.length, 1, `${name} runs ${what} once`);
    const only = /if: matrix\.part == '(\w+)'/.exec(steps[0]!)?.[1] ?? "";
    assert.equal(only, part, `${name} runs ${what} in part ${part}`);
  }
  // no proof may be waved through
  for (const n of ["desktop", "crates", "rust-tests", "mac-app", "windows-app"])
    assert.doesNotMatch(job(n).text, /continue-on-error/, `${n}: a red proof blocks`);
  // Mac and Windows can be asked for alone, and then the other system's jobs stay out
  for (const [n, other] of [
    ["mac-app", "windows"],
    ["sandbox-macos", "windows"],
    ["frame-macos", "windows"],
    ["installer-macos", "windows"],
    ["windows-app", "macos"],
    ["sandbox-windows", "macos"],
    ["winfix-windows", "macos"],
  ])
    assert.match(job(n!).text, new RegExp(`^ {4}if: .*inputs\\.os != '${other}'`, "m"), n);
});

test("no npm install, docker pull or curl outside prewarm", () => {
  const bad = /\b(npm (ci|install|i)\b|docker pull|curl )/;
  for (const w of all)
    for (const j of w.jobs) {
      const code = j.text
        .split("\n")
        .filter((l) => !/^\s*#/.test(l))
        .join("\n");
      if (w.file === "nightly.yml" && j.name === "prewarm") continue;
      // Pinned forms are allowed anywhere: a pull of image@sha256:<digest> (or a helper that does that) and a curl in a job that also checks a literal sha256 with `sha256sum -c`.
      const lines = code.split("\n").filter((l) => bad.test(l));
      const pinned = (l: string) =>
        (/docker pull/.test(l) && /@\$2|@sha256:[0-9a-f]{64}/.test(l)) ||
        (/\bcurl /.test(l) && /sha256sum -c/.test(code) && /[0-9a-f]{64}/.test(code));
      const lockedDesktopDeps = (l: string) =>
        w.file === "desktop.yml" &&
        ["desktop", "rust-tests", "mac-app", "windows-app"].includes(j.name) &&
        /npm ci --no-audit --no-fund/.test(l);
      // The Mac sandbox proof exists to run the real Claude Code and Codex CLIs under the Seatbelt profile: it installs the lockfile tree and those two CLIs into a runner temp folder, in this job only.
      const macSandboxProof = (l: string) =>
        w.file === "desktop.yml" &&
        j.name === "sandbox-macos" &&
        (/npm ci --no-audit --no-fund/.test(l) ||
          /npm install --prefix "\$cli" --no-audit --no-fund @anthropic-ai\/claude-code@2\.1\.312 @openai\/codex@0\.166\.0\s*$/.test(
            l,
          ));
      // The Windows proofs (l-winparity): the parity, sandbox and winfix jobs install the lockfile tree, and the winfix job also installs one pinned ssh2 into a runner temp folder for its SSH server, in those jobs only.
      const winProof = (l: string) =>
        w.file === "desktop.yml" &&
        ((["parity-windows", "sandbox-windows", "winfix-windows"].includes(j.name) &&
          /npm ci --no-audit --no-fund/.test(l)) ||
          (j.name === "winfix-windows" &&
            /npm install --silent --no-audit --no-fund --prefix "\$env:RUNNER_TEMP\\ssh2" ssh2@1\.16\.0$/.test(
              l.trim(),
            )));
      // The relay deploy runs by hand and installs wrangler from its own lockfile with scripts off, so every byte is pinned by the lockfile's integrity hashes.
      const lockedWrangler = (l: string) =>
        w.file === "relay-deploy.yml" &&
        (/npm ci --ignore-scripts --no-audit --no-fund --prefix tools\/wrangler/.test(l) ||
          /curl -s -o \/dev\/null -w '%\{http_code\}'/.test(l)); // its smoke check reads a status code and keeps no bytes
      // The artifact frame proof under WebKit on the macOS runner installs the lockfile tree, in that job only (l-engine21 e9f29ec8f).
      const macFrameProof = (l: string) =>
        w.file === "desktop.yml" && j.name === "frame-macos" && /npm ci --no-audit --no-fund/.test(l);
      assert.ok(
        lines.every(
          (l) =>
            pinned(l) ||
            lockedDesktopDeps(l) ||
            macSandboxProof(l) ||
            macFrameProof(l) ||
            winProof(l) ||
            lockedWrangler(l),
        ),
        `${w.file}: job ${j.name} installs or downloads`,
      );
    }
  assert.match(wf("nightly").text, /prewarm:/);
  assert.match(
    wf("desktop").text,
    /npm ci --no-audit --no-fund/,
    "the packaged desktop build installs only the lockfile tree",
  );
});

test("check, main and release run their shards through the one run-shard action: test-run.mjs for fast files, test-run.ts for the slow list, so the three cannot drift", () => {
  const action = fs.readFileSync(path.join(dir, "../actions/run-shard/action.yml"), "utf8");
  assert.match(action, /test-run\.mjs --jobs 2 --files/);
  assert.match(action, /test-run\.ts --slow --jobs 2 --files/);
  for (const n of ["check", "main", "release"]) {
    const t = wf(n).text;
    assert.match(t, /uses: \.\/\.github\/actions\/run-shard/);
    assert.match(t, /ci-select\.ts/);
  }
  assert.doesNotMatch(wf("release").text, /--max \d/, "release uses the same shard plan as check: no --max");
  // only a beta gives a failed file a second try (scripts/ci-again.mjs); a real release, check and main never do
  assert.match(action, /^ {8}AGAIN: \$\{\{ inputs\.again == 'true' && 'scripts\/ci-again\.mjs' \|\| '' \}\}$/m);
  assert.equal(action.match(/node \$AGAIN scripts\/test-run\./g)?.length, 2, "both runners");
  assert.match(wf("release").text, /^ {10}again: \$\{\{ contains\(needs\.guard\.outputs\.version, '-beta\.'\) \}\}/m);
  assert.doesNotMatch(wf("check").text, /again:/);
  // the whole suite a beta runs before its tag stands in for the release's own (reuse), so it follows the same rule: started by hand, on a version that is a beta; the hourly run and a merge never
  const main = wf("main");
  assert.match(main.jobs.find((j) => j.name === "shards")!.text, /^ {10}again: \$\{\{ needs\.select\.outputs\.again == 'true' \}\}/m);
  const sel = main.jobs.find((j) => j.name === "select")!.text;
  assert.match(sel, /^ {6}again: \$\{\{ steps\.beta\.outputs\.again \}\}$/m);
  const says = /^ {6}- id: beta\n(?:.*\n)*? {8}run: (.*)$/m.exec(sel)?.[1] ?? "";
  const again = (event: string, version: string): string => {
    const at = fs.mkdtempSync(path.join(os.tmpdir(), "main-again-"));
    fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ version }));
    const r = spawnSync("bash", ["-ec", says], { cwd: at, encoding: "utf8", env: { ...process.env, EVENT: event, GITHUB_OUTPUT: path.join(at, "out") } });
    assert.equal(r.status, 0, r.stderr);
    return fs.readFileSync(path.join(at, "out"), "utf8").trim();
  };
  assert.equal(again("workflow_dispatch", "2.0.1-beta.6"), "again=true");
  assert.equal(again("workflow_dispatch", "2.0.1"), "again=false", "a real release");
  assert.equal(again("schedule", "2.0.1-beta.6"), "again=false", "the hourly run");
  assert.equal(again("push", "2.0.1-beta.6"), "again=false", "a merge");
});

test("main: the time limit only reports on a beta's whole run before its tag, so a slow green run still counts for the release", () => {
  // on the step, not on the job: reuse.ts refuses a run with a failed job, and a job with continue-on-error still ends as failed
  const job = wf("main").jobs.find((j) => j.name === "budget-main")!;
  assert.ok(job.needs.includes("select"), "it knows whether this is a beta's run");
  const step = job.text.split(/^ {6}- /m).find((s) => s.includes("ci-budget.ts"))!;
  assert.match(step, /^ {8}continue-on-error: \$\{\{ needs\.select\.outputs\.again == 'true' \}\}$/m);
  assert.doesNotMatch(job.text, /^ {4}continue-on-error:/m);
});

test("main: the whole run of a beta before its tag waits in its own place, so the hourly run cannot replace it", () => {
  // GitHub keeps one waiting run per group and drops the older one. The hourly run is always on main; a beta's copy is on a branch of its own.
  const group = /^concurrency:\n(?: {2}#.*\n)* {2}group: (.*)$/m.exec(wf("main").text)?.[1];
  assert.equal(group, "main-${{ github.event_name == 'push' && 'push' || github.ref }}");
  assert.match(wf("main").text, /^ {2}cancel-in-progress: false$/m);
});

// Our own runners were deleted (15 Dec 2026), so a job that names one waits forever. The repo is public, so GitHub's machines are free. Only these still name a machine of our own: the signing job
// (docs/release/runbook.md step 4), the speed measurements (a shared machine can not be trusted with a time limit) and the runner prewarm; all but signing start by hand only.
const OWN_MACHINE = ["perf-affected.yml:perf", "perf.yml:shards", "prewarm.yml:prewarm", "release.yml:sign", "shots.yml:perf", "spike.yml:s13-kernel", "spike.yml:s13-embedder"];
const code = (t: string) => t.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

test("every job runs on a GitHub machine, but for signing and the speed jobs, and none of those starts on a clock", () => {
  const own: string[] = [];
  for (const w of all) for (const j of w.jobs) if (/^ {4}runs-on:[^\n]*(self-hosted|fromJSON)/m.test(j.text)) own.push(`${w.file}:${j.name}`);
  assert.deepEqual(own.filter((n) => !OWN_MACHINE.includes(n)), []);
  for (const n of own.filter((x) => x !== "release.yml:sign" && x !== "shots.yml:perf")) {
    const text = code(all.find((w) => w.file === n.split(":")[0])!.text);
    assert.doesNotMatch(text.slice(0, text.indexOf("\njobs:")), /^ {2}(schedule|push|merge_group|pull_request):/m, `${n} would start by itself and wait for a machine that is not there`);
  }
  assert.match(wf("shots").jobs.find((j) => j.name === "perf")!.text, /^ {4}if: .*inputs\.perf == 'true'.*\[perf\]/m, "the speed run of shots is asked for, never automatic");
});

// GitHub's machine has an older node on its path than the code needs (our own had 24).
test("a job on a GitHub machine that runs node sets up node 24 first", () => {
  const bad: string[] = [];
  for (const w of all)
    for (const j of w.jobs) {
      if (!/^ {4}runs-on: ubuntu-latest$/m.test(j.text) || /^ {4}container:/m.test(j.text)) continue;
      const c = code(j.text);
      const first = /(?<![\w./-])(node|npm|npx) [\w"$./-]|tools\/gen\/check\.sh/.exec(c);
      if (first && !/actions\/setup-node|actions\/deps|actions\/run-shard/.test(c.slice(0, first.index))) bad.push(`${w.file}:${j.name}`);
    }
  assert.deepEqual(bad, []);
});

test("release: the jobs that build two-platform images make room and set up the builder first", () => {
  const rel = wf("release");
  const text = (name: string) => rel.jobs.find((j) => j.name === name)!.text;
  for (const [name, steps] of [
    ["agent-images", ["docker/setup-qemu-action@", "docker/setup-buildx-action@", "node scripts/release/cli.ts stage-chrome"]],
    ["package", ["docker/setup-qemu-action@", "docker/setup-buildx-action@", "wait \"$cleared\"", "node scripts/release/cli.ts stage-chrome"]],
  ] as const) {
    const order = steps.map((x) => text(name).indexOf(x));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!)), `${name}: ${order.join(", ")}`);
  }
  // agent-images makes its room in the script, and only when it builds
  const script = fs.readFileSync(path.resolve(dir, "../../scripts/release/release-image.sh"), "utf8");
  const room = script.indexOf("sudo rm -rf /usr/share/dotnet");
  assert.ok(room > 0 && room < script.indexOf("docker build -t"), "room is made before the first build");
});

// P-L11_23: security.yml runs the gates for real, and each scan fails on a seeded bad input.
test("security.yml has no placeholder and runs license-check, the secret scan, the audit and the boundaries over the whole tree", () => {
  const w = wf("security");
  assert.doesNotMatch(w.text, /placeholder/i);
  assert.match(w.text, /node scripts\/license-check\.ts/);
  assert.match(w.text, /node scripts\/security\/secret-scan\.ts/);
  assert.match(w.text, /node scripts\/security\/audit\.ts/);
  assert.match(w.text, /^\s+run: node scripts\/boundaries\.ts\s*$/m, "boundaries run on the whole tree");
  for (const l of w.text.split("\n"))
    if (/scripts\/(license-check|boundaries|security\/)/.test(l) && !/^\s*#/.test(l))
      assert.doesNotMatch(l, /\|\|\s*true/, `a gate that cannot fail: ${l.trim()}`);
  for (const j of w.jobs) assert.ok(j.timeout, `security.yml job ${j.name} has timeout-minutes`);
  // a gate that skips is the placeholder again: the cargo step fails when it cannot run, never exits 0 on a missing tool
  assert.match(w.text, /DENY=\$\(bash scripts\/security\/cargo-deny\.sh [^\n]*cannot be fetched[^\n]*exit 1/);
  // the ready-made checker is one version, checked against a literal SHA-256 before it is unpacked, and nothing swallows a failure
  const deny = fs.readFileSync(path.resolve(dir, "../../scripts/security/cargo-deny.sh"), "utf8");
  assert.match(deny, /^set -euo pipefail$/m);
  assert.match(deny, /^VERSION=\d+\.\d+\.\d+$/m);
  assert.match(deny, /^SHA256=[0-9a-f]{64}$/m);
  assert.doesNotMatch(deny, /\|\|/);
  const order = [/^curl .*--max-time/m, /^echo "\$SHA256 .*sha256sum -c -/m, /^tar /m].map((r) => deny.search(r));
  assert.ok(order[0]! >= 0 && order[0]! < order[1]! && order[1]! < order[2]!, "fetched, checked, then unpacked");
  assert.doesNotMatch(w.text, /::warning::[^\n]*(not installed|not checked)/);
  // the cargo rules are passed by absolute path and a missing file fails the step; a relative path is resolved against the manifest directory and falls back to the default config
  assert.match(w.text, /--config "\$CONFIG"/);
  assert.match(w.text, /CONFIG="\$GITHUB_WORKSPACE\/scripts\/security\/deny\.toml"/);
  assert.match(w.text, /\[ -f "\$CONFIG" \] \|\| \{[^\n]*exit 1/);
  assert.doesNotMatch(w.text, /--config scripts\/security/);
});

test("seeded bad input: a blocked license, a secret, a high advisory and an unlisted boundary violation each fail", () => {
  assert.equal(checkNpmLicenses([{ name: "bad", license: "AGPL-3.0-only" }])[0]!.ok, false);
  assert.equal(scanText("a.ts", `const k = "${["AK", "IA", "ABCDEFGHIJKLMNOP"].join("")}";`).length, 1);
  assert.equal(auditFailing(auditFindings({ vulnerabilities: { x: { severity: "high", via: [] } } }), []).length, 1);
  const v = { rule: "B1", file: "modules/a/x.ts", message: "m", spec: "../b" };
  assert.equal(applyKnown([v], []).failing.length, 1);
  assert.equal(
    applyKnown(
      [v],
      [{ rule: "B1", file: "modules/a/x.ts", reason: "moves with P-X, until then accepted", until: "2099-01-01" }],
    ).failing.length,
    0,
  );
  assert.equal(
    applyKnown([v], [{ rule: "B1", file: "modules/a/x.ts", reason: "", until: "2099-01-01" }]).failing.length,
    1,
    "a known entry without a reason does not count",
  );
  assert.equal(
    applyKnown(
      [v],
      [{ rule: "B1", file: "modules/a/x.ts", reason: "moves with P-X, until then accepted", until: "2020-01-01" }],
    ).failing.length,
    1,
    "an expired known entry does not count",
  );
  assert.equal(
    applyKnown([], [{ rule: "B1", file: "gone.ts", reason: "was needed once, now fixed", until: "2099-01-01" }]).stale
      .length,
    1,
    "a stale known entry fails",
  );
});

test("the Windows setup program reaches the release as VyreSetup.exe with a SHA-256 sidecar that goes through sign, and install.ps1 asks for exactly those names", () => {
  const desktop = wf("desktop"),
    rel = wf("release");
  assert.match(desktop.text, /bundle\/nsis\/\*-setup\.exe/, "the build's own output name is globbed, then renamed");
  assert.match(desktop.text, /cp "\$\{exes\[0\]\}" win-exe\/VyreSetup\.exe/);
  assert.match(desktop.text, /sum=\$\(sha256sum win-exe\/VyreSetup\.exe \| cut -c1-64\)/);
  assert.match(desktop.text, /printf '%s  VyreSetup\.exe\\n' \"\$sum\" > win-sum\/VyreSetup\.exe\.sha256/);
  assert.match(desktop.text, /name: desktop-Windows-sha256, path: win-sum/);
  assert.match(desktop.text, /name: desktop-Windows-exe, path: win-exe/);
  // Tauri's name for the installer is <productName>_<version>_<arch>-setup.exe: the glob has to match it
  const conf = JSON.parse(
    fs.readFileSync(path.resolve(dir, "../../apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
  ) as { productName: string; version: string };
  assert.match(`${conf.productName}_${conf.version}_x64-setup.exe`, /^[^/]+-setup\.exe$/);
  // the checksum travels through assembling and sign; the program itself is downloaded once, by publish
  const assembled = rel.jobs.find((j) => j.name === "desktop-release-files")!;
  assert.match(assembled.text, /name: desktop-Windows-sha256, path: desktop-sum-win/);
  assert.doesNotMatch(assembled.text, /desktop-Windows-exe/, "assembling never downloads the setup program");
  for (const n of ["sign", "sign-dryrun"])
    assert.doesNotMatch(
      rel.jobs.find((j) => j.name === n)!.text,
      /desktop-Windows/,
      `${n} never downloads the setup program`,
    );
  const publish = rel.jobs.find((j) => j.name === "publish")!;
  assert.match(publish.text, /desktop-Windows-exe=desktop-win/);
  assert.match(publish.text, /sha256sum -c VyreSetup\.exe\.sha256/);
  assert.match(publish.text, /cat \*\.dmg\.sha256 VyreSetup\.exe\.sha256 > SHA256SUMS/);
  assert.ok(
    publish.text.indexOf("sha256sum -c VyreSetup.exe.sha256") < publish.text.indexOf("cli.ts publish"),
    "the check comes before the upload",
  );
  const ps1 = fs.readFileSync(path.resolve(dir, "../../scripts/install/windows/install.ps1"), "utf8");
  assert.match(ps1, /"\$ReleaseBase\/VyreSetup\.exe"/);
  assert.match(ps1, /"\$ReleaseBase\/SHA256SUMS"/);
});

test("the server package clears the disk while the app is exported, and both are done before the image is built", () => {
  const pk = wf("release").jobs.find((j) => j.name === "package")!;
  const clear = pk.text.indexOf("sudo rm -rf /usr/share/dotnet");
  const started = pk.text.indexOf("cleared=$!");
  const exported = pk.text.indexOf("node scripts/app-export.mjs");
  const waited = pk.text.indexOf('wait "$cleared"');
  const built = pk.text.indexOf("docker buildx bake -f images/vyred/docker-bake.hcl --push");
  assert.ok(clear > 0 && clear < started, "clearing starts first and does not hold the export");
  assert.ok(started < exported && exported < waited, "the export runs beside it, then the step waits for it");
  assert.ok(waited < built, "the image has the room and the export");
});

test("the Windows leg proves the install end to end, and it blocks release the way the Mac leg does", () => {
  const desktop = wf("desktop");
  const e2e = fs.readFileSync(path.resolve(dir, "../../scripts/install/windows/install.e2e.ps1"), "utf8");
  for (const phase of ["silent-install", "nsis-uninstall", "via-script", "script-uninstall"]) {
    assert.match(desktop.text, new RegExp(`-Phase ${phase}`), `the workflow runs ${phase}`);
    assert.ok(e2e.includes(`"${phase}"`), `the script has ${phase}`);
  }
  assert.match(
    desktop.text,
    /run-shell\.sh "\$\(cygpath -u "\$APP"\)" "\$PWD\/out-installed"/,
    "the installed program gets the packaged smoke",
  );
  assert.match(desktop.text, /VYRE_SHELL_RELAUNCH: "1"/, "and the relaunch");
  assert.match(
    desktop.text,
    /cp win-sum\/VyreSetup\.exe\.sha256 win-release\/SHA256SUMS/,
    "install.ps1 reads a local SHA256SUMS made from the build's own sidecar",
  );
  assert.match(e2e, /VYRE_RELEASE_BASE = "http:\/\/127\.0\.0\.1:8765"/, "never a published release");
  assert.match(e2e, /Find-VyreApp/, "the path check is install.ps1's own");
  // the installer and its proof run on a pull request that touches them, not only at release
  for (const trigger of ["pull_request", "push"])
    assert.match(
      desktop.text.slice(desktop.text.indexOf(`  ${trigger}:`)),
      /scripts\/install\/windows\/\*\*/,
      `${trigger} runs the desktop workflow for installer changes`,
    );
  // a red Windows leg fails the `desktop` workflow, and release's desktop-release-files needs it
  assert.deepEqual(wf("release").jobs.find((j) => j.name === "desktop-release-files")!.needs, ["package", "desktop-mac", "desktop-windows"]);
});

test("the app's own updates: the build writes digests, only the digests go through sign, sign makes the signatures and the feed, publish checks the bundles against them", () => {
  const desktop = wf("desktop"),
    rel = wf("release");
  assert.match(desktop.text, /updater-digest upd-bundle\/Vyre\.app\.tar\.gz > upd-sum\/Vyre\.app\.tar\.gz\.b2/);
  assert.match(desktop.text, /updater-digest win-exe\/VyreSetup\.exe > win-sum\/VyreSetup\.exe\.b2/);
  assert.match(desktop.text, /name: desktop-macOS-update-sum, path: upd-sum/);
  assert.match(desktop.text, /name: desktop-macOS-update, path: upd-bundle/);
  const assembled = rel.jobs.find((j) => j.name === "desktop-release-files")!;
  assert.match(assembled.text, /name: desktop-macOS-update-sum, path: desktop-sum-upd/);
  assert.match(assembled.text, /cp desktop-sum-upd\/Vyre\.app\.tar\.gz\.b2 dist\//);
  assert.match(assembled.text, /cp desktop-sum-win\/VyreSetup\.exe\.b2 dist\//);
  assert.doesNotMatch(
    assembled.text,
    /desktop-macOS-update,/,
    "the 100 MB bundle never moves through assembling or sign",
  );
  for (const n of ["sign", "sign-dryrun"]) {
    const job = rel.jobs.find((j) => j.name === n)!;
    assert.match(
      job.text,
      /cli\.ts updater dist "\$VERSION" "\$chans" "\$TAG" /,
      `${n} signs the update digests with the same key`,
    );
    assert.match(
      job.text,
      /chans="\$CHANNEL"; \[ "\$CHANNEL" = stable \] && chans="stable,beta"/,
      `${n} signs a stable release for beta as well`,
    );
    assert.doesNotMatch(job.text, /desktop-macOS-update,/);
  }
  const publish = rel.jobs.find((j) => j.name === "publish")!;
  assert.match(publish.text, /desktop-macOS-update=desktop-upd/);
  assert.match(publish.text, /cli\.ts updater-check dist dist/);
  assert.ok(
    publish.text.indexOf("updater-check") < publish.text.indexOf("cli.ts publish"),
    "the check comes before the upload",
  );
});

// A beta does not wait for the long browser walks (shots.yml). A few of them are the only place where a real browser tries to see what it may not; the suite skips those, because it has no app export (25 Dec 2026).
test("release: the walks where a browser tries to see too much run on every version, none skipped, and nothing is signed before they are green", () => {
  const rel = wf("release");
  const job = (n: string) => rel.jobs.find((j) => j.name === n)!;
  const walks = job("access-walks");
  assert.ok(walks, "the job is there");
  assert.doesNotMatch(walks.text, /^ {4}(if|needs):|continue-on-error/m, "never skipped, never forgiven, and it starts with the build");
  assert.match(walks.text, /VYRE_APP_DIST: .*apps\/app\/dist/);
  assert.match(walks.text, /VYRE_REQUIRE_CHROME: "1"/);
  assert.match(walks.text, /set -o pipefail[\s\S]*test-run\.ts --slow --no-cache --no-skip /);
  assert.ok(walks.text.includes('grep -q "^ok .*$f"'), "each file has to say that it passed");
  const named = [...walks.text.matchAll(/^ {12}((?:apps\/app\/tests|test)\/\S+\.live\.test\.ts)$/gm)].map((m) => m[1]!);
  for (const f of ["guest.v2.walk", "guest.v2.odd.walk", "guest.walk", "kinds-b.guest", "kinds-b.refused", "open-link", "console.records-preview", "console.permissions", "console.access", "recovery.account"])
    assert.ok(named.includes(`apps/app/tests/${f}.live.test.ts`), f);
  for (const f of ["mail.personal.journey2", "v2-more-people"]) assert.ok(named.includes(`test/${f}.live.test.ts`), f);
  for (const f of named) assert.ok(fs.existsSync(path.resolve(dir, "../..", f)), f);
  assert.ok(job("live").needs.includes("access-walks"));
  assert.match(job("live").text, /needs\.access-walks\.result == 'success'/);
  for (const n of ["sign-server", "sign-mac", "sign-beta", "sign"]) assert.ok(job(n).needs.includes("live"), n);
});

test("release: the new package is tried over the last beta before anything is signed", () => {
  const rel = wf("release");
  const job = (n: string) => rel.jobs.find((j) => j.name === n)!;
  const t = job("try");
  assert.ok(t, "the job is there");
  assert.deepEqual(t.needs, ["guard", "package"]);
  assert.doesNotMatch(t.text, /^ {4}if:|continue-on-error|secrets\./m, "never skipped, never forgiven, and it holds no key");
  assert.match(t.text, /name: release-files, path: new/, "the very package that is signed later");
  // the one servers run today: the list servers read names it (the channel keeps older packages beside it, so no name is written here)
  assert.match(t.text, /gh release download channel-beta .*-p beta\.json -D old/);
  assert.match(t.text, /name=\$\(jq -er \.server\.tarball old\/beta\.json\)/);
  assert.match(t.text, /gh release download channel-beta .*-p "\$name" -D old/);
  assert.match(t.text, /^ {10}node scripts\/release\/try\.ts --new new --old old$/m);
  assert.ok(fs.existsSync(path.resolve(dir, "../../scripts/release/try.ts")));
  assert.ok(job("live").needs.includes("try"));
  assert.match(job("live").text, /needs\.try\.result == 'success'/);
  for (const n of ["sign-server", "sign-mac", "sign-beta", "sign"]) assert.ok(job(n).needs.includes("live"), n);
});

test("release: the long browser walks start by themselves once a beta is out, and nothing waits for them", () => {
  const rel = wf("release");
  const after = rel.jobs.find((j) => j.name === "after-walks")!;
  assert.ok(after, "the job is there");
  assert.deepEqual(after.needs, ["guard", "publish-server", "publish-mac"], "it leaves the machines to the beta until the beta is out");
  assert.match(after.text, /^ {4}if: always\(\) && contains\(needs\.guard\.outputs\.version, '-beta\.'\) && needs\.publish-server\.result == 'success'$/m);
  assert.match(after.text, /^ {4}permissions: \{ actions: write \}$/m, "it may start a run and nothing else");
  assert.match(after.text, /gh workflow run shots\.yml -R "\$GITHUB_REPOSITORY" --ref "\$TAG"$/m, "every walk, on exactly the version that went out");
  assert.match(wf("shots").text, /^ {2}workflow_dispatch:$/m);
  for (const j of rel.jobs) assert.ok(!j.needs.includes("after-walks"), `${j.name} does not wait for it`);
});

// The release is meant to publish with nobody touching it (11 Nov 2026: rc.21, rc.22 and rc.23 each had to be published by hand). These keep the shape that makes that safe and keep every gate.
test("release: the suite is the only gate that a finished main.yml run can stand in for, and every other gate always runs on the tag", () => {
  const rel = wf("release");
  const job = (n: string) => rel.jobs.find((j) => j.name === n)!;
  const cond = (n: string) => /^ {4}if:\s*(>-\n)?([\s\S]*?)(?=^ {4}[a-z-]+:)/m.exec(job(n).text)?.[2] ?? "";
  // select and suite run unless reuse named a run; no other job may have an `if` that can drop a gate
  assert.deepEqual(job("select").needs, ["reuse"]);
  assert.match(job("select").text, /^ {4}if: needs\.reuse\.outputs\.run == ''$/m);
  assert.deepEqual(job("suite").needs, ["guard", "select", "tests-may-start"]);
  assert.doesNotMatch(job("suite").text, /^ {4}if:/m, "suite is skipped only through select");
  for (const n of [
    "guard",
    "reuse",
    "shots-gate",
    "package",
    "client",
    "kits",
    "images",
    "heavy",
    "security",
    "desktop-mac",
    "desktop-windows",
    "desktop-release-files",
    "desktop-release-files-mac",
    "native",
  ])
    assert.doesNotMatch(job(n).text, /^ {4}if:/m, `${n} is never skipped`);
  // live needs each gate to have succeeded here; select and suite may be skipped only with a reused run
  const live = job("live");
  for (const g of [
    "guard",
    "reuse",
    "shots-gate",
    "package",
    "select",
    "suite",
    "client",
    "kits",
    "images",
    "heavy",
    "security",
  ])
    assert.ok(live.needs.includes(g), `live needs ${g}`);
  const c = cond("live");
  for (const g of ["guard", "reuse", "shots-gate", "package", "client", "kits", "images", "heavy", "security"])
    assert.match(c, new RegExp(`needs\\.${g}\\.result == 'success'`), `live requires ${g} to have succeeded`);
  assert.match(
    c,
    /needs\.reuse\.outputs\.run != '' && needs\.select\.result == 'skipped' && needs\.suite\.result == 'skipped'/,
    "a skipped suite counts only with a reused run",
  );
  assert.match(
    c,
    /needs\.select\.result == 'success' && needs\.suite\.result == 'success'/,
    "otherwise select and suite passed here",
  );
  assert.match(c, /^\s*always\(\)/, "an explicit result test, so a skipped select does not skip live");
  // what hangs off live must test live's own result, since the implied success() also looks at live's skipped ancestors
  assert.match(
    cond("sign"),
    /always\(\) && needs\.guard\.result == 'success'.*needs\.desktop-release-files\.result == 'success' && needs\.live\.result == 'success'/,
  );
  assert.match(job("deploy").text, /^ {4}if: always\(\) && needs\.live\.result == 'success'$/m);
  // nothing in the release may be marked to pass when it fails
  assert.doesNotMatch(rel.text, /continue-on-error/);
  for (const j of rel.jobs) assert.ok(!j.continueOnError, j.name);
  // the reuse job asks for exactly the commit that was tagged
  assert.match(job("reuse").text, /cli\.ts reuse "\$\{\{ github\.sha \}\}"/);
  assert.match(
    job("publish").text,
    /RELEASE_TESTS: \$\{\{ needs\.reuse\.outputs\.tests \}\} \$\{\{ needs\.shots-gate\.outputs\.tests \}\}/,
    "the release notes name where the tests and the browser walks ran",
  );
  assert.ok(job("publish").needs.includes("shots-gate"), "publish reads the shots-gate outputs");
});

// 15 Nov 2026: rc.27 and rc.28 were released with the `shots` workflow red on every push and nobody had read it. The check workflow does not run the browser walks, so the release itself must refuse a commit
// that has no green shots run (scripts/release/shots-gate.ts). It is never skipped and cannot be made to pass by an `if`.
test("release: a tag that is not a beta goes live only when the browser walks (shots.yml) ran green on its commit", () => {
  const rel = wf("release");
  const gate = rel.jobs.find((j) => j.name === "shots-gate")!;
  assert.ok(gate, "a shots-gate job");
  assert.deepEqual(gate.needs, ["guard"]);
  assert.doesNotMatch(gate.text, /^ {4}if:/m, "the gate is never skipped");
  assert.match(gate.text, /cli\.ts shots "\$\{\{ github\.sha \}\}"/, "it asks for exactly the commit that was tagged");
  assert.match(gate.text, /actions: read/, "it may read the runs");
  // the version the gate judges by is the one guard took from the tag: a beta does not wait for the walks (scripts/release/shots-gate.test.ts), everything else does
  assert.match(gate.text, /^ {10}VERSION: \$\{\{ needs\.guard\.outputs\.version \}\}$/m);
  // the lookup demands each job that drives the real app in a browser, and shots.yml still has all of them under those names
  const shots = wf("shots");
  for (const n of WALK_JOBS) {
    const base = n.replace(/ \(.*\)$/, "");
    assert.ok(
      shots.jobs.some((j) => j.name === base),
      `shots.yml has the job ${base} that the release requires`,
    );
  }
});

test("release: what counts as a whole-suite run uses the same plan flags as main.yml's full run", () => {
  const main = wf("main").text;
  assert.match(main, /node scripts\/ci-select\.ts "\$base" --matrix --max 8 --no-perf/, "main.yml's select line");
  assert.deepEqual(
    [...MAIN_FULL_SELECT_ARGS],
    ["", "--matrix", "--max", "8", "--no-perf"],
    "reuse.ts plans the shards the way main.yml does",
  );
  // main.yml names its test jobs after the plan (shards: name: ${{ matrix.name }}) and its golden jobs are what proves a whole-suite run
  assert.match(
    wf("main").jobs.find((j) => j.name === "shards")!.text,
    /name: \$\{\{ matrix\.name \}\}|^ {4}name: \$\{\{ matrix\.name \}\}/m,
  );
  for (const g of ["golden-main-1", "golden-main-2", "golden-main-3", "golden-main"])
    assert.match(
      wf("main").jobs.find((j) => j.name === g)!.text,
      /needs\.select\.outputs\.full == 'true'/,
      `${g} runs only for a whole-suite run`,
    );
});

test("release: publish runs hosted, holds no signing key, fetches its artifacts with retries and a limit per try, and the package pushes are retried", () => {
  const rel = wf("release");
  const publish = rel.jobs.find((j) => j.name === "publish")!;
  assert.match(publish.text, /^ {4}runs-on: ubuntu-latest$/m);
  assert.match(publish.text, /^ {4}timeout-minutes: 30$/m, "the cap is not raised");
  assert.match(publish.text, /^ {4}permissions: \{ contents: write, actions: read \}$/m);
  assert.doesNotMatch(publish.text, /VYRE_SIGNING_KEY|secrets\./, "publish never sees a secret");
  assert.doesNotMatch(publish.text, /download-artifact/, "publish fetches through the retrying script");
  const fetcher = fs.readFileSync(path.join(dir, "../../scripts/release/fetch-artifacts.sh"), "utf8");
  assert.match(fetcher, /timeout "\$limit" gh run download/);
  assert.match(fetcher, /could not fetch the artifact/);
  assert.match(publish.text, /^ {6}- name: Attach everything/m);
  const pk = rel.jobs.find((j) => j.name === "package")!;
  assert.match(pk.text, /^ {4}timeout-minutes: 20$/m, "the cap is not raised");
  assert.doesNotMatch(
    pk.text
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n"),
    /^\s*docker push /m,
    "every push goes through retry.sh",
  );
  assert.match(pk.text, /retry\.sh 2 30 docker buildx bake/);
  assert.match(pk.text, /scripts\/release\/release-image\.sh agent-computer "\$VERSION" "\$DRYRUN"/);
  const script = fs.readFileSync(path.resolve(dir, "../../scripts/release/release-image.sh"), "utf8");
  assert.doesNotMatch(script, /^\s*docker (push|buildx build)/m, "every push goes through retry.sh");
  // the agent workspace and Space browser images are built for both platforms in a job of their own (an emulated build does not fit package's 20 minutes), and package waits for it
  const ai = rel.jobs.find((j) => j.name === "agent-images")!;
  assert.deepEqual(ai.needs, ["guard"]);
  assert.deepEqual(pk.needs, ["guard", "agent-images"]);
  assert.doesNotMatch(
    ai.text
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n"),
    /^\s*docker (push|buildx build)/m,
    "every push goes through retry.sh",
  );
  // every image goes through the one script, which reuses the published image when nothing in it changed
  for (const name of ["vyre-browser", "agent-workspace", "doc-converter"]) assert.match(ai.text, new RegExp(`scripts/release/release-image\\.sh ${name} "\\$VERSION" "\\$DRYRUN"`));
  assert.match(pk.text, /VYRE_BROWSER_IMAGE: \$\{\{ needs\.agent-images\.outputs\.browser \}\}/);
  assert.match(pk.text, /VYRE_WORKSPACE_IMAGE: \$\{\{ needs\.agent-images\.outputs\.workspace \}\}/);
  assert.match(pk.text, /VYRE_CONVERTER_IMAGE: \$\{\{ needs\.agent-images\.outputs\.converter \}\}/);
  assert.doesNotMatch(
    ai.text,
    /^ {4}if:/m,
    "never skipped: a release without these images has no agent terminal and no agent browser",
  );
  // the budget job reads the API in pages and falls back to the guard's own clock
  const b = rel.jobs.find((j) => j.name === "budget-tag")!;
  assert.match(b.text, /--fallback-start "\$\{\{ needs\.guard\.outputs\.started \}\}"/);
});

test("release: nothing is built without Vyre's license key and address, and both builds that check a license are stamped and checked", () => {
  const rel = wf("release");
  const job = (n: string) => rel.jobs.find((j) => j.name === n)!;
  const code = (t: string) => t.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  // the first job stops the release
  assert.match(code(job("guard").text), /license-stamp\.ts --inputs/);
  for (const v of ["VYRE_LICENSE_PUBKEY", "VYRE_LICENSE_URL", "VYRE_LICENSE_PUBKEY_FINGERPRINT"]) assert.ok(job("guard").text.includes(`${v}: \${{ vars.${v} }}`), v);
  // the server image: stamped before the bake, and the pushed image is read back
  const pk = code(job("package").text);
  const stamp = pk.indexOf("license-stamp.ts kernel/src/license/build.ts");
  assert.ok(stamp >= 0 && stamp < pk.indexOf("buildx bake"), "stamped before the image is built");
  assert.match(pk, /docker run [^\n]*\/opt\/vyre\/kernel\/src\/license\/build\.ts/);
  assert.match(pk, /license-stamp\.ts --check built-license\.ts/);
  // the desktop app carries its own copy of the server
  for (const n of ["desktop-mac", "desktop-windows"]) {
    assert.match(job(n).text, /license_pubkey: \${{ needs\.guard\.outputs\.license_pubkey }}/, n);
    assert.match(job(n).text, /license_url: \${{ needs\.guard\.outputs\.license_url }}/, n);
  }
  const desk = wf("desktop").jobs.find((j) => j.name === "desktop")!.text;
  assert.match(desk, /VYRE_LICENSE_REQUIRED: \${{ startsWith\(github\.ref, 'refs\/tags\/v'\) && '1' \|\| '' }}/);
  assert.match(desk, /license-stamp\.ts --check apps\/desktop\/src-tauri\/runtime\/kernel\/src\/license\/build\.ts/);
});

// A new image or package that carries the server must be stamped too, or it runs without ever asking for a code.
test("release: every copy of the server that ships carries the same stamp", () => {
  const root = path.resolve(dir, "../..");
  // site-builders copy a customer's own site and hold no Vyre code
  const dockerfiles = fs.readdirSync(path.join(root, "images"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "site-builders")
    .flatMap((d) => fs.readdirSync(path.join(root, "images", d.name)).filter((f) => /^Dockerfile(\.(?!dockerignore)\w+)?$/.test(f)).map((f) => `images/${d.name}/${f}`));
  const carriesServer = dockerfiles.filter((f) =>
    fs.readFileSync(path.join(root, f), "utf8").split("\n").some((l) => /^COPY\s/.test(l) && /\s(\.|\.\/|kernel\S*|host\S*)\s+\S+$/.test(l)),
  );
  assert.deepEqual(carriesServer, ["images/vyred/Dockerfile"], "a second image with the server needs its own stamp step and check, then a line here");
  const tauri = JSON.parse(fs.readFileSync(path.join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
  assert.ok(tauri.bundle.resources.includes("runtime/**/*"), "the desktop app's copy is the one the desktop job checks");
  // both are stamped from the one pair the first job read
  const rel = wf("release");
  const pk = rel.jobs.find((j) => j.name === "package")!.text;
  const desk = rel.jobs.find((j) => j.name === "desktop-mac")!.text;
  for (const [out, env] of [["license_pubkey", "VYRE_LICENSE_PUBKEY"], ["license_url", "VYRE_LICENSE_URL"]] as const) {
    assert.ok(pk.includes(`${env}: \${{ needs.guard.outputs.${out} }}`), `server image: ${env}`);
    assert.ok(desk.includes(`${out}: \${{ needs.guard.outputs.${out} }}`), `desktop app: ${out}`);
  }
});

test("release: a practice run is red when the live gate did not pass, since its signing does not wait for it", () => {
  const job = wf("release").jobs.find((j) => j.name === "practice-live");
  assert.ok(job, "release.yml job practice-live");
  assert.deepEqual(job.needs, ["guard", "live"]);
  assert.match(job.text, /^ {4}if: always\(\) && needs\.guard\.outputs\.dryrun == 'true'$/m);
  assert.match(job.text, /test "\$\{\{ needs\.live\.result \}\}" = success/);
});

test("a GitHub-hosted shard brings its own browser and the one old release tag a test unpacks", () => {
  const action = fs.readFileSync(path.join(dir, "../actions/run-shard/action.yml"), "utf8");
  const step = (name: RegExp): string => action.split(/\n(?=    - )/).find((s) => name.test(s)) ?? "";
  const browser = step(/name: Chromium of playwright-core/);
  assert.match(browser, /if: runner\.environment == 'github-hosted'\n/, "every hosted job, not only the perf one");
  assert.match(browser, /playwright-core install chromium\n/);
  assert.match(browser, /CHROME_BIN=.*GITHUB_ENV/, "the hosted image points CHROME_BIN at its own Google Chrome, which loads no unpacked extension");
  const tag = step(/name: The released tag/);
  assert.match(tag, /contains\(inputs\.files, 'test\/automations\.rc28\.live'\)/);
  assert.match(tag, /git fetch --no-tags --depth=1 origin .*refs\/tags\/v1\.0\.0-rc\.28/);
});

test("a shard that holds a sent-declared test has the TypeScript it reads screens with", () => {
  const action = fs.readFileSync(path.join(dir, "../actions/run-shard/action.yml"), "utf8");
  const step = action.split(/\n(?=    - )/).find((s) => /name: TypeScript of tools\/gen/.test(s)) ?? "";
  assert.match(step, /contains\(inputs\.files, .sent-declared.\)/);
  assert.match(step, /tools\/gen\/node_modules\/typescript.*npm install/s);
});

test("a beta's Mac app goes out without waiting for Windows, and Windows is added after it", () => {
  const rel = wf("release");
  const job = (n: string) => rel.jobs.find((j) => j.name === n)!;
  assert.match(job("desktop-mac").text, /^ {6}os: macos$/m);
  assert.match(job("desktop-windows").text, /^ {6}os: windows$/m);
  for (const n of ["desktop-release-files-mac", "sign-mac", "publish-mac"]) {
    assert.doesNotMatch(job(n).text, /desktop-windows|desktop-Windows|VyreSetup/, `${n} never waits for Windows`);
    assert.ok(!job(n).needs.includes("desktop-release-files"), `${n} never waits for both apps`);
  }
  assert.ok(job("sign-mac").needs.includes("live"), "nothing is signed before the tests are green");
  assert.match(job("sign-beta").text, /name: release-signed-mac, path: dist/, "what was signed for the Mac is kept");
  assert.ok(job("publish").needs.includes("publish-mac"), "the Mac-only list can never land on top of the full one");
});

test("the beta's Mac app is checked before it goes out, and its signing jobs can write nothing and leave no key behind", () => {
  const rel = wf("release");
  const job = (n: string) => rel.jobs.find((j) => j.name === n)!;
  for (const n of ["sign-mac", "sign-beta"]) {
    const { text } = job(n);
    assert.match(text, /^ {4}permissions: \{ contents: read \}$/m, `${n} can write nothing`);
    assert.doesNotMatch(text, /: write\b/, `${n} can write nothing`);
    assert.match(text, /if grep -rIlF "\$body" "\$GITHUB_WORKSPACE"[^\n]*exit 1; fi\n/, `${n}: the key is looked for in the workspace`);
    assert.match(text, /if grep -rIl "PRIVATE KEY" dist[^\n]*exit 1; fi\n/, `${n}: no private key goes out with the signed files`);
    assert.ok(text.indexOf('if grep -rIlF "$body"') < text.indexOf("actions/upload-artifact"), `${n}: looked for before anything is handed on`);
  }
  const { text } = job("publish-mac");
  assert.match(text, /^ {4}if: always\(\) && needs\.sign-mac\.result == 'success'$/m, "nothing goes out unless it was signed");
  assert.match(text, /^ {4}concurrency: \{ group: rolling-beta, cancel-in-progress: false, queue: max \}$/m, "one job at a time writes the beta list");
  const upload = text.indexOf("cli.ts publish dist");
  for (const check of [/\(cd dist && sha256sum -c "\$dmg_name\.sha256"\)\n/, /node scripts\/release\/cli\.ts updater-check dist dist\n/]) {
    const at = text.search(check);
    assert.ok(at >= 0 && at < upload, `${check} runs before the upload`);
  }
});

test("the release asks for the server build's machine before the tests ask for theirs", () => {
  // Beta 27: the suite asked 20 seconds before `package`, so the server build stood 6 minutes behind the test jobs
  const job = (n: string) => wf("release").jobs.find((j) => j.name === n)!;
  const wait = job("tests-may-start");
  assert.deepEqual(wait?.needs, ["agent-images"], "it becomes ready at the same moment as the server build");
  assert.ok(job("package").needs.every((n) => n === "guard" || n === "agent-images"), "the server build waits for nothing later than that");
  for (const n of ["suite", "heavy"]) assert.ok(job(n).needs.includes("tests-may-start"), `${n} asks after the server build`);
  // a reused suite skips `select` and `suite`; a condition or a skipped job here would skip `heavy` too, and nothing could go live
  assert.doesNotMatch(wait.text, /^ {4}if:/m);
  assert.doesNotMatch(job("heavy").text, /^ {4}if:/m);
  assert.ok(!job("heavy").needs.some((n) => n === "select" || n === "reuse"));
});
