// The check at each commit, for what you touched: types in your lines, the standard, and the lists when an action changed. It writes nothing.
//   node scripts/commit-check.ts      (the git hook runs it; `git commit --no-verify` goes around it, the join still checks all)
import { execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { changedLines, faultsInChanges } from "./commit-check-read.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const git = (...args: string[]): string => execFileSync("git", ["-c", "core.quotepath=off", ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
/** Tests and type checks go to the machine with more room, where there is one. */
const far = existsSync("/root/wt/go.sh") ? ["bash", "/root/wt/go.sh"] : [];

/** A git hook sets GIT_DIR and GIT_INDEX_FILE. A test started with them would write into this repo, so what we start gets none. */
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
/** A copy without its own packages uses the checker of the main one. */
const TSC = "tools/gen/node_modules/.bin/tsc";
const tsc = [TSC, `/root/vyre/${TSC}`].find((p) => existsSync(p.startsWith("/") ? p : root + p));

const run = (args: string[]): Promise<{ ok: boolean; out: string }> =>
  new Promise((done) => {
    const [cmd, ...rest] = args as [string, ...string[]];
    const child = spawn(cmd, rest, { cwd: root, env: cleanEnv });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => done({ ok: false, out: e.message }));
    child.on("close", (code) => done({ ok: code === 0, out }));
  });

const files = git("diff", "--cached", "--name-only", "--diff-filter=ACMR").split("\n").filter(Boolean);
if (!files.length) process.exit(0);

async function standard(): Promise<string> {
  if (!existsSync(`${root}scripts/v2-standard.mjs`)) return "";
  // The standard reads commits, so what is staged is made into one that no branch points at.
  const staged = git("commit-tree", git("write-tree").trim(), "-p", "HEAD", "-m", "commit check").trim();
  const r = await run(["node", "scripts/v2-standard.mjs", "--base", "HEAD", "--head", staged, "--gate"]);
  return r.ok ? "" : r.out;
}

async function types(): Promise<string> {
  const ts = files.filter((f) => /\.(ts|tsx|mts)$/.test(f) && !f.endsWith(".d.mts"));
  if (!ts.length || !tsc) return ""; // no checker on this machine: the join still checks types
  const config = `tsconfig.commit-check.${process.pid}.json`;
  writeFileSync(root + config, JSON.stringify({ extends: "./tsconfig.base.json", compilerOptions: { lib: ["ES2024", "DOM"], types: ["node"], incremental: false }, include: [], files: ts }));
  try {
    const r = await run([...far, tsc, "-p", config, "--noEmit", "--pretty", "false"]);
    if (!r.ok && !/error TS\d+/.test(r.out)) return `The type check did not run:\n${r.out.slice(-1500)}`;
    // Missing packages are left out here as they are at the join (scripts/typecheck-ratchet.ts).
    const faults = faultsInChanges(r.out, changedLines(git("diff", "--cached", "--unified=0", "--no-color"))).filter((l) => !/error TS(2307|7016):/.test(l));
    return faults.length ? `Types, in lines you changed:\n${faults.join("\n")}` : "";
  } finally {
    rmSync(root + config, { force: true });
  }
}

async function lists(): Promise<string> {
  if (!files.some((f) => /^(manifests\/|host\/modules\.json$|modules\/[^/]+\/handlers\/)/.test(f))) return "";
  const built = await run([...far, "node", "tools/gen/src/cli.ts", "--check"]);
  if (!built.ok) return "The generated files are old. Run: node scripts/new-action.ts, then commit what it wrote with your change.";
  const r = await run([...far, "node", "scripts/new-action.ts", "--check"]);
  return r.ok ? "" : r.out;
}

const red = (await Promise.all([standard(), types(), lists()])).filter(Boolean);
if (red.length) {
  console.error(`Not saved. Fix this and commit again.\n\n${red.map((r) => r.trim()).join("\n\n")}`);
  process.exit(1);
}
