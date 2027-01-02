// A secret typed into Settings goes once into the Vault, as a Restricted item in a shared folder, and only its handle comes back. The folder is labelled before the item goes in.
import type { Maps, Part } from "./own-parts.ts";

interface Secret { folder: string; name: string; field: string; value: string; spaceOnly?: boolean; rotateEveryDays?: number }

export const secretMaps = (prefix: string): { get: NonNullable<Maps["get"]>; act: NonNullable<Maps["act"]> } => ({
  get: { [`${prefix}.vault-items`]: { cap: "vault.items.list" }, [`${prefix}.vault-folders`]: { cap: "vault.folders.list" } },
  act: {
    [`${prefix}.folder-make`]: { cap: "vault.folders.create" },
    [`${prefix}.item-put`]: { cap: "vault.item.put" },
    [`${prefix}.item-update`]: { cap: "vault.item.update" },
    [`${prefix}.label`]: { cap: "access.labels.set" },
  },
});

/** Stores or replaces the item and gives its handle. A list that cannot be read stops it, so nothing is made twice. */
export async function keepSecret(c: Part, prefix: string, s: Secret): Promise<string> {
  const restrict = (type: "vault_item" | "vault_folder", id: string) => c.act(`${prefix}.label`, { resource: { type, id }, label: "restricted" });
  const fields = [{ key: s.field, value: s.value, secret: true }];
  const extra = { ...(s.spaceOnly ? { spaceOnly: true } : {}), ...(s.rotateEveryDays ? { rotateEveryDays: s.rotateEveryDays } : {}) };
  const listed = await c.ask(`${prefix}.vault-items`, { q: s.name });
  if (!listed?.items) throw new Error("The Vault could not be read.");
  const found = listed.items.find((i: { name: string }) => i.name === s.name);
  if (found) {
    await restrict("vault_item", found.id);
    await c.act(`${prefix}.item-update`, { itemId: found.id, fieldsSet: fields, ...extra, idempotencyKey: c.nonce() });
    return found.handle;
  }
  const folders = await c.ask(`${prefix}.vault-folders`, { scope: "shared" });
  if (!folders?.folders) throw new Error("The Vault could not be read.");
  const folder = folders.folders.find((f: { name: string }) => f.name === s.folder)
    ?? (await c.act(`${prefix}.folder-make`, { name: s.folder, scope: "shared", idempotencyKey: c.nonce() }))?.folder;
  const folderId: string = folder?.folderId ?? folder?.id;
  if (!folderId) throw new Error("The Vault folder was not made.");
  await restrict("vault_folder", folderId);
  const put = await c.act(`${prefix}.item-put`, { folderId, name: s.name, kind: "other", fields, ...extra, idempotencyKey: c.nonce() });
  await restrict("vault_item", put.item.id);
  return put.item.handle;
}
