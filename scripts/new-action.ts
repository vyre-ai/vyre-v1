// One command after you declared a new or changed action: it writes what a program can know and lists what you must decide.
//   node scripts/new-action.ts           writes generated files, frozen copies, first calls and counts, then checks the lists
//   node scripts/new-action.ts --check   checks only, writes nothing
// It never answers a question about who may use an action or where its words go.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SNAPSHOT_DIR, snapshotDrift } from "../lib/snapshot.ts";
import { LISTS, countFixes, nextSteps } from "./new-action-read.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const check = process.argv.includes("--check");
const node = (args: string[]): void => void execFileSync(process.execPath, args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });

/** The tests that count the actions of a module. */
const counting = (): string[] =>
  readdirSync(`${root}modules`).flatMap((m) => {
    const dir = `modules/${m}/tests`;
    if (!existsSync(root + dir)) return [];
    return readdirSync(root + dir)
      .filter((f) => /(^live|contract|wiring)\.test\.ts$/.test(f))
      .map((f) => `${dir}/${f}`);
  });

const run = (files: string[]): string => {
  const r = spawnSync(process.execPath, ["scripts/test-run.mjs", "--no-cache", "--rest-ok", "--files", ...files], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout}${r.stderr}`;
  // A run that died without naming a file must not read as green.
  if (r.status !== 0 && !/^FAIL /m.test(out)) throw new Error(`the list checks did not run:\n${out.slice(-2000)}`);
  return out;
};

if (!check) {
  node(["tools/gen/src/cli.ts"]);
  const registry = JSON.parse(readFileSync(`${root}generated/registry.json`, "utf8"));
  const have = new Map(readdirSync(root + SNAPSHOT_DIR).map((n) => [`${SNAPSHOT_DIR}/${n}`, readFileSync(`${root}${SNAPSHOT_DIR}/${n}`, "utf8")]));
  const changed = snapshotDrift(registry, have);
  if (changed.length) console.log(`Frozen copies that change. Check that you meant each action:\n  ${changed.join("\n  ")}`);
  node(["tools/gen/src/cli.ts", "--snapshots"]);
  node(["scripts/naive-calls.ts"]);
}

const files = [...LISTS, ...counting()].filter((f) => existsSync(root + f));
let out = run(files);
if (!check) {
  const fixes = countFixes(out, root);
  for (const f of fixes) {
    const lines = readFileSync(root + f.file, "utf8").split("\n");
    lines[f.line - 1] = lines[f.line - 1]!.replace(new RegExp(`(\\.(length|size), )${f.from}\\b`), `$1${f.to}`);
    writeFileSync(root + f.file, lines.join("\n"));
    console.log(`Count ${f.from} is now ${f.to} in ${f.file}`);
  }
  if (fixes.length) out = run(files);
}

const steps = nextSteps(out);
if (!steps.length) console.log("Every list is in order.");
else {
  console.log(`\nStill to do (${steps.length}):\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`);
  console.log(check ? "\nThen run: node scripts/new-action.ts" : "\nAnswer them, then run this again.");
  process.exitCode = 1;
}
