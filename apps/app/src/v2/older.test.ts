// What a person is told about a thing depends on who presses it; nothing here opens an old screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { backAddress, createOlder, goBack } from "./older.ts";

import { setDialDoor } from "./dial-door.ts";

const owner = { kind: "team", permissions: new Set(["console.access", "comms.numbers"]) } as const;
const member = { kind: "team", permissions: new Set<string>(), plain: true } as const;
const mine = { kind: "personal", permissions: undefined } as const;

test("the company phone numbers: an owner may keep them, a member gets no line, a Personal Space has none, and nothing opens an old page", () => {
  assert.equal(typeof createOlder(owner)("numbers"), "function");
  assert.equal(createOlder(member)("numbers"), null);
  assert.equal(createOlder(mine)("numbers"), "absent");
  assert.equal(createOlder({ ...owner, narrow: () => true })("numbers"), "computer");
  assert.equal(createOlder({ ...member, narrow: () => true })("numbers"), null, "no right to it: no line at all, on a phone too");
});

test("the way back only ever leads into 2.0", () => {
  assert.equal(backAddress("/v2/settings?view=ai"), "/v2/settings?view=ai");
  for (const bad of [null, "https://evil.example/v2", "//evil.example", "/v2evil", "/settings"]) assert.equal(backAddress(bad), null, String(bad));
});

test("calling a number opens its card right here: no old page is left for", () => {
  let opened = 0;
  setDialDoor(() => void opened++);
  (createOlder({ ...member, narrow: () => true })("dial") as () => void)();
  setDialDoor(null);
  assert.equal(opened, 1);
});

// Pressed while the old page still starts: its own move to ?old lands last, and the press was lost without a word (the guest walk failed by chance from it).
test("the way back is asked for again while the old page is still there, and stops once it is gone", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const g = globalThis as unknown as { location?: unknown; sessionStorage?: unknown; addEventListener?: unknown };
  const before = Object.getOwnPropertyDescriptor(g, "addEventListener");
  const kept: Record<string, string> = { "vyre.v2.back": "/v2/c/thr_1", "vyre.walk.old": "1" };
  const asked: string[] = [];
  let gone = (): void => assert.fail("nothing listens for the page going");
  g.location = { assign: (u: string) => asked.push(`${u} ${kept["vyre.walk.old"] ?? "left"}`) };
  g.sessionStorage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  Object.defineProperty(g, "addEventListener", { configurable: true, value: (_: string, fn: () => void) => { gone = fn; } });
  try {
    goBack();
    kept["vyre.walk.old"] = "1"; // the old page kept the tab again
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
