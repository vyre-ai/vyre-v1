// "Catch me up" says who wrote and what was decided, only when more than a screen is new.
import test from "node:test";
import assert from "node:assert/strict";
import { catchUpLine, readCatchUp } from "./catch-up.ts";
import type { SurfaceData } from "../surface.ts";
import type { ThreadView } from "./queries.ts";

const names: Record<string, string> = { usr_sam: "Sam", agt_kit: "Kit" };
const nameOf = (id: string): string => names[id] ?? "Someone";
const summary = { people: [{ id: "usr_sam", count: 9 }, { id: "agt_kit", count: 3 }], tasks: [{}], decisions: [{}, {}], at: [{ text: "@Ari look" }] };

const view = (fresh: number): ThreadView => ({ thread: { id: "th1" }, messages: Array.from({ length: 3 + fresh }, (_, i) => ({ id: "m" + i })), since: "m3" }) as unknown as ThreadView;
const data = (get: () => Promise<unknown>): SurfaceData => ({ get }) as unknown as SurfaceData;

test("the line names who wrote, then what was made and whether I am mentioned", () => {
  assert.equal(catchUpLine(summary, nameOf, "Ari"), "Sam and 1 other wrote. 2 decisions, 1 task and you are mentioned.");
  assert.equal(catchUpLine({ people: [{ id: "agt_kit", count: 12 }], tasks: [], decisions: [], at: [] }, nameOf, "Ari"), "Kit wrote.");
});

test("it is read only when more than a screen is new, and a failed read says nothing", async () => {
  let asked = 0;
  const ok = data(async () => (asked++, summary));
  assert.equal(await readCatchUp(ok, view(9), nameOf, "Ari"), "");
  assert.equal(asked, 0);
  assert.match(await readCatchUp(ok, view(10), nameOf, "Ari"), /^Sam and 1 other wrote\./);
  assert.equal(await readCatchUp(data(() => Promise.reject(new Error("off"))), view(10), nameOf, "Ari"), "");
});
