// The old screen a 2.0 line opens depends on who presses it; a person is never sent to a page they may not open.
import { frontAddress } from "./front.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { backAddress, createOlder, goBack, olderAddress } from "./older.ts";

const owner = { kind: "team", permissions: new Set(["console.access", "server.backups", "server.network", "console.speed"]) } as const;
const member = { kind: "team", permissions: new Set<string>(), plain: true } as const;
const mine = { kind: "personal", permissions: undefined } as const;

test("an owner gets the Console page", () => {
  assert.equal(olderAddress("backups", owner), "/console#screen=console.page&page=backups");
  assert.equal(olderAddress("network", owner), "/console#screen=console.page&page=network");
});

test("a member gets no line for a Console page, and their own settings", () => {
  for (const id of ["backups", "network", "speed"] as const) assert.equal(olderAddress(id, member), null, id);
  assert.equal(olderAddress("email", member), "/settings#page=apps");
});

test("a Personal Space has no Console: the old Settings page, or nothing", () => {
  assert.equal(olderAddress("computers", mine), "/settings#page=computer");
});

test("a Personal Space: what it does not have is absent, never a page about something else", () => {
  const older = createOlder(mine, () => {});
  for (const id of ["general", "backups", "services", "network", "speed"] as const) assert.equal(older(id), "absent", id);
  assert.equal(olderAddress("computers", mine), "/settings#page=computer");
  assert.equal(olderAddress("approvals", mine), "/settings#page=signin", "the always-allowed rules are on that page");
  assert.equal(olderAddress("email", mine), "/settings#page=apps");
});

test("the way back returns to the part the person pressed in", () => {
  const g = globalThis as unknown as { location?: unknown; sessionStorage?: unknown };
  const kept: Record<string, string> = {};
  let went = "";
  g.location = { pathname: "/v2/settings", search: "?theme=dark&start=page%3Dai", assign: (u: string) => { went = u; } };
  g.sessionStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  try {
    (createOlder(owner)("backups") as (at?: string) => void)("storage");
    assert.equal(went, "/console#screen=console.page&page=backups");
    assert.equal(kept["vyre.v2.back"], "/v2/settings?theme=dark&start=page%3Dstorage");
  } finally {
    delete g.location;
    delete g.sessionStorage;
  }
});

test("opening goes to that address, and there is no opener without one", () => {
  const went: string[] = [];
  const older = createOlder(owner, (a) => went.push(a));
  (older("backups") as () => void)();
  assert.deepEqual(went, ["/console#screen=console.page&page=backups"]);
  assert.equal(createOlder(member, () => {})("backups"), null);
});

test("the way back only ever leads into 2.0", () => {
  assert.equal(backAddress("/v2/settings?view=ai"), "/v2/settings?view=ai");
  for (const bad of [null, "https://evil.example/v2", "//evil.example", "/v2evil", "/settings"]) assert.equal(backAddress(bad), null, String(bad));
});

test("on a phone a Console page is not offered as a button, and a person\x27s own pages still open", () => {
  const phone = createOlder({ ...owner, narrow: () => true }, () => {});
  for (const id of ["computers", "backups", "services", "approvals", "general"] as const) assert.equal(phone(id), owner.permissions.has("console.access") && olderAddress(id, owner) ? "computer" : null, id);
  assert.equal(phone("backups"), "computer");
  for (const id of ["email"] as const) assert.equal(typeof phone(id), "function", id);
  assert.equal(createOlder({ ...member, narrow: () => true }, () => {})("backups"), null, "no right to it: no line at all, on a phone too");
});

test("one automation or one run opens on the page that shows it", () => {
  const who = { kind: "team" as const };
  assert.equal(olderAddress("automation:auto_1", who), "/automations?old#subject=automation%3Aauto_1");
  assert.equal(olderAddress("run:run_2", who), "/automations?old#subject=run%3Arun_2");
});

test("an old page is still the old page when it loads: the front does not send it back to 2.0", () => {
  const who = { kind: "team" as const };
  for (const id of ["automation:auto_1", "run:run_2", "computers", "email"] as const) {
    const to = new URL(olderAddress(id, who)!, "https://space.test");
    assert.equal(frontAddress({ pathname: to.pathname, search: to.search, hash: to.hash }), null, id);
  }
});

test("a job a person has no right to do has no line, though its page opens for anybody", () => {
  const who = { kind: "team" as const, permissions: new Set(["records.create", "records.edit"]), plain: true };
  for (const id of ["record-types"] as const) assert.equal(olderAddress(id, who), null, id);
  assert.equal(olderAddress("record-types", { kind: "team", permissions: new Set(["schema.manage"]) }), "/records?old#screen=records.types");
  assert.equal(olderAddress("record-types", mine), "/records?old#screen=records.types", "a Personal Space owner");
});

test("on a phone the way back names the screen the person was on, when it has no address of its own", () => {
  const g = globalThis as unknown as { location?: unknown; sessionStorage?: unknown; history?: unknown };
  const kept: Record<string, string> = {};
  g.location = { pathname: "/v2", search: "", assign: () => {} };
  g.history = { state: { vyrePhone: { screen: { surface: "phone", view: "mail", id: "" }, depth: 1 } } };
  g.sessionStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  try {
    (createOlder(owner)("email") as () => void)();
    assert.equal(kept["vyre.v2.back"], "/v2?phone=phone%7Email%7E");
  } finally {
    delete g.location;
    delete g.history;
    delete g.sessionStorage;
  }
});

// Pressed while the old page still starts: its own move to ?old lands last, and the press was lost without a word (the guest walk failed by chance from it).
test("the way back is asked for again while the old page is still there, and stops once it is gone", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const g = globalThis as unknown as { location?: unknown; sessionStorage?: unknown; addEventListener?: unknown };
  const before = Object.getOwnPropertyDescriptor(g, "addEventListener");
  const kept: Record<string, string> = { "vyre.v2.back": "/v2/c/thr_1", "vyre.old": "1" };
  const asked: string[] = [];
  let gone = (): void => assert.fail("nothing listens for the page going");
  g.location = { assign: (u: string) => asked.push(`${u} ${kept["vyre.old"] ?? "left"}`) };
  g.sessionStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  Object.defineProperty(g, "addEventListener", { configurable: true, value: (_: string, fn: () => void) => { gone = fn; } });
  try {
    goBack();
    kept["vyre.old"] = "1"; // the old page kept the tab again
    t.mock.timers.tick(1_000);
    assert.deepEqual(asked, ["/v2/c/thr_1 left", "/v2/c/thr_1 left"]);
    gone();
    t.mock.timers.tick(60_000);
    assert.equal(asked.length, 2);
  } finally {
    delete g.location;
    delete g.sessionStorage;
    if (before) Object.defineProperty(g, "addEventListener", before);
    else delete g.addEventListener;
  }
});
