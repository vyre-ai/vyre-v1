// On a running Vyre: a connector step with "Try again" that posts an order. A refusal from the page the app sent us on to says nothing about the order, and a try Vyre itself held back sent nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { ok, type J } from "./support/send-kit.ts";

const SECRET = "fth_once_FAKEvalue0123456789abcdef"; // secret-scan: fake
type Answer = { status: number; text: string; location?: string; retryAfter?: string };

async function order(answer: (method: string, path: string, nth: number) => Answer): Promise<{ posts: number; status: string; errors: string[] }> {
    const seen: string[] = [];
    const count = new Map<string, number>();
    const network = {
      resolve: async () => ["93.184.216.34"],
      request: async (url: URL, o: { method?: string }) => {
        const what = `${o.method} ${url.pathname}`;
        seen.push(what);
        count.set(what, (count.get(what) ?? 0) + 1);
        return answer(o.method as string, url.pathname, count.get(what) as number);
      },
    };
    const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now(), connectorNetwork: network } as J);
    const own = { call: (c: string, i: J) => ok(d, c, i) as Promise<J> };
    try {
      await own.call("connectors.init", { key: "shop", title: "Shop", mode: "api", source: false, idempotencyKey: "g-init" });
      await own.call("connectors.define", {
        key: "shop", title: "Shop", domains: ["api.fathom.ai"],
        auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
        secrets: [{ name: "api_key", description: "Your Shop API key" }],
        actions: [{ name: "order", method: "POST", url: "https://api.fathom.ai/v1/orders" }],
        idempotencyKey: "g-def",
      });
      await own.call("connectors.publish", { key: "shop", idempotencyKey: "g-pub" });
      const folderId = (await own.call("vault.folders.create", { name: "Keys", scope: "shared", idempotencyKey: "g-f" })).folder.id as string;
      await own.call("vault.item.put", { folderId, name: "Shop_key", kind: "api_key", fields: [{ key: "api_key", value: SECRET, secret: true }], idempotencyKey: "g-k" });
      const made = await own.call("connections.create", { connector: "shop", title: "Shop", ownerKind: "space", secrets: { api_key: "#Shop_key.api_key" }, idempotencyKey: "g-conn" });
      const connectionId = made.connection.connectionId as string;
      await own.call("connections.mark_working", { connectionId, idempotencyKey: "g-work" });
      const auto = await own.call("automations.create", {
        name: "Order",
        definition: { triggers: [{ key: "manual" }], nodes: [{ id: "buy", key: "connector_request", input: { connector: "shop", action: "order", connectionId, input: {} }, onError: { mode: "retry", max: 2 } }] },
      });
      const runId = (await own.call("automations.run", { automationId: auto.automation.id })).runId as string;
      const run = await waitFor(async () => {
        await d.hooks?.pump?.();
        const r = (await own.call("runs.get", { runId })).run as { status: string; summary?: string };
        return ["succeeded", "failed", "stopped", "waiting"].includes(r.status) ? r : null;
      }, 90_000, () => hostLog(d));
      const steps = (await own.call("runs.steps", { runId })).steps;
      return { posts: seen.filter((s) => s.startsWith("POST")).length, status: run.status, errors: steps.map((s: J) => String(s.error?.message ?? "")) };
    } finally {
      await d.stop();
    }
}

test("the page the app sent us on to is busy: the order is posted once and the run says it may have gone", { timeout: 240_000 }, async () => {
  for (const status of [429, 401]) {
    const r = await order((method, path, nth) =>
      method === "POST" ? { status: 303, text: "", location: "/v1/orders/1" } : path === "/v1/orders/1" && nth === 1 ? { status, text: "{}", retryAfter: "1" } : { status: 200, text: "{}" },
    );
    assert.equal(r.posts, 1, `one order (${status}) ${JSON.stringify(r.errors)}`);
    assert.equal(r.status, "failed", JSON.stringify(r.errors));
    assert.match(r.errors.at(-1) as string, /may or may not have gone out/);
  }
});

test("a try Vyre held back for the app's own limit sent nothing, and does not say it may have gone", { timeout: 240_000 }, async () => {
  const r = await order(() => ({ status: 429, text: "{}", retryAfter: "600" }));
  assert.equal(r.posts, 1, "the later tries never left");
  assert.doesNotMatch(r.errors.join(" "), /may or may not have gone out/, JSON.stringify(r.errors));
});
