// A release's images (scripts/release/release-image.sh): reused by digest when nothing in them changed (no build, no push), built and pushed under the version and a tag naming their source when something
// did or when the lookup fails, built and proven but never pushed in a practice run. A stub `docker` and a real `jq` stand in for the registry.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const D = "sha256:" + "ab".repeat(32);
const NEW = "sha256:" + "cd".repeat(32);
const TWO = ["doc-converter", "agent-workspace", "vyre-browser"];
const ALL = [...TWO, "agent-computer"];

/** A repository holding only the script and a file in each image's folders, so a test can change one. */
function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "relimg-"));
  fs.mkdirSync(path.join(root, "scripts/release"), { recursive: true });
  for (const f of ["release-image.sh", "retry.sh"]) fs.copyFileSync(path.join(REPO, "scripts/release", f), path.join(root, "scripts/release", f));
  for (const d of ["doc-converter", "agent-workspace", "space-browser", "agent-computer/agentd", "agent-computer/vyre-chrome", "agent-computer/desktop"]) {
    fs.mkdirSync(path.join(root, "images", d), { recursive: true });
    fs.writeFileSync(path.join(root, "images", d, "f"), d);
  }
  return root;
}

function run(root: string, name: string, mode: "published" | "absent" | "lookup-fails", dry = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relimg-run-"));
  const log = path.join(dir, "docker.log");
  fs.writeFileSync(
    path.join(dir, "docker"),
    `#!/usr/bin/env bash
echo "docker $*" >> "${log}"
case "$1 $2 $3" in
  "buildx imagetools inspect")
    case "${mode}" in published) echo '{"digest":"${D}"}'; exit 0;; absent) exit 1;; *) echo 'garbage'; exit 0;; esac ;;
  "buildx build "*)
    # the metadata file named by --metadata-file
    for a in "$@"; do if [ "$prev" = "--metadata-file" ]; then echo '{"containerimage.digest":"${NEW}"}' > "$a"; fi; prev="$a"; done; echo "build noise"; exit 0 ;;
  "inspect --format "*) echo "ghcr.io/vyre-ai/agent-computer@${NEW}"; exit 0 ;;
esac
echo "docker noise"
exit 0
`,
    { mode: 0o755 },
  );
  const out = path.join(dir, "out");
  // GITHUB_ACTIONS is emptied: on a GitHub machine the script makes room with sudo, which a test must not do
  const r = spawnSync("bash", [path.join(root, "scripts/release/release-image.sh"), name, "1.2.3", String(dry)], {
    cwd: dir,
    env: { ...process.env, PATH: `${dir}:${process.env["PATH"]}`, GITHUB_OUTPUT: out, GITHUB_ACTIONS: "", IMAGE_PROOF: "skip" },
    encoding: "utf8",
  });
  const text = (f: string): string => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, log: text(log), output: text(out) };
}

const sourceTag = (log: string): string => /:(src-[0-9a-f]{16})\b/.exec(log)?.[1] ?? "";

test("an unchanged image is the published digest: nothing is built or pushed, and the version tag follows it", () => {
  const root = repo();
  for (const name of ALL) {
    const r = run(root, name, "published");
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `image=ghcr.io/vyre-ai/${name}@${D}\n`);
    assert.equal(r.output, r.stdout);
    assert.doesNotMatch(r.log, /docker build -t|buildx build |docker push/);
    assert.match(r.log, new RegExp(`imagetools create -t ghcr.io/vyre-ai/${name}:1.2.3`));
    assert.match(r.stderr, /unchanged, reusing/);
  }
});

test("an image with no published copy, or a lookup that fails, is built and pushed under the version and its source tag, and only the digest is on stdout", () => {
  const root = repo();
  for (const mode of ["absent", "lookup-fails"] as const) {
    for (const name of TWO) {
      const r = run(root, name, mode);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.log, new RegExp(`buildx build --platform linux/amd64,linux/arm64 .*-t ghcr.io/vyre-ai/${name}:1.2.3 -t ghcr.io/vyre-ai/${name}:src-[0-9a-f]{16} --push`));
      assert.equal(r.stdout, `image=ghcr.io/vyre-ai/${name}@${NEW}\n`);
    }
    const one = run(root, "agent-computer", mode);
    assert.equal(one.code, 0, one.stderr);
    assert.match(one.log, /docker push ghcr.io\/vyre-ai\/agent-computer:1.2.3\n[\s\S]*docker push ghcr.io\/vyre-ai\/agent-computer:src-[0-9a-f]{16}/);
    assert.equal(one.stdout, `image=ghcr.io/vyre-ai/agent-computer@${NEW}\n`);
  }
});

test("a change to anything that goes into an image gives it a new source tag, and a change elsewhere does not", () => {
  const root = repo();
  const tags = (): Record<string, string> => Object.fromEntries(ALL.map((n) => [n, sourceTag(run(root, n, "published").log)]));
  const change = (file: string): string[] => {
    const before = tags();
    fs.appendFileSync(path.join(root, file), "x");
    const after = tags();
    return ALL.filter((n) => after[n] !== before[n]);
  };
  assert.ok(Object.values(tags()).every((t) => t !== ""));
  assert.deepEqual(change("images/doc-converter/f"), ["doc-converter"]);
  assert.deepEqual(change("images/agent-workspace/f"), ["agent-workspace"]);
  assert.deepEqual(change("images/space-browser/f"), ["vyre-browser"]);
  assert.deepEqual(change("images/agent-computer/agentd/f"), ["vyre-browser", "agent-computer"]);
  assert.deepEqual(change("images/agent-computer/vyre-chrome/f"), ["vyre-browser", "agent-computer"]);
  assert.deepEqual(change("images/agent-computer/desktop/f"), ["agent-computer"]);
  assert.deepEqual(change("scripts/release/retry.sh.note"), []);
  // a new file and a file made executable count too
  const before = tags();
  fs.writeFileSync(path.join(root, "images/agent-workspace/g"), "new");
  const added = tags();
  fs.chmodSync(path.join(root, "images/agent-workspace/g"), 0o755);
  assert.notEqual(added["agent-workspace"], before["agent-workspace"]);
  assert.notEqual(tags()["agent-workspace"], added["agent-workspace"]);
});

test("a practice run builds for this platform and pushes nothing, and hands over no digest", () => {
  const root = repo();
  for (const name of ALL) {
    const r = run(root, name, "published", true);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.log, new RegExp(`docker build -t ghcr.io/vyre-ai/${name}:1.2.3`));
    assert.doesNotMatch(r.log, /buildx|--push|docker push/);
    assert.equal(r.output, "");
  }
});
