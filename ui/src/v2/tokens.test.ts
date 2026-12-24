// Every var(--x) under ui/src/v2 and apps/app/src/v2 has a definition: in tokens.css, declared in the same surface folder (a component's own variable), or an app token. Cannot drift.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOKEN_NAMES, typeTokens } from "../tokens/skins.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");
const names = (src: string, re: RegExp): string[] => [...src.matchAll(re)].map((m) => m[1]!);

function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const f = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === "node_modules" ? [] : files(f);
    return /\.(css|ts|tsx)$/.test(d.name) && !/\.test\./.test(d.name) ? [f] : [];
  });
}

test("every var(--x) in a v2 file is defined", () => {
  const tokens = new Set(names(fs.readFileSync(path.join(HERE, "tokens.css"), "utf8"), /(--[a-z0-9-]+)\s*:/g));
  const app = new Set<string>([...TOKEN_NAMES, ...Object.keys(typeTokens)]);
  const missing: string[] = [];
  for (const root of [HERE, path.join(REPO, "apps/app/src/v2")]) {
    const all = files(root);
    for (const f of all) {
      const used = names(fs.readFileSync(f, "utf8"), /var\(\s*(--[a-z0-9-]+)/g);
      if (!used.length) continue;
      // a surface's own variables: declared in any file of its folder (a css rule, an inline style, setProperty)
      const dir = path.dirname(f);
      const top = root === HERE ? path.join(HERE, path.relative(HERE, dir).split(path.sep)[0] ?? "") : root;
      const local = new Set(
        files(top).flatMap((g) => names(fs.readFileSync(g, "utf8"), /["'`\s;{(](--[a-z0-9-]+)\s*["'`]?\s*[:,]/g)),
      );
      for (const n of new Set(used))
        if (!tokens.has(n) && !app.has(n) && !local.has(n)) missing.push(`${path.relative(REPO, f)} ${n}`);
    }
  }
  assert.deepEqual(missing, [], "a var(--x) with no definition: add it to ui/src/v2/tokens.css");
});

test("light and dark define the same tokens", () => {
  const css = fs.readFileSync(path.join(HERE, "tokens.css"), "utf8");
  const block = (start: string): string => css.slice(css.indexOf(start), css.indexOf("}", css.indexOf(start)));
  const light = new Set(
    names(
      block(".v2 {"),
      /(--(?:ink4|field|glass|glass-line|glass-sh|amber-bg|amber-line|bar|ink|ink2|ink3|floor|main)):/g,
    ),
  );
  const dark = new Set(
    names(
      block('.v2[data-theme="dark"] {'),
      /(--(?:ink4|field|glass|glass-line|glass-sh|amber-bg|amber-line|bar|ink|ink2|ink3|floor|main)):/g,
    ),
  );
  assert.deepEqual([...light].sort(), [...dark].sort());
});

test("no custom property is set to itself: that makes it empty, and text takes the background's colour", () => {
  const bad: string[] = [];
  for (const f of files(HERE))
    for (const m of fs.readFileSync(f, "utf8").matchAll(/(--[a-z0-9-]+)\s*:\s*var\(\s*\1\s*[,)]/g))
      bad.push(`${path.relative(REPO, f)} ${m[1]}`);
  assert.deepEqual(bad, []);
});
