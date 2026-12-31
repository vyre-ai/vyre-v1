// Stages what the desktop bundle carries for the vyred sidecar (ARCH 7.13, R13):
//   binaries/vyred-<target triple>[.exe]   the Node runtime that runs the daemon (Tauri externalBin "binaries/vyred")
//   runtime/                               the daemon's program: the workspaces it needs plus production node_modules
// The Rust shell starts `vyred runtime/host/src/daemon/main.ts --role device ...`, the same entry the Docker image runs.
//   node apps/desktop/src-tauri/stage-runtime.ts [--out DIR] [--dry-run]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withReleaseVersion } from "../../../lib/chrome-version.ts";
import { stampBuild } from "../../../scripts/release/license-stamp.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "..", "..", "..");

/** Workspaces the device daemon loads, and docs/frozen, whose agent-tools.md the MCP and engine modules read at start (a daemon with the Space role cannot start its gateway without it). Every other workspace keeps only its package.json so `npm ci` can resolve the lockfile, and its dependencies are not installed (installArgs). */
export const RUNTIME_DIRS = [
  "lib",
  "manifest",
  "contracts",
  "kernel",
  "host",
  "sync",
  "client",
  "agent",
  "sandbox",
  "modules",
  "connectors",
  "generated",
  "manifests",
  "packages",
  "relay/client",
  "testkit",
  "docs/frozen",
] as const;
/** Single files outside those directories that staged modules read by a path relative to their own file (new URL("../../perf/budgets.json", import.meta.url)); apps/desktop/tests/stage-runtime.test.ts finds any that are missing here. */
export const STAGE_FILES = ["perf/budgets.json", "images/agent-computer/seccomp.json"] as const;
export const ROOT_FILES = ["package.json", "package-lock.json", "tsconfig.base.json", "LICENSE", "NOTICE", "LICENSE-APACHE"] as const;
/** The television's page: host/src/routes/tv.ts serves these screen files to a TV, so a Mac that is the Space's server must carry them (tv.ts FILES names them; a test keeps the two equal). */
export const TV_FILES = [
  "ui/src/v2/tokens.css",
  "ui/src/v2/tv/tv.css",
  "ui/src/v2/tv/stage.ts",
  "ui/src/v2/tv/slides.ts",
  "ui/src/v2/tv/win.ts",
  "ui/src/v2/esc.ts",
  "ui/src/v2/dashboard/model.ts",
  "ui/src/v2/faces/shapes.ts",
  "ui/src/v2/faces/draw.ts",
  "ui/src/v2/faces/faces.css",
] as const;
/** Never staged, whatever the directory: tests, screenshots, caches and build output. */
export const SKIP =
  /(^|\/)(node_modules|\.git|target|dist|coverage|__screens__|tests?|golden|fixtures)(\/|$)|\.test\.(ts|js|mjs|tsx)$|\.heavy\.test\./;

export type StagePlan = { copyDirs: string[]; packageOnly: string[]; rootFiles: string[]; files: string[] };

/** From the root package.json workspaces list: which directories are copied whole and which keep only package.json. */
export function plan(workspaces: string[], exists: (rel: string) => boolean = () => true): StagePlan {
  const dirs: string[] = [];
  for (const w of workspaces) {
    if (w.endsWith("/*")) continue;
    dirs.push(w);
  }
  const want = new Set<string>(RUNTIME_DIRS);
  const copyDirs = [...want].filter((d) => exists(d));
  const packageOnly = dirs.filter((d) => !want.has(d) && !copyDirs.some((c) => d === c || d.startsWith(`${c}/`)));
  return {
    copyDirs,
    packageOnly,
    rootFiles: [...ROOT_FILES].filter((f) => exists(f)),
    files: [...STAGE_FILES, ...TV_FILES].filter((f) => exists(f)),
  };
}

/**
 * The install of the staged tree: the root package's dependencies and those of the workspaces copied whole, nothing else. The other workspaces are the screens (apps/app, ui), built into the web
 * export before this: installing theirs too put React Native and its compiler, about 190 MB, into every desktop app.
 */
export const loadedWorkspaces = (workspaces: string[], copyDirs: string[]): string[] => workspaces.filter((w) => copyDirs.some((d) => w === d || w.startsWith(`${d}/`)));
export function installArgs(loaded: string[]): string[] {
  return ["ci", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts", "--include-workspace-root", ...loaded.map((w) => `--workspace=${w}`)];
}

/**
 * npm installs the peer dependencies of a workspace it was not asked for (React Native, through ui), so what stays is what the copied workspaces can reach: from each one's package.json through
 * dependencies, optional dependencies and required peers, found as Node finds them. Every other installed package is removed. Returns the removed paths.
 */
export function dropUnreached(runtime: string, starts: string[]): string[] {
  const reached = new Set<string>();
  const queue = ["", ...starts].map((d) => path.join(fs.realpathSync(runtime), d));
  const find = (from: string, name: string): string | null => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const at = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(at, "package.json"))) return at;
      if (dir === path.dirname(dir) || dir === queue[0]) return null;
    }
  };
  for (let i = 0; i < queue.length; i++) {
    const file = path.join(queue[i]!, "package.json");
    if (!fs.existsSync(file)) continue;
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, unknown> | undefined>;
    const peers = Object.keys(j["peerDependencies"] ?? {}).filter((n) => !(j["peerDependenciesMeta"]?.[n] as { optional?: boolean } | undefined)?.optional);
    for (const name of [...Object.keys(j["dependencies"] ?? {}), ...Object.keys(j["optionalDependencies"] ?? {}), ...peers]) {
      const at = find(queue[i]!, name);
      if (!at || reached.has(at)) continue;
      reached.add(at);
      queue.push(at);
      // a workspace is a link: what it needs is looked for from where it really is
      const real = fs.realpathSync(at);
      if (real !== at) queue.push(real);
    }
  }
  const removed: string[] = [];
  const sweep = (modules: string): void => {
    if (!fs.existsSync(modules)) return;
    for (const name of fs.readdirSync(modules)) {
      if (name.startsWith(".")) continue;
      const names = name.startsWith("@") ? fs.readdirSync(path.join(modules, name)).map((n) => `${name}/${n}`) : [name];
      for (const n of names) {
        const at = path.join(modules, n);
        if (reached.has(at)) sweep(path.join(at, "node_modules"));
        else {
          fs.rmSync(at, { recursive: true, force: true });
          removed.push(path.relative(queue[0]!, at));
        }
      }
      if (name.startsWith("@") && fs.readdirSync(path.join(modules, name)).length === 0) fs.rmdirSync(path.join(modules, name));
    }
  };
  for (const d of ["", ...starts]) sweep(path.join(queue[0]!, d, "node_modules"));
  // .bin holds links to the commands of packages, some now gone
  const bin = path.join(queue[0]!, "node_modules", ".bin");
  if (fs.existsSync(bin)) for (const n of fs.readdirSync(bin)) if (!fs.existsSync(path.join(bin, n))) fs.rmSync(path.join(bin, n), { force: true });
  return removed;
}

/** The Rust target triple of this machine, as Tauri names external binaries. */
export function hostTriple(): string {
  const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const m = /^host:\s*(\S+)$/m.exec(out);
  if (!m) throw new Error("rustc -vV printed no host triple");
  return m[1];
}

export function binaryName(triple: string): string {
  return `vyred-${triple}${triple.includes("windows") ? ".exe" : ""}`;
}

function copyTree(src: string, dst: string, rel: string): void {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (SKIP.test(r)) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyTree(from, to, r);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

/**
 * The Vyre for Chrome extension, as the desktop app hands it to a person who clicks "Install Vyre for Chrome": a folder Chrome can load unpacked, with the app's version in its manifest.
 * It sits beside the daemon's program in the bundle (runtime/chrome-extension) and is copied to the person's app folder at install time (src/chrome.rs).
 */
export function stageChromeExtension(runtime: string, release: string): string {
  const dest = path.join(runtime, "chrome-extension");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  copyTree(path.join(REPO, "apps", "chrome"), dest, "");
  fs.rmSync(path.join(dest, "package.json"), { force: true });
  fs.writeFileSync(
    path.join(dest, "manifest.json"),
    withReleaseVersion(fs.readFileSync(path.join(REPO, "apps", "chrome", "manifest.json"), "utf8"), release),
  );
  return dest;
}

/**
 * The app's web export (apps/app/dist, `npm run web` before this), beside the daemon's program: a Team Space this Mac serves (Run this Mac as the Space server) hands it to a browser that opens its
 * address or an invite link (host/src/routes/app-files.ts finds it at runtime/apps/app/dist). The desktop window itself loads its own embedded copy. Nothing is staged when there is no export.
 */
export function stageAppWeb(runtime: string, from: string = path.join(REPO, "apps", "app", "dist")): string | null {
  if (!fs.existsSync(path.join(from, "index.html"))) return null;
  const dest = path.join(runtime, "apps", "app", "dist");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(from, dest, { recursive: true });
  return dest;
}

/**
 * The app carries its own copy of the server (a Personal Space, or this Mac as the Space server), so a release build of it must
 * hold Vyre's license key and address like the server image does. A developer's build has neither and is left as it is; a release
 * (VYRE_LICENSE_REQUIRED=1), or one with only half of them, stops.
 */
export function stampLicense(runtime: string, env: Readonly<Record<string, string | undefined>>): boolean {
  const key = env["VYRE_LICENSE_PUBKEY"] || undefined;
  const url = env["VYRE_LICENSE_URL"] || undefined;
  if (env["VYRE_LICENSE_REQUIRED"] !== "1" && key === undefined && url === undefined) return false;
  const file = path.join(runtime, "kernel", "src", "license", "build.ts");
  fs.writeFileSync(file, stampBuild(fs.readFileSync(file, "utf8"), key, url));
  return true;
}

/** The program's own files into the staged folder: the root files, the copied workspaces and the single files. */
export function copyProgram(runtime: string, p: StagePlan): void {
  for (const f of p.rootFiles) fs.copyFileSync(path.join(REPO, f), path.join(runtime, f));
  for (const d of p.copyDirs) {
    fs.mkdirSync(path.join(runtime, d), { recursive: true });
    copyTree(path.join(REPO, d), path.join(runtime, d), d);
  }
  for (const f of p.files) {
    fs.mkdirSync(path.dirname(path.join(runtime, f)), { recursive: true });
    fs.copyFileSync(path.join(REPO, f), path.join(runtime, f));
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  const out = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : HERE;
  const dry = args.includes("--dry-run");
  const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { workspaces: string[] };
  const expanded: string[] = [];
  for (const w of rootPkg.workspaces) {
    if (w.endsWith("/*")) {
      const base = w.slice(0, -2);
      for (const e of fs.existsSync(path.join(REPO, base))
        ? fs.readdirSync(path.join(REPO, base), { withFileTypes: true })
        : []) {
        if (e.isDirectory() && fs.existsSync(path.join(REPO, base, e.name, "package.json")))
          expanded.push(`${base}/${e.name}`);
      }
    } else expanded.push(w);
  }
  const p = plan(expanded, (rel) => fs.existsSync(path.join(REPO, rel)));
  if (dry) {
    process.stdout.write(`${JSON.stringify(p, null, 2)}\n`);
    return;
  }
  const runtime = path.join(out, "runtime");
  fs.rmSync(runtime, { recursive: true, force: true });
  fs.mkdirSync(runtime, { recursive: true });
  copyProgram(runtime, p);
  for (const d of p.packageOnly) {
    fs.mkdirSync(path.join(runtime, d), { recursive: true });
    fs.copyFileSync(path.join(REPO, d, "package.json"), path.join(runtime, d, "package.json"));
  }
  if (stampLicense(runtime, process.env)) process.stdout.write("stamped the license key and address into the staged server\n");
  const loaded = loadedWorkspaces(expanded, p.copyDirs);
  execFileSync("npm", installArgs(loaded), {
    cwd: runtime,
    stdio: "inherit",
    shell: os.platform() === "win32",
  });
  dropUnreached(runtime, loaded);
  const shell = JSON.parse(fs.readFileSync(path.join(HERE, "tauri.conf.json"), "utf8")) as { version: string };
  stageChromeExtension(runtime, shell.version);
  if (!stageAppWeb(runtime))
    process.stdout.write(
      "no web export at apps/app/dist: a Space this Mac serves will not hand the app to a browser (run npm run web first)\n",
    );
  const bin = path.join(out, "binaries");
  fs.mkdirSync(bin, { recursive: true });
  const target = path.join(bin, binaryName(hostTriple()));
  fs.copyFileSync(process.execPath, target);
  fs.chmodSync(target, 0o755);
  process.stdout.write(`staged ${runtime} and ${target}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
