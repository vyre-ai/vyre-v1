// Who is who on every screen: a deleted agent, somebody\x27s own agent and a person who left are named, never "An agent" or "Someone".
import test from "node:test";
import assert from "node:assert/strict";
import { forgetNames, whoName } from "../../../../lib/who.ts";
import { createMaps } from "../goal/live.ts";
import { factsOf } from "../chatmenu/chatmenu.ts";
import { labelOf } from "../data/field-cols.ts";
import { nameOf as faceName } from "../faces/index.ts";
import { agName } from "../run/words.ts";
import { readShares } from "../share/model.ts";
import { createLiveProvider } from "./index.ts";
import { clock, fakeClient } from "./fake-client.ts";
import type { ColDef } from "../data/queries.ts";

const NAMES: Record<string, string> = { agt_gone: "Old Keeper", agt_hers: "Ruby Stone (Agent)", usr_left: "Lee Park" };
const PLAIN = /^(An agent|Someone)$/;

function signedIn(viewer: string, directory: { id: string; name: string }[] = Object.entries(NAMES).map(([id, name]) => ({ id, name }))) {
  const session = { read: (k: string) => (k === "me" ? { id: viewer } : k === "space" ? { id: "spc_1" } : k === "principals" ? directory : null), subscribe: () => () => {} };
  return Object.assign(fakeClient(), { session: session as never });
}

test("an answer that names them is drawn with their names, on every screen\x27s own naming", async () => {
  const c = signedIn("usr_sam");
  c.answers["chats.list"] = [{ by: "agt_gone", to: "agent:agt_hers", from: { id: "usr_left" } }];
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, clock());
  await p.get("q", {});
  const col = { key: "o", title: "Owner", people: true } as unknown as ColDef;
  for (const [id, name] of Object.entries(NAMES)) {
    const shown = [
      whoName(id),
      faceName(id),
      labelOf(col, id),
      factsOf({ members: [{ kind: "person", id }] }, { me: "usr_sam", names: {} }).people[0]?.name,
      readShares({ shares: [{ through: "direct", grant: { id: "g", level: "view", subject: { kind: "person", id } } }] }, "usr_sam", new Map()).others[0],
      ...(id.startsWith("agt_") ? [agName(id)] : []),
    ];
    for (const s of shown) {
      assert.equal(s, name);
      assert.doesNotMatch(s ?? "", PLAIN);
    }
  }
});

test("the next person to look is not told what the last one was", async () => {
  const c = signedIn("usr_ana");
  await createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, clock()).get("q", {});
  assert.equal(whoName("agt_gone"), "Old Keeper");
  await createLiveProvider(signedIn("usr_bo", []), { get: { q: { cap: "chats.list" } } }, clock()).get("q", {});
  assert.equal(whoName("agt_gone"), "An agent");
});

test("a goal's latest report is signed by the writer's name when no list of agents has it, asked for with that goal", async () => {
  forgetNames();
  const asked: unknown[] = [];
  const call = async (cap: string, i: unknown): Promise<unknown> => {
    if (cap !== "access.principals.list") return {};
    asked.push(i);
    return { principals: [{ id: "agt_lead", name: "Lead" }, { id: "agt_gone", name: "Old Keeper" }] };
  };
  const goal = { goal: { id: "gol_1", title: "Books", status: "active", helpers: [], budget: {}, createdAt: 1, deadline: 2, owner: "usr_ana", rhythm: {}, permissions: [], leadAgentId: "agt_lead", finish: { kind: "checklist" }, progress: { items: 0 } }, activity: [{ id: "act_1", at: 1, by: "agt_gone", kind: "report", text: "done" }], tasks: [], waiting: [] };
  const drawn = JSON.stringify(await createMaps(call).get["goal.snap"]!.out!(goal, { id: "gol_1" }, undefined as never));
  assert.deepEqual(asked, [{ ids: ["agt_lead", "agt_gone"], goalId: "gol_1" }]);
  assert.match(drawn, /Old Keeper/);
  assert.doesNotMatch(drawn, /An agent|Someone/);
});
