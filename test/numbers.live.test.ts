// Numbers on a booted daemon, with the real records engine and access rules: a meaning is suggested, an admin approves it, everyone reads the same number; who may not see a list gets no number from it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { assistantReady, bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";
import { outsideAgent, tool } from "./support/vault-matrix.ts";

let h: Hour;
let member: Person;
let guest: Person;
let keys = 0;
let shift = 0;
const key = () => `nm-${++keys}`;
interface Out {
  suggestionId: string;
  known: boolean;
  value?: number;
  currency?: string;
  meaning?: string;
  version?: number;
  ask: string;
  roles: Array<{ id: string; name: string }>;
  link: string;
}
const own = (cap: string, input: Record<string, unknown> = {}) => h.owner.call(cap, input) as Promise<unknown> as Promise<Out>;
const type = "booking";

before(async () => {
  h = await bootHour("numbers", { now: () => Date.now() + shift });
  await own("schema.apply", {
    idempotencyKey: key(),
    ops: [
      {
        op: "type.create",
        type,
        def: {
          title: "Booking",
          plural: "Bookings",
          icon: "table",
          titleField: "name",
          fields: [
            { key: "name", type: "text", title: "Name" },
            { key: "status", type: "text", title: "Status" },
            { key: "day", type: "datetime", title: "Day" },
            { key: "fee", type: "money", title: "Fee" },
          ],
        },
      },
    ],
  });
  const row = (name: string, status: string, day: string, amount: number) =>
    own("records.create", {
      idempotencyKey: key(),
      type,
      fields: { name, status, day, fee: { amount, currency: "USD" } },
    });
  await row("a", "agreed", "2026-12-02", 100.1);
  await row("b", "agreed", "2026-12-20", 200.2);
  await row("c", "cancelled", "2026-12-03", 999);
  await row("d", "agreed", "2026-11-15", 50);
  const roles = (await own("access.roles.list")).roles;
  const inv = await own("members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, email: "num@firm.test" });
  member = h.person("Num Member", "num", "num@firm.test", "num horse battery staple 9");
  await join(h, member, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
  const invG = await own("members.invites.create", { role: roles.find((r) => r.name === "Guest")!.id, email: "gus@firm.test" });
  guest = h.person("Gus Guest", "gus", "gus@firm.test", "gus horse battery staple 9");
  await join(h, guest, decodeURIComponent(new URL(invG.link).pathname.split("/").pop()!), { device: "web" });
}, { timeout: 120_000 });
after(async () => {
  await h.stop();
});

const agreed = { field: "status", op: "eq", value: "agreed" };

test("a number nobody defined is asked for, never made up", async () => {
  const r = await own("numbers.value", { name: "Active customer" });
  assert.equal(r.known, false);
  assert.equal(r.value, undefined);
  assert.match(r.ask, /Where does this number live/);
});

test("a suggestion changes nothing until an admin approves it, then one rule answers for everyone", async () => {
  const s = await own("numbers.suggest", {
    idempotencyKey: key(),
    name: "Booked call",
    sentence: "A call the client agreed to, on the day of the call",
    rule: { kind: "records", type, filter: agreed, by: "day" },
  });
  const waiting = await own("numbers.value", { name: "booked call" });
  assert.equal(waiting.known, false);
  const refused = await member.attempt("numbers.approve", { idempotencyKey: key(), name: "booked call", suggestionId: s.suggestionId });
  assert.equal(refused.ok, false, "a member may not approve for the company");
  await own("numbers.approve", { idempotencyKey: key(), name: "booked call", suggestionId: s.suggestionId });
  const all = await own("numbers.value", { name: "BOOKED  call" });
  assert.deepEqual([all.known, all.value, all.meaning, all.version], [true, 3, "company", 1]);
  const dec = await own("numbers.value", { name: "booked call", from: "2026-12-01", to: "2026-12-20" });
  assert.equal(dec.value, 2, "both ends of the period are counted");
});

test("a period as wide as the calendar counts everything, and an accented name is one name however it was typed", async () => {
  const wide = await own("numbers.value", { name: "booked call", from: "0000-01-01", to: "9999-12-31" });
  assert.equal(wide.value, 3, JSON.stringify(wide));
  const s = await own("numbers.suggest", { idempotencyKey: key(), name: "Caf\u00e9 visits", sentence: "Counted by hand", rule: { kind: "typed" } });
  await own("numbers.approve", { idempotencyKey: key(), name: "Caf\u00e9 visits", suggestionId: s.suggestionId });
  await own("numbers.type", { idempotencyKey: key(), name: "Cafe\u0301 visits", value: 4 });
  assert.equal((await own("numbers.value", { name: "cafe\u0301 visits" })).value, 4);
});

test("an amount is added up to the cent", async () => {
  const s = await own("numbers.suggest", {
    idempotencyKey: key(),
    name: "Fees",
    sentence: "Fees of agreed bookings",
    rule: { kind: "records", type, filter: agreed, by: "day", sum: "fee" },
  });
  await own("numbers.approve", { idempotencyKey: key(), name: "Fees", suggestionId: s.suggestionId });
  const r = await own("numbers.value", { name: "fees", from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual([r.value, r.currency], [300.3, "USD"]);
});

test("a rule that names a list or field that is not there is refused", async () => {
  for (const rule of [
    { kind: "records", type: "nothing_here" },
    { kind: "records", type, by: "name" },
    { kind: "records", type, sum: "status" },
    { kind: "records", type, filter: { field: "made_up", op: "eq", value: 1 } },
  ]) {
    const r = await h.owner.attempt("numbers.suggest", { idempotencyKey: key(), name: "bad", sentence: "bad", rule });
    assert.equal(r.ok, false, JSON.stringify(rule));
  }
});

test("someone who may not see the list gets no number from it", async () => {
  await own("access.audience_set", { idempotencyKey: key(), resource: { type: "record_type", id: type }, audience: "added" });
  const r = (await member.call("numbers.value", { name: "booked call" })) as { known: boolean; value?: number; why?: string };
  assert.equal(r.known, false, JSON.stringify(r));
  assert.equal(r.value, undefined);
});

test("one hidden record does not zero a total, and whoever may not see it is not handed the rest as the total", async () => {
  await own("access.audience_set", { idempotencyKey: key(), resource: { type: "record_type", id: type }, audience: "space" });
  const hidden = (await own("records.create", { idempotencyKey: key(), type, fields: { name: "e", day: "2026-12-04", fee: { amount: 1, currency: "USD" } } })) as unknown as { record: { id: string } };
  await own("access.audience_set", { idempotencyKey: key(), resource: { type: "record", id: hidden.record.id }, audience: "added" });

  const s = await own("numbers.suggest", { idempotencyKey: key(), name: "Not cancelled", sentence: "Bookings not cancelled", rule: { kind: "records", type, filter: { field: "status", op: "ne", value: "cancelled" } } });
  await own("numbers.approve", { idempotencyKey: key(), name: "Not cancelled", suggestionId: s.suggestionId });

  assert.equal((await own("numbers.value", { name: "booked call" })).value, 3);
  assert.equal((await own("numbers.value", { name: "fees", from: "2026-12-01", to: "2026-12-31" })).value, 300.3);
  assert.equal((await own("numbers.value", { name: "not cancelled" })).value, 4, "a row with no status is not cancelled, hidden rows or not");

  const theirs = (await member.call("numbers.value", { name: "not cancelled" })) as { known: boolean; value?: number };
  assert.ok(!theirs.known || theirs.value === 4, `a part handed out as the total: ${JSON.stringify(theirs)}`);
});

test("only who keeps a typed number, or an admin, types it, and what was typed before is kept", async () => {
  const s = await own("numbers.suggest", { idempotencyKey: key(), name: "Revenue", sentence: "Money in, as the accountant says", rule: { kind: "typed" } });
  await own("numbers.approve", { idempotencyKey: key(), name: "Revenue", suggestionId: s.suggestionId });
  await own("numbers.type", { idempotencyKey: key(), name: "revenue", value: 50000 });
  const refused = await member.attempt("numbers.type", { idempotencyKey: key(), name: "revenue", value: 1 });
  assert.equal(refused.ok, false);
  assert.equal((await own("numbers.value", { name: "revenue" })).value, 50000);
});

test("days are the company\x27s days, however the time was written", async () => {
  await own("spaces.timezone.set", { idempotencyKey: key(), timezone: "Asia/Bangkok" });
  await own("schema.apply", { idempotencyKey: key(), ops: [{ op: "type.create", type: "visit", def: { title: "Visit", plural: "Visits", icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, { key: "at", type: "datetime", title: "At" }] } }] });
  // 1 December 03:00, 00:30 and 31 December 23:00 in Bangkok; then two that are just outside December there
  for (const [name, at] of [["a", "2026-11-30T20:00:00Z"], ["b", "2026-11-30T12:30:00-05:00"], ["c", "2026-12-31T16:00:00Z"], ["x", "2026-11-30T16:00:00Z"], ["y", "2026-12-31T17:30:00Z"]])
    await own("records.create", { idempotencyKey: key(), type: "visit", fields: { name, at } });
  const s = await own("numbers.suggest", { idempotencyKey: key(), name: "Visits", sentence: "Visits, on the day they happen", rule: { kind: "records", type: "visit", by: "at" } });
  await own("numbers.approve", { idempotencyKey: key(), name: "Visits", suggestionId: s.suggestionId });
  assert.equal((await own("numbers.value", { name: "visits", from: "2026-12-01", to: "2026-12-31" })).value, 3);
});

test("a period that ends before it starts, and a meaning of only spaces, are refused", async () => {
  const back = await h.owner.attempt("numbers.value", { name: "booked call", from: "2026-12-31", to: "2026-12-01" });
  assert.equal(back.ok, false);
  const blank = await h.owner.attempt("numbers.suggest", { idempotencyKey: key(), name: "Blank", sentence: "   ", rule: { kind: "typed" } });
  assert.equal(blank.ok, false);
});

// guard's round: a list with one row that has no status, and one hidden from everyone but the owner
const made = async (type: string, rows: Array<Record<string, unknown>>): Promise<string[]> => {
  await own("schema.apply", { idempotencyKey: key(), ops: [{ op: "type.create", type, def: { title: type, plural: `${type}s`, icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, { key: "status", type: "text", title: "Status" }, { key: "fee", type: "number", title: "Fee" }] } }] });
  const ids: string[] = [];
  for (const fields of rows) ids.push(((await own("records.create", { idempotencyKey: key(), type, fields })) as unknown as { record: { id: string } }).record.id);
  return ids;
};
const define = async (name: string, rule: Record<string, unknown>): Promise<void> => {
  const s = await own("numbers.suggest", { idempotencyKey: key(), name, sentence: `${name}, as agreed`, rule });
  await own("numbers.approve", { idempotencyKey: key(), name, suggestionId: s.suggestionId });
};
const hide = (type: string, id: string) => own("access.audience_set", { idempotencyKey: key(), resource: { type, id }, audience: "added" });
type Said = { known: boolean; value?: number; why?: string; sentence?: string };
const notCancelled = { field: "status", op: "ne", value: "cancelled" };

test("a row with nothing in it is still the owner\x27s to add up when another is hidden from others, and a hidden row that is deleted is forgotten", async () => {
  const ids = await made("gig", [{ name: "a", status: "ok", fee: 10 }, { name: "b", fee: 20 }, { name: "z", status: "ok", fee: 100 }]);
  await define("gig fees", { kind: "records", type: "gig", filter: notCancelled, sum: "fee" });
  await hide("record", ids[2]!);
  const mine = (await own("numbers.value", { name: "gig fees" })) as unknown as Said;
  assert.equal(mine.value, 130, JSON.stringify(mine));
  assert.equal(((await member.call("numbers.value", { name: "gig fees" })) as Said).known, false);
  await own("records.delete", { idempotencyKey: key(), type: "gig", recordId: ids[2] });
  const after = (await member.call("numbers.value", { name: "gig fees" })) as Said;
  assert.equal(after.value, 30, JSON.stringify(after));
});

test("when a field is hidden from someone on a record they can see, they get no total", async () => {
  const ids = await made("pact", [{ name: "a", status: "ok" }, { name: "b", status: "ok" }, { name: "c" }]);
  await define("ok pacts", { kind: "records", type: "pact", filter: { field: "status", op: "eq", value: "ok" } });
  for (const [i, id] of ids.entries()) {
    await hide("record", id);
    await own("access.share", { idempotencyKey: key(), resource: { type: "record", id }, subject: { kind: "person", id: member.personId }, level: "view", ...(i > 0 ? { conditions: { hiddenFields: ["status"] } } : {}) });
  }
  const theirs = (await member.call("numbers.value", { name: "ok pacts" })) as Said;
  assert.equal(theirs.known, false, JSON.stringify(theirs));
  // c has no status, but it is hidden from them: that is not the same as empty
  const empty = (await member.call("records.counts", { type: "pact", filter: { field: "status", op: "empty" } })) as { count: number };
  assert.equal(empty.count, 0);
});

test("who may not open the list sees the name of a number and nothing of what it counts", async () => {
  await made("secret_deal", [{ name: "Project Falcon" }]);
  await define("falcon", { kind: "records", type: "secret_deal", filter: { field: "name", op: "contains", value: "Falcon" } });
  await own("numbers.suggest", { idempotencyKey: key(), name: "falcon", sentence: "Falcon deals only", rule: { kind: "records", type: "secret_deal" } });
  await hide("record_type", "secret_deal");
  for (const who of [member, guest]) {
    for (const cap of ["numbers.value", "numbers.get", "numbers.list"]) {
      const got = JSON.stringify(await who.call(cap, cap === "numbers.list" ? {} : { name: "falcon" }));
      assert.doesNotMatch(got, /secret_deal|Falcon|falcon, as agreed/, `${who === guest ? "guest" : "member"} ${cap}`);
    }
    // an earlier day has its own answer, and it says no more than today's
    assert.doesNotMatch(JSON.stringify(await who.call("numbers.value", { name: "falcon", to: "2020-01-01" })), /falcon, as agreed/);
  }
  assert.match(JSON.stringify(await own("numbers.get", { name: "falcon" })), /secret_deal/);
});

test("a guest can not suggest a meaning and sees no suggestions", async () => {
  const r = await guest.attempt("numbers.suggest", { idempotencyKey: key(), name: "from a guest", sentence: "x", rule: { kind: "typed" } });
  assert.equal(r.ok, false);
  await own("numbers.suggest", { idempotencyKey: key(), name: "waiting one", sentence: "Still waiting", rule: { kind: "typed" } });
  assert.doesNotMatch(JSON.stringify(await guest.call("numbers.list", {})), /waiting one|Still waiting/);
  assert.match(JSON.stringify(await member.call("numbers.list", {})), /Still waiting/);
  // nor anything already agreed
  await own("numbers.suggest", { idempotencyKey: key(), name: "agreed one", sentence: "Agreed words", rule: { kind: "typed" } });
  const made = (await own("numbers.get", { name: "agreed one" })) as unknown as { number: { suggestions: Array<{ suggestionId: string }> } };
  await own("numbers.approve", { idempotencyKey: key(), name: "agreed one", suggestionId: made.number.suggestions[0]!.suggestionId });
  assert.match(JSON.stringify(await member.call("numbers.list", {})), /Agreed words/);
  assert.doesNotMatch(JSON.stringify(await guest.call("numbers.list", {})), /Agreed words|agreed one/);
  assert.deepEqual(await guest.call("numbers.get", { name: "agreed one" }), {});
});

test("a new suggestion waits beside the old one", async () => {
  const s = await own("numbers.suggest", { idempotencyKey: key(), name: "mood", sentence: "The owner\x27s", rule: { kind: "typed" } });
  const b = (await member.call("numbers.suggest", { idempotencyKey: key(), name: "mood", sentence: "The member\x27s", rule: { kind: "typed" } })) as { suggestionId: string };
  await member.call("numbers.dismiss", { idempotencyKey: key(), name: "mood", suggestionId: b.suggestionId });
  await own("numbers.approve", { idempotencyKey: key(), name: "mood", suggestionId: s.suggestionId });
});

test("an agent working for someone in the company can still suggest", async () => {
  for (const [who, person] of [["the owner", h.owner], ["a member", member]] as const) {
    const agent = await outsideAgent(h.d, person.token!, person === h.owner);
    const r = await tool(agent.c, "numbers_suggest", { idempotencyKey: key(), name: `from ${who}`, sentence: "Counted by hand", rule: { kind: "typed" } });
    assert.equal(r.isError, false, `${who}: ${r.text}`);
  }
});

test("a number that adds up a field someone may not see shows them nothing of its rule", async () => {
  await made("wage", [{ name: "a", fee: 7 }]);
  await define("wages", { kind: "records", type: "wage", sum: "fee" });
  await own("schema.set_label", { idempotencyKey: key(), type: "wage", field: "fee", label: "restricted" });
  const got = JSON.stringify(await member.call("numbers.get", { name: "wages" }));
  assert.doesNotMatch(got, /wage"|"fee"|wages, as agreed/);
});

test("a guest is not told that a meaning is waiting, and can not read it by asking for it", async () => {
  await own("numbers.suggest", { idempotencyKey: key(), name: "merger talks", sentence: "Talks under way", rule: { kind: "typed" } });
  const waiting = (await guest.call("numbers.value", { name: "merger talks" })) as { ask?: string; why?: string };
  assert.equal(waiting.why, undefined, JSON.stringify(waiting));
  assert.match(String(waiting.ask), /I don't know "merger talks"/);
  assert.deepEqual(await guest.call("numbers.get", { name: "merger talks" }), {});
});

test("approving one suggestion leaves the others waiting", async () => {
  const mine = await own("numbers.suggest", { idempotencyKey: key(), name: "pipeline", sentence: "The owner's words", rule: { kind: "typed" } });
  await member.call("numbers.suggest", { idempotencyKey: key(), name: "pipeline", sentence: "The member's words", rule: { kind: "typed" } });
  await own("numbers.approve", { idempotencyKey: key(), name: "pipeline", suggestionId: mine.suggestionId });
  assert.match(JSON.stringify(await own("numbers.get", { name: "pipeline" })), /The member's words/);
});

test("when a field or a list is removed, the owner is told it changed and still sees the rule", async () => {
  await made("draft", [{ name: "a", status: "ok" }]);
  await define("ok drafts", { kind: "records", type: "draft", filter: { field: "status", op: "eq", value: "ok" } });
  const change = async (op: Record<string, unknown>) => {
    const diff = (await own("schema.diff", { ops: [op] })) as unknown as { previewToken: string; items: Array<{ itemKey: string; destructive: boolean }> };
    await own("schema.apply", { idempotencyKey: key(), ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  };
  for (const op of [{ op: "field.drop", type: "draft", field: "status" }, { op: "type.drop", type: "draft" }]) {
    await change(op);
    const said = (await own("numbers.value", { name: "ok drafts" })) as unknown as Said;
    assert.equal(said.known, false, op.op);
    assert.match(String(said.why), /has changed/, op.op);
    assert.match(JSON.stringify(await own("numbers.get", { name: "ok drafts" })), /"draft"/, op.op);
    assert.doesNotMatch(JSON.stringify(await guest.call("numbers.get", { name: "ok drafts" })), /status|ok drafts, as agreed/, op.op);
  }
});

test("after a field is removed, a member who may not see another field of the rule still sees only the name", async () => {
  await made("staffer", [{ name: "a", status: "ok", fee: 5000 }]);
  await define("top pay", { kind: "records", type: "staffer", sum: "fee", filter: { and: [{ field: "fee", op: "gt", value: 4242 }, { field: "status", op: "eq", value: "ok" }] } });
  await own("schema.set_label", { idempotencyKey: key(), type: "staffer", field: "fee", label: "restricted" });
  const ops = [{ op: "field.drop", type: "staffer", field: "status" }];
  const diff = (await own("schema.diff", { ops })) as unknown as { previewToken: string; items: Array<{ itemKey: string; destructive: boolean }> };
  await own("schema.apply", { idempotencyKey: key(), ops, previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  // the secret, standing alone: an answer also carries random ids, and one of them can hold these four digits
  const secret = /(?<![\w-])4242(?![\w-])/;
  for (const cap of ["numbers.get", "numbers.value"]) {
    const got = JSON.stringify(await member.call(cap, { name: "top pay" }));
    assert.doesNotMatch(got, secret, cap);
    assert.doesNotMatch(got, /top pay, as agreed/, cap);
  }
  const listed = (await member.call("numbers.list", {})) as { numbers: Array<{ name: string }> };
  assert.deepEqual(listed.numbers.find((n) => n.name === "top pay"), { name: "top pay", version: 1 });
  assert.match(JSON.stringify(await own("numbers.get", { name: "top pay" })), secret);
});

test("when a shared number changes its meaning, an admin saving somebody else\x27s goal does not accept it for them", async () => {
  await assistantReady(member);
  await made("lead_call", [{ name: "a", status: "ok" }, { name: "b", status: "no" }]);
  await define("lead calls", { kind: "records", type: "lead_call" });
  const finish = { kind: "number", line: "Lead calls", target: 100, direction: "up", source: { kind: "number", number: "lead calls" } };
  const made1 = (await member.call("goals.create", { idempotencyKey: key(), title: "More calls", finish, deadline: Date.now() + 9 * 86_400_000, leadAgentId: h.agentId, start: true })) as { goal: { id: string } };
  const seen = async () => ((await member.call("goals.get", { goalId: made1.goal.id })) as { goal: { progress?: { value?: number; error?: string } } }).goal.progress;
  assert.equal((await seen())?.value, 2);
  await define("lead calls", { kind: "records", type: "lead_call", filter: { field: "status", op: "eq", value: "ok" } });
  // the goal has no project, so it is the member's own: an admin can not save it at all
  await assert.rejects(own("goals.update", { idempotencyKey: key(), goalId: made1.goal.id, finish: { ...finish, target: 999 } }), /That goal does not exist/);
  shift += 20 * 60_000;
  await h.d.hooks!.runPeriodic("goals.clock");
  const after = await seen();
  assert.equal(after?.value, 2, JSON.stringify(after));
  assert.match(String(after?.error), /new to this goal/);
});
