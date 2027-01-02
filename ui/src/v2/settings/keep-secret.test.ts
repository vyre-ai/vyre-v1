// An item of that name may have been made by somebody else. It is made Restricted before the typed secret goes in, or its maker could read it.
import test from "node:test";
import assert from "node:assert/strict";
import { keepSecret } from "./keep-secret.ts";
import type { Part } from "./own-parts.ts";

test("an item that already exists is restricted before the secret is written into it", async () => {
  const sent: string[] = [];
  const part = {
    nonce: () => "n1",
    ask: async () => ({ items: [{ id: "itm_1", name: "Smtp_Password", handle: "secret://itm_1" }] }),
    act: async (id: string, body: { label?: string; itemId?: string; resource?: { id: string } }) => {
      sent.push(`${id} ${body.resource?.id ?? body.itemId} ${body.label ?? ""}`.trim());
      return {};
    },
  } as unknown as Part;
  const handle = await keepSecret(part, "mail", { folder: "Email", name: "Smtp_Password", field: "password", value: "typed" });
  assert.equal(handle, "secret://itm_1");
  assert.deepEqual(sent, ["mail.label itm_1 restricted", "mail.item-update itm_1"]);
});

test("when it cannot be restricted, the secret is not written", async () => {
  const sent: string[] = [];
  const part = {
    nonce: () => "n1",
    ask: async () => ({ items: [{ id: "itm_1", name: "Smtp_Password", handle: "secret://itm_1" }] }),
    act: async (id: string) => {
      if (id === "mail.label") throw new Error("refused");
      sent.push(id);
      return {};
    },
  } as unknown as Part;
  await assert.rejects(keepSecret(part, "mail", { folder: "Email", name: "Smtp_Password", field: "password", value: "typed" }));
  assert.deepEqual(sent, []);
});
