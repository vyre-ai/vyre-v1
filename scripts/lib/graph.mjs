// Import graph for the CI selector and the pass cache. Ported from 0.6 scripts/ci-select.mjs (read only there).
// Static and dynamic imports, require, `new URL("./x", import.meta.url)`, quoted repo paths, and `// @reads <path>` fixtures.
import path from "node:path";
import crypto from "node:crypto";

export const CODE = /\.(?:m?js|cjs|tsx?|jsx)$/;
export const TEST = /\.test\.(?:m?js|cjs|tsx?)$/;
/** Code that only tests use, by its folder: what loads the database updates for them, among others. */
const FOR_TESTS = /(?:^|\/)(?:tests?|testkit|fixtures)\//;
/** Code that reads files it finds from its own place, as a module does with its database updates. */
const readsBeside = (src) => /\b(?:readFile|readdir|opendir|globSync|createReadStream|copyFile|cpSync)/.test(src) && /import\.meta\.(?:url|dirname|filename)/.test(src);
const EXTS = [".mjs", ".js", ".cjs", ".ts", ".tsx", ".jsx", ".json"];
const ROOTS =
  "(?:lib|contracts|manifest|kernel|host|sync|agent|sandbox|modules|client|ui|apps|relay|kits|connectors|testkit|fixtures|golden|perf|scripts|test)";

/** Every path-like specifier a source names. @param {string} src */
export function specifiers(src) {
  const out = new Set();
  const res = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /new URL\(\s*['"](\.[^'"]+)['"]\s*,\s*import\.meta\.url/g,
    /^\s*\/\/\s*@reads\s+(\S+)/gm,
  ];
  for (const re of res) for (const m of src.matchAll(re)) out.add(m[1]);
  for (const m of src.matchAll(new RegExp(`['"\`](${ROOTS}/[\\w@./-]+\\.(?:m?js|cjs|tsx?|json|sh))['"\`]`, "g")))
    out.add("/" + m[1]);
  return [...out];
}

/** The tracked file a specifier from `from` means, or null. */
export function resolve(from, spec, tracked) {
  const base = spec.startsWith("/")
    ? spec.slice(1)
    : spec.startsWith(".")
      ? path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
      : null;
  if (base === null) return null;
  for (const c of [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => `${base}/index${e}`)])
    if (tracked.has(c)) return c;
  return null;
}

const foldersOf = new WeakMap();
/** The tracked files in a folder, at any depth. All folders are listed once for each set of tracked files, which must not change after that: every test asks. */
function filesUnder(folder, tracked) {
  let folders = foldersOf.get(tracked);
  if (!folders) {
    foldersOf.set(tracked, (folders = new Map()));
    for (const f of tracked)
      for (let i = f.indexOf("/"); i !== -1; i = f.indexOf("/", i + 1)) {
        const at = f.slice(0, i);
        if (folders.has(at)) folders.get(at).push(f);
        else folders.set(at, [f]);
      }
  }
  return folders.get(folder) ?? [];
}

/** The tracked files a test, or code it uses, names in quotes: beside itself (`path.join(HERE, "vyre-server")`, `"../tokens.css"`) or from the top of the repo, with any ending or none.
 * A test reads such a file from disk, so no import shows it. Following too much only runs a test once more; following too little shows an old pass for a changed file. */
export function filesNamedByTest(file, src, tracked) {
  const out = new Set();
  const dir = path.posix.dirname(file);
  for (const m of src.matchAll(/(['"`])([\w@.-]+(?:\/[\w@.-]+)*)\1/g))
    for (const c of [path.posix.join(dir, m[2]), path.posix.normalize(m[2])])
      if (c !== file && tracked.has(c)) out.add(c);
  // a name put together while the test runs (`../migrations/${f}`, "../migrations/" + f, path.join(HERE, "../migrations", f)): any file in that folder can be the one.
  // Seen from the top of the repo there is no folder to follow; such a name stands in quotes elsewhere in the test, and is found above.
  for (const m of src.matchAll(/(['"`])(\.{1,2}\/[\w@./-]*)(\1|\$\{)/g)) {
    const at = path.posix.normalize(path.posix.join(dir, m[3] === m[1] ? m[2] : m[2].slice(0, m[2].lastIndexOf("/")))).replace(/\/$/, "");
    if (at === "." || at.startsWith("..") || tracked.has(at)) continue;
    for (const c of filesUnder(at, tracked)) if (c !== file) out.add(c);
  }
  // the same place written in parts, path.join(HERE, "..", "migrations", f): the parts in quotes are put together first
  for (const m of src.matchAll(/(['"])\.{1,2}(?:\/[\w@./-]*)?\1(?:\s*,\s*(['"])[\w@./-]+\2)+/g)) {
    const at = path.posix.join(dir, ...m[0].split(",").map((part) => part.trim().slice(1, -1))).replace(/\/$/, "");
    if (at === "." || at.startsWith("..")) continue;
    for (const c of tracked.has(at) ? [at] : filesUnder(at, tracked)) if (c !== file) out.add(c);
  }
  return out;
}

// A screen test builds its page from the folders while it runs: the entry is made up then, or read from disk, so no import names the screens it opens. Whoever bundles under here
// is taken to depend on all of it. Narrowing it to one screen is not safe: openSurface takes the name as a value, and every page holds every screen.
const SCREENS = "ui/src/v2/";
const BUNDLER = /(?:\bfrom|\bimport|\bimport\(|\brequire\(|\breq\()\s*['"]esbuild['"]/;
const buildsPage = (f, read) => f.startsWith(SCREENS) && CODE.test(f) && BUNDLER.test(read(f));

/** True when a file under the screens, or anything a test imports, builds a page: such a pass is never kept. */
export function opensScreen(file, fwd, read) {
  return closure(file, fwd).some((f) => fwd.has(f) && buildsPage(f, read));
}

/** The imports, plus what a page is built from: every builder of a page gets an edge to every file of the screens that is no test. */
export function withPages(fwd, tracked, read) {
  const screens = [...tracked].filter((f) => f.startsWith(SCREENS) && !TEST.test(f) && !f.endsWith(".md"));
  const out = new Map(fwd);
  for (const [f, tos] of fwd) if (buildsPage(f, read)) out.set(f, new Set([...tos, ...screens.filter((s) => s !== f)]));
  return out;
}

/** A change here can change a built page, also when the file is gone. */
export const isScreenFile = (f) => f.startsWith(SCREENS) && !TEST.test(f) && !f.endsWith(".md");

/** file -> files it imports. @param {Set<string>} tracked @param {(f: string) => string} read */
export function imports(tracked, read) {
  const fwd = new Map();
  for (const f of tracked) {
    if (!CODE.test(f)) continue;
    let src = "";
    try {
      src = read(f);
    } catch {
      continue;
    }
    const set = new Set();
    for (const s of specifiers(src)) {
      const r = resolve(f, s, tracked);
      if (r && r !== f) set.add(r);
    }
    fwd.set(f, set);
  }
  return fwd;
}

/** The same map, and for each test, each helper of tests and all code that reads files beside itself also the files it names:
 * what decides whether an old pass still counts. Choosing which tests run must not use it: a file that one test names would no longer start every test, and the tests that read it some other way would be left out (scripts/ci-select.mjs). */
export function importsAndNamed(tracked, read) {
  const fwd = imports(tracked, read);
  for (const [f, set] of fwd)
    if (TEST.test(f) || FOR_TESTS.test(f) || readsBeside(read(f))) for (const r of filesNamedByTest(f, read(f), tracked)) set.add(r);
  return fwd;
}

/** file -> files that import it. */
export function dependents(fwd) {
  const rev = new Map();
  for (const [from, tos] of fwd)
    for (const to of tos) {
      if (!rev.has(to)) rev.set(to, new Set());
      rev.get(to).add(from);
    }
  return rev;
}

/** The test files that reach `file` through any chain of imports. */
export function testsReaching(file, rev) {
  const seen = new Set([file]),
    q = [file];
  while (q.length)
    for (const d of rev.get(q.shift()) || [])
      if (!seen.has(d)) {
        seen.add(d);
        q.push(d);
      }
  return [...seen].filter((f) => TEST.test(f));
}

/** Transitive import closure of a file, sorted, including itself. */
export function closure(file, fwd) {
  const seen = new Set([file]),
    q = [file];
  while (q.length)
    for (const d of fwd.get(q.shift()) || [])
      if (!seen.has(d)) {
        seen.add(d);
        q.push(d);
      }
  return [...seen].sort();
}

/** True when a pass must never be cached: the file opts out with `// @nocache`, or it lists a directory (readdirSync, readdir, globSync, git ls-files).
 * A test that scans the tree reads files that are not in its import closure, so its key would not change when they do and a stale pass would replay. */
export function noCache(src) {
  return (
    /^\s*\/\/\s*@nocache\b/m.test(src) || /\b(?:readdirSync|readdir|globSync|opendirSync)\s*\(|\bls-files\b/.test(src)
  );
}

/** True for a test that starts a whole server or a browser, told by its name (`.live.`, `.booted.`, ...). The server loads most of the code later, so the imports of the test do not show
 * what it depends on: 980 of 982 such files did not reach modules/engine/impl.ts. An old pass was shown for changed code, so its pass is never kept. */
export const startsServer = (file) => /\.(?:live|booted|heavy|browser|e2e|perf)\.test\.(?:m?js|cjs|tsx?)$/.test(file);

/** The program that starts a whole server. A test that reaches it, also through a helper and whatever its own name is, may load any module while it runs. */
export const SERVER = "host/src/daemon/daemon.ts";
export const reachesServer = (file, fwd) => closure(file, fwd).includes(SERVER);

/** A test that reads the code itself from disk (every file in a folder of the repo). No import shows what it depends on, so any change to code can break it. */
export function readsCode(src) {
  return noCache(src) && /import\.meta\.(?:url|dirname)|process\.cwd\(\)|\bls-files\b/.test(src);
}

/** Pass-cache key: sha256 over the test file's own name, content hashes of its closure, node version, runner version and env tag. The name is in it because tests that name each other's folder have one closure. */
export function cacheKey(file, fwd, read, env) {
  const h = crypto.createHash("sha256");
  h.update(file + "\0");
  for (const f of closure(file, fwd)) {
    let c = "";
    try {
      c = read(f);
    } catch {
      /* deleted */
    }
    h.update(f + "\0" + crypto.createHash("sha256").update(c).digest("hex") + "\n");
  }
  h.update(`${env.node}\0${env.runner}\0${env.tag}`);
  return h.digest("hex");
}
