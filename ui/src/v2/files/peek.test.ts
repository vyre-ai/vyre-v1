// The small picture of a file in the list follows the file: after a change it shows the new words, not the ones it was first read with.
import test from "node:test";
import assert from "node:assert/strict";
import { loadPeeks } from "./extras.ts";
import type { Peek } from "./preview.ts";
import type { Node } from "./queries.ts";
import type { SurfaceData } from "../surface.ts";

test("a changed file is read again for its picture, and an unchanged one is not", async () => {
  let words = "Call Dana on Friday.";
  let reads = 0;
  const data = { get: async (q: string) => (q === "files.place.text" ? (reads++, { text: words }) : { items: [] }) } as unknown as SurfaceData;
  const peeks = new Map<string, Peek>();
  const plan = (at: number): Node => ({ id: "fil_1", kind: "file", name: "plan.md", at }) as Node;
  assert.equal(await loadPeeks(data, [plan(1)], peeks), true);
  assert.equal(await loadPeeks(data, [plan(1)], peeks), false);
  assert.equal(reads, 1);
  words = "Call Dana on Tuesday.";
  assert.equal(await loadPeeks(data, [plan(2)], peeks), true);
  assert.equal(peeks.get("fil_1")?.text, "Call Dana on Tuesday.");
});
