import assert from "node:assert/strict";
import { test } from "node:test";
import { carriedGoal, forgetGoal, keepGoal } from "./carried-goal.ts";

test("the goal typed during setup waits for Home, once, in this window only", () => {
  const kept = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  g["sessionStorage"] = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  try {
    keepGoal("   ");
    assert.equal(carriedGoal(), "", "nothing typed, nothing kept");
    keepGoal(" Keep the customer list tidy ");
    assert.equal(carriedGoal(), "Keep the customer list tidy");
    assert.equal(carriedGoal(), "Keep the customer list tidy", "drawing twice does not lose it");
    forgetGoal();
    assert.equal(carriedGoal(), "");
  } finally {
    delete g["sessionStorage"];
  }
});
