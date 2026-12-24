// Pictures and steps begun before a take-over, two people taking the controls at once, and a take-over that fails or is given back halfway. A1 to A5 are guard's attacks.
import test from "node:test";
import assert from "node:assert/strict";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import type { ProfileRow, SpaceBrowser } from "../sbrowser/port.ts";
import { resetRoom } from "../sbrowser/room.ts";
import { asPerson, DANA, harness, INTAKE, OMAR } from "../fixtures/harness.ts";
import { bindFill } from "../projections.ts";
import { takeOver, wake } from "../handlers/lifecycle.ts";
import { screenshot, stream } from "../handlers/record.ts";
import { tool, world, PNG } from "./tools.fixture.ts";
import { ToolError } from "../handlers/tools/common.ts";

const SECRET = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open }; };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const respond = { "agents.share_class": () => ({ ownerId: DANA, class: "shared", people: [OMAR] }) };

function browser(o: { preview?: () => Promise<void>; act?: () => Promise<void>; shot?: () => Promise<void>; point?: () => Promise<void> }) {
  const seen: string[] = []; let holder: string | undefined;
  const sb = {
    available: async () => true,
    tool: async (a: { tool: string }) => {
      if (a.tool === "chrome_judge") return { judged: true, act: "none", kind: "none", why: "", cantTell: false, origin: "https://x.test", path: "/", stable: "" };
      seen.push(a.tool);
      if (a.tool === "chrome_open") await o.act?.();
      return { ok: true, tabId: "t1", url: "https://x.test/", title: "X", loading: false, tabs: [] };
    },
    downloads: async () => [], downloadRead: async () => new Uint8Array(), downloadAck: async () => undefined,
    takeover: async (a: { personId: string }) => { holder = a.personId; seen.push("takeover"); },
    giveBack: async () => { holder = undefined; },
    preview: async () => { seen.push("preview"); await o.preview?.(); return { bytes: SECRET, width: 1, height: 1 }; },
    pointer: async () => { await o.point?.(); return { pointer: { x: 7, y: 9 } }; },
    screenshot: async () => { seen.push(`screenshot while held by ${holder ?? "nobody"}`); await o.shot?.(); return { bytes: SECRET, width: 1, height: 1 }; },
    stream: async () => ({ transport: "mjpeg", url: "http://x" }),
    sessions: async () => [], signOut: async () => true, profileUsed: async () => false,
    importChrome: async () => ({ bytes: 0 }), stop: async () => undefined, forget: async () => undefined,
    profiles: async () => ({ profiles: [{ profileId: "agt_dex", running: true, tabs: 1, busy: false, takeover: !!holder, viewers: 0, lastActiveAt: 1, held: 0, paused: false }] as ProfileRow[], maxRunning: 6 }),
    health: async () => ({ ok: true }),
  };
  bindSpaceBrowser(sb as unknown as SpaceBrowser);
  return seen;
}

test("A1 preview begun before the take-over is not handed out", async () => {
  const g = gate(); browser({ preview: () => g.p });
  try {
    const dana = harness({ principal: { kind: "person", id: DANA }, manager: false, respond });
    const omar = harness({ raw: dana.raw, principal: { kind: "person", id: OMAR }, manager: false, respond });
    const p = tool["computers.browser.preview"]!(omar.ctx, { agentId: "agt_dex" });
    await tick();
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_dex" });
    g.open();
    const got = await p;
    assert.equal(got.png, undefined, `omar got a picture, state ${got.state}`);
  } finally { bindSpaceBrowser(null); }
});

for (const when of ["during the act", "during the picture"] as const)
test(`A2 shared browser: agent step, take-over ${when}: no picture kept`, async () => {
  const g = gate(); resetRoom();
  const seen = browser(when === "during the act" ? { act: () => g.p } : { shot: () => g.p });
  try {
    const dana = harness({ principal: { kind: "person", id: DANA }, manager: false, respond });
    const dex = harness({ raw: dana.raw, principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
    dex.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
    const p = tool["computers.chrome.open"]!(dex.ctx, { url: "https://x.test/" }).catch((e: unknown) => ({ err: JSON.stringify(e) }));
    for (let i = 0; i < 50 && !seen.some((s) => s === (when === "during the act" ? "chrome_open" : "screenshot while held by nobody")); i++) await tick();
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_dex" });
    g.open();
    const out = await p;
    if (when === "during the act") assert.match(JSON.stringify(out), /may have been done/);
    assert.ok(seen.includes("takeover"));
    assert.equal(dex.calls("files.create").length, 0, "a picture was kept in Files after the take-over");
  } finally { bindSpaceBrowser(null); }
});

test("A3 desktop: two people take the controls together, one wins and the other has no view", async () => {
  const w = await world(); const g = gate();
  const real = w.d.host.takeover.bind(w.d.host);
  w.d.host.takeover = async (a) => { await g.p; return real(a); };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  // listened to from the start: the second is refused at once, before the desktop answers the first
  const both = Promise.allSettled([takeOver(w.h.ctx, { computerId: w.id }), takeOver(omar.ctx, { computerId: w.id })]);
  await tick(); g.open();
  const r = await both;
  assert.deepEqual(r.map((x) => x.status), ["fulfilled", "rejected"], "both were given the controls, or neither");
  assert.deepEqual(w.h.rows("SELECT state, takeover_by FROM computers_computers"), [{ state: "takeover", takeover_by: "usr_dana" }]);
});

test("A4 desktop: an agent's own picture begun before the take-over is not kept", async () => {
  const g = gate(); let asked = false;
  const w = await world({ answers: { screen_screenshot: async () => { asked = true; await g.p; return { png: PNG, width: 1280, height: 800 }; } } });
  const p = tool["computers.screen.screenshot"]!(w.agent().ctx, {}).catch((e: unknown) => ({ err: JSON.stringify(e) }));
  for (let i = 0; i < 50 && !asked; i++) await tick();
  assert.ok(asked);
  await takeOver(w.h.ctx, { computerId: w.id });
  g.open();
  const out = await p;
  assert.equal(w.agent().calls("files.create").length, 0, "kept");
});

test("A5 desktop: a step's picture (click) that ends after the take-over is not kept", async () => {
  const g = gate(); let asked = false;
  const w = await world({ answers: { screen_click: async () => { asked = true; await g.p; return { ok: true, frame: PNG }; } } });
  const p = tool["computers.screen.click"]!(w.agent().ctx, { x: 5, y: 5 }).catch((e: unknown) => ({ err: JSON.stringify(e) }));
  for (let i = 0; i < 50 && !asked; i++) await tick();
  assert.ok(asked, "the click never reached the desktop: " + JSON.stringify(await Promise.race([p, tick(10)])));
  await takeOver(w.h.ctx, { computerId: w.id });
  g.open();
  const out = await p;
  assert.equal(w.agent().calls("files.create").length, 0, "kept");
});

const said = (p: Promise<unknown>): Promise<string> => p.then((x) => `answered ${JSON.stringify(x)}`, (e: unknown) => JSON.stringify(e));
const state = (w: Awaited<ReturnType<typeof world>>) => w.h.rows("SELECT state, takeover_by, last_frame_file FROM computers_computers")[0];

test("A6 where the pointer is, asked before the take-over, is told to nobody after it", async () => {
  const g = gate(); browser({ point: () => g.p });
  try {
    const dana = harness({ principal: { kind: "person", id: DANA }, manager: false, respond });
    const omar = harness({ raw: dana.raw, principal: { kind: "person", id: OMAR }, manager: false, respond });
    const p = tool["computers.browser.pointer"]!(omar.ctx, { agentId: "agt_dex" });
    await tick();
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_dex" });
    g.open();
    assert.deepEqual(await p, { state: "held", by: DANA });
  } finally { bindSpaceBrowser(null); }
});

test("A7 desktop: a person's picture that a take-over cuts across is kept nowhere, not even when the controls are back by then", async () => {
  for (const back of [false, true]) {
    const w = await world(); const g = gate(); let asked = false;
    const real = w.d.host.screenshot.bind(w.d.host);
    w.d.host.screenshot = async (id) => { asked = true; await g.p; return real(id); };
    const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
    const p = said(screenshot(omar.ctx, { computerId: w.id }));
    for (let i = 0; i < 50 && !asked; i++) await tick();
    assert.ok(asked);
    await takeOver(w.h.ctx, { computerId: w.id });
    if (back) await tool["computers.give_back"]!(w.h.ctx, { computerId: w.id });
    g.open();
    assert.match(await p, back ? /took the controls while the picture was made/ : /controls/);
    assert.equal(omar.calls("files.create").length, 0, "kept");
    assert.equal(state(w)!["last_frame_file"], null);
  }
});

test("A17 desktop: while somebody has the controls the desktop is not even asked for another person's picture", async () => {
  const w = await world(); let asked = 0;
  const real = w.d.host.screenshot.bind(w.d.host);
  w.d.host.screenshot = async (id) => { asked += 1; return real(id); };
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  await takeOver(w.h.ctx, { computerId: w.id });
  assert.match(await said(screenshot(omar.ctx, { computerId: w.id })), /controls/);
  assert.equal(asked, 0, "a picture of what the person at the controls sees was made");
  await tool["computers.give_back"]!(w.h.ctx, { computerId: w.id });
  await screenshot(omar.ctx, { computerId: w.id });
  assert.equal(asked, 1, "after the controls are back the picture is made");
});

test("A8 desktop: what the person at the controls sees never becomes the picture others see", async () => {
  const w = await world({ answers: { screen_click: () => ({ ok: true, frame: PNG }) } });
  await takeOver(w.h.ctx, { computerId: w.id });
  w.d.rebind();
  await screenshot(w.h.ctx, { computerId: w.id });
  await tool["computers.screen.screenshot"]!(w.h.ctx, { computerId: w.id });
  await tool["computers.screen.click"]!(w.h.ctx, { computerId: w.id, x: 5, y: 5 });
  assert.equal(state(w)!["last_frame_file"], null);
  assert.deepEqual(w.h.rows("SELECT frame_file_id FROM computers_timeline WHERE tool LIKE '%click%'").map((r) => r["frame_file_id"]), [null]);
});

test("A9 desktop: an address that goes past Vyre is given to nobody", async () => {
  const w = await world();
  w.d.host.stream = async (a) => ({ transport: "ws", url: `ws://10.0.0.7:7119/ws?token=${a.ticket}` });
  w.d.rebind();
  const got = await said(stream(w.h.ctx, { computerId: w.id }));
  assert.match(got, /no_live_view/);
  assert.doesNotMatch(got, /10\.0\.0\.7/);
});

test("A10 desktop: a take-over the desktop refuses gives the controls back to the agent", async () => {
  const w = await world();
  w.d.host.takeover = async () => { throw new Error("the desktop is away"); };
  w.d.rebind();
  assert.doesNotMatch(await said(takeOver(w.h.ctx, { computerId: w.id })), /^answered/);
  assert.deepEqual([state(w)!["state"], state(w)!["takeover_by"]], ["working", null]);
});

test("A11 desktop: controls given back before the desktop answered, and taken by somebody else: the first is refused, and the second keeps them whatever the desktop says to the first", async () => {
  for (const answer of ["yes", "no"]) {
    const w = await world(); const g = gate(); let asked = 0;
    const real = w.d.host.takeover.bind(w.d.host);
    w.d.host.takeover = async (a) => {
      if (++asked === 1) { await g.p; if (answer === "no") throw new Error("the desktop is away"); }
      return real(a);
    };
    const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
    const first = said(takeOver(w.h.ctx, { computerId: w.id }));
    for (let i = 0; i < 50 && asked === 0; i++) await tick();
    await tool["computers.give_back"]!(w.h.ctx, { computerId: w.id });
    await takeOver(omar.ctx, { computerId: w.id });
    g.open();
    assert.doesNotMatch(await first, /^answered/);
    assert.deepEqual([state(w)!["state"], state(w)!["takeover_by"]], ["takeover", OMAR]);
  }
});

test("A12 a step that fails after somebody took the controls says that it may have been done", async () => {
  const g = gate(); let asked = false;
  const w = await world({ answers: { screen_click: async () => { asked = true; await g.p; throw new Error("socket hang up"); } } });
  const p = said(tool["computers.screen.click"]!(w.agent().ctx, { x: 5, y: 5 }));
  for (let i = 0; i < 50 && !asked; i++) await tick();
  await takeOver(w.h.ctx, { computerId: w.id });
  g.open();
  assert.match(await p, /may have been done/);
  resetRoom(); const g2 = gate(); const seen = browser({ act: async () => { await g2.p; throw new Error("socket hang up"); } });
  try {
    const dana = harness({ principal: { kind: "person", id: DANA }, manager: false, respond });
    const dex = harness({ raw: dana.raw, principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
    dex.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
    const q = said(tool["computers.chrome.open"]!(dex.ctx, { url: "https://x.test/" }));
    for (let i = 0; i < 50 && !seen.includes("chrome_open"); i++) await tick();
    assert.ok(seen.includes("chrome_open"), seen.join());
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_dex" });
    g2.open();
    assert.match(await q, /may have been done/);
  } finally { bindSpaceBrowser(null); }
});

test("A13 desktop: a step still being looked at when somebody takes the controls is never sent", async () => {
  const g = gate(); let asked = false;
  const w = await world({ answers: { screen_app: async () => { asked = true; await g.p; return { app: "Thunderbird", title: "Inbox", browser: false }; } } });
  const p = said(tool["computers.screen.click"]!(w.agent().ctx, { x: 5, y: 5 }));
  for (let i = 0; i < 50 && !asked; i++) await tick();
  assert.ok(asked);
  await takeOver(w.h.ctx, { computerId: w.id });
  g.open();
  assert.doesNotMatch(await p, /^answered/);
  assert.equal(w.d.named("screen_click").length, 0, "the click reached the desktop");
});

test("A16 desktop: a step that waits for its Vault channel when somebody takes the controls is never sent", async () => {
  const g = gate(); let asked = false;
  const w = await world();
  const dex = asPerson(w.h, { kind: "agent", id: INTAKE }, { actingFor: DANA, respond });
  w.d.rebind();
  bindFill({ url: () => "http://vyre.test/fill", issue: async () => { asked = true; await g.p; return { fillToken: "t".repeat(24), revoke: () => undefined }; } });
  try {
    const p = said(tool["computers.screen.scroll"]!(dex.ctx, { x: 5, y: 5, dy: 100 }));
    for (let i = 0; i < 50 && !asked; i++) await tick();
    assert.ok(asked, "the step never asked for its channel: " + (await Promise.race([p, tick().then(() => "still waiting")])));
    await takeOver(w.h.ctx, { computerId: w.id });
    g.open();
    assert.match(await p, /profile_held|has the controls/);
    assert.equal(w.d.named("screen_scroll").length, 0, "the scroll reached the desktop");
  } finally { bindFill(null); }
});

const opening = async (act: (n: number, g: Promise<void>) => Promise<void>) => {
  resetRoom(); const g = gate(); let n = 0;
  const seen = browser({ act: () => act(++n, g.p) });
  const dana = harness({ principal: { kind: "person", id: DANA }, manager: false, respond });
  const dex = harness({ raw: dana.raw, principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
  dex.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
  const sent = () => seen.filter((x) => x === "chrome_open").length;
  const p = said(tool["computers.chrome.open"]!(dex.ctx, { url: "https://x.test/" }));
  const until = async (count: number) => { for (let i = 0; i < 50 && sent() < count; i++) await tick(); assert.equal(sent(), count); };
  return { p, g, sent, until, take: () => tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_dex" }) };
};

test("A14 shared browser: a step that waits for room is not sent once somebody has the controls", async () => {
  const o = await opening(async (n, g) => { if (n === 1) { await g; throw new ToolError("unavailable", "The browser service is full.", "browser_full"); } });
  try {
    await o.until(1);
    await o.take();
    o.g.open();
    assert.doesNotMatch(await o.p, /^answered/);
    assert.equal(o.sent(), 1, "it was sent again");
  } finally { bindSpaceBrowser(null); }
});

test("A15 shared browser: a second try that fails after somebody took the controls says that it may have been done", async () => {
  const o = await opening(async (n, g) => {
    if (n === 1) throw new ToolError("paused", "Somebody has the controls.");
    await g; throw new Error("socket hang up");
  });
  try {
    await o.until(2);
    await o.take();
    o.g.open();
    assert.match(await o.p, /may have been done/);
  } finally { bindSpaceBrowser(null); }
});
