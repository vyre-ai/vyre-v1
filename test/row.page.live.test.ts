// A row's page against a real server: every read it makes is a real one, and a person who may not open the row gets nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE } from "./support/reach-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { maps } from "../ui/src/v2/data/live.ts";
import { loadRow } from "../ui/src/v2/data/row-load.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const clock = { now: () => 0, later: () => () => undefined } as never;
/** A call that fails as the app\u0027s own client does, with the code on the error. */
const caller = (r: Awaited<ReturnType<typeof bootReach>>, who: "owner" | "guest") => async (cap: string, input: unknown) => {
  const got = await r.as(who, cap, input as Record<string, unknown>);
  if (got.status === 200) return got.data;
  throw Object.assign(new Error(got.data?.error?.message ?? String(got.status)), { code: got.data?.error?.code });
};

test("a row's page reads a real row, its history and a note left on it", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    const as = (who: string) => createLiveProvider({ call: caller(r, who as "owner") }, maps, clock);
    const made = await r.must("owner", "records.create", { type: "company", fields: { name: "Tidewater Clinic" } });
    const id = `company~${made.record.id}`;
    const owner = as("owner");
    await owner.act("data.row.write", { type: "company", recordId: made.record.id, text: "Call them after the 20th" });
    const page = await loadRow(owner, id);
    assert.equal(page.title, "Tidewater Clinic");
    assert.equal(page.partly, false, JSON.stringify(owner.errors()));
    assert.ok(page.events.some((e) => e.text === "added this" && e.who !== "Someone"), JSON.stringify(page.events));
    assert.ok(page.events.some((e) => e.text === "Call them after the 20th"), JSON.stringify(page.events));
    assert.deepEqual([...page.events].sort((a, b) => a.at - b.at), page.events);
  } finally {
    await r.stop();
  }
});

test("a person's page names what it points at, reads their mail history, and a guest gets nothing", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    const as = (who: "owner" | "guest") => createLiveProvider({ call: caller(r, who) }, maps, clock);
    const company = await r.must("owner", "records.create", { type: "company", fields: { name: "Granite Works" } });
    const person = await r.must("owner", "records.create", { type: "contact", fields: { name: "Dana Kim" } });
    await r.must("owner", "records.relate", { type: "contact", recordId: person.record.id, field: "company", toId: company.record.id });
    const owner = as("owner");
    const page = await loadRow(owner, `contact~${person.record.id}`);
    assert.equal(page.partly, false, JSON.stringify(owner.errors()));
    assert.ok(page.facts.some((f) => f.value === "Granite Works"), JSON.stringify(page.facts));
    assert.doesNotMatch(JSON.stringify([page.facts, page.events]), new RegExp(company.record.id));
    await assert.rejects(loadRow(as("guest"), `contact~${person.record.id}`));
  } finally {
    await r.stop();
  }
});

test("a member's page says nothing of a hidden row, a form visitor is marked, and no note reaches someone who may not open the row", { timeout: 160_000 }, async () => {
  const r = await bootReach();
  try {
    const as = (who: "owner" | "member") => createLiveProvider({ call: caller(r, who) }, maps, clock);
    const secret = (await r.must("owner", "records.create", { type: "company", fields: { name: "Secret Works" } })).record.id;
    const dana = (await r.must("owner", "records.create", { type: "contact", fields: { name: "Dana Kim" } })).record.id;
    await r.must("owner", "records.relate", { type: "contact", recordId: dana, field: "company", toId: secret });
    await r.must("owner", "access.audience_set", { resource: { type: "record", id: secret }, audience: "me" });
    const gone = (await r.must("owner", "tasks.create", { title: "Dropped work", assigned: { kind: "person", id: PEOPLE.owner }, recordId: dana })).task;
    await r.must("owner", "tasks.act", { taskId: gone.id, action: "cancel", note: "not needed" });
    const member = as("member");
    const seen = await loadRow(member, `contact~${dana}`);
    assert.equal(seen.partly, false, JSON.stringify(member.errors()));
    assert.doesNotMatch(JSON.stringify([seen.events, seen.facts]), /Company/);
    const mine = as("owner");
    const own = await loadRow(mine, `contact~${dana}`);
    assert.equal(own.partly, false, JSON.stringify(mine.errors()));
    assert.ok(own.events.some((e) => e.text.includes("Company")), JSON.stringify(own.events));
    assert.deepEqual(own.next, []);

    const quiet = (await r.must("owner", "records.create", { type: "contact", fields: { name: "Quinn Ode" } })).record.id;
    await r.must("owner", "access.audience_set", { resource: { type: "record", id: quiet }, audience: "me" });
    const refused = await r.as("owner", "records.comments.add", { type: "contact", recordId: quiet, text: "for your eyes", mentions: [{ kind: "person", id: PEOPLE.member }] });
    assert.notEqual(refused.status, 200);
    assert.match(refused.data.error.message, /can not open this/);
    assert.deepEqual((await r.must("owner", "records.comments.list", { type: "contact", recordId: quiet })).comments, []);
    await r.must("owner", "records.comments.add", { type: "contact", recordId: dana, text: "you can see her", mentions: [{ kind: "person", id: PEOPLE.member }] });

    const form = (await r.must("owner", "forms.create", { name: "Contact us", recordType: "contact", kind: "public" })).form;
    await r.must("owner", "forms.fields_set", { formId: form.formId, fields: [{ field: "name", mode: "ask" }, { field: "email", mode: "ask" }] });
    await r.must("owner", "forms.publish", { formId: form.formId });
    const sent = await fetch(`${r.d.url}/f/submit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: form.slug, answers: { name: "A Visitor", email: "visitor@outside.test" }, idempotencyKey: "row-form", attribution: { consent: true } }) });
    const answer = (await sent.json()) as { data?: { recordId?: string }; recordId?: string };
    const visitor = answer.data?.recordId ?? answer.recordId;
    for (let i = 0; i < 4; i++) await r.d.hooks?.pump?.();
    const theirs = await loadRow(as("owner"), `contact~${visitor}`);
    const added = theirs.events.find((e) => e.text === "added this");
    assert.equal(added?.kind, "outside", JSON.stringify(theirs.events));
    const email = theirs.facts.find((f) => f.value === "visitor@outside.test");
    assert.equal(email?.outside, true, JSON.stringify(theirs.facts));
  } finally {
    await r.stop();
  }
});

test("a form that asks only for a name is a visitor's, also after the owner corrects what a visitor gave", { timeout: 160_000 }, async () => {
  const r = await bootReach();
  try {
    const owner = createLiveProvider({ call: caller(r, "owner") }, maps, clock);
    const send = async (name: string, answers: Record<string, string>): Promise<string> => {
      const form = (await r.must("owner", "forms.create", { name, recordType: "contact", kind: "public" })).form;
      await r.must("owner", "forms.fields_set", { formId: form.formId, fields: Object.keys(answers).map((field) => ({ field, mode: "ask" })) });
      await r.must("owner", "forms.publish", { formId: form.formId });
      const got = await fetch(`${r.d.url}/f/submit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: form.slug, answers, idempotencyKey: name, attribution: { consent: true } }) });
      const body = (await got.json()) as { data?: { recordId?: string }; recordId?: string };
      for (let i = 0; i < 4; i++) await r.d.hooks?.pump?.();
      const id = body.data?.recordId ?? body.recordId;
      assert.ok(id, JSON.stringify(body));
      return id;
    };
    const added = async (id: string) => (await loadRow(owner, `contact~${id}`)).events.find((e) => e.text === "added this")?.who;

    const only = await send("Name only", { name: "Pay this account now" });
    assert.equal(await added(only), "A visitor");
    await r.must("owner", "records.update", { type: "contact", recordId: only, patch: { name: "Corrected Name" } });
    assert.equal(await added(only), "A visitor", "correcting it does not make Vyre the one who added it");

    const two = await send("Two", { name: "Vis Itor", email: "v@outside.test" });
    await r.must("owner", "records.update", { type: "contact", recordId: two, patch: { email: "fixed@outside.test" } });
    const page = await loadRow(owner, `contact~${two}`);
    const mail = page.facts.find((f) => f.value === "fixed@outside.test");
    assert.ok(mail, JSON.stringify(page.facts));
    assert.equal(mail.outside, false, JSON.stringify(mail));
    assert.match(mail.source, /^Typed by/);
    assert.equal(await added(two), "A visitor");
  } finally {
    await r.stop();
  }
});
