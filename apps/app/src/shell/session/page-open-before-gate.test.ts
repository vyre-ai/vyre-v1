// The real session path with no network: a fake gateway behind `fetch`, a fake socket behind the live link.
import test from "node:test";
import assert from "node:assert/strict";
import type { ScreenIndexEntry } from "../../../../../generated/screens.ts";
import type { RouteRow } from "./caps.ts";
import { fakeServer } from "../../../../../client/src/connection/testing.ts";
import { openRealSession } from "./session.ts";
import { primePageOpen } from "./page-open.ts";

const ROUTES: RouteRow[] = [
  { method: "POST", path: "/v1/identity/whoami", cap: "identity.whoami", v: 1 },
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

for (const primed of [true, false]) {
  test(`a change made while the page waits at the lock is shown when the gate opens (kept page: ${primed})`, async () => {
    let now = "old";
    let reads = 0;
    const gw = sessionGateway({
      "GET /v1/files/list": () => {
        reads++;
        return { body: { data: { items: [{ name: now }] } } };
      },
    });
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const cap = new URL(String(input)).pathname.slice(4).split("/").join(".");
      const data =
        cap === "home.page"
          ? { answers: [{ cap: "files.list", input: { folder: "root" }, data: { items: [{ name: now }] } }] }
          : cap === "home.opened"
            ? { ok: true, threadId: "thr_1" }
            : { ticket: "tk" };
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const where = { baseUrl: "http://s.test", token: "t", pathname: "/v2/c/thr_1" };
      const first = primed ? primePageOpen(where) : null;
      await first?.answers;
      now = "new"; // the person is still at the lock
      await wait(50);
      const pageOpen = primed ? primePageOpen(where) : null;
      const server = fakeServer();
      const s = await openRealSession({
        baseUrl: "http://s.test",
        token: "t",
        fetch: gw.fetch,
        routes: async () => ROUTES,
        screens: async () => SCREENS,
        dial: server.dial,
        pollMs: 1_000_000,
        ...(pageOpen ? { pageOpen } : {}),
      });
      assert.match(JSON.stringify(await s.runtime.call("files.list", { folder: "root" })), /new/);
      const q = s.runtime.screens.query("files.list", "items", { folder: "root" });
      const off = q.subscribe(() => undefined);
      await wait(2600);
      const shown = JSON.stringify((q.getSnapshot() as { data: unknown }).data);
      off();
      s.close();
      assert.match(shown, /new/);
      assert.ok(reads >= 2, "the old page answer was not reused");
    } finally {
      globalThis.fetch = real;
    }
  });
}
