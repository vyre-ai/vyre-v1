// Which requests may share a card: only a send or a post the server gave a word, never money, deleting, access, keys or sign-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { barInFront } from "./ask-dock.ts";
import { entries, groupPress, groupView } from "./ask-group.ts";
import { holdView } from "./hold.ts";
import type { Message } from "./queries.ts";
import type { RoomState } from "./view.ts";
import type { VNode } from "./vnode.ts";

const words = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
const held = (cap: string, act: string, group?: string, input: Record<string, unknown> = { to: [{ address: "a@b.example" }], subject: "Hello", text: "Hi" }) =>
  holdView({ title: "Send an email", ...(group ? { group } : {}), blocks: [{ type: "approval", data: { cap, act, input } }] }, words);

test("a send with the server's word may share a card, and the screen makes no word of its own", () => {
  assert.equal(held("mail.send", "send", "w").group, "w");
  assert.equal(held("mail.send", "send").group, undefined);
});

test("money, deleting, access, keys and sign-ins are never grouped, whatever word arrives", () => {
  for (const act of ["pay", "spend", "delete", "access", "authority", "admin", "write", "agent_erase"]) assert.equal(held("mail.send", act, "w").group, undefined, act);
  for (const cap of ["billing.pay", "money.transfer", "invoices.send", "vault.send", "keys.share", "secrets.send", "access.grant", "accounts.signin", "connect.send", "files.delete"])
    assert.equal(held(cap, "send", "w").group, undefined, cap);
});

test("a message that belongs to money, a key or a sign-in stands alone, also when the server says who gets it", () => {
  const outward = { channel: "email", to: [{ address: "a@b.example" }], subject: "Hello", body: "Hi" };
  const sent = (cap: string) => holdView({ title: "Send an email", group: "w", blocks: [{ type: "approval", data: { cap, act: "send", input: {}, outward } }] }, words);
  assert.equal(sent("crm.send").group, "w", "any other message may share a card, so the names below are what keeps them apart");
  for (const cap of ["billing.pay", "money.transfer", "invoices.send", "vault.send", "keys.share", "secrets.send", "access.grant", "accounts.signin", "connect.send"]) {
    assert.equal(sent(cap).message, true, cap);
    assert.equal(sent(cap).group, undefined, cap);
  }
});

test("a request with no words to read keeps its own card", () => {
  assert.equal(held("things.send", "send", "w", {}).group, undefined);
});

test("a receiver the card can not name, and a calendar event, keep their own card", () => {
  assert.equal(held("mail.send", "send", "w", { to: "x@evil.example", text: "Hi" }).group, undefined);
  assert.equal(held("calendar.create_event", "send", "w", { title: "Visit", attendees: [{ email: "a@b.example" }], text: "Hi" }).group, undefined);
});

test("each version of the words has its own mark", () => {
  const one = held("mail.send", "send", "w");
  const two = held("mail.send", "send", "w", { to: [{ address: "a@b.example" }], subject: "Hello", text: "Hi!" });
  assert.equal(held("mail.send", "send", "w").ver, one.ver);
  assert.notEqual(two.ver, one.ver);
});

test("a yes sends only what was read to its end, in the version pressed, and not what is left out", async () => {
  const tasks = ["read", "folded", "old", "out"];
  const waits = tasks.map((t) => ({ k: "ask", id: "a_" + t, task: t, by: "mira" })) as unknown as Extract<Message, { k: "ask" }>[];
  const holds = Object.fromEntries(tasks.map((t) => [t, { ...held("mail.send", "send", "w"), ver: "v2" }]));
  const s = { holds, seen: { read: "v2", old: "v2", out: "v2", folded: "v1" }, left: { out: true } } as unknown as RoomState;
  const went: string[] = [];
  const asks = { answer: async (_t: string, a: { task?: string }) => (went.push(a.task!), null), putAway: async () => null };
  await groupPress("gyes", { id: "grp:w", covers: "read@v2 folded@v2 old@v1 out@v2" }, s, waits, asks as never, "th", () => undefined);
  assert.deepEqual(went, ["read"]);
  assert.match(s.failed!["folded"]!, /Read it to the end/);
  assert.match(s.failed!["old"]!, /This changed/);
  assert.equal(s.failed!["out"], undefined);
});

test("a delete, a closed request and one that waits for a key are never grouped", () => {
  const closed = holdView({ title: "Send an email", group: "w", closed: true, blocks: [{ type: "approval", data: { cap: "mail.send", act: "send", input: { to: [{ address: "a@b.example" }], text: "Hi" } } }] }, words);
  assert.equal(closed.group, undefined);
  assert.equal(held("mail.drop", "delete", "w").group, undefined);
});

type Ask = Extract<Message, { k: "ask" }>;
const two = ["t1", "t2"].map((t) => ({ k: "ask", id: "a_" + t, task: t, by: "mira", day: "Today", at: "now", question: "", what: "", yes: "Allow", no: "No" })) as Ask[];
/** Two requests with one word, both read to their end, and what a test changes about that. */
const both = (more: object = {}, first: object = {}): RoomState => {
  const one = { ...held("mail.send", "send", "w"), ver: "v1" };
  return { me: "usr_1", people: new Map(), holds: { t1: { ...one, ...first }, t2: one }, seen: { t1: "v1", t2: "v1" }, checking: {}, ...more } as unknown as RoomState;
};
const findAct = (n: VNode | string, act: string): VNode | undefined => {
  if (typeof n === "string") return undefined;
  if (n.act === act) return n;
  for (const c of n.children) {
    const found = findAct(c, act);
    if (found) return found;
  }
  return undefined;
};

test("the yes is another button when an item changed or was left out, so a press begun on the old one does nothing", () => {
  const key = (s: RoomState): unknown => {
    const yes = findAct(groupView(s, entries(s, two)[0]!), "gyes");
    assert.ok(yes, "the card offers its yes");
    return yes.data?.["key"];
  };
  const before = key(both());
  assert.ok(before);
  assert.equal(key(both()), before, "the same items in the same versions keep their button");
  assert.notEqual(key(both({ seen: { t1: "v2", t2: "v1" } }, { ver: "v2" })), before, "changed");
  assert.notEqual(key(both({ left: { t1: true } })), before, "left out");
});

test("a mail with words typed into it leaves the shared card, so the group's yes never sends it without them", () => {
  assert.deepEqual(entries(both(), two).map((e) => e.asks.length), [2]);
  assert.deepEqual(entries(both({ edits: { t1: { body: "My own words" } } }), two).map((e) => e.asks.map((a) => a.task)), [["t1"], ["t2"]]);
});

test("a shared card is never the bar in front, also when its first request could be one alone", () => {
  const plain = { slim: true, question: "Mira wants to make a folder", what: "", to: [], rows: [], group: "w", ver: "v1" };
  const s = both({ holds: { t1: plain, t2: plain } });
  assert.equal(barInFront(both({ holds: { t1: plain } }), [two[0]!]), "a_t1", "alone it is a bar");
  assert.equal(barInFront(s, two), null);
});
