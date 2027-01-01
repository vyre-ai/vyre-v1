// A typed key goes to the Vault first and only its handle travels on. The folder is the person's own, or for the whole Space one shared with everyone at Use.
import { ensureSpaceFolder } from "../../../../lib/space-folder.ts";
import { act, get, type Host } from "./host.ts";

interface Folder { id: string; name: string; scope: string; yourLevel?: string }

const clean = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
/** A Vault item name for a connector's key: letters, numbers and underscores, starting with a letter */
export function itemName(connector: string, key: string): string {
  const c = clean(connector);
  const base = c.charAt(0).toUpperCase() + c.slice(1);
  return `${/^[A-Za-z]/.test(base) ? base : "Key_" + base}_${clean(key) || "key"}`.slice(0, 60);
}

async function ownFolder(h: Host): Promise<string> {
  const r = await get<{ folders: Folder[] }>(h, "learn.vault.folders", {});
  const mine = r?.folders.find((f) => f.scope === "mine" && (f.yourLevel === undefined || f.yourLevel === "edit" || f.yourLevel === "manage"));
  if (mine) return mine.id;
  return (await act<{ folder: { id: string } }>(h, "learn.vault.folder", { name: "Mine", scope: "mine" })).folder.id;
}

const spaceFolder = (h: Host): Promise<string> =>
  ensureSpaceFolder(async (cap, input) => {
    if (cap === "vault.folders.list") return await get(h, "learn.vault.folders", input);
    if (cap === "vault.folders.create") return await act(h, "learn.vault.folder", input);
    if (cap === "vault.share") return await act(h, "learn.vault.share", input);
    return await get(h, "learn.space", {});
  }, { name: "Connections", idem: `connector-${h.ctx().now()}` });

/** Keeps the values as one Vault item and answers the handle of each field, under the same name it was given. */
export async function keep(h: Host, connector: string, forSpace: boolean, values: { key: string; value: string }[]): Promise<Record<string, string>> {
  if (!values.length) return {};
  const folderId = forSpace ? await spaceFolder(h) : await ownFolder(h);
  const fields = values.map((x) => ({ key: x.key.replace(/[^A-Za-z0-9_]+/g, "_") || "key", value: x.value, secret: true }));
  // a key typed again, or a second server with the same name, keeps its own item: the older one may still be in use
  const put = async (): Promise<{ name: string; handle?: string }> => {
    for (let n = 1; ; n++) {
      const base = itemName(connector, values[0]!.key);
      try {
        return (await act<{ item: { name: string; handle?: string } }>(h, "learn.vault.put", { folderId, name: n === 1 ? base : `${base}_${n}`, kind: "api_key", fields })).item;
      } catch (e) {
        if (n >= 9 || !/already has an item/i.test((e as Error).message)) throw e;
      }
    }
  };
  const item = await put();
  const base = item.handle || `#${item.name}`;
  return Object.fromEntries(values.map((x, i) => [x.key, `${base}.${fields[i]!.key}`]));
}
