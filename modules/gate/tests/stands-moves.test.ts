// The question about a move says who gets it there and what is in the folder. Anything new in either makes a yes stale, and what can not be told lets nothing go.
import test from "node:test";
import assert from "node:assert/strict";
import type { MoveLook } from "../../../packages/contracts/src/ctx.ts";
import { harness } from "../fixtures/db.ts";
import { standsFor } from "../stands.ts";

const who = { principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_olivia" };
const none: MoveLook = { opens: [], opensAndChanges: [], changes: [], onPages: [], pages: [], named: [], inside: [] };
const person = (id: string) => ({ kind: "person", id });
function world(first: Partial<MoveLook>) {
  let look: Partial<MoveLook> | null = first;
  const asked: string[] = [];
  const h = harness({ readAs: true });
  h.callee("access.principals.get", (i: { principal: { id: string } }) => {
    if (i.principal.id === "usr_hidden") throw new Error("no");
    return { principal: { name: i.principal.id.slice(4) } };
  });
  const ctx = { ...h.ctxFor("gate.park", { id: "usr_olivia" }), moveLook: async (asker: string, mover: string) => { asked.push(`${asker} ${mover}`); if (look === null) throw new Error("not now"); return { ...none, ...look }; } };
  return { asked, set: (l: Partial<MoveLook> | null) => (look = l), see: (on: object = ctx) => standsFor(on as typeof ctx, "files.folder.move", { folderId: "fld_1", toParentId: "fld_2" }, who), without: { ...ctx, moveLook: undefined } };
}
const file = (id: string, name: string | null = `${id}.md`, mark = "1") => ({ id, name, mark });

test("the card names everybody who gets it, what they can do, and what is in the folder", async () => {
  const w = world({ opens: [person("usr_tess"), person("usr_hidden")], changes: [{ kind: "group", id: "grp_everyone" }], pages: [{ id: "sit_1", access: "public" }], inside: [file("fil_1"), file("fil_2", null)] });
  assert.deepEqual((await w.see()).about, [
    "Can open it there: tess, somebody you can not see",
    "Can only open it now, and change it there: everyone in the Space",
    "It would be on a page on the web there",
    "In the folder (2): fil_1.md, 1 you can not open here",
  ]);
  assert.deepEqual(w.asked, ["usr_olivia agt_1"], "read for the person the agent works for");
  w.set({ inside: Array.from({ length: 40 }, (_, i) => file(`fil_${i}`)) });
  assert.match((await w.see()).about[0]!, /^In the folder \(40\): fil_0\.md.*fil_29\.md, 10 more$/);
});

test("a new file, new words, a new person or a higher level changes the mark; the same things in another order do not", async () => {
  const start = { opens: [person("usr_tess"), person("usr_ben")], inside: [file("fil_1"), file("fil_2")] };
  const w = world(start);
  const { mark } = await w.see();
  w.set({ opens: [...start.opens].reverse(), inside: [...start.inside].reverse() });
  assert.equal((await w.see()).mark, mark);
  for (const next of [
    { ...start, inside: [...start.inside, file("fil_3", null)] },
    { ...start, inside: [file("fil_1"), file("fil_2", "fil_2.md", "2")] },
    { ...start, opens: [...start.opens, person("usr_mia")] },
    { ...start, opens: [person("usr_ben")], opensAndChanges: [person("usr_tess")] },
    { ...start, pages: [{ id: "sit_1", access: "space" }] },
    { ...start, named: [{ kind: "agent", id: "agt_9", level: "view" }] },
  ]) {
    w.set(next);
    assert.notEqual((await w.see()).mark, mark);
  }
});

test("when it can not be told, nothing goes out on it", async () => {
  const w = world({});
  assert.equal((await w.see()).unread, false);
  w.set(null);
  assert.equal((await w.see()).unread, true);
  assert.equal((await w.see(w.without)).unread, true, "a server that has no such look");
});
