// People hear each other in a huddle, browser to browser, and so does a guest who opens a link. No media server exists in the path.
import test from "node:test";
import assert from "node:assert/strict";
import { join, ok } from "./member-key-kit.ts";
import { skip, withPeers } from "./support/huddle-peers.ts";

test("chromium: two people in one huddle hear each other over a WebRTC mesh, with no media server in the path", { timeout: 180_000, skip }, async () => {
  await withPeers(async ({ d, open, stats, settled }) => {
    const ana = await join(d, "ana");
    const ben = await join(d, "ben");
    const thread = (await ok(d, ana.token, "chat.start", { kind: "chat", agentIds: [], personId: ben.personId })).thread.threadId as string;
    const pa = await open(ana, thread); // starts the huddle
    const pb = await open(ben, thread); // joins it, and offers to Ana
    const room = (await ok(d, ana.token, "huddles.get", { threadId: thread })).huddle;
    assert.deepEqual(
      room.parties.filter((p: { state: string }) => p.state === "in").map((p: { who: string }) => p.who).sort(),
      [ana.personId, ben.personId].sort(),
    );
    const [sa, sb] = await Promise.all([settled(pa, 1), settled(pb, 1)]);
    for (const [who, s] of [["Ana", sa], ["Ben", sb]] as const) {
      assert.ok(s.inPackets >= 25, `${who} received audio packets from the other person (${JSON.stringify(s)})`);
      assert.ok(s.inBytes > 1000, `${who} received audio bytes`);
      assert.ok(s.energy > 0, `${who} heard sound, not silence`);
      assert.ok(s.outPackets >= 25, `${who} sent their own microphone`);
      assert.deepEqual(Object.values(s.links), ["connected"], `${who} has one connected link`);
    }
    assert.deepEqual(Object.keys(sa.heard), [ben.personId]);
    assert.deepEqual(Object.keys(sb.heard), [ana.personId]);

    // Ben leaves: the room says one person is left
    await pb.evaluate(() => (window as unknown as { __leave(): Promise<unknown> }).__leave());
    const after = (await ok(d, ana.token, "huddles.get", { threadId: thread })).huddle;
    assert.equal(after.parties.filter((p: { state: string }) => p.state === "in").length, 1);
    void stats;
  });
});

test("chromium: a guest opens the link in a plain browser, joins with a name and a microphone, and a member and the guest hear each other", { timeout: 180_000, skip }, async () => {
  await withPeers(async ({ d, browser, open, stats, settled }) => {
    const ana = await join(d, "ana");
    const ben = await join(d, "ben");
    const thread = (await ok(d, ana.token, "chat.start", { kind: "chat", agentIds: [], personId: ben.personId })).thread.threadId as string;
    const pa = await open(ana, thread);
    const huddleId = (await ok(d, ana.token, "huddles.get", { threadId: thread })).huddle.huddleId as string;

    // Ana hands out a link by hand; the page it opens is the same for any link
    const brought = await ok(d, ana.token, "huddles.bring", { huddleId, via: "link", name: "Sam" });
    assert.equal(brought.delivery, "link");
    const link = String(brought.link);
    assert.match(link, /^\/p\/huddle\/[A-Za-z0-9_-]{43}\/$/);

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      const w = window as unknown as { __pcs: RTCPeerConnection[] };
      w.__pcs = [];
      const Real = window.RTCPeerConnection;
      const Wrapped = function (this: unknown, ...a: ConstructorParameters<typeof RTCPeerConnection>) {
        const p = new Real(...a);
        w.__pcs.push(p);
        return p;
      } as unknown as typeof RTCPeerConnection;
      Wrapped.prototype = Real.prototype;
      window.RTCPeerConnection = Wrapped;
    });
    page.on("pageerror", (e) => console.log("guest pageerror", String(e)));
    page.on("console", (m) => (m.type() === "error" ? console.log("guest console", m.text()) : undefined));
    await page.goto(`${d.url}${link}`);
    await page.locator("#join").waitFor({ state: "visible", timeout: 20_000 });
    // before the guest presses Join, the room has not changed: opening the link joined nobody
    const before = (await ok(d, ana.token, "huddles.get", { threadId: thread })).huddle;
    assert.equal(before.parties.filter((p: { kind: string; state: string }) => p.kind === "outside" && p.state === "in").length, 0);
    await page.locator("#name").fill("Sam Rivera");
    await page.locator("#join").click();
    await page.locator("#in").waitFor({ state: "visible", timeout: 20_000 });

    const inRoom = (await ok(d, ana.token, "huddles.get", { threadId: thread })).huddle;
    const guest = inRoom.parties.find((p: { kind: string }) => p.kind === "outside");
    assert.deepEqual([guest.state, guest.name], ["in", "Sam Rivera"]);
    assert.ok(!JSON.stringify(inRoom).includes("contact"));

    const guestStats = () =>
      page.evaluate(async () => {
        const out = { inPackets: 0, energy: 0, outPackets: 0, links: [] as string[] };
        for (const pc of (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs) {
          out.links.push(pc.connectionState);
          for (const r of (await pc.getStats()).values() as Iterable<Record<string, unknown>>) {
            if (r["type"] === "inbound-rtp" && r["kind"] === "audio") {
              out.inPackets += Number(r["packetsReceived"]);
              out.energy += Number(r["totalAudioEnergy"] ?? 0);
            }
            if (r["type"] === "outbound-rtp" && r["kind"] === "audio") out.outPackets += Number(r["packetsSent"]);
          }
        }
        return out;
      });
    let g = await guestStats();
    for (let i = 0; i < 100 && !(g.inPackets >= 25 && g.energy > 0 && g.outPackets >= 25); i++) {
      await new Promise((r) => setTimeout(r, 300));
      g = await guestStats();
    }
    assert.ok(g.inPackets >= 25 && g.energy > 0, `the guest hears Ana: ${JSON.stringify(g)}`);
    assert.ok(g.outPackets >= 25, "the guest is heard");
    assert.deepEqual(g.links, ["connected"]);
    const a = await settled(pa, 1);
    assert.ok(a.inPackets >= 25 && a.energy > 0, `Ana hears the guest: ${JSON.stringify(a)}`);
    void stats;

    // the guest leaves from the page; the room says so, and the link is no longer a way in once Ana is gone too
    await page.locator("#leave").click();
    await page.locator("#gone").waitFor({ state: "visible", timeout: 10_000 });
    const after = (await ok(d, ana.token, "huddles.get", { threadId: thread })).huddle;
    assert.equal(after.parties.find((p: { kind: string }) => p.kind === "outside").state, "left");
    await ctx.close();
  });
});
