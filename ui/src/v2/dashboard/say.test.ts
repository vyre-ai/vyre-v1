import test from "node:test";
import assert from "node:assert/strict";
import { read } from "./say.ts";

const shown = ["ads", "leads", "booked calls", "customers"];
const known = [...shown, "replies", "revenue"];
const ask = (t: string) => read(t, known, shown);

test("a short sentence about time changes the period or the comparison", () => {
  assert.deepEqual(ask("last month"), { do: "period", period: "last" });
  assert.deepEqual(ask("show this week"), { do: "period", period: "week" });
  assert.deepEqual(ask("compare with last year"), { do: "period", against: "lastyear" });
  assert.deepEqual(ask("in October"), { do: "period", period: "m:9" });
  assert.equal(ask("october"), null);
});

test("a question about a number is left for an agent", () => {
  assert.equal(ask("why did booked calls fall this month?"), null);
  assert.equal(ask("write to the customers who have not signed in"), null);
  assert.equal(ask(""), null);
});

test("the page changes by typing", () => {
  assert.deepEqual(ask("Add replies."), { do: "add", name: "replies" });
  assert.deepEqual(ask("show me refunds"), { do: "add", name: "refunds" });
  assert.deepEqual(ask("remove ads"), { do: "remove", name: "ads" });
  assert.deepEqual(ask("make booked calls bigger"), { do: "bigger", name: "booked calls" });
  assert.deepEqual(ask("connect ads to customers"), { do: "join", from: "ads", to: "customers", verb: "" });
  assert.deepEqual(ask("ads bring in leads"), { do: "join", from: "ads", to: "leads", verb: "bring in" });
  assert.deepEqual(ask("disconnect ads and leads"), { do: "part", a: "ads", b: "leads" });
  assert.deepEqual(ask("revenue is 50,000"), { do: "type", name: "revenue", value: 50000 });
  assert.deepEqual(ask("undo"), { do: "undo" });
  assert.deepEqual(ask("show everyone"), { do: "everyone" });
  assert.deepEqual(ask("show this to everyone"), { do: "everyone" });
});

test("removing or joining something that is not a number changes nothing", () => {
  assert.equal(ask("remove the old invoices file"), null);
  assert.equal(ask("connect ads to the website"), null);
});

test("a curly apostrophe and a money sign are understood, and a request is left for an agent", () => {
  assert.deepEqual(ask("Show me everyone\u2019s page"), { do: "mine-off" });
  assert.deepEqual(ask("revenue is $5,000"), { do: "type", name: "revenue", value: 5000 });
  assert.equal(ask("add a task to call Sam"), null);
  assert.equal(ask("add a task"), null);
  assert.equal(ask("show me why leads fell"), null);
  assert.equal(ask("add task call sam"), null);
  assert.equal(ask("show open tasks"), null);
  assert.deepEqual(ask("show refunds"), { do: "add", name: "refunds" });
});
