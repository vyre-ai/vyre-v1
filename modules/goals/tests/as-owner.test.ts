// Who may work with the rights of a goal's owner: only the server itself. An Automation, a form and a site are services too, and they stay who they are.
import test from "node:test";
import assert from "node:assert/strict";
import { asOwner, asPerson, setGoalsHost } from "../host.ts";
import type { Goal, GoalsCtx } from "../projections.ts";

const goal = { id: "gol_1", owner: "usr_olivia" } as Goal;
const asked: string[] = [];
const ctxOf = (kind: string, id: string): GoalsCtx =>
  ({ principal: { kind, id }, depth: 1, space: "spc_core", call: async () => `as ${id}` }) as unknown as GoalsCtx;
const outsiders = [
  ["an Automation", "service", "svc_0123456789abcdef0123456789abcdef"],
  ["a form", "service", "svc_form_contact"],
  ["a site", "service", "svc_site_0a1b"],
  ["a service nobody knows", "service", "svc_other"],
  ["a member", "person", "usr_noah"],
  ["an agent", "agent", "agt_writer"],
  ["a person with the server's name", "person", "svc_host"],
] as const;

const from: unknown[] = [];
test.before(() => setGoalsHost({ readAs: async (_ctx, who, cap, _input, opts) => (asked.push(`${who.person} ${cap}`), from.push(opts?.madeFrom), "opened") }));
test.after(() => setGoalsHost(null));

test("the server itself reads as the goal's owner, and as the person who sent a file", async () => {
  asked.length = 0;
  const host = ctxOf("service", "svc_host");
  assert.equal(await asOwner(host, goal).call!("files.get", {}), "opened");
  assert.equal(await asPerson(host, "usr_noah").call!("files.get", {}), "opened");
  assert.deepEqual(asked, ["usr_olivia files.get", "usr_noah files.get"]);
});

for (const [what, kind, id] of outsiders)
  test(`${what} never gets the rights of the goal's owner or of another person`, async () => {
    asked.length = 0;
    const ctx = ctxOf(kind, id);
    assert.equal(await asOwner(ctx, goal).call!("files.get", {}), `as ${id}`, "stays who it is");
    await assert.rejects(async () => asPerson(ctx, "usr_olivia").call!("files.get", {}), /only the server itself/i);
    assert.deepEqual(asked, [], "nothing was opened as somebody else");
  });

test("what the server makes as the goal's owner still says which goal its words came from", async () => {
  from.length = 0;
  await asOwner(ctxOf("service", "svc_host"), goal).call!("files.folder.create", {}, { madeFrom: [goal.id] });
  assert.deepEqual(from, [[goal.id]]);
});
