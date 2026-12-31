// An HTML mail is drawn only in a frame that runs nothing and loads nothing; links are buttons through the shell; hostile input stays text.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel, linksOf, mailFrameDoc, MAIL_FRAME_CSP, UNDO_MS } from "./model.ts";
import { sampleData } from "./sample.ts";
import type { Msg, SendResult } from "./queries.ts";
import { open, text } from "./testkit.ts";

const HTML_MAIL = `<p>Hello <b>there</b></p><img src="https://track.example/p.gif"><a href="https://shop.example/a?x=1&amp;y=2" target="_blank">Open</a> <a href="javascript:alert(1)">bad</a>`;
async function withHtml(): Promise<Awaited<ReturnType<typeof open>>> {
  const data = sampleData();
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => {
    const r = (await real(q, i)) as { needs?: { thread: Msg[] }[] };
    if (q === "mail.overview" && r.needs) r.needs[0]!.thread[1] = { from: "Dana Kim", t: "Today", txt: "plain version", id: "m1", html: HTML_MAIL, imagesHeld: 1 };
    if (q === "mail.images") return { html: HTML_MAIL.replace("<img", "<img data-shown=1") };
    return r;
  }) as typeof data.get;
  return open({ data });
}

test("an HTML mail is drawn only inside a frame that runs nothing and loads nothing: sandbox with no allowances, a policy of none, no pictures", async () => {
  const { m, press } = await withHtml();
  await press("topen", { id: "n1" });
  const h = m.html();
  const frame = /<iframe[^>]*>/.exec(h)?.[0] ?? "";
  assert.match(frame, /\ssandbox=""/);
  assert.doesNotMatch(frame, /allow-/, "no sandbox allowance of any kind");
  assert.match(frame, /referrerpolicy="no-referrer"/);
  assert.doesNotMatch(h.replace(/srcdoc="[^"]*"/, ""), /<img|<script|<a /, "the message's markup never sits in the page, only escaped in the frame's srcdoc");
  const doc = (/srcdoc="([^"]*)"/.exec(h)?.[1] ?? "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  assert.ok(doc.includes(`content="${MAIL_FRAME_CSP}"`));
  assert.match(doc, /default-src 'none'/);
  assert.doesNotMatch(doc, /img-src[^;"]*https:/, "remote pictures are not allowed until the person presses");
  assert.match(text(h), /1 picture was not loaded\. Show pictures/);
});

test("Show pictures asks for the message again and only then lets https pictures into the frame", async () => {
  const { m, press } = await withHtml();
  await press("topen", { id: "n1" });
  assert.doesNotMatch(mailFrameDoc("<p>x</p>", false, false), /https:/);
  assert.match(mailFrameDoc("<p>x</p>", true, false), /img-src data: https:/);
  const h = await press("images", { id: "n1:1", m: "m1" });
  assert.doesNotMatch(text(h), /Show pictures/);
  const doc = (/srcdoc="([^"]*)"/.exec(h)?.[1] ?? "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  assert.match(doc, /img-src data: https:/);
  assert.doesNotMatch(doc, /script-src|allow-scripts/);
  void m;
});

test("links of an HTML mail are buttons beside the frame, only http and https, opened by the shell's safe-link path", async () => {
  const { m, press, opened } = await withHtml();
  await press("topen", { id: "n1" });
  assert.deepEqual(linksOf(HTML_MAIL), [{ url: "https://shop.example/a?x=1&y=2", host: "shop.example" }]);
  assert.match(m.html(), /data-a="link"/);
  assert.doesNotMatch(m.html().replace(/srcdoc="[^"]*"/, ""), /javascript:/);
  await press("link", { url: "https://shop.example/a?x=1&y=2" });
  await press("link", { url: "javascript:alert(1)" });
  assert.deepEqual(opened, [{ kind: "link", id: "https://shop.example/a?x=1&y=2" }]);
});

test("the plain text of an HTML mail is one press away and is set as text", async () => {
  const { m, press } = await withHtml();
  await press("topen", { id: "n1" });
  const h = await press("plain", { id: "n1:1" });
  assert.doesNotMatch(h, /<iframe/);
  assert.match(text(h), /plain version/);
  void m;
});

test("a load that fails says so in words and changes nothing", async () => {
  const data = sampleData();
  const real = data.get;
  data.get = (async () => { throw new Error("boom"); }) as typeof data.get;
  const { m } = await open({ data });
  assert.match(text(m.html()), /Mail could not be loaded\. Nothing was changed\./);
  assert.doesNotMatch(m.html(), /boom/);
  assert.match(m.html(), /data-a="reload">Try again</);
  data.get = real;
  await m.press("reload", {});
  assert.doesNotMatch(text(m.html()), /could not be loaded/);
});

test("no status dot, count pill or letter tile exists in the markup, and every icon button has a label", async () => {
  const { m, press } = await open();
  await press("aopen", { id: "a1" });
  const h = m.html();
  assert.doesNotMatch(h, /class="[^"]*\b(dot|pill|badge|tile)\b/);
  for (const b of h.match(/<button class="ibt"[^>]*>/g) ?? []) assert.match(b, /aria-label="[^"]+"/);
});

test("the stylesheet is scoped under .v2-mail, uses the shared tokens and holds no colour of its own", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./mail.css", import.meta.url), "utf8");
  const rules = css.split("}").map((r) => r.split("{")[0] ?? "").filter((sel) => sel.trim() && !sel.includes("@") && !sel.trim().startsWith("/*") && !/^\s*(from|to|[0-9.]+%)\s*,?\s*$/.test(sel));
  for (const sel of rules) for (const part of sel.split(",")) assert.ok(part.includes(".v2-mail"), "unscoped selector: " + part.trim());
  const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.deepEqual(hex, []);
});

test("a hostile body (script, onerror, remote image, form, javascript link) is inert: held in a frame that runs nothing, submits nothing and loads nothing", async () => {
  const BAD = `<script>alert(1)</script><img src="https://evil.example/p.gif" onerror="alert(2)"><form action="https://evil.example/steal"><input name="x"></form><a href="javascript:alert(3)">go</a><a href="https://ok.example/x">fine</a>`;
  const data = sampleData();
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => {
    const r = (await real(q, i)) as { needs?: { thread: Msg[] }[] };
    if (q === "mail.overview" && r.needs) r.needs[0]!.thread[1] = { from: "Dana Kim", t: "Today", txt: "plain", id: "m1", html: BAD, imagesHeld: 1 };
    return r;
  }) as typeof data.get;
  const { m, press, opened } = await open({ data });
  await press("topen", { id: "n1" });
  const h = m.html();
  const frame = /<iframe[^>]*>/.exec(h)?.[0] ?? "";
  assert.match(frame, /\ssandbox=""/);
  assert.doesNotMatch(frame, /allow-/, "no scripts, forms, popups or same-origin");
  const outside = h.replace(/srcdoc="[^"]*"/, "");
  assert.doesNotMatch(outside, /<script|<img|<form|<input|onerror|javascript:|evil\.example/, "nothing of the body is in the page itself");
  const doc = (/srcdoc="([^"]*)"/.exec(h)?.[1] ?? "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  assert.ok(doc.includes(`content="${MAIL_FRAME_CSP}"`));
  assert.doesNotMatch(doc, /form-action[^;"]*\*/);
  assert.deepEqual(linksOf(BAD), [{ url: "https://ok.example/x", host: "ok.example" }]);
  await press("link", { url: "javascript:alert(3)" });
  assert.deepEqual(opened, []);
});

test("the frame's own links cannot navigate it: a base target comes first in the head", () => {
  const doc = mailFrameDoc('<a href="https://ok.example/">x</a>', false, false);
  assert.ok(doc.indexOf("<base target=\"_blank\">") > 0 && doc.indexOf("<base target=\"_blank\">") < doc.indexOf("<meta charset"));
});

test("links are filtered by the shared safeHref: odd schemes, hidden hosts and passwords never become buttons", () => {
  const html = ['javascript:alert(1)', 'data:text/html,x', 'https://user:pw@evil.example/', 'https:///x', '//evil.example/', 'https://ok.example/a', 'http://ok2.example/'].map((u) => `<a href="${u}">x</a>`).join("");
  assert.deepEqual(linksOf(html).map((l) => l.host), ["ok.example", "ok2.example"]);
});

test("the registry's exports: `sample` answers every name it asks, and `maps` maps each name to one capability", async () => {
  const { sample } = await import("./sample.ts");
  const { maps } = await import("./live.ts");
  for (const n of ["mail.overview", "texts.overview", "day.overview", "person.get", "mail.find", "mail.send", "text.send", "mail.discard"]) assert.ok(n in sample, "sample has " + n);
  for (const n of ["mail.overview", "texts.overview", "day.overview", "person.get", "mail.find"]) assert.ok(maps.get?.[n]?.cap, "maps.get has " + n);
  for (const n of ["mail.send", "text.send", "mail.discard"]) assert.ok(maps.act?.[n]?.cap, "maps.act has " + n);
  for (const m of [...Object.values(maps.get ?? {}), ...Object.values(maps.act ?? {})]) assert.match(m.cap, /^[a-z_]+(\.[a-z_]+)+$/);
});

test("a send maps to mail.send with the Gate left to the server, and the answer's status passes through", async () => {
  const { maps } = await import("./live.ts");
  const m = maps.act!["mail.send"]!;
  const input = m.input!({ id: "n1", to: "Dana Kim", subject: "S", body: "B", channel: "mail", key: "n1:B", send: { mailboxId: "mb1", contactId: "c1", address: "d@x.example" } }) as Record<string, unknown>;
  assert.deepEqual(input["to"], [{ address: "d@x.example", name: "Dana Kim", contactId: "c1" }]);
  assert.equal(input["mailboxId"], "mb1");
  assert.equal(input["idempotencyKey"], "n1:B");
  assert.deepEqual(m.out!({ status: "held", note: "waits", suppressed: [] }, {}), { status: "held", note: "waits" });
  assert.equal((m.out!({ status: "weird" }, {}) as { status: string }).status, "queued");
});

/* ---------- a fake client under the shared live provider: Undo and Leave it ---------- */
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";

function fake(answers: Record<string, unknown>): { calls: { cap: string; input: unknown }[]; client: { call(cap: string, input: unknown): Promise<unknown> } } {
  const calls: { cap: string; input: unknown }[] = [];
  return { calls, client: { call: async (cap, input) => { calls.push({ cap, input }); if (!(cap in answers)) throw new Error("no " + cap); return answers[cap]; } } };
}

test("Leave it on a send the Gate holds withdraws its task; on a draft it discards the draft; Undo is mail.send_cancel", async () => {
  const { maps } = await import("./live.ts");
  const f = fake({ "tasks.withdraw": { withdrawn: 1 }, "mail.drafts.discard": { discarded: true }, "mail.send": { status: "held", taskId: "t7", note: "waits", suppressed: [] } });
  const data = createLiveProvider(f.client, maps, createTestClock());
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => 1, later: () => undefined }, { view: "mail", start: [] });
  await m.settle();
  void m;
  // a held send, then Drop it
  const sent = (await data.act("mail.send", { id: "n1", to: "Dana", body: "B", channel: "mail", key: "n1:B", send: { mailboxId: "mb", address: "d@x.example" } })) as SendResult;
  assert.equal(sent.status, "held");
  assert.equal(sent.taskId, "t7");
  assert.deepEqual(await data.act("mail.withdraw", { id: "n1", taskId: "t7" }), { ok: true });
  assert.deepEqual(f.calls.at(-1), { cap: "tasks.withdraw", input: { taskId: "t7", note: "Withdrawn by the sender" } });
  await data.act("mail.discard", { id: "n2", send: { draftId: "d9" } });
  assert.deepEqual(f.calls.at(-1), { cap: "mail.drafts.discard", input: { draftId: "d9" } });
  assert.equal(maps.act!["mail.undo"]!.cap, "mail.send_cancel");
});

test("the surface routes Leave it and Undo by what the send became: held goes to withdraw with its task, a draft to discard", async () => {
  const held = (): { status: "held"; taskId: string; note: string } => ({ status: "held", taskId: "t1", note: "waits" });
  const a = await open({ send: held as never });
  await a.press("topen", { id: "n3" });
  await a.press("send", { id: "n3" });
  await a.press("leave", { id: "n3" });
  assert.deepEqual(a.data.log.at(-1), { a: "mail.withdraw", input: { id: "n3", taskId: "t1" } });
  const b = await open();
  await b.press("topen", { id: "n1" });
  await b.press("leave", { id: "n1" });
  assert.equal(b.data.log.at(-1)?.a, "mail.discard");
});

test("Drop it, Leave it and Undo never say a send was dropped when the server refused to drop it", async () => {
  const refusing = async (send?: () => unknown): Promise<Awaited<ReturnType<typeof open>>> => {
    const data = sampleData(send ? { send: send as never } : {});
    const real = data.act;
    data.act = (async (name: string, input: unknown) => {
      if (name === "mail.withdraw" || name === "mail.discard") throw new Error("no");
      return real(name, input);
    }) as typeof data.act;
    return open({ data });
  };
  const held = (): { status: "held"; taskId: string; note: string } => ({ status: "held", taskId: "t1", note: "waits" });
  for (const way of ["leave", "undo"]) {
    const a = await refusing(held);
    await a.press("topen", { id: "n3" });
    await a.press("send", { id: "n3" });
    await a.press(way, { id: "n3" });
    const h = text(a.m.html());
    assert.doesNotMatch(h, /Nothing will be sent|Dropped\./, way);
    assert.match(h, /Held for approval\..*It could not be dropped, so it still waits for approval\./, way);
  }
  const b = await refusing();
  await b.press("topen", { id: "n1" });
  await b.press("leave", { id: "n1" });
  const h = text(b.m.html());
  assert.doesNotMatch(h, /Left as it is/);
  assert.match(h, /It could not be left\. The draft is still there\./);
});

/* ---------- Undo send on the product's names: holdUntil, messageId, mail.send_cancel ---------- */
import { DataError } from "../provider/types.ts";

async function liveModel(cancel: () => unknown, holdIn = 10000) {
  const { maps } = await import("./live.ts");
  const clock = createTestClock();
  const f = fake({
    "inbox.list_by_contact": { rows: [{ id: "r1", displayName: "Dana Kim", address: "d@x.example", lastPreview: "Hello", draftReady: true, mailboxIds: ["mb1"], contactId: "c1", lastMessageAt: 1 }] },
    "calendar.list_events": { events: [] },
    "mail.send": { messageId: "m1", status: "queued", holdUntil: clock.now() + holdIn, suppressed: [] },
  });
  const client = { call: async (cap: string, input: unknown) => { if (cap === "mail.send_cancel") { f.calls.push({ cap, input }); return cancel(); } return f.client.call(cap, input); } };
  const data = createLiveProvider(client, maps, clock);
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => clock.now(), later: () => undefined }, { view: "mail", start: [] });
  await m.settle();
  await m.press("topen", { id: "r1" });
  await m.press("send", { id: "r1" });
  await m.settle();
  return { m, f, clock };
}

test("a queued send says it is on its way, not sent, offers Undo until holdUntil, and Undo is mail.send_cancel by its message id", async () => {
  const { m, f, clock } = await liveModel(() => ({ messageId: "m1", status: "cancelled" }));
  let h = m.html();
  assert.match(text(h), /Sending to Dana Kim/);
  assert.doesNotMatch(text(h), /Sent to Dana/);
  assert.match(h, /data-a="undo"/);
  await m.press("undo", { id: "r1" });
  await m.settle();
  assert.deepEqual(f.calls.find((c) => c.cap === "mail.send_cancel"), { cap: "mail.send_cancel", input: { messageId: "m1" } });
  assert.match(text(m.html()), /Hello/);
  assert.doesNotMatch(text(m.html()), /Sending to/);
  void clock;
});

test("after holdUntil Undo is gone, and the line still says Sending until the provider has taken it", async () => {
  const { m, clock } = await liveModel(() => ({}));
  clock.advance(10001);
  const h = m.html();
  assert.match(text(h), /Sending to Dana Kim/);
  assert.doesNotMatch(h, /data-a="undo"/);
});

test("Undo shows also when this computer's clock runs ahead of the server's", async () => {
  const { m, clock } = await liveModel(() => ({}), -5000);
  assert.match(m.html(), /data-a="undo"/);
  clock.advance(10001);
  assert.doesNotMatch(m.html(), /data-a="undo"/);
});

test("a refused Undo puts the line back with the product's own words and no Undo", async () => {
  const { m } = await liveModel(() => { throw new DataError("It has already gone out, so it cannot be undone.", "validation.precondition_failed"); });
  await m.press("undo", { id: "r1" });
  await m.settle();
  const h = m.html();
  assert.match(text(h), /It has already gone out, so it cannot be undone\./);
  assert.doesNotMatch(h, /data-a="undo"/);
});
