import test from "node:test";
import assert from "node:assert/strict";
import { readShorter } from "./shorter.ts";

const LONG = "Use for recording transactions, reconciling accounts and kee";
const people = [{ id: "agt_books", name: LONG, agent: true }, { id: "agt_dex", name: "Dex", agent: true }];
const row = { name: LONG, role: LONG + "ping the books", kind: "agent", ownerId: "usr_noah" };
const reads = (role: string, a: object = row) => ({ agent: async () => a, role: async () => role });

test("the owner of an agent named by its description is offered a short name", async () => {
  assert.deepEqual(await readShorter(reads("member"), people, ["agt_books"], "usr_noah"), { id: "agt_books", to: "Bookkeeper" });
});
test("an admin is offered it too; a member who does not own the agent is not", async () => {
  assert.equal((await readShorter(reads("admin"), people, ["agt_books"], "usr_mia"))?.to, "Bookkeeper");
  assert.equal(await readShorter(reads("member"), people, ["agt_books"], "usr_mia"), null);
});
test("nothing is offered in a chat the agent is not in, for a short name, or for a long name chosen on purpose", async () => {
  assert.equal(await readShorter(reads("owner"), people, ["agt_dex"], "usr_noah"), null);
  assert.equal(await readShorter(reads("owner", { ...row, role: "Keeps the books" }), people, ["agt_books"], "usr_noah"), null);
});
