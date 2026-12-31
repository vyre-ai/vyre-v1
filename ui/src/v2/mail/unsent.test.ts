// A mail the person typed and did not send is still there after another view and after a reload, and throwing it away can be taken back.
import assert from "node:assert/strict";
import test from "node:test";
import { keepDraftsIn } from "../kept-words.ts";
import { open } from "./testkit.ts";

const device = (): { getItem(k: string): string | null; setItem(k: string, v: string): void } => {
  const kept = new Map<string, string>();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
};

async function write() {
  const mail = await open();
  await mail.press("new");
  mail.m.type("cto", "", "dana@tidewater.example");
  mail.m.type("csubj", "", "Friday");
  mail.m.type("cdraft", "", "It comes on Friday.");
  return mail;
}
const words = { addr: "dana@tidewater.example", subj: "Friday", body: "It comes on Friday." };
const card = (m: { state: { cmp: { draft: { addr: string; subj: string; body: string } | null } } }) => {
  const d = m.state.cmp.draft;
  return d && { addr: d.addr, subj: d.subj, body: d.body };
};

test("a half-written new mail stays through another view and a reload", async () => {
  keepDraftsIn(device());
  const a = await write();
  await a.press("view", { k: "texts" });
  await a.press("view", { k: "mail" });
  assert.deepEqual(card(a.m), words);
  const b = await open();
  assert.deepEqual(card(b.m), words);
  keepDraftsIn(null);
});

test("an edited reply stays through a reload", async () => {
  keepDraftsIn(device());
  const a = await open();
  const id = Object.keys(a.m.state.drafts)[0]!;
  a.m.type("draft", id, "My own words.");
  const b = await open();
  assert.equal(b.m.state.drafts[id], "My own words.");
  keepDraftsIn(null);
});

test("an agent's card is still cleared by another view, and is not kept", async () => {
  keepDraftsIn(device());
  const a = await open();
  a.m.say("tell Dana the proposal is coming Friday");
  await a.m.settle();
  assert.ok(a.m.state.cmp.draft, "the agent wrote a card");
  await a.press("view", { k: "texts" });
  await a.press("view", { k: "mail" });
  assert.equal(a.m.state.cmp.draft, null);
  assert.equal((await open()).m.state.cmp.draft, null);
  keepDraftsIn(null);
});

test("a sent mail does not come back", async () => {
  keepDraftsIn(device());
  const a = await write();
  await a.press("send", { id: "c1" });
  assert.equal((await open()).m.state.cmp.draft, null);
  keepDraftsIn(null);
});

test("a hand-written mail thrown away can be taken back", async () => {
  keepDraftsIn(device());
  const a = await write();
  const after = await a.press("cdismiss");
  assert.equal(a.m.state.cmp.draft, null);
  assert.match(after, /data-a="cback"/);
  await a.press("cback");
  assert.deepEqual(card(a.m), words);
  assert.deepEqual(card((await open()).m), words);
  keepDraftsIn(null);
});
