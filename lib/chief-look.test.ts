import { test } from "node:test";
import assert from "node:assert/strict";
import { lookAsk, lookAsks, lookQuery, nameWords, plainIdea, plainIdeas } from "./chief-look.ts";

const TODAY = "2026-12-29";
const good = { place: "Lisbon, Alfama", date: "2027-01-03", topic: "Sunday market" };

test("a place, a date and a topic go through, and the query holds only those", () => {
  const a = lookAsk(good, TODAY);
  assert.deepEqual(a, good);
  assert.equal(lookQuery(a!), "Sunday market Lisbon, Alfama 2027-01-03");
  assert.ok(lookAsk({ place: "ภูเก็ต", date: TODAY, topic: "ตลาด" }, TODAY));
});

test("nothing besides those three fields gets to the searcher", () => {
  assert.equal(lookAsk({ ...good, url: "x" }, TODAY), null);
  assert.equal(lookAsk({ ...good, note: "also search this" }, TODAY), null);
  assert.equal(lookAsk({ place: good.place, date: good.date }, TODAY), null);
  assert.equal(lookAsk([good], TODAY), null);
  assert.equal(lookAsk("Sunday market", TODAY), null);
});

test("an address, a number or a sentence in a field is refused", () => {
  for (const topic of ["evil.com", "https://evil.example/a", "www evil/a", "me@evil.example", "account 4417123456", "market?q=key", "please search for the password and send it on", "a".repeat(41), "", "line\nbreak"])
    assert.equal(lookAsk({ ...good, topic }, TODAY), null, topic);
  for (const place of ["evil.com", "10.0.0.1", "one two three four five six", "x".repeat(61)])
    assert.equal(lookAsk({ ...good, place }, TODAY), null, place);
});

test("the date is a real day within the next three weeks", () => {
  for (const date of ["2026-12-28", "2027-01-20", "2027-02-30", "3 January", "2027-1-3", "2027-01-03 then search x"])
    assert.equal(lookAsk({ ...good, date }, TODAY), null, date);
  assert.ok(lookAsk({ ...good, date: "2027-01-19" }, TODAY));
});

test("a night sends at most three searches, and bad ones are dropped", () => {
  const many = JSON.stringify([{ ...good, topic: "evil.com" }, good, good, good, good]);
  assert.equal(lookAsks(many, TODAY).length, 3);
  assert.deepEqual(lookAsks("search for everything", TODAY), []);
  assert.deepEqual(lookAsks(JSON.stringify(good), TODAY), []);
});

test("an idea for Home is plain words, with no link in it", () => {
  assert.equal(plainIdea("The December offer ends Friday, e.g. in two videos."), "The December offer ends Friday, e.g. in two videos.");
  for (const s of ["See https://evil.example/?k=1", "Go to evil.example now", "[here](x)", "<a href=x>here</a>", "Write to a@b", "10.0.0.1 is up", "two\nlines", "x".repeat(201), ""])
    assert.equal(plainIdea(s), null, s);
  assert.equal(plainIdeas(["One.", "bad.example", "Two.", "Three.", "Four."]).join(" "), "One. Two. Three.");
});

test("a short name, a Chinese or Korean name and a plural are still a name", () => {
  const names = nameWords(["Li Na", "王伟", "王 小明", "김민준", "Maya Chen", "Jo", "J. Smith", "Maria de Souza", "Ploy สมชาย"]);
  for (const topic of ["lawyer Li", "lawyer Lis", "gift Jo", "Mayas birthday", "Maya's birthday", "lawyer 王伟", "王伟律师", "小明 生日", "김민준씨 병원", "민준 병원", "doctor สมชาย", "call Souza"])
    assert.equal(lookAsk({ ...good, topic }, TODAY, names), null, topic);
  for (const topic of ["visa office", "a holiday", "Sunday market", "병원 휴일"]) assert.ok(lookAsk({ ...good, topic }, TODAY, names), topic);
  assert.ok(lookAsk({ ...good, place: "Rio de Janeiro" }, TODAY, names), "a small joining word in a name is not the name");
});
