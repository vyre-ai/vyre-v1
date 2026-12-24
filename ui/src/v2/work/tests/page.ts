// Builds the harness page in memory: the surface and its sample provider bundled, the shared tokens and the surface's CSS inlined. The tests drive it in headless Chromium; a picture is a screenshot of it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));

export async function buildPage(): Promise<string> {
  const out = await build({ entryPoints: [join(here, "entry.ts")], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" });
  const js = out.outputFiles[0]!.text.replace(/<\/script/gi, "<\\/script");
  const tokens = readFileSync(join(here, "..", "..", "tokens.css"), "utf8");
  const css = readFileSync(join(here, "..", "work.css"), "utf8") + readFileSync(join(here, "..", "..", "faces", "faces.css"), "utf8");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Work</title><style>html,body{margin:0;height:100%}body{background:#fff;font:15px -apple-system,system-ui,sans-serif}[data-theme=dark] body{background:#212121}#host{height:100%;overflow:auto}${tokens}${css}</style></head><body><script>${js}</script></body></html>`;
}
