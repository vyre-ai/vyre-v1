// The harness page with somewhere to keep unsent words, as the app gives it (V2Host.tsx), so a test can reload it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { build } from "./build.ts";

const V2 = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let html: Promise<string> | null = null;
let browser: Promise<Browser> | null = null;

async function page(): Promise<string> {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "v2-kept-"));
  process.once("exit", () => fs.rmSync(out, { recursive: true, force: true }));
  const built = await build({ out });
  const entry = path.join(out, "entry.ts");
  const code = fs.readFileSync(entry, "utf8").replace("void boot(r);", "keepDraftsIn(window.localStorage);\nvoid boot(r);");
  fs.writeFileSync(entry, `import { keepDraftsIn } from ${JSON.stringify(path.join(V2, "kept-words.ts"))};\n${code}`);
  await esbuild({ entryPoints: [entry], outfile: path.join(out, "harness.js"), bundle: true, format: "iife", target: "es2022", logLevel: "warning", loader: { ".css": "css" }, absWorkingDir: path.resolve(V2, "../../..") });
  return built.html;
}

export interface KeptPage {
  page: Page;
  /** Load the page again: everything in memory is gone, what was kept is not. */
  reload(): Promise<void>;
  errors: string[];
  close(): Promise<void>;
}

export async function openKept(mod: string, q: Record<string, string> = {}): Promise<KeptPage> {
  html ??= page();
  browser ??= import("playwright-core").then((pw) => pw.chromium.launch({ args: ["--no-sandbox"] }));
  const url = `file://${await html}?${new URLSearchParams({ mod, clock: "frozen", now: "2026-12-17T09:00:00Z", ...q })}`;
  const context = await (await browser).newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.route(/^(?!file:)/, (r) => r.abort());
  const p = await context.newPage();
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const ready = async (): Promise<void> => void (await p.waitForFunction("window.__v2 && window.__v2.ready === true", null, { timeout: 15000 }));
  await p.goto(url);
  await ready();
  return {
    page: p,
    errors,
    reload: async () => {
      await p.reload();
      await ready();
    },
    close: () => context.close(),
  };
}

export async function closeKept(): Promise<void> {
  const b = browser;
  browser = null;
  if (b) await (await b).close();
}
