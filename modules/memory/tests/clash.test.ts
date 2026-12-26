// The clash check (memory/clash.ts): it speaks for a changed number, date, choice or a yes turned into a no, and stays silent when unsure.
import test from "node:test";
import assert from "node:assert/strict";
import { disagree } from "../clash.ts";

const CLASH: Array<[string, string]> = [
  ["The Atlas launch is March fifth", "The Atlas launch is April ninth"],
  ["The Atlas launch is March fifth", "The Atlas launch moved to 9 April"],
  ["The price is 40 per seat", "The price is 60 per seat"],
  ["The Atlas budget is $5,000", "The Atlas budget is $8k"],
  ["We will send the Atlas invoice", "We will not send the Atlas invoice"],
  ["We can ship the report", "We can't ship the report"],
  ["The review is on Thursday morning", "The review is on Friday morning"],
  ["The standup is at 3pm", "The standup is at 4pm"],
  ["We bill the onyx account monthly", "We bill the onyx account quarterly"],
  ["We decided to go with Harbor for freight shipping", "We decided to go with Meridian for freight shipping instead"],
  ["We decided Atlas uses Postgres for storage.", "We decided Atlas uses SQLite for storage."],
  ["The pilot goal is ten signed pilots by July.", "The pilot goal is twelve signed pilots by July instead."],
  ["The Q1 budget is 5000", "The Q1 budget is 7000"],
  ["We work with Harbor for freight", "We work with Meridian for freight"],
  ["The deadline is Friday", "The deadline is next Tuesday"],
  ["The Atlas launch is 2027-03-05", "The Atlas launch is 2027-04-09"],
  ["The Atlas launch is 5/3/2027", "The Atlas launch is 9/4/2027"],
  ["Invoice 1041 is paid", "Invoice 1041 is not paid"],
  ["Room 3 is booked on Monday", "Room 3 is booked on Tuesday"],
];

const QUIET: Array<[string, string]> = [
  ["We decided to use Harbor for hosting", "We will use Harbor for our hosting from Monday"],
  ["We use Postgres for storage", "We use Postgres for search"],
  ["Billing runs on the first Monday", "Payroll runs on the first Monday"],
  ["The Atlas launch is March fifth", "The Atlas launch is 5 March"],
  ["The Atlas launch is March fifth", "The Atlas launch announcement is at noon"],
  ["The Atlas launch is March fifth", "The Beta launch is April ninth"],
  ["The Q1 budget is 5000", "The Q2 budget is 8000"],
  ["The price is 40 per seat", "The price is 40 per seat for schools"],
  ["The price is 40 per seat", "The price for schools is 30 per seat"],
  ["The review is on Thursday", "The review is in the large room"],
  ["The kitchen needs paint", "Billing runs on the first"],
  ["We will not send the Atlas invoice", "We won't send the Atlas invoice"],
  ["", "The price is 60 per seat"],
  ["Invoice 1041 is paid", "Invoice 1042 is paid"],
  ["Invoice 1041 is paid", "Invoice 1042 is not paid"],
  ["Order 12 ships Monday", "Order 15 ships Friday"],
  ["Room 3 is booked on Monday", "Room 4 is booked on Tuesday"],
  ["Step 1 is done", "Step 2 is done"],
  ["Sales were 40 in week 1", "Sales were 60 in week 2"],
  ["The price is 40 per seat in 2025", "The price is 60 per seat in 2026"],
  ["We decided Atlas uses Postgres for storage", "We decided Harbor uses Postgres for storage"],
  ["Atlas uses Postgres for storage", "Harbor uses Postgres for storage"],
  ["The Berlin office opens in March", "The Paris office opens in March"],
  ["No later than Friday we send the Atlas invoice", "We send the Atlas invoice on Friday"],
  ["Do not forget to send the Atlas invoice", "Send the Atlas invoice"],
  ["The Atlas launch is 2027-03-05", "The Atlas launch is March 5"],
  ["ราคา 40 บาท", "ราคา 60 บาท"],
];

test("a changed number, date, choice or a yes turned into a no is a clash, either way round", () => {
  for (const [a, b] of CLASH) {
    assert.equal(disagree(a, b), true, `${a} | ${b}`);
    assert.equal(disagree(b, a), true, `${b} | ${a}`);
  }
});

test("when unsure it says nothing", () => {
  for (const [a, b] of QUIET) {
    assert.equal(disagree(a, b), false, `${a} | ${b}`);
    assert.equal(disagree(b, a), false, `${b} | ${a}`);
  }
});
