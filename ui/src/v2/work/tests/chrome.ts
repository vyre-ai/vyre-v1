// The headless Chromium the Work tests run in: CHROME_BIN, else the newest one Playwright has on this machine.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function chromePath(fallback: string): string {
  if (process.env["CHROME_BIN"]) return process.env["CHROME_BIN"];
  const root = process.env["PLAYWRIGHT_BROWSERS_PATH"] || join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(root)) return fallback;
  for (const d of readdirSync(root).filter((x) => x.startsWith("chromium_headless_shell"))) {
    const exe = join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
    if (existsSync(exe)) return exe;
  }
  return fallback;
}
