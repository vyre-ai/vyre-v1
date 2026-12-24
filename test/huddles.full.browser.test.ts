// A huddle of three is a full mesh: everybody hears everybody. It holds four people, and a fifth is told so.
import test from "node:test";
import assert from "node:assert/strict";
import { join, ok } from "./member-key-kit.ts";
import { skip, withPeers } from "./support/huddle-peers.ts";

test("chromium: three people make a full mesh of three links, a fourth takes the last seat, and a fifth is told the huddle is full", { timeout: 240_000, skip }, async () => {
  await withPeers(async ({ d, open, settled }) => {
    const people = [] as Array<{ personId: string; token: string }>;
    for (const n of ["ana", "ben", "cy", "dee", "eve"]) people.push(await join(d, n));
    const [ana, ben, cy, dee, eve] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const chan = (
      await ok(d, ana.token, "channels.create", { name: "huddle-room", visibility: "invite", memberIds: [ben, cy, dee, eve].map((p) => p.personId) })
    ).channel as { mainThreadId?: string; threadId?: string };
    const thread = (chan.mainThreadId ?? chan.threadId) as string;
    assert.ok(thread, "the channel has a chat");
    const pa = await open(ana, thread);
    const pb = await open(ben, thread);
    const pc = await open(cy, thread);
    const seen = await Promise.all([settled(pa, 2), settled(pb, 2), settled(pc, 2)]);
    for (const [i, s] of seen.entries()) {
      assert.deepEqual(Object.values(s.links), ["connected", "connected"], `person ${i + 1} has a link to each of the other two`);
      assert.ok(s.inPackets >= 50 && s.energy > 0, `person ${i + 1} hears both: ${JSON.stringify(s)}`);
    }
    // a fourth person takes the last seat
    const fourth = await fetch(`${d.url}/v1/huddles/start`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${dee.token}` },
      body: JSON.stringify({ threadId: thread }),
    });
    assert.equal(fourth.status, 200, await fourth.clone().text());
    // a fifth is refused, in the plain words
    const fifth = await fetch(`${d.url}/v1/huddles/start`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${eve.token}` },
      body: JSON.stringify({ threadId: thread }),
    });
    const body = (await fifth.json()) as { error?: { message?: string; details?: { reason?: string } } };
    assert.ok(fifth.status >= 400 && fifth.status < 500, `got ${fifth.status}`);
    assert.equal(body.error?.message, "Huddles hold up to 4 people for now.");
    assert.equal(body.error?.details?.reason, "full");
  });
});
