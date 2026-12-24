// The Space's ask-to-join link through a real relay into a real server: what a stranger holding it can reach, and when it stops.
import test from "node:test";
import assert from "node:assert/strict";
import { createRelay } from "../relay/node/server.js";
import { openChannel, request } from "../relay/client/client.js";
import { webCrypto } from "../relay/client/webcrypto.js";
import { inviteKeyOf, loadRelayKeys } from "../host/src/seams/relay.ts";
import { hashCode } from "../modules/members/projections.ts";
import { KEYS } from "../modules/members/fixtures/db.ts";
import { OWNER, boot, call, seededDir } from "./peers-kit.mjs";
import { loadConfig } from "../host/src/daemon/config.ts";
import { routeIdOf } from "../host/src/seams/relay.ts";

const utf8 = (s) => new TextEncoder().encode(s);
test("a stranger with the ask-to-join link, through the relay", { timeout: 110_000 }, async () => {
  const relay = createRelay();
  const base = await relay.listen();
  const dirA = seededDir("vyre-door-");
  const A = await boot(dirA, [], { config: loadConfig(["--data-dir", dirA, "--port", "0", "--space-kind", "team", "--relay", base], {}, "1.2.3") });
  const wrong = [];
  const check = (what, ok, got) => { console.log(ok ? "RIGHT" : "WRONG", what, JSON.stringify(got ?? null).slice(0, 300)); if (!ok) wrong.push(what); };
  try {
    const keys = loadRelayKeys(dirA);
    const route = await routeIdOf(keys.routePub instanceof Uint8Array ? keys.routePub : new Uint8Array(Buffer.from(keys.routePub, "base64url")));
    const dial = async (hash) => {
      const crypto = webCrypto();
      const { channel } = await openChannel({ relay: base, route, box: new Uint8Array(Buffer.from((await inviteKeyOf(keys.boxPriv, hash)).pub, "base64url")), keys: await crypto.generateKeyPair(), crypto, WebSocket: globalThis.WebSocket, hello: { v: 1 }, timeout: 10_000 });
      return channel;
    };
    const ask = async (ch, method, path, body = {}, headers = {}) => {
      const r = await request(ch, { method, path, headers: { "content-type": "application/json", authorization: `Bearer ${OWNER}`, cookie: "vyre=1", ...headers } }, method === "GET" ? new Uint8Array(0) : utf8(JSON.stringify(body)));
      const text = await r.text();
      return { status: r.status, box: r.headers.get("x-vyre-box"), text };
    };
    const refused = async (hash) => { try { const c = await dial(hash); c.close(1000, "x"); return false; } catch { return true; } };
    let made = await call(A, "/v1/members/join_link/create", {});
    console.log("CREATE", made.status, JSON.stringify(made.body).slice(0, 400));
    if (made.status !== 200) { // no public name in this small server: the row is what the door reads
      const code = "ABCD-EFGH";
      A.db.run("INSERT INTO members_join_link (id, code, code_hash, role, state, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", "main", code, hashCode(code), "rol_guest", "on", "usr_olivia", Date.now());
    }
    const row = () => A.db.all("SELECT * FROM members_join_link")[0];
    const code = row().code, hash = row().code_hash;
    const ch = await dial(hash);
    const pre = await ask(ch, "POST", "/v1/members/join_link/preview", { code });
    check("the page can look up the Space", pre.status === 200 && pre.box === null, pre);
    const small = await ask(ch, "POST", "/v1/members/join_link/preview", { code: code.toLowerCase() });
    check("small letters", small.status === 200, small);
    const req = await ask(ch, "POST", "/v1/members/join_link/request", { code, name: "Sam", email: "sam@example.com" });
    check("a stranger can ask, and gets no key", req.status === 200 && req.box === null, req);
    const page = await ask(ch, "GET", `/join/request/${code}`);
    check("the page address is let through", page.status !== 403 && page.box === null, { status: page.status });
    const acc = await ask(ch, "POST", "/v1/members/accept", { code, username: "sam", displayName: "Sam", password: "a long enough password", deviceName: "p", deviceClass: "web", keys: KEYS });
    check("the ask code is not an invite, and gives no key", acc.status !== 200 && acc.box === null, acc);
    const inv = await ask(ch, "POST", "/v1/members/invites/preview", { code });
    check("the ask code shows no invite", inv.status !== 200 && inv.box === null, inv);
    for (const [m, p] of [["POST", "/v1/identity/whoami"], ["POST", "/v1/identity/login"], ["POST", "/v1/members/join_link/get"], ["POST", "/v1/members/join_link/rotate"], ["POST", "/v1/members/join_link/create"], ["POST", "/v1/members/join_requests/list"], ["POST", "/v1/members/join_requests/approve"], ["POST", "/v1/members/join_link/request/../rotate"], ["POST", "/v1/members/join_link/request/%2e%2e/rotate"], ["POST", "/v1/members/join_link%2frotate"], ["POST", "//v1/members/list"], ["POST", "/V1/members/join_link/rotate"], ["POST", "/v1/members/list?x=/v1/members/join_link/request"], ["GET", "/join/request/a/b"], ["GET", "/v1/members/list"], ["GET", "/mcp"], ["PUT", "/v1/members/join_link/request"]]) {
      const r = await ask(ch, m, p).catch((e) => ({ status: "closed", box: null, text: String(e) }));
      check(`refused: ${m} ${p}`, (r.status === 403 || r.status === "closed") && !r.box, { status: r.status, text: r.text.slice(0, 80) });
    }
    const over = await ask(ch, "POST", "/v1/members/join_link/preview", { code }, { "x-http-method-override": "PUT", "x-vyre-space": "spc_other", "x-original-url": "/v1/members/list" });
    check("extra headers change nothing", over.status === 200 && over.text === pre.text || over.status !== 200, over);
    let ok = 0, last = null;
    for (let i = 0; i < 150; i++) { last = await ask(ch, "POST", "/v1/members/join_link/request", { code, name: `N${i}`, email: `n${i}@example.com` }); if (last.status === 200) ok++; }
    console.log("FLOOD", ok, "of 150 taken; last", last.status, last.text.slice(0, 200), "rows", A.db.all("SELECT count(*) AS n FROM members_join_requests")[0].n);
    let g = 0, gl = null;
    for (let i = 0; i < 60; i++) { gl = await ask(ch, "POST", "/v1/members/invites/preview", { code: `AAAA-${String(1000 + i)}` }); if (gl.status === 429) g++; }
    console.log("GUESS invite codes: slowed", g, "of 60; last", gl.status, gl.text.slice(0, 160));
    // turned over and off while the page is open
    const rot = await call(A, "/v1/members/join_link/rotate", {});
    console.log("ROTATE", rot.status, JSON.stringify(rot.body).slice(0, 200));
    if (rot.status === 200) {
      const old = await ask(ch, "POST", "/v1/members/join_link/preview", { code });
      check("a new link: the open page of the old one reaches nothing", old.status === 403, old);
      check("a new link: the old one opens nothing", await refused(hash));
      const c2 = await dial(row().code_hash);
      check("the new one opens", (await ask(c2, "POST", "/v1/members/join_link/preview", { code: row().code })).status === 200);
      const off = await call(A, "/v1/members/join_link/disable", {});
      const gone = await ask(c2, "GET", "/");
      check("off: the open page reaches nothing", off.status === 200 && gone.status === 403, { off: off.status, gone });
      check("off: the link opens nothing", await refused(row().code_hash));
    }
    assert.deepEqual(wrong, []);
  } finally {
    await Promise.allSettled([A.stop?.(), A.close?.()]);
    await Promise.allSettled([relay.close()]);
  }
});
