// Promise: a person looks after each computer from the new Settings, with the older page's server calls and permission rules.
import test from "node:test";
import assert from "node:assert/strict";
import { makeComputers } from "./computers.ts";
import { careMaps } from "./computers-care.ts";
import { esc } from "./esc.ts";
import { fakeEl, flush, pressables, words } from "./test-dom.ts";

const NOW = Date.UTC(2026, 11, 17, 7, 20);
const base = { mine: false, online: true, draining: false, restricted: false, version: "2.0.0", diskBytes: 500e9, memBytes: 16e9, load: { memUsedBytes: 8e9, diskFreeBytes: 40e9 }, runs: { turns: 0, agentComputers: 0 } };
const MAIN = { ...base, machineId: "space", kind: "space", name: "Office server", renamable: true };
const BOX = { ...base, machineId: "srv_box", kind: "server", name: "office-box", nickname: "Back room", renamable: true, runs: { turns: 2, agentComputers: 0 } };
const THEIRS = { ...base, machineId: "device:dev_1", kind: "computer", name: "studio-mac", restricted: true, online: false, lastSeenAt: NOW - 3 * 3_600_000, load: undefined };
const NET = { servers: [{ serverId: "srv_main", name: "Office server", state: "healthy", role: "space" }, { serverId: "srv_box", name: "office-box", state: "healthy", role: "compute" }] };
const FULL = { privacy: "full", idleSessions: 3, findings: [{ state: "healthy", detail: "Docker answers.", next: "" }, { state: "warn", detail: "The disk is filling up.", next: "Clear old caches." }] };

/** computers.ts drawn with plain buttons, and every call kept. */
async function screen(data: Record<string, unknown>, fail: Record<string, string> = {}) {
  const el = fakeEl(), acts: [string, unknown][] = [], asked: [string, unknown][] = [];
  const button = (text: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${text}</button>`;
  const part = makeComputers({
    ask: async (q: string, i?: unknown) => { asked.push([q, i]); return structuredClone(data[q]); },
    act: async (a: string, i: unknown) => { acts.push([a, i]); if (fail[a]) throw new Error(fail[a]); return a === "settings.machine-fix" ? { state: "done", detail: "Freed 2 GB." } : {}; },
    redraw: () => { el.innerHTML = part.html(); },
    nonce: () => "n", now: () => NOW, later: () => {}, still: true, copied: () => false,
    L: (t: string) => `<p>${t}</p>`, pw: button, btn: button,
    inp: (k: string, placeholder: string, value: string) => `<input data-in="${k}" placeholder="${esc(placeholder)}" value="${esc(value)}">`,
  });
  await part.load();
  /** Press the button with these words for this computer (no id: the first). */
  const press = async (label: string, id?: string) => {
    const b = pressables(el).find((x) => x.textContent === label && (!id || x.dataset.id === id));
    assert.ok(b, `no "${label}" for ${id} :: ${words(el)}`);
    part.press(b.dataset.a!.slice(3), b.dataset.id ?? "");
    await flush();
  };
  return { el, part, acts, asked, press, text: () => words(el) };
}
const admin = (more: Record<string, unknown> = {}) => ({
  "settings.computers": NET, "settings.machines": { machines: [MAIN, BOX, THEIRS] }, "settings.machine": FULL,
  "settings.machine-alerts": { alerts: [{ machineId: "srv_box", kind: "update_waiting", title: "Update 2.0.1 is waiting on Back room", detail: "It runs 2.0.0.", next: "Update it from Console, Server." }] },
  ...more,
});

test("the calls are the older page's", () => {
  assert.deepEqual(Object.values({ ...careMaps.get, ...careMaps.act }).map((m) => m.cap), ["machines.list", "machines.alerts", "machines.get", "machines.set", "machines.fix"]);
});

test("each computer says how it is doing, and where it really gets updates", async () => {
  const s = await screen(admin());
  let t = s.text();
  for (const x of ["Back room . Online.", "Update 2.0.1 is waiting on Back room. It runs 2.0.0. This server does not update itself.", "Other computers", "studio-mac . Offline. Last seen 3 hours ago."]) assert.ok(t.includes(x), `${x} :: ${t}`);
  assert.ok(!t.includes("from Console, Server"), t);
  await s.press("Look after it", "srv_box");
  assert.deepEqual(s.asked.at(-1), ["settings.machine", { machineId: "srv_box" }]);
  t = s.text();
  for (const x of ["Disk: 40 GB free of 500 GB.", "Memory: 50% of 16 GB in use.", "The disk is filling up. Clear old caches."]) assert.ok(t.includes(x), `${x} :: ${t}`);
  assert.ok(!t.includes("Docker answers."), t);
});

test("rename, stop with a confirm while work runs, and the two fixes", async () => {
  const s = await screen(admin());
  await s.press("Look after it", "srv_box");
  await s.press("Save name");
  assert.equal(s.acts.length, 0);
  s.part.input("svcnick", "  Loft box ");
  await s.press("Save name");
  await s.press("Stop sending new work here");
  assert.equal(s.acts.length, 1);
  assert.ok(s.text().includes("2 turns will keep running"), s.text());
  await s.press("Stop new work");
  await s.press("Clear old caches");
  assert.ok(s.text().includes("Freed 2 GB."), s.text());
  await s.press("Stop idle work");
  assert.ok(s.text().includes("This stops 3 idle sessions of yours on this computer."), s.text());
  assert.equal(s.acts.length, 3);
  await s.press("Stop them");
  assert.deepEqual(s.acts, [
    ["settings.machine-set", { machineId: "srv_box", nickname: "Loft box" }],
    ["settings.machine-set", { machineId: "srv_box", drain: true }],
    ["settings.machine-fix", { machineId: "srv_box", fix: "clear_caches" }],
    ["settings.machine-fix", { machineId: "srv_box", fix: "stop_idle" }],
  ]);
});

test("an admin cannot fix or rename a member's own computer, and sees no health checks of it", async () => {
  const s = await screen(admin({ "settings.machine": { privacy: "vyre_only", findings: [] } }));
  await s.press("Look after it", "device:dev_1");
  const t = s.text();
  assert.ok(t.includes("stay on that computer"), t);
  const here = pressables(s.el).filter((b) => b.dataset.id === "device:dev_1").map((b) => b.textContent);
  assert.deepEqual(here, ["Close", "Stop sending new work here"]);
  s.part.press("care-clear", "device:dev_1");
  assert.equal(s.acts.length, 0);
});

test("a member looks after only their own computer, and a refusal is said", async () => {
  const mine = { ...THEIRS, mine: true, online: true, restricted: false, renamable: true, draining: true };
  const s = await screen({ "settings.machines": { machines: [mine] }, "settings.machine": FULL }, { "settings.machine-set": "You may not change that computer." });
  assert.equal(s.part.adds(), false);
  assert.ok(s.text().includes("Your computers"), s.text());
  await s.press("Look after it");
  await s.press("Send new work again");
  assert.deepEqual(s.acts, [["settings.machine-set", { machineId: "device:dev_1", drain: false }]]);
  assert.ok(s.text().includes("New work is still stopped. You may not change that computer."), s.text());
});

test("a computer is called what Compute Manager calls it, not the technical name it joined with", async () => {
  const s = await screen(admin({
    "settings.computers": { servers: [{ serverId: "srv_main", name: "walk", state: "healthy", role: "space" }] },
    "settings.machines": { machines: [{ ...MAIN, name: "Harbor Co" }] },
  }));
  assert.ok(s.text().includes("Harbor Co , the main computer."), s.text());
  assert.ok(!s.text().includes("walk"), s.text());
});
