// @tsx
// What the guest walks on 2.0 share: a fresh Space on a real daemon, the production screens in a browser, one channel to share and one that stays inside. Holds no test of its own.
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootFreshSpace, edge } from "./real-app-harness.test.ts";
import { claimOwner, joinGuest } from "./guest-kit.test.ts";

async function setUp(dist: string, out: string) {
  const { chromium } = await import("playwright-core");
  const space = await bootFreshSpace();
  const old = await edge(dist, space.url);
  const web = await edge(dist, space.url, undefined, 0, { front: true });
  const browser = await chromium.launch({
    executablePath: process.env["CHROME_BIN"] || chromium.executablePath(),
    args: ["--no-sandbox"],
  });
  const stop = async () => {
    await browser.close();
    web.close();
    old.close();
    await space.stop();
  };
  try {
    const { call } = await claimOwner(browser, old.origin, space.claim!);
    const dex = (await call("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "g2-dex" })).agent as { agentId: string };
    const ch = (await call("channels.create", { name: "partners", topic: "Work with our partner", visibility: "public", memberIds: [], agentIds: [dex.agentId], idempotencyKey: "g2-ch" })).channel as { channelId: string; mainThreadId: string };
    await call("channels.create", { name: "internal", visibility: "public", memberIds: [], agentIds: [], idempotencyKey: "g2-other" });
    /** Invites somebody to #partners and joins them through the join screens, up to the list of what was shared with them. */
    const guest = async (level: "view" | "reply", email: string, who?: Parameters<typeof joinGuest>[3]) => {
      const inv = await call("threads.invite_guest", { threadId: ch.mainThreadId, email, level, idempotencyKey: `g2-${email}` });
      return joinGuest(browser, web.origin, inv.link as string, who, (p) => p.getByRole("navigation", { name: "Shared with you" }).waitFor({ timeout: 30_000 }));
    };
    return { call, ch, origin: web.origin, out, guest, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

/** Runs one walk, or skips it where there are no screens to walk. */
export async function guestWalk(t: TestContext, run: (w: Awaited<ReturnType<typeof setUp>>) => Promise<void>): Promise<void> {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    if (process.env["VYRE_REQUIRE_CHROME"] === "1") assert.fail("VYRE_APP_DIST required");
    t.skip("VYRE_APP_DIST required");
    return;
  }
  const out = process.env["VYRE_GUEST_OUT"] ?? path.join("/tmp", "vyre-guest2");
  fs.mkdirSync(out, { recursive: true });
  const w = await setUp(dist, out);
  try {
    await run(w);
  } finally {
    await w.stop();
  }
}
