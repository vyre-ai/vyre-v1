// Settings, AI accounts: an address refused for a saved key is refused by the real Vault with its own sentence, the screen shows it and asks for the key again, and saving with the key changes the address.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import type { LiveClient } from "../ui/src/v2/provider/types.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps } from "../ui/src/v2/settings/live.ts";
import { mount } from "../ui/src/v2/settings/index.ts";
import { fakeEl, flush, press, type, words } from "../ui/src/v2/settings/test-dom.ts";
import * as v from "../modules/vault/handlers/index.ts";
import * as u from "../modules/vault/handlers/use.ts";
import * as p from "../modules/vault/handlers/providers.ts";
import { SECRET, harness } from "../modules/vault/fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
const KEY = SECRET;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await flush();
};

test("an address refused for a saved key on the real server asks for the key again, then saves it", async () => {
  const h = harness();
  const made = out(
    await p.add(h.ctx, {
      providerKey: "local",
      connection: "local_model",
      apiKey: KEY,
      address: "https://old.example.test/v1",
      scope: "mine",
      idempotencyKey: "acct-addr-1",
    }),
  );
  const providerId = String(out(made.provider).id);
  const itemId = String(out(made.provider).itemId);
  assert.ok(providerId && itemId);
  u.configureVault({ sinks: {}, probe: async () => ({ ok: true, models: ["m"] }) });
  const calls: { cap: string; input: unknown }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input });
      switch (cap) {
        case "providers.list":
          return p.list(h.ctx, (input ?? {}) as Record<string, never>);
        case "providers.test":
          return p.test(h.ctx, input as { providerId: string });
        case "vault.item.update":
          return v.itemUpdate(h.ctx, input as Parameters<typeof v.itemUpdate>[1]);
        case "access.principals.list":
          return { principals: [] };
        case "access.roles.list":
          return { roles: [] };
        case "threads.list":
          return { threads: [] };
        case "notifications.away.get":
          return { away: false };
        case "projects.list":
          return { projects: [] };
        case "engine.checkpoint.get":
          return { steps: 200, off: false };
        case "providers.space_key.get":
          return { mayManage: false };
        default:
          return null;
      }
    },
  };
  const clock = createTestClock();
  const el = fakeEl();
  mount(el as unknown as HTMLElement, {
    view: "settings",
    theme: "light",
    start: ["still", "page=ai"],
    data: createLiveProvider(client, maps, clock),
    clock: { now: () => clock.now(), after: (ms: number, fn: () => void) => clock.later(ms, fn) },
    onAction: () => {},
    onOpen: () => {},
  });
  await settle();
  assert.ok(words(el).includes("Local model"), words(el));
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewaddr", "https://new.example.test/v1");
  press(el, "aireplacego");
  await settle();
  const text = words(el);
  assert.ok(text.includes("Enter the key again too: a saved key is never sent to a new address."), text);
  assert.ok(text.includes("Key again"), text);
  const address = (): unknown =>
    h.rows(`SELECT "address" FROM vault_provider_extra WHERE "providerId" = ?`, providerId)[0]?.["address"];
  assert.equal(address(), "https://old.example.test/v1");
  type(el, "ainewkey", KEY);
  press(el, "aireplacego");
  await settle();
  assert.ok(words(el).includes("Replaced the address of Local model."), words(el));
  assert.equal(address(), "https://new.example.test/v1");
  assert.ok(calls.some((c) => c.cap === "vault.item.update"));
  u.configureVault(null);
  h.cleanup();
});
