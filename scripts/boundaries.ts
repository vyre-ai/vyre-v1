#!/usr/bin/env node
// Layer boundaries B1 to B8 (ARCH 2.2).
// Parses every static and dynamic import and checks it against scripts/boundaries.json:
// layer DAG, mayImport, forbidden edges, and B8 exceptions. MPL is not a boundary rule.
// B5 (generated files are never hand-edited) stays with gen --check; this script only publishes the glob.
// Files outside the layer packages (scripts, test, tools, spikes) are absence-checked only.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SOURCE = /\.(?:m?js|cjs|tsx?|jsx)$/;
const MULTI = new Set(["modules", "apps", "kits", "relay", "connectors"]);
const TOPS = new Set([
  "lib",
  "manifest",
  "contracts",
  "kernel",
  "host",
  "sync",
  "agent",
  "sandbox",
  "client",
  "ui",
  "testkit",
]);

export interface BoundariesFile {
  layers: Record<string, string[]>;
  mayImport: Record<string, string[]>;
  rules?: {
    B2?: { allowNodeSqlite?: string[] };
    B3?: { allowCrypto?: string[]; allowCryptoFiles?: string[]; crypto?: string[] };
    B4?: { noFetchIn?: string[]; allowFetchIn?: string[] };
    /** K1: no direct network and no process spawn in these packages; today's uses are in the baseline file, so a new one fails */
    B9?: { in?: string[]; ban?: string[]; globals?: string[]; patterns?: Record<string, string>; baseline?: string };
    B5?: { generatedGlob?: string };
    B6?: { allowlist?: string };
    B7?: { extra?: string[]; testMayImportOutside?: string[] };
    /** files whose import() is computed on purpose (the module loader); a literal import() elsewhere is still checked */
    dynamicOk?: string[];
    /** code that only tests and screenshot tools run, by the pattern of its path: it is judged as a test is, and product code may not import it */
    testTools?: string[];
    /** files whose import-like text is a template for generated code, not an import of the file itself */
    ignoreImports?: string[];
  };
  exceptions?: Array<{ id?: string; from: string[]; to: string[]; via?: string }>;
  forbidden?: Array<{ from: string[]; to: string[]; reason?: string }>;
  /** violations that exist today and are accepted until fixed, each with the reason; matched on rule and file (and spec when given). A known entry nothing matches any more is itself a failure. */
  known?: KnownViolation[];
}

export interface KnownViolation {
  rule: string;
  file: string;
  spec?: string;
  reason: string;
  until: string;
}

export interface AllowlistFile {
  allowedLicenses?: string[];
  deps?: Array<{ name: string; reason?: string; dev?: boolean }>;
}

export interface ImportRef {
  spec: string;
  dynamic: boolean;
  literal: boolean;
}

export interface Violation {
  rule: string;
  file: string;
  message: string;
  spec?: string;
  /** B9: how many uses of this name the file has */
  count?: number;
}

export interface LayerEdge {
  from: string;
  to: string;
  fromLayer: number;
  toLayer: number;
  kind: "down" | "exception";
}

function violation(rule: string, file: string, message: string, spec?: string): Violation {
  if (spec) return { rule, file, message, spec };
  return { rule, file, message };
}

/** Package id for a repo-relative path, or null when the path is outside the layer tree. */
export function packageOf(file: string): string | null {
  const parts = file
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .split("/")
    .filter((p) => p.length > 0);
  const head = parts[0];
  if (!head) return null;
  // The contracts layer lives at packages/contracts (the old top-level contracts/ holds only tests).
  if (head === "packages" && parts[1] === "contracts") return "contracts";
  // generated/ is the generator's output of the contract (registry, types); it sits in the contracts layer.
  if (head === "generated") return "contracts";
  if (MULTI.has(head)) {
    const name = parts[1];
    if (!name || name.includes("*")) return null;
    return `${head}/${name}`;
  }
  if (TOPS.has(head)) return head;
  return null;
}

function matchPkg(pat: string, pkg: string): boolean {
  if (pat === pkg) return true;
  if (pat.endsWith("/*")) {
    const pre = pat.slice(0, -1);
    return pkg.startsWith(pre) && pkg.length > pre.length && !pkg.slice(pre.length).includes("/");
  }
  return false;
}

function matchTarget(pat: string, pkg: string, targetPath: string): boolean {
  if (matchPkg(pat, pkg)) return true;
  if (targetPath === pat || targetPath.startsWith(`${pat}/`)) return true;
  if (pat.endsWith("/*")) return targetPath.startsWith(pat.slice(0, -1));
  return false;
}

function matchDep(pat: string, name: string): boolean {
  if (pat === name) return true;
  if (pat.endsWith("*")) return name.startsWith(pat.slice(0, -1));
  return false;
}

/** Sample package id for a layer or mayImport pattern (`modules/*`, `sync/client`, `host`). */
function patternPkg(pat: string): string {
  if (pat.endsWith("/*")) return `${pat.slice(0, -2)}/_x`;
  const parts = pat.split("/").filter((p) => p.length > 0);
  const head = parts[0] ?? pat;
  if (MULTI.has(head)) {
    const name = parts[1];
    if (!name || name.includes("*")) return `${head}/_x`;
    return `${head}/${name}`;
  }
  return head;
}

/** Layer number from scripts/boundaries.json, or null when the package is not in the DAG. */
export function layerOf(pkg: string, config: BoundariesFile): number | null {
  let best: { n: number; len: number } | null = null;
  for (const [key, pats] of Object.entries(config.layers)) {
    const n = Number(key);
    if (!Number.isInteger(n)) continue;
    for (const pat of pats) {
      if (!matchPkg(pat, pkg)) continue;
      if (!best || pat.length > best.len) best = { n, len: pat.length };
    }
  }
  return best ? best.n : null;
}

/**
 * Downward mayImport edges plus B8 path exceptions.
 * An edge that does not go to a strictly lower layer is recorded as an exception (client -> sync/client, B8).
 * Exceptions with `via` are not edges: they are reached through a handle, not an import.
 */
export function layerDag(config: BoundariesFile): LayerEdge[] {
  const edges: LayerEdge[] = [];
  const push = (from: string, to: string, forceException: boolean) => {
    const fromLayer = layerOf(patternPkg(from), config);
    const toLayer = layerOf(patternPkg(to), config);
    if (fromLayer === null || toLayer === null) return;
    const kind = forceException || toLayer >= fromLayer ? "exception" : "down";
    edges.push({ from, to, fromLayer, toLayer, kind });
  };
  for (const [from, tos] of Object.entries(config.mayImport)) {
    for (const to of tos) {
      if (to === "node:*" || to === "allowlist") continue;
      push(from, to, false);
    }
  }
  for (const ex of config.exceptions ?? []) {
    if (ex.via) continue;
    for (const from of ex.from) for (const to of ex.to) push(from, to, true);
  }
  return edges;
}

/** Glob from B5. Drift of generated files is gen --check, not an import failure. */
export function generatedGlob(config: BoundariesFile): string {
  return config.rules?.B5?.generatedGlob ?? "**/generated/**";
}

function isAbsentPath(file: string): boolean {
  const n = file.replace(/\\/g, "/");
  return /(^|\/)local\/hands-/.test(n) || /(^|\/)local\/voice(?:\/|$|-)/.test(n) || /(^|\/)voice(?:\/|$)/.test(n);
}

function absentMessage(file: string): string {
  const n = file.replace(/\\/g, "/");
  if (/(^|\/)local\/hands-/.test(n)) return `absent path ${file}: local/hands-* is not part of v1`;
  return `absent path ${file}: voice paths are not part of v1`;
}

/** Paths that v1 must not contain: local/hands-* and voice trees. */
export function absenceViolations(paths: string[]): Violation[] {
  const out: Violation[] = [];
  for (const file of paths) {
    if (!isAbsentPath(file)) continue;
    out.push(violation("absence", file, absentMessage(file)));
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

/** Static imports, re-exports, require, and dynamic import() of a string literal. A non-literal import() is reported once. */
export function parseImports(src: string): ImportRef[] {
  const text = stripComments(src);
  const out: ImportRef[] = [];
  const seen = new Set<string>();
  const add = (spec: string, dynamic: boolean, literal: boolean) => {
    const key = `${dynamic ? "d" : "s"}\0${literal ? "l" : "u"}\0${spec}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ spec, dynamic, literal });
  };
  // A static import or re-export starts a statement (line start, or after ; { }); the word inside a string or a name such as "records.import" is not one.
  for (const m of text.matchAll(
    /(?:^|[;{}])\s*(?:import|export)(?:\s+|(?=[{*]))(?:type(?:\s+|(?=[{*])))?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm,
  ))
    add(m[1] ?? "", false, true);
  for (const m of text.matchAll(/(?:^|[;{}])\s*import\s*['"]([^'"]+)['"]/gm)) add(m[1] ?? "", false, true);
  for (const m of text.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1] ?? "", false, true);
  for (const m of text.matchAll(/\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) add(m[1] ?? "", true, true);
  const rest = text.replace(/\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g, " ");
  if (/\bimport\s*\(/.test(rest)) add("", true, false);
  return out;
}

/** Repo-relative path a relative specifier names, or null when it escapes the repo. */
export function resolveRelative(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const stack = from
    .split("/")
    .slice(0, -1)
    .filter((p) => p.length > 0);
  for (const part of spec.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join("/");
}

function mayImportOf(pkg: string, config: BoundariesFile): string[] {
  const exact = config.mayImport[pkg];
  if (exact) return exact;
  let best: string[] | undefined;
  let bestLen = -1;
  for (const [pat, list] of Object.entries(config.mayImport)) {
    if (matchPkg(pat, pkg) && pat.length > bestLen) {
      best = list;
      bestLen = pat.length;
    }
  }
  return best ?? [];
}

function classifyBare(spec: string): { kind: "internal"; pkg: string; path: string } | { kind: "third"; name: string } {
  if (spec.startsWith("@") && !spec.startsWith("@vyre/")) {
    return { kind: "third", name: spec.split("/").slice(0, 2).join("/") };
  }
  const path = spec.startsWith("@vyre/") ? spec.slice("@vyre/".length) : spec;
  const probe = path.includes("/") ? path : `${path}/index.ts`;
  const pkg = packageOf(probe);
  if (pkg) return { kind: "internal", pkg, path };
  const name = spec.split("/")[0] ?? spec;
  return { kind: "third", name };
}

function isCryptoSpec(spec: string, names: string[]): boolean {
  return names.some((name) => spec === name || spec.startsWith(`${name}/`));
}

const underAny = (file: string, list: string[]): boolean =>
  list.some((p) => file === p || file.startsWith(p.endsWith("/") ? p : `${p}/`));

/** B3 is about key handling in product code: tests may hash, and a few named files hold the one sanctioned use. */
function cryptoAllowed(file: string, pkg: string, config: BoundariesFile, isTest: boolean): boolean {
  if (isTest) return true;
  const allow = config.rules?.B3?.allowCrypto ?? [];
  return allow.some((p) => matchPkg(p, pkg)) || underAny(file, config.rules?.B3?.allowCryptoFiles ?? []);
}

function judgeNode(file: string, pkg: string, spec: string, config: BoundariesFile, isTest: boolean): Violation | null {
  if (spec === "node:sqlite" || spec.startsWith("node:sqlite/")) {
    const allow = config.rules?.B2?.allowNodeSqlite ?? [];
    if (!isTest && !allow.some((p) => matchPkg(p, pkg))) {
      return violation("B2", file, `node:sqlite is only allowed in ${allow.join(", ")}`, spec);
    }
  }
  const crypto = config.rules?.B3?.crypto ?? [];
  if (isCryptoSpec(spec, crypto)) {
    if (!cryptoAllowed(file, pkg, config, isTest)) {
      return violation(
        "B3",
        file,
        `crypto import ${spec} is only allowed in ${(config.rules?.B3?.allowCrypto ?? []).join(", ")}`,
        spec,
      );
    }
  }
  return null;
}

function judgeThird(
  file: string,
  pkg: string,
  spec: string,
  name: string,
  config: BoundariesFile,
  allowlist: AllowlistFile | null,
  isTest: boolean,
): Violation | null {
  const crypto = config.rules?.B3?.crypto ?? [];
  const cryptoHit = isCryptoSpec(spec, crypto) || isCryptoSpec(name, crypto);
  if (cryptoHit) {
    if (!cryptoAllowed(file, pkg, config, isTest)) {
      return violation(
        "B3",
        file,
        `crypto import ${name} is only allowed in ${(config.rules?.B3?.allowCrypto ?? []).join(", ")}`,
        spec,
      );
    }
  }
  const permitted = mayImportOf(pkg, config);
  const listed = permitted.includes("allowlist") || cryptoHit || permitted.some((p) => matchDep(p, name));
  if (!listed) return violation("B6", file, `${pkg} may not import third-party ${name}`, spec);
  if (!allowlist) return violation("B6", file, `third-party import ${name} but no allowlist was provided`, spec);
  const dep = (allowlist.deps ?? []).find((d) => matchDep(d.name, name));
  if (!dep) return violation("B6", file, `${name} is not in scripts/allowlist.json`, spec);
  if (dep.dev === true && !isTest) return violation("B6", file, `${name} is a dev dependency`, spec);
  return null;
}

function judge(
  file: string,
  pkg: string,
  spec: string,
  config: BoundariesFile,
  allowlist: AllowlistFile | null,
  isTest: boolean,
): Violation | null {
  if (isAbsentPath(spec)) return violation("absence", file, absentMessage(spec), spec);
  if (spec.startsWith("node:")) return judgeNode(file, pkg, spec, config, isTest);

  let targetPkg: string;
  let targetPath: string;
  if (spec.startsWith(".")) {
    const resolved = resolveRelative(file, spec);
    if (resolved === null) return violation("layer", file, "import escapes the repository", spec);
    targetPath = resolved;
    if (isAbsentPath(targetPath)) return violation("absence", file, absentMessage(targetPath), spec);
    const found = packageOf(targetPath);
    // a test may read the manifests, the generator and the seed fixtures it checks (B7)
    if (found === null && isTest && underAny(targetPath, config.rules?.B7?.testMayImportOutside ?? [])) return null;
    if (found === null)
      return violation("layer", file, `import target ${targetPath} is outside the layer packages`, spec);
    targetPkg = found;
  } else {
    const bare = classifyBare(spec);
    if (bare.kind === "third") return judgeThird(file, pkg, spec, bare.name, config, allowlist, isTest);
    targetPkg = bare.pkg;
    targetPath = bare.path;
    if (isAbsentPath(targetPath)) return violation("absence", file, absentMessage(targetPath), spec);
  }

  if (targetPkg === pkg) return null;
  if (pkg.startsWith("modules/") && targetPkg.startsWith("modules/")) {
    return violation("B1", file, `${pkg} imports ${targetPkg}; modules are leaf nodes`, spec);
  }
  for (const ban of config.forbidden ?? []) {
    if (!ban.from.some((p) => matchPkg(p, pkg))) continue;
    if (!ban.to.some((p) => matchTarget(p, targetPkg, targetPath))) continue;
    const why = ban.reason ? `: ${ban.reason}` : "";
    return violation("forbidden", file, `${pkg} must not import ${targetPath}${why}`, spec);
  }
  for (const ex of config.exceptions ?? []) {
    if (!ex.from.some((p) => matchPkg(p, pkg))) continue;
    if (!ex.to.some((p) => matchTarget(p, targetPkg, targetPath))) continue;
    if (ex.via) return violation("B8", file, `${pkg} reaches ${targetPath} ${ex.via}`, spec);
    return null;
  }
  const extra = config.rules?.B7?.extra ?? [];
  if (isTest && extra.some((p) => matchTarget(p, targetPkg, targetPath))) return null;
  const allowed = mayImportOf(pkg, config);
  if (allowed.some((p) => p !== "node:*" && p !== "allowlist" && matchTarget(p, targetPkg, targetPath))) return null;
  const src = layerOf(pkg, config);
  const dst = layerOf(targetPkg, config);
  if (src !== null && dst !== null && dst >= src) {
    return violation("layer", file, `${pkg} (layer ${src}) cannot import ${targetPkg} (layer ${dst})`, spec);
  }
  return violation("layer", file, `${pkg} may not import ${targetPkg}`, spec);
}

/**
 * B9 (K1, one door): a part in modules or agent reaches the network, or starts a process, only through the door. A direct import of a socket, an HTTP client or a process
 * spawner, or a direct call to fetch or WebSocket, is a violation; scripts/boundaries-io-baseline.json lists today's uses so the check passes now and fails on a new one.
 */
export function ioViolations(file: string, pkg: string, src: string, config: BoundariesFile): Violation[] {
  const b = config.rules?.B9;
  if (!b || !(b.in ?? []).some((z) => matchPkg(z, pkg) || pkg === z || pkg.startsWith(`${z}/`))) return [];
  const out: Violation[] = [];
  const ban = b.ban ?? [];
  const textAll = stripComments(src);
  // every import of the same module counts, so a second import in a file that already has one is a new use
  const importCount = (spec: string): number => textAll.split(`"${spec}"`).length - 1 + (textAll.split(`'${spec}'`).length - 1);
  for (const imp of parseImports(src)) {
    if (!imp.literal) continue;
    const bare = imp.spec.replace(/^node:/, "");
    const hit = ban.find((x) => bare === x.replace(/^node:/, "") || bare.startsWith(`${x.replace(/^node:/, "")}/`));
    if (hit)
      out.push({
        ...violation("B9", file, `${pkg} reaches the world directly through ${imp.spec}; go through the door`, imp.spec),
        count: Math.max(1, importCount(imp.spec)),
      });
  }
  const text = stripComments(src);
  const times = (re: RegExp): number => [...text.matchAll(new RegExp(re.source, "g"))].length;
  for (const g of b.globals ?? []) {
    const re = g === "WebSocket" || g === "XMLHttpRequest" ? new RegExp(`\\bnew\\s+${g}\\b`) : new RegExp(`(?:^|[^.\\w$])${g}\\s*\\(`);
    // a method signature in an interface (`fetch(url: string): Promise<Response>;`) declares a call, it does not make one
    const n = text
      .split("\n")
      .filter((line) => !/^\s*(?:readonly\s+)?fetch\??\s*\(.*\)\s*:/.test(line))
      .reduce((sum, line) => sum + [...line.matchAll(new RegExp(re.source, "g"))].length, 0);
    if (n > 0) out.push({ ...violation("B9", file, `${pkg} calls ${g} directly; go through the door`, g), count: n });
  }
  // the ways round the two checks above: the global reached by another name, a built-in module fetched without an import, the function held in a variable
  for (const [name, source] of Object.entries(b.patterns ?? {})) {
    const n = times(new RegExp(source));
    if (n > 0) out.push({ ...violation("B9", file, `${pkg} reaches the world directly through ${name}; go through the door`, name), count: n });
  }
  return out;
}

/** Per file, per name: how many uses today's code has. A use above its count fails; a count above the use is stale and is lowered. */
export interface IoBaseline {
  entries: Record<string, Record<string, number>>;
}

/** Split B9 violations into those the baseline lists and new ones, and the baseline entries nothing matches any more. */
export function applyIoBaseline(
  violations: readonly Violation[],
  base: IoBaseline,
): { failing: Violation[]; accepted: Violation[]; stale: string[] } {
  const seen = new Map<string, number>();
  const failing: Violation[] = [];
  const accepted: Violation[] = [];
  for (const v of violations) {
    if (v.rule !== "B9") {
      failing.push(v);
      continue;
    }
    const n = v.count ?? 1;
    seen.set(`${v.file}\0${v.spec ?? ""}`, n);
    const allowed = base.entries[v.file]?.[v.spec ?? ""] ?? 0;
    if (n <= allowed) accepted.push(v);
    else failing.push({ ...v, message: `${v.message} (${n} use${n === 1 ? "" : "s"}, the baseline allows ${allowed})` });
  }
  const stale: string[] = [];
  for (const [file, specs] of Object.entries(base.entries))
    for (const [s, listed] of Object.entries(specs)) {
      const now = seen.get(`${file}\0${s}`) ?? 0;
      if (now < listed) stale.push(`${file} ${s} (listed ${listed}, now ${now})`);
    }
  return { failing, accepted, stale };
}

function fetchBanned(pkg: string, file: string, config: BoundariesFile): boolean {
  const zones = config.rules?.B4?.noFetchIn ?? [];
  // A service worker (apps/app/public/sw.js) must call fetch; allowFetchIn lists such paths.
  if ((config.rules?.B4?.allowFetchIn ?? []).some((a) => file.startsWith(a))) return false;
  return zones.some((z) => pkg === z || pkg.startsWith(`${z}/`) || file === z || file.startsWith(`${z}/`));
}

const isTestTool = (path: string, config: BoundariesFile): boolean => (config.rules?.testTools ?? []).some((p) => new RegExp(p).test(path));

/** Check an in-memory file map. `files` keys are repo-relative paths. */
export function checkSources(
  files: Record<string, string>,
  config: BoundariesFile,
  allowlist?: AllowlistFile | null,
): Violation[] {
  const allow = allowlist ?? null;
  const out: Violation[] = [];
  for (const file of Object.keys(files).sort()) {
    out.push(...absenceViolations([file]));
    const src = files[file];
    if (src === undefined) continue;
    const pkg = packageOf(file);
    if (!pkg) continue;
    const isTest = /\.test\.(?:m?js|cjs|tsx?)$/.test(file) || isTestTool(file, config);
    if (underAny(file, config.rules?.ignoreImports ?? [])) continue;
    if (!isTest && fetchBanned(pkg, file, config) && /\b(?:fetch\s*\(|XMLHttpRequest\b)/.test(stripComments(src))) {
      out.push(violation("B4", file, `fetch (or XMLHttpRequest) is not allowed in ${pkg}`));
    }
    if (!isTest) out.push(...ioViolations(file, pkg, src, config));
    for (const imp of parseImports(src)) {
      const target = imp.literal ? resolveRelative(file, imp.spec) : null;
      if (!isTest && target !== null && isTestTool(target, config)) out.push(violation("testTool", file, `product code must not import the test tool ${target}`, imp.spec));
      if (!imp.literal && underAny(file, config.rules?.dynamicOk ?? [])) continue;
      if (!imp.literal) {
        out.push(violation("dynamic", file, "dynamic import is not a string literal"));
        continue;
      }
      const found = judge(file, pkg, imp.spec, config, allow, isTest);
      if (found) out.push(found);
    }
  }
  return out;
}

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

function loadJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function tracked(root: string): string[] {
  const r = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error((r.stderr || "git ls-files failed").trim());
  return r.stdout.split("\n").filter((p) => p.length > 0);
}

function dedupe(list: Violation[]): Violation[] {
  const seen = new Set<string>();
  const out: Violation[] = [];
  for (const v of list) {
    const key = `${v.rule}\0${v.file}\0${v.spec ?? ""}\0${v.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** Split violations into those that fail, those accepted as known (with a reason), and known entries that no longer match anything. An entry with no reason, or past its until date, matches nothing. */
export function applyKnown(
  violations: readonly Violation[],
  known: readonly KnownViolation[],
  now: Date = new Date(),
): { failing: Violation[]; accepted: Violation[]; stale: KnownViolation[] } {
  const usable = known.filter(
    (k) => typeof k.reason === "string" && k.reason.trim().length >= 10 && Date.parse(k.until) >= now.getTime(),
  );
  const used = new Set<KnownViolation>();
  const failing: Violation[] = [];
  const accepted: Violation[] = [];
  for (const v of violations) {
    const k = usable.find((x) => x.rule === v.rule && x.file === v.file && (x.spec === undefined || x.spec === v.spec));
    if (k) {
      used.add(k);
      accepted.push(v);
    } else failing.push(v);
  }
  return { failing, accepted, stale: known.filter((k) => !used.has(k)) };
}

function main(): number {
  const root = repoRoot();
  const cfgPath = resolve(root, "scripts/boundaries.json");
  if (!existsSync(cfgPath)) {
    console.error("scripts/boundaries.json is missing");
    return 1;
  }
  const config = loadJson<BoundariesFile>(cfgPath);
  const allowPath = resolve(root, "scripts/allowlist.json");
  const allowlist = existsSync(allowPath) ? loadJson<AllowlistFile>(allowPath) : null;
  const files: Record<string, string> = {};
  const names = tracked(root);
  for (const file of names) {
    if (!SOURCE.test(file)) continue;
    files[file] = readFileSync(resolve(root, file), "utf8");
  }
  const violations = dedupe([...checkSources(files, config, allowlist), ...absenceViolations(names)]);
  const split = applyKnown(violations, config.known ?? []);
  const ioPath = resolve(root, config.rules?.B9?.baseline ?? "scripts/boundaries-io-baseline.json");
  const ioViol = split.failing.filter((v) => v.rule === "B9");
  if (process.argv.includes("--write-io-baseline")) {
    const entries: Record<string, Record<string, number>> = {};
    for (const v of ioViol) (entries[v.file] ??= {})[v.spec ?? ""] = v.count ?? 1;
    for (const k of Object.keys(entries)) entries[k] = Object.fromEntries(Object.entries(entries[k] ?? {}).sort());
    writeFileSync(ioPath, `${JSON.stringify({ _comment: "K1: today's direct network and process use in modules and agent (B9). Counts per file and name: a use above its count fails scripts/boundaries.ts, and a count above the use is stale and must be lowered. This list is the work to route through the door.", entries: Object.fromEntries(Object.entries(entries).sort()) }, null, 2)}\n`);
    console.log(`io baseline written: ${Object.keys(entries).length} files`);
    return 0;
  }
  const io = applyIoBaseline(split.failing, existsSync(ioPath) ? loadJson<IoBaseline>(ioPath) : { entries: {} });
  for (const s of io.stale) console.error(`stale io baseline entry ${s}: is above what the code now has; lower it in ${ioPath.slice(root.length + 1)}`);
  const { accepted, stale } = split;
  const failing = io.failing;
  if (io.stale.length > 0) failing.push(...io.stale.map((s) => violation("B9", s.split(" ")[0] ?? s, `stale io baseline entry ${s}`)));
  for (const v of accepted) console.log(`  known: ${v.rule} ${v.file}${v.spec ? ` ${v.spec}` : ""}`);
  for (const k of stale)
    console.error(
      `stale known entry ${k.rule} ${k.file}${k.spec ? ` ${k.spec}` : ""}: nothing matches it (fixed already, or no reason given); remove it from scripts/boundaries.json`,
    );
  if (failing.length === 0 && stale.length === 0) {
    console.log(`boundaries: ${Object.keys(files).length} files, no new violations (${accepted.length} known)`);
    return 0;
  }
  for (const v of failing) console.error(`${v.rule} ${v.file}${v.spec ? ` ${v.spec}` : ""}: ${v.message}`);
  console.error(
    `boundaries: ${failing.length} violation(s), ${stale.length} stale known entr${stale.length === 1 ? "y" : "ies"}`,
  );
  return 1;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (invokedDirectly()) process.exit(main());
