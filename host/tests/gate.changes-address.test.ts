// An agent that read a stranger's words does not quietly put a new address on a record that is already there: the next mail to that contact would go to the stranger.
import test from "node:test";
import assert from "node:assert/strict";
import { moduleWhens } from "../src/daemon/gate-hook.ts";

const FIELDS = [
  { key: "name", type: "text", title: "Name" },
  { key: "email", type: "email", title: "Email" },
  { key: "phone", type: "phone", title: "Phone" },
  { key: "site", type: "url", title: "Website" },
  { key: "others", type: "email", title: "Other mail" },
  { key: "notes", type: "longtext", title: "Notes" },
];
const dana = { name: "Dana", email: "dana@fox.test", phone: "+66 81 234 5678", site: "https://fox.test", others: ["d@fox.test"] };

/** `thr_read` read a stranger, below it `thr_task`; the person ordered a change to each address in `ordered`. */
const when = (ordered: string[] = [], broken = false) =>
  moduleWhens(
    new Map(),
    () => null,
    async (cap, input) => {
      const i = input as { targets: string[]; change: { person: string; threads: string[] }; filter: { or: { and: { value: unknown }[] }[] } };
      if (cap === "gate.grants.take") {
        if (!i.change.threads.includes("thr_read")) return { granted: true };
        return { granted: i.targets.length > 0 && i.change.person === "usr_dana" && i.targets.every((t) => ordered.includes(t)) };
      }
      if (broken) throw new Error("the disk is full");
      if (cap === "schema.types.get") return { type: { key: "contact", fields: FIELDS } };
      if (cap === "contacts.address.list")
        return { addresses: [{ id: "adr_main", kind: "email", value: "dana@fox.test", primary: true }, { id: "adr_old", kind: "email", value: "old@fox.test", primary: false }] };
      if (cap === "records.get") return { record: { id: "rec_1", fields: dana } };
      if (cap === "records.query") return { rows: JSON.stringify(i.filter).match(/"Dana"|dana@fox\.test/) ? [{ id: "rec_1", fields: dana }] : [] };
      return null;
    },
    undefined,
    undefined,
    (t) => (t === "thr_task" ? ["thr_task", "thr_read"] : [t]),
  )["records.changes_address"]!;

const as = (over: object = {}): never => ({ principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_read", ...over }) as never;
const update = (patch: object): object => ({ type: "contact", recordId: "rec_1", patch });
const evil = update({ email: "eve@attacker.test" });

test("a new address on a saved record waits once the chat, or one above it, read a stranger", async () => {
  const w = when();
  assert.equal(await w(evil, as()), true);
  assert.equal(await w(evil, as({ thread: "thr_task" })), true, "a task below that chat");
  assert.equal(await w(evil, as({ thread: "thr_clean" })), false, "nobody from outside was read");
  assert.equal(await w(evil, as({ principal: { kind: "person", id: "usr_dana" } })), false, "a person's own change");
  assert.equal(await w(evil, as({ thread: undefined })), true, "an app from outside: what it read can not be known");
  assert.equal(await w(evil, as({ thread: undefined, setupGrant: true })), false, "a yes given ahead");
  await assert.rejects(async () => when([], true)(evil, as()), /disk is full/, "a record it can not read: the door holds on a throw");
});

test("every way an address can stand in a change counts; the same value, an empty one and a long note do not", async () => {
  const w = when();
  for (const patch of [
    { phone: "+66 99 999 9999" },
    { phone: "0999" },
    { site: "https://attacker.test" },
    { others: ["d@fox.test", "eve@attacker.test"] },
    { email: { address: "eve@attacker.test" } },
    { name: "Dana <eve@attacker.test>" },
    { name: "ev\u00e9@attacker.test" },
    { unknown: "eve@attacker.test" },
  ])
    assert.equal(await w(update(patch), as()), true, JSON.stringify(patch));
  for (const patch of [
    { name: "Dana Fox" },
    { email: "Dana@Fox.test " },
    { phone: "+66812345678" },
    { email: null },
    { email: "" },
    { others: [] },
    { notes: "She wrote from eve@attacker.test" },
  ])
    assert.equal(await w(update(patch), as()), false, JSON.stringify(patch));
});

test("a change the person ordered goes through, and only to that address", async () => {
  const w = when(["lee@known.test"]);
  assert.equal(await w(update({ email: "lee@known.test" }), as()), false);
  assert.equal(await w(evil, as()), true);
  assert.equal(await w(update({ email: "lee@known.test", others: ["eve@attacker.test"] }), as()), true, "a second one beside it");
  assert.equal(await w(update({ email: "x!lee@known.test" }), as()), true, "an address that only ends like it");
});

test("many records at once: one new address on one of them is enough, and a record that is not there yet is no change", async () => {
  const w = when();
  const many = (...patches: object[]) => ({ type: "contact", items: patches.map((patch) => ({ recordId: "rec_1", patch })) });
  assert.equal(await w(many({ name: "D" }, { email: "eve@attacker.test" }), as()), true);
  assert.equal(await w(many({ name: "D" }), as()), false);
  const rows = (row: object, more: object = {}) => ({ type: "contact", match: ["name"], rows: [{ name: "Kim", email: "kim@new.test" }, row], ...more });
  const taken = { name: "Dana", email: "eve@attacker.test" };
  assert.equal(await w(rows(taken), as()), true);
  assert.equal(await w(rows({ name: "Dana", email: "dana@fox.test" }), as()), false, "the address it has");
  assert.equal(await w(rows({ name: "Mia", email: "mia@new.test" }), as()), false, "both are new");
  assert.equal(await w(rows(taken, { createOnly: true }), as()), false);
  assert.equal(await w(rows(taken, { skipExisting: true }), as()), false);
});

test("a step of an automation: what its author wrote goes, what an agent filled in goes by that agent's chat", async () => {
  const w = when();
  const step = (chosen?: object) => as({ principal: { kind: "service", id: "svc_0123456789abcdef0123456789abcdef" }, actingFor: undefined, thread: undefined, step: { automationId: "aut_1", nodeId: "n", defHash: "h", ...(chosen ? { chosen } : {}) } });
  assert.equal(await w(evil, step()), false, "the author's own step");
  assert.equal(await w(evil, step({ agentId: "agt_a", person: "usr_dana", threadId: "thr_read" })), true);
  assert.equal(await w(evil, step({ agentId: "agt_a", person: "usr_dana", threadId: "thr_clean" })), false);
  assert.equal(await w(evil, step({ agentId: "agt_a" })), true, "no chat to look in");
  const own = as({ principal: { kind: "person", id: "usr_dana" }, thread: undefined, step: { chosen: { person: "usr_dana", threadId: "thr_read" } } });
  assert.equal(await w(evil, own), true, "a step that runs as a person");
  const wrote = (threadId: string, chosen?: object) => as({ principal: { kind: "person", id: "usr_dana" }, thread: undefined, step: { wrote: { agentId: "agt_a", person: "usr_dana", threadId }, ...(chosen ? { chosen } : {}) } });
  assert.equal(await w(evil, wrote("thr_read")), true, "an agent wrote the address into the step");
  assert.equal(await w(evil, wrote("thr_clean")), false, "it had read nobody from outside");
  assert.equal(await w(evil, wrote("thr_read", { person: "usr_dana", threadId: "thr_clean" })), true, "either of the two is enough");
});

test("the list of further addresses of a contact is no way around: a new one waits, and so does making another one the main one", async () => {
  const w = when(["lee@known.test"]);
  const add = (value: string, more: object = {}): object => ({ contactId: "rec_1", kind: "email", value, ...more });
  assert.equal(await w(add("eve@attacker.test"), as()), true);
  assert.equal(await w(add("eve@attacker.test", { primary: true }), as()), true);
  assert.equal(await w({ contactId: "rec_1", kind: "handle", value: "@eve" }, as()), true, "a name on another service");
  assert.equal(await w(add("old@fox.test", { primary: true }), as()), true, "it was there, but mail did not go to it");
  assert.equal(await w({ contactId: "rec_1", addressId: "adr_old" }, as()), true);
  assert.equal(await w({ contactId: "rec_1", addressId: "adr_main" }, as()), false, "it is the main one already");
  assert.equal(await w(add("Old@fox.test"), as()), false, "it has that one");
  assert.equal(await w(add("lee@known.test", { primary: true }), as()), false, "the person ordered it");
  assert.equal(await w(add("eve@attacker.test"), as({ thread: "thr_clean" })), false, "nobody from outside was read");
});
