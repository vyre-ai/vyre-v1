// An empty state's title is a title: it never ends with a full stop. The component drops one wherever the title came from, and no source file writes one in a literal title.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { States, emptyTitle } from "./index.tsx";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("emptyTitle drops one trailing full stop and nothing else", () => {
  assert.equal(emptyTitle("No sites yet."), "No sites yet");
  assert.equal(emptyTitle("Nothing yet. The helper has not started."), "Nothing yet. The helper has not started");
  assert.equal(emptyTitle("No sites yet"), "No sites yet");
  assert.equal(emptyTitle("Reading agents…"), "Reading agents…");
  assert.equal(emptyTitle("Wait..."), "Wait...");
});

test("an empty state draws its title without a trailing full stop; an offline state keeps its sentence", () => {
  const empty = renderToStaticMarkup(<States kind="empty" title="No messages yet." />);
  assert.ok(empty.includes(">No messages yet<") && !empty.includes("yet."), empty);
  const offline = renderToStaticMarkup(<States kind="offline" title="You are offline." />);
  assert.ok(offline.includes("You are offline."), offline);
});

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name)) out.push(p);
  }
  return out;
}

test("no source writes an empty-state title with a trailing full stop", () => {
  const bad: string[] = [];
  for (const f of [...sources(path.join(ROOT, "apps/app/src")), ...sources(path.join(ROOT, "ui/src"))]) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/<States\b[^>]*?\/>/gs)) {
      if (!/kind=["']empty["']/.test(m[0])) continue;
      for (const t of m[0].matchAll(/["'`]([^"'`\n]*[a-z0-9)”"])\.["'`]/g)) {
        const line = s.slice(0, m.index).split("\n").length;
        if (m[0].includes(`title`) && m[0].indexOf(t[0]) > m[0].indexOf("title"))
          bad.push(`${path.relative(ROOT, f)}:${line} ${t[0]}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
