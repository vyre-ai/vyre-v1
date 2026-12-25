// The protections of the iPhone pipeline (.github/workflows/native.yml) and of the two signing jobs. Each test fails when its protection is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.github/workflows");
const read = (f: string) =>
  fs
    .readFileSync(path.join(dir, f), "utf8")
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
/** The text of one job: from its two-space key to the next one. */
const job = (file: string, name: string) => {
  const m = new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)(?=\\n {2}[a-z][a-z-]*:\\n|$)`).exec(read(file));
  assert.ok(m, `${file}: ${name}`);
  return m[1]!;
};
const APPLE = /secrets\.(APPLE|IPHONE)_/;

test("the job that builds, and may run code from a pull request, holds no key and no protected place", () => {
  const app = job("native.yml", "app");
  assert.doesNotMatch(app, /secrets\.|environment:/);
  assert.doesNotMatch(read("native.yml"), /pull_request_target|workflow_run|merge_group/);
});

test("Apple's keys are only in the two jobs behind their own environment, on main only", () => {
  for (const f of fs.readdirSync(dir)) {
    const all = read(f);
    const rest = f === "native.yml" ? all.replace(job(f, "beta"), "").replace(job(f, "store"), "") : all;
    assert.doesNotMatch(rest, APPLE, f);
  }
  assert.match(job("native.yml", "beta"), /environment: ios-beta\n/);
  assert.match(job("native.yml", "store"), /environment: ios-store\n/);
  for (const n of ["beta", "store"])
    assert.match(job("native.yml", n), /^ {4}if: .*github\.ref == 'refs\/heads\/main'/m, n);
  assert.doesNotMatch(job("native.yml", "beta"), /VYRE_SIGNING_KEY|environment: release/);
});

test("the jobs with a key build nothing, install nothing, and use actions pinned to a commit", () => {
  for (const n of ["places", "beta", "store"])
    for (const m of job("native.yml", n).matchAll(/uses: (\S+)/g)) assert.match(m[1]!, /@[0-9a-f]{40}$/, n);
  const beta = job("native.yml", "beta");
  assert.doesNotMatch(beta, /xcodebuild|swift (build|package)|\bnpm\b|\bpod\b|\bbrew\b|actions\/cache/);
  assert.match(beta, /shasum -a 256 -c/, "the app signed is the app that was built");
  for (const step of beta.split(/\n {6}- /))
    if (APPLE.test(step)) assert.match(step, /umask 077/, "key files are private to the job's user");
  assert.match(beta, /if: always\(\)[\s\S]*delete-keychain/);
});

test("a failed build never reaches TestFlight, though the build job does not block the release", () => {
  const app = job("native.yml", "app");
  assert.match(app, /ok: \$\{\{ steps\.done\.outputs\.ok \}\}/);
  assert.ok(app.trimEnd().endsWith('echo "ok=true" >> "$GITHUB_OUTPUT"'), "only the last step says ok");
  assert.match(job("native.yml", "beta"), /if: needs\.app\.outputs\.ok == 'true'/);
});

test("the App Store is sent the tested build: the store job builds nothing", () => {
  assert.doesNotMatch(job("native.yml", "store"), /xcodebuild|macos|download-artifact/);
});

test("the practice release signs in the same container as the real one, with no real key", () => {
  const box = (n: string) =>
    /\n {4}container:\n {6}image: (\S+)\n(?: {6}#[^\n]*\n)* {6}options: ([^\n]+)/.exec("\n" + job("release.yml", n));
  const real = box("sign"),
    practice = box("sign-dryrun");
  assert.ok(real && practice);
  assert.deepEqual(practice.slice(1), real.slice(1));
  assert.doesNotMatch(job("release.yml", "sign-dryrun"), /secrets\.|environment:/);
});

test("no key job starts before its protected place is checked, and a missing beta turns the run red", () => {
  const places = job("native.yml", "places");
  assert.match(places, /environment\.ts "\$PLACE"/);
  assert.match(places, /needs\.app\.outputs\.ok != 'true'[\s\S]*exit 1/);
  assert.match(job("native.yml", "beta"), /needs: \[app, places\]/);
  assert.match(job("native.yml", "store"), /needs: places\n[\s\S]*needs\.places\.result == 'success'/);
  for (const n of ["places", "beta", "store"]) assert.doesNotMatch(job("native.yml", n), /continue-on-error: true/, n);
});

test("the App Store is sent a named build of a tag that is on main", () => {
  const store = job("native.yml", "store");
  assert.match(store, /merge-base --is-ancestor "\$commit" HEAD/);
  assert.match(store, /^ {4}name: .*inputs\.build_number/m, "the number shows where the yes is given");
});

test("the signing script's refusals are tried on a Mac, in the job with no key", () => {
  assert.match(job("native.yml", "app"), /sign-iphone\.test\.sh/);
});

/** The shell block of one named step, as the runner would get it. */
const block = (name: string, step: string) => {
  const part = job("native.yml", name)
    .split(/\n {6}- /)
    .find((s) => s.startsWith(`name: ${step}`));
  assert.ok(part, step);
  const run = /\n {8}run: (\|\n)?([\s\S]*)$/.exec(part);
  assert.ok(run, step);
  return run[2]!.replace(/^ {10}/gm, "");
};
/** Runs a step's block with stand-ins for the named commands; each stand-in writes down what it was given. */
function run(script: string, o: { cwd: string; env: Record<string, string>; stubs: Record<string, number> }) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "stubs-"));
  const log = path.join(bin, "log");
  for (const [name, exit] of Object.entries(o.stubs))
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\nexit ${exit}\n`, { mode: 0o755 });
  let ok = true;
  try {
    execFileSync("bash", ["-e", "-c", script], {
      cwd: o.cwd,
      env: { ...process.env, ...o.env, PATH: `${bin}:${process.env["PATH"]}` },
      stdio: "pipe",
    });
  } catch {
    ok = false;
  }
  return { ok, asked: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
}

test("a place that is refused stops the run, and the store run asks about the store place", () => {
  const step = "The protected place for the key is there";
  assert.equal(
    run(block("places", step), { cwd: os.tmpdir(), env: { PLACE: "ios-store" }, stubs: { node: 1 } }).ok,
    false,
  );
  assert.match(
    job("native.yml", "places"),
    /PLACE: \$\{\{ inputs\.store_tag != '' && 'ios-store' \|\| 'ios-beta' \}\}\n/,
  );
});

test("the store step sends the named build of a tag on main, and nothing for any other", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "repo-"));
  const git = (...a: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...a], {
      cwd: repo,
      stdio: "pipe",
    });
  const commit = (version: string) => {
    fs.writeFileSync(path.join(repo, "package.json"), `{\n  "version": "${version}"\n}\n`);
    git("add", "package.json");
    git("commit", "-qm", version);
  };
  git("init", "-qb", "main");
  commit("1.9.0");
  commit("2.0.0");
  git("tag", "v2.0.0");
  git("checkout", "-qb", "side");
  commit("2.0.1");
  git("tag", "v2.0.1");
  git("checkout", "-q", "main");
  commit("2.1.0"); // main has moved on: the number that counts is the tag's, not main's
  const send = (TAG: string) =>
    run(block("store", "The tested build of this tag"), {
      cwd: repo,
      env: { TAG, BUILD: "1", WHATS_NEW: "" },
      stubs: { node: 0 },
    });
  assert.equal(send("v2.0.0").asked, "node scripts/release/appstore.ts 2.0.0 1 2 \n");
  for (const tag of ["v2.0.1", "v2.0.0~1", "nope", ""]) assert.deepEqual(send(tag), { ok: false, asked: "" }, tag);
  assert.match(job("native.yml", "store"), /BUILD: \$\{\{ inputs\.build_number \}\}\n/);
});

test("the key files and the keychain are gone when the beta job ends", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "runner-"));
  fs.mkdirSync(path.join(temp, "keys"));
  for (const f of ["keys/AuthKey_X.p8", "cert.p12", "app.mobileprovision"])
    fs.writeFileSync(path.join(temp, f), "made up");
  const done = run(block("beta", "Nothing with a key stays"), {
    cwd: temp,
    env: { RUNNER_TEMP: temp },
    stubs: { security: 0 },
  });
  assert.deepEqual(fs.readdirSync(temp), []);
  assert.match(done.asked, /security delete-keychain .*iphone\.keychain-db/);
});

/** What a `permissions:` entry at this indent grants; undefined when there is none. */
const grants = (text: string, indent: number): Record<string, number> | undefined => {
  const m = new RegExp(`(?:^|\\n) {${indent}}permissions:([^\\n]*)((?:\\n {${indent + 2}}[^\\n]*)*)`).exec(text);
  if (!m) return undefined;
  return Object.fromEntries(
    [...`${m[1]}${m[2]}`.matchAll(/([a-z-]+): *(read|write|none)/g)].map((p) => [
      p[1]!,
      ["none", "read", "write"].indexOf(p[2]!),
    ]),
  );
};
const jobsOf = (file: string) =>
  [...(read(file).split(/\njobs:\n/)[1] ?? "").matchAll(/^ {2}([A-Za-z0-9_-]+):$/gm)].map((m) => m[1]!);
const anyJob = (file: string, name: string) =>
  new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)(?=\\n {2}[A-Za-z0-9_-]+:\\n|$)`).exec(read(file))![1]!;

test("no called workflow asks for more than its caller grants: GitHub would refuse the whole run at the start", () => {
  const repoDefault = { contents: 1, packages: 1 };
  let calls = 0;
  for (const caller of fs.readdirSync(dir)) {
    for (const name of jobsOf(caller)) {
      const body = anyJob(caller, name);
      const callee = /^ {4}uses: \.\/\.github\/workflows\/(\S+)/m.exec(body)?.[1];
      if (!callee) continue;
      calls++;
      const granted: Record<string, number> =
        grants(body, 4) ?? grants(read(caller).split(/\njobs:\n/)[0]!, 0) ?? repoDefault;
      const asked = [
        grants(read(callee).split(/\njobs:\n/)[0]!, 0),
        ...jobsOf(callee).map((j) => grants(anyJob(callee, j), 4)),
      ];
      for (const want of asked)
        for (const [scope, level] of Object.entries(want ?? {}))
          assert.ok((granted[scope] ?? 0) >= level, `${caller} ${name} -> ${callee}: ${scope}`);
    }
  }
  assert.ok(calls > 5, "the calls were found");
});
