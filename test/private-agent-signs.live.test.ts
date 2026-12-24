// Two small signs that a private agent or chat exists, on a real server: a star on its folder, and who stands in for its person there. Each answer reads like the one for something that was never made. And the list of who can use the agent names nobody who can not. (A project with the agent in it: project-private-agent.live.test.ts.)
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootHour, twoMembers } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Obj = Record<string, unknown>;
type Said = { ok: boolean } & Obj;
let h: Hour;
let ruby: Person, kim: Person;
let agentId = "", folderId = "", chatId = "", team = "";
const key = (): string => globalThis.crypto.randomUUID();
const call = (who: Person, cap: string, input: Obj): Promise<Obj> => who.call(cap, { ...input, idempotencyKey: key() }) as Promise<Obj>;
const never = (id: string): string => id.slice(0, -6) + (id.endsWith("zzzzzz") ? "yyyyyy" : "zzzzzz");

before(async () => {
  h = await bootHour("private-signs");
  ({ a: ruby, b: kim } = (await twoMembers(h)) as { a: Person; b: Person });
  const made = (await call(ruby, "agents.create", { name: "Zebradiary", sharing: "me" })).agent as { agentId: string; folderId: string };
  ({ agentId, folderId } = made);
  team = ((await call(h.owner, "agents.create", { name: "Scout" })).agent as { agentId: string }).agentId;
  chatId = ((await call(ruby, "threads.start", { kind: "chat", title: "Ruby alone", agentIds: [agentId] })).thread as { threadId: string }).threadId;
  assert.ok(agentId && folderId && chatId && team);
  for (let i = 0; i < 3; i++) await h.d.hooks!.pump();
}, { timeout: 200_000 });
after(async () => {
  await h?.stop();
});

async function alike(cap: string, real: string, input: (id: string) => Obj): Promise<void> {
  for (const [name, who] of [["a colleague", kim], ["the owner of the Space", h.owner]] as const) {
    const plain = async (id: string): Promise<string> =>
      JSON.stringify(await who.attempt(cap, { ...input(id), idempotencyKey: key() })).replaceAll(id, "ID").replace(/"traceId":"[^"]*"/g, "").replace(/[0-9a-f]{16,}/g, "H");
    assert.match(await plain(real), /"permission.not_found"/, `${cap}, ${name}: refused as not there`);
    assert.equal(await plain(real), await plain(never(real)), `${cap}, ${name}`);
  }
}

test("a star on the private agent's folder is refused as for a folder that was never made", async () => {
  await alike("stars.toggle", folderId, (id) => ({ on: true, resource: { type: "folder", id } }));
});
test("who stands in for Ruby in a private chat is not told, as for a chat that was never made", async () => {
  await alike("notifications.delegate.resolve", chatId, (id) => ({ person: ruby.personId, resource: { type: "thread", id } }));
});
test("an agent that may edit the whole Space is not listed as somebody who can use the private agent, because it can not", async () => {
  await call(h.owner, "access.share", { resource: { type: "space", id: h.d.space }, subject: { kind: "agent", id: team }, level: "edit" });
  const who = async (id: string): Promise<string[]> =>
    ((await call(ruby, "access.shares_of", { resource: { type: "agent", id } })).shares as { grant: { subject: { id: string } } }[]).map((s) => s.grant.subject.id);
  assert.deepEqual(await who(agentId), [ruby.personId]);
  assert.ok((await who(team)).length > 0, "the team's agent has a list too");
});
