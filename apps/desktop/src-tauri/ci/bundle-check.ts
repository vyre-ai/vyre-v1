// Run by the PACKAGED Node (Vyre.app/Contents/MacOS/vyred) against the app's bundled runtime, in the desktop job (macOS): the pieces a Personal Space needs to run an agent are in the bundle, and the
// bundled Node starts under the exact Seatbelt profile the bundled sandbox code builds. Usage: vyred bundle-check.ts <Resources/runtime>
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const runtime = path.resolve(process.argv[2] ?? "");
const need = [
  "host/src/daemon/main.ts",
  "host/src/daemon/run.ts",
  "host/src/daemon/warm-cache.ts",
  "host/src/daemon/compile-cache.ts",
  "host/src/daemon/slice-import.ts",
  "sandbox/src/seatbelt.ts",
  "sandbox/src/index.ts",
  "modules/engine/sandbox.ts",
  "modules/engine/sandbox-default.ts",
  "modules/engine/mcp-bridge.ts",
  "modules/engine/session.ts",
  "agent/src/drivers/cli/launcher.ts",
  "agent/src/drivers/cli/claude.ts",
  "agent/src/drivers/cli/codex.ts",
  "docs/frozen/agent-tools.md",
  "perf/budgets.json",
  "images/agent-computer/seccomp.json",
  "package.json",
  "node_modules",
];
const missing = need.filter((f) => !fs.existsSync(path.join(runtime, f)));
if (missing.length) {
  console.error(`missing from the bundle: ${missing.join(", ")}`);
  process.exit(1);
}
// every package the server's parts declare loads from the bundle: the install keeps only what they reach (stage-runtime.ts dropUnreached)
const declared = [".", ...fs.readdirSync(path.join(runtime, "modules")).map((m) => `modules/${m}`), "client", "sync"]
  .map((d) => path.join(runtime, d, "package.json"))
  .filter((f) => fs.existsSync(f));
for (const file of declared)
  for (const name of Object.keys((JSON.parse(fs.readFileSync(file, "utf8")) as { dependencies?: Record<string, string> }).dependencies ?? {})) {
    if (name.startsWith("@vyre/")) continue;
    let at = path.dirname(file);
    while (!fs.existsSync(path.join(at, "node_modules", name)) && at.startsWith(runtime)) at = path.dirname(at);
    if (!fs.existsSync(path.join(at, "node_modules", name, "package.json"))) {
      process.stderr.write(`${path.relative(runtime, file)} needs ${name}, which is not in the bundle` + "\n");
      process.exit(1);
    }
  }
// every program file of the server loads in the bundle: a package or a file the smaller app left behind would otherwise show only when a screen (or the television) first asks for it. Only "not found" fails
// here; a file that wants a setting or a process of its own may throw anything else.
const notRun = /-assets\/|\/(warm-cache|compile-cache|slice-import|main|cli|run)\.ts$|\/bin\/|(-|\/)worker\.(ts|mjs)$|shim\.(ts|mjs)$|^manifest\/gen\/scaffold\/|^modules\/mail\/handlers\/extra\/kit\.ts$/;
const program = (dir: string): string[] =>
  fs.readdirSync(path.join(runtime, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.name === "node_modules") return [];
    return e.isDirectory() ? program(rel) : /\.(ts|mjs)$/.test(rel) && !rel.endsWith(".d.ts") && !notRun.test(rel) ? [rel] : [];
  });
const files = ["host", "lib", "kernel", "agent", "sandbox", "sync", "client", "modules", "connectors", "manifest", "contracts"].filter((d) => fs.existsSync(path.join(runtime, d))).flatMap(program);
let loading = "";
process.on("exit", () => {
  if (loading) {
    process.stderr.write(`loading ${loading} ended the check before it finished` + "\n");
    process.exitCode = 1;
  }
});
const unfound: string[] = [];
for (const rel of files) {
  loading = rel;
  try {
    await import(pathToFileURL(path.join(runtime, rel)).href);
  } catch (e) {
    if (/^(ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)$/.test(String((e as { code?: string }).code))) unfound.push(`${rel}: ${(e as Error).message.split("\n")[0]}`);
  }
}
loading = "";
// the television's page, file by file as host/src/routes/tv.ts serves it
const { FILES: tv } = (await import(pathToFileURL(path.join(runtime, "host/src/routes/tv.ts")).href)) as { FILES: string[] };
for (const rel of tv)
  try {
    const text = fs.readFileSync(path.join(runtime, rel), "utf8");
    if (rel.endsWith(".ts")) stripTypeScriptTypes(text);
  } catch (e) {
    unfound.push(`TV page ${rel}: ${(e as Error).message.split("\n")[0]}`);
  }
if (unfound.length) {
  process.stderr.write(`the bundle is missing something the server loads:\n${unfound.join("\n")}` + "\n");
  process.exit(1);
}
process.stdout.write(`bundle ok: ${files.length} server files load and the TV page's ${tv.length} files are there` + "\n");
if (process.platform !== "darwin") {
  console.error(`the bundled Node reports ${process.platform}, not darwin`);
  process.exit(1);
}
if (!fs.existsSync("/usr/bin/sandbox-exec")) {
  console.error("/usr/bin/sandbox-exec is missing on this Mac");
  process.exit(1);
}

const work = fs.realpathSync(
  fs.mkdtempSync(path.join(fs.realpathSync(process.env["RUNNER_TEMP"] ?? "/tmp"), "vyre-bundle-check-")),
);
try {
  const { seatbeltProfile } = (await import(pathToFileURL(path.join(runtime, "sandbox/src/seatbelt.ts")).href)) as {
    seatbeltProfile(c: unknown, o: unknown): string;
  };
  const profile = seatbeltProfile(
    { mounts: [{ host: work, guest: "/work/x", mode: "rw" }], scratch: work },
    { proxyPort: 9, programRead: [path.dirname(path.dirname(process.execPath))] },
  );
  const run = (script: string) =>
    spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "--", process.execPath, "-e", script], {
      cwd: work,
      encoding: "utf8",
    });
  const up = run("console.log('up', process.platform)");
  if (up.signal !== null || up.status !== 0 || !/^up darwin/.test(up.stdout)) {
    console.error(
      `the bundled Node did not start under the profile: status ${String(up.status)} signal ${String(up.signal)} ${up.stderr}`,
    );
    process.exit(1);
  }
  const outside = path.join(path.dirname(work), `outside-${process.pid}.txt`);
  const w = run(
    `try { require('node:fs').writeFileSync(${JSON.stringify(outside)}, 'x'); console.log('WROTE'); } catch (e) { console.log(e.code); }`,
  );
  if (w.stdout.trim() !== "EPERM" || fs.existsSync(outside)) {
    console.error(`a write outside the work folder was not refused: ${w.stdout} ${w.stderr}`);
    process.exit(1);
  }
  console.log(
    `bundle ok: ${need.length} paths present, the bundled Node (${process.version}) runs under Seatbelt and a write outside the work folder is refused`,
  );
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
