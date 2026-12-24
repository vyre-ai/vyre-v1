// Who is in a private channel is known to the people in it. The event log, which every member may read, does not tell the others: not who was added or taken out, not that it was archived.
// On a booted daemon, over HTTP and over the live socket, with real sign-ins.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Ev = { id: string; seq: number; type: string; payload: unknown };
type Made = { channelId: string; mainThreadId: string };
let h: Hour;
let mia: Person; // in the private channel
let adam: Person; // was in it, taken out
let noah: Person; // never in it
let shut: Made;
let open: Made;
const heard: string[] = [];
let line: WebSocket;

const naming = (evs: Ev[], c: Made): Ev[] =>
  evs.filter((e) => JSON.stringify(e).includes(c.channelId) || JSON.stringify(e).includes(c.mainThreadId));
/** Every page of the log as this person reads it, through both of its reads. */
const listed = async (who: Person): Promise<Ev[]> => {
  const out: Ev[] = [];
  let cursor: string | undefined;
  do {
    const p = await who.call("events.list", { limit: 500, ...(cursor ? { cursor } : {}) });
    out.push(...(p.events as Ev[]));
    cursor = p.next as string | undefined;
  } while (cursor);
  return out;
};
const sinceStart = async (who: Person): Promise<Ev[]> => {
  const out: Ev[] = [];
  for (let from = 0; ; ) {
    const p = await who.call("events.since", { after: from, limit: 500 });
    out.push(...(p.events as Ev[]));
    if (p.next >= p.head || p.next === from) return out;
    from = p.next as number;
  }
};
const comings = (evs: Ev[]): string[] => evs.map((e) => e.type).filter((t) => t.startsWith("channel.member_"));

before(async () => {
  h = await bootHour("private-channel");
  const member = async (label: string): Promise<Person> => {
    const user = label.toLowerCase();
    const p = h.person(label, user, `${user}@firm.test`, `${user} horse battery staple 9`);
    await join(h, p, await invite(h, p.email), { device: "web" });
    return p;
  };
  mia = await member("Mia");
  adam = await member("Adam");
  noah = await member("Noah");
  // Noah listens on the live socket from before the channel is made
  line = new WebSocket(`${h.d.url.replace(/^http/, "ws")}/sync/v1/ws`, {
    headers: { authorization: `Bearer ${noah.token}` },
  } as never);
  line.addEventListener("message", (m) => heard.push(String(m.data)));
  await new Promise<void>((resolve, reject) => {
    line.addEventListener("open", () => resolve());
    line.addEventListener("error", () => reject(new Error("the live socket did not open")));
  });
  const hello = { deviceId: "dev_noah", deviceClass: "web", appVersion: "1.2.3", registryHash: "unknown" };
  line.send(JSON.stringify({ t: "hello", hello: { ...hello, cursor: 0, epoch: 0, replica: { entities: {} } } }));
  shut = (await h.owner.call("channels.create", { name: "pay-talks", visibility: "invite" })).channel;
  open = (await h.owner.call("channels.create", { name: "lunch", visibility: "public" })).channel;
  for (const c of [shut, open])
    await h.owner.call("channels.members.add", { channelId: c.channelId, personIds: [mia.personId, adam.personId] });
  await h.owner.call("channels.members.remove", { channelId: shut.channelId, personId: adam.personId });
});
after(async () => {
  line?.close();
  await h?.stop();
});

test("somebody outside a private channel reads nothing about it in the event log; who joined an open channel is no secret", async () => {
  for (const evs of [await listed(noah), await sinceStart(noah)]) {
    const told = naming(evs, shut).map((e) => e.type);
    assert.deepEqual(told, []);
    assert.ok(comings(naming(evs, open)).includes("channel.member_added"));
  }
});

test("asking for one of those events by its id answers like an event that does not exist", async () => {
  const mine = naming(await listed(h.owner), shut).filter((e) => e.type.startsWith("channel.member_"));
  assert.ok(mine.length >= 3, "the person who did it reads who came in and who left");
  const refusal = async (eventId: string): Promise<string> => {
    const r = await noah.attempt("events.get", { eventId });
    assert.equal(r.ok, false, eventId);
    const e = (r as { error: { code?: string; message?: string } }).error;
    return `${e.code} ${e.message}`;
  };
  const missing = await refusal(`${mine[0]!.id.slice(0, -4)}zzzz`);
  for (const e of mine) assert.equal(await refusal(e.id), missing);
});

test("somebody in the private channel still reads who came in and who left", async () => {
  const seen = comings(naming(await listed(mia), shut));
  assert.ok(seen.includes("channel.member_added"), seen.join(" "));
  assert.ok(seen.includes("channel.member_removed"), seen.join(" "));
});

test("the live socket tells somebody outside that something changed, never what or where", () => {
  assert.ok(
    heard.some((f) => f.includes('"changed"')),
    heard.map((f) => f.slice(0, 80)).join(" | "),
  );
  for (const f of heard)
    assert.ok(!f.includes(shut.channelId) && !f.includes(shut.mainThreadId), `the socket named the channel: ${f}`);
});
