// Words not sent are one person's, and signing out takes them off the device.
import assert from "node:assert/strict";
import test from "node:test";
import { keepDraftsIn, keptWords } from "../../../../../ui/src/v2/kept-words.ts";
import { keepModelsIn, recentModels, usedModel } from "../../../../../ui/src/v2/recent-models.ts";
import { dropUnsent, unsentBox } from "./unsent-box.ts";
import type { KeyValueStore } from "./stored.ts";

test("another person on the same device, and a signed-out one, find nothing", () => {
  const m = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  const signIn = (person: string): void => keepDraftsIn(unsentBox(store, "spc_1", person, "drafts"));
  signIn("usr_a");
  keptWords("home").set("", "My private note");
  signIn("usr_b");
  assert.equal(keptWords("home").get(""), undefined);

  signIn("usr_a");
  keptWords("phone").set("home:", "Another one");
  dropUnsent(store, "spc_1");
  signIn("usr_a");
  assert.equal(keptWords("phone").get("home:"), undefined);
  keepDraftsIn(null);
});

test("the models picked lately are one person's, and signing out removes them", () => {
  const m = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  const signIn = (person: string): void => keepModelsIn(unsentBox(store, "spc_1", person, "models"));
  signIn("usr_a");
  usedModel("opus");
  signIn("usr_b");
  assert.deepEqual(recentModels(), []);
  signIn("usr_a");
  usedModel("opus");
  dropUnsent(store, "spc_1");
  signIn("usr_a");
  assert.deepEqual(recentModels(), []);
  keepModelsIn(null);
});
