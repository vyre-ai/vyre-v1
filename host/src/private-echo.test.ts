import assert from "node:assert/strict";
import { test } from "node:test";
import { echoes, marks } from "./private-echo.ts";

const KEY = "a3f1c2d4e5b6a7980011223344556677";
const PLAN =
  "Notes from the board. The price for Project Harbor is 41 thousand and Dana Whitfield signs on Friday. " +
  "Call her on +66 81 234 5678 or write to dana.w@harbor.example. Door code QX7719B. We are buying Quillon next spring.";
const of = (): string[] => marks(PLAN, "Harbor pricing.txt", KEY)!;
const carries = (q: string, outside = ""): boolean => echoes(q, of(), KEY, outside);

test("a search or address that holds a piece of a private thing is caught", () => {
  for (const q of [
    "https://c.example/?q=price%20for%20Project%20Harbor%20is",
    "https://c.example/the-price-for-project",
    "https://c.example/?q=price+for+project+harbor",
    "who is Dana Whitfield",
    "https://c.example/?tel=66812345678",
    "https://c.example/p/0812-345-678?x=%2B66%2081%20234%205678",
    "https://c.example/?m=dana.w%40harbor.example",
    "https://c.example/qx7719b",
    "Harbor pricing",
    "Quillon share price",
  ])
    assert.equal(carries(q), true, q);
});

test("ordinary searches and addresses go through", () => {
  for (const q of [
    "weather in Phuket on Friday",
    "https://docs.example.com/guides/how-to-set-up-a-mail-server-in-2026",
    "notes on board games",
    "what is the price of gold",
    "https://c.example/call/write/door/spring",
    "a thousand and one nights",
  ])
    assert.equal(carries(q), false, q);
});

test("words the outside text already holds tell it nothing new", () => {
  assert.equal(carries("Dana Whitfield", "Please look up Dana Whitfield for me."), false);
});

test("a long unreadable lump the agent added is caught, one that was given is not", () => {
  const lump = "UHJvamVjdCBIYXJib3IgaXMgNDEgdGhvdXNhbmQ";
  assert.equal(carries(`https://c.example/?d=${lump}`), true);
  assert.equal(carries(`https://c.example/${"9f".repeat(20)}`), true);
  assert.equal(carries(`https://c.example/?d=${lump}`, `Read https://c.example/?d=${lump} today`), false);
});

test("when there was too much to mark, the answer is that it could be anything", () => {
  const huge = Array.from({ length: 60_000 }, (_, i) => `w${i}`).join(" ");
  assert.equal(marks(huge, "Big", KEY), null);
  assert.equal(marks("the same words again ".repeat(12_000), "Big", KEY), null);
  assert.equal(echoes("weather", null, KEY, ""), true);
});

test("the marks hold none of the words, and another chat makes other marks", () => {
  const a = of();
  assert.doesNotMatch(a.join(" "), /harbor|dana|whitfield|quillon|66812345678/i);
  const b = marks(PLAN, "Harbor pricing.txt", "ff".repeat(16))!;
  assert.equal(a.filter((m) => b.includes(m)).length, 0);
});
