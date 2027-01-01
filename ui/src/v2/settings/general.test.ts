// General in Settings: the Space's name, address, time zone, what a new member starts with, and its details.
import test from "node:test";
import assert from "node:assert/strict";
import { esc } from "./esc.ts";
import { makeGeneral } from "./general.ts";
import { fakeEl, flush, press, type, words } from "./test-dom.ts";

const SPACE = {
  id: "spc_1", name: "Northwind", legalName: "Northwind Ltd", kind: "team", owner: "per_1", fingerprint: "AB12CD34EF56",
  address: { mode: "relay", host: "northwind.example.test" }, hostedOn: "Office server", defaults: { skin: "system", timezone: "UTC" },
  timezone: "America/New_York", createdAt: Date.UTC(2026, 3, 8, 11, 16),
};
const ADMIN = { principal: { id: "per_1" }, permissions: ["policy.manage"] };

type Opts = { space?: unknown; who?: unknown; refuse?: string; copyFails?: boolean; pick?: () => Promise<unknown>; shrink?: unknown };

/** The part with the page's own helpers in miniature, its clicks and typing routed as settings.ts routes them. */
async function general(o: Opts = {}) {
  const el = fakeEl();
  const state = { space: "space" in o ? o.space : structuredClone(SPACE), who: "who" in o ? o.who : ADMIN };
  const acts: { a: string; input: Record<string, unknown> }[] = [];
  const copied: string[] = [];
  const part = makeGeneral({
    pick: o.pick, shrink: o.shrink,
    now: () => 1798700000000,
    ask: async (q: string) => (q === "settings.space-owner" ? (state.space ? { space: state.space } : null) : q === "settings.whoami" ? state.who : null),
    act: async (a: string, input: Record<string, unknown>) => {
      acts.push({ a, input });
      if (o.refuse) throw new Error(o.refuse);
      const s = state.space as Record<string, unknown>;
      if (a === "settings.space-set") {
        const { defaults, ...rest } = input;
        state.space = { ...s, ...rest, ...(defaults ? { defaults: { ...(s.defaults as object), ...(defaults as object) } } : {}) };
      }
      if (a === "settings.space-zone") state.space = { ...s, timezone: input.timezone };
      if (a === "settings.space-address") state.space = { ...s, address: { mode: input.mode, host: input.host ?? "relay.example.test" } };
      if (a === "settings.space-folder") return { kind: "folder", folderId: "fld_b" };
      if (a === "settings.space-picture-file") return { file: { fileId: "fil_new" } };
      return {};
    },
    copy: async (t: string) => { if (o.copyFails) throw new Error("no"); copied.push(t); },
    redraw: () => { el.innerHTML = part.html(); },
    L: (t: string, cls = "") => `<p class="${cls}">${t}</p>`,
    pw: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    btn: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    inp: (k: string, ph: string, v: string) => `<input data-in="${k}" placeholder="${ph}" value="${esc(v)}">`,
  });
  el.addEventListener("click", (e: unknown) => {
    const d = (e as { target: { dataset: Record<string, string> } }).target.dataset;
    part.press(String(d.a).slice(3), d.id ?? "");
  });
  el.addEventListener("input", (e: unknown) => {
    const t = (e as { target: { dataset: Record<string, string>; value: string } }).target;
    part.input(t.dataset.in!, t.value);
  });
  el.innerHTML = part.html();
  const before = words(el);
  await part.load();
  await flush();
  return { el, part, acts, copied, state, before };
}
const go = async (el: ReturnType<typeof fakeEl>, what: string, nth = 0) => { press(el, what, nth); await flush(); await flush(); };
const has = (t: string, ...parts: string[]) => { for (const p of parts) assert.ok(t.includes(p), `${p} :: ${t}`); };
const hasNot = (t: string, ...parts: string[]) => { for (const p of parts) assert.ok(!t.includes(p), `${p} :: ${t}`); };

test("says it is reading, then shows what the server has", async () => {
  const { el, before } = await general();
  has(before, "Reading the settings.");
  has(words(el), "Name: Northwind.", "Legal name: Northwind Ltd.", "Address: northwind.example.test", "Time zone: Eastern Time, New York.",
    "New members start on: UTC.", "Colours for new members", "Space ID: spc_1", "Key code: ab12 cd34 ef56", "Hosted on: Office server.", "Created: 8 Apr 2026");
});

test("a Space with nothing extra says so plainly", async () => {
  const { el } = await general({ space: { ...SPACE, legalName: undefined, hostedOn: undefined, fingerprint: "", address: { mode: "device" }, kind: "personal", defaults: {} } });
  const t = words(el);
  has(t, "No legal name yet.", "Reached on this computer only.", "Hosted on: This server.", "New members start on: UTC.");
  hasNot(t, "Key code", "Change the address");
});

test("a failed read says so and can be tried again", async () => {
  const g = await general({ space: null });
  has(words(g.el), "The settings could not be loaded.");
  g.state.space = structuredClone(SPACE);
  await go(g.el, "Try again");
  has(words(g.el), "Name: Northwind.");
});

test("someone who may not change the Space reads it, with no control to change it", async () => {
  const { el } = await general({ who: { permissions: ["vault.read"] } });
  const t = words(el);
  has(t, "Name: Northwind.", "Only an owner or admin can change these.", "Copy");
  hasNot(t, "Change name", "Change legal name", "Change time zone", "Change the address", "Change their time zone");
});

test("text from the server is escaped", async () => {
  const { el } = await general({ space: { ...SPACE, name: "<img src=x>", legalName: '"><b>hi</b>', hostedOn: "<script>" } });
  hasNot(el.innerHTML, "<img", "<b>hi", "<script>");
});

test("changes the name, and keeps the old one when the box is left empty", async () => {
  const g = await general();
  await go(g.el, "Change name");
  type(g.el, "gnname", "  ");
  await go(g.el, "Save");
  has(words(g.el), "Type a name.");
  assert.equal(g.acts.length, 0);
  type(g.el, "gnname", " Southwind ");
  await go(g.el, "Save");
  assert.deepEqual(g.acts, [{ a: "settings.space-set", input: { name: "Southwind" } }]);
  has(words(g.el), "Name: Southwind.", "Name saved.");
});

test("an unchanged name is not sent, and a legal name can be cleared", async () => {
  const g = await general();
  await go(g.el, "Change name");
  await go(g.el, "Save");
  assert.equal(g.acts.length, 0);
  await go(g.el, "Change legal name");
  type(g.el, "gnlegal", "");
  await go(g.el, "Save");
  assert.deepEqual(g.acts, [{ a: "settings.space-set", input: { legalName: "" } }]);
  has(words(g.el), "No legal name yet.");
});

test("a refusal is shown with the server's words and the box stays open", async () => {
  const g = await general({ refuse: "You may not do that." });
  await go(g.el, "Change name");
  type(g.el, "gnname", "Other");
  await go(g.el, "Save");
  has(words(g.el), "The name was not saved. You may not do that.", "Save");
});

test("the Space time zone is found, confirmed, changed and can be undone", async () => {
  const g = await general();
  await go(g.el, "Change time zone");
  type(g.el, "gnzone", "zzzz");
  await go(g.el, "Find");
  has(words(g.el), "No time zone matches that.");
  type(g.el, "gnzone", "tokyo");
  await go(g.el, "Find");
  await go(g.el, "Japan Time, Tokyo");
  assert.equal(g.acts.length, 0);
  has(words(g.el), "Check-ins, due times and schedules will read in Japan Time, Tokyo.", "Deadlines already set keep their real moment. Nothing moves.");
  await go(g.el, "Change it");
  assert.deepEqual(g.acts, [{ a: "settings.space-zone", input: { timezone: "Asia/Tokyo" } }]);
  has(words(g.el), "Time zone: Japan Time, Tokyo.", "Time zone changed.");
  await go(g.el, "Undo");
  assert.deepEqual(g.acts.at(-1), { a: "settings.space-zone", input: { timezone: "America/New_York" } });
  has(words(g.el), "Time zone: Eastern Time, New York.", "Time zone put back.");
  hasNot(words(g.el), "Undo");
});

test("new members get their own time zone and colours", async () => {
  const g = await general();
  await go(g.el, "Change their time zone");
  type(g.el, "gnzone", "london");
  await go(g.el, "Find");
  await go(g.el, "gn-zonepick");
  assert.deepEqual(g.acts, [{ a: "settings.space-set", input: { defaults: { timezone: "Europe/London" } } }]);
  await go(g.el, "Graphite");
  assert.deepEqual(g.acts.at(-1), { a: "settings.space-set", input: { defaults: { skin: "graphite" } } });
});

test("the address is changed only after a review", async () => {
  const g = await general();
  await go(g.el, "Change the address");
  await go(g.el, "Your own domain");
  await go(g.el, "Review");
  has(words(g.el), "Type your domain.");
  type(g.el, "gnhost", " Team.Example.test ");
  await go(g.el, "Review");
  assert.equal(g.acts.length, 0);
  has(words(g.el), "New address: team.example.test", "Devices already signed in keep this Space's key.");
  await go(g.el, "Change it");
  assert.deepEqual(g.acts, [{ a: "settings.space-address", input: { mode: "own_domain", host: "team.example.test" } }]);
  has(words(g.el), "Address changed.");
});

test("copies the address, the ID and the key code, and says when it cannot", async () => {
  const g = await general();
  for (const n of [0, 1, 2]) await go(g.el, "Copy", n);
  assert.deepEqual(g.copied, ["northwind.example.test", "spc_1", "ab12 cd34 ef56"]);
  has(words(g.el), "Copied.");
  const f = await general({ copyFails: true });
  await go(f.el, "Copy");
  has(words(f.el), "Copying does not work here. Select the words and copy them.");
});

test("the workspace picture is chosen, made small, kept in Branding and saved; nothing chosen changes nothing", async () => {
  const sizes: string[] = [];
  let picked: unknown = { name: "logo.png", mime: "image/png", size: 3, base64: "YWJj" };
  const g = await general({ pick: async () => picked, shrink: async (_b: Blob, max: number, type: string) => { sizes.push(`${max} ${type}`); return new Blob(["x"], { type }); } });
  has(words(g.el), "No picture yet", "Choose a picture");
  await go(g.el, "gn-picture");
  await flush();
  assert.deepEqual(g.acts.map((x) => x.a), ["settings.space-folder", "settings.space-picture-file", "settings.space-set"]);
  assert.deepEqual(sizes, ["256 image/png"]);
  assert.deepEqual(g.acts.at(-1)!.input, { logoFileId: "fil_new" });
  has(words(g.el), "Picture saved.");
  picked = null;
  g.acts.length = 0;
  await go(g.el, "gn-picture");
  assert.equal(g.acts.length, 0);
});
