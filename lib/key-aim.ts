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
export function fixedHost(url: string): string | null {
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

/** The ids of the keys named in `texts` that the caller may change. Kept beside an address, so others who use it are only sent keys whose writer could choose where they go. */
export async function keysMayChange(call: Call | undefined, texts: readonly string[]): Promise<string[]> {
  const named = new Set(texts.flatMap((t) => t.match(HANDLE) ?? []).map((n) => n.split(".")[0]!.toLowerCase()));
  if (named.size === 0 || !call) return [];
  const mine = (await itemsSeen(call)).filter((i) => named.has(i.handle.toLowerCase()));
  return mine.filter((i) => MAY_CHANGE.has(i.yourLevel ?? "")).map((i) => i.id);
}

/**
 * The first key in `texts` the caller may only use and may not send to `url`. Null when all may go.
 * When someone else wrote the address, give `writerMayChange` (from keysMayChange at the time they wrote it): then only those keys, or an approved host, pass, however much the caller may do with the key.
 * `open` are hosts any key may be sent to by anyone who may use it. An answer the Vault cannot give refuses.
 */
export async function keyNotAimable(
  call: Call | undefined,
  texts: readonly string[],
  url: string,
  open: readonly string[] = [],
  writerMayChange?: readonly string[],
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
    if (!item) continue;
    // an address partly read from a saved key can be changed later by whoever may change that key, with nobody asked: no yes and no own key covers it
    if (host === null && url.match(HANDLE)) return n;
    if (writerMayChange ? writerMayChange.includes(item.id) : MAY_CHANGE.has(item.yourLevel ?? "")) continue;
    if (host === null) return n;
    if (!open.includes(host) && !(await approved(call, item, host))) return n;
  }
  return null;
}

/** An approval is for the keys and for what was written when they were approved, together: the settings and the files that decide where a key goes. */
export interface Written {
  sum?: string;
  keys?: readonly string[];
}

// every file counts: a skill or plugin can start one whatever its name. Kept as the exact text, not a hash: this layer may not hash synchronously.
const sumOf = (setup: Readonly<Record<string, string>>, files: Readonly<Record<string, string>>): string => {
  const sorted = (o: Readonly<Record<string, string>>) =>
    Object.keys(o)
      .sort()
      .map((k) => [k, o[k]]);
  return JSON.stringify([sorted(setup), sorted(files)]);
};

/** A change to something already there. `before` are the keys approved just before it (null: all of the writer's own), `input` is what the writer gave this time. */
export interface Edit {
  before: readonly string[] | null;
  input: readonly string[];
}

/**
 * What to keep when a person writes a setup or its files: the keys named in it that they may change.
 * With an `edit`, a key is approved only if it was approved before or the writer named it this time: changing some other setting approves nothing somebody else put there.
 */
export async function writtenBy(
  call: Call | undefined,
  setup: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
  edit?: Edit,
): Promise<Written> {
  let keys = await keysMayChange(call, [...Object.values(setup), ...Object.values(files)]);
  if (edit && edit.before !== null) {
    const ok = new Set([...edit.before, ...(await keysMayChange(call, edit.input))]);
    keys = keys.filter((k) => ok.has(k));
  }
  return { sum: sumOf(setup, files), keys };
}

/** The keys still approved for what is there now. `changed`: something was rewritten since, so none are. Nothing kept yet (saved by an older version): no keys, not changed. */
export function standing(
  w: Written,
  setup: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
): { keys: readonly string[]; changed: boolean } {
  if (!w.sum) return { keys: [], changed: false };
  const same = w.sum === sumOf(setup, files);
  return { keys: same ? (w.keys ?? []) : [], changed: !same };
}

/** The `before` of an edit. `own`: the writer is the one an older version's record belongs to, who keeps what they could use. */
export function approvedBefore(
  w: Written,
  setup: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
  own: boolean,
): readonly string[] | null {
  if (w.sum) return standing(w, setup, files).keys;
  return own ? null : [];
}

/** The keys typed into the files themselves that nobody picked in setup. For a record saved by an older version nothing says who typed them, so none counts as its owner's own choice. */
export function typedNotPicked(typed: readonly string[], setup: Readonly<Record<string, string>>): string[] {
  const names = (texts: readonly string[]) => texts.flatMap((t) => t.match(HANDLE) ?? []);
  const picked = new Set(names(Object.values(setup)).map((n) => n.split(".")[0]!.toLowerCase()));
  return names(typed).filter((n) => !picked.has(n.split(".")[0]!.toLowerCase()));
}

/** Before files are rewritten by a path that approves nothing: note how they were, so the rewrite shows. */
export function stamped(w: Written, setup: Readonly<Record<string, string>>, files: Readonly<Record<string, string>>): Written {
  return w.sum ? w : { sum: sumOf(setup, files), keys: [] };
}
