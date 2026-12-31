// Runs the shell in a real browser for tests and pictures: bundles it with esbuild, serves one page, drives it with playwright.
// Used by shell.test.ts and shoot.ts. Needs the repository's node_modules (esbuild, playwright-core) and a Chromium; tests skip when there is none.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../../..");
const req = createRequire(path.join(repo, "package.json"));

export interface Harness {
  page: import("playwright-core").Page;
  errors: string[];
  close(): Promise<void>;
}

let bundle: string | null = null;
async function build(): Promise<string> {
  if (bundle) return bundle;
  const esbuild = req("esbuild") as typeof import("esbuild");
  const r = await esbuild.build({ entryPoints: [path.join(here, "harness-entry.ts")], bundle: true, format: "iife", write: false, target: "es2022", logLevel: "silent" });
  bundle = r.outputFiles[0]?.text ?? "";
  return bundle;
}

/** One browser per process: a page per test is cheap, a launch is not (the runner stops a file at 30 s). */
let shared: Promise<import("playwright-core").Browser> | null = null;
const browser = () => {
  const { chromium } = req("playwright-core") as typeof import("playwright-core");
  return (shared ??= chromium.launch({ args: ["--no-sandbox"] }));
};
export async function closeBrowser(): Promise<void> {
  if (!shared) return;
  const b = await shared.catch(() => null);
  shared = null;
  await b?.close();
}
export async function haveBrowser(): Promise<boolean> {
  try {
    await browser();
    return true;
  } catch {
    shared = null;
    return false;
  }
}

export interface Opts {
  theme?: "light" | "dark";
  width?: number;
  height?: number;
  /** Per-project changes to the sample, by project id. */
  patch?: Record<string, Record<string, unknown>>;
  /** Overrides for the top line numbers. */
  counts?: Record<string, number>;
  /** A place the host asks for at the start (a pasted link). */
  place?: string;
  /** What the spend log says per project, in micros. */
  spend?: Record<string, number>;
  /** Answers for whole queries, by name (replaces the sample for that name). */
  reads?: Record<string, unknown>;
  /** Actions that fail, by name (the sentence is "The server said no."). */
  fail?: string[];
  /** Extra script run after the shell is mounted. */
  start?: string;
}

export async function open(o: Opts = {}): Promise<Harness> {
  const page = await (await browser()).newPage({ viewport: { width: o.width ?? 1280, height: o.height ?? 800 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const read = (rel: string): string => fs.readFileSync(path.join(here, rel), "utf8");
  const css = read("../../tokens.css") + read("../../faces/faces.css") + read("../../file-chips.css") + read("../../at-list.css") + read("../shell.css") + read("../tile.css") + read("../../begin.css") + read("../../ideas.css") + read("../../files/files.css") + read("../../files/preview.css") + read("../../composer.css") + read("../../notice.css");
  const js = await build();
  const theme = o.theme ?? "dark";
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}${css}</style></head><body><div id="app" class="v2" data-theme="${theme}" style="height:100vh"></div><script>${js.replace(/<\/script/g, "<\\/script")}</script><script>window.__shell = window.vyreShell.start(document.getElementById("app"), ${JSON.stringify(theme)}, ${JSON.stringify(o.patch ?? {}).replace(/</g, "\\u003c")}, ${JSON.stringify(o.counts ?? {})}, ${JSON.stringify(o.place ?? null)} ?? undefined, ${JSON.stringify(o.spend ?? null)} ?? undefined, ${JSON.stringify(o.reads ?? null)} ?? undefined, ${JSON.stringify(o.fail ?? null)} ?? undefined);${o.start ?? ""}</script></body></html>`;
  await page.setContent(html);
  await page.waitForSelector(".v2-shell .x7-wall, .v2-shell .sg-top");
  await page.waitForTimeout(60);
  return { page, errors, close: () => page.close() };
}
