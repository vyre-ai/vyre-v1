// Every memory action that changes something is decided for Plan mode: refused to an agent there, or named below as Vyre's own housekeeping. A new one turns this red until somebody decides.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NOT_IN_PLAN } from "../lib/chat-mode.ts";

/** Vyre's own upkeep after a turn or on a timer: it saves nothing an agent chose to say. */
const HOUSEKEEPING = new Set(["memory.archive_sweep", "memory.capture", "memory.index_graph", "memory.maintain", "memory.recall.record", "memory.source_removed"]);

test("every memory action that changes something is decided for Plan mode", () => {
  const registry = JSON.parse(readFileSync(new URL("../generated/registry.json", import.meta.url), "utf8")) as Record<string, unknown>;
  const list = (Array.isArray(registry) ? registry : (registry["capabilities"] ?? Object.values(registry))) as Array<{ name: string; effects?: string }>;
  const writes = list.filter((c) => c.name?.startsWith("memory.") && c.effects !== "read").map((c) => c.name);
  assert.ok(writes.includes("memory.profile.suggest"), "the registry was read");
  assert.deepEqual(writes.filter((n) => !NOT_IN_PLAN.has(n) && !HOUSEKEEPING.has(n)), []);
});
