// The Chrome button of a chat: only while one of that chat's agents uses Chrome.
import assert from "node:assert/strict";
import test from "node:test";
import { CHROME_LINGER_MS, chromeRowsOf, chromeUse } from "./chrome.ts";
import { createLiveProvider } from "../provider/index.ts";
import { clock, fakeClient, tick } from "../provider/fake-client.ts";
import { maps } from "./live.ts";
import { headHtml } from "./windows.ts";
import { newStage } from "./stage.ts";
import type { Pane } from "./stage.ts";
import type { Project } from "./types.ts";

const NOW = 1_000_000_000;
const project = { id: "gol_1", team: [{ id: "agt_a", name: "A" }] } as unknown as Project;
const use = (profiles: unknown[], members: string[] = [], now: () => number = () => NOW) => {
  let drawn = 0;
  let due: (() => void) | undefined;
  const later = (_ms: number, fn: () => void): (() => void) => {
    due = fn;
    return () => void (due = undefined);
  };
  const c = chromeUse({ now, members: async () => members, redraw: () => void drawn++, watch: () => () => {}, later });
  c.set(chromeRowsOf({ profiles }, { working: [{ agentId: "agt_a" }, { agentId: "agt_other" }] }));
  return { c, drawn: () => drawn, run: () => due?.() };
};
const row = (more: Record<string, unknown>) => ({ agentId: "agt_a", state: "running", busy: false, ...more });
const shows = (profiles: unknown[]): boolean => {
  const { c } = use(profiles);
  const got = c.shows(project, "gol_1", undefined);
  c.stop();
  return got;
};

test("an agent of the chat that is at work in Chrome, or waits there for a person, counts", () => {
  assert.equal(shows([row({ busy: true })]), true);
  assert.equal(shows([row({ state: "waiting" })]), true);
  assert.equal(shows([row({ held: { count: 1 } })]), true);
  assert.equal(shows([row({ lastActiveAt: NOW - 1000 })]), true, "between two steps");
});

test("no button for a browser that is asleep, long idle, or another chat's", () => {
  assert.equal(shows([]), false);
  assert.equal(shows([row({ lastActiveAt: NOW - CHROME_LINGER_MS - 1 })]), false);
  assert.equal(shows([row({ state: "asleep", lastActiveAt: NOW })]), false);
  assert.equal(shows([row({ agentId: "agt_other", busy: true })]), false);
});

test("a person who opens or takes over Chrome brings no button: only the agent's own work counts", () => {
  const idle = { working: [] };
  for (const more of [{ lastActiveAt: NOW - 1000 }, { takeoverBy: "usr_1", lastActiveAt: NOW }]) {
    const c = chromeUse({ now: () => NOW, members: async () => [], redraw: () => {}, watch: () => () => {}, later: () => () => {} });
    c.set(chromeRowsOf({ profiles: [row(more)] }, idle));
    assert.equal(c.shows(project, "gol_1", undefined), false);
  }
  assert.equal(shows([row({ takeoverBy: "usr_1" })]), false);
});

test("a Personal Space refuses the question who is working: the button still shows while Chrome is busy or waits", async () => {
  for (const [more, shown] of [[{ busy: true }, true], [{ state: "waiting" }, true], [{ lastActiveAt: NOW - 1000 }, false]] as const) {
    const c = fakeClient();
    c.answers["computers.browser.profiles"] = { profiles: [row(more)] };
    const call = c.call;
    c.call = (cap, i) => (cap === "engine.now" ? Promise.reject(Object.assign(new Error("team only"), { code: "permission.needs_team" })) : call(cap, i));
    const p = createLiveProvider(c, maps, clock());
    let got: unknown;
    const off = p.watch("shell.chrome", undefined, (v) => void (got = v));
    await tick();
    off();
    const u = chromeUse({ now: () => NOW, members: async () => [], redraw: () => {}, watch: () => () => {}, later: () => () => {} });
    u.set(got as ReturnType<typeof chromeRowsOf>);
    assert.equal(u.shows(project, "gol_1", undefined), shown, JSON.stringify(more));
  }
});

test("many changes in the Space ask who uses Chrome at most once in five seconds, and the open view is not held", async () => {
  const c = fakeClient();
  const t = clock();
  c.answers["computers.browser.profiles"] = { profiles: [] };
  c.answers["engine.now"] = { working: [] };
  const p = createLiveProvider(c, maps, t);
  const off = p.watch("shell.chrome", undefined, () => undefined);
  await tick();
  const asked = (cap: string): number => c.calls.filter(([n]) => n === cap).length;
  for (let i = 0; i < 50; i++) c.fire();
  await tick();
  assert.equal(asked("computers.browser.profiles"), 1);
  t.advance(5000);
  await tick();
  assert.equal(asked("computers.browser.profiles"), 2, "one read when the time is up");
  assert.equal(asked("engine.now"), 2);
  assert.equal(c.changes.quietMs, undefined, "no wait is put on the capability, which the open Chrome view reads too");
  off();
});

test("a chat with an agent follows that agent, and a project with no team asks who is in it, once", async () => {
  const a = use([row({ busy: true })]);
  assert.equal(a.c.shows(undefined, undefined, "agt_a"), true);
  const bare = { id: "prj_1", team: [] } as unknown as Project;
  const b = use([row({ busy: true })], ["agt_a"]);
  assert.equal(b.c.shows(bare, "prj_1", undefined), false, "not known yet");
  assert.equal(b.c.shows(bare, "prj_1", undefined), false);
  await Promise.resolve();
  assert.equal(b.drawn(), 1, "drawn again once it is known");
  assert.equal(b.c.shows(bare, "prj_1", undefined), true);
});

test("the button goes by itself when the agent has been quiet long enough", () => {
  let now = NOW;
  const u = use([row({ lastActiveAt: NOW - CHROME_LINGER_MS + 5 })], [], () => now);
  assert.equal(u.c.shows(project, "gol_1", undefined), true);
  now = NOW + 6;
  u.run();
  assert.equal(u.drawn(), 1);
  assert.equal(u.c.shows(project, "gol_1", undefined), false);
  u.c.stop();
});

test("the head of a chat has the button only when told Chrome is in use", () => {
  const room = { kind: "room", conv: true, project: "gol_1", title: "T", icon: "chat", key: "room.gol_1" } as unknown as Pane;
  const stage = newStage();
  assert.ok(!headHtml(room, { i: 0, stage, project }).includes("x7-wk on"));
  assert.ok(headHtml(room, { i: 0, stage, project, inUse: true }).includes("x7-wk on"));
});

test("a chat beside the browser leaves the button to its three dots, and a thread beside its chat keeps it", () => {
  const room = { kind: "room", conv: true, project: "gol_1", title: "T", icon: "chat", key: "room.gol_1" } as unknown as Pane;
  const work = (i: number, ...panes: Pane[]): boolean => headHtml(panes[i]!, { i, stage: { ...newStage(), panes }, project }).includes('data-act="work"');
  const web = { kind: "browsers", title: "Browser", icon: "web", key: "web" } as unknown as Pane;
  const thread = { ...room, key: "room.t", beside: true } as Pane;
  assert.equal(work(0, room), true);
  assert.equal(work(0, room, web), false);
  assert.equal(work(0, room, thread), true);
  assert.equal(work(1, room, thread), true);
});

test("who uses Chrome is asked only once a chat is on screen, and no longer after the shell is gone", async () => {
  let watching = 0;
  let stopped = 0;
  const c = chromeUse({ now: () => NOW, members: async () => [], redraw: () => {}, later: () => () => {}, watch: () => (watching++, () => void stopped++) });
  await tick();
  assert.equal(watching, 0, "Home asks nothing");
  c.shows(project, "gol_1", undefined);
  c.shows(project, "gol_1", undefined);
  await tick();
  assert.equal(watching, 1);
  c.stop();
  assert.equal(stopped, 1);
});
