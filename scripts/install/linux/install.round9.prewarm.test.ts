// Round 9 of the installer: an update fills the new release's compile cache before it stops the server (scripts/install/linux/vyre-server prewarm_cache). Docker is a fake (install.round8-kit.test.ts);
// here its `run` of warm-cache.ts answers as each case says. The update must never fail, or wait more than the time box, because of it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  SERVER,
  read,
  tmp,
  SAME,
  world,
  releases,
  updateWorld,
  runUpdate,
  withFetchStub,
  FAKE_DOCKER,
} from "./install.round8-kit.test.ts";

const NEW_IMAGE = `ghcr.io/vyre-ai/vyred@sha256:${"2".repeat(64)}`;
/** The fake docker, with `docker run ... warm-cache.ts` and `docker rm -f` answered as FAKE_PREWARM says: ok, fail, or hang. */
const WITH_PREWARM = FAKE_DOCKER.replace(
  /^case "\$1" in\n/m,
  () =>
    `case "$*" in *warm-cache.ts*) case "\${FAKE_PREWARM:-ok}" in fail) exit 1 ;; hang) exec sleep 30 ;; *) exit 0 ;; esac ;; esac\ncase "$1" in\n`,
);

function update(extra: Record<string, string>): {
  dir: string;
  r: ReturnType<typeof runUpdate>;
  log: string[];
  ms: number;
} {
  const dir = tmp();
  const text = read(SERVER);
  const env = updateWorld(dir, world(dir, { running: true, ...SAME }));
  fs.writeFileSync(path.join(dir, "fakebin", "docker"), WITH_PREWARM, { mode: 0o755 });
  releases(dir, { old: withFetchStub(text), new: text });
  const t0 = Date.now();
  const r = runUpdate(dir, { ...env, ...extra });
  const ms = Date.now() - t0;
  return { dir, r, log: read(path.join(dir, "docker.log")).trim().split("\n"), ms };
}
const at = (log: string[], re: RegExp): number => log.findIndex((l) => re.test(l));

test("an update fills the new version's cache in a throwaway container of the new image, before the running server is stopped", () => {
  const { dir, r, log } = update({});
  try {
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const warm = at(log, /^docker run .*warm-cache\.ts/);
    assert.ok(warm >= 0, `no pre-warm in:\n${log.join("\n")}`);
    const line = log[warm]!;
    assert.match(line, /--network none/);
    assert.match(line, /--user 1000:1000/);
    assert.ok(line.includes(`-v ${path.join(dir, "data", "space")}:/data`), line);
    assert.match(line, /-e VYRE_WARM_STANDALONE=1/);
    assert.ok(line.includes(`--entrypoint node ${NEW_IMAGE} /opt/vyre/host/src/daemon/warm-cache.ts`), line);
    const stop = at(log, /^docker compose .* stop/);
    assert.ok(
      stop > warm,
      "the server is stopped only after the cache is prepared (the Space is not down longer for it)",
    );
    assert.match(r.stdout, /Preparing the new version's start-up cache/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a pre-warm that fails does not fail the update: it says so and goes on", () => {
  const { dir, r, log } = update({ FAKE_PREWARM: "fail" });
  try {
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /the start-up cache could not be prepared; the new version starts without it, once/);
    assert.match(r.stdout, /Updated to 1\.1\.0/);
    assert.ok(at(log, /^docker compose .* up /) > at(log, /warm-cache\.ts/), "the new version still starts");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a pre-warm that does not end is cut at the time box, its container removed, and the update goes on", () => {
  const { dir, r, log, ms } = update({ FAKE_PREWARM: "hang", VYRE_PREWARM_SECS: "2" });
  try {
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /the start-up cache took more than 2 s; the new version starts without it, once/);
    assert.ok(at(log, /^docker rm -f vyre-prewarm-/) >= 0, "the container is removed");
    assert.ok(ms < 25_000, `the update waited ${ms} ms`);
    assert.match(r.stdout, /Updated to 1\.1\.0/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("VYRE_PREWARM=off skips it", () => {
  const { dir, r, log } = update({ VYRE_PREWARM: "off" });
  try {
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(at(log, /warm-cache\.ts/), -1, "no pre-warm");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
