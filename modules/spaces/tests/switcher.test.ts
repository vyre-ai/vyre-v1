// The Space tile and the first-run checklist: a dot appears when a Space needs the person, whichever Space is open.
// @reads ../migrations/0001_spaces.sql
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handlers } from "../impl.ts";
import { STEP_EVENTS, autoComplete } from "../impl.ts";
import { codeOf, harness } from "../fixtures/db.ts";
import { MAYA, OMAR } from "../fixtures/seed.ts";

test("every spaces capability has a handler and the migration tables exist", () => {
  assert.equal(Object.keys(handlers).length, 25);
  const sql = readFileSync(new URL("../migrations/0001_spaces.sql", import.meta.url), "utf8");
  for (const t of ["spaces_profile", "spaces_star", "spaces_follow", "spaces_onboarding", "spaces_onboarding_state"])
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS "${t}"`));
});

test("the tile shows name, kind, role, and the counts that drive the red dot", async () => {
  const h = harness();
  const quiet = await handlers["spaces.switcher"](h.as(MAYA), {});
  assert.deepEqual(quiet, { name: "Northwind", kind: "team", role: "member", needsYou: 0, unread: 0 });

  const waiting = {
    ...h.as(MAYA),
    attention: { of: () => ({ needsYou: 2, unread: 5 }) },
    directory: { roleName: () => "Admin" },
  };
  const tile = await handlers["spaces.switcher"](waiting, {});
  assert.equal(tile.needsYou, 2);
  assert.equal(tile.unread, 5);
  assert.equal(tile.role, "Admin");

  h.db.run(`UPDATE spaces_profile SET logo_file_id = 'fil_logo1'`);
  assert.equal((await handlers["spaces.switcher"](h.as(MAYA), {})).logoFileId, "fil_logo1");
});

test("a person looking as somebody else still gets their own tile: only an agent reads the tile of the one it works for", async () => {
  const h = harness();
  const seen = {
    ...h.as(MAYA),
    actingFor: "usr_other",
    attention: { of: (who: string) => ({ needsYou: who === MAYA ? 1 : 7, unread: 0 }) },
    directory: { roleName: (who: string) => (who === MAYA ? "Admin" : "Member") },
  };
  const tile = await handlers["spaces.switcher"](seen, {});
  assert.equal(tile.role, "Admin");
  assert.equal(tile.needsYou, 1);
});

test("a dot shows for the other Space that needs you, while you work in this one", async () => {
  const north = harness("spc_north", "Northwind", "team");
  const harbor = harness("spc_harbor", "Northwind", "team");
  const personal = harness("spc_me", "Personal", "personal");
  // the client asks each Space server for its own tile; only Harbor has something waiting on Maya
  const tiles = await Promise.all([
    handlers["spaces.switcher"]({ ...north.as(MAYA), attention: { of: () => ({ needsYou: 0, unread: 3 }) } }, {}),
    handlers["spaces.switcher"]({ ...harbor.as(MAYA), attention: { of: () => ({ needsYou: 1, unread: 0 }) } }, {}),
    handlers["spaces.switcher"](personal.as(MAYA), {}),
  ]);
  const dots = tiles.map((t) => t.needsYou > 0);
  assert.deepEqual(dots, [false, true, false]);
  assert.deepEqual(
    tiles.map((t) => t.kind),
    ["team", "team", "personal"],
  );
  // unread alone never makes a dot: only waiting-on-you does, and a Space answers only for itself
  assert.equal(tiles[0]!.unread, 3);
  assert.equal(tiles[0]!.needsYou, 0);
});

test("a tile is for a signed-in person of a Space that has a profile", async () => {
  const h = harness();
  await assert.rejects(handlers["spaces.switcher"](h.anon, {}), (e) => codeOf(e) === "auth.unauthenticated");
  h.db.run(`DELETE FROM spaces_profile`);
  await assert.rejects(handlers["spaces.switcher"](h.as(MAYA), {}), (e) => codeOf(e) === "validation.not_found");
});

test("the checklist lists five steps, completes them once, and dismisses per person", async () => {
  const h = harness();
  const fresh = await handlers["spaces.onboarding.get"](h.as(MAYA), {});
  assert.equal(fresh.dismissed, false);
  assert.deepEqual(
    fresh.steps.map((s) => s.key),
    ["photo_title", "connect_mailbox", "meet_assistant", "first_project", "import"],
  );
  assert.ok(fresh.steps.every((s) => !s.done && s.title.length > 0));

  await handlers["spaces.onboarding.complete"](h.as(MAYA), { step: "meet_assistant" });
  await handlers["spaces.onboarding.complete"](h.as(MAYA), { step: "meet_assistant" });
  assert.equal(h.events.filter((e) => e.name === "onboarding.step_completed").length, 1);
  const after = await handlers["spaces.onboarding.get"](h.as(MAYA), {});
  assert.deepEqual(
    after.steps.filter((s) => s.done).map((s) => s.key),
    ["meet_assistant"],
  );
  await assert.rejects(
    handlers["spaces.onboarding.complete"](h.as(MAYA), { step: "nonsense" as never }),
    (e) => codeOf(e) === "validation.bad_input",
  );

  await handlers["spaces.onboarding.dismiss"](h.as(MAYA), {});
  await handlers["spaces.onboarding.dismiss"](h.as(MAYA), {});
  assert.equal(h.events.filter((e) => e.name === "onboarding.dismissed").length, 1);
  assert.equal((await handlers["spaces.onboarding.get"](h.as(MAYA), {})).dismissed, true);
  const omar = await handlers["spaces.onboarding.get"](h.as(OMAR), {});
  assert.equal(omar.dismissed, false);
  assert.ok(omar.steps.every((s) => !s.done));
});

test("steps finish by themselves when their event happens", async () => {
  const h = harness();
  assert.deepEqual(STEP_EVENTS, {
    "mailbox.connected": "connect_mailbox",
    "project.created": "first_project",
    "import.completed": "import",
  });
  assert.equal(autoComplete(h.as(MAYA), MAYA, STEP_EVENTS["mailbox.connected"]!), true);
  assert.equal(autoComplete(h.as(MAYA), MAYA, "connect_mailbox"), false);
  const steps = (await handlers["spaces.onboarding.get"](h.as(MAYA), {})).steps;
  assert.equal(steps.find((s) => s.key === "connect_mailbox")!.done, true);
});

test("the eight administration capabilities are real in the module's handler map: none answers not implemented any more", async () => {
  const h = harness();
  for (const cap of [
    "spaces.get",
    "spaces.update",
    "spaces.matrix",
    "spaces.export",
    "spaces.leave",
    "spaces.delete",
    "spaces.transfer_ownership",
    "spaces.switch_address",
  ] as const) {
    // without the host's drivers they refuse as unavailable (a server that has not given them), never as a later packet
    await assert.rejects(handlers[cap](h.as(MAYA), {} as never), (e) => codeOf(e) !== "internal.not_implemented", cap);
  }
});

test("the tile takes its counts from an attention source that answers later", async () => {
  const h = harness();
  const tile = await handlers["spaces.switcher"](
    { ...h.as(MAYA), attention: { of: async () => ({ needsYou: 2, unread: 5 }) } },
    {},
  );
  assert.deepEqual([tile.needsYou, tile.unread], [2, 5]);
});

test("the onboarding screen keeps each flow's steps per person: done, put off, open again, seen once", async () => {
  const h = harness();
  const fresh = await handlers["spaces.onboarding.flow"](h.as(MAYA), { flow: "personal" });
  assert.deepEqual(fresh, { seen: false, steps: [], fresh: true });
  await handlers["spaces.onboarding.mark"](h.as(MAYA), { flow: "personal", step: "ai", state: "done" });
  await handlers["spaces.onboarding.mark"](h.as(MAYA), { flow: "personal", step: "interview", state: "later" });
  await handlers["spaces.onboarding.mark"](h.as(MAYA), { flow: "personal", step: "interview", state: "done" });
  await handlers["spaces.onboarding.mark"](h.as(MAYA), { flow: "personal", step: "ai", state: "open" });
  await handlers["spaces.onboarding.seen"](h.as(MAYA), { flow: "personal" });
  assert.deepEqual(await handlers["spaces.onboarding.flow"](h.as(MAYA), { flow: "personal" }), {
    seen: true,
    steps: [{ key: "interview", state: "done" }],
    fresh: true,
  });
  assert.deepEqual(
    await handlers["spaces.onboarding.flow"](h.as(MAYA), { flow: "member" }),
    { seen: false, steps: [], fresh: true },
    "flows are separate",
  );
  assert.deepEqual(
    await handlers["spaces.onboarding.flow"](h.as(OMAR), { flow: "personal" }),
    { seen: false, steps: [], fresh: true },
    "people are separate",
  );
  await assert.rejects(
    handlers["spaces.onboarding.mark"](h.as(MAYA), { flow: "nope" as never, step: "ai", state: "done" }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  await assert.rejects(
    handlers["spaces.onboarding.mark"](h.as(MAYA), { flow: "team", step: "Bad Step!", state: "done" }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  await assert.rejects(
    handlers["spaces.onboarding.flow"](h.anon, { flow: "team" }),
    (e) => codeOf(e) === "auth.unauthenticated",
  );
});

test("Getting Started is for a new account: the Space says fresh in the first week and not after, so an existing person never sees it appear after an update", async () => {
  const h = harness();
  const DAY = 86_400_000;
  const at = (createdAt: number | null) => ({
    ...h.as(MAYA),
    directory: { roleName: () => "member", createdAt: () => createdAt },
  });
  const now = h.as(MAYA).now();
  assert.equal(
    (await handlers["spaces.onboarding.flow"](at(now - 1000), { flow: "team" })).fresh,
    true,
    "made today: shows",
  );
  assert.equal(
    (await handlers["spaces.onboarding.flow"](at(now - 6 * DAY), { flow: "team" })).fresh,
    true,
    "day six: shows",
  );
  assert.equal(
    (await handlers["spaces.onboarding.flow"](at(now - 30 * DAY), { flow: "team" })).fresh,
    false,
    "30 days: no chip",
  );
  assert.equal(
    (await handlers["spaces.onboarding.flow"](at(null), { flow: "team" })).fresh,
    true,
    "an age the host cannot tell is never read as old",
  );
  assert.equal(
    (await handlers["spaces.onboarding.flow"](h.as(MAYA), { flow: "team" })).fresh,
    true,
    "no directory: a new Space",
  );
});

test("an agent reads the tile as the person it works for, so it knows their role", async () => {
  const h = harness();
  const asked: string[] = [];
  const agent = {
    ...h.as(MAYA),
    principal: { kind: "agent", id: "agt_chief" },
    actingFor: MAYA,
    directory: { roleName: (p: string) => (asked.push(p), "Member") },
    attention: { of: () => ({ needsYou: 4, unread: 9 }) },
  };
  const tile = await handlers["spaces.switcher"](agent, {});
  assert.deepEqual([tile.role, tile.needsYou, tile.unread], ["Member", 0, 0]);
  assert.deepEqual(asked, [MAYA]);
  const { actingFor: _nobody, ...alone } = agent;
  await assert.rejects(handlers["spaces.switcher"](alone, {}), (e) => codeOf(e) === "auth.unauthenticated");
});
