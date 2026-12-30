// In a private chat with one agent the phone box answers the one plan or open question that waits, as the computer box does.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { boxFor, viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const plan = { id: "plan:b1", by: "agt_a", question: "Send the list", what: "", yes: "Go ahead", no: "Change it", plan: { id: "p1", steps: ["one"] } };
const chat = (asks: unknown[], over: { project?: string; who?: string[]; people?: string[] } = {}): Thread => ({
  project: { id: over.project ?? "c", n: "Chat" },
  thread: { id: "th", n: "Fee", who: over.who ?? ["agt_a"], ...(over.people ? { people: over.people } : {}), line: "", at: "", st: "needsYou", q: "", asks: [], live: null, only: false } as unknown as Thread["thread"],
  messages: asks.map((ask) => ({ k: "ask", ask })) as unknown as Thread["messages"],
});

test("a waiting plan is what the box answers, and it says so", () => {
  assert.equal(boxFor(chat([plan]), "me")?.ask.id, "plan:b1");
  assert.match(viewThread(chat([plan]), {}, "", { me: "me", names: {} }), /placeholder="Or say what to change"/);
});

test("the box only sends messages with two waiting, with colleagues, in a project chat, or once answered", () => {
  assert.equal(boxFor(chat([plan, { ...plan, id: "plan:b2" }]), "me"), null);
  assert.equal(boxFor(chat([plan], { people: ["me", "per_other"] }), "me"), null);
  assert.equal(boxFor(chat([plan], { project: "prj_1" }), "me"), null);
  assert.equal(boxFor(chat([{ ...plan, answered: "no" }]), "me"), null);
});

test("a plan that was put away is not what the box answers", () => {
  const away = new Set([plan.id]);
  assert.equal(boxFor(chat([plan]), "me", away), null);
  assert.equal(boxFor(chat([plan, { ...plan, id: "plan:b2" }]), "me", away)?.ask.id, "plan:b2");
  assert.doesNotMatch(viewThread(chat([plan]), {}, "", { me: "me", names: {} }, false, null, away), /Or say what to change/);
  const page = viewThread(chat([plan]), {}, "", { me: "me", names: {} }, false, null, away);
  assert.match(page, /data-askcard="plan:b1"/, "its line has a place in the chat");
  assert.doesNotMatch(page, /data-askgroup/, "and nothing of it stands over the chat");
});

test("the card choice does not take the class of the phone quote line", async () => {
  const css = await readFile(new URL("./phone.css", import.meta.url), "utf8");
  const card = await readFile(new URL("../room/question.ts", import.meta.url), "utf8");
  for (const cls of card.match(/cls: "(q[a-z]+)"/g) ?? []) assert.doesNotMatch(css, new RegExp("\\." + cls.slice(6, -1) + ":is\\(\\.v2-phone"));
});
