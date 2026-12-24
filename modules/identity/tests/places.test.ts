// Joining against the license's places: the last one goes to one newcomer, however close together two of them accept.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { codeOf, DEVICE, harness, KEYS } from "./wire.ts";

test("two who accept together cannot both take the last place, and the one turned away is left with no account", async () => {
  const h = harness();
  const accepted: string[] = [];
  const invites = {
    peek: (code: string) => ({ inviteId: `inv_${code}`, role: "rol_member", groups: [], invitedBy: "usr_admin" }),
    accept: (_inviteId: string, personId: string) => void accepted.push(personId),
  };
  const ctx = { ...h.anon, invites, places: { full: () => (accepted.length >= 1 ? 3 : null) } };
  const join = (code: string, username: string) =>
    handlers["invites.accept_create_account"](ctx, { code, username, password: "a long enough password", keys: KEYS, ...DEVICE });
  const [first, second] = await Promise.allSettled([join("a", "ana"), join("b", "ben")]);
  assert.equal(first.status, "fulfilled", first.status === "rejected" ? String(first.reason?.message ?? first.reason) : "");
  assert.equal(second.status, "rejected");
  assert.equal(second.status === "rejected" && codeOf(second.reason), "permission.limit");
  assert.equal(accepted.length, 1);
  assert.equal(h.db.all(`SELECT * FROM identity_accounts`).length, 1);
});
