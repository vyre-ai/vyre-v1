// Whose words are looked through for a typed key, and among whose items the same key is looked for.
import assert from "node:assert/strict";
import test from "node:test";
import { allWithoutKeys } from "../src/ctx/pasted-vault.ts";

const KEY = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
type Item = { name: string; handle: string; scope: string };

/** A Vault that answers with these items, under the name that was looked for. */
function vault(kind: string, scopes: Array<[scope: string, handle: string]>) {
  const asked: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const call = async (cap: string, given: unknown): Promise<unknown> => {
    const input = given as Record<string, unknown>;
    asked.push({ cap, input });
    if (cap === "vault.folders.list") return { folders: [{ id: "vfd_mine" }] };
    if (cap === "vault.items.list") return { items: scopes.map(([scope, handle]): Item => ({ name: String(input["q"]), handle, scope })) };
    return { item: { name: String(input["name"]), handle: "#new", scope: "mine" } };
  };
  return { asked, ctx: { principal: { kind, id: "one" }, trace: { traceId: "tr" }, call } };
}
const saved = (v: ReturnType<typeof vault>): number => v.asked.filter((a) => a.cap === "vault.item.put").length;

test("only the words of a person are looked through", async () => {
  for (const kind of ["agent", "service"]) {
    const v = vault(kind, []);
    assert.deepEqual(await allWithoutKeys(v.ctx, [`use ${KEY}`]), [`use ${KEY}`], kind);
    assert.deepEqual(v.asked, [], `${kind}: the Vault is not touched`);
  }
  const v = vault("person", []);
  assert.deepEqual(await allWithoutKeys(v.ctx, [`use ${KEY}`]), ["use #new"]);
  assert.equal(saved(v), 1);
});

test("the same key is looked for among the person's own items only", async () => {
  const shared = vault("person", [["space", "#theirs"]]);
  assert.deepEqual(await allWithoutKeys(shared.ctx, [KEY]), ["#new"], "an item of the same name that others share is not taken");
  assert.equal(saved(shared), 1);
  const both = vault("person", [["space", "#theirs"], ["mine", "#mine"]]);
  assert.deepEqual(await allWithoutKeys(both.ctx, [KEY]), ["#mine"]);
  assert.equal(saved(both), 0, "found, so not kept twice");
  assert.equal(both.asked.find((a) => a.cap === "vault.folders.list")!.input["scope"], "mine");
});
