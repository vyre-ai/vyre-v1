import test from "node:test";
import assert from "node:assert/strict";
import { viewAccount } from "./account.ts";

test("a Space whose sign-in ran out says so on its row; the others say only their name", () => {
  const html = viewAccount({ name: "Jordan Lee", email: "", away: false, spaces: [{ id: "a", n: "Northwind", current: true }, { id: "b", n: "Old Firm", current: false, here: true, signIn: true }] });
  const rows = html.split("data-a=\"switchspace\"").slice(1).map((r) => r.split("</button>")[0] ?? "");
  assert.equal(rows[0]?.includes("Sign in again"), false);
  assert.ok(rows[1]?.includes("Old Firm") && rows[1].includes("Sign in again"));
});

test("the face at the top is the signed-in person, not a sample one", () => {
  const html = viewAccount({ name: "Priya Shah", email: "", away: false, spaces: [] });
  assert.ok(html.split("<b>Priya Shah</b>")[0]?.includes(">P</span>"));
});
