// A huddle on the relay goes on when its credentials run out: each side asks for new ones in time.
import test from "node:test";
import assert from "node:assert/strict";
import { join, ok } from "./member-key-kit.ts";
import { skip, withPeers } from "./support/huddle-peers.ts";

test("chromium: credentials that run out in seconds are asked for again, and the call goes on through the relay", { timeout: 180_000, skip }, async () => {
  await withPeers(
    async ({ d, open, settled, stats }) => {
      const ana = await join(d, "ana");
      const ben = await join(d, "ben");
      const thread = (await ok(d, ana.token, "chat.start", { kind: "chat", agentIds: [], personId: ben.personId })).thread.threadId as string;
      const pa = await open(ana, thread, true);
      const pb = await open(ben, thread, true);
      const first = await Promise.all([settled(pa, 1), settled(pb, 1)]);
      assert.ok(first.every((s) => s.paths[0].relayProtocol === "udp"));
      // the credential lives 6 seconds: after half of that the page asks again, gets a different one, and gives it to its connection
      const refreshed = async (p: typeof pa) => {
        for (let i = 0; i < 60; i++) {
          const n = await p.evaluate(() => (window as unknown as { __refreshes: number }).__refreshes);
          if (n >= 2) return n;
          await new Promise((r) => setTimeout(r, 500));
        }
        return 0;
      };
      assert.ok((await refreshed(pa)) >= 2 && (await refreshed(pb)) >= 2, "each side asked again, more than once");
      // and the call is still there: more sound has come in since, through the relay
      const before = await stats(pa);
      await new Promise((r) => setTimeout(r, 3000));
      const after = await stats(pa);
      assert.ok(after.inPackets > before.inPackets, `Ana still hears Ben after the first credential ran out: ${before.inPackets} then ${after.inPackets}`);
      assert.equal(after.paths.at(-1).local, "relay");
      assert.ok(Object.values(after.links).every((x) => x === "connected"));
    },
    { turn: { address: "127.0.0.1", port: 0, ttlSeconds: 6 } },
  );
});
