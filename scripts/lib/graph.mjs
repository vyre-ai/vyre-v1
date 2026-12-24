// Import graph for the CI selector and the pass cache. Ported from 0.6 scripts/ci-select.mjs (read only there).
// Static and dynamic imports, require, `new URL("./x", import.meta.url)`, quoted repo paths, and `// @reads <path>` fixtures.
import path from "node:path";
import crypto from "node:crypto";

export const CODE = /\.(?:m?js|cjs|tsx?|jsx)$/;
export const TEST = /\.test\.(?:m?js|cjs|tsx?)$/;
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

/** The tracked files a test names in quotes: beside itself (`path.join(HERE, "vyre-server")`, `"../tokens.css"`) or from the top of the repo, with any ending or none.
 * A test reads such a file from disk, so no import shows it. Following too much only runs a test once more; following too little shows an old pass for a changed file. */
export function filesNamedByTest(file, src, tracked) {
  const out = new Set();
  const dir = path.posix.dirname(file);
  for (const m of src.matchAll(/(['"`])([\w@.-]+(?:\/[\w@.-]+)*)\1/g))
    for (const c of [path.posix.join(dir, m[2]), path.posix.normalize(m[2])])
      if (c !== file && tracked.has(c)) out.add(c);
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

/** The same map, and for each test also the files it names: what decides whether an old pass still counts. Choosing which tests run must not use it: a file that one test names would no longer
 * start every test, and the tests that read it some other way would be left out (scripts/ci-select.mjs). */
export function importsAndNamed(tracked, read) {
  const fwd = imports(tracked, read);
  for (const [f, set] of fwd) if (TEST.test(f)) for (const r of filesNamedByTest(f, read(f), tracked)) set.add(r);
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

/** A test that reads the code itself from disk (every file in a folder of the repo). No import shows what it depends on, so any change to code can break it. */
export function readsCode(src) {
  return noCache(src) && /import\.meta\.(?:url|dirname)|process\.cwd\(\)|\bls-files\b/.test(src);
}

/** Pass-cache key: sha256 over content hashes of the closure, node version, runner version and env tag. */
export function cacheKey(file, fwd, read, env) {
  const h = crypto.createHash("sha256");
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
