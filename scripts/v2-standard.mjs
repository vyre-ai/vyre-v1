#!/usr/bin/env node
// The code standard check for Vyre 2.0 (STANDARD.md). It reads only what the branch ADDED relative to the base (default v2):
// `git diff --unified=0 base...HEAD`, added lines and new files, so old code never fails it.
//   node scripts/v2-standard.mjs [base] [--base v2] [--head HEAD] [--json] [--gate]
// Output: one line per finding as `path:line rule message`, then a count per rule, then every waiver. Exit 1 on any finding.
// A finding is waived only by a same line comment that gives a reason; docs/guides/v2-standard-check.md shows the form.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDiff } from "./v2-standard/diff.mjs";
import { evaluate, RULES } from "./v2-standard/evaluate.mjs";

export { evaluate, parseDiff, RULES };

/** The door's own baseline of today's raw network use (scripts/boundaries-io-baseline.json); a file it lists is checked by B9, not here. */
const IO_BASELINE = "scripts/boundaries-io-baseline.json";
const IO_BASELINE_REFS = ["v2-door"];

/** The files the baseline lists. An unreadable baseline lists none; the door's own check reports a broken file. */
function baselineFiles(text) {
  try {
    return Object.keys(JSON.parse(text ?? "{}").entries ?? {});
  } catch {
    return [];
  }
}

/** Every name lib/ already exports at the base, with its file, so a second copy is caught. */
function libExports(git, ref) {
  const found = new Map();
  let out = "";
  try {
    out = git(["grep", "-E", "^export (async )?(function|const|class) ", ref, "--", "lib/*.ts", "lib/*.mjs", ":(exclude)lib/*.test.*", ":(exclude)lib/**/*.test.*"]);
  } catch {
    return found;
  }
  for (const row of out.split("\n")) {
    const m = /^[^:]+:([^:]+):export (?:async )?(?:function|const|class) ([A-Za-z_$][\w$]*)/.exec(row);
    if (m) found.set(m[2], m[1]);
  }
  return found;
}

export function collect({ cwd = process.cwd(), base = "v2", head = "HEAD" } = {}) {
  const git = (args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
  const mergeBase = git(["merge-base", base, head]).trim();
  const diff = git([
    "-c", "core.quotepath=off", "diff", "--unified=0", "--no-color", "--no-ext-diff", "-M", `${base}...${head}`,
    "--", ".", ":(exclude)package-lock.json", ":(exclude)generated",
  ]);
  const cache = new Map();
  const show = (ref, path) => {
    const key = `${ref}:${path}`;
    if (!cache.has(key)) {
      try {
        cache.set(key, git(["show", key]));
      } catch {
        cache.set(key, null);
      }
    }
    return cache.get(key);
  };
  const ctx = {
    readHead: (path) => show(head, path),
    readBase: (path) => show(mergeBase, path),
    ioBaseline: new Set(),
    libExports: libExports(git, mergeBase),
  };
  let baseline = ctx.readHead(IO_BASELINE);
  for (const ref of IO_BASELINE_REFS) baseline ??= show(ref, IO_BASELINE);
  for (const p of baselineFiles(baseline)) ctx.ioBaseline.add(p);
  const log = git(["log", "--no-merges", "--format=%H%x1f%ae%x1f%s%x1f%b%x1e", `${base}..${head}`]);
  const commits = log
    .split("\x1e")
    .map((r) => r.replace(/^\n/, ""))
    .filter(Boolean)
    .map((r) => {
      const [sha, authorEmail, subject, body] = r.split("\x1f");
      return { sha, authorEmail, subject, body: body ?? "" };
    });
  return { files: parseDiff(diff), commits, ctx, mergeBase };
}

export function runStandard(opts = {}) {
  const input = collect(opts);
  const result = evaluate(input);
  return { base: opts.base ?? "v2", mergeBase: input.mergeBase, ...result };
}

export function format(result, { gate = false } = {}) {
  const lines = result.findings.map((f) => `${gate ? "FAIL " : ""}${f.path}:${f.line} ${f.rule} ${f.message}`);
  for (const rule of [...RULES, "waiver-reason"]) if (result.counts[rule]) lines.push(`count ${rule} ${result.counts[rule]}`);
  for (const w of result.waivers) lines.push(`waived ${w.path}:${w.line} ${w.rules.join(",") || "nothing"} because ${w.reason}`);
  for (const x of result.exceptions ?? []) lines.push(`known exception ${x.path}:${x.line} ${x.rule} owner ${x.owner}, waits on ${x.gap}`);
  for (const [r, n] of Object.entries(result.waiverCounts ?? {}).sort()) lines.push(`waivers ${r} ${n}`);
  const n = result.findings.length;
  lines.push(`standard: checked ${result.checked} files, ${n} finding${n === 1 ? "" : "s"}, ${result.waivers.length} waiver${result.waivers.length === 1 ? "" : "s"}`);
  return lines.join("\n");
}

function main(argv) {
  const opts = { base: "v2", head: "HEAD" };
  let json = false;
  let gate = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--gate") gate = true;
    else if (a === "--base") opts.base = argv[++i];
    else if (a === "--head") opts.head = argv[++i];
    else if (a === "--cwd") opts.cwd = argv[++i];
    else if (!a.startsWith("-")) opts.base = a;
    else {
      process.stderr.write(`unknown option ${a}\n`);
      return 2;
    }
  }
  let result;
  try {
    result = runStandard(opts);
  } catch (e) {
    process.stderr.write(`standard: could not read the diff against ${opts.base}: ${String(e.stderr || e.message).trim()}\n`);
    return 2;
  }
  process.stdout.write((json ? JSON.stringify({ ...result, ok: result.findings.length === 0 }, null, 2) : format(result, { gate })) + "\n");
  return result.findings.length === 0 ? 0 : 1;
}

const self = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (self === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
