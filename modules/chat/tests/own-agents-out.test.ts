// Somebody taken out of a channel who is let in again while their agents are still being put away keeps them as they are.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addAgent, addMember, agentsOf, insertThread, threadBy } from "../projections.ts";
import { asPerson, canSpeak } from "../handlers/may-read.ts";
import { onOwnerOut } from "../handlers/own-agents-out.ts";
import { DRAFTER, INTAKE, MAYA, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;

interface World {
  /** only the agent that leads, and only in the main chat unless `side` says otherwise */
  leadOnly?: boolean;
  side?: boolean;
  /** the side chat is for chosen people, in a channel everybody can read: Maya started it, so she can open it, and is one of them or not */
  chosen?: "her" | "others";
}
/** Maya is out of the channel. INTAKE leads there and in a side chat, DRAFTER only listens; both are hers. `again` says at which question of the clean-up she is let in again. */
async function world(again?: (cap: string, nth: number) => boolean, o: World = {}) {
  const asked: Record<string, number> = {};
  let back = false;
  const at = (cap: string): void => {
    asked[cap] = (asked[cap] ?? 0) + 1;
    if (!back && again?.(cap, asked[cap]!) === true) {
      back = true;
      addMember(hn.ctx, main, MAYA);
    }
  };
  const hn: Harness = harness({
    calls: {
      "access.principals.get": (i) => {
        at("access.principals.get");
        return { principal: { kind: "person", status: "active", name: "Maya", id: (i["principal"] as { id: string }).id } };
      },
      "agents.line": (i) => {
        at("agents.line");
        return { line: [{ id: i["agentId"], ownerId: MAYA }] };
      },
    },
  });
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "ops", visibility: o.chosen ? "public" : "invite", idempotencyKey: `out${++n}` });
  const main = channel.mainThreadId as string;
  const side = insertThread(hn.ctx, { kind: o.chosen ? "ask" : "chat", title: "side", parentThreadId: main, listed: false, ...(o.chosen ? { projectId: "prj_ops", reach: "people" as const, starter: MAYA } : {}) }).id;
  if (o.chosen === "her") addMember(hn.ctx, side, MAYA);
  addAgent(hn.ctx, main, { agentId: INTAKE, mode: "lead", addedBy: MAYA });
  if (o.side !== false) addAgent(hn.ctx, side, { agentId: INTAKE, mode: "listen", addedBy: "usr_dana" });
  if (!o.leadOnly) addAgent(hn.ctx, main, { agentId: DRAFTER, mode: "listen", addedBy: MAYA });
  const sits = (t: string) => agentsOf(hn.db, t).map((a) => `${a.agentId} ${a.mode}`).sort();
  for (const cap of Object.keys(asked)) delete asked[cap];
  await onOwnerOut(hn.ctx, { payload: { threadId: main, personId: MAYA } });
  if (o.chosen) assert.ok(canSpeak(asPerson(hn.ctx, MAYA), threadBy(hn.db, side)!), "she can open the chat for chosen people");
  return { main: sits(main), side: sits(side), back };
}
const untouched = { main: [`${DRAFTER} listen`, `${INTAKE} lead`].sort(), side: [`${INTAKE} listen`], back: true };

test("nobody lets her in again: the agent she brought in goes, the one that leads waits to be named and leaves the side chat", async () => {
  assert.deepEqual(await world(), { main: [`${INTAKE} listen`], side: [], back: false });
});

test("let in again while it is asked whose agent it is: every agent stays as it was", async () => {
  assert.deepEqual(await world((cap, nth) => cap === "agents.line" && nth === 1), untouched);
});

// the first question is whether she is still in the company, the second is her name, asked just before the change
const atHerName = (cap: string, nth: number): boolean => cap === "access.principals.get" && nth === 2;

test("let in again just before her agent is set to wait to be named: it still leads", async () => {
  assert.deepEqual(await world(atHerName, { leadOnly: true, side: false }), { main: [`${INTAKE} lead`], side: [], back: true });
});

test("let in again just before her agent leaves the side chats: it stays there", async () => {
  assert.deepEqual(await world(atHerName, { leadOnly: true }), { main: [`${INTAKE} lead`], side: [`${INTAKE} listen`], back: true });
});

test("in a chat for chosen people her agent stays only when she is one of them, not because she can open it", async () => {
  assert.deepEqual((await world(undefined, { leadOnly: true, chosen: "her" })).side, [`${INTAKE} listen`]);
  assert.deepEqual((await world(undefined, { leadOnly: true, chosen: "others" })).side, []);
});
