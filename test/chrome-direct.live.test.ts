// Vyre for Chrome connected straight to a Space (host/src/routes/chrome-direct.ts, lib/chrome-socket.ts): a booted daemon answers the socket at /chrome/v1/socket for a device
// session and for nothing else. Every call runs as that session's person through the gateway; the admin token, a web page and a made-up token are turned away; a login kept in the
// Vault is filled into a page field by pushing the value down the socket that asked, and to no other.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootCore } from "../fixtures/seed/core/index.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { provisionAccount } from "../modules/identity/projections.ts";
import type { IdentityCtx } from "../modules/identity/projections.ts";
import { issueSessionToken } from "../host/src/daemon/session.ts";
import { CHROME_SOCKET_PATH } from "../host/src/routes/chrome-direct.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });

/** This repo with the devices module live (device sessions are its rows), as chrome-bridge.person.live.test.ts builds it. */
function codeRootWithDevicesLive(): string {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-chrome-direct-"));
  for (const name of fs.readdirSync(repo))
    if (name !== ".git" && name !== "host") fs.symlinkSync(path.join(repo, name), path.join(root, name));
  fs.mkdirSync(path.join(root, "host"));
  for (const name of fs.readdirSync(path.join(repo, "host")))
    if (name !== "modules.json") fs.symlinkSync(path.join(repo, "host", name), path.join(root, "host", name));
  const list = JSON.parse(fs.readFileSync(path.join(repo, "host/modules.json"), "utf8")) as {
    modules: { id: string; status: string }[];
  };
  const dev = list.modules.find((m) => m.id === "devices");
  assert.ok(dev);
  dev.status = "live";
  fs.writeFileSync(path.join(root, "host/modules.json"), JSON.stringify(list));
  return root;
}

async function boot(): Promise<Daemon> {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-chrome-direct-data-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot: codeRootWithDevicesLive(),
    platform: fakePlatform({
      os: "linux",
      hostname: "chrome-direct",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: {
      fast: 3_600_000,
      slow: 3_600_000,
      encryption: 3_600_000,
      commands: 3_600_000,
      tick: 3_600_000,
      hooks: 3_600_000,
    },
  });
}

/** A person signed in with Vyre for Chrome: a device of class extension and its session, as identity.pair_redeem records it, and the token the extension holds. */
function signIn(d: Daemon, person: string, n: string): string {
  const now = Date.now();
  d.db!.run(
    `INSERT INTO devices_device (id, person, name, class, epoch, lastSeenAt, location, revokedAt, version, updated_at, deleted_at) VALUES (?, ?, ?, 'desktop', 0, ?, NULL, NULL, 0, ?, NULL)`,
    `dev_${n}`,
    person,
    `Chrome ${n}`,
    now,
    now,
  );
  d.db!.run(
    `INSERT INTO devices_session (id, person, kind, principal_kind, device_id, started_at, last_seen_at, location, revoked_at) VALUES (?, ?, 'device', 'person', ?, ?, ?, NULL, NULL)`,
    `ses_${n}`,
    person,
    `dev_${n}`,
    now,
    now,
  );
  return issueSessionToken(d.db!, `ses_${n}`);
}

interface Ext {
  got: Record<string, any>[];
  closed: Promise<number>;
  say(m: unknown): void;
  /** Wait for the first message that fits, among those already here and those to come. */
  next(what: string, fits: (m: Record<string, any>) => boolean): Promise<Record<string, any>>;
  rpc(body: Record<string, unknown>): Promise<Record<string, any>>;
  end(): void;
}

/** The extension's end of the socket: a WebSocket to the Space's address and a hello with its own session. */
async function connect(d: Daemon, token: string | null): Promise<Ext> {
  const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}${CHROME_SOCKET_PATH}`);
  const got: Record<string, any>[] = [];
  const waiters: { fits: (m: Record<string, any>) => boolean; done: (m: Record<string, any>) => void }[] = [];
  let seq = 0;
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as Record<string, any>;
    got.push(m);
    for (const w of [...waiters])
      if (w.fits(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done(m);
      }
  });
  const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("the socket did not open")));
  });
  const ext: Ext = {
    got,
    closed,
    say: (m) => ws.send(JSON.stringify(m)),
    next(what, fits) {
      const have = got.find(fits);
      if (have) return Promise.resolve(have);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`never came: ${what}`)), 20_000);
        waiters.push({
          fits,
          done: (m) => {
            clearTimeout(timer);
            resolve(m);
          },
        });
      });
    },
    rpc(body) {
      const id = `r${++seq}`;
      ws.send(JSON.stringify({ id, ...body }));
      return ext.next(`the answer to ${String(body["op"] ?? body["capability"])}`, (m) => m["id"] === id);
    },
    end: () => ws.close(),
  };
  if (token !== null) ext.say({ type: "hello", token });
  return ext;
}

/** A capability call over plain HTTP with a person's own session, the way their app makes it. */
async function call(d: Daemon, token: string, cap: string, input: Record<string, unknown>) {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: any; error?: any };
  return { status: r.status, data: body.data, error: body.error };
}

/** The status a plain upgrade request gets, with the headers given (a browser page names its origin; Node's own WebSocket cannot be told to). */
function upgradeStatus(d: Daemon, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const u = new URL(d.url);
    const req = http.request({
      host: u.hostname,
      port: u.port,
      path: CHROME_SOCKET_PATH,
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...headers,
      },
    });
    req.on("response", (res) => {
      resolve(res.statusCode ?? 0);
      res.resume();
    });
    req.on("upgrade", (res, socket) => {
      resolve(res.statusCode ?? 0);
      socket.destroy();
    });
    req.on("error", reject);
    req.end();
  });
}

test("the Space's own socket answers a device session as its person, and turns away the admin token, a made-up token, a web page and a signed-out session", async () => {
  const d = await boot();
  try {
    const member = signIn(d, "usr_noah", "noah01");

    // a web page cannot open it; an extension and a program with no origin can
    assert.equal(await upgradeStatus(d, { origin: "https://evil.example" }), 403);
    assert.equal(await upgradeStatus(d, { origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" }), 101);

    // the daemon's admin token is nobody here, and neither is a token nobody issued
    for (const bad of [d.token, "vst_" + "0".repeat(64)]) {
      const no = await connect(d, bad);
      assert.deepEqual(await no.next("the refusal", (m) => m["type"] === "refused"), {
        type: "refused",
        code: "signed_out",
      });
      assert.equal(await no.closed, 4401);
    }

    const ext = await connect(d, member);
    const ready = await ext.next("ready", (m) => m["type"] === "ready");
    assert.equal(ready["person"], "usr_noah");
    assert.equal(typeof ready["space"].id, "string");

    // who it acts as: Scout is the member's own agent (fixtures/seed/core/recipe.ts), and the Space switcher lists this one Space
    const agents = await ext.rpc({ type: "bridge", op: "agents.list", input: { section: "personal" } });
    assert.deepEqual(
      agents["output"].agents.map((a: { name: string }) => a.name),
      ["Scout"],
    );
    const hello = await ext.rpc({ type: "bridge", op: "hello", input: {} });
    assert.equal(hello["output"].spaces.length, 1);
    assert.equal(hello["output"].active, ready["space"].id);
    assert.equal(hello["output"].signedIn, true);

    // a capability call goes through as the member; nothing off the extension's list goes anywhere
    assert.equal((await ext.rpc({ type: "invoke", capability: "vault.site_rules.list", input: {} }))["ok"], true);
    assert.equal(
      (await ext.rpc({ type: "invoke", capability: "records.delete", input: {} }))["error"].code,
      "not_allowed",
    );
    // the extension decides only a send its OWN Chrome holds (lib/chrome-socket.ts decideOwn, tested in lib/tests/chrome-socket.decide.test.ts); with no task, or any other approval, release or send, it is refused
    for (const capability of ["tasks.act", "tasks.decide", "gate.deny", "gate.release", "computers.chrome.send"])
      assert.equal((await ext.rpc({ type: "invoke", capability, input: {} }))["error"].code, "not_allowed", capability);

    // signed out (the session row is revoked, as Settings, Sign-in and devices does): the very next call is refused by the Space
    d.db!.run(`UPDATE devices_session SET revoked_at = ? WHERE id = 'ses_noah01'`, Date.now());
    const after = await ext.rpc({ type: "invoke", capability: "vault.site_rules.list", input: {} });
    assert.equal(after["ok"], false);
    assert.match(after["error"].code, /^auth\./);
    // and a new socket with that session is not let in
    const again = await connect(d, member);
    assert.equal(await again.closed, 4401);
    ext.end();
  } finally {
    await d.stop();
  }
});

test("a login in the Vault fills a page field: the value is pushed down the socket that asked, before the answer, and never to another person's extension", async () => {
  const d = await boot();
  try {
    const owner = signIn(d, "usr_olivia", "olivia1");
    const member = signIn(d, "usr_noah", "noah01");

    // the owner keeps a login in a Shared folder (no personal key is needed for a Shared item)
    const folder = await call(d, owner, "vault.folders.create", {
      idempotencyKey: "cd-folder",
      name: "Tools",
      scope: "shared",
    });
    assert.equal(folder.status, 200, JSON.stringify(folder.error));
    const put = await call(d, owner, "vault.item.put", {
      idempotencyKey: "cd-item",
      folderId: folder.data.folder.id,
      name: "Fieldbook",
      kind: "login",
      fields: [
        { key: "url", value: "https://app.fieldbook.example" },
        { key: "username", value: "olivia@northwind.example" },
        { key: "password", value: "kept-in-the-vault-9", secret: true },
      ],
    });
    assert.equal(put.status, 200, JSON.stringify(put.error));

    const hers = await connect(d, owner);
    const his = await connect(d, member);
    await hers.next("ready", (m) => m["type"] === "ready");
    await his.next("ready", (m) => m["type"] === "ready");

    // what the popup and the field badge ask first: which logins fit this address (names, never values)
    const match = await hers.rpc({
      type: "invoke",
      capability: "vault.items.match",
      input: { url: "https://app.fieldbook.example" },
    });
    assert.equal(match["ok"], true, JSON.stringify(match["error"]));
    assert.equal(match["output"].items.length, 1);
    assert.equal(JSON.stringify(match["output"]).includes("kept-in-the-vault-9"), false);
    const item = match["output"].items[0].item;

    const used = await hers.rpc({
      type: "invoke",
      capability: "vault.use",
      input: { item: item.id, purpose: "fill app.fieldbook.example" },
    });
    assert.equal(used["ok"], true, JSON.stringify(used["error"]));

    // the fill: the extension mints a ref for one field and asks; the Vault's browser place sends the value down this socket
    const ref = "w1-00112233445566778899aabb";
    const filled = await hers.rpc({
      type: "invoke",
      capability: "vault.fill",
      input: { handle: `${used["output"].handle}.password`, target: { kind: "browser", ref } },
    });
    assert.equal(filled["ok"], true, JSON.stringify(filled["error"]));
    assert.equal(filled["output"].filled, true);
    assert.equal("value" in filled["output"], false, "the answer never carries the value");
    const push = hers.got.find((m) => m["type"] === "fill");
    assert.deepEqual(push, { type: "fill", ref, value: "kept-in-the-vault-9" });
    assert.ok(hers.got.indexOf(push!) < hers.got.indexOf(filled), "the value lands before the answer");
    assert.equal(hers.got.filter((m) => m["type"] === "fill").length, 1);
    assert.equal(JSON.stringify(his.got).includes("kept-in-the-vault-9"), false, "the other extension saw nothing");

    // a member of the Space may use a Shared login too: his fill goes down HIS socket, and hers sees nothing more
    const hisFill = await his.rpc({
      type: "invoke",
      capability: "vault.fill",
      input: {
        handle: `${used["output"].handle}.password`,
        target: { kind: "browser", ref: "w2-00112233445566778899aabb" },
      },
    });
    assert.equal(hisFill["output"].filled, true);
    assert.deepEqual(
      his.got.filter((m) => m["type"] === "fill"),
      [{ type: "fill", ref: "w2-00112233445566778899aabb", value: "kept-in-the-vault-9" }],
    );
    assert.equal(hers.got.filter((m) => m["type"] === "fill").length, 1);

    // a login only she can use (her own Mine folder): his extension gets the Vault's refusal and no value
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${owner}` },
      body: JSON.stringify({
        key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
      }),
    });
    assert.equal(unlock.status, 204);
    const own = await call(d, owner, "vault.folders.create", {
      idempotencyKey: "cd-mine",
      name: "Mine",
      scope: "mine",
    });
    assert.equal(own.status, 200, JSON.stringify(own.error));
    const secret = await call(d, owner, "vault.item.put", {
      idempotencyKey: "cd-item-2",
      folderId: own.data.folder.id,
      name: "Postbox",
      kind: "login",
      fields: [
        { key: "url", value: "https://mail.postbox.example" },
        { key: "username", value: "olivia@northwind.example" },
        { key: "password", value: "only-hers-4", secret: true },
      ],
    });
    assert.equal(secret.status, 200, JSON.stringify(secret.error));
    const stolen = await his.rpc({
      type: "invoke",
      capability: "vault.fill",
      input: {
        handle: `${secret.data.item.handle}.password`,
        target: { kind: "browser", ref: "w4-00112233445566778899aabb" },
      },
    });
    assert.equal(stolen["ok"], false, "the Vault refuses him");
    assert.equal(JSON.stringify(his.got).includes("only-hers-4"), false);
    assert.equal(his.got.filter((m) => m["type"] === "fill").length, 1);
    // and she fills it herself
    const own2 = await hers.rpc({
      type: "invoke",
      capability: "vault.fill",
      input: {
        handle: `${secret.data.item.handle}.password`,
        target: { kind: "browser", ref: "w5-00112233445566778899aabb" },
      },
    });
    assert.equal(own2["ok"], true, JSON.stringify(own2["error"]));
    assert.deepEqual(hers.got.filter((m) => m["type"] === "fill").at(-1), {
      type: "fill",
      ref: "w5-00112233445566778899aabb",
      value: "only-hers-4",
    });

    // over plain HTTP, with no extension waiting for the ref, the fill is refused in plain words, never a silent success
    const nobody = await call(d, owner, "vault.fill", {
      handle: `${used["output"].handle}.password`,
      target: { kind: "browser", ref: "w3-00112233445566778899aabb" },
    });
    assert.notEqual(nobody.status, 200);
    assert.match(String(nobody.error?.message), /No page in your Chrome is waiting/);
    hers.end();
    his.end();
  } finally {
    await d.stop();
  }
});

test("login.check answers known, changed or new for a submitted login, with the password compared inside the Vault and never sent back", async () => {
  const d = await boot();
  try {
    const owner = signIn(d, "usr_olivia", "olivia2");
    const folder = await call(d, owner, "vault.folders.create", {
      idempotencyKey: "lc-folder",
      name: "Tools",
      scope: "shared",
    });
    assert.equal(folder.status, 200, JSON.stringify(folder.error));
    const put = await call(d, owner, "vault.item.put", {
      idempotencyKey: "lc-item",
      folderId: folder.data.folder.id,
      name: "Fieldbook",
      kind: "login",
      fields: [
        { key: "url", value: "https://app.fieldbook.example" },
        { key: "username", value: "olivia@northwind.example" },
        { key: "password", value: "kept-in-the-vault-9", secret: true },
      ],
    });
    assert.equal(put.status, 200, JSON.stringify(put.error));
    const ext = await connect(d, owner);
    await ext.next("ready", (m) => m["type"] === "ready");
    const check = async (input: Record<string, unknown>) => {
      const r = await ext.rpc({ type: "bridge", op: "login.check", input });
      assert.equal(JSON.stringify(r).includes("kept-in-the-vault-9"), false, "no stored password comes back");
      return r;
    };
    const known = await check({
      origin: "https://app.fieldbook.example",
      username: "olivia@northwind.example",
      password: "kept-in-the-vault-9",
      kind: "signin",
    });
    assert.deepEqual([known["ok"], known["output"]], [true, { state: "known" }], JSON.stringify(known));
    const changed = await check({
      origin: "https://app.fieldbook.example",
      username: "Olivia@Northwind.example",
      password: "a-new-one-1",
      kind: "signin",
    });
    assert.equal(changed["output"].state, "changed");
    assert.equal(changed["output"].itemId, put.data.item.id);
    assert.equal(changed["output"].name, "Fieldbook");
    const fresh = await check({ origin: "https://other.example", username: "x", password: "y", kind: "signup" });
    assert.deepEqual(fresh["output"], { state: "new" });
    const empty = await check({ origin: "https://app.fieldbook.example", username: "x", password: "" });
    assert.equal(empty["ok"], false, "an empty password is refused, not guessed");
    ext.end();
  } finally {
    await d.stop();
  }
});

test("a pair code made for the extension is bound to a value the extension holds: read off a screen it opens nothing, it works once, and it dies at its time", async () => {
  const d = await boot();
  try {
    // pairing is an account's act: the owner has a password account here, and a session of her own
    await provisionAccount(
      {
        space: "spc_core",
        trace: { traceId: "t".repeat(32) },
        now: () => Date.now(),
        db: d.db,
        emit: () => undefined,
      } as unknown as IdentityCtx,
      { personId: "usr_olivia", username: "pairolivia", name: "Olivia", secret: "correct horse battery staple 9" },
    );
    const owner = signIn(d, "usr_olivia", "olivia3");
    const secret = "extension-held-value-" + "x".repeat(24);
    const challenge = (await import("node:crypto")).createHash("sha256").update(secret).digest("hex");
    const anon = async (cap: string, input: Record<string, unknown>) => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = (await r.json()) as { data?: any; error?: any };
      return { status: r.status, data: body.data, error: body.error };
    };
    const device = { deviceName: "Chrome on this computer", deviceClass: "extension" };
    const make = async (extra: Record<string, unknown> = {}) => {
      const m = await call(d, owner, "identity.pair_create", {
        purpose: "extension",
        idempotencyKey: `pc-${Math.random()}`,
        ...extra,
      });
      assert.equal(m.status, 200, JSON.stringify(m.error));
      return m.data.code as string;
    };

    // a code bound to the extension's value: no value, or the wrong one, opens nothing and spends nothing
    const code = await make({ challenge });
    assert.notEqual(
      (await anon("identity.pair_redeem", { code, ...device })).status,
      200,
      "the code alone is not enough",
    );
    assert.notEqual(
      (await anon("identity.pair_redeem", { code, verifier: "a-value-somebody-guessed-1", ...device })).status,
      200,
    );
    const ok = await anon("identity.pair_redeem", { code, verifier: secret, ...device });
    assert.equal(ok.status, 200, JSON.stringify(ok.error));
    // the session it made is the extension's own, and the socket takes it as that person
    const ext = await connect(d, ok.data.session.token);
    assert.equal((await ext.next("ready", (m) => m["type"] === "ready"))["person"], "usr_olivia");
    ext.end();
    // it works once
    assert.notEqual((await anon("identity.pair_redeem", { code, verifier: secret, ...device })).status, 200, "spent");

    // a code for another kind of device does not open as the extension, even with the value
    const app = await call(d, owner, "identity.pair_create", { purpose: "app", idempotencyKey: "pc-app" });
    assert.equal(app.status, 200);
    assert.notEqual(
      (await anon("identity.pair_redeem", { code: app.data.code, verifier: secret, ...device })).status,
      200,
    );
    // only a code for the extension can be bound
    assert.notEqual(
      (await call(d, owner, "identity.pair_create", { purpose: "app", challenge, idempotencyKey: "pc-bad" })).status,
      200,
    );
  } finally {
    await d.stop();
  }
});

test("a pair code dies at its time, and a code with no value bound still works as the desktop app uses it", async () => {
  const d = await boot();
  try {
    // pairing is an account's act: the owner has a password account here, and a session of her own
    await provisionAccount(
      {
        space: "spc_core",
        trace: { traceId: "t".repeat(32) },
        now: () => Date.now(),
        db: d.db,
        emit: () => undefined,
      } as unknown as IdentityCtx,
      { personId: "usr_olivia", username: "pairolivia2", name: "Olivia", secret: "correct horse battery staple 9" },
    );
    const owner = signIn(d, "usr_olivia", "olivia4");
    const secret = "extension-held-value-" + "x".repeat(24);
    const challenge = (await import("node:crypto")).createHash("sha256").update(secret).digest("hex");
    const anon = async (cap: string, input: Record<string, unknown>) => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = (await r.json()) as { data?: any; error?: any };
      return { status: r.status, data: body.data, error: body.error };
    };
    const device = { deviceName: "Chrome on this computer", deviceClass: "extension" };
    const make = async (extra: Record<string, unknown> = {}) => {
      const m = await call(d, owner, "identity.pair_create", {
        purpose: "extension",
        idempotencyKey: `pc-${Math.random()}`,
        ...extra,
      });
      assert.equal(m.status, 200, JSON.stringify(m.error));
      return m.data.code as string;
    };

    // it dies at its time
    const late = await make({ challenge });
    d.db!.run(`UPDATE identity_codes SET expires_at = ? WHERE used_at IS NULL AND kind = 'pair'`, Date.now() - 1000);
    const gone = await anon("identity.pair_redeem", { code: late, verifier: secret, ...device });
    assert.notEqual(gone.status, 200);
    assert.match(JSON.stringify(gone.error), /expired/);

    // an unbound code still works as it always did (the desktop app's own flow)
    const plain = await make();
    assert.equal((await anon("identity.pair_redeem", { code: plain, ...device })).status, 200);
  } finally {
    await d.stop();
  }
});

test("the extension's own link code connects to a real Space end to end: begin, the Space's page makes a bound code, redeem, the socket answers as that person; signed out, it is refused", async () => {
  const { createLink } = await import("../apps/chrome/src/worker/link.js");
  const d = await boot();
  try {
    await provisionAccount(
      {
        space: "spc_core",
        trace: { traceId: "t".repeat(32) },
        now: () => Date.now(),
        db: d.db,
        emit: () => undefined,
      } as unknown as IdentityCtx,
      { personId: "usr_olivia", username: "pairolivia3", name: "Olivia", secret: "correct horse battery staple 9" },
    );
    const owner = signIn(d, "usr_olivia", "olivia5");
    const mem = () => {
      const data: Record<string, any> = {};
      return {
        get: async (k: string[]) => Object.fromEntries(k.filter((x) => x in data).map((x) => [x, data[x]])),
        set: async (i: Record<string, any>) => void Object.assign(data, i),
        remove: async (k: string[]) => void k.forEach((x) => delete data[x]),
      };
    };
    const link = createLink({ local: mem(), session: mem() });
    // the Space's address is its own origin (the test daemon is plain http on this computer)
    const began: any = await link.begin(d.url);
    assert.ok(began.url, JSON.stringify(began));
    const challenge = /#challenge=([0-9a-f]{64})$/.exec(began.url)![1];
    // the Space's page, signed in as the person, makes a code bound to that hash
    const made = await call(d, owner, "identity.pair_create", {
      purpose: "extension",
      challenge,
      idempotencyKey: "e2e-pair",
    });
    assert.equal(made.status, 200, JSON.stringify(made.error));
    // a page of another origin cannot hand it over
    assert.equal((await link.redeem({ origin: "https://evil.example.com", code: made.data.code })).ok, false);
    const done = await link.redeem({ origin: began.origin, code: made.data.code });
    assert.equal(done.ok, true, JSON.stringify(done));

    // the port speaks to the real socket as that person
    const port = link.openPort(link.current()!);
    const answered: Record<string, any>[] = [];
    port.onMessage.addListener((m: Record<string, any>) => answered.push(m));
    port.postMessage({ id: "e1", type: "bridge", op: "agents.list", input: { section: "personal" } });
    for (let i = 0; i < 100 && !answered.some((m) => m["id"] === "e1"); i++)
      await new Promise((r) => setTimeout(r, 50));
    assert.ok(
      answered.find((m) => m["type"] === "ready"),
      "the Space said ready",
    );
    assert.equal(answered.find((m) => m["id"] === "e1")?.["ok"], true);
    assert.equal(link.current()!.space.length > 0, true, "the Space's id is kept for the switcher");
    port.disconnect();

    // the extension's own session is revoked in the Space (Settings, Sign-in and devices): the socket is refused and the link forgets itself
    d.db!.run(`UPDATE devices_session SET revoked_at = ? WHERE id != 'ses_olivia5'`, Date.now());
    const again = link.openPort(link.current()!);
    let gone = false;
    again.onDisconnect.addListener(() => (gone = true));
    for (let i = 0; i < 100 && !gone; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(gone, true);
    assert.equal(link.current(), null, "a signed out Chrome is told to connect again");
  } finally {
    await d.stop();
  }
});
