// Builds the harness page: every ui/src/v2/<mod>/ that has an index.ts becomes a surface in a generated entry, bundled with esbuild into one script and one stylesheet.
// Nothing needs registering for a surface to show here, so a lane can take pictures from its own worktree before its surface is in registry.ts.
//   import { build } from "./build.ts";  const { html } = await build({ repo });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild, type Plugin } from "esbuild";
import postcss from "postcss";
import { corners } from "../corner.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V2 = path.resolve(HERE, "..");
const SKIP = new Set(["provider", "harness"]);

export interface FoundSurface {
  name: string;
  dir: string;
  css: boolean;
  sample: boolean;
  live: boolean;
}

/** A surface folder has an index.ts that exports `mount` (faces/ is a library of drawing code, not a surface). */
function isSurface(index: string): boolean {
  return (
    fs.existsSync(index) &&
    /export\s+(?:async\s+)?function\s+mount\b|export\s*\{[^}]*\bmount\b/.test(fs.readFileSync(index, "utf8"))
  );
}

export function discover(v2: string = V2): FoundSurface[] {
  // the harness's own demo surface (a template and a test subject) is found beside the real ones
  const dirs = fs
    .readdirSync(v2, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !SKIP.has(d.name) && isSurface(path.join(v2, d.name, "index.ts")))
    .map((d) => ({ name: d.name, dir: path.join(v2, d.name) }));
  dirs.push({ name: "demo", dir: path.join(HERE, "demo") });
  return dirs.map(({ name, dir }) => {
    const has = (f: string): boolean => fs.existsSync(path.join(dir, f));
    return { name, dir, css: has(`${name}.css`), sample: has("sample.ts"), live: has("live.ts") };
  });
}

/** The app's own style step (apps/app/postcss.config.mjs), so a picture shows the corners the app has. */
const cornersIn: Plugin = {
  name: "corners",
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, (a) => ({
      contents: postcss([corners]).process(fs.readFileSync(a.path, "utf8"), { from: undefined }).css,
      loader: "css",
      resolveDir: path.dirname(a.path),
    }));
  },
};

const asCommand = Boolean(process.argv[1]) && path.resolve(process.argv[1] as string) === fileURLToPath(import.meta.url);

// A folder of this process's own. One shared under node_modules (which the copies of the code link to) let a test run another copy's page.
function ownFolder(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "v2-harness-" + process.pid + "-"));
  if (!asCommand) process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true })); // run by hand, the page stays to be opened
  return dir;
}

export async function build({ out }: { out?: string } = {}): Promise<{ html: string; surfaces: string[]; ms: number }> {
  const repo = path.resolve(V2, "../../..");
  const cache = out ?? ownFolder();
  fs.mkdirSync(cache, { recursive: true });
  const found = discover();
  const lines = [
    `import { boot, createRegistry } from ${JSON.stringify(path.join(HERE, "harness.ts"))};`,
    "const r = createRegistry();",
  ];
  for (const s of found) {
    const p = (f: string): string => JSON.stringify(path.join(s.dir, f));
    const parts = [`load: () => import(${p("index.ts")})`];
    if (s.css) parts.push(`css: () => import(${p(s.name + ".css")})`);
    if (s.sample) parts.push(`sample: () => import(${p("sample.ts")})`);
    if (s.live) parts.push(`live: () => import(${p("live.ts")})`);
    lines.push(`r.add(${JSON.stringify(s.name)}, ${JSON.stringify(s.name)}, { ${parts.join(", ")} });`);
  }
  lines.push("void boot(r);");
  lines.unshift(`import ${JSON.stringify(path.join(V2, "tokens.css"))};`, `import ${JSON.stringify(path.join(V2, "file-chips.css"))};`, `import ${JSON.stringify(path.join(V2, "key-who.css"))};`, `import ${JSON.stringify(path.join(V2, "copy-context.css"))};`, `import ${JSON.stringify(path.join(V2, "at-list.css"))};`);
  const entry = path.join(cache, "entry.ts");
  fs.writeFileSync(entry, lines.join("\n") + "\n");
  const t0 = process.hrtime.bigint();
  await esbuild({
    entryPoints: [entry],
    outfile: path.join(cache, "harness.js"),
    bundle: true,
    format: "iife",
    target: "es2022",
    sourcemap: "inline",
    logLevel: "warning",
    loader: { ".css": "css" },
    plugins: [cornersIn],
    absWorkingDir: repo,
  });
  const html = path.join(cache, "index.html");
  fs.writeFileSync(
    html,
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="harness.css"></head><body><script src="harness.js"></script></body></html>\n`,
  );
  return { html, surfaces: found.map((s) => s.name), ms: Number((process.hrtime.bigint() - t0) / 1000000n) };
}

if (asCommand) {
  const r = await build();
  console.log(`built ${r.html} in ${r.ms} ms; surfaces: ${r.surfaces.join(", ") || "none"}`);
}
