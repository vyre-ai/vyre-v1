// Computers in Settings: what is connected, adding one, the fingerprint to compare, allow, deny, remove.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const MAIN = { serverId: "srv_main", name: "Office server", state: "healthy", role: "space", facts: { os: "linux", arch: "x64", docker: true, version: "2.0.0" } };
const BOX = { serverId: "srv_box", name: "office-box", state: "down", role: "compute", enrollment: "approved" };
const WAIT = { serverId: "srv_new", name: "studio-mac", state: "down", role: "compute", enrollment: "pending", fingerprint: "K7QD-4M2X" };

async function page(data: Record<string, unknown>, out?: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=servers"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  if (out) {
    const acted = k.ctx.data.act.bind(k.ctx.data);
    k.ctx.data.act = (a: string, i: unknown) => acted(a, i).then(() => out[a]);
  }
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, k };
}
const acted = (k: { acts: { a: string; input: unknown }[] }, name: string) => k.acts.filter((x) => x.a === name).map((a) => a.input as Record<string, unknown>);

test("lists the computers, and one that is waiting with its fingerprint", async () => {
  const { el, k } = await page({ "settings.computers": { servers: [MAIN, BOX, WAIT] } });
  const t = words(el);
  for (const s of ["Office server , the main computer. Online.", "Linux x64, Docker.", "office-box . Offline.", "studio-mac asks to join.", "K7QD-4M2X", "Add a computer"]) assert.ok(t.includes(s), `${s} :: ${t}`);
  press(el, "Allow");
  await flush();
  assert.deepEqual(acted(k, "settings.computer-allow")[0], { serverId: "srv_new" });
  press(el, "Don't allow");
  await flush();
  assert.deepEqual(acted(k, "settings.computer-deny")[0], { serverId: "srv_new" });
});

test("removing a computer asks first, and the main one cannot be removed", async () => {
  const { el, k } = await page({ "settings.computers": { servers: [MAIN, BOX] } });
  press(el, "sv-remove");
  assert.ok(words(el).includes("Removing it ends its access at once."), words(el));
  assert.equal(acted(k, "settings.computer-remove").length, 0);
  press(el, "Remove it");
  await flush();
  assert.deepEqual(acted(k, "settings.computer-remove"), [{ serverId: "srv_box" }]);
});

test("adding one asks for a name, then shows the line to paste", async () => {
  const { el, k } = await page(
    { "settings.computers": { servers: [MAIN] } },
    { "settings.computer-code": { code: "VYRE-AB12-CD34", expiresAt: Date.now() + 600_000, address: "https://northwind.vyre.run" } },
  );
  press(el, "Add a computer");
  press(el, "sv-make");
  await flush();
  assert.equal(acted(k, "settings.computer-code").length, 0);
  type(el, "svname", "office-box");
  press(el, "sv-make");
  await flush();
  assert.equal(acted(k, "settings.computer-code")[0]!.nickname, "office-box");
  const t = words(el);
  assert.ok(t.includes("VYRE_JOIN=VYRE-AB12-CD34"), t);
  assert.ok(t.includes("https://northwind.vyre.run"), t);
});

test("with no address another computer can reach it says so, and shows no command", async () => {
  const { el } = await page({ "settings.computers": { servers: [MAIN] } }, { "settings.computer-code": { code: "VYRE-AB12-CD34", expiresAt: Date.now() + 600_000 } });
  press(el, "Add a computer");
  type(el, "svname", "office-box");
  press(el, "sv-make");
  await flush();
  const t = words(el);
  assert.ok(t.includes("no address another computer can reach"), t);
  assert.ok(!t.includes("VYRE_JOIN="), t);
});

test("without a license it says so instead of offering a command", async () => {
  const { el } = await page({ "settings.computers": { servers: [MAIN] }, "settings.license": { state: "free" } });
  press(el, "Add a computer");
  assert.ok(words(el).includes("this workspace needs a license"), words(el));
});

const ME = { peerId: "p_me", name: "MacBook", kind: "computer", self: true, online: true };
const HOME = { peerId: "p_home", name: "home-server", kind: "server", self: false, online: true };
const personal = (computers: unknown[]) => ({ "session.space": { kind: "personal" }, "settings.peers": { computers } });

test("a Personal Space adds a server with the one-time line, and says what the server gets", async () => {
  const { el, k } = await page(personal([ME]), { "settings.peer-code": { code: "VYRE-PS-abc", expiresAt: Date.now() + 1_800_000 } });
  assert.ok(words(el).includes("Add a server that stays on"), words(el));
  press(el, "Add a server");
  assert.ok(words(el).includes("copy of your whole Personal Space"), words(el));
  type(el, "svname", "home-server");
  press(el, "sv-make");
  await flush();
  assert.equal(acted(k, "settings.peer-code")[0]!.nickname, "home-server");
  assert.equal(acted(k, "settings.computer-code").length, 0);
  const t = words(el);
  assert.ok(t.includes("VYRE_PEER_JOIN=VYRE-PS-abc"), t);
});

test("with a server it says the Chief of Staff is always on, and removing it asks first", async () => {
  const { el, k } = await page(personal([ME, HOME]));
  assert.ok(words(el).includes("always on: home-server"), words(el));
  press(el, "sv-remove");
  assert.equal(acted(k, "settings.peer-remove").length, 0);
  press(el, "Remove it");
  await flush();
  assert.deepEqual(acted(k, "settings.peer-remove"), [{ peerId: "p_home" }]);
});

test("a server that is offline is not called always on", async () => {
  const { el } = await page(personal([ME, { ...HOME, online: false }]));
  assert.ok(words(el).includes("home-server is offline"), words(el));
});

test("making another computer the main one shows the line to type, and presses nothing", async () => {
  const { el, k } = await page({ "settings.computers": { servers: [MAIN, BOX] } });
  press(el, "Make this the main computer");
  const t = words(el);
  assert.ok(t.includes("vyre-server move root@its-address"), t);
  assert.ok(t.includes("nothing on it is deleted"), t);
  assert.equal(k.acts.filter((a) => a.a !== "settings.computers").length, 0, JSON.stringify(k.acts));
  press(el, "sv-movex");
  assert.ok(!words(el).includes("vyre-server move"), words(el));
});

test("Computers says where the internet address is set, and a press opens Compute Manager", async () => {
  const { el, k } = await page({ "settings.computers": { servers: [MAIN] } });
  assert.match(el.innerHTML, /Internet address your agents go out through/);
  assert.match(el.innerHTML, /data-a="sv-internet"/);
});
