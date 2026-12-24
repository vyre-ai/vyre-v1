// The signing key (docs/release/runbook.md): only the `sign` job in release.yml may be handed it. That job runs on a GitHub machine that is new for every job (owner, 24 Dec 2026), in a container, and
// behind the `release` Environment. A second job that named the secret would run other code with the real key in reach.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SECRET = "secrets.VYRE_SIGNING_KEY";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = path.join(root, ".github/workflows");

/** Jobs of one workflow file that name `word`, read from the text: a job is a two-space key under `jobs:`; a comment line does not count. */
export function jobsNaming(text: string, word: string): string[] {
  const out = new Set<string>();
  let inJobs = false,
    job = "";
  for (const line of text.split("\n")) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (inJobs && /^\S/.test(line) && !line.startsWith("#")) inJobs = false;
    if (!inJobs) continue;
    const j = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (j) {
      job = j[1] ?? "";
      continue;
    }
    if (!/^\s*#/.test(line) && line.includes(word)) out.add(job);
  }
  return [...out];
}

test("no job but sign in release.yml is handed the signing key", () => {
  const found: Record<string, string[]> = {};
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".yml") || n.endsWith(".yaml"))) {
    const jobs = jobsNaming(fs.readFileSync(path.join(dir, f), "utf8"), SECRET);
    if (jobs.length > 0) found[f] = jobs;
  }
  assert.deepEqual(found, { "release.yml": ["sign"] });
});

test("the job check reads jobs correctly and catches a second job that names the key", () => {
  const bad = ["name: x", "jobs:", "  a:", "    env:", "      K: ${{ secrets.VYRE_SIGNING_KEY }}", "  b:", "    steps:", "      - run: echo secrets.VYRE_SIGNING_KEY", "  c:", "    runs-on: ubuntu-latest", ""].join("\n");
  assert.deepEqual(jobsNaming(bad, SECRET), ["a", "b"]);
  assert.deepEqual(jobsNaming("name: x\njobs:\n  a:\n    steps:\n      # secrets.VYRE_SIGNING_KEY\n      - run: echo\n", SECRET), []);
});

test("sign runs on a new GitHub machine, in a container, behind the release Environment", () => {
  const text = fs.readFileSync(path.join(dir, "release.yml"), "utf8");
  const sign = text.slice(text.indexOf("\n  sign:\n"), text.indexOf("\n  sign-dryrun:\n"));
  assert.match(sign, /\n {4}runs-on: ubuntu-latest\n/);
  assert.match(sign, /container:\n\s+image: node:24-bookworm-slim@sha256:[0-9a-f]{64}/);
  assert.match(sign, /--cap-drop ALL --security-opt no-new-privileges/);
  assert.match(sign, /environment: release/);
  const book = fs.readFileSync(path.join(root, "docs/release/runbook.md"), "utf8");
  assert.match(book, /The `sign` job runs on a GitHub machine/);
  assert.match(book, /Require approval for all outside collaborators/);
});
