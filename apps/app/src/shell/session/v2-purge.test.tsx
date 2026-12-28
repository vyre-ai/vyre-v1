// On the new screens, a computer or browser that the company removes is cleaned at once: the server's signal wipes what was kept, is acknowledged, and leads back to sign-in.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { flush, installDom, mount } from "../../../../../ui/src/testing/dom.ts";
import { ShellHost } from "./ShellHost.tsx";
import { kept as keeper } from "./kept.ts";
import type { OpenSessionOptions, RealSession } from "./session.ts";
import type { StoredSession } from "./stored.ts";
import { CapError } from "./caps.ts";

const never = { subscribe: () => () => undefined, getSnapshot: () => ({ status: "loading" }) };

test("on /v2 the server's purge signal wipes this browser, says so, and signs out", async () => {
  const restore = installDom();
  const g = globalThis as { window?: unknown; location?: unknown };
  const was = g.location;
  g.window = new EventTarget();
  g.location = { pathname: "/v2", search: "", hash: "", origin: "https://space.test" };
  const def = {
    spaceId: "spc_1", name: "Fresh Co", kind: "team", address: "space.test", role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind",
    skinDefault: "system", starred: true, needsYou: false, console: false, terminal: false, counts: {}, dots: {},
  };
  const stored = { baseUrl: "https://space.test", token: "t", personId: "p1", marker: "m", def } as unknown as StoredSession;
  const called: string[] = [];
  let purge: ((epoch: number) => void) | null = null;
  const session = {
    def,
    baseUrl: stored.baseUrl,
    me: { id: "p1", name: "Sam" },
    hooks: { capQuery: () => never },
    runtime: { clock: () => ({ now: 0 }), me: { id: "p1" }, space: { id: "spc_1", kind: "team" }, assistant: { id: "a1", name: "Vyre" }, call: () => new Promise(() => undefined), connection: { get: () => "online", subscribe: () => () => undefined } },
    call: (cap: string) => {
      called.push(cap);
      return Promise.resolve(cap === "spaces.get" ? { space: { id: "spc_1", fingerprint: "m" } } : {});
    },
    onPurge: (l: (epoch: number) => void) => {
      purge = l;
      return () => undefined;
    },
    shownPlace: () => undefined,
    prefetchPlace: () => undefined,
    close: () => undefined,
  } as unknown as RealSession;
  let out = 0;
  try {
    await mount(createRoot, <ShellHost stored={stored} open={() => Promise.resolve(session)} onSignedOut={() => void (out += 1)} onHub={() => undefined} />);
    for (let i = 0; i < 20 && purge === null; i++) await flush();
    assert.ok(purge, "the new screens listen for the server's purge signal");
    (purge as (epoch: number) => void)(2);
    for (let i = 0; i < 20 && out === 0; i++) await flush();
    assert.ok(called.includes("devices.purge_ack"), "the server is told the wipe is done");
    assert.equal(out, 1, "back to sign-in");
  } finally {
    g.location = was;
    delete g.window;
    restore();
  }
});

test("a removed browser that is opened later keeps no tabs or welcome notes of the Space", async () => {
  const restore = installDom();
  const g = globalThis as { window?: unknown; location?: unknown; localStorage?: unknown };
  const was = g.location;
  const had = g.localStorage;
  g.window = new EventTarget();
  g.location = { pathname: "/v2", search: "", hash: "", origin: "https://space.test" };
  const kept = new Map<string, string>();
  g.localStorage = {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  const def = {
    spaceId: "spc_1", name: "Fresh Co", kind: "team", address: "space.test", role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind",
    skinDefault: "system", starred: true, needsYou: false, console: false, terminal: false, counts: {}, dots: {},
  };
  const stored = { baseUrl: "https://space.test", token: "t", personId: "p1", marker: "m", def } as unknown as StoredSession;
  const ofTheSpace = ["vyre.tabs.v1:web:p1:spc_1", "vyre.sidebar.v2.spc_1", "vyre.welcome.spc_1", "vyre.welcome.member.spc_1.p1", "vyre.look.claim.spc_1"]; // the sign-in and half-written words are the gate's to clear (stored.ts)
  for (const k of ofTheSpace) kept.set(k, "Fresh Co");
  kept.set("vyre.tabs.v1:web:p1:spc_other", "another Space");
  let out = 0;
  try {
    const refused = () => Promise.reject(new CapError({ code: "auth.unauthenticated", message: "You are signed out.", traceId: "", status: 401 }));
    await mount(createRoot, <ShellHost stored={stored} open={refused} onSignedOut={() => void (out += 1)} onHub={() => undefined} />);
    for (let i = 0; i < 30 && out === 0; i++) await flush();
    assert.equal(out, 1, "back to sign-in");
    assert.deepEqual(ofTheSpace.filter((k) => kept.has(k)), []);
    assert.equal(kept.get("vyre.tabs.v1:web:p1:spc_other"), "another Space", "another Space is left alone");
  } finally {
    g.location = was;
    g.localStorage = had;
    delete g.window;
    restore();
  }
});

/** The two ways the server ends a sign-in that do not go through the first open. Both must leave no tabs or welcome notes of the Space, and lead back to sign-in. */
async function endsAndWipes(run: (open: (o: OpenSessionOptions) => Promise<RealSession>, signedOut: () => void, out: () => number) => Promise<void>): Promise<void> {
  const restore = installDom();
  const g = globalThis as { window?: unknown; location?: unknown; localStorage?: unknown };
  const was = g.location;
  const had = g.localStorage;
  g.window = new EventTarget();
  g.location = { pathname: "/v2", search: "", hash: "", origin: "https://space.test" };
  const kept = new Map<string, string>();
  g.localStorage = {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  const ofTheSpace = ["vyre.tabs.v1:web:p1:spc_1", "vyre.welcome.spc_1"];
  for (const k of ofTheSpace) kept.set(k, "Fresh Co");
  let out = 0;
  try {
    await run(
      (o) => Promise.resolve(standIn(o)),
      () => void (out += 1),
      () => out,
    );
    for (let i = 0; i < 30 && out === 0; i++) await flush();
    assert.equal(out, 1, "back to sign-in");
    assert.deepEqual(ofTheSpace.filter((k) => kept.has(k)), []);
  } finally {
    g.location = was;
    g.localStorage = had;
    delete g.window;
    restore();
  }
  function standIn(o: OpenSessionOptions): RealSession {
    return {
      def: DEF,
      baseUrl: STORED.baseUrl,
      me: { id: "p1", name: "Sam" },
      hooks: { capQuery: () => never },
      runtime: { clock: () => ({ now: 0 }), me: { id: "p1" }, space: { id: "spc_1", kind: "team" }, assistant: { id: "a1", name: "Vyre" }, call: () => new Promise(() => undefined), connection: { get: () => "online", subscribe: () => () => undefined } },
      call: (cap: string) => Promise.resolve(cap === "spaces.get" ? { space: { id: "spc_1", fingerprint: "m" } } : {}),
      onPurge: () => () => undefined,
      shownPlace: () => undefined,
      prefetchPlace: () => undefined,
      close: () => undefined,
      // opened from what the browser kept, the server is asked behind the first screen, and refuses
      confirmed: o.bootFromKept ? Promise.reject(new CapError({ code: "auth.unauthenticated", message: "You are signed out.", traceId: "", status: 401 })) : new Promise(() => undefined),
    } as unknown as RealSession;
  }
}

const DEF = {
  spaceId: "spc_1", name: "Fresh Co", kind: "team", address: "space.test", role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind",
  skinDefault: "system", starred: true, needsYou: false, console: false, terminal: false, counts: {}, dots: {},
};
const STORED = { baseUrl: "https://space.test", token: "t", personId: "p1", marker: "m", def: DEF } as unknown as StoredSession;

test("the server ending the sign-in while the page is open wipes what was kept", async () => {
  await endsAndWipes(async (open, signedOut, out) => {
    let ends: (() => void) | undefined;
    await mount(createRoot, <ShellHost stored={STORED} open={(o) => ((ends = o.onSignedOut), open(o))} onSignedOut={signedOut} onHub={() => undefined} />);
    for (let i = 0; i < 20 && ends === undefined; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    assert.equal(out(), 0);
    (ends as unknown as () => void)();
  });
});

test("a page opened from what the browser kept, then refused by the server, wipes it", async () => {
  const store = keeper();
  const real = store.session;
  const warm = store.warm;
  // the browser's store answers at once here, so nothing waits on the clock
  store.warm = () => Promise.resolve() as ReturnType<typeof warm>;
  const boot = { who: { principal: { id: "p1" } }, space: { id: "spc_1", fingerprint: "m" } };
  store.session = () => ({ boot: () => boot }) as unknown as ReturnType<typeof real>;
  try {
    await endsAndWipes(async (open, signedOut) => {
      await mount(createRoot, <ShellHost stored={STORED} open={open} onSignedOut={signedOut} onHub={() => undefined} />);
    });
  } finally {
    store.session = real;
    store.warm = warm;
  }
});
