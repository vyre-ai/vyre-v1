// Shared by the warm-up tests (warm-cache*.test.ts): each is its own file because every run of the warm-up imports the whole daemon on a cold compile cache, and a file holds the 30 s cap alone.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const WARM = fileURLToPath(new URL("../src/daemon/warm-cache.ts", import.meta.url));
export const walk = (dir: string, base = dir): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))],
    );

export const runWarm = (env: Record<string, string>, cwd: string): Promise<number | null> =>
  new Promise((resolve, reject) => {
    // the test runner shares one compile cache between files; a real start has none, and these check which folder the server picks
    const all: NodeJS.ProcessEnv = { ...process.env, ...env };
    delete all["NODE_COMPILE_CACHE"];
    const child = spawn(process.execPath, [...process.execArgv, WARM], { cwd, stdio: "ignore", env: all });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("the standalone warm-up did not end by itself within 90 s"));
    }, 90_000);
    child.once("exit", (c) => {
      clearTimeout(timer);
      resolve(c);
    });
    child.once("error", reject);
  });
