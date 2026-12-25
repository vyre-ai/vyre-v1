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

/** Workspaces the device daemon loads, and docs/frozen, whose agent-tools.md the MCP and engine modules read at start (a daemon with the Space role cannot start its gateway without it). Every other workspace keeps only its package.json so `npm ci` can resolve the lockfile. */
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
export const ROOT_FILES = [
  "package.json",
  "package-lock.json",
  "tsconfig.base.json",
  "LICENSE",
  "NOTICE",
  "LICENSE-APACHE",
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
    files: [...STAGE_FILES].filter((f) => exists(f)),
  };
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

/** Installed packages the staged server never loads, whose paths are too long for Windows: the installer builder stops past 260 characters. React Native's C++ sources are only for building a phone app. */
export const UNUSED_PACKAGE_DIRS = ["node_modules/react-native/ReactCommon"] as const;

export function pruneRuntime(runtime: string): void {
  for (const d of UNUSED_PACKAGE_DIRS) fs.rmSync(path.join(runtime, d), { recursive: true, force: true });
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
  for (const f of p.rootFiles) fs.copyFileSync(path.join(REPO, f), path.join(runtime, f));
  for (const d of p.copyDirs) {
    fs.mkdirSync(path.join(runtime, d), { recursive: true });
    copyTree(path.join(REPO, d), path.join(runtime, d), d);
  }
  for (const f of p.files) {
    fs.mkdirSync(path.dirname(path.join(runtime, f)), { recursive: true });
    fs.copyFileSync(path.join(REPO, f), path.join(runtime, f));
  }
  for (const d of p.packageOnly) {
    fs.mkdirSync(path.join(runtime, d), { recursive: true });
    fs.copyFileSync(path.join(REPO, d, "package.json"), path.join(runtime, d, "package.json"));
  }
  if (stampLicense(runtime, process.env))
    process.stdout.write("stamped the license key and address into the staged server\n");
  execFileSync("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts"], {
    cwd: runtime,
    stdio: "inherit",
    shell: os.platform() === "win32",
  });
  pruneRuntime(runtime);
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
