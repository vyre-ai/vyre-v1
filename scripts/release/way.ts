// Which way a change goes to the beta: screens (15 minutes), logic (30) or locked (45). The changed files and their changed text decide, never a person (BETA-ROUTE.md, rule 1).
// Two rules hold it together: a path must be named in way-lists.ts to be quick, and names or text can only make a change slower.
//   node scripts/release/way.ts <last released ref> [--read-by=<name>:<from commit>..<to commit>] [--made-by=<name>,<name>] [--json]   first line is the word; --json gives {way, could, readBy, files: [{file, way, why}], tests: {all, files}}. Anything unclear is locked.
// No list of words finds every trick, so a teammate reads every changed line before a quicker way. Without a name, or when they read another commit, it is locked and says which way it could be.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { selectAffected } from "../ci-select.ts";
import * as L from "./way-lists.ts";
import { cardStyles, isRemark, screenText, serverText, type Hunk } from "./way-text.ts";

export type Way = "screens" | "logic" | "locked";
/** One changed file: the lines that came and went, whether it is gone, and whether it is a link to another file. */
export interface Change {
  file: string;
  added: string[];
  removed: string[];
  gone: boolean;
  link: boolean;
  /** Was not there before. */
  isNew?: boolean;
  /** The same lines, place by place. Without it they count as one place. */
  hunks?: Hunk[];
  /** The whole file as it was, for server code and styles. */
  before?: string;
  /** The whole file as it is now, for styles. */
  after?: string;
}
export interface Verdict {
  file: string;
  way: Way;
  why: string;
}

const SPEED: Way[] = ["screens", "logic", "locked"];
const slower = (a: Way, b: Way): Way => (SPEED.indexOf(a) >= SPEED.indexOf(b) ? a : b);
/** A test is known by its own name. A folder called tests can hold anything. */
const TEST_FILE = /\.test\.(ts|tsx|mjs|js|sh)$/;
const LOOSER = /\.(skip|todo|only)\b|\b(skip|todo|only)\s*:/;

/** Where the path stands, before its text is read. */
function byPath(file: string): Omit<Verdict, "file"> {
  const locked = (why: string) => ({ way: "locked" as const, why });
  if (file !== path.posix.normalize(file)) return locked("the path is not a plain one");
  if (L.NOT_SHIPPED.some((r) => r.test(file))) return { way: "screens", why: "read by the team, never installed" };
  if (/(^|\/)(tests?|fixtures)\//.test(file)) return locked("many tests may stand on it");
  if (L.DECIDING_FILES.has(file)) return locked("it decides who may see something");
  const name = path.posix.basename(file);
  if (!L.PLAIN_NAME.has(file) && file.split("/").slice(2).some((part) => L.RISKY_NAME.test(part.replace(/([a-z0-9])([A-Z])/g, "$1-$2"))))
    return locked("its name says secrets, access, outside, money or deleting");
  const screen = /^ui\/src\/v2\/(?:([^/]+)\/)?(.+)$/.exec(file);
  if (screen) {
    const known = screen[1] ? L.SCREEN_PARTS.has(screen[1]) : L.SCREEN_FILES.has(name);
    const data = screen[1] === undefined && L.DATA_FILE.test(name);
    if (screen[1] === "provider" && /\.ts$/.test(name)) return { way: "logic", why: "hands the server's answers to the screens" };
    if (!known && !data) return locked("a screen part that is not on the list");
    if (!/\.(ts|css|png)$/.test(name)) return locked("a kind of file that is not on the list");
    return L.DATA_FILE.test(name) ? { way: "logic", why: "reads, sends or keeps data for a screen" } : { way: "screens", why: "draws a screen" };
  }
  const piece = /^ui\/src\/([^/]+)\/.+\.(ts|tsx|css)$/.exec(file);
  if (piece) return L.SHARED_PIECES.has(piece[1]!) ? { way: "screens", why: "a shared piece the screens are drawn with" } : locked("a shared piece that is not on the list");
  if (L.OLDER_PAGES.test(file) && !L.OLDER_RISKY.test(file.slice("apps/app/src/".length))) return { way: "logic", why: "an older page, which draws and calls the server" };
  if (/(^|\/)migrations\//.test(file)) return locked("a step that changes the database");
  const part = /^modules\/([^/]+)\/.+\.ts$/.exec(file) ?? /^manifests\/([^/]+)\.ts$/.exec(file);
  if (part) return L.LOGIC_MODULES.has(part[1]!) ? { way: "logic", why: `ordinary server work: ${part[1]}` } : locked(`the part ${part[1]} is not on the list`);
  if (L.LOGIC_FOLDERS.some((d) => file.startsWith(d)) && name.endsWith(".ts")) return { way: "logic", why: "ordinary server work" };
  const helper = /^lib\/([^/]+)\.ts$/.exec(file);
  if (helper && L.LOGIC_LIB.has(helper[1]!)) return { way: "logic", why: "a shared helper for words, times or lists" };
  return locked("no rule names this path");
}

/** What the changed text adds to it. It can only make a change slower. */
function byText(change: Change, base: Omit<Verdict, "file">): Omit<Verdict, "file"> {
  if (base.way === "locked" || L.NOT_SHIPPED.some((r) => r.test(change.file)) ) return base;
  const hunks = change.hunks ?? [{ added: change.added, removed: change.removed }];
  const wayOf = (file: string): Way => byPath(file).way;
  if (/^(ui|apps\/app)\//.test(change.file)) {
    if (cardStyles(change.before ?? "").join() !== cardStyles(change.after ?? "").join()) return { way: "locked", why: "a style of the card where a person says yes" };
    const found = screenText(change.file, hunks, wayOf);
    return found && slower(found.way, base.way) !== base.way ? found : base;
  }
  if (change.gone) return { way: "locked", why: "server code was taken out" };
  if (change.before !== undefined && L.DECIDES.test(change.before)) return { way: "locked", why: "this file decides who may see or do something" };
  const why = serverText(change.file, hunks, change.isNew === true, wayOf);
  return why === null ? base : { way: "locked", why };
}

/** A test ships nothing, so a new one slows nothing down. A change to one that was there goes the way of what it guards, and is never only looks: one added line can switch it off. */
function byTest(change: Change): Omit<Verdict, "file"> {
  if (change.isNew && !change.gone && !change.added.some((l) => LOOSER.test(l))) return { way: "screens", why: "a new test" };
  if (!change.gone && change.added.concat(change.removed).every((l) => l.trim() === "" || isRemark(l))) return { way: "screens", why: "only a remark in a test" };
  const plain = change.file.replace(/\.test\.\w+$/, ".ts").replace(/(^|\/)tests\//, "$1").replace(/\.(live|heavy|walk|realpath|cli)(?=\.)/g, "");
  const locked = byPath(plain).way === "locked" || [...change.added, ...change.removed].some((l) => L.WHO_MAY.test(l));
  return locked ? { way: "locked", why: "a test was changed or taken out, and it may guard something locked" } : { way: "logic", why: "a test was changed or taken out" };
}

export function decide(changes: Change[]): { way: Way; files: Verdict[] } {
  const parts = new Set(changes.flatMap((c) => /^manifests\/([^/]+)\.ts$/.exec(c.file)?.[1] ?? []));
  /** Its own part changed, or it is a list over all parts and any part did. */
  const hasSource = (file: string): boolean => {
    const own = /^generated\/(?:modules|validators)\/([^/.]+)|^docs\/frozen\/(?:snapshots\/)?([^/.]+)\.json$/.exec(file);
    return own ? parts.has((own[1] ?? own[2])!) : parts.size > 0;
  };
  const files = changes.map((c): Verdict => {
    if (c.link) return { file: c.file, way: "locked", why: "a link to another file" };
    if (/^(generated|docs\/frozen)\//.test(c.file))
      return hasSource(c.file)
        ? { file: c.file, way: "screens", why: "made by the generator; its source decides" }
        : { file: c.file, way: "locked", why: "a generated file changed and its source did not" };
    return { file: c.file, ...(TEST_FILE.test(c.file) ? byTest(c) : byText(c, byPath(c.file))) };
  });
  return { way: files.length ? files.reduce<Way>((w, f) => slower(w, f.way), "screens") : "locked", files };
}

/** Who read every changed line, or why that yes does not count. It names both ends, for a later start hides what came before it, and a line added later was never read. */
export function readerOf(given: string | undefined, base: string, head: string, makers: Set<string>): { by: string } | { why: string } {
  const m = /^([a-z][a-z0-9-]*):([0-9a-f]{40})\.\.([0-9a-f]{40})$/.exec(given ?? "");
  if (!m) return { why: "nobody has read every changed line yet" };
  if (m[2] !== base || m[3] !== head) return { why: "the reader read something else than what goes out" };
  if (!L.READERS.has(m[1]!)) return { why: `${m[1]} is not one of those who check` };
  if (makers.size === 0) return { why: "it does not say who made the changes, so nobody can tell whether the reader is one of them" };
  const unknown = [...makers].find((n) => !L.TEAM.has(n));
  if (unknown !== undefined) return { why: `it does not know who ${unknown} is, so nobody can tell whether the reader made it` };
  return makers.has(m[1]!) ? { why: `${m[1]} made one of the changes, so somebody else reads it` } : { by: m[1]! };
}

/** Every file that differs between two commits, with its changed lines. A moved file is one gone and one new. */
export function changesBetween(repo: string, base: string, head = "HEAD"): Change[] {
  const git = (...a: string[]): string => execFileSync("git", a, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
  const commit = (ref: string): string => git("rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`).trim();
  const range = [commit(base), commit(head)];
  const out = new Map<string, Change>();
  const raw = git("diff", "--raw", "--no-renames", "--no-ext-diff", "-z", ...range).split("\0");
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [from, to, , , status] = raw[i]!.slice(1).split(" ");
    const plain = (mode: string | undefined): boolean => mode === "000000" || mode === "100644" || mode === "100755";
    out.set(raw[i + 1]!, { file: raw[i + 1]!, added: [], removed: [], gone: status === "D", isNew: status === "A", hunks: [], link: !plain(from) || !plain(to) });
  }
  // The files come in the same order as above, so a line inside a file can never pass for the name of the next one.
  const names = [...out.values()];
  let at = -1;
  let inside = false;
  for (const line of git("diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=0", "--text", ...range).split("\n")) {
    if (line.startsWith("diff --git ")) {
      at++;
      inside = false;
    } else if (line.startsWith("@@ ")) {
      inside = true;
      names[at]!.hunks!.push({ added: [], removed: [] });
    } else if (inside && (line[0] === "+" || line[0] === "-")) {
      const side = line[0] === "+" ? "added" : "removed";
      names[at]![side].push(line.slice(1));
      names[at]!.hunks!.at(-1)![side].push(line.slice(1));
    }
  }
  if (at + 1 !== names.length) throw new Error("the changed files and their text do not match up");
  for (const c of names) if (!c.isNew && !c.link && /\.ts$/.test(c.file) && byPath(c.file).way === "logic" && !c.file.startsWith("ui/")) c.before = git("show", `${range[0]}:${c.file}`);
  // a changed line of a style does not say which thing it is for, the whole file does
  for (const c of names.filter((x) => !x.link && x.file.endsWith(".css"))) {
    if (!c.isNew) c.before = git("show", `${range[0]}:${c.file}`);
    if (!c.gone) c.after = git("show", `${range[1]}:${c.file}`);
  }
  return names;
}

/** The tests that can reach the change. Locked runs them all. */
function testsFor(repo: string, way: Way, changes: Change[]): { all: boolean; files: string[] } {
  if (way === "locked") return { all: true, files: [] };
  const tracked = new Set(execFileSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean));
  const picked = selectAffected({ changed: changes.map((c) => c.file), tracked, read: (f) => fs.readFileSync(path.join(repo, f), "utf8") });
  return { all: picked.all, files: picked.files };
}

const self = fileURLToPath(import.meta.url);
// the real place of both, so a folder reached through a link still gets an answer
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(self)) {
  const base = process.argv[2] ?? "";
  const json = process.argv.includes("--json");
  let answer: { way: Way; could?: Way; readBy?: string | null; files: Verdict[]; tests: { all: boolean; files: string[] }; unclear?: string };
  try {
    if (!base || base.startsWith("-")) throw new Error("say which release was the last one");
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const changes = changesBetween(process.cwd(), base, head);
    const found = decide(changes);
    const git = (...a: string[]): string => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
    const from = git("rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`);
    const given = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
    // a joined branch is called v2-<who made it>-<what>
    const joined = [...git("log", "--merges", "--format=%s", `${from}..${head}`).matchAll(/^merge: v2-([a-z0-9]+)/gm)].map((m) => m[1]!);
    const reader = readerOf(given("read-by"), from, head, new Set([...joined, ...(given("made-by") ?? "").split(",").map((n) => n.trim().toLowerCase()).filter(Boolean)]));
    const released = git("tag", "--points-at", from).split("\n").some((t) => /^v\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?$/.test(t));
    const why = !released ? "the start is not a released version, so older changes may be missing from the list" : "why" in reader ? reader.why : null;
    const readBy = "by" in reader && why === null ? reader.by : null;
    const way: Way = why === null ? found.way : "locked";
    answer = { way, could: found.way, readBy, files: found.files, tests: json ? testsFor(process.cwd(), way, changes) : { all: way === "locked", files: [] } };
    if (way !== found.way) answer.unclear = `${why}. It could be ${found.way}: a teammate who made none of it reads it, then add --read-by=<name>:${from}..${head}`;
  } catch (e) {
    answer = { way: "locked", files: [], tests: { all: true, files: [] }, unclear: e instanceof Error ? e.message.split("\n")[0]! : "it could not tell what changed" };
  }
  if (json) console.log(JSON.stringify(answer));
  else {
    console.log(answer.way);
    if (answer.unclear) console.log(`locked because: ${answer.unclear}`);
    for (const f of answer.files.filter((x) => x.way === answer.way).slice(0, 40)) console.log(`  ${f.file}: ${f.why}`);
  }
}
