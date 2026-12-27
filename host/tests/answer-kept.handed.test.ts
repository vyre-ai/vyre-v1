// Memory puts facts in front of a turn by itself. Which ones is kept apart from what the agent read: it holds nothing back until a write is compared with those facts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/daemon/sqlite.ts";
import { migrate } from "../src/daemon/hosttables.ts";
import { allKept, handOn, handedIn, keepHanded, keepReads, keepReadsIn, keptReads, linkReads, startsWith } from "../src/seams/answer-kept.ts";
import { handedKey } from "../src/seams/answer-names.ts";
import { hasReads, restsOn, shutTo, takeReads } from "../src/seams/answer-reads.ts";

const turn = { thread: "thr_1", agent: "agt_1", asker: "usr_mia" };
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-handed-")), "modules.db");
const places: Record<string, () => ReturnType<typeof openDb> | null> = {
  "a database": () => {
    const db = openDb(file);
    migrate(db, "/nowhere", () => 1);
    return db;
  },
  memory: () => null,
};

for (const [name, make] of Object.entries(places)) {
  const run = (what: string, f: () => void): void =>
    void test(`${name}: ${what}`, () => {
      const db = make();
      db?.run("DELETE FROM host_agent_read");
      keepReadsIn(db, () => false);
      try {
        f();
      } finally {
        keepReadsIn(null);
      }
    });

  run("a fact that was handed over is known, and holds nothing back by itself", () => {
    keepHanded(turn, ["fct_a", "fct_b"]);
    assert.deepEqual(handedIn("thr_1", "agt_1").sort(), ["fct_a", "fct_b"]);
    assert.deepEqual([allKept("thr_1", "agt_1"), keptReads("thr_1", "agt_1"), restsOn("thr_1", "agt_1", "usr_mia"), takeReads("thr_1", "agt_1", "usr_mia")], [[], [], [], []]);
    assert.equal(hasReads("thr_1", "agt_1", "usr_mia"), false);
    assert.equal(shutTo("thr_1", "agt_1", "usr_mia"), false);
    assert.deepEqual(handedIn("thr_1", "agt_2"), [], "another agent was not handed them");
  });

  run("it goes along with the words: to another chat, to a helper chat, to a copy", () => {
    keepHanded(turn, ["fct_a"]);
    handOn("thr_1", "agt_1", "thr_2");
    linkReads("thr_1", "thr_3");
    startsWith("thr_1", "thr_4");
    for (const t of ["thr_2", "thr_3", "thr_4"]) assert.deepEqual(handedIn(t, "agt_9"), ["fct_a"], t);
  });

  run("what a yes covered does not go along, the rest does", () => {
    keepHanded(turn, ["fct_a", "fct_b"]);
    handOn("thr_1", "agt_1", "thr_2", new Set([handedKey("fct_a")]));
    assert.deepEqual(handedIn("thr_2", "agt_9"), ["fct_b"]);
  });

  run("too many to list is said, and takes no room from what was read", () => {
    keepHanded(turn, Array.from({ length: 1_005 }, (_, i) => `fct_${i}`));
    assert.ok(handedIn("thr_1", "agt_1").includes(null), "one marker: there were more");
    keepReads(turn, [{ type: "record", id: "rec_1" }], false);
    assert.deepEqual(keptReads("thr_1", "agt_1").map((r) => `${r.type}:${r.id}`), ["record:rec_1"]);
  });
}

test("a restart keeps it", () => {
  const first = places["a database"]!();
  first?.run("DELETE FROM host_agent_read");
  keepReadsIn(first);
  keepHanded(turn, ["fct_a"]);
  keepReadsIn(null);
  first?.close();
  keepReadsIn(openDb(file));
  try {
    assert.deepEqual(handedIn("thr_1", "agt_1"), ["fct_a"]);
  } finally {
    keepReadsIn(null);
  }
});
