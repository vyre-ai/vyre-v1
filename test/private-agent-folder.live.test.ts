// The folder of a private agent, on a booted server: whoever may not know the agent reads about its folder what they would read about a folder that never was, and the list of who can use the agent names only those who can.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person;
let diary = "", folder = "";
const NEVER = `fld_${"0".repeat(32)}`;
const key = () => globalThis.crypto.randomUUID();

before(async () => {
  h = await bootHour("agentfolder");
  bea = h.person("Bea", "bea", "bea@firm.test", "bea horse battery staple 9");
  cal = h.person("Cal", "cal", "cal@firm.test", "cal horse battery staple 9");
  for (const p of [bea, cal]) await join(h, p, await invite(h, p.email), { device: "web" });
  const made = (await bea.call("agents.create", { name: "Diary", role: "Help.", sharing: "me", idempotencyKey: key() })).agent as { agentId: string };
  diary = made.agentId;
  folder = /"(fld_[a-z0-9]+)"/.exec(JSON.stringify([made, await bea.call("agents.get", { agentId: diary })]))![1]!;
});
after(async () => {
  await h?.stop();
});

const said = async (who: Person, cap: string, input: Record<string, unknown>, id: string): Promise<string> => {
  const r = (await who.attempt(cap, input)) as { ok: boolean; error?: unknown };
  assert.equal(r.ok, false, `${cap} was refused`);
  return JSON.stringify(r.error, (k, v: unknown) => (k === "traceId" ? undefined : v)).replaceAll(id, "<it>");
};
const asks: [string, (id: string) => Record<string, unknown>][] = [
  ["stars.toggle", (id) => ({ on: true, resource: { type: "folder", id } })],
  ["follows.toggle", (id) => ({ on: true, resource: { type: "folder", id } })],
  ["access.shares_of", (id) => ({ resource: { type: "folder", id } })],
  ["access.share", (id) => ({ resource: { type: "folder", id }, subject: { kind: "person", id: cal.personId }, level: "view" })],
  ["files.folder.get", (id) => ({ folderId: id })],
];
type Row = { grant: { subject: { kind: string; id: string } } };
const listed = async (): Promise<string[]> => ((await bea.call("access.shares_of", { resource: { type: "agent", id: diary } })).shares as Row[]).map((s) => s.grant.subject.id);

test("somebody kept out reads about its folder what they read about one that never was", async () => {
  for (const [cap, input] of asks) assert.equal(await said(cal, cap, input(folder), folder), await said(cal, cap, input(NEVER), NEVER), cap);
});

test("its own person can still put a star on the folder", async () => {
  assert.equal((await bea.call("stars.toggle", { on: true, resource: { type: "folder", id: folder } })).starred, true);
});

test("the list of who can use it names its person and nobody who can not", async () => {
  assert.deepEqual(await listed(), [bea.personId]);
});

test("shared with somebody, the list names them, and too little access says so plainly", async () => {
  await bea.call("access.share", { resource: { type: "agent", id: diary }, subject: { kind: "person", id: cal.personId }, level: "use" });
  assert.deepEqual((await listed()).sort(), [bea.personId, cal.personId].sort());
  assert.doesNotMatch(await said(cal, "agents.pause", { agentId: diary }, diary), /does not exist/);
});
