// A pasted value is wiped only once it is saved, and a second press while saving writes nothing twice.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { createTestClock } from "../clock.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { maps } from "./live.ts";
import { mount } from "./index.ts";

async function rig() {
  const puts: Record<string, unknown>[] = [];
  const server = { down: false, hold: null as Promise<void> | null };
  const client: LiveClient = {
    async call(cap, input) {
      switch (cap) {
        case "vault.items.list": return { items: [] };
        case "providers.list": return { providers: [] };
        case "vault.health": return { items: [] };
        case "access.principals.list": return { principals: [] };
        case "vault.requests.list": return { requests: [] };
        case "vault.folders.list": return { folders: [{ id: "vfo_1" }] };
        case "vault.item.put":
          puts.push(input as Record<string, unknown>);
          await server.hold;
          if (server.down) throw new Error("The server is not answering.");
          return { item: { id: "vit_9" } };
        default: return {};
      }
    },
  };
  const el = new FakeEl();
  const s = mount(el as unknown as HTMLElement, { theme: "light", view: "vault", now: () => 0, later: () => () => {}, data: createLiveProvider(client, maps, createTestClock()), onAction: () => {}, onOpen: () => {} });
  await flush();
  s.say!("MADEUP_API_KEY=made-up-value-1");
  await flush();
  const save = async () => { el.pressData({ a: "addenv" }); await flush(); };
  return { el, server, puts, save };
}

test("a save that fails keeps the pasted value, and the same press saves it", async () => {
  const r = await rig();
  r.server.down = true;
  await r.save();
  assert.ok(r.el.has("addenv"), "the card can still be pressed");
  r.server.down = false;
  await r.save();
  assert.deepEqual(r.puts.map((p) => (p["fields"] as { value: string }[])[0]!.value), ["made-up-value-1", "made-up-value-1"]);
  await r.save();
  assert.equal(r.puts.length, 2, "once saved, the value is gone");
});

test("a second press while saving does nothing", async () => {
  const r = await rig();
  let done = (): void => {};
  r.server.hold = new Promise<void>((ok) => { done = ok; });
  await r.save();
  await r.save();
  assert.equal(r.puts.length, 1);
  done();
  await flush();
  assert.equal(r.puts.length, 1);
});
