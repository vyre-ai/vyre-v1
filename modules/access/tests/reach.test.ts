// access.reach (owner, 4 Nov): the level the caller holds on each of a list of things, in one call; a thing that does not exist answers the same as one the caller cannot see.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { REACH_MAX } from "../handlers/reach.ts";
import { world } from "../fixtures/askworld.ts";

const FOLDERS = [
  { type: "folder", id: "fld_1" },
  { type: "folder", id: "fld_2" },
  { type: "folder", id: "fld_nope" },
  { type: "file", id: "fld_1" },
] as never;

const levels = async (who: string): Promise<string[]> => {
  const { h } = world();
  const out = await handlers["access.reach"](h.as(who), { items: FOLDERS });
  return out.items.map((x) => x.level);
};

test("each person gets the level they hold on each thing, and none for what they cannot open", async () => {
  assert.deepEqual(
    await levels("usr_mgr"),
    ["manage", "none", "none", "none"],
    "a Manage holder on one folder, nothing on the other, nothing on a made-up id or the wrong type",
  );
  assert.deepEqual(await levels("usr_maya"), ["view", "none", "none", "none"]);
  assert.deepEqual(await levels("usr_other"), ["none", "none", "none", "none"]);
});

test("a thing that does not exist answers exactly as one the caller cannot see", async () => {
  const { h } = world();
  const out = await handlers["access.reach"](h.as("usr_other"), {
    items: [
      { type: "folder", id: "fld_1" },
      { type: "folder", id: "fld_nope" },
    ],
  } as never);
  assert.deepEqual(
    out.items.map((x) => ({ level: x.level, title: "title" in x ? x.title : undefined })),
    [
      { level: "none", title: undefined },
      { level: "none", title: undefined },
    ],
  );
});

test("the title comes only with a level, and the answer keeps the order of the question", async () => {
  const { h } = world();
  const out = await handlers["access.reach"](h.as("usr_maya"), {
    items: [
      { type: "folder", id: "fld_2" },
      { type: "folder", id: "fld_1" },
    ],
  } as never);
  assert.deepEqual(
    out.items.map((x) => [x.id, x.level, x.title ?? null]),
    [
      ["fld_2", "none", null],
      ["fld_1", "view", "Rivera matters"],
    ],
  );
});

test("a batch is capped, so one call cannot ask about everything", async () => {
  const { h } = world();
  const items = Array.from({ length: REACH_MAX + 50 }, (_, i) => ({ type: "folder", id: `fld_${i}` }));
  const out = await handlers["access.reach"](h.as("usr_maya"), { items } as never);
  assert.equal(out.items.length, REACH_MAX);
});

test("a thing closed to the added people says so, and only to someone who can open it", async () => {
  const { h, store } = world();
  const folder = store.resources.get("fld_1")!;
  store.resources.set("fld_1", { ...folder, row: { ...folder.row, audience: "added" } });
  store.bump();
  const ask = async (who: string) => (await handlers["access.reach"](h.as(who), { items: FOLDERS })).items.map((x) => ("limited" in x ? x.limited : false));
  assert.deepEqual(await ask("usr_maya"), [true, false, false, false]);
  assert.deepEqual(await ask("usr_other"), [false, false, false, false], "someone who cannot open it is told nothing about it");
});

test("a thing inside a closed one says so too, however deep it lies", async () => {
  const { h, store } = world();
  const top = store.resources.get("fld_1")!;
  store.resources.set("fld_1", { ...top, row: { ...top.row, audience: "added" } });
  store.resources.set("fld_kid", { ...top, id: "fld_kid", parentId: "fld_1", row: { name: "In between" } });
  store.resources.set("fld_grand", { ...top, id: "fld_grand", parentId: "fld_kid", row: { name: "Project files" } });
  store.bump();
  const items = [{ type: "folder", id: "fld_grand" }] as never;
  const [mine] = (await handlers["access.reach"](h.as("usr_mgr"), { items })).items;
  assert.equal(mine!.level, "manage");
  assert.equal(mine!.limited, true);
});
