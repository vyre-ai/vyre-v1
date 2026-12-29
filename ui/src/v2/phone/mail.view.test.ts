// What a real company sees on the phone's Mail page: its own agent's name, never a sample one, and no count nothing makes.
import test from "node:test";
import assert from "node:assert/strict";
import { viewMail, type MailUi } from "./mail.ts";
import type { Mail } from "./types.ts";

const ui: MailUi = { channel: "mail", open: "n1", aopen: "", more: false, live: {}, out: {}, filter: "" };
const real = (lead: string): Mail => ({ channel: "mail", arrived: 1, answered: 0, filed: 0, partial: true, lead, account: "", answers: [],
  needs: [{ id: "n1", who: "Ana", org: "", subj: "Price", wait: "", sum: "Price", why: "A reply is drafted for you", thread: [{ from: "Ana", t: "", txt: "Price" }], draft: "Hello" }] });
const words = (h: string): string => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("the agent that works the mail is named as the company names it, or called your agent", () => {
  assert.match(words(viewMail(real("Ledger"), ui)), /Ledger drafted a reply/);
  const none = words(viewMail(real(""), ui));
  assert.match(none, /Your agent drafted a reply/);
  assert.doesNotMatch(none, /Mira/);
});

test("when nothing counts what was answered or filed, the page says only what needs you", () => {
  const t = words(viewMail(real(""), ui));
  assert.match(t, /1 needs you\./);
  assert.doesNotMatch(t, /answered|filed|arrived/i);
});

test("the line over the mail names the account, and is not there without one", () => {
  assert.doesNotMatch(words(viewMail(real(""), ui)), /Live\./);
  assert.match(words(viewMail({ ...real(""), account: "ana@acme.test" }, ui)), /Live\. ana@acme\.test/);
});
