// The in-app update check holds the same rule as vyre-server: the beta key counts on the beta channel only and signs betas only, and a stable server never takes a version called beta.
// @reads ../migrations/0001_init.sql

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { keyPair, manifestText, world } from "../fixtures/world.ts";
import { configureUpdates, handlers } from "../handlers/index.ts";
import type { UpdateCtx } from "../handlers/channels.ts";

type Fn = (ctx: UpdateCtx, input: never) => Promise<unknown>;
const call = (name: string, ctx: UpdateCtx, input: unknown): Promise<unknown> =>
  (handlers as unknown as Record<string, Fn>)[name]!(ctx, input as never);

/** A server following `channel`; its feed offers `version` in a manifest that says `says`, signed with `signer`. Returns the version offered, or the refusal. */
async function check(
  channel: "stable" | "beta" | "nightly",
  signer: "release" | "beta" | "other",
  version: string,
  says = channel,
): Promise<string> {
  const w = await world({ version: "1.0.0" });
  const beta = await keyPair();
  const key = signer === "release" ? w.key : signer === "beta" ? beta : await keyPair();
  configureUpdates({ ...w.drivers, betaReleaseKey: beta.publicKey });
  await call("updates.channel_set", w.ctx, { channel });
  const text = manifestText({ version, channel: says });
  w.feed.answers.set(channel, { manifest: text, signature: await key.sign(text) });
  try {
    return ((await call("updates.check", w.ctx, {})) as { available?: string }).available ?? "nothing";
  } catch (e) {
    return (e as { error: { message: string } }).error.message;
  }
}

afterEach(() => configureUpdates(null));

test("the beta key is taken on the beta channel only", async () => {
  assert.equal(await check("beta", "beta", "1.1.0-beta.2"), "1.1.0-beta.2");
  assert.equal(await check("beta", "release", "1.1.0-beta.1"), "1.1.0-beta.1");
  assert.equal(await check("beta", "release", "1.1.0", "stable"), "1.1.0");
  assert.match(await check("stable", "beta", "1.1.0"), /signature does not match/);
  assert.match(await check("nightly", "beta", "1.1.0-beta.2"), /signature does not match/);
  assert.match(await check("beta", "other", "1.1.0-beta.2"), /signature does not match/);
});

test("the beta key signs betas only, and a stable server never takes a version called beta", async () => {
  assert.match(await check("beta", "beta", "1.1.0"), /signs betas only/);
  assert.match(await check("beta", "beta", "1.1.0", "stable"), /signs betas only/);
  assert.match(await check("stable", "release", "1.1.0-beta.2"), /is a beta/);
});
