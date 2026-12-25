// @reads /scripts/shots/mounts/P-L9c_02.tsx
// Inbox > contact tab (spec 3.3, 2.18, 2.14): the whole history in reading order with the quoted text folded, text bubbles, calls with the player and transcript, record chips,
// the composer that switches Email and Text and picks the sending inbox, and an agent's draft with its Gate line. Sends go through mail.send and telephony.send_sms; the sample replica shows the result.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { Composer } from "../../../../../../ui/src/Composer/index.tsx";
import { installComposerForTests } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { ContactTab, TabLoading, followMenuEntries, fromMenuEntries, headSub } from "../contacttab/index.ts";
import { quickEntries, templateEntries } from "../contacttab/menus.ts";
import { listSnippets, listTemplates, templateContent } from "../contacttab/actions.ts";
import { cannedLists } from "../contacttab/model.ts";
import {
  buildFeed,
  headerOf,
  canSend,
  choicesFor,
  dayLabel,
  deliveryNote,
  draftCards,
  emailTarget,
  fill,
  sendsLine,
  initialDraft,
  pickInbox,
  replySubject,
  sendBlocker,
  sentNote,
  startChannel,
  textTarget,
} from "../contacttab/model.ts";
import type { ComposerDraft, InboxChoice, SendOptions, ThreadItem, ThreadOut } from "../contacttab/model.ts";
import { discardDraft, markRead, sendAgentDraft, sendEmail, sendText, setFollow } from "../contacttab/actions.ts";
import { Bubbles, CallLine, EmailItem } from "../contacttab/parts.tsx";
import { createContactTabSample, threads } from "../contacttab/sample.ts";
import type { ContactTabSample } from "../contacttab/sample.ts";
import { DraftBlock } from "../contacttab/parts.tsx";
import { cutOff, loadDraft } from "../contacttab/actions.ts";
import type { FullDraft } from "../contacttab/actions.ts";
import { harbor, northwind, SAMPLE_NOW } from "../contactlist/sample.ts";
import type { SampleSpace } from "../contactlist/sample.ts";
import { InboxDataProvider } from "../sidebar/index.ts";
import { isItem } from "../../../../../../ui/src/Menu/props.ts";
import type { MenuItem } from "../../../../../../ui/src/Menu/props.ts";

installComposerForTests(Composer);

const draftNow = (text: string): FullDraft => ({
  text,
  subject: "Re: Lease",
  to: [{ address: "elena@mail.example" }],
  cc: [],
  threadId: "thr_1",
  mailboxId: "mbx_work",
  files: [],
  stamp: `mark:${text}`,
});

const wrap = (s: ContactTabSample, child: ReactElement): string =>
  renderToStaticMarkup(<InboxDataProvider value={s.data}>{child}</InboxDataProvider>).replaceAll("<!-- -->", "");
const tab = (
  id: string,
  space: SampleSpace = northwind,
  o: { online?: boolean } = {},
): { out: string; s: ContactTabSample } => {
  const s = createContactTabSample(space, o);
  const contact = (s.replica.rows("contacts") as unknown as { id: string; contactId?: string }[]).find(
    (c) => c.id === id,
  );
  return {
    s,
    out: wrap(s, <ContactTab conversationId={id} {...(contact?.contactId ? { contactId: contact.contactId } : {})} />),
  };
};
const has = (s: string, needle: string): boolean => s.includes(needle);
const at = (s: string, needle: string): number => {
  const i = s.indexOf(needle);
  assert.ok(i >= 0, `expected ${needle}`);
  return i;
};
const thread = (s: ContactTabSample, id: string): ThreadOut => {
  const r = s.replica.run("inbox.thread", { conversationId: id });
  assert.ok(r, "the thread resolver is registered");
  return r.data;
};
const options = (s: ContactTabSample, id: string): SendOptions =>
  s.replica.run("inbox.send_options", { conversationId: id })!.data;
const titles = (space: SampleSpace): Map<string, string> => new Map(space.mailboxes.map((m) => [m.id, m.title]));
const items = (list: readonly ThreadItem[]): ThreadItem[] => [...list];

test("screen: the history reads oldest to newest with day separators, newest at the foot", () => {
  const { out } = tab("elena");
  assert.ok(has(out, 'data-testid="contact-tab"') && has(out, "Elena Rivera"));
  // each email thread is one card at its last activity (owner, 3 Nov); texts and calls stay where they happened
  const order = [
    "thread:thr_client_intake_form",
    "call:c_elena",
    "texts:t1",
    "texts:t3",
    "thread:thr_lease_documents_for_thursday",
    "email:m_lease",
  ].map((k) => at(out, `data-testid="${k}"`));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    "items run oldest to newest",
  );
  assert.ok(
    !has(out, 'data-testid="email:m_intake"'),
    "an older thread with nothing new is closed: one card, its newest line",
  );
  for (const day of ["Tue 21 Oct", "Wed 22 Oct", "Yesterday", "Today"])
    assert.ok(has(out, day), `day separator ${day}`);
  assert.ok(!has(out, String.fromCharCode(0x2014)), "no em dash in any copy");
});

test("screen: quoted text is folded behind a toggle until asked for", () => {
  const { out } = tab("elena");
  assert.ok(has(out, 'data-testid="quote-toggle:m_lease"') && has(out, 'aria-label="Show quoted text"'));
  assert.ok(
    !has(out, 'data-testid="quote:m_lease"') && !has(out, "Marcus Pruitt wrote"),
    "the quote itself is not drawn",
  );
  const e = buildFeed(threads["elena"]!, SAMPLE_NOW, 0).find((f) => f.kind === "email" && f.item.id === "m_lease");
  assert.ok(e && e.kind === "email");
  const open = renderToStaticMarkup(
    <EmailItem e={e} who="Elena Rivera" offsetMin={0} quoteOpen onQuote={() => undefined} />,
  ).replaceAll("<!-- -->", "");
  assert.ok(
    has(open, 'aria-label="Hide quoted text"') &&
      has(open, 'data-testid="quote:m_lease"') &&
      has(open, "Marcus Pruitt wrote"),
  );
});

test("screen: emails show attachments and record chips; outward mail is in the accent colour with the inbox it left from", () => {
  const { out } = tab("elena");
  assert.ok(
    has(out, 'data-testid="attachment:Lease-draft-3.pdf"') &&
      has(out, "412 KB") &&
      has(out, 'data-testid="attachment:Floor-plan.png"'),
  );
  assert.ok(has(out, 'data-testid="chip:Lease renewal"') && has(out, 'aria-label="Open record Lease renewal"'));
  assert.ok(has(out, "You") && has(out, "Work Gmail"), "who and which inbox");
});

test("screen: texts are bubbles, grouped by side and number, with one meta line", () => {
  const { out } = tab("elena");
  assert.ok(
    has(out, 'data-testid="bubble:t1"') && has(out, 'data-testid="bubble:t2"') && has(out, 'data-testid="bubble:t3"'),
  );
  const first = at(out, 'data-testid="texts:t1"');
  assert.ok(
    first < at(out, 'data-testid="bubble:t1"') &&
      at(out, 'data-testid="bubble:t2"') < at(out, 'data-testid="texts:t3"'),
    "t1 and t2 share a group, t3 (from you) starts another",
  );
  assert.ok(has(out, "+1 415 555 0132"), "the number the texts went through");
  const g = buildFeed(items(threads["elena"]!), SAMPLE_NOW, 0).filter((f) => f.kind === "texts");
  assert.deepEqual(
    g.map((x) => (x.kind === "texts" ? [x.direction, x.items.length] : null)),
    [
      ["in", 2],
      ["out", 1],
    ],
  );
  const one = renderToStaticMarkup(<Bubbles t={g[0]! as never} offsetMin={0} />).replaceAll("<!-- -->", "");
  assert.ok(has(one, "Running ten minutes late tomorrow."));
});

test("screen: a call has a player, a summary and a transcript that opens on a click", () => {
  const { out } = tab("elena");
  assert.ok(has(out, 'data-testid="player:c_elena"') && has(out, 'data-testid="play:c_elena"') && has(out, "4:12"));
  assert.ok(has(out, "Elena sends the lease Thursday and wants a short call on Friday morning."));
  assert.ok(
    has(out, 'data-testid="transcript-toggle:c_elena"') && !has(out, 'data-testid="transcript:c_elena"'),
    "the transcript is folded",
  );
  const c = buildFeed(threads["elena"]!, SAMPLE_NOW, 0).find((f) => f.kind === "call");
  assert.ok(c && c.kind === "call");
  const open = renderToStaticMarkup(<CallLine c={c} offsetMin={0} open onTranscript={() => undefined} />).replaceAll(
    "<!-- -->",
    "",
  );
  assert.ok(
    has(open, 'data-testid="transcript:c_elena"') && has(open, "Hi, it is Elena. I will send the lease on Thursday."),
  );
});

test("screen: a missed call has no player", () => {
  const missed: ThreadItem = {
    kind: "call",
    id: "c_miss",
    at: SAMPLE_NOW - 600_000,
    direction: "in",
    ref: { state: "missed", via: "+1 415 555 0132" },
  };
  const f = buildFeed([missed], SAMPLE_NOW, 0).find((x) => x.kind === "call");
  assert.ok(f && f.kind === "call");
  const out = renderToStaticMarkup(
    <CallLine c={f} offsetMin={0} open={false} onTranscript={() => undefined} />,
  ).replaceAll("<!-- -->", "");
  assert.ok(has(out, "Missed call") && !has(out, 'data-testid="player:c_miss"'));
});

test("screen: an agent's draft shows who drafted it, the inbox it sends from, the Gate line and Send, Edit, Discard", () => {
  const { out } = tab("elena");
  assert.ok(has(out, 'data-testid="draft:dr_elena"'));
  assert.ok(has(out, "Intake") && has(out, "drafted a reply"));
  assert.ok(
    has(out, "Sends from") && has(out, "when you press Allow") && !has(out, "Gate") && !has(out, "agt_"),
    "a plain line: no system words, no ids",
  );
  assert.ok(has(out, 'data-testid="draft:dr_elena-stopped"'));
  for (const b of ["draft:dr_elena-send", "draft:dr_elena-edit", "draft:dr_elena-drop"])
    assert.ok(has(out, `data-testid="${b}"`), b);
  assert.ok(has(out, "Thanks for draft 3. I will read it tonight"));
  assert.ok(!has(tab("priya").out, 'data-testid="draft:'), "no draft, no card");
  assert.equal(sendsLine("ops@northwind.example"), "Sends from ops@northwind.example when you press Allow");
});

test("screen: an agent's text draft says it drafted a text, shows the number and its Gate line, and has no subject", () => {
  const { out } = tab("marcus");
  assert.ok(has(out, 'data-testid="draft:dr_marcus"') && has(out, "drafted a text") && !has(out, "drafted a reply"));
  assert.ok(
    has(out, "Sends from") &&
      has(out, "when you press Allow") &&
      !has(out, "Gate:") &&
      has(out, 'data-testid="draft:dr_marcus-stopped"'),
  );
  for (const b of ["draft:dr_marcus-send", "draft:dr_marcus-edit", "draft:dr_marcus-drop"])
    assert.ok(has(out, `data-testid="${b}"`), b);
  assert.ok(has(out, "resending invoice 1041 now"));
});

test("a text draft that changed since the card read it is not sent, also when only the number changed and the list already has the new one", async () => {
  const s = createContactTabSample();
  const th = thread(s, "marcus");
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", { contactId: "ct_marcus" })!.data.drafts,
    titles(northwind),
    new Map(),
  );
  assert.ok(card);
  const stored = await loadDraft(s.data, card.id);
  const data = {
    ...s.data,
    call: async (cap: string, input: unknown): Promise<unknown> => {
      const out = await (s.data.call as (c: string, i: unknown) => Promise<unknown>)(cap, input);
      if (cap !== "mail.message.get") return out;
      const o = out as { message: object };
      return { ...o, message: { ...o.message, to: [{ address: "+1 415 555 0999" }] }, stamp: "mark:new" };
    },
  } as typeof s.data;
  await assert.rejects(
    sendAgentDraft(data, { ...card, to: ["+1 415 555 0999"] }, th.conversation, stored.text, "", "key-9", "mark:read"),
    /changed since you read it/,
  );
  assert.equal(s.sent.length, 0);
});
test("an agent's text draft goes out through telephony.send_sms from its number, and then it is gone", async () => {
  const s = createContactTabSample();
  const th = thread(s, "marcus");
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", { contactId: "ct_marcus" })!.data.drafts,
    titles(northwind),
    new Map(),
  );
  assert.ok(card);
  assert.equal(card.channel, "sms");
  assert.equal(card.agent, "An agent", "an agent the directory has no name for is never read out as its id");
  const note = await sendAgentDraft(s.data, card, th.conversation, "Resent.", "", "key-9");
  assert.deepEqual(s.sent[0], {
    cap: "telephony.send_sms",
    input: {
      numberId: "+1 415 555 0177",
      to: "+1 415 555 0188",
      body: "Resent.",
      contactId: "ct_marcus",
      idempotencyKey: "key-9",
    },
  });
  assert.ok(note.length > 0);
  assert.equal(
    s.replica.run("mail.drafts.list", { contactId: "ct_marcus" })!.data.drafts.length,
    0,
    "sent: the draft is cleared",
  );
});

test("screen: the composer opens on the channel of the last message and the inbox the thread came in on", () => {
  const e = tab("elena").out;
  // one switch between Email and Text, in the conversation's header; the reply box does not repeat it (owner, 16 Nov 2026)
  for (const id of ["head-email", "head-text", "composer-recipients", "contact-recipients", "from-pick", "reply-in"])
    assert.ok(has(e, `data-testid="${id}"`), id);
  for (const id of ["chan-email", "chan-text"])
    assert.ok(!has(e, `data-testid="${id}"`), `${id} is not in the reply box`);
  // a reply goes into the newest thread and says so; its subject is the thread's, so there is no Subject field (New email has one)
  assert.ok(!has(e, 'data-testid="contact-subject"') && has(e, "Replying in"));
  const emailTab = e.slice(
    e.lastIndexOf("<", e.indexOf('data-testid="head-email"')),
    e.indexOf(">", e.indexOf('data-testid="head-email"')),
  );
  assert.ok(has(emailTab, 'aria-pressed="true"'), "the channel in use says it is pressed");
  const smsTab = e.slice(
    e.lastIndexOf("<", e.indexOf('data-testid="head-text"')),
    e.indexOf(">", e.indexOf('data-testid="head-text"')),
  );
  assert.ok(has(smsTab, 'aria-pressed="false"'), "the other channel says it is not");
  assert.ok(e.indexOf("Lease documents for Thursday", at(e, "Replying in")) > 0, "Replying in names the thread");
  assert.equal(
    e.split("Sends from").length,
    e.split('-stopped"').length,
    "the only Sends from line is an agent draft's own: none under the composer",
  );
  assert.ok(has(e, "Elena Rivera"), "To shows the contact name");
  const fromE = at(e, 'data-testid="from-name"');
  assert.ok(e.slice(fromE, fromE + 80).includes("Work Gmail"), "From names the inbox it came in on");
  const m = tab("marcus").out;
  assert.ok(
    m.split("Sends from").length === m.split('-stopped"').length &&
      !has(m, 'data-testid="contact-recipients"') &&
      !has(m, 'data-testid="contact-subject"'),
    "a text has no Cc and Bcc recipients, no Subject and no explaining line",
  );
  assert.ok(has(m, 'aria-label="Text from"'));
});

test("screen: a sender with no record gets the ghost face and the match link, and can only be texted", () => {
  const { out } = tab("unk");
  assert.ok(
    has(out, 'data-testid="face-ghost"') && has(out, 'data-testid="head-match"') && has(out, "Match to a record"),
  );
  assert.ok(
    has(out, 'data-testid="head-email"') && has(out, 'aria-disabled="true"'),
    "Email is off: there is no address",
  );
  assert.ok(has(out, "+1 628 555 0194"));
});

test("screen: the header names the company and the record chip, and the feed does not repeat the chip", () => {
  const e = tab("elena").out,
    m = tab("marcus").out;
  assert.ok(has(e, "Rivera Holdings") && has(e, "Rivera matter") && has(m, "Pruitt &amp; Co."));
  assert.ok(!has(e, 'data-testid="chip-line:hdr_elena"'));
  assert.equal(
    buildFeed(threads["elena"]!, SAMPLE_NOW, 0).some((f) => f.kind === "chip" && f.item.id === "hdr_elena"),
    false,
  );
  assert.equal(headerOf(threads["elena"]!)?.company, "Rivera Holdings");
});

test("screen: a meeting that ended shows in the texts timeline with its player, summary and Transcript link", () => {
  const m = tab("marcus").out;
  assert.ok(
    has(m, 'data-testid="call:mc1"') &&
      has(m, "Check-in: Pruitt") &&
      has(m, 'data-testid="player:mc1"') &&
      has(m, 'data-testid="transcript-toggle:mc1"'),
  );
  assert.ok(has(m, "agrees to net 15"));
});

test("screen: the composer's bottom row has one button, Templates; Ask, Call and the star are in the header", () => {
  const e = tab("elena").out;
  for (const id of ["composer-templates", "head-ask", "head-call", "head-star"])
    assert.ok(has(e, `data-testid="${id}"`), id);
  for (const id of ["composer-quick", "composer-ask"])
    assert.ok(!has(e, `data-testid="${id}"`), `${id} left the reply box`);
  assert.ok(has(e, 'aria-label="Star"'));
  const t = templateEntries([{ t: "Thanks", body: "Thank you." }], () => undefined);
  assert.equal(t.length, 2);
  assert.deepEqual(
    quickEntries(false, { dial() {}, openRecord() {}, attach() {} }).map((x) => ("label" in x ? x.label : "")),
    ["Call", "Attach from Files"],
  );
});

test("screen: the header has Email, Text, Call, Follow and Ask; Follow is lit for a followed contact", () => {
  const { out } = tab("elena");
  for (const id of ["head-email", "head-text", "head-call", "head-star", "head-follow", "head-ask", "head-record"])
    assert.ok(has(out, `data-testid="${id}"`), id);
  assert.ok(has(out, 'aria-label="Following"'), "Elena is followed");
  assert.ok(has(tab("priya").out, 'aria-label="Follow"'));
});

test("screen: offline the saved copy still reads, and Send is blocked with a reason", () => {
  const { out } = tab("elena", northwind, { online: false });
  assert.ok(has(out, "Offline, showing your saved copy") && has(out, "Lease documents for Thursday"));
  const s = createContactTabSample(northwind, { online: false });
  const th = thread(s, "elena");
  const inbox = pickInbox(choicesFor("email", options(s, "elena"), titles(northwind)), th.conversation.mailboxIds);
  const d: ComposerDraft = { ...initialDraft(th.conversation, "email", th.items), text: "Hello" };
  assert.equal(canSend(d, inbox, false, null), false);
  assert.equal(sendBlocker(d, inbox, false, null), "You are offline");
});

test("screen: the Harbor Studio space has its own conversation and no numbers to text from", () => {
  const { out } = tab("kai", harbor);
  assert.ok(has(out, "Kai Moreno") && has(out, "Logo round two") && has(out, "Studio Gmail"));
  assert.ok(has(out, 'aria-label="Text"') && has(out, 'aria-disabled="true"'), "no number, so Text is off");
});

test("screen: Harbor Studio's Clara Voss opens with her one email, as the prototype's Harbor Inbox shows her", () => {
  const { out } = tab("clara", harbor);
  assert.ok(
    has(out, "Clara Voss") && has(out, "Studio session for the autumn range") && has(out, 'data-testid="email:cv1"'),
  );
});

test("the loading frame has the header, a feed and the composer so nothing moves when the thread lands", () => {
  const out = renderToStaticMarkup(<TabLoading />);
  assert.ok(has(out, 'data-testid="contact-tab-loading"') && has(out, 'aria-label="Loading"'));
  const bare = renderToStaticMarkup(<ContactTab conversationId="elena" />);
  assert.ok(has(bare, 'data-testid="contact-tab-loading"'), "before the shell gives the Inbox its data");
});

// ------------------------------------------------------------------ sending

test("send via mail.send: the reply goes out from the inbox the thread came in on, answers the newest email, carries an idempotency key and shows in the thread", async () => {
  const s = createContactTabSample();
  const th = thread(s, "elena");
  const inbox = pickInbox(choicesFor("email", options(s, "elena"), titles(northwind)), th.conversation.mailboxIds);
  assert.equal(inbox?.id, "mbx_work");
  const d: ComposerDraft = {
    ...initialDraft(th.conversation, "email", th.items),
    text: "Read it, looks fine. Replying to Marcus today.",
  };
  assert.equal(canSend(d, inbox, true, null), true);
  const note = await sendEmail(s.data, d, inbox!, th.conversation, th.items, "key-1");
  assert.equal(note, "Sending from Work Gmail");
  assert.equal(s.sent.length, 1);
  const call = s.sent[0]!;
  assert.equal(call.cap, "mail.send");
  assert.deepEqual(call.input, {
    mailboxId: "mbx_work",
    to: [{ address: "elena@example.test", name: "Elena Rivera", contactId: "ct_elena" }],
    subject: "Re: Lease documents for Thursday",
    text: "Read it, looks fine. Replying to Marcus today.",
    replyToMessageId: "m_lease",
    contactId: "ct_elena",
    idempotencyKey: "key-1",
  });
  const after = thread(s, "elena");
  const mine = after.items.find((i) => i.id === "out_1");
  assert.equal(mine?.title, "Re: Lease documents for Thursday");
  assert.equal(mine?.direction, "out");
  assert.equal(after.conversation.lastMessageAt, SAMPLE_NOW, "the contact list line moves to the top");
});

test("send via telephony.send_sms: a text goes from the number it came in on to the contact's phone", async () => {
  const s = createContactTabSample();
  const th = thread(s, "marcus");
  const inbox = pickInbox(choicesFor("sms", options(s, "marcus"), titles(northwind)), th.conversation.mailboxIds);
  assert.equal(inbox?.id, "+1 415 555 0177");
  const to = textTarget(th.conversation, th.items);
  assert.equal(to, "+1 415 555 0188");
  const d: ComposerDraft = {
    ...initialDraft(th.conversation, "sms", th.items),
    chan: "sms",
    text: "Sent again, check your inbox.",
  };
  assert.equal(canSend(d, inbox, true, to), true);
  await sendText(s.data, d, inbox!, th.conversation, to!, "key-2");
  assert.deepEqual(s.sent[0], {
    cap: "telephony.send_sms",
    input: {
      numberId: "+1 415 555 0177",
      to: "+1 415 555 0188",
      body: "Sent again, check your inbox.",
      contactId: "ct_marcus",
      idempotencyKey: "key-2",
    },
  });
  assert.equal(thread(s, "marcus").items.find((i) => i.id === "sms_1")?.preview, "Sent again, check your inbox.");
});

test("an agent's draft is sent with its draftId from the inbox the agent chose, and then it is gone; when the Gate holds it, the note says it waits for approval", async () => {
  const s = createContactTabSample();
  const th = thread(s, "elena");
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts,
    titles(northwind),
    new Map([["agt_intake", "Intake"]]),
  );
  assert.ok(card);
  assert.equal(card.agent, "Intake");
  s.mailStatus.next = "held";
  const held = await sendAgentDraft(s.data, card, th.conversation, card.body, card.subject, "key-3");
  assert.equal(held, "Waiting for approval in Needs you");
  assert.equal((s.sent[0]!.input as { draftId?: string }).draftId, "dr_elena");
  assert.equal(
    s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts.length,
    1,
    "held: the draft stays until it is approved",
  );
  const sentNow = await sendAgentDraft(s.data, card, th.conversation, "Edited text", card.subject, "key-4");
  assert.equal(sentNow, "Sending from Work Gmail");
  assert.equal((s.sent[1]!.input as { text?: string }).text, "Edited text");
  assert.equal(
    s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts.length,
    0,
    "sent: the draft is cleared",
  );
});

test("discard removes a draft; follow and mark read go through their capabilities", async () => {
  const s = createContactTabSample();
  await discardDraft(s.data, "dr_elena");
  assert.equal(s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts.length, 0);
  await setFollow(s.data, "ct_priya", true, true);
  await markRead(s.data, "elena");
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["mail.drafts.discard", "inbox.follow_set", "inbox.mark_read"],
  );
  assert.deepEqual(s.calls[1]!.input, { contactId: "ct_priya", follow: true, alertOnReplies: true });
  assert.deepEqual(s.calls[2]!.input, { conversationId: "elena", read: true });
});

test("a suppressed address is reported, not sent", () => {
  assert.equal(sentNote("suppressed", "Work Gmail"), "Not sent: this address is on the suppression list");
  assert.equal(sentNote("sent", "Work Gmail"), "Sent from Work Gmail");
});

// ------------------------------------------------------------------ the model

test("model: reply subject, targets, channel and inbox choices", () => {
  assert.equal(replySubject("Lease"), "Re: Lease");
  assert.equal(replySubject("Re: Lease"), "Re: Lease");
  assert.equal(replySubject(undefined), "");
  const s = createContactTabSample();
  const th = thread(s, "elena");
  assert.equal(emailTarget(th.conversation, th.items), "elena@example.test");
  assert.equal(textTarget(th.conversation, th.items), "+1 415 555 0161");
  const opt = options(s, "elena");
  assert.equal(startChannel("email", opt), "email");
  assert.equal(startChannel("sms", opt), "sms");
  assert.equal(startChannel("call", opt), "email");
  assert.equal(startChannel("sms", options(s, "unk")), "sms");
  const mail = choicesFor("email", opt, titles(northwind));
  assert.deepEqual(
    mail.map((c) => c.label),
    ["Work Gmail", "Personal", "hello@", "support@", "Client portal"],
    "an agent's own mailbox is not offered",
  );
  assert.equal(pickInbox(mail, ["mbx_support"])?.id, "mbx_support");
  assert.equal(pickInbox(mail, [])?.id, "mbx_work");
  assert.equal(pickInbox([], ["x"]), null);
  assert.equal(fill("Hi {first},", th.conversation), "Hi Elena,");
});

test("model: feed groups texts within 30 minutes and splits on a day change or a change of side", () => {
  const t = (id: string, min: number, dir: "in" | "out"): ThreadItem => ({
    kind: "sms",
    id,
    at: SAMPLE_NOW - min * 60_000,
    direction: dir,
    ref: { body: id, via: "n1" },
  });
  const feed = buildFeed(
    [t("a", 100, "in"), t("b", 90, "in"), t("c", 40, "in"), t("d", 39, "out"), t("e", 2000, "in")],
    SAMPLE_NOW,
    0,
  );
  assert.deepEqual(
    feed.map((f) => (f.kind === "texts" ? f.items.map((i) => i.id).join("") : f.kind)),
    ["day", "e", "day", "ab", "c", "d"],
  );
  assert.equal(dayLabel(SAMPLE_NOW, SAMPLE_NOW, 0), "Today");
  assert.equal(dayLabel(SAMPLE_NOW - 24 * 60 * 60_000, SAMPLE_NOW, 0), "Yesterday");
  assert.equal(deliveryNote("bounced"), "Bounced");
  assert.equal(deliveryNote("delivered"), "");
});

test("model: Send needs a recipient and subject for email, a number for text, an inbox, a message and a connection", () => {
  const s = createContactTabSample();
  const th = thread(s, "elena");
  const inbox: InboxChoice = {
    id: "mbx_work",
    kind: "mailbox",
    address: "ilian@northwind.example",
    label: "Work Gmail",
    isDefault: true,
  };
  const base = initialDraft(th.conversation, "email", th.items);
  assert.equal(sendBlocker({ ...base, text: "" }, inbox, true, null), "Write a message");
  assert.equal(sendBlocker({ ...base, text: "x", subject: "" }, inbox, true, null), "Add a subject");
  assert.equal(sendBlocker({ ...base, text: "x", to: [] }, inbox, true, null), "Add a recipient");
  assert.equal(sendBlocker({ ...base, text: "x" }, null, true, null), "No mailbox can send");
  assert.equal(sendBlocker({ ...base, text: "x", chan: "sms" }, inbox, true, null), "No phone number for this contact");
  assert.equal(sendBlocker({ ...base, text: "x" }, inbox, true, null), "");
});

test("menus: Follow offers Alert me on replies only while following, and the From menu checks the chosen inbox and marks the conversation's own", () => {
  const picked: string[] = [];
  const f1 = followMenuEntries(false, false, {
    follow: (v) => void picked.push(`f:${v}`),
    alert: (v) => void picked.push(`a:${v}`),
  }).filter(isItem);
  assert.deepEqual(
    f1.map((x) => x.label),
    ["Follow"],
  );
  const f2 = followMenuEntries(true, true, {
    follow: (v) => void picked.push(`f:${v}`),
    alert: (v) => void picked.push(`a:${v}`),
  }).filter(isItem);
  assert.deepEqual(
    f2.map((x) => [x.label, x.checked]),
    [
      ["Unfollow", undefined],
      ["Alert me on replies", true],
    ],
  );
  f1[0]!.onSelect?.();
  f2[1]!.onSelect?.();
  assert.deepEqual(picked, ["f:true", "a:false"]);
  const s = createContactTabSample();
  const choices = choicesFor("email", options(s, "elena"), titles(northwind));
  const chosen: string[] = [];
  const items2 = fromMenuEntries(choices, "mbx_hello", ["mbx_work"], (id) => void chosen.push(id));
  assert.deepEqual((items2[0] as { head: string }).head, "Send from");
  const flat: MenuItem[] = items2.filter(isItem);
  assert.deepEqual(
    flat.map((x) => [x.label, x.checked]),
    [
      ["Work Gmail (this conversation)", false],
      ["Personal", false],
      ["hello@", true],
      ["support@", false],
      ["Client portal", false],
    ],
  );
  flat[1]!.onSelect?.();
  assert.deepEqual(chosen, ["mbx_pers"]);
});

test("templates are the Space's email designs: listed newest first, read as plain words with the contact's first name, and the menu ends with the email builder", async () => {
  const calls: string[] = [];
  const data = {
    call: async (cap: string, input?: unknown) => {
      calls.push(cap);
      if (cap === "email_builder.list")
        return {
          emails: [
            { emailId: "eml_old", name: "Old", updatedAt: 1 },
            { emailId: "eml_new", name: "Book a call", updatedAt: 5 },
          ],
        };
      if (cap === "email_builder.get")
        return {
          email:
            (input as { emailId: string }).emailId === "eml_plain"
              ? {
                  emailId: "eml_plain",
                  name: "p",
                  mode: "plain",
                  plain: "Hi {first}, thanks.",
                  subject: "Re: your question",
                }
              : { emailId: "eml_blocks", name: "b", mode: "blocks", subject: "" },
        };
      if (cap === "email_builder.render")
        return { html: "<p>Hi {first},</p><p>Tuesday or Thursday?</p>", warnings: [] };
      if (cap === "email_builder.snippets.list")
        return { snippets: [{ snippetId: "snp_1", name: "Thanks", body: "Thank you.", shared: false, updatedAt: 1 }] };
      throw new Error(cap);
    },
  } as never;
  assert.deepEqual(
    (await listTemplates(data)).map((t) => t.name),
    ["Book a call", "Old"],
  );
  assert.deepEqual(await templateContent(data, "eml_plain", "Elena"), {
    subject: "Re: your question",
    text: "Hi Elena, thanks.",
  });
  const rendered = await templateContent(data, "eml_blocks", "Elena");
  assert.equal(
    rendered.text,
    "Hi Elena,\nTuesday or Thursday?",
    "a block design is read through its plain-text render",
  );
  assert.deepEqual(await listSnippets(data), [{ name: "Thanks", body: "Thank you." }]);
  const entries = templateEntries(
    [{ t: "Book a call", body: "eml_new" }],
    () => undefined,
    () => undefined,
  );
  assert.deepEqual(
    entries.map((x) => ("label" in x ? x.label : "head" in x ? x.head : "-")),
    ["Templates", "Book a call", "-", "Design a template…"],
  );
  assert.deepEqual(
    templateEntries(
      [],
      () => undefined,
      () => undefined,
    ).map((x) => ("label" in x ? x.label : "-")),
    ["No templates yet", "-", "Design a template…"],
  );
  assert.equal(
    templateEntries([{ t: "Thanks", body: "x" }], () => undefined).length,
    2,
    "without the builder door the menu is just the templates",
  );
});

test("the composer's / menu lists the person's snippets, and no templates are invented", () => {
  const conv = { displayName: "Elena Rivera" } as never;
  assert.deepEqual(cannedLists(conv).templates, []);
  assert.deepEqual(cannedLists(conv).snippets, []);
  assert.deepEqual(cannedLists(conv, [{ name: "Thanks", body: "Thank you." }]).snippets, [
    { t: "Thanks", body: "Thank you.", kind: "Snippet" },
  ]);
});

test("a contact with no name is called by its address, and the header's quiet line then says nothing instead of repeating it", () => {
  assert.equal(headSub("pat@acme.test", "pat@acme.test", undefined), null, "the address once");
  assert.equal(
    headSub("Pat@Acme.test", "pat@acme.test ", undefined),
    null,
    "case and spaces do not make it a different label",
  );
  assert.equal(
    headSub("Pat Lee", "pat@acme.test", undefined),
    "pat@acme.test",
    "a named contact keeps its address beside the name",
  );
  assert.equal(headSub("pat@acme.test", "pat@acme.test", "Acme"), "Acme", "a company still shows");
});

test("an updated agent draft says Updated with the time, and the earlier draft is one click away; a first draft says neither", () => {
  const s = createContactTabSample();
  const rows = s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts;
  const plain = draftCards(rows, titles(northwind), new Map([["agt_intake", "Intake"]]));
  assert.equal(plain[0]!.earlier, undefined);
  const updated = draftCards(
    rows.map((r) => ({
      ...r,
      earlier: { at: SAMPLE_NOW - 3_600_000, subject: "Re: Call", text: "Thursday 3:00 am Pakistan time works." },
    })),
    titles(northwind),
    new Map([["agt_intake", "Intake"]]),
  );
  assert.equal(updated[0]!.earlier?.text, "Thursday 3:00 am Pakistan time works.");
  const out = renderToStaticMarkup(
    <DraftBlock
      d={updated[0]!}
      offsetMin={0}
      onSend={async () => ""}
      onDrop={async () => undefined}
      load={async () => draftNow("")}
      onSave={async () => undefined}
    />,
  ).replaceAll("<!-- -->", "");
  assert.ok(
    has(out, "Updated") &&
      has(out, `data-testid="draft:${updated[0]!.id}-schedule"`) &&
      has(out, "Show the earlier draft"),
  );
  assert.ok(!has(out, "Thursday 3:00 am"), "the earlier text is folded");
  const first = renderToStaticMarkup(
    <DraftBlock
      d={plain[0]!}
      onSend={async () => ""}
      onDrop={async () => undefined}
      load={async () => draftNow("")}
      onSave={async () => undefined}
    />,
  ).replaceAll("<!-- -->", "");
  assert.ok(!has(first, "Updated") && !has(first, "earlier draft"));
});

test("Edit and Send of an agent draft use the stored draft: every character of a body longer than its preview, its own recipients and Cc, never the thread that is open", async () => {
  const s = createContactTabSample();
  const FULL = `Hi Omar,\n\nAgenda for the call:\n${"1. Instantly warm-up and sending limits for the new domains.\\n".repeat(12)}Thanks, Ilian`;
  const PREVIEW = `${FULL.slice(0, 40)}...`;
  const rows = s.replica.rows("drafts") as unknown as Record<string, unknown>[];
  s.replica.put("drafts", [
    ...rows,
    {
      id: "dr_omar",
      mailboxId: "mbx_work",
      inboxIds: ["mbx_work"],
      threadId: "thr_cold",
      direction: "out",
      status: "draft",
      from: { address: "ilian@northwind.example" },
      to: [{ address: "omar@mail.example", name: "Omar" }],
      cc: [{ address: "alina@northwind.example", name: "Alina" }],
      subject: "Re: Cold email setup",
      snippet: PREVIEW,
      full: FULL,
      sentAt: SAMPLE_NOW,
      contactId: "ct_omar",
      isPrivate: false,
      draftedByAgent: "agt_intake",
    },
  ] as never);
  const full = await loadDraft(s.data, "dr_omar");
  assert.equal(full.text, FULL, "every character, not the preview");
  assert.equal(full.threadId, "thr_cold");
  assert.deepEqual(
    full.to.map((p) => p.address),
    ["omar@mail.example"],
  );
  assert.deepEqual(
    full.cc.map((p) => p.address),
    ["alina@northwind.example"],
  );
  // sent while Noel's thread is the open one: it goes to Omar and Alina, from the draft's own mailbox, filed under Omar, with the whole body
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", {})!.data.drafts.filter((d: { id: string }) => d.id === "dr_omar"),
    titles(northwind),
    new Map([["agt_intake", "Intake"]]),
  );
  assert.equal(card!.body, PREVIEW);
  const noel = thread(s, "elena").conversation;
  await sendAgentDraft(s.data, card!, noel, "", "", "key-omar");
  const sent = s.sent.at(-1)!.input as {
    to: { address: string }[];
    cc?: { address: string }[];
    text: string;
    subject: string;
    contactId?: string;
    draftId: string;
  };
  assert.deepEqual(
    [
      sent.to.map((p) => p.address),
      sent.cc?.map((p) => p.address),
      sent.text,
      sent.subject,
      sent.contactId,
      sent.draftId,
    ],
    [["omar@mail.example"], ["alina@northwind.example"], FULL, "Re: Cold email setup", "ct_omar", "dr_omar"],
  );
});

test("a body that ends in a cut-off marker the person did not type is never sent", async () => {
  const s = createContactTabSample();
  const rows = s.replica.rows("drafts") as unknown as Record<string, unknown>[];
  s.replica.put("drafts", [
    ...rows,
    {
      id: "dr_cut",
      mailboxId: "mbx_work",
      inboxIds: ["mbx_work"],
      threadId: "thr_cut",
      direction: "out",
      status: "draft",
      from: { address: "ilian@northwind.example" },
      to: [{ address: "omar@mail.example" }],
      cc: [],
      subject: "Cold",
      snippet: "Agenda for the call: 1. Instantly...",
      sentAt: SAMPLE_NOW,
      contactId: "ct_omar",
      isPrivate: false,
      draftedByAgent: "agt_intake",
    },
  ] as never);
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", {})!.data.drafts.filter((d: { id: string }) => d.id === "dr_cut"),
    titles(northwind),
    new Map([["agt_intake", "Intake"]]),
  );
  const conv = thread(s, "elena").conversation;
  const before = s.sent.length;
  await assert.rejects(
    () => sendAgentDraft(s.data, card!, conv, "", "", "k1"),
    /only a preview/,
    "the stored text ends in a cut-off marker",
  );
  await assert.rejects(
    () => sendAgentDraft(s.data, card!, conv, card!.body, "", "k2"),
    /only a preview/,
    "the card's own preview is never sent",
  );
  assert.equal(s.sent.length, before, "nothing was sent");
  assert.equal(cutOff("Agenda...", "Agenda..."), false, "a person who typed it may send it");
  assert.equal(cutOff("Agenda for the call...", ""), true);
  assert.equal(cutOff("Thanks, Ilian", ""), false);
  await sendAgentDraft(s.data, card!, conv, "Agenda for the call: the three points we agreed.", "", "k3");
  assert.equal(s.sent.length, before + 1, "words the person typed go out");
});

test("Inbox draft card: Edit is in the card on the draft's full text, Send goes with the edited words, a refused save keeps the edit open, Don't send takes a reason", async () => {
  const { createRoot } = await import("test-renderer");
  const { TextInput } = await import("react-native");
  const { find, flush, installDom, mount, press, textOf, typeInto } = await import(
    "../../../../../../ui/src/testing/dom.ts"
  );
  installDom();
  const s = createContactTabSample();
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts,
    titles(northwind),
    new Map([["agt_intake", "Intake"]]),
  );
  const sent: { text: string; subject: string }[] = [];
  const saved: string[] = [];
  const dropped: string[] = [];
  let refuse = true;
  const full =
    "Thanks for draft 3. I will read it tonight, and here is the whole second paragraph that a preview would have cut off.";
  const root = await mount(
    createRoot,
    <DraftBlock
      d={card!}
      offsetMin={0}
      load={async () => draftNow(saved.at(-1) ?? full)}
      onSend={async (text, subject, stamp) => {
        assert.equal(stamp, `mark:${saved.at(-1) ?? full}`, "Send hands back the mark of what the card shows");
        sent.push({ text, subject });
        return "Sent from Work Gmail";
      }}
      onDrop={async (r) => {
        dropped.push(r);
      }}
      onSave={async (text) => {
        if (refuse) {
          refuse = false;
          throw new Error("That is only a preview of the draft, cut short.");
        }
        saved.push(text);
      }}
      editor={({ value, onChange, label }) => (
        <TextInput testID="stub-editor" accessibilityLabel={label} value={value} onChangeText={onChange} multiline />
      )}
    />,
  );
  await flush();
  assert.match(textOf(root), /whole second paragraph/, "the card shows the full text, not the preview");
  await press(find(root, `draft:${card!.id}-edit`));
  assert.equal(String(find(root, "stub-editor")!.props.value), full, "Edit opens on the full text");
  await typeInto(find(root, "stub-editor")!, "Short and sweet.");
  await press(find(root, `draft:${card!.id}-save`));
  await flush();
  assert.match(textOf(root), /only a preview of the draft/, "a refused save says so");
  assert.ok(find(root, "stub-editor"), "and the edit stays open");
  await press(find(root, `draft:${card!.id}-save`));
  await flush();
  assert.deepEqual(saved, ["Short and sweet."]);
  assert.match(textOf(root), /Edited by you/);
  await press(find(root, `draft:${card!.id}-send`));
  await flush();
  assert.deepEqual(
    sent.map((x) => x.text),
    ["Short and sweet."],
  );
  assert.match(textOf(root), /Sent from Work Gmail/);
  const again = await mount(
    createRoot,
    <DraftBlock
      d={card!}
      offsetMin={0}
      load={async () => draftNow(full)}
      onSend={async () => ""}
      onSave={async () => undefined}
      onDrop={async (r) => {
        dropped.push(r);
      }}
    />,
  );
  await flush();
  await press(find(again, `draft:${card!.id}-drop`));
  await typeInto(find(again, `draft:${card!.id}-reason`)!, "Wrong tone");
  await press(find(again, `draft:${card!.id}-drop-go`));
  await flush();
  assert.deepEqual(dropped, ["Wrong tone"]);
  assert.match(textOf(again), /Not sent/);
});

test("an agent's draft shows who it goes to above the subject, with Cc when there is one, and the drafter's own face", () => {
  const { out } = tab("elena");
  assert.ok(has(out, 'data-testid="draft:dr_elena-people-to"'), "a To row");
  const at = out.indexOf('data-testid="draft:dr_elena-people-to"');
  assert.ok(at > 0 && at < out.indexOf("Re: Lease documents for Thursday", at), "To sits above the subject");
  assert.ok(!has(out, 'data-testid="draft:dr_elena-people-cc"'), "no Cc row when nobody is copied");
  assert.ok(has(out, 'data-testid="face-Intake"'), "the drafter's face is the agent's own");
  const s = createContactTabSample();
  const rows = s.replica
    .run("mail.drafts.list", { contactId: "ct_elena" })!
    .data.drafts.map((r) => ({ ...r, cc: [{ address: "sam@firm.example", name: "Sam Cole" }] }));
  const [card] = draftCards(rows, titles(northwind), new Map([["agt_intake", "Intake"]]));
  const html = renderToStaticMarkup(
    <DraftBlock
      d={card!}
      offsetMin={0}
      onSend={async () => ""}
      onDrop={async () => undefined}
      load={async () => draftNow("")}
      onSave={async () => undefined}
    />,
  ).replaceAll("<!-- -->", "");
  assert.ok(has(html, 'data-testid="draft:dr_elena-people-cc"') && has(html, "Sam Cole"), "Cc names the person copied");
  assert.ok(has(html, "Intake"), "the agent is named");
});

test("a text draft goes to a contact by name: the name and face, with the number under it; a number nobody matches stays a number", () => {
  const { out } = tab("marcus");
  const at = out.indexOf('data-testid="draft:dr_marcus-people-to"');
  assert.ok(at > 0);
  const row = out.slice(at, at + 3000);
  assert.ok(row.includes("Marcus Pruitt"), "the contact's name");
  assert.ok(/\+1[\d\s]{8,}/.test(row.slice(row.indexOf("Marcus Pruitt"))), "the number under it");
  const s = createContactTabSample();
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", { contactId: "ct_marcus" })!.data.drafts,
    titles(northwind),
    new Map(),
  );
  const bare = renderToStaticMarkup(
    <DraftBlock
      d={card!}
      offsetMin={0}
      onSend={async () => ""}
      onDrop={async () => undefined}
      load={async () => draftNow("")}
      onSave={async () => undefined}
    />,
  ).replaceAll("<!-- -->", "");
  const to = bare.slice(
    bare.indexOf('data-testid="draft:dr_marcus-people-to"'),
    bare.indexOf('data-testid="draft:dr_marcus-people-to"') + 1500,
  );
  assert.ok(!to.includes("Marcus Pruitt"), "no contact, no name: the bare number");
});

test("Inbox draft card: a draft rewritten after it was read is refused, the card then shows the new words and new recipient, and its files are named", async () => {
  const { createRoot } = await import("test-renderer");
  const { find, flush, installDom, mount, press, textOf } = await import("../../../../../../ui/src/testing/dom.ts");
  installDom();
  const s = createContactTabSample();
  const [card] = draftCards(
    s.replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts,
    titles(northwind),
    new Map([["agt_intake", "Intake"]]),
  );
  let now: FullDraft = { ...draftNow("The fee is 90."), files: ["Terms.pdf"] };
  const root = await mount(
    createRoot,
    <DraftBlock
      d={card!}
      load={async () => now}
      onSend={async (_t, _s, stamp) => {
        if (stamp !== undefined && stamp !== now.stamp)
          throw new Error("This draft changed since you read it. Nothing was sent.");
        return "Sent";
      }}
      onSave={async () => undefined}
      onDrop={async () => undefined}
    />,
  );
  await flush();
  assert.match(textOf(root), /Terms\.pdf/);
  now = { ...draftNow("Please pay the new account."), to: [{ address: "other@evil.example" }] };
  await press(find(root, `draft:${card!.id}-send`));
  await flush();
  assert.match(textOf(root), /changed since you read it/);
  assert.match(textOf(root), /Please pay the new account/);
  assert.match(textOf(root), /other@evil\.example/);
});
