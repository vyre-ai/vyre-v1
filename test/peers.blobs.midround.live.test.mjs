// A file deleted while a sync round is already running, or before this computer ran a round of its own, stays deleted (Personal Space on two computers). A round looks for deletions first and fetches missing files last;
// a file deleted in between was missing but not yet marked as deleted, so the round fetched it back from the other computer and the deletion was lost.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRelay } from "../relay/node/server.js";
import { boot, firstComputer, stageSecond } from "./peers-kit.mjs";

const rounds = async (d, n = 3) => {
  for (let i = 0; i < n; i++) await d.peers.sync.round();
};

test("a file deleted while a sync round runs stays deleted on both computers", { timeout: 60_000 }, async () => {
  const relay = createRelay();
  const base = await relay.listen();
  let A = null,
    B = null;
  try {
    const first = await firstComputer(base);
    A = first.A;
    const dirA = first.dirA;
    const { dirB } = await stageSecond(A, dirA);
    B = await boot(dirB, ["--space", "spc_staged", "--relay", base, "--peer-name", "Home laptop"]);
    await B.peers.tick();
    await A.peers.tick();
    await rounds(B, 1);
    await rounds(A, 1);

    // files are fetched in one round of six, so six rounds in a row, with one deletion in the middle of each, always meet a fetching one
    const names = Array.from({ length: 6 }, (_, i) => `ctx/blb_midround${i}`);
    const on = (dir, rel) => fs.existsSync(path.join(dir, "blobs", rel));
    fs.mkdirSync(path.join(dirA, "blobs", "ctx"), { recursive: true });
    for (const rel of names) fs.writeFileSync(path.join(dirA, "blobs", rel), "sealed contents");
    await rounds(A, 1);
    for (let i = 0; i < 7 && !names.every((rel) => on(dirB, rel)); i++) await rounds(B, 1);
    assert.ok(
      names.every((rel) => on(dirB, rel)),
      "the files reached B",
    );
    for (const rel of names) {
      const running = A.peers.sync.round(); // it has looked for deletions by the time this returns, and waits for B
      fs.rmSync(path.join(dirA, "blobs", rel));
      await running;
    }
    await rounds(A, 1);
    assert.deepEqual(
      names.filter((rel) => on(dirA, rel)),
      [],
      "no deleted file came back on A",
    );
    const marks = A.db.all("SELECT path FROM network_peer_blob_gone ORDER BY path").map((r) => r.path);
    assert.deepEqual(
      names.filter((rel) => !marks.includes(rel)),
      [],
      "every deletion was written down",
    );
    await rounds(B, 7);
    assert.deepEqual(
      names.filter((rel) => on(dirB, rel)),
      [],
      "B deleted its copies",
    );

    // only a deleted file is left alone: one that never arrived is fetched, and one made again after its deletion lives again on both
    const [again] = names;
    const fresh = "ctx/blb_neverarrived";
    fs.writeFileSync(path.join(dirB, "blobs", fresh), "from the laptop");
    await rounds(B, 1);
    fs.writeFileSync(path.join(dirA, "blobs", again), "made again");
    await rounds(A, 7);
    assert.equal(fs.readFileSync(path.join(dirA, "blobs", fresh), "utf8"), "from the laptop", "A fetched the new one");
    await rounds(B, 7);
    assert.equal(fs.readFileSync(path.join(dirB, "blobs", again), "utf8"), "made again", "B has it again");
    await rounds(A, 7);
    assert.ok(on(dirA, again), "and it stays on A");

    // a new file that B fetched at once and A deleted before A ran a round of its own
    const short = "ctx/blb_shortlived";
    fs.writeFileSync(path.join(dirA, "blobs", short), "a moment");
    for (let i = 0; i < 7 && !on(dirB, short); i++) await rounds(B, 1);
    assert.ok(on(dirB, short), "B fetched the short-lived file");
    fs.rmSync(path.join(dirA, "blobs", short));
    await rounds(A, 7);
    await rounds(B, 7);
    assert.deepEqual([on(dirA, short), on(dirB, short)], [false, false], "it stays deleted on both");
  } finally {
    await B?.stop();
    await A?.stop();
    await relay.close();
  }
});
