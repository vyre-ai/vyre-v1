// @ts-check
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createLive, PAGE_STREAMS } from "./live.js";
import { withShim } from "./bridge.js";
import { SHIM_SOURCE } from "./wsshim.js";

/** A relay socket as Connection.socket gives it. */
function fakeSocket() {
  /** @type {any} */
  const s = {
    sent: [],
    closed: null,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send(/** @type {unknown} */ d) {
      this.sent.push(d);
    },
    close(/** @type {number} */ c) {
      this.closed = c;
    },
  };
  return s;
}
function page(id = "c1") {
  /** @type {any[]} */ const got = [];
  return { id, got, postMessage: (/** @type {any} */ m) => got.push(m.vyreWs) };
}

test("a page's live socket opens on the channel, carries text and bytes both ways, and closes", () => {
  const sockets = /** @type {any[]} */ ([]);
  const paths = /** @type {string[]} */ ([]);
  const live = createLive({
    conn: () => ({
      socket: (p) => {
        paths.push(p);
        const s = fakeSocket();
        sockets.push(s);
        return s;
      },
    }),
  });
  const p = page();
  live.message(p, { vyreWs: { t: "open", id: 1, url: "wss://alex.vyre.run/sync/v1/ws?token=abc" } });
  assert.deepEqual(paths, ["/sync/v1/ws?token=abc"], "the worker keeps only the path and query");
  sockets[0].onopen();
  sockets[0].onmessage({ data: "hello" });
  sockets[0].onmessage({ data: new Uint8Array([1, 2, 3]).buffer });
  live.message(p, { vyreWs: { t: "send", id: 1, text: "ack" } });
  live.message(p, { vyreWs: { t: "send", id: 1, b64: Buffer.from([9, 8]).toString("base64") } });
  assert.deepEqual(
    p.got.map((m) => m.t),
    ["open", "message", "message"],
  );
  assert.equal(p.got[1].text, "hello");
  assert.equal(p.got[2].b64, Buffer.from([1, 2, 3]).toString("base64"));
  assert.equal(sockets[0].sent[0], "ack");
  assert.deepEqual([...sockets[0].sent[1]], [9, 8]);
  live.message(p, { vyreWs: { t: "close", id: 1, code: 1000 } });
  assert.equal(sockets[0].closed, 1000);
});

test("only the listed streams open, at most eight at a time, and no connection is a close the page sees", () => {
  const live = createLive({ conn: () => ({ socket: () => fakeSocket() }) });
  const p = page();
  live.message(p, { vyreWs: { t: "open", id: 1, url: "wss://alex.vyre.run/v1/secrets" } });
  assert.deepEqual([p.got[0].t, p.got[0].code], ["close", 1008]);
  for (let i = 2; i <= 9; i++)
    live.message(p, { vyreWs: { t: "open", id: i, url: "wss://alex.vyre.run/sync/v1/ws?token=t" } });
  live.message(p, { vyreWs: { t: "open", id: 10, url: "wss://alex.vyre.run/sync/v1/ws?token=t" } });
  assert.equal(p.got.at(-1).code, 1013);
  const none = createLive({ conn: () => null });
  const q = page("c2");
  none.message(q, { vyreWs: { t: "open", id: 1, url: "wss://alex.vyre.run/sync/v1/ws" } });
  assert.deepEqual([q.got[0].t, q.got[0].code], ["close", 1006]);
  assert.ok(
    PAGE_STREAMS.some((re) => re.test("/sync/v1/ws?token=x")) &&
      !PAGE_STREAMS.some((re) => re.test("/sync/v1/ws/other")),
  );
});

test("a page that is gone has its sockets closed", () => {
  const sockets = /** @type {any[]} */ ([]);
  const live = createLive({
    conn: () => ({
      socket: () => {
        const s = fakeSocket();
        sockets.push(s);
        return s;
      },
    }),
  });
  live.message(page("a"), { vyreWs: { t: "open", id: 1, url: "/sync/v1/ws" } });
  live.message(page("b"), { vyreWs: { t: "open", id: 1, url: "/sync/v1/ws" } });
  live.keep(["b"]);
  assert.equal(sockets[0].closed, 1001);
  assert.equal(sockets[1].closed, null);
  assert.equal(live.pages, 1);
});

test("the HTML the box sends gets the shim as its first script; nothing else is touched", async () => {
  const html = (/** @type {string} */ body) =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "content-length": String(body.length) },
    });
  const a = await withShim(html("<!doctype html><html><head><title>x</title></head><body></body></html>"));
  assert.match(await a.text(), /^<!doctype html><html><head><script src="\/__vyre-ws\.js"><\/script><title>/);
  assert.equal(a.headers.get("content-length"), null);
  assert.match(
    await (await withShim(html("<!doctype html><p>hi"))).text(),
    /^<!doctype html><script src="\/__vyre-ws\.js"><\/script><p>hi/,
  );
  assert.equal(
    await (await withShim(html("<p>no head</p>"))).text(),
    '<script src="/__vyre-ws.js"></script><p>no head</p>',
  );
  const json = new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(await (await withShim(json)).text(), "{}");
  assert.equal(
    (await withShim(new Response("<head>", { status: 404, headers: { "content-type": "text/html" } }))).status,
    404,
  );
});

test("the page shim takes the live socket and the screen stream through the worker and leaves every other WebSocket the browser's own", () => {
  const posted = /** @type {any[]} */ ([]);
  /** @type {any} */ let listener = null;
  class Native {
    /** @param {string} url */ constructor(url) {
      this.url = url;
      this.native = true;
    }
  }
  const sandbox = /** @type {any} */ ({
    navigator: {
      serviceWorker: {
        controller: { postMessage: (/** @type {any} */ m) => posted.push(m) },
        addEventListener: (/** @type {string} */ _t, /** @type {any} */ f) => {
          listener = f;
        },
      },
    },
    location: { href: "https://alex.vyre.run/home", protocol: "https:", host: "alex.vyre.run" },
    URL,
    Uint8Array,
    ArrayBuffer,
    btoa,
    atob,
    String,
    Object,
  });
  sandbox.window = sandbox;
  sandbox.WebSocket = Native;
  vm.runInNewContext(SHIM_SOURCE, sandbox);
  const ws = new sandbox.WebSocket("wss://alex.vyre.run/sync/v1/ws?token=t");
  assert.equal(ws.native, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(posted[0])), {
    vyreWs: { t: "open", id: 1, url: "wss://alex.vyre.run/sync/v1/ws?token=t" },
  });
  /** @type {string[]} */ const events = [];
  ws.onopen = () => events.push("open");
  ws.onmessage = (/** @type {any} */ e) => events.push(`msg:${e.data}`);
  ws.onclose = (/** @type {any} */ e) => events.push(`close:${e.code}`);
  listener({ data: { vyreWs: { t: "open", id: 1 } } });
  listener({ data: { vyreWs: { t: "message", id: 1, text: "tick" } } });
  ws.send("ack");
  assert.deepEqual(JSON.parse(JSON.stringify(posted[1])), { vyreWs: { t: "send", id: 1, text: "ack" } });
  listener({ data: { vyreWs: { t: "close", id: 1, code: 1000, wasClean: true } } });
  assert.deepEqual(events, ["open", "msg:tick", "close:1000"]);
  assert.equal(new sandbox.WebSocket("wss://other.example/socket").native, true, "another host is the browser's own");
  assert.equal(
    new sandbox.WebSocket("wss://alex.vyre.run/other").native,
    true,
    "a path the worker does not allow is the browser's own",
  );
  sandbox.navigator.serviceWorker.controller = null;
  assert.equal(
    new sandbox.WebSocket("wss://alex.vyre.run/sync/v1/ws").native,
    true,
    "no worker yet: the browser's own, and the app polls",
  );
});

// ---- one list for every live socket (streams.js) -----------------------------------------------------------------------------------------------------------------------------------------------
// rc.45 on Larkin: the terminal screen and the agent's browser opened sockets the three copies of the list did not know, so they went to the relay's web address as plain sockets and sat on "Reconnecting".

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STREAMS } from "../streams.js";
import { ALLOWED } from "../wsbridge.js";

/** One real path for each stream, as the app builds it. */
const SAMPLES = /** @type {Record<string, string>} */ ({
  sync: "/sync/v1/ws?token=t",
  glass: "/v1/streams/computers/glass?ticket=t",
  terminal: "/terminals/trm_01a22caf89814750bbb4b7736a514b23/ws",
  browser:
    "/browsers/agt_01a22cae4fc5456d9ea77cd63eb35322/ws?ticket=cpt_0dc46d0fd821d24d2e1fd891b7bb4874feef7476438bc63b",
});

test("every stream in the list is carried by the page's shim, the bridge and the page list, and a path not in the list by none", () => {
  for (const s of STREAMS) assert.ok(SAMPLES[s.name], `a sample path for ${s.name}`);
  /** @param {string} p */
  const shimTakes = (p) => {
    const sandbox = /** @type {any} */ ({
      navigator: { serviceWorker: { controller: { postMessage: () => undefined }, addEventListener: () => undefined } },
      location: { href: "https://alex.vyre.run/home", protocol: "https:", host: "alex.vyre.run" },
      URL,
      Uint8Array,
      ArrayBuffer,
      btoa,
      atob,
      String,
      Object,
    });
    sandbox.window = sandbox;
    class Native {
      constructor() {
        this.native = true;
      }
    }
    sandbox.WebSocket = Native;
    vm.runInNewContext(SHIM_SOURCE, sandbox);
    return new sandbox.WebSocket(`wss://alex.vyre.run${p}`).native !== true;
  };
  for (const [name, p] of Object.entries(SAMPLES)) {
    assert.ok(shimTakes(p), `the shim carries ${name}`);
    assert.ok(
      ALLOWED.some((re) => re.test(p)),
      `the bridge allows ${name}`,
    );
    assert.ok(
      PAGE_STREAMS.some((re) => re.test(p)),
      `the page list has ${name}`,
    );
  }
  for (const bad of [
    "/v1/secrets",
    "/terminals/trm_x/ws",
    "/terminals/trm_abc123/ws/extra",
    "/browsers/agt_abc123/stream",
    "/browsers/../ws",
  ]) {
    assert.equal(shimTakes(bad), false, `the shim leaves ${bad}`);
    assert.equal(
      ALLOWED.some((re) => re.test(bad)),
      false,
      `the bridge refuses ${bad}`,
    );
  }
});

test("the terminal screen's and the browser's sockets open on the channel through the real shim and bridge", () => {
  const paths = /** @type {string[]} */ ([]);
  const live = createLive({
    conn: () => ({
      socket: (p) => {
        paths.push(p);
        return fakeSocket();
      },
    }),
  });
  const p = page();
  live.message(p, { vyreWs: { t: "open", id: 1, url: `wss://alex.vyre.run${SAMPLES["terminal"]}` } });
  live.message(p, { vyreWs: { t: "open", id: 2, url: `wss://alex.vyre.run${SAMPLES["browser"]}` } });
  assert.deepEqual(paths, [SAMPLES["terminal"], SAMPLES["browser"]]);
  assert.deepEqual(
    p.got.map((m) => m.t),
    [],
    "neither was refused",
  );
});

test("guard: every file of the app that opens a WebSocket is a stream in the list", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  /** @type {Record<string, string>} the one stream each opens */
  const OPENS = {
    "apps/app/src/shell/session/live.ts": "sync",
    "apps/app/src/places/chats/rightpane/BrowserLive.tsx": "browser",
    "apps/app/src/places/chats/rightpane/TmuxScreen.tsx": "terminal",
    // the one opener of every v2 surface stream (apps/app/src/v2/socket.ts); the tickets it opens must name a path in relay/client/streams.js, the first being the browser view
    "apps/app/src/v2/socket.ts": "browser",
  };
  const found = /** @type {string[]} */ ([]);
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== "dist" && e.name !== "tests") walk(rel);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name)) {
        const src = fs.readFileSync(path.join(root, rel), "utf8");
        if (/new (WS|WebSocket)\(/.test(src)) found.push(rel);
      }
    }
  };
  walk("apps/app/src");
  assert.deepEqual(
    found.sort(),
    Object.keys(OPENS).sort(),
    "a new socket is a new stream: add it to streams.js and to OPENS here",
  );
  for (const s of Object.values(OPENS))
    assert.ok(
      STREAMS.some((x) => x.name === s),
      `${s} is in the list`,
    );
});

// ---- a worker the browser stopped (Larkin, 10 Dec 2026) ---------------------------------------------------------------------------------------------------------------------------------------
// The worker's channel and sockets die with it; a fresh one holds none. The page must learn at once, not when its own heartbeat finds the link dead 40 s later.

test("a page's socket opened before the worker started is closed with 1006 when the new worker says it started; one opened since is kept", () => {
  /** @type {any} */ let listener = null;
  const posted = /** @type {any[]} */ ([]);
  class Native {}
  const sandbox = /** @type {any} */ ({
    navigator: {
      serviceWorker: {
        controller: { postMessage: (/** @type {any} */ m) => posted.push(m) },
        addEventListener: (/** @type {string} */ _t, /** @type {any} */ f) => {
          listener = f;
        },
      },
    },
    location: { href: "https://alex.vyre.run/home", protocol: "https:", host: "alex.vyre.run" },
    URL,
    Uint8Array,
    ArrayBuffer,
    btoa,
    atob,
    String,
    Object,
    Number,
    Date,
  });
  sandbox.window = sandbox;
  sandbox.WebSocket = Native;
  vm.runInNewContext(SHIM_SOURCE, sandbox);
  const old = new sandbox.WebSocket("wss://alex.vyre.run/sync/v1/ws?ticket=a");
  /** @type {string[]} */ const events = [];
  old.onclose = (/** @type {any} */ e) => events.push(`close:${e.code}:${e.wasClean}`);
  listener({ data: { vyreWs: { t: "open", id: 1 } } });
  const fresh = new sandbox.WebSocket("wss://alex.vyre.run/sync/v1/ws?ticket=b");
  fresh.onclose = () => events.push("fresh closed");
  // the worker started 5 s after `old` was made and before `fresh`: `old` is lost, `fresh` is not (its open message went to this worker)
  const at = Date.now() + 5000;
  old._at = Date.now() - 20_000;
  fresh._at = at + 100;
  listener({ data: { vyreWs: { t: "worker-start", at } } });
  assert.deepEqual(events, ["close:1006:false"]);
  assert.equal(old.readyState, 3);
  assert.equal(fresh.readyState, 0);
});

test("a fresh worker told of a page's heartbeat or close for a socket it never opened answers the page at once", () => {
  const live = createLive({ conn: () => ({ socket: () => fakeSocket() }) });
  const p = page("c9");
  live.message(p, { vyreWs: { t: "send", id: 3, text: '{"t":"hb"}' } });
  assert.deepEqual(p.got.pop(), { t: "close", id: 3, code: 1006, reason: "connection lost", wasClean: false });
  live.message(p, { vyreWs: { t: "close", id: 4, code: 1000 } });
  assert.deepEqual(p.got.pop(), { t: "close", id: 4, code: 1000, reason: "", wasClean: true });
});

test("a tab that comes to the front asks for a new worker, at most once an hour", () => {
  /** @type {any} */ let onVisible = null;
  let updates = 0;
  let nowMs = 1_000_000;
  class FakeDate {
    static now() {
      return nowMs;
    }
  }
  const sandbox = /** @type {any} */ ({
    navigator: {
      serviceWorker: {
        controller: { postMessage: () => undefined },
        addEventListener: () => undefined,
        getRegistration: () => Promise.resolve({ update: () => (updates++, Promise.resolve()) }),
      },
    },
    document: {
      visibilityState: "hidden",
      addEventListener: (/** @type {string} */ t, /** @type {any} */ f) => {
        if (t === "visibilitychange") onVisible = f;
      },
    },
    location: { href: "https://alex.vyre.run/home", protocol: "https:", host: "alex.vyre.run" },
    URL,
    Uint8Array,
    ArrayBuffer,
    btoa,
    atob,
    String,
    Object,
    Number,
    Date: FakeDate,
  });
  sandbox.window = sandbox;
  sandbox.WebSocket = class {};
  vm.runInNewContext(SHIM_SOURCE, sandbox);
  const front = async () => {
    sandbox.document.visibilityState = "visible";
    onVisible();
    await Promise.resolve();
    await Promise.resolve();
    sandbox.document.visibilityState = "hidden";
  };
  return (async () => {
    await front();
    assert.equal(updates, 0, "just loaded: the page load itself looked");
    nowMs += 30 * 60_000;
    await front();
    assert.equal(updates, 0, "half an hour: not yet");
    nowMs += 31 * 60_000;
    await front();
    assert.equal(updates, 1, "an hour on: asks");
    nowMs += 5 * 60_000;
    await front();
    assert.equal(updates, 1, "and not again for an hour");
  })();
});
