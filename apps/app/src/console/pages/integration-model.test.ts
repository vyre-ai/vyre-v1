import test from "node:test";
import assert from "node:assert/strict";
import { selectedVaultHandles, scopeTokens, connectorKeyProblem } from "./integration-model.ts";
test("Only selected authorized Vault metadata handles and fields become connection secret references", () => {
  const items = [{ handle: "#Support", fieldKeys: ["api_key"], yourLevel: "use" }];
  assert.deepEqual(selectedVaultHandles([{ name: "Token" }], { Token: "#Support.api_key" }, items), {
    Token: "#Support.api_key",
  });
  assert.throws(() => selectedVaultHandles([{ name: "Token" }], { Token: "raw-secret" }, items));
  assert.throws(() => selectedVaultHandles([{ name: "Token" }], { Token: "#Support.missing" }, items));
  // "view" is above "use" on the Vault ladder, so someone who reads it may also use it
  assert.deepEqual(
    selectedVaultHandles([{ name: "Token" }], { Token: "#Support.api_key" }, [{ ...items[0]!, yourLevel: "view" }]),
    { Token: "#Support.api_key" },
  );
});
test("Provider scope tokens stay explicit and stable without invented permissions", () => {
  assert.deepEqual(scopeTokens("read:contacts, read:contacts, write:tasks"), ["read:contacts", "write:tasks"]);
  assert.ok(connectorKeyProblem("Bad Key"));
  assert.equal(connectorKeyProblem("support_api"), "");
});
