// A person's computer runs a turn for a Team Space that is reached through Vyre's relay (side finding of #935): on the STAGING relay (vyre-relay-stage, phone-stage.vyre.run), the
// real Team Space daemon claims the name, a second daemon (the person's computer) links to the name's address with the person's session through the daemon's loopback relay proxy, and one engine turn runs
// on that computer, reaches the Space's own Vyre tool server over the channel and calls a tool. Opt in: VYRE_STAGING_RELAY=1 (it needs the network and claims a fresh staging name, which it releases at the end).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../host/src/daemon/sqlite.ts";
import { HOST_TABLES } from "../host/src/daemon/hosttables.ts";
import { pollCommands, defaultNetworkPort } from "../host/src/daemon/commands.ts";
import { createPhonePort } from "../host/src/daemon/phone.ts";
import { loadRelayKeys, routeIdOf, startRelayBox } from "../host/src/seams/relay.ts";
import { createPrivateKey, sign } from "node:crypto";
import {
  bootDevice,
  bootSpace,
  heldThenAnswered,
  hostLog,
  makeAgent,
  replyAfter,
  send,
  startChat,
} from "./support/runson.ts";
import type { SpaceRig } from "./support/runson.ts";

// a fresh name for this run: the staging Worker keeps one host and one name, so any other name has no gateway page, but its box claims it and a device reaches it through the relay all the same
const NAME = `r49link${Array.from({ length: 4 }, () => "abcdefghijklmnopqrstuvwxyz"[Math.floor(Math.random() * 26)]).join("")}`;
const ADDRESS = `https://${NAME}.vyre.run`;
const ON = process.env["VYRE_STAGING_RELAY"] === "1";

test(
  "a computer linked to a Space on the staging relay runs a turn and the engine calls a Vyre tool through the channel",
  { timeout: 150_000, skip: ON ? false : "needs VYRE_STAGING_RELAY=1 (the staging relay and the network)" },
  async () => {
    const s = await bootSpace({ lan: true });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-stage-box-"));
    // what the name's info.json says, as the box signs it (host/src/seams/relay.ts keys): the staging gateway serves it only for its own name, so the test reads the keys the box just made
    const infoFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url !== `${ADDRESS}/__vyre/info.json`) return fetch(input, init);
      const k = loadRelayKeys(dir);
      const route = await routeIdOf(k.routePub);
      const box = Buffer.from(k.boxPub).toString("base64url");
      const pkcs8 = Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        Buffer.from(k.routeSeed, "base64url"),
      ]);
      const sig = sign(
        null,
        Buffer.from(`vyre-box-key-v1\n${route}\n${box}`),
        createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" }),
      );
      return new Response(
        JSON.stringify({
          name: NAME,
          route,
          relay: "wss://phone-stage.vyre.run",
          online: true,
          boxKey: { box, pub: Buffer.from(k.routePub).toString("base64url"), sig: sig.toString("base64url") },
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const mac = await bootDevice({ linkFetch: infoFetch });
    const db = openDb(path.join(dir, "modules.db"));
    db.exec(HOST_TABLES);
    let box: ReturnType<typeof startRelayBox> | null = null;
    const phone = createPhonePort({
      current: () => box,
      start: () =>
        (box ??= startRelayBox({
          relayUrl: "wss://phone-stage.vyre.run",
          dataDir: dir,
          localPort: () => s.d.port,
          onState: () => {},
        })),
      dropped: () => {
        box = null;
      },
      configured: false,
    } as never);
    const deps = { db, supervisor: { has: () => false }, network: defaultNetworkPort(), phone, now: () => Date.now() };
    const ask = async (kind: string, target: string): Promise<void> => {
      db.run(
        "INSERT INTO network_command (kind, target, by_principal, at, done_at) VALUES (?, ?, 'usr_x', ?, NULL)",
        kind,
        target,
        Date.now(),
      );
      await pollCommands(deps as never);
    };
    const row = (): Record<string, unknown> => db.all("SELECT * FROM network_phone WHERE id = 1")[0] as never;
    let claimed = false;
    try {
      db.run(
        "INSERT OR REPLACE INTO network_phone (id, name, nickname, state, detail, box_key, reported_at) VALUES (1, ?, 'Throwaway', 'claiming', NULL, NULL, ?)",
        NAME,
        Date.now(),
      );
      await ask("phone_claim", JSON.stringify({ name: NAME, nickname: "Throwaway" }));
      const r = row();
      process.stdout.write(`# claim on staging: ${JSON.stringify({ state: r["state"], detail: r["detail"] })}\n`);
      assert.equal(r["state"], "claimed", `the staging name is claimed: ${JSON.stringify(r)}`);
      claimed = true;
      // the relay holds the name for this box's route: the channel the computer dials is the one the relay pairs with the box
      const info = (await (await infoFetch(`${ADDRESS}/__vyre/info.json`)).json()) as { route: string };
      process.stdout.write(`# name ${NAME} claimed on staging, route ${info.route}\n`);
      // the computer links to the NAME, not to the Space's own address
      const viaName = { ...s, address: ADDRESS } as SpaceRig;
      await mac.link(viaName);
      process.stdout.write(
        `# linked: ${s.d.nodeRelay.devices("usr_olivia").length} device(s) for usr_olivia, at ${ADDRESS}\n`,
      );
      const agentId = await makeAgent(s.d, "Placer");
      const threadId = await startChat(s, agentId, "stage-run");
      assert.equal(
        (await s.as(null, "threads.set_mode", { threadId, mode: "ask", idempotencyKey: "stage-mode" })).status,
        200,
      );
      const where = await replyAfter(s, threadId, await send(s, threadId, agentId, "whereami", "stage-1"), 40_000);
      process.stdout.write(`# turn 1 answered: ${where}\n`);
      assert.equal(where, "ran-on=device handover=no", `the engine ran on the computer: ${hostLog(s.d)}`);
      // one tool call over the Vyre MCP server the engine was handed: the engine on the computer asks for a task, the Space holds it for approval, the person approves, and the engine says it was made
      const done = await heldThenAnswered(s, threadId, agentId, "Staging relay task", "approve");
      process.stdout.write(
        `# tool call: held "${done.held.slice(0, 120)}" then "${done.after.slice(0, 120)}" (task ${done.taskId})\n`,
      );
      assert.match(
        done.held,
        /^tasks_create refused: .*"held":true/,
        "the engine's tool call reached the Space through the channel and was held",
      );
      assert.ok(mac.spawns.length >= 1, "the engine process was on the computer");
    } finally {
      if (claimed) {
        await ask("phone_release", JSON.stringify({ name: NAME })).catch(() => undefined);
        process.stdout.write(`# release: ${JSON.stringify({ state: row()["state"] })}\n`);
      }
      await mac.stop().catch(() => undefined);
      box?.stop();
      await s.stop().catch(() => undefined);
      db.close?.();
    }
  },
);
