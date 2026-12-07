// A removed member's username is free for the next invite (Meier, 30 Nov 2026: the old account kept the name and five joins failed with "that username is taken"). The consumer renames the account of a
// removed person to a name no one can type; the person id, and with it every audit line, stays. A suspended person keeps their name (no event is read for that).
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, removedName } from "../impl.ts";
import { accountByName } from "../projections.ts";

const run = consumers["identity.free_username"];

/** An accounts table in memory, the one statement the consumer runs, and the lookup identity's own join uses. */
function world() {
  const rows = new Map<string, string>([
    ["usr_old", "irfad"],
    ["usr_other", "dana"],
  ]);
  const ctx = {
    db: {
      run: (sql: string, name: string, id: string) => {
        assert.match(
          sql,
          /^UPDATE identity_accounts SET username = \? WHERE person_id = \? AND username NOT LIKE '~removed-%'$/,
        );
        const now = rows.get(id);
        if (now !== undefined && !now.startsWith("~removed-")) rows.set(id, name);
      },
      all: (_sql: string, username: string) =>
        [...rows].filter(([, n]) => n === username).map(([person_id, n]) => ({ person_id, username: n })),
    },
  };
  return { ctx, rows };
}

test("removing a member frees the username, keeps the person id, and touches no one else", () => {
  assert.deepEqual(run.on, ["member.removed"]);
  const w = world();
  assert.ok(accountByName(w.ctx as never, "irfad"), "taken before");
  run.run(w.ctx, { payload: { personId: "usr_old" } });
  assert.equal(accountByName(w.ctx as never, "irfad"), undefined, "free after");
  assert.equal(w.rows.get("usr_old"), removedName("usr_old"));
  assert.equal(w.rows.get("usr_other"), "dana");
  assert.ok(!/^[a-z0-9._-]{2,32}$/.test(removedName("usr_old")), "no one can type the tombstone as a username");
});

test("it runs again without harm, and an event with no person changes nothing", () => {
  const w = world();
  run.run(w.ctx, { payload: { personId: "usr_old" } });
  run.run(w.ctx, { payload: { personId: "usr_old" } });
  run.run(w.ctx, { payload: {} });
  assert.equal(w.rows.get("usr_old"), removedName("usr_old"));
  assert.equal(w.rows.get("usr_other"), "dana");
});

// A person removed before this build (the consumer starts at the end of the log, so it never saw the removal) is freed by the sweep, from access's own list of removed people. Meier, 1 Dec 2026: "irfad".
test("the sweep frees the username of a person removed before the consumer existed, page by page, and leaves a suspended or active person alone", async () => {
  const w = world();
  w.rows.set("usr_gone2", "maya");
  const asked: unknown[] = [];
  const pages: Record<string, { principals: Array<{ id: string }>; next?: string }> = {
    first: { principals: [{ id: "usr_old" }], next: "p2" },
    p2: { principals: [{ id: "usr_gone2" }, { id: "" }] },
  };
  const ctx = {
    ...w.ctx,
    call: async (cap: string, input: { cursor?: string }) => {
      asked.push([cap, input]);
      assert.equal(cap, "access.principals.list");
      assert.deepEqual(
        [(input as { kind?: string }).kind, (input as { status?: string }).status],
        ["person", "removed"],
      );
      return pages[input.cursor ?? "first"];
    },
  };
  const { periodic, freeRemovedUsernames } = await import("../impl.ts");
  assert.equal(
    periodic["identity.free_removed_names"].immediate,
    true,
    "at boot, so an update frees the names at once",
  );
  const freed = await freeRemovedUsernames(ctx);
  assert.deepEqual(freed, ["usr_old", "usr_gone2"]);
  assert.equal(asked.length, 2);
  assert.equal(accountByName(ctx as never, "irfad"), undefined);
  assert.equal(accountByName(ctx as never, "maya"), undefined);
  assert.equal(w.rows.get("usr_other"), "dana", "a person access did not list as removed keeps their name");
  assert.deepEqual(await freeRemovedUsernames(ctx), ["usr_old", "usr_gone2"], "again is harmless");
  assert.equal(w.rows.get("usr_old"), removedName("usr_old"));
});
