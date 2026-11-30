// The server loads its code a file at a time (host/src/daemon/slice-import.ts), but files that import each other in a ring (a cycle) can only be loaded together: the first import of any of them reads,
// strips, compiles and links the whole ring in one stretch with no turn of the event loop. The engine module's ring was 22 files and 516 KB, 145 to 190 ms in one piece (29 Nov, the real-server guard,
// "boot, before listen"). No ring of the files the server loads may be larger than LIMIT files.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importsOf } from "../src/daemon/slice-import.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LIMIT = 12;

/** The largest ring (strongly connected group) of the files reachable from `entry`, as its member files. */
function largestRing(entry: string): string[] {
  const graph = new Map<string, string[]>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (graph.has(f)) continue;
    const deps = [...new Set(importsOf(f))];
    graph.set(f, deps);
    for (const d of deps) if (!graph.has(d)) stack.push(d);
  }
  let idx = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const on = new Set<string>();
  const open: string[] = [];
  let best: string[] = [];
  const visit = (v: string): void => {
    index.set(v, idx);
    low.set(v, idx);
    idx++;
    open.push(v);
    on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!graph.has(w)) continue;
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const ring: string[] = [];
      let w: string;
      do {
        w = open.pop()!;
        on.delete(w);
        ring.push(w);
      } while (w !== v);
      if (ring.length > best.length) best = ring;
    }
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return best;
}

test(`no ring of files the server loads is larger than ${LIMIT} files (a ring is loaded in one stretch)`, () => {
  const entries = [path.join(ROOT, "host/src/daemon/run.ts")];
  for (const m of fs.readdirSync(path.join(ROOT, "modules"))) {
    const impl = path.join(ROOT, "modules", m, "impl.ts");
    if (fs.existsSync(impl)) entries.push(impl);
  }
  const worst = entries.map((e) => ({ e, ring: largestRing(e) })).sort((a, b) => b.ring.length - a.ring.length)[0]!;
  assert.ok(
    worst.ring.length <= LIMIT,
    `${path.relative(ROOT, worst.e)} loads a ring of ${worst.ring.length} files in one piece: ${worst.ring.map((f) => path.relative(ROOT, f)).join(", ")}`,
  );
});
