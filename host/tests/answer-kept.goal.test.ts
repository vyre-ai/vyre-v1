// Opening a goal counts as reading the chat or the project it hangs on. The store remembers when that is all it was, so the words may go back into that same goal.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { migrate } from "../src/daemon/hosttables.ts";
import { openDb } from "../src/daemon/sqlite.ts";
import { allKept, goalsNow, handOn, keepReads, keepReadsIn, linkReads, onlyOpened, startsWith } from "../src/seams/answer-kept.ts";
import { givenTo } from "../src/seams/answer-names.ts";
import { backIntoGoal } from "../src/seams/own-look.ts";

const note = { thread: "thr_1", agent: "agt_1", asker: "usr_mia" };
const chat = { type: "thread", id: "thr_goal" };
const opened = (goal = "gol_1", openers: readonly string[] | undefined = ["usr_mia", "thr_goal:usr_noah"]) => ({ ...chat, goal, ...(openers && { openers }) });
const only = (thread = note.thread, goal = "gol_1", now: readonly string[] | null = ["usr_mia"]): readonly string[] => onlyOpened(thread, note.agent, goal, () => now);
const AT = ["thread:thr_goal"];

const file = (): string => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-goal-")), "modules.db");
const database = (at: string) => {
  const db = openDb(at);
  migrate(db, "/nowhere", () => 1);
  return db;
};
for (const [name, make] of Object.entries({ "a database": (): ReturnType<typeof database> => database(file()), memory: (): null => null })) {
  let peopleOf: (f: () => readonly string[] | null) => void = () => undefined;
  const it = (what: string, f: () => void): void =>
    void test(`${name}: ${what}`, () => {
      const db = make();
      keepReadsIn(db);
      peopleOf = (f) => keepReadsIn(db, null, null, f);
      try {
        f();
      } finally {
        keepReadsIn(null);
      }
    });

  it("a goal that was only opened, once or more, is known as that, and its chat still counts as read", () => {
    keepReads(note, [opened()], false);
    assert.deepEqual(only(), AT);
    keepReads(note, [opened()], false);
    keepReads({ ...note, asker: "usr_noah" }, [opened()], false);
    assert.deepEqual(only(), AT);
    assert.deepEqual(only(note.thread, "gol_2"), [], "it says nothing about another goal");
    assert.deepEqual(allKept(note.thread, note.agent).map((r) => `${r.type}:${r.id}`), AT, "the mark itself is not something that was read");
  });

  it("its chat was really read, before or after, by whoever asked", () => {
    keepReads(note, [chat], false);
    keepReads(note, [opened()], false);
    assert.deepEqual(only(), [], "before");
    for (const asker of [note.asker, "usr_noah"]) {
      const at = { ...note, thread: `thr_${asker}` };
      keepReads(at, [opened()], false);
      keepReads({ ...at, asker }, [chat], false);
      assert.deepEqual(only(at.thread), [], "after");
      keepReads(at, [opened()], false);
      assert.deepEqual(only(at.thread), [], "opening it again takes nothing back");
    }
    keepReads({ ...note, thread: "thr_both" }, [chat, opened()], false);
    assert.deepEqual(only("thr_both"), [], "both in one answer");
  });

  it("somebody who could not open the goal then can open it now, or it is not known who can", () => {
    keepReads(note, [opened()], false);
    const now = (...who: string[]): readonly string[] => only(note.thread, "gol_1", who);
    assert.deepEqual(now("usr_mia"), AT, "the same people");
    assert.deepEqual(now("usr_mia", "thr_goal:usr_noah"), AT, "the same people, one of them only in its chat");
    assert.deepEqual(now("usr_mia", "tsk_1:usr_mia"), AT, "who opened the goal finds it in one more place");
    assert.deepEqual(now("usr_mia", "usr_adam"), [], "a new person");
    assert.deepEqual(now("usr_mia", "usr_noah"), [], "he read only its chat, and opens all of it now");
    assert.deepEqual(now("usr_mia", "tsk_1:usr_noah"), [], "he read only its chat, and finds it in another place");
    assert.deepEqual(now(), [], "nobody at all is no answer");
    assert.deepEqual(only(note.thread, "gol_1", null), [], "not known now");
    keepReads({ ...note, thread: "thr_u" }, [{ ...chat, goal: "gol_1" }], false);
    assert.deepEqual(only("thr_u"), [], "not known then");
  });

  it("opened again: only who could open it each time, for the words may be from either", () => {
    const both = (thread: string, ...times: (readonly string[] | null)[]): readonly string[] => {
      for (const t of times) keepReads({ ...note, thread }, [t ? opened("gol_1", t) : { ...chat, goal: "gol_1" }], false);
      return only(thread, "gol_1", ["usr_mia", "usr_adam"]);
    };
    assert.deepEqual(both("thr_a", ["usr_mia", "usr_adam"], ["usr_adam", "usr_mia"]), AT);
    assert.deepEqual(both("thr_b", ["usr_mia"], ["usr_mia", "usr_adam"]), [], "let in between");
    assert.deepEqual(both("thr_c", ["usr_mia", "usr_adam"], ["usr_mia"]), [], "out, and in again");
    assert.deepEqual(both("thr_d", null, ["usr_mia", "usr_adam"]), [], "not known the first time");
    assert.deepEqual(both("thr_e", ["usr_mia", "usr_adam"], null), [], "not known the second time");
  });

  /** The agent opened the goal when `then` could, and gets words while each of `times` can. Who may its words go back for? */
  const later = (thread: string, then: readonly string[], ...times: (readonly string[] | null)[]): ((...who: string[]) => boolean) => {
    let people: readonly string[] | null = then;
    peopleOf(() => people);
    keepReads({ ...note, thread }, [opened("gol_1", then)], false);
    for (const t of times) {
      people = t;
      goalsNow([thread])();
    }
    return (...who) => only(thread, "gol_1", who).length > 0;
  };
  it("words that come later, while fewer people can open the goal, are only theirs", () => {
    const out = later("thr_a", ["usr_mia", "usr_noah"], ["usr_mia"], ["usr_mia", "usr_noah"]);
    assert.deepEqual([out("usr_mia"), out("usr_mia", "usr_noah")], [true, false], "out, and in again");
    const same = later("thr_b", ["usr_mia", "usr_noah"], ["usr_noah", "usr_mia"], ["usr_mia", "usr_noah", "usr_adam"]);
    assert.deepEqual([same("usr_mia", "usr_noah"), same("usr_adam")], [true, false], "nobody went, one came");
    const part = later("thr_c", ["usr_mia", "usr_noah"], ["usr_mia", "tsk_1:usr_noah"], ["usr_mia", "usr_noah"]);
    assert.deepEqual([part("usr_mia", "tsk_1:usr_noah"), part("usr_mia", "usr_noah")], [true, false], "for a while he found only its task");
    const up = later("thr_d", ["usr_mia", "tsk_1:usr_noah"], ["usr_mia", "usr_noah"], ["usr_mia", "tsk_1:usr_noah"]);
    assert.deepEqual([up("usr_mia", "tsk_1:usr_noah"), up("usr_mia", "usr_noah")], [true, false], "for a while he opened all of it");
    assert.equal(later("thr_e", ["usr_mia"], null)("usr_mia"), false, "not known for a while");
  });

  it("let in or out while the agent is being answered: only who could open it before and after", () => {
    let people = ["usr_mia", "usr_noah"];
    peopleOf(() => people);
    const may = (thread: string): number => only(thread, "gol_1", ["usr_mia", "usr_noah"]).length;
    for (const [thread, before, after] of [["thr_out", ["usr_mia", "usr_noah"], ["usr_mia"]], ["thr_in", ["usr_mia"], ["usr_mia", "usr_noah"]]] as const) {
      keepReads({ ...note, thread }, [opened("gol_1", ["usr_mia", "usr_noah"])], false);
      people = [...before];
      const answered = goalsNow([thread]);
      assert.equal(may(thread), 1, "nothing was given yet");
      people = [...after];
      answered();
      assert.equal(may(thread), 0, thread);
    }
  });

  it("who could open the goal then and finds only its task now read its words already", () => {
    keepReads(note, [opened("gol_1", ["usr_mia", "usr_noah"])], false);
    assert.deepEqual(only(note.thread, "gol_1", ["usr_mia", "tsk_1:usr_noah"]), AT);
  });

  it("the words can come through a helper's chat, for any agent there", () => {
    let people = ["usr_mia", "usr_noah"];
    peopleOf(() => people);
    keepReads({ ...note, thread: "thr_1", agent: "agt_2" }, [opened("gol_1", people)], false);
    keepReads({ ...note, thread: "thr_other" }, [opened("gol_1", people)], false);
    linkReads("thr_1", "thr_helper");
    people = ["usr_mia"];
    goalsNow(["thr_helper"])();
    const may = (thread: string, agent: string): number => onlyOpened(thread, agent, "gol_1", () => ["usr_mia", "usr_noah"]).length;
    assert.deepEqual([may("thr_1", "agt_2"), may("thr_other", note.agent)], [0, 1]);
  });

  it("two goals that hang on one thing: the words may be the other one's", () => {
    keepReads(note, [opened()], false);
    keepReads(note, [opened("gol_2")], false);
    assert.deepEqual([only(), only(note.thread, "gol_2")], [[], []]);
  });

  it("what came from another chat counts in full", () => {
    keepReads(note, [opened()], false);
    keepReads({ ...note, thread: "thr_2" }, [chat], false);
    handOn("thr_2", note.agent, note.thread);
    assert.deepEqual(only(), [], "handed on");
    keepReads({ ...note, thread: "thr_3" }, [opened()], false);
    linkReads("thr_3", "thr_2");
    assert.deepEqual(only("thr_3"), [], "a helper's chat");
    keepReads({ ...note, thread: "thr_4" }, [opened()], false);
    startsWith("thr_4", "thr_5");
    assert.deepEqual(only("thr_5"), [], "a copy of the chat does not know how it was read");
  });
}

test("it is known after a restart, and a read from before this was kept still counts", () => {
  const at = file();
  try {
    keepReadsIn(database(at));
    keepReads(note, [opened()], false);
    keepReads({ ...note, thread: "thr_old" }, [chat], false);
    keepReadsIn(database(at));
    assert.deepEqual([only(), only("thr_old")], [AT, []]);
    assert.deepEqual(only(note.thread, "gol_1", ["usr_mia", "usr_adam"]), [], "and who could open it then");
    keepReads(note, [chat], false);
    keepReadsIn(database(at));
    assert.deepEqual(only(), []);
  } finally {
    keepReadsIn(null);
  }
});

test("opening a goal says which goal it was, except when the answer held what only an admin sees", () => {
  const typeOf = (id: string): string | undefined => ({ thr: "thread", prj: "project" })[id.slice(0, 3)];
  const reads = (cap: string, answer: object) => givenTo(cap, { type: "space", id: "spc_1" }, answer, typeOf, () => false).reads[0];
  const goal = { id: "gol_1", title: "Win Cedar", threadId: "thr_goal" };
  assert.deepEqual(reads("goals.get", { goal, activity: [{ text: "Started" }] }), { ...chat, goal: "gol_1" });
  assert.deepEqual(reads("goals.get", { goal: { ...goal, projectId: "prj_1" } }), { type: "project", id: "prj_1", goal: "gol_1" });
  assert.deepEqual(reads("goals.get", { goal, activity: [{ text: "Started", data: { why: "310k" } }] }), chat);
  assert.deepEqual(reads("projects.get", { project: { id: "prj_1", projectId: "prj_1" } }), { type: "project", id: "prj_1" });
});

test("only a new wanted result or deadline is asked about this way", () => {
  const input = { goalId: "gol_1", outcome: "More", deadline: 5, expectedUpdatedAt: 4, idempotencyKey: "k" };
  const back = (cap: string, i: object): readonly string[] => backIntoGoal(cap, i, (goal) => [`asked ${goal}`]);
  assert.deepEqual(back("goals.update", input), ["asked gol_1"]);
  assert.deepEqual(back("goals.create", input), []);
  assert.deepEqual(back("goals.update", { outcome: "More" }), []);
  for (const more of [{ title: "New" }, { helpers: [] }, { projectId: "prj_1" }, { owner: "usr_1" }, { leadAgentId: "agt_1" }, { finish: {} }, { somethingNew: 1 }])
    assert.deepEqual(back("goals.update", { ...input, ...more }), [], JSON.stringify(more));
});
