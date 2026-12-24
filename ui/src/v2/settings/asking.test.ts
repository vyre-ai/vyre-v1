// Ask to join: the link anyone can open, and the people who asked through it, on the Team page. Each press goes to the server\x27s own call.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, pressables, words } from "./test-dom.ts";
import { maps } from "./live.ts";

const ROLES = { roles: [{ id: "rol_owner", name: "Owner", holders: 1 }, { id: "rol_member", name: "Member", holders: 0 }, { id: "rol_guest", name: "Guest", holders: 0 }] };
const PEOPLE = { principals: [{ id: "usr_o", kind: "person", name: "Olive Ray", status: "active", roles: ["rol_owner"] }] };
const OWNER = { principal: { kind: "person", id: "usr_o" }, permissions: ["members.invite"] };
const ADDRESS = "https://harbor.example/join/request/K7P2";
const OFF = { link: { on: false, role: "rol_guest", waiting: 0, total: 0 } };
const ON = { link: { on: true, role: "rol_member", waiting: 1, total: 1, address: ADDRESS } };
const ASKED = { requests: [{ id: "jrq_1", name: "Bea Lind", email: "bea@harbor.example", note: "I do the books.", role: "rol_member", state: "waiting", at: Date.UTC(2026, 11, 20) }] };

async function open(over: Record<string, unknown> = {}, act: (a: string) => unknown = () => ({}), whoami: unknown = OWNER) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": PEOPLE, "settings.roles": ROLES, "settings.whoami": whoami, "settings.invites": { invites: [] }, "settings.agents": { principals: [] }, "settings.join-link": OFF, "settings.asking": { requests: [] }, ...over }, { view: "settings", start: ["still", "page=members"] });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a); };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  const sent = () => k.acts.filter((x) => x.a.startsWith("settings.") && x.a !== "settings.page").map((x) => [x.a, x.input]);
  return { el, sent, ...k };
}
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };

test("with the link off, turning it on is one press", async () => {
  const o = await open();
  assert.ok(words(o.el).includes("Anyone can ask to join with one link. It is off."), words(o.el));
  press(o.el, "tm-joinon");
  await settle();
  assert.deepEqual(o.sent(), [["settings.join-on", { role: "rol_guest" }]]);
});

test("with the link on, its address is there to copy, and a new one is made only after saying what happens", async () => {
  const o = await open({ "settings.join-link": ON });
  assert.ok(words(o.el).includes(ADDRESS), words(o.el));
  press(o.el, "tm-joinnew");
  assert.ok(words(o.el).includes("The old link stops working."), words(o.el));
  assert.deepEqual(o.sent(), []);
  press(o.el, "tm-joinnewgo");
  await settle();
  assert.deepEqual(o.sent(), [["settings.join-new", {}]]);
});

test("the link can be turned off, and another role chosen for the people it lets ask", async () => {
  const o = await open({ "settings.join-link": ON });
  press(o.el, "menu");
  press(o.el, "rol_guest");
  await settle();
  press(o.el, "tm-joinoff");
  await settle();
  assert.deepEqual(o.sent(), [["settings.join-on", { role: "rol_guest" }], ["settings.join-off", {}]]);
});

test("someone who asked is shown with what they wrote; Allow gives their one-time link to send", async () => {
  const o = await open({ "settings.join-link": ON, "settings.asking": ASKED }, (a) => (a === "settings.join-allow" ? { link: "https://harbor.example/v2/join/NEW" } : {}));
  const text = words(o.el);
  assert.ok(text.includes("Bea Lind (bea@harbor.example) asks to join as a Member."), text);
  assert.ok(text.includes("I do the books."), text);
  press(o.el, "tm-joinallow");
  await settle();
  assert.deepEqual(o.sent(), [["settings.join-allow", { requestId: "jrq_1" }]]);
  assert.ok(words(o.el).includes("https://harbor.example/v2/join/NEW"), words(o.el));
});

test("Deny sends the no, and a refusal from the server is said", async () => {
  const o = await open({ "settings.asking": ASKED }, () => { throw new Error("They already asked again."); });
  press(o.el, "tm-joindeny");
  await settle();
  assert.deepEqual(o.sent(), [["settings.join-deny", { requestId: "jrq_1" }]]);
  assert.ok(words(o.el).includes("Not denied. They already asked again."), words(o.el));
});

test("someone who may not invite sees neither the link nor who asked", async () => {
  const o = await open({ "settings.join-link": ON, "settings.asking": ASKED }, () => ({}), { principal: { kind: "person", id: "usr_o" }, permissions: [] });
  assert.ok(!words(o.el).includes("Bea Lind") && !words(o.el).includes(ADDRESS), words(o.el));
  assert.ok(!pressables(o.el).some((b) => String(b.dataset.a).startsWith("tm-join")));
});

test("the page\x27s names are the server\x27s own calls", () => {
  const cap = (n: string) => (maps.get?.[n] ?? maps.act?.[n])?.cap;
  assert.deepEqual(["settings.join-link", "settings.asking", "settings.join-on", "settings.join-off", "settings.join-new", "settings.join-allow", "settings.join-deny"].map(cap), ["members.join_link.get", "members.join_requests.list", "members.join_link.create", "members.join_link.disable", "members.join_link.rotate", "members.join_requests.approve", "members.join_requests.decline"]);
});
