// A record page opens with what this device already holds, and loses it the moment the Space says no.
import test from "node:test";
import assert from "node:assert/strict";
import { DataError } from "../provider/types.ts";
import { createRowReader } from "./row-first.ts";
import type { SurfaceData } from "../surface.ts";

const answers: Record<string, unknown> = {
  "data.row.people": [],
  "data.row.agents": [],
  "data.row.type": { key: "lead", plural: "Leads", titleField: "name", fields: [{ key: "name", title: "Name" }] },
  "data.row.record": { fields: { name: "Northgate" } },
  "data.row.activity": { entries: [] },
  "data.row.threads": { threads: [] },
  "data.row.tasks": { tasks: [] },
  "data.row.comments": [],
  "data.row.source": {},
};
const space = (saved: Record<string, unknown>, get: (q: string) => Promise<unknown>): SurfaceData => ({ get, saved: (q: string) => saved[q] }) as unknown as SurfaceData;
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));
const never = (): Promise<unknown> => new Promise(() => undefined);
const refused = async (): Promise<unknown> => {
  throw new DataError("No.", "permission.denied");
};

test("what is saved is shown before the Space has answered", async () => {
  const r = createRowReader(space(answers, never), "lead~rec_1", () => 0, () => undefined);
  void r.load();
  await settle();
  assert.equal(r.page?.title, "Northgate");
});

test("a saved page leaves the screen when the Space refuses the record", async () => {
  let shown = 0;
  let go: () => void = () => undefined;
  const wait = new Promise<void>((done) => (go = done));
  const r = createRowReader(space(answers, async () => (await wait, refused())), "lead~rec_1", () => 0, () => shown++);
  const loading = r.load();
  await settle();
  assert.equal(r.page?.title, "Northgate");
  go();
  await loading;
  assert.equal(r.page, null);
  assert.equal(r.problem, "This is not here, or you may not see it.");
});

test("with only a part saved the page waits for the Space instead of showing half of it", async () => {
  const r = createRowReader(space({ "data.row.record": answers["data.row.record"] }, never), "lead~rec_1", () => 0, () => undefined);
  void r.load();
  await settle();
  assert.equal(r.page, null);
});
