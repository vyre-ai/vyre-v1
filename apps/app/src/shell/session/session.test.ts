// The real session path with no network: a fake gateway behind `fetch`, a fake socket behind the live link. Every claim here is about what a place would see.
import test from "node:test";
import assert from "node:assert/strict";
import type { ScreenIndexEntry } from "../../../../../generated/screens.ts";
import { CapError, createCapCaller, indexByCap, queryString } from "./caps.ts";
import type { RouteRow } from "./caps.ts";
import { memoryLink } from "../../../../../client/src/connection/memory.ts";
import { elapse, fakeServer, settle } from "../../../../../client/src/connection/testing.ts";
import { createLiveLink, socketBase, socketPath } from "./live.ts";
import { createRemoteScreenHooks, stableJson } from "./remote-hooks.ts";
import { openRealSession, targetHash } from "./session.ts";
import { createLiveProvider } from "../../../../../ui/src/v2/provider/live.ts";
import { createTestClock } from "../../../../../ui/src/v2/clock.ts";
import {
  clearStored,
  openVerifiedSession,
  phaseForStoredAddress,
  readStored,
  readStoredPersonal,
  readStoredSpace,
  signInAndVerify,
  spaceAddress,
  verifyStoredSession,
  writeStored,
} from "./stored.ts";
import { hydrationBaseUrl } from "./hydration.ts";
import {
  acceptDesktopJoin,
  consumeDesktopBootstrap,
  consumeDesktopRoute,
  previewDesktopJoin,
  redeemDesktopPair,
  routeDesktopLink,
} from "./desktop.ts";
import type { DesktopDeepLink } from "./desktop.ts";
import type { KeyValueStore } from "./stored.ts";
import type { PageOpen } from "./page-open.ts";

const ROUTES: RouteRow[] = [
  { method: "POST", path: "/v1/identity/whoami", cap: "identity.whoami", v: 1 },
  { method: "POST", path: "/v1/identity/sign_in_options", cap: "identity.sign_in_options", v: 1 },
  { method: "POST", path: "/v1/identity/sign_in", cap: "identity.sign_in", v: 1 },
  { method: "GET", path: "/v1/spaces/get", cap: "spaces.get", v: 1 },
  { method: "GET", path: "/v1/spaces/switcher", cap: "spaces.switcher", v: 1 },
  { method: "GET", path: "/v1/files/list", cap: "files.list", v: 1 },
  { method: "POST", path: "/v1/files/rename", cap: "files.rename", v: 1 },
  { method: "POST", path: "/v1/old", cap: "old.cap", v: 1 },
  { method: "POST", path: "/v2/old", cap: "old.cap", v: 2 },
];

const screen = (queries: ScreenIndexEntry["queries"]): ScreenIndexEntry => ({
  id: "files.list",
  module: "files",
  place: "files",
  slot: "main",
  builtin: null,
  caller: "principal",
  queries,
  actions: {},
  needs: [],
  perf: null,
});
const SCREENS = new Map<string, ScreenIndexEntry>([
  [
    "files.list",
    screen({
      items: { cap: "files.list", input: { folder: "/state/folder" }, live: true },
      once: { cap: "files.list", input: {}, live: false },
    }),
  ],
]);

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A gateway: answers by "METHOD path", records what it was sent. */
function gateway(answers: Record<string, (seen: Seen) => { status?: number; body: unknown }>): {
  fetch: typeof fetch;
  seen: Seen[];
} {
  const seen: Seen[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const s: Seen = {
      method: init?.method ?? "GET",
      url: u.pathname + u.search,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    seen.push(s);
    const a = answers[`${s.method} ${u.pathname}`];
    const r = a
      ? a(s)
      : { status: 404, body: { error: { code: "validation.unknown_capability", message: "nope", traceId: "t0" } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "x-vyre-trace": "trace-1" } });
  }) as typeof fetch;
  return { fetch: f, seen };
}
const wait = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

test("caps: a GET sends the query string and the bearer token, a POST sends the JSON body", async () => {
  const gw = gateway({
    "GET /v1/files/list": () => ({ body: { data: { items: [] } } }),
    "POST /v1/files/rename": () => ({ body: { data: { ok: true } } }),
  });
  const call = createCapCaller({
    baseUrl: "http://s.test/",
    token: () => "vst_abc",
    fetch: gw.fetch,
    routes: async () => ROUTES,
  });
  assert.deepEqual(await call("files.list", { folder: "root", limit: 5, flags: { a: 1 } }), { items: [] });
  assert.deepEqual(await call("files.rename", { id: "f1", name: "x" }, { idempotencyKey: "k1" }), { ok: true });
  assert.equal(gw.seen[0]!.url, "/v1/files/list?folder=root&limit=5&flags=%7B%22a%22%3A1%7D");
  assert.equal(gw.seen[0]!.headers["authorization"], "Bearer vst_abc");
  assert.equal(gw.seen[0]!.body, undefined);
  assert.deepEqual(gw.seen[1]!.body, { id: "f1", name: "x" });
  assert.equal(gw.seen[1]!.headers["idempotency-key"], "k1");
});

test("caps: an anonymous call sends no Authorization header", async () => {
  const gw = gateway({ "POST /v1/identity/whoami": () => ({ body: { data: {} } }) });
  await createCapCaller({ baseUrl: "http://s.test", token: () => null, fetch: gw.fetch, routes: async () => ROUTES })(
    "identity.whoami",
    {},
  );
  assert.equal(gw.seen[0]!.headers["authorization"], undefined);
});

test("caps: an error answer becomes a CapError with the code, the message and the trace id", async () => {
  const gw = gateway({
    "GET /v1/files/list": () => ({
      status: 403,
      body: { error: { code: "auth.forbidden", message: "You cannot open this.", traceId: "abc123" } },
    }),
  });
  const call = createCapCaller({
    baseUrl: "http://s.test",
    token: () => "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
  });
  await assert.rejects(
    call("files.list", {}),
    (e: unknown) =>
      e instanceof CapError &&
      e.code === "auth.forbidden" &&
      e.message === "You cannot open this." &&
      e.traceId === "abc123" &&
      e.status === 403,
  );
});

test("caps: a 401 with a token tells the session it is over; an unknown capability is a 404 CapError", async () => {
  let out = 0;
  const gw = gateway({
    "GET /v1/files/list": () => ({
      status: 401,
      body: { error: { code: "auth.unauthenticated", message: "Sign in.", traceId: "t" } },
    }),
  });
  const call = createCapCaller({
    baseUrl: "http://s.test",
    token: () => "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    onUnauthenticated: () => {
      out++;
    },
  });
  await assert.rejects(call("files.list", {}), CapError);
  assert.equal(out, 1);
  await assert.rejects(call("nope.nothing", {}), (e: unknown) => e instanceof CapError && e.status === 404);
});

test("caps: a 401 that says the vault key is locked is the vault's answer: the person stays signed in", async () => {
  let out = 0;
  const locked = {
    status: 401,
    body: {
      error: {
        code: "auth.unauthenticated",
        message: "Your vault key is locked. Sign in again to open your Mine items.",
        traceId: "t",
      },
    },
  };
  const tagged = {
    status: 401,
    body: {
      error: { code: "auth.unauthenticated", message: "Locked.", traceId: "t", details: { reason: "vault_locked" } },
    },
  };
  const gw = gateway({ "GET /v1/files/list": () => locked, "POST /v1/files/rename": () => tagged });
  const call = createCapCaller({
    baseUrl: "http://s.test",
    token: () => "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    onUnauthenticated: () => {
      out++;
    },
  });
  await assert.rejects(call("files.list", {}), (e: unknown) => e instanceof CapError && e.status === 401);
  await assert.rejects(call("files.rename", {}), (e: unknown) => e instanceof CapError && e.status === 401);
  assert.equal(out, 0, "no sign-out for a locked vault key, by message or by the tagged reason");
});

test("caps: a capability whose contract asks for an idempotencyKey gets one when the caller sent none, and keeps one it sent", async () => {
  const gw = gateway({ "POST /v1/files/rename": () => ({ status: 200, body: { data: { ok: true } } }) });
  const keyed: RouteRow[] = ROUTES.map((r) => (r.cap === "files.rename" ? { ...r, idempotency: "key" as const } : r));
  const call = createCapCaller({
    baseUrl: "http://s.test",
    token: () => "t",
    fetch: gw.fetch,
    routes: async () => keyed,
  });
  await call("files.rename", { id: "f1" });
  await call("files.rename", { id: "f2", idempotencyKey: "mine" });
  const bodies = gw.seen.map((s) => s.body as Record<string, unknown>);
  assert.equal(typeof bodies[0]!["idempotencyKey"], "string");
  assert.equal(bodies[1]!["idempotencyKey"], "mine");
});

test("caps: one logical call keeps one idempotencyKey when it is sent again (opts carry it), and a different call gets its own", async () => {
  const gw = gateway({ "POST /v1/files/rename": () => ({ status: 200, body: { data: { ok: true } } }) });
  const keyed: RouteRow[] = ROUTES.map((r) => (r.cap === "files.rename" ? { ...r, idempotency: "key" as const } : r));
  const call = createCapCaller({
    baseUrl: "http://s.test",
    token: () => "t",
    fetch: gw.fetch,
    routes: async () => keyed,
  });
  await call("files.rename", { id: "f1" }, { idempotencyKey: "logical-1" });
  await call("files.rename", { id: "f1" }, { idempotencyKey: "logical-1" });
  await call("files.rename", { id: "f1" }, { idempotencyKey: "logical-2" });
  const keys = gw.seen.map((s) => (s.body as Record<string, unknown>)["idempotencyKey"]);
  assert.deepEqual(keys, ["logical-1", "logical-1", "logical-2"], "the first send and its retry carry the same key");
  assert.equal(gw.seen[0]!.headers["idempotency-key"], "logical-1");
});

test("caps: the newest version of a capability's route wins, and a query string leaves out missing values", () => {
  assert.equal(indexByCap(ROUTES).get("old.cap")!.path, "/v2/old");
  assert.equal(queryString({ a: "x", b: undefined, c: null, d: true }), "?a=x&d=true");
  assert.equal(queryString(undefined), "");
});

test("hooks: a query is loading, then ready with the data; a second read of the same query is the same object", async () => {
  const hooks = createRemoteScreenHooks({ screens: SCREENS, read: async () => ({ items: [{ id: "f1" }] }) });
  const q = hooks.query("files.list", "items", { folder: "root" });
  assert.equal(q.getSnapshot().status, "loading");
  let told = 0;
  const off = q.subscribe(() => {
    told++;
  });
  await wait();
  const first = q.getSnapshot();
  assert.equal(first.status, "ready");
  assert.equal(told, 1);
  assert.equal(hooks.query("files.list", "items", { folder: "root" }), q);
  hooks.invalidate();
  await wait();
  assert.equal(q.getSnapshot(), first, "identical data keeps the same snapshot object");
  assert.equal(told, 1);
  off();
  hooks.close();
});

test("hooks: changed data replaces the snapshot and tells the listener; an unwatched query is re-read when watched again", async () => {
  let v = 1;
  let reads = 0;
  const hooks = createRemoteScreenHooks({
    screens: SCREENS,
    read: async () => {
      reads++;
      return { v };
    },
  });
  const q = hooks.query("files.list", "items");
  const off = q.subscribe(() => undefined);
  await wait();
  const a = q.getSnapshot();
  v = 2;
  hooks.invalidate();
  await wait();
  const b = q.getSnapshot();
  assert.notEqual(a, b);
  assert.deepEqual(b.status === "ready" ? b.data : null, { v: 2 });
  off();
  assert.equal(hooks.watching(), 0);
  v = 3;
  hooks.invalidate();
  await wait();
  assert.equal(reads, 2, "nobody watched, so nothing was read");
  q.subscribe(() => undefined);
  await wait();
  assert.deepEqual((q.getSnapshot() as { data: unknown }).data, { v: 3 });
  hooks.close();
});

test("hooks: a failed read keeps the last answer and reports the error; unknown screens and non-live queries throw", async () => {
  let fail = false;
  const errors: string[] = [];
  const hooks = createRemoteScreenHooks({
    screens: SCREENS,
    read: async () => {
      if (fail) throw new Error("down");
      return { ok: 1 };
    },
    onError: (cap) => errors.push(cap),
  });
  const q = hooks.query("files.list", "items");
  q.subscribe(() => undefined);
  await wait();
  const good = q.getSnapshot();
  fail = true;
  hooks.invalidate();
  await wait();
  assert.equal(q.getSnapshot(), good);
  assert.deepEqual(errors, ["files.list"]);
  assert.throws(() => hooks.query("nope", "items"), /unknown screen/);
  assert.throws(() => hooks.query("files.list", "missing"), /no query/);
  assert.throws(() => hooks.query("files.list", "once"), /not live/);
  hooks.close();
});

test("hooks: key order does not change a query's identity", () => {
  assert.equal(stableJson({ b: 1, a: [2, { d: 1, c: 2 }] }), stableJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
});

const change = (seq: number) => ({
  seq,
  entity: "contact",
  id: `r${seq}`,
  op: "upsert" as const,
  fields: { name: { v: `n${seq}`, hlc: "000000000001-0000-srv", actor: "usr_a" } },
});

test("live: the manager says hello with this device and the cursor, reaches live, reports each batch and acks it", async () => {
  const srv = fakeServer();
  const changes: number[] = [];
  const states: string[] = [];
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "vst_1",
    deviceId: "dev_web",
    epoch: 3,
    registryHash: "h1",
    onChange: (n) => changes.push(n),
    onStatus: (x) => states.push(x),
    dial: srv.dial,
  });
  link.start();
  await settle();
  assert.equal(link.status(), "live");
  assert.deepEqual(srv.sockets[0]!.hellos, [{ cursor: 0, deviceId: "dev_web" }]);
  srv.broadcast({ t: "ev", seq: 5, items: [change(5)] });
  await settle();
  assert.deepEqual(changes, [5]);
  assert.deepEqual(srv.got("ack"), [{ t: "ack", seq: 5 }]);
  link.stop();
  assert.equal(link.status(), "offline");
  assert.equal(states[0], "connecting");
  assert.ok(states.includes("live"));
});

test("live: a server that is not live (update required) leaves the link offline, so the session polls", async () => {
  const srv = fakeServer();
  srv.mode = "update_required";
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "d",
    epoch: 0,
    registryHash: "old",
    onChange: () => undefined,
    dial: srv.dial,
  });
  link.start();
  await settle();
  assert.equal(link.status(), "offline");
  link.stop();
});

test("live: a revoked device (purge) tells the session", async () => {
  const srv = fakeServer();
  let purged = 0;
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "d",
    epoch: 0,
    registryHash: "h",
    onChange: () => undefined,
    onPurge: () => {
      purged++;
    },
    dial: srv.dial,
  });
  link.start();
  await settle();
  srv.broadcast({ t: "purge", epoch: 4 });
  await settle();
  assert.equal(purged, 1);
  link.stop();
});

test("live: the socket address swaps http for ws, drops the path and carries the token", () => {
  assert.equal(socketBase("http://127.0.0.1:7777/x?y=1"), "ws://127.0.0.1:7777");
  assert.equal(socketBase("https://s.test"), "wss://s.test");
  assert.equal(socketPath("ws://127.0.0.1:7777", "a b"), "ws://127.0.0.1:7777/sync/v1/ws?ticket=a%20b");
});

const WHOAMI = {
  principal: { kind: "person", id: "usr_ilian" },
  name: "Ilian Ibarra",
  roles: ["owner"],
  groups: [],
  epoch: 1,
  spaceId: "spc_nw",
};
const SPACE = {
  space: {
    id: "spc_nw",
    name: "Northwind",
    kind: "team",
    owner: "usr_ilian",
    fingerprint: "ab",
    address: { mode: "relay" },
    defaults: {},
  },
};

function sessionGateway(
  extra: Record<string, (s: Seen) => { status?: number; body: unknown }> = {},
): ReturnType<typeof gateway> {
  return gateway({
    "POST /v1/identity/whoami": () => ({ body: { data: WHOAMI } }),
    "GET /v1/spaces/get": () => ({ body: { data: SPACE } }),
    "GET /v1/spaces/switcher": () => ({
      body: { data: { name: "Northwind", kind: "team", role: "Owner", needsYou: 2, unread: 3 } },
    }),
    ...extra,
  });
}

test("session: opens the Space as the signed-in person and builds the card the shell draws", async () => {
  const gw = sessionGateway();
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "vst_1",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  assert.equal(s.me.id, "usr_ilian");
  assert.equal(s.runtime.me.name, "Ilian Ibarra");
  assert.equal(s.def.spaceId, "spc_nw");
  assert.equal(s.def.name, "Northwind");
  assert.equal(s.def.role, "Owner");
  assert.equal(s.def.needsYou, true);
  assert.equal(s.def.console, true);
  assert.deepEqual(s.def.counts, {}, "the Chats badge is Needs you, followed live, never an unread snapshot");
  assert.equal(s.runtime.space.kind, "team");
  assert.equal(gw.seen[0]!.headers["authorization"], "Bearer vst_1");
  s.close();
});

test("session: a place's screen query reads the Space, and a successful call re-reads it", async () => {
  let names = ["a.docx"];
  const gw = sessionGateway({
    "GET /v1/files/list": () => ({ body: { data: { items: names.map((name) => ({ name })) } } }),
    "POST /v1/files/rename": () => {
      names = ["b.docx"];
      return { body: { data: { ok: true } } };
    },
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  const q = s.runtime.screens.query("files.list", "items", { folder: "root" });
  q.subscribe(() => undefined);
  await wait(20);
  assert.deepEqual((q.getSnapshot() as { data: unknown }).data, { items: [{ name: "a.docx" }] });
  await s.runtime.call("files.rename", { id: "f1", name: "b.docx" });
  await wait(250);
  assert.deepEqual((q.getSnapshot() as { data: unknown }).data, { items: [{ name: "b.docx" }] });
  s.close();
});

test("session: a read changes nothing, so a successful read call does not re-read the screen; a write does", async () => {
  let reads = 0;
  const gw = sessionGateway({
    "GET /v1/files/list": () => {
      reads++;
      return { body: { data: { items: [] } } };
    },
    "POST /v1/files/rename": () => ({ body: { data: { ok: true } } }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  const q = s.runtime.screens.query("files.list", "items", { folder: "root" });
  q.subscribe(() => undefined);
  await wait(20);
  const before = reads;
  // files.list is a read in the route table: a screen that reads it on render would otherwise re-read itself every time it rendered
  for (let i = 0; i < 3; i++) await s.runtime.call("files.list", { folder: `other-${i}` });
  await wait(250);
  assert.equal(reads - before, 3, "only the three calls themselves, no re-read of the screen");
  await s.runtime.call("files.rename", { id: "f1", name: "b.docx" });
  await wait(250);
  assert.equal(reads - before, 4, "a write re-reads the screen once");
  s.close();
});

test("session: a read a page asks for twice as it opens is sent once, and sent again after a write", async () => {
  let reads = 0;
  const gw = sessionGateway({
    "GET /v1/files/list": () => {
      reads++;
      return { body: { data: { items: [] } } };
    },
    "POST /v1/files/rename": () => ({ body: { data: { ok: true } } }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  await wait(20);
  await s.runtime.call("files.list", { folder: "a" });
  await s.runtime.call("files.list", { folder: "a" });
  assert.equal(reads, 1);
  await s.runtime.call("files.rename", { id: "f1", name: "b.docx" });
  await s.runtime.call("files.list", { folder: "a" });
  assert.equal(reads, 2);
  s.close();
});

test("session: when the Space changes, the first refresh does not get the page's old seeded answer", async () => {
  let reads = 0;
  const gw = sessionGateway({
    "GET /v1/files/list": () => {
      reads++;
      return { body: { data: { items: [{ name: "fresh" }] } } };
    },
  });
  const pageOpen: PageOpen = {
    page: "home",
    answers: Promise.resolve([{ cap: "files.list", input: { folder: "root" }, data: { items: [{ name: "kept" }] } }]),
    opened: Promise.resolve(null),
    ticketFor: async () => "ticket",
    touch: Promise.resolve(null),
    pass: () => undefined,
  };
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
    pageOpen,
  });
  const q = s.runtime.screens.query("files.list", "items", { folder: "root" });
  const off = q.subscribe(() => undefined);
  assert.deepEqual((q.getSnapshot() as { data: unknown }).data, { items: [{ name: "kept" }] });
  s.hooks.invalidate();
  await wait(20);
  assert.equal(reads, 1, "the refresh asks the Space again");
  assert.deepEqual((q.getSnapshot() as { data: unknown }).data, { items: [{ name: "fresh" }] });
  off();
  s.close();
});

test("session: opening a chat skips only the mark the page open already sent, never a later mark or one that changes unread", async () => {
  const marks: Record<string, unknown>[] = [];
  const views: Record<string, unknown>[] = [];
  const routes: RouteRow[] = [
    ...ROUTES,
    { method: "POST", path: "/v1/threads/mark_read", cap: "threads.mark_read", v: 1 },
    { method: "POST", path: "/v1/sites/chat_viewing", cap: "sites.chat_viewing", v: 1 },
  ];
  const gw = sessionGateway({
    "POST /v1/threads/mark_read": (seen) => {
      marks.push(seen.body as Record<string, unknown>);
      return { body: { data: { unread: 0 } } };
    },
    "POST /v1/sites/chat_viewing": (seen) => {
      views.push(seen.body as Record<string, unknown>);
      return { body: { data: { ok: true } } };
    },
  });
  const pageOpen: PageOpen = {
    page: "chat",
    answers: Promise.resolve(null),
    opened: Promise.resolve("thr_open"),
    ticketFor: async () => "ticket",
    touch: Promise.resolve(null),
    pass: () => undefined,
  };
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => routes,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
    pageOpen,
  });
  assert.equal(s.runtime.claimOpenedRead?.("thr_open"), true);
  assert.equal(s.runtime.claimOpenedRead?.("thr_open"), false, "only one opening skip");
  await s.runtime.call("threads.mark_read", { threadId: "thr_open" });
  await s.runtime.call("threads.mark_read", { threadId: "thr_open", unread: true });
  assert.deepEqual(
    marks,
    [{ threadId: "thr_open" }, { threadId: "thr_open", unread: true }],
    "the opening mark and Mark as Unread both reach the server",
  );
  await s.runtime.call("sites.chat_viewing", { threadId: "thr_open", extra: 1 });
  await s.runtime.call("sites.chat_viewing", { threadId: "thr_open" });
  await s.runtime.call("sites.chat_viewing", { threadId: "thr_open" });
  await s.runtime.call("sites.chat_viewing", { threadId: "thr_other" });
  assert.deepEqual(
    views,
    [{ threadId: "thr_open", extra: 1 }, { threadId: "thr_open" }, { threadId: "thr_other" }],
    "only the first bare viewing of the opened chat is skipped",
  );
  s.close();
});

test("session: opening a chat skips the screen's first mark even when the screen does not claim it", async () => {
  const marks: Record<string, unknown>[] = [];
  const routes: RouteRow[] = [
    ...ROUTES,
    { method: "POST", path: "/v1/threads/mark_read", cap: "threads.mark_read", v: 1 },
  ];
  const gw = sessionGateway({
    "POST /v1/threads/mark_read": (seen) => {
      marks.push(seen.body as Record<string, unknown>);
      return { body: { data: { unread: 0 } } };
    },
  });
  const pageOpen: PageOpen = {
    page: "chat",
    answers: Promise.resolve(null),
    opened: Promise.resolve("thr_open"),
    ticketFor: async () => "ticket",
    touch: Promise.resolve(null),
    pass: () => undefined,
  };
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => routes,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
    pageOpen,
  });
  assert.deepEqual(
    await s.runtime.call("threads.mark_read", { threadId: "thr_open" }),
    { unread: 0 },
    "the opening mark answers without a request",
  );
  assert.equal(s.runtime.claimOpenedRead?.("thr_open"), false, "the one opening skip is used up");
  await s.runtime.call("threads.mark_read", { threadId: "thr_open" });
  await s.runtime.call("threads.mark_read", { threadId: "thr_open", unread: true });
  await s.runtime.call("threads.mark_read", { threadId: "thr_other" });
  assert.deepEqual(
    marks,
    [{ threadId: "thr_open" }, { threadId: "thr_open", unread: true }, { threadId: "thr_other" }],
    "only the first bare mark of the opened chat is skipped",
  );
  s.close();
});

test("session: a chat whose screen shows a newer message than the page marked is not skipped as read", async () => {
  const marks: Record<string, unknown>[] = [];
  const routes: RouteRow[] = [
    ...ROUTES,
    { method: "POST", path: "/v1/threads/mark_read", cap: "threads.mark_read", v: 1 },
  ];
  const gw = sessionGateway({
    "POST /v1/threads/mark_read": (seen) => {
      marks.push(seen.body as Record<string, unknown>);
      return { body: { data: { unread: 0 } } };
    },
  });
  const pageOpen: PageOpen = {
    page: "chat",
    answers: Promise.resolve(null),
    opened: Promise.resolve("thr_open"),
    markedUpto: 5,
    ticketFor: async () => "ticket",
    touch: Promise.resolve(null),
    pass: () => undefined,
  };
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => routes,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
    pageOpen,
  });
  assert.equal(s.runtime.claimOpenedRead?.("thr_open", 6), false, "a message newer than the page mark is not read yet");
  assert.equal(s.runtime.claimOpenedRead?.("thr_open"), false, "the opening skip is used up");
  await s.runtime.call("threads.mark_read", { threadId: "thr_open", upto: 6 });
  assert.deepEqual(
    marks,
    [{ threadId: "thr_open", upto: 6 }],
    "the screen's mark reaches the server with its last shown message",
  );
  s.close();
});

test("session: the person's own action re-reads a side list at once, not after the wait for other people's changes", async () => {
  let reads = 0;
  const gw = sessionGateway({
    "GET /v1/projects/list": () => {
      reads++;
      return { body: { data: { items: [] } } };
    },
    "POST /v1/files/rename": () => ({ body: { data: { ok: true } } }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => [...ROUTES, { method: "GET", path: "/v1/projects/list", cap: "projects.list", v: 1 }],
    screens: async () => new Map([["files.list", screen({ items: { cap: "projects.list", input: {}, live: true } })]]),
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  s.runtime.screens.query("files.list", "items").subscribe(() => undefined);
  await wait(50);
  const before = reads;
  await s.runtime.call("files.rename", { id: "f1", name: "b.docx" });
  await wait(250);
  assert.equal(reads - before, 1);
  s.close();
});

test("session: saying a chat is on screen reads nothing again: an open chat does it on opening and every minute after", async () => {
  let reads = 0;
  const gw = sessionGateway({
    "GET /v1/projects/list": () => {
      reads++;
      return { body: { data: { items: [] } } };
    },
    "POST /v1/sites/chat_viewing": () => ({ body: { data: {} } }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => [...ROUTES, { method: "GET", path: "/v1/projects/list", cap: "projects.list", v: 1 }, { method: "POST", path: "/v1/sites/chat_viewing", cap: "sites.chat_viewing", v: 1 }],
    screens: async () => new Map([["files.list", screen({ items: { cap: "projects.list", input: {}, live: true } })]]),
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  s.runtime.screens.query("files.list", "items").subscribe(() => undefined);
  for (let i = 0; i < 100 && reads === 0; i++) await wait(10);
  const before = reads;
  await s.runtime.call("sites.chat_viewing", { threadId: "thr_open" });
  await s.runtime.call("sites.chat_viewing", { threadId: "thr_open" });
  await wait(250); // standard-ok: nothing may arrive in this time
  assert.equal(reads - before, 0);
  s.close();
});

test("session: a line typed in a terminal reads that terminal again, and none of the lists round the edges", async () => {
  const read: string[] = [];
  const list = (cap: string) => () => {
    read.push(cap);
    return { body: { data: { items: [] } } };
  };
  const gw = sessionGateway({
    "GET /v1/agents/list": list("agents.list"),
    "GET /v1/connections/list": list("connections.list"),
    "GET /v1/terminal/read": list("terminal.read"),
    "POST /v1/terminal/input": () => ({ body: { data: {} } }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => [
      ...ROUTES,
      { method: "GET", path: "/v1/agents/list", cap: "agents.list", v: 1 },
      { method: "GET", path: "/v1/connections/list", cap: "connections.list", v: 1 },
      { method: "GET", path: "/v1/terminal/read", cap: "terminal.read", v: 1 },
      { method: "POST", path: "/v1/terminal/input", cap: "terminal.input", v: 1 },
    ],
    screens: async () =>
      new Map([
        [
          "files.list",
          screen({
            agents: { cap: "agents.list", input: {}, live: true },
            connections: { cap: "connections.list", input: {}, live: true },
            output: { cap: "terminal.read", input: {}, live: true },
          }),
        ],
      ]),
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  for (const q of ["agents", "connections", "output"]) s.runtime.screens.query("files.list", q).subscribe(() => undefined);
  await wait(50);
  read.length = 0;
  for (let i = 0; i < 2; i++) {
    await s.runtime.call("terminal.input", { terminalId: "trm_1", data: "ls\r" });
    await wait(250);
  }
  assert.deepEqual(read, ["terminal.read", "terminal.read"]);
  s.close();
});

test("session: a line typed in a terminal leaves the lists of the newer screens alone too, and the person's rights", async () => {
  const read: string[] = [];
  const list = (cap: string) => () => {
    read.push(cap);
    return { body: { data: { items: [] } } };
  };
  const gw = sessionGateway({
    "POST /v1/identity/whoami": () => {
      read.push("identity.whoami");
      return { body: { data: { ...WHOAMI, permissions: ["files.read"] } } };
    },
    "GET /v1/agents/list": list("agents.list"),
    "GET /v1/connections/list": list("connections.list"),
    "GET /v1/terminal/read": list("terminal.read"),
    "POST /v1/terminal/input": () => ({ body: { data: {} } }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => [
      ...ROUTES,
      { method: "GET", path: "/v1/agents/list", cap: "agents.list", v: 1 },
      { method: "GET", path: "/v1/connections/list", cap: "connections.list", v: 1 },
      { method: "GET", path: "/v1/terminal/read", cap: "terminal.read", v: 1 },
      { method: "POST", path: "/v1/terminal/input", cap: "terminal.input", v: 1 },
    ],
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  const clock = createTestClock();
  const p = createLiveProvider(s.runtime, { get: { agents: { cap: "agents.list" }, connections: { cap: "connections.list" }, output: { cap: "terminal.read" } } }, clock);
  for (const q of ["agents", "connections", "output"]) p.watch(q, {}, () => undefined);
  await wait(600);
  clock.advance(60_000);
  read.length = 0;
  await s.runtime.call("terminal.input", { terminalId: "trm_1", data: "ls\r" });
  await wait(700);
  assert.deepEqual(read, ["terminal.read"]);
  s.close();
});

test("session: while the window is hidden a change waits, and showing the window re-reads at once", async () => {
  let reads = 0;
  const listeners = new Map<string, () => void>();
  const doc = {
    visibilityState: "hidden",
    addEventListener: (t: string, l: () => void) => {
      listeners.set(t, l);
    },
    removeEventListener: (t: string) => {
      listeners.delete(t);
    },
  };
  const g = globalThis as { document?: unknown };
  const was = g.document;
  g.document = doc;
  try {
    const gw = sessionGateway({
      "GET /v1/files/list": () => {
        reads++;
        return { body: { data: { items: [] } } };
      },
      "POST /v1/files/rename": () => ({ body: { data: { ok: true } } }),
    });
    const s = await openRealSession({
      baseUrl: "http://s.test",
      token: "t",
      fetch: gw.fetch,
      routes: async () => ROUTES,
      screens: async () => SCREENS,
      dial: fakeServer().dial,
      pollMs: 1_000_000,
    });
    const q = s.runtime.screens.query("files.list", "items", { folder: "root" });
    q.subscribe(() => undefined);
    await wait(20);
    const before = reads;
    await s.runtime.call("files.rename", { id: "f1", name: "b.docx" });
    await wait(250);
    assert.equal(reads, before, "hidden: the re-read waits");
    doc.visibilityState = "visible";
    listeners.get("visibilitychange")!();
    await wait(20);
    assert.equal(reads, before + 1, "shown: it happens now");
    s.close();
    assert.equal(listeners.has("visibilitychange"), false, "closing the session stops listening");
  } finally {
    g.document = was;
  }
});

test("session: last seen follows activity: opening, a press, a key and the window showing again touch the device, at most once a minute, never on a timer", async () => {
  const touches: number[] = [];
  let t = 1_000_000;
  const listeners = new Map<string, Array<() => void>>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (k: string, l: () => void) => {
      listeners.set(k, [...(listeners.get(k) ?? []), l]);
    },
    removeEventListener: (k: string, l: () => void) => {
      listeners.set(
        k,
        (listeners.get(k) ?? []).filter((x) => x !== l),
      );
    },
  };
  const fire = (k: string): void => {
    for (const l of listeners.get(k) ?? []) l();
  };
  const g = globalThis as { document?: unknown };
  const was = g.document;
  g.document = doc;
  try {
    const gw = sessionGateway({
      "POST /v1/devices/touch": () => {
        touches.push(t);
        return { body: { data: { ok: true, lastSeenAt: t } } };
      },
    });
    const s = await openRealSession({
      baseUrl: "http://s.test",
      token: "t",
      fetch: gw.fetch,
      routes: async () => [...ROUTES, { method: "POST", path: "/v1/devices/touch", cap: "devices.touch", v: 1 }],
      screens: async () => SCREENS,
      dial: fakeServer().dial,
      pollMs: 1_000_000,
      now: () => t,
    });
    await wait(20);
    assert.equal(touches.length, 1, "opening the Space is activity");
    t += 10_000;
    fire("pointerdown");
    fire("keydown");
    await wait(10);
    assert.equal(touches.length, 1, "inside a minute nothing more is sent");
    t += 61_000;
    fire("keydown");
    await wait(10);
    assert.equal(touches.length, 2, "a key a minute later moves last seen");
    t += 61_000;
    fire("visibilitychange");
    await wait(10);
    assert.equal(touches.length, 3, "the window showing again moves it");
    t += 600_000;
    await wait(30);
    assert.equal(touches.length, 3, "an idle window sends nothing");
    s.close();
    t += 61_000;
    fire("pointerdown");
    await wait(10);
    assert.equal(touches.length, 3, "a closed session stops listening");
  } finally {
    g.document = was;
  }
});

test("session: a 401 on any call ends the session and tells the shell once", async () => {
  let out = 0;
  const gw = sessionGateway({
    "POST /v1/files/rename": () => ({
      status: 401,
      body: { error: { code: "auth.unauthenticated", message: "Sign in.", traceId: "t" } },
    }),
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    onSignedOut: () => {
      out++;
    },
    pollMs: 1_000_000,
  });
  await assert.rejects(s.runtime.call("files.rename", {}), CapError);
  await assert.rejects(s.runtime.call("files.rename", {}), CapError);
  assert.equal(out, 1);
  s.close();
});

test("session: a network failure marks the Space offline for the title bar, and the next answer brings it back", async () => {
  let down = false;
  const gw = sessionGateway({ "GET /v1/files/list": () => ({ body: { data: { items: [] } } }) });
  const flaky = (async (...a: Parameters<typeof fetch>) => {
    if (down) throw new TypeError("fetch failed");
    return gw.fetch(...a);
  }) as typeof fetch;
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: flaky,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  assert.equal(s.runtime.connection.get(), "online");
  let told = 0;
  s.runtime.connection.subscribe(() => {
    told++;
  });
  down = true;
  await assert.rejects(s.runtime.call("files.list", {}));
  assert.equal(s.runtime.connection.get(), "offline");
  down = false;
  await s.runtime.call("files.list", {});
  assert.equal(s.runtime.connection.get(), "online");
  assert.ok(told >= 2);
  s.close();
});

test("session: opening a target maps the screen to its rail place and passes the item in the hash", async () => {
  const gw = sessionGateway();
  const opened: [string, string][] = [];
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    navigate: (p, h) => opened.push([p, h]),
    pollMs: 1_000_000,
  });
  s.runtime.open({ screen: "files.list", args: { upload: true } });
  s.runtime.open({ screen: "nowhere.screen" });
  s.runtime.open({ subject: { type: "record", id: "rec_1" } });
  s.runtime.open({ subject: { type: "spaceship", id: "x" } });
  assert.deepEqual(opened, [
    ["files", "screen=files.list&upload=true"],
    ["records", "subject=record%3Arec_1"],
  ]);
  const shellOpened: string[] = [];
  const s2 = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => new Map([["shell.cmdk", { ...SCREENS.get("files.list")!, id: "shell.cmdk", place: "shell" }]]),
    dial: fakeServer().dial,
    shell: (sc) => shellOpened.push(sc),
    pollMs: 1_000_000,
  });
  s2.runtime.open({ screen: "shell.cmdk" });
  assert.deepEqual(shellOpened, ["shell.cmdk"]);
  s2.close();
  assert.equal(targetHash({ subject: { type: "record", id: "rec_1" } }), "subject=record%3Arec_1");
  s.close();
});

test("session: where a remembered fact was said opens that chat at that message, a website still opens as one", async () => {
  const opened: string[] = [];
  const sites: string[] = [];
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: sessionGateway().fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    navigate: (p, h) => opened.push(`${p} ${decodeURIComponent(h)}`),
    openUrl: (u) => sites.push(u),
    pollMs: 1_000_000,
  });
  for (const link of ["/chats/thr_1#msg_7", "/chats/thr_2?m=msg_8", "/chats/thr_3"]) s.runtime.openUrl(link);
  for (const link of ["https://example.test/chats/thr_1#msg_7", "/chats/thr_1/../../x"]) s.runtime.openUrl(link);
  await settle();
  assert.deepEqual(opened.sort(), ["chats subject=thread:thr_1&m=msg_7", "chats subject=thread:thr_2&m=msg_8", "chats subject=thread:thr_3"]);
  assert.deepEqual(sites, ["https://example.test/chats/thr_1#msg_7", "/chats/thr_1/../../x"]);
  s.close();
});

function memoryStore(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

test("layout keeps SSR and the first browser frame address-neutral", () => {
  assert.equal(hydrationBaseUrl(false), null);
  assert.equal(hydrationBaseUrl(true), undefined);
});

test("stored: a session is kept, read back, and cleared; junk reads as no session", () => {
  const store = memoryStore();
  assert.equal(readStored(store), null);
  const def = { spaceId: "spc_nw", name: "Northwind" } as never;
  writeStored({ baseUrl: "http://s.test", token: "t", def, personId: "usr_1", marker: "fp" }, store);
  assert.equal(readStored(store)?.token, "t");
  store.setItem("vyre.session.v1", "{not json");
  assert.equal(readStored(store), null);
  writeStored({ baseUrl: "http://s.test", token: "t", def, personId: "usr_1", marker: "fp" }, store);
  clearStored(store);
  assert.equal(readStored(store), null);
});

test("stored: clearing one Space preserves every other saved Space", () => {
  const store = memoryStore();
  const def = { spaceId: "spc_nw", name: "Northwind" } as never;
  const harbor = { ...def, spaceId: "spc_hb", name: "Harbor" };
  writeStored(
    { baseUrl: "https://northwind.test", token: "nw", def, personId: "usr_1", marker: "northwind-marker" },
    store,
  );
  writeStored(
    { baseUrl: "https://harbor.test", token: "hb", def: harbor, personId: "usr_1", marker: "harbor-marker" },
    store,
  );
  clearStored(store, "https://northwind.test");
  assert.equal(readStored(store, "https://northwind.test"), null);
  assert.equal(readStored(store, "https://harbor.test")?.token, "hb");
});

test("an address transition loads only that address's session", () => {
  const store = memoryStore();
  const alpha = { spaceId: "spc_alpha", name: "Alpha" } as never;
  const beta = { spaceId: "spc_beta", name: "Beta" } as never;
  writeStored(
    { baseUrl: "https://alpha.test", token: "alpha", def: alpha, personId: "usr_alpha", marker: "alpha" },
    store,
  );

  const noBeta = phaseForStoredAddress(readStored(store, "https://beta.test"));
  assert.deepEqual(noBeta, { kind: "signin" }, "B without a stored session cannot retain A's shell");

  writeStored({ baseUrl: "https://beta.test", token: "beta", def: beta, personId: "usr_beta", marker: "beta" }, store);
  const savedBeta = phaseForStoredAddress(readStored(store, "https://beta.test"));
  assert.equal(savedBeta.kind, "shell");
  if (savedBeta.kind === "shell")
    assert.equal(savedBeta.stored.def.spaceId, "spc_beta", "the next address loads only its own session");
});

test("the anonymous sign-in route discovers options before normal password sign-in, never spaces.get", async () => {
  const gw = gateway({
    "POST /v1/identity/sign_in_options": (seen) => {
      assert.equal(seen.headers["authorization"], undefined, "options are safe before authentication");
      return {
        body: {
          data: {
            name: "Northwind",
            fingerprint: "display-only",
            password: true,
            github: true,
            sso: [{ key: "google", title: "Google" }],
            secondFactorRequired: false,
          },
        },
      };
    },
    "POST /v1/identity/sign_in": (seen) => {
      assert.equal(seen.headers["authorization"], undefined);
      return { body: { data: { status: "ok", session: { token: "vst_1" } } } };
    },
    "GET /v1/spaces/get": (seen) => {
      assert.equal(seen.headers["authorization"], "Bearer vst_1", "the Space is read only after authentication");
      return { body: { data: SPACE } };
    },
  });
  const anonymous = createCapCaller({
    baseUrl: "https://northwind.test",
    token: () => null,
    fetch: gw.fetch,
    routes: async () => ROUTES,
  });
  const authenticated = createCapCaller({
    baseUrl: "https://northwind.test",
    token: () => "vst_1",
    fetch: gw.fetch,
    routes: async () => ROUTES,
  });
  const opened = {
    def: { spaceId: "spc_nw", name: "Northwind" },
    me: { id: "usr_1" },
    close: () => undefined,
  } as never;
  const result = await signInAndVerify({
    baseUrl: "https://northwind.test",
    discover: async () => anonymous("identity.sign_in_options", {}) as never,
    signIn: async () =>
      anonymous("identity.sign_in", {
        username: "dana",
        password: "harbor-lamp",
        deviceName: "Web browser",
        deviceClass: "web",
      }) as never,
    open: async () => opened,
    getSpace: async () => {
      const space = ((await authenticated("spaces.get", {})) as typeof SPACE).space;
      return { id: space.id, marker: space.fingerprint };
    },
    persist: () => undefined,
  });
  assert.equal(result.status, "ok");
  assert.deepEqual(
    gw.seen.map((s) => s.url),
    ["/v1/identity/sign_in_options", "/v1/identity/sign_in", "/v1/spaces/get"],
  );
  assert.equal(result.options.name, "Northwind");
  assert.equal(
    result.stored?.marker,
    "ab",
    "a first sign-in stores the authenticated continuity marker, not the anonymous display value",
  );
});

test("personal-key work runs only after a password session is verified and persisted", async () => {
  let unlocks = 0;
  let writes = 0;
  await assert.rejects(
    signInAndVerify({
      baseUrl: "https://northwind.test",
      discover: async () => ({
        name: "Northwind",
        fingerprint: "display",
        password: true,
        github: false,
        sso: [],
        secondFactorRequired: false,
      }),
      signIn: async () => ({ status: "ok", session: { token: "vst_1" } }),
      open: async () => {
        throw new Error("whoami failed");
      },
      getSpace: async () => ({ id: "spc_nw", marker: "marker" }),
      persist: () => {
        writes++;
      },
      afterVerified: async () => {
        unlocks++;
      },
    }),
    /whoami failed/,
  );
  assert.deepEqual([writes, unlocks], [0, 0], "a token alone never unlocks the local person key");

  const result = await signInAndVerify({
    baseUrl: "https://northwind.test",
    discover: async () => ({
      name: "Northwind",
      fingerprint: "display",
      password: true,
      github: false,
      sso: [],
      secondFactorRequired: false,
    }),
    signIn: async () => ({ status: "ok", session: { token: "vst_2" } }),
    open: async () =>
      ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_1" }, close: () => undefined }) as never,
    getSpace: async () => ({ id: "spc_nw", marker: "marker" }),
    persist: () => {
      writes++;
    },
    afterVerified: async () => {
      unlocks++;
    },
  });
  assert.equal(result.status, "ok");
  assert.deepEqual([writes, unlocks], [1, 1]);
});

test("verification persists only after the opened session and authenticated Space IDs agree", async () => {
  const calls: string[] = [];
  const writes: unknown[] = [];
  const real = {
    def: { spaceId: "spc_nw" },
    me: { id: "usr_1" },
    close: () => {
      calls.push("close");
    },
  } as never;
  const stored = await openVerifiedSession({
    baseUrl: "https://northwind.test",
    token: "vst_1",
    continuity: { id: "spc_nw", marker: "marker_1" },
    open: async () => {
      calls.push("open:whoami+spaces.get");
      return real;
    },
    getSpace: async () => {
      calls.push("get:spaces.get");
      return { id: "spc_nw", marker: "marker_1" };
    },
    persist: (candidate) => writes.push(candidate),
  });
  assert.deepEqual(calls, ["open:whoami+spaces.get", "get:spaces.get", "close"]);
  assert.equal(writes.length, 1, "storage waits for identity.whoami and both spaces.get checks");
  assert.equal(stored.marker, "marker_1");
});

test("the username typed at sign-in is kept with the stored session, so Settings can start the handle from it", async () => {
  const real = { def: { spaceId: "spc_nw" }, me: { id: "usr_1" }, close: () => {} } as never;
  const writes: Array<{ username?: string }> = [];
  const make = (username?: string) =>
    openVerifiedSession({
      baseUrl: "https://northwind.test",
      token: "vst_1",
      ...(username ? { username } : {}),
      open: async () => real,
      getSpace: async () => ({ id: "spc_nw", marker: "m" }),
      persist: (c) => writes.push(c),
    });
  assert.equal((await make("olivia")).username, "olivia");
  assert.equal("username" in (await make()), false, "a way in that types no username stores none");
});

test("verification never persists when identity.whoami cannot open the real session", async () => {
  let writes = 0;
  await assert.rejects(
    openVerifiedSession({
      baseUrl: "https://northwind.test",
      token: "vst_1",
      continuity: { id: "spc_nw" },
      open: async () => {
        throw new Error("identity.whoami rejected the session");
      },
      getSpace: async () => ({ id: "spc_nw", marker: "marker_1" }),
      persist: () => {
        writes++;
      },
    }),
    /whoami rejected/i,
  );
  assert.equal(writes, 0);
});

test("verification rejects a continuity-marker mismatch without persisting the session", async () => {
  let writes = 0;
  let closed = 0;
  const real = {
    def: { spaceId: "spc_nw" },
    me: { id: "usr_1" },
    close: () => {
      closed++;
    },
  } as never;
  await assert.rejects(
    openVerifiedSession({
      baseUrl: "https://northwind.test",
      token: "vst_1",
      continuity: { id: "spc_nw", marker: "marker_expected" },
      open: async () => real,
      getSpace: async () => ({ id: "spc_nw", marker: "marker_other" }),
      persist: () => {
        writes++;
      },
    }),
    /no longer matches/i,
  );
  assert.deepEqual([writes, closed], [0, 1]);
});

test("a returning session rejects a changed continuity marker and closes before shell use", async () => {
  let closed = 0;
  const stored = {
    baseUrl: "https://northwind.test",
    token: "vst_1",
    def: { spaceId: "spc_nw", name: "Northwind" } as never,
    personId: "usr_1",
    marker: "marker_saved",
  };
  await assert.rejects(
    verifyStoredSession({
      stored,
      open: async () => ({
        def: stored.def,
        me: { id: "usr_1" },
        close: () => {
          closed++;
        },
      }),
      getSpace: async () => ({ id: "spc_nw", marker: "marker_changed" }),
    }),
    /no longer matches/i,
  );
  assert.equal(closed, 1);
});

test("verification blocks persistence when authenticated Space IDs differ", async () => {
  let writes = 0;
  await assert.rejects(
    openVerifiedSession({
      baseUrl: "https://northwind.test",
      token: "vst_1",
      open: async () => ({ def: { spaceId: "spc_nw" }, me: { id: "usr_1" }, close: () => undefined }) as never,
      getSpace: async () => ({ id: "spc_other", marker: "marker_1" }),
      persist: () => {
        writes++;
      },
    }),
    /no longer matches/i,
  );
  assert.equal(writes, 0);
});

test("stored: the Space address is HTTP(S), never the packaged shell origin", () => {
  assert.equal(
    spaceAddress({ origin: "http://127.0.0.1:3000", search: "?space=http%3A%2F%2F10.0.0.2%3A7777%2F" }),
    null,
    "LAN HTTP never carries credentials",
  );
  assert.equal(
    spaceAddress({ origin: "http://127.0.0.1:3000", search: "?space=http%3A%2F%2Flocalhost%3A7777%2F" }),
    "http://localhost:7777",
  );
  assert.equal(
    spaceAddress({ origin: "http://127.0.0.1:3000", search: "?space=http%3A%2F%2F127.0.0.1%3A7777%2F" }),
    "http://127.0.0.1:7777",
  );
  assert.equal(
    spaceAddress({ origin: "http://127.0.0.1:3000", search: "?space=http%3A%2F%2F%5B%3A%3A1%5D%3A7777%2F" }),
    "http://[::1]:7777",
  );
  assert.equal(spaceAddress({ origin: "https://northwind.vyre.run", search: "" }), "https://northwind.vyre.run");
  assert.equal(spaceAddress({ origin: "https://x.test", search: "?space=javascript:alert(1)" }), null);
  assert.equal(spaceAddress({ origin: "tauri://localhost", search: "" }), null);
  assert.equal(spaceAddress({ origin: "tauri://localhost", search: "?space=tauri%3A%2F%2Flocalhost" }), null);
});
test("desktop bootstrap routes its pending link before live links and unsubscribes safely", async () => {
  let live: ((link: DesktopDeepLink) => void) | undefined;
  let unlistened = 0;
  const seen: unknown[] = [];
  const stop = await consumeDesktopBootstrap(
    {
      bootstrap: async () => ({
        info: {} as never,
        pendingLink: {
          action: "join",
          params: { address: "https://northwind.vyre.run", code: "one-time-code", fp: "ab12" },
        },
      }),
      listenLinks: async (listener) => {
        live = listener;
        return () => {
          unlistened++;
        };
      },
    },
    (route) => seen.push(route),
  );
  live?.({ action: "signin", params: { address: "https://northwind.vyre.run" } });
  assert.deepEqual(seen, [
    { kind: "join", address: "https://northwind.vyre.run", code: "one-time-code", fingerprint: "ab12" },
    { kind: "signin", address: "https://northwind.vyre.run" },
  ]);
  stop();
  stop();
  assert.equal(unlistened, 1);
});

test("desktop links only route verified Space addresses into the existing flows", () => {
  assert.deepEqual(routeDesktopLink({ action: "open", params: { address: "http://127.0.0.1:7777" } }), {
    kind: "signin",
    address: "http://127.0.0.1:7777",
  });
  assert.deepEqual(routeDesktopLink({ action: "signin", params: { address: "http://localhost:7777" } }), {
    kind: "signin",
    address: "http://localhost:7777",
  });
  assert.deepEqual(
    routeDesktopLink({ action: "pair", params: { address: "https://northwind.vyre.run", code: "pairing-code" } }),
    { kind: "pair", address: "https://northwind.vyre.run", code: "pairing-code" },
  );
  for (const action of ["open", "signin", "pair"] as const)
    assert.equal(
      routeDesktopLink({
        action,
        params: { address: "http://10.0.0.2:7777", ...(action === "pair" ? { code: "never-send" } : {}) },
      }),
      null,
      `${action} never sends a credential or code over LAN HTTP`,
    );
  assert.equal(
    routeDesktopLink({
      action: "join",
      params: { address: "http://127.0.0.1:7777", code: "one-time-code", fp: "ab12" },
    }),
    null,
    "join links require HTTPS",
  );
  assert.equal(
    routeDesktopLink({ action: "join", params: { address: "https://northwind.vyre.run", code: "", fp: "ab12" } }),
    null,
  );
  assert.equal(routeDesktopLink({ action: "signin", params: { address: "tauri://localhost" } }), null);
});

test("desktop pairing redeems anonymously, verifies the Space, then persists without key ciphertext", async () => {
  const route = routeDesktopLink({
    action: "pair",
    params: { address: "https://northwind.vyre.run", code: "pair-code" },
  });
  assert.ok(route && route.kind === "pair");
  const calls: { cap: string; input: unknown }[] = [];
  let persisted: unknown;
  const stored = await redeemDesktopPair(route, {
    anonymous: async (cap, input) => {
      calls.push({ cap, input });
      return { status: "ok", session: { token: "vst_pair", epoch: 4 }, keys: { privateKeyWrapped: "ciphertext" } };
    },
    open: async (token) =>
      ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_1" }, close: () => undefined, token }) as never,
    getSpace: async () => ({ id: "spc_nw", marker: "current-display-marker" }),
    persist: (s) => {
      persisted = s;
    },
  });
  assert.deepEqual(calls, [
    { cap: "identity.pair_redeem", input: { code: "pair-code", deviceName: "Vyre desktop", deviceClass: "desktop" } },
  ]);
  assert.deepEqual(stored, {
    baseUrl: "https://northwind.vyre.run",
    token: "vst_pair",
    def: { spaceId: "spc_nw", name: "Northwind" },
    personId: "usr_1",
    marker: "current-display-marker",
  });
  assert.deepEqual(persisted, stored);
  assert.equal("keys" in stored, false, "pairing ciphertext never reaches ordinary session storage");
  assert.deepEqual(
    consumeDesktopRoute(route),
    { kind: "signin", address: "https://northwind.vyre.run" },
    "after the successful pair, a sign-out has only the ordinary sign-in route, never the consumed code",
  );
});

test("desktop pair persists verified sessions by default and leaves the sync epoch to the hello handshake", async () => {
  const store = memoryStore();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  try {
    const route = routeDesktopLink({
      action: "pair",
      params: { address: "https://northwind.vyre.run", code: "pair-code" },
    });
    assert.ok(route && route.kind === "pair");
    const stored = await redeemDesktopPair(route, {
      anonymous: async () => ({ status: "ok", session: { token: "vst_pair", epoch: 9 } }),
      open: async () =>
        ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_1" }, close: () => undefined }) as never,
      getSpace: async () => ({ id: "spc_nw", marker: "current-display-marker" }),
    });
    assert.equal(stored.syncEpoch, undefined);
    assert.deepEqual(readStored(store, "https://northwind.vyre.run"), stored);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("desktop joining previews first and accepts with a real Space-key bundle", async () => {
  const route = routeDesktopLink({
    action: "join",
    params: { address: "https://northwind.vyre.run", code: "invite-code", fp: "untrusted-link-display" },
  });
  assert.ok(route && route.kind === "join");
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const anonymous = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input: input as Record<string, unknown> });
    if (cap === "members.invites.preview")
      return {
        spaceId: "spc_nw",
        spaceName: "Northwind",
        invitedBy: "Maya",
        role: "Member",
        expiresAt: 1,
        fingerprint: "server-display-marker",
      };
    return { personId: "usr_dana", token: "vst_join", sessionId: "ses_join", epoch: 2 };
  };
  const invite = await previewDesktopJoin(route, anonymous);
  const stored = await acceptDesktopJoin(
    invite,
    {
      username: "dana",
      displayName: "Dana",
      password: "a good password",
      deviceName: "Dana's Mac",
      ai: { choice: "none" },
    },
    {
      anonymous,
      open: async () =>
        ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_dana" }, close: () => undefined }) as never,
      getSpace: async () => ({ id: "spc_nw", marker: "authenticated-marker" }),
      persist: () => undefined,
    },
  );
  assert.equal(invite.preview.fingerprint, "server-display-marker", "the link fingerprint is never a trust pin");
  const accept = calls.find((c) => c.cap === "members.accept")!;
  assert.equal(accept.input["code"], "invite-code");
  assert.equal((accept.input["keys"] as { spaceKeys: unknown[] }).spaceKeys.length, 1);
  assert.equal("personKey" in (accept.input["keys"] as object), false, "only wrapped key material leaves the client");
  assert.equal(stored.marker, "authenticated-marker");
  assert.deepEqual(
    consumeDesktopRoute(route),
    { kind: "signin", address: "https://northwind.vyre.run" },
    "after the successful join, a sign-out has only the ordinary sign-in route, never the consumed code",
  );
});

// "Remind me at 9" means nine where the person is: joining keeps their computer's time zone as theirs, as setting up does for the owner.
test("joining a Space saves this computer's time zone as the new person's own", async () => {
  const route = routeDesktopLink({ action: "join", params: { address: "https://northwind.vyre.run", code: "invite-zone", fp: "f" } });
  assert.ok(route?.kind === "join");
  const set: Record<string, unknown>[] = [];
  const invite = await previewDesktopJoin(route, async () => ({ spaceId: "spc_nw", spaceName: "Northwind", invitedBy: "Maya", role: "Member", expiresAt: 1, fingerprint: "f" }));
  await acceptDesktopJoin(
    invite,
    { username: "dana", displayName: "Dana", password: "a good password", deviceName: "Dana's Mac", ai: { choice: "none" } },
    {
      anonymous: async () => ({ personId: "usr_dana", token: "vst_join", sessionId: "ses_join", epoch: 2 }),
      callAs: (token) => async (cap, input) => {
        assert.equal(token, "vst_join");
        if (cap === "settings.get") return { row: { source: "default" } };
        set.push({ cap, ...input });
        return {};
      },
      open: async () => ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_dana" }, close: () => undefined }) as never,
      getSpace: async () => ({ id: "spc_nw", marker: "m" }),
      persist: () => undefined,
    },
  );
  assert.deepEqual(set, [{ cap: "settings.set", key: "profile.timezone", value: Intl.DateTimeFormat().resolvedOptions().timeZone }]);
});

test("desktop joining never persists when the post-accept authenticated Space differs from the preview", async () => {
  const route = routeDesktopLink({
    action: "join",
    params: { address: "https://northwind.vyre.run", code: "invite-code", fp: "display-only" },
  });
  assert.ok(route && route.kind === "join");
  const invite = await previewDesktopJoin(route, async () => ({
    spaceId: "spc_preview",
    spaceName: "Northwind",
    invitedBy: "Maya",
    role: "Member",
    expiresAt: 1,
    fingerprint: "server-display-marker",
  }));
  let writes = 0;
  await assert.rejects(
    acceptDesktopJoin(
      invite,
      {
        username: "dana",
        displayName: "Dana",
        password: "a good password",
        deviceName: "Dana's Mac",
        ai: { choice: "none" },
      },
      {
        anonymous: async () => ({ personId: "usr_dana", token: "vst_join", sessionId: "ses_join", epoch: 2 }),
        open: async () =>
          ({
            def: { spaceId: "spc_authenticated", name: "Elsewhere" },
            me: { id: "usr_dana" },
            close: () => undefined,
          }) as never,
        getSpace: async () => ({ id: "spc_authenticated", marker: "authenticated-marker" }),
        persist: () => {
          writes++;
        },
      },
    ),
    /Space no longer matches/,
  );
  assert.equal(writes, 0);
});

test("desktop join persists the verified session by default, never the identity epoch", async () => {
  const store = memoryStore();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  try {
    const route = routeDesktopLink({
      action: "join",
      params: { address: "https://northwind.vyre.run", code: "invite-code", fp: "display-only" },
    });
    assert.ok(route && route.kind === "join");
    const anonymous = async (cap: string): Promise<unknown> =>
      cap === "members.invites.preview"
        ? {
            spaceId: "spc_nw",
            spaceName: "Northwind",
            invitedBy: "Maya",
            role: "Member",
            expiresAt: 1,
            fingerprint: "server-display-marker",
          }
        : { personId: "usr_dana", token: "vst_join", sessionId: "ses_join", epoch: 11 };
    const invite = await previewDesktopJoin(route, anonymous);
    const stored = await acceptDesktopJoin(
      invite,
      {
        username: "dana",
        displayName: "Dana",
        password: "a good password",
        deviceName: "Dana's Mac",
        ai: { choice: "none" },
      },
      {
        anonymous,
        open: async () =>
          ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_dana" }, close: () => undefined }) as never,
        getSpace: async () => ({ id: "spc_nw", marker: "authenticated-marker" }),
      },
    );
    assert.equal(stored.syncEpoch, undefined);
    assert.deepEqual(readStored(store, "https://northwind.vyre.run"), stored);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("desktop pair and invite failures redact one-time codes", async () => {
  const pair = routeDesktopLink({
    action: "pair",
    params: { address: "https://northwind.vyre.run", code: "pair-secret" },
  });
  const join = routeDesktopLink({
    action: "join",
    params: { address: "https://northwind.vyre.run", code: "invite-secret", fp: "display-only" },
  });
  assert.ok(pair && pair.kind === "pair");
  assert.ok(join && join.kind === "join");
  await assert.rejects(
    redeemDesktopPair(pair, {
      anonymous: async () => {
        throw new Error("pair-secret was refused");
      },
      open: async () => {
        throw new Error("not reached");
      },
      getSpace: async () => ({ id: "", marker: "" }),
    }),
    (error: unknown) => error instanceof Error && !error.message.includes("pair-secret"),
  );
  await assert.rejects(
    previewDesktopJoin(join, async () => {
      throw new Error("invite-secret was refused");
    }),
    (error: unknown) => error instanceof Error && !error.message.includes("invite-secret"),
  );
});

test("hooks: a read that fails leaves the query loading, with the error available to the place that asked", async () => {
  const hooks = createRemoteScreenHooks({
    screens: SCREENS,
    read: async () => {
      throw new CapError({ code: "validation.not_found", message: "no", traceId: "t", status: 404 });
    },
  });
  const q = hooks.query("files.list", "items");
  let told = 0;
  q.subscribe(() => {
    told++;
  });
  assert.equal((q.getSnapshot() as { error?: unknown }).error, undefined);
  await wait();
  const snap = q.getSnapshot() as { status: string; error?: { code?: string; message?: string; traceId?: string } };
  assert.equal(snap.status, "loading");
  assert.deepEqual(snap.error, { message: "no", code: "validation.not_found", traceId: "t" });
  assert.equal(told, 1, "the listener looked again once");
  hooks.close();
});

test("hooks: pointers outside /state read from the state's own section, so a place hands over its route", async () => {
  const seen: Record<string, unknown>[] = [];
  const screens = new Map<string, ScreenIndexEntry>([
    [
      "a.canvas",
      {
        ...screen({
          automation: {
            cap: "automations.get",
            input: { automationId: "/route/automationId", q: "/state/q", gone: "/draft/none" },
            live: true,
          },
        }),
        id: "a.canvas",
      },
    ],
  ]);
  const hooks = createRemoteScreenHooks({
    screens,
    read: async (_c, input) => {
      seen.push(input);
      return {};
    },
  });
  hooks.query("a.canvas", "automation", { q: "x", route: { automationId: "aut_1" } }).subscribe(() => undefined);
  await wait();
  assert.deepEqual(seen, [{ automationId: "aut_1", q: "x" }]);
  hooks.close();
});

test("hooks: prefetch reads a live query once with nobody watching, and the first watcher finds the answer", async () => {
  let reads = 0;
  const hooks = createRemoteScreenHooks({
    screens: SCREENS,
    read: async () => {
      reads++;
      return { items: [] };
    },
  });
  hooks.prefetch("files.list", "items", { folder: "root" });
  hooks.prefetch("files.list", "items", { folder: "root" });
  hooks.prefetch("files.list", "once");
  hooks.prefetch("nope", "items");
  await wait();
  assert.equal(reads, 1);
  const q = hooks.query("files.list", "items", { folder: "root" });
  assert.equal(q.getSnapshot().status, "ready", "ready on the first read, no loading frame");
  q.subscribe(() => undefined);
  await wait();
  assert.equal(reads, 1, "watching a warmed query does not read it again");
  hooks.close();
});

/** A server with its own sync epoch: a hello with a lower epoch is answered purge (what sync's decideMode does), anything else live. Records each hello's epoch. */
function epochServer(serverEpoch: number): { dial: Parameters<typeof createLiveLink>[0]["dial"]; hellos: number[] } {
  const hellos: number[] = [];
  const dial: NonNullable<Parameters<typeof createLiveLink>[0]["dial"]> = async () => {
    const link = memoryLink();
    link.server.onFrame((f) => {
      const h = f as { t?: string; hello?: { epoch: number } };
      if (h.t === "hello" && h.hello) {
        hellos.push(h.hello.epoch);
        link.server.send({
          t: "hello_ok",
          ok: {
            serverVersion: "t",
            epoch: serverEpoch,
            serverHlc: "000000000001-0000-srv",
            mode: h.hello.epoch < serverEpoch ? "purge" : "live",
            head: 0,
            entityVersions: {},
          },
        });
      }
    });
    return link.client;
  };
  return { dial, hellos };
}

test("live: a fresh sign-in is never purged for a stale epoch: it adopts the server's sync epoch, says hello again and reaches live", async () => {
  const srv = epochServer(7);
  let purged = 0;
  const adopted: number[] = [];
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "dev_new",
    registryHash: "h",
    onChange: () => undefined,
    onPurge: () => {
      purged++;
    },
    onEpoch: (e) => adopted.push(e),
    dial: srv.dial,
  });
  link.start();
  await settle(30);
  assert.equal(purged, 0, "no wipe, no sign-out for a device that has nothing local");
  assert.deepEqual(adopted, [7]);
  assert.deepEqual(srv.hellos, [0, 7], "hello with no epoch, then again with the server's");
  assert.equal(link.status(), "live");
  link.stop();
});

test("live: a device that agreed an epoch before and is now behind it (revoked, bumped) is still purged", async () => {
  const srv = epochServer(9);
  let purged: number[] = [];
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "dev_old",
    epoch: 4,
    registryHash: "h",
    onChange: () => undefined,
    onPurge: (e) => {
      purged = [...purged, e];
    },
    onEpoch: () => {
      throw new Error("a known device never adopts");
    },
    dial: srv.dial,
  });
  link.start();
  await settle(30);
  assert.deepEqual(purged, [9]);
  assert.deepEqual(srv.hellos, [4], "no second hello");
  link.stop();
});

test("live: a device that agreed the current epoch reaches live with no purge", async () => {
  const srv = epochServer(5);
  let purged = 0;
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "d",
    epoch: 5,
    registryHash: "h",
    onChange: () => undefined,
    onPurge: () => {
      purged++;
    },
    dial: srv.dial,
  });
  link.start();
  await settle(30);
  assert.equal(purged, 0);
  assert.equal(link.status(), "live");
  link.stop();
});

test("live: a device with no agreed epoch but something stored locally is purged for real: no adopting, no second hello", async () => {
  const srv = epochServer(7);
  let purged: number[] = [];
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "dev_data",
    registryHash: "h",
    hasLocalData: () => true,
    onChange: () => undefined,
    onPurge: (e) => {
      purged = [...purged, e];
    },
    onEpoch: () => {
      throw new Error("a device with local data never adopts");
    },
    dial: srv.dial,
  });
  link.start();
  await settle(30);
  assert.deepEqual(purged, [7]);
  assert.deepEqual(srv.hellos, [0], "one hello, no retry");
  link.stop();
});

test("live: adoption happens once per session: a second purge answer after adopting is a real purge", async () => {
  let n = 0;
  const hellos: number[] = [];
  const dial: NonNullable<Parameters<typeof createLiveLink>[0]["dial"]> = async () => {
    const link = memoryLink();
    link.server.onFrame((f) => {
      const h = f as { t?: string; hello?: { epoch: number } };
      if (h.t === "hello" && h.hello) {
        hellos.push(h.hello.epoch);
        n++;
        link.server.send({
          t: "hello_ok",
          ok: {
            serverVersion: "t",
            epoch: 10 + n,
            serverHlc: "000000000001-0000-srv",
            mode: "purge",
            head: 0,
            entityVersions: {},
          },
        });
      }
    });
    return link.client;
  };
  let purged: number[] = [];
  const link = createLiveLink({
    baseUrl: "https://s.test",
    token: () => "t",
    deviceId: "d",
    registryHash: "h",
    onChange: () => undefined,
    onPurge: (e) => {
      purged = [...purged, e];
    },
    dial,
  });
  link.start();
  await settle(40);
  assert.deepEqual(hellos, [0, 11], "adopted once");
  assert.deepEqual(purged, [12], "the server moved the epoch again: real purge");
  link.stop();
});

test("hooks: a read that fails the same way again keeps the same snapshot and does not tell the listener again", async () => {
  const hooks = createRemoteScreenHooks({
    screens: SCREENS,
    read: async () => {
      throw new CapError({ code: "validation.bad_input", message: "bad", traceId: `t${Math.random()}`, status: 422 });
    },
  });
  const q = hooks.query("files.list", "items");
  let told = 0;
  q.subscribe(() => {
    told++;
  });
  await wait();
  const first = q.getSnapshot();
  hooks.invalidate();
  await wait();
  hooks.invalidate();
  await wait();
  assert.equal(q.getSnapshot(), first, "same failure, same snapshot object, whatever the trace id");
  assert.equal(told, 1);
  hooks.close();
});

test("session: after a 401 the session makes no further calls to the Space, and a 401 never becomes a failure a screen reacts to", async () => {
  let out = 0;
  let renameCalls = 0;
  const gw = sessionGateway({
    "GET /v1/files/list": () => ({
      status: 401,
      body: { error: { code: "auth.unauthenticated", message: "Sign in.", traceId: "t" } },
    }),
    "POST /v1/files/rename": () => {
      renameCalls++;
      return { body: { data: { ok: true } } };
    },
  });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    onSignedOut: () => {
      out++;
    },
    pollMs: 1_000_000,
  });
  const q = s.runtime.screens.query("files.list", "items", { folder: "root" });
  let told = 0;
  q.subscribe(() => {
    told++;
  });
  await wait(30);
  assert.equal(out, 1, "signed out once");
  assert.equal(told, 0, "the listener was not told of a failure");
  assert.equal(q.getSnapshot().status, "loading");
  assert.deepEqual((q.getSnapshot() as { error?: unknown }).error, undefined);
  await assert.rejects(s.runtime.call("files.rename", {}), (e: unknown) => e instanceof CapError && e.status === 401);
  assert.equal(renameCalls, 0, "no call reaches the Space after the session ended");
  s.close();
});

test("browser invite acceptance registers a web device instead of a native desktop", async () => {
  const route = routeDesktopLink({
    action: "join",
    params: { address: "https://northwind.vyre.run", code: "invite-code", fp: "display-only" },
  });
  assert.ok(route && route.kind === "join");
  let accepted: Record<string, unknown> | undefined;
  const anonymous = async (cap: string, input: unknown) => {
    if (cap === "members.invites.preview")
      return {
        spaceId: "spc_nw",
        spaceName: "Northwind",
        invitedBy: "Maya",
        role: "Member",
        expiresAt: 1,
        fingerprint: "server-display",
      };
    accepted = input as Record<string, unknown>;
    return { token: "vst_webjoin" };
  };
  const join = await previewDesktopJoin(route, anonymous);
  await acceptDesktopJoin(
    join,
    {
      username: "webmember",
      displayName: "Web member",
      password: "fixture browser password",
      deviceName: "",
      ai: { choice: "none" },
    },
    {
      deviceClass: "web",
      anonymous,
      open: async () =>
        ({ def: { spaceId: "spc_nw", name: "Northwind" }, me: { id: "usr_web" }, close: () => undefined }) as never,
      getSpace: async () => ({ id: "spc_nw", marker: "display" }),
      persist: () => undefined,
    },
  );
  assert.equal(accepted?.["deviceClass"], "web");
  assert.equal(accepted?.["deviceName"], "Web browser");
});

test("after an update moves the Personal Space to a new port its saved sign-in is still found (by kind, at loopback), and a team Space is never taken for it", () => {
  const store = memoryStore();
  writeStored(
    {
      baseUrl: "https://team.example.com",
      token: "fixture-team",
      def: { spaceId: "spc_team", name: "Team", kind: "team" } as never,
      personId: "usr_t",
      marker: "m1",
    },
    store,
  );
  assert.equal(readStoredPersonal(store), null, "a team Space alone is no Personal Space");
  writeStored(
    {
      baseUrl: "http://127.0.0.1:58933",
      token: "fixture-personal",
      def: { spaceId: "spc_personal", name: "Personal", kind: "personal" } as never,
      personId: "usr_p",
      marker: "m2",
    },
    store,
  );
  assert.equal(readStored(store, "http://127.0.0.1:50283"), null, "the exact address no longer matches");
  assert.equal(readStoredPersonal(store)?.token, "fixture-personal");
  assert.equal(
    readStored(store, "https://team.example.com")?.token,
    "fixture-team",
    "the team sign-in is kept beside it",
  );
});
test("Stored Personal Space identity survives loopback endpoint changes without selecting another Space", () => {
  const store = memoryStore();
  const def = { spaceId: "spc_personal", name: "Personal", kind: "personal" } as never;
  writeStored(
    {
      baseUrl: "http://127.0.0.1:41000",
      token: "fixture-bearer",
      def,
      personId: "usr_fixture",
      marker: "fixture-marker",
    },
    store,
  );
  assert.equal(readStoredSpace("spc_personal", store)?.baseUrl, "http://127.0.0.1:41000");
  assert.equal(readStoredSpace("spc_other", store), null);
});

test("session: the one door asks reach: a member's click on a Console page or on a chat they cannot read goes nowhere and says so; an admin's goes through", async () => {
  const routes: RouteRow[] = [
    ...ROUTES,
    { method: "POST", path: "/v1/threads/get", cap: "threads.get", v: 1 },
    { method: "POST", path: "/v1/console/nav", cap: "console.nav", v: 1 },
    { method: "POST", path: "/v1/tasks/get", cap: "tasks.get", v: 1 },
  ];
  const screens = async (): Promise<Map<string, ScreenIndexEntry>> =>
    new Map([
      ["console.backups", { ...SCREENS.get("files.list")!, id: "console.backups", place: "console" }],
      ["chats.conversation", { ...SCREENS.get("files.list")!, id: "chats.conversation", place: "chats" }],
    ]);
  const run = async (
    roles: string[],
    nav: unknown,
    threadRefused: boolean,
  ): Promise<{ went: string[]; said: string[] }> => {
    const gw = sessionGateway({
      "POST /v1/identity/whoami": () => ({ body: { data: { ...WHOAMI, roles } } }),
      "POST /v1/console/nav": () => ({ body: { data: nav } }),
      "POST /v1/threads/get": () =>
        threadRefused
          ? { status: 403, body: { error: { code: "auth.forbidden", message: "no", traceId: "t" } } }
          : { body: { data: { thread: { threadId: "thr_1" } } } },
    });
    const went: string[] = [];
    const said: string[] = [];
    const s = await openRealSession({
      baseUrl: "http://s.test",
      token: "t",
      fetch: gw.fetch,
      routes: async () => routes,
      screens,
      dial: fakeServer().dial,
      navigate: (p, h) => went.push(`${p} ${h}`),
      notice: (t) => said.push(t),
      pollMs: 1_000_000,
    });
    s.runtime.open({ screen: "console.backups" });
    s.runtime.open({ subject: { type: "thread", id: "thr_1" } });
    s.runtime.open({ screen: "chats.conversation", args: { threadId: "thr_1" } });
    await new Promise((r) => setTimeout(r, 40));
    s.close();
    return { went, said };
  };
  const member = await run(["member"], { groups: [] }, true);
  assert.deepEqual(member.went, [], "nothing opened for a member");
  assert.deepEqual(
    member.said,
    ["You do not have access to that", "You do not have access to that", "You do not have access to that"],
    "the Console page and both ways to the chat each say so",
  );
  const admin = await run(["owner"], { groups: [{ pages: [{ key: "console.backups" }] }] }, false);
  assert.equal(admin.went.length, 3, "an admin goes everywhere");
  assert.deepEqual(admin.said, []);
});

test("session: a tab change inside the page already open is not a new door: it navigates even when the item would be refused", async () => {
  const routes: RouteRow[] = [...ROUTES, { method: "POST", path: "/v1/projects/get", cap: "projects.get", v: 1 }];
  const screens = async (): Promise<Map<string, ScreenIndexEntry>> =>
    new Map([["files.list", SCREENS.get("files.list")!]]);
  const gw = sessionGateway({
    "POST /v1/projects/get": () => ({
      status: 403,
      body: { error: { code: "auth.forbidden", message: "no", traceId: "t" } },
    }),
  });
  const went: string[] = [];
  const said: string[] = [];
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => routes,
    screens,
    dial: fakeServer().dial,
    navigate: (p, h) => went.push(`${p} ${h}`),
    notice: (t) => said.push(t),
    pollMs: 1_000_000,
  });
  s.runtime.open({ subject: { type: "project", id: "prj_1" }, args: { tab: "plan" }, local: true });
  s.runtime.open({ subject: { type: "project", id: "prj_1" }, args: { tab: "plan" } });
  await new Promise((r) => setTimeout(r, 40));
  s.close();
  assert.deepEqual(
    went,
    ["chats subject=project%3Aprj_1&tab=plan"],
    "the local move goes; the same open as a new door is refused",
  );
  assert.equal(said.length, 1);
});

test("session: a screen a place draws from its own hash (chats.ask, chats.notes, files.knowledge) opens that place; a screen of no place opens nothing (f-wire, 12 Nov)", async () => {
  // these ids are not registry screens: the Chats and Files places read them from the hash (places/chats/mounts/route.ts SCREEN, places/files/memory/know.ts). The door looked them up in the
  // registry only, found no place and dropped the click: the Tasks page's Ask in chat, the Artifacts example, Ask the Assistant from a project and a note's Open did nothing.
  const { screensById } = await import("../../../../../generated/screens.ts");
  const gw = sessionGateway();
  const went: string[] = [];
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => screensById,
    dial: fakeServer().dial,
    navigate: (p, h) => went.push(`${p} ${h}`),
    pollMs: 1_000_000,
  });
  s.runtime.open({ screen: "chats.ask", args: { with: "assistant", first: "Draft the agenda" } });
  s.runtime.open({ screen: "chats.notes", args: { noteId: "nte_1" } });
  s.runtime.open({ screen: "chats.artifacts" });
  s.runtime.open({ screen: "files.knowledge", args: { v: "graph" } });
  s.runtime.open({ screen: "nowhere.at_all" });
  await new Promise((r) => setTimeout(r, 40));
  s.close();
  assert.deepEqual(
    went.map((w) => w.split(" ")[0]),
    ["chats", "chats", "chats", "files"],
    "each opens its place; an id of no place goes nowhere",
  );
  assert.match(went[0]!, /screen=chats\.ask/);
  assert.match(went[0]!, /first=Draft/);
});

test("session: a person's profile that reach refuses opens nothing and says so in plain words; an allowed one opens", async () => {
  const routes: RouteRow[] = [
    ...ROUTES,
    { method: "POST", path: "/v1/memory/profile/get", cap: "memory.profile.get", v: 1 },
  ];
  const screens = async (): Promise<Map<string, ScreenIndexEntry>> => new Map();
  const run = async (refused: boolean): Promise<{ went: string[]; said: string[] }> => {
    const gw = sessionGateway({
      "POST /v1/identity/whoami": () => ({ body: { data: WHOAMI } }),
      "POST /v1/memory/profile/get": () =>
        refused
          ? { status: 403, body: { error: { code: "auth.forbidden", message: "no", traceId: "t" } } }
          : { body: { data: { audience: "shared", basics: [], public: [], private: [] } } },
    });
    const went: string[] = [];
    const said: string[] = [];
    const s = await openRealSession({
      baseUrl: "http://s.test",
      token: "t",
      fetch: gw.fetch,
      routes: async () => routes,
      screens,
      dial: fakeServer().dial,
      navigate: (p, h) => went.push(`${p} ${h}`),
      notice: (t) => said.push(t),
      pollMs: 1_000_000,
    });
    s.runtime.open({ subject: { type: "person", id: "usr_omar" } });
    await new Promise((r) => setTimeout(r, 40));
    s.close();
    return { went, said };
  };
  const refused = await run(true);
  assert.deepEqual(refused.went, [], "nothing opened");
  assert.deepEqual(refused.said, ["You can't see this person's profile"], "and the click says why");
  const allowed = await run(false);
  assert.equal(allowed.went.length, 1, "an allowed profile opens");
  assert.deepEqual(allowed.said, []);
});

test("session: a live link that drops says reconnecting after 1.5 s, not before, and says nothing on first connect; recovery clears it by itself", async () => {
  const { manualScheduler } = await import("../../../../../client/src/connection/scheduler.ts");
  const sched = manualScheduler();
  const srv = fakeServer();
  const gw = sessionGateway({ "GET /v1/files/list": () => ({ body: { data: { items: [] } } }) });
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "t",
    fetch: gw.fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: srv.dial,
    scheduler: sched,
    pollMs: 1_000_000,
  });
  assert.equal(s.runtime.connection.get(), "online", "no line while it first connects");
  await settle();
  assert.equal(srv.open(), 1, "live");
  assert.equal(s.runtime.connection.get(), "online");
  const url = srv.sockets[0]!.url;
  srv.refuse(url);
  srv.sockets[0]!.link.cut("server stopped");
  await settle();
  sched.advance(1_000);
  assert.equal(s.runtime.connection.get(), "online", "a blip shorter than 1.5 s shows nothing");
  let told = 0;
  s.runtime.connection.subscribe(() => {
    told++;
  });
  sched.advance(600);
  assert.equal(s.runtime.connection.get(), "offline", "after 1.5 s the app says it has lost the server");
  assert.ok(told >= 1);
  srv.refuse(url, false);
  await elapse(sched, 60_000, 1_000);
  assert.equal(s.runtime.connection.get(), "online", "the line goes away by itself when the link is back");
  s.close();
});

test("session: a picture is fetched with the person's token only from the Space's own address (a reply or a document can name any host)", async () => {
  const gw = sessionGateway();
  const pictures: { url: string; auth: string | undefined }[] = [];
  const s = await openRealSession({
    baseUrl: "http://s.test",
    token: "vst_1",
    fetch: ((url: string, init?: { headers?: Record<string, string> }) => {
      if (/\/spaces\/[^/]+\/blobs\//.test(String(url))) {
        pictures.push({ url: String(url), auth: init?.headers?.["authorization"] });
        return Promise.resolve(new Response("png", { status: 200 }));
      }
      return gw.fetch(url as never, init as never);
    }) as typeof fetch,
    routes: async () => ROUTES,
    screens: async () => SCREENS,
    dial: fakeServer().dial,
    pollMs: 1_000_000,
  });
  const get = s.runtime.fetchBlobUrl!;
  await get("/spaces/spc_nw/blobs/blb_1");
  await get("http://s.test/spaces/spc_nw/blobs/blb_2");
  await assert.rejects(get("https://evil.example/spaces/a/blobs/b"));
  await assert.rejects(get("//evil.example/spaces/a/blobs/b"));
  assert.deepEqual(
    pictures.map((p) => [p.url, p.auth]),
    [
      ["http://s.test/spaces/spc_nw/blobs/blb_1", "Bearer vst_1"],
      ["http://s.test/spaces/spc_nw/blobs/blb_2", "Bearer vst_1"],
    ],
    "the same-origin ones carry the token; the other host was never contacted",
  );
  assert.equal(s.runtime.blobOrigin, "http://s.test");
  s.close();
});

test("session: when the live link is back the page is read again, so what was said while it was away is not missed; a first quick connect asks nothing twice", async () => {
  const { manualScheduler } = await import("../../../../../client/src/connection/scheduler.ts");
  for (const slow of [false, true]) {
    const sched = manualScheduler();
    const srv = fakeServer();
    const gw = sessionGateway({ "GET /v1/files/list": () => ({ body: { data: { items: [] } } }) });
    const url = "ws://s.test";
    if (slow) srv.slow(url);
    const s = await openRealSession({
      baseUrl: "http://s.test",
      token: "t",
      fetch: gw.fetch,
      routes: async () => ROUTES,
      screens: async () => SCREENS,
      dial: srv.dial,
      scheduler: sched,
      pollMs: 1_000_000,
    });
    let rounds = 0;
    const off = s.runtime.changes!.subscribe(() => rounds++);
    await settle();
    await wait(200);
    assert.equal(rounds, 0, "nothing asked twice while the page opens");
    if (slow) {
      // the link needs long the first time: what changed meanwhile was announced to nobody
      sched.advance(3_000);
      srv.slow(url, false);
    } else {
      srv.sockets[0]!.link.cut("server stopped");
      await settle();
      await elapse(sched, 10_000, 1_000);
    }
    await settle();
    assert.equal(srv.open(), 1, "live");
    await wait(200);
    assert.equal(rounds, 1, slow ? "a slow first connect" : "a link that came back");
    off();
    s.close();
  }
});
