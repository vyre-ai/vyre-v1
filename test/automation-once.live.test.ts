// On a running Vyre: an automation that writes to a customer, with "Try again" on. The mail service took the mail and its answer was lost: the customer gets one mail, and the run says that it may have
// gone out. A service that turned the mail away, or was never reached, is asked again.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { boot, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { mailService, ok, world, type J } from "./support/send-kit.ts";

type Trouble = "lost" | "never reached" | "busy";

/** One run of a mail step that may try twice more; `trouble` happens to its first request. `own`: a person's own automation, else one of the Space. */
async function ran(t: TestContext, trouble: Trouble, own = false): Promise<{ took: number; status: string; error: J }> {
  let asked = 0;
  let took = 0;
  const http = (async (url: string, init?: J) => {
    if (new URL(url).pathname !== "/emails") return mailService(url, init);
    if (++asked > 1) {
      took++;
      return mailService(url, init);
    }
    if (trouble === "busy")
      return {
        status: 429,
        headers: { get: () => null },
        text: async () => JSON.stringify({ name: "rate_limit_exceeded" }),
      };
    if (trouble === "never reached")
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    took++;
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
  }) as J;
  const d = await boot(seededDir(), undefined, http, { now: () => Date.now(), seams: { fetch: http } });
  t.after(() => d.stop());
  const w = await world(d);
  await ok(d, "settings.set_space", { key: "send.window", value: "any" }); // else a mail of the Space waits at night for the morning
  const step = {
    id: "letter",
    key: "send_email",
    input: { mailboxId: w.box, to: ["dana@fox.test"], subject: "Hello", body: "Body." },
    onError: { mode: "retry", max: 2 },
  };
  const made = await ok(d, "automations.create", {
    name: "Welcome",
    definition: { triggers: [{ key: "manual" }], nodes: [step] },
  });
  if (!own) await ok(d, "automations.promote", { automationId: made.automation.id, confirm: true });
  const runId = (await ok(d, "automations.run", { automationId: made.automation.id })).runId as string;
  const run = await waitFor(
    async () => {
      await d.hooks?.pump?.();
      const r = (await ok(d, "runs.get", { runId })).run as { status: string };
      return ["succeeded", "failed", "stopped"].includes(r.status) ? r : null;
    },
    40_000,
    () => hostLog(d),
  );
  const tries = (await ok(d, "runs.steps", { runId })).steps as { error?: J }[];
  return { took, status: run.status, error: tries.at(-1)?.error };
}

test(
  "the answer of the mail service was lost: the customer gets one mail and the run says so",
  { timeout: 180_000 },
  async (t) => {
    const r = await ran(t, "lost");
    assert.equal(r.took, 1, "one mail");
    assert.equal(r.status, "failed");
    assert.equal(r.error?.code, "run.lost_step", JSON.stringify(r.error));
    assert.match(r.error.message, /may or may not have gone out/);
  },
);

test(
  "the mail service was never reached, or was busy: the mail goes out on the next try, once",
  { timeout: 300_000 },
  async (t) => {
    for (const trouble of ["never reached", "busy"] as const) {
      const r = await ran(t, trouble);
      assert.equal(r.status, "succeeded", `${trouble}: ${JSON.stringify(r.error)}`);
      assert.equal(r.took, 1, trouble);
    }
  },
);

test("a person's own automation: the answer was lost, the customer gets one mail", { timeout: 180_000 }, async (t) => {
  assert.equal((await ran(t, "lost", true)).took, 1);
});
