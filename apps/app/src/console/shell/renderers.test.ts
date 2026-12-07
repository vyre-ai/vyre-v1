// Every Console page the nav lists has something that draws it: the fallback line "is not implemented in this candidate yet" must never be reachable from the nav.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PAGES } from "./nav.ts";
import { SECTIONS, REDIRECTS } from "./sections.ts";

const host = fs.readFileSync(new URL("../../shell/providers/console.tsx", import.meta.url), "utf8");
const shell = fs.readFileSync(new URL("./ConsoleShell.tsx", import.meta.url), "utf8");

const drawn = new Set<string>([
  ...[...host.matchAll(/id === "([a-z-]+)"/g)].map((m) => m[1]!),
  ...[...shell.matchAll(/def\.id === "([a-z-]+)"/g)].map((m) => m[1]!),
  ...[...host.matchAll(/^\s+"?([a-z-]+)"?: ("memlearn"|"people"|"agents"|"memory"|"data"|"apps"|"advanced"),?$/gm)].map(
    (m) => m[1]!,
  ),
]);

test("every page a section tab shows has a renderer", () => {
  const missing: string[] = [];
  for (const s of SECTIONS)
    for (const t of s.tabs)
      for (const v of t.views)
        if (!drawn.has(v.page) && !REDIRECTS[v.page]) missing.push(`${s.id}/${t.label}/${v.page}`);
  assert.deepEqual(missing, [], "a tab view without a renderer shows the not-implemented line");
});

test("every extra page under a tab has a renderer", () => {
  const missing: string[] = [];
  for (const s of SECTIONS)
    for (const t of s.tabs)
      for (const list of Object.values(t.extras ?? {})) for (const id of list) if (!drawn.has(id)) missing.push(id);
  assert.deepEqual(missing, []);
});

test("the page registry has no id a section does not place or redirect", () => {
  const placed = new Set<string>(SECTIONS.flatMap((s) => s.tabs.flatMap((t) => t.views.map((v) => v.page))));
  const extras = new Set<string>(SECTIONS.flatMap((s) => s.tabs.flatMap((t) => Object.values(t.extras ?? {}).flat())));
  const loose = PAGES.filter((p) => !placed.has(p.id) && !extras.has(p.id) && !REDIRECTS[p.id]).map((p) => p.id);
  assert.deepEqual(loose, [], "a registered page nobody can reach");
});
