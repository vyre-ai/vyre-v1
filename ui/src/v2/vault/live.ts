// The Vault page on the product's own capabilities, one capability for each name: vault.items.list, providers.list, vault.health, access.principals.list, access.shares_of, vault.folders.list,
// and for changes vault.share, vault.unshare, providers.add, vault.item.put, update, delete and restore. One capability answers a value, vault.item.reveal, and only for a press of Show or Copy. Export (vault.items.export_mine, vault.export_env, then vault.exports.link after an approval) answers a link to values, only for a press.
// What a person pastes passes through to vault.item.put or providers.add and is dropped. A name with no capability behind it (renew, a card limit, a site rule, a made password) has no map:
// the provider says "not available yet" and changes nothing. GAPS.md lists them.
import { envLines } from "./envlines.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { checkHost } from "./host.ts";
import type { Allow, Holder, May, VItem, VKind } from "./queries.ts";

interface Meta { id: string; name: string; kind: string; scope: "mine" | "shared"; folderId: string; fieldKeys: string[]; rotateEveryDays?: number; lastRotatedAt?: number; lastUsedAt?: number | null; allowedHosts?: string[]; allowedPaths?: string[]; allowedMethods?: string[] }
interface Prov { id: string; name: string; connection: "subscription" | "api_key" | "local_model"; via: string; scope: "mine" | "shared"; itemId: string; agentsUsing: string[]; usage: { costCents: number }; capCents?: number; address?: string; keyInAddress?: boolean; state: string; displayName?: string }
interface Shares { shares: { through: string; grant: { subject: { kind: string; id: string }; level: string } }[] }
interface Principal { id: string; name: string }

/** A day such as 2026-12-17, worked out by hand so no clock is read */
function ymd(ts: number): string {
  const z = Math.floor(ts / 86400000) + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const kindOf = (k: string): VKind => (k === "login" ? "login" : k === "ai_subscription" ? "signin" : "key");
const allowOf = (m: Meta): { allow?: Allow[]; hosts?: string[] } => {
  if (!m.allowedHosts && !m.allowedPaths && !m.allowedMethods) return {};
  const methods = m.allowedMethods ?? [], paths = m.allowedPaths ?? [];
  const allow: Allow[] = paths.length ? paths.map((p) => ({ methods, path: p })) : methods.length ? [{ methods, path: "" }] : [];
  return { allow, hosts: m.allowedHosts ?? [] };
};

/** The items: names, kinds, fields (names only), rotation and last use, and where each may be used when the server says so. Who may use each comes from vault.shares. */
export function itemsOut(answer: unknown): VItem[] {
  const list = ((answer as { items?: Meta[] } | null)?.items) ?? [];
  return list.map((m) => ({
    id: m.id, name: m.name, group: m.scope === "shared" ? "shared" : "mine", kind: kindOf(m.kind), short: m.fieldKeys.join(", ") || "No fields", uses: [], who: [],
    next: m.rotateEveryDays ? `Changes every ${m.rotateEveryDays} days` : "No expiry", status: "", warn: false, used: m.lastUsedAt ? "Last used " + ymd(m.lastUsedAt) : m.lastUsedAt === null ? "Not used yet" : "", ...allowOf(m),
  }));
}
/** The AI accounts: how they are connected, what they cost this month, the agents using them. */
export function providersOut(answer: unknown): VItem[] {
  const list = ((answer as { providers?: Prov[] } | null)?.providers) ?? [];
  return list.map((p) => {
    const cents = p.usage.costCents, pct = p.capCents ? Math.min(100, Math.round((cents / p.capCents) * 100)) : 0;
    return {
      id: p.itemId, name: p.displayName || p.name, group: "ai", kind: p.connection === "api_key" ? "key" : "signin", short: p.state === "ok" ? p.via : p.state.replace(/_/g, " "), uses: [],
      who: p.agentsUsing.map((a): Holder => ({ id: a, name: a, note: "Agent", kind: "agent" })), next: p.capCents ? `Monthly limit $${Math.round(p.capCents / 100)}` : "No limit",
      account: { pct, right: p.connection === "local_model" ? "Free" : "$" + Math.round(cents / 100) }, ...(p.keyInAddress ? { retype: true } : {}),
    };
  });
}
export const dueOut = (answer: unknown): string[] => ((answer as { items?: { itemId: string; issues: string[] }[] } | null)?.items ?? []).filter((x) => x.issues.includes("rotation_due")).map((x) => x.itemId);
export const peopleOut = (answer: unknown, input: unknown): Holder[] => {
  const kind = (input as { kind: "person" | "agent" }).kind;
  return (((answer as { principals?: Principal[] } | null)?.principals) ?? []).map((p) => ({ id: p.id, name: p.name, note: kind === "agent" ? "Agent" : "Person", kind }));
};
export const sharesOut = (answer: unknown): { kind: string; id: string }[] => (((answer as Shares | null)?.shares) ?? []).filter((x) => x.through !== "owner").map((x) => x.grant.subject);
/** One item opened: its fields by name, and what this person may do. A server that does not say offers nothing. */
export const itemOut = (answer: unknown) => {
  const a = answer as { item?: { folderId?: string }; may?: May; fields?: { key: string; secret: boolean }[]; hint?: string; uses?: { id: string; name: string; kind: string }[] } | null;
  return {
    may: a?.may ?? { reveal: false, change: false, delete: false }, fields: (a?.fields ?? []).map((f) => ({ key: f.key, secret: f.secret })),
    ...(a?.item?.folderId ? { folderId: a.item.folderId } : {}),
    ...(a?.hint ? { hint: a.hint } : {}), uses: (a?.uses ?? []).map((u) => ({ id: u.id, name: u.name, ...(u.id ? { open: { kind: u.kind === "automation" ? "loop" : u.kind, id: u.id } } : {}) })),
  };
};
export const folderOut = (answer: unknown): string | null => ((answer as { folders?: { id: string }[] } | null)?.folders?.[0]?.id) ?? null;

const o = (x: unknown) => x as Record<string, unknown>;
const refuse = (what: string): never => { throw new Error(`${what} is not possible.`); };
const ok = (): { ok: boolean } => ({ ok: true });
const act = (cap: string, input: (x: Record<string, unknown>) => unknown, out: LiveMap["out"] = ok): LiveMap => ({ cap, input: (x) => input(o(x)), out });
const subject = (x: Record<string, unknown>) => (x["kind"] === "person" || x["kind"] === "agent" ? { kind: x["kind"], id: x["holder"] } : refuse("Sharing with a goal or a site"));
const resource = (x: Record<string, unknown>) => ({ type: "vault_item", id: x["id"] });
// the page calls Google's key "Gemini", the product calls it "google"
const providerKey = (name: unknown): string => (name === "Gemini" ? "google" : String(name).toLowerCase());
const folder = (x: Record<string, unknown>) => (typeof x["folderId"] === "string" && x["folderId"] ? x["folderId"] : refuse("A folder for your own items"));
const asksOut = (answer: unknown) => ((answer as { requests?: { id: string; name: string; fields: string[]; reason: string; requester: { id: string } }[] } | null)?.requests ?? []).map((r) => ({ id: r.id, name: r.name, fields: r.fields, reason: r.reason, by: r.requester.id }));
const pastOut = (answer: unknown) => ((answer as { entries?: { at: number; actor: { id: string }; action: string }[] } | null)?.entries ?? []).map((e) => ({ at: e.at, by: e.actor.id, action: e.action }));
const envFields = (text: string) => envLines(text).map((l) => l.match(/^(?:export\s+)?([A-Za-z][A-Za-z0-9_]*)\s*=\s*["']?(.*?)["']?$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ key: m[1]!, value: m[2]!, secret: true }));

// an export answers its link, or that it is held for approval
const linkOut = (answer: unknown) => { const a = o(answer ?? {}); return a["status"] === "held" ? { ok: true, held: true } : { ok: true, value: a["pullUrl"] as string }; };
const openOut = (answer: unknown) => ((answer as { exports?: { id: string; by: string; expiresAt: number; pulled: boolean }[] } | null)?.exports ?? []).map((e) => ({ id: e.id, by: e.by, expiresAt: e.expiresAt, pulled: e.pulled }));

export const maps: LiveMaps = {
  get: {
    "vault.items": { cap: "vault.items.list", input: () => ({}), out: itemsOut },
    "vault.providers": { cap: "providers.list", input: () => ({}), out: providersOut },
    "vault.health": { cap: "vault.health", input: () => ({}), out: dueOut },
    "vault.people": { cap: "access.principals.list", input: (x) => ({ kind: o(x)["kind"], status: "active" }), out: peopleOut },
    "vault.asks": { cap: "vault.requests.list", input: () => ({ mine: false, state: "waiting" }), out: asksOut },
    "vault.shares": { cap: "access.shares_of", input: (x) => ({ resource: { type: "vault_item", id: o(x)["id"] } }), out: sharesOut },
    "vault.item": { cap: "vault.item.get", input: (x) => ({ itemId: o(x)["id"], details: true }), out: itemOut },
    "vault.history": { cap: "vault.item.history", input: (x) => ({ itemId: o(x)["id"] }), out: pastOut },
    "vault.exports": { cap: "vault.exports.list", input: () => ({}), out: openOut },
    "vault.may-share": { cap: "providers.space_key.get", input: () => ({}), out: (a) => { const k = o(a ?? {}); return { mayShare: k["mayManage"] === true, spaceKeyId: typeof k["providerId"] === "string" ? k["providerId"] : "" }; } },
    "vault.leftovers": { cap: "vault.leftover_keys.list", input: () => ({}), out: (a) => (o(a ?? {})["keys"] ?? []) },
    "vault.folder": { cap: "vault.folders.list", input: () => ({ scope: "mine" }), out: folderOut },
  },
  act: {
    "vault.reveal": act("vault.item.reveal", (x) => ({ itemId: x["id"], fields: [x["field"]], reason: x["why"] }), (a) => ({ ok: true, value: (a as { fields: { value: string }[] }).fields[0]?.value })),
    "vault.change": act("vault.item.update", (x) => ({ itemId: x["id"], fieldsSet: [{ key: x["field"], value: x["value"], secret: x["secret"] }] })),
    "vault.rename": act("vault.item.update", (x) => ({ itemId: x["id"], name: x["name"] })),
    "vault.field.add": act("vault.item.update", (x) => ({ itemId: x["id"], fieldsSet: [{ key: x["field"], value: x["value"], secret: true }] })),
    "vault.field.remove": act("vault.item.update", (x) => ({ itemId: x["id"], fieldsRemove: [x["field"]] })),
    "vault.export.mine": act("vault.items.export_mine", (x) => ({ expiresIn: x["expiresIn"] }), linkOut),
    "vault.export.item": act("vault.export_env", (x) => ({ folderId: x["folderId"], itemIds: [x["id"]], expiresIn: x["expiresIn"] }), linkOut),
    "vault.export.link": act("vault.exports.link", () => ({}), linkOut),
    "vault.export.stop": act("vault.exports.revoke", (x) => ({ exportId: x["id"] })),
    "vault.leftovers.wipe": act("vault.leftover_keys.wipe", (x) => ({ itemIds: x["ids"] })),
    "vault.delete": act("vault.item.delete", (x) => ({ itemId: x["id"] })),
    "vault.restore": act("vault.item.restore", (x) => ({ itemId: x["id"] })),
    "vault.ask.give": act("vault.requests.fulfil", (x) => ({ requestId: x["id"], fields: x["values"] })),
    "vault.ask.no": act("vault.requests.decline", (x) => ({ requestId: x["id"] })),
    "vault.grant": act("vault.share", (x) => ({ resource: resource(x), subject: subject(x), level: "use" })),
    "vault.revoke": act("vault.unshare", (x) => ({ resource: resource(x), subject: subject(x) })),
    // a new person has no folder of their own yet: the first save makes it, under the same key 1.0 uses
    "vault.folder.make": act("vault.folders.create", () => ({ name: "Mine", scope: "mine", idempotencyKey: "vault-mine-default" }), (a) => ({ ok: true, id: (a as { folder: { id: string } }).folder.id })),
    "vault.add.ai": act("providers.add", (x) => ({ providerKey: x["provider"] === "local" ? "ollama" : providerKey(x["provider"]), connection: x["provider"] === "local" ? "local_model" : "api_key", ...(x["provider"] === "local" ? { address: x["address"] } : { apiKey: x["value"] }), scope: "mine" }), (a) => ({ ok: true, id: (a as { provider: { id: string } }).provider.id })),
    "vault.add.ai-everyone": act("providers.space_key.set", (x) => ({ providerKey: providerKey(x["provider"]), apiKey: x["value"] })),
    // the whole paste is one secret field; nothing is cut out of it, and only a host the person pressed Allow for is stored as an allowed host
    "vault.add.login": act("vault.item.put", (x) => {
      const host = typeof x["host"] === "string" && x["host"] ? x["host"] : undefined;
      if (host && !checkHost(host)) refuse("That host");
      return { folderId: folder(x), name: typeof x["name"] === "string" ? x["name"] : "Pasted login", kind: "login", fields: [{ key: "secret", value: x["value"], secret: true }], ...(x["generated"] === true ? { generate: { length: 20, symbols: true } } : {}), ...(host ? { allowedHosts: [host] } : {}) };
    }, (a) => ({ ok: true, id: (a as { item: { id: string } }).item.id })),
    "vault.add.env": act("vault.item.put", (x) => {
      const fields = envFields(String(x["value"]));
      return fields.length ? { folderId: folder(x), name: typeof x["name"] === "string" ? x["name"] : "Imported .env", kind: "env", fields } : refuse("An .env with no lines");
    }, (_a, x) => ({ ok: true, added: envFields(String(o(x)["value"])).length })),
  },
};
