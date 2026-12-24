// Names in the removal list: each kind is asked through the read its own screen makes, as the one looking. No read, a refusal or a failure means no name.
import test from "node:test";
import assert from "node:assert/strict";
import { namesFor } from "../src/seams/owned-names.ts";

const admin = { principal: { kind: "person" as const, id: "usr_admin" } };
const thing = (type: string, id: string) => ({ type, id, title: `Title of ${id}` });
const world = (open: string[]) => {
  const asked: { cap: string; as: unknown }[] = [];
  return {
    asked,
    d: {
      call: async (_: string, i: unknown) => open.includes((i as { id: string }).id),
      reads: async (cap: string, input: Record<string, unknown>, as: unknown) => {
        asked.push({ cap, as });
        return Object.values(input).some((v) => open.includes(String(v)));
      },
    },
  };
};
const KINDS = [
  "agents",
  "automations",
  "channels",
  "files",
  "mailbox_connections",
  "private_chats",
  "projects",
  "records",
];

test("every kind names what the one looking can open, and nothing else", async () => {
  for (const kind of KINDS) {
    const { d, asked } = world(["mine_1"]);
    const got = await namesFor(d, admin, kind, [thing("company", "mine_1"), thing("company", "theirs_1")]);
    assert.deepEqual(
      got.map((x) => x.id),
      ["mine_1"],
      kind,
    );
    for (const a of asked) assert.deepEqual(a.as, admin, "asked as the one looking");
  }
});

test("a person's own secrets, routines and memory are never named, and neither is a kind nobody knows", async () => {
  for (const kind of ["vault_mine", "routines", "memory_from_you", "something_new"])
    assert.deepEqual(await namesFor(world(["x_1"]).d, admin, kind, [thing("x", "x_1")]), [], kind);
});

test("nobody looking, or a read that breaks: no name", async () => {
  assert.deepEqual(await namesFor(world(["mine_1"]).d, undefined, "files", [thing("file", "mine_1")]), []);
  const broken = async () => {
    throw new Error("down");
  };
  for (const kind of KINDS)
    assert.deepEqual(await namesFor({ call: broken, reads: broken }, admin, kind, [thing("x", "mine_1")]), [], kind);
});
