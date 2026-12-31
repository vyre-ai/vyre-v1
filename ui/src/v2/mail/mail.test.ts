// The prototype's click-through checks (next-mail/eval.js and README), run on the sample provider with no browser.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel, linksOf, mailFrameDoc, MAIL_FRAME_CSP, UNDO_MS } from "./model.ts";
import { sampleData } from "./sample.ts";
import type { Msg, SendResult } from "./queries.ts";
import { open, text } from "./testkit.ts";

test("the head's numbers add up: 38 = 21 answered + 13 filed + 4 need you", async () => {
  const { m } = await open();
  const t = text(m.html());
  assert.match(t, /38 arrived since yesterday\. Mira answered 21, filed 13, and 4 need you\./);
  assert.match(t, /13 filed: 6 newsletters, 4 receipts, 3 notifications/);
});

test("sending one of the four makes the head read 3 need you, you handled 1, and Send has a ten second Undo", async () => {
  const { m, press, data, clock, actions } = await open();
  await press("topen", { id: "n1" });
  assert.match(m.html(), /Thirty days works for us/);
  let h = await press("send", { id: "n1" });
  assert.match(text(h), /Sent to Dana Kim: Contract for 40 seats\./);
  assert.match(text(h), /3 need you\. You handled 1\./);
  assert.match(h, /data-a="undo"/);
  assert.deepEqual(data.log.map((l) => l.a), ["mail.send"]);
  assert.equal(actions.find((a) => a.type === "send")?.["id"], "n1");
  clock.t += UNDO_MS + 1;
  assert.doesNotMatch(m.html(), /data-a="undo"/, "after ten seconds Undo is gone");
  assert.match(text(m.html()), /3 need you\. You handled 1\./);
});

test("Undo puts the row back open and tells the server", async () => {
  const { m, press, data } = await open();
  await press("topen", { id: "n2" });
  await press("send", { id: "n2" });
  const h = await press("undo", { id: "n2" });
  assert.match(text(h), /4 need you/);
  assert.match(h, /class="nr open"/);
  assert.equal(data.log.at(-1)?.a, "mail.undo");
  assert.equal(m.state.sent["n2"], undefined);
});

test("the gate: a send that comes back held shows the held line, never Sent, and offers Drop it instead of Undo", async () => {
  const { press, m } = await open({ send: () => ({ status: "held", note: "It waits for Jordan to approve it.", taskId: "t9" }) });
  await press("topen", { id: "n3" });
  const h = await press("send", { id: "n3" });
  const t = text(h);
  assert.match(t, /Held for approval\. Nothing was sent to Maya Ortega yet\. It waits for Jordan to approve it\./);
  assert.doesNotMatch(t, /Sent to Maya/);
  assert.doesNotMatch(h, /data-a="undo"/);
  assert.match(h, /data-a="leave"/);
  assert.equal(m.waiting().mail, 3, "a held send is no longer waiting on the person");
});

test("a suppressed send says nothing went out; a failed send says nothing else was affected and offers Try again", async () => {
  const a = await open({ send: () => ({ status: "suppressed", note: "Omar Haddad is on the Do not contact list." }) });
  await a.press("topen", { id: "n1" });
  assert.match(text(await a.press("send", { id: "n1" })), /Not sent\. Omar Haddad is on the Do not contact list\. Nothing went out\./);
  const b = await open({ send: () => { throw new Error("offline"); } });
  await b.press("topen", { id: "n1" });
  const h = await b.press("send", { id: "n1" });
  assert.match(text(h), /This did not send\. Nothing else was affected\./);
  assert.doesNotMatch(text(h), /offline/, "an error's own words are not put on the screen");
  assert.match(h, /data-a="retry"/);
  assert.match(await b.press("retry", { id: "n1" }), /Thirty days works for us/);
});

test("a send is never made twice by a second press while it is on its way", async () => {
  let calls = 0;
  const { m, data } = await open({ send: () => { calls++; return { status: "sent" }; } });
  await m.press("topen", { id: "n1" });
  const p1 = m.press("send", { id: "n1" }), p2 = m.press("send", { id: "n1" });
  await Promise.all([p1, p2]); await m.settle();
  assert.equal(calls, 1);
  assert.equal(data.log.filter((l) => l.a === "mail.send").length, 1);
});

test("a Mira answered thread opens, a heart keeps it, taking it back undoes it, and Not like this takes a reason from the one composer", async () => {
  const { m, press, data } = await open();
  await press("aopen", { id: "a1" });
  assert.match(text(m.html()), /Hi Tom, Team fits six people well/);
  let h = await press("heart", { id: "a1" });
  assert.match(text(h), /Kept\. Mira will answer these this way again\./);
  h = await press("unheart", { id: "a1" });
  assert.match(text(h), /Answer like this/);
  await press("nolike", { id: "a1" });
  assert.equal(m.hint(), "Say what was wrong");
  assert.equal(m.say("it was too stiff"), true);
  await m.settle();
  assert.match(text(m.html()), /Understood\. Kept as a rule for mail like this\./);
  assert.deepEqual(data.log.at(-1), { a: "mail.rule", input: { id: "a1", why: "it was too stiff", from: "not-like-this" } });
});

test("Rules: the gear opens four sentences, a word opens its choices, and a choice changes the sentence and is sent", async () => {
  const { m, press, data, actions } = await open();
  let h = await press("rules");
  const t = text(h);
  assert.match(t, /Mira answers anything about prices, booking and how the product works\./);
  assert.match(t, /She asks you first about contracts, refunds over \$200 and anyone who asks for you by name\./);
  h = await press("ro", { k: "refunds" });
  assert.match(text(h), /Would have asked you about 1 more refund this month/);
  h = await press("rv", { k: "refunds", v: "500" });
  assert.match(text(h), /refunds over \$500/);
  assert.deepEqual(data.log.at(-1), { a: "mail.rule", input: { key: "refunds", value: "500" } });
  assert.ok(actions.some((a) => a.type === "rule" && a["key"] === "refunds"));
  await press("ro", { k: "topics" });
  h = await press("rv", { k: "topics", v: "billing" });
  assert.match(text(h), /prices, booking, how the product works and billing questions/);
  m.say("never answer on weekends");
  await m.settle();
  assert.match(text(m.html()), /Never answer on weekends\./);
});

test("writing a new mail to Dana from the one composer: a draft card, then Send", async () => {
  const { m, press, data } = await open();
  m.say("tell Dana at Tidewater the proposal is coming Friday");
  await m.settle();
  let h = m.html();
  assert.match(text(h), /Mira drafted this mail/);
  assert.match(text(h), /dana@tidewater-clinic\.example/);
  assert.match(text(h), /The proposal is coming Friday/);
  h = await press("send", { id: "c1" });
  assert.match(text(h), /Sent to Dana Kim: The proposal is coming Friday\./);
  const { key, ...sent } = data.log.at(-1)?.input as { key: string };
  assert.ok(key);
  assert.deepEqual(sent, { id: "c1", to: "Dana Kim", body: "Hi Dana,\nThank you for your time on Thursday. The proposal for 40 seats will reach you on Friday.\nIf you want anything covered first, reply here and I will add it.\nJordan", channel: "mail", address: "dana@tidewater-clinic.example", subject: "The proposal is coming Friday" });
});

test("Write a new mail opens an empty card; it sends what was typed to the addresses typed", async () => {
  const { m, press, data } = await open();
  let h = await press("new");
  assert.match(h, /aria-label="To"/);
  assert.doesNotMatch(text(h), /drafted this/);
  h = await press("send", { id: "c1" });
  assert.match(text(h), /Write the address it goes to\./);
  assert.equal(data.log.filter((l) => l.a === "mail.send").length, 0);
  m.type("cto", "", "lee@north.example, sam@north.example");
  m.type("csubj", "", "Friday");
  m.type("cdraft", "", "See you then.");
  h = await press("send", { id: "c1" });
  assert.match(text(h), /Sent to lee@north\.example, sam@north\.example: Friday\./);
  const { key, ...sent } = data.log.at(-1)?.input as { key: string };
  assert.ok(key);
  assert.deepEqual(sent, { id: "c1", to: "", body: "See you then.", channel: "mail", address: "lee@north.example, sam@north.example", subject: "Friday", send: { mailboxId: "mbx_sample" } });
});

test("a sentence while a draft is open changes the draft instead of starting a new one", async () => {
  const { m, press } = await open();
  await press("topen", { id: "n2" });
  m.say("make it shorter");
  await m.settle();
  assert.match(text(m.html()), /Changed: make it shorter\./);
});

test("the stuck thread says what failed, what Mira found, and sends to the found address", async () => {
  const { press, data } = await open({ start: ["stuck"] });
  let h = await press("topen", { id: "n4" }); // toggles closed: the token opened it
  h = await press("topen", { id: "n4" });
  assert.match(text(h), /This did not send\. The address bounced: dana\.kim@tidewaterclinic\.example\. I found dana@tidewater-clinic\.example on their site\./);
  assert.match(text(h), /Nothing else was affected\./);
  h = await press("resend", { id: "n4" });
  assert.match(text(h), /Sent to dana@tidewater-clinic\.example: Re: Price for 40 seats\./);
  const sent = data.log.at(-1)!.input as { resend: boolean; address: string };
  assert.equal(sent.resend, true);
  assert.equal(sent.address, "dana@tidewater-clinic.example");
});

test("Find: describing a mail gives matches with why each matched, and a miss says so", async () => {
  const { m } = await open();
  m.say("find the contract Tidewater sent last week");
  await m.settle();
  const t = text(m.html());
  assert.match(t, /Two matches/);
  assert.match(t, /From Dana at Tidewater, last Friday, with a contract attached/);
  m.say("where is the zebra marsupials");
  await m.settle();
  assert.match(text(m.html()), /Nothing matched\./);
});

test("Texts: 14 = 9 + 3 + 2, a text held by the Do not contact rule says which rule and the one action is Drop it", async () => {
  const { m, press } = await open({ view: "texts" });
  assert.match(text(m.html()), /14 texts since yesterday\. Mira answered 9, filed 3, and 2 need you\./);
  await press("topen", { id: "t2" });
  const t = text(m.html());
  assert.match(t, /Held, and nothing was sent\./);
  assert.match(t, /Nobody on the Do not contact list is texted\./);
  assert.doesNotMatch(m.html(), /data-a="send"/);
  const h = await press("leave", { id: "t2" });
  assert.match(text(h), /Dropped\. Nothing was sent to Omar Haddad\./);
});

test("Texts: a person's thread shows mail and texts together, each marked, and the reply's channel can be switched to mail", async () => {
  const { m, press, data } = await open({ view: "texts" });
  await press("topen", { id: "t1" });
  const t = text(m.html());
  assert.match(t, /Fri 12:52, by text/);
  assert.match(t, /Thu 11:05, by mail/);
  assert.match(t, /Goes out from 650 555 0142\./);
  await press("chan", { id: "t1" });
  assert.match(text(m.html()), /by mail/);
  await press("send", { id: "t1" });
  assert.match(text(m.html()), /Sent to Maya Ortega by mail: Wants a call today\./);
  assert.equal((data.log.at(-1)!.input as { channel: string }).channel, "mail");
});

test("Texts: the number's word opens its choices and a choice is sent", async () => {
  const { m, press, data } = await open({ view: "texts" });
  let h = await press("tnum");
  assert.match(text(h), /The sales line, registered for business texting/);
  h = await press("tnumv", { v: "0177" });
  assert.match(text(h), /Texts go out from 650 555 0177\./);
  assert.deepEqual(data.log.at(-1), { a: "mail.rule", input: { key: "number", value: "0177" } });
  void m;
});

test("Today: 3 things, the next one, a question, and Yes moves the call and tells Maya", async () => {
  const { m, press, data } = await open({ view: "day" });
  assert.match(text(m.html()), /3 things today\. Next: Tidewater proposal review with Sam at 15:00\. Mira has the notes ready\./);
  assert.match(text(m.html()), /Lantern Hill asks to move to Thursday\. Say yes\?/);
  const h = await press("dyes", { id: "d1" });
  assert.match(text(h), /Moved to Thursday 14:00\. Mira told Maya Ortega\./);
  assert.match(text(h), /Mira moved the call with Maya Ortega to Thursday 14:00\./);
  assert.deepEqual(data.log.at(-1)?.input, { what: "move", id: "d1", to: "Maya Ortega", when: "Thu 18 Dec 14:00" });
  assert.match(await press("undo", { id: "d1" }), /Yes, move it/);
});

test("Today: asking for a time finds one and Add it puts it in the day, with Undo", async () => {
  const { m, press } = await open({ view: "day" });
  m.say("add a call with Priya");
  await m.settle();
  assert.match(text(m.html()), /Mira found a time/);
  let h = await press("dadd");
  assert.match(text(h), /Added: Add a call with Priya, today at 14:00\./);
  assert.match(text(h), /4 things today\./);
  h = await press("dundo2");
  assert.match(text(h), /3 things today\./);
});

test("Waiting gathers what needs the person from all three, and the count is the count on the tabs", async () => {
  const { m, press, actions } = await open({ view: "wait" });
  assert.match(text(m.html()), /7 messages wait for you: 4 in mail, 2 texts and 1 about your day\./);
  assert.deepEqual(actions.filter((a) => a.type === "waiting").at(-1), { type: "waiting", mail: 4, texts: 2, day: 1, total: 7 });
  await press("view", { k: "texts" });
  assert.match(text(m.html()), /14 texts since yesterday/);
  assert.ok(actions.some((a) => a.type === "view" && a["view"] === "texts"));
});

test("a name opens what Vyre knows of the person, in place; Open in Records tells the shell", async () => {
  const { m, press, opened } = await open();
  const h = await press("person", { id: "dana-kim" });
  const t = text(h);
  assert.match(t, /3 mails, 1 text and 1 call\./);
  assert.match(t, /Notes agents kept/);
  await press("popen", { id: "dana-kim" });
  assert.deepEqual(opened, [{ kind: "person", id: "dana-kim" }]);
  assert.doesNotMatch(await press("pclose"), /Notes agents kept/);
  void m;
});

test("the shell's own words: See why, the goal and the agent go out as targets", async () => {
  const { press, opened } = await open();
  await press("topen", { id: "n1" });
  await press("ledger"); await press("project"); await press("agent");
  assert.deepEqual(opened, [{ kind: "ledger", id: "all" }, { kind: "project", id: "calls" }, { kind: "agent", id: "mira" }]);
});

test("every start token of the prototype lands on its screen", async () => {
  for (const [tok, re] of [
    [["open=2"], /Charged twice in December/], [["sent"], /Sent to Dana Kim/], [["answered"], /Hi Tom, Team fits/], [["kept"], /Kept\. Mira will answer/],
    [["filed"], /Practice Weekly/], [["rules"], /Would have asked you about 1 more refund/], [["new"], /Mira drafted this mail/], [["find"], /Two matches/],
    [["texts"], /14 texts since yesterday/], [["thread"], /Fri 12:52, by text/], [["heldtext"], /Held, and nothing was sent/], [["day"], /3 things today/],
    [["moved"], /Moved to Thursday 14:00/], [["person"], /Notes agents kept/], [["wait"], /messages wait for you/],
  ] as [string[], RegExp][]) {
    const { m } = await open({ start: tok });
    assert.match(text(m.html()), re, tok.join());
  }
});

test("two mounts of the surface share nothing", async () => {
  const a = await open(), b = await open();
  await a.press("topen", { id: "n1" });
  await a.press("send", { id: "n1" });
  assert.match(text(b.m.html()), /4 need you/);
  assert.match(text(a.m.html()), /3 need you/);
});

test("a name or subject that is markup stays text: nothing from data becomes an element", async () => {
  const data = sampleData();
  const real = data.get;
  const evil = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;
  data.get = (async (q: string, i?: unknown) => {
    const r = (await real(q, i)) as { needs?: { who: string; subj: string; sum: string; thread: Msg[] }[] };
    if (q === "mail.overview" && r.needs) for (const n of r.needs) { n.who = evil; n.subj = evil; n.sum = evil; n.thread.forEach((x) => { x.txt = evil; x.from = evil; }); }
    return r;
  }) as typeof data.get;
  const { m, press } = await open({ data });
  await press("topen", { id: "n1" });
  const h = m.html();
  assert.doesNotMatch(h, /<img/);
  assert.doesNotMatch(h, /<script/);
  assert.match(h, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});
