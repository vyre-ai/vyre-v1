// members.list: the people I can see, asked of access as the caller so reach is decided in one place. It shows who a person is (name, title, roles, status) and nothing about how they sign in.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { codeOf, harness } from "../fixtures/db.ts";
import { registry } from "../../../generated/registry.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";

function world() {
  const h = harness();
  h.person("usr_bob", "Bob Ng");
  h.person("usr_cara", "Cara Diaz", ["rol_admin"]);
  h.person("usr_dan", "Dan Osei").status = "suspended";
  return h;
}

test("a member lists the active people with their roles, and the answer matches the contract", async () => {
  const h = world();
  const out = await handlers["members.list"](h.as("usr_bob"), {});
  const by = (id: string) => out.people.find((p: { id: string }) => p.id === id);
  assert.deepEqual(by("usr_bob"), { id: "usr_bob", name: "Bob Ng", status: "active", roles: ["rol_member"] });
  assert.deepEqual(by("usr_cara"), { id: "usr_cara", name: "Cara Diaz", status: "active", roles: ["rol_admin"] });
  assert.equal(by("usr_dan"), undefined, "a suspended person is not in the default list");
  const def = registry.capabilities.find((c) => c.name === "members.list")!;
  assert.deepEqual(validate(def.output, out, "", registry.$defs), []);
});

test("it asks access once, as the caller, and passes the filter on: a name, or another status", async () => {
  const h = world();
  h.calls.length = 0;
  const named = await handlers["members.list"](h.as("usr_bob"), { q: "cara" });
  assert.deepEqual(named.people.map((p: { id: string }) => p.id), ["usr_cara"]);
  const gone = await handlers["members.list"](h.as("usr_bob"), { status: "suspended" });
  assert.deepEqual(gone.people.map((p: { id: string }) => p.id), ["usr_dan"]);
  assert.deepEqual(h.calls.map((c) => c.cap), ["access.principals.list", "access.principals.list"]);
  assert.deepEqual(h.calls[0]!.input, { kind: "person", status: "active", q: "cara", limit: 100 });
});

test("nothing about how a person signs in is in the answer", async () => {
  const h = world();
  const out = await handlers["members.list"](h.as("usr_bob"), {});
  for (const p of out.people) assert.deepEqual(Object.keys(p).sort(), ["id", "name", "roles", "status"]);
});

test("when access cannot be asked the person hears so, and no list is made up", async () => {
  const h = world();
  h.world.failing.add("access.principals.list");
  const e = await handlers["members.list"](h.as("usr_bob"), {}).catch((x: unknown) => x);
  assert.notEqual(codeOf(e), undefined);
});
