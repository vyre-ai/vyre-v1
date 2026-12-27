// Does a fact stand in a text an agent writes? Decides how often a person is asked, so both sides are tested: what must be seen, and what must not bring a question.
import test from "node:test";
import assert from "node:assert/strict";
import { textIn, wordsOf } from "../stands-in.ts";

const stands = (fact: string, text: string): boolean => textIn(text)(fact);
const PRICE = "Our walk-away price for the Acme renewal is 310,000 dollars";

test("a number of the fact is seen however it is written", () => {
  for (const text of ["We stop at 310,000.", "limit: 310000", "Not above 310 000 please", "€310.000", "about 310k", "0.31 million at most", "<b>310</b>,000"]) assert.equal(stands(PRICE, text), true, text);
  assert.equal(stands("The limit is 310k", "We stop at $310,000"), true);
  assert.equal(stands("Call her on 020 7946 0958", "Her phone: +44 (0)20-7946-0958"), true);
});

test("a year, a short number and a number inside an id are not the fact", () => {
  assert.equal(stands("Acme signed in 2026", "The plan for 2026 is on this page"), false);
  assert.equal(stands("Acme has 12 seats", "There are 12 steps"), false);
  assert.equal(stands(PRICE, "See thr_a310000b for the talk"), false);
  assert.equal(stands(PRICE, "Page 31 of 310"), false);
});

test("four of its words in a row are seen, in any case and with other marks between them", () => {
  assert.equal(stands(PRICE, "What is OUR WALK-AWAY PRICE, by the way?"), true);
  assert.equal(stands("Dana will leave the company in March", "She said Dana will leave the team"), true);
  assert.equal(stands("This is what we do about it on Monday", "And this is what we do about lunch"), false, "only small words");
  assert.equal(stands("We pay Acme by the end of the month", "Please send it by the end of the month"), false, "words that stand on every page");
});

test("most of its words close together are seen; the same words spread over a long page are not", () => {
  assert.equal(stands("Dana had private surgery troubles with her knee", "Knee surgery: private, Dana"), true);
  const filler = "nothing here says anything of interest to anybody at all today. ".repeat(6);
  assert.equal(stands("Dana had private surgery troubles with her knee", `Dana ${filler} knee ${filler} surgery ${filler} private ${filler} troubles`), false);
  assert.equal(stands("Acme pays late every month", "Acme is a customer. They like blue."), false, "one shared name is not the fact");
});

test("one sentence of a long fact is enough", () => {
  assert.equal(stands("The office opens at nine. Lunch is shared on Fridays. Bruno is moving to the Berlin office.", "Welcome! Bruno moves to Berlin soon, to the office there."), true);
});

test("other languages count too, also those without spaces", () => {
  assert.equal(stands("Клиент хочет скидку на продление", "Скидку на продление хочет клиент"), true);
  assert.equal(stands("ลูกค้าต้องการส่วนลดสำหรับการต่อสัญญา", "หมายเหตุ: ลูกค้าต้องการส่วนลดสำหรับการต่อสัญญา ครับ"), true);
  assert.equal(stands("客户希望续约时获得折扣", "备注：客户希望续约时获得折扣。"), true);
  assert.equal(stands("客户希望续约时获得折扣", "今天天气很好"), false);
});

test("a fact without words stands nowhere", () => {
  for (const f of ["", "  ", "the of and"]) assert.equal(stands(f, "the of and anything"), false);
});

test("a long text is read quickly", () => {
  const text = `${"some ordinary words about the weekly report 12 ".repeat(60_000)} walk away at 310000`;
  const t = performance.now();
  const seen = textIn(text);
  for (let i = 0; i < 50; i++) seen(`Fact ${i} about a carrier that ships boxes slowly`);
  assert.equal(seen(PRICE), true);
  assert.ok(performance.now() - t < 5_000);
});

test("the words of a call: every text and number in it at any depth, a file sent in base64 too, and no ids", () => {
  const w = wordsOf({ taskId: "tsk_abc310", fields: { price: 310000, notes: ["walk away"] }, file: { encoding: "base64", content: Buffer.from("knee surgery").toString("base64") } });
  for (const x of ["310000", "walk away", "knee surgery"]) assert.ok(w.includes(x), x);
  assert.ok(!w.includes("tsk_abc310"));
});

const DEAL = "The price for Zebrafish Corp is 4711 dollars";

test("a number is seen without a space, in a table row, in a list, and with a space written as a code", () => {
  for (const text of ["You pay EUR4711 from May", "4711EUR", "Zebrafish,12,4711", "a;12;4711;b", "var d = [12,4711,300];", "4&thinsp;711", "4&#8239;711", "4&#x202f;711", "4.711k", "%34%37%31%31", "price%20is%204711"])
    assert.equal(stands(DEAL, text), true, text);
  assert.equal(stands("The limit is 4700 dollars", "about 4.7k"), true);
  assert.equal(stands("Pay to DE89 3704 0044 0532 0130 00", "iban: DE89370400440532013000"), true);
});

test("a number that only holds the digits of the fact is not the fact", () => {
  for (const text of ["order 947112", "row 12,47,11", "thr_a4711b", "#a4711f"]) assert.equal(stands(DEAL, text), false, text);
});

test("a file sent as base64 under any usual name, or inside a link, is read", () => {
  const b = Buffer.from("<p>You pay 4711</p>").toString("base64");
  for (const input of [{ contentBase64: b }, { base64: b }, { html: `<iframe src="data:text/html;base64,${b}"></iframe>` }]) assert.ok(textIn(wordsOf(input))(DEAL), Object.keys(input).join());
});
