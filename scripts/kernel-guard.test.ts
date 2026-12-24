// K1's guard: the kernel imports nothing from outside itself except Node built-ins and the two shared base folders it
// already uses (lib, manifest). This rides on scripts/boundaries.ts and scripts/boundaries.json (the one boundary
// mechanism); it adds the kernel's own rule as a test, so a new break fails here by name, and keeps the size line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSources, parseImports } from "./boundaries.ts";
import type { AllowlistFile, BoundariesFile } from "./boundaries.ts";
import { codeLines, measure } from "./kernel-size.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "scripts/boundaries.json"), "utf8")) as BoundariesFile;
const allowlist = JSON.parse(readFileSync(join(ROOT, "scripts/allowlist.json"), "utf8")) as AllowlistFile;

function kernelSources(dir = join(ROOT, "kernel"), out: Record<string, string> = {}): Record<string, string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) kernelSources(p, out);
    else if (/\.(?:m?js|tsx?)$/.test(e.name)) out[p.slice(ROOT.length + 1)] = readFileSync(p, "utf8");
  }
  return out;
}


test("K1 guard: the real kernel has no import break (the baseline is empty)", () => {
  const files = kernelSources();
  assert.ok(Object.keys(files).length > 50, "the kernel tree was read");
  const found = checkSources(files, config, allowlist);
  assert.deepEqual(found, []);
  const baselined = (config.known ?? []).filter((k) => k.file.startsWith("kernel/"));
  assert.deepEqual(baselined, [], "no kernel break is accepted as known; the baseline for K1 is empty");
});

test("K1 guard: product code in kernel/src imports only node built-ins, lib, manifest and itself", () => {
  const bad: string[] = [];
  for (const [file, src] of Object.entries(kernelSources())) {
    if (!file.startsWith("kernel/src/") || /\.test\./.test(file)) continue;
    for (const imp of parseImports(src)) {
      if (imp.spec.startsWith("node:")) continue;
      if (!imp.spec.startsWith(".")) {
        bad.push(`${file}: bare import ${imp.spec}`);
        continue;
      }
      const target = join(dirname(file), imp.spec).replace(/\\/g, "/");
      if (!/^(?:kernel|lib|manifest)\//.test(target)) bad.push(`${file}: ${imp.spec} -> ${target}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("K1 guard: a new import from another ring fails the build", () => {
  const cases: Array<[string, string]> = [
    ["host", `import { x } from "../../../host/src/invoke.ts";`],
    ["agent", `import { x } from "../../../agent/src/tools/call.ts";`],
    ["a module", `import { x } from "../../../modules/gate/index.ts";`],
    ["contracts", `import { x } from "../../../packages/contracts/index.ts";`],
    ["ui", `import { x } from "../../../ui/src/x.ts";`],
    ["a package", `import { x } from "ws";`],
    ["a dynamic import", `const m = await import("../../../host/src/invoke.ts");`],
  ];
  for (const [what, line] of cases) {
    const found = checkSources({ "kernel/src/log/new-file.ts": `${line}\n` }, config, allowlist);
    assert.ok(found.length >= 1, `an import of ${what} from kernel/src must fail`);
  }
  const fine = checkSources(
    { "kernel/src/log/new-file.ts": `import { canonical } from "../../../lib/canonical.ts";\nimport { mintId } from "../../../lib/ids.ts";\nimport fs from "node:fs";\n` },
    config,
    allowlist,
  );
  assert.deepEqual(fine, []);
});

test("K1 guard: the size line counts code, not blanks or comments", () => {
  assert.equal(codeLines("// a\n\nconst a = 1;\n/* b\n c */\nconst b = 2; // x\n/** d */\n"), 2);
});

test("K1 guard: the size line reads the real kernel", () => {
  const rep = measure(ROOT);
  assert.ok(rep.code > 1000 && rep.code <= rep.lines);
});

test("K1 guard: the kernel is not above its recorded cap (raise it only with a written reason in kernel/size-cap.json)", () => {
  const cap = JSON.parse(readFileSync(join(ROOT, "kernel/size-cap.json"), "utf8")) as { code: number; history: Array<{ code: number; reason: string }> };
  assert.ok(measure(ROOT).code <= cap.code, `the kernel grew past ${cap.code} code lines`);
  const last = cap.history[cap.history.length - 1];
  assert.equal(last?.code, cap.code, "the last history entry states the current cap");
  assert.ok((last?.reason ?? "").length >= 10, "the cap has a reason");
});
