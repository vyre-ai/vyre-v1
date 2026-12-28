// A chat opened before its row is read (for example from a saved address) is named by its project, never "Thread".
import assert from "node:assert/strict";
import test from "node:test";
import { createTidy } from "./tidy.ts";
import type { Thread } from "./queries.ts";

const row: Thread = { id: "thr_main", name: "", status: "active", state: "", faces: [], moved: "" };

test("a view whose row is not read yet is named by its project", () => {
  const tidy = createTidy({ me: "usr_me", threads: [], people: new Map(), project: { name: "New site" } }, () => 1000);
  const view = tidy.view({ thread: row, messages: [] });
  assert.equal(view?.thread.name, "New site");
});
