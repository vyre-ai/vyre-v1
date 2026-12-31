// A held delete carries the name of the thing only when the server read it for everybody the request is about.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, type Harness } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { goneName } from "../handlers/hold-gone.ts";

const goneOf = async (h: Harness, capName: string, input: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<unknown> => {
  await h.call("gate.park", parkInput({ capName, input, act: "delete", ...more }), as(bot));
  return (h.callsTo("tasks.create")[0]!.input as { blocks: { data: Record<string, unknown> }[] }).blocks[0]!.data["gone"];
};
const world = (): Harness => {
  const h = harness({ readAs: true });
  h.callee("access.principals.get", () => ({ principal: { name: "Mira" } }));
  return h;
};

test("the name is the server's, never the one in the call", async () => {
  const h = world();
  h.callee("files.get", () => ({ file: { name: "payroll\u202E.xlsx" } }));
  assert.equal(await goneOf(h, "files.purge", { fileId: "f_1", name: "tmp.txt" }), "payroll\\u202e.xlsx", "and a hidden character shows");
  const v = world();
  v.callee("vault.item.get", () => ({ item: { name: "Bank" } }));
  assert.equal(await goneOf(v, "vault.item.delete", { itemId: "i_1", title: "Old wifi" }), "Bank");
});

test("no name when it can not be read, when it is no delete of one thing, or when the yes is for the rest of a job", async () => {
  assert.equal(await goneOf(world(), "files.delete", { fileId: "f_1", name: "tmp.txt" }), undefined);
  assert.equal(await goneOf(world(), "files.trash.empty", {}), undefined);
  const h = world();
  h.callee("files.get", () => ({ file: { name: "Payroll" } }));
  assert.equal(await goneOf(h, "files.delete", { fileId: "f_1" }, { threadId: "thr_top", rest: { person: alice.id, threadId: "thr_top" } }), undefined);
});

test("everybody the request is about must read the same name", async () => {
  const seen: Record<string, string> = { usr_a: "Payroll", usr_b: "Payroll", usr_c: "Other" };
  const ctx = { readAs: async (who: { principal: { id: string } }) => { const name = seen[who.principal.id]; if (!name) throw new Error("no"); return { file: { name } }; } } as unknown as Parameters<typeof goneName>[0];
  const of = (...ids: string[]) => goneName(ctx, "files.delete", { fileId: "f_1" }, ids.map((id) => ({ kind: "person", id })));
  assert.equal(await of("usr_a", "usr_b"), "Payroll");
  assert.equal(await of("usr_a", "usr_c"), undefined);
  assert.equal(await of("usr_a", "usr_x"), undefined);
  assert.equal(await goneName(ctx, "files.delete", { fileId: "f_1" }, [{ kind: "role", id: "usr_a" }]), undefined, "only people are read for");
  seen["usr_a"] = "x".repeat(200);
  assert.equal(await of("usr_a"), "x".repeat(200));
  seen["usr_a"] = "x".repeat(201);
  assert.equal(await of("usr_a"), undefined, "a name too long to say whole is not said");
});
