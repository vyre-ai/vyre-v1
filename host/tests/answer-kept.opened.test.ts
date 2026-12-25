// What the store of an agent's reads remembers about the person it read for: could they open it then, is it closed to them now, or was it thrown away.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/daemon/sqlite.ts";
import { migrate } from "../src/daemon/hosttables.ts";
import { handOn, keepReads, keepReadsIn, keptReads, leaving, putBack, shutNow } from "../src/seams/answer-kept.ts";
import type { Opened } from "../src/seams/answer-kept.ts";

const MIA = "usr_mia";
const deal = { type: "record", id: "rec_deal" };

const fresh = () => openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-kept-")), "modules.db"));
const nowhere = "/nowhere";
/** The two places the store works in. */
const places: Record<string, () => ReturnType<typeof fresh> | null> = {
  "a database": () => {
    const db = fresh();
    migrate(db, nowhere, () => 1);
    return db;
  },
  memory: () => null,
};
const note = { thread: "thr_1", agent: "agt_1", asker: MIA };
const markOf = (thread = note.thread, agent = note.agent): Opened | undefined => keptReads(thread, agent)[0]?.opened[MIA];

for (const [name, make] of Object.entries(places)) {
  const withOpen = (f: (open: Set<string>) => void): void => {
    const open = new Set(["rec_deal"]);
    keepReadsIn(make(), (_p, r) => open.has(r.id ?? ""));
    try {
      f(open);
    } finally {
      keepReadsIn(null);
    }
  };

  test(`${name}: what the person could open is marked, what they could not is not`, () =>
    withOpen((open) => {
      keepReads(note, [deal], false);
      assert.equal(markOf(), 1);
      open.clear();
      keepReads({ ...note, thread: "thr_2" }, [deal], false);
      assert.equal(markOf("thr_2"), 0);
      keepReads(note, [deal], false);
      assert.equal(markOf(), 1, "reading it again after it was closed does not take the mark away");
    }));

  test(`${name}: thrown away while open is not closed, put back it can be closed again`, () =>
    withOpen((open) => {
      keepReads(note, [deal], false);
      leaving(["rec_deal"]);
      assert.equal(markOf(), 2);
      putBack(["rec_deal"]);
      assert.equal(markOf(), 1);
      open.clear();
      leaving(["rec_deal"]);
      assert.equal(markOf(), 1, "closed first and then thrown away: it stays closed");
    }));

  test(`${name}: words put in another chat take the mark along`, () =>
    withOpen(() => {
      keepReads(note, [deal], false);
      handOn(note.thread, note.agent, "thr_3");
      assert.equal(markOf("thr_3", "agt_other"), 1);
    }));

  test(`${name}: access that can not be asked counts as marked and as closed`, () => {
    keepReadsIn(make(), () => {
      throw new Error("access is being read again");
    });
    try {
      keepReads(note, [deal], false);
      assert.equal(markOf(), 1);
      assert.equal(shutNow(MIA, [{ ...deal, opened: true }]), true);
      leaving(["rec_deal"]);
      assert.equal(markOf(), 1, "not known is not the same as open");
    } finally {
      keepReadsIn(null);
    }
  });
}

test("a server from before this keeps what its agents had read, and starts twice", () => {
  const db = fresh();
  db.exec("CREATE TABLE host_agent_read (thread TEXT NOT NULL, agent TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT NOT NULL, asker TEXT NOT NULL, cleared INTEGER NOT NULL, PRIMARY KEY (thread, agent, resource_type, resource_id, asker))");
  db.exec("INSERT INTO host_agent_read VALUES ('thr_1', 'agt_1', 'record', 'rec_deal', 'usr_mia', 0)");
  migrate(db, nowhere, () => 1);
  migrate(db, nowhere, () => 2);
  keepReadsIn(db, () => true);
  try {
    assert.equal(markOf(), 0);
    keepReads(note, [deal], false);
    assert.equal(markOf(), 1, "read again, it is marked");
  } finally {
    keepReadsIn(null);
  }
});
