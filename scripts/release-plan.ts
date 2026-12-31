// What can stop a release, as a list of test files: read out of .github/workflows themselves, never copied, so the cut runs what GitHub will run.
//   node scripts/release-plan.ts [--base <commit>]   prints { groups: { fast, slow, walks, docker, plain }, images, github } as JSON; exit 1 when release.yml holds a gate this file does not know
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

type Step = { run?: string; env?: { WALKS?: string } };
type Job = { needs?: string[]; steps?: Step[]; strategy?: { matrix?: { include?: { files: string; images?: string }[] } } };
type Workflow = { jobs: Record<string, Job> };
type Entry = { files: string; slow?: boolean | string };

export type Plan = {
  groups: { fast: string[]; slow: string[]; walks: string[]; docker: string[]; plain: string[] };
  images: string[];
  github: string[];
};

// gates of the `live` job that run no test file this machine could run
const GITHUB_ONLY = ["guard", "reuse", "shots-gate", "package", "try", "client", "images"];
const FILE = /[\w./-]+\.test\.(?:ts|tsx|mjs)\b/g;

export function plan(root: string, base = ""): Plan {
  const load = (f: string): Workflow => yaml.load(fs.readFileSync(path.join(root, ".github/workflows", f), "utf8")) as Workflow;
  const release = load("release.yml");
  const out: Plan = { groups: { fast: [], slow: [], walks: [], docker: [], plain: [] }, images: [], github: [] };
  const runs = (job: Job | undefined): string[] => (job?.steps ?? []).map((s) => String(s.run ?? ""));
  const job = (w: Workflow, name: string): Job => {
    const j = w.jobs[name];
    if (!j) throw new Error(`the workflow has no job "${name}" any more`);
    return j;
  };
  for (const need of job(release, "live").needs ?? []) {
    if (GITHUB_ONLY.includes(need)) out.github.push(need);
    else if (need === "select" || need === "suite") {
      if (need === "suite") continue;
      const line = runs(job(release, "select")).join("\n").match(/node scripts\/ci-select\.ts (.*?) > /)?.[1];
      if (line === undefined) throw new Error("release.yml: the select job no longer calls ci-select.ts the way this reads it");
      const args = (line.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"|"$/g, ""));
      // with a base (a commit whose whole tests passed): only the suite files the changes since it can reach. GitHub selects with none, so the whole suite
      if (base) args[0] = base;
      const m = JSON.parse(execFileSync(process.execPath, ["scripts/ci-select.ts", ...args], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 })) as { matrix: { include?: Entry[] } };
      for (const e of m.matrix.include ?? []) out.groups[String(e.slow) === "true" ? "slow" : "fast"].push(...String(e.files).split(/\s+/).filter(Boolean));
    } else if (need === "access-walks") {
      const walks = job(release, need).steps?.find((s) => s.env?.WALKS)?.env?.WALKS;
      if (!walks) throw new Error("release.yml: access-walks names no WALKS");
      out.groups.walks.push(...walks.split(/\s+/).filter(Boolean));
    } else if (need === "heavy") {
      for (const j of Object.values(load("heavy.yml").jobs)) {
        for (const line of runs(j).join("\n").split("\n")) if (/^\s*node --test /.test(line)) out.groups.plain.push(...(line.match(FILE) ?? []));
        for (const part of j.strategy?.matrix?.include ?? []) {
          out.groups.docker.push(...String(part.files).split(/\s+/).filter(Boolean));
          if (part.images) out.images.push(...String(part.images).split(/\s+/));
        }
      }
    } else if (need === "kits") {
      const globs = [...(runs(job(load("kits.yml"), "kits")).join("\n").match(/git ls-files (.*?) \|/)?.[1] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1]!);
      if (!globs.length) throw new Error("kits.yml: the Kit test list is not where this reads it");
      out.groups.fast.push(...execFileSync("git", ["ls-files", ...globs], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean));
    } else if (need === "security") {
      for (const j of Object.values(load("security.yml").jobs))
        for (const line of runs(j).join("\n").split("\n")) if (/test-run\.(ts|mjs) .*--files /.test(line)) out.groups.fast.push(...(line.split("--files ")[1]!.match(FILE) ?? []));
    } else throw new Error(`release.yml: the release now waits for "${need}", which scripts/release-plan.ts does not know. Teach it what that job runs.`);
  }
  for (const k of Object.keys(out.groups) as (keyof Plan["groups"])[]) out.groups[k] = [...new Set(out.groups[k])].sort();
  // a file that two groups name runs once, the stricter way
  const taken = new Set([...out.groups.walks, ...out.groups.docker, ...out.groups.plain]);
  out.groups.fast = out.groups.fast.filter((f) => !taken.has(f) && !out.groups.slow.includes(f));
  out.groups.slow = out.groups.slow.filter((f) => !taken.has(f));
  return out;
}

const argvEnd = (): number => process.argv.length;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(plan(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), process.argv[process.argv.indexOf("--base") + 1 || argvEnd()] ?? "")));
}
