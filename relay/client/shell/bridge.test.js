// @ts-check
import test from "node:test";
import assert from "node:assert/strict";
import { createBridge, toBoxRequest, toResponse } from "./bridge.js";
import { makeResponse, Pipe } from "../response.js";

/** @param {number} status @param {Record<string,string>} headers @param {string[]} chunks */
function boxAnswer(status, headers, chunks) {
  const p = new Pipe();
  for (const c of chunks) p.push(new TextEncoder().encode(c));
  p.end();
  return makeResponse(status, headers, p);
}

test("a request reaches the box with its path, query, method, headers and body, minus the phone's own hop", async () => {
  /** @type {any[]} */ const seen = [];
  const bridge = createBridge({
    label: () => "Home laptop",
    box: async () => ({
      fetch: async (path, init) => {
        seen.push({ path, init });
        return boxAnswer(201, { "content-type": "application/json", "set-cookie": "a=b", "content-length": "9" }, [
          '{"a":',
          "1}",
        ]);
      },
    }),
  });
  const res = await bridge.handle(
    new Request("https://alex.vyre.run/v1/things?x=1&y=2", {
      method: "POST",
      headers: {
        authorization: "Bearer t",
        "content-type": "application/json",
        "accept-encoding": "gzip",
        host: "alex.vyre.run",
      },
      body: '{"k":1}',
    }),
  );
  assert.ok(res);
  assert.equal(res.status, 201);
  assert.equal(await res.text(), '{"a":1}');
  assert.equal(res.headers.get("content-type"), "application/json");
  assert.equal(
    res.headers.get("set-cookie"),
    null,
    "a service worker response cannot set cookies, and the box's must not leak",
  );
  assert.equal(seen[0].path, "/v1/things?x=1&y=2");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers.authorization, "Bearer t");
  assert.equal(seen[0].init.headers["accept-encoding"], undefined);
  assert.equal(new TextDecoder().decode(seen[0].init.body), '{"k":1}');
});

test("a phone with no pin is not ours: the network answers", async () => {
  const bridge = createBridge({ label: () => "x", box: async () => null });
  assert.equal(await bridge.handle(new Request("https://alex.vyre.run/")), null);
});

test("a box that does not answer is 'asleep': a page for a navigation, JSON for anything else", async () => {
  const bridge = createBridge({
    label: () => "Home <laptop>",
    waitMs: 20,
    headMs: 20,
    box: async () => ({
      fetch: (_p, init) =>
        new Promise((_r, rej) =>
          init.signal?.addEventListener("abort", () =>
            rej(Object.assign(new Error("aborted"), { name: "AbortError" })),
          ),
        ),
    }),
  });
  const nav = await bridge.handle(new Request("https://alex.vyre.run/", { headers: { accept: "text/html" } }));
  assert.equal(nav?.status, 503);
  const html = await nav?.text();
  assert.match(html || "", /Home &lt;laptop&gt; is asleep/);
  const api = await bridge.handle(
    new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }),
  );
  assert.equal(api?.status, 503);
  assert.deepEqual(await api?.json(), { error: "Home <laptop> is asleep" });
});

test("a removed phone is told so, not told the box sleeps", async () => {
  const bridge = createBridge({
    label: () => "Home laptop",
    box: async () => ({
      state: "relay_removed",
      fetch: async () => {
        throw Object.assign(new Error("device removed"), { code: "relay_removed" });
      },
    }),
  });
  const res = await bridge.handle(new Request("https://alex.vyre.run/", { headers: { accept: "text/html" } }));
  assert.equal(res?.status, 403);
  assert.match((await res?.text()) || "", /was removed/);
});

test("a stream keeps flowing chunk by chunk and a cancelled read stops the box's stream", async () => {
  let returned = false;
  const body = {
    [Symbol.asyncIterator]() {
      let n = 0;
      return {
        async next() {
          return n++ < 3
            ? { value: new TextEncoder().encode(`data: ${n}\n\n`), done: false }
            : await new Promise(() => {});
        },
        async return() {
          returned = true;
          return { done: true, value: undefined };
        },
      };
    },
  };
  const res = toResponse({ status: 200, headers: [["content-type", "text/event-stream"]], body });
  const reader = /** @type {ReadableStream} */ (res.body).getReader();
  const got = [];
  for (let i = 0; i < 3; i++) got.push(new TextDecoder().decode((await reader.read()).value));
  assert.deepEqual(got, ["data: 1\n\n", "data: 2\n\n", "data: 3\n\n"]);
  await reader.cancel();
  assert.equal(returned, true);
});

test("a body-less status stays body-less", async () => {
  assert.equal(toResponse({ status: 204, headers: [], body: (async function* () {})() }).status, 204);
  const { init } = await toBoxRequest(new Request("https://alex.vyre.run/a", { method: "GET" }));
  assert.equal(init.body, null);
});

test("an invite link whose box closes the hello reads as an ended invite, not a sleeping computer; the same failure on a phone's own pin still reads asleep", async () => {
  const refusing = () => ({
    state: "connecting",
    lastError: new Error("box closed the connection"),
    fetch: (/** @type {string} */ _p, /** @type {any} */ init) =>
      new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))),
  });
  const invite = createBridge({ label: () => "Acme", waitMs: 20, invite: () => true, box: async () => refusing() });
  const nav = await invite.handle(
    new Request("https://acme.vyre.run/join/ABCD-1234", { headers: { accept: "text/html" } }),
  );
  assert.equal(nav?.status, 410);
  assert.match(
    (await nav?.text()) || "",
    /This invite has ended[\s\S]*Ask the person who invited you to Acme for a new link/,
  );
  const api = await invite.handle(
    new Request("https://acme.vyre.run/v1/members/invites/preview", {
      method: "POST",
      headers: { accept: "application/json" },
      body: "{}",
    }),
  );
  assert.equal(api?.status, 410);
  const own = createBridge({ label: () => "Acme", waitMs: 20, invite: () => false, box: async () => refusing() });
  assert.equal(
    (await own.handle(new Request("https://acme.vyre.run/", { headers: { accept: "text/html" } })))?.status,
    503,
  );
});

test("the box key the accept hands back reaches the worker on the answer, untouched", async () => {
  const key = "A".repeat(43);
  const bridge = createBridge({
    label: () => "Acme",
    box: async () => ({
      fetch: async () => boxAnswer(200, { "content-type": "application/json", "x-vyre-box": key }, ["{}"]),
    }),
  });
  const res = await bridge.handle(
    new Request("https://acme.vyre.run/v1/members/accept", { method: "POST", body: "{}" }),
  );
  assert.equal(res?.headers.get("x-vyre-box"), key);
});

test("the computer the phone dialled sleeps: the worker is told first, and a page comes from whichever computer of the Space the gateway finds awake", async () => {
  /** @type {any[]} */ const told = [];
  const bridge = createBridge({
    label: () => "Home laptop",
    waitMs: 20,
    headMs: 20,
    box: async () => ({
      fetch: (_p, init) =>
        new Promise((_r, rej) =>
          init.signal?.addEventListener("abort", () =>
            rej(Object.assign(new Error("aborted"), { name: "AbortError" })),
          ),
        ),
    }),
    asleep: async (req, navigation) => {
      told.push([new URL(req.url).pathname, navigation]);
      return navigation ? new Response("shell from the office computer", { status: 200 }) : null;
    },
  });
  const nav = await bridge.handle(new Request("https://alex.vyre.run/chat", { headers: { accept: "text/html" } }));
  assert.equal(nav?.status, 200);
  assert.equal(await nav?.text(), "shell from the office computer");
  const api = await bridge.handle(
    new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }),
  );
  assert.equal(api?.status, 503, "a call says asleep once; the next one dials again");
  assert.deepEqual(told, [
    ["/chat", true],
    ["/v1/x", false],
  ]);
});

// ---- one request never closes the connection (Larkin, 10 Dec 2026) ------------------------------------------------------------------------------------------------------------------------------
// A request the box did not answer in time, or that failed, while the connection is up was taken for "the computer is asleep": the worker closed the shared connection, which ended the page's live
// socket and every other request, and the next slow request did it again. The connection is closed only when it is down.

/** A box whose connection is `state`; its fetch never answers until aborted (`hang`) or throws `err`. */
function boxIn(state, o = {}) {
  /** @type {any} */ const b = {
    state,
    lastError: o.lastError ?? null,
    closed: 0,
    fetch: (_p, init) =>
      o.err
        ? Promise.reject(o.err)
        : new Promise((_r, rej) =>
            init.signal?.addEventListener("abort", () =>
              rej(Object.assign(new Error("aborted"), { name: "AbortError" })),
            ),
          ),
    close() {
      this.closed++;
    },
  };
  return b;
}

test("a request over the limit on an open connection fails alone: 504, the connection is not touched and asleep is not asked", async () => {
  const box = boxIn("open");
  /** @type {any[]} */ const told = [];
  const bridge = createBridge({
    label: () => "Home laptop",
    waitMs: 20,
    headMs: 20,
    box: async () => box,
    asleep: async (...a) => {
      told.push(a);
      return null;
    },
  });
  const api = await bridge.handle(
    new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }),
  );
  assert.equal(api?.status, 504);
  assert.deepEqual(await api?.json(), { error: "The computer did not answer in time" });
  const nav = await bridge.handle(new Request("https://alex.vyre.run/chat", { headers: { accept: "text/html" } }));
  assert.equal(nav?.status, 504);
  assert.match((await nav?.text()) || "", /Home laptop is slow to answer/);
  assert.deepEqual(told, [], "the worker was never told the computer sleeps");
  assert.equal(box.closed, 0);
});

test("a request that fails with the connection up (a reset stream) is that request's own failure; so is a request waiting on a dial that has not failed", async () => {
  /** @type {any[]} */ const told = [];
  for (const box of [
    boxIn("open", { err: Object.assign(new Error("request reset: cancelled"), { lost: false }) }),
    boxIn("connecting"),
  ]) {
    const bridge = createBridge({
      label: () => "Home laptop",
      waitMs: 20,
      headMs: 20,
      box: async () => box,
      asleep: async (...a) => {
        told.push(a);
        return null;
      },
    });
    const res = await bridge.handle(
      new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }),
    );
    assert.ok(res?.status === 502 || res?.status === 504, String(res?.status));
    assert.equal(box.closed, 0);
  }
  assert.deepEqual(told, []);
});

test("a connection that is down (a dial that failed) is a sleeping computer: the worker is told, with the connection that failed", async () => {
  const box = boxIn("offline", { lastError: new Error("box offline") });
  /** @type {any[]} */ const told = [];
  const bridge = createBridge({
    label: () => "Home laptop",
    waitMs: 20,
    headMs: 20,
    box: async () => box,
    asleep: async (req, navigation, failed) => {
      told.push([new URL(req.url).pathname, navigation, failed === box]);
      return null;
    },
  });
  const api = await bridge.handle(
    new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }),
  );
  assert.equal(api?.status, 503);
  assert.deepEqual(told, [["/v1/x", false, true]]);
});

test("a request the box holds by design is not killed at the dial limit; a channel that is not there in time is the dial's failure, not the request's", async () => {
  // the channel is there at once; the answer comes after 80 ms, four times waitMs: the page gets it
  const held = {
    state: "open",
    closed: 0,
    ready: async () => ({}),
    fetch: (/** @type {string} */ _p, /** @type {any} */ init) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve(boxAnswer(200, { "content-type": "application/json" }, ['{"ok":1}'])), 80);
        init.signal?.addEventListener("abort", () => {
          clearTimeout(t);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      }),
    close() {
      this.closed++;
    },
  };
  const bridge = createBridge({ label: () => "Home laptop", waitMs: 20, box: async () => held });
  const res = await bridge.handle(
    new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }),
  );
  assert.equal(res?.status, 200);
  assert.deepEqual(await res?.json(), { ok: 1 });
  // a page navigation is not held by design: it keeps the short limit and gets the slow page, the connection untouched
  const nav = await bridge.handle(new Request("https://alex.vyre.run/chat", { headers: { accept: "text/html" } }));
  assert.equal(nav?.status, 504);
  assert.equal(held.closed, 0);
  // a dial that never opened in the whole wait: the computer is asleep (the worker is told which dial, so the gateway can answer from another computer); the request is not "slow"
  const told = /** @type {any[]} */ ([]);
  const dialling = {
    state: "connecting",
    lastError: null,
    ready: (/** @type {AbortSignal} */ signal) =>
      new Promise((_r, rej) =>
        signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))),
      ),
    fetch: async () => {
      throw new Error("never reached");
    },
  };
  const b2 = createBridge({
    label: () => "Home laptop",
    waitMs: 20,
    box: async () => dialling,
    asleep: async (...a) => {
      told.push(a);
      return null;
    },
  });
  const r2 = await b2.handle(new Request("https://alex.vyre.run/v1/x", { headers: { accept: "application/json" } }));
  assert.equal(r2?.status, 503);
  assert.equal(told.length, 1);
  assert.equal(told[0][2], dialling);
  const r3 = await b2.handle(new Request("https://alex.vyre.run/chat", { headers: { accept: "text/html" } }));
  assert.equal(r3?.status, 503);
});
