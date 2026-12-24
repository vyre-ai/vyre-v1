// Where a direct path is not possible, a huddle goes through the Space's own relay and nobody else's.
import test from "node:test";
import assert from "node:assert/strict";
import { join, ok } from "./member-key-kit.ts";
import { skip, withPeers } from "./support/huddle-peers.ts";

test("chromium: with direct paths forbidden, two people hear each other through the Space's own relay and nobody else's", { timeout: 180_000, skip }, async () => {
  await withPeers(
    async ({ d, open, settled }) => {
      const ana = await join(d, "ana");
      const ben = await join(d, "ben");
      const thread = (await ok(d, ana.token, "chat.start", { kind: "chat", agentIds: [], personId: ben.personId })).thread.threadId as string;
      const started = await ok(d, ana.token, "huddles.start", { threadId: thread });
      const servers = started.ice.servers as Array<{ urls: string[]; username: string; credential: string }>;
      assert.equal(servers.length, 1, "one relay: the Space's own");
      assert.ok(servers[0]!.urls.every((u) => /^turn:127\.0\.0\.1:\d+\?transport=(udp|tcp)$/.test(u)), "at the address the Space gave, and no third party");
      assert.match(servers[0]!.username, /^\d+:hud_[a-z0-9]+:usr_/);
      assert.ok(started.ice.ttl > 0 && started.ice.ttl <= 8 * 3600);
      const again = await ok(d, ana.token, "huddles.ice", { huddleId: started.huddle.huddleId });
      assert.equal(again.ice.servers[0].urls[0], servers[0]!.urls[0]);
      assert.notEqual(again.ice.servers[0].username, undefined);

      // relay-only: a direct or reflexive path is not allowed, so a connection that works went through the relay
      const pa = await open(ana, thread, true);
      const pb = await open(ben, thread, true);
      const [sa, sb] = await Promise.all([settled(pa, 1), settled(pb, 1)]);
      for (const [who, s] of [["Ana", sa], ["Ben", sb]] as const) {
        assert.ok(s.ice, `${who} was given the relay`);
        assert.ok(s.inPackets >= 25 && s.energy > 0 && s.outPackets >= 25, `${who} hears and is heard: ${JSON.stringify(s)}`);
        assert.deepEqual(s.paths.map((p: { relayProtocol?: string }) => p.relayProtocol), ["udp"], `${who} talks to the relay over UDP: ${JSON.stringify(s.paths)}`);
        assert.deepEqual(s.paths.map((p: { local: string }) => p.local), ["relay"], `${who}'s audio goes out through the relay: ${JSON.stringify(s.paths)}`);
      }
    },
    { turn: { address: "127.0.0.1", port: 0 } },
  );
});
