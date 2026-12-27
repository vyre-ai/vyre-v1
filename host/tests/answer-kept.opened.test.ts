// What the store of an agent's reads remembers about the person it read for: could they open it then, is it closed to them now, or was it thrown away.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/daemon/sqlite.ts";
import { migrate } from "../src/daemon/hosttables.ts";
import { givenTo, handOn, keepReads, keepReadsIn, keptReads, leaving, linkReads, perAsker, putBack, shutNow, unseenKept } from "../src/seams/answer-kept.ts";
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

  test(`${name}: the fields hidden from the person are kept as they were when it was read`, () => {
    let hidden: string[] | null = ["pay", "notes"];
    keepReadsIn(make(), () => true, { unseenBy: () => hidden, seesAll: () => true });
    const kept = (thread = note.thread, agent = note.agent) => keptReads(thread, agent)[0]?.unseen?.[MIA];
    try {
      keepReads(note, [deal], false);
      assert.deepEqual(kept(), ["pay", "notes"]);
      hidden = ["pay", "name"];
      keepReads(note, [deal], false);
      assert.deepEqual(kept(), ["pay"], "read again: only what was hidden both times was never read");
      hidden = null;
      keepReads(note, [deal], false);
      assert.deepEqual(kept(), [], "not known this time: it may have shown any of them");
      hidden = ["pay"];
      keepReads({ ...note, thread: "thr_5" }, [deal], false);
      handOn("thr_5", note.agent, "thr_3");
      assert.deepEqual(kept("thr_3", "agt_other"), ["pay"], "words put in another chat take it along");
      hidden = null;
      keepReads({ ...note, thread: "thr_4" }, [deal], false);
      assert.deepEqual(kept("thr_4"), [], "never known: all of it counts as read");
      hidden = ["pay"];
      keepReads({ ...note, thread: "thr_4" }, [deal], false);
      assert.deepEqual(kept("thr_4"), [], "and a later read does not change that");
      hidden = ["pay"];
      const db = make();
      if (db) {
        // a row from before this was kept says nothing of the fields
        keepReadsIn(db, () => true);
        keepReads({ ...note, thread: "thr_old" }, [deal], false);
        keepReadsIn(db, () => true, { unseenBy: () => hidden, seesAll: () => true });
        keepReads({ ...note, agent: "", thread: "thr_new" }, [deal], false);
        assert.deepEqual(kept("thr_new", ""), ["pay"]);
        handOn("thr_old", note.agent, "thr_new");
        assert.deepEqual(kept("thr_new", ""), [], "words from such a row: any field can be in them");
      }
    } finally {
      keepReadsIn(null);
    }
  });

  test(`${name}: read in two linked chats for the same person, only a field hidden both times was never read`, () => {
    let hidden: string[] = [];
    keepReadsIn(make(), () => true, { unseenBy: () => hidden, seesAll: () => true });
    try {
      keepReads(note, [deal], false);
      hidden = ["pay", "notes"];
      keepReads({ ...note, thread: "thr_helper" }, [deal], false);
      hidden = ["pay"];
      keepReads({ ...note, thread: "thr_second" }, [deal], false);
      const seenIn = (thread: string) => keptReads(thread, note.agent).map((r) => r.unseen);
      linkReads("thr_helper", "thr_second");
      for (const thread of ["thr_helper", "thr_second"]) assert.deepEqual(seenIn(thread), [{ [MIA]: ["pay"] }], thread);
      linkReads(note.thread, "thr_helper");
      for (const thread of [note.thread, "thr_helper", "thr_second"]) assert.deepEqual(seenIn(thread), [{ [MIA]: [] }], `${thread}: one of them read all of it`);
    } finally {
      keepReadsIn(null);
    }
  });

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

test("a record that still opens is closed to the person once a field the agent knows is hidden from them", () => {
  let sees = true;
  keepReadsIn(null, () => true, { unseenBy: () => [], seesAll: () => sees });
  try {
    assert.equal(shutNow(MIA, [{ ...deal, opened: true }]), false);
    sees = false;
    assert.equal(shutNow(MIA, [{ ...deal, opened: true }]), true);
    assert.equal(shutNow(MIA, [{ type: "file", id: "fil_1", opened: true }]), false, "only a record has fields");
  } finally {
    keepReadsIn(null);
  }
});

test("words made from what somebody else read: the agent knows what that person saw, not what the one it tells sees", () => {
  const read = (unseen?: Record<string, string[]>) => perAsker({ ...deal, cleared: false, askers: [MIA], opened: { [MIA]: 1 }, ...(unseen ? { unseen } : {}) })[0]!;
  assert.deepEqual(givenTo("usr_noah", read({ [MIA]: ["pay"] })), { ...deal, unseen: { usr_noah: ["pay"] } });
  assert.deepEqual(givenTo("usr_noah", read()), { ...deal, unseen: { usr_noah: [] } }, "not known: all of it");
  assert.deepEqual(givenTo(MIA, read()), { ...deal, opened: true });
  assert.deepEqual(givenTo(MIA, read({ [MIA]: ["pay"] })), { ...deal, opened: true, unseen: { [MIA]: ["pay"] } });
});

test("beside saved words: what an earlier read may have shown stays read, and so does a field read by its name", () => {
  const kept = (r: { fields?: string[]; unseen?: string[] }, had?: string | null) => unseenKept({ ...(r.fields ? { fields: r.fields } : {}), ...(r.unseen ? { unseen: { [MIA]: r.unseen } } : {}) }, MIA, had);
  assert.equal(kept({ unseen: ["pay", "notes"] }), '["pay","notes"]', "read for the first time");
  assert.equal(kept({ unseen: ["pay", "notes"] }, '["pay"]'), '["pay"]');
  assert.equal(kept({ unseen: ["pay"] }, null), "[]", "saved before this was kept");
  assert.equal(kept({}, '["pay"]'), "[]", "not known this time");
  assert.equal(kept({}, null), null, "not a record");
  assert.equal(kept({ fields: ["pay"] }, '["pay","notes"]'), '["notes"]');
  assert.equal(kept({ fields: ["*"] }, '["pay"]'), "[]");
});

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
