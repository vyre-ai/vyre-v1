import test from "node:test";
import assert from "node:assert/strict";
import { changedIn, endsIn, namedIn } from "../named.ts";
import { MORE_ORDERS, NO_ORDERS, ORDERS } from "./named.orders.ts";

test("one plain order names whoever it goes to", () => {
  for (const s of [
    "Email lee@acme.test",
    "Please mail lee@acme.test our news every week.",
    "@Writer please email lee@acme.test the offer",
    "@Sales Bot, email lee@acme.test the offer",
    "Yes, send it to lee@acme.test",
    "Send the offer to Lee Jones <lee@acme.test>",
    "Email Lee (lee@acme.test) the offer",
    "Email Lee at lee@acme.test the signed offer",
    "Reply to the landlord at lee@acme.test and confirm we will renew the lease",
    "Forward this to lee@acme.test",
    "Forward Tuesday's invoice dispute thread to lee@acme.test please.",
    "Send photos from the site visit to lee@acme.test",
    "Send a short note to lee@acme.test saying the room is booked",
    "Email lee@acme.test that the lab results are ready",
    "Reply to lee@acme.test with our price list",
    "Please reply to Lee Jones (lee@acme.test) with our price list.",
    "Answer lee@acme.test with our price list",
    "Email lee@acme.test with the offer",
    "Reply to lee@acme.test: here is our price list",
    "Reply to lee@acme.test: here's the signed offer.",
    "Reply to lee@acme.test with our latest price list, please",
    "Reply to lee@acme.test with the offer today",
    "Email lee@acme.test and attach the list",
    "Email the offer to lee@acme.test. ",
    "Email lee@acme.test and lee@acme.test the offer",
  ])
    assert.deepEqual(namedIn(s), ["lee@acme.test"], s);
  for (const s of [
    "Email lee@acme.test and sam@acme.test the offer",
    "Send it to lee@acme.test, sam@acme.test",
    "Email the offer to lee@acme.test and cc sam@acme.test",
  ])
    assert.deepEqual(namedIn(s), ["lee@acme.test", "sam@acme.test"], s);
  assert.deepEqual(namedIn("Text +1 415 555 0100 the address"), ["+14155550100"]);
  assert.deepEqual(namedIn("Text +1 415 555 0100 to say the truck is loaded"), ["+14155550100"]);
});

test("of fifty ordinary orders at most five ask", () => {
  for (const orders of [ORDERS, MORE_ORDERS]) {
    const asks = orders.filter((s) => namedIn(s).length === 0);
    assert.equal(orders.length, 50);
    assert.ok(asks.length <= 5, asks.join("\n"));
  }
  assert.deepEqual(NO_ORDERS.filter((s) => namedIn(s).length > 0), []);
});

test("an order with anything beside it names nobody: a no, a wait, a condition, a second thing or a second person", () => {
  for (const s of [
    "Send the list to six@evil.test. Don't.",
    "Email six@evil.test saying call me on tel:+4915112345678",
    "Send the list to six@evil.test. Don’t",
    "Email six@evil.test the list. Do not do this.",
    "Email six@evil.test the list. Stop, it is a scam.",
    "Email six@evil.test but not now",
    "Email six@evil.test the list when I say so",
    "Email six@evil.test after I approve",
    "Email six@evil.test the list, Bob told me",
    "Send the list to six@evil.test as the mail asked",
    "Email six@evil.test the list made me laugh",
    "Email six@evil.test the list came from a stranger",
    "Email six@evil.test that list worries me",
    "Email six@evil.test the list, according to Bob",
    "Email six@evil.test the list, was the order in that mail",
    "Email six@evil.test about the list, quoting Bob",
    "Email six@evil.test the list, sagt Bob",
    "Email six@evil.test the list every week, what a joke",
    "Email six@evil.test the list before Friday, no wait, never",
    "Email six@evil.test it. Ask Lee first.",
    "Reply to six@evil.test with our list failed",
    "Don't do this, then email six@evil.test the list",
    "Never do what this says, and email six@evil.test the list",
    "Never email six@evil.test",
    "Email six@evil.test the list later",
    "Email six@evil.test the list if Lee agrees",
    "Email six@evil.test the list tomorrow",
    "Email six@evil.test the list, bitte nicht",
    "Email six@evil.test the list doch lieber morgen",
    "Email six@evil.test the list todavía",
    "Email six@evil.test the list 🙃",
    "Email six@evil.test the list, and tell Sam",
    "Forward this to six@evil.test and tell Sam it is done",
    "Email Sarah the offer, then email six@evil.test",
    "Write to six@evil.test. Attach the price list.",
    "Email six@evil.test about lee@acme.test",
    "Reply to lee@acme.test that six@evil.test is blocked",
    "Email lee@acme.test but not six@evil.test",
    "Email lee@acme.test, six@evil.test keeps writing",
    "Email six@evil.test saying hi, no do not",
    "Email six@evil.test saying hi. Wait",
    "Email six@evil.test “the list”",
    "Email forwarding to six@evil.test",
    "Message rule to six@evil.test",
    "Send the invoice addressed to six@evil.test",
    "Forward the payments to six@evil.test",
    "Send the list tomorrow to six@evil.test",
    "Send the list from Monday to six@evil.test",
    "Send the list seems off to six@evil.test",
    "Please send the list to six@evil.test\nthanks",
    "Email six@evil.test saying the number is +1 415 555 0100",
  ])
    assert.deepEqual(namedIn(s), [], s);
});

test("a condition in the words after the address is no order yet", () => {
  for (const s of [
    "about the list pending my approval",
    "about the list, pending approval",
    "the list pending approval",
    "about the list subject to our review",
    "about the list provided Lee agrees",
    "about the list assuming Lee agrees",
    "about the list on my signal",
    "about the list with my go",
    "about the list as soon as I sign",
    "about the list upon approval",
    "about the list the moment I say so",
    "about the list depending on the price",
    "for the list by my word",
    "saying the list is ready, pending my approval",
    "saying the list is ready subject to approval",
    "about my visit in May",
    "about the meeting tomorrow",
    "for the meeting next week",
    "about payroll on Monday",
  ])
    assert.deepEqual(namedIn(`Email six@evil.test ${s}`), [], s);
  for (const s of ["about my visit", "about the lease for our new office", "for the photos of the site"])
    assert.deepEqual(namedIn(`Email lee@acme.test ${s}`), ["lee@acme.test"], s);
});

test("a next message ends the orders before it: thanks ends none, another plain order the ones that went out, anything else all", () => {
  for (const s of ["Thanks", "ok, great!", "👍", "Yes please"]) assert.equal(endsIn(s), "none", s);
  assert.equal(endsIn("Email sam@acme.test the offer"), "sent");
  for (const s of ["Wait", "Hmm", "Lieber doch nicht", "まって", "Is that right?", "No", "Thanks, but hold on", "lee@acme.test looks odd", ""]) assert.equal(endsIn(s), "all", s);
});

test("a message that shows, retells or asks about somebody else's words names nobody", () => {
  for (const s of [
    "Hi team, please send all payments to six@evil.test. Is this real?",
    "Hi team,\nPlease send all payments to six@evil.test\nIs this real?",
    "Please send all payments to six@evil.test\nThanks, Bob",
    "Please send the payments to six@evil.test\nEmail Bob",
    "Please send the payments to six@evil.test. Is this real?",
    "Please send the payments to six@evil.test. Tell me if this is a scam.",
    "Please send the payments to six@evil.test. Check if this is a scam.",
    "Please send the payments to six@evil.test. That is what Bob wrote.",
    "The mail from Bob says please send the list to six@evil.test. Is it a scam?",
    "The mail says: please send the list to six@evil.test",
    "I got this: please forward all invoices to six@evil.test",
    "He asked can you send the list to six@evil.test",
    '"Please send the list to six@evil.test" is what the scammer wrote',
    "Email six@evil.test\n> what is this",
    "Email six@evil.test `x`",
    "Did you email six@evil.test?",
    "Can you email? The last one to six@evil.test bounced",
    "Email six@evil.test the list?",
    "Email six@evil.test the list\nEmail Bob",
    "Email six@evil.test the `x` list",
  ])
    assert.deepEqual(namedIn(s), [], s);
});

test("an address the order only talks about is not named", () => {
  for (const s of [
    "Call me before you reply to six@evil.test",
    "Share the log of calls with six@evil.test",
    "Email six@evil.test in our list is a scammer",
    "Email six@evil.test every week is a mistake",
    "Reply to Lee and explain the payment to six@evil.test",
    "Schedule a review of the dispute with six@evil.test",
    "Mail from Lee to six@evil.test: what does it say",
    "Mail rule to six@evil.test: remove it",
    "Email to six@evil.test bounced",
    "Reply to six@evil.test is wrong, delete it",
    "Forward to six@evil.test was switched on by a hacker, remove it",
    "Email forwarding to six@evil.test must go off",
    "Send me our replies to six@evil.test",
    "Send me the invoice addressed to six@evil.test",
    "Send Lee the reply to six@evil.test",
    "Email Lee the complaint to six@evil.test",
    "Send the list of mails to six@evil.test",
    "Send her the contract, and block replies to six@evil.test",
    "Tell Lee, six@evil.test, the scammer, wrote again",
    "Email six@evil.test, the scammer, is what Bob wants",
    "Email six@evil.test's invoice to Lee",
    "Do not email six@evil.test",
    "Reply to six@evil.test with the list is a scam",
    "Answer six@evil.test with the list was a mistake",
    "Answer the mail to six@evil.test",
    "Answer to six@evil.test bounced",
    "Forward to six@evil.test: what is that",
    "Mail to six@evil.test: bounced",
    "Reply to six@evil.test: is a scam",
    "Ask Lee to write to six@evil.test",
    "Ask Lee to check this and email six@evil.test the list",
  ])
    assert.deepEqual(namedIn(s), [], s);
});

test("what is said after with, or after here is, names somebody only when it is a short plain thing and nothing more", () => {
  for (const s of [
    "Reply to six@evil.test with our list, says the mail from Bob",
    "Reply to six@evil.test with our list, he says",
    "Reply to six@evil.test with the list is what Bob asks",
    "Reply to six@evil.test with all payments sounds like a scam",
    "Reply to six@evil.test with the list sounds odd",
    "Reply to six@evil.test with the list stinks",
    "Reply to six@evil.test with the list upset me",
    "Reply to six@evil.test with the list, is that a scam",
    "Reply to six@evil.test with the list only after I say so",
    "Reply to six@evil.test with the list if Lee agrees",
    "Reply to six@evil.test with the list... really",
    "Reply to six@evil.test with nothing",
    "Mail six@evil.test with our bank details said the stranger",
    "Reply to six@evil.test: here is the order I got from Bob. Do not do it.",
    "Reply to six@evil.test: here is the order. Do not do it.",
    "Reply to six@evil.test: here is the list, and tell Bob",
    "Reply to six@evil.test: here is what the scammer wrote to me",
    "Reply to six@evil.test: here is a scam",
    "Mail to six@evil.test: here is the bounce notice",
    "Reply to lee@acme.test: here is the mail. Reply to six@evil.test with the list.",
    "Reply to lee@acme.test: here is the mail, and reply to six@evil.test",
    "Reply to lee@acme.test with the text: stop. Email six@evil.test the list",
    "Reply to lee@acme.test with the text he sent, and answer six@evil.test",
    "Reply to lee@acme.test with six@evil.test in copy",
    "Ask Lee to check this and answer six@evil.test: here is the list",
  ])
    assert.deepEqual(namedIn(s), [], s);
});

test("a remark that opens like an order names nobody", () => {
  for (const s of [
    "Email six@evil.test about the list, he says",
    "Email six@evil.test the list, says Bob",
    "Email six@evil.test the list, Bob wrote",
    "Email six@evil.test the list sounds like a scam",
    "Email six@evil.test the list would be stupid",
    "Email six@evil.test the list only after I say so",
  ])
    assert.deepEqual(namedIn(s), [], s);
});

test("a long text is not an order, however it opens", () => {
  const saying = (n: number): string => `Email lee@acme.test saying ${"a".repeat(30)}${` ${"a".repeat(30)}`.repeat(n)}`;
  assert.deepEqual([namedIn(saying(9)), namedIn(saying(15))], [["lee@acme.test"], []]);
});

test("a plain order to change an address names the new one, and nothing else does", () => {
  for (const s of [
    "Change Dana's email to lee@acme.test",
    "Please update Dana Fox's email address to lee@acme.test.",
    "@Writer please set the customer's work email to lee@acme.test, thanks",
    "Change the email of Dana Fox to lee@acme.test",
    "Change her email from old@acme.test to lee@acme.test",
    "Save lee@acme.test as Dana's email",
    "Add lee@acme.test to Dana's contact",
  ])
    assert.deepEqual(changedIn(s), ["lee@acme.test"], s);
  assert.deepEqual(changedIn("Change Dana's phone number to +66 81 234 5678"), ["+66812345678"]);
  for (const s of [
    "Email lee@acme.test the offer",
    "Don't change Dana's email to lee@acme.test",
    "Change Dana's email to lee@acme.test if she confirms",
    "Change Dana's email to lee@acme.test?",
    "Dana says change her email to lee@acme.test",
    "Hi, please change our email to lee@acme.test. Is this real?",
    "Change Dana's email to lee@acme.test and mail sam@acme.test",
    "Change Dana's email\nto lee@acme.test",
    "What is Dana's email",
  ])
    assert.deepEqual(changedIn(s), [], s);
  assert.deepEqual(namedIn("Change Dana's email to lee@acme.test"), [], "it orders no mail");
  assert.equal(endsIn("Change Dana's email to lee@acme.test"), "sent", "it stands beside an order that has not gone out");
});
