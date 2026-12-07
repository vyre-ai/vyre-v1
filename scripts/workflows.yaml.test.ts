// Every workflow file must be valid YAML: a step name with ": " inside parses as a mapping, GitHub refuses the file and the run shows up with no jobs at all (release.yml, 8 Dec 2026, runs
// 47935931147, 47939863537, 47940694851). Each file is parsed here, each job must have steps or a reusable-workflow call, and actionlint runs too where it is installed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
// js-yaml comes with the lockfile's toolchain; the test fails loudly if it is ever gone rather than passing without parsing
import yaml from "js-yaml";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");
const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

test("every workflow parses as YAML and every job has steps or calls a workflow", () => {
  assert.ok(files.length > 10, "the workflows were found");
  for (const f of files) {
    let doc: unknown;
    try {
      doc = yaml.load(fs.readFileSync(path.join(dir, f), "utf8"));
    } catch (e) {
      assert.fail(`${f} is not valid YAML: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
    const jobs = (doc as { jobs?: Record<string, { steps?: Array<{ name?: unknown }>; uses?: unknown }> }).jobs;
    assert.ok(jobs && typeof jobs === "object", `${f} has jobs`);
    for (const [name, job] of Object.entries(jobs)) {
      assert.ok(Array.isArray(job.steps) || typeof job.uses === "string", `${f}: job ${name} has steps or uses`);
      for (const st of job.steps ?? [])
        if (st.name !== undefined) assert.equal(typeof st.name, "string", `${f}: a step name in ${name} is not text`);
    }
  }
});

test("actionlint finds nothing, where it is installed", (t) => {
  const r = spawnSync("actionlint", ["-no-color", ...files.map((f) => path.join(dir, f))], { encoding: "utf8" });
  if (r.error) return t.skip("actionlint is not installed here");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
