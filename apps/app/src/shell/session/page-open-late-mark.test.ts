// A message that arrives while the page waits at the lock is on screen after unlock, and must then be told to the server as read.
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
];

const SCREENS = new Map<string, ScreenIndexEntry>();
const wait = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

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

for (const lockMs of [0, 2500]) {
  test(`a message that arrives at the lock is marked read once it is on screen (at the lock: ${lockMs} ms)`, async () => {
    let newest = 5;
    const marks: unknown[] = [];
    const opened: unknown[] = [];
    const messages = (): unknown => ({
      messages: Array.from({ length: newest }, (_, i) => ({ messageId: `m${i + 1}`, threadSeq: i + 1 })),
    });
    const gw = sessionGateway({
      "GET /v1/chat/messages": () => ({ body: { data: messages() } }),
      "POST /v1/threads/mark_read": (seen) => {
        marks.push(seen.body);
        return { body: { data: { unread: 0 } } };
      },
    });
    const routes: RouteRow[] = [
      ...ROUTES,
      { method: "GET", path: "/v1/chat/messages", cap: "chat.messages.list", v: 1 },
      { method: "POST", path: "/v1/threads/mark_read", cap: "threads.mark_read", v: 1 },
    ];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const cap = new URL(String(input)).pathname.slice(4).split("/").join(".");
      if (cap === "home.opened") opened.push(JSON.parse(String(init?.body)));
      const data =
        cap === "home.page"
          ? { answers: [{ cap: "chat.messages.list", input: { threadId: "thr_1" }, data: messages() }] }
          : cap === "home.opened"
            ? { ok: true, threadId: "thr_1" }
            : { ticket: "tk" };
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const pageOpen = primePageOpen({ baseUrl: "http://s.test", token: `t${lockMs}`, pathname: "/v2/c/thr_1" });
      assert.ok(pageOpen);
      await pageOpen.answers;
      newest = 6;
      await wait(lockMs);
      pageOpen.pass();
      const s = await openRealSession({
        baseUrl: "http://s.test",
        token: `t${lockMs}`,
        fetch: gw.fetch,
        routes: async () => routes,
        screens: async () => SCREENS,
        dial: fakeServer().dial,
        pollMs: 1_000_000,
        pageOpen,
      });
      let shown = 0;
      // the screen draws what it read and marks each new last message once, as room.ts markSeen does
      for (let i = 0; i < 2; i++) {
        const out = (await s.runtime.call("chat.messages.list", { threadId: "thr_1" })) as {
          messages: Array<{ threadSeq: number }>;
        };
        const last = out.messages.at(-1)?.threadSeq ?? 0;
        if (last !== shown) {
          shown = last;
          await s.runtime.call("threads.mark_read", { threadId: "thr_1" });
        }
        await wait(50);
      }
      s.close();
      assert.deepEqual(opened, [{ threadId: "thr_1", upto: 5 }], "the opening mark covers only what it fetched");
      assert.equal(shown, 6, "the new message is on screen");
      assert.deepEqual(marks, [{ threadId: "thr_1", upto: 6 }], "the screen mark tells the server about message 6");
    } finally {
      globalThis.fetch = real;
    }
  });
}
