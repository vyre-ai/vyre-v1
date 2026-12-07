// A person with an account and no session on this device signs in to a Space on Vyre's relay with its name, their username and their password (#933, #941 steps 2 and 3): the real daemon of a Space sits behind
// a name on the real relay Worker (fake Workers runtime), the device has no link, only the key the name's info.json attests, and the client's own capability caller runs over the sealed channel through the
// service worker's bridge (relay/client/shell/bridge.js). The sign-in options, the sign-in itself and a call made with the session all go that way, and no plain request reaches the daemon.
import test from "node:test";
import assert from "node:assert/strict";
import worker, * as W from "../relay/worker/index.js";
import { createRuntime } from "../relay/worker/fake-cf.js";
import { connect } from "../relay/client/client.js";
import { memoryKeyStore, webCrypto } from "../relay/client/webcrypto.js";
import { createBridge } from "../relay/client/shell/bridge.js";
import { attestedBoxKey } from "../relay/client/attest.js";
import { openDb } from "../host/src/daemon/sqlite.ts";
import { HOST_TABLES } from "../host/src/daemon/hosttables.ts";
import { pollCommands, defaultNetworkPort } from "../host/src/daemon/commands.ts";
import { createPhonePort } from "../host/src/daemon/phone.ts";
import { startRelayBox } from "../host/src/seams/relay.ts";
import { CapError, createCapCaller } from "../client/src/gateway/index.ts";
import { bootHour } from "./support/member-hour.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test(
  "a device with no link signs in to a relay Space by name with a username and password, through the sealed channel",
  { timeout: 120_000 },
  async (t) => {
    const h = await bootHour("relay-signin");
    const rt = createRuntime({
      worker,
      Class: W.RouteRelay,
      classes: { TICKETS: W.PairTicket, CODES: W.CodeSlot, SIGNIN: W.SigninSlot, HOSTS: W.HostSlot },
      env: {
        DOH_FETCH: async () => new Response(JSON.stringify({ Status: 0 })),
        ORIGIN_FETCH: async () => new Response("origin", { status: 200 }),
        NAMES_FETCH: async () => new Response(JSON.stringify({ data: { status: "ok" } })),
        RELAY_PUBLIC_URL: "ws://relay.test",
      },
    });
    // the box side: the host's relay link, pointed at the real daemon's loopback port, as a Space on a name is
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-relay-signin-"));
    const db = openDb(path.join(dir, "modules.db"));
    db.exec(HOST_TABLES);
    const daemonPort = Number(new URL(h.d.url).port);
    let box: ReturnType<typeof startRelayBox> | null = null;
    const phone = createPhonePort({
      current: () => box,
      start: () =>
        (box ??= startRelayBox({
          relayUrl: "ws://relay.test",
          dataDir: dir,
          localPort: () => daemonPort,
          onState: () => {},
          WebSocket: rt.WebSocket as never,
        })),
      dropped: () => {
        box = null;
      },
      configured: false,
    } as never);
    t.after(async () => {
      box?.stop();
      db.close?.();
      await h.stop();
      await rt.settle();
    });
    db.run(
      "INSERT OR REPLACE INTO network_phone (id, name, nickname, state, detail, box_key, reported_at) VALUES (1, 'northwind', 'Northwind', 'claiming', NULL, NULL, ?)",
      Date.now(),
    );
    db.run(
      "INSERT INTO network_command (kind, target, by_principal, at, done_at) VALUES ('phone_claim', ?, 'usr_x', ?, NULL)",
      JSON.stringify({ name: "northwind", nickname: "Northwind" }),
      Date.now(),
    );
    await pollCommands({
      db,
      supervisor: { has: () => false },
      network: defaultNetworkPort(),
      phone,
      now: () => Date.now(),
    } as never);
    await rt.settle();
    // the device: no pin, no link. The name's info.json is all it has, and it checks what the box signed
    const info = await (await rt.fetch("https://northwind.vyre.run/__vyre/info.json")).json();
    const pinned = await attestedBoxKey(info);
    assert.match(String(pinned), /^[A-Za-z0-9_-]{43}$/, "the device pins the key the box signed for its name");
    const conn = connect({
      relay: info.relay,
      route: info.route,
      box: pinned!,
      WebSocket: rt.WebSocket,
      crypto: webCrypto(),
      keyStore: memoryKeyStore(),
      about: { kind: "desktop" },
      visibility: { hidden: () => false, on: () => () => {} },
    });
    t.after(() => conn.close());
    const bridge = createBridge({ box: async () => conn, label: () => info.label, waitMs: 8000 });
    const seen: string[] = [];
    // the app's own caller, its fetch the channel's: what a desktop shell with a transport would hand createCapCaller
    const viaRelay = ((input: string | URL | Request, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${String(input)}`);
      return bridge.handle(new Request(String(input), init));
    }) as typeof fetch;
    let token: string | null = null;
    const call = createCapCaller({ baseUrl: "https://northwind.vyre.run", token: () => token, fetch: viaRelay });
    const options = (await call("identity.sign_in_options", {})) as { methods?: unknown; space?: { name?: string } };
    assert.ok(options, "the Space answers its sign-in options over the channel");
    const signedIn = (await call("identity.sign_in", {
      username: h.owner.username,
      password: h.owner.password,
      deviceName: "A new device",
      deviceClass: "desktop",
    })) as { status: string; session?: { token: string } };
    assert.equal(signedIn.status, "ok", JSON.stringify(signedIn));
    token = signedIn.session!.token;
    const who = (await call("identity.whoami", {})) as { principal: { id: string } };
    assert.equal(who.principal.id, h.owner.personId, "the session the channel handed out is the person's own");
    // a wrong password is the Space's own refusal, in words, over the same channel
    await assert.rejects(
      call("identity.sign_in", {
        username: h.owner.username,
        password: "not the password at all 1",
        deviceName: "A new device",
        deviceClass: "desktop",
      }),
      (e: unknown) => e instanceof CapError && e.status === 401 && e.code === "auth.bad_credentials",
    );
    assert.ok(
      seen.length >= 4 && seen.every((s) => s.includes("northwind.vyre.run")),
      `every request rode the channel: ${seen.join(" | ")}`,
    );
  },
);
