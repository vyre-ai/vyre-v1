// Something slow began before the controls changed hands: a second press of give back, a sleep, a removal, an old hold being cleared. None of them may end the turn of the person who has the controls now.
// B1 to B8 are guard's attacks.
import test from "node:test";
import assert from "node:assert/strict";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import type { ProfileRow, SpaceBrowser } from "../sbrowser/port.ts";
import { resetRoom } from "../sbrowser/room.ts";
import { asPerson, DANA, harness, OMAR } from "../fixtures/harness.ts";
import { get, remove, takeOver, sleep, sleepIdle } from "../handlers/lifecycle.ts";
import { whileStopping } from "../handlers/same-hold.ts";
import { computerBy, setComputer } from "../projections.ts";
import { recordStart, screenshot, stream } from "../handlers/record.ts";
import { tool, world, PNG } from "./tools.fixture.ts";

const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open }; };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const said = (p: Promise<unknown>): Promise<string> => p.then((x) => `answered ${JSON.stringify(x)}`, (e: unknown) => `refused ${JSON.stringify(e).slice(0, 260)}`);
const respond = { "agents.share_class": () => ({ ownerId: DANA, class: "shared", people: [OMAR] }) };
const row = (w: Awaited<ReturnType<typeof world>>) => w.h.rows("SELECT state, takeover_by FROM computers_computers")[0]!;

for (const late of [false, true])
test(`B1 desktop: omar presses give back twice, dana takes over${late ? " between the two answers" : " after both (control)"}`, async () => {
  const w = await world(); const g = gate(); let n = 0;
  const real = w.d.host.giveBack.bind(w.d.host);
  w.d.host.giveBack = async (id) => { if (++n === 2 && late) await g.p; return real(id); };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  await takeOver(omar.ctx, { computerId: w.id });
  const a = said(tool["computers.give_back"]!(omar.ctx, { computerId: w.id }));
  const b = said(tool["computers.give_back"]!(omar.ctx, { computerId: w.id }));
  await a; if (!late) await b;
  await takeOver(w.h.ctx, { computerId: w.id });
  assert.equal(row(w)["takeover_by"], DANA);
  g.open(); await b;
  const shot = await said(screenshot(omar.ctx, { computerId: w.id }));
  const view = await said(stream(omar.ctx, { computerId: w.id }));
  assert.equal(row(w)["takeover_by"], DANA, "dana's controls were wiped out by omar's late give back");
});

function browser(o: { profiles?: (n: number) => Promise<void>; takeover?: (n: number) => Promise<void>; act?: (n: number) => Promise<void> }) {
  let holder: string | undefined; let n = 0; let t = 0; let acts = 0;
  const s = { holder: () => holder, lose: () => { holder = undefined; }, profilesAsked: () => n, taken: () => t, acts: () => acts };
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
  bindSpaceBrowser({
    available: async () => true,
    tool: async (a: { tool: string }) => {
      if (a.tool === "chrome_judge") return { judged: true, act: "none", kind: "none", why: "", cantTell: false, origin: "https://x.test", path: "/", stable: "" };
      if (a.tool === "chrome_open") await o.act?.(++acts);
      return { ok: true, tabId: "t1", url: "https://x.test/", title: "SECRET-TITLE", loading: false, tabs: [{ tabId: "t1", url: "https://bank.test/SECRET", title: "SECRET-TITLE", active: true }] };
    },
    downloads: async () => [], downloadRead: async () => new Uint8Array(), downloadAck: async () => undefined,
    takeover: async (a: { personId: string }) => { await o.takeover?.(++t); holder = a.personId; },
    giveBack: async () => { holder = undefined; },
    preview: async () => ({ bytes: png, width: 1, height: 1 }), pointer: async () => ({ pointer: { x: 1, y: 1 } }),
    screenshot: async () => ({ bytes: png, width: 1, height: 1 }),
    stream: async () => ({ transport: "mjpeg", url: "http://x" }),
    sessions: async () => [], signOut: async () => true, profileUsed: async () => false, importChrome: async () => ({ bytes: 0 }), stop: async () => undefined, forget: async () => undefined,
    profiles: async () => { await o.profiles?.(++n); return { profiles: [{ profileId: "agt_dex", running: true, tabs: 1, busy: false, takeover: !!holder, ...(holder ? { takeoverBy: holder } : {}), viewers: 0, lastActiveAt: 1, held: 0, paused: false }] as ProfileRow[], maxRunning: 6 }; },
    health: async () => ({ ok: true }),
  } as unknown as SpaceBrowser);
  return s;
}
/** Dana owns the agent and Omar may watch it; `hand` gives it to Omar, who then is the only one to take over. */
const two = () => {
  let ownerId = DANA;
  const now = { "agents.share_class": () => ({ ownerId, class: "shared", people: [DANA, OMAR] }) };
  const dana = harness({ principal: { kind: "person", id: DANA }, respond: now });
  const omar = asPerson(dana, { kind: "person", id: OMAR }, { respond: now });
  const hand = () => { ownerId = OMAR; };
  const hold = () => dana.rows("SELECT person_id FROM computers_browser_hold").map((r) => r["person_id"]);
  return { dana, omar, hold, hand };
};
const A = { agentId: "agt_dex" };

for (const late of [false, true])
test(`B2 browser: dana gives back controls nobody has, then takes over${late ? " while that is looked up" : " afterwards (control)"}`, async () => {
  const g = gate(); const s = browser({ profiles: async (n) => { if (n === 1 && late) await g.p; } });
  try {
    const { dana, hold } = two();
    const p = said(tool["computers.browser.give_back"]!(dana.ctx, A));
    await tick(); if (!late) await p; else assert.equal(s.profilesAsked(), 1);
    await tool["computers.browser.take_over"]!(dana.ctx, A);
    assert.deepEqual(hold(), [DANA]);
    g.open(); assert.match(await p, /^answered/);
    assert.deepEqual(hold(), [DANA], "dana's controls were wiped out");
  } finally { bindSpaceBrowser(null); }
});

test("B3 browser: dana's take-over fails late, after she gave back and omar took over", async () => {
  const g = gate(); browser({ takeover: async (n) => { if (n === 1) { await g.p; throw new Error("away"); } } });
  try {
    const { dana, omar, hold, hand } = two();
    const p = said(tool["computers.browser.take_over"]!(dana.ctx, A)); await tick();
    await tool["computers.browser.give_back"]!(dana.ctx, A);
    hand();
    await tool["computers.browser.take_over"]!(omar.ctx, A);
    assert.deepEqual(hold(), [OMAR]);
    g.open(); const r = await p;
    const pic = await said(tool["computers.browser.preview"]!(dana.ctx, A));
    assert.deepEqual(hold(), [OMAR], "omar's controls were wiped out");
  } finally { bindSpaceBrowser(null); }
});

test("B4 browser: an old forgotten hold is cleaned up by omar's preview while dana takes over", async () => {
  const g = gate(); let hang = false; let hung = 0;
  browser({ profiles: async () => { if (hang) { hang = false; hung++; await g.p; } } });
  try {
    const { dana, omar, hold } = two();
    await tool["computers.browser.take_over"]!(dana.ctx, A);
    dana.clock.t += 16 * 60_000;
    hang = true; const p = said(tool["computers.browser.preview"]!(omar.ctx, A)); await tick();
    assert.equal(hung, 1);
    await tool["computers.browser.take_over"]!(dana.ctx, A);
    assert.deepEqual(hold(), [DANA]);
    g.open(); const first = await p;
    const pic = await said(tool["computers.browser.preview"]!(omar.ctx, A));
    assert.deepEqual(hold(), [DANA], "dana's fresh hold was cleaned up as if it were the old one");
  } finally { bindSpaceBrowser(null); }
});

for (const how of ["asked", "idle"] as const)
test(`B5 desktop: put to sleep (${how}) while dana takes over`, async () => {
  const w = await world(); const g = gate(); let probes = 0;
  const real = w.d.host.probe.bind(w.d.host);
  w.d.host.probe = async (id) => { probes++; const r = await real(id); await g.p; return r; };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  w.h.clock.t += 24 * 3_600_000;
  const p = said(how === "asked" ? sleep(omar.ctx, { computerId: w.id }) : sleepIdle(w.h.ctx)); await tick();
  assert.equal(probes, 1);
  const t = await said(takeOver(w.h.ctx, { computerId: w.id }));
  assert.match(t, /^answered/); assert.equal(row(w)["takeover_by"], DANA);
  g.open(); const r = await p;
  assert.equal(row(w)["state"], "takeover", "the desktop was put to sleep under dana");
});

test("B6 desktop: take, give back, take again during one agent step", async () => {
  const g = gate(); let asked = false;
  const w = await world({ answers: { screen_click: async () => { asked = true; await g.p; return { ok: true, frame: PNG }; } } });
  const p = said(tool["computers.screen.click"]!(w.agent().ctx, { x: 5, y: 5 }));
  for (let i = 0; i < 50 && !asked; i++) await tick();
  assert.ok(asked);
  for (const back of [true, false]) { await takeOver(w.h.ctx, { computerId: w.id }); if (back) await tool["computers.give_back"]!(w.h.ctx, { computerId: w.id }); }
  g.open(); const out = await p;
  assert.match(out, /may have been done/); assert.equal(w.agent().calls("files.create").length, 0);
});

for (const again of [false, true])
test(`B7 browser: take, give back${again ? ", take again" : ""} during one agent step`, async () => {
  resetRoom(); const g = gate(); const s = browser({ act: async () => { await g.p; } });
  try {
    const { dana } = two();
    const dex = harness({ raw: dana.raw, principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
    dex.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
    const p = said(tool["computers.chrome.open"]!(dex.ctx, { url: "https://x.test/" }));
    for (let i = 0; i < 50 && s.acts() === 0; i++) await tick();
    assert.equal(s.acts(), 1);
    await tool["computers.browser.take_over"]!(dana.ctx, A); await tool["computers.browser.give_back"]!(dana.ctx, A);
    if (again) await tool["computers.browser.take_over"]!(dana.ctx, A);
    g.open(); const out = await p;
    assert.match(out, /may have been done/); assert.ok(!out.includes("SECRET"), out); assert.equal(dex.calls("files.create").length, 0);
  } finally { bindSpaceBrowser(null); }
});

test("B8 browser: what the agent's status call says while dana has the controls", async () => {
  resetRoom(); browser({});
  try {
    const { dana } = two();
    const dex = harness({ raw: dana.raw, principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
    dex.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
    await tool["computers.browser.take_over"]!(dana.ctx, A);
    const out = await said(tool["computers.chrome.status"]!(dex.ctx, {})); const tabs = await said(tool["computers.chrome.tabs"]!(dex.ctx, {}));
    assert.ok(!(out + tabs).includes("SECRET"));
  } finally { bindSpaceBrowser(null); }
});

for (const how of ["sleeps", "does not stop"] as const)
test(`B9 desktop: dana takes over while it is being stopped, and it ${how}`, async () => {
  const w = await world(); const g = gate(); let stops = 0;
  const real = w.d.host.stop.bind(w.d.host);
  w.d.host.stop = async (a) => { stops++; await g.p; if (how === "does not stop") throw new Error("stuck"); return real(a); };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  const p = said(sleep(omar.ctx, { computerId: w.id })); await tick();
  assert.equal(stops, 1);
  let given = false;
  const t = said(takeOver(w.h.ctx, { computerId: w.id })).then((x) => { given = true; return x; });
  await tick();
  assert.equal(given, false, "the controls of a desktop that is going away were given out");
  g.open(); await p;
  assert.match(await t, /^answered/);
  assert.deepEqual([row(w)["state"], row(w)["takeover_by"]], ["takeover", DANA]);
  assert.equal(w.h.fake.named("start").length > 0, true, "it was started again for her");
});

test("B10 desktop: dana takes over while it is being removed: she hears that it is gone", async () => {
  const w = await world(); const g = gate(); let removes = 0;
  const real = w.d.host.remove.bind(w.d.host);
  w.d.host.remove = async (id) => { removes++; await g.p; return real(id); };
  w.d.rebind();
  const p = said(remove(w.h.ctx, { computerId: w.id })); await tick();
  assert.equal(removes, 1);
  const t = said(takeOver(w.h.ctx, { computerId: w.id })); await tick();
  g.open();
  assert.match(await p, /^answered/); assert.match(await t, /^refused/);
  assert.equal(w.h.rows("SELECT 1 FROM computers_computers").length, 0);
});

test("B11 desktop: give back pressed twice during a recording saves it once, whole", async () => {
  const w = await world(); const g = gate(); let stops = 0; const saved: string[] = [];
  const real = w.d.host.record.bind(w.d.host);
  w.d.host.record = async (a) => { if (a.action === "start") return real(a); stops++; await g.p; return stops > 1 ? {} : { events: JSON.stringify({ type: "click" }), durationMs: 5 }; };
  w.d.host.saveRecording = async (a) => { saved.push(a.events); };
  w.d.rebind();
  await takeOver(w.h.ctx, { computerId: w.id });
  await recordStart(w.h.ctx, { computerId: w.id });
  const both = [1, 2].map(() => said(tool["computers.give_back"]!(w.h.ctx, { computerId: w.id }))); await tick();
  g.open();
  for (const r of await Promise.all(both)) assert.match(r, /^answered/);
  assert.equal(saved.length, 1, "the second press saved an empty recording over the first");
  assert.match(saved[0]!, /click/); assert.equal(row(w)["state"], "working");
});

test("B12 desktop: controls given back while a recording starts: it is stopped and never kept", async () => {
  const w = await world(); const g = gate(); const asked: string[] = [];
  w.d.host.record = async (a) => { asked.push(a.action); if (a.action === "start") await g.p; return {}; };
  w.d.rebind();
  await takeOver(w.h.ctx, { computerId: w.id });
  const p = said(recordStart(w.h.ctx, { computerId: w.id })); await tick();
  await tool["computers.give_back"]!(w.h.ctx, { computerId: w.id });
  g.open();
  assert.match(await p, /^refused/); assert.deepEqual(asked, ["start", "stop"]);
  assert.equal(w.h.rows("SELECT 1 FROM computers_recordings").length, 0);
});

test("B13 browser: the service lost dana's hold, and omar takes over while it is told again: it ends with omar", async () => {
  const g = gate(); let wait = false; let told = 0;
  const s = browser({ takeover: async () => { told++; if (wait) { wait = false; await g.p; } } });
  try {
    const { dana, omar, hold, hand } = two();
    await tool["computers.browser.take_over"]!(dana.ctx, A);
    s.lose(); wait = true; const before = told;
    const p = said(tool["computers.browser.preview"]!(omar.ctx, A)); await tick();
    assert.equal(told, before + 1);
    await tool["computers.browser.give_back"]!(dana.ctx, A);
    hand();
    await tool["computers.browser.take_over"]!(omar.ctx, A);
    g.open(); await p;
    assert.deepEqual(hold(), [OMAR]); assert.equal(s.holder(), OMAR, "the browser service was left with dana");
  } finally { bindSpaceBrowser(null); }
});

test("B14 browser: dana gives back while the service is told again that she has the controls: it ends with nobody", async () => {
  const g = gate(); let wait = false; let told = 0;
  const s = browser({ takeover: async () => { told++; if (wait) { wait = false; await g.p; } } });
  try {
    const { dana, omar, hold } = two();
    await tool["computers.browser.take_over"]!(dana.ctx, A);
    s.lose(); wait = true; const before = told;
    const p = said(tool["computers.browser.preview"]!(omar.ctx, A)); await tick();
    assert.equal(told, before + 1);
    await tool["computers.browser.give_back"]!(dana.ctx, A);
    g.open(); await p;
    assert.deepEqual(hold(), []); assert.equal(s.holder(), undefined, "the browser service still believes dana has the controls");
  } finally { bindSpaceBrowser(null); }
});

/** A desktop that knows who has its controls. What it is told counts from the moment it lands there, not from when it was sent. */
async function desktop(o: { take?: (n: number) => Promise<void>; back?: (n: number) => Promise<void> }) {
  const w = await world(); let holder: string | undefined; let takes = 0; let backs = 0;
  const take = w.d.host.takeover.bind(w.d.host); const back = w.d.host.giveBack.bind(w.d.host);
  w.d.host.takeover = async (a) => { takes++; await o.take?.(takes); await take(a); holder = a.personId; };
  w.d.host.giveBack = async (id) => { backs++; await o.back?.(backs); await back(id); holder = undefined; };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  return { ...w, omar, holder: () => holder, takes: () => takes, backs: () => backs };
}

test("B15 desktop: dana's take-over lands after she gave back and omar took over: the desktop ends with omar", async () => {
  const g = gate(); const w = await desktop({ take: async (n) => { if (n === 1) await g.p; } });
  const p = said(takeOver(w.h.ctx, { computerId: w.id })); await tick();
  assert.equal(w.takes(), 1);
  await tool["computers.give_back"]!(w.h.ctx, { computerId: w.id });
  await takeOver(w.omar.ctx, { computerId: w.id });
  assert.equal(w.holder(), OMAR);
  g.open(); assert.match(await p, /^refused/);
  assert.equal(row(w)["takeover_by"], OMAR); assert.equal(w.holder(), OMAR, "the desktop was left with dana");
});

test("B16 desktop: omar's second give back lands after dana took over: the desktop ends with dana", async () => {
  const g = gate(); const w = await desktop({ back: async (n) => { if (n === 2) await g.p; } });
  await takeOver(w.omar.ctx, { computerId: w.id });
  const both = [1, 2].map(() => said(tool["computers.give_back"]!(w.omar.ctx, { computerId: w.id }))); await both[0];
  await takeOver(w.h.ctx, { computerId: w.id });
  assert.equal(w.holder(), DANA);
  g.open(); await both[1];
  assert.equal(row(w)["takeover_by"], DANA); assert.equal(w.holder(), DANA, "the desktop thinks nobody has the controls");
});

for (const how of ["asked to sleep", "looked at", "idle"] as const)
test(`B17 desktop: an old answer says it stopped on its own (${how}), after dana took over`, async () => {
  const w = await world(); const g = gate(); let probes = 0;
  const real = w.d.host.probe.bind(w.d.host);
  w.d.host.probe = async (id) => { const r = await real(id); if (++probes > 1) return r; await g.p; return { ...r, running: false }; };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  const id = { computerId: w.id };
  const p = said(how === "idle" ? sleepIdle(w.h.ctx) : how === "looked at" ? get(omar.ctx, id) : sleep(omar.ctx, id)); await tick();
  assert.equal(probes, 1);
  await takeOver(w.h.ctx, id);
  g.open(); await p;
  assert.deepEqual([row(w)["state"], row(w)["takeover_by"]], ["takeover", DANA], "dana's turn was ended by an answer from before it");
});

test("B18 desktop: it stopped while a recording was saved, and dana took it over again: her old give back leaves it with her", async () => {
  const g = gate(); const w = await desktop({}); let stops = 0; let gone = false;
  const real = w.d.host.probe.bind(w.d.host);
  w.d.host.probe = async (id) => ({ ...(await real(id)), ...(gone ? { running: false } : {}) });
  w.d.host.record = async (a) => { if (a.action === "stop") { stops++; await g.p; } return {}; };
  const id = { computerId: w.id };
  await takeOver(w.h.ctx, id); await recordStart(w.h.ctx, id);
  const p = said(tool["computers.give_back"]!(w.h.ctx, id)); await tick();
  assert.equal(stops, 1);
  gone = true; await get(w.h.ctx, id); assert.equal(row(w)["state"], "error"); gone = false;
  await takeOver(w.h.ctx, id);
  g.open(); assert.match(await p, /^answered/);
  assert.deepEqual([row(w)["state"], row(w)["takeover_by"], w.holder()], ["takeover", DANA, DANA]);
  assert.equal(w.backs(), 0, "the desktop was told to end the turn that dana had just begun");
});

test("B19 desktop: it begins to sleep at any moment of a take-over: it is never given out while it stops", async () => {
  let met = 0;
  for (let after = 0; after <= 30; after++) {
    const w = await world(); const g = gate();
    const t = said(takeOver(w.h.ctx, { computerId: w.id }));
    for (let i = 0; i < after; i++) await Promise.resolve();
    // she has them already: nothing puts it to sleep any more
    if (row(w)["state"] !== "working") { await t; continue; }
    met++;
    const stop = whileStopping(w.id, async () => { await g.p; setComputer(w.h.ctx.db, w.id, { state: "asleep" }); });
    await tick(5);
    const during = computerBy(w.h.ctx.db, w.id)?.state;
    g.open(); await stop;
    assert.equal(during, "working", `given out while it was stopping (${after} steps in)`);
    assert.match(await t, /^answered/); assert.equal(row(w)["takeover_by"], DANA);
  }
  assert.ok(met > 1, `the stop never fell into the take-over (${met})`);
});
