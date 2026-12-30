// A subscription sign-in named as a site variable: saving it says why it is refused, in words that lead somewhere.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { deployWorld, FIXTURES } from "./deploy-kit.test.ts";

test("a sign-in named as a site's variable: saving it says a website is never given one, not to ask for access", async () => {
  const w = deployWorld({ vault: { "#Signin": "x" } });
  w.ctx.vault.fill = async () => {
    throw new Error("A subscription sign-in is never put into a website or another service.");
  };
  try {
    const site = (await w.h["sites.create"]!(w.ctx, { name: "sign in", source: { path: path.join(FIXTURES, "static") } })).site;
    // refused as it is saved, so no deploy ever meets it
    await assert.rejects(w.h["sites.env_set"]!(w.ctx, { siteId: site.siteId, entries: [{ name: "KEY", vaultHandle: "#Signin" }] }), /never given one/);
  } finally {
    w.cleanup();
  }
});
