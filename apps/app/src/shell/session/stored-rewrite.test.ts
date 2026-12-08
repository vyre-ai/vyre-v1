// A page that learns something about its own session (the Space's card, a name) saves it again, but never brings back a session that was removed from this browser while its request was on the way.
import test from "node:test";
import assert from "node:assert/strict";
import { readStored, rewriteStored, writeStored } from "./stored.ts";
import type { KeyValueStore, StoredSession } from "./stored.ts";

const memory = (): KeyValueStore => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const session = (token: string, name = "Fresh Co"): StoredSession => ({
  baseUrl: "http://127.0.0.1:1",
  token,
  personId: "usr_a",
  marker: "m",
  def: {
    spaceId: "spc_a",
    name,
    kind: "team",
    kit: "general",
    skinDefault: "paper",
    tint: ["#000", "#fff"],
    counts: {},
    dots: {},
  } as unknown as StoredSession["def"],
});

test("a session held at the start is saved again with what the page learned", () => {
  const store = memory();
  writeStored(session("t1"), store);
  rewriteStored({ ...session("t1"), displayName: "Imran" }, true, store);
  assert.equal(readStored(store)?.displayName, "Imran");
});

test("a session removed while the page's request was on the way stays removed", () => {
  const store = memory();
  writeStored(session("t1"), store);
  store.removeItem("vyre.session.v1");
  // the old write would have brought it back (the Join page then said "You are in Fresh Co")
  rewriteStored({ ...session("t1"), displayName: "Imran" }, true, store);
  assert.equal(readStored(store), null, "not written back");
});

test("a session another sign-in replaced is not overwritten by the older page", () => {
  const store = memory();
  writeStored(session("t1"), store);
  writeStored(session("t2"), store);
  rewriteStored({ ...session("t1"), displayName: "Old" }, true, store);
  assert.equal(readStored(store)?.token, "t2");
  assert.equal(readStored(store)?.displayName, undefined);
});

test("a session the page saves for the first time (never held) is written", () => {
  const store = memory();
  rewriteStored(session("t1"), false, store);
  assert.equal(readStored(store)?.token, "t1");
});
