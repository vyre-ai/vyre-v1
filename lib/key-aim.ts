// A person who may only use a shared key sends it only where it was already approved to go. Whoever types an address that carries a key (an app connection, a site code address) asks this when it is saved and again each time the key is about to be used (the key may not have existed yet at saving).
import { KEY_HANDLE as HANDLE, approvableHost, hostCovers, hostOfUrl } from "./key-target.ts";

type Call = (cap: never, input: never) => Promise<unknown>;
const MAY_CHANGE = new Set(["edit", "manage"]);

interface Item {
  id: string;
  handle: string;
  yourLevel?: string;
  allowedHosts?: string[];
}

const ask = <T>(call: Call, cap: string, input: unknown) => call(cap as never, input as never) as Promise<T>;

async function itemsSeen(call: Call): Promise<Item[]> {
  const all: Item[] = [];
  let cursor: string | undefined;
  do {
    const out = await ask<{ items?: Item[]; nextCursor?: string }>(call, "vault.items.list", {
      limit: 500,
      ...(cursor ? { cursor } : {}),
    });
    all.push(...(out.items ?? []));
    cursor = out.nextCursor;
  } while (cursor);
  return all;
}

/** The host an address goes to, only when a key written into it cannot move it: null otherwise. */
function fixedHost(url: string): string | null {
  const one = hostOfUrl(url.replace(HANDLE, "aaa"));
  return one !== null && one === hostOfUrl(url.replace(HANDLE, "b.b")) ? one : null;
}

async function approved(call: Call, item: Item, host: string): Promise<boolean> {
  const covers = (listed: string) => hostCovers(approvableHost(listed) ?? "", host);
  if ((item.allowedHosts ?? []).some(covers)) return true;
  const kept = await ask<{ hosts?: { host: string }[] }>(call, "automations.key_hosts.list", { itemId: item.id });
  if ((kept.hosts ?? []).some((h) => covers(h.host))) return true;
  // the address saved on the item itself, for its exact host only: a saved address on a shared hosting domain approves no other tenant
  const saved = async (h: string) => {
    const m = await ask<{ items?: { item?: { id?: string } }[] }>(call, "vault.items.match", { url: `https://${h}/` });
    return (m.items ?? []).some((x) => x.item?.id === item.id);
  };
  const parent = host.slice(host.indexOf(".") + 1);
  return (await saved(host)) && (!parent.includes(".") || !(await saved(parent)));
}

/**
 * The first key in `texts` the caller may only use and may not send to `url`. Null when all may go.
 * `open` are hosts any key may be sent to by anyone who may use it. An answer the Vault cannot give refuses.
 */
export async function keyNotAimable(
  call: Call | undefined,
  texts: readonly string[],
  url: string,
  open: readonly string[] = [],
): Promise<string | null> {
  const named = [...new Set(texts.flatMap((t) => t.match(HANDLE) ?? []))];
  if (named.length === 0) return null;
  if (!call) return named[0]!;
  const items = await itemsSeen(call);
  const host = fixedHost(url);
  for (const n of named) {
    const bare = n.split(".")[0]!.toLowerCase();
    const item = items.find((i) => i.handle.toLowerCase() === bare);
    // a name the caller has no item under is never filled for them
    if (!item || MAY_CHANGE.has(item.yourLevel ?? "")) continue;
    if (host === null) return n;
    if (!open.includes(host) && !(await approved(call, item, host))) return n;
  }
  return null;
}
