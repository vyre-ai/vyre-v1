// On a phone a passing notice that carries an action opens its own row under the top bar (the bell's list row, drawn by the same component), so Undo is there without a tap on the bell. It closes when
// the action is pressed, when its time is up, or on a tap elsewhere; one with no action stays the dot alone.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press, textOf } from "../../../../../ui/src/testing/dom.ts";
import { PhoneNotices } from "./PhoneNotices.tsx";
import { createNoticeStore } from "./model.ts";

const has = (root: Parameters<typeof find>[0], id: string): boolean => {
  try {
    return find(root, id) !== null;
  } catch {
    return false;
  }
};

test("a passing notice with Undo shows its line and Undo by itself, and pressing Undo runs it and closes the row", async () => {
  installDom();
  let t = 1000;
  const store = createNoticeStore(() => t);
  const root = createRoot();
  await act(async () => root.render(<PhoneNotices store={store} />));
  let undone = 0;
  await act(async () => void store.pass("Moved Harbor Co to Qualified.", { label: "Undo", run: () => void undone++ }));
  await flush();
  assert.match(
    textOf(find(root, "notice-popover")),
    /Moved Harbor Co to Qualified\./,
    "the line is there without a tap",
  );
  const id = store.getSnapshot().live[0]!.id;
  await press(find(root, `notice-row-action-${id}`));
  await flush();
  assert.equal(undone, 1);
  assert.equal(has(root, "notice-popover"), false, "the row closes when the action is pressed");
  await act(async () => root.unmount());
});

test("a passing notice with no action is the dot alone, and an Undo row closes when its time is up", async () => {
  installDom();
  let t = 1000;
  const store = createNoticeStore(() => t);
  const root = createRoot();
  await act(async () => root.render(<PhoneNotices store={store} />));
  await act(async () => void store.pass("Link copied"));
  await flush();
  assert.equal(has(root, "notice-popover"), false, "no row for a line with nothing to press");
  assert.ok(has(root, "notice-dot"), "the dot says there is one");
  await act(async () => void store.pass("Note deleted", { label: "Undo", run: () => undefined }, { ms: 500 }));
  await flush();
  assert.equal(has(root, "notice-popover"), true);
  t += 1000;
  await act(async () => store.tick());
  await flush();
  assert.equal(has(root, "notice-popover"), false, "the row closes when its time is up");
  await act(async () => root.unmount());
});
