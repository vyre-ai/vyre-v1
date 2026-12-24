// Adding to a brand new Vault, against the product's own capability names: what is sent when a person pastes and presses save.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { createTestClock } from "../clock.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { maps } from "./live.ts";
import { mount } from "./index.ts";

async function rig() {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  let folders: { id: string }[] = [];
  const stored: Record<string, unknown>[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input: input as Record<string, unknown> });
      switch (cap) {
        case "vault.items.list": return { items: stored };
        case "providers.list": return { providers: [] };
        case "vault.health": return { items: [] };
        case "access.principals.list": return { principals: (input as { kind: string }).kind === "agent" ? [{ id: "agt_1", name: "Mira" }] : [] };
        case "vault.requests.list": return { requests: [] };
        case "vault.folders.list": return { folders };
        case "vault.folders.create": folders = [{ id: "vfo_new" }]; return { folder: folders[0] };
        case "vault.item.put": {
          const i = input as { name: string; kind: string; fields: { key: string }[] };
          if (stored.some((x) => x["name"] === i.name)) throw new Error("This folder already has an item with that name.");
          stored.push({ id: "vit_9", name: i.name, kind: i.kind, scope: "mine", folderId: "vfo_new", fieldKeys: i.fields.map((f) => f.key) });
          return { item: { id: "vit_9" } };
        }
        default: return {};
      }
    },
  };
  const el = new FakeEl();
  const s = mount(el as unknown as HTMLElement, { theme: "light", view: "vault", now: () => 0, later: () => () => {}, data: createLiveProvider(client, maps, createTestClock()), onAction: () => {}, onOpen: () => {} });
  await flush();
  const paste = async (text: string) => { s.say!(text); await flush(); };
  const press = async (d: Record<string, string>) => { el.pressData(d); await flush(); };
  const sent = (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input);
  return { el, paste, press, sent, calls };
}

test("an empty Vault says where to paste", async () => {
  const { el } = await rig();
  assert.match(el.text, /Nothing here yet\. Paste a key or a sign-in in the box below\./);
});

test("the first save makes the person's own folder, then saves into it", async () => {
  const r = await rig();
  await r.paste("intranet.example jordan@intranet.example made-up-pass-1");
  await r.press({ a: "savelogin", h: "intranet.example" });
  assert.deepEqual(r.sent("vault.folders.create"), [{ name: "Mine", scope: "mine", idempotencyKey: "vault-mine-default" }]);
  const put = r.sent("vault.item.put")[0]!;
  assert.equal(put["folderId"], "vfo_new");
  assert.match(r.el.text, /The login for intranet\.example is saved\./);
  assert.doesNotMatch(r.el.text, /not possible/);
});

test("an agent ticked under Who may use it is given the sign-in", async () => {
  const r = await rig();
  await r.paste("intranet.example jordan@intranet.example made-up-pass-1");
  await r.press({ a: "pick", k: "agt_1" });
  await r.press({ a: "savelogin", h: "intranet.example" });
  assert.deepEqual(r.sent("vault.share"), [{ resource: { type: "vault_item", id: "vit_9" }, subject: { kind: "agent", id: "agt_1" }, level: "use" }]);
});

test("a pasted .env that lost its line breaks keeps every key apart", async () => {
  const r = await rig();
  await r.paste("MADEUP_API_KEY=inst_aaaaaaaaaaaa OTHER_API_KEY=fm_bbbbbbbbbbbb export THIRD_TOKEN=\"two words\"");
  assert.match(r.el.text, /3 keys found/);
  assert.doesNotMatch(r.el.text, /Replaces the old/);
  await r.press({ a: "addenv" });
  assert.deepEqual(r.sent("vault.item.put")[0]!["fields"], [
    { key: "MADEUP_API_KEY", value: "inst_aaaaaaaaaaaa", secret: true },
    { key: "OTHER_API_KEY", value: "fm_bbbbbbbbbbbb", secret: true },
    { key: "THIRD_TOKEN", value: "two words", secret: true },
  ]);
});

test("one line is one key, and is said as one", async () => {
  const r = await rig();
  await r.paste("MADEUP_API_KEY=inst_aaaaaaaaaaaa");
  assert.match(r.el.text, /1 key found/);
});

test("a second sign-in and a second .env are saved beside the first", async () => {
  const r = await rig();
  for (const n of ["one", "two"]) {
    await r.paste(`${n}.example jordan@${n}.example made-up-pass`);
    await r.press({ a: "savelogin", h: `${n}.example` });
    await r.paste(`MADEUP_${n.toUpperCase()}=made-up-value`);
    await r.press({ a: "addenv" });
  }
  assert.deepEqual(r.sent("vault.item.put").map((x) => x["name"]), ["Pasted login", "Imported .env", "Pasted login 2", "Imported .env 2"]);
});

test("the first save does not read the whole page again before it has saved", async () => {
  const r = await rig();
  await r.paste("intranet.example jordan@intranet.example made-up-pass-1");
  const before = r.calls.length;
  await r.press({ a: "savelogin", h: "intranet.example" });
  const sent = r.calls.slice(before).map((c) => c.cap);
  assert.equal(sent.indexOf("vault.item.put"), sent.indexOf("vault.folders.create") + 1, sent.join(" "));
});

test("a phone, which has no box under the Vault, pastes into the Vault's own box", async () => {
  const r = await rig();
  r.el.type({ pb: "1" }, "intranet.example jordan@intranet.example made-up-pass-9");
  await r.press({ a: "phonebox" });
  assert.match(r.el.text, /A login for intranet\.example/);
  assert.doesNotMatch(r.el.innerHTML, /made-up-pass-9/);
  await r.press({ a: "savelogin", h: "intranet.example" });
  assert.equal(r.sent("vault.item.put").length, 1);
  assert.match(r.el.innerHTML, /data-pb="1"/); // and the box is still there with a saved item on the page
});
