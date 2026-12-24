// A stranger books a time on a public booking page. The visitor gets the confirmation by mail and the booking stands in the host's calendar. Where no mail can go out, the answer says so and
// the host is told why. A real daemon; the mail provider is a fake that keeps what was posted, nothing leaves this machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { addVerifiedSendingDomain, bootAgentGateSpace } from "../golden/steps/07-agent-gate.ts";
import { setDefaultDns } from "../modules/mail/handlers/extra/dns.ts";
import { Client, OUTSIDE_LIVE, signIn } from "./support/outside-client.ts";
import type { FlowSpace } from "../golden/steps/02-space.ts";

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const HOST = "vyre.book.test";
const DOMAIN = "send.agent-gate.test";
const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 300, status, headers: { get: () => null }, text: () => Promise.resolve(JSON.stringify(body)),
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer) });

async function boot(mails: J[]): Promise<{ s: FlowSpace; owner: string }> {
  const provider = ((url: string, init?: J) => {
    const u = new URL(url), method = init?.method ?? "GET";
    if (u.host !== "api.resend.com") return json(200, { apps: { http: {} } });
    if (u.pathname === "/emails" && method === "POST") { mails.push(JSON.parse(String(init.body))); return json(200, { id: `re_book_${mails.length}` }); }
    const records = (status: string) => [
      { record: "SPF", type: "TXT", name: DOMAIN, value: "v=spf1 include:amazonses.com ~all", status },
      { record: "DKIM", type: "TXT", name: `resend._domainkey.${DOMAIN}`, value: "p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDfake", status } ];
    if (u.pathname === "/domains" && method === "POST") return json(200, { id: "dom_gate", name: DOMAIN, status: "not_started", records: records("not_started") });
    if (u.pathname.endsWith("/verify")) return json(200, { id: "dom_gate" });
    if (u.pathname.startsWith("/domains/")) return json(200, { id: "dom_gate", name: DOMAIN, status: "verified", records: records("verified") });
    return json(200, { data: [] });
  }) as J;
  const models = (async () => new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5" }] }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  const s = await bootAgentGateSpace([...OUTSIDE_LIVE, "schema", "records", "forms", "calendar"], { address: `https://${HOST}`, providerFetch: models, fetch: provider });
  const miss = (): never => { throw Object.assign(new Error("no data"), { code: "ENODATA" }); };
  const zone: Record<string, string[]> = { [DOMAIN]: ["v=spf1 include:amazonses.com ~all"], [`resend._domainkey.${DOMAIN}`]: ["p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDfake"], [`_dmarc.${DOMAIN}`]: ["v=DMARC1; p=none"] };
  setDefaultDns({ txt: (n) => Promise.resolve(zone[n.toLowerCase()] ?? miss()), cname: () => Promise.resolve(miss()), mx: () => Promise.resolve(miss()) });
  return { s, owner: s.signedIn("usr_olivia") };
}

let n = 0;
const key = () => `book-${++n}`;
async function call(s: FlowSpace, who: string, cap: string, input: J): Promise<J> {
  const r = await s.call(cap, who, input);
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
  return r.body.data;
}

/** As a stranger: no cookie, no bearer, the public address. */
function stranger(s: FlowSpace, path: string, body?: unknown): Promise<{ status: number; body: J }> {
  const d = new URL(s.d.url);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: d.hostname, port: d.port, path, method: body ? "POST" : "GET",
      headers: { host: HOST, "x-forwarded-proto": "https", accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

const TZ = "Asia/Tokyo";
const made_type = new WeakSet<FlowSpace>();
async function publishPage(s: FlowSpace, owner: string, by = owner, host = "usr_olivia", name = "Intro call"): Promise<string> {
  if (!made_type.has(s)) await call(s, owner, "schema.apply", { idempotencyKey: key(), ops: [{ op: "type.create", type: "rt_guest", def: { title: "Guest", plural: "Guests", icon: "user", titleField: "email",
    fields: ["email", "name"].map((k) => ({ key: k, type: "text", title: k })) } }] });
  made_type.add(s);
  const made = await call(s, by, "bookings.page_create", { name, hostIds: [host], lengthMinutes: 30, recordType: "rt_guest", idempotencyKey: key() });
  const formId = made.form.formId;
  await call(s, by, "forms.fields_set", { formId, fields: [{ field: "email", mode: "ask" }, { field: "name", mode: "ask" }] });
  await call(s, by, "forms.publish", { formId });
  return made.form.slug as string;
}

async function bookAsStranger(s: FlowSpace, owner: string): Promise<{ startsAt: number; answer: J }> {
  const slug = await publishPage(s, owner);
  const open = await stranger(s, `/book/availability?slug=${slug}&from=${Date.now()}&to=${Date.now() + 14 * 86_400_000}&tz=${TZ}`);
  const startsAt = open.body.data.slots[0].startsAt as number;
  const booked = await stranger(s, "/book/create", { slug, startsAt, answers: { email: "lee@example.org", name: "Lee" }, tz: TZ });
  assert.equal(booked.status, 200, JSON.stringify(booked.body));
  return { startsAt, answer: booked.body.data };
}

test("a stranger who books gets the confirmation by mail, in their own time, and the host has it in the calendar", { timeout: 250_000 }, async () => {
  const mails: J[] = [];
  const { s, owner } = await boot(mails);
  try {
    await addVerifiedSendingDomain(s, owner, "book");
    await call(s, owner, "mail.mailbox.create", { kind: "service", address: `hello@${DOMAIN}`, title: "Hello", idempotencyKey: key() });
    await call(s, owner, "calendar.create_calendar", { title: "Olivia", idempotencyKey: key() });
    const before = mails.length;
    const { startsAt, answer } = await bookAsStranger(s, owner);
    const events = await call(s, owner, "calendar.list_events", { from: startsAt - 60_000, to: startsAt + 3_600_000 });
    const mine = events.events.filter((e: J) => e.startsAt === startsAt);
    assert.equal(mine.length, 1, "the booking stands in the host's calendar");
    const sent = mails.slice(before).filter((m) => JSON.stringify(m.to).includes("lee@example.org"));
    assert.equal(sent.length, 1, "one confirmation goes to the visitor");
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(startsAt));
    assert.match(String(sent[0].text), new RegExp(`${time}.*Asia/Tokyo`), "the time is the visitor's own");
    assert.equal(answer.confirmationSent, true);
    // somebody else who may cancel it takes it out of the host's calendar too
    await call(s, s.signedIn("usr_adam"), "bookings.cancel", { bookingId: answer.booking.bookingId, idempotencyKey: key() });
    const after = await call(s, owner, "calendar.list_events", { from: startsAt - 60_000, to: startsAt + 3_600_000 });
    assert.equal(after.events.filter((e: J) => e.startsAt === startsAt).length, 0, "a cancelled booking leaves the calendar");
  } finally {
    await s.stop();
  }
});

test("with no address to send from, the stranger is told only that it is saved, and the host is told why", { timeout: 250_000 }, async () => {
  const mails: J[] = [];
  const { s, owner } = await boot(mails);
  try {
    await call(s, owner, "calendar.create_calendar", { title: "Olivia", idempotencyKey: key() });
    const { startsAt, answer } = await bookAsStranger(s, owner);
    assert.equal(answer.confirmationSent, false);
    assert.equal(mails.length, 0);
    const events = await call(s, owner, "calendar.list_events", { from: startsAt - 60_000, to: startsAt + 3_600_000 });
    assert.equal(events.events.filter((e: J) => e.startsAt === startsAt).length, 1);
    const list = await call(s, owner, "tasks.list", { scope: "all" });
    assert.match(JSON.stringify(list), /A booking confirmation did not go out: Intro call/);
    assert.match(JSON.stringify(list), /others who booked may have had no mail either/i);
  } finally {
    await s.stop();
  }
});

test("six strangers press one time at once: one booking, one meeting, and nothing of the others is kept", { timeout: 250_000 }, async () => {
  const { s, owner } = await boot([]);
  try {
    await call(s, owner, "calendar.create_calendar", { title: "Olivia", idempotencyKey: key() });
    const slug = await publishPage(s, owner);
    const open = await stranger(s, `/book/availability?slug=${slug}&from=${Date.now()}&to=${Date.now() + 14 * 86_400_000}&tz=${TZ}`);
    const startsAt = open.body.data.slots[0].startsAt as number;
    const all = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => stranger(s, "/book/create", { slug, startsAt, answers: { email: `race${i}@example.org` }, tz: TZ })));
    assert.equal(all.filter((r) => r.status === 200).length, 1, JSON.stringify(all.map((r) => r.status)));
    const events = await call(s, owner, "calendar.list_events", { from: startsAt - 60_000, to: startsAt + 3_600_000 });
    assert.equal(events.events.filter((e: J) => e.startsAt === startsAt).length, 1, "the refused visitors are not in the calendar");
    const guests = await call(s, owner, "records.query", { type: "rt_guest" });
    assert.equal(guests.rows.length, 1, "no record is made for a refused visitor");
    const odd = await stranger(s, "/book/create", { slug, startsAt: open.body.data.slots[1].startsAt, answers: { email: "\u202Ex@example.org" }, tz: TZ });
    assert.equal(odd.status, 422, "an address with an invisible character is refused");
  } finally {
    await s.stop();
  }
});

async function bookFirst(s: FlowSpace, slug: string, nth = 0): Promise<{ startsAt: number; answer: J }> {
  const open = await stranger(s, `/book/availability?slug=${slug}&from=${Date.now()}&to=${Date.now() + 14 * 86_400_000}&tz=${TZ}`);
  const startsAt = open.body.data.slots[nth].startsAt as number;
  const booked = await stranger(s, "/book/create", { slug, startsAt, answers: { email: "lee@example.org" }, tz: TZ });
  assert.equal(booked.status, 200, JSON.stringify(booked.body));
  return { startsAt, answer: booked.body.data };
}

test("a colleague's page gets no further than the colleague: not into a private calendar, not out of a closed address, no link in the subject", { timeout: 250_000 }, async () => {
  const mails: J[] = [];
  const { s, owner } = await boot(mails);
  try {
    await addVerifiedSendingDomain(s, owner, "book");
    const box = await call(s, owner, "mail.mailbox.create", { kind: "shared", address: `olivia@${DOMAIN}`, title: "Olivia only", idempotencyKey: key() });
    await call(s, owner, "mail.mailbox.set_privacy", { mailboxId: box.mailbox.id, privacy: "private" });
    await call(s, owner, "calendar.create_calendar", { title: "Private", personal: true, idempotencyKey: key() });
    const noah = s.signedIn("usr_noah");
    await call(s, noah, "calendar.create_calendar", { title: "Noah", idempotencyKey: key() });
    const before = mails.length;
    const events = async (at: number) => (await call(s, owner, "calendar.list_events", { from: at - 60_000, to: at + 3_600_000 })).events.filter((e: J) => e.startsAt === at);

    const taken = await bookFirst(s, await publishPage(s, owner, noah, "usr_olivia", "Call"));
    assert.equal(taken.answer.confirmationSent, false);
    assert.deepEqual(await events(taken.startsAt), [], "nothing lands in the private calendar");

    const own = await bookFirst(s, await publishPage(s, owner, noah, "usr_noah", "Chat"), 1);
    assert.equal(own.answer.confirmationSent, false, "Noah may not send from that address, and no page of theirs may");
    assert.equal(mails.length, before, "no mail went out");

    const mine = await bookFirst(s, await publishPage(s, owner, owner, "usr_olivia", "Locked, pay at https://evil.example\r\nBcc: all@evil.example"), 2);
    assert.equal(mine.answer.confirmationSent, true, "the owner's own page still mails");
    assert.equal((await events(mine.startsAt)).length, 1);
    const sent = mails.at(-1);
    assert.doesNotMatch(JSON.stringify([sent.subject, sent.text]), /evil|\\r|Bcc/);

    const slug = await publishPage(s, owner);
    const formId = (await call(s, owner, "forms.list", {})).forms.find((f: J) => f.slug === slug).formId;
    const rename = await s.call("forms.update", noah, { formId, name: "Call 555 0100 now, says noah" });
    assert.equal(rename.status, 403, JSON.stringify(rename.body));
    await call(s, owner, "forms.update", { formId, name: "Call 555 0100 now, says noah" });
    await bookFirst(s, slug, 3);
    assert.equal(mails.at(-1).subject, "Your booking: Intro call", "a new name waits for someone who may publish it");
    await call(s, owner, "forms.publish", { formId });
    await bookFirst(s, slug, 4);
    assert.equal(mails.at(-1).subject, "Your booking: Call 555 0100 now, says noah");
  } finally {
    await s.stop();
  }
});

/** Chromium where the machine has one; the fast shards have none and skip by name. */
function chrome(): { chromium: J; exe: string } | null {
  const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright-core") as { chromium: J };
  const exe = process.env["CHROME_BIN"] || chromium.executablePath();
  return fs.existsSync(exe) ? { chromium, exe } : null;
}

async function pressBook(s: FlowSpace, slug: string, shot: string): Promise<string> {
  const c = chrome()!;
  const browser = await c.chromium.launch({ executablePath: c.exe, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
    await page.goto(`${s.d.url}/book/${slug}`);
    await page.locator("#vf-times button").first().click();
    await page.locator('[data-field="email"]').fill("lee@example.org");
    await page.locator("#vf-send").click();
    await page.locator("#vf-thanks").waitFor({ state: "visible" });
    if (process.env["VYRE_SHOTS"]) await page.screenshot({ path: path.join(process.env["VYRE_SHOTS"], shot) });
    return String(await page.locator("#vf-thanks").textContent());
  } finally {
    await browser.close();
  }
}

test("the page says a mail is coming only when one went out", { timeout: 250_000 }, async (t) => {
  if (!chrome()) return t.skip("needs Chromium");
  const mails: J[] = [];
  const { s, owner } = await boot(mails);
  try {
    await call(s, owner, "calendar.create_calendar", { title: "Olivia", idempotencyKey: key() });
    const slug = await publishPage(s, owner);
    assert.equal(await pressBook(s, slug, "booking-saved.png"), "Your booking is saved.");
    await addVerifiedSendingDomain(s, owner, "book");
    await call(s, owner, "mail.mailbox.create", { kind: "service", address: `hello@${DOMAIN}`, title: "Hello", idempotencyKey: key() });
    assert.equal(await pressBook(s, slug, "booking-mailed.png"), "You are booked. A confirmation is on its way.");
    assert.equal(mails.length, 1);
  } finally {
    await s.stop();
  }
});

test("a page that is live is changed only by somebody who may publish it", { timeout: 250_000 }, async () => {
  const { s, owner } = await boot([]);
  try {
    const slug = await publishPage(s, owner);
    const booking = (await call(s, owner, "forms.list", {})).forms.find((f: J) => f.slug === slug).formId;
    const plain = (await call(s, owner, "forms.create", { name: "Contact us", recordType: "rt_guest", kind: "public", idempotencyKey: key() })).form.formId;
    await call(s, owner, "forms.fields_set", { formId: plain, fields: [{ field: "email", mode: "ask" }] });
    await call(s, owner, "forms.publish", { formId: plain });
    const noah = s.signedIn("usr_noah");
    for (const formId of [booking, plain]) {
      const before = await call(s, owner, "forms.get", { formId });
      const changes: [string, J][] = [
        ["forms.update", { name: "Call 555 0100 now" }],
        ["forms.update", { consentText: "You agree to anything.", captcha: false, matchRule: ["name"] }],
        ["forms.update", { uploadPolicy: {} }],
        ["forms.design_set", { js: "document.title = 1;" }],
        ["forms.design_set", { css: "h1 { color: red; }", theme: { accent: "#ff0000" } }],
        ["forms.design_set", { thankYou: { redirect: "https://elsewhere.example" } }],
        ["forms.fields_set", { fields: [{ field: "email", mode: "ask" }] }],
        ["forms.choices_set", { field: "name", choices: [] }],
      ];
      for (const [cap, input] of changes) {
        const r = await s.call(cap, noah, { formId, ...input });
        assert.equal(r.status, 403, `${cap} ${JSON.stringify(input)}: ${r.status} ${JSON.stringify(r.body)}`);
      }
      assert.deepEqual(await call(s, owner, "forms.get", { formId }), before, "the live page is as it was published");
    }
    // the publisher's own agent asks, the publisher says yes, and the change lands
    const agent = new Client(`${s.d.url}/mcp`, "Claude Code");
    await signIn(s, agent, owner);
    await agent.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
    const asked = await agent.tool("use_tool", { name: "forms_update", arguments: { formId: plain, name: "Write to us" } });
    const taskId = /tsk_[a-z0-9]+/.exec(JSON.stringify(asked.json))?.[0];
    assert.ok(taskId, `the change waits for a yes: ${JSON.stringify(asked.json)}`);
    await call(s, owner, "tasks.act", { taskId, action: "approve" });
    let name = "";
    for (let i = 0; i < 30 && name !== "Write to us"; i++) {
      await s.d.hooks?.pump?.();
      await new Promise((done) => setTimeout(done, 200));
      name = (await call(s, owner, "forms.get", { formId: plain })).form.name as string;
    }
    assert.equal(name, "Write to us", "the publisher's own agent is not stopped");
    // whoever may publish still changes it
    await call(s, owner, "forms.update", { formId: booking, name: "Intro chat" });
  } finally {
    await s.stop();
  }
});
