// What a person does with an agent's browser (sbrowser/handlers.ts): list the ones they may watch, open the live view, take over, give back. An Assistant's browser is its person's alone, a team agent's goes
// to its owner, never to an admin for being one, and an agent never uses these (it drives its own profile with its tools).
import test from "node:test";
import assert from "node:assert/strict";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import { browserStreamInput, browserStreamOpen, browserStreamSees } from "../sbrowser/handlers.ts";
import type { ProfileRow, SpaceBrowser } from "../sbrowser/port.ts";
import { resetAgentInfo } from "../sbrowser/agentinfo.ts";
import { askerProfileId } from "../sbrowser/policy.ts";
import { ToolError } from "../handlers/tools/common.ts";
import { asPerson, codeOf, DANA, harness, OMAR } from "../fixtures/harness.ts";
import { onTakeOver } from "../live-views.ts";
import { tool } from "./tools.fixture.ts";

const WATCHER = "usr_watcher";
const AGENTS: Record<
  string,
  { ownerId: string; class: "private" | "personal" | "shared" | "space"; people: string[] }
> = {
  agt_dana_ast: { ownerId: DANA, class: "private", people: [] },
  agt_dex: { ownerId: DANA, class: "space", people: [] },
  agt_mine: { ownerId: DANA, class: "personal", people: [] },
  agt_named: { ownerId: DANA, class: "shared", people: [WATCHER] },
};
const row = (profileId: string, over: Partial<ProfileRow> = {}): ProfileRow => ({
  profileId,
  running: true,
  tabs: 2,
  busy: false,
  takeover: false,
  viewers: 0,
  lastActiveAt: 1_760_000_000_000,
  held: 0,
  paused: false,
  ...over,
});

const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
);
let sessionsNow: () => Array<{ site: string; since: number; lastSeen: number }> = () => [];
const signedOut: string[] = [];
/** Profiles that hold Chrome data in the fake service (an agent that has browsed before). */
const warmUsed = new Set<string>();
/** What the fake service says the agent last did on its page. */
let ptr: {
  seq: number;
  tool: string;
  x: number;
  y: number;
  at: number;
  box?: { x: number; y: number; w: number; h: number };
  label?: string;
} | null = null;
function rig() {
  const rows = new Map<string, ProfileRow>([
    ["agt_named", row("agt_named")],
    ["agt_dana_ast", row("agt_dana_ast")],
    ["agt_dex", row("agt_dex", { bridge: { connected: 1, hello: true, optin: true } })],
    ["agt_mine", row("agt_mine")],
    ["agt_gone", row("agt_gone")],
  ]);
  const seen: string[] = [];
  const sb: SpaceBrowser = {
    async available() {
      return true;
    },
    async tool() {
      return {};
    },
    async downloads() {
      return [];
    },
    async downloadRead() {
      return new Uint8Array();
    },
    async downloadAck() {},
    async takeover(a) {
      const r = rows.get(a.profileId)!;
      if (r.takeoverBy && r.takeoverBy !== a.personId)
        throw new ToolError("bad_input", "Someone else has the controls.");
      rows.set(a.profileId, { ...r, takeover: true, takeoverBy: a.personId });
      seen.push(`takeover ${a.profileId} ${a.personId}`);
    },
    async giveBack(id) {
      const { takeoverBy: _t, ...r } = rows.get(id)!;
      rows.set(id, { ...r, takeover: false });
      seen.push(`give_back ${id}`);
    },
    async preview(id) {
      seen.push(`preview ${id}`);
      const r = rows.get(id);
      return r?.running ? { bytes: PNG_1X1, width: 1, height: 1 } : { asleep: true as const };
    },
    async screenshot(id) {
      seen.push(`screenshot ${id}`);
      return { bytes: PNG_1X1, width: 1, height: 1 };
    },
    async stream(a) {
      seen.push(`stream ${a.profileId}`);
      return {
        transport: "mjpeg",
        url: `http://10.0.0.2:7002/stream?t=abc&p=${a.profileId}`,
        ws: "ws://10.0.0.2:7002/ws?t=abc",
      };
    },
    async sessions() {
      return sessionsNow();
    },
    async signOut(_p, site) {
      signedOut.push(site);
      return true;
    },
    async profileUsed(id) {
      return warmUsed.has(id);
    },
    async pointer(id) {
      seen.push(`pointer ${id}`);
      const r = rows.get(id);
      return r?.running ? { pointer: ptr } : { asleep: true as const };
    },
    async warm(a) {
      seen.push(`warm ${a.profileId}`);
      rows.set(a.profileId, row(a.profileId));
    },
    async importChrome() {
      return { bytes: 0 };
    },
    async stop() {},
    async forget() {},
    async profiles() {
      return { profiles: [...rows.values()], maxRunning: 6 };
    },
    async health() {
      return { ok: true };
    },
  };
  bindSpaceBrowser(sb);
  return { seen, rows };
}
/** What the fake Gate and tasks answer (tests set them): the holds waiting, each task's title and what the caller may do on it. */
let heldHolds: Array<{
  id: string;
  capName: string;
  taskId: string;
  principal: { kind: string; id: string };
  createdAt: number;
}> = [];
let heldTasks: Record<string, { title: string; actions: Array<{ key: string }> }> = {};
let gateDown = false;
const respond = {
  "gate.holds.list": () => {
    if (gateDown) throw new Error("gate down");
    return { holds: heldHolds };
  },
  "tasks.get": (i: Record<string, unknown>) => {
    const t = heldTasks[String(i["taskId"])];
    if (!t) throw new Error("no such task");
    return { task: t };
  },
  "agents.share_class": (i: Record<string, unknown>) => {
    const a = AGENTS[String(i["agentId"])];
    if (!a) throw new Error("no such agent");
    return a;
  },
};
const as = (person: string, manager = true) => harness({ principal: { kind: "person", id: person }, manager, respond });
const off = (): void => bindSpaceBrowser(null);

test("a person sees the browsers they may watch: an owner their own, and an admin of the Space nobody else's", async () => {
  rig();
  try {
    const dana = await tool["computers.browser.profiles"]!(as(DANA, false).ctx, {});
    assert.deepEqual(
      dana.profiles.map((p: { agentId: string; access: string }) => [p.agentId, p.access]),
      [
        ["agt_named", "owner"],
        ["agt_dana_ast", "owner"],
        ["agt_dex", "owner"],
        ["agt_mine", "owner"],
      ],
      "Dana sees hers; agt_gone has no agent and is left out",
    );
    assert.equal(dana.maxRunning, 6);
    const omar = await tool["computers.browser.profiles"]!(as(OMAR, true).ctx, {});
    assert.deepEqual(omar.profiles, [], "an admin sees none of Dana's either");
    const member = await tool["computers.browser.profiles"]!(as(OMAR, false).ctx, {});
    assert.deepEqual(member.profiles, [], "a member who is not an admin sees none of Dana's");
    const dex = dana.profiles.find((p: { agentId: string }) => p.agentId === "agt_dex");
    assert.deepEqual(
      [dex.paired, dex.running, dex.tabs, dex.busy],
      [true, true, 2, false],
      "paired means Vyre for Chrome is connected and was told the Space",
    );
    assert.equal(dana.profiles.find((p: { agentId: string }) => p.agentId === "agt_mine").paired, false);
  } finally {
    off();
  }
});

test("an agent shared with named people may be watched by them and taken over only by its owner, also when they are an admin", async () => {
  const r = rig();
  try {
    const w = as(WATCHER, false);
    assert.deepEqual(
      (await tool["computers.browser.profiles"]!(w.ctx, {})).profiles.map((p: { agentId: string; access: string }) => [
        p.agentId,
        p.access,
      ]),
      [["agt_named", "viewer"]],
    );
    assert.match((await tool["computers.browser.stream"]!(w.ctx, { agentId: "agt_named" })).url, /stream/);
    for (const manager of [false, true])
      await assert.rejects(
        () => tool["computers.browser.take_over"]!(as(WATCHER, manager).ctx, { agentId: "agt_named" }),
        (e) => codeOf(e) === "permission.no_grant" && JSON.stringify(e).includes("Only its owner takes over."),
      );
    await assert.rejects(
      () => tool["computers.browser.stream"]!(w.ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
      "not shared with them",
    );
    assert.deepEqual(r.seen, ["stream agt_named"]);
  } finally {
    off();
  }
});

test("the live view is for the same people, and it gives a ticketed address that is not the browser's WebSocket for the host's relay", async () => {
  const r = rig();
  try {
    const own = await tool["computers.browser.stream"]!(as(DANA, false).ctx, { agentId: "agt_dex" });
    assert.equal(own.transport, "mjpeg");
    assert.match(own.url, /^\/browsers\/agt_dex\/stream\?ticket=cpt_/);
    assert.match(own.ws, /^\/browsers\/agt_dex\/ws\?ticket=cpt_/);
    assert.ok(
      !JSON.stringify(own).includes("10.0.0.2"),
      "the browser service's own address stays in the Space: the viewer gets the Space's relay",
    );
    assert.ok(own.expiresAt > 1_760_000_000_000);
    await tool["computers.browser.stream"]!(as(WATCHER, false).ctx, { agentId: "agt_named" });
    for (const [who, agentId] of [
      [OMAR, "agt_dex"],
      [OMAR, "agt_named"],
      [OMAR, "agt_dana_ast"],
      [OMAR, "agt_mine"],
    ] as const) {
      await assert.rejects(
        () => tool["computers.browser.stream"]!(as(who, true).ctx, { agentId }),
        (e) => codeOf(e) === "permission.no_grant",
        `${who} ${agentId}`,
      );
    }
    await assert.rejects(
      () => tool["computers.browser.stream"]!(as(OMAR, false).ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
      "a member who is not an admin",
    );
    await assert.rejects(
      () => tool["computers.browser.stream"]!(as(DANA).ctx, { agentId: "agt_nobody" }),
      (e) => codeOf(e) === "validation.not_found",
    );
    await assert.rejects(
      () => tool["computers.browser.stream"]!(as(DANA).ctx, { agentId: "../etc" }),
      (e) => codeOf(e) === "validation.not_found",
    );
    assert.deepEqual(r.seen, ["stream agt_dex", "stream agt_named"], "refused calls never reached the browser");
  } finally {
    off();
  }
});

test("the relay spends a ticket once, for the same agent, and tells whether the person may send input", async () => {
  const r = rig();
  try {
    const dana = as(DANA, false);
    const view = await tool["computers.browser.stream"]!(dana.ctx, { agentId: "agt_dex" });
    const ticket = /ticket=(cpt_\w+)/.exec(view.url)![1]!;
    const open = await browserStreamOpen(dana.ctx, { ticket, agentId: "agt_dex" });
    assert.deepEqual(
      open && [open.personId, open.input, open.url.includes("10.0.0.2")],
      [DANA, false, true],
      "frames only: nobody holds the controls",
    );
    assert.equal(await browserStreamOpen(dana.ctx, { ticket, agentId: "agt_dex" }), null, "one use");
    const again = /ticket=(cpt_\w+)/.exec(
      (await tool["computers.browser.stream"]!(dana.ctx, { agentId: "agt_dex" })).url,
    )![1]!;
    assert.equal(
      await browserStreamOpen(dana.ctx, { ticket: again, agentId: "agt_scout" }),
      null,
      "another agent's browser",
    );
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_dex" });
    const mine = /ticket=(cpt_\w+)/.exec(
      (await tool["computers.browser.stream"]!(dana.ctx, { agentId: "agt_dex" })).url,
    )![1]!;
    const taken = await browserStreamOpen(dana.ctx, { ticket: mine, agentId: "agt_dex" });
    assert.equal(taken?.input, true, "a take-over ticket for the person who holds the controls");
    assert.equal(await browserStreamInput(dana.ctx, { agentId: "agt_dex" }), true);
    assert.equal(await browserStreamInput(as(OMAR).ctx, { agentId: "agt_dex" }), false);
    assert.ok(r.seen.length > 0);
  } finally {
    off();
  }
});

test("take over and give back are its owner's, an admin gets neither; an agent handed over while the old owner has the controls goes to the new owner", async () => {
  const r = rig();
  try {
    const h = as(DANA, false);
    const t = await tool["computers.browser.take_over"]!(h.ctx, { agentId: "agt_dex" });
    assert.deepEqual([t.profile.agentId, t.profile.takeoverBy, t.profile.access], ["agt_dex", DANA, "owner"]);
    const omar = harness({ raw: h.raw, principal: { kind: "person", id: OMAR }, manager: true, respond }).ctx;
    for (const cap of ["take_over", "give_back"])
      await assert.rejects(
        () => tool[`computers.browser.${cap}`]!(omar, { agentId: "agt_dex" }),
        (e) => codeOf(e) === "permission.no_grant",
        `${cap} by an admin`,
      );
    assert.deepEqual(r.seen, ["takeover agt_dex usr_dana"], "nothing of the admin's reached the browser");
    // Dana hands the agent to Omar and still has the controls
    AGENTS["agt_dex"] = { ownerId: OMAR, class: "space", people: [] };
    for (const cap of ["take_over", "give_back"])
      await assert.rejects(
        () => tool[`computers.browser.${cap}`]!(h.ctx, { agentId: "agt_dex" }),
        (e) => codeOf(e) === "permission.no_grant",
        `${cap} by the owner before`,
      );
    assert.equal((await tool["computers.browser.take_over"]!(omar, { agentId: "agt_dex" })).profile.takeoverBy, OMAR);
    const back = await tool["computers.browser.give_back"]!(omar, { agentId: "agt_dex" });
    assert.equal(back.profile.takeoverBy, undefined);
    assert.deepEqual(r.seen, [
      "takeover agt_dex usr_dana",
      "give_back agt_dex",
      `takeover agt_dex ${OMAR}`,
      "give_back agt_dex",
    ]);
  } finally {
    AGENTS["agt_dex"] = { ownerId: DANA, class: "space", people: [] };
    off();
  }
});

test("an agent never uses these, and with no Space browser they say so", async () => {
  rig();
  try {
    const agent = harness({ principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
    for (const cap of [
      "computers.browser.profiles",
      "computers.browser.stream",
      "computers.browser.take_over",
      "computers.browser.give_back",
    ]) {
      await assert.rejects(
        () => tool[cap]!(agent.ctx, { agentId: "agt_dex" }),
        (e) => codeOf(e) === "permission.no_grant",
        cap,
      );
    }
  } finally {
    off();
  }
  for (const cap of [
    "computers.browser.profiles",
    "computers.browser.stream",
    "computers.browser.take_over",
    "computers.browser.give_back",
  ]) {
    await assert.rejects(
      () => tool[cap]!(as(DANA).ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "provider.unavailable",
      cap,
    );
  }
});

test("a profile row says running, asleep or waiting with the line, and a browser waiting for room is listed before it ever started", async () => {
  const r = rig();
  r.rows.set("agt_dex", { ...r.rows.get("agt_dex")!, running: false });
  try {
    const dana = as(DANA, false);
    dana.db.run(
      "INSERT INTO computers_claim (claim_key, kind, host, state, since, note) VALUES ('agt_named', 'browser', 'space', 'waiting', 1, 'Waiting for room on the Space server.')",
    );
    dana.db.run(
      "INSERT INTO computers_claim (claim_key, kind, host, state, since, note) VALUES ('agt_mine', 'browser', 'space', 'waiting', 1, 'Waiting for room on the Space server.')",
    );
    r.rows.delete("agt_mine");
    const out = (await tool["computers.browser.profiles"]!(dana.ctx, {})).profiles as Array<{
      agentId: string;
      state: string;
      line?: string;
    }>;
    const by = Object.fromEntries(out.map((p) => [p.agentId, [p.state, p.line]]));
    assert.deepEqual(by["agt_dex"], ["asleep", undefined]);
    assert.deepEqual(by["agt_dana_ast"], ["running", undefined]);
    assert.deepEqual(by["agt_named"], ["waiting", "Waiting for room on the Space server."]);
    assert.deepEqual(
      by["agt_mine"],
      ["waiting", "Waiting for room on the Space server."],
      "listed though the service never saw it",
    );
  } finally {
    off();
  }
});

test("the sites a browser is signed in to are listed for people who may watch, and signing out is for the owner", async () => {
  rig();
  sessionsNow = () => [{ site: "app.clio.com", since: 5, lastSeen: 6 }];
  signedOut.length = 0;
  try {
    const w = as(WATCHER, false);
    assert.deepEqual((await tool["computers.browser.sessions"]!(w.ctx, { agentId: "agt_named" })).sessions, [
      { site: "app.clio.com", since: 5, lastSeen: 6 },
    ]);
    await assert.rejects(
      () => tool["computers.browser.sessions"]!(w.ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    await assert.rejects(
      () => tool["computers.browser.sign_out"]!(w.ctx, { agentId: "agt_named", site: "app.clio.com" }),
      (e) => codeOf(e) === "permission.no_grant",
      "a viewer cannot sign out",
    );
    assert.equal(
      (await tool["computers.browser.sign_out"]!(as(DANA, false).ctx, { agentId: "agt_named", site: "app.clio.com" }))
        .ok,
      true,
    );
    await assert.rejects(
      () => tool["computers.browser.sign_out"]!(as(OMAR, true).ctx, { agentId: "agt_dex", site: "x.test" }),
      (e) => codeOf(e) === "permission.no_grant",
      "an admin",
    );
    await assert.rejects(
      () => tool["computers.browser.sign_out"]!(as(DANA).ctx, { agentId: "agt_dex", site: "../etc" }),
      (e) => codeOf(e) === "validation.bad_input",
    );
    await assert.rejects(
      () => tool["computers.browser.sign_out"]!(as(OMAR, true).ctx, { agentId: "agt_dana_ast", site: "x.test" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    assert.deepEqual(signedOut, ["app.clio.com"]);
  } finally {
    sessionsNow = () => [];
    off();
  }
});

// Audit B6 (12 Nov): computers.browser.take_over asked for computers.take_over, which a member does not hold, so a plain member could not take over their own Assistant's browser. The decision: an agent's
// browser belongs to its owner (see, take over, give back, sign out); nobody else, an admin included, touches it (24 Dec: a team agent's too).
test("a plain member's rights cover taking over, giving back and signing out their own Assistant's browser: the capabilities ask only for what every member holds", async () => {
  const { registry } = await import("../../../generated/registry.ts");
  const { PERMISSIONS } = await import("../../../manifests/permissions.ts");
  const memberHas = new Set(PERMISSIONS.filter((p) => p.defaults.member === true).map((p) => p.key));
  for (const name of [
    "computers.browser.take_over",
    "computers.browser.give_back",
    "computers.browser.sign_out",
    "computers.browser.stream",
    "computers.browser.sessions",
    "computers.browser.timeline",
    "computers.browser.profiles",
  ]) {
    const c = (registry.capabilities as Array<{ name: string; permission?: string | null }>).find(
      (x) => x.name === name,
    )!;
    assert.ok(c, name);
    assert.ok(
      c.permission === null || c.permission === undefined || memberHas.has(c.permission),
      `${name} asks for ${String(c.permission)}, which a member does not hold`,
    );
  }
});

test("who takes over: a member their own Assistant (yes), anyone else, an admin included, another person's agent of any kind (no)", async () => {
  const r = rig();
  try {
    // a plain member, not an admin: their own Assistant and their own personal agent
    for (const id of ["agt_dana_ast", "agt_mine"]) {
      const dana = as(DANA, false);
      const took = await tool["computers.browser.take_over"]!(dana.ctx, { agentId: id });
      assert.equal(took.profile.takeoverBy, DANA, `${id}: taken over by its owner`);
      await tool["computers.browser.sign_out"]!(dana.ctx, { agentId: id, site: "app.example.com" });
      const back = await tool["computers.browser.give_back"]!(dana.ctx, { agentId: id });
      assert.equal(back.profile.takeoverBy, undefined, `${id}: given back`);
    }
    // a plain member and someone else's team agent
    await assert.rejects(
      () => tool["computers.browser.take_over"]!(as(OMAR, false).ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    // an admin and someone else's agent, whatever it is shared as: refused, take over, give back and sign out alike
    for (const id of ["agt_dana_ast", "agt_mine", "agt_dex", "agt_named"]) {
      for (const [cap, input] of [
        ["computers.browser.take_over", { agentId: id }],
        ["computers.browser.give_back", { agentId: id }],
        ["computers.browser.sign_out", { agentId: id, site: "app.example.com" }],
        ["computers.browser.stream", { agentId: id }],
      ] as const) {
        await assert.rejects(
          () => tool[cap]!(as(OMAR, true).ctx, input),
          (e) => codeOf(e) === "permission.no_grant",
          `${cap} ${id} by an admin`,
        );
      }
    }
    assert.ok(
      !r.seen.some((s) => s.includes(OMAR)),
      "nothing reached the browser service for them",
    );
  } finally {
    off();
  }
});

test("give back tells the browser service when it was decided, so a later takeover is never undone by it", async () => {
  rig();
  const { spaceBrowser } = await import("../sbrowser/port.ts");
  const sb = spaceBrowser()!;
  const seen: Array<{ before?: number }> = [];
  const orig = sb.giveBack.bind(sb);
  sb.giveBack = async (id, o) => {
    seen.push(o ?? {});
    await orig(id, o);
  };
  try {
    const dana = as(DANA, false);
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_mine" });
    dana.clock.t += 5_000;
    await tool["computers.browser.give_back"]!(dana.ctx, { agentId: "agt_mine" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.before, dana.clock.t);
  } finally {
    off();
  }
});

test("the preview is one still picture for whoever may watch: it never wakes a sleeping browser, a person who may not watch gets the live view's refusal, and an agent cannot ask", async () => {
  const r = rig();
  try {
    const live = await tool["computers.browser.preview"]!(as(DANA, false).ctx, { agentId: "agt_dex" });
    assert.equal(live.state, "live");
    assert.ok(typeof live.png === "string" && live.png.length > 10);
    assert.deepEqual([live.width, live.height], [1, 1]);
    assert.deepEqual(r.seen, ["preview agt_dex"]);
    // asleep: no picture, and the browser service is not asked for one (so nothing starts)
    r.rows.set("agt_dex", { ...r.rows.get("agt_dex")!, running: false });
    const asleep = await tool["computers.browser.preview"]!(as(DANA, false).ctx, { agentId: "agt_dex" });
    assert.equal(asleep.state, "asleep");
    assert.equal(asleep.png, undefined);
    assert.deepEqual(
      r.seen,
      ["preview agt_dex", "preview agt_dex"],
      "the look answers asleep and starts nothing: it is the quiet one, never a screenshot",
    );
    assert.ok(
      !r.seen.some((x) => x.startsWith("screenshot") || x.startsWith("stream")),
      "the picture never uses the tool screenshot (which counts as use) or the stream (which wakes it)",
    );
    // the live view's own rule: another person's Assistant is its person's alone
    await assert.rejects(
      () => tool["computers.browser.preview"]!(as(OMAR, true).ctx, { agentId: "agt_dana_ast" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    await assert.rejects(
      () => tool["computers.browser.preview"]!(as(OMAR, false).ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant" || codeOf(e) === "validation.not_found",
    );
    const agent = harness({ principal: { kind: "agent", id: "agt_dex" }, manager: false, respond });
    await assert.rejects(
      () => tool["computers.browser.preview"]!(agent.ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
      "an agent never asks for a picture of its browser this way",
    );
    assert.deepEqual(r.seen, ["preview agt_dex", "preview agt_dex"]);
  } finally {
    off();
  }
});

test("while a person has taken over the browser, only they get a picture or a live view: another watcher and the agent get none (preview and stream), and the stream's relay cuts a viewer whose ticket is older", async () => {
  const r = rig();
  try {
    const base = as(DANA, false);
    const dana = base.ctx;
    const sh = (person: string, manager = true) =>
      harness({ raw: base.raw, principal: { kind: "person", id: person }, manager, respond }).ctx;
    await tool["computers.browser.take_over"]!(dana, { agentId: "agt_named" });
    // the holder sees it
    const own = await tool["computers.browser.preview"]!(dana, { agentId: "agt_named" });
    assert.equal(own.state, "live");
    await tool["computers.browser.stream"]!(dana, { agentId: "agt_named" });
    // a second person who may watch (a member named on the agent), an admin or not: no picture, who has it
    const w = sh(WATCHER, false);
    const t0 = await tool["computers.browser.stream"]!(w, { agentId: "agt_named" }).catch((e: unknown) => e);
    assert.equal(codeOf(t0), "validation.precondition_failed");
    for (const who of [w, sh(WATCHER, true)]) {
      const p = await tool["computers.browser.preview"]!(who, { agentId: "agt_named" });
      assert.deepEqual([p.state, p.by, p.png], ["held", DANA, undefined]);
    }
    await assert.rejects(
      () => tool["computers.browser.stream"]!(sh(WATCHER, true), { agentId: "agt_named" }),
      (e) => codeOf(e) === "validation.precondition_failed",
    );
    const agent = harness({ raw: base.raw, principal: { kind: "agent", id: "agt_named" }, manager: false, respond });
    await assert.rejects(
      () => tool["computers.browser.preview"]!(agent.ctx, { agentId: "agt_named" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    void r;
    // a viewer whose ticket was minted before the take is cut off at the relay
    // (the ticket was minted by the watcher before Dana took over: see the next test)
    // given back: everyone sees again
    await tool["computers.browser.give_back"]!(dana, { agentId: "agt_named" });
    assert.equal((await tool["computers.browser.preview"]!(w, { agentId: "agt_named" })).state, "live");
  } finally {
    off();
  }
});

test("the stream relay cuts a viewer whose ticket was minted before another person took the browser over, and lets the holder in", async () => {
  rig();
  try {
    const base = as(DANA, false);
    const sh = (person: string, manager = true) =>
      harness({ raw: base.raw, principal: { kind: "person", id: person }, manager, respond }).ctx;
    const watcher = sh(WATCHER, false);
    const early = await tool["computers.browser.stream"]!(watcher, { agentId: "agt_named" });
    const ticket = /ticket=([^&]+)/.exec(early.url)![1]!;
    await tool["computers.browser.take_over"]!(base.ctx, { agentId: "agt_named" });
    // the watcher's early ticket is refused now
    assert.equal(await browserStreamOpen(watcher, { ticket, agentId: "agt_named" }), null, "cut at the door");
    // the holder's own ticket works
    const mine = await tool["computers.browser.stream"]!(base.ctx, { agentId: "agt_named" });
    const t2 = /ticket=([^&]+)/.exec(mine.url)![1]!;
    const ok = await browserStreamOpen(base.ctx, { ticket: t2, agentId: "agt_named" });
    assert.ok(ok && ok.personId === DANA);
  } finally {
    off();
  }
});

test("a ticket for the controls that is used after they were given back only shows the page", async () => {
  rig();
  try {
    const { ctx } = as(DANA, false);
    const mine = async (): Promise<string> => /ticket=([^&]+)/.exec((await tool["computers.browser.stream"]!(ctx, { agentId: "agt_named" })).url)![1]!;
    await tool["computers.browser.take_over"]!(ctx, { agentId: "agt_named" });
    const [now, late] = [await mine(), await mine()];
    assert.equal((await browserStreamOpen(ctx, { ticket: now, agentId: "agt_named" }))?.input, true, "with the controls it takes input");
    await tool["computers.browser.give_back"]!(ctx, { agentId: "agt_named" });
    assert.equal((await browserStreamOpen(ctx, { ticket: late, agentId: "agt_named" }))?.input, false, "without them it only shows");
  } finally {
    off();
  }
});

test("the browser picture fails closed: when the hold look-up itself fails, preview answers no picture and stream is refused", async () => {
  const r = rig();
  try {
    const base = as(DANA, false);
    await tool["computers.browser.take_over"]!(base.ctx, { agentId: "agt_named" });
    const w = harness({ raw: base.raw, principal: { kind: "person", id: WATCHER }, manager: false, respond }).ctx;
    const broken = {
      ...w,
      db: new Proxy(w.db, {
        get(t, k, rcv) {
          const v = Reflect.get(t, k, rcv);
          return k === "all" || k === "get"
            ? (sql: string, ...a: unknown[]) => {
                if (/hold/i.test(String(sql))) throw new Error("the hold table is unreadable");
                return (v as (...x: unknown[]) => unknown).call(t, sql, ...a);
              }
            : v;
        },
      }),
    } as typeof w;
    const p = await tool["computers.browser.preview"]!(broken, { agentId: "agt_named" });
    assert.deepEqual([p.state, p.png], ["held", undefined], "no picture");
    await assert.rejects(
      () => tool["computers.browser.stream"]!(broken, { agentId: "agt_named" }),
      (e) => codeOf(e) === "validation.precondition_failed",
    );
  } finally {
    void r;
    off();
  }
});

test("warm starts the browser for whoever may watch it, only for an agent that has browsed, and tells the plain truth; a person who may not watch and an agent are refused", async () => {
  const r = rig();
  warmUsed.clear();
  try {
    r.rows.set("agt_dex", { ...r.rows.get("agt_dex")!, running: false });
    const dana = as(DANA, false);
    // never browsed: nothing starts
    assert.deepEqual(await tool["computers.browser.warm"]!(dana.ctx, { agentId: "agt_dex" }), { state: "skipped" });
    assert.ok(!r.seen.some((x) => x.startsWith("warm")));
    // browsed before and asleep: it starts
    warmUsed.add("agt_dex");
    assert.deepEqual(await tool["computers.browser.warm"]!(dana.ctx, { agentId: "agt_dex" }), { state: "warming" });
    assert.deepEqual(
      r.seen.filter((x) => x.startsWith("warm")),
      ["warm agt_dex"],
    );
    // already up: said so, nothing started again
    assert.deepEqual(await tool["computers.browser.warm"]!(dana.ctx, { agentId: "agt_dex" }), { state: "up" });
    assert.equal(r.seen.filter((x) => x.startsWith("warm")).length, 1);
    // another person's Assistant is its person's alone, and a plain member of the Space does not warm what they may not watch
    await assert.rejects(
      () => tool["computers.browser.warm"]!(as(OMAR, true).ctx, { agentId: "agt_dana_ast" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    await assert.rejects(
      () => tool["computers.browser.warm"]!(as(OMAR, false).ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant" || codeOf(e) === "validation.not_found",
    );
    const agent = harness({ principal: { kind: "agent", id: "agt_dex" }, manager: false, respond });
    await assert.rejects(
      () => tool["computers.browser.warm"]!(agent.ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
    // a person who has taken the browser over keeps it: no warm
    r.rows.set("agt_mine", { ...r.rows.get("agt_mine")!, running: false });
    warmUsed.add("agt_mine");
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_mine" });
    r.rows.set("agt_mine", { ...r.rows.get("agt_mine")!, running: false });
    assert.deepEqual(await tool["computers.browser.warm"]!(dana.ctx, { agentId: "agt_mine" }), { state: "skipped" });
  } finally {
    warmUsed.clear();
    off();
  }
});

test("the pointer is a look at where the agent last acted: for whoever may watch, never starts a browser, held for everyone but the person at the controls, refused to a stranger and an agent", async () => {
  const r = rig();
  try {
    ptr = {
      seq: 3,
      tool: "chrome_click",
      x: 410,
      y: 220,
      at: 1_760_000_000_000,
      box: { x: 380, y: 200, w: 120, h: 40 },
      label: "Send request",
    };
    const dana = as(DANA, false);
    const live = await tool["computers.browser.pointer"]!(dana.ctx, { agentId: "agt_dex" });
    assert.equal(live.state, "live");
    assert.deepEqual(live.pointer, ptr);
    assert.deepEqual(r.seen, ["pointer agt_dex"]);
    // none yet: live with no pointer
    ptr = null;
    assert.deepEqual(await tool["computers.browser.pointer"]!(dana.ctx, { agentId: "agt_dex" }), { state: "live" });
    // asleep: nothing is started, nothing drawn
    r.rows.set("agt_dex", { ...r.rows.get("agt_dex")!, running: false });
    assert.deepEqual(await tool["computers.browser.pointer"]!(dana.ctx, { agentId: "agt_dex" }), { state: "asleep" });
    assert.ok(!r.seen.some((x) => /^(stream|screenshot|warm)/.test(x)));
    // the owner holds the browser: somebody it is shared with hears only that
    r.rows.set("agt_named", { ...r.rows.get("agt_named")!, running: true });
    await tool["computers.browser.take_over"]!(dana.ctx, { agentId: "agt_named" });
    const other = asPerson(dana, { kind: "person", id: WATCHER }, { manager: false, respond });
    const held = await tool["computers.browser.pointer"]!(other.ctx, { agentId: "agt_named" });
    assert.equal(held.state, "held");
    assert.equal(held.pointer, undefined);
    for (const agentId of ["agt_dana_ast", "agt_named", "agt_dex"])
      await assert.rejects(
        () => tool["computers.browser.pointer"]!(as(OMAR, true).ctx, { agentId }),
        (e) => codeOf(e) === "permission.no_grant",
        `an admin of the Space: ${agentId}`,
      );
    const agent = harness({ principal: { kind: "agent", id: "agt_dex" }, manager: false, respond });
    await assert.rejects(
      () => tool["computers.browser.pointer"]!(agent.ctx, { agentId: "agt_dex" }),
      (e) => codeOf(e) === "permission.no_grant",
    );
  } finally {
    ptr = null;
    off();
  }
});

test("the row says what the agent's browser has waiting for approval: how many, the oldest in one line, and whether this caller may answer; only sends count, and a Gate that does not answer says nothing waits", async () => {
  rig();
  try {
    const dana = as(DANA, false);
    const row = async () =>
      (await tool["computers.browser.profiles"]!(dana.ctx, {})).profiles.find(
        (p: { agentId: string }) => p.agentId === "agt_dex",
      );
    assert.equal((await row()).held, undefined, "nothing waits");
    heldTasks = {
      tsk_1: { title: "  Send the report\n to Northwind  ", actions: [{ key: "approve" }, { key: "reject" }] },
      tsk_2: { title: "Send the second", actions: [] },
    };
    heldHolds = [
      {
        id: "hld_2",
        capName: "computers.chrome.send",
        taskId: "tsk_2",
        principal: { kind: "agent", id: "agt_dex" },
        createdAt: 20,
      },
      {
        id: "hld_1",
        capName: "computers.chrome.send",
        taskId: "tsk_1",
        principal: { kind: "agent", id: "agt_dex" },
        createdAt: 10,
      },
      { id: "hld_x", capName: "mail.send", taskId: "tsk_9", principal: { kind: "agent", id: "agt_dex" }, createdAt: 5 },
      {
        id: "hld_y",
        capName: "computers.chrome.send",
        taskId: "tsk_1",
        principal: { kind: "agent", id: "agt_mine" },
        createdAt: 1,
      },
    ];
    assert.deepEqual((await row()).held, {
      count: 2,
      first: { holdId: "hld_1", taskId: "tsk_1", what: "Send the report to Northwind", mayAnswer: true },
    });
    // a caller the Approve task does not offer Allow to gets the count and nothing of what the send says: no line, no ids
    heldTasks["tsk_1"] = { title: "Send the report", actions: [] };
    assert.deepEqual((await row()).held, { count: 2 });
    // the oldest task cannot be read: nothing about it is shown either
    delete heldTasks["tsk_1"];
    assert.deepEqual((await row()).held, { count: 2 });
    gateDown = true;
    assert.equal((await row()).held, undefined, "a Gate that does not answer says nothing waits");
  } finally {
    heldHolds = [];
    heldTasks = {};
    gateDown = false;
    off();
  }
});

test("a send a shared agent holds for another person is not counted on someone else's row; only the person it was asked for sees it, not an admin of the Space", async () => {
  rig();
  try {
    heldTasks = { tsk_o: { title: "Send Omar's letter", actions: [{ key: "approve" }] } };
    heldHolds = [
      {
        id: "hld_o",
        capName: "computers.chrome.send",
        taskId: "tsk_o",
        principal: { kind: "agent", id: "agt_named" },
        askedBy: { kind: "person", id: WATCHER },
        createdAt: 1,
      },
    ];
    const heldOf = async (h: ReturnType<typeof as>) =>
      (await tool["computers.browser.profiles"]!(h.ctx, {})).profiles.find(
        (p: { agentId: string }) => p.agentId === "agt_named",
      )?.held;
    assert.equal(await heldOf(as(DANA, false)), undefined, "a member it was not asked for sees nothing of it");
    assert.equal((await heldOf(as(WATCHER, false)))?.count, 1, "the person it was asked for sees it");
    assert.equal(await heldOf(as(DANA, true)), undefined, "nor does an owner who is an admin of the Space");
    assert.equal(await heldOf(as(OMAR, true)), undefined, "nor another admin");
  } finally {
    heldHolds = [];
    heldTasks = {};
    off();
  }
});

test("the one-line of a held send is the oldest one this caller may answer: an older one that cannot be read or offers no Allow is passed over, the count stays every hold", async () => {
  rig();
  try {
    const dana = as(DANA, false);
    heldTasks = {
      tsk_old: { title: "Older, no Allow", actions: [] },
      tsk_mid: { title: "Middle one", actions: [{ key: "approve" }] },
      tsk_new: { title: "Newest", actions: [{ key: "approve" }] },
    };
    heldHolds = [
      {
        id: "hld_a",
        capName: "computers.chrome.send",
        taskId: "tsk_gone",
        principal: { kind: "agent", id: "agt_dex" },
        createdAt: 1,
      },
      {
        id: "hld_b",
        capName: "computers.chrome.send",
        taskId: "tsk_old",
        principal: { kind: "agent", id: "agt_dex" },
        createdAt: 2,
      },
      {
        id: "hld_c",
        capName: "computers.chrome.send",
        taskId: "tsk_mid",
        principal: { kind: "agent", id: "agt_dex" },
        createdAt: 3,
      },
      {
        id: "hld_d",
        capName: "computers.chrome.send",
        taskId: "tsk_new",
        principal: { kind: "agent", id: "agt_dex" },
        createdAt: 4,
      },
    ];
    const row = (await tool["computers.browser.profiles"]!(dana.ctx, {})).profiles.find(
      (p: { agentId: string }) => p.agentId === "agt_dex",
    );
    assert.deepEqual(row.held, {
      count: 4,
      first: { holdId: "hld_c", taskId: "tsk_mid", what: "Middle one", mayAnswer: true },
    });
  } finally {
    heldHolds = [];
    heldTasks = {};
    off();
  }
});

test("an open view is asked about as its person: losing the agent ends the watching and the controls, and the server itself is never the viewer", async () => {
  rig();
  const was = { ...AGENTS["agt_named"]!, people: [...AGENTS["agt_named"]!.people] };
  try {
    const base = as(OMAR, true);
    const at = (principal: { kind: "person" | "service"; id: string }, manager = false) =>
      harness({ raw: base.raw, principal: principal as never, manager, respond }).ctx;
    const ask = { agentId: "agt_named" };
    const watcher = at({ kind: "person", id: WATCHER });
    assert.equal(await browserStreamSees(watcher, ask), true, "shared with them");
    assert.equal(await browserStreamSees(at({ kind: "person", id: "usr_stranger" }), ask), false);
    assert.equal(await browserStreamSees(at({ kind: "service", id: "svc_host" }, true), ask), false, "its yes would say nothing");
    assert.equal(await browserStreamSees(base.ctx, ask), false, "an admin of the Space");
    // the owner steers it, until it is handed to somebody else
    AGENTS["agt_named"] = { ownerId: OMAR, class: "shared", people: [WATCHER] };
    await tool["computers.browser.take_over"]!(base.ctx, ask);
    assert.equal(await browserStreamInput(base.ctx, ask), true);
    AGENTS["agt_named"] = { ownerId: DANA, class: "personal", people: [] };
    assert.equal(await browserStreamInput(base.ctx, ask), false, "the controls stop");
    assert.equal(await browserStreamSees(base.ctx, ask), false);
    assert.equal(await browserStreamSees(watcher, ask), false);
  } finally {
    AGENTS["agt_named"] = was;
    off();
  }
});

test("while somebody has the controls, a view another person already had open is a no, as a new view is, and a yes again once they give them back", async () => {
  const r = rig();
  try {
    const dana = as(DANA, false);
    const ada = harness({ raw: dana.raw, principal: { kind: "person", id: WATCHER } as never, manager: false, respond }).ctx;
    const ask = { agentId: "agt_named" };
    assert.equal(await browserStreamSees(ada, ask), true, "nobody has the controls");
    const ended: Array<[string, string, boolean]> = [];
    const back = onTakeOver((id, holder) => ended.push([id, holder, r.seen.some((x) => x.startsWith("takeover"))]));
    try {
      await tool["computers.browser.take_over"]!(dana.ctx, ask);
    } finally {
      back();
    }
    assert.deepEqual(ended, [["agt_named", DANA, false]], "the others' views end before the browser gives out the controls");
    assert.equal(await browserStreamSees(ada, ask), false, "the page may be the other person's sign-in");
    assert.equal(await browserStreamSees(dana.ctx, ask), true, "whoever has the controls sees what they do");
    await tool["computers.browser.give_back"]!(dana.ctx, ask);
    assert.equal(await browserStreamSees(ada, ask), true);
  } finally {
    off();
  }
});

test("someone's own browser with a shared agent is theirs only while they may see the agent, also when who the agent is was remembered", async () => {
  const r = rig();
  const own = askerProfileId("agt_named", WATCHER)!;
  r.rows.set(own, row(own));
  warmUsed.add(own);
  let sees = true;
  resetAgentInfo();
  const mine = {
    ...respond,
    "agents.get": () => {
      if (!sees) throw new Error("no such agent");
      return { agent: { ownerId: DANA, kind: "agent" } };
    },
    "agents.share_class": (i: Record<string, unknown>) => {
      if (!sees) throw new Error("no such agent");
      return respond["agents.share_class"](i);
    },
  };
  try {
    const w = harness({ principal: { kind: "person", id: WATCHER }, manager: false, respond: mine }).ctx;
    assert.match((await tool["computers.browser.stream"]!(w, { agentId: "agt_named" })).url, new RegExp(own));
    await tool["computers.browser.take_over"]!(w, { agentId: "agt_named" });
    assert.deepEqual([await browserStreamSees(w, { agentId: own }), await browserStreamInput(w, { agentId: own })], [true, true]);
    const other = harness({ principal: { kind: "person", id: OMAR }, manager: true, respond: mine }).ctx;
    assert.equal(await browserStreamSees(other, { agentId: own }), false, "nobody else's, not an admin's either");
    sees = false;
    assert.deepEqual([await browserStreamSees(w, { agentId: own }), await browserStreamInput(w, { agentId: own })], [false, false]);
    for (const c of ["computers.browser.stream", "computers.browser.take_over"])
      await assert.rejects(() => tool[c]!(w, { agentId: "agt_named" }), (e) => codeOf(e) === "validation.not_found", c);
  } finally {
    warmUsed.delete(own);
    resetAgentInfo();
    off();
  }
});
