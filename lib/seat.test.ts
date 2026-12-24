import assert from "node:assert/strict";
import test from "node:test";
import { inSeat } from "./seat.ts";
import type { SeatFacts } from "./seat.ts";

const facts = (people: Record<string, string[]>): SeatFacts => ({
  info: (id) => (people[id] ? { p: { kind: "person", status: "active" }, keys: new Set(people[id]) } : null),
  allPrincipals: () => Object.keys(people).map((id) => ({ id, kind: "person" })),
});

test("a role is the same role however the Space wrote it down: owner or rol_owner", () => {
  for (const owner of ["role:owner", "role:rol_owner"]) {
    const f = facts({ usr_o: [owner], usr_m: ["role:member"] });
    assert.equal(inSeat(f, { kind: "role", id: "rol_admin" }, "usr_o"), true, `${owner} counts as an admin`);
    assert.equal(inSeat(f, { kind: "role", id: "owner" }, "usr_o"), true);
    assert.equal(inSeat(f, { kind: "role", id: "rol_admin" }, "usr_m"), false);
  }
  const f = facts({ usr_o: ["role:owner"], usr_a: ["role:admin"] });
  assert.equal(inSeat(f, { kind: "role", id: "rol_admin" }, "usr_a"), true);
});
