// `vyred`'s start (the entry point is main.ts, which turns the compile cache on and then imports this file): node host/src/daemon/main.ts --role space --data-dir D [--space spc_x] [--port 8420] [--host 127.0.0.1]
// The installer's launchd and systemd units, the Tauri sidecar and `vyre server start` all run this file. SIGTERM, SIGINT and Windows SIGBREAK stop it cleanly.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { appGone, endLeftBehind, takeAppPid } from "./app-server.ts";
import { bootReport } from "./boot-timing.ts";
import { CaddyAdmin, CaddyRouter } from "../caddy/index.ts";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import type { DaemonConfig } from "./config.ts";
import { endChild } from "./end-child.ts";
import { endSurely } from "./end-surely.ts";
import { startDaemon } from "./daemon.ts";
import { cacheVersion } from "./compile-cache.ts";
import {
  DAMAGED_EXIT,
  damagedDatabase,
  damagedLine,
  hold,
  isCorruption,
  markDamaged,
  stillDamaged,
} from "./damaged-db.ts";
import type { Daemon } from "./daemon.ts";

// a server image says its version in VYRE_VERSION; the desktop app says its own in VYRE_CACHE_VERSION only, because VYRE_VERSION would also pick the server's images
const version = cacheVersion();

/** `vyred --role compute --server <address> --join <code>`: a guest computer for a Space (host/src/compute/node.ts). It holds no Space of its own. */
async function runCompute(config: DaemonConfig): Promise<number> {
  let host: unknown;
  let cli: { spawn(spec: unknown): Promise<never> } | undefined;
  let workspaceDocker: Promise<{ ask: (input: unknown) => Promise<unknown>; close(): Promise<void> }> | undefined;
  /** The runner a Team server runs beside vyred, here in this process on a private socket: the Space's Docker questions for agent workspaces are put to it, so workspaces-policy.ts judges each one. */
  const startWorkspaceDocker = async (dataDir: string): NonNullable<typeof workspaceDocker> => {
    const { startWorkspaceDocker: start } = await import("../compute/docker-ask.ts");
    return start(dataDir, { log: (line) => process.stdout.write(`vyred: workspaces runner: ${line}\n`) });
  };
  const { fileExportsImporter } = await import("../loader.ts");
  const { createComputersHost } = await import("../seams/computers-host.ts");
  const importSeams = (root: string): Promise<unknown> => fileExportsImporter(root)("computers");
  const { runComputeNode } = await import("../compute/node.ts");
  const os = await import("node:os");
  if (!config.server) {
    process.stderr.write("vyred: --role compute needs --server <the Space address>\n");
    return 2;
  }
  const { createReporter } = await import("../machines/reporter.ts");
  const reporter = createReporter({
    dataDir: config.dataDir,
    version,
    runs: () => ({ turns: 0, agentComputers: 0, sites: 0, automations: 0 }),
    engines: () => ["claude_code", "codex"],
    docker: () => dockerUp,
  });
  const { runFix } = await import("./machine-fix.ts");
  const abort = new AbortController();
  process.once("SIGTERM", () => abort.abort());
  process.once("SIGINT", () => abort.abort());
  const docker = async (): Promise<boolean> => {
    // Docker's socket first (no process is started while it answers); the CLI confirms only when it does not
    const { dockerUp: up } = await import("../platform/index.ts");
    return up(4000);
  };
  let dockerUp = await docker();
  const timer = setInterval(() => {
    void docker().then((v) => {
      dockerUp = v;
    });
  }, 60_000);
  timer.unref();
  // a site's custom domain on this machine: Caddy beside this process, as on the Space server
  const router = new CaddyRouter({
    admin: new CaddyAdmin({ baseUrl: process.env["VYRE_CADDY_ADMIN"] ?? "http://127.0.0.1:2019" }),
    space: "node",
    base: process.env["VYRE_CADDY_CA"] === "internal" ? { acme: { ca: "internal" } } : {},
  });
  const nodeEdge = async (
    input: unknown,
    addressOf: (computerId: string) => Promise<string | null>,
  ): Promise<unknown> => {
    const a = (input ?? {}) as { op?: string; computerId?: string; domain?: string; port?: number };
    const domain = String(a.domain);
    if (a.op === "cert") return router.certState(domain);
    if (a.op === "remove") {
      await router.removeRoute(domain);
      return true;
    }
    const address = await addressOf(String(a.computerId));
    if (!address) throw new Error("The computer it runs on is asleep.");
    await router.setRoute({ host: domain, upstream: `${address}:${Number(a.port)}`, auth: null });
    return true;
  };
  try {
    const end = await runComputeNode({
      server: config.server,
      join: config.join,
      dataDir: config.dataDir,
      name: os.hostname(),
      signal: abort.signal,
      now: Date.now,
      fetch: (url, init) => fetch(url, init) as never,
      sleep: (ms, signal) =>
        new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, ms);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              reject(new Error("stopped"));
            },
            { once: true },
          );
        }),
      // what runs the jobs: the agent computers module's own Docker host (the same one a Space binds), reached through its host seam; its home mirror goes back to the Space on each job's token
      makeHost: (link) => {
        const root = fileURLToPath(new URL("../../..", import.meta.url));
        const seams = importSeams(root);
        return {
          async run(kind, input) {
            const s = (await seams) as
              | {
                  buildComputerHost?: (c: unknown) => unknown;
                  nodeRun?: (h: unknown, k: string, i: unknown) => Promise<unknown>;
                }
              | undefined;
            if (!s?.buildComputerHost || !s.nodeRun) throw new Error("this computer has no agent computers module");
            // the Space asks this machine's Docker for an agent workspace: through the runner's own policy, in this process (host/src/compute/docker-ask.ts)
            if (kind === "docker") return (await (workspaceDocker ??= startWorkspaceDocker(config.dataDir))).ask(input);
            if (kind === "edge")
              return nodeEdge(
                input,
                (computerId) => s.nodeRun!(host!, "address", { computerId }) as Promise<string | null>,
              );
            host ??= s.buildComputerHost(
              createComputersHost({
                dataDir: config.dataDir,
                callAs: link.call,
                putBytes: link.put,
                announce: async (m) =>
                  (
                    (await link.call(m.agentId, "made_files", {
                      files: m.files.map((f) => ({ fileId: f.fileId })),
                    })) as { said?: boolean } | undefined
                  )?.said !== false,
                homeIntervalMs: 2_000_000_000,
                log: (level, msg, attrs) =>
                  process.stderr.write(`vyred: ${level} ${msg} ${JSON.stringify(attrs ?? {})}\n`),
              }),
            );
            return s.nodeRun(host, kind, input);
          },
        };
      },
      // a turn the person pinned to this computer: the engine module's own launcher (the CLI in this machine's sandbox), reached through its exports like the agent computers module above
      cliLauncher: {
        async spawn(spec) {
          const root = fileURLToPath(new URL("../../..", import.meta.url));
          const engine = (await fileExportsImporter(root)("engine")) as
            | {
                nodeCliLauncher?: (
                  dataDir: string,
                  deps?: { install?: boolean; log?: (line: string) => void },
                ) => { spawn(spec: unknown): Promise<never> };
              }
            | undefined;
          if (!engine?.nodeCliLauncher)
            throw Object.assign(new Error("this computer has no engine module"), { code: "engine.cli_failed" });
          // an engine this computer lacks (Grok, or any on an older image) is installed into its own engines folder the first time a turn needs it
          cli ??= engine.nodeCliLauncher(config.dataDir, { install: true, log: (line) => process.stdout.write(`vyred: ${line}\n`) });
          return cli.spawn(spec);
        },
      },
      pollMs: Number(process.env["VYRE_POLL_MS"]) || 3_000,
      log: (line) => process.stdout.write(`vyred: ${line}\n`),
      facts: () => ({ os: process.platform, arch: process.arch, docker: dockerUp, version }),
      report: (now) => ({ ...reporter.report({ turns: now.turns }) }) as unknown as Record<string, unknown>,
      fix: (fix, service) =>
        fix === "clear_caches" || fix === "stop_idle" || fix === "restart_service"
          ? runFix(fix, service, { dataDir: config.dataDir, now: Date.now })
          : Promise.reject(new Error("unknown fix")),
    });
    return end === "stopped" ? 0 : end === "declined" ? 3 : 4;
  } catch (e) {
    process.stderr.write(`vyred: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  } finally {
    clearInterval(timer);
    await workspaceDocker
      ?.then((d) => d.close())
      .catch((e: unknown) => process.stderr.write(`vyred: workspaces runner: ${e instanceof Error ? e.message : String(e)}\n`));
  }
}

/** The start. `announce` writes the one line the desktop shell and the supervisors read once the server listens (host/src/daemon/main.ts holds its text). */
export async function run(announce: (d: Daemon) => void): Promise<number> {
  const app = takeAppPid();
  let config: DaemonConfig;
  try {
    config = loadConfig(process.argv.slice(2), process.env, version);
  } catch (e) {
    process.stderr.write(`vyred: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  if (config.roles.includes("compute")) return runCompute(config);
  // before anything in the data folder is read or moved: no server of an earlier app may still work in it
  if (app) await endLeftBehind(config.dataDir, (line) => process.stderr.write(`vyred: ${line}\n`));
  const gone = app ? appGone(app) : undefined;
  // a database an earlier start found damaged, and still damaged: hold (damaged-db.ts) instead of starting, so nothing re-opens it in a restart loop
  const held = stillDamaged(config.dataDir);
  if (held) {
    process.stderr.write(`${held}\n`);
    return hold(held, config.host, config.port, gone);
  }
  let resolveStopped: () => void = () => {};
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });
  let d: Daemon;
  try {
    const guard = process.env["VYRE_LOOP_MONITOR"] ? await import("./loop-monitor.ts") : null;
    d = await startDaemon({
      config,
      onStopped: resolveStopped,
      engineInstall: true,
      ...(guard ? { now: guard.now } : {}),
    });
    guard?.attachLoopMonitor(d);
  } catch (e) {
    // A daemon that could not start ends here, at once and non-zero, with the reason on stderr: the services it had begun (the scheduler, the stores) would otherwise keep the process alive and the
    // shell that started it would wait out its timeout instead of showing this line. A damaged database is named, with the way back (damaged-db.ts), and exits 3. endSurely: it ends even if exiting sticks.
    if (isCorruption(e)) {
      const why = e instanceof Error ? e.message : String(e);
      const name = damagedDatabase(config.dataDir);
      markDamaged(config.dataDir, name, why);
      endSurely(DAMAGED_EXIT, damagedLine(name, why));
      return DAMAGED_EXIT;
    }
    endSurely(1, `vyred: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  announce(d);
  process.stderr.write(`vyred ${bootReport()}\n`);
  // a start with no compile cache fills it for the next one, in a process of its own at the lowest priority (main.ts, warm-cache.ts)
  const warm = process.env["VYRE_COMPILE_CACHE_WARM"];
  let warmer: ChildProcess | undefined;
  if (warm) {
    // one warm-up at a time for a cache folder: a lock file made exclusively (two daemons of one data directory never fill the cache together); one older than five minutes is a warm-up that died, and is taken over
    const lock = path.join(warm, ".warming");
    try {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 5 * 60_000) fs.rmSync(lock, { force: true });
      } catch {
        /* no lock */
      }
      fs.closeSync(fs.openSync(lock, "wx"));
      const child = spawn(
        process.execPath,
        [...process.execArgv, fileURLToPath(new URL("./warm-cache.ts", import.meta.url))],
        {
          // not detached: the warm-up ends with this server (it is killed below when the server stops, and it looks for its parent between its steps), so nothing of it is still writing into the data directory when that is removed
          stdio: "ignore",
          env: { ...process.env, NODE_COMPILE_CACHE: warm, VYRE_COMPILE_CACHE_WARM: "", VYRE_COMPILE_CACHE_LOCK: lock },
        },
      );
      child.once("error", () => fs.rmSync(lock, { force: true }));
      child.unref();
      warmer = child;
    } catch {
      /* the lock is held, or the next start is slow once more */
    }
  }
  if (d.claim) process.stdout.write(`Claim this Space as its owner (one time, valid 24 hours): ${d.claim.url}\n`);
  await Promise.race([
    stopped,
    new Promise<void>((resolve) => {
      let stopping = false;
      const stop = (): void => {
        if (stopping) return;
        stopping = true;
        void d.stop().finally(resolve);
      };
      void gone?.then(stop);
      process.once("SIGTERM", stop);
      process.once("SIGINT", stop);
      // SIGBREAK is Windows' console-control signal; unlike a forced taskkill it lets
      // the daemon remove vyred.json and close its stores before the process exits.
      if (process.platform === "win32") process.once("SIGBREAK", stop);
    }),
  ]);
  // the warm-up of the compile cache ends with the server: a process still writing into the data directory after the stop would keep it from being removed (an update, an uninstall, a test)
  if (warmer) await endChild(warmer, 3_000);
  return 0;
}
