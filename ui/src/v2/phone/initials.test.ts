import test from "node:test";
import assert from "node:assert/strict";
import { viewAccount } from "./account.ts";
import { bodyOf, emptyData } from "./screens.ts";

// The computer shows two letters for a person (Jordan Lee is JL), so the phone shows the same two.
test("a person has the same two letters on phone Home and in their account", () => {
  const account = viewAccount({ name: "Jordan Lee", email: "", away: false, spaces: [] });
  assert.match(account, /class="vf"[^>]*>JL</);
  const home = bodyOf("home", { ...emptyData(), me: "Jordan Lee", home: { space: "Acme", cards: [], needs: 0, messages: 0 } as never }, { draft: "", menu: false, navOpen: false } as never);
  assert.match(home, /class="vf"[^>]*>JL</);
});
