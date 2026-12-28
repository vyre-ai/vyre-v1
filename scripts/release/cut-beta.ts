// Cut a beta in one command:  node scripts/release/cut-beta.ts [--to <ref>] [--since <ref>] [--news <file>] [--notes-only]
// It picks the next beta number from what is published, writes the What's new from the changelog.d notes that went in since the last beta, and runs the public copy. It never pushes.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WHATS_NEW_MAX, splitFragment, whatsNewProblems } from "../changelog/assemble.ts";
import { leftBehind } from "./carried.ts";
import { MOST_DAYS, oldEngines } from "./engine-age.ts";
import { releaseCounter, tagVersion } from "./version.ts";

export const BETA_LINE = "This is a beta: an early version, with changes that are still being tested.";
/** The saved 1.0 companies, and the checkouts of the released versions, on the build machine. */
const OLD_COMPANIES = "/root/fixtures/migrate";
const RELEASED = "/root/wt/released";
/** The script that leaves private things out and makes the public commit; it lives outside the repo because its lists are private. */
const PUBLIC_COPY = "/root/private/names/public-beta.sh";

export interface Piece {
  name: string;
  whatsNew: string[];
  entry: string;
}

/** The version to cut, and the newest published one before it. */
export function nextBeta(tags: readonly string[]): { version: string; previous: string } {
  const published = tags.map((t) => tagVersion(t)).filter((v): v is string => v !== null);
  const previous = published.sort((a, b) => releaseCounter(b) - releaseCounter(a))[0];
  if (previous === undefined) throw new Error("no published version to count from");
  const [base = "", pre] = previous.split("-");
  const [major, minor, patch] = base.split(".").map(Number);
  const version = pre?.startsWith("beta.")
    ? `${base}-beta.${Number(pre.slice(5)) + 1}`
    : `${major}.${minor}.${(patch ?? 0) + 1}-beta.1`;
  releaseCounter(version);
  return { version, previous };
}

const git = (root: string, args: string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).trim();

/** The changelog.d notes that changed between the two commits, newest first, with only what was added. */
export function wentIn(root: string, since: string, to: string): Piece[] {
  const changed = git(root, ["diff", "--name-only", "--no-renames", "--diff-filter=AM", since, to, "--", "changelog.d"]);
  const read = (ref: string, file: string): { entries: string[]; whatsNew: string[] } => {
    const there = git(root, ["ls-tree", "--name-only", ref, "--", file]) !== "";
    return splitFragment(there ? git(root, ["show", `${ref}:${file}`]) : "");
  };
  return changed
    .split("\n")
    .filter((f) => f.endsWith(".md") && path.basename(f) !== "README.md")
    .map((file) => {
      const before = read(since, file);
      const now = read(to, file);
      return {
        at: Number(git(root, ["log", "-1", "--format=%ct", to, "--", file])),
        name: path.basename(file, ".md"),
        whatsNew: now.whatsNew.filter((l) => !before.whatsNew.includes(l)),
        entry: (now.entries.find((l) => !before.entries.includes(l)) ?? "").replace(/^- /, ""),
      };
    })
    .filter((p) => p.whatsNew.length > 0 || p.entry !== "")
    .sort((a, b) => b.at - a.at || a.name.localeCompare(b.name))
    .map(({ name, whatsNew, entry }) => ({ name, whatsNew, entry }));
}

/** A change note that is about our own checks and builds says nothing to a person who uses Vyre. */
const OUR_OWN = /\b(tests?|checks?|release|build machines?)\b/i;

/** The first sentence of a piece's change note, when it can stand on the card. */
function borrow(p: Piece): string | undefined {
  const s = p.entry.split(/(?<=\.)\s/)[0] ?? "";
  return s !== "" && !OUR_OWN.test(s) && whatsNewProblems([s]).length === 0 ? s : undefined;
}

/** The What's new card: the beta line, one line from each piece before anyone's second, then change notes while there is room. */
export function cardFor(pieces: readonly Piece[]): { lines: string[]; left: string[]; borrowed: string[]; silent: string[] } {
  const ordered: string[] = [];
  const most = Math.max(0, ...pieces.map((p) => p.whatsNew.length));
  for (let i = 0; i < most; i++) for (const p of pieces) if (p.whatsNew[i] !== undefined) ordered.push(p.whatsNew[i] ?? "");
  const lines = [BETA_LINE];
  const left: string[] = [];
  for (const l of ordered) {
    if (lines.length < WHATS_NEW_MAX && whatsNewProblems([l]).length === 0) lines.push(l);
    else left.push(l);
  }
  const borrowed: string[] = [];
  const silent: string[] = [];
  for (const p of pieces.filter((x) => x.whatsNew.length === 0)) {
    const s = borrow(p);
    if (s === undefined) silent.push(p.name);
    else if (lines.length < WHATS_NEW_MAX) {
      lines.push(s);
      borrowed.push(s);
    } else left.push(s);
  }
  return { lines, left, borrowed, silent };
}

/** Why the public copy must not be pushed; empty when it may. */
export function refusals(log: string, parent: string, published: string): string[] {
  const out: string[] = [];
  if (parent !== published) out.push(`the copy does not follow the last published commit (${published.slice(0, 10)})`);
  const counts = [...log.matchAll(/(\d+) failed/g)].map((m) => Number(m[1]));
  if (/\bFAIL\b/.test(log) || counts.some((n) => n > 0)) out.push("a check failed");
  if (counts.length === 0 && out.length === 0) out.push("the release tests did not report a result");
  return out;
}

/** What a person runs for a good copy: the copy under the release's own name but without its tag, all tests there, and the tag when they are green. No other branch goes to the public project. `standing` is the commit that is there under that name already, a red copy: only that one is replaced. The release then finds that run by its commit and does not test again (reuse.ts). */
export function pushSteps(root: string, repo: string, version: string, copy: string, standing = ""): string[] {
  const branch = `hotfix/v${version}`;
  const replace = standing === "" || standing === copy ? "" : `--force-with-lease=refs/heads/${branch}:${standing} `;
  return [
    `git -C ${root} push ${replace}origin ${copy}:refs/heads/${branch}`,
    `gh workflow run main.yml --repo ${repo} --ref ${branch}`,
    // a run of its own: a red Windows app is known before the tag, and never makes the server's tests red
    `gh workflow run desktop.yml --repo ${repo} --ref ${branch} -f os=windows`,
    `git -C ${root} push --atomic origin ${copy}:refs/heads/${branch} ${copy}:refs/tags/v${version}`,
  ];
}

/** Published tags and the commit each one stands for, read from the public repository. */
function publishedTags(root: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const line of git(root, ["ls-remote", "--tags", "origin"]).split("\n")) {
    const [sha = "", ref = ""] = line.split("\t");
    const name = ref.replace("refs/tags/", "");
    // the ^{} row is the commit under an annotated tag, and comes after the tag's own row
    if (name !== "") tags.set(name.replace("^{}", ""), sha);
  }
  return tags;
}

async function main(argv: string[]): Promise<number> {
  const root = process.cwd();
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv[i + 1];
  };
  const tags = publishedTags(root);
  const { version, previous } = nextBeta([...tags.keys()]);
  const source = git(root, ["rev-parse", `${arg("--to") ?? "v2-design"}^{commit}`]);
  let since = arg("--since") ?? `refs/beta-source/${previous}`;
  try {
    since = git(root, ["rev-parse", "--verify", "-q", `${since}^{commit}`]);
  } catch {
    console.error(`cut: I do not know what ${previous} was cut from (${since}). Say it with --since <commit in v2-design>.`);
    return 1;
  }
  // --since only says where the What's new starts; the repairs are those of what was really cut
  const saved = spawnSync("git", ["rev-parse", "--verify", "-q", `refs/beta-source/${previous}^{commit}`], { cwd: root, encoding: "utf8" });
  const cutFrom = saved.stdout.trim() || since;
  // LOOKED="file file": a person read both sides and the repair is there
  const looked = (process.env["LOOKED"] ?? "").split(" ");
  const lost = leftBehind(root, cutFrom, source).filter((f) => !looked.includes(f));
  if (lost.length > 0) {
    console.error(`cut: ${previous} holds repairs that ${source.slice(0, 10)} does not. No beta.\n  ${lost.join("\n  ")}`);
    return 1;
  }
  const pieces = wentIn(root, since, source);
  const card = cardFor(pieces);
  const given = arg("--news");
  const news = given ?? path.join(os.tmpdir(), `news-${version}.json`);
  if (given === undefined) fs.writeFileSync(news, `${JSON.stringify({ version, lines: card.lines }, null, 2)}\n`);
  console.log(`== ${version}, after ${previous}, from ${source.slice(0, 10)}: ${pieces.length} pieces went in`);
  for (const p of pieces) console.log(`  ${p.name}: ${p.entry || p.whatsNew[0]}`);
  console.log(`== What's new (${news}; edit it and pass --news to change)`);
  for (const l of (JSON.parse(fs.readFileSync(news, "utf8")) as { lines: string[] }).lines) console.log(`  ${l}`);
  if (card.left.length > 0) console.log(`== did not fit or too long: ${card.left.length}`);
  if (card.borrowed.length > 0) console.log(`== taken from change notes, read them: ${card.borrowed.length}`);
  if (card.silent.length > 0) console.log(`== nothing to say on the card: ${card.silent.join(", ")}`);
  if (argv.includes("--notes-only")) return 0;

  // new models come only with a new engine copy: one that fell behind does not go out (engine-age.ts)
  const old = await oldEngines(git(root, ["show", `${source}:modules/engine/engine-pins.ts`]), process.env["VYRE_ENGINE_REGISTRY"]);
  if (old.length > 0) {
    console.error(`cut: an engine copy is more than ${MOST_DAYS} days behind, or that could not be seen. No beta.\n  ${old.join("\n  ")}`);
    return 1;
  }

  // a new company never shows what an old one does: beta 6 passed every test and did not start at a customer (test/upgrade-1-to-2/chain.ts)
  const past = spawnSync("sh", ["test/upgrade-1-to-2/before-tag.sh", source, process.env["VYRE_OLD_COMPANIES"] ?? OLD_COMPANIES, process.env["VYRE_RELEASED"] ?? RELEASED], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 });
  console.log(`${past.stdout ?? ""}${past.stderr ?? ""}`);
  if (past.status !== 0) {
    console.error("cut: this version does not start on a company with a past, or that could not be tried. No beta.");
    return 1;
  }

  const published = tags.get(`v${previous}`) ?? "";
  const run = spawnSync("sh", [process.env["VYRE_PUBLIC_COPY"] ?? PUBLIC_COPY, source, version, news], {
    encoding: "utf8",
    env: { ...process.env, PREV: published },
    maxBuffer: 1 << 26,
  });
  const log = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  console.log(log);
  const copy = /public commit ([0-9a-f]{7,40})/.exec(log)?.[1];
  if (run.status !== 0 || copy === undefined) {
    console.error("cut: the public copy stopped. Nothing to push.");
    return 1;
  }
  const why = refusals(log, git(root, ["rev-parse", `${copy}^`]), published);
  if (why.length > 0) {
    console.error(`cut: do not push ${copy}: ${why.join("; ")}.`);
    return 1;
  }
  git(root, ["update-ref", `refs/beta-source/${version}`, source]);
  const repo = git(root, ["remote", "get-url", "origin"]).replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "");
  const [standing = ""] = git(root, ["ls-remote", "origin", `refs/heads/hotfix/v${version}`]).split("\t");
  const [branch, tests, windows, tag] = pushSteps(root, repo, version, git(root, ["rev-parse", copy]), standing);
  console.log(`== read the scan lines above, then put the copy on GitHub and start all tests, and the Windows app's:\n${branch}\n${tests}\n${windows}`);
  console.log(`== only when the first run is green, the tag (red: no tag, repair it and cut again). Windows red: repair it before the tag, or go out without Windows:\n${tag}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)));
